// Regras de negócio de usuários, equipes e permissões.
import { all, one, run, tx } from '../db.js';
import { impactOfAssignee } from './dependencies.js';
import { badRequest, forbidden, notFound, str, oneOf, intOrNull } from '../lib/http.js';
import { companyRestriction, visibleCompanies, sameCompanyOk, canSeeUser, canSeePersonalData, requireAdmin, teamIds, isAdmin, canCreateTaskIn, canAccessProject, chosenCompanies, accessibleProjectIds, userHasProjectAccess, SECTIONS, sectionsOf, requireSection } from '../lib/permissions.js';
import { hashPassword, verifyPassword, validatePasswordStrength, destroyUserSessions } from '../lib/auth.js';
import { userStats, summarize, monthlyTrend, rescheduleContributors } from './metrics.js';
import { listVisible, execWorkDays } from './tasks.js';
import { audit } from './audit.js';
import { getSetting } from './settings.js';
import { saveImageFromDataUrl, deleteStored, isPdf } from './files.js';
import { hasSection } from '../lib/permissions.js';
import { applyUserCompany } from './companies.js';
import { checklistDashboard } from './checklist.js';
import { isResponsible, inTeam } from '../lib/responsibles.js';

export const ROLES = ['admin', 'gestor', 'coordenador', 'colaborador'];
export const SCOPES = ['total', 'projetos', 'proprias'];

const PUBLIC_FIELDS = 'id, name, email, role, access_scope, total_internal, manager_id, job_title, phone, active, must_change_password, last_login_at, created_at, is_external, company, company_id, login_enabled, can_contracts, can_finance, sections, home, department, admission_date, responsibilities, visible_company_ids';

export function publicUser(ctx, u) {
  const out = { ...u, section_list: [...sectionsOf(u)] };
  // Empresas que pode ver: só administradores enxergam a configuração
  if (isAdmin(ctx.user)) { try { out.visible_companies = u.visible_company_ids == null ? null : JSON.parse(u.visible_company_ids); } catch { out.visible_companies = null; } }
  delete out.visible_company_ids;
  delete out.sections;
  delete out.password_hash;
  if (isPlaceholderEmail(out.email)) out.email = null;
  if (!canSeePersonalData(ctx, u.id)) { delete out.email; delete out.phone; }
  return out;
}

export function me(user) {
  const { password_hash, ...rest } = user;
  return rest;
}

function usersMap() {
  return new Map(all(`SELECT ${PUBLIC_FIELDS} FROM users`).map(u => [u.id, u]));
}

const withExec = (st, tasks, userId) => {
  const { n, sum } = execWorkDays(tasks.filter(t => isResponsible(t, userId)));
  return { ...st, exec_work_days_avg: n ? Math.round((sum / n) * 10) / 10 : null, exec_work_days_n: n, exec_work_days_sum: sum };
};

export function listUsers(ctx, tasks = listVisible(ctx)) {
  const map = usersMap();
  const rows = [...map.values()].filter(u => canSeeUser(ctx, u.id));
  return rows.map(u => ({
    ...publicUser(ctx, u),
    manager_name: map.get(u.manager_id)?.name || null,
    team_size: teamIds(u.id).size,
    stats: withExec(userStats(u, tasks, map), tasks, u.id),
  })).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
}

export function getUser(ctx, id) {
  if (!canSeeUser(ctx, id)) throw notFound('Usuário não encontrado.');
  const map = usersMap();
  const u = map.get(id);
  if (!u) throw notFound('Usuário não encontrado.');
  const tasks = listVisible(ctx);
  const own = tasks.filter(t => isResponsible(t, id));
  const team = teamIds(id);
  const teamMembers = [...team].map(tid => map.get(tid)).filter(Boolean).filter(m => canSeeUser(ctx, m.id))
    .map(m => ({ id: m.id, name: m.name, job_title: m.job_title, role: m.role, stats: withExec(userStats(m, tasks, map), tasks, m.id) }));
  const teamTasks = tasks.filter(t => inTeam(t, team));
  const projects = all('SELECT project_id FROM user_project_access WHERE user_id = ?', id).map(r => r.project_id);
  return {
    user: { ...publicUser(ctx, u), manager_name: map.get(u.manager_id)?.name || null, project_ids: projects },
    stats: withExec(userStats(u, tasks, map), tasks, id),
    trend: monthlyTrend(own, undefined, undefined, u),
    dist_by: rescheduleContributors(own, u),
    chronic_min: getSetting('chronic_reschedule_threshold'),
    checklists: checklistDashboard(tasks, { userId: id, ctx }),
    impact: impactOfAssignee(id),
    tasks: own,
    created_tasks: tasks.filter(t => t.creator_id === id && !isResponsible(t, id)),
    team: teamMembers,
    team_summary: team.size ? summarize(teamTasks) : null,
    team_tasks: teamTasks,
    can_login: canManageLogin(ctx, one('SELECT * FROM users WHERE id = ?', id)),
    can_edit: sectionsOf(ctx.user).has('cadastro_usuarios') && (isAdmin(ctx.user) || u.role !== 'admin'),
    // Planejamento da semana: projetos em que quem está vendo pode criar tarefas e que a pessoa da tela pode receber
    plan_projects: u.active ? all(`SELECT id, code, name FROM projects WHERE status NOT IN ('concluido','cancelado') ORDER BY kind = 'interno', code`)
      .filter(p => canCreateTaskIn(ctx, p.id) && userHasProjectAccess(id, p.id)) : [],
  };
}

// Terceirizado: sem login (senha inutilizável), e-mail opcional (só contato), líder interno obrigatório.
export const NO_LOGIN = '!sem-login';
export const placeholderEmail = () => `terceirizado-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}@sem-login.charao`;
export const isPlaceholderEmail = e => /@sem-login\.charao$/.test(e || '');

// login: acesso ao sistema (regras de Colaborador). Sem login: e-mail opcional, líder conduz as tarefas.
function readExternalBody(body, current) {
  const login = body.login_enabled === true || body.login_enabled === 1 || body.login_enabled === 'on' || body.login_enabled === '1';
  let email = str(body.email, { max: 160, label: 'E-mail' })?.toLowerCase();
  if (email && isPlaceholderEmail(email)) email = null;
  if (login && !email) throw badRequest('Para dar acesso ao sistema, informe o e-mail (login) do terceirizado.');
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw badRequest('E-mail inválido.');
  const d = {
    name: str(body.name, { max: 120, required: true, label: 'Nome' }),
    email: email || (current && isPlaceholderEmail(current.email) ? current.email : placeholderEmail()),
    role: 'colaborador',
    access_scope: login ? oneOf(body.access_scope, SCOPES, 'Escopo de acesso', 'projetos') : 'projetos',
    manager_id: intOrNull(body.manager_id),
    job_title: str(body.job_title, { max: 120, label: 'Função' }),
    phone: str(body.phone, { max: 40, label: 'Telefone' }),
    company: str(body.company, { max: 160, label: 'Empresa terceirizada' }),
    login_enabled: login ? 1 : 0,
  };
  if (!d.manager_id) throw badRequest('Informe o líder do terceirizado (colaborador, coordenador, gestor ou administrador).');
  const leader = one('SELECT * FROM users WHERE id = ?', d.manager_id);
  if (!leader || !leader.active || leader.is_external) throw badRequest('O líder deve ser um usuário interno ativo (colaborador, coordenador, gestor ou administrador).');
  const projectIds = [...new Set((Array.isArray(body.project_ids) ? body.project_ids : []).map(intOrNull).filter(Boolean))];
  for (const p of projectIds) if (!one('SELECT id FROM projects WHERE id = ?', p)) throw badRequest('Projeto inválido na lista de acesso.');
  // O terceirizado só aparece nos projetos liberados a ele
  if (body.project_ids !== undefined && d.access_scope !== 'total' && !projectIds.length) throw badRequest('Marque ao menos um projeto liberado para o terceirizado.');
  return { d, projectIds };
}

// Acesso total: acessa também os projetos internos? (só muda quando o formulário envia)
const readTotalInternal = (body, cur = 1) => (body.total_internal === undefined ? cur : [true, 1, '1', 'on', 'true'].includes(body.total_internal) ? 1 : 0);

function readUserBody(body, { creating }) {
  const d = {
    name: str(body.name, { max: 120, required: true, label: 'Nome' }),
    email: str(body.email, { max: 160, required: true, label: 'E-mail' })?.toLowerCase(),
    role: oneOf(body.role, ROLES, 'Perfil'),
    access_scope: oneOf(body.access_scope, SCOPES, 'Escopo de acesso', 'projetos'),
    manager_id: intOrNull(body.manager_id),
    job_title: str(body.job_title, { max: 120, label: 'Cargo' }),
    phone: str(body.phone, { max: 40, label: 'Telefone' }),
    // Liberação da seção Contratos (e das tarefas da área restrita)
    can_contracts: body.can_contracts === true || body.can_contracts === 1 || body.can_contracts === '1' || body.can_contracts === 'on' ? 1 : 0,
    can_finance: body.can_finance === true || body.can_finance === 1 || body.can_finance === '1' || body.can_finance === 'on' ? 1 : 0,
    sections: Array.isArray(body.sections) ? JSON.stringify([...new Set(body.sections.filter(x => SECTIONS.includes(x)))]) : (body.sections ?? null),
    home: body.home === 'pessoal' || body.home === 'empresa' ? body.home : null,
  };
  if (Array.isArray(body.sections)) {
    d.can_contracts = body.sections.includes('contratos') ? 1 : 0;
    d.can_finance = body.sections.includes('financeiro') ? 1 : 0;
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email)) throw badRequest('E-mail inválido.');
  if (d.role === 'admin') d.access_scope = 'total';
  const projectIds = [...new Set((Array.isArray(body.project_ids) ? body.project_ids : []).map(intOrNull).filter(Boolean))];
  for (const p of projectIds) if (!one('SELECT id FROM projects WHERE id = ?', p)) throw badRequest('Projeto inválido na lista de acesso.');
  if (creating) validatePasswordStrength(body.password);
  return { d, projectIds };
}

export function assertNoManagerCycle(userId, managerId) {
  if (!managerId) return;
  if (managerId === userId) throw badRequest('Um usuário não pode ser gestor de si mesmo.');
  if (!one('SELECT id FROM users WHERE id = ?', managerId)) throw badRequest('Gestor inválido.');
  if (userId && teamIds(userId).has(managerId)) throw badRequest('Hierarquia inválida: o gestor escolhido é subordinado deste usuário.');
}

// Cadastro de usuários: seção própria (administradores sempre). Quem não é administrador não cria nem edita
// administradores e só libera seções que ele mesmo tem.
function requireCadastro(ctx, target = null, body = {}) {
  requireSection(ctx.user, 'cadastro_usuarios');
  if (target && !sameCompanyOk(ctx, target.id)) throw notFound('Usuário não encontrado.');
  if (isAdmin(ctx.user)) return;
  if (target && target.role === 'admin') throw forbidden('Somente administradores alteram administradores.');
  if (body.role === 'admin') throw forbidden('Somente administradores criam administradores.');
  if (Array.isArray(body.sections)) {
    const mine = sectionsOf(ctx.user);
    const extra = body.sections.filter(s => !mine.has(s) && !(target && sectionsOf(target).has(s)));
    if (extra.length) throw forbidden('Você só pode liberar as seções que você mesmo tem.');
  }
}

// Senha e e-mail de login dão o controle da conta: quem não é administrador só mexe na conta de quem tem
// acesso igual ou menor que o dele (perfil, alcance, seções, projetos e empresas).
const ROLE_RANK = { colaborador: 0, gestor: 1, coordenador: 1, admin: 2 };
export function canManageLogin(ctx, target) {
  const me = ctx.user;
  if (isAdmin(me) || target.id === me.id) return true;
  const within = (theirs, mine) => mine === null || (theirs !== null && [...theirs].every(x => mine.has(x)));
  return ROLE_RANK[target.role] <= ROLE_RANK[me.role] && SCOPE_RANK[target.access_scope] <= SCOPE_RANK[me.access_scope]
    && within(sectionsOf(target), sectionsOf(me))
    && within(accessibleProjectIds(target), accessibleProjectIds(me))
    && within(visibleCompanies({ user: target }), visibleCompanies({ user: me }));
}
function requireLoginControl(ctx, target) {
  if (!canManageLogin(ctx, target)) throw forbidden('Esta pessoa tem um acesso maior que o seu: somente um administrador altera a senha ou o e-mail de login dela.');
}

// Quem não é administrador só libera até o acesso que ele mesmo tem, e não muda o próprio acesso.
// O que a pessoa já tinha é mantido. Devolve o corpo com os projetos que quem edita não enxerga preservados.
const SCOPE_RANK = { proprias: 0, projetos: 1, total: 2 };
const truthy = v => [true, 1, '1', 'on', 'true'].includes(v);
function limitGrant(ctx, target, body) {
  const me = ctx.user;
  if (isAdmin(me)) return body;
  const out = { ...body };
  const had = new Set(target ? all('SELECT project_id FROM user_project_access WHERE user_id = ?', target.id).map(r => r.project_id) : []);
  const sees = p => canAccessProject(me, p, ctx.projects);
  if (body.project_ids !== undefined) {
    const asked = (Array.isArray(body.project_ids) ? body.project_ids : []).map(intOrNull).filter(Boolean);
    if (asked.some(p => !had.has(p) && !sees(p))) throw forbidden('Você só pode liberar projetos que você mesmo acessa.');
    out.project_ids = [...new Set([...asked, ...[...had].filter(p => !sees(p))])];
  }
  const scope = body.access_scope || target?.access_scope || 'projetos';
  const internal = !!readTotalInternal(body, target?.total_internal);
  // Próprio acesso: só um administrador muda (os dados pessoais continuam editáveis)
  if (target?.id === me.id) {
    const secs = [...sectionsOf(target)].sort().join();
    const changed = (body.role && body.role !== target.role) || scope !== target.access_scope || internal !== !!target.total_internal
      || (Array.isArray(body.sections) && [...new Set(body.sections)].sort().join() !== secs)
      || ['can_contracts', 'can_finance'].some(k => body[k] !== undefined && truthy(body[k]) !== !!target[k])
      || (body.project_ids !== undefined && [...out.project_ids].sort().join() !== [...had].sort().join());
    if (changed) throw forbidden('Somente um administrador altera o seu próprio acesso.');
    return out;
  }
  if (scope in SCOPE_RANK && scope !== target?.access_scope && SCOPE_RANK[scope] > (target ? SCOPE_RANK[target.access_scope] : -1)
    && (SCOPE_RANK[scope] > SCOPE_RANK[me.access_scope] || (scope === 'total' && chosenCompanies(me)))) {
    throw forbidden('Você não pode liberar um acesso maior que o seu.');
  }
  if (scope === 'total' && internal && !(target?.access_scope === 'total' && target.total_internal) && !me.total_internal) {
    throw forbidden('Você não pode liberar os projetos internos: o seu acesso não inclui eles.');
  }
  // Contratos/Financeiro e seções que viriam junto com a troca de perfil
  if (!Array.isArray(body.sections)) {
    const mine = sectionsOf(me);
    const flag = k => (body[k] === undefined ? target?.[k] : truthy(body[k]) ? 1 : 0);
    const base = target || { role: body.role, sections: '[]', is_external: 0 };
    const after = sectionsOf({ ...base, role: body.role && body.role !== 'terceirizado' ? body.role : base.role, can_contracts: flag('can_contracts'), can_finance: flag('can_finance') });
    const before = target ? sectionsOf(target) : new Set();
    if ([...after].some(s => !mine.has(s) && !before.has(s))) throw forbidden('Você só pode liberar as seções que você mesmo tem.');
  }
  return out;
}

export function createUser(ctx, body, ip) {
  requireCadastro(ctx, null, body);
  body = limitGrant(ctx, null, body);
  if (body.role === 'terceirizado') {
    const { d, projectIds } = readExternalBody(body);
    if (d.login_enabled) validatePasswordStrength(body.password);
    if (one('SELECT id FROM users WHERE email = ?', d.email)) throw badRequest('Já existe um usuário com este e-mail.');
    return tx(() => {
      const r = run(`INSERT INTO users (name, email, password_hash, role, access_scope, manager_id, job_title, phone, is_external, company, login_enabled, must_change_password)
        VALUES (?,?,?,?,?,?,?,?,1,?,?,?)`, d.name, d.email, d.login_enabled ? hashPassword(body.password) : NO_LOGIN, d.role, d.access_scope,
        d.manager_id, d.job_title, d.phone, d.company, d.login_enabled, d.login_enabled);
      const id = Number(r.lastInsertRowid);
      for (const p of projectIds) run('INSERT INTO user_project_access (user_id, project_id) VALUES (?,?)', id, p);
      run('UPDATE users SET total_internal = ? WHERE id = ?', readTotalInternal(body), id);
      applyUserCompany(id, body, { only: companyRestriction(ctx), allowed: visibleCompanies(ctx) });
      applyVisibleCompanies(ctx, id, body, ip);
      audit(ctx.user.id, 'user', id, d.login_enabled ? 'Terceirizado cadastrado (com acesso ao sistema)' : 'Terceirizado cadastrado (sem login)',
        { nome: d.name, empresa: d.company || '—', lider: one('SELECT name FROM users WHERE id = ?', d.manager_id).name, projetos: projectIds }, ip);
      return id;
    });
  }
  const { d, projectIds } = readUserBody(body, { creating: true });
  if (one('SELECT id FROM users WHERE email = ?', d.email)) throw badRequest('Já existe um usuário com este e-mail.');
  assertNoManagerCycle(null, d.manager_id);
  if (d.manager_id && one('SELECT is_external FROM users WHERE id = ?', d.manager_id)?.is_external) throw badRequest('Um terceirizado não pode ser gestor de outro usuário.');
  return tx(() => {
    const r = run(`INSERT INTO users (name, email, password_hash, role, access_scope, manager_id, job_title, phone, can_contracts, can_finance, sections, home, must_change_password)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,1)`, d.name, d.email, hashPassword(body.password), d.role, d.access_scope, d.manager_id, d.job_title, d.phone, d.can_contracts, d.can_finance, Array.isArray(body.sections) ? d.sections : null, d.home);
    const id = Number(r.lastInsertRowid);
    for (const p of projectIds) run('INSERT INTO user_project_access (user_id, project_id) VALUES (?,?)', id, p);
    run('UPDATE users SET total_internal = ? WHERE id = ?', readTotalInternal(body), id);
    applyUserCompany(id, body, { fallback: companyRestriction(ctx), only: companyRestriction(ctx), allowed: visibleCompanies(ctx) });
    applyVisibleCompanies(ctx, id, body, ip);
    audit(ctx.user.id, 'user', id, 'Usuário criado', { email: d.email, perfil: d.role, escopo: d.access_scope, internos: !!readTotalInternal(body), projetos: projectIds, contratos: !!d.can_contracts, financeiro: !!d.can_finance }, ip);
    return id;
  });
}

export function updateUser(ctx, id, body, ip) {
  requireCadastro(ctx, one('SELECT * FROM users WHERE id = ?', id), body);
  const u = one('SELECT * FROM users WHERE id = ?', id);
  if (!u) throw notFound('Usuário não encontrado.');
  body = limitGrant(ctx, u, body);
  if (u.is_external) { const r = updateExternal(ctx, u, body, ip); applyUserCompany(u.id, body, { only: companyRestriction(ctx), allowed: visibleCompanies(ctx) }); applyVisibleCompanies(ctx, u.id, body, ip); return r; }
  if (body.role === 'terceirizado') throw badRequest('Um usuário interno não pode ser convertido em terceirizado. Cadastre um novo terceirizado.');
  if (body.manager_id && one('SELECT is_external FROM users WHERE id = ?', intOrNull(body.manager_id))?.is_external) throw badRequest('Um terceirizado não pode ser gestor de outro usuário.');
  // Pessoa sem acesso (cadastrada na Gestão da Equipe): o acesso é liberado informando e-mail e senha provisória
  const noLogin = !u.login_enabled;
  const grant = noLogin && !!body.password;
  const { d, projectIds } = readUserBody({ ...u, ...body, email: grant || (body.email && !isPlaceholderEmail(body.email)) ? body.email : u.email }, { creating: false });
  if (grant) {
    if (isPlaceholderEmail(d.email)) throw badRequest('Informe o e-mail (login) para liberar o acesso.');
    validatePasswordStrength(body.password);
  }
  if (grant || (u.login_enabled && d.email !== u.email)) requireLoginControl(ctx, u);
  const dup = one('SELECT id FROM users WHERE email = ? AND id <> ?', d.email, id);
  if (dup) throw badRequest('Já existe um usuário com este e-mail.');
  assertNoManagerCycle(id, d.manager_id);
  if (u.role === 'admin' && d.role !== 'admin') ensureAnotherAdmin(id);
  const active = body.active === undefined ? u.active : body.active ? 1 : 0;
  if (!active && id === ctx.user.id) throw badRequest('Você não pode desativar o próprio usuário.');
  if (u.role === 'admin' && !active) ensureAnotherAdmin(id);
  tx(() => {
    const secGiven = Array.isArray(body.sections);
    const newCt = secGiven || body.can_contracts !== undefined ? d.can_contracts : u.can_contracts;
    const newFin = secGiven || body.can_finance !== undefined ? d.can_finance : u.can_finance;
    const newSec = secGiven ? d.sections : u.sections;
    run(`UPDATE users SET name=?, email=?, role=?, access_scope=?, manager_id=?, job_title=?, phone=?, can_contracts=?, can_finance=?, sections=?, home=?, active=?, updated_at=datetime('now') WHERE id=?`,
      d.name, d.email, d.role, d.access_scope, d.manager_id, d.job_title, d.phone, newCt, newFin, newSec, d.home, active, id);
    const newInt = readTotalInternal(body, u.total_internal);
    run('UPDATE users SET total_internal = ? WHERE id = ?', newInt, id);
    if (grant) {
      run(`UPDATE users SET login_enabled = 1, password_hash = ?, must_change_password = 1 WHERE id = ?`, hashPassword(body.password), id);
      audit(ctx.user.id, 'user', id, 'Acesso ao sistema liberado', { email: d.email }, ip);
    }
    const finChanged = !!u.can_finance !== !!newFin;
    // Compara sem depender da ordem: salvar sem mudar as seções não encerra a sessão da pessoa
    const secKey = list => [...new Set(list)].sort().join();
    const secChanged = secGiven && secKey(sectionsOf(u)) !== secKey(sectionsOf({ ...u, role: d.role, sections: newSec, can_contracts: newCt, can_finance: newFin }));
    const ctChanged = finChanged || secChanged || !!u.can_contracts !== !!newCt;
    const before = all('SELECT project_id FROM user_project_access WHERE user_id = ?', id).map(r => r.project_id).sort();
    if (body.project_ids !== undefined) {
      run('DELETE FROM user_project_access WHERE user_id = ?', id);
      for (const p of projectIds) run('INSERT INTO user_project_access (user_id, project_id) VALUES (?,?)', id, p);
    }
    const permChanged = ctChanged || newInt !== u.total_internal || u.role !== d.role || u.access_scope !== d.access_scope || (body.project_ids !== undefined && before.join() !== [...projectIds].sort().join());
    audit(ctx.user.id, 'user', id, permChanged ? 'Permissões alteradas' : 'Usuário atualizado', {
      perfil: `${u.role} → ${d.role}`, escopo: `${u.access_scope} → ${d.access_scope}`, projetos: projectIds, ativo: !!active,
      ...(newInt !== u.total_internal ? { projetos_internos: newInt ? 'liberado' : 'retirado' } : {}),
      ...(!!u.can_contracts !== !!newCt ? { contratos: newCt ? 'liberado' : 'retirado' } : {}),
      ...(secChanged ? { secoes: JSON.parse(newSec) } : {}),
      ...(finChanged ? { financeiro: newFin ? 'liberado' : 'retirado' } : {}),
      gestor: d.manager_id,
    }, ip);
    // Encerra sessões ao desativar ou ao reduzir permissões, forçando novo login
    if (!active || permChanged) destroyUserSessions(id);
    applyUserCompany(id, body, { only: companyRestriction(ctx), allowed: visibleCompanies(ctx) });
    applyVisibleCompanies(ctx, id, body, ip);
  });
}

// Empresas que a pessoa pode ver (só administradores alteram). 'padrao'/null = regra padrão; lista = a própria + as marcadas.
function applyVisibleCompanies(ctx, id, body, ip) {
  if (body.visible_companies === undefined) return;
  if (!isAdmin(ctx.user)) throw forbidden('Somente administradores alteram as empresas que cada pessoa pode ver.');
  const u = one('SELECT id, role, company_id, visible_company_ids FROM users WHERE id = ?', id);
  let val = null;
  if (Array.isArray(body.visible_companies) && u.role !== 'admin') {
    const ids = [...new Set(body.visible_companies.map(intOrNull).filter(Boolean))].filter(x => x !== u.company_id).sort((a, b) => a - b);
    for (const c of ids) if (!one('SELECT id FROM companies WHERE id = ?', c)) throw badRequest('Empresa inválida na lista de empresas visíveis.');
    val = JSON.stringify(ids);
  } else if (body.visible_companies !== null && body.visible_companies !== 'padrao') throw badRequest('Lista de empresas visíveis inválida.');
  if (val === u.visible_company_ids) return;
  run('UPDATE users SET visible_company_ids = ? WHERE id = ?', val, id);
  const names = v => (v == null ? 'padrão' : ['própria', ...JSON.parse(v).map(c => one('SELECT name FROM companies WHERE id = ?', c)?.name || c)].join(', '));
  audit(ctx.user.id, 'user', id, 'Empresas visíveis alteradas', { antes: names(u.visible_company_ids), depois: names(val) }, ip);
  destroyUserSessions(id);
}

function ensureAnotherAdmin(exceptId) {
  const n = one(`SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND active = 1 AND id <> ?`, exceptId).n;
  if (!n) throw badRequest('É necessário manter pelo menos um administrador ativo.');
}

export function resetPassword(ctx, id, body, ip) {
  requireCadastro(ctx, one('SELECT * FROM users WHERE id = ?', id));
  const target = one('SELECT * FROM users WHERE id = ?', id);
  if (!target) throw notFound();
  requireLoginControl(ctx, target);
  if (!target.login_enabled) throw badRequest('Esta pessoa não tem acesso ao sistema.');
  validatePasswordStrength(body.password);
  run(`UPDATE users SET password_hash = ?, must_change_password = 1, updated_at = datetime('now') WHERE id = ?`, hashPassword(body.password), id);
  destroyUserSessions(id);
  audit(ctx.user.id, 'user', id, 'Senha redefinida pelo administrador', null, ip);
}

export function changeOwnPassword(user, body, ip) {
  if (!verifyPassword(String(body.current || ''), user.password_hash)) throw badRequest('Senha atual incorreta.');
  validatePasswordStrength(body.password);
  if (body.password === body.current) throw badRequest('A nova senha deve ser diferente da atual.');
  run(`UPDATE users SET password_hash = ?, must_change_password = 0, updated_at = datetime('now') WHERE id = ?`, hashPassword(body.password), user.id);
  audit(user.id, 'user', user.id, 'Senha alterada pelo próprio usuário', null, ip);
}

export function assertCanSeeUser(ctx, id) {
  if (!canSeeUser(ctx, id)) throw forbidden();
}

function updateExternal(ctx, u, body, ip) {
  const { d, projectIds } = readExternalBody({ ...u, project_ids: undefined, ...body, login_enabled: 'login_enabled' in body ? body.login_enabled : u.login_enabled }, u);
  const dup = one('SELECT id FROM users WHERE email = ? AND id <> ?', d.email, u.id);
  if (dup) throw badRequest('Já existe um usuário com este e-mail.');
  const enabling = d.login_enabled && !u.login_enabled;
  if (enabling || (u.login_enabled && d.email !== u.email)) requireLoginControl(ctx, u);
  if (enabling) validatePasswordStrength(body.password);
  const active = body.active === undefined ? u.active : body.active ? 1 : 0;
  tx(() => {
    run(`UPDATE users SET name=?, email=?, manager_id=?, job_title=?, phone=?, company=?, access_scope=?, login_enabled=?, active=?, updated_at=datetime('now') WHERE id=?`,
      d.name, d.email, d.manager_id, d.job_title, d.phone, d.company, d.access_scope, d.login_enabled, active, u.id);
    const newInt = readTotalInternal(body, u.total_internal);
    run('UPDATE users SET total_internal = ? WHERE id = ?', newInt, u.id);
    if (enabling) run('UPDATE users SET password_hash = ?, must_change_password = 1 WHERE id = ?', hashPassword(body.password), u.id);
    if (!d.login_enabled && u.login_enabled) run('UPDATE users SET password_hash = ? WHERE id = ?', NO_LOGIN, u.id);
    const before = all('SELECT project_id FROM user_project_access WHERE user_id = ?', u.id).map(r => r.project_id).sort().join();
    if (body.project_ids !== undefined) {
      run('DELETE FROM user_project_access WHERE user_id = ?', u.id);
      for (const p of projectIds) run('INSERT INTO user_project_access (user_id, project_id) VALUES (?,?)', u.id, p);
    }
    const permChanged = newInt !== u.total_internal || d.login_enabled !== u.login_enabled || d.access_scope !== u.access_scope || (body.project_ids !== undefined && before !== [...projectIds].sort().join());
    if (!active || permChanged) destroyUserSessions(u.id);
    audit(ctx.user.id, 'user', u.id, permChanged ? 'Terceirizado: acesso/permissões alterados' : 'Terceirizado atualizado', {
      nome: d.name, empresa: d.company || '—', lider: one('SELECT name FROM users WHERE id = ?', d.manager_id).name,
      acesso_ao_sistema: !!d.login_enabled, projetos: body.project_ids !== undefined ? projectIds : '(sem alteração)', ativo: !!active }, ip);
  });
}

// ---------- Foto de perfil ----------
// A própria pessoa, quem tem o Cadastro de usuários ou a Gestão da Equipe (administradores só por administradores)
function canEditAvatar(ctx, target) {
  if (target.id === ctx.user.id) return true;
  if (target.role === 'admin' && !isAdmin(ctx.user)) return false;
  return isAdmin(ctx.user) || hasSection(ctx.user, 'cadastro_usuarios') || hasSection(ctx.user, 'equipe');
}
export function setAvatar(ctx, id, body, ip) {
  const u = one('SELECT * FROM users WHERE id = ?', id);
  if (!u) throw notFound('Pessoa não encontrada.');
  if (!canEditAvatar(ctx, u)) throw forbidden('Você não pode alterar a foto desta pessoa.');
  const saved = saveImageFromDataUrl(body.data);
  if (isPdf(saved.mime)) { deleteStored(saved.stored_name); throw badRequest('Envie uma imagem (JPG, PNG ou WEBP).'); }
  run(`UPDATE users SET avatar_file = ?, updated_at = datetime('now') WHERE id = ?`, saved.stored_name, id);
  if (u.avatar_file) deleteStored(u.avatar_file);
  audit(ctx.user.id, 'user', id, 'Foto de perfil alterada', { pessoa: u.name }, ip);
  return { avatar: saved.stored_name };
}
export function removeAvatar(ctx, id, ip) {
  const u = one('SELECT * FROM users WHERE id = ?', id);
  if (!u) throw notFound('Pessoa não encontrada.');
  if (!canEditAvatar(ctx, u)) throw forbidden('Você não pode alterar a foto desta pessoa.');
  if (u.avatar_file) {
    run(`UPDATE users SET avatar_file = NULL, updated_at = datetime('now') WHERE id = ?`, id);
    deleteStored(u.avatar_file);
    audit(ctx.user.id, 'user', id, 'Foto de perfil removida', { pessoa: u.name }, ip);
  }
  return { avatar: null };
}
export function avatarFile(id) {
  const u = one('SELECT avatar_file FROM users WHERE id = ?', id);
  if (!u?.avatar_file) throw notFound('Sem foto.');
  const ext = u.avatar_file.split('.').pop();
  return { stored_name: u.avatar_file, mime: { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', svg: 'image/svg+xml' }[ext] || 'image/jpeg' };
}
// Fotos de todos (para as telas trocarem as iniciais pela foto)
export const avatarMap = () => all('SELECT id, name, avatar_file FROM users WHERE avatar_file IS NOT NULL').map(u => ({ id: u.id, name: u.name, v: u.avatar_file.slice(0, 8) }));

// ---------- Exclusão permanente (administrador) ----------
// Só para quem não tem tarefas nem outros registros que precisam ficar no histórico.
// Removidos junto: sessões, liberações de projeto, férias da própria pessoa e a foto. Subordinados passam ao gestor dela.
// Na auditoria, as ações antigas da pessoa ficam com o nome registrado.
const REF_LABEL = {
  tasks: 'Tarefas', task_assignees: 'Tarefas', recurrence_assignees: 'Tarefas recorrentes', task_history: 'Histórico de tarefas', task_reschedules: 'Reagendamentos de tarefas', task_files: 'Arquivos de tarefas',
  recurrences: 'Tarefas recorrentes', recurrence_files: 'Arquivos de recorrências', checklist_items: 'Itens de check-list', checklist_answers: 'Respostas de check-list',
  checklist_files: 'Fotos de check-list', projects: 'Projetos cadastrados', project_templates: 'Modelos de projeto', dependencies: 'Dependências entre tarefas',
  dependency_events: 'Histórico de dependências', calendar_days: 'Dias do calendário', contracts: 'Contratos', measurements: 'Medições de contratos',
  finance_obligations: 'Tarefas financeiras', finance_items: 'Pagamentos registrados', project_records: 'Registros do projeto', record_items: 'Itens de ata',
  record_files: 'Anexos de registros', record_task_links: 'Vínculos de registros', vacations: 'Férias de outras pessoas (decididas/solicitadas)',
  processes: 'Processos da Empresa', process_versions: 'Versões de processos', process_files: 'Documentos de processos', ai_tools: 'Ferramentas de Gestão', ai_tool_files: 'Arquivos das Ferramentas de Gestão', payroll_people: 'Folha (Administrativa)',
  payroll_months: 'Folhas criadas/fechadas', reimbursements: 'Reembolsos', reimbursement_files: 'Comprovantes de reembolso',
  quote_item_owners: 'Responsabilidades em itens de cotação', quote_task_links: 'Tarefas vinculadas a mapas de cotação', quote_item_tasks: 'Subtarefas de itens de cotação',
};
// Referências que a exclusão resolve sozinha
const AUTO = new Set(['ai_tools.created_by', 'ai_tools.updated_by', 'ai_tool_files.uploaded_by', 'sessions.user_id', 'project_members.user_id', 'user_project_access.user_id', 'vacations.user_id', 'users.manager_id', 'projects.lead_id', 'processes.owner_id', 'audit_log.actor_id']);
function userRefs() {
  const out = [];
  for (const t of all(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`)) {
    for (const f of all(`PRAGMA foreign_key_list("${t.name}")`)) if (f.table === 'users') out.push({ table: t.name, col: f.from });
  }
  return out;
}

export function deletionInfo(ctx, id) {
  requireAdmin(ctx.user);
  const u = one('SELECT id, name, role FROM users WHERE id = ?', id);
  if (!u) throw notFound('Pessoa não encontrada.');
  const counts = new Map();
  for (const r of userRefs()) {
    if (AUTO.has(`${r.table}.${r.col}`)) continue;
    // Férias da própria pessoa saem junto (só contam as de outras pessoas)
    const extra = r.table === 'vacations' ? ' AND user_id <> ?' : '';
    const n = one(`SELECT COUNT(*) AS n FROM "${r.table}" WHERE "${r.col}" = ?${extra}`, ...(extra ? [id, id] : [id])).n;
    if (!n) continue;
    const label = REF_LABEL[r.table] || r.table;
    counts.set(label, (counts.get(label) || 0) + n);
  }
  const tasks = one('SELECT COUNT(*) AS n FROM tasks WHERE assignee_id = ? OR creator_id = ? OR assigned_by_id = ? OR reviewed_by = ? OR cancelled_by = ? OR EXISTS (SELECT 1 FROM task_assignees ta WHERE ta.task_id = tasks.id AND ta.user_id = ?)', id, id, id, id, id, id).n;
  const blockers = [...counts].map(([label, count]) => ({ label, count })).sort((a, b) => (b.label === 'Tarefas') - (a.label === 'Tarefas') || b.count - a.count);
  const reasons = [];
  if (u.id === ctx.user.id) reasons.push('Você não pode excluir o próprio usuário.');
  return { id: u.id, name: u.name, tasks, blockers, can_delete: !reasons.length && !blockers.length, reasons,
    subordinates: one('SELECT COUNT(*) AS n FROM users WHERE manager_id = ?', id).n };
}

export function deleteUserPermanently(ctx, id, ip) {
  const info = deletionInfo(ctx, id);
  if (info.reasons.length) throw badRequest(info.reasons[0]);
  if (info.blockers.length) throw badRequest(`Não é possível excluir: ${info.blockers.map(b => `${b.label} (${b.count})`).join(', ')}. Inative a pessoa em vez de excluir.`);
  const u = one('SELECT * FROM users WHERE id = ?', id);
  if (u.role === 'admin') ensureAnotherAdmin(id);
  tx(() => {
    run('UPDATE users SET manager_id = ? WHERE manager_id = ?', u.manager_id && u.manager_id !== id ? u.manager_id : null, id);
    run(`UPDATE audit_log SET details = json_set(CASE WHEN json_valid(details) THEN details ELSE '{}' END, '$.usuario_excluido', ?), actor_id = NULL WHERE actor_id = ?`, u.name, id);
    run('DELETE FROM users WHERE id = ?', id);
    audit(ctx.user.id, 'user', id, 'Usuário excluído permanentemente', { nome: u.name, email: u.email, perfil: u.role }, ip);
  });
  if (u.avatar_file) deleteStored(u.avatar_file);
  return { ok: true };
}
