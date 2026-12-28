// Resumo semanal do Charão: como a pessoa foi na semana passada (segunda a domingo), comparada com a anterior.
// Abre sozinho uma vez, no dia definido pelo administrador (Configurações → Resumo semanal); nos outros dias, pelo mascote.
// Cada um vê o próprio; administrador, gestor e coordenador veem também o das pessoas vinculadas a eles (organograma). Usa as mesmas regras dos indicadores (o que conta, itens de check-list, metas).
import { all, one, run } from '../db.js';
import { isAdmin, isManagerRole, canSeeTask } from '../lib/permissions.js';
import { badRequest, forbidden, notFound } from '../lib/http.js';
import { isResponsible } from '../lib/responsibles.js';
import { clientShift, countsInIndicators, today, addDays, daysBetween, localDate, weekStart, REVIEW_LIMIT_HOURS } from './metrics.js';
import { listAllForIndicators } from './tasks.js';
import { checklistItemsAsSubtasks } from './checklist.js';
import { vacationsOverlapping } from './calendar.js';
import { getSetting } from './settings.js';
import { goals, statusOf, MIN_BASE } from './kpis.js';

const WEEKS = 6; // semanas no histórico
const MAX_ITEMS = 5; // tarefas listadas em cada falha
const n = (k, um, varios) => `${k} ${k === 1 ? um : varios}`;
const br = v => String(v).replace('.', ',');
const dm = d => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const pct = (a, b) => (b ? Math.round((a * 1000) / b) / 10 : null);

const lastWeek = () => addDays(weekStart(today()), -7);
// 1 = segunda ... 7 = domingo
const weekday = d => ((new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;

// Abre sozinho hoje? (dia configurado e resumo desta semana ainda não visto)
export function weeklyStatus(ctx) {
  const week = lastWeek();
  const seen = one('SELECT weekly_seen FROM users WHERE id = ?', ctx.user.id)?.weekly_seen;
  return { due: weekday(today()) === getSetting('weekly_day') && seen !== week, week };
}
export function markWeeklySeen(ctx) {
  run('UPDATE users SET weekly_seen = ? WHERE id = ?', lastWeek(), ctx.user.id);
  return { ok: true };
}

// Prazo que valia no fim do dia informado (reagendamentos feitos depois não mudam o que aconteceu na semana,
// menos os do cliente: esse atraso não é da pessoa)
function dueOn(t, day) {
  const later = (t.reschedule_entries || []).filter(r => localDate(r.created_at) > day);
  if (!later.length) return t.due_date;
  return later[0].old_due && addDays(later[0].old_due, clientShift(later));
}

// O que aconteceu na semana, com a situação do último dia dela
function weekOf(start, mine, reviews) {
  const end = addDays(start, 6);
  const inWeek = d => !!d && d >= start && d <= end;
  const delivered = mine.filter(t => t.delivered && inWeek(t.delivered_date));
  const overdue = mine.filter(t => {
    const due = dueOn(t, end);
    return due && due <= end && localDate(t.created_at) <= end && !(t.delivered && t.delivered_date <= end);
  });
  const missed = overdue.filter(t => dueOn(t, end) >= start);
  const late = delivered.filter(t => !t.on_time);
  const onTime = delivered.length - late.length;
  const filling = delivered.filter(t => t.filling_delay_days > 0);
  const corrective = mine.filter(t => (t.reschedule_entries || []).some(r => r.kind === 'corretiva' && inWeek(localDate(r.created_at))));
  return {
    start, end, delivered, late, onTime, missed, overdue, filling, corrective,
    early: delivered.filter(t => t.due_date && t.delivered_date < t.due_date),
    reviews: reviews.filter(t => inWeek(t.review_late_on)),
    base: delivered.length + missed.length,
    ontimePct: pct(onTime, delivered.length + missed.length),
    recordPct: pct(delivered.length - filling.length, delivered.length),
  };
}

// Entregas devolvidas para ajustes na semana
function returned(mine, w) {
  const byId = new Map(mine.filter(t => !t.checklist_item).map(t => [t.id, t]));
  const ids = new Set(all(`SELECT task_id, created_at FROM task_history WHERE action = 'Devolvida para ajustes' AND created_at >= ? AND created_at < ?`, w.start, addDays(w.end, 2))
    .filter(h => byId.has(h.task_id) && localDate(h.created_at) >= w.start && localDate(h.created_at) <= w.end).map(h => h.task_id));
  return [...ids].map(id => byId.get(id));
}

// see: esconde da lista (não da contagem) a tarefa que quem consulta não pode abrir
const items = (list, sub, see) => ({
  total: list.length,
  items: list.filter(see).slice(0, MAX_ITEMS).map(t => ({ code: t.code, title: t.title, sub: sub(t), href: `#/tarefas/${t.checklist_item ? t.parent_id : t.id}` })),
});

function loadUnits() {
  const tasks = listAllForIndicators();
  return { byId: new Map(tasks.map(t => [t.id, t])), units: [...tasks, ...checklistItemsAsSubtasks(tasks)].filter(countsInIndicators) };
}

export function weeklySummary(ctx, me = ctx.user, data = loadUnits()) {
  const own = me.id === ctx.user.id;
  const { units, byId } = data;
  const see = t => own || canSeeTask(ctx, t.checklist_item ? byId.get(t.parent_id) || t : t);
  const mine = units.filter(t => isResponsible(t, me.id));
  const reviews = units.filter(t => t.review_leader_id === me.id);
  const start = lastWeek();
  const weeks = Array.from({ length: WEEKS }, (_, i) => weekOf(addDays(start, -7 * (WEEKS - 1 - i)), mine, reviews));
  const w = weeks[WEEKS - 1], p = weeks[WEEKS - 2];
  const back = returned(mine, w);
  const G = Object.fromEntries(goals().map(g => [g.key, g]));

  // ---------- Indicadores: semana passada × anterior ----------
  const goalOf = (k, v, base) => ({ goal: `${G[k].dir === 'min' ? '≥' : '≤'} ${G[k].meta}%`, status: base >= MIN_BASE ? statusOf(G[k], v) : 'sem_dados' });
  const metrics = [
    { key: 'ontime', label: 'Cumprimento do prazo', unit: '%', dir: 'min', value: w.ontimePct, prev: p.ontimePct, hint: w.base ? `${w.onTime} no prazo de ${w.base}` : 'nada vencia nem foi entregue', ...goalOf('ontime', w.ontimePct, w.base) },
    { key: 'delivered', label: 'Entregas', unit: '', dir: 'min', value: w.delivered.length, prev: p.delivered.length, hint: w.early.length ? `${n(w.early.length, 'antecipada', 'antecipadas')}` : '' },
    { key: 'record', label: 'Registro em dia', unit: '%', dir: 'min', value: w.recordPct, prev: p.recordPct, hint: w.delivered.length ? `${w.delivered.length - w.filling.length} de ${w.delivered.length} no dia real` : 'sem entregas', ...goalOf('record', w.recordPct, w.delivered.length) },
    { key: 'overdue', label: 'Atrasadas acumuladas', unit: '', dir: 'max', value: w.overdue.length, prev: p.overdue.length, hint: `no fim de ${dm(w.end)}` },
  ];

  // ---------- Falhas: direto ao ponto, com as tarefas ----------
  const days = k => n(k, 'dia', 'dias');
  const byLate = list => [...list].sort((a, b) => b.days_late - a.days_late);
  const fails = [];
  const fail = (list, text, sub) => { if (list.length) fails.push({ text, ...items(list, sub, see) }); };
  fail(w.missed, `${n(w.missed.length, 'tarefa venceu e não foi entregue', 'tarefas venceram e não foram entregues')} na semana.`,
    t => `venceu em ${dm(dueOn(t, w.end))}${t.delivered ? ` · entregue depois, em ${dm(t.delivered_date)}` : ''}`);
  fail(byLate(w.late), `${n(w.late.length, 'entrega saiu com atraso', 'entregas saíram com atraso')}.`, t => `${days(t.days_late)} de atraso`);
  fail(w.corrective, `${n(w.corrective.length, 'prazo só foi refeito depois de vencido', 'prazos só foram refeitos depois de vencidos')}.`, t => `prazo atual: ${dm(t.due_date)}`);
  fail(back, `${n(back.length, 'entrega foi devolvida', 'entregas foram devolvidas')} para ajustes.`, () => 'devolvida na conferência');
  fail(w.filling, `${n(w.filling.length, 'conclusão foi registrada', 'conclusões foram registradas')} depois do dia real.`, t => `registrada ${days(t.filling_delay_days)} depois`);
  fail(w.reviews, `${own ? n(w.reviews.length, 'conferência sua passou', 'conferências suas passaram') : n(w.reviews.length, 'conferência passou', 'conferências passaram')} de ${REVIEW_LIMIT_HOURS} horas.`, t => `${t.review_late_hours} h de espera`);

  // ---------- O que mudou em relação à semana anterior ----------
  // Percentuais só são comparados com ao menos 3 itens nas duas semanas (abaixo disso, um item muda tudo)
  const better = [], worse = [];
  const diff = (ok, up, down, a, b) => { if (ok && a !== b) (a > b ? better : worse).push(a > b ? up : down); };
  diff(w.base >= MIN_BASE && p.base >= MIN_BASE, `Cumprimento do prazo subiu de ${br(p.ontimePct)}% para ${br(w.ontimePct)}%.`, `Cumprimento do prazo caiu de ${br(p.ontimePct)}% para ${br(w.ontimePct)}%.`, w.ontimePct, p.ontimePct);
  diff(true, `Entregou mais: ${w.delivered.length}, contra ${p.delivered.length} na semana anterior.`, `Entregou menos: ${w.delivered.length}, contra ${p.delivered.length} na semana anterior.`, w.delivered.length, p.delivered.length);
  diff(w.delivered.length >= MIN_BASE && p.delivered.length >= MIN_BASE, `Registro em dia subiu de ${br(p.recordPct)}% para ${br(w.recordPct)}%.`, `Registro em dia caiu de ${br(p.recordPct)}% para ${br(w.recordPct)}%.`, w.recordPct, p.recordPct);
  diff(true, `Atrasadas acumuladas caíram de ${p.overdue.length} para ${w.overdue.length}.`, `Atrasadas acumuladas subiram de ${p.overdue.length} para ${w.overdue.length}.`, -w.overdue.length, -p.overdue.length);
  if (w.early.length) better.push(`${n(w.early.length, 'entrega feita', 'entregas feitas')} antes do prazo.`);
  if (w.base && w.onTime === w.base) better.push('Tudo o que vencia ou foi entregue na semana ficou no prazo.');

  const vac = vacationsOverlapping(me.id, w.start, w.end)[0];
  const empty = !w.base && !w.overdue.length && !p.base && !fails.length;
  const missedTxt = w.missed.length ? `${n(w.missed.length, 'tarefa venceu', 'tarefas venceram')} sem entrega` : '';
  const you = own ? 'você ' : '';
  const headline = w.delivered.length ? `${you}fez ${n(w.delivered.length, 'entrega', 'entregas')}, ${w.onTime === w.delivered.length ? (w.onTime === 1 ? 'no prazo' : 'todas no prazo') : `${w.onTime} no prazo`}${missedTxt ? `, e ${missedTxt}` : ''}.`
    : missedTxt ? `${you}não fez entregas na semana e ${missedTxt}.`
      : w.overdue.length ? `${you}não fez entregas na semana e tem ${n(w.overdue.length, 'tarefa atrasada', 'tarefas atrasadas')}.` : `nada vencia na ${own ? 'sua ' : ''}semana.`;
  const bad = fails.length + worse.length;
  return {
    id: me.id, own, team: own && canSeeTeam(ctx), name: me.name, start: w.start, end: w.end, day: getSetting('weekly_day'), empty, headline,
    tone: !w.base && !w.overdue.length && !bad ? 'espera' : !bad ? 'parabens' : better.length ? 'atencao' : 'insatisfacao',
    vacation: vac ? { start: vac.start_date, end: vac.end_date, days: daysBetween(vac.start_date > w.start ? vac.start_date : w.start, vac.end_date < w.end ? vac.end_date : w.end) + 1 } : null,
    metrics, fails, worse, better,
    history: weeks.map(x => ({ start: x.start, end: x.end, on_time: x.onTime, late: x.late.length, missed: x.missed.length, pct: x.ontimePct })),
    min_base: MIN_BASE,
  };
}

// ---------- Resumo da equipe ----------
// Administrador: a equipe dele ou a empresa toda. Gestor e coordenador: só quem está abaixo deles no organograma (direta ou indiretamente).
export const canSeeTeam = ctx => isAdmin(ctx.user) || (isManagerRole(ctx.user) && !!ctx.team?.size);

function teamPeople(ctx, everyone) {
  return all(`SELECT u.id, u.name, u.job_title, u.role, u.is_external, u.manager_id, m.name AS manager_name FROM users u LEFT JOIN users m ON m.id = u.manager_id
    WHERE u.active = 1 AND u.id <> ? ORDER BY u.name COLLATE NOCASE`, ctx.user.id).filter(u => everyone || ctx.team.has(u.id));
}

export function teamWeekly(ctx, { everyone = false } = {}) {
  if (!canSeeTeam(ctx)) throw forbidden('O resumo da equipe é para administradores e para quem tem pessoas vinculadas.');
  if (everyone && !isAdmin(ctx.user)) throw forbidden('Somente administradores veem a empresa toda.');
  const data = loadUnits();
  const people = teamPeople(ctx, everyone).map(u => {
    const d = weeklySummary(ctx, u, data);
    const m = Object.fromEntries(d.metrics.map(x => [x.key, x]));
    const h = d.history[d.history.length - 1];
    return { id: u.id, name: u.name, job_title: u.job_title, external: !!u.is_external, manager_name: u.manager_name, direct: u.manager_id === ctx.user.id,
      empty: d.empty, tone: d.tone, headline: d.headline, vacation: d.vacation, on_time: h.on_time, late: h.late, missed: h.missed,
      ontime: { value: m.ontime.value, prev: m.ontime.prev, status: m.ontime.status }, delivered: m.delivered.value, overdue: m.overdue.value, overdue_prev: m.overdue.prev };
  });
  const sum = k => people.reduce((a, p) => a + p[k], 0);
  const base = sum('on_time') + sum('late') + sum('missed');
  const start = lastWeek();
  const goal = goals().find(g => g.key === 'ontime');
  const value = pct(sum('on_time'), base);
  return {
    start, end: addDays(start, 6), everyone, can_everyone: isAdmin(ctx.user), min_base: MIN_BASE, goal: goal.meta,
    // Quem mais precisa de atenção primeiro
    people: people.sort((a, b) => a.empty - b.empty || (b.missed + b.late) - (a.missed + a.late) || b.overdue - a.overdue || a.name.localeCompare(b.name, 'pt-BR')),
    totals: { people: people.length, on_time: sum('on_time'), late: sum('late'), missed: sum('missed'), delivered: sum('delivered'), overdue: sum('overdue'),
      ontime: value, status: base >= MIN_BASE ? statusOf(goal, value) : 'sem_dados' },
  };
}

export function personWeekly(ctx, id) {
  if (!id) throw badRequest('Pessoa inválida.');
  if (id === ctx.user.id) return weeklySummary(ctx);
  if (!canSeeTeam(ctx) || !(isAdmin(ctx.user) || ctx.team.has(id))) throw forbidden('Esta pessoa não está vinculada a você.');
  const u = one('SELECT id, name FROM users WHERE id = ? AND active = 1', id);
  if (!u) throw notFound('Pessoa não encontrada.');
  return weeklySummary(ctx, u);
}
