// Almoxarifado e Ferramentaria (Gestão de Obras): Resumo (SEDE e obras), Almoxarifado (materiais),
// Ferramentaria (foto, empréstimo, devolução, manutenção) e Movimentações (histórico).
import { html, api, icon, fmtDate, fmtDateTime, plural, todayISO } from '../core.js';
import { toast, sheet, readImages, fileInput } from '../ui.js';
import { pageHead } from './shared.js';

const TABS = [['resumo', 'Resumo'], ['materiais', 'Almoxarifado'], ['ferramentas', 'Ferramentaria'], ['movimentacoes', 'Movimentações']];
const TOOL_ST = { disponivel: ['Disponível na SEDE', '#1F6B41'], emprestada: ['Emprestada', '#2F5F8A'], manutencao: ['Em manutenção', '#B7791F'], pre: ['Pré-cadastrada — aguardando chegada', '#707E8B'], baixada: ['Baixada', '#5D6670'] };
const SHIP_ST = { transito: ['Em trânsito', '#2F5F8A'], parcial: ['Recebida parcialmente', '#B7791F'], recebida: ['Recebida', '#1F6B41'], cancelada: ['Devolvida à origem', '#707E8B'] };
const OP_TYPES = [['entrada', 'Entrada'], ['remessa', 'Transferência'], ['recebimento', 'Recebimento'], ['consumo', 'Saída para consumo'], ['sobra', 'Devolução de sobra'], ['estorno', 'Estorno'],
  ['cadastro', 'Cadastro/chegada de ferramenta'], ['emprestimo', 'Empréstimo'], ['devolucao', 'Devolução de ferramenta'], ['avaria', 'Devolução com avaria'], ['transferencia', 'Ferramenta transferida para a SEDE'], ['liberacao', 'Liberação da manutenção']];

const nf = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 3 });
const q = n => nf.format(n || 0);
const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const brl = v => (v === null || v === undefined ? '—' : BRL.format(v));
const moneyIn = v => (v === null || v === undefined ? '' : Number(v).toFixed(2).replace('.', ','));
const tag = (label, color) => html`<span class="badge stk-badge" style="--c:${color};--bg-c:color-mix(in srgb, ${color} 10%, #fff)"><i aria-hidden="true">●</i>${label}</span>`;
const key = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`);
const locParam = id => (Number(id) === 0 ? 'sede' : String(id));
const locLabel = l => (l.sede ? 'SEDE' : `${l.code} · ${l.name}`);
const locOptions = (locs, sel, { obrasOnly = false, activeOnly = false, blank = 'Escolha…' } = {}) => html`<option value="">${blank}</option>${locs.filter(l => (!obrasOnly || !l.sede) && (!activeOnly || l.sede || l.active)).map(l => html`<option value="${locParam(l.id)}" ${String(sel) === locParam(l.id) ? 'selected' : ''}>${locLabel(l)}</option>`)}`;
const peopleOptions = (people, sel = '', blank = 'Escolha…', { other = true } = {}) => {
  const team = people.filter(p => p.key.startsWith('u:')), field = people.filter(p => p.key.startsWith('w:')), free = people.filter(p => p.key.startsWith('n:'));
  return html`<option value="">${blank}</option><optgroup label="Equipe">${team.map(p => html`<option value="${p.key}" ${sel === p.key ? 'selected' : ''}>${p.name}${p.sub ? ` — ${p.sub}` : ''}</option>`)}</optgroup>
    ${field.length ? html`<optgroup label="Folha de Campo">${field.map(p => html`<option value="${p.key}" ${sel === p.key ? 'selected' : ''}>${p.name}${p.sub ? ` — ${p.sub}` : ''}</option>`)}</optgroup>` : ''}
    ${free.length ? html`<optgroup label="Não cadastradas">${free.map(p => html`<option value="${p.key}" ${sel === p.key ? 'selected' : ''}>${p.name}</option>`)}</optgroup>` : ''}
    ${other ? html`<option value="outro">Outra pessoa (não cadastrada)…</option>` : ''}`;
};
// Campo de pessoa: lista (equipe e Folha de Campo) + opção de digitar o nome de quem não está cadastrado
const personField = (id, label, people, required = false) => html`<div class="field"><label class="${required ? 'req' : ''}" for="${id}">${label}</label>
  <select id="${id}" name="person" data-person ${required ? 'required' : ''}>${peopleOptions(people)}</select>
  <input type="text" name="person_name" maxlength="120" placeholder="Nome de quem não está cadastrado" aria-label="Nome da pessoa não cadastrada" class="stk-pname" hidden></div>`;
document.addEventListener('change', e => {
  if (!e.target.matches?.('select[data-person]')) return;
  const inp = e.target.parentElement.querySelector('[name=person_name]');
  inp.hidden = e.target.value !== 'outro';
  if (!inp.hidden) inp.focus();
});
const seg = (name, opts) => html`<div class="segmented" role="radiogroup">${opts.map(([v, l, s]) => html`<label><input type="radio" name="${name}" value="${v}">${l}${s ? html`<small>${s}</small>` : ''}</label>`)}</div>`;
const lastSheet = () => document.querySelector('.sheet-backdrop:last-child');

export async function view({ query, setQuery, render, state }) {
  if (!state.meta?.can?.stock) throw new Error('A seção Almoxarifado e Ferramentaria não está liberada para o seu usuário.');
  const tab = TABS.some(t => t[0] === query.get('aba')) ? query.get('aba') : 'resumo';
  const local = query.get('local') || '';
  const go = (aba, loc = '') => { setQuery({ aba, local: loc || null, q: null, situacao: null }); render(); };
  // Filtros: muda só o que foi pedido e mantém a aba e os outros filtros do endereço atual
  const setQ = obj => setQuery({ ...Object.fromEntries(new URLSearchParams(location.hash.split('?')[1] || '')), ...obj });
  const ctx = { query, setQuery: setQ, render, local, go };
  const body = tab === 'resumo' ? await resumo(ctx) : tab === 'materiais' ? await materiais(ctx) : tab === 'ferramentas' ? await ferramentas(ctx) : await movimentacoes(ctx);
  return {
    title: 'Almoxarifado e Ferramentaria',
    html: html`
      ${pageHead({ eyebrow: 'Gestão de Obras', title: 'Almoxarifado e Ferramentaria', sub: 'Materiais e ferramentas da SEDE e de cada obra.', actions: html`<button type="button" class="btn btn-ghost" data-import>${icon('file')}Importar planilha</button>${body.actions || ''}` })}
      <div class="tabs" role="tablist">${TABS.map(([k, l]) => html`<button type="button" role="tab" data-tab="${k}" aria-selected="${tab === k}">${l}</button>`)}</div>
      ${body.html}`,
    mount(root) {
      root.querySelectorAll('[data-tab]').forEach(b => b.addEventListener('click', () => go(b.dataset.tab, b.dataset.tab === 'resumo' || b.dataset.tab === 'movimentacoes' ? '' : local)));
      root.querySelector('[data-import]').addEventListener('click', async () => { if (await importSheet()) render(); });
      root.querySelectorAll('[data-go]').forEach(b => b.addEventListener('click', () => go(b.dataset.go, b.dataset.loc)));
      body.mount?.(root);
    },
  };
}

// Filtros de local: SEDE e obras que já tiveram registro do módulo (mantém a que estiver selecionada)
const filterLocs = (locs, cur = '') => locs.filter(l => l.sede || l.used || (cur && String(locParam(l.id)) === String(cur)));

// ---------- Importação por planilha (materiais e ferramentas) ----------
const readB64 = f => new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(',')[1]); fr.onerror = () => rej(new Error(`Não foi possível ler ${f.name}.`)); fr.readAsDataURL(f); });
async function downloadTemplate() {
  const r = await fetch('/api/almox/import/template', { credentials: 'same-origin', headers: { 'X-Requested-With': 'charao-app' } });
  if (!r.ok) throw new Error('Não foi possível gerar a planilha modelo.');
  const url = URL.createObjectURL(await r.blob());
  const a = Object.assign(document.createElement('a'), { href: url, download: 'almoxarifado-modelo.xlsx' });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
const rowSt = r => (r.errors.length ? html`<span class="stk-imp-err">${r.errors.join('; ')}</span>` : html`<span class="stk-imp-ok">OK</span>${r.notes.length ? html` <small class="muted">${r.notes.join('; ')}</small>` : ''}`);
function importPreview(p) {
  const t = p.totals;
  return html`<div class="stk-imp-tiles">
      <div><b>${t.materials}</b><span>linha(s) de material · ${t.new_materials} novo(s) · ${t.balances} com saldo inicial${t.materials_value ? ` · ${brl(t.materials_value)} em saldo` : ''}</span></div>
      <div><b>${t.tools}</b><span>ferramenta(s) · ${t.units} unidade(s)${t.tools_value ? ` · ${brl(t.tools_value)}` : ''}</span></div>
      <div class="${t.errors ? 'is-err' : ''}"><b>${t.errors}</b><span>${t.errors ? 'linha(s) com erro: corrija na planilha e envie de novo' : 'sem erros'}</span></div></div>
    ${p.materials.length ? html`<h3 class="stk-h3">Materiais</h3><div class="table-wrap"><table class="table stk-imp-t"><thead><tr><th>Linha</th><th>Código</th><th>Descrição</th><th>Un.</th><th class="num">Valor unit.</th><th class="num">Saldo inicial</th><th>Local</th><th>Situação</th></tr></thead>
      <tbody>${p.materials.map(m => html`<tr class="${m.errors.length ? 'is-err' : ''}"><td>${m.line}</td><td class="mono">${m.code}</td><td>${m.name}</td><td>${m.unit}</td><td class="num">${brl(m.value)}</td><td class="num">${m.qty ? q(m.qty) : '—'}</td><td>${m.qty ? m.loc_label : '—'}</td><td>${rowSt(m)}</td></tr>`)}</tbody></table></div>` : ''}
    ${p.tools.length ? html`<h3 class="stk-h3">Ferramentas</h3><div class="table-wrap"><table class="table stk-imp-t"><thead><tr><th>Linha</th><th>Patrimônio</th><th>Nome</th><th>Controle</th><th class="num">Qtd.</th><th class="num">Valor</th><th>De quem é</th><th>Chegou?</th><th>Situação</th></tr></thead>
      <tbody>${p.tools.map(r => html`<tr class="${r.errors.length ? 'is-err' : ''}"><td>${r.line}</td><td class="mono">${r.patrimonio}</td><td>${r.name}</td><td>${r.kind === 'quantidade' ? 'Por quantidade' : r.kind ? 'Individual' : '—'}</td><td class="num">${r.qty}</td><td class="num">${brl(r.value)}</td><td>${r.owner_label}</td><td>${r.arrived === null ? '—' : r.arrived ? 'Sim' : 'Não'}</td><td>${rowSt(r)}</td></tr>`)}</tbody></table></div>` : ''}`;
}
async function importSheet() {
  const rk = key();
  let payload = null, pv = null;
  const p = sheet({
    title: 'Importar materiais e ferramentas', wide: true, submitLabel: 'Importar',
    body: html`<p class="muted" style="margin-top:0">Use a planilha modelo: aba <b>Materiais</b> (código, descrição, unidade, valor unitário e, se quiser, saldo inicial em um local) e aba <b>Ferramentas</b> (patrimônio, nome, controle, quantidade, valor, de quem é e se já chegou). Pode preencher só uma das abas.</p>
      <div class="stk-actions"><button type="button" class="btn btn-ghost btn-sm" data-tpl>${icon('file')}Baixar planilha modelo</button>
        <label class="btn btn-primary btn-sm">${icon('file')}Escolher planilha (.xlsx)<input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" hidden data-file></label></div>
      <div data-pv><p class="muted">Escolha o arquivo para ver a prévia. Nada é gravado antes de você confirmar.</p></div>`,
    onSubmit: () => {
      if (!pv) throw new Error('Escolha a planilha e confira a prévia.');
      if (pv.totals.errors) throw new Error('Corrija as linhas com erro na planilha e envie de novo: nada foi importado.');
      return api('/almox/import', { method: 'POST', body: { file: payload, request_key: rk } });
    },
  });
  const box = lastSheet();
  box.querySelector('[data-tpl]').addEventListener('click', () => downloadTemplate().catch(e => toast(e.message, 'err')));
  box.querySelector('[data-file]').addEventListener('change', async e => {
    const f = e.target.files?.[0];
    if (!f) return;
    const pvBox = box.querySelector('[data-pv]');
    pvBox.innerHTML = '<p class="muted">Lendo a planilha…</p>';
    try {
      payload = { name: f.name, data: await readB64(f) };
      pv = await api('/almox/import/preview', { method: 'POST', body: { file: payload } });
      pvBox.innerHTML = `<p class="muted"><b>${f.name.replace(/[<>&]/g, '')}</b></p>${importPreview(pv)}`;
    } catch (err) { pv = null; pvBox.innerHTML = ''; toast(err.message, 'err'); }
    e.target.value = '';
  });
  const r = await p;
  if (r) toast(r.duplicate ? 'Esta planilha já tinha sido importada.' : `Importado: ${plural(r.materials, 'material', 'materiais')}${r.entries ? ` (saldo inicial em ${plural(r.entries, 'local', 'locais')})` : ''} e ${plural(r.tools, 'ferramenta', 'ferramentas')}.`);
  return r;
}

// ---------- Resumo ----------
async function resumo({ render }) {
  const d = await api('/almox/summary');
  const matList = (ms, loc) => {
    const avail = ms.filter(m => m.qty > 0);
    return avail.length ? html`<ul class="stk-mini">${avail.slice(0, 5).map(m => html`<li><span>${m.name}</span><b>${q(m.qty)} <small>${m.unit}</small></b></li>`)}</ul>
      ${avail.length > 5 ? html`<button type="button" class="link-btn" data-go="materiais" data-loc="${loc}">+ ${plural(avail.length - 5, 'material', 'materiais')} · ver saldo completo</button>` : ''}`
      : html`<p class="muted stk-empty">Nenhum material disponível.</p>`;
  };
  const stat = (n, label, color) => html`<div class="stk-stat" style="--c:${color}"><b>${n}</b><span>${label}</span></div>`;
  const card = c => {
    const loc = locParam(c.id);
    const transit = c.materials.filter(m => m.transit > 0);
    return html`<section class="card stk-card ${c.sede ? 'is-sede' : ''}">
      <header class="stk-card-h"><div><h2>${c.sede ? 'SEDE' : c.code}</h2>${c.sede ? html`<small>Depósito central</small>` : html`<small>${c.name}</small>`}</div>
        ${c.pending_in ? tag(`${plural(c.pending_in, 'transferência', 'transferências')} a receber`, '#2F5F8A') : ''}${c.transit_out ? tag(`${plural(c.transit_out, 'enviada', 'enviadas')}, aguardando o destino`, '#707E8B') : ''}</header>
      <div class="stk-sec"><h3>Materiais disponíveis${c.stock_value || c.no_value ? html` <span class="stk-val">${brl(c.stock_value)} em estoque${c.no_value ? html` <small>(${plural(c.no_value, 'material sem valor', 'materiais sem valor')})</small>` : ''}</span>` : ''}</h3>${matList(c.materials, loc)}
        ${transit.length ? html`<p class="stk-note">${icon('move')}Em trânsito para ${c.sede ? 'a SEDE' : 'a obra'}: ${transit.map(m => `${m.name} ${q(m.transit)} ${m.unit}`).join(' · ')}</p>` : ''}</div>
      <div class="stk-sec"><h3>Ferramentas</h3>
        ${c.sede ? html`<div class="stk-stats">${stat(c.tools.disponivel, 'disponíveis para empréstimo', '#1F6B41')}${stat(c.tools.emprestada, 'emprestadas às obras', '#2F5F8A')}${stat(c.tools.manutencao, 'em manutenção', '#B7791F')}${stat(c.tools.pre, 'pré-cadastradas, aguardando chegada', '#707E8B')}</div>
            ${c.tools.vencida ? html`<p class="stk-alert">${icon('alert')}${plural(c.tools.vencida, 'ferramenta com devolução vencida', 'ferramentas com devolução vencida')}</p>` : ''}`
          : html`<div class="stk-stats">${stat(c.tools.emprestada, 'ferramentas da SEDE sob responsabilidade da obra', '#2F5F8A')}${stat(c.own_tools.total, 'próprias da obra (compradas por ela)', '#6B5A3E')}</div>
            ${c.own_tools.pre ? html`<p class="stk-note">${icon('clock')}${plural(c.own_tools.pre, 'ferramenta própria aguardando chegada', 'ferramentas próprias aguardando chegada')}</p>` : ''}
            ${c.tools.vencida ? html`<p class="stk-alert">${icon('alert')}${plural(c.tools.vencida, 'com devolução vencida', 'com devolução vencida')}</p>` : ''}`}
        ${c.transit_out ? html`<p class="stk-note">${icon('move')}${plural(c.transit_out, 'transferência despachada aguarda', 'transferências despachadas aguardam')} confirmação do destino.</p>` : ''}
        ${c.pending_in ? html`<p class="stk-note">${icon('move')}${c.sede ? 'A SEDE' : 'A obra'} precisa receber ${plural(c.pending_in, 'transferência', 'transferências')} de material.</p>` : ''}
      </div>
      <footer class="stk-card-f"><button type="button" class="btn btn-ghost btn-sm" data-go="materiais" data-loc="${loc}">Ver materiais</button><button type="button" class="btn btn-ghost btn-sm" data-go="ferramentas" data-loc="${loc}">Ver ferramentas</button></footer>
    </section>`;
  };
  return {
    actions: html`<button type="button" class="btn btn-ghost" data-op="remessa">${icon('move')}Transferência</button><button type="button" class="btn btn-primary" data-op="entrada">${icon('plus')}Entrada de material</button>`,
    html: html`<div class="stk-cards">${d.cards.map(card)}</div>
      <p class="hint">Aparecem aqui e nos filtros a SEDE e as obras que já tiveram algum material ou ferramenta registrado. Uma obra nova entra no primeiro lançamento (entrada, transferência, empréstimo ou ferramenta própria): nos formulários de lançamento aparecem todas as obras ativas.</p>`,
    mount(root) { bindOps(root, render); },
  };
}

// ---------- Formulários de material ----------
function bindOps(root, render, data = null) {
  root.querySelectorAll('[data-op]').forEach(b => b.addEventListener('click', async () => {
    const d = data || await api('/almox/materials');
    if (await opSheet(b.dataset.op, d, { loc: b.dataset.loc || '' })) render();
  }));
}
const lineRow = (mats, sel = '', qty = '', withValue = false) => html`<div class="stk-line ${withValue ? 'has-val' : ''}"><select name="l_mat" aria-label="Material"><option value="">Material…</option>${mats.map(m => html`<option value="${m.id}" data-unit="${m.unit}" ${String(sel) === String(m.id) ? 'selected' : ''}>${m.code} · ${m.name} (${m.unit})</option>`)}</select>
  <input name="l_qty" inputmode="decimal" placeholder="Qtd." aria-label="Quantidade" value="${qty}"><span class="stk-unit"></span>${withValue ? html`<input name="l_val" inputmode="decimal" placeholder="Valor unit. (R$)" aria-label="Valor unitário (R$)">` : ''}<button type="button" class="icon-btn" data-rm aria-label="Remover linha">✕</button><small class="stk-has"></small></div>`;
const readFormLines = form => [...form.querySelectorAll('.stk-line')].map(r => ({ material_id: r.querySelector('[name=l_mat]').value, qty: r.querySelector('[name=l_qty]').value.replace(',', '.'), unit_value: r.querySelector('[name=l_val]')?.value || undefined }))
  .filter(l => l.material_id || l.qty);

export async function opSheet(kind, d, { loc = '', parent = null } = {}) {
  const mats = d.materials.filter(m => m.active !== 0);
  const locs = d.locations;
  const title = { entrada: 'Entrada de material', remessa: 'Transferência entre depósitos', consumo: 'Saída para consumo', sobra: 'Devolução de sobra' }[kind];
  const rk = key();
  const sobraOpts = d.consumos || [];
  const fields = {
    entrada: html`<div class="field"><label class="req" for="o-to">Local que recebeu</label><select id="o-to" name="to_loc" data-src-loc>${locOptions(locs, loc)}</select></div>`,
    remessa: html`<div class="form-row"><div class="field"><label class="req" for="o-from">Origem</label><select id="o-from" name="from_loc">${locOptions(locs, loc || 'sede')}</select></div>
      <div class="field"><label class="req" for="o-to">Destino</label><select id="o-to" name="to_loc">${locOptions(locs, '', { activeOnly: true })}</select></div></div>
      <p class="hint" style="margin:0">SEDE → obra, obra → SEDE ou obra → obra. Sai do saldo da origem ao despachar e fica <b>Em trânsito</b> até o destino conferir o recebimento.</p>`,
    consumo: html`<div class="form-row"><div class="field"><label class="req" for="o-from">Depósito de origem</label><select id="o-from" name="from_loc" data-src-loc>${locOptions(locs, loc)}</select></div>
      <div class="field"><label class="req" for="o-cons">Obra que usou</label><select id="o-cons" name="consumer_project_id">${locOptions(locs, loc === 'sede' ? '' : loc, { obrasOnly: true })}</select></div></div>
      ${personField('o-p', 'Quem recebeu', d.people, true)}`,
    sobra: html`<div class="field"><label class="req" for="o-par">Saída para consumo de origem</label><select id="o-par" name="parent_id"><option value="">Escolha…</option>${sobraOpts.map(o => html`<option value="${o.id}" ${parent === o.id ? 'selected' : ''}>#${o.id} · ${fmtDate(o.created_at.slice(0, 10))} · ${o.consumer_name}${o.person_name ? ` · ${o.person_name}` : ''}</option>`)}</select>
        ${sobraOpts.length ? '' : html`<span class="hint">Nenhuma saída para consumo com saldo a devolver.</span>`}</div>
      <div class="form-row"><div class="field"><label class="req" for="o-to">Depósito que recebeu a sobra</label><select id="o-to" name="to_loc">${locOptions(locs, '')}</select></div>
      ${personField('o-p', 'Quem devolveu', d.people)}</div>`,
  }[kind];
  const p = sheet({
    title, wide: true, submitLabel: { entrada: 'Registrar entrada', remessa: 'Despachar transferência', consumo: 'Registrar saída', sobra: 'Registrar devolução' }[kind],
    body: html`${fields}
      <fieldset class="fieldset"><legend>Materiais</legend><div class="stk-lines">${kind === 'sobra' ? '' : lineRow(mats, '', '', kind === 'entrada')}</div>
        ${kind === 'entrada' ? html`<p class="hint" style="margin:4px 0 0">Valor unitário pago: vem preenchido com o valor de referência; se mudar, passa a ser a nova referência do material.</p>` : ''}
        ${kind === 'sobra' ? '' : html`<button type="button" class="btn btn-ghost btn-sm" data-add>${icon('plus')}Adicionar material</button>`}
        ${kind === 'sobra' || mats.length ? '' : html`<p class="hint">Cadastre os materiais em Almoxarifado → Novo material.</p>`}</fieldset>
      <div class="field"><label for="o-n">Observação</label><textarea id="o-n" name="note" rows="2" maxlength="500" placeholder="${kind === 'entrada' ? 'Ex.: nota fiscal 1234, fornecedor' : ''}"></textarea></div>`,
    onSubmit: (v, form) => api('/almox/ops', { method: 'POST', body: { ...v, kind, request_key: rk, lines: readFormLines(form) } }),
  });
  const form = lastSheet().querySelector('form');
  const box = form.querySelector('.stk-lines');
  const srcLoc = () => {
    if (kind === 'remessa' || kind === 'consumo') return form.querySelector('[name=from_loc]').value;
    return null;
  };
  const refresh = () => {
    const src = srcLoc();
    box.querySelectorAll('.stk-line').forEach(r => {
      const m = mats.find(x => String(x.id) === r.querySelector('[name=l_mat]').value);
      r.querySelector('.stk-unit').textContent = m ? m.unit : '';
      const val = r.querySelector('[name=l_val]');
      if (val && m && !val.value && m.unit_value) val.value = moneyIn(m.unit_value); // sugere o valor de referência
      const has = src !== null && m ? (m.disp?.[src === 'sede' ? 0 : src] || 0) : null;
      r.querySelector('.stk-has').textContent = has !== null && m && src !== '' ? `Disponível na origem${src === 'sede' ? ' (SEDE)' : ''}: ${q(has)} ${m.unit}` : '';
    });
  };
  form.addEventListener('change', refresh);
  form.addEventListener('click', e => {
    if (e.target.closest('[data-add]')) { box.insertAdjacentHTML('beforeend', lineRow(mats, '', '', kind === 'entrada').toString()); refresh(); }
    if (e.target.closest('[data-rm]') && box.children.length > 1) { e.target.closest('.stk-line').remove(); refresh(); }
  });
  if (kind === 'consumo') form.querySelector('[name=from_loc]').addEventListener('change', e => { const c = form.querySelector('[name=consumer_project_id]'); if (e.target.value !== 'sede' && !c.value) c.value = e.target.value; });
  if (kind === 'sobra') {
    const par = form.querySelector('[name=parent_id]');
    const fill = () => {
      const o = sobraOpts.find(x => String(x.id) === par.value);
      box.innerHTML = o ? o.lines.filter(l => l.open > 0).map(l => html`<div class="stk-line"><input type="hidden" name="l_mat" value="${l.material_id}"><span class="stk-lname">${l.name}</span>
        <input name="l_qty" inputmode="decimal" placeholder="0" aria-label="Sobra de ${l.name}"><span class="stk-unit">${l.unit}</span><small class="stk-has">Entregue e ainda em consumo: ${q(l.open)} ${l.unit}</small></div>`).join('') : '<p class="muted">Escolha a saída para consumo.</p>';
      if (o) { const to = form.querySelector('[name=to_loc]'); if (!to.value) to.value = locParam(o.from_loc); }
    };
    par.addEventListener('change', fill);
    fill();
  }
  refresh();
  const r = await p;
  if (r) toast(r.duplicate ? 'Este lançamento já tinha sido registrado.' : `${title}: registrado.`);
  return r;
}

async function materialSheet(d, m = null) {
  const r = await sheet({
    title: m ? `Material ${m.code}` : 'Novo material', submitLabel: m ? 'Salvar' : 'Cadastrar material',
    body: html`<div class="form-row"><div class="field"><label class="req" for="m-c">Código</label><input id="m-c" name="code" maxlength="30" required value="${m ? m.code : d.next_code}"></div>
      <div class="field"><label class="req" for="m-u">Unidade de medida</label><input id="m-u" name="unit" maxlength="12" required list="m-units" value="${m ? m.unit : ''}" placeholder="saco, m, un…"><datalist id="m-units">${d.units.map(u => html`<option value="${u}">`)}</datalist></div></div>
      <div class="field"><label class="req" for="m-n">Descrição</label><input id="m-n" name="name" maxlength="160" required value="${m ? m.name : ''}" placeholder="Ex.: Cimento CP II 50 kg"></div>
      <div class="field"><label class="req" for="m-v">Valor unitário (R$)</label><input id="m-v" name="unit_value" inputmode="decimal" required value="${m ? moneyIn(m.unit_value) : ''}" placeholder="Ex.: 38,90"><span class="hint">Atualizado pelo valor informado na entrada.</span></div>
      ${m ? html`<p class="hint">A unidade de medida só muda enquanto o material não tem movimentação.</p>` : ''}`,
    onSubmit: v => api(m ? `/almox/materials/${m.id}` : '/almox/materials', { method: m ? 'PUT' : 'POST', body: v }),
  });
  if (r) toast(m ? 'Material alterado.' : 'Material cadastrado.');
  return r;
}

async function receiveSheet(s, d) {
  const rk = key();
  const r = await sheet({
    title: `Conferir transferência #${s.id}`, wide: true, submitLabel: 'Confirmar recebimento',
    body: html`<p class="muted" style="margin-top:0">${s.from_name} → ${s.to_name} · despachada em ${fmtDateTime(s.created_at)}. Informe o que chegou de fato: só o recebido entra no saldo do destino; a diferença continua pendente de conferência.</p>
      <div class="table-wrap"><table class="data stk-t"><thead><tr><th>Material</th><th class="num">Enviado</th><th class="num">Já recebido</th><th class="num">Pendente</th><th class="num">Recebido agora</th></tr></thead>
        <tbody>${s.lines.filter(l => l.pending > 0).map(l => html`<tr class="stk-line"><td>${l.name}<input type="hidden" name="l_mat" value="${l.material_id}"></td><td class="num">${q(l.sent)} ${l.unit}</td><td class="num">${q(l.received)}</td><td class="num"><b>${q(l.pending)}</b></td>
          <td class="num"><input name="l_qty" inputmode="decimal" value="${String(l.pending).replace('.', ',')}" aria-label="Recebido de ${l.name}" class="stk-qin"> ${l.unit}</td></tr>`)}</tbody></table></div>
      ${personField('r-p', 'Quem conferiu na obra', d.people)}
      <div class="field"><label for="r-n">Observação</label><textarea id="r-n" name="note" rows="2" maxlength="500" placeholder="Ex.: 2 sacos rasgados, aguardando reposição"></textarea></div>`,
    onSubmit: (v, form) => api(`/almox/shipments/${s.id}/receive`, { method: 'POST', body: { ...v, request_key: rk, lines: readFormLines(form) } }),
  });
  if (r) toast(r.pending > 0 ? 'Recebimento registrado. A diferença continua pendente de conferência.' : 'Transferência recebida por completo.');
  return r;
}

async function reverseSheet(opId, label) {
  const r = await sheet({
    title: label, danger: true, submitLabel: label,
    body: html`<p class="muted" style="margin-top:0">O lançamento original continua no histórico, marcado como estornado, e o movimento contrário é registrado.</p>
      <div class="field"><label class="req" for="rv-n">Motivo</label><textarea id="rv-n" name="note" rows="2" maxlength="500" required></textarea></div>`,
    onSubmit: v => api(`/almox/ops/${opId}/reverse`, { method: 'POST', body: v }),
  });
  if (r) toast('Estorno registrado.');
  return r;
}

const shipCard = s => html`<li class="stk-ship"><div class="stk-ship-h"><b>Transferência #${s.id}</b>${tag(SHIP_ST[s.status][0], SHIP_ST[s.status][1])}<span class="muted">${s.from_name} → ${s.to_name} · ${fmtDateTime(s.created_at)}${s.created_by_name ? ` · ${s.created_by_name}` : ''}</span></div>
  <ul class="stk-ship-l">${s.lines.map(l => html`<li><span>${l.name}</span><span>enviado ${q(l.sent)} ${l.unit}</span><span>recebido ${q(l.received)}</span>${l.pending > 0 ? html`<b class="stk-pend">pendente ${q(l.pending)}</b>` : ''}${l.returned > 0 ? html`<span class="muted">devolvido à origem ${q(l.returned)}</span>` : ''}</li>`)}</ul>
  ${s.status === 'transito' || s.status === 'parcial' ? html`<div class="stk-ship-a"><button type="button" class="btn btn-primary btn-sm" data-receive="${s.id}">${icon('check')}Conferir recebimento</button><button type="button" class="btn btn-ghost btn-sm" data-ship-back="${s.id}">Devolver pendente à origem</button></div>` : ''}</li>`;

// ---------- Almoxarifado ----------
async function materiais({ local, setQuery, render }) {
  const d = await api('/almox/materials', { query: { local } });
  const locId = local === 'sede' ? 0 : local ? Number(local) : null;
  const cur = locId === null ? null : d.locations.find(l => l.id === locId);
  const sum = o => Object.values(o || {}).reduce((a, b) => a + b, 0);
  const rows = d.materials.filter(m => locId === null || m.disp[locId] || m.transito[locId] || m.consumo[locId]);
  const open = d.shipments.filter(s => s.status === 'transito' || s.status === 'parcial');
  const done = d.shipments.filter(s => !(s.status === 'transito' || s.status === 'parcial')).slice(0, 8);
  return {
    actions: html`<button type="button" class="btn btn-ghost" data-mat-new>${icon('plus')}Novo material</button>`,
    html: html`
      <div class="toolbar"><div class="chips" role="group" aria-label="Local"><button type="button" class="chip" data-loc-f="" aria-pressed="${locId === null}">Todos os locais</button>
        ${filterLocs(d.locations, local).map(l => html`<button type="button" class="chip" data-loc-f="${locParam(l.id)}" aria-pressed="${locId === l.id}">${l.sede ? 'SEDE' : l.code}</button>`)}</div></div>
      <div class="stk-actions">
        <button type="button" class="btn btn-primary" data-op="entrada" data-loc="${local}">${icon('plus')}Entrada</button>
        <button type="button" class="btn btn-ghost" data-op="remessa" data-loc="${local}">${icon('move')}Transferência</button>
        <button type="button" class="btn btn-ghost" data-op="consumo" data-loc="${local}">${icon('send')}Saída para consumo</button>
        <button type="button" class="btn btn-ghost" data-op="sobra">${icon('reschedule')}Devolução de sobra</button>
      </div>
      ${open.length ? html`<section class="card section"><div class="card-head"><h2>${icon('move')}Transferências a conferir</h2><span class="sub">${open.length}</span></div><ul class="stk-ships">${open.map(shipCard)}</ul></section>` : ''}
      <section class="card section"><div class="card-head"><h2>${icon('disk')}Saldo ${cur ? `· ${locLabel(cur)}` : 'por material'}</h2><span class="sub">${plural(rows.length, 'material', 'materiais')}</span></div>
        ${rows.length ? html`<div class="table-wrap"><table class="data stk-t"><thead><tr><th>Código</th><th>Material</th><th>Un.</th><th class="num">Valor unit.</th>
          ${cur ? html`<th class="num">Disponível</th><th class="num">Em trânsito</th>${cur.sede ? '' : html`<th class="num">Consumido</th>`}`
            : html`<th class="num">SEDE</th><th class="num">Nas obras</th><th class="num">Em trânsito</th><th class="num">Consumido</th>`}<th class="num">Valor disponível</th></tr></thead>
          <tbody>${rows.map(m => html`<tr data-mat="${m.id}" tabindex="0"><td class="mono">${m.code}</td><td>${m.name}</td><td>${m.unit}</td><td class="num">${brl(m.unit_value)}</td>
            ${cur ? html`<td class="num"><b>${q(m.disp[locId])}</b></td><td class="num">${q(m.transito[locId])}</td>${cur.sede ? '' : html`<td class="num">${q(m.consumo[locId])}</td>`}`
              : html`<td class="num"><b>${q(m.disp[0])}</b></td><td class="num">${q(sum(m.disp) - (m.disp[0] || 0))}</td><td class="num">${q(sum(m.transito))}</td><td class="num">${q(sum(m.consumo))}</td>`}<td class="num">${m.unit_value ? brl((cur ? m.disp[locId] || 0 : sum(m.disp)) * m.unit_value) : '—'}</td></tr>`)}</tbody>
          ${rows.some(m => m.unit_value) ? html`<tfoot><tr><td colspan="${cur ? (cur.sede ? 6 : 7) : 8}"><b>Total disponível${cur ? '' : ' (todos os locais)'}</b></td><td class="num"><b>${brl(rows.reduce((a, m) => a + (m.unit_value ? (cur ? m.disp[locId] || 0 : sum(m.disp)) * m.unit_value : 0), 0))}</b></td></tr></tfoot>` : ''}</table></div>
          <p class="hint">Disponível, em trânsito e consumido ficam separados: a transferência só vira consumo quando o material é entregue para uso. Toque num material para ver o saldo por local.</p>`
          : html`<p class="muted">${d.materials.length ? 'Nenhum saldo neste local.' : 'Nenhum material cadastrado. Comece em “Novo material”.'}</p>`}
      </section>
      ${done.length ? html`<section class="card section"><div class="card-head"><h2>${icon('history')}Transferências recentes</h2></div><ul class="stk-ships">${done.map(shipCard)}</ul></section>` : ''}`,
    mount(root) {
      root.querySelectorAll('[data-loc-f]').forEach(b => b.addEventListener('click', () => { setQuery({ local: b.dataset.locF || null }); render(); }));
      bindOps(root, render, d);
      root.querySelector('[data-mat-new]')?.addEventListener('click', async () => { if (await materialSheet(d)) render(); });
      root.querySelectorAll('[data-receive]').forEach(b => b.addEventListener('click', async () => { if (await receiveSheet(d.shipments.find(s => s.id === Number(b.dataset.receive)), d)) render(); }));
      root.querySelectorAll('[data-ship-back]').forEach(b => b.addEventListener('click', async () => { if (await reverseSheet(b.dataset.shipBack, 'Devolver pendente à origem')) render(); }));
      root.querySelectorAll('[data-mat]').forEach(tr => {
        const open = async () => {
          const m = d.materials.find(x => x.id === Number(tr.dataset.mat));
          const by = d.locations.map(l => ({ l, disp: m.disp[l.id] || 0, tr: m.transito[l.id] || 0, co: m.consumo[l.id] || 0 })).filter(x => x.disp || x.tr || x.co);
          const r = await sheet({ title: `${m.code} · ${m.name}`, submitLabel: 'Editar material',
            body: html`<div class="table-wrap"><table class="data stk-t"><thead><tr><th>Local</th><th class="num">Disponível</th><th class="num">Em trânsito</th><th class="num">Consumido</th></tr></thead>
              <tbody>${by.map(x => html`<tr><td>${locLabel(x.l)}</td><td class="num"><b>${q(x.disp)}</b></td><td class="num">${q(x.tr)}</td><td class="num">${x.l.sede ? '—' : q(x.co)}</td></tr>`)}</tbody></table></div>
              <p class="hint">Unidade: ${m.unit} · valor unitário: ${brl(m.unit_value)}.</p>` });
          if (r && await materialSheet(d, m)) render();
        };
        tr.addEventListener('click', open);
        tr.addEventListener('keydown', e => { if (e.key === 'Enter') open(); });
      });
    },
  };
}

// ---------- Ferramentaria ----------
const thumb = t => (t.photo ? html`<img class="stk-thumb" src="${t.photo}" alt="" loading="lazy">` : html`<span class="stk-thumb is-empty" aria-hidden="true">${icon('image')}</span>`);
// Dona: SEDE ou a obra que comprou (a da obra fica disponível lá)
const ownerTag = t => (t.owner_loc ? tag(`Da obra ${t.owner_name.split(' · ')[0]}`, '#6B5A3E') : '');
const stLabel = t => (t.status === 'disponivel' ? `Disponível ${t.owner_loc ? 'na obra' : 'na SEDE'}` : t.incoming ? 'Transferida da obra — aguardando chegada na SEDE' : TOOL_ST[t.status][0]);
const placeOf = t => (t.pre ? `Aguardando chegada ${t.owner_loc ? 'na obra' : 'na SEDE'}` : t.status === 'manutencao' ? `Manutenção · ${t.owner_loc ? t.owner_name.split(' · ')[0] : 'SEDE'}` : t.where);
const toolStatus = t => {
  if (t.kind === 'unidade' || t.pre) return html`${tag(stLabel(t), TOOL_ST[t.status][1])}${ownerTag(t)}`;
  return html`${t.available ? tag(`${t.available} disponível(is)`, TOOL_ST.disponivel[1]) : ''}${t.out ? tag(`${t.out} emprestada(s)`, TOOL_ST.emprestada[1]) : ''}${t.maint_qty ? tag(`${t.maint_qty} em manutenção`, TOOL_ST.manutencao[1]) : ''}${ownerTag(t)}`;
};
const holder = t => (t.loans.length ? t.loans.map(l => html`<div>${l.person_name}${t.kind === 'quantidade' ? html` · <b>${l.open}</b>` : ''} <small class="muted">${l.project_code}</small></div>`) : html`<span class="muted">—</span>`);
const dueCell = t => (t.loans.length ? t.loans.map(l => html`<div class="${l.overdue ? 'due-late' : ''}">${fmtDate(l.due_date)}${l.overdue ? ' · vencida' : ''}</div>`) : html`<span class="muted">—</span>`);

async function ferramentas({ local, query, setQuery, render }) {
  const qs = { local, q: query.get('q') || '', situacao: query.get('situacao') || '' };
  const [tools, fd] = await Promise.all([api('/almox/tools', { query: qs }), api('/almox/form-data')]);
  const ST = [['', 'Todas'], ['disponivel', 'Disponíveis'], ['emprestada', 'Emprestadas'], ['vencida', 'Devolução vencida'], ['manutencao', 'Em manutenção'], ['pre', 'Aguardando chegada']];
  return {
    actions: html`<button type="button" class="btn btn-primary" data-tool-new>${icon('plus')}Cadastrar ferramenta</button>`,
    html: html`
      <div class="toolbar stk-tbar">
        <label class="search"><span class="sr-only">Buscar</span>${icon('search')}<input type="search" placeholder="Buscar por nome ou patrimônio" value="${qs.q}" data-tq></label>
        <select data-tl aria-label="Local">${locOptions(filterLocs(fd.locations, local), local, { blank: 'Todos os locais' })}</select>
        <div class="chips" role="group" aria-label="Situação">${ST.map(([k, l]) => html`<button type="button" class="chip" data-ts="${k}" aria-pressed="${qs.situacao === k}">${l}</button>`)}</div>
      </div>
      <section class="card section">
        ${tools.length ? html`<ul class="stk-tools">${tools.map(t => html`<li class="stk-tool" data-tool="${t.id}" tabindex="0">
            ${thumb(t)}
            <div class="stk-tool-main"><b>${t.name}</b><span class="mono muted">${t.patrimonio}${t.kind === 'quantidade' ? ` · ${t.total_qty} un` : ''}</span><div class="stk-tool-st">${toolStatus(t)}${t.overdue ? tag('Devolução vencida', '#C0392B') : ''}</div></div>
            <div class="stk-tool-col"><small>Onde está</small>${t.kind === 'unidade' ? html`<span>${placeOf(t)}</span>` : html`<span>${t.owner_loc ? t.owner_name.split(' · ')[0] : 'SEDE'}${t.loans.length ? ` + ${plural(t.loans.length, 'obra', 'obras')}` : ''}</span>`}</div>
            <div class="stk-tool-col"><small>Com quem</small>${holder(t)}</div>
            <div class="stk-tool-col"><small>Devolução</small>${dueCell(t)}</div>
          </li>`)}</ul>` : html`<p class="muted">Nenhuma ferramenta ${qs.q || qs.situacao || local ? 'com esses filtros' : 'cadastrada'}.</p>`}
      </section>`,
    mount(root) {
      let tm;
      root.querySelector('[data-tq]').addEventListener('input', e => { clearTimeout(tm); tm = setTimeout(() => { setQuery({ q: e.target.value || null }); render(); }, 350); });
      root.querySelector('[data-tl]').addEventListener('change', e => { setQuery({ local: e.target.value || null }); render(); });
      root.querySelectorAll('[data-ts]').forEach(b => b.addEventListener('click', () => { setQuery({ situacao: b.dataset.ts || null }); render(); }));
      root.querySelector('[data-tool-new]').addEventListener('click', async () => { if (await toolForm(fd)) render(); });
      root.querySelectorAll('[data-tool]').forEach(li => {
        const open = () => toolDetail(Number(li.dataset.tool), fd, render);
        li.addEventListener('click', open);
        li.addEventListener('keydown', e => { if (e.key === 'Enter') open(); });
      });
    },
  };
}

async function toolForm(fd, t = null) {
  const rk = key();
  let photo = null;
  const p = sheet({
    title: t ? `Editar ${t.patrimonio}` : 'Cadastrar ferramenta', submitLabel: t ? 'Salvar' : 'Cadastrar ferramenta',
    body: html`<div class="stk-photo"><div class="stk-photo-prev">${t?.photo ? html`<img src="${t.photo}" alt="Foto atual">` : html`<span class="is-empty">${icon('camera')}<small>Sem foto</small></span>`}</div>
        <div class="stk-photo-b"><label class="btn btn-ghost btn-sm">${icon('camera')}Tirar foto${fileInput({ camera: true, data: 'data-photo' })}</label>
          <label class="btn btn-ghost btn-sm">${icon('image')}Escolher do aparelho${fileInput({ multiple: false, data: 'data-photo' })}</label><small class="hint">A prévia aparece aqui antes de salvar.</small></div></div>
      <div class="field"><label class="req" for="t-n">Nome ou descrição</label><input id="t-n" name="name" maxlength="160" required value="${t ? t.name : ''}" placeholder="Ex.: Furadeira de impacto Bosch 650 W"></div>
      ${t ? '' : html`<div class="field"><span class="label req">Tipo de controle</span>${seg('kind', [['unidade', 'Individual', 'cada unidade com patrimônio e histórico próprios'], ['quantidade', 'Por quantidade', 'retornáveis, ex.: escoras']])}</div>`}
      <div class="form-row"><div class="field"><label class="req" for="t-p">Patrimônio</label><input id="t-p" name="patrimonio" maxlength="30" required value="${t ? t.patrimonio : fd.next_patrimonio}"><span class="hint">Sugerido automaticamente; pode editar.</span></div>
        <div class="field"><label class="req" for="t-v">Valor (R$)</label><input id="t-v" name="unit_value" inputmode="decimal" required value="${t ? moneyIn(t.unit_value) : ''}" placeholder="por unidade"></div>
        <div class="field" data-qty ${t?.kind === 'quantidade' ? '' : 'hidden'}><label class="req" for="t-q">Quantidade ${t ? 'total' : ''}</label><input id="t-q" name="total_qty" inputmode="numeric" value="${t ? t.total_qty : ''}"></div></div>
      ${t ? '' : html`<div class="field"><label class="req" for="t-own">De quem é a ferramenta?</label><select id="t-own" name="owner_loc">${locOptions(fd.locations, 'sede', { activeOnly: true })}</select>
        <span class="hint">Escolha a obra quando ela mesma comprou: a ferramenta fica na obra e, no fim, é transferida para a SEDE.</span></div>
      <div class="field"><span class="label req" data-arr-q>A ferramenta já chegou à SEDE?</span>${seg('arrived', [['sim', 'Sim', 'fica disponível'], ['nao', 'Ainda não', 'pré-cadastrada, aguardando chegada']])}</div>`}
      <div class="field"><label for="t-o">Observação</label><textarea id="t-o" name="note" rows="2" maxlength="500">${t?.note || ''}</textarea></div>`,
    onSubmit: v => {
      if (!t && !v.kind) throw new Error('Escolha o tipo de controle.');
      if (!t && !v.owner_loc) throw new Error('Escolha de quem é a ferramenta.');
      if (!t && !v.arrived) throw new Error('Responda se a ferramenta já chegou.');
      return api(t ? `/almox/tools/${t.id}` : '/almox/tools', { method: t ? 'PUT' : 'POST', body: { ...v, photo, request_key: rk, total_qty: (t ? t.kind : v.kind) === 'quantidade' ? v.total_qty : undefined } });
    },
  });
  const form = lastSheet().querySelector('form');
  form.querySelectorAll('[data-photo]').forEach(inp => inp.addEventListener('change', async () => {
    if (!inp.files?.length) return;
    try {
      const [img] = await readImages([inp.files[0]], 1400, 0.85);
      photo = img.data;
      form.querySelector('.stk-photo-prev').innerHTML = `<img src="${img.data}" alt="Prévia da foto">`;
    } catch (e) { toast(e.message, 'err'); }
    inp.value = '';
  }));
  form.querySelector('[name=owner_loc]')?.addEventListener('change', e => { form.querySelector('[data-arr-q]').textContent = `A ferramenta já chegou ${e.target.value === 'sede' ? 'à SEDE' : 'à obra'}?`; });
  form.querySelectorAll('[name=kind]').forEach(r => r.addEventListener('change', () => { form.querySelector('[data-qty]').hidden = r.value !== 'quantidade' || !r.checked; }));
  const r = await p;
  if (r) toast(r.duplicate ? 'Esta ferramenta já tinha sido cadastrada.' : t ? 'Ferramenta alterada.' : 'Ferramenta cadastrada.');
  return r;
}

async function toolDetail(id, fd, render) {
  const t = await api(`/almox/tools/${id}`);
  const st = t.kind === 'unidade' || t.pre ? TOOL_ST[t.status] : null;
  const p = sheet({
    title: `${t.patrimonio} · ${t.name}`, wide: true, submitLabel: 'Fechar',
    body: html`<div class="stk-det">
        <div class="stk-det-photo">${t.photo ? html`<img src="${t.photo}" alt="Foto de ${t.name}">` : html`<span class="is-empty">${icon('image')}<small>Sem foto</small></span>`}</div>
        <dl class="stk-dl"><dt>Situação</dt><dd>${toolStatus(t)}${t.overdue ? tag('Devolução vencida', '#C0392B') : ''}</dd>
          <dt>De quem é</dt><dd>${t.owner_loc ? `${t.owner_name} (comprada pela obra)` : 'SEDE'}</dd>
          <dt>Controle</dt><dd>${t.kind === 'quantidade' ? `Por quantidade · ${t.total_qty} no total` : 'Individual'}</dd>
          <dt>Valor</dt><dd>${t.unit_value === null || t.unit_value === undefined ? '—' : t.kind === 'quantidade' ? `${brl(t.unit_value)} por unidade · ${brl(t.unit_value * t.total_qty)} no total` : brl(t.unit_value)}</dd>
          <dt>Onde está</dt><dd>${t.kind === 'unidade' ? placeOf(t) : `${t.owner_loc ? t.owner_name.split(' · ')[0] : 'SEDE'}: ${t.available} disponível(is)${t.maint_qty ? ` · ${t.maint_qty} em manutenção` : ''}`}</dd>
          ${t.note ? html`<dt>Observação</dt><dd>${t.note}</dd>` : ''}</dl></div>
      <div class="stk-det-a">
        ${t.pre ? html`<button type="button" class="btn btn-primary btn-sm" data-a="arrive">${icon('check')}Confirmar chegada</button>` : ''}
        ${!t.pre && t.available > 0 ? html`<button type="button" class="btn btn-primary btn-sm" data-a="loan">${icon('send')}Emprestar</button>` : ''}
        ${t.maint_qty ? html`<button type="button" class="btn btn-ghost btn-sm" data-a="release">${icon('check')}Liberar da manutenção</button>` : ''}
        ${t.owner_loc ? html`<button type="button" class="btn btn-ghost btn-sm" data-a="transfer">${icon('move')}Transferir para a SEDE</button>` : ''}
        <button type="button" class="btn btn-ghost btn-sm" data-a="edit">${icon('edit')}Editar / trocar foto</button></div>
      ${t.loans.length ? html`<h3 class="stk-h3">Empréstimos em aberto</h3><ul class="rows">${t.loans.map(l => html`<li><div class="row-link"><div class="grow"><div class="row-title">${l.project_code} · ${l.project_name}</div>
          <div class="row-meta"><span>${l.person_name}</span>${t.kind === 'quantidade' ? html`<span>${l.open} em aberto de ${l.qty}</span>` : ''}<span class="${l.overdue ? 'due-late' : ''}">devolução ${fmtDate(l.due_date)}${l.overdue ? ' · vencida' : ''}</span></div></div>
          <button type="button" class="btn btn-ghost btn-sm" data-ret="${l.id}">Registrar devolução</button></div></li>`)}</ul>` : ''}
      <h3 class="stk-h3">Histórico</h3>
      <ul class="stk-hist">${t.history.map(e => html`<li><b>${e.label}</b>${e.qty && t.kind === 'quantidade' ? ` · ${e.qty} un` : ''}${e.project_code ? ` · ${e.project_code}` : ''}${e.person_name ? ` · ${e.person_name}` : ''}
        <small>${fmtDateTime(e.created_at)}${e.created_by_name ? ` · por ${e.created_by_name}` : ''}${e.note ? ` · ${e.note}` : ''}</small></li>`)}</ul>`,
  });
  const box = lastSheet();
  const closeThen = fn => async () => { box.querySelector('[data-close]').click(); await new Promise(r => setTimeout(r, 200)); if (await fn()) { render(); } };
  box.querySelector('[data-a="arrive"]')?.addEventListener('click', closeThen(async () => { await api(`/almox/tools/${id}/arrive`, { method: 'POST', body: {} }); toast(`Chegada confirmada: disponível ${t.owner_loc ? 'na obra' : 'na SEDE'}.`); return true; }));
  box.querySelector('[data-a="transfer"]')?.addEventListener('click', closeThen(() => transferSheet(t)));
  box.querySelector('[data-a="loan"]')?.addEventListener('click', closeThen(() => loanSheet(t, fd)));
  box.querySelector('[data-a="release"]')?.addEventListener('click', closeThen(() => releaseSheet(t)));
  box.querySelector('[data-a="edit"]')?.addEventListener('click', closeThen(() => toolForm(fd, t)));
  box.querySelectorAll('[data-ret]').forEach(b => b.addEventListener('click', closeThen(() => returnSheet(t, t.loans.find(l => l.id === Number(b.dataset.ret))))));
  await p;
}

async function loanSheet(t, fd) {
  const rk = key();
  const due = new Date(Date.now() + 7 * 86400e3).toISOString().slice(0, 10);
  const r = await sheet({
    title: `Emprestar ${t.patrimonio}`, submitLabel: 'Confirmar empréstimo',
    body: html`<p class="muted" style="margin-top:0">${t.name}${t.kind === 'quantidade' ? ` · ${t.available} disponível(is) na SEDE` : ''}</p>
      <div class="field"><label class="req" for="l-o">Obra</label><select id="l-o" name="project_id" required>${locOptions(fd.locations, '', { obrasOnly: true, activeOnly: true })}</select></div>
      ${personField('l-p', 'Colaborador que retirou', fd.people, true)}
      <div class="form-row">${t.kind === 'quantidade' ? html`<div class="field"><label class="req" for="l-q">Quantidade</label><input id="l-q" name="qty" inputmode="numeric" required></div>` : ''}
        <div class="field"><label class="req" for="l-d">Previsão de devolução</label><input id="l-d" name="due_date" type="date" required min="${todayISO()}" value="${due}"></div></div>
      <div class="field"><label for="l-n">Observação</label><textarea id="l-n" name="note" rows="2" maxlength="300"></textarea></div>`,
    onSubmit: v => api(`/almox/tools/${t.id}/loan`, { method: 'POST', body: { ...v, request_key: rk } }),
  });
  if (r) toast(r.duplicate ? 'Este empréstimo já tinha sido registrado.' : 'Empréstimo registrado.');
  return r;
}
async function returnSheet(t, l) {
  const rk = key();
  const p = sheet({
    title: `Devolução · ${t.patrimonio}`, submitLabel: 'Registrar devolução',
    body: html`<p class="muted" style="margin-top:0">${t.name} · ${l.project_code} · ${l.person_name}${t.kind === 'quantidade' ? ` · ${l.open} em aberto` : ''}</p>
      ${t.kind === 'quantidade' ? html`<div class="field"><label class="req" for="d-q">Quantidade devolvida</label><input id="d-q" name="qty" inputmode="numeric" required value="${l.open}"><span class="hint">Devolução parcial mantém o restante sob responsabilidade da obra e do colaborador.</span></div>` : ''}
      <div class="field"><span class="label req">Condição</span>${seg('condition', [['bom', 'Em bom estado', 'volta disponível na SEDE'], ['avaria', 'Com avaria', 'vai para manutenção']])}</div>
      <div class="field"><label for="d-n">Descrição da avaria / observação</label><textarea id="d-n" name="note" rows="2" maxlength="500"></textarea></div>`,
    onSubmit: v => {
      if (!v.condition) throw new Error('Informe a condição da ferramenta.');
      if (v.condition === 'avaria' && !v.note.trim()) throw new Error('Descreva a avaria.');
      return api(`/almox/loans/${l.id}/return`, { method: 'POST', body: { ...v, request_key: rk } });
    },
  });
  const r = await p;
  if (r) toast(r.open > 0 ? `Devolução registrada. Ainda em aberto: ${r.open}.` : 'Devolução registrada.');
  return r;
}
async function transferSheet(t) {
  if (t.out > 0) { toast('Registre a devolução dos empréstimos em aberto antes de transferir para a SEDE.', 'err'); return null; }
  const r = await sheet({
    title: `Transferir ${t.patrimonio} para a SEDE`, submitLabel: 'Transferir para a SEDE',
    body: html`<p class="muted" style="margin-top:0">${t.name}${t.kind === 'quantidade' ? ` · ${t.total_qty} un` : ''} deixa de ser da obra ${t.owner_name} e passa a ser da <b>SEDE</b>. Fica aguardando chegada até a SEDE confirmar o recebimento; depois pode ser emprestada a qualquer obra.</p>
      <div class="field"><label for="tr-n">Observação</label><textarea id="tr-n" name="note" rows="2" maxlength="500" placeholder="Ex.: fim da obra"></textarea></div>`,
    onSubmit: v => api(`/almox/tools/${t.id}/transfer`, { method: 'POST', body: v }),
  });
  if (r) toast('Transferida: agora é da SEDE (aguardando chegada).');
  return r;
}
async function releaseSheet(t) {
  const r = await sheet({
    title: `Liberar da manutenção · ${t.patrimonio}`, submitLabel: 'Liberar',
    body: html`${t.kind === 'quantidade' ? html`<div class="field"><label class="req" for="m-q">Quantidade liberada</label><input id="m-q" name="qty" inputmode="numeric" value="${t.maint_qty}"></div>` : html`<p class="muted" style="margin-top:0">O reparo foi concluído e a ferramenta volta a ficar disponível na SEDE.</p>`}
      <div class="field"><label for="m-n">Observação</label><textarea id="m-n" name="note" rows="2" maxlength="500" placeholder="Ex.: troca do carvão"></textarea></div>`,
    onSubmit: v => api(`/almox/tools/${t.id}/release`, { method: 'POST', body: v }),
  });
  if (r) toast('Ferramenta liberada: disponível na SEDE.');
  return r;
}

// ---------- Movimentações ----------
async function movimentacoes({ query, setQuery, render }) {
  const f = Object.fromEntries(['de', 'ate', 'local', 'tipo', 'material', 'ferramenta', 'pessoa'].map(k => [k, query.get(k) || '']));
  const d = await api('/almox/history', { query: f });
  const sel = (name, label, opts) => html`<label class="stk-f"><small>${label}</small><select data-f="${name}">${opts}</select></label>`;
  const any = Object.values(f).some(Boolean);
  return {
    html: html`
      <div class="stk-filters">
        <label class="stk-f"><small>De</small><input type="date" data-f="de" value="${f.de}"></label>
        <label class="stk-f"><small>Até</small><input type="date" data-f="ate" value="${f.ate}"></label>
        ${sel('local', 'SEDE ou obra', locOptions(filterLocs(d.locations, f.local), f.local, { blank: 'Todos' }))}
        ${sel('tipo', 'Operação', html`<option value="">Todas</option>${OP_TYPES.map(([k, l]) => html`<option value="${k}" ${f.tipo === k ? 'selected' : ''}>${l}</option>`)}`)}
        ${sel('material', 'Material', html`<option value="">Todos</option>${d.materials.map(m => html`<option value="${m.id}" ${f.material === String(m.id) ? 'selected' : ''}>${m.code} · ${m.name}</option>`)}`)}
        ${sel('ferramenta', 'Ferramenta', html`<option value="">Todas</option>${d.tools.map(t => html`<option value="${t.id}" ${f.ferramenta === String(t.id) ? 'selected' : ''}>${t.patrimonio} · ${t.name}</option>`)}`)}
        ${sel('pessoa', 'Colaborador', peopleOptions(d.people, f.pessoa, 'Todos', { other: false }))}
        ${any ? html`<button type="button" class="btn btn-ghost btn-sm" data-clear>Limpar filtros</button>` : ''}
      </div>
      <section class="card section"><div class="card-head"><h2>${icon('history')}Movimentações</h2><span class="sub">${d.rows.length}${d.rows.length >= 400 ? '+ (refine os filtros)' : ''}</span></div>
        ${d.rows.length ? html`<div class="table-wrap"><table class="data stk-t stk-hist-t"><thead><tr><th>Data e hora</th><th>Operação</th><th>Item</th><th>Origem → destino</th><th>Colaborador</th><th>Registrado por</th><th></th></tr></thead>
          <tbody>${d.rows.map(r => html`<tr class="${r.reversed ? 'is-rev' : ''}"><td class="nowrap">${fmtDateTime(r.at)}</td><td><b>${r.label}</b><small class="mono muted">${r.ref}</small>${r.reversed ? html`<small class="stk-rev">estornado</small>` : ''}</td>
            <td>${r.items.map(i => html`<div>${i.text} <b class="nowrap">${i.qty}</b></div>`)}${r.note ? html`<small class="muted">${r.note}</small>` : ''}</td>
            <td>${r.origin && r.dest ? `${r.origin} → ${r.dest}` : r.dest || r.origin || '—'}</td><td>${r.person || '—'}</td><td>${r.user || '—'}</td>
            <td>${r.can_reverse ? html`<button type="button" class="btn btn-ghost btn-sm" data-rev="${r.op_id}" data-kind="${r.type}">${r.type === 'remessa' ? 'Devolver pendente' : 'Estornar'}</button>` : ''}</td></tr>`)}</tbody></table></div>`
          : html`<p class="muted">Nenhuma movimentação ${any ? 'com esses filtros' : 'registrada ainda'}.</p>`}
      </section>`,
    mount(root) {
      root.querySelectorAll('[data-f]').forEach(el => el.addEventListener('change', () => { setQuery({ [el.dataset.f]: el.value || null }); render(); }));
      root.querySelector('[data-clear]')?.addEventListener('click', () => { setQuery(Object.fromEntries(Object.keys(f).map(k => [k, null]))); render(); });
      root.querySelectorAll('[data-rev]').forEach(b => b.addEventListener('click', async () => {
        if (await reverseSheet(b.dataset.rev, b.dataset.kind === 'remessa' ? 'Devolver pendente à origem' : 'Estornar lançamento')) render();
      }));
    },
  };
}
