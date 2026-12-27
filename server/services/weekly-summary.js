// Resumo semanal do Charão: como a pessoa foi na semana passada (segunda a domingo), comparada com a anterior.
// Abre sozinho uma vez, no dia definido pelo administrador (Configurações → Resumo semanal); nos outros dias, pelo mascote.
// Cada um vê só o próprio. Usa as mesmas regras dos indicadores (o que conta, itens de check-list, metas).
import { all, one, run } from '../db.js';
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

const items = (list, sub) => ({
  total: list.length,
  items: list.slice(0, MAX_ITEMS).map(t => ({ code: t.code, title: t.title, sub: sub(t), href: `#/tarefas/${t.checklist_item ? t.parent_id : t.id}` })),
});

export function weeklySummary(ctx) {
  const me = ctx.user;
  const tasks = listAllForIndicators();
  const units = [...tasks, ...checklistItemsAsSubtasks(tasks)].filter(countsInIndicators);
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
  const fail = (list, text, sub) => { if (list.length) fails.push({ text, ...items(list, sub) }); };
  fail(w.missed, `${n(w.missed.length, 'tarefa venceu e não foi entregue', 'tarefas venceram e não foram entregues')} na semana.`,
    t => `venceu em ${dm(dueOn(t, w.end))}${t.delivered ? ` · entregue depois, em ${dm(t.delivered_date)}` : ''}`);
  fail(byLate(w.late), `${n(w.late.length, 'entrega saiu com atraso', 'entregas saíram com atraso')}.`, t => `${days(t.days_late)} de atraso`);
  fail(w.corrective, `${n(w.corrective.length, 'prazo só foi refeito depois de vencido', 'prazos só foram refeitos depois de vencidos')}.`, t => `prazo atual: ${dm(t.due_date)}`);
  fail(back, `${n(back.length, 'entrega foi devolvida', 'entregas foram devolvidas')} para ajustes.`, () => 'devolvida na conferência');
  fail(w.filling, `${n(w.filling.length, 'conclusão foi registrada', 'conclusões foram registradas')} depois do dia real.`, t => `registrada ${days(t.filling_delay_days)} depois`);
  fail(w.reviews, `${n(w.reviews.length, 'conferência sua passou', 'conferências suas passaram')} de ${REVIEW_LIMIT_HOURS} horas.`, t => `${t.review_late_hours} h de espera`);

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
  const headline = w.delivered.length ? `você fez ${n(w.delivered.length, 'entrega', 'entregas')}, ${w.onTime === w.delivered.length ? (w.onTime === 1 ? 'no prazo' : 'todas no prazo') : `${w.onTime} no prazo`}${missedTxt ? `, e ${missedTxt}` : ''}.`
    : missedTxt ? `você não fez entregas na semana e ${missedTxt}.`
      : w.overdue.length ? `você não fez entregas na semana e tem ${n(w.overdue.length, 'tarefa atrasada', 'tarefas atrasadas')}.` : 'nada vencia na sua semana.';
  const bad = fails.length + worse.length;
  return {
    name: me.name, start: w.start, end: w.end, day: getSetting('weekly_day'), empty, headline,
    tone: !w.base && !w.overdue.length && !bad ? 'espera' : !bad ? 'parabens' : better.length ? 'atencao' : 'insatisfacao',
    vacation: vac ? { start: vac.start_date, end: vac.end_date, days: daysBetween(vac.start_date > w.start ? vac.start_date : w.start, vac.end_date < w.end ? vac.end_date : w.end) + 1 } : null,
    metrics, fails, worse, better,
    history: weeks.map(x => ({ start: x.start, end: x.end, on_time: x.onTime, late: x.late.length, missed: x.missed.length, pct: x.ontimePct })),
    min_base: MIN_BASE,
  };
}
