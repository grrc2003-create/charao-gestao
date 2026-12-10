// Folha (Administrativa): pessoas da folha, folha do mês, cálculo e recibos.
// Folha do mês = mês do pagamento (AAAA-MM):
//  · valor mensal (bolsa) proporcional aos dias trabalhados no MÊS ANTERIOR (dias úteis do calendário da empresa, menos faltas);
//  · VT e VR ADIANTADOS do próprio mês: para cada dia útil do mês, conforme a escala da pessoa (seg a sex),
//    VT = 2 passagens × tarifa e VR = valor diário. Dias de férias aprovadas não contam.
//  · Home office no mês anterior desconta o VT já adiantado (dias × 2 × tarifa).
//  · Total = valor proporcional + VT + VR + reembolso. Tipo "profissional": sem VT/VR.
// Fechar a folha congela os valores e gera um pagamento por pessoa no Financeiro.
import { all, one, run, tx } from '../db.js';
import { badRequest, notFound, str, date, intOrNull } from '../lib/http.js';
import { requireSection, hasSection } from '../lib/permissions.js';
import { audit } from './audit.js';
import { workingDaysList } from './calendar.js';
import { createObligationInternal, obligationPaid, removeObligationInternal, setItemAmountInternal, payItemInternal, unpayItemInternal } from './finance.js';
import { saveImageFromDataUrl, cleanFileName, deleteStored } from './files.js';
import { today } from './metrics.js';
import { entryReimbursements, pendingReimbursements, releaseByEntries } from './reimbursements.js';
import { discountedAbsences } from './absences.js';

export { COMPANIES } from '../lib/companies.js';
import { COMPANIES } from '../lib/companies.js';
export const KINDS = { estagio: 'Estágio (bolsa + VT/VR)', profissional: 'Profissional (valor proporcional, sem VT/VR)' };
const WEEK = [1, 2, 3, 4, 5];
const r2 = v => Math.round((Number(v) || 0) * 100) / 100;
const pad = n => String(n).padStart(2, '0');

const PIX_TYPES = ['CPF', 'CNPJ', 'Telefone', 'E-mail', 'Aleatória'];
export const canPayroll = user => hasSection(user, 'folha');
const requirePayroll = ctx => requireSection(ctx.user, 'folha');

// ---------- Datas ----------
const monthOk = ym => /^\d{4}-(0[1-9]|1[0-2])$/.test(ym || '');
function bounds(ym) {
  const [y, m] = ym.split('-').map(Number);
  return { start: `${ym}-01`, end: `${ym}-${pad(new Date(Date.UTC(y, m, 0)).getUTCDate())}` };
}
function prevMonth(ym) {
  let [y, m] = ym.split('-').map(Number);
  m -= 1; if (m < 1) { m = 12; y--; }
  return `${y}-${pad(m)}`;
}
const dow = d => new Date(`${d}T00:00:00Z`).getUTCDay();
const maxD = (a, b) => (!a ? b : !b ? a : a > b ? a : b);
const minD = (a, b) => (!a ? b : !b ? a : a < b ? a : b);
export const periodsOf = ref => ({ bolsa: bounds(prevMonth(ref)), benefit: bounds(ref) });

// ---------- Pessoas da folha ----------
function parseSchedule(s) {
  let o = {};
  try { o = typeof s === 'string' ? JSON.parse(s || '{}') : s || {}; } catch { o = {}; }
  const out = {};
  for (const w of WEEK) out[w] = { vt: !!(o[w]?.vt), vr: !!(o[w]?.vr) };
  return out;
}
const PERSON_SQL = `SELECT p.*, u.name, u.job_title, u.active AS user_active, u.is_external, u.work_shift
  FROM payroll_people p JOIN users u ON u.id = p.user_id`;
const shapePerson = p => p && ({ ...p, schedule: parseSchedule(p.schedule), company_name: COMPANIES[p.company]?.name || p.company });

export function listPeople(ctx) {
  requirePayroll(ctx);
  const people = all(`${PERSON_SQL} ORDER BY p.active DESC, u.name`).map(shapePerson);
  const used = new Set(people.map(p => p.user_id));
  return {
    people,
    candidates: all('SELECT id, name, job_title, is_external, login_enabled FROM users WHERE active = 1 ORDER BY name').filter(u => !used.has(u.id)),
    companies: Object.entries(COMPANIES).map(([key, c]) => ({ key, ...c })),
    kinds: Object.entries(KINDS).map(([key, label]) => ({ key, label })),
  };
}

export function getPerson(ctx, id) {
  requirePayroll(ctx);
  const p = shapePerson(one(`${PERSON_SQL} WHERE p.id = ?`, id));
  if (!p) throw notFound('Pessoa não encontrada na folha.');
  return p;
}

function readPerson(body, current = null) {
  const b = body || {};
  const userId = current ? current.user_id : intOrNull(b.user_id);
  if (!userId) throw badRequest('Escolha a pessoa do Cadastro da Equipe.');
  if (!current) {
    if (!one('SELECT id FROM users WHERE id = ? AND active = 1', userId)) throw badRequest('Pessoa inválida.');
    if (one('SELECT id FROM payroll_people WHERE user_id = ?', userId)) throw badRequest('Esta pessoa já está na folha.');
  }
  const value = Number(String(b.monthly_value ?? '').replace(',', '.'));
  if (!Number.isFinite(value) || value < 0) throw badRequest('Informe o valor mensal (bolsa).');
  const company = COMPANIES[b.company] ? b.company : 'charao';
  const kind = KINDS[b.kind] ? b.kind : 'estagio';
  const d = {
    user_id: userId, company, kind, monthly_value: r2(value),
    shift: str(b.shift, { max: 60, label: 'Turno' }),
    regime: str(b.regime, { max: 40, label: 'Regime' }) || 'Mensalista',
    schedule: JSON.stringify(parseSchedule(b.schedule)),
    pix: str(b.pix, { max: 120, label: 'PIX' }),
    pix_type: PIX_TYPES.includes(b.pix_type) ? b.pix_type : null,
    cost_center: str(b.cost_center, { max: 80, label: 'Centro de custo' }),
    start_date: date(b.start_date, 'Início do contrato'),
    end_date: date(b.end_date, 'Término do contrato'),
    notes: str(b.notes, { max: 1000, label: 'Observações' }),
    needs_invoice: [true, 1, '1', 'on', 'true'].includes(b.needs_invoice) ? 1 : 0,
    active: b.active === false || b.active === 0 || b.active === '0' ? 0 : 1,
  };
  if (d.start_date && d.end_date && d.end_date < d.start_date) throw badRequest('O término do contrato não pode ser antes do início.');
  return d;
}

export function createPerson(ctx, body, ip) {
  requirePayroll(ctx);
  const d = readPerson(body);
  const id = Number(run(`INSERT INTO payroll_people (user_id, company, kind, monthly_value, shift, regime, schedule, pix, pix_type, cost_center, start_date, end_date, notes, needs_invoice, active, created_by)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, d.user_id, d.company, d.kind, d.monthly_value, d.shift, d.regime, d.schedule, d.pix, d.pix_type, d.cost_center, d.start_date, d.end_date, d.notes, d.needs_invoice, d.active, ctx.user.id).lastInsertRowid);
  audit(ctx.user.id, 'payroll', id, 'Pessoa incluída na folha', { pessoa: one('SELECT name FROM users WHERE id = ?', d.user_id)?.name }, ip);
  return getPerson(ctx, id);
}

export function updatePerson(ctx, id, body, ip) {
  requirePayroll(ctx);
  const cur = one('SELECT * FROM payroll_people WHERE id = ?', id);
  if (!cur) throw notFound('Pessoa não encontrada na folha.');
  const d = readPerson(body, cur);
  run(`UPDATE payroll_people SET company=?, kind=?, monthly_value=?, shift=?, regime=?, schedule=?, pix=?, pix_type=?, cost_center=?, start_date=?, end_date=?, notes=?, needs_invoice=?, active=?, updated_at=datetime('now') WHERE id=?`,
    d.company, d.kind, d.monthly_value, d.shift, d.regime, d.schedule, d.pix, d.pix_type, d.cost_center, d.start_date, d.end_date, d.notes, d.needs_invoice, d.active, id);
  // Passou a emitir nota: todas as folhas já fechadas (pagas ou não) sem nota passam a pedir a nota; deixou de emitir: tira o alerta do que não tem nota
  if (d.needs_invoice !== (cur.needs_invoice || 0)) {
    if (d.needs_invoice) run(`UPDATE payroll_entries SET invoice_required = 1 WHERE person_id = ? AND snapshot IS NOT NULL
      AND month_id IN (SELECT id FROM payroll_months WHERE status = 'fechada') AND id NOT IN (SELECT entry_id FROM payroll_invoices)`, id);
    else run('UPDATE payroll_entries SET invoice_required = 0 WHERE person_id = ? AND id NOT IN (SELECT entry_id FROM payroll_invoices)', id);
  }
  audit(ctx.user.id, 'payroll', id, 'Cadastro da folha atualizado', { pessoa: one('SELECT name FROM users WHERE id = ?', cur.user_id)?.name }, ip);
  return getPerson(ctx, id);
}

// ---------- Cálculo ----------
// Dados da pessoa (ao vivo na folha aberta) + lançamento do mês → valores
export function compute(month, entry, person, requests = []) {
  const { bolsa, benefit } = periodsOf(month.ref);
  const start = entry.start_date || maxD(bolsa.start, person.start_date);
  const end = entry.end_date || minD(bolsa.end, person.end_date);
  const business = workingDaysList(null, bolsa.start, bolsa.end).length;
  const periodDays = start && end && end >= start ? workingDaysList(null, start, end).length : 0;
  // Faltas: as lançadas na folha + as ausências combinadas descontadas (falta descontada ou reposição não cumprida)
  const absManual = Math.max(0, Number(entry.absences) || 0);
  const absAuto = person.user_id && start && end && end >= start ? discountedAbsences(person.user_id, start, end) : [];
  const absences = absManual + absAuto.length;
  const worked = Math.max(0, periodDays - absences);
  const base = business ? r2((Number(person.monthly_value) || 0) * worked / business) : 0;
  const schedule = parseSchedule(person.schedule);
  const fare = Number(month.vt_fare) || 0, daily = Number(month.vr_daily) || 0;
  const estagio = person.kind !== 'profissional';
  // Dias úteis do mês dos benefícios dentro do contrato, sem as férias aprovadas da pessoa
  const bStart = maxD(benefit.start, person.start_date), bEnd = minD(benefit.end, person.end_date);
  const days = estagio && bStart <= bEnd ? workingDaysList(null, bStart, bEnd, person.user_id) : [];
  const perWeekday = Object.fromEntries(WEEK.map(w => [w, 0]));
  for (const d of days) { const w = dow(d); if (perWeekday[w] !== undefined) perWeekday[w]++; }
  const vtDays = WEEK.reduce((n, w) => n + (schedule[w].vt ? perWeekday[w] : 0), 0);
  const vrDays = WEEK.reduce((n, w) => n + (schedule[w].vr ? perWeekday[w] : 0), 0);
  const hasVt = WEEK.some(w => schedule[w].vt);
  const ho = Math.max(0, Number(entry.ho_days) || 0);
  const vtBase = estagio ? r2(vtDays * 2 * fare) : 0;
  const hoDiscount = estagio && hasVt ? r2(ho * 2 * fare) : 0;
  const vtAdjust = estagio ? r2(entry.vt_adjust) : 0, vrAdjust = estagio ? r2(entry.vr_adjust) : 0;
  const vt = r2(vtBase - hoDiscount + vtAdjust);
  const vrBase = estagio ? r2(vrDays * daily) : 0;
  const vr = r2(vrBase + vrAdjust);
  const reimbManual = r2(entry.reimbursement);
  const reimbRequests = r2(requests.reduce((s, r) => s + (Number(r.amount) || 0), 0));
  const reimbursement = r2(reimbManual + reimbRequests);
  return {
    start, end, business_days: business, period_days: periodDays, absences, absences_manual: absManual, absences_auto: absAuto.map(x => ({ id: x.id, kind: x.kind, off_date: x.off_date, makeup_date: x.makeup_date })), worked_days: worked, ho_days: ho,
    weight: business ? r2(worked / business) : 0,
    base, vt_days: vtDays, vr_days: vrDays, per_weekday: perWeekday, vt_base: vtBase, ho_discount: hoDiscount, vt_adjust: vtAdjust, vt,
    vr_base: vrBase, vr_adjust: vrAdjust, vr, reimbursement, reimb_manual: reimbManual, reimb_requests: reimbRequests, total: r2(base + vt + vr + reimbursement),
  };
}

const personSnapshot = p => ({
  name: p.name, job_title: p.job_title, company: p.company, company_name: COMPANIES[p.company]?.name || p.company, kind: p.kind,
  monthly_value: p.monthly_value, shift: p.shift || p.work_shift || null, regime: p.regime, pix: p.pix, pix_type: p.pix_type || null, cost_center: p.cost_center, schedule: parseSchedule(p.schedule),
});

const reqView = r => ({ id: r.id, expense_date: r.expense_date, amount: r.amount, description: r.description, files: r.files });
function entryView(month, e) {
  if (month.status === 'fechada' && e.snapshot) {
    const s = JSON.parse(e.snapshot);
    return { id: e.id, person_id: e.person_id, ...s.person, calc: s.calc, input: s.input, requests: s.requests || [], reimbursement_note: e.reimbursement_note, notes: e.notes, obligation_id: e.obligation_id,
      ...payState(month, e, s.calc?.total || 0), invoice_required: !!e.invoice_required, invoice: invoiceOf(e.id) };
  }
  const p = one(`${PERSON_SQL} WHERE p.id = ?`, e.person_id);
  const requests = entryReimbursements(e.id).map(reqView);
  return {
    id: e.id, person_id: e.person_id, user_id: p.user_id, ...personSnapshot(p), calc: compute(month, e, p, requests), requests,
    input: { start_date: e.start_date, end_date: e.end_date, absences: e.absences, ho_days: e.ho_days, vt_adjust: e.vt_adjust, vr_adjust: e.vr_adjust, reimbursement: e.reimbursement },
    reimbursement_note: e.reimbursement_note, notes: e.notes, obligation_id: e.obligation_id, needs_invoice: !!p.needs_invoice,
  };
}

function totalsOf(entries) {
  const t = { base: 0, vt: 0, vr: 0, reimbursement: 0, total: 0 };
  for (const e of entries) for (const k of Object.keys(t)) t[k] = r2(t[k] + (e.calc[k] || 0));
  return t;
}

// ---------- Folha pré-lançada no Financeiro ----------
const ITEM_SQL = `SELECT i.id, i.ref_month, i.due_date, i.amount_expected, i.estimated, i.status, o.title, o.category
  FROM finance_items i JOIN finance_obligations o ON o.id = i.obligation_id`;
// Parcelas pendentes da categoria Folha de pagamento ainda não usadas por outra folha
export function financeCandidates(exceptMonthId = 0) {
  return all(`${ITEM_SQL} WHERE i.status = 'pendente' AND o.category = 'Folha de pagamento'
    AND NOT EXISTS (SELECT 1 FROM payroll_months pm WHERE pm.finance_item_id = i.id AND pm.id <> ?)
    AND NOT EXISTS (SELECT 1 FROM payroll_entries pe WHERE pe.obligation_id = o.id)
    AND NOT EXISTS (SELECT 1 FROM field_sheets fs WHERE fs.obligation_id = o.id)
    ORDER BY i.ref_month, o.title`, exceptMonthId);
}
function readFinanceItem(v, monthId = 0) {
  if (v === undefined) return undefined;
  if (v === '' || v === null || v === 'nenhuma' || v === 0) return null;
  const id = intOrNull(v);
  if (!financeCandidates(monthId).some(c => c.id === id)) throw badRequest('Escolha uma folha pré-lançada pendente no Financeiro (categoria Folha de pagamento).');
  return id;
}

// ---------- Folha do mês ----------
function loadMonth(id) {
  const m = one('SELECT * FROM payroll_months WHERE id = ?', id);
  if (!m) throw notFound('Folha não encontrada.');
  return m;
}
const openOnly = m => { if (m.status !== 'aberta') throw badRequest('A folha está fechada. Reabra para alterar.'); };

export function listMonths(ctx) {
  requirePayroll(ctx);
  const months = all('SELECT * FROM payroll_months ORDER BY ref DESC').map(m => {
    const entries = all('SELECT * FROM payroll_entries WHERE month_id = ?', m.id).map(e => entryView(m, e));
    return { ...m, ...periodsOf(m.ref), people: entries.length, totals: totalsOf(entries) };
  });
  const cur = today().slice(0, 7);
  const last = months[0];
  return {
    months,
    suggested_ref: !months.some(m => m.ref === cur) ? cur : nextRef(months[0].ref),
    defaults: { vt_fare: last?.vt_fare ?? 5.9, vr_daily: last?.vr_daily ?? 22 },
    finance_candidates: financeCandidates(),
    people_count: one('SELECT COUNT(*) AS n FROM payroll_people WHERE active = 1').n,
  };
}
function nextRef(ym) {
  let [y, m] = ym.split('-').map(Number);
  m += 1; if (m > 12) { m = 1; y++; }
  return `${y}-${pad(m)}`;
}

function readParams(b, cur = {}) {
  const num = (v, label, fb) => {
    if (v === undefined || v === null || v === '') return fb;
    const n = Number(String(v).replace(',', '.'));
    if (!Number.isFinite(n) || n < 0) throw badRequest(`${label} inválido.`);
    return r2(n);
  };
  return {
    vt_fare: num(b.vt_fare, 'Valor da passagem (VT)', cur.vt_fare ?? 5.9),
    vr_daily: num(b.vr_daily, 'Valor diário do VR', cur.vr_daily ?? 22),
    pay_date: b.pay_date === undefined ? cur.pay_date ?? null : date(b.pay_date, 'Data do pagamento'),
    notes: b.notes === undefined ? cur.notes ?? null : str(b.notes, { max: 1000, label: 'Observações' }),
  };
}

// Inclui na folha as pessoas ativas cujo contrato cruza o período (bolsa ou benefícios)
function addMissing(m) {
  const { bolsa, benefit } = periodsOf(m.ref);
  let n = 0;
  for (const p of all('SELECT * FROM payroll_people WHERE active = 1')) {
    if (p.start_date && p.start_date > benefit.end) continue;
    if (p.end_date && p.end_date < bolsa.start) continue;
    const r = run('INSERT OR IGNORE INTO payroll_entries (month_id, person_id) VALUES (?, ?)', m.id, p.id);
    n += r.changes;
  }
  return n;
}

export function createMonth(ctx, body, ip) {
  requirePayroll(ctx);
  const ref = String(body?.ref || '');
  if (!monthOk(ref)) throw badRequest('Informe o mês da folha (mês do pagamento).');
  if (one('SELECT id FROM payroll_months WHERE ref = ?', ref)) throw badRequest('Já existe uma folha para este mês.');
  const last = one('SELECT * FROM payroll_months ORDER BY ref DESC LIMIT 1');
  const d = readParams(body || {}, last || {});
  const fin = readFinanceItem(body?.finance_item_id) ?? null;
  if (body?.finance_item_id === undefined && financeCandidates().length) throw badRequest('Selecione a folha pré-lançada no Financeiro (ou indique que não há).');
  if (!body?.pay_date) d.pay_date = fin ? one('SELECT due_date FROM finance_items WHERE id = ?', fin).due_date : `${ref}-05`;
  const id = tx(() => {
    const nid = Number(run('INSERT INTO payroll_months (ref, vt_fare, vr_daily, pay_date, notes, finance_item_id, created_by) VALUES (?,?,?,?,?,?,?)', ref, d.vt_fare, d.vr_daily, d.pay_date, d.notes || null, fin, ctx.user.id).lastInsertRowid);
    addMissing(loadMonth(nid));
    return nid;
  });
  audit(ctx.user.id, 'payroll', id, 'Folha criada', { mes: ref }, ip);
  return getMonth(ctx, id);
}

export function getMonth(ctx, id) {
  requirePayroll(ctx);
  const m = loadMonth(id);
  const entries = all(`SELECT e.* FROM payroll_entries e JOIN payroll_people p ON p.id = e.person_id JOIN users u ON u.id = p.user_id WHERE e.month_id = ? ORDER BY u.name`, m.id).map(e => entryView(m, e));
  const { bolsa, benefit } = periodsOf(m.ref);
  const inMonth = new Set(entries.map(e => e.person_id));
  return {
    ...m, bolsa, benefit,
    business_days: workingDaysList(null, bolsa.start, bolsa.end).length,
    benefit_days: workingDaysList(null, benefit.start, benefit.end).length,
    closed_by_name: m.closed_by ? one('SELECT name FROM users WHERE id = ?', m.closed_by)?.name : null,
    finance_item: m.finance_item_id ? one(`${ITEM_SQL} WHERE i.id = ?`, m.finance_item_id) : null,
    finance_candidates: m.status === 'aberta' ? financeCandidates(m.id) : [],
    pending_reimbursements: m.status === 'aberta' ? pendingReimbursements(entries.map(e => e.user_id)).map(r => ({ ...reqView(r), user_id: r.user_id, user_name: r.user_name, entry_id: entries.find(e => e.user_id === r.user_id)?.id })) : [],
    entries, totals: totalsOf(entries),
    available: m.status === 'aberta' ? all(`${PERSON_SQL} WHERE p.active = 1 ORDER BY u.name`).filter(p => !inMonth.has(p.id)).map(p => ({ id: p.id, name: p.name })) : [],
    companies: COMPANIES,
    can_finance: !!ctx.user.can_finance,
  };
}

export function updateMonth(ctx, id, body, ip) {
  requirePayroll(ctx);
  const m = loadMonth(id);
  openOnly(m);
  const d = readParams(body || {}, m);
  const fin = readFinanceItem(body?.finance_item_id, m.id);
  run(`UPDATE payroll_months SET vt_fare=?, vr_daily=?, pay_date=?, notes=?, finance_item_id=?, updated_at=datetime('now') WHERE id=?`, d.vt_fare, d.vr_daily, d.pay_date, d.notes, fin === undefined ? m.finance_item_id : fin, m.id);
  audit(ctx.user.id, 'payroll', m.id, 'Parâmetros da folha alterados', { mes: m.ref }, ip);
  return getMonth(ctx, id);
}

export function addPeopleToMonth(ctx, id, body) {
  requirePayroll(ctx);
  const m = loadMonth(id);
  openOnly(m);
  const pid = intOrNull(body?.person_id);
  if (pid) {
    if (!one('SELECT id FROM payroll_people WHERE id = ?', pid)) throw badRequest('Pessoa inválida.');
    run('INSERT OR IGNORE INTO payroll_entries (month_id, person_id) VALUES (?, ?)', m.id, pid);
  } else addMissing(m);
  return getMonth(ctx, id);
}

export function updateEntry(ctx, entryId, body, ip) {
  requirePayroll(ctx);
  const e = one('SELECT * FROM payroll_entries WHERE id = ?', entryId);
  if (!e) throw notFound('Lançamento não encontrado.');
  const m = loadMonth(e.month_id);
  openOnly(m);
  const b = body || {};
  const { bolsa } = periodsOf(m.ref);
  const start = date(b.start_date, 'Início'), end = date(b.end_date, 'Fim');
  if (start && (start < bolsa.start || start > bolsa.end)) throw badRequest('O início precisa estar dentro do mês da bolsa.');
  if (end && (end < bolsa.start || end > bolsa.end)) throw badRequest('O fim precisa estar dentro do mês da bolsa.');
  if (start && end && end < start) throw badRequest('O fim não pode ser antes do início.');
  const int = (v, label) => { const n = Number(v || 0); if (!Number.isInteger(n) || n < 0 || n > 31) throw badRequest(`${label} inválido.`); return n; };
  const money = (v, label, neg = false) => { const n = Number(String(v ?? 0).replace(',', '.') || 0); if (!Number.isFinite(n) || (!neg && n < 0)) throw badRequest(`${label} inválido.`); return r2(n); };
  run(`UPDATE payroll_entries SET start_date=?, end_date=?, absences=?, ho_days=?, vt_adjust=?, vr_adjust=?, reimbursement=?, reimbursement_note=?, notes=?, updated_at=datetime('now') WHERE id=?`,
    start, end, int(b.absences, 'Faltas'), int(b.ho_days, 'Dias em home office'), money(b.vt_adjust, 'VT diferença', true), money(b.vr_adjust, 'VR diferença', true),
    money(b.reimbursement, 'Reembolso'), str(b.reimbursement_note, { max: 300, label: 'Descrição do reembolso' }), str(b.notes, { max: 1000, label: 'Observação' }), e.id);
  audit(ctx.user.id, 'payroll', m.id, 'Lançamento da folha alterado', { mes: m.ref, pessoa: one('SELECT u.name FROM payroll_people p JOIN users u ON u.id = p.user_id WHERE p.id = ?', e.person_id)?.name }, ip);
  return getMonth(ctx, m.id);
}

export function removeEntry(ctx, entryId) {
  requirePayroll(ctx);
  const e = one('SELECT * FROM payroll_entries WHERE id = ?', entryId);
  if (!e) throw notFound('Lançamento não encontrado.');
  const m = loadMonth(e.month_id);
  openOnly(m);
  releaseByEntries([e.id]);
  run('DELETE FROM payroll_entries WHERE id = ?', e.id);
  return getMonth(ctx, m.id);
}

const refLabel = ref => `${ref.slice(5, 7)}/${ref.slice(0, 4)}`;
const brl = v => (Number(v) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

// Fechar: congela os valores e gera um pagamento por pessoa no Financeiro
export function closeMonth(ctx, id, ip) {
  requirePayroll(ctx);
  const m = loadMonth(id);
  openOnly(m);
  const rows = all('SELECT * FROM payroll_entries WHERE month_id = ?', m.id);
  if (!rows.length) throw badRequest('A folha não tem pessoas.');
  const dueDay = Number((m.pay_date || `${m.ref}-05`).slice(8, 10)) || 5;
  const linked = m.finance_item_id ? one('SELECT * FROM finance_items WHERE id = ?', m.finance_item_id) : null;
  if (m.finance_item_id && (!linked || linked.status !== 'pendente')) throw badRequest('A folha pré-lançada no Financeiro não está mais pendente. Escolha outra ou retire o vínculo.');
  let generated = 0;
  tx(() => {
    if (linked) {
      const calcs = rows.map(e => { const p = one(`${PERSON_SQL} WHERE p.id = ?`, e.person_id); const requests = entryReimbursements(e.id).map(reqView); return { e, p, requests, calc: compute(m, e, p, requests) }; });
      for (const { e, p, calc, requests } of calcs) {
        const snap = { person: personSnapshot(p), calc, requests, input: { start_date: e.start_date, end_date: e.end_date, absences: e.absences, ho_days: e.ho_days, vt_adjust: e.vt_adjust, vr_adjust: e.vr_adjust, reimbursement: e.reimbursement } };
        run(`UPDATE payroll_entries SET snapshot = ?, obligation_id = NULL, invoice_required = ?, updated_at = datetime('now') WHERE id = ?`, JSON.stringify(snap), p.needs_invoice ? 1 : 0, e.id);
      }
      const total = r2(calcs.reduce((s, x) => s + x.calc.total, 0));
      const detail = ['Folha ' + refLabel(m.ref) + ' (valores por pessoa):', ...calcs.map(({ p, calc }) => `· ${p.name}: ${brl(calc.total)}${p.pix ? ` — PIX ${p.pix}` : ''}`)].join('\n');
      run('UPDATE payroll_months SET finance_estimate = ? WHERE id = ?', linked.amount_expected, m.id);
      setItemAmountInternal(linked.id, total, ctx.user.id, { estimated: 0, history: `Valor corrigido pela Folha ${refLabel(m.ref)}`, extra: detail });
      run(`UPDATE payroll_months SET status = 'fechada', closed_at = ?, closed_by = ?, updated_at = datetime('now') WHERE id = ?`, new Date().toISOString(), ctx.user.id, m.id);
      return;
    }
    for (const e of rows) {
      const p = one(`${PERSON_SQL} WHERE p.id = ?`, e.person_id);
      const requests = entryReimbursements(e.id).map(reqView);
      const calc = compute(m, e, p, requests);
      const snap = { person: personSnapshot(p), calc, requests, input: { start_date: e.start_date, end_date: e.end_date, absences: e.absences, ho_days: e.ho_days, vt_adjust: e.vt_adjust, vr_adjust: e.vr_adjust, reimbursement: e.reimbursement } };
      let obligation = null;
      if (calc.total > 0) {
        obligation = createObligationInternal(ctx.user.id, {
          title: `Folha ${refLabel(m.ref)} — ${p.name}`, category: 'Folha de pagamento', payee: p.name, amount: calc.total, due_day: dueDay, month: m.ref, assignee_id: ctx.user.id,
          notes: [`Valor proporcional: ${brl(calc.base)} · VT: ${brl(calc.vt)} · VR: ${brl(calc.vr)} · Reembolso: ${brl(calc.reimbursement)}`, p.pix ? `PIX: ${p.pix}` : '', p.cost_center ? `Centro de custo: ${p.cost_center}` : ''].filter(Boolean).join('\n'),
        });
        generated++;
      }
      run(`UPDATE payroll_entries SET snapshot = ?, obligation_id = ?, invoice_required = ?, updated_at = datetime('now') WHERE id = ?`, JSON.stringify(snap), obligation, p.needs_invoice ? 1 : 0, e.id);
    }
    run(`UPDATE payroll_months SET status = 'fechada', closed_at = ?, closed_by = ?, updated_at = datetime('now') WHERE id = ?`, new Date().toISOString(), ctx.user.id, m.id);
  });
  audit(ctx.user.id, 'payroll', m.id, 'Folha fechada', linked ? { mes: m.ref, folha_pre_lancada: linked.id } : { mes: m.ref, pagamentos_gerados: generated }, ip);
  return { ...getMonth(ctx, m.id), generated, corrected: !!linked };
}

// Reabrir: só se nenhum pagamento foi registrado; remove os pagamentos pendentes gerados
export function reopenMonth(ctx, id, ip) {
  requirePayroll(ctx);
  const m = loadMonth(id);
  if (m.status !== 'fechada') throw badRequest('A folha já está aberta.');
  const rows = all('SELECT * FROM payroll_entries WHERE month_id = ?', m.id);
  if (rows.some(e => e.paid_at) || one('SELECT 1 FROM payroll_payments p JOIN payroll_entries e ON e.id = p.entry_id WHERE e.month_id = ? LIMIT 1', m.id))
    throw badRequest('Há pagamentos registrados nesta folha. Desfaça os pagamentos antes de reabrir.');
  if (rows.some(e => e.obligation_id && obligationPaid(e.obligation_id))) throw badRequest('Há pagamento registrado no Financeiro para esta folha. Desfaça o pagamento antes de reabrir.');
  if (one('SELECT 1 FROM payroll_invoices i JOIN payroll_entries e ON e.id = i.entry_id WHERE e.month_id = ? LIMIT 1', m.id)) throw badRequest('Há nota fiscal informada nesta folha (valor do mês). Exclua a nota antes de reabrir.');
  const linked = m.finance_item_id ? one('SELECT * FROM finance_items WHERE id = ?', m.finance_item_id) : null;
  if (linked?.status === 'paga') throw badRequest('A folha pré-lançada já foi paga no Financeiro. Desfaça o pagamento antes de reabrir.');
  tx(() => {
    if (linked && m.finance_estimate != null) setItemAmountInternal(linked.id, m.finance_estimate, ctx.user.id, { estimated: 1, history: `Folha ${refLabel(m.ref)} reaberta: volta ao valor estimado` });
    for (const e of rows) if (e.obligation_id) removeObligationInternal(e.obligation_id, ctx.user.id, `Folha ${refLabel(m.ref)} reaberta para correção`);
    run(`UPDATE payroll_entries SET snapshot = NULL, obligation_id = NULL, invoice_required = 0, updated_at = datetime('now') WHERE month_id = ?`, m.id);
    run(`UPDATE payroll_months SET status = 'aberta', closed_at = NULL, closed_by = NULL, updated_at = datetime('now') WHERE id = ?`, m.id);
  });
  audit(ctx.user.id, 'payroll', m.id, 'Folha reaberta', { mes: m.ref }, ip);
  return getMonth(ctx, m.id);
}

export function deleteMonth(ctx, id, ip) {
  requirePayroll(ctx);
  const m = loadMonth(id);
  openOnly(m);
  releaseByEntries(all('SELECT id FROM payroll_entries WHERE month_id = ?', m.id).map(r => r.id));
  run('DELETE FROM payroll_months WHERE id = ?', m.id);
  audit(ctx.user.id, 'payroll', m.id, 'Folha excluída', { mes: m.ref }, ip);
  return { ok: true };
}

// ---------- Pagamentos por pessoa (folha fechada): valor, data, observação e comprovante ----------
// Como na Folha de Campo. Pessoa paga = soma dos pagamentos cobre o total dela. O Financeiro acompanha:
//  · um pagamento por pessoa: a parcela da pessoa é baixada quando ela fica paga (e volta a pendente ao desfazer);
//  · folha pré-lançada (um valor só): baixada quando todos ficam pagos.
const PAY_EPS = 0.005;
const itemOfObligation = ob => (ob ? one('SELECT id, status, paid_date FROM finance_items WHERE obligation_id = ? ORDER BY id LIMIT 1', ob) : null);
const linkedItem = m => (m.finance_item_id ? one('SELECT id, status, paid_date FROM finance_items WHERE id = ?', m.finance_item_id) : null);
function entryPayments(entryId) {
  const rows = all(`SELECT p.amount, p.paid_date, p.batch_id, b.notes FROM payroll_payments p JOIN payroll_pay_batches b ON b.id = p.batch_id WHERE p.entry_id = ? ORDER BY p.paid_date, p.id`, entryId);
  return rows.map(r => ({ batch_id: r.batch_id, amount: r.amount, paid_date: r.paid_date, notes: r.notes,
    files: all('SELECT id, mime, original_name FROM payroll_pay_files WHERE batch_id = ? ORDER BY id', r.batch_id) }));
}
// Situação do pagamento da pessoa: registrado aqui, ou pago direto no Financeiro
function payState(month, e, total) {
  if (month.status !== 'fechada') return {};
  const payments = entryPayments(e.id);
  const sum = r2(payments.reduce((a, p) => a + p.amount, 0));
  const fin = e.obligation_id ? itemOfObligation(e.obligation_id) : linkedItem(month);
  const finPaid = fin?.status === 'paga';
  const paidAt = e.paid_at || (finPaid && total > PAY_EPS ? fin.paid_date || '' : null);
  return { paid_at: paidAt, paid_amount: paidAt !== null && !payments.length ? total : sum, payments, fin_paid: finPaid };
}
function syncFinance(m, userId, changed) {
  const rows = all('SELECT * FROM payroll_entries WHERE month_id = ?', m.id);
  const total = e => (e.snapshot ? JSON.parse(e.snapshot).calc?.total || 0 : 0);
  const linked = linkedItem(m);
  if (linked) {
    const due = rows.filter(e => total(e) > PAY_EPS);
    const allPaid = due.length && due.every(e => e.paid_at);
    if (allPaid && linked.status !== 'paga') payItemInternal(linked.id, userId, due.map(e => e.paid_at).sort().pop(), 'todos marcados como pagos na Folha (Administrativa)');
    if (!allPaid && linked.status === 'paga') unpayItemInternal(linked.id, userId, 'Pagamento desfeito na Folha (Administrativa)');
    return;
  }
  // Só as pessoas alteradas agora: parcelas pagas direto no Financeiro continuam como estão
  for (const e of rows.filter(x => changed.has(x.id))) {
    const it = itemOfObligation(e.obligation_id);
    if (!it) continue;
    if (e.paid_at && it.status !== 'paga') payItemInternal(it.id, userId, e.paid_at, 'marcado como pago na Folha (Administrativa)');
    if (!e.paid_at && it.status === 'paga') unpayItemInternal(it.id, userId, 'Pagamento desfeito na Folha (Administrativa)');
  }
}
export function markPaid(ctx, monthId, body, ip) {
  requirePayroll(ctx);
  const m = loadMonth(monthId);
  if (m.status !== 'fechada') throw badRequest('Feche a folha antes de marcar pagamentos (os valores ainda podem mudar).');
  const b = body || {};
  const ids = [...new Set((Array.isArray(b.entries) ? b.entries : []).map(Number))];
  if (!ids.length) throw badRequest('Escolha quem foi pago.');
  const paid = b.paid !== false;
  const pd = paid ? date(b.paid_date, 'Data do pagamento') || today() : null;
  if (pd && pd > today()) throw badRequest('A data do pagamento não pode ser no futuro.');
  const files = paid && Array.isArray(b.files) ? b.files.slice(0, 10) : [];
  let partial = 0, total = 0;
  const names = [];
  tx(() => {
    let batch = null;
    if (paid) {
      batch = Number(run('INSERT INTO payroll_pay_batches (month_id, paid_date, total, notes, created_by) VALUES (?,?,?,?,?)', m.id, pd, 0, str(b.notes, { max: 500, label: 'Observação do pagamento' }), ctx.user.id).lastInsertRowid);
      for (const f of files) {
        const saved = saveImageFromDataUrl(f?.data);
        run('INSERT INTO payroll_pay_files (batch_id, stored_name, mime, size, original_name, uploaded_by) VALUES (?,?,?,?,?,?)', batch, saved.stored_name, saved.mime, saved.size, cleanFileName(f.name), ctx.user.id);
      }
    }
    const removed = new Set();
    for (const id of ids) {
      const e = one('SELECT * FROM payroll_entries WHERE id = ? AND month_id = ?', id, m.id);
      if (!e) throw notFound('Pessoa não encontrada nesta folha.');
      const v = entryView(m, e);
      names.push(v.name);
      if (!paid) {
        const fin = e.obligation_id ? itemOfObligation(e.obligation_id) : linkedItem(m);
        if (!e.paid_at && fin?.status === 'paga' && !e.obligation_id) {
          // Folha pré-lançada paga direto no Financeiro: desfazer um vale para a folha toda (os demais ficam marcados como pagos)
          run('UPDATE payroll_entries SET paid_at = ?, paid_by = ? WHERE month_id = ? AND paid_at IS NULL AND id <> ?', fin.paid_date || today(), ctx.user.id, m.id, e.id);
        }
        for (const r of all('SELECT DISTINCT batch_id FROM payroll_payments WHERE entry_id = ?', e.id)) removed.add(r.batch_id);
        run('DELETE FROM payroll_payments WHERE entry_id = ?', e.id);
        run('UPDATE payroll_entries SET paid_at = NULL, paid_by = NULL WHERE id = ?', e.id);
        if (e.obligation_id && fin?.status === 'paga') unpayItemInternal(fin.id, ctx.user.id, 'Pagamento desfeito na Folha (Administrativa)');
      } else {
        const due = r2(Math.max(0, v.calc.total) - (v.paid_amount || 0));
        if (due <= PAY_EPS && v.paid_at !== null && v.paid_at !== undefined) throw badRequest(`${v.name} já está pago(a) nesta folha.`);
        const amount = ids.length === 1 && b.amount !== undefined && b.amount !== '' ? Number(String(b.amount).replace(',', '.')) : due;
        if (!Number.isFinite(amount) || !(amount > 0) || amount > 1e9) throw badRequest('Informe o valor pago.');
        run('INSERT INTO payroll_payments (batch_id, entry_id, amount, paid_date, created_by) VALUES (?,?,?,?,?)', batch, e.id, r2(amount), pd, ctx.user.id);
        total = r2(total + amount);
        if (amount + PAY_EPS >= due) run('UPDATE payroll_entries SET paid_at = ?, paid_by = ? WHERE id = ?', pd, ctx.user.id, e.id);
        else partial++;
      }
    }
    if (batch) run('UPDATE payroll_pay_batches SET total = ? WHERE id = ?', total, batch);
    for (const id of removed) {
      if (one('SELECT 1 FROM payroll_payments WHERE batch_id = ?', id)) continue;
      for (const f of all('SELECT stored_name FROM payroll_pay_files WHERE batch_id = ?', id)) deleteStored(f.stored_name);
      run('DELETE FROM payroll_pay_batches WHERE id = ?', id);
    }
    syncFinance(m, ctx.user.id, new Set(ids));
  });
  audit(ctx.user.id, 'payroll', m.id, paid ? (partial ? 'Pagamento parcial registrado (Folha)' : 'Pagamento marcado (Folha)') : 'Pagamento desfeito (Folha)',
    { mes: m.ref, pessoas: names, data: pd || undefined, valor: paid ? total : undefined, comprovantes: files.length || undefined }, ip);
  return { ...getMonth(ctx, m.id), partial, paid_total: total };
}
export function payFileForUser(ctx, fileId) {
  const f = one('SELECT * FROM payroll_pay_files WHERE id = ?', fileId);
  const me = canPayroll(ctx.user) ? null : myPerson(ctx);
  if (f && me && soleBatch(f.batch_id, me.id)) return f; // comprovante só dela
  requirePayroll(ctx);
  if (!f) throw notFound('Arquivo não encontrado.');
  return f;
}

// ---------- Meus comprovantes (Meu painel): só os pagamentos da própria pessoa ----------
const myPerson = ctx => one('SELECT id FROM payroll_people WHERE user_id = ?', ctx.user.id);
// Lote só desta pessoa? Comprovante de pagamento feito para várias pessoas mostraria os valores das outras: não é exibido
const soleBatch = (batchId, personId) => !!one('SELECT 1 FROM payroll_payments p JOIN payroll_entries e ON e.id = p.entry_id WHERE p.batch_id = ? AND e.person_id = ? LIMIT 1', batchId, personId)
  && !one('SELECT 1 FROM payroll_payments p JOIN payroll_entries e ON e.id = p.entry_id WHERE p.batch_id = ? AND e.person_id <> ? LIMIT 1', batchId, personId);
const ownPayments = (v, personId) => (v.payments || []).map(p => {
  const own = soleBatch(p.batch_id, personId);
  return { amount: p.amount, paid_date: p.paid_date, notes: own ? p.notes : null, files: own ? p.files : [], shared: !own };
});
const wasPaid = v => (v.paid_at !== null && v.paid_at !== undefined) || (v.payments || []).length > 0;

export function myPayrollReceipts(ctx) {
  const me = myPerson(ctx);
  if (!me) return [];
  return all(`SELECT e.* FROM payroll_entries e JOIN payroll_months m ON m.id = e.month_id WHERE e.person_id = ? AND m.status = 'fechada' ORDER BY m.ref DESC`, me.id).map(e => {
    const m = loadMonth(e.month_id);
    const v = entryView(m, e);
    if (!wasPaid(v)) return null;
    const pays = ownPayments(v, me.id);
    return {
      key: `folha-${m.id}`, kind: 'folha', month_id: m.id, entry_id: e.id, ref: m.ref,
      // Assinatura do funcionário no demonstrativo (alerta de pendência no Meu painel)
      signed: !!one("SELECT 1 FROM document_signatures WHERE doc_type = 'folha' AND doc_key = ? AND slot = 'funcionario' AND removed_at IS NULL", `${m.id}:${e.id}`), company_name: COMPANIES[v.company]?.name || null,
      date: v.paid_at || pays.map(p => p.paid_date).sort().pop() || null, amount: v.paid_amount, total: v.calc?.total ?? null, complete: v.paid_at !== null && v.paid_at !== undefined,
      files: pays.flatMap(p => p.files.map(f => ({ ...f, url: `/api/payroll-pay-files/${f.id}` }))),
      shared: pays.some(p => p.shared), by_finance: !pays.length,
    };
  }).filter(Boolean);
}

// Recibo da própria pessoa: a folha (fechada) só com o lançamento dela
export function myPayrollMonth(ctx, id) {
  const me = myPerson(ctx);
  const e = me && one(`SELECT e.* FROM payroll_entries e JOIN payroll_months m ON m.id = e.month_id WHERE e.month_id = ? AND e.person_id = ? AND m.status = 'fechada'`, id, me.id);
  if (!e) throw notFound('Recibo não encontrado.');
  const m = loadMonth(id);
  const v = entryView(m, e);
  if (!wasPaid(v)) throw notFound('Recibo não encontrado.');
  const { obligation_id: _o, ...own } = v;
  const { bolsa, benefit } = periodsOf(m.ref);
  return { id: m.id, ref: m.ref, status: m.status, pay_date: m.pay_date, vt_fare: m.vt_fare, vr_daily: m.vr_daily, bolsa, benefit, companies: COMPANIES,
    entries: [{ ...own, payments: ownPayments(v, me.id) }] };
}

// ---------- Nota fiscal de quem emite nota (Meu painel avisa até a pessoa informar a nota do mês) ----------
function invoiceOf(entryId) {
  const i = one('SELECT id, number, issue_date, mime, original_name, created_at, stored_name FROM payroll_invoices WHERE entry_id = ?', entryId);
  if (!i) return null;
  const { stored_name: st, ...rest } = i;
  return { ...rest, file_url: st ? `/api/payroll-invoices/${i.id}/file` : null };
}
// Pendentes da própria pessoa: folha fechada, nota pedida e ainda não informada
export function myPendingInvoices(ctx) {
  const me = myPerson(ctx);
  if (!me) return [];
  return all(`SELECT e.*, m.ref FROM payroll_entries e JOIN payroll_months m ON m.id = e.month_id
    WHERE e.person_id = ? AND m.status = 'fechada' AND e.invoice_required = 1 AND e.id NOT IN (SELECT entry_id FROM payroll_invoices) ORDER BY m.ref`, me.id).map(e => {
    const snap = e.snapshot ? JSON.parse(e.snapshot) : null;
    return { entry_id: e.id, month_id: e.month_id, ref: e.ref, amount: snap?.calc?.total ?? null, company_name: COMPANIES[snap?.person?.company]?.name || null };
  });
}
// Informar a nota: a própria pessoa (do lançamento dela) ou quem tem a Folha. Informar de novo substitui a anterior.
export function saveInvoice(ctx, entryId, body, ip) {
  const e = one(`SELECT e.*, m.ref, m.status, p.user_id FROM payroll_entries e JOIN payroll_months m ON m.id = e.month_id JOIN payroll_people p ON p.id = e.person_id WHERE e.id = ?`, entryId);
  const own = e && e.user_id === ctx.user.id;
  if (!e || (!own && !canPayroll(ctx.user))) throw notFound('Lançamento não encontrado.');
  if (e.status !== 'fechada') throw badRequest('A nota é informada depois que a folha do mês é fechada.');
  const b = body || {};
  const number = str(b.number, { max: 40, required: true, label: 'Número da nota' });
  const issue = date(b.issue_date, 'Data de emissão');
  if (!issue) throw badRequest('Informe a data de emissão da nota.');
  if (issue > today()) throw badRequest('A data de emissão não pode ser futura.');
  const saved = b.file?.data ? saveImageFromDataUrl(b.file.data) : null;
  const old = one('SELECT * FROM payroll_invoices WHERE entry_id = ?', e.id);
  tx(() => {
    if (old) {
      run('DELETE FROM payroll_invoices WHERE id = ?', old.id);
    }
    run('INSERT INTO payroll_invoices (entry_id, number, issue_date, stored_name, mime, size, original_name, created_by) VALUES (?,?,?,?,?,?,?,?)', e.id, number, issue,
      saved?.stored_name || (old && !saved ? old.stored_name : null), saved?.mime || (old && !saved ? old.mime : null), saved?.size || (old && !saved ? old.size : null),
      saved ? cleanFileName(b.file.name) : old && !saved ? old.original_name : null, ctx.user.id);
  });
  if (old?.stored_name && saved) deleteStored(old.stored_name);
  audit(ctx.user.id, 'payroll', e.month_id, old ? 'Nota fiscal da folha substituída' : 'Nota fiscal da folha informada',
    { mes: e.ref, pessoa: one('SELECT name FROM users WHERE id = ?', e.user_id)?.name, nota: number, emissao: issue, arquivo: saved ? 'sim' : undefined }, ip);
  return { ok: true, invoice: invoiceOf(e.id) };
}
export function deleteInvoice(ctx, entryId, ip) {
  requirePayroll(ctx);
  const i = one('SELECT i.*, e.month_id, m.ref, p.user_id FROM payroll_invoices i JOIN payroll_entries e ON e.id = i.entry_id JOIN payroll_months m ON m.id = e.month_id JOIN payroll_people p ON p.id = e.person_id WHERE i.entry_id = ?', entryId);
  if (!i) throw notFound('Nota não encontrada.');
  run('DELETE FROM payroll_invoices WHERE id = ?', i.id);
  if (i.stored_name) deleteStored(i.stored_name);
  audit(ctx.user.id, 'payroll', i.month_id, 'Nota fiscal da folha excluída', { mes: i.ref, pessoa: one('SELECT name FROM users WHERE id = ?', i.user_id)?.name, nota: i.number }, ip);
  return { ok: true };
}
export function invoiceFile(ctx, id) {
  const i = one('SELECT i.*, p.user_id FROM payroll_invoices i JOIN payroll_entries e ON e.id = i.entry_id JOIN payroll_people p ON p.id = e.person_id WHERE i.id = ?', id);
  if (!i || !i.stored_name || (i.user_id !== ctx.user.id && !canPayroll(ctx.user))) throw notFound('Arquivo não encontrado.');
  return { stored_name: i.stored_name, mime: i.mime, original_name: i.original_name };
}

// ---------- Resumo da Folha: análises dos últimos meses e pendências (de quem cuida da folha e das pessoas) ----------
const SUMMARY_MONTHS = 12;
const signedReceipt = (monthId, entryId) => !!one("SELECT 1 FROM document_signatures WHERE doc_type = 'folha' AND doc_key = ? AND slot = 'funcionario' AND removed_at IS NULL", `${monthId}:${entryId}`);
export function payrollSummary(ctx) {
  requirePayroll(ctx);
  const months = all('SELECT * FROM payroll_months ORDER BY ref DESC LIMIT ?', SUMMARY_MONTHS).reverse();
  const cur = today().slice(0, 7);
  const series = [], perPerson = new Map(), unpaid = [], people = new Map();
  const personOf = (e, v) => {
    if (!people.has(e.person_id)) people.set(e.person_id, { person_id: e.person_id, user_id: v.user_id ?? null, name: v.name, items: [] });
    return people.get(e.person_id);
  };
  for (const m of months) {
    const rows = all('SELECT * FROM payroll_entries WHERE month_id = ?', m.id);
    const entries = rows.map(e => ({ e, v: entryView(m, e) }));
    const t = totalsOf(entries.map(x => x.v));
    series.push({ id: m.id, ref: m.ref, status: m.status, people: entries.length, ...t });
    for (const { e, v } of entries) {
      const total = v.calc?.total || 0;
      if (!perPerson.has(e.person_id)) perPerson.set(e.person_id, { person_id: e.person_id, name: v.name, values: {} });
      perPerson.get(e.person_id).values[m.ref] = total;
      if (m.status !== 'fechada') continue;
      if (total > PAY_EPS && (v.paid_at === null || v.paid_at === undefined)) {
        unpaid.push({ month_id: m.id, ref: m.ref, name: v.name, due: r2(total - (v.paid_amount || 0)) });
      }
      if (v.invoice_required && !v.invoice) personOf(e, v).items.push({ kind: 'nf', month_id: m.id, ref: m.ref, label: `Nota fiscal da folha ${m.ref.slice(5)}/${m.ref.slice(0, 4)}` });
      if (wasPaid(v) && !signedReceipt(m.id, e.id)) personOf(e, v).items.push({ kind: 'assinatura', month_id: m.id, ref: m.ref, label: `Assinar o recibo da folha ${m.ref.slice(5)}/${m.ref.slice(0, 4)}` });
    }
  }
  // Quem tem a pessoa da folha ligada ao usuário (para separar o que é "seu")
  const uidOf = new Map(all('SELECT id, user_id FROM payroll_people').map(p => [p.id, p.user_id]));
  for (const p of people.values()) p.user_id = uidOf.get(p.person_id) ?? null;

  // Pendências de quem cuida da folha
  const mine = [];
  const open = all("SELECT id, ref FROM payroll_months WHERE status = 'aberta' ORDER BY ref");
  for (const m of open) mine.push({ kind: 'fechar', href: `#/folha/${m.id}`, label: `Fechar a folha ${m.ref.slice(5)}/${m.ref.slice(0, 4)}`, detail: 'os valores só ficam definitivos e vão ao Financeiro depois de fechar' });
  if (!one('SELECT 1 FROM payroll_months WHERE ref = ?', cur) && one('SELECT 1 FROM payroll_people WHERE active = 1')) mine.push({ kind: 'criar', href: null, label: `Criar a folha ${cur.slice(5)}/${cur.slice(0, 4)}`, detail: 'a folha do mês atual ainda não foi criada' });
  const byMonth = new Map();
  for (const u of unpaid) {
    if (!byMonth.has(u.month_id)) byMonth.set(u.month_id, { ref: u.ref, n: 0, due: 0 });
    const b = byMonth.get(u.month_id); b.n++; b.due = r2(b.due + u.due);
  }
  for (const [id, b] of byMonth) mine.push({ kind: 'pagar', href: `#/folha/${id}`, label: `Pagar a folha ${b.ref.slice(5)}/${b.ref.slice(0, 4)}`, detail: `${b.n} ${b.n === 1 ? 'pessoa a pagar' : 'pessoas a pagar'}`, amount: b.due });
  const reimb = pendingReimbursements();
  if (reimb.length) mine.push({ kind: 'reembolso', href: null, label: `${reimb.length} ${reimb.length === 1 ? 'reembolso aguardando' : 'reembolsos aguardando'} a folha`, detail: 'puxe para a folha do mês ou recuse (quadro abaixo)', amount: r2(reimb.reduce((s, r) => s + r.amount, 0)) });
  const incomplete = all(`${PERSON_SQL} WHERE p.active = 1 ORDER BY u.name`).filter(p => !p.pix || !(p.monthly_value > 0));
  for (const p of incomplete) mine.push({ kind: 'cadastro', href: `#/folha/pessoas/${p.id}`, label: `Completar o cadastro de ${p.name}`, detail: [!p.pix ? 'sem PIX' : '', !(p.monthly_value > 0) ? 'sem valor mensal' : ''].filter(Boolean).join(' · ') });

  // Análises: última folha x anterior, custo médio por pessoa, total dos meses, e cada pessoa ao longo dos meses
  const last = series[series.length - 1] || null, prev = series[series.length - 2] || null;
  const refs = series.map(s => s.ref);
  const personRows = [...perPerson.values()].map(p => {
    const vals = refs.map(r => p.values[r]).filter(v => v !== undefined);
    return { person_id: p.person_id, name: p.name, values: refs.map(r => p.values[r] ?? null), avg: vals.length ? r2(vals.reduce((a, b) => a + b, 0) / vals.length) : 0, months: vals.length };
  }).sort((a, b) => (b.values[b.values.length - 1] ?? -1) - (a.values[a.values.length - 1] ?? -1) || a.name.localeCompare(b.name, 'pt-BR'));
  return {
    series,
    last, prev,
    change_pct: last && prev && prev.total ? r2(((last.total - prev.total) / prev.total) * 100) : null,
    avg_per_person: last && last.people ? r2(last.total / last.people) : null,
    period_total: r2(series.reduce((s, x) => s + x.total, 0)),
    active_people: one('SELECT COUNT(*) AS n FROM payroll_people WHERE active = 1').n,
    people: personRows,
    pending: {
      mine,
      own: (people.get([...uidOf].find(([, u]) => u === ctx.user.id)?.[0])?.items) || [],
      team: [...people.values()].filter(p => p.items.length && p.user_id !== ctx.user.id).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')),
    },
  };
}
