// Fornecedores (Gestão de Obras): cadastro único dos fornecedores dos mapas de cotação de todos os projetos,
// histórico de cotações por fornecedor e pesquisa por item cotado (para aproveitar preços em outro projeto).
import { html, api, icon, fmtDate, scopedSignal } from '../core.js';
import { toast } from '../ui.js';
import { pageHead } from './shared.js';
import { supplierSheet } from './supplier-form.js';

const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const money = v => (v === null || v === undefined ? '—' : BRL.format(Number(v) || 0));
const qtyFmt = v => (v === null || v === undefined || v === '' ? '—' : Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 3 }));
const d0 = d => (d ? fmtDate(d) : '—');
const norm = v => String(v || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const STATUS = { enviada: ['Aguardando', 'qt-s-wait'], recebida: ['Recebida', 'qt-s-ok'], declinou: ['Declinou', 'qt-s-no'] };
const median = arr => { if (!arr.length) return null; const s = [...arr].sort((a, b) => a - b); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

// Resultado da pesquisa por item: agrupado por descrição + unidade, do menor preço (com frete rateado) para o maior
function searchResults(res) {
  if (!res.rows.length) return html`<section class="card card-pad"><p class="muted">Nenhum preço encontrado para "${res.q}". Tente outra palavra (ex.: só "cabo" ou "2,5").</p></section>`;
  const groups = new Map();
  for (const r of res.rows) {
    const k = `${norm(r.description)}|${norm(r.unit)}`;
    if (!groups.has(k)) groups.set(k, { description: r.description, unit: r.unit, discipline: r.discipline, rows: [] });
    groups.get(k).rows.push(r);
  }
  return html`<section class="card sup-search"><div class="card-head"><h2>${icon('search')}Itens cotados com "${res.q}"</h2><span class="sub">${groups.size} item(ns) · ${res.rows.length} preço(s)${res.rows.length >= 500 ? ' · mostrando os 500 primeiros' : ''}</span></div>
    <div class="card-body">${[...groups.values()].map(g => {
      const prices = g.rows.map(r => r.price_freight);
      const min = Math.min(...prices);
      return html`<div class="sup-item">
        <div class="sup-item-h"><b>${g.description}</b><small class="muted">${g.discipline}${g.unit ? ` · ${g.unit}` : ''} · menor ${money(min)} · mediana ${money(median(prices))}</small></div>
        <div class="table-wrap"><table class="data sup-t"><thead><tr><th>Fornecedor</th><th>Projeto</th><th>Recebida em</th><th class="num">Qtd.</th><th class="num">Preço unit.</th><th class="num">Com frete</th></tr></thead>
          <tbody>${g.rows.map(r => html`<tr class="${r.price_freight === min ? 'is-best' : ''}">
            <td data-l="Fornecedor"><a href="#/fornecedores?f=${encodeURIComponent(r.supplier_name)}&abrir=${r.supplier_id}">${r.supplier_name}</a>${r.price_freight === min && g.rows.length > 1 ? html` <span class="qt-pill qt-s-ok">menor</span>` : ''}</td>
            <td data-l="Projeto"><a href="#/projetos/${r.project_id}/cotacoes">${r.project_code}</a> <small class="muted">${r.project_name}</small></td>
            <td data-l="Recebida em">${d0(r.received_date)}${r.revision ? html` <small class="muted">rev. ${r.revision}</small>` : ''}</td>
            <td data-l="Qtd." class="num">${qtyFmt(r.qty)}</td>
            <td data-l="Preço unit." class="num">${money(r.price)}</td>
            <td data-l="Com frete" class="num">${r.price_freight !== r.price ? money(r.price_freight) : '—'}</td></tr>`)}</tbody></table></div>
      </div>`;
    })}</div></section>`;
}

// Histórico de um fornecedor: cada item cotado, em qual projeto, situação e preço
function historyBox(h) {
  if (!h.rows.length) return html`<p class="muted">Sem cotações nos projetos que você acessa.</p>`;
  return html`<div class="table-wrap"><table class="data sup-t"><thead><tr><th>Projeto</th><th>Item</th><th>Enviada</th><th>Situação</th><th class="num">Qtd.</th><th class="num">Preço unit.</th></tr></thead>
    <tbody>${h.rows.map(r => {
      const st = r.price !== null ? STATUS.recebida : STATUS[r.status] || STATUS.enviada;
      return html`<tr class="${r.best ? 'is-best' : ''}">
        <td data-l="Projeto"><a href="#/projetos/${r.project_id}/cotacoes">${r.project_code}</a></td>
        <td data-l="Item"><b>${r.description}</b><small class="muted"> · ${r.discipline}${r.unit ? ` · ${r.unit}` : ''}${r.code ? ` · ${r.code}` : ''}</small></td>
        <td data-l="Enviada">${d0(r.sent_date)}</td>
        <td data-l="Situação"><span class="qt-pill ${st[1]}">${st[0]}</span>${r.received_date && r.price !== null ? html` <small class="muted">${d0(r.received_date)}</small>` : ''}${r.best ? html` <span class="qt-pill qt-s-ok">menor preço</span>` : ''}</td>
        <td data-l="Qtd." class="num">${qtyFmt(r.qty)}</td>
        <td data-l="Preço unit." class="num">${money(r.price)}</td></tr>`;
    })}</tbody></table></div>`;
}

export async function view({ query, setQuery, render }) {
  const q = (query.get('q') || '').trim(), f = (query.get('f') || '').trim(), open = Number(query.get('abrir')) || null;
  const [d, res] = await Promise.all([api('/suppliers/directory'), q ? api('/suppliers/search', { query: { q } }) : null]);
  const fl = norm(f);
  const list = d.suppliers.filter(s => !fl || norm(`${s.name} ${s.cnpj || ''} ${s.contact || ''} ${s.disciplines.join(' ')}`).includes(fl));
  const withQuotes = d.suppliers.filter(s => s.requests).length;
  return {
    title: 'Fornecedores',
    html: html`${pageHead({ eyebrow: 'Gestão de Obras', title: 'Fornecedores', sub: `${d.suppliers.length} fornecedor(es) cadastrados nos mapas de cotação · ${withQuotes} com cotações nos projetos que você acessa`,
        actions: d.can_edit ? html`<button type="button" class="btn btn-primary" data-sup-new>${icon('plus')}Novo fornecedor</button>` : '' })}
      <form class="toolbar sup-filters" id="sup-f" role="search">
        <label class="search">${icon('search')}<span class="sr-only">Pesquisar item cotado</span><input type="search" name="q" value="${q}" placeholder="Pesquisar item cotado (ex.: cabo 2,5 mm, porcelanato)" autocomplete="off"></label>
        <label class="search">${icon('users')}<span class="sr-only">Filtrar fornecedor</span><input type="search" name="f" value="${f}" placeholder="Filtrar fornecedor, CNPJ ou disciplina" autocomplete="off"></label>
        <button type="submit" class="btn btn-ghost">Pesquisar</button>
      </form>
      ${res ? searchResults(res) : ''}
      <section class="card sup-list"><div class="card-head"><h2>${icon('users')}Cadastro de fornecedores</h2><span class="sub">${list.length} de ${d.suppliers.length}</span></div>
        ${list.length ? html`<div class="sup-rows">${list.map(s => html`<div class="sup-row ${s.active ? '' : 'is-muted'}" data-sup="${s.id}">
          <div class="sup-main">
            <div class="sup-name"><b>${s.name}</b>${s.active ? '' : html` <small class="muted">(inativo)</small>`}<small class="muted">${[s.cnpj, s.contact, s.phone, s.email].filter(Boolean).join(' · ') || 'sem contato cadastrado'}</small>
              ${s.disciplines.length ? html`<span class="sup-disc">${s.disciplines.map(x => html`<span class="chip-s">${x}</span>`)}</span>` : ''}</div>
            <div class="sup-stats"><span><b>${s.projects}</b> projeto(s)</span><span><b>${s.requests}</b> solicitação(ões)</span><span><b>${s.prices}</b> preço(s)</span>${s.wins ? html`<span><b>${s.wins}</b> menor(es) preço(s)</span>` : ''}${s.declined ? html`<span>${s.declined} declinou</span>` : ''}${s.last_date ? html`<span>última ${d0(s.last_date)}</span>` : ''}</div>
            <div class="sup-acts">${s.requests ? html`<button type="button" class="btn btn-ghost btn-sm" data-sup-hist="${s.id}" aria-expanded="false">${icon('history')}Histórico</button>` : ''}
              ${d.can_edit ? html`<button type="button" class="btn btn-ghost btn-sm" data-sup-edit="${s.id}">${icon('edit')}Editar</button>` : ''}</div>
          </div>
          <div class="sup-hist" hidden></div>
        </div>`)}</div>` : html`<div class="card-body"><p class="muted">${d.suppliers.length ? 'Nenhum fornecedor com este filtro.' : 'Nenhum fornecedor cadastrado. Os fornecedores entram pelas Cotações dos projetos (ou pelo botão Novo fornecedor).'}</p></div>`}
      </section>`,
    mount(root) {
      const form = root.querySelector('#sup-f');
      form.addEventListener('submit', e => { e.preventDefault(); setQuery({ q: form.q.value.trim(), f: form.f.value.trim() }); render(); });
      const byId = new Map(d.suppliers.map(s => [s.id, s]));
      const toggle = async (btn, force) => {
        const row = btn.closest('.sup-row');
        const box = row.querySelector('.sup-hist');
        const on = force ?? btn.getAttribute('aria-expanded') !== 'true';
        btn.setAttribute('aria-expanded', String(on));
        box.hidden = !on;
        if (on && !box.dataset.loaded) {
          box.innerHTML = '<p class="muted">Carregando…</p>';
          try { box.innerHTML = historyBox(await api(`/suppliers/${row.dataset.sup}/history`)).toString(); box.dataset.loaded = '1'; }
          catch (ex) { box.innerHTML = ''; toast(ex.message, 'error'); }
        }
      };
      root.addEventListener('click', async e => {
        const h = e.target.closest('[data-sup-hist]');
        if (h) return toggle(h);
        const ed = e.target.closest('[data-sup-edit]');
        if (ed) { if (await supplierSheet(byId.get(Number(ed.dataset.supEdit)))) { toast('Fornecedor atualizado.'); render(); } return; }
        if (e.target.closest('[data-sup-new]')) { if (await supplierSheet()) { toast('Fornecedor cadastrado.'); render(); } }
      }, { signal: scopedSignal(root, 'sup') });
      if (open) {
        const b = root.querySelector(`[data-sup-hist="${open}"]`);
        if (b) { toggle(b, true); b.closest('.sup-row').scrollIntoView({ block: 'start' }); }
      }
    },
  };
}
