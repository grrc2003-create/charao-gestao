// Relatório detalhado da Folha de Campo (A4): obra, período, profissional e função como filtros; partes escolhidas
// na barra (presença por dia de cada pessoa, equipe por dia, por pessoa, por serviço/função, empreitadas, medição do
// terceiro, atividades e pagamentos). Valores só para quem tem a seção Folha de Campo.
import { html, raw, api, icon, fmtDate, fmtDateTime } from '../core.js';
import { laborChart, laborEvents, autoGran, GRAN, signed, saldoTxt, laborNums, laborHighlight, laborSaldoBlock, laborContractOnly, laborStatus, paidLine } from './field.js';
import { toast, isPdfFile } from '../ui.js';
import { printToolbar, bindPrintToolbar, setPageFooter } from './print-common.js';

const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const money = v => BRL.format(Number(v) || 0);
const n2 = v => String(Math.round((Number(v) || 0) * 100) / 100).replace('.', ',');
const dm = d => (d ? fmtDate(d).slice(0, 5) : '—');
const WD = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'];
const wd = d => new Date(`${d}T12:00:00Z`).getUTCDay();
const qLabel = q => (q === 1 ? '1' : q === 0.5 ? '½' : q ? n2(q) : '');
// Aproveitamento da página: bloco pequeno fica inteiro; bloco grande continua na mesma página (linhas não se partem
// e o cabeçalho da tabela se repete), em vez de pular inteiro e deixar espaço em branco
const KEEP_ROWS = 12;
const keepCls = rows => (rows <= KEEP_ROWS ? 'avoid' : 'fr-flow');

// Partes do relatório: [chave, rótulo, só com valores]
const PARTS = [
  ['ctr', 'Contrato de mão de obra', true], ['ctrs', 'Só status do contrato (resumo)', true], ['pres', 'Presença por dia'], ['dia', 'Equipe por dia'], ['pes', 'Por pessoa'], ['serv', 'Por serviço e função'],
  ['emp', 'Empreitadas'], ['med', 'Comparação com a medição', true], ['div', 'Dívidas anteriores', true], ['bm', 'BM anexado', true], ['comp', 'Comprovantes de pagamento', true], ['pag', 'Pagamentos', true], ['ativ', 'Atividades'],
];

// BM em PDF: cada página vira imagem no próprio navegador (pdf.js servido pelo site) para sair na impressão.
// Alta resolução (~300 dpi numa folha A4, limitada a 14 megapixels por página) para o texto do BM ficar nítido.
const PDFJS = '/vendor/pdfjs/pdf.min.js';
const MAX_PAGES = 30;
const DPI_SCALE = 300 / 72, MAX_PIXELS = 14e6;
const canvasUrl = canvas => new Promise(res => canvas.toBlob(b => res(b ? URL.createObjectURL(b) : canvas.toDataURL('image/jpeg', 0.93)), 'image/jpeg', 0.93));
// Páginas de um PDF (endereço no sistema ou arquivo escolhido no computador) como imagens em alta resolução
async function pdfPages(source) {
  const lib = await import(PDFJS);
  lib.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.js';
  const doc = await lib.getDocument(typeof source === 'string' ? { url: source, isEvalSupported: false, withCredentials: true } : { data: source, isEvalSupported: false }).promise;
  const n = Math.min(doc.numPages, MAX_PAGES);
  const pages = [];
  for (let i = 1; i <= n; i++) {
    const page = await doc.getPage(i);
    const base = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: Math.min(DPI_SCALE, Math.sqrt(MAX_PIXELS / (base.width * base.height))) });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(vp.width); canvas.height = Math.ceil(vp.height);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    pages.push({ src: await canvasUrl(canvas), land: vp.width > vp.height, i });
    canvas.width = canvas.height = 0;
  }
  return { pages, total: doc.numPages };
}
// Carta de apresentação: PDF escolhido na hora (não fica no sistema); vale enquanto a tela do relatório estiver aberta
let cover = null; // { name, pages: [{ src, land }] }
const coverHtml = () => (cover ? html`<section class="fr-cover">${cover.pages.map(pg => html`<figure class="fr-cover-page"><img src="${pg.src}" alt="Carta de apresentação, página ${pg.i}"></figure>`)}</section>` : '');
async function renderPdfs(root) {
  const boxes = [...root.querySelectorAll('[data-pdf]')];
  if (!boxes.length) return;
  for (const box of boxes) {
    try {
      const { pages, total } = await pdfPages(box.dataset.pdf);
      const doc = { numPages: total };
      const n = pages.length;
      const out = pages.map(pg => ({ land: pg.land, fig: html`<figure class="fr-bmp"><img src="${pg.src}" alt="Página ${pg.i} do anexo"><figcaption>${box.dataset.name} · página ${pg.i} de ${total}</figcaption></figure>` }));
      // Folha deitada bem aproveitada: página deitada ocupa a folha; duas páginas em pé seguidas ficam lado a lado
      const sheets = [];
      for (let k = 0; k < out.length; k++) {
        if (!out[k].land && out[k + 1] && !out[k + 1].land) { sheets.push(html`<div class="fr-bmsheet is-pair">${out[k].fig}${out[k + 1].fig}</div>`); k++; }
        else sheets.push(html`<div class="fr-bmsheet">${out[k].fig}</div>`);
      }
      box.innerHTML = html`${sheets}${doc.numPages > n ? html`<p class="small muted">Mostradas ${n} de ${doc.numPages} páginas. O PDF completo está no sistema.</p>` : ''}`.toString();
    } catch {
      box.innerHTML = html`<p class="small late">Não foi possível mostrar o PDF "${box.dataset.name}". Abra pelo sistema.</p>`.toString();
    }
  }
}

let optsOpen = null;
export async function view({ query, setQuery, render }) {
  const sh = await api('/field/sheets');
  const mny = sh.can_money;
  const obra = Number(query.get('obra')) || sh.projects[0]?.id || 0;
  const p = sh.projects.find(x => x.id === obra);
  if (!p) throw new Error('Nenhuma obra liberada para a Folha de Campo.');
  // Filtro por período (de/até) ou pela escolha das folhas da obra
  const porFolhas = query.get('por') === 'folhas';
  const de = porFolhas ? '' : query.get('de') || '', ate = porFolhas ? '' : query.get('ate') || '';
  const obraSheets = sh.sheets.filter(s => s.project_id === obra).sort((a, b) => a.start_date.localeCompare(b.start_date) || a.id - b.id);
  const picked = new Set(porFolhas ? (query.get('folhas') || '').split(',').map(Number).filter(id => obraSheets.some(s => s.id === id)) : []);
  const pickedOk = porFolhas && picked.size > 0 && picked.size < obraSheets.length;
  const pessoa = Number(query.get('pessoa')) || 0, funcao = query.get('funcao') || '';
  // Partes começam desmarcadas (relatório mínimo: capa e resumo); a pessoa inclui o que quiser
  const inc = new Set((query.get('com') || '').split(',').filter(k => PARTS.some(x => x[0] === k)));
  const on = k => inc.has(k) && (mny || !PARTS.find(x => x[0] === k)?.[2]);

  // Folhas da obra no período (pelo cruzamento das datas) e o detalhe de cada uma
  const list = obraSheets.filter(s => (pickedOk ? picked.has(s.id) : (!de || s.end_date >= de) && (!ate || s.start_date <= ate)))
    .sort((a, b) => a.start_date.localeCompare(b.start_date) || a.id - b.id);
  const [sheets, meas, dv] = await Promise.all([Promise.all(list.map(s => api(`/field/sheets/${s.id}`))), mny && (on('med') || on('bm')) ? api('/field/measurements', { query: { obra } }) : null,
    mny && on('div') ? api('/field/debts', { query: { obra } }) : null]);
  const lab = mny && (on('ctr') || on('ctrs')) ? (await api('/field/labor', { query: { obra } }).catch(() => null))?.contract || null : null;
  const graf = GRAN[query.get('graf')] ? query.get('graf') : '';
  // BM das medições que cobrem alguma folha do relatório (ou todas, sem filtro de período)
  const inReport = new Set(sheets.map(s => s.id));
  // Em ordem cronológica das medições
  // Dívidas anteriores da obra (todas, independentes do período); com filtro de pessoa, só as dela
  const debts = dv ? dv.debts.filter(d => !pessoa || d.worker_id === pessoa) : [];
  const debtOpen = k => debts.filter(d => d.kind === k && d.status === 'aberta').reduce((a, d) => a + d.amount, 0);
  // Pago a mais anterior (da obra inteira, como o saldo da medição — não depende do filtro de pessoa)
  const priorDebts = dv && on('div') ? dv.debts.filter(d => d.kind === 'pago_mais' && d.status === 'aberta') : [];
  const prior = priorDebts.reduce((a, d) => a + d.amount, 0);
  const debtFiles = debts.flatMap(d => d.files.filter(f => f.mime === 'application/pdf').map(f => ({ d, f })));
  const bms = meas && on('bm') ? meas.measurements.filter(m => m.files.length && (!(de || ate || pickedOk) || m.sheets.some(s => inReport.has(s.id)))).reverse() : [];

  // Filtros de pessoa e função valem para as partes de mão de obra
  const allPeople = new Map();
  for (const s of sheets) for (const e of s.people) allPeople.set(e.worker_id, { id: e.worker_id, name: e.name, role: e.role || '' });
  const roles = [...new Set([...allPeople.values()].map(x => x.role).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  const keep = e => (!pessoa || e.worker_id === pessoa) && (!funcao || (e.role || '') === funcao);
  const blocks = sheets.map(s => ({ ...s, people: s.people.filter(keep) }));
  // Comprovantes de pagamento das folhas do relatório (respeita o filtro de pessoa); um arquivo de vários pagamentos
  // ("Marcar todos pagos") aparece uma vez, com quem recebeu e o total
  const comps = [];
  if (mny && on('comp')) {
    const seen = new Map();
    for (const s of blocks) {
      const lines = [...s.people.map(e => ({ who: e.name, pays: e.payments })), ...(pessoa || funcao ? [] : s.contracts.map(c => ({ who: c.worker_name, pays: c.payments })))];
      for (const x of lines) for (const pay of x.pays || []) for (const f of pay.files || []) {
        const c = seen.get(f.id) || { f, date: pay.paid_date, notes: pay.notes, who: new Set(), sheets: new Set(), amount: 0 };
        c.who.add(x.who); c.sheets.add(s.code); c.amount += pay.amount;
        seen.set(f.id, c);
      }
    }
    comps.push(...[...seen.values()].sort((a, b) => a.date.localeCompare(b.date)));
  }
  const fileBox = (url, f, label) => (f.mime === 'application/pdf'
    ? html`<div class="fr-bmpdf" data-pdf="${url}" data-name="${f.original_name || label}"><p class="small muted">Carregando o PDF "${f.original_name || label}"…</p></div>`
    : html`<div class="fr-bmsheet"><figure class="fr-bmp"><img src="${url}" alt="${label}"><figcaption>${f.original_name || label}</figcaption></figure></div>`);

  // Agregados
  const byPerson = new Map(), bySvc = new Map(), byRole = new Map(), byDay = new Map();
  for (const s of blocks) {
    for (const e of s.people) {
      const present = Object.values(e.days).filter(v => Number(v) > 0).length;
      const a = byPerson.get(e.worker_id) || { name: e.name, role: e.role, sheets: 0, days: 0, diarias: 0, total: 0, client: 0, company: 0 };
      a.sheets++; a.days += present; a.diarias += e.diarias; a.total += e.total || 0; a.client += (s.payer === 'cliente' ? e.total : e.client_paid) || 0; a.company += s.payer === 'cliente' ? 0 : e.company || 0;
      byPerson.set(e.worker_id, a);
      const sv = e.service || 'Sem apropriação';
      const b = bySvc.get(sv) || { name: sv, diarias: 0, value: 0, people: new Set() };
      b.diarias += e.diarias; b.value += e.total || 0; b.people.add(e.worker_id); bySvc.set(sv, b);
      const rl = e.role || 'Sem função';
      const c = byRole.get(rl) || { name: rl, diarias: 0, value: 0, people: new Set() };
      c.diarias += e.diarias; c.value += e.total || 0; c.people.add(e.worker_id); byRole.set(rl, c);
      for (const [d, v] of Object.entries(e.days)) {
        if (!(Number(v) > 0)) continue;
        const x = byDay.get(d) || { n: 0, q: 0 };
        x.n++; x.q += Number(v); byDay.set(d, x);
      }
    }
  }
  const people = [...byPerson.values()].sort((a, b) => b.diarias - a.diarias || a.name.localeCompare(b.name, 'pt-BR'));
  const svcs = [...bySvc.values()].sort((a, b) => (mny ? b.value - a.value : b.diarias - a.diarias));
  const fns = [...byRole.values()].sort((a, b) => b.diarias - a.diarias);
  const tot = {
    diarias: people.reduce((a, x) => a + x.diarias, 0), mo: people.reduce((a, x) => a + x.total, 0),
    emp: blocks.reduce((a, s) => a + s.contracts.reduce((t, c) => t + (c.amount || 0), 0), 0),
    client: people.reduce((a, x) => a + x.client, 0) + blocks.reduce((a, s) => a + s.contracts.reduce((t, c) => t + ((s.payer === 'cliente' ? c.amount : c.client_paid) || 0), 0), 0),
  };
  const filtered = !!(pessoa || funcao);
  const allDays = blocks.flatMap(s => s.days);
  const maxQ = Math.max(1, ...[...byDay.values()].map(x => x.q));
  // Início da primeira folha e fim da última (das folhas que entram no relatório)
  const periodo = sheets.length ? `${fmtDate(sheets.map(s => s.start_date).sort()[0])} a ${fmtDate(sheets.map(s => s.end_date).sort().at(-1))}` : '—';

  // Filtros e partes (barra, fora da impressão)
  const go = over => { const q = { obra, por: porFolhas ? 'folhas' : '', de, ate, folhas: porFolhas && picked.size ? [...picked].join(',') : '', pessoa: pessoa || '', funcao, com: [...inc].join(','), graf, ...over }; setQuery(q); render(); };
  // Mantém "Filtros e partes" aberto/fechado como estava ao atualizar o relatório (no celular não fecha a cada clique)
  const wide = optsOpen ?? window.matchMedia('(min-width: 721px)').matches;
  const extra = html`<details class="fr-opts" id="fr-opts" ${wide ? 'open' : ''}><summary>Filtros e partes do relatório</summary><div class="fr-optl"><label class="pt-opt">Obra <select id="fr-obra">${sh.projects.map(x => html`<option value="${x.id}" ${x.id === obra ? 'selected' : ''}>${x.code}</option>`)}</select></label>
    <label class="pt-opt">Filtrar por <select id="fr-por"><option value="">Período</option><option value="folhas" ${porFolhas ? 'selected' : ''}>Folhas</option></select></label>
    ${porFolhas ? html`<div class="fr-folhas"><div class="fr-fsel"><span class="small muted" id="fr-fcount">${pickedOk || (porFolhas && picked.size) ? `${picked.size} de ${obraSheets.length} folha(s) no relatório` : `Marque as folhas (hoje: todas as ${obraSheets.length})`}</span>
        <button type="button" class="btn btn-ghost btn-sm" data-fall>Marcar todas</button><button type="button" class="btn btn-ghost btn-sm" data-fnone>Desmarcar todas</button>
        <button type="button" class="btn btn-primary btn-sm" id="fr-fapply" disabled>Atualizar relatório</button></div>
      ${obraSheets.map(s => html`<label class="pt-opt"><input type="checkbox" data-folha="${s.id}" ${picked.has(s.id) ? 'checked' : ''}>${s.code} <small>${dm(s.start_date)}–${dm(s.end_date)}</small></label>`)}</div>`
      : html`<label class="pt-opt">De <input type="date" id="fr-de" value="${de}"></label><label class="pt-opt">Até <input type="date" id="fr-ate" value="${ate}"></label>`}
    <label class="pt-opt">Pessoa <select id="fr-pes"><option value="">Todas</option>${[...allPeople.values()].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')).map(x => html`<option value="${x.id}" ${x.id === pessoa ? 'selected' : ''}>${x.name}</option>`)}</select></label>
    <label class="pt-opt">Função <select id="fr-fun"><option value="">Todas</option>${roles.map(r => html`<option ${r === funcao ? 'selected' : ''}>${r}</option>`)}</select></label>
    <div class="fr-fsel"><span class="small muted">Partes do relatório (${PARTS.filter(([k, , m]) => (mny || !m) && inc.has(k)).length} incluída(s) além do resumo)</span>
      <button type="button" class="btn btn-ghost btn-sm" data-pall>Incluir todas</button><button type="button" class="btn btn-ghost btn-sm" data-pnone>Só o mínimo</button></div>
    ${PARTS.filter(([, , m]) => mny || !m).map(([k, l]) => html`<label class="pt-opt"><input type="checkbox" data-part="${k}" ${on(k) ? 'checked' : ''}>${l}</label>`)}
    ${lab && on('ctr') ? html`<label class="pt-opt">Gráfico do contrato <select id="fr-graf"><option value="">Automático</option>${Object.entries(GRAN).map(([k, l]) => html`<option value="${k}" ${graf === k ? 'selected' : ''}>${l}</option>`)}</select></label>` : ''}</div></details>
    ${cover ? html`<span class="pt-opt fr-cover-on">${icon('file')}Carta: ${cover.name} <button type="button" class="fp-undo" id="fr-cover-rm">remover</button></span>`
      : html`<label class="btn btn-ghost btn-sm fr-cover-btn">${icon('file')}Carta de apresentação (PDF)<input type="file" id="fr-cover" accept="application/pdf,.pdf" hidden></label>`}`;

  const kpi = (l, v, sub, c = '#2A3D50') => html`<div class="r-kpi" style="--c:${c}"><div class="r-kpi-l">${l}</div><div class="r-kpi-v">${v}</div>${sub ? html`<div class="r-kpi-s">${sub}</div>` : ''}</div>`;
  // Presença: uma grade por folha (pessoa × dia), com o total de diárias e de dias presentes
  const presence = s => html`<div class="frp ${keepCls(s.people.length)}"><div class="frp-h"><b>${s.code}</b> · ${fmtDate(s.start_date)} a ${fmtDate(s.end_date)} <span class="muted">· ${s.people.length} pessoa(s) · ${n2(s.people.reduce((a, e) => a + e.diarias, 0))} diária(s)</span></div>
    <table class="frp-t"><thead><tr><th class="frp-n">Pessoa</th>${s.days.map(d => html`<th class="${[0, 6].includes(wd(d)) ? 'we' : ''}"><small>${WD[wd(d)]}</small>${d.slice(8, 10)}</th>`)}<th class="frp-s">Dias</th><th class="frp-s">Diárias</th></tr></thead>
    <tbody>${s.people.map(e => html`<tr><td class="frp-n"><b>${e.name}</b><small>${e.role || ''}${e.service ? ` · ${e.service}` : ''}</small></td>
      ${s.days.map(d => { const q = Number(e.days[d]) || 0; return html`<td class="${q === 1 ? 'q1' : q ? 'qh' : ''} ${[0, 6].includes(wd(d)) ? 'we' : ''}">${qLabel(q)}</td>`; })}
      <td class="frp-s">${Object.values(e.days).filter(v => Number(v) > 0).length}</td><td class="frp-s"><b>${n2(e.diarias)}</b></td></tr>`)}
      <tr class="frp-tot"><td class="frp-n">Pessoas no dia</td>${s.days.map(d => html`<td>${s.people.filter(e => Number(e.days[d]) > 0).length || ''}</td>`)}<td></td><td class="frp-s">${n2(s.people.reduce((a, e) => a + e.diarias, 0))}</td></tr></tbody></table></div>`;
  const bar = (v, max) => html`<div class="frb"><span style="width:${max ? Math.min(100, (v / max) * 100) : 0}%"></span></div>`;

  // Nome do arquivo ao salvar o PDF (vem do título da página): obra, período, folhas, filtro e conteúdo
  // Curto: "Rel FC PRJ-001 21-09 a 25-10-26 FC02 FC01 +Contrato" (ano só no fim quando é o mesmo)
  const dd = d => `${d.slice(8, 10)}-${d.slice(5, 7)}`, yy = d => d.slice(2, 4);
  const pIni = de || (sheets.length ? sheets.map(s => s.start_date).sort()[0] : ''), pFim = ate || (sheets.length ? sheets.map(s => s.end_date).sort().at(-1) : '');
  const perTxt = !pIni && !pFim ? '' : !pIni ? `até ${dd(pFim)}-${yy(pFim)}` : !pFim ? `desde ${dd(pIni)}-${yy(pIni)}`
    : yy(pIni) === yy(pFim) ? `${dd(pIni)} a ${dd(pFim)}-${yy(pFim)}` : `${dd(pIni)}-${yy(pIni)} a ${dd(pFim)}-${yy(pFim)}`;
  const fc = s => s.code.replace('-', '');
  const fcTxt = !sheets.length ? '' : sheets.length <= 3 ? sheets.map(fc).join(' ') : `${fc(sheets[0])}-${fc(sheets.at(-1))} (${sheets.length})`;
  const fileTitle = ['Rel FC', p.code, perTxt, fcTxt, pessoa ? allPeople.get(pessoa)?.name.split(' ')[0] : '', funcao, lab ? (on('ctr') ? '+Contrato' : '+Status contrato') : '']
    .filter(Boolean).join(' ').replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').slice(0, 100);
  return {
    title: `Relatório da Folha de Campo · ${p.code}`,
    docTitle: fileTitle,
    html: html`${printToolbar({ back: `#/campo?obra=${obra}`, title: `Relatório da Folha de Campo — ${p.code} · ${p.name}`, extra })}
    <div class="doc-stage"><article class="doc a4 fr-doc">
      ${coverHtml()}
      <header class="r-header"><img src="/assets/logo.webp" alt="Charão Engenharia & Construção" class="r-logo">
        <div class="r-doctype"><div class="r-kicker">Folha de Campo</div><div class="r-level">Relatório detalhado</div></div></header>
      <div class="r-rule"></div>
      <section class="r-scope">
        <div><div class="r-lbl">Obra</div><h1>${p.code} · ${p.name}</h1><div class="muted">${p.client || ''}</div></div>
        <dl class="r-meta"><dt>Período</dt><dd>${de || ate ? `${de ? fmtDate(de) : 'início'} a ${ate ? fmtDate(ate) : 'hoje'}` : periodo}</dd>
          <dt>${pickedOk ? 'Folhas escolhidas' : 'Folhas'}</dt><dd>${sheets.length ? `${sheets.map(s => s.code).join(', ')} (${sheets.length})` : 'nenhuma'}</dd>
          ${filtered ? html`<dt>Filtro</dt><dd>${[pessoa ? allPeople.get(pessoa)?.name : '', funcao].filter(Boolean).join(' · ')}</dd>` : ''}
          <dt>Emissão</dt><dd>${fmtDateTime(new Date().toISOString())}</dd></dl>
      </section>

      ${!sheets.length ? html`<p class="muted r-section">Nenhuma folha da obra no período escolhido.</p>` : html`
      <section class="r-section avoid"><h3 class="r-h">Resumo</h3><div class="r-kpis">
        ${kpi('Folhas', sheets.length, `${sheets.filter(s => s.status === 'aberta').length} aberta(s)`)}
        ${kpi('Pessoas', people.length, filtered ? 'no filtro' : 'na mão de obra própria', '#1F6FB2')}
        ${kpi('Diárias', n2(tot.diarias), `${byDay.size} dia(s) com equipe`, '#F26B21')}
        ${mny ? kpi('Total', money(tot.mo + (filtered ? 0 : tot.emp)), filtered ? 'mão de obra do filtro' : `mão de obra ${money(tot.mo)} · empreitadas ${money(tot.emp)}`, '#1F6B41')
          : kpi('Média por dia', byDay.size ? n2(tot.diarias / byDay.size) : '0', 'diárias por dia trabalhado', '#1F6B41')}
      </div>${mny && tot.client ? html`<p class="small muted" style="margin:6px 0 0">Pago pelo cliente: ${money(tot.client)} · empresa paga ${money(tot.mo + (filtered ? 0 : tot.emp) - tot.client)}</p>` : ''}
      ${on('med') && meas?.measurements.length ? html`<h4 class="fr-h4" style="margin-top:10px">Saldo das folhas perante a medição do terceiro (obra até hoje)</h4><div class="r-kpis">
        ${kpi('Medido (BM)', money(meas.totals.measured), `${meas.measurements.length} medição(ões)`)}
        ${kpi('Folhas cobertas', money(meas.totals.covered), meas.totals.uncovered_sheets ? `${meas.totals.uncovered_sheets} folha(s) sem medição · ${money(meas.totals.uncovered_total)}` : 'todas as folhas com medição', '#1F6FB2')}
        ${kpi('Pago a mais', `${money(meas.totals.paid_more + prior)}*`, 'ver composição abaixo', '#C0392B')}
        ${kpi('Sobrando', money(meas.totals.left_over), `saldo ${money(meas.totals.diff - prior)}`, '#1F6B41')}
      </div>
      ${(() => {
        // * Composição do pago a mais: cada medição em que as folhas passaram do medido + cada pago a mais anterior
        const over = meas.measurements.filter(m => m.result === 'pago_mais');
        return html`<div class="fr-comp"><b>* Composição do pago a mais (${money(meas.totals.paid_more + prior)}):</b>
          <table><tbody>
            ${over.map(m => html`<tr><td>Folhas acima do medido</td><td>${m.supplier || 'Terceiro'} · medição de ${fmtDate(m.ref_date)} · medido ${money(m.amount)} · folhas ${m.sheets.map(s => s.code).join(', ')} = ${money(m.sheets_total)}</td><td class="num">${money(-m.diff)}</td></tr>`)}
            ${priorDebts.map(d => html`<tr><td>Pago a mais anterior</td><td>origem ${fmtDate(d.origin_date)} — ${d.reason}</td><td class="num">${money(d.amount)}</td></tr>`)}
            ${!over.length && !priorDebts.length ? html`<tr><td colspan="3">Nenhum valor pago a mais.</td></tr>` : ''}
            <tr class="fr-comp-t"><td colspan="2">Total pago a mais</td><td class="num">${money(meas.totals.paid_more + prior)}</td></tr>
          </tbody></table></div>`;
      })()}` : ''}</section>

      ${lab ? (on('ctr') ? laborReport(lab, graf, kpi) : laborContractReport(lab, kpi)) : ''}

      ${on('pres') ? html`<section class="r-section"><h3 class="r-h">Presença por dia</h3>
        <p class="small muted fr-leg"><span class="frl q1">1</span> diária <span class="frl qh">½</span> meia diária <span class="frl we"></span> fim de semana</p>
        ${blocks.filter(s => s.people.length).map(presence)}</section>` : ''}

      ${on('dia') && byDay.size ? html`<section class="r-section avoid"><h3 class="r-h">Equipe por dia</h3>
        <div class="frd">${[...new Set(allDays)].sort().map(d => { const x = byDay.get(d) || { n: 0, q: 0 }; return html`<div class="frd-c ${[0, 6].includes(wd(d)) ? 'we' : ''}" title="${dm(d)}: ${x.n} pessoa(s)">
          <em>${x.n || ''}</em><div class="frd-col"><span style="height:${(x.q / maxQ) * 100}%"></span></div><small>${WD[wd(d)]}<br>${d.slice(8, 10)}</small></div>`; })}</div>
        <p class="small muted" style="margin:4px 0 0">Número sobre a coluna: pessoas no dia · altura: diárias do dia.</p></section>` : ''}

      ${on('pes') && people.length ? html`<section class="r-section ${keepCls(people.length)}"><h3 class="r-h">Por pessoa</h3>
        <table class="r-table"><thead><tr><th>Pessoa</th><th>Função</th><th class="num">Folhas</th><th class="num">Dias</th><th class="num">Diárias</th>${mny ? html`<th class="num">Valor</th><th class="num">Cliente</th><th class="num">Empresa paga</th>` : ''}</tr></thead>
        <tbody>${people.map(x => html`<tr><td>${x.name}</td><td class="small">${x.role || '—'}</td><td class="num">${x.sheets}</td><td class="num">${x.days}</td><td class="num"><b>${n2(x.diarias)}</b></td>
          ${mny ? html`<td class="num">${money(x.total)}</td><td class="num">${x.client ? money(x.client) : '—'}</td><td class="num">${money(x.company)}</td>` : ''}</tr>`)}
          <tr class="fr-sum"><td colspan="4">Total</td><td class="num">${n2(tot.diarias)}</td>${mny ? html`<td class="num">${money(tot.mo)}</td><td class="num">${money(people.reduce((a, x) => a + x.client, 0))}</td><td class="num">${money(people.reduce((a, x) => a + x.company, 0))}</td>` : ''}</tr></tbody></table></section>` : ''}

      ${on('serv') && people.length ? html`<section class="r-section ${keepCls(Math.max(svcs.length, fns.length) * 2)}"><h3 class="r-h">Por serviço e por função</h3><div class="fr-2">
        <div><h4 class="fr-h4">Serviço (apropriação)</h4><ul class="fr-bars">${svcs.map(x => html`<li><div><span>${x.name}</span><b>${mny ? money(x.value) : `${n2(x.diarias)} diária(s)`}</b></div>${bar(mny ? x.value : x.diarias, mny ? svcs[0].value : svcs[0].diarias)}<small>${n2(x.diarias)} diária(s) · ${x.people.size} pessoa(s)</small></li>`)}</ul></div>
        <div><h4 class="fr-h4">Função</h4><ul class="fr-bars">${fns.map(x => html`<li><div><span>${x.name}</span><b>${n2(x.diarias)} diária(s)</b></div>${bar(x.diarias, fns[0].diarias)}<small>${x.people.size} pessoa(s)${mny ? ` · ${money(x.value)}` : ''}</small></li>`)}</ul></div>
      </div></section>` : ''}

      ${on('emp') && !filtered && blocks.some(s => s.contracts.length) ? html`<section class="r-section ${keepCls(blocks.reduce((a, s) => a + s.contracts.length, 0))}"><h3 class="r-h">Empreitadas</h3>
        <table class="r-table"><thead><tr><th>Folha</th><th>Serviço</th><th>Empreiteiro</th><th class="num">Nesta folha</th><th class="num">Acumulado</th>${mny ? html`<th class="num">Medido</th>` : ''}</tr></thead>
        <tbody>${blocks.flatMap(s => s.contracts.map(c => html`<tr><td class="small nowrap">${s.code}</td><td>${c.service}</td><td class="small">${c.worker_name}</td><td class="num">${n2(c.pct)}%</td><td class="num">${n2(c.after_pct)}%</td>${mny ? html`<td class="num">${money(c.amount)}</td>` : ''}</tr>`))}</tbody></table></section>` : ''}

      ${meas && on('med') && meas.measurements.length ? html`<section class="r-section ${keepCls(meas.measurements.length + 4)}"><h3 class="r-h">Medição do terceiro x folhas</h3>
        <table class="r-table"><thead><tr><th>Data</th><th>Terceiro</th><th>Folhas</th><th class="num">Medido</th><th class="num">Folhas</th><th class="num">Diferença</th><th>Resultado</th></tr></thead>
        <tbody>${meas.measurements.map(m => html`<tr><td class="small nowrap">${fmtDate(m.ref_date)}</td><td>${m.supplier || '—'}</td><td class="small">${m.sheets.map(s => s.code).join(', ') || '—'}</td>
          <td class="num">${money(m.amount)}</td><td class="num">${money(m.sheets_total)}</td><td class="num ${m.diff < -0.004 ? 'late' : ''}">${money(m.diff)}</td>
          <td class="small"><b>${{ pago_mais: 'Pago a mais', pago_menos: 'Pago a menos', igual: 'Igual', sem_folhas: 'Sem folhas' }[m.result]}</b></td></tr>`)}
          <tr class="fr-sum"><td colspan="3">Total da obra</td><td class="num">${money(meas.totals.measured)}</td><td class="num">${money(meas.totals.covered)}</td><td class="num">${money(meas.totals.diff)}</td><td class="small">${meas.totals.uncovered_sheets ? `${meas.totals.uncovered_sheets} folha(s) sem medição` : ''}</td></tr></tbody></table></section>` : ''}

      ${on('div') && debts.length ? html`<section class="r-section ${keepCls(debts.length + 3)}"><h3 class="r-h">Dívidas anteriores</h3>
        ${Object.entries(dv.kinds).filter(([k]) => debts.some(d => d.kind === k)).map(([k, label]) => { const rows = debts.filter(d => d.kind === k); return html`<h4 class="fr-h4">${label}</h4>
          <table class="r-table fr-debts"><thead><tr><th>Origem</th>${k === 'pago_mais' ? '' : html`<th>Profissional</th>`}<th>Motivo</th><th class="num">Valor</th><th>Situação</th></tr></thead>
          <tbody>${rows.map(d => html`<tr><td class="small nowrap">${fmtDate(d.origin_date)}</td>${k === 'pago_mais' ? '' : html`<td>${d.worker_name || '—'}</td>`}<td class="small">${d.reason}</td>
            <td class="num ${k === 'pago_mais' ? 'fr-neg' : k === 'empresa_deve' ? 'fr-red' : ''}">${k === 'pago_mais' ? money(-d.amount) : money(d.amount)}</td><td class="small">${d.status === 'quitada' ? `Quitada ${fmtDate(d.settled_date)}${d.settled_note ? ` · ${d.settled_note}` : ''}` : html`<b>Em aberto</b>`}</td></tr>`)}
            <tr class="fr-sum"><td colspan="${k === 'pago_mais' ? 2 : 3}">Em aberto</td><td class="num ${k === 'pago_mais' ? 'fr-neg' : k === 'empresa_deve' ? 'fr-red' : ''}">${k === 'pago_mais' ? money(-debtOpen(k)) : money(debtOpen(k))}</td><td></td></tr></tbody></table>`; })}</section>` : ''}

      ${on('pag') && mny ? html`<section class="r-section ${keepCls(sheets.length)}"><h3 class="r-h">Pagamentos por folha</h3>
        <table class="r-table"><thead><tr><th>Folha</th><th>Período</th><th>Situação</th><th class="num">Total</th><th class="num">Cliente</th><th class="num">Empresa paga</th><th>Pagamento</th></tr></thead>
        <tbody>${sheets.map(s => html`<tr><td class="nowrap"><b>${s.code}</b></td><td class="small nowrap">${dm(s.start_date)} a ${dm(s.end_date)}</td><td class="small">${s.status === 'fechada' ? 'Fechada' : 'Aberta'}</td>
          <td class="num">${money(s.totals.total)}</td><td class="num">${s.totals.client ? money(s.totals.client) : '—'}</td><td class="num">${money(s.totals.company)}</td>
          <td class="small">${s.payment ? (s.payment.status === 'paga' ? `Pago${s.payment.paid_date ? ` ${dm(s.payment.paid_date)}` : ''}` : `A pagar ${dm(s.payment.due_date)}`) : s.payer === 'cliente' ? 'pago pelo cliente' : s.status === 'aberta' ? 'folha aberta' : s.payer ? '—' : 'quem paga não informado'}</td></tr>`)}</tbody></table></section>` : ''}

      ${on('ativ') && sheets.some(s => s.activities) ? html`<section class="r-section"><h3 class="r-h">Atividades desenvolvidas</h3>
        ${sheets.filter(s => s.activities).map(s => html`<div class="fr-act avoid"><b>${s.code} · ${dm(s.start_date)} a ${dm(s.end_date)}</b><p class="r-p pre">${s.activities}</p></div>`)}</section>` : ''}

      ${bms.length || debtFiles.length || comps.length ? html`<section class="r-section fr-bms"><h3 class="r-h">Anexos · ${[bms.length ? 'BM da medição' : '', comps.length ? 'comprovantes de pagamento' : '', debtFiles.length ? 'comprovantes das dívidas anteriores' : ''].filter(Boolean).join(' · ')}</h3>
        ${bms.map(m => html`<div class="fr-bm"><div class="fr-bm-h"><b>${m.supplier || 'Terceiro'}</b> · medição de ${fmtDate(m.ref_date)} · ${money(m.amount)}${m.sheets.length ? ` · folhas ${m.sheets.map(s => s.code).join(', ')}` : ''}</div>
          ${m.files.map(f => (f.mime === 'application/pdf'
            ? html`<div class="fr-bmpdf" data-pdf="/api/field-measurement-files/${f.id}" data-name="${f.original_name || 'BM.pdf'}"><p class="small muted">Carregando o PDF "${f.original_name || 'BM.pdf'}"…</p></div>`
            : html`<figure class="fr-bmp"><img src="/api/field-measurement-files/${f.id}" alt="BM"><figcaption>${f.original_name || 'BM (imagem)'}</figcaption></figure>`))}
        </div>`)}
        ${comps.map(c => html`<div class="fr-bm"><div class="fr-bm-h"><b>Comprovante de pagamento</b> · ${[...c.who].join(', ')} · ${[...c.sheets].join(', ')} · ${fmtDate(c.date)} · ${money(c.amount)}${c.notes ? ` · ${c.notes}` : ''}</div>
          ${fileBox(`/api/field-pay-files/${c.f.id}`, c.f, 'comprovante')}</div>`)}
        ${debtFiles.map(({ d, f }) => html`<div class="fr-bm"><div class="fr-bm-h"><b>Comprovante · dívida anterior</b> · ${d.worker_name || 'obra'} · ${d.kind_label} · ${money(d.amount)} · origem ${fmtDate(d.origin_date)}</div>
          <div class="fr-bmpdf" data-pdf="/api/field-debt-files/${f.id}" data-name="${f.original_name || 'comprovante.pdf'}"><p class="small muted">Carregando o PDF "${f.original_name || 'comprovante.pdf'}"…</p></div></div>`)}</section>` : ''}
      `}

      <footer class="r-footer"><span>Charão Engenharia & Construção · Folha de Campo · ${p.code}</span><span>Documento gerado pelo sistema Charão Gestão de Obras</span></footer>
    </article></div>`,
    mount(root) {
      bindPrintToolbar(root);
      // Carta de apresentação: lê o PDF escolhido no computador e põe as páginas antes do relatório
      root.querySelector('#fr-cover')?.addEventListener('change', async e => {
        const file = e.target.files?.[0];
        if (!file) return;
        if (!isPdfFile(file)) return toast('A carta precisa ser um arquivo PDF.', 'error');
        toast('Preparando a carta de apresentação…', 'warn');
        try { const { pages } = await pdfPages(new Uint8Array(await file.arrayBuffer())); cover = { name: file.name, pages }; render(); }
        catch { toast('Não foi possível ler o PDF da carta.', 'error'); }
      });
      // Saiu do relatório: a carta escolhida é descartada (não fica guardada)
      window.addEventListener('hashchange', function off() {
        if (location.hash.startsWith('#/campo/relatorio')) return;
        window.removeEventListener('hashchange', off);
        cover?.pages.forEach(pg => pg.src.startsWith('blob:') && URL.revokeObjectURL(pg.src)); cover = null;
      });
      root.querySelector('#fr-cover-rm')?.addEventListener('click', () => { cover?.pages.forEach(pg => pg.src.startsWith('blob:') && URL.revokeObjectURL(pg.src)); cover = null; render(); });
      setPageFooter(`Charão · Folha de Campo · ${p.code} · ${p.name}`);
      root.querySelector('#fr-opts')?.addEventListener('toggle', e => { optsOpen = e.target.open; });
      // Enquanto as páginas do BM em PDF são preparadas, o botão de imprimir espera
      if (root.querySelector('[data-pdf]')) {
        const pb = root.querySelector('#do-print');
        const label = pb.innerHTML;
        pb.disabled = true; pb.textContent = 'Preparando o BM…';
        renderPdfs(root).finally(() => { pb.disabled = false; pb.innerHTML = label; });
      }
      root.querySelector('#fr-obra').addEventListener('change', e => go({ obra: e.target.value, pessoa: '', funcao: '' }));
      root.querySelector('#fr-de')?.addEventListener('change', e => go({ de: e.target.value }));
      root.querySelector('#fr-ate')?.addEventListener('change', e => go({ ate: e.target.value }));
      root.querySelector('#fr-por').addEventListener('change', e => go({ por: e.target.value, de: '', ate: '', folhas: '' }));
      // Folhas: marcar não recarrega a tela; o relatório só muda em "Atualizar relatório" (ao menos uma marcada)
      const fBoxes = [...root.querySelectorAll('[data-folha]')];
      const fApply = root.querySelector('#fr-fapply'), fCount = root.querySelector('#fr-fcount');
      const fSync = () => {
        const ids = fBoxes.filter(x => x.checked).map(x => Number(x.dataset.folha));
        const cur = [...picked].sort((a, b) => a - b).join(','), now = ids.sort((a, b) => a - b).join(',');
        fApply.disabled = !ids.length || now === cur;
        fCount.textContent = ids.length ? `${ids.length} de ${obraSheets.length} folha(s) marcada(s)` : 'Nenhuma folha marcada';
      };
      fBoxes.forEach(c => c.addEventListener('change', fSync));
      root.querySelector('[data-fall]')?.addEventListener('click', () => { fBoxes.forEach(x => { x.checked = true; }); fSync(); });
      root.querySelector('[data-fnone]')?.addEventListener('click', () => { fBoxes.forEach(x => { x.checked = false; }); fSync(); });
      fApply?.addEventListener('click', () => go({ folhas: fBoxes.filter(x => x.checked).map(x => x.dataset.folha).join(',') }));
      root.querySelector('#fr-pes').addEventListener('change', e => go({ pessoa: e.target.value }));
      root.querySelector('#fr-graf')?.addEventListener('change', e => go({ graf: e.target.value }));
      root.querySelector('#fr-fun').addEventListener('change', e => go({ funcao: e.target.value }));
      root.querySelector('[data-pall]')?.addEventListener('click', () => go({ com: PARTS.filter(([k, , m]) => k !== 'ctrs' && (mny || !m)).map(x => x[0]).join(',') }));
      root.querySelector('[data-pnone]')?.addEventListener('click', () => go({ com: '' }));
      root.querySelectorAll('[data-part]').forEach(c => c.addEventListener('change', () => {
        if (c.checked) inc.add(c.dataset.part); else inc.delete(c.dataset.part);
        // Contrato completo e só saldo do contrato são alternativas: marcar uma desmarca a outra
        if (c.checked && c.dataset.part === 'ctr') inc.delete('ctrs');
        if (c.checked && c.dataset.part === 'ctrs') inc.delete('ctr');
        go({ com: [...inc].join(',') });
      }));
    },
  };
}

// ---------- Contrato de mão de obra no relatório (encontro de contas com o fornecedor, contrato até hoje) ----------
// Ordem: números principais, pagamento de folha × medição em destaque, gráfico, folhas × medição, contrato e aditivos,
// retrabalhos e, no final, o saldo contratual com a previsão de prazo.
function laborReport(c, graf, kpi) {
  const g = graf || autoGran(laborEvents(c));
  const ch = c.rows.length || c.entries.length ? laborChart(c, g, 760) : null; // A4: largura fixa
  const n = laborNums(c);
  const adds = c.entries.filter(e => e.kind === 'aditivo'), rws = c.entries.filter(e => e.kind === 'retrabalho');
  return html`<section class="r-section lc-resumo frc"><h3 class="r-h">Contrato de mão de obra · ${c.supplier}</h3>
    <p class="small muted" style="margin:0 0 8px">Encontro de contas do contrato até hoje: o que foi pago nas folhas (pelo cliente e pela Charão) × o que o fornecedor mediu.${c.supplier_doc ? ` CPF/CNPJ ${c.supplier_doc}.` : ''}</p>
    <div class="r-kpis frc-kpis avoid">
      ${kpi('Contrato', money(c.value), c.additions ? `${money(c.total)} + aditivos` : 'sem aditivos')}
      ${kpi('Pago em folha', money(n.folha), `${Math.round(n.folhaPct)}% do contrato · ${n.sheetsN} folha(s)`, '#eb6834')}
      ${kpi('Medido', money(c.measured_total), `${Math.round(n.medPct)}% do contrato`, '#2a78d6')}
      ${kpi('Saldo do fornecedor', signed(c.balance), saldoTxt(c.balance), c.balance < -0.004 ? '#C0392B' : c.balance > 0.004 ? '#1F6B41' : '#2A3D50')}
      ${(() => { const st = laborStatus(c, n); return kpi('Saldo contratual', st.left < -0.004 ? signed(st.left) : money(st.left), `contrato − pago ${money(st.paid)} (medição + folha)`, st.left < -0.004 ? '#C0392B' : '#2A3D50'); })()}
    </div>
    <div class="avoid"><h4 class="fr-h4">Pagamento de folha × medição do fornecedor</h4>${laborHighlight(c)}</div>
    ${ch ? html`<div class="frc-chart avoid"><h4 class="fr-h4">Acumulado (${GRAN[g].toLowerCase()}): medido × ${c.start?.paid || c.bm_known ? 'total pago' : 'pago nas folhas'}</h4>
      <p class="small muted frc-leg"><i style="background:#2a78d6"></i>Medido (− retrabalhos descontados) <i style="background:#eb6834"></i>${paidLine(c)} <i class="frc-dash"></i>Valor final do contrato <i style="background:rgba(31,107,65,.3)"></i>Medido acima <i style="background:rgba(192,57,43,.3)"></i>Pago acima da medição</p>
      ${raw(ch.svg)}${ch.y0 ? html`<p class="small muted" style="margin:2px 0 0">O eixo vertical começa em ${money(ch.y0)} para mostrar melhor a diferença.</p>` : ''}</div>` : ''}
    ${c.rows.length ? html`<div class="${keepCls(c.rows.length + 2)}"><h4 class="fr-h4">Folhas × medição do fornecedor</h4>
    <table class="r-table"><thead><tr><th>Folha</th><th>Período</th><th class="num">Pago na folha</th><th class="num">Medido</th><th class="num">Diferença</th><th class="num">Saldo acumulado</th></tr></thead><tbody>
      ${c.rows.map(x => html`<tr><td class="nowrap"><b>${x.sheets.map(y => y.code).join(', ') || 'Medição avulsa'}</b></td><td class="small nowrap">${dm(x.start_date)}${x.end_date !== x.start_date ? ` a ${dm(x.end_date)}` : ''}</td>
        <td class="num">${money(x.paid)}</td><td class="num">${x.measured === null ? 'aguardando' : money(x.measured)}</td><td class="num">${x.diff === null ? '—' : signed(x.diff)}</td><td class="num ${x.diff_acc < -0.004 ? 'late' : ''}">${signed(x.diff_acc)}</td></tr>`)}
      <tr class="fr-sum"><td colspan="2">Total</td><td class="num">${money(c.paid)}</td><td class="num">${money(c.measured)}</td><td class="num">${signed(c.measured - c.paid)}</td><td></td></tr></tbody></table></div>` : ''}
    <div class="${adds.length + 2 <= KEEP_ROWS ? 'avoid' : 'fr-flow'}"><h4 class="fr-h4">Contrato e aditivos</h4>
    <table class="r-table"><thead><tr><th>Data</th><th>Descrição</th><th class="num">Valor</th></tr></thead><tbody>
      <tr><td class="small nowrap">—</td><td><b>Contrato original</b> · ${c.supplier}</td><td class="num">${money(c.total)}</td></tr>
      ${adds.map(e => html`<tr><td class="small nowrap">${fmtDate(e.ref_date)}</td><td>Aditivo · ${e.description}</td><td class="num">${signed(e.amount)}</td></tr>`)}
      <tr class="fr-sum"><td colspan="2">Valor do contrato</td><td class="num">${money(c.value)}</td></tr></tbody></table></div>
    ${rws.length ? html`<div class="${keepCls(rws.length + 2)}"><h4 class="fr-h4">Retrabalhos e gastos extras do fornecedor</h4>
    <table class="r-table"><thead><tr><th>Data</th><th>O que aconteceu</th><th class="num">Valor</th><th>Desconta do fornecedor</th></tr></thead><tbody>
      ${rws.map(e => html`<tr><td class="small nowrap">${fmtDate(e.ref_date)}</td><td>${e.description}</td><td class="num">${money(e.amount)}</td><td class="small">${e.deduct ? 'Sim' : 'Não (só registrado)'}</td></tr>`)}
      <tr class="fr-sum"><td colspan="2">Descontado do fornecedor</td><td class="num">${money(c.deducted)}</td><td></td></tr></tbody></table></div>` : ''}
    <div class="avoid frc-final"><h4 class="fr-h4">Saldo contratual</h4>${laborSaldoBlock(c)}</div>
  </section>`;
}

// Status do contrato (resumo, sem o detalhe das medições, folhas × BM e gráfico): valor do contrato,
// valor pago (medição + folha) e o saldo contratual (contrato − valor pago)
function laborContractReport(c, kpi) {
  const n = laborNums(c);
  const st = laborStatus(c, n);
  const neg = st.left < -0.004;
  return html`<section class="r-section lc-resumo frc avoid"><h3 class="r-h">Status do contrato de mão de obra · ${c.supplier}</h3>
    <p class="small muted" style="margin:0 0 8px">Valor do contrato, valor pago (medição do fornecedor + folhas pagas pelo cliente e pela Charão) e o saldo contratual.${c.supplier_doc ? ` CPF/CNPJ ${c.supplier_doc}.` : ''}</p>
    <div class="r-kpis avoid">
      ${kpi('Valor do contrato', money(c.value), c.additions ? `${money(c.total)} + aditivos` : 'sem aditivos')}
      ${kpi('Valor pago (medição + folha)', money(st.paid), `medição ${money(st.bm)}${n.lastBM ? ` até ${dm(n.lastBM)}` : ''} · folha ${money(st.folha)}`, '#eb6834')}
      ${kpi('Saldo contratual', neg ? signed(st.left) : money(st.left), neg ? 'pago passou do contrato' : `${Math.round(100 - st.pct)}% do contrato`, neg ? '#C0392B' : '#2A3D50')}
    </div>
    <div class="frc-final">${laborContractOnly(c)}</div>
  </section>`;
}
