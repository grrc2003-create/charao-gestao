// Mudança do início do projeto: empurra (ou antecipa) as datas das atividades que ainda não têm avanço.
// Anda a mesma quantidade de dias úteis que o início andou, no calendário da obra: a ordem e a duração de cada uma ficam iguais.
// Não conta como reagendamento de ninguém; fica no histórico de cada atividade.
import { all, one, run } from '../db.js';
import { badRequest, date, forbidden, notFound } from '../lib/http.js';
import { canAccessProject, canManageProject } from '../lib/permissions.js';
import { PROGRESS_SQL } from '../lib/project-started.js';
import { addDays, daysBetween, today } from './metrics.js';
import { workingDaysList } from './calendar.js';
import { alignToPredecessors } from './dependencies.js';
import { taskHistory } from './audit.js';
import { listVisible } from './tasks.js';

const fmt = d => (d ? d.split('-').reverse().join('/') : '—');

// Posição de cada dia na sequência de dias úteis. Início em dia de folga vale pelo próximo dia útil; término, pelo anterior.
function mover(projectId, dates, from, to) {
  const span = Math.abs(daysBetween(from, to)) * 2 + 90;
  const sorted = [...dates, from, to].sort();
  const days = workingDaysList(projectId, addDays(sorted[0], -span), addDays(sorted.at(-1), span));
  if (!days.length) throw badRequest('O calendário da obra não tem dias úteis neste período.');
  const next = d => { let lo = 0, hi = days.length; while (lo < hi) { const m = (lo + hi) >> 1; if (days[m] < d) lo = m + 1; else hi = m; } return lo; };
  const prev = d => { const i = next(d); return days[i] === d ? i : i - 1; };
  const k = next(to) - next(from);
  return { k, start: d => (d ? days[next(d) + k] : null), due: d => (d ? days[prev(d) + k] : null) };
}

// Plano: o que anda, o que fica e por quê. p: projeto (com o início atual) · newStart: novo início
function plan(p, newStart) {
  const tasks = all(`SELECT t.id, t.code, t.title, t.parent_id, t.task_type, t.start_date, t.due_date, t.recurrence_id, t.status, ${PROGRESS_SQL('t')} AS has_progress
    FROM tasks t WHERE t.project_id = ? AND t.cancelled_at IS NULL ORDER BY t.seq, t.id`, p.id);
  const kids = new Map();
  for (const t of tasks) if (t.parent_id) kids.set(t.parent_id, [...(kids.get(t.parent_id) || []), t]);
  const items = new Map();
  for (const i of all(`SELECT i.id, i.task_id, i.start_date, i.due_date FROM checklist_items i JOIN tasks t ON t.id = i.task_id
    WHERE t.project_id = ? AND t.cancelled_at IS NULL AND (i.start_date IS NOT NULL OR i.due_date IS NOT NULL)`, p.id)) items.set(i.task_id, [...(items.get(i.task_id) || []), i]);
  const kept = { progress: 0, recurring: 0, undated: 0 };
  const open = [];
  for (const t of tasks) {
    if (t.has_progress || (kids.get(t.id) || []).some(s => s.has_progress)) kept.progress++;
    else if (t.recurrence_id) kept.recurring++;
    else if (!t.start_date && !t.due_date && !items.has(t.id)) kept.undated++;
    else open.push(t);
  }
  const datesOf = t => [t.start_date, t.due_date, ...(items.get(t.id) || []).flatMap(i => [i.start_date, i.due_date])].filter(Boolean);
  const dates = open.flatMap(datesOf);
  // Projeto sem início cadastrado: a referência é a atividade que começa mais cedo
  const from = p.start_date || open.flatMap(t => datesOf(t).slice(0, 1)).sort()[0] || null;
  const none = { from, k: 0, moves: [], kept, end_new: null };
  if (!newStart || !from || from === newStart) return none;
  const mv = mover(p.id, [...dates, ...(p.end_date ? [p.end_date] : [])], from, newStart);
  if (!mv.k) return none;
  const shift = x => {
    const start = mv.start(x.start_date), due = mv.due(x.due_date);
    return { start: start && due && start > due ? due : start, due };
  };
  return {
    from, k: mv.k, kept, end_new: p.end_date ? mv.due(p.end_date) : null,
    moves: open.map(t => ({ ...t, next: shift(t), items: (items.get(t.id) || []).map(i => ({ ...i, next: shift(i) })) })),
  };
}

// Prévia para a pergunta "empurrar também as datas das atividades?"
export function previewStart(ctx, id, start) {
  const p = one('SELECT id, start_date, end_date FROM projects WHERE id = ?', id);
  if (!p || !canAccessProject(ctx.user, id, ctx.projects)) throw notFound('Projeto não encontrado.');
  if (!canManageProject(ctx, id)) throw forbidden('Você não pode editar este projeto.');
  const to = date(start, 'Data de início');
  const r = plan(p, to), ref = today();
  const visible = new Set(listVisible(ctx, 'WHERE t.project_id = ?', id).map(t => t.id));
  return {
    from: r.from, had_start: !!p.start_date, to, work_days: r.k, kept: r.kept, end: p.end_date, end_new: r.end_new, total: r.moves.length,
    late_after: r.moves.filter(t => t.next.due && t.next.due < ref).length,
    moves: r.moves.filter(t => visible.has(t.id)).map(t => ({ id: t.id, code: t.code, title: t.title, sub: !!t.parent_id,
      start: t.start_date, due: t.due_date, new_start: t.next.start, new_due: t.next.due, items: t.items.length })),
  };
}

// Aplica (dentro da transação que grava o projeto). p: projeto como estava antes
export function applyStart(p, newStart, userId) {
  const r = plan(p, newStart);
  if (!r.moves.length) return null;
  const now = new Date().toISOString();
  const why = `o início do projeto mudou de ${fmt(r.from)} para ${fmt(newStart)} (${r.k > 0 ? '+' : ''}${r.k} dia(s) útil(eis)) · não conta como reagendamento`;
  const span = (a, b) => [a.start_date ? `início ${fmt(a.start_date)} → ${fmt(b.start)}` : '', a.due_date ? `término ${fmt(a.due_date)} → ${fmt(b.due)}` : ''].filter(Boolean).join(' · ');
  for (const t of r.moves) {
    for (const i of t.items) run('UPDATE checklist_items SET start_date = ?, due_date = ? WHERE id = ?', i.next.start, i.next.due, i.id);
    run('UPDATE tasks SET start_date = ?, due_date = ?, replanned_at = ?, updated_at = ? WHERE id = ?', t.next.start, t.next.due, now, now, t.id);
    taskHistory(t.id, userId, 'Datas ajustadas pelo início do projeto', [span(t, t.next), t.items.length ? `${t.items.length} item(ns) do check-list` : '', why].filter(Boolean).join(' · '));
  }
  // Antecipou: a atividade não pode começar antes de terminar uma da qual depende e que ficou onde estava
  if (r.k < 0) for (const t of r.moves) {
    alignToPredecessors(`t:${t.id}`, userId);
    for (const i of t.items) alignToPredecessors(`i:${i.id}`, userId);
  }
  // Principal que ficou parada (já tem avanço) com subtarefa que andou: início da primeira subtarefa, término da última
  const movedIds = new Set(r.moves.map(t => t.id));
  for (const id of new Set(r.moves.map(t => t.parent_id).filter(x => x && !movedIds.has(x)))) {
    const m = one('SELECT start_date, due_date FROM tasks WHERE id = ?', id);
    const s = one('SELECT MIN(start_date) AS start, MAX(due_date) AS due FROM tasks WHERE parent_id = ? AND cancelled_at IS NULL', id);
    const due = s.due || m.due_date;
    let start = s.start || m.start_date;
    if (start && due && start > due) start = due;
    if (start === m.start_date && due === m.due_date) continue;
    run('UPDATE tasks SET start_date = ?, due_date = ?, updated_at = ? WHERE id = ?', start, due, now, id);
    taskHistory(id, userId, 'Datas ajustadas pelas subtarefas', `${span({ start_date: m.start_date || start, due_date: m.due_date || due }, { start, due })} · ${why}`);
  }
  return { atividades: r.moves.length, dias_uteis: r.k };
}
