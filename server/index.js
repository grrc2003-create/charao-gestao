// Servidor HTTP — API REST + arquivos estáticos. Sem dependências externas (Node 22.5+).
import http from 'node:http';
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { db, migrate, ROOT, one } from './db.js';
import { Router, HttpError, send, readJson, badRequest, forbidden, intOrNull, str } from './lib/http.js';
import {
  authenticate, createSession, destroySession, sessionCookie, verifyPassword, clientIp,
  checkLoginRate, registerLoginFailure, clearLoginFailures, hashPassword, validatePasswordStrength,
} from './lib/auth.js';
import { seedDemo } from './demo-data.js';
import { accessContext, canAccessProject, canSeeUser, companyRestriction, visibleCompanies, isAdmin, requireAdmin, canManageSettings, isManagerRole, sectionsOf, hasSection, requireSection } from './lib/permissions.js';
import * as Tasks from './services/tasks.js';
import * as TaskAlerts from './services/task-alerts.js';
import * as Storage from './services/storage.js';
import { evolution } from './services/evolution.js';
import * as Projects from './services/projects.js';
import * as ProjectStart from './services/project-start.js';
import * as Users from './services/users.js';
import * as Reports from './services/reports.js';
import * as Settings from './services/settings.js';
import * as Contracts from './services/contracts.js';
import * as BmImport from './services/bm-import.js';
import * as Finance from './services/finance.js';
import * as FinanceImport from './services/finance-import.js';
import * as MaisControle from './services/mais-controle.js';
import * as TaskImport from './services/task-import.js';
import * as Companies from './services/companies.js';
import * as Signatures from './services/signatures.js';
import * as Calendar from './services/calendar.js';
import * as Deps from './services/dependencies.js';
import * as Recurrences from './services/recurrences.js';
import * as Checklist from './services/checklist.js';
import * as Kpis from './services/kpis.js';
import * as Weekly from './services/weekly-summary.js';
import * as ChecklistPlan from './services/checklist-plan.js';
import * as Records from './services/records.js';
import { projectHistory } from './services/history.js';
import * as Team from './services/team.js';
import * as Vacations from './services/vacations.js';
import * as CollectiveVacations from './services/collective-vacations.js';
import * as Absences from './services/absences.js';
import * as Quotes from './services/quotes.js';
import * as QuotesProd from './services/quotes-productivity.js';
import * as MasterList from './services/master-list.js';
import { myReceipts } from './services/my-receipts.js';
import { leaveHistory } from './services/leave-history.js';
import * as ProjectAlerts from './services/project-alerts.js';
import * as Processes from './services/processes.js';
import * as AiTools from './services/ai-tools.js';
import * as Payroll from './services/payroll.js';
import * as Field from './services/field.js';
import * as Stock from './services/stock.js';
import * as StockImport from './services/stock-import.js';
import * as Reimb from './services/reimbursements.js';
import * as Sales from './services/sales.js';
import { readStored } from './services/files.js';
import { audit, listAudit } from './services/audit.js';
import { countsInIndicators, rescheduleContributors, summarize, userStats, today, daysBetween, monthlyTrend, deadlineDetail, isDeadlineView } from './services/metrics.js';
import { all, run } from './db.js';
import { isResponsible, responsiblesOf, responsibleIds, inTeam } from './lib/responsibles.js';

migrate();
bootstrap();
// Uma vez: contratos existentes ganham o tipo pelo início do nome (ex.: "Fiscalização - …")
if (one('SELECT COUNT(*) AS n FROM users').n > 0 && !one(`SELECT value FROM app_settings WHERE key = 'contracts_classified'`)) {
  const changed = Contracts.classifyExistingContracts();
  db.prepare(`INSERT INTO app_settings (key, value) VALUES ('contracts_classified', ?)`).run(new Date().toISOString());
  if (changed.length) audit(null, 'contract', null, 'Tipo dos contratos existentes classificado pelo nome', { contratos: changed });
  console.log(`[init] tipo de ${changed.length} contrato(s) classificado pelo nome`);
}
// Uma vez: status e avanço das tarefas principais existentes passam a vir das subtarefas
if (one('SELECT COUNT(*) AS n FROM users').n > 0 && !one(`SELECT value FROM app_settings WHERE key = 'parent_status_synced'`)) {
  const changed = Tasks.syncAllParentStatus();
  db.prepare(`INSERT INTO app_settings (key, value) VALUES ('parent_status_synced', ?)`).run(new Date().toISOString());
  if (changed.length) audit(null, 'system', null, 'Status e avanço das tarefas principais calculados pelas subtarefas', { tarefas: changed });
  console.log(`[init] status/avanço de ${changed.length} tarefa(s) principal(is) recalculados pelas subtarefas${changed.length ? `: ${changed.join(', ')}` : ''}`);
}
// Alinhamento único: tarefas principais existentes passam a acompanhar as datas das subtarefas
if (one('SELECT COUNT(*) AS n FROM users').n > 0 && !one(`SELECT value FROM app_settings WHERE key = 'parent_dates_aligned'`)) {
  const changed = Tasks.alignAllParents();
  db.prepare(`INSERT INTO app_settings (key, value) VALUES ('parent_dates_aligned', ?)`).run(new Date().toISOString());
  if (changed.length) audit(null, 'system', null, 'Datas das tarefas principais alinhadas às subtarefas', { tarefas: changed.map(c => c.code) });
  console.log(`[init] datas de ${changed.length} tarefa(s) principal(is) alinhadas às subtarefas${changed.length ? `: ${changed.map(c => c.code).join(', ')}` : ''}`);
}
if (one('SELECT COUNT(*) AS n FROM users').n) { Projects.ensureInternalArea(); Contracts.ensureContractsArea(); Finance.ensureFinanceArea(); }

const PORT = Number(process.env.PORT || 3000);
const PUBLIC_DIR = path.join(ROOT, 'public');
// Modo demonstração: ligado no ambiente local; em produção só com DEMO=1
const DEMO = process.env.DEMO === '1' || (process.env.NODE_ENV !== 'production' && process.env.DEMO !== '0');

// Versão da interface (hash dos arquivos públicos): o navegador compara e recarrega quando há atualização
function computeAppVersion() {
  const h = crypto.createHash('sha1');
  const walk = dir => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p); else h.update(e.name).update(fs.readFileSync(p));
    }
  };
  walk(path.join(ROOT, 'public'));
  return h.digest('hex').slice(0, 12);
}
let APP_VERSION = computeAppVersion();
// Em desenvolvimento, recalcula a versão quando os arquivos mudam
if (process.env.NODE_ENV !== 'production') {
  // Arquivos temporários de editores podem sumir durante a leitura: ignora e mantém a versão anterior
  try { fs.watch(path.join(ROOT, 'public'), { recursive: true }, () => { try { APP_VERSION = computeAppVersion(); } catch { /* arquivo em edição */ } }); } catch { /* sem suporte */ }
}

// Primeiro início com banco vazio: cria o administrador inicial (ADMIN_EMAIL/ADMIN_PASSWORD)
// ou, se SEED_DEMO=1, carrega os dados de demonstração.
function bootstrap() {
  const email = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  const password = (process.env.ADMIN_PASSWORD || '').trim();
  if (one('SELECT COUNT(*) AS n FROM users').n > 0) {
    // Recuperação de acesso: ADMIN_RESET=1 redefine (ou cria) o administrador com ADMIN_EMAIL/ADMIN_PASSWORD
    if (process.env.ADMIN_RESET === '1' && email && password) {
      validatePasswordStrength(password);
      const existing = one('SELECT id FROM users WHERE email = ?', email);
      if (existing) {
        db.prepare(`UPDATE users SET password_hash = ?, role = 'admin', access_scope = 'total', active = 1, must_change_password = 0,
          updated_at = datetime('now') WHERE id = ?`).run(hashPassword(password), existing.id);
        db.prepare('DELETE FROM sessions WHERE user_id = ?').run(existing.id);
      } else {
        db.prepare(`INSERT INTO users (name, email, password_hash, role, access_scope, job_title)
          VALUES (?, ?, ?, 'admin', 'total', 'Administrador do sistema')`).run(process.env.ADMIN_NAME || 'Administrador', email, hashPassword(password));
      }
      audit(null, 'system', null, 'Acesso de administrador redefinido via ADMIN_RESET', { email });
      console.log(`[init] ADMIN_RESET: acesso do administrador redefinido para ${email}. Remova ADMIN_RESET e ADMIN_PASSWORD do ambiente.`);
    }
    return;
  }
  if (process.env.SEED_DEMO === '1') {
    const n = seedDemo();
    console.log(`[init] dados de demonstração carregados (${n.tasks} tarefas)`);
    return;
  }
  if (!email || !password) {
    console.warn('[init] banco vazio: defina ADMIN_EMAIL e ADMIN_PASSWORD para criar o primeiro administrador.');
    return;
  }
  validatePasswordStrength(password);
  db.prepare(`INSERT INTO users (name, email, password_hash, role, access_scope, job_title)
    VALUES (?, ?, ?, 'admin', 'total', 'Administrador do sistema')`).run(process.env.ADMIN_NAME || 'Administrador', email, hashPassword(password));
  audit(null, 'system', null, 'Administrador inicial criado', { email });
  console.log(`[init] administrador inicial criado: ${email}`);
}
const api = new Router();

// ---------- Autenticação ----------
api.post('/api/auth/login', async (req, res, { body }) => {
  const email = str(body.email, { max: 160, required: true, label: 'E-mail' }).toLowerCase();
  const password = String(body.password || '');
  const key = `${clientIp(req)}|${email}`;
  try { checkLoginRate(key); } catch (e) { console.warn(`[auth] login bloqueado temporariamente: ${email}`); throw e; }
  const u = one('SELECT * FROM users WHERE email = ?', email);
  if (!u || !u.active || !u.login_enabled || !verifyPassword(password, u.password_hash)) {
    registerLoginFailure(key);
    console.warn(`[auth] falha de login: ${email} (${!u ? 'usuário inexistente' : !u.active ? 'usuário inativo' : !u.login_enabled ? 'terceirizado sem acesso ao sistema' : 'senha incorreta'})`);
    audit(u?.id || null, 'auth', u?.id || null, 'Falha de login', { email }, clientIp(req));
    throw new HttpError(401, 'E-mail ou senha inválidos.');
  }
  clearLoginFailures(key);
  const token = createSession(u.id, req);
  db.prepare(`UPDATE users SET last_login_at = ? WHERE id = ?`).run(new Date().toISOString(), u.id);
  audit(u.id, 'auth', u.id, 'Login', null, clientIp(req));
  send(res, 200, { user: Users.me(u) }, { 'Set-Cookie': sessionCookie(token, req) });
}, { public: true });

api.post('/api/auth/logout', (req, res) => {
  destroySession(req);
  send(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie('', req, 0) });
}, { public: true });

api.get('/api/auth/me', (req, res, { user }) => send(res, 200, { user: Users.me(user), demo: DEMO }));
api.get('/api/health', (req, res) => send(res, 200, { ok: true }), { public: true });
api.get('/api/config', (req, res) => send(res, 200, { demo: DEMO, version: APP_VERSION }), { public: true });

api.post('/api/auth/password', (req, res, { user, body }) => {
  Users.changeOwnPassword(user, body, clientIp(req));
  send(res, 200, { ok: true });
});

// ---------- Dashboard e metadados ----------
// As tarefas por trás dos indicadores de prazo, com o mesmo universo de cada tela (na empresa, itens de check-list contam como tarefa)
api.get('/api/deadlines/tasks', (req, res, { ctx, query }) => {
  const scope = query.get('scope') || 'empresa', id = intOrNull(query.get('id'));
  const month = query.get('mes') || '', view = query.get('ver') || 'atrasadas';
  if (month && !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw badRequest('Mês inválido.');
  if (!isDeadlineView(view)) throw badRequest('Recorte inválido.');
  let units;
  if (scope === 'projeto') {
    requireSection(ctx.user, 'projetos');
    if (!id || !canAccessProject(ctx.user, id, ctx.projects)) throw new HttpError(404, 'Projeto não encontrado.');
    units = Tasks.listVisible(ctx, 'WHERE t.project_id = ?', id);
  } else if (scope === 'usuario') {
    if (id !== ctx.user.id && !hasSection(ctx.user, 'cadastro_usuarios')) requireSection(ctx.user, 'usuarios');
    if (!id || !canSeeUser(ctx, id)) throw new HttpError(404, 'Usuário não encontrado.');
    units = Tasks.listVisible(ctx).filter(t => isResponsible(t, id));
  } else if (scope === 'empresa') {
    requireSection(ctx.user, 'dashboard');
    const tasks = Tasks.listVisible(ctx);
    units = [...tasks, ...Checklist.checklistItemsAsSubtasks(tasks)];
  } else throw badRequest('Recorte inválido.');
  send(res, 200, deadlineDetail(units, { month, view }));
});

// Corrida dos indicadores: mês a mês, com o mesmo universo e as mesmas permissões de cada tela
api.get('/api/evolution', (req, res, { ctx, query }) => {
  const scope = query.get('scope') || 'empresa', id = intOrNull(query.get('id'));
  // Só é "Empresa" para quem enxerga a empresa toda; os demais comparam com o que podem ver
  const seesAll = isAdmin(ctx.user) || (ctx.projects === null && ctx.user.access_scope !== 'proprias');
  const companyLabel = seesAll ? 'Empresa' : 'Visível para você';
  const person = u => ({ id: u.id, name: u.name, job_title: u.job_title || null });
  if (scope === 'projeto') {
    requireSection(ctx.user, 'projetos');
    if (!id || !one('SELECT id FROM projects WHERE id = ?', id) || !canAccessProject(ctx.user, id, ctx.projects)) throw new HttpError(404, 'Projeto não encontrado.');
    const tasks = Tasks.listVisible(ctx, 'WHERE t.project_id = ?', id);
    const people = new Map();
    for (const t of tasks) {
      for (const u of responsiblesOf(t)) people.set(u.id || 0, { ...u, job_title: null });
      if (t.review_leader_id && !people.has(t.review_leader_id)) people.set(t.review_leader_id, { id: t.review_leader_id, name: t.assignee_leader_name, job_title: null });
    }
    return send(res, 200, { scope, ...evolution({ tasks, people: [...people.values()], overallLabel: 'Projeto' }) });
  }
  if (scope === 'usuario') {
    if (id !== ctx.user.id && !hasSection(ctx.user, 'cadastro_usuarios')) requireSection(ctx.user, 'usuarios');
    if (!id || !canSeeUser(ctx, id)) throw new HttpError(404, 'Usuário não encontrado.');
    const u = one('SELECT id, name, job_title FROM users WHERE id = ?', id);
    if (!u) throw new HttpError(404, 'Usuário não encontrado.');
    const all_ = Tasks.listVisible(ctx);
    return send(res, 200, { scope, ...evolution({ tasks: all_.filter(t => isResponsible(t, id)), overallTasks: all_, people: [person(u)], overallLabel: companyLabel }) });
  }
  if (scope !== 'empresa') throw badRequest('Recorte inválido.');
  requireSection(ctx.user, 'dashboard');
  const visible = Tasks.listVisible(ctx);
  let units = [...visible, ...Checklist.checklistItemsAsSubtasks(visible)];
  const ext = new Set(query.get('internos') === '1' ? all('SELECT id FROM users WHERE is_external = 1').map(u => u.id) : []);
  // "Sem terceirizados": quem não é da empresa de fato sai da corrida e do total
  if (query.get('internos') === '1') {
    units = units.filter(t => responsiblesOf(t).some(u => !ext.has(u.id)));
  }
  const counted = new Set(units.filter(countsInIndicators).flatMap(responsibleIds).filter(id => !ext.has(id)));
  const people = all('SELECT id, name, job_title FROM users WHERE active = 1 ORDER BY name').filter(u => counted.has(u.id) && canSeeUser(ctx, u.id)).map(person);
  send(res, 200, { scope, ...evolution({ tasks: units, people, overallLabel: companyLabel }) });
});

// Indicadores (KPIs): o administrador vê projetos e colaboradores; os demais, só a própria nota
api.get('/api/kpis', (req, res, { ctx, query }) => send(res, 200, Kpis.kpis(ctx, { period: query.get('periodo') || '3m', empresa: intOrNull(query.get('empresa')), onlyMe: query.get('so') === 'eu' })));
api.get('/api/dashboard', (req, res, { ctx, query }) => {
  requireSection(ctx.user, 'dashboard');
  // Filtro por empresa (empresa do projeto)
  const empresa = intOrNull(query.get('empresa'));
  const projCompany = empresa ? new Map(all('SELECT id, company_id FROM projects').map(p => [p.id, p.company_id])) : null;
  const tasks = Tasks.listVisible(ctx).filter(t => !empresa || projCompany.get(t.project_id) === empresa);
  // Indicadores: cada item de check-list conta como uma subtarefa
  const clItems = Checklist.checklistItemsAsSubtasks(tasks);
  const units = [...tasks, ...clItems];
  const projects = Projects.listProjects(ctx, units).filter(p => !empresa || p.company_id === empresa);
  const users = Users.listUsers(ctx, units).filter(u => u.active && u.stats.assigned > 0);
  const ref = today();
  const counted = tasks.filter(countsInIndicators);
  const upcoming = counted.filter(t => !t.delivered && t.due_date && t.due_date >= ref && daysBetween(ref, t.due_date) <= 7).slice(0, 8);
  const late = counted.filter(t => t.eff_status === 'atrasada').sort((a, b) => b.days_late - a.days_late).slice(0, 8);
  const visibleIds = new Set(tasks.map(t => t.id));
  const activity = all(`SELECT h.task_id, h.action, h.details, h.created_at, u.name AS user_name, t.code, t.title
    FROM task_history h JOIN tasks t ON t.id = h.task_id LEFT JOIN users u ON u.id = h.user_id ORDER BY h.id DESC LIMIT 200`)
    .filter(h => visibleIds.has(h.task_id)).slice(0, 10);
  const map = new Map(all('SELECT id, name, role, manager_id FROM users').map(u => [u.id, u]));
  const team = [...ctx.team];
  send(res, 200, {
    summary: summarize(units),
    checklist_items: clItems.length,
    trend: monthlyTrend(units),
    dist_by: rescheduleContributors(units),
    chronic_min: Settings.getSetting('chronic_reschedule_threshold'),
    // Tarefas com mais atrasos/repactuações (atenção)
    deadline_watch: counted.filter(t => t.late_episodes > 1 || t.chronic)
      .sort((a, b) => b.late_episodes - a.late_episodes || b.reschedule_count - a.reschedule_count).slice(0, 6),
    projects: projects.filter(p => p.status !== 'cancelado' && p.kind !== 'interno'),
    internal_areas: projects.filter(p => p.kind === 'interno' && p.status !== 'cancelado'),
    by_type: Projects.analysisByType(projects, units),
    users,
    upcoming,
    late,
    activity,
    me: userStats(ctx.user, units, map),
    team_summary: team.length ? summarize(units.filter(t => inTeam(t, ctx.team))) : null,
    team_size: team.length,
    my_checklist: Checklist.myPendingItems(ctx),
    checklists: Checklist.checklistDashboard(tasks, { ctx }),
    empresa,
  });
});

api.get('/api/meta', (req, res, { ctx }) => {
  const projects = all(`SELECT id, code, name, status, kind, specialty_template_id, company_id FROM projects ORDER BY kind = 'interno', code`)
    .filter(p => ctx.projects === null || ctx.projects.has(p.id))
    .map(p => ({ ...p, stages: all('SELECT id, name, is_default FROM project_stages WHERE project_id = ? ORDER BY is_default DESC, sort_order, id', p.id),
      specialties: Settings.specialtiesOf(p.specialty_template_id) }));
  const users = all(`SELECT id, name, role, job_title, active, manager_id, is_external, company, company_id, login_enabled FROM users ORDER BY name`).filter(u => canSeeUser(ctx, u.id));
  // Para filtros de tarefas também listamos responsáveis visíveis nas tarefas (sem dados pessoais)
  const assignees = new Map();
  for (const t of Tasks.listVisible(ctx)) for (const u of responsiblesOf(t)) if (u.id) assignees.set(u.id, u);
  send(res, 200, {
    projects, users,
    health_limits: Projects.healthLimits(),
    // Empresas (Configurações → Empresas): seleção no cadastro de pessoas e projetos e filtros
    companies: Companies.listCompanies().filter(c => { const v = visibleCompanies(ctx); return !v || v.has(c.id); }).map(c => ({ id: c.id, name: c.name, kind: c.kind, is_default: c.is_default })),
    // Todas as empresas (administrador): marcar no cadastro as empresas que cada pessoa pode ver
    ...(isAdmin(ctx.user) ? { companies_all: Companies.listCompanies({ includeInactive: true }).map(c => ({ id: c.id, name: c.name, kind: c.kind, active: c.active })) } : {}),
    my_company: companyRestriction(ctx),
    // Logo do sistema para quem está usando: o da empresa da pessoa (se tiver); senão, o padrão
    brand: Companies.brandFor(one('SELECT company_id FROM users WHERE id = ?', ctx.user.id)),
    // Especialidades de todos os modelos (usadas quando a obra ainda não tem modelo escolhido)
    specialties_all: [...new Set(Settings.listSpecialtyTemplates().flatMap(t => t.items))],
    assignees: [...assignees.values()].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')),
    managers: users.filter(u => all('SELECT 1 FROM users WHERE manager_id = ? LIMIT 1', u.id).length),
    can: {
      manage_users: hasSection(ctx.user, 'cadastro_usuarios'),
      // Tela de entrada: Meu painel ou Visão da empresa (se a seção estiver liberada)
      home: ctx.user.home === 'empresa' && hasSection(ctx.user, 'dashboard') ? 'empresa' : 'pessoal',
      manage_projects: isAdmin(ctx.user) || isManagerRole(ctx.user),
      weekly_team: Weekly.canSeeTeam(ctx),
      view_audit: hasSection(ctx.user, 'auditoria'),
      sections: [...sectionsOf(ctx.user)],
      manage_settings: canManageSettings(ctx.user),
      contracts: Contracts.canContracts(ctx.user),
      sales: Sales.canSales(ctx.user),
      finance: Finance.canFinance(ctx.user),
      edit_processes: Processes.canEditProcesses(ctx.user),
      approve_processes: Processes.canApproveProcesses(ctx.user),
      payroll: Payroll.canPayroll(ctx.user),
      field: Field.canUseField(ctx),
      stock: Stock.canStock(ctx.user),
      suppliers: Quotes.canSuppliers(ctx),
      field_money: Field.canFieldMoney(ctx.user),
    },
    // Fotos de perfil (id → versão), para trocar as iniciais pela foto
    avatars: Users.avatarMap(),
  });
});

// ---------- Gestão da Equipe: organograma, cadastro da equipe e férias ----------
api.get('/api/team/org', (req, res, { ctx, query }) => send(res, 200, Team.orgChart(ctx, { inactive: query.get('inativos') === '1' })));
api.put('/api/team/:id/manager', (req, res, { ctx, params, body }) => send(res, 200, Team.moveManager(ctx, intOrNull(params.id), body, clientIp(req))));
api.get('/api/team', (req, res, { ctx }) => send(res, 200, Team.listTeam(ctx)));
api.post('/api/team', (req, res, { ctx, body }) => send(res, 201, Team.createMember(ctx, body, clientIp(req))));
api.get('/api/team/:id', (req, res, { ctx, params }) => send(res, 200, Team.getMember(ctx, intOrNull(params.id))));
api.put('/api/team/:id', (req, res, { ctx, params, body }) => send(res, 200, Team.updateMember(ctx, intOrNull(params.id), body, clientIp(req))));
// ---------- Processos da Empresa (leitura: todos; edição: seção processos) ----------
api.get('/api/processes', (req, res, { ctx, query }) => send(res, 200, Processes.listProcesses(ctx, { archived: query.get('arquivados') === '1' })));
api.get('/api/processes/manual', (req, res, { ctx }) => send(res, 200, Processes.processManual(ctx)));
api.post('/api/processes', (req, res, { ctx, body }) => send(res, 201, Processes.createProcess(ctx, body, clientIp(req))));
api.get('/api/processes/:id', (req, res, { ctx, params, query }) => send(res, 200, Processes.getProcess(ctx, intOrNull(params.id), { view: query.get('ver') || '' })));
api.put('/api/processes/:id', (req, res, { ctx, params, body }) => send(res, 200, Processes.saveDraft(ctx, intOrNull(params.id), body, clientIp(req))));
api.delete('/api/processes/:id', (req, res, { ctx, params }) => send(res, 200, Processes.removeProcess(ctx, intOrNull(params.id), clientIp(req))));
api.post('/api/processes/:id/files', (req, res, { ctx, params, body }) => send(res, 200, Processes.addProcessFiles(ctx, intOrNull(params.id), body)));
api.delete('/api/processes/:id/files/:fid', (req, res, { ctx, params }) => send(res, 200, Processes.removeProcessFile(ctx, intOrNull(params.id), intOrNull(params.fid))));
api.post('/api/processes/:id/:action', (req, res, { ctx, params, body }) => send(res, 200, Processes.processAction(ctx, intOrNull(params.id), params.action, body, clientIp(req))));
// ---------- Ferramentas de Gestão: ferramentas de IA, skills e orientações (leitura: seção ferramentas) ----------
api.get('/api/ai-tools', (req, res, { ctx }) => send(res, 200, AiTools.listTools(ctx)));
api.post('/api/ai-tools', (req, res, { ctx, body }) => send(res, 201, AiTools.createTool(ctx, body, clientIp(req))));
api.put('/api/ai-tool-types', (req, res, { ctx, body }) => send(res, 200, AiTools.saveTypes(ctx, body, clientIp(req))));
api.get('/api/ai-tools/:id', (req, res, { ctx, params }) => send(res, 200, AiTools.getTool(ctx, intOrNull(params.id))));
api.put('/api/ai-tools/:id', (req, res, { ctx, params, body }) => send(res, 200, AiTools.updateTool(ctx, intOrNull(params.id), body, clientIp(req))));
api.post('/api/ai-tools/:id/archive', (req, res, { ctx, params, body }) => send(res, 200, AiTools.archiveTool(ctx, intOrNull(params.id), body, clientIp(req))));
api.delete('/api/ai-tools/:id', (req, res, { ctx, params }) => send(res, 200, AiTools.removeTool(ctx, intOrNull(params.id), clientIp(req))));
api.post('/api/ai-tools/:id/files', (req, res, { ctx, params, body }) => send(res, 200, AiTools.addToolFiles(ctx, intOrNull(params.id), body, clientIp(req))));
api.delete('/api/ai-tools/:id/files/:fid', (req, res, { ctx, params }) => send(res, 200, AiTools.removeToolFile(ctx, intOrNull(params.id), intOrNull(params.fid), clientIp(req))));
api.get('/api/ai-tool-files/:id', (req, res, { ctx, params }) => sendFile(req, res, AiTools.toolFileForUser(ctx, intOrNull(params.id))));

api.get('/api/process-files/:id', (req, res, { ctx, params }) => sendFile(req, res, Processes.processFileForUser(ctx, intOrNull(params.id))));
// ---------- Folha de Campo: diárias e empreitadas por obra ----------
// ---------- Almoxarifado e Ferramentaria ----------
api.get('/api/almox/summary', (req, res, { ctx }) => send(res, 200, Stock.summary(ctx)));
api.get('/api/almox/form-data', (req, res, { ctx }) => send(res, 200, Stock.formData(ctx)));
api.get('/api/almox/materials', (req, res, { ctx, query }) => send(res, 200, Stock.materialsView(ctx, { local: query.get('local') })));
api.post('/api/almox/materials', (req, res, { ctx, body }) => send(res, 201, Stock.createMaterial(ctx, body, clientIp(req))));
api.put('/api/almox/materials/:id', (req, res, { ctx, params, body }) => send(res, 200, Stock.updateMaterial(ctx, intOrNull(params.id), body, clientIp(req))));
api.post('/api/almox/ops', (req, res, { ctx, body }) => send(res, 201, Stock.createOp(ctx, body, clientIp(req))));
api.post('/api/almox/ops/:id/reverse', (req, res, { ctx, params, body }) => send(res, 200, Stock.reverseOp(ctx, intOrNull(params.id), body, clientIp(req))));
api.post('/api/almox/shipments/:id/receive', (req, res, { ctx, params, body }) => send(res, 201, Stock.receiveShipment(ctx, intOrNull(params.id), body, clientIp(req))));
api.get('/api/almox/tools', (req, res, { ctx, query }) => send(res, 200, Stock.listTools(ctx, { local: query.get('local'), q: query.get('q'), situacao: query.get('situacao') })));
api.post('/api/almox/tools', (req, res, { ctx, body }) => send(res, 201, Stock.createTool(ctx, body, clientIp(req))));
api.get('/api/almox/tools/:id', (req, res, { ctx, params }) => send(res, 200, Stock.toolDetail(ctx, intOrNull(params.id))));
api.put('/api/almox/tools/:id', (req, res, { ctx, params, body }) => send(res, 200, Stock.updateTool(ctx, intOrNull(params.id), body, clientIp(req))));
api.get('/api/almox/tools/:id/photo', (req, res, { ctx, params }) => sendFile(req, res, Stock.toolPhoto(ctx, intOrNull(params.id))));
api.post('/api/almox/tools/:id/arrive', (req, res, { ctx, params, body }) => send(res, 200, Stock.arriveTool(ctx, intOrNull(params.id), body, clientIp(req))));
api.post('/api/almox/tools/:id/loan', (req, res, { ctx, params, body }) => send(res, 201, Stock.loanTool(ctx, intOrNull(params.id), body, clientIp(req))));
api.get('/api/almox/import/template', (req, res, { ctx }) => send(res, 200, StockImport.templateXlsx(ctx), {
  'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': 'attachment; filename="almoxarifado-modelo.xlsx"' }));
api.post('/api/almox/import/preview', (req, res, { ctx, body }) => send(res, 200, StockImport.previewImport(ctx, body)));
api.post('/api/almox/import', (req, res, { ctx, body }) => send(res, 200, StockImport.applyImport(ctx, body, clientIp(req))));
api.post('/api/almox/tools/:id/transfer', (req, res, { ctx, params, body }) => send(res, 200, Stock.transferToolToSede(ctx, intOrNull(params.id), body, clientIp(req))));
api.post('/api/almox/tools/:id/release', (req, res, { ctx, params, body }) => send(res, 200, Stock.releaseTool(ctx, intOrNull(params.id), body, clientIp(req))));
api.post('/api/almox/loans/:id/return', (req, res, { ctx, params, body }) => send(res, 200, Stock.returnLoan(ctx, intOrNull(params.id), body, clientIp(req))));
api.get('/api/almox/history', (req, res, { ctx, query }) => send(res, 200, Stock.history(ctx, Object.fromEntries(['de', 'ate', 'local', 'tipo', 'material', 'ferramenta', 'pessoa'].map(k => [k, query.get(k)])))));

api.get('/api/field/workers', (req, res, { ctx }) => send(res, 200, Field.listWorkers(ctx)));
api.post('/api/field/workers', (req, res, { ctx, body }) => send(res, 201, Field.createWorker(ctx, body, clientIp(req))));
api.put('/api/field/workers/:id', (req, res, { ctx, params, body }) => send(res, 200, Field.updateWorker(ctx, intOrNull(params.id), body, clientIp(req))));
api.post('/api/field/roles', (req, res, { ctx, body }) => send(res, 201, Field.createRole(ctx, body, clientIp(req))));
api.put('/api/field/roles/:id', (req, res, { ctx, params, body }) => send(res, 200, Field.updateRole(ctx, intOrNull(params.id), body, clientIp(req))));
api.delete('/api/field/roles/:id', (req, res, { ctx, params }) => send(res, 200, Field.deleteRole(ctx, intOrNull(params.id), clientIp(req))));
api.get('/api/field/contracts', (req, res, { ctx, query }) => send(res, 200, Field.listContracts(ctx, intOrNull(query.get('obra')))));
api.post('/api/field/contracts', (req, res, { ctx, body }) => send(res, 201, Field.createContract(ctx, body, clientIp(req))));
api.put('/api/field/contracts/:id', (req, res, { ctx, params, body }) => send(res, 200, Field.updateContract(ctx, intOrNull(params.id), body, clientIp(req))));
api.get('/api/field/labor', (req, res, { ctx, query }) => send(res, 200, Field.laborContract(ctx, intOrNull(query.get('obra')))));
api.put('/api/field/labor', (req, res, { ctx, body }) => send(res, 200, Field.saveLaborContract(ctx, body, clientIp(req))));
api.delete('/api/field/labor/:obra', (req, res, { ctx, params }) => send(res, 200, Field.deleteLaborContract(ctx, intOrNull(params.obra), clientIp(req))));
api.post('/api/field/labor/entries', (req, res, { ctx, body }) => send(res, 201, Field.addLaborEntry(ctx, body, clientIp(req))));
api.put('/api/field/labor-entries/:id', (req, res, { ctx, params, body }) => send(res, 200, Field.updateLaborEntry(ctx, intOrNull(params.id), body, clientIp(req))));
api.delete('/api/field/labor-entries/:id', (req, res, { ctx, params }) => send(res, 200, Field.deleteLaborEntry(ctx, intOrNull(params.id), clientIp(req))));
api.delete('/api/field/labor-entries/:id/files/:fid', (req, res, { ctx, params }) => send(res, 200, Field.removeLaborEntryFile(ctx, intOrNull(params.id), intOrNull(params.fid), clientIp(req))));
api.get('/api/field-labor-files/:id', (req, res, { ctx, params }) => sendFile(req, res, Field.laborFileForUser(ctx, intOrNull(params.id))));
api.put('/api/field/sheets/:id/off-contract', (req, res, { ctx, params, body }) => send(res, 200, Field.setSheetOffContract(ctx, intOrNull(params.id), body, clientIp(req))));
api.put('/api/field/sheets/:id/payer', (req, res, { ctx, params, body }) => send(res, 200, Field.setSheetPayer(ctx, intOrNull(params.id), body, clientIp(req))));
api.put('/api/field/sheets/:id/measurement', (req, res, { ctx, params, body }) => send(res, 200, Field.setSheetMeasurement(ctx, intOrNull(params.id), body, clientIp(req))));
api.get('/api/field/sheets', (req, res, { ctx, query }) => send(res, 200, Field.listSheets(ctx, intOrNull(query.get('obra')))));
api.post('/api/field/sheets', (req, res, { ctx, body }) => send(res, 201, Field.createSheet(ctx, body, clientIp(req))));
api.get('/api/field/sheets/:id', (req, res, { ctx, params }) => send(res, 200, Field.getSheet(ctx, intOrNull(params.id))));
api.put('/api/field/sheets/:id', (req, res, { ctx, params, body }) => send(res, 200, Field.saveSheet(ctx, intOrNull(params.id), body, clientIp(req))));
api.delete('/api/field/sheets/:id', (req, res, { ctx, params }) => send(res, 200, Field.deleteSheet(ctx, intOrNull(params.id), clientIp(req))));
api.post('/api/field/sheets/:id/close', (req, res, { ctx, params, body }) => send(res, 200, Field.closeSheet(ctx, intOrNull(params.id), body, clientIp(req))));
api.put('/api/field/sheets/:id/period', (req, res, { ctx, params, body }) => send(res, 200, Field.setSheetPeriod(ctx, intOrNull(params.id), body, clientIp(req))));
api.post('/api/field/sheets/:id/reopen', (req, res, { ctx, params, body }) => send(res, 200, Field.reopenSheet(ctx, intOrNull(params.id), body, clientIp(req))));
api.get('/api/field/analysis', (req, res, { ctx, query }) => send(res, 200, Field.analysis(ctx, { from: query.get('de'), to: query.get('ate'), obra: intOrNull(query.get('obra')) })));
api.get('/api/field/payments', (req, res, { ctx, query }) => send(res, 200, Field.payments(ctx, intOrNull(query.get('obra')), query.get('pagos') === '1')));
api.post('/api/field/paid', (req, res, { ctx, body }) => send(res, 200, Field.markPaid(ctx, body, clientIp(req))));
api.get('/api/field-pay-files/:id', (req, res, { ctx, params }) => sendFile(req, res, Field.payFileForUser(ctx, intOrNull(params.id))));
api.get('/api/field/summary', (req, res, { ctx, query }) => send(res, 200, Field.summary(ctx, intOrNull(query.get('obra')))));
// Medição do terceiro (BM) x folhas da obra
api.get('/api/field/measurements', (req, res, { ctx, query }) => send(res, 200, Field.listMeasurements(ctx, intOrNull(query.get('obra')))));
api.post('/api/field/measurements', (req, res, { ctx, body }) => send(res, 201, Field.createMeasurement(ctx, body, clientIp(req))));
api.put('/api/field/measurements/:id', (req, res, { ctx, params, body }) => send(res, 200, Field.updateMeasurement(ctx, intOrNull(params.id), body, clientIp(req))));
api.delete('/api/field/measurements/:id', (req, res, { ctx, params }) => send(res, 200, Field.deleteMeasurement(ctx, intOrNull(params.id), clientIp(req))));
api.post('/api/field/measurements/:id/files', (req, res, { ctx, params, body }) => send(res, 200, Field.addMeasurementFilesApi(ctx, intOrNull(params.id), body, clientIp(req))));
api.delete('/api/field/measurements/:id/files/:fid', (req, res, { ctx, params }) => send(res, 200, Field.removeMeasurementFile(ctx, intOrNull(params.id), intOrNull(params.fid), clientIp(req))));
// Dívidas anteriores da obra
api.get('/api/field/debts', (req, res, { ctx, query }) => send(res, 200, Field.listDebts(ctx, intOrNull(query.get('obra')))));
api.post('/api/field/debts', (req, res, { ctx, body }) => send(res, 201, Field.createDebt(ctx, body, clientIp(req))));
api.put('/api/field/debts/:id', (req, res, { ctx, params, body }) => send(res, 200, Field.updateDebt(ctx, intOrNull(params.id), body, clientIp(req))));
api.post('/api/field/debts/:id/settle', (req, res, { ctx, params, body }) => send(res, 200, Field.settleDebt(ctx, intOrNull(params.id), body, clientIp(req))));
api.delete('/api/field/debts/:id', (req, res, { ctx, params }) => send(res, 200, Field.deleteDebt(ctx, intOrNull(params.id), clientIp(req))));
api.delete('/api/field/debts/:id/files/:fid', (req, res, { ctx, params }) => send(res, 200, Field.removeDebtFile(ctx, intOrNull(params.id), intOrNull(params.fid), clientIp(req))));
api.get('/api/field-debt-files/:id', (req, res, { ctx, params }) => sendFile(req, res, Field.debtFileForUser(ctx, intOrNull(params.id))));
api.get('/api/field-measurement-files/:id', (req, res, { ctx, params }) => sendFile(req, res, Field.measurementFileForUser(ctx, intOrNull(params.id))));

// ---------- Folha (Administrativa): seção folha ----------
api.get('/api/payroll/people', (req, res, { ctx }) => send(res, 200, Payroll.listPeople(ctx)));
api.post('/api/payroll/people', (req, res, { ctx, body }) => send(res, 201, Payroll.createPerson(ctx, body, clientIp(req))));
api.get('/api/payroll/people/:id', (req, res, { ctx, params }) => send(res, 200, Payroll.getPerson(ctx, intOrNull(params.id))));
api.put('/api/payroll/people/:id', (req, res, { ctx, params, body }) => send(res, 200, Payroll.updatePerson(ctx, intOrNull(params.id), body, clientIp(req))));
api.get('/api/payroll/summary', (req, res, { ctx }) => send(res, 200, Payroll.payrollSummary(ctx)));
api.get('/api/payroll/months', (req, res, { ctx }) => send(res, 200, Payroll.listMonths(ctx)));
api.post('/api/payroll/months', (req, res, { ctx, body }) => send(res, 201, Payroll.createMonth(ctx, body, clientIp(req))));
api.get('/api/payroll/months/:id', (req, res, { ctx, params }) => send(res, 200, Payroll.getMonth(ctx, intOrNull(params.id))));
api.put('/api/payroll/months/:id', (req, res, { ctx, params, body }) => send(res, 200, Payroll.updateMonth(ctx, intOrNull(params.id), body, clientIp(req))));
api.delete('/api/payroll/months/:id', (req, res, { ctx, params }) => send(res, 200, Payroll.deleteMonth(ctx, intOrNull(params.id), clientIp(req))));
api.post('/api/payroll/months/:id/people', (req, res, { ctx, params, body }) => send(res, 200, Payroll.addPeopleToMonth(ctx, intOrNull(params.id), body)));
api.post('/api/payroll/months/:id/close', (req, res, { ctx, params }) => send(res, 200, Payroll.closeMonth(ctx, intOrNull(params.id), clientIp(req))));
api.post('/api/payroll/months/:id/reopen', (req, res, { ctx, params }) => send(res, 200, Payroll.reopenMonth(ctx, intOrNull(params.id), clientIp(req))));
api.post('/api/payroll/months/:id/paid', (req, res, { ctx, params, body }) => send(res, 200, Payroll.markPaid(ctx, intOrNull(params.id), body, clientIp(req))));
api.get('/api/payroll-pay-files/:id', (req, res, { ctx, params }) => sendFile(req, res, Payroll.payFileForUser(ctx, intOrNull(params.id))));
api.put('/api/payroll/entries/:id', (req, res, { ctx, params, body }) => send(res, 200, Payroll.updateEntry(ctx, intOrNull(params.id), body, clientIp(req))));
api.put('/api/payroll/entries/:id/invoice', (req, res, { ctx, params, body }) => send(res, 200, Payroll.saveInvoice(ctx, intOrNull(params.id), body, clientIp(req))));
api.delete('/api/payroll/entries/:id/invoice', (req, res, { ctx, params }) => send(res, 200, Payroll.deleteInvoice(ctx, intOrNull(params.id), clientIp(req))));
api.get('/api/payroll-invoices/:id/file', (req, res, { ctx, params }) => sendFile(req, res, Payroll.invoiceFile(ctx, intOrNull(params.id))));
api.get('/api/me/invoices', (req, res, { ctx }) => send(res, 200, Payroll.myPendingInvoices(ctx)));
api.delete('/api/payroll/entries/:id', (req, res, { ctx, params }) => send(res, 200, Payroll.removeEntry(ctx, intOrNull(params.id))));
// ---------- Reembolsos (Meu painel → Folha) ----------
// ---------- Assinatura eletrônica dos documentos ----------
api.post('/api/signatures/query', (req, res, { ctx, body }) => send(res, 200, Signatures.querySignatures(ctx, body.items)));
api.get('/api/signatures/signers', (req, res, { ctx }) => send(res, 200, Signatures.signers(ctx)));
api.post('/api/signatures', (req, res, { ctx, body }) => send(res, 201, Signatures.signDocument(ctx, body, { ip: clientIp(req), ua: req.headers['user-agent'] })));
api.post('/api/signatures/:id/remove', (req, res, { ctx, params, body }) => send(res, 200, Signatures.removeSignature(ctx, intOrNull(params.id), body, clientIp(req))));
api.get('/api/signatures/:id/image', (req, res, { ctx, params }) => sendFile(req, res, Signatures.signatureImage(ctx, intOrNull(params.id))));
api.get('/api/me/signature', (req, res, { ctx }) => send(res, 200, Signatures.mySignature(ctx)));
// Resumo semanal do Charão (sempre o da própria pessoa)
api.get('/api/me/weekly', (req, res, { ctx }) => send(res, 200, Weekly.weeklySummary(ctx)));
api.get('/api/weekly-team', (req, res, { ctx, query }) => send(res, 200, Weekly.teamWeekly(ctx, { everyone: query.get('todos') === '1' })));
api.get('/api/weekly-team/:id', (req, res, { ctx, params }) => send(res, 200, Weekly.personWeekly(ctx, intOrNull(params.id))));
api.get('/api/me/weekly/status', (req, res, { ctx }) => send(res, 200, Weekly.weeklyStatus(ctx)));
api.post('/api/me/weekly/seen', (req, res, { ctx }) => send(res, 200, Weekly.markWeeklySeen(ctx)));
// Preferências pessoais: reações do Charão às telas (os avisos de tarefas continuam)
api.put('/api/me/prefs', (req, res, { ctx, body }) => {
  if (!('charao_reactions' in body)) throw badRequest('Nada para salvar.');
  const on = [true, 1, '1', 'true', 'on'].includes(body.charao_reactions) ? 1 : 0;
  run('UPDATE users SET charao_reactions = ? WHERE id = ?', on, ctx.user.id);
  send(res, 200, { charao_reactions: on });
});
api.put('/api/me/signature', (req, res, { ctx, body }) => send(res, 200, Signatures.saveMySignature(ctx, body, clientIp(req))));
api.delete('/api/me/signature', (req, res, { ctx, body }) => send(res, 200, Signatures.removeMySignature(ctx, clientIp(req), body || {})));
api.delete('/api/me/signature/request', (req, res, { ctx }) => send(res, 200, Signatures.cancelMySignatureRequest(ctx, clientIp(req))));
api.get('/api/signature-requests', (req, res, { ctx }) => send(res, 200, Signatures.signatureRequests(ctx)));
api.get('/api/signature-requests/:id/image', (req, res, { ctx, params, query }) => sendFile(req, res, Signatures.signatureRequestImage(ctx, intOrNull(params.id), query?.get?.('atual') === '1')));
api.post('/api/signature-requests/:id/decide', (req, res, { ctx, params, body }) => send(res, 200, Signatures.decideSignatureRequest(ctx, intOrNull(params.id), body, clientIp(req))));
api.get('/api/me/signature/image', (req, res, { ctx }) => sendFile(req, res, Signatures.mySignatureImage(ctx)));
api.get('/api/me/receipts', (req, res, { ctx }) => send(res, 200, myReceipts(ctx)));
api.get('/api/me/receipts/folha/:id', (req, res, { ctx, params }) => send(res, 200, Payroll.myPayrollMonth(ctx, intOrNull(params.id))));
api.get('/api/reimbursements/me', (req, res, { ctx }) => send(res, 200, Reimb.myReimbursements(ctx)));
api.post('/api/reimbursements', (req, res, { ctx, body }) => send(res, 201, Reimb.createReimbursement(ctx, body, clientIp(req))));
api.post('/api/reimbursements/:id/cancel', (req, res, { ctx, params }) => send(res, 200, Reimb.cancelReimbursement(ctx, intOrNull(params.id), clientIp(req))));
api.get('/api/reimbursements/pending', (req, res, { ctx }) => send(res, 200, Reimb.listForPayroll(ctx)));
api.post('/api/reimbursements/:id/include', (req, res, { ctx, params, body }) => send(res, 200, Payroll.getMonth(ctx, Reimb.includeReimbursement(ctx, intOrNull(params.id), body?.entry_id, clientIp(req)))));
api.post('/api/reimbursements/:id/release', (req, res, { ctx, params }) => send(res, 200, Payroll.getMonth(ctx, Reimb.releaseReimbursement(ctx, intOrNull(params.id), clientIp(req)))));
api.post('/api/reimbursements/:id/reject', (req, res, { ctx, params, body }) => send(res, 200, Reimb.rejectReimbursement(ctx, intOrNull(params.id), body, clientIp(req))));
api.get('/api/reimbursement-files/:id', (req, res, { ctx, params }) => sendFile(req, res, Reimb.reimbursementFileForUser(ctx, intOrNull(params.id))));
api.get('/api/suppliers', (req, res, { ctx }) => send(res, 200, Quotes.listSuppliers(ctx)));
api.get('/api/suppliers/directory', (req, res, { ctx }) => send(res, 200, Quotes.supplierDirectory(ctx)));
api.get('/api/suppliers/search', (req, res, { ctx, query }) => send(res, 200, Quotes.searchQuotedItems(ctx, String(query.get('q') || '').slice(0, 200))));
api.get('/api/suppliers/:id/history', (req, res, { ctx, params }) => send(res, 200, Quotes.supplierHistory(ctx, intOrNull(params.id))));
api.post('/api/suppliers', (req, res, { ctx, body }) => send(res, 201, Quotes.saveSupplier(ctx, null, body, clientIp(req))));
api.put('/api/suppliers/:id', (req, res, { ctx, params, body }) => send(res, 200, Quotes.saveSupplier(ctx, intOrNull(params.id), body, clientIp(req))));
api.get('/api/projects/:id/alerts', (req, res, { ctx, params }) => send(res, 200, ProjectAlerts.getAlerts(ctx, intOrNull(params.id))));
api.put('/api/projects/:id/alerts', (req, res, { ctx, params, body }) => send(res, 200, ProjectAlerts.saveAlerts(ctx, intOrNull(params.id), body, clientIp(req))));
api.get('/api/projects/:id/quotes', (req, res, { ctx, params }) => send(res, 200, Quotes.projectQuotes(ctx, intOrNull(params.id))));
api.get('/api/projects/:id/quotes/productivity', (req, res, { ctx, params, query }) => send(res, 200, QuotesProd.productivity(ctx, intOrNull(params.id), query)));
api.get('/api/projects/:id/quotes/productivity/detail', (req, res, { ctx, params, query }) => send(res, 200, QuotesProd.productivityDetail(ctx, intOrNull(params.id), query)));
api.get('/api/projects/:id/quotes/productivity/pending', (req, res, { ctx, params, query }) => send(res, 200, QuotesProd.productivityPending(ctx, intOrNull(params.id), query)));
api.get('/api/projects/:id/quotes/map', (req, res, { ctx, params }) => send(res, 200, Quotes.mapData(ctx, intOrNull(params.id))));
api.get('/api/projects/:id/quotes/export.xlsx', (req, res, { ctx, params }) => { const x = Quotes.exportXlsx(ctx, intOrNull(params.id)); send(res, 200, x.buffer, {
  'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="mapa-de-cotacoes.xlsx"; filename*=UTF-8''${encodeURIComponent(x.filename)}` }); });
// Lista Mestra de projetos (disciplinas de cada obra: etapas, datas e histórico de alterações)
api.get('/api/master-list', (req, res, { ctx, query }) => send(res, 200, MasterList.list(ctx, { projectId: intOrNull(query.get('project')), withHistory: query.get('history') === '1' })));
api.get('/api/master-list/export.xlsx', (req, res, { ctx, query }) => { const x = MasterList.exportXlsx(ctx, { projectId: intOrNull(query.get('project')) }); send(res, 200, x.buffer, {
  'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="lista-mestra.xlsx"; filename*=UTF-8''${encodeURIComponent(x.filename)}` }); });
api.post('/api/master-list/items', (req, res, { ctx, body }) => send(res, 201, MasterList.saveItem(ctx, null, body, clientIp(req))));
api.put('/api/master-list/items/:id', (req, res, { ctx, params, body }) => send(res, 200, MasterList.saveItem(ctx, intOrNull(params.id), body, clientIp(req))));
api.delete('/api/master-list/items/:id', (req, res, { ctx, params }) => send(res, 200, MasterList.deleteItem(ctx, intOrNull(params.id), clientIp(req))));
api.put('/api/master-list/items/:id/stages', (req, res, { ctx, params, body }) => send(res, 200, MasterList.updateStages(ctx, intOrNull(params.id), body, clientIp(req))));
api.post('/api/master-list/items/:id/back', (req, res, { ctx, params, body }) => send(res, 200, MasterList.stepBack(ctx, intOrNull(params.id), body, clientIp(req))));
api.get('/api/master-list/items/:id/history', (req, res, { ctx, params }) => send(res, 200, MasterList.history(ctx, intOrNull(params.id))));
api.get('/api/projects/:id/master-list-types', (req, res, { ctx, params }) => send(res, 200, MasterList.projectTypes(ctx, intOrNull(params.id))));
api.put('/api/projects/:id/master-list-types', (req, res, { ctx, params, body }) => send(res, 200, MasterList.saveProjectTypes(ctx, intOrNull(params.id), body.types, clientIp(req))));
api.get('/api/settings/master-list-types', (req, res) => send(res, 200, MasterList.listTypes({ includeInactive: true })));
api.put('/api/settings/master-list-types', (req, res, { ctx, body }) => send(res, 200, MasterList.saveTypes(ctx, body.types, clientIp(req))));
api.get('/api/projects/:id/quotes/propostas.zip', (req, res, { ctx, params }) => { const x = Quotes.proposalsZip(ctx, intOrNull(params.id)); send(res, 200, x.buffer, {
  'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="propostas.zip"; filename*=UTF-8''${encodeURIComponent(x.filename)}` }); });
api.get('/api/projects/:id/quotes/summary', (req, res, { ctx, params }) => send(res, 200, Quotes.quotesSummary(ctx, intOrNull(params.id))));
api.post('/api/projects/:id/quotes/items', (req, res, { ctx, params, body }) => send(res, 201, Quotes.saveItem(ctx, intOrNull(params.id), null, body, clientIp(req))));
api.put('/api/projects/:id/quotes/items/:item', (req, res, { ctx, params, body }) => send(res, 200, Quotes.saveItem(ctx, intOrNull(params.id), intOrNull(params.item), body, clientIp(req))));
api.delete('/api/projects/:id/quotes/items/:item', (req, res, { ctx, params }) => send(res, 200, Quotes.deleteItem(ctx, intOrNull(params.id), intOrNull(params.item), clientIp(req))));
api.post('/api/projects/:id/quotes/owners', (req, res, { ctx, params, body }) => send(res, 200, Quotes.setOwners(ctx, intOrNull(params.id), body, clientIp(req))));
api.post('/api/projects/:id/quotes/tasks', (req, res, { ctx, params, body }) => send(res, 201, Quotes.createMapTask(ctx, intOrNull(params.id), body, clientIp(req))));
api.get('/api/projects/:id/quotes/tasks/linkable', (req, res, { ctx, params }) => send(res, 200, Quotes.linkableMapTasks(ctx, intOrNull(params.id))));
api.post('/api/projects/:id/quotes/tasks/link', (req, res, { ctx, params, body }) => send(res, 200, Quotes.linkMapTask(ctx, intOrNull(params.id), body, clientIp(req))));
api.post('/api/projects/:id/quotes/tasks/:task/subtasks', (req, res, { ctx, params, body }) => send(res, 200, Quotes.mapTaskSubtasks(ctx, intOrNull(params.id), intOrNull(params.task), body, clientIp(req))));
api.post('/api/projects/:id/quotes/tasks/:task/item-subtasks', (req, res, { ctx, params }) => send(res, 200, Quotes.mapTaskItemSubtasks(ctx, intOrNull(params.id), intOrNull(params.task), clientIp(req))));
api.delete('/api/projects/:id/quotes/tasks/:task', (req, res, { ctx, params }) => send(res, 200, Quotes.unlinkMapTask(ctx, intOrNull(params.id), intOrNull(params.task), clientIp(req))));
api.post('/api/projects/:id/quotes/abc/preview', (req, res, { ctx, params, body }) => send(res, 200, Quotes.abcPreview(ctx, intOrNull(params.id), body)));
api.post('/api/projects/:id/quotes/abc', (req, res, { ctx, params, body }) => send(res, 200, Quotes.abcApply(ctx, intOrNull(params.id), body, clientIp(req))));
api.post('/api/projects/:id/quotes/requests', (req, res, { ctx, params, body }) => send(res, 201, Quotes.createRequest(ctx, intOrNull(params.id), body, clientIp(req))));
api.post('/api/projects/:id/quotes/import/preview', (req, res, { ctx, params, body }) => send(res, 200, Quotes.importPreview(ctx, intOrNull(params.id), body)));
api.post('/api/projects/:id/quotes/import', (req, res, { ctx, params, body }) => send(res, 200, Quotes.importApply(ctx, intOrNull(params.id), body, clientIp(req))));
api.post('/api/quote-requests/:id/:action', (req, res, { ctx, params, body }) => send(res, 200, Quotes.requestAction(ctx, intOrNull(params.id), params.action, body, clientIp(req))));
api.delete('/api/quote-requests/:id', (req, res, { ctx, params }) => send(res, 200, Quotes.deleteRequest(ctx, intOrNull(params.id), clientIp(req))));
api.get('/api/quote-files/:id', (req, res, { ctx, params }) => sendFile(req, res, Quotes.quoteFileForUser(ctx, intOrNull(params.id))));
api.get('/api/leave-history', (req, res, { ctx }) => send(res, 200, leaveHistory(ctx)));
api.get('/api/absences/me', (req, res, { ctx }) => send(res, 200, Absences.myAbsences(ctx)));
api.post('/api/absences/preview', (req, res, { ctx, body }) => send(res, 200, Absences.previewAbsence(ctx, body)));
api.post('/api/absences', (req, res, { ctx, body }) => send(res, 201, Absences.requestAbsence(ctx, body, clientIp(req))));
api.post('/api/absences/:id/:action', (req, res, { ctx, params, body }) => send(res, 200, Absences.absenceAction(ctx, intOrNull(params.id), params.action, body, clientIp(req))));
// Férias coletivas (Gestão da Equipe)
api.get('/api/vacations/collective', (req, res, { ctx }) => send(res, 200, CollectiveVacations.listCollectives(ctx)));
api.post('/api/vacations/collective/preview', (req, res, { ctx, body }) => send(res, 200, CollectiveVacations.previewCollective(ctx, body)));
api.post('/api/vacations/collective', (req, res, { ctx, body }) => send(res, 201, CollectiveVacations.createCollective(ctx, body, clientIp(req))));
api.post('/api/vacations/collective/:id/cancel', (req, res, { ctx, params, body }) => send(res, 200, CollectiveVacations.cancelCollective(ctx, intOrNull(params.id), body, clientIp(req))));
api.get('/api/vacations/me', (req, res, { ctx }) => send(res, 200, Vacations.myVacations(ctx)));
api.get('/api/vacations/overview', (req, res, { ctx, query }) => send(res, 200, Vacations.vacationsOverview(ctx, query.get('ano'))));
api.get('/api/vacations/user/:id', (req, res, { ctx, params }) => send(res, 200, Vacations.userVacations(ctx, intOrNull(params.id))));
api.post('/api/vacations/preview', (req, res, { ctx, body }) => send(res, 200, Vacations.previewVacation(ctx, body)));
api.post('/api/vacations', (req, res, { ctx, body }) => send(res, 201, Vacations.requestVacation(ctx, body, clientIp(req))));
api.post('/api/vacations/:id/:action', (req, res, { ctx, params, body }) => send(res, 200, Vacations.vacationAction(ctx, intOrNull(params.id), params.action, body, clientIp(req))));

// ---------- Registros do projeto (observações, definições, atas, pendências…) ----------
const recSec = ctx => requireSection(ctx.user, 'projetos');
api.get('/api/projects/:id/records', (req, res, { ctx, params }) => { recSec(ctx); send(res, 200, Records.listRecords(ctx, intOrNull(params.id))); });
api.post('/api/projects/:id/records', (req, res, { ctx, params, body }) => { recSec(ctx); send(res, 201, { id: Records.createRecord(ctx, intOrNull(params.id), body, clientIp(req)) }); });
api.get('/api/projects/:id/history', (req, res, { ctx, params, query }) => { recSec(ctx); send(res, 200, projectHistory(ctx, intOrNull(params.id), { photos: query.get('fotos') === '1' })); });
api.get('/api/records/:id', (req, res, { ctx, params }) => { recSec(ctx); send(res, 200, Records.getRecord(ctx, intOrNull(params.id))); });
api.put('/api/records/:id', (req, res, { ctx, params, body }) => { recSec(ctx); send(res, 200, Records.updateRecord(ctx, intOrNull(params.id), body, clientIp(req))); });
api.post('/api/records/:id/actions/:action', (req, res, { ctx, params, body }) => { recSec(ctx); send(res, 200, Records.recordAction(ctx, intOrNull(params.id), params.action, body, clientIp(req))); });
api.post('/api/records/:id/files', (req, res, { ctx, params, body }) => { recSec(ctx); send(res, 200, Records.addRecordFiles(ctx, intOrNull(params.id), body)); });
api.delete('/api/records/:id/files/:fid', (req, res, { ctx, params }) => { recSec(ctx); send(res, 200, Records.removeRecordFile(ctx, intOrNull(params.id), intOrNull(params.fid))); });
api.get('/api/projects/:id/record-tasks', (req, res, { ctx, params }) => { recSec(ctx); send(res, 200, Records.linkableTasks(ctx, intOrNull(params.id))); });
api.post('/api/records/:id/links', (req, res, { ctx, params, body }) => { Records.linkRecordTask(ctx, intOrNull(params.id), intOrNull(body.task_id)); send(res, 200, Records.getRecord(ctx, intOrNull(params.id))); });
api.delete('/api/records/:id/links/:tid', (req, res, { ctx, params }) => { Records.unlinkRecordTask(ctx, intOrNull(params.id), intOrNull(params.tid)); send(res, 200, Records.getRecord(ctx, intOrNull(params.id))); });
// Pela tarefa: vincular / desvincular um registro do mesmo projeto
api.post('/api/tasks/:id/record-links', (req, res, { ctx, params, body }) => { Records.linkRecordTask(ctx, intOrNull(body.record_id), intOrNull(params.id)); send(res, 200, Tasks.getTask(ctx, intOrNull(params.id))); });
api.delete('/api/tasks/:id/record-links/:rid', (req, res, { ctx, params }) => { Records.unlinkRecordTask(ctx, intOrNull(params.rid), intOrNull(params.id)); send(res, 200, Tasks.getTask(ctx, intOrNull(params.id))); });
api.get('/api/record-files/:id', (req, res, { ctx, params }) => sendFile(req, res, Records.recordFileForUser(ctx, intOrNull(params.id))));

// ---------- Financeiro (liberação por usuário) ----------
api.get('/api/finance/month', (req, res, { ctx, query }) => send(res, 200, Finance.financeMonth(ctx, query.get('mes'))));
api.get('/api/finance/assignees', (req, res, { ctx }) => send(res, 200, Finance.financeAssignees(ctx)));
api.get('/api/finance/analysis', (req, res, { ctx, query }) => send(res, 200, Finance.financeAnalysis(ctx, query.get('por'))));
api.get('/api/planning/template', (req, res, { ctx, query }) => send(res, 200, TaskImport.templateXlsx(ctx, intOrNull(query.get('projeto'))), {
  'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': 'attachment; filename="planejamento-modelo.xlsx"' }));
api.post('/api/projects/:id/planning/preview', (req, res, { ctx, params, body }) => send(res, 200, TaskImport.previewImport(ctx, TaskImport.projectIdParam(params.id), body)));
api.post('/api/projects/:id/planning', (req, res, { ctx, params, body }) => send(res, 200, TaskImport.applyImport(ctx, TaskImport.projectIdParam(params.id), body, clientIp(req))));
api.get('/api/finance/import/template', (req, res, { ctx }) => send(res, 200, FinanceImport.templateXlsx(ctx), {
  'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': 'attachment; filename="tarefas-financeiras-modelo.xlsx"' }));
api.post('/api/finance/import/preview', (req, res, { ctx, body }) => send(res, 200, FinanceImport.previewImport(ctx, body)));
api.post('/api/finance/import', (req, res, { ctx, body }) => send(res, 200, FinanceImport.applyImport(ctx, body, clientIp(req))));
api.get('/api/finance/maiscontrole', (req, res, { ctx }) => send(res, 200, MaisControle.status(ctx)));
api.post('/api/finance/maiscontrole/fetch', async (req, res, { ctx }) => send(res, 200, await MaisControle.fetchFromApi(ctx)));
api.post('/api/finance/maiscontrole/reprocess', (req, res, { ctx }) => send(res, 200, MaisControle.reprocess(ctx)));
api.post('/api/finance/maiscontrole/upload', (req, res, { ctx, body }) => send(res, 200, MaisControle.uploadFile(ctx, body)));
api.get('/api/finance/maiscontrole/preview', (req, res, { ctx }) => send(res, 200, MaisControle.preview(ctx)));
api.put('/api/finance/maiscontrole/account', (req, res, { ctx, body }) => send(res, 200, MaisControle.setAccount(ctx, body)));
api.get('/api/finance/control-start', (req, res, { ctx, query }) => send(res, 200, Finance.controlStartInfo(ctx, query.get('mes'))));
api.put('/api/finance/control-start', (req, res, { ctx, body }) => send(res, 200, Finance.setControlStart(ctx, body, clientIp(req))));
api.get('/api/finance/task-suggestions', (req, res, { ctx }) => send(res, 200, Finance.taskSuggestions(ctx)));
api.post('/api/finance/task-suggestions', (req, res, { ctx, body }) => send(res, 200, Finance.answerTaskSuggestions(ctx, body, clientIp(req))));
api.get('/api/finance/week', (req, res, { ctx }) => send(res, 200, MaisControle.financeWeek(ctx)));
api.post('/api/finance/items/:id/mark', (req, res, { ctx, params, body }) => send(res, 200, Finance.markPaid(ctx, intOrNull(params.id), body, clientIp(req))));
api.post('/api/finance/items/:id/unmark', (req, res, { ctx, params }) => send(res, 200, Finance.unmarkPaid(ctx, intOrNull(params.id), clientIp(req))));
api.post('/api/finance/items/:id/confirm', (req, res, { ctx, params, body }) => send(res, 200, Finance.confirmItem(ctx, intOrNull(params.id), body, clientIp(req))));
api.post('/api/finance/items/:id/unconfirm', (req, res, { ctx, params }) => send(res, 200, Finance.unconfirmItem(ctx, intOrNull(params.id), clientIp(req))));
api.post('/api/finance/items/:id/skip', (req, res, { ctx, params, body }) => send(res, 200, Finance.skipItem(ctx, intOrNull(params.id), body, clientIp(req))));
api.get('/api/finance/month-tasks/:taskId', (req, res, { ctx, params }) => send(res, 200, Finance.monthChecklist(ctx, intOrNull(params.taskId))));
api.get('/api/finance-item-files/:id', (req, res, { ctx, params }) => sendFile(req, res, Finance.itemFileForUser(ctx, intOrNull(params.id))));
api.post('/api/finance/items/:id/justify', (req, res, { ctx, params, body }) => send(res, 200, Finance.justifyItem(ctx, intOrNull(params.id), body, clientIp(req))));
api.post('/api/finance/maiscontrole/sync', (req, res, { ctx, body }) => send(res, 200, MaisControle.sync(ctx, clientIp(req), { resetManualPlans: !!body?.reset_plans })));
api.get('/api/finance/maiscontrole/cost-payments', (req, res, { ctx, query }) => send(res, 200, MaisControle.costPayments(ctx, { tipo: query.get('tipo'), cc: query.get('cc'), conta: query.get('conta'), mes: query.get('mes') })));
api.get('/api/finance/maiscontrole/payments', (req, res, { ctx, query }) => send(res, 200, MaisControle.monthPayments(ctx, intOrNull(query.get('tarefa')), query.get('mes'))));
api.post('/api/finance/maiscontrole/exclusions', (req, res, { ctx, body }) => send(res, 200, MaisControle.addExclusion(ctx, body, clientIp(req))));
api.post('/api/finance/maiscontrole/exclusions/remove', (req, res, { ctx, body }) => send(res, 200, MaisControle.removeExclusion(ctx, body, clientIp(req))));
api.post('/api/finance/maiscontrole/category-rule', (req, res, { ctx, body }) => send(res, 200, MaisControle.setCategoryRule(ctx, body, clientIp(req))));
api.get('/api/finance/maiscontrole/adjust-info', (req, res, { ctx }) => send(res, 200, MaisControle.adjustInfo(ctx)));
api.post('/api/finance/maiscontrole/change-request', (req, res, { ctx, body }) => send(res, 200, MaisControle.requestChange(ctx, body, clientIp(req))));
api.get('/api/finance/maiscontrole/raw', (req, res, { ctx, query }) => send(res, 200, MaisControle.rawPayment(ctx, query.get('key'))));
api.post('/api/finance/maiscontrole/issue', (req, res, { ctx, body }) => send(res, 200, MaisControle.markIssue(ctx, body, clientIp(req))));
api.post('/api/finance/maiscontrole/review', (req, res, { ctx, body }) => send(res, 200, MaisControle.decideReview(ctx, body, clientIp(req))));
api.get('/api/finance/import/last', (req, res, { ctx }) => send(res, 200, { last: FinanceImport.lastImport(ctx) }));
api.post('/api/finance/import/:id/undo', (req, res, { ctx, params }) => send(res, 200, FinanceImport.undoImport(ctx, params.id, clientIp(req))));
api.get('/api/finance/year', (req, res, { ctx, query }) => send(res, 200, Finance.financeYear(ctx, query.get('ano'))));
api.put('/api/finance/plan', (req, res, { ctx, body }) => send(res, 200, Finance.setPlan(ctx, body, clientIp(req))));
api.post('/api/finance/obligations/:id/months/:ym', (req, res, { ctx, params }) => send(res, 200, Finance.ensureItem(ctx, intOrNull(params.id), params.ym)));
api.get('/api/finance/obligations', (req, res, { ctx }) => send(res, 200, Finance.listObligations(ctx)));
api.post('/api/finance/obligations', (req, res, { ctx, body }) => send(res, 201, { id: Finance.createObligation(ctx, body, clientIp(req)) }));
api.get('/api/finance/obligations/:id', (req, res, { ctx, params }) => send(res, 200, Finance.getObligation(ctx, intOrNull(params.id))));
api.delete('/api/finance/obligations/:id', (req, res, { ctx, params }) => send(res, 200, Finance.deleteObligation(ctx, intOrNull(params.id), clientIp(req))));
api.put('/api/finance/obligations/:id', (req, res, { ctx, params, body }) => { Finance.updateObligation(ctx, intOrNull(params.id), body, clientIp(req)); send(res, 200, Finance.getObligation(ctx, intOrNull(params.id))); });
api.get('/api/finance/items/:id', (req, res, { ctx, params }) => send(res, 200, Finance.getItem(ctx, intOrNull(params.id))));
api.post('/api/finance/items/:id/pay', (req, res, { ctx, params, body }) => send(res, 200, Finance.payItem(ctx, intOrNull(params.id), body, clientIp(req))));
api.post('/api/finance/items/:id/unpay', (req, res, { ctx, params }) => send(res, 200, Finance.unpayItem(ctx, intOrNull(params.id), clientIp(req))));
api.put('/api/finance/items/:id/amount', (req, res, { ctx, params, body }) => send(res, 200, Finance.setItemAmount(ctx, intOrNull(params.id), body, clientIp(req))));

// ---------- Contratos (liberação por usuário) ----------
// ---------- Vendas e Prospecção ----------
api.get('/api/sales/board', (req, res, { ctx }) => send(res, 200, Sales.board(ctx)));
api.put('/api/sales/stages', (req, res, { ctx, body }) => send(res, 200, Sales.saveStages(ctx, body.stages, clientIp(req))));
api.post('/api/sales/opportunities', (req, res, { ctx, body }) => send(res, 201, { id: Sales.createOpportunity(ctx, body, clientIp(req)) }));
api.get('/api/sales/opportunities/:id', (req, res, { ctx, params }) => send(res, 200, Sales.getOpportunity(ctx, intOrNull(params.id))));
api.put('/api/sales/opportunities/:id', (req, res, { ctx, params, body }) => { Sales.updateOpportunity(ctx, intOrNull(params.id), body, clientIp(req)); send(res, 200, Sales.getOpportunity(ctx, intOrNull(params.id))); });
api.delete('/api/sales/opportunities/:id', (req, res, { ctx, params }) => { Sales.deleteOpportunity(ctx, intOrNull(params.id), clientIp(req)); send(res, 200, { ok: true }); });
api.get('/api/sales/opportunities/:id/contract-draft', (req, res, { ctx, params }) => send(res, 200, Sales.contractDraft(ctx, intOrNull(params.id))));
api.post('/api/sales/opportunities/:id/notes', (req, res, { ctx, params, body }) => send(res, 201, Sales.addNote(ctx, intOrNull(params.id), body, clientIp(req))));
api.put('/api/sales/notes/:id', (req, res, { ctx, params, body }) => send(res, 200, Sales.updateNote(ctx, intOrNull(params.id), body, clientIp(req))));
api.delete('/api/sales/notes/:id', (req, res, { ctx, params }) => { Sales.deleteNote(ctx, intOrNull(params.id), clientIp(req)); send(res, 200, { ok: true }); });
api.delete('/api/sales/proposals/:id', (req, res, { ctx, params }) => { Sales.deleteProposal(ctx, intOrNull(params.id), clientIp(req)); send(res, 200, { ok: true }); });
api.get('/api/sales/files/:id', (req, res, { ctx, params }) => sendFile(req, res, Sales.proposalFile(ctx, intOrNull(params.id))));
api.post('/api/sales/lists/:kind', (req, res, { ctx, params, body }) => send(res, 201, Sales.addListItem(ctx, params.kind, body.name, clientIp(req))));
api.get('/api/settings/sales-lists/:kind', (req, res, { ctx, params }) => { Sales.requireSales(ctx.user); if (!Settings.SALES_LISTS.includes(params.kind)) throw new HttpError(404, 'Lista inexistente.'); send(res, 200, Settings.listSalesList(params.kind, { includeInactive: true })); });
api.put('/api/settings/sales-lists/:kind', (req, res, { ctx, params, body }) => { Sales.requireSales(ctx.user); if (!Settings.SALES_LISTS.includes(params.kind)) throw new HttpError(404, 'Lista inexistente.'); send(res, 200, Settings.saveSalesList(params.kind, ctx, body.types, clientIp(req))); });

api.get('/api/contracts/dashboard', (req, res, { ctx, query }) => send(res, 200, Contracts.contractsDashboard(ctx, { months: query.get('meses'), company: query.get('empresa') || '', type: query.get('tipo') || '' })));
api.get('/api/contracts', (req, res, { ctx }) => send(res, 200, Contracts.listContracts(ctx)));
api.post('/api/contracts', (req, res, { ctx, body }) => send(res, 201, { id: Contracts.createContract(ctx, body, clientIp(req)) }));
api.get('/api/contracts/:id', (req, res, { ctx, params }) => send(res, 200, Contracts.getContract(ctx, intOrNull(params.id))));
api.put('/api/contracts/:id', (req, res, { ctx, params, body }) => { Contracts.updateContract(ctx, intOrNull(params.id), body, clientIp(req)); send(res, 200, Contracts.getContract(ctx, intOrNull(params.id))); });
api.post('/api/contracts/:id/measurements', (req, res, { ctx, params, body }) => send(res, 201, { id: Contracts.createMeasurement(ctx, intOrNull(params.id), body, clientIp(req)) }));
api.post('/api/contracts/import-bms/preview', (req, res, { ctx, body }) => send(res, 200, BmImport.previewImport(ctx, body)));
api.post('/api/contracts/import-bms', (req, res, { ctx, body }) => send(res, 200, BmImport.applyImport(ctx, body, clientIp(req))));
api.get('/api/measurements/:id', (req, res, { ctx, params }) => send(res, 200, Contracts.getMeasurement(ctx, intOrNull(params.id))));
api.put('/api/measurements/:id', (req, res, { ctx, params, body }) => send(res, 200, Contracts.updateMeasurement(ctx, intOrNull(params.id), body, clientIp(req))));
api.put('/api/measurements/:id/correction', (req, res, { ctx, params, body }) => send(res, 200, Contracts.correctMeasurement(ctx, intOrNull(params.id), body, clientIp(req))));
api.post('/api/measurements/:id/actions/:action', (req, res, { ctx, params, body }) => send(res, 200, Contracts.measurementAction(ctx, intOrNull(params.id), params.action, body, clientIp(req))));

// ---------- Projetos ----------
api.get('/api/projects', (req, res, { ctx }) => { requireSection(ctx.user, 'projetos'); send(res, 200, Projects.listProjects(ctx)); });
// Ao salvar a obra com estado/município, os feriados estaduais e municipais são buscados na internet
api.post('/api/projects', async (req, res, { ctx, body }) => {
  const id = Projects.createProject(ctx, body, clientIp(req));
  const holidays = body.uf ? await Calendar.syncProjectHolidays(id, ctx.user.id) : null;
  send(res, 201, { id, holidays });
});
api.get('/api/projects/:id', (req, res, { ctx, params }) => { requireSection(ctx.user, 'projetos'); send(res, 200, Projects.getProject(ctx, intOrNull(params.id))); });
// Prévia das atividades que andam junto quando o início do projeto muda
api.get('/api/projects/:id/start-preview', (req, res, { ctx, params, query }) => { requireSection(ctx.user, 'projetos'); send(res, 200, ProjectStart.previewStart(ctx, intOrNull(params.id), query.get('start'))); });
api.put('/api/projects/:id', async (req, res, { ctx, params, body }) => {
  const id = intOrNull(params.id);
  const before = one('SELECT uf, ibge_code, holidays_synced_at FROM projects WHERE id = ?', id);
  Projects.updateProject(ctx, id, body, clientIp(req));
  const after = one('SELECT uf, ibge_code FROM projects WHERE id = ?', id);
  const changed = after?.uf && (after.uf !== before?.uf || after.ibge_code !== before?.ibge_code || !before?.holidays_synced_at);
  send(res, 200, { ok: true, holidays: changed ? await Calendar.syncProjectHolidays(id, ctx.user.id) : null });
});
// Calendário (feriados, dias não trabalhados e dias úteis)
api.get('/api/ibge/municipios', async (req, res, { query }) => send(res, 200, await Calendar.municipios(String(query.get('uf') || '').toUpperCase())));
api.get('/api/settings/calendar', (req, res) => send(res, 200, Calendar.calendarSettings()));
api.put('/api/settings/calendar', (req, res, { ctx, body }) => send(res, 200, Calendar.saveCalendarSettings(ctx, body, clientIp(req))));
api.get('/api/projects/:id/calendar', (req, res, { ctx, params, query }) => send(res, 200, Calendar.projectCalendar(ctx, intOrNull(params.id), query.get('year'))));
api.post('/api/projects/:id/calendar/sync', async (req, res, { ctx, params }) => {
  const id = intOrNull(params.id);
  Calendar.projectCalendar(ctx, id); // valida o acesso
  send(res, 200, await Calendar.syncProjectHolidays(id, ctx.user.id));
});
api.post('/api/projects/:id/calendar/days', (req, res, { ctx, params, body }) => { Calendar.addProjectDay(ctx, intOrNull(params.id), body); send(res, 201, { ok: true }); });
api.patch('/api/projects/:id/calendar/days', (req, res, { ctx, params, body }) => { Calendar.setProjectDayWorking(ctx, intOrNull(params.id), body); send(res, 200, { ok: true }); });
api.delete('/api/projects/:id/calendar/days/:dayId', (req, res, { ctx, params }) => { Calendar.removeProjectDay(ctx, intOrNull(params.id), params.dayId); send(res, 200, { ok: true }); });
// Dependências (predecessora → sucessora)
api.get('/api/projects/:id/plan-dates', (req, res, { ctx, params, query }) => send(res, 200, Calendar.planDates(ctx, intOrNull(params.id), Object.fromEntries(query))));
api.get('/api/tasks/:id/dep-dates', (req, res, { ctx, params }) => send(res, 200, Deps.suggestedDates(ctx, intOrNull(params.id))));
api.get('/api/projects/:id/dep-map', (req, res, { ctx, params }) => { requireSection(ctx.user, 'projetos'); send(res, 200, Deps.projectDepMap(ctx, intOrNull(params.id))); });
api.get('/api/projects/:id/nodes', (req, res, { ctx, params }) => send(res, 200, Deps.projectNodes(ctx, intOrNull(params.id))));
api.post('/api/tasks/:id/parent-dates', (req, res, { ctx, params }) => { Tasks.useParentDates(ctx, intOrNull(params.id)); send(res, 200, Tasks.getTask(ctx, intOrNull(params.id))); });
api.post('/api/checklist-items/:id/impact-preview', (req, res, { ctx, params, body }) => send(res, 200, Deps.previewItem(ctx, intOrNull(params.id), body.due_date || null)));
api.post('/api/tasks/:id/impact-preview', (req, res, { ctx, params, body }) => send(res, 200, Deps.previewReschedule(ctx, intOrNull(params.id), body.due_date || null)));
api.get('/api/impact-ranking', (req, res, { ctx, query }) => send(res, 200, Deps.impactRanking(ctx, { projectId: intOrNull(query.get('project')) })));
api.post('/api/dependencies', (req, res, { ctx, body }) => send(res, 201, { id: Deps.addDependency(ctx, body) }));
api.delete('/api/dependencies/:id', (req, res, { ctx, params }) => { Deps.removeDependency(ctx, params.id); send(res, 200, { ok: true }); });
api.get('/api/projects/:id/assignees', (req, res, { ctx, params }) => send(res, 200, Projects.projectAssignees(ctx, intOrNull(params.id))));

// ---------- Tarefas ----------
api.get('/api/tasks', (req, res, { ctx, query }) => { requireSection(ctx.user, 'tarefas'); send(res, 200, Tasks.filterTasks(ctx, Tasks.taskFilters(k => query.getAll(k)))); });
api.post('/api/tasks', (req, res, { ctx, body }) => {
  // Alertas desta tarefa (opcionais, nenhum por padrão): validados antes de criar
  const watch = TaskAlerts.readWatchForNew(ctx, body);
  const id = Tasks.createTask(ctx, body);
  if (watch?.ids.length) TaskAlerts.saveWatch(ctx, id, watch);
  send(res, 201, { id });
});
api.get('/api/tasks/:id', (req, res, { ctx, params }) => send(res, 200, Tasks.getTask(ctx, intOrNull(params.id))));
api.patch('/api/tasks/:id', (req, res, { ctx, params, body }) => {
  Tasks.updateTask(ctx, intOrNull(params.id), body);
  send(res, 200, Tasks.getTask(ctx, intOrNull(params.id)));
});
api.post('/api/tasks/:id/progress', (req, res, { ctx, params, body }) => {
  Tasks.setProgress(ctx, intOrNull(params.id), body);
  send(res, 200, Tasks.getTask(ctx, intOrNull(params.id)));
});
api.patch('/api/tasks/:id/execution', (req, res, { ctx, params, body }) => {
  Tasks.updateExecution(ctx, intOrNull(params.id), body);
  send(res, 200, Tasks.getTask(ctx, intOrNull(params.id)));
});
api.post('/api/tasks/:id/files', (req, res, { ctx, params, body }) => {
  Tasks.addFiles(ctx, intOrNull(params.id), body);
  send(res, 200, Tasks.getTask(ctx, intOrNull(params.id)));
});
api.delete('/api/tasks/:id/files/:fid', (req, res, { ctx, params }) => {
  Tasks.removeFile(ctx, intOrNull(params.id), intOrNull(params.fid));
  send(res, 200, Tasks.getTask(ctx, intOrNull(params.id)));
});
api.post('/api/tasks/:id/cancel', (req, res, { ctx, params, body }) => {
  Tasks.cancelTask(ctx, intOrNull(params.id), body);
  send(res, 200, Tasks.getTask(ctx, intOrNull(params.id)));
});
api.post('/api/tasks/:id/reactivate', (req, res, { ctx, params, body }) => {
  Tasks.reactivateTask(ctx, intOrNull(params.id), body);
  send(res, 200, Tasks.getTask(ctx, intOrNull(params.id)));
});
api.get('/api/review-queue', (req, res, { ctx }) => send(res, 200, Tasks.reviewQueue(ctx)));
api.post('/api/tasks/bulk-delete', (req, res, { ctx, body }) => send(res, 200, Tasks.deleteTasksBulk(ctx, body, clientIp(req))));
api.delete('/api/tasks/:id', (req, res, { ctx, params, body }) => send(res, 200, Tasks.deleteTask(ctx, intOrNull(params.id), body, clientIp(req))));
// ---------- Check-list (itens) ----------
const taskOut = (res, ctx, id) => send(res, 200, Tasks.getTask(ctx, id));
api.get('/api/projects/:id/checklist-team', (req, res, { ctx, params }) => send(res, 200, Checklist.teamOptions(ctx, intOrNull(params.id))));
api.post('/api/projects/:id/checklist-roles', (req, res, { ctx, params, body }) => send(res, 200, Checklist.createTeamRole(ctx, intOrNull(params.id), body, clientIp(req))));
api.get('/api/tasks/:id/plan', (req, res, { ctx, params, query }) => send(res, 200, ChecklistPlan.planState(ctx, intOrNull(params.id), { worker: query.get('worker'), start: query.get('de'), end: query.get('ate') })));
api.post('/api/tasks/:id/plan/link', (req, res, { ctx, params, body }) => send(res, 200, ChecklistPlan.linkItem(ctx, intOrNull(params.id), body)));
api.post('/api/tasks/:id/plan/gap', (req, res, { ctx, params, body }) => send(res, 200, ChecklistPlan.setItemGap(ctx, intOrNull(params.id), body)));
api.post('/api/tasks/:id/plan/days', (req, res, { ctx, params, body }) => send(res, 200, ChecklistPlan.setItemDays(ctx, intOrNull(params.id), body)));
api.post('/api/tasks/:id/plan/reschedule', (req, res, { ctx, params, body }) => send(res, 200, ChecklistPlan.rescheduleSequence(ctx, intOrNull(params.id), body)));
api.post('/api/tasks/:id/plan/pull', (req, res, { ctx, params, body }) => send(res, 200, ChecklistPlan.pullItem(ctx, intOrNull(params.id), body)));
api.post('/api/tasks/:id/plan/working', (req, res, { ctx, params, body }) => send(res, 200, ChecklistPlan.setWorking(ctx, intOrNull(params.id), body)));
api.post('/api/tasks/:id/plan/unlink', (req, res, { ctx, params, body }) => send(res, 200, ChecklistPlan.unlinkItem(ctx, intOrNull(params.id), body)));
api.post('/api/tasks/:id/items', (req, res, { ctx, params, body }) => { Checklist.addItems(ctx, intOrNull(params.id), body); taskOut(res, ctx, intOrNull(params.id)); });
api.post('/api/tasks/:id/items/:iid/reference', (req, res, { ctx, params, body }) => { Checklist.addReferencePhotos(ctx, intOrNull(params.id), intOrNull(params.iid), body); taskOut(res, ctx, intOrNull(params.id)); });
api.post('/api/tasks/:id/items/assign', (req, res, { ctx, params, body }) => { Checklist.assignItems(ctx, intOrNull(params.id), body); taskOut(res, ctx, intOrNull(params.id)); });
api.post('/api/tasks/:id/items/team', (req, res, { ctx, params, body }) => { const team_result = Checklist.setItemsTeam(ctx, intOrNull(params.id), body); send(res, 200, { ...Tasks.getTask(ctx, intOrNull(params.id)), team_result }); });
api.patch('/api/tasks/:id/items/:iid', (req, res, { ctx, params, body }) => { Checklist.updateItem(ctx, intOrNull(params.id), intOrNull(params.iid), body); taskOut(res, ctx, intOrNull(params.id)); });
api.delete('/api/tasks/:id/items/:iid', (req, res, { ctx, params }) => { Checklist.deleteItem(ctx, intOrNull(params.id), intOrNull(params.iid)); taskOut(res, ctx, intOrNull(params.id)); });
api.post('/api/tasks/:id/items/:iid/start', (req, res, { ctx, params, body }) => { Checklist.setItemStart(ctx, intOrNull(params.id), intOrNull(params.iid), body); taskOut(res, ctx, intOrNull(params.id)); });
api.post('/api/tasks/:id/items/:iid/progress', (req, res, { ctx, params, body }) => { Checklist.setItemProgress(ctx, intOrNull(params.id), intOrNull(params.iid), body); taskOut(res, ctx, intOrNull(params.id)); });
api.post('/api/tasks/:id/items/:iid/answer', (req, res, { ctx, params, body }) => { Checklist.answerItem(ctx, intOrNull(params.id), intOrNull(params.iid), body); taskOut(res, ctx, intOrNull(params.id)); });
api.delete('/api/tasks/:id/items/:iid/files/:fid', (req, res, { ctx, params }) => {
  Checklist.removeItemFile(ctx, intOrNull(params.id), intOrNull(params.iid), intOrNull(params.fid));
  taskOut(res, ctx, intOrNull(params.id));
});
api.get('/api/checklist-files/:id', (req, res, { ctx, params }) => sendFile(req, res, Checklist.checklistFileForUser(ctx, intOrNull(params.id))));

api.post('/api/tasks/:id/assignee', (req, res, { ctx, params, body }) => {
  const id = intOrNull(params.id);
  const newName = Tasks.reassignTask(ctx, id, body);
  // Quem só vê as próprias tarefas deixa de ver a tarefa que repassou
  let t;
  try { t = Tasks.getTask(ctx, id); } catch { t = { id, hidden: true, assignee_name: newName }; }
  send(res, 200, t);
});
api.post('/api/tasks/:id/reschedule', (req, res, { ctx, params, body }) => {
  Tasks.rescheduleTask(ctx, intOrNull(params.id), body);
  send(res, 200, Tasks.getTask(ctx, intOrNull(params.id)));
});
api.post('/api/tasks/:id/correct-dates', (req, res, { ctx, params, body }) => {
  Tasks.correctTaskDates(ctx, intOrNull(params.id), body);
  send(res, 200, Tasks.getTask(ctx, intOrNull(params.id)));
});
api.post('/api/tasks/:id/duplicate', (req, res, { ctx, params, body }) => send(res, 201, Tasks.duplicateTask(ctx, intOrNull(params.id), body)));
// Aviso de conclusão: pessoas que podem ser avisadas, avisos pendentes de quem está usando e "Ciente"
api.get('/api/tasks/:id/notify-options', (req, res, { ctx, params }) => send(res, 200, TaskAlerts.notifyOptions(ctx, Tasks.loadVisible(ctx, intOrNull(params.id)))));
api.get('/api/alerts', (req, res, { ctx }) => send(res, 200, TaskAlerts.myAlerts(ctx)));
api.post('/api/alerts/seen-all', (req, res, { ctx }) => { TaskAlerts.markAllSeen(ctx); send(res, 200, { ok: true }); });
api.get('/api/tasks/:id/alerts-config', (req, res, { ctx, params }) => send(res, 200, TaskAlerts.getWatch(ctx, Tasks.loadVisible(ctx, intOrNull(params.id)))));
api.put('/api/tasks/:id/alerts-config', (req, res, { ctx, params, body }) => {
  const t = Tasks.loadVisible(ctx, intOrNull(params.id));
  TaskAlerts.updateWatch(ctx, t, body);
  send(res, 200, TaskAlerts.getWatch(ctx, t));
});
api.post('/api/alerts/:id/seen', (req, res, { ctx, params }) => { TaskAlerts.markSeen(ctx, intOrNull(params.id)); send(res, 200, { ok: true }); });
api.post('/api/tasks/:id/actions/:action', (req, res, { ctx, params, body }) => {
  Tasks.transition(ctx, intOrNull(params.id), params.action, body);
  send(res, 200, Tasks.getTask(ctx, intOrNull(params.id)));
});

api.get('/api/files/:id', (req, res, { ctx, params }) => {
  sendFile(req, res, Tasks.fileForUser(ctx, intOrNull(params.id)));
});

// PDF abre no visualizador do navegador (inline) com o nome original; imagens com CSP restrita
// O nome armazenado é único por arquivo: serve de ETag, e o navegador revalida (o id pode ser reaproveitado após uma exclusão)
function sendFile(req, res, f) {
  const etag = `"${f.stored_name}"`;
  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304, { ETag: etag, 'Cache-Control': 'private, no-cache' });
    return res.end();
  }
  const buf = readStored(f.stored_name);
  if (!buf) throw new HttpError(404, 'Arquivo indisponível.');
  send(res, 200, buf, { ...fileHeaders(f), ETag: etag });
}

function fileHeaders(f) {
  const h = { 'Content-Type': f.mime, 'Cache-Control': 'private, no-cache', 'X-Content-Type-Options': 'nosniff' };
  const image = f.mime.startsWith('image/');
  if (!image) { // PDF abre no navegador; os demais (skills, textos, Office) são sempre baixados
    const pdf = f.mime === 'application/pdf';
    const name = f.original_name || (pdf ? 'documento.pdf' : 'arquivo');
    h['Content-Disposition'] = `${pdf ? 'inline' : 'attachment'}; filename="${name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '')}"; filename*=UTF-8''${encodeURIComponent(name)}`;
  } else h['Content-Security-Policy'] = "default-src 'none'; style-src 'unsafe-inline'";
  return h;
}

// ---------- Usuários ----------
api.get('/api/users', (req, res, { ctx }) => {
  if (!['usuarios', 'relatorios', 'cadastro_usuarios'].some(k => hasSection(ctx.user, k))) requireSection(ctx.user, 'usuarios');
  send(res, 200, Users.listUsers(ctx));
});
api.post('/api/users', (req, res, { ctx, body }) => send(res, 201, { id: Users.createUser(ctx, body, clientIp(req)) }));
// Diretório mínimo (nome/cargo) para seleção de responsáveis/equipe — sem dados pessoais
api.post('/api/users/:id/avatar', (req, res, { ctx, params, body }) => send(res, 200, Users.setAvatar(ctx, intOrNull(params.id), body, clientIp(req))));
api.delete('/api/users/:id/avatar', (req, res, { ctx, params }) => send(res, 200, Users.removeAvatar(ctx, intOrNull(params.id), clientIp(req))));
api.get('/api/avatars/:id', (req, res, { params }) => sendFile(req, res, Users.avatarFile(intOrNull(params.id))));
api.get('/api/users/directory', (req, res, { ctx }) => {
  if (!isAdmin(ctx.user) && !isManagerRole(ctx.user)) throw forbidden();
  send(res, 200, all(`SELECT id, name, job_title, role, access_scope, total_internal, active, is_external, company FROM users WHERE active = 1 ORDER BY is_external, name`));
});
api.get('/api/users/:id', (req, res, { ctx, params }) => {
  // A própria tela (planejamento da semana, indicadores) sempre abre; a de outras pessoas exige a seção Usuários
  if (intOrNull(params.id) !== ctx.user.id && !hasSection(ctx.user, 'cadastro_usuarios')) requireSection(ctx.user, 'usuarios');
  send(res, 200, Users.getUser(ctx, intOrNull(params.id)));
});
api.put('/api/users/:id', (req, res, { ctx, params, body }) => {
  Users.updateUser(ctx, intOrNull(params.id), body, clientIp(req));
  send(res, 200, { ok: true });
});
api.get('/api/users/:id/deletion', (req, res, { ctx, params }) => send(res, 200, Users.deletionInfo(ctx, intOrNull(params.id))));
api.delete('/api/users/:id', (req, res, { ctx, params }) => send(res, 200, Users.deleteUserPermanently(ctx, intOrNull(params.id), clientIp(req))));
api.post('/api/users/:id/password', (req, res, { ctx, params, body }) => {
  Users.resetPassword(ctx, intOrNull(params.id), body, clientIp(req));
  send(res, 200, { ok: true });
});
api.get('/api/audit', (req, res, { user }) => {
  requireSection(user, 'auditoria');
  // Registros de contratos só para quem tem a liberação
  send(res, 200, listAudit().filter(a => (user.can_contracts || !['contract', 'measurement'].includes(a.entity)) && (user.can_finance || a.entity !== 'finance') && (hasSection(user, 'vendas') || a.entity !== 'sales') && (hasSection(user, 'folha') || !['payroll', 'reimbursement'].includes(a.entity)) && (hasSection(user, 'folha_campo') || a.entity !== 'field')));
});

// ---------- Tarefas recorrentes ----------
api.get('/api/recurrences', (req, res, { ctx, query }) => send(res, 200, Recurrences.listRecurrences(ctx, { project: query.get('project') })));
api.post('/api/recurrences/preview', (req, res, { body }) => send(res, 200, Recurrences.previewRule(body)));
api.post('/api/recurrences', (req, res, { ctx, body }) => send(res, 201, Recurrences.createRecurrence(ctx, body, clientIp(req))));
api.post('/api/recurrences/bulk', (req, res, { ctx, body }) => send(res, 200, Recurrences.bulkRecurrences(ctx, body, clientIp(req))));
api.get('/api/recurrences/:id', (req, res, { ctx, params }) => send(res, 200, Recurrences.getRecurrence(ctx, intOrNull(params.id))));
api.put('/api/recurrences/:id', (req, res, { ctx, params, body }) => {
  const r = Recurrences.updateRecurrence(ctx, intOrNull(params.id), body, clientIp(req));
  send(res, 200, { ...Recurrences.getRecurrence(ctx, intOrNull(params.id)), ...r });
});
api.post('/api/recurrences/:id/end', (req, res, { ctx, params, body }) => {
  const r = Recurrences.endRecurrence(ctx, intOrNull(params.id), body, clientIp(req));
  send(res, 200, { ...Recurrences.getRecurrence(ctx, intOrNull(params.id)), cancelled: r.cancelled });
});
api.get('/api/recurrence-files/:id', (req, res, { ctx, params }) => {
  sendFile(req, res, Recurrences.recurrenceFileForUser(ctx, intOrNull(params.id)));
});

// ---------- Configurações ----------
// Justificativas de reagendamento: todos os usuários leem as ativas (lista suspensa); gestores e administradores editam
api.get('/api/settings/reasons', (req, res, { ctx, query }) =>
  send(res, 200, Settings.listReasons({ includeInactive: query.get('all') === '1' && canManageSettings(ctx.user) })));
api.get('/api/settings/general', (req, res) => send(res, 200, Settings.getGeneral()));
// Espaço e uso (só administradores): disco de dados do Render e repositório no GitHub
api.get('/api/settings/storage', (req, res, { ctx }) => { if (!isAdmin(ctx.user)) throw forbidden(); send(res, 200, Storage.diskReport()); });
api.get('/api/settings/storage/github', async (req, res, { ctx, query }) => { if (!isAdmin(ctx.user)) throw forbidden(); send(res, 200, await Storage.githubReport({ fresh: query.get('fresh') === '1' })); });
api.put('/api/settings/general', (req, res, { ctx, body }) => send(res, 200, Settings.saveGeneral(ctx, body, clientIp(req))));
api.put('/api/settings/reasons', (req, res, { ctx, body }) => send(res, 200, Settings.saveReasons(ctx, body.reasons, clientIp(req))));
api.get('/api/settings/specialties', (req, res) => send(res, 200, Settings.listSpecialtyTemplates()));
api.put('/api/settings/specialties', (req, res, { ctx, body }) => send(res, 200, Settings.saveSpecialtyTemplates(ctx, body.templates, clientIp(req))));
api.get('/api/settings/contract-types', (req, res, { ctx, query }) => { Contracts.requireContracts(ctx.user); send(res, 200, Settings.listContractTypes({ includeInactive: query.get('all') === '1' })); });
api.put('/api/settings/contract-types', (req, res, { ctx, body }) => { Contracts.requireContracts(ctx.user); send(res, 200, Settings.saveContractTypes(ctx, body.types, clientIp(req))); });
api.post('/api/settings/companies/:id/logo', (req, res, { ctx, params, body }) => send(res, 200, Companies.setCompanyLogo(ctx, intOrNull(params.id), body, clientIp(req))));
api.delete('/api/settings/companies/:id/logo', (req, res, { ctx, params }) => send(res, 200, Companies.removeCompanyLogo(ctx, intOrNull(params.id), clientIp(req))));
api.get('/api/companies/:id/logo', (req, res, { params }) => sendFile(req, res, Companies.companyLogoFile(intOrNull(params.id))));
api.get('/api/settings/companies', (req, res, { query }) => send(res, 200, Companies.listCompanies({ includeInactive: query.get('all') === '1' })));
api.put('/api/settings/companies', (req, res, { ctx, body }) => send(res, 200, Companies.saveCompanies(ctx, body.companies, clientIp(req))));
api.get('/api/settings/project-types', (req, res, { query }) => send(res, 200, Settings.listProjectTypes({ includeInactive: query.get('all') === '1' })));
api.put('/api/settings/project-types', (req, res, { ctx, body }) => send(res, 200, Settings.saveProjectTypes(ctx, body.types, clientIp(req))));
api.get('/api/settings/record-types', (req, res, { query }) => send(res, 200, Records.listRecordTypes({ includeInactive: query.get('all') === '1' })));
api.put('/api/settings/record-types', (req, res, { ctx, body }) => send(res, 200, Records.saveRecordTypes(ctx, body.types, clientIp(req))));
api.get('/api/settings/stage-templates', (req, res) => send(res, 200, Settings.listStageTemplates()));
api.put('/api/settings/stage-templates', (req, res, { ctx, body }) => send(res, 200, Settings.saveStageTemplates(ctx, body.templates, clientIp(req))));

// ---------- Relatórios ----------
api.get('/api/gantt', (req, res, { ctx, query }) => send(res, 200, Reports.ganttFor(ctx, Object.fromEntries(query))));
api.get('/api/reports', (req, res, { ctx, query }) => { requireSection(ctx.user, 'relatorios'); send(res, 200, Reports.buildReport(ctx, Object.fromEntries(query))); });
api.get('/api/field-list', (req, res, { ctx, query }) => send(res, 200, Reports.fieldList(ctx, Object.fromEntries(query))));

// ---------- Infra ----------
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.ico': 'image/x-icon', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
};
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(self), geolocation=()',
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};

function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/' || !path.extname(rel)) rel = '/index.html';
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    return send(res, 404, 'Não encontrado', SECURITY_HEADERS);
  }
  res.writeHead(200, {
    ...SECURITY_HEADERS,
    'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
    // Mascote: imagens pesadas que quase nunca mudam ficam em cache por 1 dia
    'Cache-Control': rel.startsWith('/assets/mascote/') ? 'public, max-age=86400' : 'no-cache',
  });
  fs.createReadStream(file).pipe(res);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (!url.pathname.startsWith('/api/')) return serveStatic(req, res, url.pathname);
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);
    const m = api.match(req.method, url.pathname);
    if (!m) throw new HttpError(404, 'Rota inexistente.');
    const [handler, opts = {}] = m.handlers;
    // Proteção CSRF: mutações exigem cabeçalho customizado (não enviável por formulários de outros sites) + cookie SameSite=Strict
    if (req.method !== 'GET' && req.headers['x-requested-with'] !== 'charao-app') throw forbidden('Requisição não autorizada.');
    const body = await readJson(req);
    let user = null, ctx = null;
    if (!opts.public) {
      user = authenticate(req);
      if (!user) throw new HttpError(401, 'Sessão expirada. Faça login novamente.');
      ctx = accessContext(user);
    }
    await handler(req, res, { user, ctx, body, params: m.params, query: url.searchParams });
  } catch (e) {
    if (e instanceof HttpError) return send(res, e.status, { error: e.message, details: e.details });
    if (String(e.message).includes('UNIQUE')) return send(res, 409, { error: 'Registro duplicado.' });
    console.error(e);
    send(res, 500, { error: 'Erro interno. Tente novamente.' });
  }
});

// Geração das ocorrências recorrentes: ao iniciar e a cada hora
const runRecurrences = () => {
  try {
    const n = Recurrences.generateAll();
    if (n) console.log(`[recorrência] ${n} ocorrência(s) criada(s)`);
  } catch (e) { console.error('[recorrência]', e); }
};
runRecurrences();
setInterval(runRecurrences, 60 * 60 * 1000).unref();
// Espaço e uso: uma foto do disco por dia (para o gráfico de crescimento em Configurações)
Storage.dailySnapshot();
// Lista Mestra: uma vez, acrescenta às obras o que já existe no formato padrão e falta nelas
MasterList.syncPendingDefault();
setInterval(Storage.dailySnapshot, 6 * 60 * 60 * 1000).unref();

server.listen(PORT, () => console.log(`Charão Gestão rodando em http://localhost:${PORT}${DEMO ? ' (modo demonstração)' : ''}`));
// Mais Controle: sincronização semanal automática (segunda a partir das 8h; confere a cada 30 min se já é hora)
MaisControle.backfillFromRaw();
setImmediate(() => { try { MaisControle.closePastMonths(); } catch (e) { console.error('Fechamento dos meses pelo Mais Controle:', e.message); } });
setTimeout(() => MaisControle.autoSync().catch(() => {}), 60e3);
setInterval(() => MaisControle.autoSync().catch(() => {}), 30 * 60e3).unref();
