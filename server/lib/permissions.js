// Regras de autorização — TODA verificação de acesso do backend passa por aqui.
// Perfis: admin (controle total), gestor (gerencia projetos acessíveis e acompanha a equipe),
// coordenador (igual ao gestor e também confere as próprias tarefas),
// colaborador (executa e cria tarefas nos projetos acessíveis).
// Escopo de acesso: total | projetos (lista liberada) | proprias (só tarefas próprias nos projetos liberados).
// Acesso total sem os internos (total_internal = 0): vê todas as obras; dos projetos internos, só os que lidera ou em que foi marcado.
import { all, one } from '../db.js';
import { forbidden } from './http.js';
import { isResponsible, inTeam, ledWithoutLogin } from './responsibles.js';

export const isAdmin = u => u.role === 'admin';
// Gestor e Coordenador têm as mesmas permissões de gestão
export const isManagerRole = u => u.role === 'gestor' || u.role === 'coordenador';

// Áreas internas restritas: 1 = Contratos (liberação can_contracts), 2 = Financeiro (liberação can_finance)
const RESTRICTED_FLAG = { 1: 'can_contracts', 2: 'can_finance' };
const restrictedRows = () => all('SELECT id, restricted FROM projects WHERE restricted > 0');
const allowed = (user, r) => !!user?.[RESTRICTED_FLAG[r.restricted]];
export const restrictedProjectIds = () => new Set(restrictedRows().map(r => r.id));
export const hiddenProjectIds = user => new Set(restrictedRows().filter(r => !allowed(user, r)).map(r => r.id));

// Empresas que a pessoa pode ver, quando marcadas no cadastro (users.visible_company_ids):
// null = sem escolha (regra padrão); Set = a própria empresa + as marcadas. Administradores veem todas.
export function chosenCompanies(user) {
  if (!user || isAdmin(user) || user.visible_company_ids == null) return null;
  let list;
  try { list = JSON.parse(user.visible_company_ids); } catch { return null; }
  if (!Array.isArray(list)) return null;
  const own = user.company_id !== undefined ? user.company_id : one('SELECT company_id FROM users WHERE id = ?', user.id)?.company_id;
  return new Set([...list.map(Number), own].filter(Boolean));
}

// null = todos os projetos; Set = apenas os ids listados
export function accessibleProjectIds(user) {
  const ids = baseProjectIds(user);
  // Empresas escolhidas: projetos das demais empresas ficam escondidos (Contratos e Financeiro seguem a própria liberação)
  const cos = chosenCompanies(user);
  if (!cos) return ids;
  const out = new Set();
  for (const p of all('SELECT id, company_id, restricted FROM projects')) {
    if (ids !== null && !ids.has(p.id)) continue;
    if (p.restricted > 0 || !p.company_id || cos.has(p.company_id)) out.add(p.id);
  }
  return out;
}
function baseProjectIds(user) {
  const restricted = restrictedRows();
  const hidden = new Set(restricted.filter(r => !allowed(user, r)).map(r => r.id));
  if (isAdmin(user) || user.access_scope === 'total') {
    const noInternal = !isAdmin(user) && user.total_internal === 0;
    if (!hidden.size && !noInternal) return null;
    const out = new Set(all('SELECT id FROM projects').map(r => r.id).filter(id => !hidden.has(id)));
    if (noInternal) {
      for (const r of all(`SELECT p.id FROM projects p WHERE p.kind = 'interno' AND p.restricted = 0 AND p.lead_id IS NOT ?
          AND NOT EXISTS (SELECT 1 FROM user_project_access a WHERE a.user_id = ? AND a.project_id = p.id)`, user.id, user.id)) out.delete(r.id);
    }
    return out;
  }
  const ids = new Set(all('SELECT project_id FROM user_project_access WHERE user_id = ?', user.id).map(r => r.project_id));
  for (const r of all('SELECT id FROM projects WHERE lead_id = ?', user.id)) ids.add(r.id);
  // Liberado: acessa a área restrita correspondente; sem liberação, nunca
  for (const r of restricted) { if (hidden.has(r.id)) ids.delete(r.id); else ids.add(r.id); }
  return ids;
}

export function canAccessProject(user, projectId, ids = accessibleProjectIds(user)) {
  return ids === null || ids.has(projectId);
}

// Subordinados diretos e indiretos
export function teamIds(userId) {
  const rows = all('SELECT id, manager_id FROM users');
  const byMgr = new Map();
  for (const r of rows) {
    if (!r.manager_id) continue;
    if (!byMgr.has(r.manager_id)) byMgr.set(r.manager_id, []);
    byMgr.get(r.manager_id).push(r.id);
  }
  const out = new Set();
  const stack = [...(byMgr.get(userId) || [])];
  while (stack.length) {
    const id = stack.pop();
    if (out.has(id) || id === userId) continue;
    out.add(id);
    stack.push(...(byMgr.get(id) || []));
  }
  return out;
}

// Contexto de acesso calculado uma vez por requisição
export function accessContext(user) {
  // Check-lists em que o usuário (ou um terceirizado sem acesso liderado por ele) é responsável por algum item
  const checklist = new Set(all(`SELECT DISTINCT ci.task_id FROM checklist_items ci LEFT JOIN users u ON u.id = ci.assignee_id
    WHERE ci.assignee_id = ? OR (u.is_external = 1 AND u.login_enabled = 0 AND u.manager_id = ?)`, user.id, user.id).map(r => r.task_id));
  return { user, projects: accessibleProjectIds(user), team: teamIds(user.id), checklist, hidden: hiddenProjectIds(user) };
}

// Responsável do projeto: acompanha e confere as tarefas dos colaboradores no projeto (além do líder de cada pessoa)
const leadOf = t => (t.project_lead_id !== undefined ? t.project_lead_id : one('SELECT lead_id FROM projects WHERE id = ?', t.project_id)?.lead_id);
export const isProjectLead = (ctx, t) => !!ctx.user?.id && leadOf(t) === ctx.user.id;

export function canSeeTask(ctx, t) {
  const { user } = ctx;
  // Tarefas da área restrita (Contratos): somente liberados, inclusive administradores
  if ((ctx.hidden || hiddenProjectIds(user)).has(t.project_id)) return false;
  if (isAdmin(user)) return true;
  if (isProjectLead(ctx, t)) return true;
  if (t.creator_id === user.id || isResponsible(t, user.id)) return true;
  // Empresas escolhidas no cadastro: tarefas de projetos das demais empresas ficam escondidas
  if (!canAccessProject(user, t.project_id, ctx.projects) && hiddenByCompany(ctx, t.project_id)) return false;
  if (inTeam(t, ctx.team)) return true; // gestor acompanha a equipe
  if (ctx.checklist?.has(t.id)) return true; // responsável por itens do check-list
  if (!canAccessProject(user, t.project_id, ctx.projects)) return false;
  return user.access_scope !== 'proprias';
}

// Editar dados da solicitação (título, prazo, responsável, prioridade...)
export function canManageTask(ctx, t) {
  const { user } = ctx;
  if (isAdmin(user)) return true;
  if (t.creator_id === user.id) return true;
  if (isManagerRole(user)) {
    if (inTeam(t, ctx.team)) return true;
    return canAccessProject(user, t.project_id, ctx.projects) && user.access_scope !== 'proprias';
  }
  return false;
}

// Conferir (aprovar/devolver), salvo admin o responsável não confere a própria entrega.
// Terceirizado sem acesso ao sistema: a tarefa é conduzida pelo líder (registra e confere a execução)
export const isLeaderOfNoLogin = (ctx, t) => ledWithoutLogin(t, ctx.user.id).length > 0;

// Nenhum dos responsáveis confere a própria entrega. O líder de um terceirizado sem acesso confere a entrega dele.
// Coordenador confere as tarefas da equipe e também as próprias.
export function canReviewTask(ctx, t) {
  const own = isResponsible(t, ctx.user.id);
  if (isLeaderOfNoLogin(ctx, t) && !own) return true;
  // Responsável do projeto confere as entregas dos colaboradores no projeto (não a própria)
  if (isProjectLead(ctx, t) && !own) return true;
  if (!canManageTask(ctx, t)) return false;
  return isAdmin(ctx.user) || ctx.user.role === 'coordenador' || !own;
}

// Somente os responsáveis (qualquer um deles) registram a execução (gestores/admin podem concluir diretamente)
// Terceirizado sem acesso ao sistema: o líder registra a execução em seu nome
export function canExecuteTask(ctx, t) {
  return isResponsible(t, ctx.user.id) || isLeaderOfNoLogin(ctx, t);
}

// Alocar (trocar o responsável): qualquer pessoa liberada no projeto que veja a tarefa, enquanto ela não foi entregue
export function canReassignTask(ctx, t) {
  if (t.cancelled_at || !['aberta', 'em_andamento'].includes(t.status)) return false;
  return canManageTask(ctx, t) || (canSeeTask(ctx, t) && canAccessProject(ctx.user, t.project_id, ctx.projects));
}

export function canCreateTaskIn(ctx, projectId) {
  return canAccessProject(ctx.user, projectId, ctx.projects);
}

export function canManageProject(ctx, projectId) {
  const { user } = ctx;
  if (isAdmin(user)) return true;
  if (!isManagerRole(user)) return false;
  return projectId == null || canAccessProject(user, projectId, ctx.projects);
}

// Empresa: quem é de empresa de fora do grupo (parceira/terceirizada) só enxerga as pessoas da própria empresa.
// Administradores e quem é do grupo (Charão, LuS) seguem as regras de sempre.
function viewerCompany(ctx) {
  if (ctx._vco === undefined) {
    try { ctx._vco = one('SELECT c.id, c.kind FROM users u JOIN companies c ON c.id = u.company_id WHERE u.id = ?', ctx.user.id) || null; } catch { ctx._vco = null; }
  }
  return ctx._vco;
}
function hiddenByCompany(ctx, projectId) {
  const cos = ctx._cos !== undefined ? ctx._cos : (ctx._cos = chosenCompanies(ctx.user));
  if (!cos) return false;
  if (!ctx._pco) ctx._pco = new Map(all('SELECT id, company_id, restricted FROM projects').map(p => [p.id, p]));
  const p = ctx._pco.get(projectId);
  return !!p && !(p.restricted > 0) && !!p.company_id && !cos.has(p.company_id);
}
// Empresas cujas pessoas a pessoa enxerga: null = todas; Set = só estas
export function visibleCompanies(ctx) {
  if (!ctx?.user || isAdmin(ctx.user)) return null;
  if (ctx._vcs !== undefined) return ctx._vcs;
  const cos = chosenCompanies(ctx.user);
  if (cos) return (ctx._vcs = cos);
  const c = companyRestriction(ctx);
  return (ctx._vcs = c ? new Set([c]) : null);
}
export function companyRestriction(ctx) {
  if (!ctx?.user || isAdmin(ctx.user)) return null;
  const c = viewerCompany(ctx);
  return c && c.kind !== 'grupo' ? c.id : null;
}
export function sameCompanyOk(ctx, userId) {
  const cos = visibleCompanies(ctx);
  if (!cos || userId === ctx.user.id) return true;
  if (!ctx._uco) ctx._uco = new Map(all('SELECT id, company_id FROM users').map(r => [r.id, r.company_id]));
  return cos.has(ctx._uco.get(userId));
}

export function canSeeUser(ctx, userId) {
  const { user } = ctx;
  if (!sameCompanyOk(ctx, userId)) return false;
  return isAdmin(user) || user.id === userId || ctx.team.has(userId) || hasSection(user, 'cadastro_usuarios');
}

// Dados pessoais (e-mail, telefone) só para admin, o próprio e o gestor direto/indireto
export function canSeePersonalData(ctx, userId) {
  return canSeeUser(ctx, userId);
}

// ---------- Seções liberadas por usuário ----------
// Gestão de Obras · Gestão da Empresa · Administração. Sem lista salva, vale o padrão do perfil.
export const SECTIONS = ['dashboard', 'projetos', 'tarefas', 'usuarios', 'relatorios', 'contratos', 'financeiro', 'equipe', 'cadastro_usuarios', 'processos', 'folha', 'folha_campo', 'auditoria', 'configuracoes', 'vendas', 'fornecedores', 'ferramentas', 'almoxarifado'];
export const SECTION_LABEL = { dashboard: 'Visão da empresa', projetos: 'Projetos', tarefas: 'Tarefas', usuarios: 'Desempenho das pessoas', relatorios: 'Relatórios',
  contratos: 'Contratos', financeiro: 'Financeiro', equipe: 'Organograma e Férias', cadastro_usuarios: 'Cadastro da Equipe', processos: 'Processos da Empresa (edição)', folha: 'Folha (Administrativa)', folha_campo: 'Folha de Campo (valores e fechamento)', auditoria: 'Auditoria', configuracoes: 'Configurações', vendas: 'Vendas e Prospecção', fornecedores: 'Fornecedores', ferramentas: 'Ferramentas de Gestão', almoxarifado: 'Almoxarifado e Ferramentaria' };
export function defaultSections(u) {
  const s = ['dashboard', 'projetos', 'tarefas', 'usuarios', 'relatorios', 'fornecedores'];
  if (!u.is_external) s.push('ferramentas'); // terceirizados: liberar em Cadastro da Equipe → Seções
  if (u.can_contracts) s.push('contratos');
  if (u.can_finance) s.push('financeiro');
  if (isAdmin(u)) s.push('vendas'); // demais usuários: liberar em Cadastro da Equipe → Seções
  if (isAdmin(u)) s.push('equipe', 'cadastro_usuarios', 'processos', 'folha', 'folha_campo', 'auditoria');
  if (isAdmin(u) || isManagerRole(u)) s.push('configuracoes', 'almoxarifado'); // demais: liberar em Cadastro da Equipe → Seções
  if (isManagerRole(u)) s.push('processos'); // gestor e coordenador criam processos (publicação: administrador)
  return s;
}
export function sectionsOf(u) {
  if (!u) return new Set();
  let list = null;
  try { list = u.sections ? JSON.parse(u.sections) : null; } catch { list = null; }
  const set = new Set(Array.isArray(list) ? list.filter(x => SECTIONS.includes(x)) : defaultSections(u));
  // Contratos e Financeiro acompanham as liberações das áreas restritas
  if (u.can_contracts) set.add('contratos'); else set.delete('contratos');
  if (u.can_finance) set.add('financeiro'); else set.delete('financeiro');
  if (isAdmin(u)) set.add('cadastro_usuarios'); // administrador nunca perde o cadastro de usuários
  if (isAdmin(u)) set.add('vendas'); // seção nova: o administrador já começa com ela
  if (isAdmin(u)) set.add('almoxarifado'); // idem
  return set;
}
export const hasSection = (u, k) => sectionsOf(u).has(k);
export function requireSection(u, k) {
  if (!hasSection(u, k)) throw forbidden(`A seção ${SECTION_LABEL[k]} não está liberada para o seu usuário.`);
}

// Configurações gerais: seção Configurações (padrão: Gestor e Administrador)
export const canManageSettings = user => hasSection(user, 'configuracoes');
export function requireSettingsManager(user) {
  if (!canManageSettings(user)) throw forbidden('Apenas gestores e administradores alteram as configurações.');
}

export function requireAdmin(user) {
  if (!isAdmin(user)) throw forbidden('Apenas administradores podem realizar esta ação.');
}

// Usuários que podem ser responsáveis no projeto (terceirizados: somente se o projeto estiver liberado a eles)
export function usersWithProjectAccess(projectId) {
  return all(`SELECT u.id, u.name, u.job_title, u.role, u.is_external, u.company FROM users u
    WHERE u.active = 1 AND (u.role = 'admin'
      OR (u.access_scope = 'total' AND (u.total_internal = 1 OR NOT EXISTS (SELECT 1 FROM projects ip WHERE ip.id = ? AND ip.kind = 'interno' AND ip.restricted = 0)))
      OR EXISTS (SELECT 1 FROM user_project_access a WHERE a.user_id = u.id AND a.project_id = ?)
      OR EXISTS (SELECT 1 FROM projects p WHERE p.id = ? AND p.lead_id = u.id))
    ORDER BY u.is_external, u.name`, projectId, projectId, projectId);
}

export function userHasProjectAccess(userId, projectId) {
  const u = one('SELECT * FROM users WHERE id = ? AND active = 1', userId);
  if (!u) return false;
  return canAccessProject(u, projectId);
}
