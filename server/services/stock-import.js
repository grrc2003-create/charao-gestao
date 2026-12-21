// Almoxarifado e Ferramentaria: importação por planilha (.xlsx) com prévia.
// Aba "Materiais": código, descrição, unidade e, opcional, saldo inicial em um local (vira uma Entrada por local).
// Aba "Ferramentas": patrimônio (em branco = automático), nome, controle, quantidade, dona (SEDE ou obra) e se já chegou.
// Fotos das ferramentas são incluídas depois, na tela. Com qualquer erro na prévia, nada é importado.
import { all, one, run, tx } from '../db.js';
import { badRequest, forbidden, str } from '../lib/http.js';
import { readXlsxSheets } from '../lib/xlsx.js';
import { writeXlsx } from '../lib/xlsx-write.js';
import { canAccessProject } from '../lib/permissions.js';
import { audit } from './audit.js';
import { canStock, UNITS, nextMaterialCode, nextPatrimonio, moneyOf } from './stock.js';

const MAT_HEAD = ['Código *', 'Descrição *', 'Unidade *', 'Valor unitário (R$) *', 'Saldo inicial', 'Local do saldo'];
const MAT_KEYS = ['code', 'name', 'unit', 'value', 'qty', 'loc'];
const TOOL_HEAD = ['Patrimônio', 'Nome ou descrição *', 'Controle', 'Quantidade', 'Valor (R$) *', 'De quem é', 'Já chegou? *', 'Observação'];
const TOOL_KEYS = ['patrimonio', 'name', 'kind', 'qty', 'value', 'owner', 'arrived', 'note'];
const MAX_ROWS = 3000;
const norm = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const hkey = s => norm(s).replace(/[^a-z0-9]/g, '');
const txt = v => (v === null || v === undefined ? '' : typeof v === 'number' && Number.isInteger(v) ? String(v) : String(v).trim());
const r3 = n => Math.round(n * 1000) / 1000;
const valOf = (v, errors, label, required = false) => { try { return moneyOf(v, label, { required }); } catch (e) { errors.push(e.message); return null; } };
const num = v => {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return v;
  const s = String(v).trim().replace(/\s/g, '');
  const n = Number(/,/.test(s) ? s.replace(/\./g, '').replace(',', '.') : s);
  return Number.isFinite(n) ? n : NaN;
};
function requireStock(ctx) { if (!canStock(ctx.user)) throw forbidden('A seção Almoxarifado e Ferramentaria não está liberada para o seu usuário.'); }

// Locais aceitos na planilha: "SEDE" ou o código da obra (ex.: PRJ-001), só obras liberadas ao usuário
function locIndex(ctx) {
  const m = new Map([['sede', { id: 0, label: 'SEDE' }]]);
  for (const p of all(`SELECT id, code, name, status FROM projects WHERE kind = 'obra' AND status IN ('planejamento','em_andamento','pausado') ORDER BY code`)) {
    if (canAccessProject(ctx.user, p.id, ctx.projects)) m.set(hkey(p.code), { id: p.id, label: `${p.code} · ${p.name}` });
  }
  return m;
}

// ---------- Planilha modelo ----------
export function templateXlsx(ctx) {
  requireStock(ctx);
  const locs = [...locIndex(ctx).values()].map(l => (l.id === 0 ? 'SEDE' : l.label.split(' · ')[0]));
  const n = Math.max(locs.length, UNITS.length, 2);
  const lists = [['Locais (SEDE ou obra)', 'Unidades', 'Controle', 'Já chegou?']];
  for (let i = 0; i < n; i++) lists.push([locs[i] ?? null, UNITS[i] ?? null, ['Individual', 'Por quantidade'][i] ?? null, ['Sim', 'Não'][i] ?? null]);
  const last = MAX_ROWS + 1;
  return writeXlsx([
    { name: 'Materiais', header: true, freeze: true, rows: [MAT_HEAD, ['MAT-001', 'Cimento CP II 50 kg (exemplo: apague esta linha)', 'saco', 38.9, 100, 'SEDE']], widths: [14, 46, 12, 18, 14, 18],
      validations: [{ col: 5, rows: [2, last], source: `Listas!$A$2:$A$${locs.length + 1}` }] },
    { name: 'Ferramentas', header: true, freeze: true, rows: [TOOL_HEAD, ['', 'Furadeira de impacto 650 W (exemplo: apague esta linha)', 'Individual', 1, 459.9, 'SEDE', 'Sim', '']], widths: [14, 46, 16, 12, 14, 16, 12, 34],
      validations: [
        { col: 2, rows: [2, last], source: 'Listas!$C$2:$C$3' },
        { col: 5, rows: [2, last], source: `Listas!$A$2:$A$${locs.length + 1}` },
        { col: 6, rows: [2, last], source: 'Listas!$D$2:$D$3' },
      ] },
    { name: 'Instruções', title: true, widths: [24, 100], styles: { 1: 2 }, rows: [
      ['Almoxarifado e Ferramentaria — importação por planilha'],
      [],
      ['Como usar', 'Preencha as abas "Materiais" e/ou "Ferramentas" a partir da linha 2 (não altere o cabeçalho). Pode usar só uma das abas. Campos com * são obrigatórios.'],
      ['Materiais · Código *', 'Código único do material (ex.: MAT-001). Se o código já existir no sistema, o material é reaproveitado (a unidade precisa ser a mesma).'],
      ['Materiais · Descrição *', 'Nome do material (ex.: Cimento CP II 50 kg).'],
      ['Materiais · Unidade *', `Unidade de medida: ${UNITS.join(', ')} (ou outra, até 12 caracteres).`],
      ['Materiais · Valor unitário *', 'Obrigatório para material novo: valor de referência em R$ por unidade (ex.: 38,90). Para material já cadastrado, em branco mantém o valor atual; preenchido, atualiza.'],
      ['Materiais · Saldo inicial', 'Opcional. Quantidade que já existe no local; vira uma Entrada de material com a observação "Importação de planilha".'],
      ['Materiais · Local do saldo', 'SEDE ou o código da obra (ex.: PRJ-001). Em branco = SEDE.'],
      ['Ferramentas · Patrimônio', 'Código único. Em branco = gerado automaticamente (FER-0001, FER-0002…).'],
      ['Ferramentas · Controle', 'Individual (cada unidade com patrimônio próprio) ou Por quantidade (retornáveis, ex.: escoras). Em branco = Individual.'],
      ['Ferramentas · Quantidade', 'Só para "Por quantidade" (número inteiro). Individual = 1.'],
      ['Ferramentas · Valor *', 'Obrigatório: valor de compra em R$ por unidade (ex.: 459,90).'],
      ['Ferramentas · De quem é', 'SEDE (empresta às obras) ou o código da obra que comprou. Em branco = SEDE.'],
      ['Ferramentas · Já chegou? *', 'Sim = disponível no local. Não = pré-cadastrada, aguardando chegada.'],
      ['Fotos', 'As fotos das ferramentas são incluídas depois, na tela da ferramenta (Editar / trocar foto).'],
      ['Importar', 'Almoxarifado e Ferramentaria › Importar planilha: envie o arquivo, confira a prévia (erros por linha) e confirme. Com erro, nada é importado.'],
    ] },
    { name: 'Listas', header: true, widths: [22, 12, 16, 12], rows: lists },
  ]);
}

// ---------- Leitura e validação ----------
function findSheet(sheets, need) {
  for (const s of sheets) {
    const hi = s.rows.findIndex(r => need.every(k => r.some(v => hkey(v).startsWith(k))));
    if (hi >= 0) return { rows: s.rows, hi, name: s.name };
  }
  return null;
}
const colsOf = (head, HEAD, KEYS) => {
  const col = {};
  head.forEach((v, i) => { const k = HEAD.findIndex(h => hkey(h) === hkey(v)); if (k >= 0 && col[KEYS[k]] === undefined) col[KEYS[k]] = i; });
  return col;
};

function parse(ctx, file) {
  requireStock(ctx);
  if (!file?.data) throw badRequest('Envie a planilha (.xlsx).');
  const fname = str(file.name, { max: 200, label: 'Nome do arquivo' }) || 'planilha.xlsx';
  let sheets;
  try { sheets = readXlsxSheets(Buffer.from(String(file.data).replace(/^data:[^,]*,/, ''), 'base64')); }
  catch (e) { throw badRequest(`${fname}: não foi possível ler a planilha (${e.message}).`); }
  const ms = findSheet(sheets, ['codigo', 'descricao', 'unidade']);
  const ts = findSheet(sheets, ['nomeoudescricao', 'jachegou']);
  if (!ms && !ts) throw badRequest('Não encontrei o cabeçalho das abas "Materiais" ou "Ferramentas" da planilha modelo. Use "Baixar planilha modelo" e não altere o cabeçalho.');
  const locs = locIndex(ctx);
  const locOf = v => (txt(v) ? locs.get(hkey(v)) : locs.get('sede'));
  const materials = [], tools = [];
  if (ms) {
    const col = colsOf(ms.rows[ms.hi], MAT_HEAD, MAT_KEYS);
    const seen = new Map();
    const typed = new Set(ms.rows.slice(ms.hi + 1).map(g => (col.code === undefined ? '' : txt(g[col.code]).toUpperCase())).filter(Boolean));
    let auto = null;
    for (let i = ms.hi + 1; i < ms.rows.length && materials.length < MAX_ROWS; i++) {
      const g = ms.rows[i], v = k => (col[k] === undefined ? null : g[col[k]] ?? null);
      if (!MAT_KEYS.some(k => txt(v(k)))) continue;
      const errors = [], notes = [];
      let code = txt(v('code')).toUpperCase();
      const name = txt(v('name')), unit = txt(v('unit'));
      if (!code) {
        auto = auto ? auto.replace(/\d+$/, d => String(Number(d) + 1).padStart(d.length, '0')) : nextMaterialCode();
        while (seen.has(auto) || typed.has(auto) || one('SELECT 1 FROM stock_materials WHERE code = ?', auto)) auto = auto.replace(/\d+$/, d => String(Number(d) + 1).padStart(d.length, '0'));
        code = auto; notes.push(`código gerado: ${code}`);
      }
      if (code.length > 30) errors.push('Código com mais de 30 caracteres');
      if (!name) errors.push('Descrição em branco'); else if (name.length > 160) errors.push('Descrição com mais de 160 caracteres');
      if (!unit) errors.push('Unidade em branco'); else if (unit.length > 12) errors.push('Unidade com mais de 12 caracteres');
      const q = num(v('qty'));
      if (Number.isNaN(q) || (q !== null && (q < 0 || q > 1e7))) errors.push('Saldo inicial inválido');
      const existing = one('SELECT 1 FROM stock_materials WHERE code = ?', code);
      // Obrigatório para material novo (basta em uma das linhas do mesmo código); em branco num já cadastrado mantém o valor
      const sameCodeHasValue = ms.rows.slice(ms.hi + 1).some(g => col.code !== undefined && txt(g[col.code]).toUpperCase() === code && col.value !== undefined && txt(g[col.value]));
      const value = valOf(v('value'), errors, 'Valor unitário', !existing && !sameCodeHasValue);
      const loc = locOf(v('loc'));
      if (!loc) errors.push(`Local "${txt(v('loc'))}" não encontrado (use SEDE ou o código de uma obra ativa liberada para você)`);
      const exist = one('SELECT * FROM stock_materials WHERE code = ?', code);
      if (exist && unit && exist.unit !== unit) errors.push(`O código ${code} já existe com a unidade "${exist.unit}"`);
      if (exist) notes.push('já cadastrado: só lança o saldo');
      const prev = seen.get(code);
      if (prev && (prev.name !== name || prev.unit !== unit)) errors.push(`Código ${code} repetido na planilha com descrição/unidade diferente (linha ${prev.line})`);
      if (!prev) seen.set(code, { name, unit, line: i + 1 });
      materials.push({ line: i + 1, code, name, unit, value, qty: q && q > 0 ? r3(q) : 0, loc: loc?.id ?? null, loc_label: loc?.label || txt(v('loc')), exists: !!exist, errors, notes });
    }
  }
  if (ts) {
    const col = colsOf(ts.rows[ts.hi], TOOL_HEAD, TOOL_KEYS);
    const used = new Set();
    let auto = null;
    for (let i = ts.hi + 1; i < ts.rows.length && tools.length < MAX_ROWS; i++) {
      const g = ts.rows[i], v = k => (col[k] === undefined ? null : g[col[k]] ?? null);
      if (!TOOL_KEYS.some(k => txt(v(k)))) continue;
      const errors = [], notes = [];
      const name = txt(v('name'));
      if (!name) errors.push('Nome em branco'); else if (name.length > 160) errors.push('Nome com mais de 160 caracteres');
      const kk = hkey(v('kind'));
      const kind = !kk || kk.startsWith('individ') || kk === 'unidade' ? 'unidade' : kk.startsWith('porquant') || kk === 'quantidade' ? 'quantidade' : null;
      if (!kind) errors.push('Controle deve ser Individual ou Por quantidade');
      const q = num(v('qty'));
      let qty = 1;
      if (kind === 'quantidade') { if (!Number.isInteger(q) || q <= 0) errors.push('Quantidade: número inteiro maior que zero'); else qty = q; }
      else if (q !== null && q !== 1 && !Number.isNaN(q)) notes.push('individual: quantidade considerada 1');
      const value = valOf(v('value'), errors, 'Valor', true);
      const owner = locOf(v('owner'));
      if (!owner) errors.push(`"De quem é": "${txt(v('owner'))}" não encontrado (SEDE ou código de uma obra ativa)`);
      const ak = hkey(v('arrived'));
      const arrived = ['sim', 's', 'yes'].includes(ak) ? true : ['nao', 'n', 'no', 'aindanao'].includes(ak) ? false : null;
      if (arrived === null) errors.push('Já chegou? deve ser Sim ou Não');
      let pat = txt(v('patrimonio')).toUpperCase();
      if (!pat) {
        auto = auto ? auto.replace(/\d+$/, d => String(Number(d) + 1).padStart(d.length, '0')) : nextPatrimonio();
        while (used.has(auto) || one('SELECT 1 FROM tools WHERE patrimonio = ?', auto)) auto = auto.replace(/\d+$/, d => String(Number(d) + 1).padStart(d.length, '0'));
        pat = auto; notes.push(`patrimônio gerado: ${pat}`);
      } else {
        if (pat.length > 30) errors.push('Patrimônio com mais de 30 caracteres');
        if (one('SELECT 1 FROM tools WHERE patrimonio = ?', pat)) errors.push(`Patrimônio ${pat} já existe no sistema`);
        if (used.has(pat)) errors.push(`Patrimônio ${pat} repetido na planilha`);
      }
      used.add(pat);
      const note = txt(v('note'));
      if (note.length > 500) errors.push('Observação muito longa');
      tools.push({ line: i + 1, patrimonio: pat, name, kind, qty, value, owner: owner?.id ?? null, owner_label: owner?.label || txt(v('owner')), arrived, note, errors, notes });
    }
  }
  if (!materials.length && !tools.length) throw badRequest('A planilha não tem linhas preenchidas em "Materiais" nem em "Ferramentas".');
  const errs = [...materials, ...tools].filter(r => r.errors.length).length;
  return { file: fname, materials, tools,
    totals: { materials: materials.length, new_materials: new Set(materials.filter(m => !m.exists).map(m => m.code)).size, balances: materials.filter(m => m.qty > 0).length,
      tools: tools.length, units: tools.reduce((a, t) => a + (t.qty || 0), 0), errors: errs,
      materials_value: Math.round(materials.reduce((a, m) => a + (m.value && m.qty ? m.value * m.qty : 0), 0) * 100) / 100,
      tools_value: Math.round(tools.reduce((a, t) => a + (t.value ? t.value * (t.qty || 0) : 0), 0) * 100) / 100 } };
}

export const previewImport = (ctx, body) => parse(ctx, body?.file);

export function applyImport(ctx, body, ip) {
  const p = parse(ctx, body?.file);
  if (p.totals.errors) throw badRequest(`A planilha tem ${p.totals.errors} linha(s) com erro. Corrija e envie de novo: nada foi importado.`);
  const key = /^[A-Za-z0-9-]{8,64}$/.test(String(body?.request_key || '')) ? body.request_key : null;
  if (key && one('SELECT 1 FROM stock_ops WHERE request_key = ?', key)) return { duplicate: true };
  return tx(() => {
    const ids = new Map();
    for (const m of p.materials) {
      if (ids.has(m.code)) continue;
      const ex = one('SELECT id FROM stock_materials WHERE code = ?', m.code);
      const value = p.materials.filter(x => x.code === m.code && x.value !== null).map(x => x.value).pop() ?? null;
      if (ex && value !== null) run('UPDATE stock_materials SET unit_value = ? WHERE id = ?', value, ex.id);
      ids.set(m.code, ex ? ex.id : Number(run('INSERT INTO stock_materials (code, name, unit, unit_value, created_by) VALUES (?,?,?,?,?)', m.code, m.name, m.unit, value, ctx.user.id).lastInsertRowid));
    }
    // Saldo inicial: uma Entrada por local, com todos os materiais daquele local
    const byLoc = new Map();
    for (const m of p.materials.filter(x => x.qty > 0)) {
      const arr = byLoc.get(m.loc) || [];
      arr.push(m);
      byLoc.set(m.loc, arr);
    }
    let first = true, entries = 0;
    for (const [loc, list] of byLoc) {
      const op = Number(run(`INSERT INTO stock_ops (kind, to_loc, note, request_key, created_by) VALUES ('entrada', ?, ?, ?, ?)`, loc, `Importação de planilha (${p.file})`, first ? key : null, ctx.user.id).lastInsertRowid);
      first = false; entries++;
      for (const m of list) {
        run('INSERT INTO stock_op_lines (op_id, material_id, qty, unit_value) VALUES (?,?,?,?)', op, ids.get(m.code), m.qty, m.value);
        run(`INSERT INTO stock_ledger (op_id, material_id, loc, bucket, qty) VALUES (?,?,?, 'disp', ?)`, op, ids.get(m.code), loc, m.qty);
      }
    }
    for (const t of p.tools) {
      const id = Number(run(`INSERT INTO tools (kind, name, patrimonio, owner_loc, unit_value, total_qty, arrived_at, note, created_by) VALUES (?,?,?,?,?,?,?,?,?)`,
        t.kind, t.name, t.patrimonio, t.owner, t.value, t.qty, t.arrived ? new Date().toISOString() : null, t.note || null, ctx.user.id).lastInsertRowid);
      run(`INSERT INTO tool_events (tool_id, kind, qty, project_id, note, created_by) VALUES (?, 'cadastro', ?, ?, ?, ?)`, id, t.qty, t.owner || null,
        `Importação de planilha · ${t.owner ? `da obra ${t.owner_label}` : 'da SEDE'} · ${t.arrived ? 'disponível' : 'pré-cadastrada, aguardando chegada'}`, ctx.user.id);
    }
    const res = { materials: ids.size, new_materials: p.totals.new_materials, entries, tools: p.tools.length };
    audit(ctx.user.id, 'stock_import', null, 'Importação de planilha do almoxarifado', { arquivo: p.file, ...res }, ip);
    return res;
  });
}
