// Regras de negócio de projetos.
import { projectSchedule } from './schedule.js';
import { quotesProgress } from './quotes.js';
import { projectHealth } from './project-health.js';
import { applyStart } from './project-start.js';
import { notStartedProjects, isNotStarted } from '../lib/project-started.js';
import { all, one, run, tx } from '../db.js';
import { badRequest, forbidden, notFound, str, oneOf, date, intOrNull } from '../lib/http.js';
import { canAccessProject, canManageProject, usersWithProjectAccess, isAdmin, companyRestriction, chosenCompanies } from '../lib/permissions.js';
import { summarize, monthlyTrend, rescheduleContributors, localDate, today } from './metrics.js';
import { listVisible, listCancelled, execSummary } from './tasks.js';
import { audit } from './audit.js';
import { listStages, syncStages, defaultStageId } from './stages.js';
import { getSetting, validTemplateId, validProjectTypeId } from './settings.js';
import { ensureProjectTypes } from './master-list.js';
import { UFS } from './calendar.js';
import { listRecurrences } from './recurrences.js';
import { resolveCompany, defaultCompanyId } from './companies.js';
import { checklistDashboard } from './checklist.js';
import { responsiblesOf } from '../lib/responsibles.js';

export const PROJECT_STATUSES = ['planejamento', 'em_andamento', 'pausado', 'concluido', 'cancelado'];

const BASE = `SELECT p.*, l.name AS lead_name, pt.name AS type_name, co.name AS company_name, co.group_key AS company_key FROM projects p LEFT JOIN users l ON l.id = p.lead_id
  LEFT JOIN project_types pt ON pt.id = p.type_id LEFT JOIN companies co ON co.id = p.company_id`;

// Equipe = usuários com o projeto liberado (mesma liberação de Usuários → Permissões)
function members(projectId) {
  return all(`SELECT u.id, u.name, u.job_title, u.is_external FROM users u
    WHERE EXISTS (SELECT 1 FROM project_members m WHERE m.project_id = ? AND m.user_id = u.id)
       OR EXISTS (SELECT 1 FROM user_project_access a WHERE a.project_id = ? AND a.user_id = u.id)
    ORDER BY u.is_external, u.name`, projectId, projectId);
}

// Marcar na equipe libera o projeto; desmarcar retira a liberação (admins e acesso total sempre têm acesso)
function syncTeam(projectId, memberIds, before = []) {
  const want = new Set(memberIds);
  const had = new Set(before);
  run('DELETE FROM project_members WHERE project_id = ?', projectId);
  for (const m of want) {
    run('INSERT OR IGNORE INTO project_members (project_id, user_id) VALUES (?,?)', projectId, m);
    const u = one('SELECT role, access_scope, total_internal FROM users WHERE id = ?', m);
    // Acesso total sem os internos: marcar na equipe libera este projeto interno
    if (u && u.role !== 'admin' && (u.access_scope !== 'total' || !u.total_internal)) run('INSERT OR IGNORE INTO user_project_access (user_id, project_id) VALUES (?,?)', m, projectId);
  }
  const removed = [...had].filter(id => !want.has(id));
  for (const m of removed) run('DELETE FROM user_project_access WHERE user_id = ? AND project_id = ?', m, projectId);
  const name = id => one('SELECT name FROM users WHERE id = ?', id)?.name;
  const added = [...want].filter(id => !had.has(id));
  return added.length || removed.length ? { incluidos: added.map(name), removidos: removed.map(name) } : null;
}

// Limites da situação do projeto (Configurações → Situação dos projetos)
export const healthLimits = () => ({
  gap_critical: getSetting('health_gap_critical'), gap_attention: getSetting('health_gap_attention'),
  slip_critical: getSetting('health_slip_critical'), late_pct: getSetting('health_late_pct'), idle_days: getSetting('health_idle_days'),
});

// Última movimentação das tarefas de cada projeto
export function lastActivity() {
  return new Map(all(`SELECT t.project_id AS id, MAX(MAX(t.created_at), COALESCE(MAX(h.created_at), '')) AS at
    FROM tasks t LEFT JOIN task_history h ON h.task_id = t.id GROUP BY t.project_id`).map(r => [r.id, r.at]));
}

export function listProjects(ctx, tasks = listVisible(ctx)) {
  const rows = all(`${BASE} ORDER BY p.kind = 'interno', p.code`).filter(p => canAccessProject(ctx.user, p.id, ctx.projects));
  const lim = healthLimits(), last = lastActivity(), ref = today(), quotes = quotesProgress(), waiting = notStartedProjects();
  return rows.map(p => {
    const summary = execSummary(tasks.filter(t => t.project_id === p.id)), schedule = projectSchedule(p.id);
    return { ...p, not_started: waiting.has(p.id), members: members(p.id), summary, schedule, quotes: quotes.get(p.id) || null, can_edit: canManageProject(ctx, p.id),
      health: p.kind === 'interno' ? null : projectHealth({ ...p, not_started: waiting.has(p.id) }, summary, schedule, localDate(last.get(p.id) || p.created_at), lim, ref) };
  });
}

export function getProject(ctx, id) {
  const p = one(`${BASE} WHERE p.id = ?`, id);
  if (!p || !canAccessProject(ctx.user, p.id, ctx.projects)) throw notFound('Projeto não encontrado.');
  const tasks = listVisible(ctx, 'WHERE t.project_id = ?', id);
  // Desempenho por responsável dentro do projeto
  const byUser = new Map();
  for (const t of tasks) {
    for (const u of responsiblesOf(t)) {
      const k = u.id || 0;
      if (!byUser.has(k)) byUser.set(k, { id: u.id, name: u.name, tasks: [] });
      byUser.get(k).tasks.push(t);
    }
  }
  // Líder direto com conferência atrasada neste projeto aparece mesmo sem tarefas próprias
  for (const t of tasks) if (t.review_leader_id && !byUser.has(t.review_leader_id)) byUser.set(t.review_leader_id, { id: t.review_leader_id, name: t.assignee_leader_name, tasks: [] });
  const people = [...byUser.values()].map(u => ({ id: u.id, name: u.name, summary: execSummary(u.tasks, { reviewTasks: u.id ? tasks.filter(t => t.review_leader_id === u.id) : [] }) }))
    .sort((a, b) => b.summary.total - a.summary.total);
  // Andamento por classificação (Grupo/Local/Etapa)
  const stages = listStages(id).map(s => ({ ...s, summary: execSummary(tasks.filter(t => t.stage_id === s.id)) }));
  return {
    ...p,
    not_started: isNotStarted(id),
    stages,
    trend: monthlyTrend(tasks),
    dist_by: rescheduleContributors(tasks),
    cancelled_count: listCancelled(ctx, 'WHERE t.project_id = ?', id).length,
    recurrences: listRecurrences(ctx, { project: id }),
    chronic_min: getSetting('chronic_reschedule_threshold'),
    members: members(id),
    summary: execSummary(tasks),
    schedule: projectSchedule(id),
    checklists: checklistDashboard(tasks, { ctx }),
    tasks,
    people,
    can_edit: canManageProject(ctx, id),
    can_create_task: !['concluido', 'cancelado'].includes(p.status),
  };
}

function readProjectBody(body, currentType = null, currentCompany = null) {
  const kind = body.kind === 'interno' ? 'interno' : 'obra';
  const d = {
    // Tipo do projeto (Configurações → Tipos de projeto); áreas internas não têm tipo
    type_id: kind === 'interno' ? null : validProjectTypeId(body.type_id, currentType),
    name: str(body.name, { max: 160, required: true, label: kind === 'interno' ? 'Nome da área' : 'Nome do projeto' }),
    // Área interna: cliente é a própria empresa
    client: kind === 'interno' ? (str(body.client, { max: 160, label: 'Cliente' }) || COMPANY_NAME) : str(body.client, { max: 160, required: true, label: 'Cliente' }),
    location: str(body.location, { max: 200, label: 'Local' }),
    description: str(body.description, { max: 3000, label: 'Descrição' }),
    status: oneOf(body.status, PROJECT_STATUSES, 'Status', 'planejamento'),
    start_date: date(body.start_date, 'Data de início'),
    end_date: date(body.end_date, 'Previsão de término'),
    actual_end_date: date(body.actual_end_date, 'Término real'),
    lead_id: intOrNull(body.lead_id),
    // Modelo de especialidades do check-list (Configurações)
    specialty_template_id: validTemplateId(body.specialty_template_id),
    // Local da obra para o calendário (feriados estaduais e municipais)
    uf: body.uf ? oneOf(String(body.uf).toUpperCase(), UFS, 'Estado') : null,
    municipio: str(body.municipio, { max: 120, label: 'Município' }) || null,
    ibge_code: intOrNull(body.ibge_code),
    // Controle de folha de campo: só obras marcadas aparecem na Folha de Campo
    field_control: kind === 'obra' && (body.field_control === true || body.field_control === 1 || body.field_control === '1' || body.field_control === 'on') ? 1 : 0,
    has_quotes: body.has_quotes === true || body.has_quotes === 1 || body.has_quotes === '1' || body.has_quotes === 'on' ? 1 : 0,
    // Lista Mestra de projetos (só obras)
    has_master_list: kind !== 'interno' && (body.has_master_list === true || body.has_master_list === 1 || body.has_master_list === '1' || body.has_master_list === 'on') ? 1 : 0,
    // Empresa do projeto (Configurações → Empresas)
    company_id: resolveCompany(body.company_id, currentCompany),
  };
  if (d.start_date && d.end_date && d.end_date < d.start_date) throw badRequest('A previsão de término deve ser posterior ao início.');
  if (d.lead_id && !one('SELECT id FROM users WHERE id = ? AND active = 1 AND is_external = 0', d.lead_id)) throw badRequest('Responsável técnico deve ser um usuário interno ativo.');
  const memberIds = [...new Set((Array.isArray(body.member_ids) ? body.member_ids : []).map(intOrNull).filter(Boolean))];
  for (const m of memberIds) if (!one('SELECT id FROM users WHERE id = ?', m)) throw badRequest('Integrante da equipe inválido.');
  return { d, memberIds };
}

// Obras: PRJ-001… · Áreas internas da empresa: INT-001…
export const COMPANY_NAME = 'Charão Engenharia e Construção';
function nextCode(kind = 'obra') {
  const prefix = kind === 'interno' ? 'INT' : 'PRJ';
  const r = one(`SELECT MAX(CAST(SUBSTR(code, 5) AS INTEGER)) AS n FROM projects WHERE code LIKE '${prefix}-%'`);
  return `${prefix}-${String((r?.n || 0) + 1).padStart(3, '0')}`;
}

// Cria uma única vez a área interna padrão, com departamentos como classificações e acesso para gestores
export function ensureInternalArea() {
  if (one(`SELECT value FROM app_settings WHERE key = 'internal_area_created'`)) return null;
  return tx(() => {
    const now = new Date().toISOString();
    const r = run(`INSERT INTO projects (code, name, client, description, status, kind, created_at, updated_at) VALUES (?,?,?,?, 'em_andamento', 'interno', ?, ?)`,
      nextCode('interno'), 'Charão — Interno', COMPANY_NAME, 'Tarefas internas da empresa, não vinculadas a obras. Use as classificações como departamentos.', now, now);
    const id = Number(r.lastInsertRowid);
    defaultStageId(id);
    ['Administrativo', 'Comercial', 'Financeiro', 'Equipamentos e manutenção', 'Pessoas (RH)', 'Segurança do trabalho']
      .forEach((n, i) => run('INSERT INTO project_stages (project_id, name, sort_order) VALUES (?,?,?)', id, n, i + 1));
    for (const g of all(`SELECT id FROM users WHERE role IN ('gestor','coordenador') AND access_scope <> 'total'`)) {
      run('INSERT OR IGNORE INTO user_project_access (user_id, project_id) VALUES (?,?)', g.id, id);
    }
    run(`INSERT INTO app_settings (key, value) VALUES ('internal_area_created', ?)`, String(id));
    audit(null, 'project', id, 'Área interna padrão criada', { nome: 'Charão — Interno', acesso: 'Administradores e Gestores' });
    return id;
  });
}

export function createProject(ctx, body, ip) {
  if (!canManageProject(ctx, null)) throw forbidden('Apenas administradores e gestores podem cadastrar projetos.');
  const { d, memberIds } = readProjectBody(body);
  // Sem empresa escolhida: a empresa de quem cria (se for de fora do grupo) ou a principal
  const cos = chosenCompanies(ctx.user);
  if (!d.company_id) d.company_id = companyRestriction(ctx) || (cos && !cos.has(defaultCompanyId()) ? one('SELECT company_id FROM users WHERE id = ?', ctx.user.id)?.company_id : null) || defaultCompanyId();
  if (cos && !cos.has(d.company_id)) throw badRequest('Escolha uma das empresas que você pode ver.');
  const kind = body.kind === 'interno' ? 'interno' : 'obra';
  return tx(() => {
    const code = nextCode(kind);
    const now = new Date().toISOString();
    const r = run(`INSERT INTO projects (code, name, client, location, description, status, start_date, end_date, actual_end_date,
      lead_id, specialty_template_id, uf, municipio, ibge_code, kind, type_id, field_control, has_quotes, has_master_list, company_id, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      code, d.name, d.client, d.location, d.description, d.status, d.start_date, d.end_date, d.actual_end_date, d.lead_id, d.specialty_template_id,
      d.uf, d.municipio, d.ibge_code, kind, d.type_id, d.field_control, d.has_quotes, d.has_master_list, d.company_id, ctx.user.id, now, now);
    const id = Number(r.lastInsertRowid);
    if (d.has_master_list) ensureProjectTypes(Number(r.lastInsertRowid));
    const teamLog = syncTeam(id, memberIds);
    defaultStageId(id);
    const stagesLog = syncStages(id, body.stages);
    // Quem cria um projeto (sem acesso total) recebe acesso a ele
    if (!isAdmin(ctx.user) && ctx.user.access_scope !== 'total') {
      run('INSERT OR IGNORE INTO user_project_access (user_id, project_id) VALUES (?,?)', ctx.user.id, id);
    }
    audit(ctx.user.id, 'project', id, 'Projeto criado', { code, name: d.name, ...(d.type_id ? { tipo: one('SELECT name FROM project_types WHERE id = ?', d.type_id)?.name } : {}), classificacoes: stagesLog?.criadas || [], equipe: teamLog?.incluidos || [] }, ip);
    return id;
  });
}

export function updateProject(ctx, id, body, ip) {
  const p = one('SELECT * FROM projects WHERE id = ?', id);
  if (!p || !canAccessProject(ctx.user, id, ctx.projects)) throw notFound('Projeto não encontrado.');
  if (!canManageProject(ctx, id)) throw forbidden('Você não pode editar este projeto.');
  const { d, memberIds } = readProjectBody({ ...p, ...body, kind: p.kind, member_ids: body.member_ids ?? members(id).map(m => m.id) }, p.type_id, p.company_id);
  if (!d.company_id) d.company_id = p.company_id || defaultCompanyId();
  { const cos = chosenCompanies(ctx.user); if (cos && d.company_id !== p.company_id && !cos.has(d.company_id)) throw badRequest('Escolha uma das empresas que você pode ver.'); }
  tx(() => {
    run(`UPDATE projects SET name=?, client=?, location=?, description=?, status=?, start_date=?, end_date=?, actual_end_date=?,
      lead_id=?, specialty_template_id=?, uf=?, municipio=?, ibge_code=?, type_id=?, field_control=?, has_quotes=?, has_master_list=?, company_id=?, updated_at=? WHERE id=?`,
      d.name, d.client, d.location, d.description, d.status, d.start_date, d.end_date, d.actual_end_date, d.lead_id, d.specialty_template_id,
      d.uf, d.municipio, d.ibge_code, d.type_id, d.field_control, d.has_quotes, d.has_master_list, d.company_id, new Date().toISOString(), id);
    if (d.has_master_list) ensureProjectTypes(id);
    const teamLog = body.member_ids !== undefined ? syncTeam(id, memberIds, members(id).map(m => m.id)) : null;
    const changed = Object.keys(d).filter(k => (d[k] ?? null) !== (p[k] ?? null));
    const stagesLog = syncStages(id, body.stages);
    // Início alterado: as atividades sem avanço só andam junto com a resposta Sim
    const moved = body.shift_tasks === 'sim' && d.start_date && d.start_date !== p.start_date ? applyStart(p, d.start_date, ctx.user.id) : null;
    audit(ctx.user.id, 'project', id, 'Projeto atualizado', { campos: changed, ...(moved ? { inicio_empurrou: moved } : {}), ...(stagesLog ? { classificacoes: stagesLog } : {}), ...(teamLog ? { equipe_e_acesso: teamLog } : {}) }, ip);
  });
}

// Dashboard: indicadores agrupados pelo tipo do projeto (obras; áreas internas e canceladas ficam de fora)
export function analysisByType(projects, units) {
  const obras = projects.filter(p => p.kind !== 'interno' && p.status !== 'cancelado');
  const types = all('SELECT id, name FROM project_types ORDER BY sort_order, id');
  const known = new Set(types.map(t => t.id));
  return [...types, { id: null, name: 'Sem tipo' }].map((t, order) => {
    const ps = obras.filter(p => (t.id === null ? !known.has(p.type_id) : p.type_id === t.id));
    const ids = new Set(ps.map(p => p.id));
    return {
      id: t.id,
      name: t.name,
      color_index: t.id === null ? -1 : order, // cor do tipo (mesma ordem da tela de Projetos)
      projects: ps.length,
      active_projects: ps.filter(p => ['planejamento', 'em_andamento', 'pausado'].includes(p.status)).length,
      done_projects: ps.filter(p => p.status === 'concluido').length,
      summary: execSummary(units.filter(u => ids.has(u.project_id))),
    };
  }).filter(t => t.projects);
}

export function projectAssignees(ctx, id) {
  if (!canAccessProject(ctx.user, id, ctx.projects)) throw notFound('Projeto não encontrado.');
  return usersWithProjectAccess(id);
}
