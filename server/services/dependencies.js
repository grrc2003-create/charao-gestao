// Dependências entre tarefas, subtarefas e itens de check-list do mesmo projeto (Término → Início + folga).
// Ponta = "t:<id>" (tarefa ou subtarefa) ou "i:<id>" (item de check-list).
// Cadastro, consulta e situação "Aguardando"; empurrar as sucessoras quando a predecessora atrasa (reagendamento ou
// término atrasado) sem penalizá-las, e o indicador de impacto do atraso (registrado na causa).
import { isNotStarted } from '../lib/project-started.js';
import { all, one, run, tx } from '../db.js';
import { badRequest, forbidden, notFound, intOrNull } from '../lib/http.js';
import { canSeeTask, canManageTask, canAccessProject } from '../lib/permissions.js';
import { taskHistory } from './audit.js';
import { loadVisible, checklistMaxDue, syncParentDue, moveSubtasks, hasDatedSubtasks, subtasksMinStart, subtasksMaxDue } from './tasks.js';
import { addDays, daysBetween, today, localDate } from './metrics.js';
import { addWorkingDays, workingDaysBetween, prevWorkingDay } from './calendar.js';
import { attachCo, respNames } from '../lib/responsibles.js';

const fmt = d => (d ? d.split('-').reverse().join('/') : 'sem prazo');
const parseKey = k => {
  const m = /^([ti]):(\d+)$/.exec(String(k || ''));
  if (!m) throw badRequest('Escolha a tarefa ou o item.');
  return { kind: m[1], id: Number(m[2]) };
};

// Dados de uma ponta (tarefa/subtarefa ou item) + a tarefa "dona" (para permissões e histórico)
function node(key) {
  const { kind, id } = typeof key === 'string' ? parseKey(key) : key;
  if (kind === 't') {
    const t = one(`SELECT t.*, p.code AS project_code FROM tasks t JOIN projects p ON p.id = t.project_id WHERE t.id = ?`, id);
    if (!t) throw notFound('Tarefa não encontrada.');
    return { key: `t:${t.id}`, kind: 'tarefa', type: t.parent_id ? 'subtarefa' : t.task_type === 'checklist' ? 'checklist' : 'tarefa', id: t.id,
      code: t.code, title: t.title, project_id: t.project_id, due_date: t.due_date, start_date: t.start_date,
      done: t.status === 'concluida', cancelled: !!t.cancelled_at, owner: t, parent_id: t.parent_id,
      // Data real da finalização: entrega (concluída ou aguardando conferência)
      finish_date: ['concluida', 'aguardando_conferencia'].includes(t.status) ? localDate(t.delivered_at || t.completed_at) : null, delivered: ['concluida', 'aguardando_conferencia'].includes(t.status) };
  }
  const i = one('SELECT * FROM checklist_items WHERE id = ?', id);
  if (!i) throw notFound('Item não encontrado.');
  const t = one('SELECT * FROM tasks WHERE id = ?', i.task_id);
  return { key: `i:${i.id}`, kind: 'item', type: 'item', id: i.id, code: `${t.code}·${i.seq}`, title: i.text, project_id: t.project_id,
    due_date: i.due_date || t.due_date, start_date: i.start_date, done: i.result === 'conforme' || i.result === 'na', cancelled: !!t.cancelled_at,
    owner: t, task_id: t.id, finish_date: i.result === 'conforme' || i.result === 'na' ? localDate(i.answered_at) : null, delivered: i.result === 'conforme' || i.result === 'na' };
}
const cols = n => (n.kind === 'item' ? { task: null, item: n.id } : { task: n.id, item: null });
const label = n => `${n.code} · ${n.title}`;

// Ligações de uma ponta (predecessoras e sucessoras), com a situação de cada uma
function edges(n, ctx) {
  const c = cols(n);
  const view = (row, otherKey) => {
    const o = node(otherKey);
    const visible = canSeeTask(ctx, o.owner);
    return { id: row.id, lag_days: row.lag_days, key: o.key, type: o.type, code: o.code, title: visible ? o.title : 'Tarefa restrita',
      due_date: o.due_date, start_date: o.start_date, done: o.done, cancelled: o.cancelled, finish_date: o.finish_date, delivered: o.delivered && !o.done,
      link: visible ? `#/tarefas/${o.kind === 'item' ? o.task_id : o.id}` : null };
  };
  const preds = all(`SELECT * FROM dependencies WHERE ${c.task ? 'succ_task_id = ?' : 'succ_item_id = ?'} ORDER BY id`, c.task || c.item)
    .map(r => view(r, r.pred_task_id ? `t:${r.pred_task_id}` : `i:${r.pred_item_id}`));
  const succs = all(`SELECT * FROM dependencies WHERE ${c.task ? 'pred_task_id = ?' : 'pred_item_id = ?'} ORDER BY id`, c.task || c.item)
    .map(r => view(r, r.succ_task_id ? `t:${r.succ_task_id}` : `i:${r.succ_item_id}`));
  // Aguardando = alguma predecessora ainda não terminou (canceladas não seguram)
  const waiting = preds.filter(p => !p.done && !p.cancelled);
  return { predecessors: preds, successors: succs, waiting };
}

export function taskDependencies(ctx, taskId) {
  return edges(node(`t:${taskId}`), ctx);
}

// Dependências de todos os itens de um check-list (para a tela do check-list)
export function itemDependencies(ctx, taskId) {
  const out = {};
  for (const i of all('SELECT id FROM checklist_items WHERE task_id = ?', taskId)) {
    const e = edges(node(`i:${i.id}`), ctx);
    if (e.predecessors.length || e.successors.length) out[i.id] = e;
  }
  return out;
}

// Opções para escolher a outra ponta: tarefas, subtarefas e itens de check-list do projeto (visíveis e não canceladas)
export function projectNodes(ctx, projectId) {
  const tasks = all(`SELECT id, code, title, parent_id, task_type, due_date, assignee_id, creator_id, project_id FROM tasks
    WHERE project_id = ? AND cancelled_at IS NULL ORDER BY seq, id`, projectId).filter(t => canSeeTask(ctx, t));
  const ids = new Set(tasks.map(t => t.id));
  const items = all(`SELECT ci.id, ci.seq, ci.text, ci.task_id, ci.due_date, t.code FROM checklist_items ci JOIN tasks t ON t.id = ci.task_id
    WHERE t.project_id = ? AND t.cancelled_at IS NULL ORDER BY t.seq, ci.seq`, projectId).filter(i => ids.has(i.task_id));
  return [
    ...tasks.map(t => ({ key: `t:${t.id}`, type: t.parent_id ? 'subtarefa' : t.task_type === 'checklist' ? 'checklist' : 'tarefa', code: t.code, title: t.title, due_date: t.due_date })),
    ...items.map(i => ({ key: `i:${i.id}`, type: 'item', code: `${i.code}·${i.seq}`, title: i.text, due_date: i.due_date })),
  ];
}

// Mapa de vínculos do projeto: atividades com responsável e funções (cargo do responsável e funções da equipe do item) e as ligações.
// Só entram tarefas visíveis para quem consulta; ligação com tarefa restrita não aparece. Nenhum valor (diária) sai daqui.
export function projectDepMap(ctx, projectId) {
  const project = one('SELECT id, code, name FROM projects WHERE id = ?', projectId);
  if (!project) throw notFound('Projeto não encontrado.');
  if (!canAccessProject(ctx.user, projectId, ctx.projects)) throw forbidden('Sem acesso a este projeto.');
  const ref = isNotStarted(projectId) ? '' : today(); // projeto não iniciado: nada aparece como atrasado
  const tasks = all(`SELECT t.*, u.name AS who, u.job_title AS who_title FROM tasks t LEFT JOIN users u ON u.id = t.assignee_id
    WHERE t.project_id = ? AND t.cancelled_at IS NULL ORDER BY t.seq, t.id`, projectId).filter(t => canSeeTask(ctx, t));
  attachCo(tasks);
  const respOf = t => [...(t.assignee_id ? [{ id: t.assignee_id, name: t.who }] : []), ...t.co_assignees.map(c => ({ id: c.id, name: c.name }))];
  const label = list => list.map(u => u.name).join(', ') || null;
  const byId = new Map(tasks.map(t => [t.id, t]));
  const items = all(`SELECT ci.*, u.name AS who, u.job_title AS who_title FROM checklist_items ci JOIN tasks t ON t.id = ci.task_id LEFT JOIN users u ON u.id = ci.assignee_id
    WHERE t.project_id = ? AND t.cancelled_at IS NULL ORDER BY t.seq, ci.seq`, projectId).filter(i => byId.has(i.task_id));
  const roles = new Map();
  for (const r of all(`SELECT e.item_id, COALESCE(e.role, w.role) AS role FROM checklist_item_team e LEFT JOIN field_workers w ON w.id = e.worker_id
      JOIN checklist_items ci ON ci.id = e.item_id JOIN tasks t ON t.id = ci.task_id WHERE t.project_id = ?`, projectId)) {
    if (!r.role) continue;
    if (!roles.has(r.item_id)) roles.set(r.item_id, []);
    roles.get(r.item_id).push(r.role);
  }
  const clean = list => [...new Set(list.filter(Boolean))];
  const nodes = [
    ...tasks.map(t => {
      const done = t.status === 'concluida';
      return { key: `t:${t.id}`, type: t.parent_id ? 'subtarefa' : t.task_type === 'checklist' ? 'checklist' : 'tarefa', code: t.code, title: t.title, group: null,
        start_date: t.start_date, due_date: t.due_date, done, late: !done && !!t.due_date && t.due_date < ref, link: `#/tarefas/${t.id}`,
        responsible_id: t.assignee_id, responsibles: respOf(t), responsible_name: label(respOf(t)), functions: clean([t.who_title]), can_manage: canManageTask(ctx, t) };
    }),
    ...items.map(i => {
      const t = byId.get(i.task_id);
      const done = i.result === 'conforme' || i.result === 'na';
      const due = i.due_date || t.due_date;
      return { key: `i:${i.id}`, type: 'item', code: `${t.code}·${i.seq}`, title: i.text, group: i.group_name, start_date: i.start_date, due_date: due, done,
        late: !done && !!due && due < ref, link: `#/tarefas/${t.id}`,
        responsible_id: i.assignee_id || t.assignee_id, responsibles: i.assignee_id ? [{ id: i.assignee_id, name: i.who }] : respOf(t), responsible_name: i.who || label(respOf(t)),
        functions: clean([i.assignee_id ? i.who_title : t.who_title, ...(roles.get(i.id) || [])]), can_manage: canManageTask(ctx, t) };
    }),
  ];
  const known = new Set(nodes.map(n => n.key));
  const edges = all('SELECT * FROM dependencies WHERE project_id = ? ORDER BY id', projectId)
    .map(d => ({ id: d.id, pred: d.pred_task_id ? `t:${d.pred_task_id}` : `i:${d.pred_item_id}`, succ: d.succ_task_id ? `t:${d.succ_task_id}` : `i:${d.succ_item_id}`, lag_days: d.lag_days }))
    .filter(e => known.has(e.pred) && known.has(e.succ));
  return { project, nodes, edges, can_edit: nodes.some(n => n.can_manage) };
}

// Sucessoras diretas de uma ponta (para checar ciclos)
const nextOf = key => {
  const n = parseKey(key);
  return all(`SELECT succ_task_id, succ_item_id FROM dependencies WHERE ${n.kind === 't' ? 'pred_task_id' : 'pred_item_id'} = ?`, n.id)
    .map(r => (r.succ_task_id ? `t:${r.succ_task_id}` : `i:${r.succ_item_id}`));
};

export function addDependency(ctx, body) {
  const pred = node(body.pred);
  const succ = node(body.succ);
  // Quem pode editar uma das tarefas envolvidas (a de onde a ligação está sendo feita)
  loadVisible(ctx, pred.kind === 'item' ? pred.task_id : pred.id);
  loadVisible(ctx, succ.kind === 'item' ? succ.task_id : succ.id);
  if (!canManageTask(ctx, pred.owner) && !canManageTask(ctx, succ.owner)) throw forbidden('Você não pode criar dependências nestas tarefas.');
  if (pred.key === succ.key) throw badRequest('Uma tarefa não pode depender dela mesma.');
  if (pred.project_id !== succ.project_id) throw badRequest('As dependências só ligam tarefas do mesmo projeto.');
  if (pred.cancelled || succ.cancelled) throw badRequest('Tarefa cancelada não recebe dependências.');
  // Tarefa e suas subtarefas / check-list e seus itens já fazem parte do mesmo conjunto
  const ownerId = n => (n.kind === 'item' ? n.task_id : n.id);
  // (itens do mesmo check-list podem depender entre si; item ↔ o próprio check-list e subtarefa ↔ a própria tarefa principal, não)
  const itemOfOwnList = (a, b) => a.kind === 'item' && b.kind === 'tarefa' && a.task_id === b.id;
  const subOfOwnParent = (a, b) => a.kind === 'tarefa' && b.kind === 'tarefa' && (a.parent_id === b.id || b.parent_id === a.id);
  if (itemOfOwnList(pred, succ) || itemOfOwnList(succ, pred) || subOfOwnParent(pred, succ)) {
    throw badRequest('Subtarefas e itens já fazem parte da tarefa principal: ligue tarefas diferentes.');
  }
  const lag = body.lag_days === '' || body.lag_days === undefined || body.lag_days === null ? 0 : Number(body.lag_days);
  if (!Number.isInteger(lag) || lag < 0 || lag > 365) throw badRequest('Folga inválida: informe de 0 a 365 dias.');
  // Ciclo: a predecessora não pode estar "depois" da sucessora
  const seen = new Set();
  const stack = [succ.key];
  while (stack.length) {
    const k = stack.pop();
    if (k === pred.key) throw badRequest(`Ligação circular: ${label(pred)} já depende (direta ou indiretamente) de ${label(succ)}.`);
    if (seen.has(k)) continue;
    seen.add(k);
    stack.push(...nextOf(k));
  }
  const p = cols(pred), s = cols(succ);
  if (one(`SELECT 1 FROM dependencies WHERE COALESCE(pred_task_id,0) = ? AND COALESCE(pred_item_id,0) = ? AND COALESCE(succ_task_id,0) = ? AND COALESCE(succ_item_id,0) = ?`,
    p.task || 0, p.item || 0, s.task || 0, s.item || 0)) throw badRequest('Esta dependência já existe.');
  return tx(() => {
    const id = Number(run(`INSERT INTO dependencies (project_id, pred_task_id, pred_item_id, succ_task_id, succ_item_id, lag_days, created_by) VALUES (?,?,?,?,?,?,?)`,
      pred.project_id, p.task, p.item, s.task, s.item, lag, ctx.user.id).lastInsertRowid);
    const folga = lag ? ` (folga de ${lag} dia${lag > 1 ? 's' : ''})` : '';
    taskHistory(ownerId(succ), ctx.user.id, 'Dependência adicionada', `${succ.kind === 'item' ? `Item ${succ.code} ` : ''}depende de ${label(pred)}${folga}`);
    if (ownerId(pred) !== ownerId(succ)) taskHistory(ownerId(pred), ctx.user.id, 'Dependência adicionada', `${pred.kind === 'item' ? `Item ${pred.code} ` : ''}libera ${label(succ)}${folga}`);
    // Sucessora começando antes do permitido é ajustada; datas em branco são preenchidas
    scheduleAround(succ.key, ctx.user.id);
    fillBlankDates(pred.key, ctx.user.id);
    return id;
  });
}

export function removeDependency(ctx, id) {
  const d = one('SELECT * FROM dependencies WHERE id = ?', intOrNull(id));
  if (!d) throw notFound('Dependência não encontrada.');
  const pred = node(d.pred_task_id ? `t:${d.pred_task_id}` : `i:${d.pred_item_id}`);
  const succ = node(d.succ_task_id ? `t:${d.succ_task_id}` : `i:${d.succ_item_id}`);
  if (!canManageTask(ctx, pred.owner) && !canManageTask(ctx, succ.owner)) throw forbidden('Você não pode remover esta dependência.');
  const ownerId = n => (n.kind === 'item' ? n.task_id : n.id);
  tx(() => {
    run('DELETE FROM dependencies WHERE id = ?', d.id);
    taskHistory(ownerId(succ), ctx.user.id, 'Dependência removida', `${succ.kind === 'item' ? `Item ${succ.code} ` : ''}não depende mais de ${label(pred)}`);
    if (ownerId(pred) !== ownerId(succ)) taskHistory(ownerId(pred), ctx.user.id, 'Dependência removida', `${pred.kind === 'item' ? `Item ${pred.code} ` : ''}não libera mais ${label(succ)}`);
  });
}

export { fmt as fmtDepDate };

// ===================== Empurrar as sucessoras =====================
// Término → Início: a sucessora não pode começar antes de (término da predecessora + 1 + folga).
// Só empurra para frente; sucessoras concluídas/canceladas ou sem datas ficam como estão. Início e prazo andam juntos
// (a duração é mantida). Em check-list cujos itens têm prazo, quem anda são os itens em aberto (o prazo do
// check-list acompanha o maior prazo dos itens).
const succEdges = key => {
  const n = parseKey(key);
  return all(`SELECT succ_task_id, succ_item_id, lag_days FROM dependencies WHERE ${n.kind === 't' ? 'pred_task_id' : 'pred_item_id'} = ?`, n.id)
    .map(r => ({ key: r.succ_task_id ? `t:${r.succ_task_id}` : `i:${r.succ_item_id}`, lag: r.lag_days }));
};
const datesOf = n => {
  if (n.kind === 'item') {
    const i = one('SELECT start_date, due_date FROM checklist_items WHERE id = ?', n.id);
    return { start: i.start_date, due: i.due_date };
  }
  const t = n.owner;
  return { start: t.start_date, due: t.task_type === 'checklist' ? (checklistMaxDue(t.id) || t.due_date) : t.due_date };
};
const projectEnd = projectId => one('SELECT MAX(due_date) AS d FROM tasks WHERE project_id = ? AND cancelled_at IS NULL', projectId)?.d || null;
const fresh = key => {
  const n = node(key);
  const d = datesOf(n);
  return { node: n, oldStart: d.start, oldDue: d.due, newStart: d.start, newDue: d.due };
};

// Plano: o que muda (sem gravar). sources: [{ key, finish }] — término (novo) de quem atrasou
export function planShift(sources) {
  const planned = new Map();
  const queue = [...sources];
  let guard = 0;
  while (queue.length && guard++ < 5000) {
    const { key, finish } = queue.shift();
    if (!finish) continue;
    for (const e of succEdges(key)) {
      const n = node(e.key);
      if (n.done || n.cancelled) continue;
      const cur = planned.get(n.key) || fresh(n.key);
      const anchor = cur.newStart || cur.newDue;
      if (!anchor) continue;
      // Início mais cedo: (1 + folga) dias úteis depois do término da predecessora, pelo calendário da obra
      const req = addWorkingDays(n.project_id, finish, 1 + e.lag);
      if (anchor >= req) continue;
      if (cur.newStart && cur.newDue) {
        // Mantém a duração em dias úteis
        const wd = workingDaysBetween(n.project_id, cur.newStart, cur.newDue);
        cur.newStart = req;
        cur.newDue = wd ? addWorkingDays(n.project_id, req, wd - 1) : addDays(cur.newDue, daysBetween(anchor, req));
      } else if (cur.newStart) cur.newStart = req;
      else cur.newDue = req;
      planned.set(n.key, cur);
      queue.push({ key: n.key, finish: cur.newDue || cur.newStart });
      // Item empurrado pode empurrar o próprio check-list (prazo = maior prazo dos itens) e as sucessoras dele
      if (n.kind === 'item' && cur.newDue) {
        const ok = `t:${n.task_id}`;
        const owner = planned.get(ok) || fresh(ok);
        if (!owner.newDue || cur.newDue > owner.newDue) {
          owner.newDue = cur.newDue;
          owner.derived = true;
          planned.set(ok, owner);
          queue.push({ key: ok, finish: owner.newDue });
        }
      }
    }
  }
  return [...planned.values()].map(p => ({ ...p, days: daysBetween(p.oldDue || p.oldStart, p.newDue || p.newStart) })).filter(p => p.days > 0);
}

const planView = list => list.map(p => ({ key: p.node.key, type: p.node.type, code: p.node.code, title: p.node.title,
  old_due: p.oldDue, new_due: p.newDue, old_start: p.oldStart, new_start: p.newStart, days: p.days }));

// Prévia do reagendamento (para mostrar antes de confirmar): adiar empurra as sucessoras; antecipar pode puxá-las
export function previewReschedule(ctx, taskId, newDue) {
  const t = loadVisible(ctx, taskId);
  if (!newDue) return { impacted: [], pullable: [] };
  const cur = datesOf(node(`t:${t.id}`)).due;
  if (cur && newDue < cur) return { impacted: [], pullable: planView(planPull([{ key: `t:${t.id}`, oldFinish: cur, newFinish: newDue }])) };
  return { impacted: planView(planShift([{ key: `t:${t.id}`, finish: newDue }])), pullable: [] };
}
// Prévia para um item de check-list (prazo do item)
export function previewItem(ctx, itemId, newDue) {
  const n = node(`i:${itemId}`);
  loadVisible(ctx, n.task_id);
  const cur = datesOf(n).due;
  if (!newDue || !cur) return { impacted: [], pullable: [] };
  if (newDue < cur) return { impacted: [], pullable: planView(planPull([{ key: n.key, oldFinish: cur, newFinish: newDue }])) };
  return { impacted: planView(planShift([{ key: n.key, finish: newDue }])), pullable: [] };
}

const WHY = { reagendamento: 'reagendamento', conclusao_atrasada: 'término com atraso', prazo_item: 'prazo do item alterado' };

// Grava o plano: ajusta as sucessoras (sem reagendamento), registra no histórico e o evento de impacto
export function applyShift({ userId, projectId, cause, kind, causeOldDue, causeNewDue, sources, projectEndBefore, record = true, byClient = false }) {
  const plan = planShift(sources);
  if (!plan.length) return null;
  if (!record) return alignPlan(plan, userId, cause);
  const ev = Number(run(`INSERT INTO dependency_events (project_id, cause_task_id, cause_item_id, kind, cause_old_due, cause_new_due, project_end_old, created_by, by_client)
    VALUES (?,?,?,?,?,?,?,?,?)`, projectId, cause.taskId, cause.itemId || null, kind, causeOldDue || null, causeNewDue || null, projectEndBefore || null, userId, byClient ? 1 : 0).lastInsertRowid);
  const causeLabel = `${cause.code} · ${cause.title}`;
  const dd = n => `${n} dia${n > 1 ? 's' : ''}`;
  for (const p of plan) {
    const n = p.node;
    if (n.kind === 'item') {
      run('UPDATE checklist_items SET start_date = ?, due_date = ? WHERE id = ?', p.newStart, p.newDue, n.id);
      run('INSERT INTO dependency_shifts (event_id, target_item_id, old_start, old_due, new_start, new_due, days) VALUES (?,?,?,?,?,?,?)', ev, n.id, p.oldStart, p.oldDue, p.newStart, p.newDue, p.days);
      taskHistory(n.task_id, userId, 'Prazo ajustado por dependência', `Item ${n.code}: ${fmt(p.oldDue)} → ${fmt(p.newDue)} (+${dd(p.days)}) · causa: ${causeLabel} (${WHY[kind]})`);
      continue;
    }
    const t = one('SELECT * FROM tasks WHERE id = ?', n.id);
    const datedItems = t.task_type === 'checklist' && checklistMaxDue(t.id);
    if (datedItems && !p.derived) {
      // Check-list empurrado como sucessora: os itens em aberto andam juntos
      for (const i of all(`SELECT id, start_date, due_date FROM checklist_items WHERE task_id = ? AND (result IS NULL OR result = 'nao_conforme') AND (start_date IS NOT NULL OR due_date IS NOT NULL)`, t.id)) {
        run('UPDATE checklist_items SET start_date = ?, due_date = ? WHERE id = ?', i.start_date ? addDays(i.start_date, p.days) : null, i.due_date ? addDays(i.due_date, p.days) : null, i.id);
      }
    }
    let newDue = datedItems ? checklistMaxDue(t.id) : p.newDue;
    let newStart = p.newStart;
    // Tarefa principal empurrada: as subtarefas em aberto andam junto; a principal fica com o início/término delas
    if (!t.parent_id && t.task_type !== 'checklist' && hasDatedSubtasks(t.id)) {
      moveSubtasks(t.id, daysBetween(p.oldStart || p.oldDue, p.newStart || p.newDue), userId, `a tarefa principal foi empurrada por ${causeLabel}`);
      newStart = subtasksMinStart(t.id) || p.newStart;
      newDue = subtasksMaxDue(t.id) || p.newDue;
    }
    run('UPDATE tasks SET start_date = ?, due_date = ?, updated_at = ? WHERE id = ?', newStart, newDue, new Date().toISOString(), t.id);
    run('INSERT INTO dependency_shifts (event_id, target_task_id, old_start, old_due, new_start, new_due, days) VALUES (?,?,?,?,?,?,?)', ev, t.id, p.oldStart, p.oldDue, p.newStart, newDue, p.days);
    taskHistory(t.id, userId, 'Prazo ajustado por dependência', `${fmt(p.oldDue)} → ${fmt(newDue)} (+${dd(p.days)}) · causa: ${causeLabel} (${WHY[kind]}) · não conta como reagendamento desta tarefa`);
    if (t.parent_id) syncParentDue(t.parent_id, userId, t.code);
  }
  const endNew = projectEnd(projectId);
  run('UPDATE dependency_events SET project_end_new = ? WHERE id = ?', endNew, ev);
  const total = plan.reduce((s, p) => s + p.days, 0);
  const endDays = projectEndBefore && endNew && endNew > projectEndBefore ? daysBetween(projectEndBefore, endNew) : 0;
  taskHistory(cause.taskId, userId, 'Impacto em outras tarefas',
    `${cause.itemId ? `Item ${cause.code}: ` : ''}${plan.length} tarefa(s)/item(ns) empurrado(s) · ${total} dia(s)-tarefa${endDays ? ` · fim do projeto +${dd(endDays)}` : ''}`);
  return ev;
}

export const projectEndOf = projectEnd;

// ===================== Puxar as sucessoras (antecipação) =====================
// A predecessora antecipou o término: as sucessoras ainda não iniciadas andam o mesmo número de dias para trás,
// mantendo a duração em dias úteis (e em cascata). Nunca antes do que as outras predecessoras permitem
// (término + 1 + folga, em dias úteis) nem antes de hoje. Não conta como reagendamento nem como impacto.
const predEdges = key => {
  const n = parseKey(key);
  return all(`SELECT pred_task_id, pred_item_id, lag_days FROM dependencies WHERE ${n.kind === 't' ? 'succ_task_id' : 'succ_item_id'} = ?`, n.id)
    .map(r => ({ key: r.pred_task_id ? `t:${r.pred_task_id}` : `i:${r.pred_item_id}`, lag: r.lag_days }));
};
const canPull = n => {
  if (n.done || n.cancelled) return false;
  if (n.kind === 'item') return !one('SELECT result FROM checklist_items WHERE id = ?', n.id)?.result && n.owner.status !== 'concluida';
  return n.owner.status === 'aberta';
};
export function planPull(sources) {
  const ref = today();
  const planned = new Map();
  const finishOf = new Map(sources.map(s => [s.key, s.newFinish]));
  const queue = sources.map(s => ({ ...s }));
  let guard = 0;
  while (queue.length && guard++ < 5000) {
    const { key, oldFinish, newFinish } = queue.shift();
    if (!oldFinish || !newFinish || newFinish >= oldFinish) continue;
    const delta = daysBetween(oldFinish, newFinish); // negativo
    for (const e of succEdges(key)) {
      const n = node(e.key);
      if (!canPull(n)) continue;
      const cur = planned.get(n.key) || fresh(n.key);
      const anchor = cur.newStart || cur.newDue;
      const orig = cur.oldStart || cur.oldDue;
      if (!anchor || !orig) continue;
      let target = addWorkingDays(n.project_id, addDays(orig, delta), 0);
      for (const p of predEdges(n.key)) {
        const f = finishOf.has(p.key) ? finishOf.get(p.key) : datesOf(node(p.key)).due;
        if (!f) continue;
        const req = addWorkingDays(n.project_id, f, 1 + p.lag);
        if (target < req) target = req;
      }
      const floor = addWorkingDays(n.project_id, ref, 0);
      if (target < floor) target = floor;
      if (target >= anchor) continue;
      const before = cur.newDue || cur.newStart;
      if (cur.newStart && cur.newDue) {
        // Mantém a duração em dias úteis
        const wd = workingDaysBetween(n.project_id, cur.newStart, cur.newDue);
        cur.newDue = wd ? addWorkingDays(n.project_id, target, wd - 1) : addDays(cur.newDue, daysBetween(anchor, target));
        cur.newStart = target;
      } else if (cur.newStart) cur.newStart = target;
      else cur.newDue = target;
      planned.set(n.key, cur);
      const fin = cur.newDue || cur.newStart;
      finishOf.set(n.key, fin);
      queue.push({ key: n.key, oldFinish: before, newFinish: fin });
      // Item puxado: o prazo do check-list (maior prazo dos itens) pode diminuir e puxar as sucessoras dele
      if (n.kind === 'item') {
        const ok = `t:${n.task_id}`;
        const owner = planned.get(ok) || fresh(ok);
        const max = all('SELECT id, due_date FROM checklist_items WHERE task_id = ? AND due_date IS NOT NULL', n.task_id)
          .map(i => planned.get(`i:${i.id}`)?.newDue || i.due_date).sort().at(-1);
        if (max && owner.newDue && max < owner.newDue) {
          const b = owner.newDue;
          owner.newDue = max; owner.derived = true;
          planned.set(ok, owner); finishOf.set(ok, max);
          queue.push({ key: ok, oldFinish: b, newFinish: max });
        }
      }
    }
  }
  // Dias que a sucessora andou (pelo início; sem início, pelo término)
  return [...planned.values()].map(p => ({ ...p, days: daysBetween(p.oldStart || p.oldDue, p.newStart || p.newDue) })).filter(p => p.days < 0);
}
export function applyPull({ userId, cause, sources }) {
  const plan = planPull(sources);
  if (!plan.length) return 0;
  const causeLabel = `${cause.code} · ${cause.title}`;
  const dd = n => `${n} dia${n > 1 ? 's' : ''}`;
  for (const p of plan) {
    if (p.derived) continue; // check-list: acompanha os itens
    const n = p.node;
    const back = -p.days;
    if (n.kind === 'tarefa') {
      const t = one('SELECT * FROM tasks WHERE id = ?', n.id);
      if (t.task_type === 'checklist' && checklistMaxDue(t.id)) {
        // Check-list puxado como sucessora: os itens em aberto andam juntos
        for (const i of all(`SELECT id, start_date, due_date FROM checklist_items WHERE task_id = ? AND result IS NULL AND (start_date IS NOT NULL OR due_date IS NOT NULL)`, t.id)) {
          run('UPDATE checklist_items SET start_date = ?, due_date = ? WHERE id = ?', i.start_date ? addDays(i.start_date, p.days) : null, i.due_date ? addDays(i.due_date, p.days) : null, i.id);
        }
        run('UPDATE tasks SET start_date = ?, due_date = ?, updated_at = ? WHERE id = ?', p.newStart, checklistMaxDue(t.id), new Date().toISOString(), t.id);
      } else setDates(n, p.newStart, p.newDue);
    } else setDates(n, p.newStart, p.newDue);
    taskHistory(ownerOf(n), userId, 'Prazo antecipado por dependência',
      `${n.kind === 'item' ? `Item ${n.code}: ` : ''}início ${fmtD(p.oldStart)} → ${fmtD(p.newStart)} · término ${fmtD(p.oldDue)} → ${fmtD(p.newDue)} (−${dd(back)}, mesma duração) · causa: ${causeLabel} foi antecipada · não conta como reagendamento`);
  }
  taskHistory(cause.taskId, userId, 'Sucessoras antecipadas', `${cause.itemId ? `Item ${cause.code}: ` : ''}${plan.filter(p => !p.derived).length} tarefa(s)/item(ns) puxada(s) junto com a antecipação`);
  return plan.length;
}

// ===================== Indicador de impacto =====================
const endDaysOf = ev => ev.reduce((n, e) => n + (e.project_end_old && e.project_end_new && e.project_end_new > e.project_end_old ? daysBetween(e.project_end_old, e.project_end_new) : 0), 0);

// Causa: quantas tarefas/itens empurrou, quantos dias-tarefa e quanto mexeu no fim do projeto
export function impactOfTask(taskId) {
  const ev = all('SELECT * FROM dependency_events WHERE cause_task_id = ? ORDER BY id', taskId);
  if (!ev.length) return null;
  const ids = ev.map(e => e.id);
  const shifts = all(`SELECT s.*, t.code AS t_code, t.title AS t_title, ci.seq AS i_seq, ci.text AS i_text, it.code AS it_code, it.id AS it_id
    FROM dependency_shifts s LEFT JOIN tasks t ON t.id = s.target_task_id LEFT JOIN checklist_items ci ON ci.id = s.target_item_id LEFT JOIN tasks it ON it.id = ci.task_id
    WHERE s.event_id IN (${ids.map(() => '?').join(',')}) ORDER BY s.id`, ...ids);
  const targets = new Set(shifts.map(s => (s.target_task_id ? `t:${s.target_task_id}` : `i:${s.target_item_id}`)));
  return {
    events: ev.length, tasks: targets.size, days: shifts.reduce((n, s) => n + s.days, 0), project_end_days: endDaysOf(ev),
    shifts: shifts.map(s => ({ code: s.target_task_id ? s.t_code : `${s.it_code}·${s.i_seq}`, title: s.target_task_id ? s.t_title : s.i_text,
      link: `#/tarefas/${s.target_task_id || s.it_id}`, old_due: s.old_due, new_due: s.new_due, days: s.days })),
  };
}

// Sucessora: quanto o prazo foi ajustado por dependências (não conta como reagendamento)
export function shiftedOfTask(taskId) {
  const r = one('SELECT COUNT(*) AS n, COALESCE(SUM(days), 0) AS days FROM dependency_shifts WHERE target_task_id = ?', taskId);
  if (!r.n) return null;
  const last = one(`SELECT e.cause_task_id, t.code FROM dependency_shifts s JOIN dependency_events e ON e.id = s.event_id JOIN tasks t ON t.id = e.cause_task_id
    WHERE s.target_task_id = ? ORDER BY s.id DESC LIMIT 1`, taskId);
  return { times: r.n, days: r.days, last_cause: last?.code || null, last_cause_id: last?.cause_task_id || null };
}

// Ranking "Atrasos com maior impacto" (tarefas visíveis; opcionalmente de um projeto)
export function impactRanking(ctx, { projectId = null, limit = 10 } = {}) {
  const rows = all(`SELECT e.cause_task_id AS id, COUNT(DISTINCT e.id) AS events, SUM(s.days) AS days,
      COUNT(DISTINCT COALESCE('t' || s.target_task_id, 'i' || s.target_item_id)) AS tasks
    FROM dependency_events e JOIN dependency_shifts s ON s.event_id = e.id
    ${projectId ? 'WHERE e.project_id = ?' : ''} GROUP BY e.cause_task_id ORDER BY days DESC, tasks DESC`, ...(projectId ? [projectId] : []));
  const out = [];
  for (const r of rows) {
    const t = one(`SELECT t.*, u.name AS assignee_name, p.code AS project_code FROM tasks t JOIN projects p ON p.id = t.project_id LEFT JOIN users u ON u.id = t.assignee_id WHERE t.id = ?`, r.id);
    if (!t || !canSeeTask(ctx, t)) continue;
    out.push({ id: t.id, code: t.code, title: t.title, project_code: t.project_code, assignee_name: respNames(attachCo([t])[0]), tasks: r.tasks, days: r.days, events: r.events,
      project_end_days: endDaysOf(all('SELECT project_end_old, project_end_new FROM dependency_events WHERE cause_task_id = ?', r.id)) });
    if (out.length >= limit) break;
  }
  return out;
}

export const todayISO = today;

// ===================== Gantt: ligações e caminho crítico =====================
// Predecessoras (tarefa → tarefa) de cada tarefa do conjunto, só entre tarefas presentes nele
export function ganttLinks(taskIds) {
  const ids = new Set(taskIds);
  const out = new Map();
  if (!ids.size) return out;
  const list = [...ids];
  for (const d of all(`SELECT pred_task_id, succ_task_id, lag_days FROM dependencies WHERE succ_task_id IN (${list.map(() => '?').join(',')}) AND pred_task_id IS NOT NULL`, ...list)) {
    if (!ids.has(d.pred_task_id)) continue;
    if (!out.has(d.succ_task_id)) out.set(d.succ_task_id, []);
    out.get(d.succ_task_id).push({ key: `t:${d.pred_task_id}`, lag: d.lag_days });
  }
  return out;
}

// Caminho crítico: a sequência de tarefas ligadas que define a data final (sem folga entre elas).
// Parte das tarefas que terminam na última data do conjunto e volta pelas predecessoras "coladas"
// (início da sucessora = término da predecessora + 1 + folga, ou antes disso).
export function criticalPath(tasks) {
  const live = tasks.filter(t => !t.cancelled_at && t.due_date);
  if (!live.length) return new Set();
  const byId = new Map(live.map(t => [t.id, t]));
  const links = ganttLinks(live.map(t => t.id));
  if (!links.size) return new Set();
  const end = live.reduce((m, t) => (t.due_date > m ? t.due_date : m), live[0].due_date);
  // Predecessoras "coladas": a sucessora começa (ou termina) no limite permitido pela predecessora
  const tight = id => {
    const t = byId.get(id);
    const anchor = t.start_date || t.due_date;
    return (links.get(id) || []).map(p => byId.get(Number(p.key.slice(2))) && { t: byId.get(Number(p.key.slice(2))), lag: p.lag })
      .filter(p => p && anchor && daysBetween(addDays(p.t.due_date, 1 + p.lag), anchor) <= 0).map(p => p.t.id);
  };
  const crit = new Set();
  const stack = [];
  for (const t of live.filter(x => x.due_date === end)) {
    const tp = tight(t.id);
    if (tp.length) { crit.add(t.id); stack.push(...tp); }
  }
  while (stack.length) {
    const id = stack.pop();
    if (crit.has(id)) continue;
    crit.add(id);
    stack.push(...tight(id));
  }
  return crit.size > 1 ? crit : new Set();
}

// ===================== Impacto por pessoa =====================
// Soma do impacto das tarefas que a pessoa tinha como responsável quando atrasaram (responsável atual da causa).
// O que o cliente adiou não é atraso da pessoa: fica de fora
export function impactOfAssignee(userId) {
  const rows = all(`SELECT e.cause_task_id AS id, SUM(s.days) AS days, COUNT(DISTINCT COALESCE('t' || s.target_task_id, 'i' || s.target_item_id)) AS tasks
    FROM dependency_events e JOIN dependency_shifts s ON s.event_id = e.id JOIN tasks t ON t.id = e.cause_task_id
    WHERE e.by_client = 0 AND (t.assignee_id = ? OR EXISTS (SELECT 1 FROM task_assignees ta WHERE ta.task_id = t.id AND ta.user_id = ?)) GROUP BY e.cause_task_id ORDER BY days DESC`, userId, userId);
  if (!rows.length) return null;
  const list = rows.map(r => ({ ...r, ...one('SELECT code, title FROM tasks WHERE id = ?', r.id) }));
  return { causes: rows.length, tasks: rows.reduce((n, r) => n + r.tasks, 0), days: rows.reduce((n, r) => n + r.days, 0), list: list.slice(0, 10) };
}

// Ranking limitado a um conjunto de tarefas (relatórios)
export function impactRankingIn(ctx, taskIds) {
  const ids = new Set(taskIds);
  return impactRanking(ctx, { limit: 1000 }).filter(r => ids.has(r.id)).slice(0, 15);
}


// ===================== Datas pelo planejamento (sem penalizar nem registrar impacto) =====================
const fmtD = d => (d ? d.split('-').reverse().join('/') : '—');
// Grava datas de uma ponta (item: o check-list acompanha o maior prazo dos itens)
function setDates(n, start, due) {
  if (n.kind === 'item') {
    run('UPDATE checklist_items SET start_date = ?, due_date = ? WHERE id = ?', start, due, n.id);
    const max = checklistMaxDue(n.task_id);
    if (max) run('UPDATE tasks SET due_date = ?, updated_at = ? WHERE id = ?', max, new Date().toISOString(), n.task_id);
  } else {
    const cur = one('SELECT parent_id, task_type, start_date, due_date FROM tasks WHERE id = ?', n.id);
    if (cur && !cur.parent_id && cur.task_type !== 'checklist' && hasDatedSubtasks(n.id)) {
      // Principal reposicionada pelo planejamento: as subtarefas andam junto
      const from = cur.start_date || cur.due_date, to = start || due;
      if (from && to) moveSubtasks(n.id, daysBetween(from, to), null, 'a tarefa principal foi reposicionada pela dependência');
      start = subtasksMinStart(n.id) || start;
      due = subtasksMaxDue(n.id) || due;
    }
    run('UPDATE tasks SET start_date = ?, due_date = ?, updated_at = ? WHERE id = ?', start, due, new Date().toISOString(), n.id);
    const pid = one('SELECT parent_id FROM tasks WHERE id = ?', n.id)?.parent_id;
    if (pid) syncParentDue(pid, null, null);
  }
}
const ownerOf = n => (n.kind === 'item' ? n.task_id : n.id);

// Ajuste de planejamento (ex.: dependência criada com a sucessora começando antes do permitido): não é atraso de ninguém
function alignPlan(plan, userId, cause) {
  for (const p of plan) {
    if (p.derived) continue; // check-list: acompanha os itens
    setDates(p.node, p.newStart, p.newDue);
    taskHistory(ownerOf(p.node), userId, 'Datas ajustadas pela dependência',
      `${p.node.kind === 'item' ? `Item ${p.node.code}: ` : ''}início ${fmtD(p.oldStart)} → ${fmtD(p.newStart)} · término ${fmtD(p.oldDue)} → ${fmtD(p.newDue)}`
      + ` · começa depois de ${cause.code} terminar (planejamento, não conta como reagendamento)`);
  }
  return null;
}

// Alinha uma ponta às predecessoras: início não pode ser antes de (término da predecessora + folga)
export function alignToPredecessors(key, userId) {
  const n = parseKey(key);
  const preds = all(`SELECT pred_task_id, pred_item_id FROM dependencies WHERE ${n.kind === 't' ? 'succ_task_id' : 'succ_item_id'} = ?`, n.id);
  for (const r of preds) {
    const pk = r.pred_task_id ? `t:${r.pred_task_id}` : `i:${r.pred_item_id}`;
    const pn = node(pk);
    const finish = datesOf(pn).due;
    if (finish) applyShift({ userId, projectId: pn.project_id, cause: { taskId: ownerOf(pn), code: pn.code, title: pn.title }, kind: 'alinhamento', sources: [{ key: pk, finish }], record: false });
  }
}

// Datas sugeridas pelas ligações (botões "Puxar" no cadastro): início pela predecessora mais tardia (+ folga)
// e término pelo dia útil antes da sucessora mais cedo (− folga)
export function suggestedDates(ctx, taskId) {
  const t = loadVisible(ctx, taskId);
  const n = node(`t:${t.id}`);
  const preds = all('SELECT pred_task_id, pred_item_id, lag_days FROM dependencies WHERE succ_task_id = ?', t.id).map(r => {
    const pn = node(r.pred_task_id ? `t:${r.pred_task_id}` : `i:${r.pred_item_id}`);
    const f = datesOf(pn).due;
    return f ? { code: pn.code, finish: f, start: addWorkingDays(n.project_id, f, 1 + r.lag_days), lag: r.lag_days } : null;
  }).filter(Boolean).sort((a, b) => b.start.localeCompare(a.start));
  const succs = all('SELECT succ_task_id, succ_item_id, lag_days FROM dependencies WHERE pred_task_id = ?', t.id).map(r => {
    const sn = node(r.succ_task_id ? `t:${r.succ_task_id}` : `i:${r.succ_item_id}`);
    const s = datesOf(sn).start;
    return s ? { code: sn.code, start: s, due: prevWorkingDay(n.project_id, addDays(s, -1 - (r.lag_days || 0))), lag: r.lag_days } : null;
  }).filter(Boolean).sort((a, b) => a.due.localeCompare(b.due));
  const hasPred = !!one('SELECT 1 FROM dependencies WHERE succ_task_id = ? LIMIT 1', t.id);
  const hasSucc = !!one('SELECT 1 FROM dependencies WHERE pred_task_id = ? LIMIT 1', t.id);
  return { has_pred: hasPred, has_succ: hasSucc, from_pred: preds[0] || null, from_succ: succs[0] || null };
}

// Preenche datas em branco: início = término da predecessora + folga (dia útil); término = dia útil antes da sucessora
export function fillBlankDates(key, userId) {
  const n = node(key);
  if (n.done || n.cancelled) return;
  if (n.kind === 'tarefa' && n.owner.task_type === 'checklist' && checklistMaxDue(n.id)) return; // prazo vem dos itens
  const d = datesOf(n);
  let start = d.start, due = d.due;
  const nk = parseKey(n.key);
  if (!start) {
    const preds = all(`SELECT pred_task_id, pred_item_id, lag_days FROM dependencies WHERE ${nk.kind === 't' ? 'succ_task_id' : 'succ_item_id'} = ?`, nk.id);
    const starts = preds.map(r => { const pn = node(r.pred_task_id ? `t:${r.pred_task_id}` : `i:${r.pred_item_id}`); const f = datesOf(pn).due; return f ? addWorkingDays(n.project_id, f, 1 + r.lag_days) : null; }).filter(Boolean);
    if (starts.length) start = starts.sort().at(-1);
  }
  if (!due) {
    const succs = all(`SELECT succ_task_id, succ_item_id, lag_days FROM dependencies WHERE ${nk.kind === 't' ? 'pred_task_id' : 'pred_item_id'} = ?`, nk.id);
    const limits = succs.map(r => { const sn = node(r.succ_task_id ? `t:${r.succ_task_id}` : `i:${r.succ_item_id}`); const s = datesOf(sn).start; return s ? prevWorkingDay(n.project_id, addDays(s, -1)) : null; }).filter(Boolean);
    if (limits.length) {
      const lim = limits.sort()[0];
      if (!start || lim >= start) due = lim;
    }
  }
  if (start === d.start && due === d.due) return;
  setDates(n, start, due);
  taskHistory(ownerOf(n), userId, 'Datas definidas pelas dependências',
    `${n.kind === 'item' ? `Item ${n.code}: ` : ''}${start !== d.start ? `início ${fmtD(start)}` : ''}${start !== d.start && due !== d.due ? ' · ' : ''}${due !== d.due ? `término ${fmtD(due)} (antes da sucessora)` : ''}`);
}

// Depois de criar a dependência ou mudar datas: alinha a sucessora e preenche o que estiver em branco nas duas pontas
export function scheduleAround(key, userId) {
  alignToPredecessors(key, userId);
  fillBlankDates(key, userId);
  const n = parseKey(key);
  const col = n.kind === 't' ? 'task_id' : 'item_id';
  for (const r of all(`SELECT succ_task_id, succ_item_id FROM dependencies WHERE pred_${col} = ?`, n.id)) {
    const sk = r.succ_task_id ? `t:${r.succ_task_id}` : `i:${r.succ_item_id}`;
    fillBlankDates(sk, userId);
  }
  for (const r of all(`SELECT pred_task_id, pred_item_id FROM dependencies WHERE succ_${col} = ?`, n.id)) {
    fillBlankDates(r.pred_task_id ? `t:${r.pred_task_id}` : `i:${r.pred_item_id}`, userId);
  }
}
