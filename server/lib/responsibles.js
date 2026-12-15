// Responsáveis da tarefa: o principal (tasks.assignee_id) e os demais (task_assignees).
// Todos executam a tarefa e ela conta nos indicadores de cada um; nos totais, a tarefa conta uma vez.
import { all } from '../db.js';

const CO_SQL = `SELECT ta.task_id, u.id, u.name, u.is_external, u.login_enabled, u.manager_id AS leader_id, u.company,
    (SELECT l.name FROM users l WHERE l.id = u.manager_id) AS leader_name
  FROM task_assignees ta JOIN users u ON u.id = ta.user_id`;
const clean = (t, rows) => rows.filter(r => r.id !== t.assignee_id).map(({ task_id: _, ...r }) => r);

// Demais responsáveis: usa os já carregados na linha (attachCo) ou consulta pela tarefa
export function coOf(t) {
  if (!t) return [];
  if (t.co_assignees) return t.co_assignees;
  return Number.isInteger(t.id) ? clean(t, all(`${CO_SQL} WHERE ta.task_id = ? ORDER BY u.name`, t.id)) : [];
}
const namesFor = t => [t.assignee_id ? t.assignee_name : null, ...t.co_assignees.map(c => c.name)].filter(Boolean).join(', ') || null;

// Acrescenta co_assignees e assignee_names (todos os nomes) às linhas de tarefas
export function attachCo(rows) {
  if (!rows.length) return rows;
  const found = rows.length > 400 ? all(`${CO_SQL} ORDER BY u.name`)
    : all(`${CO_SQL} WHERE ta.task_id IN (${rows.map(() => '?').join(',')}) ORDER BY u.name`, ...rows.map(r => r.id));
  const by = new Map();
  for (const r of found) {
    if (!by.has(r.task_id)) by.set(r.task_id, []);
    by.get(r.task_id).push(r);
  }
  for (const t of rows) {
    t.co_assignees = clean(t, by.get(t.id) || []);
    t.assignee_names = namesFor(t);
  }
  return rows;
}

export const isResponsible = (t, userId) => !!userId && (t.assignee_id === userId || coOf(t).some(c => c.id === userId));
export const responsibleIds = t => [...(t.assignee_id ? [t.assignee_id] : []), ...coOf(t).map(c => c.id)];
// Um registro por responsável ({ id, name }); sem ninguém, o grupo "Sem responsável" (id null)
export const responsiblesOf = t => {
  const list = [...(t.assignee_id ? [{ id: t.assignee_id, name: t.assignee_name }] : []), ...coOf(t).map(c => ({ id: c.id, name: c.name }))];
  return list.length ? list : [{ id: null, name: 'Sem responsável' }];
};
export const inTeam = (t, team) => responsibleIds(t).some(id => team.has(id));
export const respNames = t => t.assignee_names || t.assignee_name || null;

// Terceirizados sem acesso ao sistema, responsáveis pela tarefa, que a pessoa lidera
export const ledWithoutLogin = (t, userId) => [
  ...(t.assignee_external && !t.assignee_login && t.assignee_leader_id === userId ? [t.assignee_name] : []),
  ...coOf(t).filter(c => c.is_external && !c.login_enabled && c.leader_id === userId).map(c => c.name)];

// Texto do histórico quando o líder registra por um terceirizado sem acesso (null = registrou por si)
export function behalfNames(t, userId) {
  if (isResponsible(t, userId)) return null;
  const led = ledWithoutLogin(t, userId);
  if (led.length) return led.join(', ');
  return t.assignee_external && !t.assignee_login ? t.assignee_name : null;
}
