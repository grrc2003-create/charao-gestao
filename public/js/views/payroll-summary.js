// Resumo da Folha (Administrativa): análises dos últimos meses e pendências — as de quem cuida da folha e as das pessoas.
import { html, icon } from '../core.js';
import { kpi } from './shared.js';

const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const BRL0 = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
const money = v => BRL.format(Number(v) || 0);
const MONTH = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const mLabel = ref => `${MONTH[Number(ref.slice(5, 7)) - 1]}/${ref.slice(2, 4)}`;
const refLabel = ref => `${ref.slice(5, 7)}/${ref.slice(0, 4)}`;
const pctTxt = v => `${v > 0 ? '+' : ''}${String(v).replace('.', ',')}%`;
// Ordem fixa e validada (a mesma da corrida dos indicadores)
const PARTS = [
  { key: 'base', label: 'Bolsa/valor', color: '#2a78d6' },
  { key: 'vt', label: 'VT', color: '#eb6834' },
  { key: 'vr', label: 'VR', color: '#1baf7a' },
  { key: 'reimbursement', label: 'Reembolso', color: '#eda100' },
];

// Total por folha, empilhado por componente. A altura é a do total; cada parte tem o valor no toque/passar o mouse.
function monthsChart(series) {
  if (!series.length) return '';
  const max = Math.max(...series.map(s => s.total), 1);
  const lastI = series.length - 1;
  return html`<div class="ps-chart" role="img" aria-label="Total de cada folha nos últimos meses">
    <div class="ps-bars">${series.map((s, i) => html`<a class="ps-col" href="#/folha/${s.id}" title="Folha ${refLabel(s.ref)} · ${money(s.total)}${s.status === 'aberta' ? ' (aberta: valores ainda podem mudar)' : ''}">
      <span class="ps-val ${i === lastI ? 'is-on' : ''}">${BRL0.format(s.total)}</span>
      <span class="ps-stack ${s.status === 'aberta' ? 'is-open' : ''}" style="--h:${Math.max(0.01, s.total / max).toFixed(4)}">${PARTS.filter(p => s[p.key] > 0).map(p => html`<span style="--c:${p.color};flex:${s[p.key]}" title="${p.label} ${refLabel(s.ref)}: ${money(s[p.key])}"></span>`)}</span>
      <span class="ps-m">${mLabel(s.ref)}</span></a>`)}</div>
    <div class="ps-legend">${PARTS.map(p => html`<span><i style="--c:${p.color}"></i>${p.label}</span>`)}<span><i class="is-open"></i>Folha aberta</span></div>
  </div>`;
}

// Cada pessoa: valor na última folha, média do período e a diferença para a média
function peopleTable(d) {
  if (!d.people.length) return '';
  const lastRef = d.series[d.series.length - 1]?.ref;
  return html`<div class="ps-people"><div class="sub-label">Por pessoa <span class="muted">· última folha (${lastRef ? refLabel(lastRef) : '—'}) x média dos meses</span></div>
    <table class="ps-table"><thead><tr><th>Pessoa</th><th class="num">Última folha</th><th class="num">Média</th><th class="num">x média</th></tr></thead>
    <tbody>${d.people.map(p => {
      const last = p.values[p.values.length - 1];
      const diff = last !== null && p.avg ? Math.round(((last - p.avg) / p.avg) * 1000) / 10 : null;
      return html`<tr><td>${p.name}<small class="muted"> · ${p.months} ${p.months === 1 ? 'folha' : 'folhas'}</small></td>
        <td class="num">${last === null ? html`<span class="muted">fora</span>` : money(last)}</td><td class="num">${money(p.avg)}</td>
        <td class="num ${diff > 0 ? 'ps-up' : diff < 0 ? 'ps-down' : ''}">${diff === null || p.months < 2 ? '—' : `${diff > 0 ? '▲' : diff < 0 ? '▼' : ''} ${pctTxt(diff)}`}</td></tr>`;
    })}</tbody></table></div>`;
}

const KIND_ICON = { fechar: 'check', criar: 'plus', pagar: 'wallet', reembolso: 'wallet', cadastro: 'user', nf: 'file', assinatura: 'edit' };
const pendRow = it => {
  const inner = html`<span class="ps-ic">${icon(KIND_ICON[it.kind] || 'alert')}</span><div class="grow"><div class="row-title">${it.label}</div>${it.detail ? html`<div class="row-meta"><span>${it.detail}</span></div>` : ''}</div>
    ${it.amount ? html`<b class="ps-amt">${money(it.amount)}</b>` : ''}`;
  if (it.kind === 'criar') return html`<li><button type="button" class="row-link ps-pend" data-new>${inner}<span class="chev">${icon('chevron')}</span></button></li>`;
  if (it.kind === 'reembolso') return html`<li><a class="row-link ps-pend" href="#rb-pend" data-ps-jump>${inner}<span class="chev">${icon('chevron')}</span></a></li>`;
  const href = it.href || (it.month_id ? `#/folha/${it.month_id}` : null);
  return href ? html`<li><a class="row-link ps-pend" href="${href}">${inner}<span class="chev">${icon('chevron')}</span></a></li>` : html`<li><div class="row-link ps-pend">${inner}</div></li>`;
};

export function payrollSummary(d) {
  if (!d || !d.series.length) return '';
  const { last, prev, pending } = d;
  const mine = [...pending.mine, ...pending.own.map(i => ({ ...i, detail: 'sua, como pessoa da folha', href: i.kind === 'assinatura' ? `#/imprimir/meu-recibo/${i.month_id}` : '#/painel' }))];
  const teamN = pending.team.reduce((n, p) => n + p.items.length, 0);
  return html`<section class="card section ps-card">
    <div class="card-head"><h2>${icon('reports')}Resumo da folha</h2><span class="sub">últimas ${d.series.length} ${d.series.length === 1 ? 'folha' : 'folhas'}</span></div>
    <div class="card-body">
      <div class="kpis kpis-4">
        ${kpi({ label: `Última folha (${refLabel(last.ref)})`, value: money(last.total), color: '#2A3D50', foot: last.status === 'aberta' ? 'aberta: ainda pode mudar' : `${last.people} ${last.people === 1 ? 'pessoa' : 'pessoas'}` })}
        ${kpi({ label: 'Variação x folha anterior', value: d.change_pct === null ? '—' : pctTxt(d.change_pct), color: '#2A3D50', foot: prev ? `${refLabel(prev.ref)}: ${money(prev.total)}` : 'sem folha anterior' })}
        ${kpi({ label: 'Custo médio por pessoa', value: d.avg_per_person === null ? '—' : money(d.avg_per_person), color: '#2A3D50', foot: `na folha ${refLabel(last.ref)} · ${d.active_people} ativa(s) no cadastro` })}
        ${kpi({ label: `Total das ${d.series.length} folhas`, value: money(d.period_total), color: '#2A3D50', foot: `${refLabel(d.series[0].ref)} a ${refLabel(last.ref)}` })}
      </div>
      <div class="ps-grid">
        <div><div class="sub-label">Total por folha</div>${monthsChart(d.series)}</div>
        ${peopleTable(d)}
      </div>
    </div>
  </section>
  <div class="grid grid-2 section ps-pends">
    <section class="card"><div class="card-head"><h2>${icon('alert')}Suas pendências</h2><span class="sub">${mine.length ? `${mine.length} ${mine.length === 1 ? 'item' : 'itens'}` : 'nada pendente'}</span></div>
      ${mine.length ? html`<ul class="rows">${mine.map(pendRow)}</ul>` : html`<div class="card-body muted">Nenhuma pendência sua na folha. 👍</div>`}</section>
    <section class="card"><div class="card-head"><h2>${icon('users')}Pendências dos colaboradores</h2><span class="sub">${teamN ? `${teamN} ${teamN === 1 ? 'item' : 'itens'} · avisados no Meu painel` : 'nada pendente'}</span></div>
      ${pending.team.length ? html`<ul class="rows">${pending.team.map(p => html`<li class="ps-person"><div class="row-title">${p.name}</div>
        <ul class="ps-items">${p.items.map(it => html`<li><a href="#/folha/${it.month_id}">${icon(KIND_ICON[it.kind])}${it.label}</a></li>`)}</ul></li>`)}</ul>`
        : html`<div class="card-body muted">Todos com as notas informadas e os recibos assinados. 👍</div>`}</section>
  </div>`;
}

export function bindPayrollSummary(root) {
  root.querySelectorAll('[data-ps-jump]').forEach(a => a.addEventListener('click', e => {
    e.preventDefault();
    document.getElementById('rb-pend')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }));
}
