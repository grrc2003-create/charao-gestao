// Cotações → Produtividade: o que cada pessoa lançou por dia e o que falta preencher no mapa, por responsável.
// Tudo é calculado do que já está gravado (vale também para os lançamentos antigos); o que foi excluído ou reaberto não conta.
// Administrador, gestor, coordenador e o responsável do projeto veem todos; as demais pessoas veem só a si mesmas.
import { all, one } from '../db.js';
import { badRequest, forbidden, notFound, date, intOrNull } from '../lib/http.js';
import { canAccessProject, isAdmin, isManagerRole, sameCompanyOk } from '../lib/permissions.js';
import { loadMap, TARGET } from './quotes.js';
import { today, addDays, daysBetween, localDate } from './metrics.js';
import { isWorkingDay, workingDaysList } from './calendar.js';

const MAX_DAYS = 92;
const KINDS = ['novo', 'atualizado', 'solicitacao', 'proposta', 'cobranca'];

// Projetos do painel: o aberto ou todos os que têm cotações e a pessoa acessa
function scope(ctx, projectId, allProjects) {
  if (ctx.user.is_external) throw forbidden('Terceirizados não acompanham a produtividade das cotações.');
  const p = one('SELECT id, code, name, lead_id, has_quotes FROM projects WHERE id = ?', projectId);
  if (!p || !canAccessProject(ctx.user, p.id, ctx.projects)) throw notFound('Projeto não encontrado.');
  if (!p.has_quotes) throw badRequest('Este projeto não tem cotações.');
  const list = allProjects
    ? all('SELECT id, code, name, lead_id FROM projects WHERE has_quotes = 1 ORDER BY code').filter(x => canAccessProject(ctx.user, x.id, ctx.projects))
    : [p];
  const boss = isAdmin(ctx.user) || isManagerRole(ctx.user);
  return { project: p, projects: list.map(x => ({ ...x, all: boss || x.lead_id === ctx.user.id })) };
}
const sees = (ctx, p, uid) => uid === ctx.user.id || (p.all && sameCompanyOk(ctx, uid));

function period(q) {
  const to = date(q.get('ate'), 'Até') || today();
  const from = date(q.get('de'), 'De') || addDays(to, -6);
  if (from > to) throw badRequest('A data inicial não pode ser depois da final.');
  if (daysBetween(from, to) >= MAX_DAYS) throw badRequest(`Escolha um período de até ${MAX_DAYS} dias.`);
  return { from, to };
}

// Lançamentos de um projeto no período
function eventsOf(p, from, to) {
  const out = [];
  const push = (kind, r, extra = {}) => {
    const day = localDate(r.created_at);
    if (r.created_by && day >= from && day <= to) out.push({ kind, day, at: r.created_at, user_id: r.created_by, project_id: p.id, project_code: p.code, supplier: r.supplier, ...extra });
  };
  // Preços: a revisão regrava todos os preços da proposta; só conta o que é novo ou mudou de valor. Cada preço (item + solicitação)
  // conta uma vez por dia para a pessoa. Preços vindos da planilha são gravados junto com a solicitação importada e não contam.
  const last = new Map(), seen = new Set(), props = new Set();
  for (const x of all(`SELECT qp.*, s.name AS supplier, i.description AS item,
      (r.imported = 1 AND qp.revision = 0 AND strftime('%s', qp.created_at) - strftime('%s', r.created_at) < 60
        AND NOT EXISTS (SELECT 1 FROM quote_freights f WHERE f.request_id = r.id AND f.revision = 0)) AS from_sheet
      FROM quote_prices qp JOIN quote_requests r ON r.id = qp.request_id JOIN suppliers s ON s.id = r.supplier_id JOIN quote_items i ON i.id = qp.item_id
      WHERE r.project_id = ? ORDER BY qp.request_id, qp.revision, qp.id`, p.id)) {
    const key = `${x.request_id}|${x.item_id}`, before = last.get(key) ?? null;
    last.set(key, x.price);
    if (x.from_sheet || !(x.price > 0) || x.price === before) continue;
    const once = `${key}|${x.created_by}|${localDate(x.created_at)}`;
    if (!seen.has(once)) {
      seen.add(once);
      push(before > 0 ? 'atualizado' : 'novo', x, { item: x.item, item_id: x.item_id, before: before > 0 ? before : null, price: x.price });
    }
    const prop = `${x.request_id}|${x.revision}`;
    if (!props.has(prop)) { props.add(prop); push('proposta', x, { item_id: x.item_id, revision: x.revision }); }
  }
  for (const r of all(`SELECT r.*, s.name AS supplier, (SELECT COUNT(*) FROM quote_request_items q WHERE q.request_id = r.id) AS n,
      (SELECT MIN(item_id) FROM quote_request_items q WHERE q.request_id = r.id) AS item_id
      FROM quote_requests r JOIN suppliers s ON s.id = r.supplier_id WHERE r.project_id = ? AND r.imported = 0`, p.id)) push('solicitacao', r, { items: r.n, item_id: r.item_id });
  for (const f of all(`SELECT f.*, s.name AS supplier, (SELECT MIN(item_id) FROM quote_request_items q WHERE q.request_id = r.id) AS item_id
      FROM quote_followups f JOIN quote_requests r ON r.id = f.request_id JOIN suppliers s ON s.id = r.supplier_id WHERE r.project_id = ?`, p.id)) push('cobranca', f, { item_id: f.item_id });
  return out;
}

// O que falta preencher no mapa, atribuído aos responsáveis de cada item (0 = item sem responsável)
function fillingOf(ctx, projects) {
  const rows = new Map();
  const rowOf = uid => {
    if (!rows.has(uid)) rows.set(uid, { user_id: uid, items: 0, three: 0, no_request: 0, late: 0, total: 0, ok: 0, pending: [] });
    return rows.get(uid);
  };
  for (const p of projects) {
    const { items, requests } = loadMap(p.id);
    const reqs = new Map(requests.map(r => [r.id, r]));
    const done = new Set(); // a mesma solicitação conta uma vez por responsável, mesmo com vários itens
    for (const it of items) {
      const who = it.owners.length ? it.owners.map(o => o.id).filter(id => sees(ctx, p, id)) : p.all ? [0] : [];
      for (const uid of who) {
        const row = rowOf(uid);
        const miss = (what, about) => row.pending.push({ what, about, project_id: p.id, project_code: p.code, item_id: it.id });
        const check = (ok, what, about) => { row.total++; if (ok) row.ok++; else miss(what, about); };
        row.items++;
        if (it.received >= TARGET) row.three++;
        if (!it.requested) { row.no_request++; miss('Nenhuma solicitação enviada', it.description); }
        check(Number(it.qty) > 0, 'Quantidade do item', it.description);
        check(!!it.unit, 'Unidade do item', it.description);
        check(!!it.abc, 'Curva ABC do item', it.description);
        for (const o of it.offers) {
          const r = reqs.get(o.request_id);
          if (done.has(`${uid}|${r.id}`) || r.status === 'declinou') continue;
          done.add(`${uid}|${r.id}`);
          if (r.overdue && !r.followups.some(f => f.date >= r.due_date)) { row.late++; miss('Prazo vencido sem cobrança', r.supplier_name); }
          check(r.files.some(f => f.kind === 'envio'), 'Evidência do envio', r.supplier_name);
          check(!!r.channel, 'Meio do envio', r.supplier_name);
          if (r.status === 'enviada') check(!!r.due_date, 'Prazo de resposta', r.supplier_name);
          else {
            check(r.files.some(f => f.kind === 'proposta'), 'Arquivo da proposta', r.supplier_name);
            check(!!r.valid_until, 'Validade da proposta', r.supplier_name);
          }
        }
      }
    }
  }
  return [...rows.values()];
}

// Evolução da pessoa em cada medida: média por dia do período × período anterior de mesmo tamanho (sem contar hoje, que ainda
// não terminou) e a tendência (média dos últimos 5 dias contados). Dia contado = útil para a pessoa ou de folga com lançamento.
const MEASURES = {
  precos: c => c.novo + c.atualizado, solicitacoes: c => c.solicitacao, propostas: c => c.proposta, cobrancas: c => c.cobranca,
};
const TREND_DAYS = 5;
function progressOf(byDay, work, { prevFrom, from, end, ref }) {
  const out = {};
  for (const [k, fn] of Object.entries(MEASURES)) {
    const p = { now: 0, now_days: 0, before: 0, before_days: 0, trend: [] }, last = [];
    for (let d = prevFrom; d <= end; d = addDays(d, 1)) {
      const n = byDay[d] ? fn(byDay[d]) : 0, counted = n > 0 || work.has(d);
      if (counted && d < from) { p.before += n; p.before_days++; }
      if (counted && d >= from && d < ref) { p.now += n; p.now_days++; }
      if (counted && d < ref) { last.push(n); if (last.length > TREND_DAYS) last.shift(); }
      if (d >= from) p.trend.push(last.length ? Math.round((last.reduce((a, b) => a + b, 0) / last.length) * 100) / 100 : null);
    }
    out[k] = p;
  }
  return out;
}

export function productivity(ctx, projectId, q) {
  const { from, to } = period(q);
  const { project, projects } = scope(ctx, projectId, q.get('todos') === '1');
  const prevFrom = addDays(from, -(daysBetween(from, to) + 1));
  const history = projects.flatMap(p => eventsOf(p, prevFrom, to).filter(e => sees(ctx, p, e.user_id)));
  const events = history.filter(e => e.day >= from);
  const filling = fillingOf(ctx, projects);
  const calendar = projects.length === 1 ? projects[0].id : null; // vários projetos: calendário da empresa
  const ref = today(), end = to < ref ? to : ref;
  const ids = new Set([...events.map(e => e.user_id), ...filling.map(f => f.user_id).filter(Boolean)]);
  if (!projects.some(p => p.all)) ids.add(ctx.user.id);
  const tally = list => {
    const o = {};
    for (const e of list) ((o[e.user_id] ||= {})[e.day] ||= Object.fromEntries(KINDS.map(k => [k, 0])))[e.kind]++;
    return o;
  };
  const past = tally(history);
  const people = [...ids].map(id => one('SELECT u.id, u.name, u.manager_id, m.name AS manager_name FROM users u LEFT JOIN users m ON m.id = u.manager_id WHERE u.id = ?', id)).filter(Boolean)
    // Dias da média: os úteis da pessoa e também os de folga em que ela lançou preços (senão a média ficaria inflada)
    .map(u => ({ ...u, work_days: new Set([...workingDaysList(calendar, from, end, u.id), ...events.filter(e => e.user_id === u.id && (e.kind === 'novo' || e.kind === 'atualizado')).map(e => e.day)]).size,
      progress: progressOf(past[u.id] || {}, new Set(workingDaysList(calendar, prevFrom, end, u.id)), { prevFrom, from, end, ref }) }))
    .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  const counts = tally(events);
  const days = [];
  for (let d = from; d <= to; d = addDays(d, 1)) days.push({ day: d, off: !isWorkingDay(calendar, d) });
  return { project: { id: project.id, code: project.code, name: project.name }, projects: projects.length, from, to, previous: { from: prevFrom, to: addDays(from, -1) }, today: ref, target: TARGET,
    sees_all: projects.some(p => p.all), people, days, counts, filling: filling.map(({ pending, ...f }) => ({ ...f, pending: pending.length })) };
}

// Lista dos lançamentos de uma pessoa no período (ou em um dia: de = até)
export function productivityDetail(ctx, projectId, q) {
  const { from, to } = period(q), uid = intOrNull(q.get('pessoa'));
  const { projects } = scope(ctx, projectId, q.get('todos') === '1');
  const rows = projects.filter(p => sees(ctx, p, uid)).flatMap(p => eventsOf(p, from, to).filter(e => e.user_id === uid)).sort((a, b) => (a.at < b.at ? 1 : -1));
  return { total: rows.length, rows: rows.slice(0, 300) };
}

// Lista do que falta preencher (pessoa 0 = itens sem responsável)
export function productivityPending(ctx, projectId, q) {
  const { projects } = scope(ctx, projectId, q.get('todos') === '1');
  const row = fillingOf(ctx, projects).find(f => f.user_id === (Number(q.get('pessoa')) || 0));
  return { total: row?.pending.length || 0, rows: (row?.pending || []).slice(0, 300) };
}
