// Almoxarifado e Ferramentaria (Gestão de Obras).
// Locais: 0 = SEDE; > 0 = obra (cadastro de projetos). Todo saldo vem do razão (stock_ledger), o mesmo usado
// no Resumo e nas telas de detalhe: disponível no local, em trânsito (remessa) e consumido pela obra.
// Ferramentas: individuais (patrimônio próprio) ou por quantidade (retornáveis), com empréstimo, devolução e manutenção.
import { all, one, run, tx } from '../db.js';
import { badRequest, forbidden, notFound, str, date, intOrNull } from '../lib/http.js';
import { hasSection, canAccessProject } from '../lib/permissions.js';
import { audit } from './audit.js';
import { today } from './metrics.js';
import { saveImageFromDataUrl, deleteStored } from './files.js';

export const SEDE = 0;
const EPS = 1e-9;
const ACTIVE = `('planejamento','em_andamento','pausado')`;
export const UNITS = ['un', 'saco', 'm', 'm²', 'm³', 'kg', 'l', 'barra', 'rolo', 'caixa', 'pç', 'lata', 'galão', 'par', 'jogo', 'tubo', 'milheiro'];
const OP_LABEL = { entrada: 'Entrada', remessa: 'Transferência', recebimento: 'Recebimento', consumo: 'Saída para consumo', sobra: 'Devolução de sobra', estorno: 'Estorno' };
const EV_LABEL = { cadastro: 'Cadastro', chegada: 'Chegada na SEDE', emprestimo: 'Empréstimo', devolucao: 'Devolução', avaria: 'Devolução com avaria', liberacao: 'Liberada da manutenção', transferencia: 'Transferida para a SEDE', foto: 'Foto trocada', edicao: 'Cadastro alterado' };

export const canStock = user => hasSection(user, 'almoxarifado');
function requireStock(ctx) { if (!canStock(ctx.user)) throw forbidden('A seção Almoxarifado e Ferramentaria não está liberada para o seu usuário.'); }

const r3 = n => Math.round(n * 1000) / 1000;
// Valor em R$: aceita 1.234,56 / 1234.56. Obrigatório (maior que zero) no cadastro de material e de ferramenta.
export function moneyOf(v, label = 'Valor', { required = false } = {}) {
  if (v === null || v === undefined || String(v).trim() === '') {
    if (required) throw badRequest(`Informe o ${label.toLowerCase()} (R$).`);
    return null;
  }
  let n = v;
  if (typeof v !== 'number') {
    const s = String(v).trim().replace(/^R\$\s*/i, '').replace(/\s/g, '');
    n = Number(/,/.test(s) ? s.replace(/\./g, '').replace(',', '.') : s);
  }
  if (!Number.isFinite(n) || n <= 0 || n > 1e9) throw badRequest(`${label}: informe um valor em reais maior que zero.`);
  return Math.round(n * 100) / 100;
}
const fmtQ = n => String(r3(n)).replace('.', ',');
const fmtD = d => (d ? d.split('-').reverse().join('/') : '—');

// ---------- Locais ----------
const projectOk = (ctx, id) => canAccessProject(ctx.user, id, ctx.projects);
function locations(ctx) {
  // Obras ativas e as que ainda têm saldo ou ferramenta emprestada (não somem ao concluir)
  const rows = all(`SELECT id, code, name, status FROM projects p WHERE kind = 'obra' AND (status IN ${ACTIVE}
      OR EXISTS (SELECT 1 FROM stock_ledger l WHERE l.loc = p.id) OR EXISTS (SELECT 1 FROM tool_loans t WHERE t.project_id = p.id AND t.closed_at IS NULL))
    ORDER BY code`).filter(p => projectOk(ctx, p.id));
  // used: a obra já teve algum registro do módulo (Resumo e filtros mostram só essas; os lançamentos listam todas as ativas)
  const used = new Set(all(`SELECT loc AS id FROM stock_ledger UNION SELECT from_loc FROM stock_ops UNION SELECT to_loc FROM stock_ops
    UNION SELECT consumer_project_id FROM stock_ops UNION SELECT project_id FROM tool_loans UNION SELECT owner_loc FROM tools
    UNION SELECT project_id FROM tool_events`).map(r => r.id).filter(id => id !== null && id !== undefined));
  return [{ id: SEDE, code: 'SEDE', name: 'SEDE', status: 'em_andamento', sede: true, used: true }, ...rows.map(p => ({ ...p, active: /planejamento|em_andamento|pausado/.test(p.status), used: used.has(p.id) }))];
}
function locName(loc) {
  if (loc === null || loc === undefined) return null;
  if (Number(loc) === SEDE) return 'SEDE';
  const p = one('SELECT code, name FROM projects WHERE id = ?', loc);
  return p ? `${p.code} · ${p.name}` : `Obra ${loc}`;
}
function requireLoc(ctx, loc, label = 'Local', { activeOnly = false } = {}) {
  const v = loc === 'sede' || loc === '0' || loc === 0 ? SEDE : intOrNull(loc);
  if (v === null || v === undefined) throw badRequest(`Escolha o ${label.toLowerCase()}.`);
  if (v === SEDE) return SEDE;
  const p = one(`SELECT id, kind, status FROM projects WHERE id = ?`, v);
  if (!p || p.kind !== 'obra') throw badRequest(`${label}: obra não encontrada.`);
  if (!projectOk(ctx, v)) throw forbidden('Esta obra não está liberada para o seu usuário.');
  if (activeOnly && !/planejamento|em_andamento|pausado/.test(p.status)) throw badRequest(`${label}: a obra não está ativa.`);
  return v;
}
const locVisible = (ctx, loc) => loc === null || loc === undefined || Number(loc) === SEDE || projectOk(ctx, Number(loc));

// ---------- Pessoas (Cadastro da Equipe e profissionais da Folha de Campo) ----------
export function people() {
  return [
    ...all(`SELECT id, name, job_title FROM users WHERE active = 1 ORDER BY name`).map(u => ({ key: `u:${u.id}`, name: u.name, sub: u.job_title || 'Equipe' })),
    ...all(`SELECT id, name, role FROM field_workers WHERE active = 1 ORDER BY name`).map(w => ({ key: `w:${w.id}`, name: w.name, sub: w.role ? `${w.role} · Folha de Campo` : 'Folha de Campo' })),
  ];
}
// Pessoa não cadastrada: o nome é digitado no lançamento (fica só no histórico)
function readPerson(v, required = true, freeName = null) {
  if (v === 'outro') return { user: null, worker: null, name: str(freeName, { max: 120, required: true, label: 'Nome da pessoa' }) };
  const m = /^([uw]):(\d+)$/.exec(String(v || ''));
  if (!m) { if (required) throw badRequest('Escolha o colaborador.'); return { user: null, worker: null, name: null }; }
  const id = Number(m[2]);
  const r = m[1] === 'u' ? one('SELECT name FROM users WHERE id = ? AND active = 1', id) : one('SELECT name FROM field_workers WHERE id = ? AND active = 1', id);
  if (!r) throw badRequest('Colaborador não encontrado.');
  return { user: m[1] === 'u' ? id : null, worker: m[1] === 'w' ? id : null, name: r.name };
}
const personKey = r => (r.person_user_id ? `u:${r.person_user_id}` : r.person_worker_id ? `w:${r.person_worker_id}` : r.person_name ? `n:${r.person_name}` : null);
// Nomes digitados (pessoas não cadastradas) que já aparecem nos lançamentos, para o filtro do histórico
const freeNames = () => all(`SELECT DISTINCT person_name AS n FROM stock_ops WHERE person_name IS NOT NULL AND person_user_id IS NULL AND person_worker_id IS NULL
  UNION SELECT DISTINCT person_name FROM tool_loans WHERE person_user_id IS NULL AND person_worker_id IS NULL ORDER BY 1`).map(r => ({ key: `n:${r.n}`, name: r.n, sub: 'não cadastrada' }));

// Mesma requisição duas vezes (duplo clique, rede lenta): devolve o lançamento já gravado
const reqKey = v => { const k = String(v || '').trim(); return /^[A-Za-z0-9-]{8,64}$/.test(k) ? k : null; };

// ---------- Materiais ----------
function nextCode(table, col, prefix, pad) {
  const n = all(`SELECT ${col} AS c FROM ${table} WHERE ${col} LIKE ?`, `${prefix}-%`).map(r => Number(r.c.slice(prefix.length + 1))).filter(Number.isFinite);
  return `${prefix}-${String((n.length ? Math.max(...n) : 0) + 1).padStart(pad, '0')}`;
}
export const nextMaterialCode = () => nextCode('stock_materials', 'code', 'MAT', 3);
export const nextPatrimonio = () => nextCode('tools', 'patrimonio', 'FER', 4);

function readMaterial(body) {
  const code = str(body.code, { max: 30, required: true, label: 'Código' }).toUpperCase();
  const name = str(body.name, { max: 160, required: true, label: 'Descrição' });
  const unit = str(body.unit, { max: 12, required: true, label: 'Unidade de medida' });
  return { code, name, unit, unit_value: moneyOf(body.unit_value, 'Valor unitário', { required: true }) };
}
export function createMaterial(ctx, body, ip) {
  requireStock(ctx);
  const m = readMaterial(body);
  if (one('SELECT 1 FROM stock_materials WHERE code = ?', m.code)) throw badRequest(`Já existe um material com o código ${m.code}.`);
  if (one('SELECT 1 FROM stock_materials WHERE name = ? COLLATE NOCASE AND unit = ? AND active = 1', m.name, m.unit)) throw badRequest(`Já existe o material “${m.name}” em ${m.unit}.`);
  const id = Number(run('INSERT INTO stock_materials (code, name, unit, unit_value, created_by) VALUES (?,?,?,?,?)', m.code, m.name, m.unit, m.unit_value, ctx.user.id).lastInsertRowid);
  audit(ctx.user.id, 'stock_material', id, 'Material cadastrado', m, ip);
  return one('SELECT * FROM stock_materials WHERE id = ?', id);
}
export function updateMaterial(ctx, id, body, ip) {
  requireStock(ctx);
  const cur = one('SELECT * FROM stock_materials WHERE id = ?', id);
  if (!cur) throw notFound('Material não encontrado.');
  const m = readMaterial(body);
  if (one('SELECT 1 FROM stock_materials WHERE code = ? AND id <> ?', m.code, id)) throw badRequest(`Já existe um material com o código ${m.code}.`);
  if (m.unit !== cur.unit && one('SELECT 1 FROM stock_ledger WHERE material_id = ?', id)) throw badRequest('A unidade de medida não muda depois que o material tem movimentação (os saldos ficariam errados).');
  run('UPDATE stock_materials SET code = ?, name = ?, unit = ?, unit_value = ? WHERE id = ?', m.code, m.name, m.unit, m.unit_value, id);
  audit(ctx.user.id, 'stock_material', id, 'Material alterado', { antes: { code: cur.code, name: cur.name, unit: cur.unit, unit_value: cur.unit_value }, depois: m }, ip);
  return one('SELECT * FROM stock_materials WHERE id = ?', id);
}

// ---------- Saldos ----------
const sumLedger = (where, ...p) => r3(one(`SELECT COALESCE(SUM(qty), 0) AS q FROM stock_ledger WHERE ${where}`, ...p).q);
const dispOf = (material, loc) => sumLedger(`material_id = ? AND loc = ? AND bucket = 'disp'`, material, loc);
const shipPending = (ship, material) => sumLedger(`material_id = ? AND bucket = 'transito' AND shipment_id = ?`, material, ship);
function balances() {
  const map = new Map(); // material → { disp: {loc: q}, transito: {loc: q}, consumo: {loc: q} }
  for (const r of all(`SELECT material_id, loc, bucket, SUM(qty) AS q FROM stock_ledger GROUP BY material_id, loc, bucket`)) {
    if (Math.abs(r.q) < EPS) continue;
    const m = map.get(r.material_id) || { disp: {}, transito: {}, consumo: {} };
    m[r.bucket][r.loc] = r3(r.q);
    map.set(r.material_id, m);
  }
  return map;
}

function readLines(body, { allowZero = false } = {}) {
  const raw = Array.isArray(body.lines) ? body.lines : [];
  const merged = new Map();
  const values = new Map();
  for (const l of raw) {
    const mid = intOrNull(l?.material_id);
    if (!mid && (l?.qty === '' || l?.qty === undefined || l?.qty === null)) continue;
    if (!mid) throw badRequest('Escolha o material de cada linha.');
    const q = Number(String(l.qty ?? '').replace(',', '.'));
    if (!Number.isFinite(q) || q < 0 || (!allowZero && q <= 0)) throw badRequest('Informe uma quantidade maior que zero em cada material.');
    if (q > 1e7) throw badRequest('Quantidade muito alta.');
    merged.set(mid, r3((merged.get(mid) || 0) + q));
    const uv = moneyOf(l?.unit_value, 'Valor unitário');
    if (uv !== null) values.set(mid, uv);
  }
  if (!merged.size) throw badRequest('Inclua pelo menos um material com quantidade.');
  const ids = [...merged.keys()];
  const mats = new Map(all(`SELECT * FROM stock_materials WHERE id IN (${ids.map(() => '?').join(',')})`, ...ids).map(m => [m.id, m]));
  for (const id of ids) if (!mats.get(id)) throw badRequest('Material não encontrado.');
  return ids.map(id => ({ material: mats.get(id), qty: merged.get(id), unit_value: values.has(id) ? values.get(id) : null }));
}

function insertOp(ctx, o) {
  return Number(run(`INSERT INTO stock_ops (kind, from_loc, to_loc, consumer_project_id, shipment_id, parent_id, person_user_id, person_worker_id, person_name, note, request_key, created_by)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`, o.kind, o.from ?? null, o.to ?? null, o.consumer ?? null, o.shipment ?? null, o.parent ?? null,
  o.person?.user ?? null, o.person?.worker ?? null, o.person?.name ?? null, o.note || null, o.key || null, ctx.user.id).lastInsertRowid);
}
const line = (op, material, qty, uv = null) => run('INSERT INTO stock_op_lines (op_id, material_id, qty, unit_value) VALUES (?,?,?,?)', op, material, qty, uv);
const led = (op, material, loc, bucket, qty, ship = null) => run('INSERT INTO stock_ledger (op_id, material_id, loc, bucket, shipment_id, qty) VALUES (?,?,?,?,?,?)', op, material, loc, bucket, ship, qty);
const linesText = lines => lines.map(l => `${l.material.name}: ${fmtQ(l.qty)} ${l.material.unit}`);
function noNegative(lines, loc) {
  for (const l of lines) {
    const has = dispOf(l.material.id, loc);
    if (l.qty > has + EPS) throw badRequest(`Saldo insuficiente de ${l.material.name} em ${locName(loc)}: disponível ${fmtQ(has)} ${l.material.unit}, pedido ${fmtQ(l.qty)}.`);
  }
}

// Entrada, transferência entre depósitos (SEDE ↔ obra, obra ↔ obra), saída para consumo e devolução de sobra
export function createOp(ctx, body, ip) {
  requireStock(ctx);
  const kind = String(body.kind || '');
  if (!['entrada', 'remessa', 'consumo', 'sobra'].includes(kind)) throw badRequest('Operação inválida.');
  const key = reqKey(body.request_key);
  if (key) { const dup = one('SELECT id FROM stock_ops WHERE request_key = ?', key); if (dup) return { id: dup.id, duplicate: true }; }
  const note = str(body.note, { max: 500, label: 'Observação' });
  return tx(() => {
    if (kind === 'entrada') {
      const to = requireLoc(ctx, body.to_loc, 'Local que recebeu');
      const lines = readLines(body);
      const id = insertOp(ctx, { kind, to, note, key });
      for (const l of lines) {
        line(id, l.material.id, l.qty, l.unit_value ?? l.material.unit_value); led(id, l.material.id, to, 'disp', l.qty); // em branco = valor de referência
        if (l.unit_value !== null) run('UPDATE stock_materials SET unit_value = ? WHERE id = ?', l.unit_value, l.material.id); // valor pago vira a referência
      }
      audit(ctx.user.id, 'stock_op', id, 'Entrada de material', { local: locName(to), itens: linesText(lines) }, ip);
      return { id };
    }
    if (kind === 'remessa') {
      const from = requireLoc(ctx, body.from_loc ?? 'sede', 'Origem');
      const to = requireLoc(ctx, body.to_loc, 'Destino', { activeOnly: true });
      if (from === to) throw badRequest('A origem e o destino precisam ser diferentes.');
      const lines = readLines(body);
      noNegative(lines, from);
      const id = insertOp(ctx, { kind, from, to, note, key });
      for (const l of lines) { line(id, l.material.id, l.qty); led(id, l.material.id, from, 'disp', -l.qty); led(id, l.material.id, to, 'transito', l.qty, id); }
      audit(ctx.user.id, 'stock_op', id, 'Transferência despachada', { origem: locName(from), destino: locName(to), itens: linesText(lines) }, ip);
      return { id };
    }
    if (kind === 'consumo') {
      const from = requireLoc(ctx, body.from_loc, 'Depósito de origem');
      const consumer = requireLoc(ctx, body.consumer_project_id ?? (from === SEDE ? null : from), 'Obra que usou');
      if (consumer === SEDE) throw badRequest('Escolha a obra que usou o material.');
      const person = readPerson(body.person, true, body.person_name);
      const lines = readLines(body);
      noNegative(lines, from);
      const id = insertOp(ctx, { kind, from, consumer, person, note, key });
      for (const l of lines) { line(id, l.material.id, l.qty); led(id, l.material.id, from, 'disp', -l.qty); led(id, l.material.id, consumer, 'consumo', l.qty); }
      audit(ctx.user.id, 'stock_op', id, 'Saída para consumo', { origem: locName(from), obra: locName(consumer), recebeu: person.name, itens: linesText(lines) }, ip);
      return { id };
    }
    // sobra: volta do que foi entregue para consumo
    const parent = one(`SELECT * FROM stock_ops WHERE id = ? AND kind = 'consumo' AND reversed_by IS NULL`, intOrNull(body.parent_id));
    if (!parent) throw badRequest('Escolha a saída para consumo de onde veio a sobra.');
    if (!locVisible(ctx, parent.from_loc) || !locVisible(ctx, parent.consumer_project_id)) throw forbidden();
    const to = requireLoc(ctx, body.to_loc, 'Depósito que recebeu a sobra');
    const lines = readLines(body);
    const open = consumoOpen(parent.id);
    for (const l of lines) {
      const can = open.get(l.material.id) || 0;
      if (l.qty > can + EPS) throw badRequest(`Sobra de ${l.material.name} maior que o entregue nessa saída (ainda em consumo: ${fmtQ(can)} ${l.material.unit}).`);
    }
    const person = readPerson(body.person, false, body.person_name);
    const id = insertOp(ctx, { kind, to, consumer: parent.consumer_project_id, parent: parent.id, person, note, key });
    for (const l of lines) { line(id, l.material.id, l.qty); led(id, l.material.id, parent.consumer_project_id, 'consumo', -l.qty); led(id, l.material.id, to, 'disp', l.qty); }
    audit(ctx.user.id, 'stock_op', id, 'Devolução de sobra', { saida: parent.id, obra: locName(parent.consumer_project_id), deposito: locName(to), itens: linesText(lines) }, ip);
    return { id };
  });
}
// Quanto de cada material de uma saída para consumo ainda está consumido (descontadas as sobras)
function consumoOpen(opId) {
  const m = new Map(all(`SELECT material_id, qty FROM stock_op_lines WHERE op_id = ?`, opId).map(l => [l.material_id, l.qty]));
  for (const s of all(`SELECT l.material_id, l.qty FROM stock_ops o JOIN stock_op_lines l ON l.op_id = o.id WHERE o.parent_id = ? AND o.kind = 'sobra' AND o.reversed_by IS NULL`, opId)) {
    m.set(s.material_id, r3((m.get(s.material_id) || 0) - s.qty));
  }
  return m;
}

// Recebimento na obra: credita só o conferido; o restante continua pendente
export function receiveShipment(ctx, shipId, body, ip) {
  requireStock(ctx);
  const s = one(`SELECT * FROM stock_ops WHERE id = ? AND kind = 'remessa'`, shipId);
  if (!s) throw notFound('Remessa não encontrada.');
  requireLoc(ctx, s.to_loc, 'Obra');
  const key = reqKey(body.request_key);
  if (key) { const dup = one('SELECT id FROM stock_ops WHERE request_key = ?', key); if (dup) return { id: dup.id, duplicate: true }; }
  const lines = readLines(body, { allowZero: true }).filter(l => l.qty > 0);
  if (!lines.length) throw badRequest('Informe a quantidade recebida de pelo menos um material.');
  const person = readPerson(body.person, false, body.person_name);
  const note = str(body.note, { max: 500, label: 'Observação' });
  return tx(() => {
    for (const l of lines) {
      const pend = shipPending(s.id, l.material.id);
      if (l.qty > pend + EPS) throw badRequest(`Recebimento de ${l.material.name} acima do que está em trânsito (${fmtQ(pend)} ${l.material.unit}).`);
    }
    const id = insertOp(ctx, { kind: 'recebimento', from: s.from_loc, to: s.to_loc, shipment: s.id, person, note, key });
    for (const l of lines) { line(id, l.material.id, l.qty); led(id, l.material.id, s.to_loc, 'transito', -l.qty, s.id); led(id, l.material.id, s.to_loc, 'disp', l.qty); }
    const left = shipmentLines(s.id).reduce((a, l) => a + l.pending, 0);
    audit(ctx.user.id, 'stock_op', id, 'Transferência recebida', { transferencia: s.id, origem: locName(s.from_loc), destino: locName(s.to_loc), itens: linesText(lines), pendente: left > EPS ? 'sim' : 'não' }, ip);
    return { id, pending: r3(left) };
  });
}

// Estorno (correção): lança o movimento contrário e marca o original; o histórico fica completo.
// Transferência: devolve à origem só o que ainda está em trânsito.
export function reverseOp(ctx, id, body, ip) {
  requireStock(ctx);
  const o = one('SELECT * FROM stock_ops WHERE id = ?', id);
  if (!o || o.kind === 'estorno') throw notFound('Lançamento não encontrado.');
  if (o.reversed_by) throw badRequest('Este lançamento já foi estornado.');
  for (const l of [o.from_loc, o.to_loc, o.consumer_project_id]) if (l !== null && l !== SEDE) requireLoc(ctx, l, 'Local');
  const why = str(body?.note, { max: 500, required: true, label: 'Motivo do estorno' });
  return tx(() => {
    if (o.kind === 'remessa') {
      const pend = shipmentLines(o.id).filter(l => l.pending > EPS);
      if (!pend.length) throw badRequest('Nada pendente nesta transferência: tudo já foi recebido.');
      const rid = insertOp(ctx, { kind: 'estorno', from: o.to_loc, to: o.from_loc, parent: o.id, note: why });
      for (const l of pend) { line(rid, l.material_id, l.pending); led(rid, l.material_id, o.to_loc, 'transito', -l.pending, o.id); led(rid, l.material_id, o.from_loc, 'disp', l.pending); }
      if (!one(`SELECT 1 FROM stock_ops WHERE shipment_id = ? AND kind = 'recebimento'`, o.id)) run('UPDATE stock_ops SET reversed_by = ? WHERE id = ?', rid, o.id);
      audit(ctx.user.id, 'stock_op', o.id, 'Transferência: pendente devolvido à origem', { motivo: why, itens: pend.map(l => `${l.name}: ${fmtQ(l.pending)} ${l.unit}`) }, ip);
      return { id: rid };
    }
    if (o.kind === 'consumo' && one(`SELECT 1 FROM stock_ops WHERE parent_id = ? AND kind = 'sobra' AND reversed_by IS NULL`, o.id)) throw badRequest('Esta saída tem devolução de sobra: estorne a sobra primeiro.');
    const rows = all('SELECT * FROM stock_ledger WHERE op_id = ?', o.id);
    // Não deixa nenhum saldo negativo
    for (const r of rows) {
      const cur = sumLedger(`material_id = ? AND loc = ? AND bucket = ? AND COALESCE(shipment_id, 0) = ?`, r.material_id, r.loc, r.bucket, r.shipment_id || 0);
      if (r.qty > 0 && cur - r.qty < -EPS) {
        const m = one('SELECT name, unit FROM stock_materials WHERE id = ?', r.material_id);
        throw badRequest(`Não dá para estornar: ${m.name} em ${locName(r.loc)} ficaria negativo (já foi movimentado).`);
      }
    }
    const rid = insertOp(ctx, { kind: 'estorno', from: o.to_loc, to: o.from_loc, consumer: o.consumer_project_id, parent: o.id, note: why });
    for (const l of all('SELECT material_id, qty FROM stock_op_lines WHERE op_id = ?', o.id)) line(rid, l.material_id, l.qty);
    for (const r of rows) led(rid, r.material_id, r.loc, r.bucket, -r.qty, r.shipment_id);
    run('UPDATE stock_ops SET reversed_by = ? WHERE id = ?', rid, o.id);
    audit(ctx.user.id, 'stock_op', o.id, `${OP_LABEL[o.kind]} estornada`, { motivo: why }, ip);
    return { id: rid };
  });
}

function shipmentLines(shipId) {
  return all(`SELECT l.material_id, m.name, m.code, m.unit, SUM(l.qty) AS sent FROM stock_op_lines l JOIN stock_materials m ON m.id = l.material_id WHERE l.op_id = ? GROUP BY l.material_id ORDER BY m.name`, shipId)
    .map(l => {
      const pending = shipPending(shipId, l.material_id);
      const received = r3(-sumLedger(`material_id = ? AND bucket = 'transito' AND shipment_id = ? AND op_id IN (SELECT id FROM stock_ops WHERE kind = 'recebimento')`, l.material_id, shipId));
      return { ...l, sent: r3(l.sent), received, pending, returned: r3(l.sent - received - pending) };
    });
}
function shipments(ctx, { openOnly = false, loc = null } = {}) {
  return all(`SELECT o.*, u.name AS created_by_name FROM stock_ops o LEFT JOIN users u ON u.id = o.created_by WHERE o.kind = 'remessa' ORDER BY o.id DESC LIMIT 200`)
    .filter(s => locVisible(ctx, s.to_loc) && locVisible(ctx, s.from_loc) && (loc === null || s.to_loc === loc || s.from_loc === loc))
    .map(s => {
      const lines = shipmentLines(s.id);
      const pending = lines.some(l => l.pending > EPS), anyRec = lines.some(l => l.received > EPS);
      const status = pending ? (anyRec ? 'parcial' : 'transito') : lines.some(l => l.returned > EPS) && !anyRec ? 'cancelada' : 'recebida';
      return { id: s.id, from_loc: s.from_loc, from_name: locName(s.from_loc), to_loc: s.to_loc, to_name: locName(s.to_loc), created_at: s.created_at, created_by_name: s.created_by_name, note: s.note, lines, status };
    })
    .filter(s => !openOnly || s.status === 'transito' || s.status === 'parcial');
}

// ---------- Ferramentas ----------
function toolState(t) {
  const loans = all(`SELECT l.*, p.code AS project_code, p.name AS project_name FROM tool_loans l JOIN projects p ON p.id = l.project_id WHERE l.tool_id = ? AND l.closed_at IS NULL ORDER BY l.due_date`, t.id)
    .map(l => ({ ...l, open: l.qty - l.returned_qty, overdue: !!l.due_date && l.due_date < today() }));
  const out = loans.reduce((a, l) => a + l.open, 0);
  const pre = !t.arrived_at;
  const available = pre || !t.active ? 0 : Math.max(0, t.total_qty - out - t.maint_qty);
  let status;
  if (!t.active) status = 'baixada';
  else if (pre) status = 'pre';
  else if (t.kind === 'unidade') status = t.maint_qty > 0 ? 'manutencao' : out > 0 ? 'emprestada' : 'disponivel';
  else status = available > 0 ? 'disponivel' : out > 0 ? 'emprestada' : t.maint_qty > 0 ? 'manutencao' : 'disponivel';
  // Dona: SEDE ou a obra que comprou; sem empréstimo, a ferramenta fica no local da dona
  const owner_name = locName(t.owner_loc);
  const where = t.kind === 'unidade' && out > 0 ? `${loans[0].project_code} · ${loans[0].project_name}` : owner_name;
  return { ...t, photo: t.image_file ? `/api/almox/tools/${t.id}/photo?v=${encodeURIComponent(t.image_file.slice(0, 8))}` : null, image_file: undefined,
    status, loans, out, available, pre, where, owner_name, overdue: loans.some(l => l.overdue),
    incoming: pre && !!one(`SELECT 1 FROM tool_events WHERE tool_id = ? AND kind = 'transferencia'`, t.id) }; // transferida da obra, a caminho da SEDE
}
export function listTools(ctx, q = {}) {
  requireStock(ctx);
  const loc = q.local === undefined || q.local === null || q.local === '' ? null : q.local === 'sede' ? SEDE : intOrNull(q.local);
  const term = String(q.q || '').trim().toLowerCase();
  const st = String(q.situacao || '');
  return all(`SELECT * FROM tools WHERE active = 1 ORDER BY name, patrimonio`).filter(t => locVisible(ctx, t.owner_loc)).map(toolState)
    .map(t => ({ ...t, loans: t.loans.filter(l => projectOk(ctx, l.project_id)) }))
    .filter(t => !term || t.name.toLowerCase().includes(term) || t.patrimonio.toLowerCase().includes(term))
    .filter(t => loc === null || (t.owner_loc === loc && (t.available > 0 || t.pre || t.maint_qty > 0)) || t.loans.some(l => l.project_id === loc))
    .filter(t => !st || (st === 'pre' ? t.pre : st === 'disponivel' ? t.available > 0 : st === 'emprestada' ? t.out > 0 : st === 'manutencao' ? t.maint_qty > 0 : st === 'vencida' ? t.overdue : true));
}
function loadTool(id) {
  const t = one('SELECT * FROM tools WHERE id = ?', id);
  if (!t) throw notFound('Ferramenta não encontrada.');
  return t;
}
export function toolDetail(ctx, id) {
  requireStock(ctx);
  const raw = loadTool(id);
  if (!locVisible(ctx, raw.owner_loc)) throw forbidden('Ferramenta de uma obra não liberada para o seu usuário.');
  const t = toolState(raw);
  const history = all(`SELECT e.*, u.name AS created_by_name, p.code AS project_code FROM tool_events e LEFT JOIN users u ON u.id = e.created_by LEFT JOIN projects p ON p.id = e.project_id WHERE e.tool_id = ? ORDER BY e.id DESC`, id)
    .filter(e => locVisible(ctx, e.project_id)).map(e => ({ ...e, label: EV_LABEL[e.kind] }));
  return { ...t, loans: t.loans.filter(l => projectOk(ctx, l.project_id)), history };
}
export function toolPhoto(ctx, id) {
  requireStock(ctx);
  const t = loadTool(id);
  if (!t.image_file) throw notFound('Ferramenta sem foto.');
  return { stored_name: t.image_file, mime: t.image_file.endsWith('.png') ? 'image/png' : t.image_file.endsWith('.webp') ? 'image/webp' : 'image/jpeg' };
}
function savePhoto(dataUrl) {
  if (!dataUrl) return null;
  if (!/^data:image\//.test(String(dataUrl))) throw badRequest('A foto precisa ser uma imagem (JPG, PNG ou WEBP).');
  const f = saveImageFromDataUrl(dataUrl);
  if (!f.mime.startsWith('image/')) { deleteStored(f.stored_name); throw badRequest('A foto precisa ser uma imagem (JPG, PNG ou WEBP).'); }
  return f.stored_name;
}
const event = (ctx, e) => run(`INSERT INTO tool_events (tool_id, loan_id, kind, qty, project_id, person_name, note, request_key, created_by) VALUES (?,?,?,?,?,?,?,?,?)`,
  e.tool, e.loan ?? null, e.kind, e.qty ?? null, e.project ?? null, e.person ?? null, e.note || null, e.key || null, ctx.user.id);
const intQty = (v, label = 'Quantidade') => {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0 || n > 1e6) throw badRequest(`${label}: informe um número inteiro maior que zero.`);
  return n;
};

export function createTool(ctx, body, ip) {
  requireStock(ctx);
  const kind = body.kind === 'quantidade' ? 'quantidade' : 'unidade';
  const name = str(body.name, { max: 160, required: true, label: 'Nome ou descrição' });
  const patrimonio = str(body.patrimonio, { max: 30, required: true, label: 'Patrimônio' }).toUpperCase();
  const owner = requireLoc(ctx, body.owner_loc ?? 'sede', 'Dona da ferramenta');
  if (!['sim', 'nao'].includes(body.arrived)) throw badRequest(`Responda se a ferramenta já chegou ${owner === SEDE ? 'à SEDE' : 'à obra'}.`);
  const total = kind === 'quantidade' ? intQty(body.total_qty, 'Quantidade') : 1;
  const value = moneyOf(body.unit_value, 'Valor', { required: true });
  const note = str(body.note, { max: 500, label: 'Observação' });
  const key = reqKey(body.request_key);
  if (key) { const dup = one(`SELECT tool_id FROM tool_events WHERE request_key = ?`, key); if (dup) return { id: dup.tool_id, duplicate: true }; }
  if (one('SELECT 1 FROM tools WHERE patrimonio = ?', patrimonio)) throw badRequest(`O patrimônio ${patrimonio} já está em uso. Use outro código.`);
  const photo = savePhoto(body.photo);
  try {
    return tx(() => {
      const id = Number(run(`INSERT INTO tools (kind, name, patrimonio, image_file, owner_loc, unit_value, total_qty, arrived_at, note, created_by) VALUES (?,?,?,?,?,?,?,?,?,?)`,
        kind, name, patrimonio, photo, owner, value, total, body.arrived === 'sim' ? new Date().toISOString() : null, note, ctx.user.id).lastInsertRowid);
      event(ctx, { tool: id, kind: 'cadastro', qty: total, project: owner || null, note: `${owner === SEDE ? 'Da SEDE' : `Da obra ${locName(owner)} (comprada pela obra)`} · ${body.arrived === 'sim' ? 'disponível' : 'pré-cadastrada, aguardando chegada'}`, key });
      audit(ctx.user.id, 'tool', id, 'Ferramenta cadastrada', { nome: name, patrimonio, tipo: kind, quantidade: total, valor: value, dona: locName(owner), chegou: body.arrived === 'sim' ? 'sim' : 'não' }, ip);
      return { id };
    });
  } catch (e) { if (photo) deleteStored(photo); throw e; }
}
export function updateTool(ctx, id, body, ip) {
  requireStock(ctx);
  const t = loadTool(id);
  const name = str(body.name, { max: 160, required: true, label: 'Nome ou descrição' });
  const patrimonio = str(body.patrimonio, { max: 30, required: true, label: 'Patrimônio' }).toUpperCase();
  if (one('SELECT 1 FROM tools WHERE patrimonio = ? AND id <> ?', patrimonio, id)) throw badRequest(`O patrimônio ${patrimonio} já está em uso.`);
  let total = t.total_qty;
  if (t.kind === 'quantidade' && body.total_qty !== undefined) {
    total = intQty(body.total_qty, 'Quantidade total');
    const st = toolState(t);
    if (total < st.out + t.maint_qty) throw badRequest(`A quantidade total não pode ser menor que o emprestado + em manutenção (${st.out + t.maint_qty}).`);
  }
  const value = moneyOf(body.unit_value, 'Valor', { required: true });
  const photo = body.photo ? savePhoto(body.photo) : null;
  const brl = v => (v === null || v === undefined ? 'sem valor' : `R$ ${v.toFixed(2).replace('.', ',')}`);
  tx(() => {
    run(`UPDATE tools SET name = ?, patrimonio = ?, total_qty = ?, unit_value = ?, image_file = COALESCE(?, image_file), note = ?, updated_at = datetime('now') WHERE id = ?`,
      name, patrimonio, total, value, photo, str(body.note, { max: 500, label: 'Observação' }), id);
    const changes = [t.name !== name && `nome: ${t.name} → ${name}`, t.patrimonio !== patrimonio && `patrimônio: ${t.patrimonio} → ${patrimonio}`, t.total_qty !== total && `quantidade: ${t.total_qty} → ${total}`,
      (t.unit_value ?? null) !== value && `valor: ${brl(t.unit_value)} → ${brl(value)}`].filter(Boolean);
    if (changes.length) event(ctx, { tool: id, kind: 'edicao', note: changes.join(' · ') });
    if (photo) event(ctx, { tool: id, kind: 'foto' });
    audit(ctx.user.id, 'tool', id, 'Ferramenta alterada', { mudancas: changes, foto: photo ? 'trocada' : undefined }, ip);
  });
  if (photo && t.image_file) deleteStored(t.image_file);
  return toolDetail(ctx, id);
}
export function arriveTool(ctx, id, body, ip) {
  requireStock(ctx);
  const t = loadTool(id);
  if (t.arrived_at) throw badRequest('A chegada desta ferramenta já foi confirmada.');
  tx(() => {
    run(`UPDATE tools SET arrived_at = ?, updated_at = datetime('now') WHERE id = ?`, new Date().toISOString(), id);
    event(ctx, { tool: id, kind: 'chegada', qty: t.total_qty, project: t.owner_loc || null, note: str(body?.note, { max: 500, label: 'Observação' }) });
    audit(ctx.user.id, 'tool', id, 'Chegada da ferramenta confirmada', { patrimonio: t.patrimonio }, ip);
  });
  return toolDetail(ctx, id);
}
export function loanTool(ctx, id, body, ip) {
  requireStock(ctx);
  const key = reqKey(body.request_key);
  if (key) { const dup = one('SELECT id FROM tool_loans WHERE request_key = ?', key); if (dup) return { id: dup.id, duplicate: true }; }
  const project = requireLoc(ctx, body.project_id, 'Obra', { activeOnly: true });
  if (project === SEDE) throw badRequest('Escolha a obra.');
  const person = readPerson(body.person, true, body.person_name);
  const due = date(body.due_date, 'Previsão de devolução');
  if (!due) throw badRequest('Informe a previsão de devolução.');
  if (due < today()) throw badRequest('A previsão de devolução não pode ser no passado.');
  return tx(() => {
    const t = loadTool(id);
    const st = toolState(t);
    if (st.pre) throw badRequest(`Ferramenta aguardando chegada: confirme a chegada ${t.owner_loc ? 'na obra' : 'na SEDE'} antes de emprestar.`);
    if (!t.active) throw badRequest('Ferramenta baixada.');
    const qty = t.kind === 'quantidade' ? intQty(body.qty) : 1;
    if (t.kind === 'unidade' && st.status !== 'disponivel') throw badRequest(`Ferramenta indisponível (${st.status === 'emprestada' ? `emprestada para ${st.where}` : 'em manutenção'}).`);
    if (qty > st.available) throw badRequest(`Só há ${st.available} disponível(is) em ${st.owner_name}.`);
    const lid = Number(run(`INSERT INTO tool_loans (tool_id, project_id, person_user_id, person_worker_id, person_name, qty, due_date, request_key, created_by) VALUES (?,?,?,?,?,?,?,?,?)`,
      id, project, person.user, person.worker, person.name, qty, due, key, ctx.user.id).lastInsertRowid);
    event(ctx, { tool: id, loan: lid, kind: 'emprestimo', qty, project, person: person.name, note: `Previsão de devolução: ${fmtD(due)}${body.note ? ` · ${String(body.note).slice(0, 300)}` : ''}` });
    audit(ctx.user.id, 'tool', id, 'Ferramenta emprestada', { patrimonio: t.patrimonio, quantidade: qty, obra: locName(project), colaborador: person.name, devolucao: due }, ip);
    return { id: lid };
  });
}
export function returnLoan(ctx, loanId, body, ip) {
  requireStock(ctx);
  const key = reqKey(body.request_key);
  if (key) { const dup = one('SELECT id FROM tool_events WHERE request_key = ?', key); if (dup) return { ok: true, duplicate: true }; }
  const cond = body.condition;
  if (!['bom', 'avaria'].includes(cond)) throw badRequest('Informe a condição da ferramenta na devolução.');
  const note = str(body.note, { max: 500, required: cond === 'avaria', label: 'Descrição da avaria' });
  return tx(() => {
    const l = one('SELECT * FROM tool_loans WHERE id = ?', loanId);
    if (!l) throw notFound('Empréstimo não encontrado.');
    requireLoc(ctx, l.project_id, 'Obra');
    if (l.closed_at) throw badRequest('Este empréstimo já foi encerrado.');
    const t = loadTool(l.tool_id);
    const open = l.qty - l.returned_qty;
    const qty = t.kind === 'quantidade' ? intQty(body.qty) : 1;
    if (qty > open) throw badRequest(`Devolução acima do que está em aberto (${open}).`);
    const left = open - qty;
    run(`UPDATE tool_loans SET returned_qty = returned_qty + ?, closed_at = ? WHERE id = ?`, qty, left === 0 ? new Date().toISOString() : null, loanId);
    if (cond === 'avaria') run(`UPDATE tools SET maint_qty = maint_qty + ?, updated_at = datetime('now') WHERE id = ?`, qty, t.id);
    event(ctx, { tool: t.id, loan: loanId, kind: cond === 'avaria' ? 'avaria' : 'devolucao', qty, project: l.project_id, person: l.person_name, note: [note, left ? `Ainda em aberto: ${left}` : ''].filter(Boolean).join(' · '), key });
    audit(ctx.user.id, 'tool', t.id, cond === 'avaria' ? 'Devolução com avaria (manutenção)' : 'Ferramenta devolvida', { patrimonio: t.patrimonio, quantidade: qty, obra: locName(l.project_id), colaborador: l.person_name, em_aberto: left }, ip);
    return { ok: true, open: left };
  });
}
// Ferramenta comprada pela obra passa a ser da SEDE: fica aguardando a chegada na SEDE (confirmar chegada)
export function transferToolToSede(ctx, id, body, ip) {
  requireStock(ctx);
  return tx(() => {
    const t = loadTool(id);
    if (t.owner_loc === SEDE) throw badRequest('Esta ferramenta já é da SEDE.');
    requireLoc(ctx, t.owner_loc, 'Obra');
    const st = toolState(t);
    if (st.out > 0) throw badRequest('Registre a devolução dos empréstimos em aberto antes de transferir para a SEDE.');
    const from = t.owner_loc;
    run(`UPDATE tools SET owner_loc = 0, arrived_at = NULL, updated_at = datetime('now') WHERE id = ?`, id);
    event(ctx, { tool: id, kind: 'transferencia', qty: t.total_qty, project: from, note: [`Era da obra ${locName(from)}; passa a ser da SEDE (aguardando chegada)`, str(body?.note, { max: 500, label: 'Observação' })].filter(Boolean).join(' · ') });
    audit(ctx.user.id, 'tool', id, 'Ferramenta transferida para a SEDE', { patrimonio: t.patrimonio, obra: locName(from) }, ip);
    return toolDetail(ctx, id);
  });
}
export function releaseTool(ctx, id, body, ip) {
  requireStock(ctx);
  return tx(() => {
    const t = loadTool(id);
    if (!t.maint_qty) throw badRequest('Esta ferramenta não está em manutenção.');
    const qty = t.kind === 'quantidade' ? intQty(body.qty) : 1;
    if (qty > t.maint_qty) throw badRequest(`Só há ${t.maint_qty} em manutenção.`);
    run(`UPDATE tools SET maint_qty = maint_qty - ?, updated_at = datetime('now') WHERE id = ?`, qty, id);
    event(ctx, { tool: id, kind: 'liberacao', qty, note: str(body?.note, { max: 500, label: 'Observação' }) });
    audit(ctx.user.id, 'tool', id, 'Ferramenta liberada da manutenção', { patrimonio: t.patrimonio, quantidade: qty }, ip);
    return toolDetail(ctx, id);
  });
}

// ---------- Resumo ----------
export function summary(ctx) {
  requireStock(ctx);
  const locs = locations(ctx);
  const bal = balances();
  const mats = all('SELECT * FROM stock_materials ORDER BY name');
  const allTools = all('SELECT * FROM tools WHERE active = 1').map(toolState);
  const tools = allTools.filter(t => t.owner_loc === SEDE); // da SEDE
  const ships = shipments(ctx, { openOnly: true });
  const matsAt = loc => mats.map(m => ({ id: m.id, code: m.code, name: m.name, unit: m.unit, unit_value: m.unit_value, qty: bal.get(m.id)?.disp[loc] || 0, transit: bal.get(m.id)?.transito[loc] || 0, consumed: bal.get(m.id)?.consumo[loc] || 0 }))
    .filter(m => m.qty > EPS || m.transit > EPS || m.consumed > EPS).sort((a, b) => b.qty - a.qty || a.name.localeCompare(b.name, 'pt-BR'));
  // Resumo: SEDE sempre; obra só se já teve algum registro de almoxarifado ou ferramentaria (mesmo que hoje zerado)
  const cards = locs.filter(l => l.id === SEDE || l.used).map(l => {
    const materials = matsAt(l.id);
    // Valor do estoque disponível no local (quantidade × valor unitário de referência; sem valor = não soma)
    const stock_value = Math.round(materials.reduce((a, m) => a + (m.qty > 0 && m.unit_value ? m.qty * m.unit_value : 0), 0) * 100) / 100;
    const no_value = materials.filter(m => m.qty > 0 && !m.unit_value).length;
    if (l.id === SEDE) {
      return { ...l, materials, stock_value, no_value, transit_out: ships.filter(s => s.from_loc === l.id).length, pending_in: ships.filter(s => s.to_loc === l.id).length,
        tools: { disponivel: tools.reduce((a, t) => a + t.available, 0), emprestada: tools.reduce((a, t) => a + t.out, 0),
          manutencao: tools.reduce((a, t) => a + t.maint_qty, 0), pre: tools.filter(t => t.pre).reduce((a, t) => a + t.total_qty, 0),
          vencida: tools.reduce((a, t) => a + t.loans.filter(x => x.overdue).reduce((s, x) => s + x.open, 0), 0) } };
    }
    const loans = tools.flatMap(t => t.loans.filter(x => x.project_id === l.id)); // da SEDE emprestadas à obra
    const own = allTools.filter(t => t.owner_loc === l.id);
    return { ...l, materials, stock_value, no_value, own_tools: { total: own.filter(t => !t.pre).reduce((a, t) => a + t.total_qty, 0), pre: own.filter(t => t.pre).reduce((a, t) => a + t.total_qty, 0), manutencao: own.reduce((a, t) => a + t.maint_qty, 0) }, pending_in: ships.filter(s => s.to_loc === l.id).length, transit_out: ships.filter(s => s.from_loc === l.id).length,
      tools: { emprestada: loans.reduce((a, x) => a + x.open, 0), vencida: loans.filter(x => x.overdue).reduce((a, x) => a + x.open, 0) } };
  });
  return { cards, can: { stock: true } };
}

// ---------- Almoxarifado (materiais) ----------
export function materialsView(ctx, q = {}) {
  requireStock(ctx);
  const locs = locations(ctx);
  const loc = q.local === undefined || q.local === null || q.local === '' ? null : q.local === 'sede' ? SEDE : intOrNull(q.local);
  if (loc !== null && !locs.some(l => l.id === loc)) throw forbidden('Local não liberado.');
  const bal = balances();
  const visible = new Set(locs.map(l => l.id));
  const pick = obj => Object.fromEntries(Object.entries(obj || {}).filter(([k, v]) => visible.has(Number(k)) && Math.abs(v) > EPS));
  const materials = all('SELECT * FROM stock_materials ORDER BY name').map(m => ({ ...m, disp: pick(bal.get(m.id)?.disp), transito: pick(bal.get(m.id)?.transito), consumo: pick(bal.get(m.id)?.consumo) }));
  const consumos = all(`SELECT o.*, p.code AS project_code FROM stock_ops o LEFT JOIN projects p ON p.id = o.consumer_project_id WHERE o.kind = 'consumo' AND o.reversed_by IS NULL ORDER BY o.id DESC LIMIT 300`)
    .filter(o => locVisible(ctx, o.from_loc) && locVisible(ctx, o.consumer_project_id))
    .map(o => {
      const open = consumoOpen(o.id);
      const lines = all(`SELECT l.material_id, m.name, m.unit FROM stock_op_lines l JOIN stock_materials m ON m.id = l.material_id WHERE l.op_id = ?`, o.id).map(l => ({ ...l, open: r3(open.get(l.material_id) || 0) }));
      return { id: o.id, created_at: o.created_at, from_loc: o.from_loc, from_name: locName(o.from_loc), consumer_project_id: o.consumer_project_id, consumer_name: locName(o.consumer_project_id), person_name: o.person_name, lines };
    }).filter(o => o.lines.some(l => l.open > EPS));
  return { locations: locs, materials, shipments: shipments(ctx, { loc }).slice(0, 60), consumos, people: people(), units: UNITS, next_code: nextMaterialCode() };
}

// ---------- Movimentações ----------
export function history(ctx, q = {}) {
  requireStock(ctx);
  const from = date(q.de, 'Data inicial'), to = date(q.ate, 'Data final');
  const loc = q.local === undefined || q.local === null || q.local === '' ? null : q.local === 'sede' ? SEDE : intOrNull(q.local);
  const tipo = String(q.tipo || '');
  const mat = intOrNull(q.material), tool = intOrNull(q.ferramenta);
  const pk = String(q.pessoa || '');
  const day = col => `date(datetime(${col}, '-3 hours'))`;
  const ops = (tool || ['emprestimo', 'devolucao', 'avaria', 'liberacao', 'cadastro', 'chegada', 'transferencia'].includes(tipo)) ? [] :
    all(`SELECT o.*, u.name AS created_by_name FROM stock_ops o LEFT JOIN users u ON u.id = o.created_by
      WHERE (? IS NULL OR ${day('o.created_at')} >= ?) AND (? IS NULL OR ${day('o.created_at')} <= ?) AND (? = '' OR o.kind = ?)
        AND (? IS NULL OR EXISTS (SELECT 1 FROM stock_op_lines l WHERE l.op_id = o.id AND l.material_id = ?))
      ORDER BY o.id DESC LIMIT 600`, from, from, to, to, tipo, tipo, mat, mat)
      .filter(o => [o.from_loc, o.to_loc, o.consumer_project_id].every(l => locVisible(ctx, l)))
      .filter(o => loc === null || [o.from_loc, o.to_loc, o.consumer_project_id].some(l => l === loc))
      .filter(o => !pk || personKey(o) === pk)
      .map(o => {
        const lines = all(`SELECT l.qty, l.unit_value, m.name, m.unit, m.code FROM stock_op_lines l JOIN stock_materials m ON m.id = l.material_id WHERE l.op_id = ? ORDER BY m.name`, o.id);
        const dest = o.kind === 'consumo' ? `Consumo · ${locName(o.consumer_project_id)}` : locName(o.to_loc);
        const orig = o.kind === 'sobra' ? `Consumo · ${locName(o.consumer_project_id)}` : locName(o.from_loc);
        return { key: `o${o.id}`, at: o.created_at, type: o.kind, label: OP_LABEL[o.kind] + (o.kind === 'estorno' && o.parent_id ? ` do lançamento #${o.parent_id}` : ''), ref: `#${o.id}`,
          items: lines.map(l => ({ text: l.name, qty: `${fmtQ(l.qty)} ${l.unit}${l.unit_value !== null ? ` · R$ ${l.unit_value.toFixed(2).replace('.', ',')}/${l.unit}` : ''}` })), origin: orig, dest, user: o.created_by_name, person: o.person_name,
          note: o.note, reversed: !!o.reversed_by, can_reverse: o.kind !== 'estorno' && o.kind !== 'recebimento' && !o.reversed_by, op_id: o.id };
      });
  const toolKinds = { emprestimo: ['emprestimo'], devolucao: ['devolucao'], avaria: ['avaria'], liberacao: ['liberacao'], cadastro: ['cadastro', 'chegada'], transferencia: ['transferencia'] };
  const evs = (mat || (tipo && !toolKinds[tipo])) ? [] :
    all(`SELECT e.*, t.name AS tool_name, t.patrimonio, t.kind AS tool_kind, t.owner_loc, u.name AS created_by_name, l.person_user_id, l.person_worker_id FROM tool_events e JOIN tools t ON t.id = e.tool_id
        LEFT JOIN users u ON u.id = e.created_by LEFT JOIN tool_loans l ON l.id = e.loan_id
      WHERE e.kind NOT IN ('foto','edicao') AND (? IS NULL OR ${day('e.created_at')} >= ?) AND (? IS NULL OR ${day('e.created_at')} <= ?) AND (? IS NULL OR e.tool_id = ?)
      ORDER BY e.id DESC LIMIT 600`, from, from, to, to, tool, tool)
      .filter(e => !tipo || toolKinds[tipo].includes(e.kind))
      .filter(e => locVisible(ctx, e.project_id))
      .filter(e => loc === null || (loc === SEDE ? true : e.project_id === loc))
      .filter(e => !pk || personKey(e) === pk)
      .map(e => ({ key: `e${e.id}`, at: e.created_at, type: e.kind, label: EV_LABEL[e.kind], ref: e.patrimonio,
        items: [{ text: e.tool_name, qty: e.tool_kind === 'quantidade' ? `${e.qty} un` : e.patrimonio }],
        origin: e.kind === 'emprestimo' ? locName(e.owner_loc) : ['devolucao', 'avaria', 'transferencia'].includes(e.kind) ? locName(e.project_id) : e.kind === 'liberacao' ? 'Manutenção' : null,
        dest: e.kind === 'emprestimo' ? locName(e.project_id) : e.kind === 'avaria' ? `Manutenção · ${locName(e.owner_loc)}` : e.kind === 'transferencia' ? 'SEDE' : e.kind === 'chegada' ? (e.project_id ? locName(e.project_id) : 'SEDE') : ['devolucao', 'liberacao'].includes(e.kind) ? locName(e.owner_loc) : null,
        user: e.created_by_name, person: e.person_name, note: e.note, tool_id: e.tool_id }));
  const rows = [...ops, ...evs].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0)).slice(0, 400);
  return { rows, locations: locations(ctx), materials: all('SELECT id, code, name, unit FROM stock_materials ORDER BY name'),
    tools: all('SELECT id, name, patrimonio FROM tools ORDER BY name, patrimonio'), people: [...people(), ...freeNames()] };
}

// Dados para os formulários (locais, pessoas, materiais, sugestões de código)
export function formData(ctx) {
  requireStock(ctx);
  return { locations: locations(ctx), people: people(), materials: all('SELECT id, code, name, unit FROM stock_materials WHERE active = 1 ORDER BY name'),
    units: UNITS, next_material: nextMaterialCode(), next_patrimonio: nextPatrimonio() };
}
