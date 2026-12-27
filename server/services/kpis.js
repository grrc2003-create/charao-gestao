// Metas dos indicadores (Visão da empresa e Meu painel): cada indicador tem uma meta e um limite crítico, definidos pelo
// administrador em Configurações → Metas. Na meta · Atenção (entre a meta e o crítico) · Crítico · Sem dados (menos de 3 itens).
// A empresa, cada pessoa e cada obra mostram o valor de cada indicador e quantas metas atingiram.
// Só o administrador vê todos; os demais veem só a própria linha. Salários, folha, férias e ausências não entram.
import { all } from '../db.js';
import { isAdmin } from '../lib/permissions.js';
import { isResponsible } from '../lib/responsibles.js';
import { summarize, countsInIndicators, clientShift, localDate, today, addDays, daysBetween } from './metrics.js';
import { listAllForIndicators } from './tasks.js';
import { listProjects } from './projects.js';
import { checklistItemsAsSubtasks } from './checklist.js';
import { getSetting, GOAL_DIRS } from './settings.js';
import { badRequest } from '../lib/http.js';

export const PERIODS = { mes: 'Mês atual', '3m': 'Últimos 3 meses', '12m': 'Últimos 12 meses' };
// Mínimo de itens para o indicador ser avaliado (abaixo disso: sem dados)
export const MIN_BASE = 3;

// Indicadores: quem tem (pessoa, obra, empresa), unidade e explicação curta
const GOALS = [
  { key: 'ontime', label: 'Cumprimento do prazo', short: 'Prazo', unit: '%', for: ['person', 'project', 'company'],
    help: 'Entregas no prazo sobre (entregas + atrasadas em aberto)' },
  { key: 'late', label: 'Tarefas que atrasaram', short: 'Atrasos', unit: '%', for: ['person', 'project', 'company'],
    help: 'Tarefas com prazo que atrasaram ao menos uma vez' },
  { key: 'record', label: 'Registro em dia', short: 'Registro', unit: '%', for: ['person', 'company'],
    help: 'Conclusões registradas no dia em que aconteceram' },
  { key: 'deliveries', label: 'Entregas por mês', short: 'Entregas', unit: '/mês', for: ['person', 'company'],
    help: 'Média de entregas por mês (na empresa: por pessoa)' },
  { key: 'progress', label: 'Avanço da obra × esperado', short: 'Avanço', unit: '%', for: ['project', 'company'],
    help: '% concluído sobre o % esperado para hoje pelas datas da obra (na empresa: média das obras)' },
  // Não é meta de pessoa: o que o cliente adia não depende dela
  { key: 'client', label: 'Desvio pelo cliente', short: 'Cliente', unit: '%', for: ['project', 'company'],
    help: 'Tarefas com prazo que o cliente adiou no período, e quantos dias' },
];
export const goals = () => GOALS.map(g => ({ ...g, dir: GOAL_DIRS[g.key], meta: getSetting(`goal_${g.key}_meta`), crit: getSetting(`goal_${g.key}_crit`) }));

// Período: mês atual (do dia 1 até hoje), últimos 90 ou 365 dias. O anterior tem o mesmo tamanho, logo antes.
export function periodRange(period, ref = today()) {
  if (!PERIODS[period]) throw badRequest('Período inválido.');
  if (period === 'mes') {
    const start = ref.slice(0, 8) + '01';
    const prevEnd = addDays(start, -1);
    return { start, end: ref, prev: { start: prevEnd.slice(0, 8) + '01', end: prevEnd } };
  }
  const days = period === '3m' ? 90 : 365;
  const start = addDays(ref, -(days - 1));
  return { start, end: ref, prev: { start: addDays(start, -days), end: addDays(start, -1) } };
}
// Últimos 6 meses do calendário (o atual vai até hoje), para o minigráfico de cada cartão
function lastMonths(ref, n = 6) {
  const out = [];
  let [y, m] = ref.slice(0, 7).split('-').map(Number);
  for (let i = 0; i < n; i++) {
    const key = `${y}-${String(m).padStart(2, '0')}`;
    const last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
    out.unshift({ month: key, start: `${key}-01`, end: i ? last : ref });
    m--; if (!m) { m = 12; y--; }
  }
  return out;
}
const monthsOf = r => (daysBetween(r.start, r.end) + 1) / 30.44;

// A tarefa entra no período pela data de entrega (entregues) ou pelo prazo original (não entregues), já com o que o cliente adiou.
// As que estão atrasadas agora entram sempre no período atual.
const refDate = t => (t.delivered ? t.delivered_date : t.base_due);
const inRange = (t, r, ref) => {
  const d = refDate(t);
  return (d && d >= r.start && d <= r.end) || (r.end === ref && t.eff_status === 'atrasada');
};

const round1 = v => Math.round(v * 10) / 10;
export function statusOf(g, v) {
  if (v === null || v === undefined) return 'sem_dados';
  if (g.dir === 'min') return v >= g.meta ? 'meta' : v < g.crit ? 'critico' : 'atencao';
  return v <= g.meta ? 'meta' : v > g.crit ? 'critico' : 'atencao';
}
const cell = (g, value, base, hint) => {
  const v = base >= MIN_BASE && value !== null && value !== undefined ? round1(value) : null;
  return { value: v, base, status: statusOf(g, v), hint };
};

// Valores a partir do resumo das tarefas (metrics.summarize). people: na empresa, as entregas são por pessoa.
function values(s, months, gs, people = 0) {
  const out = {};
  const base = s.delivered + s.late;
  if (gs.ontime) out.ontime = cell(gs.ontime, base ? (s.on_time * 100) / base : null, base, `${s.on_time} no prazo de ${s.delivered} entrega(s)${s.late ? ` + ${s.late} atrasada(s) em aberto` : ''}`);
  if (gs.late) out.late = cell(gs.late, s.late_rate, s.with_due, `${s.ever_late} de ${s.with_due} tarefa(s) atrasaram ao menos uma vez`);
  if (gs.record) out.record = cell(gs.record, s.delivered ? 100 - (s.filling_own * 100) / s.delivered : null, s.delivered, `${s.filling_own} de ${s.delivered} conclusão(ões) registrada(s) depois do dia real`);
  if (gs.deliveries) {
    out.deliveries = people
      ? cell(gs.deliveries, s.delivered / months / people, MIN_BASE, `${s.delivered} entrega(s) de ${people} pessoa(s) com tarefas no período`)
      // Pessoa: avaliada a partir de 3 tarefas no período (entregues ou não)
      : cell(gs.deliveries, s.delivered / months, s.total, `${s.delivered} entrega(s) no período`);
  }
  return out;
}
// Desvio pelo cliente: conta no período em que ele adiou (não no do prazo novo, que pode cair meses depois)
function clientCell(g, units, r, ref) {
  const list = units.filter(t => !t.cancelled_at && countsInIndicators(t));
  let moved = 0, days = 0, base = 0;
  for (const t of list) {
    const es = (t.reschedule_entries || []).filter(e => { const on = e.by_client && localDate(e.created_at); return on && on >= r.start && on <= r.end; });
    if (es.length) { moved++; days += clientShift(es); }
    if (es.length || inRange(t, r, ref)) base++;
  }
  return { ...cell(g, base ? (moved * 100) / base : null, base, `${moved} de ${base} tarefa(s) adiada(s) pelo cliente · ${days > 0 ? '+' : ''}${days} dia(s)`), tasks: moved, days };
}
const tally = (ind, gs) => {
  const list = Object.keys(gs).map(k => ind[k]).filter(c => c && c.status !== 'sem_dados');
  return { hits: list.filter(c => c.status === 'meta').length, of: list.length };
};
const pick = (G, who) => Object.fromEntries(G.filter(g => g.for.includes(who)).map(g => [g.key, g]));

function personRow(u, units, r, ref, gs) {
  const s = summarize(units.filter(t => inRange(t, r, ref) && isResponsible(t, u.id)), ref);
  return { s, ind: values(s, monthsOf(r), gs) };
}

function projectRow(p, units, r, ref, gs) {
  const s = summarize(units.filter(t => t.project_id === p.id && inRange(t, r, ref)), ref);
  const ind = values(s, monthsOf(r), gs);
  ind.client = clientCell(gs.client, units.filter(t => t.project_id === p.id), r, ref);
  // Avanço: fotografia de hoje (não depende do período)
  const h = p.health;
  const prog = h && h.expected !== null && h.progress !== null ? (h.expected ? (h.progress * 100) / h.expected : 100) : null;
  ind.progress = cell(gs.progress, prog, prog === null ? 0 : MIN_BASE, h && h.expected !== null
    ? `${h.progress ?? 0}% concluído · esperado ${h.expected}% para hoje${h.slip ? ` · fim previsto ${h.slip} dia(s) depois do original` : ''}` : 'Obra sem datas de início e fim');
  return { s, ind };
}

export function kpis(ctx, { period = '3m', empresa = null, onlyMe = false } = {}) {
  const ref = today();
  const range = periodRange(period, ref);
  const admin = isAdmin(ctx.user);
  const G = goals();
  const gp = pick(G, 'person'), gj = pick(G, 'project'), gc = pick(G, 'company');
  // Todas as tarefas: o valor de cada pessoa é o mesmo na tela dela e na do administrador;
  // a resposta só traz o que o usuário pode ver (a própria linha ou, para o administrador, todas)
  let tasks = listAllForIndicators();
  const projCompany = new Map(all('SELECT id, company_id FROM projects').map(p => [p.id, p.company_id]));
  if (admin && empresa) tasks = tasks.filter(t => projCompany.get(t.project_id) === empresa);
  // Cada item de check-list conta como uma subtarefa (como nos demais indicadores)
  const units = [...tasks, ...checklistItemsAsSubtasks(tasks)];
  const meta = { period, period_label: PERIODS[period], start: range.start, end: range.end, prev: range.prev, min_base: MIN_BASE, goals: G, admin };

  const months = lastMonths(ref);
  const mine = personRow(ctx.user, units, range, ref, gp);
  // Evolução mês a mês (minigráfico): os mesmos cálculos, um mês por vez
  const history = (fn, gs) => Object.fromEntries(Object.keys(gs).filter(k => k !== 'progress').map(k => [k, months.map(mm => {
    const c = fn(mm)[k];
    return { month: mm.month, value: c?.value ?? null, status: c?.status || 'sem_dados' };
  })]));
  const myMonths = months.map(mm => personRow(ctx.user, units, mm, ref, gp).ind);
  const me = { id: ctx.user.id, name: ctx.user.name, ind: mine.ind, ...tally(mine.ind, gp),
    history: history(mm => myMonths[months.indexOf(mm)], gp),
    info: { delivered: mine.s.delivered, late: mine.s.late, open: mine.s.open + mine.s.in_progress + mine.s.late } };
  if (!admin || onlyMe) return { ...meta, me };

  const users = all('SELECT id, name, job_title, is_external FROM users WHERE active = 1');
  const people = users.map(u => {
    const row = personRow(u, units, range, ref, gp);
    return { id: u.id, name: u.name, job_title: u.job_title || null, is_external: !!u.is_external, ind: row.ind, ...tally(row.ind, gp),
      info: { delivered: row.s.delivered, late: row.s.late }, active: row.s.total > 0 };
  }).filter(p => p.active);

  const plist = listProjects(ctx, units).filter(p => p.kind !== 'interno' && p.status !== 'cancelado' && !p.not_started && (!empresa || p.company_id === empresa));
  const projects = plist.map(p => {
    const row = projectRow(p, units, range, ref, gj);
    return { id: p.id, code: p.code, name: p.name, status: p.status, ind: row.ind, ...tally(row.ind, gj),
      now: { total: p.summary.total, done: p.summary.done, completion_pct: p.summary.completion_pct ?? 0, late: p.summary.late, by_status: p.summary.by_status },
      health: p.health ? { level: p.health.level, idle_days: p.health.idle_days } : null, active: row.s.total > 0 };
  }).filter(p => p.status === 'em_andamento' || p.active);

  // Empresa: todas as tarefas do período; entregas por pessoa com tarefas no período; avanço = média das obras
  const company = (r, nPeople, withProgress) => {
    const s = summarize(units.filter(t => inRange(t, r, ref)), ref);
    const ind = values(s, monthsOf(r), gc, Math.max(1, nPeople));
    ind.client = clientCell(gc.client, units, r, ref);
    if (withProgress) {
      const progs = projects.map(p => p.ind.progress.value).filter(v => v !== null);
      ind.progress = cell(gc.progress, progs.length ? progs.reduce((a, b) => a + b, 0) / progs.length : null, progs.length ? MIN_BASE : 0, `média de ${progs.length} obra(s)`);
    }
    return ind;
  };
  const cur = company(range, people.length, true);
  const prevPeople = users.filter(u => units.some(t => inRange(t, range.prev, ref) && isResponsible(t, u.id))).length;
  const prev = company(range.prev, prevPeople, false); // o avanço é uma fotografia de hoje: sem comparação
  const inGoal = (list, k) => ({ meta: list.filter(x => x.ind[k]?.status === 'meta').length, of: list.filter(x => x.ind[k] && x.ind[k].status !== 'sem_dados').length });
  const monthPeople = months.map(mm => users.filter(u => units.some(t => inRange(t, mm, ref) && isResponsible(t, u.id))).length);
  const coMonths = months.map((mm, i) => company(mm, monthPeople[i], false));
  const coHist = history(mm => coMonths[months.indexOf(mm)], gc);
  const board = G.map(g => ({ key: g.key, ...cur[g.key], prev: prev[g.key]?.value ?? null, history: coHist[g.key] || null,
    people: g.for.includes('person') ? inGoal(people, g.key) : null, projects: g.for.includes('project') ? inGoal(projects, g.key) : null }));

  // Quem atingiu mais metas primeiro (proporção), depois o nome
  const byHits = (a, b) => (b.of ? b.hits / b.of : -1) - (a.of ? a.hits / a.of : -1) || b.hits - a.hits || a.name.localeCompare(b.name, 'pt-BR');
  return { ...meta, me, board, people: people.sort(byHits), projects: projects.sort(byHits) };
}
