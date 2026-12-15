// Cotações → Produtividade: lançamentos por pessoa e por dia e o que falta preencher no mapa, com filtro por equipe.
import { html, raw, api, fmtDate, fmtDateTime, todayISO } from '../core.js';
import { toast } from '../ui.js';
import { pageHead, kpi } from './shared.js';

const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const METRICS = {
  precos: ['Preços', c => c.novo + c.atualizado],
  solicitacoes: ['Solicitações', c => c.solicitacao],
  propostas: ['Propostas', c => c.proposta],
  cobrancas: ['Cobranças', c => c.cobranca],
};
const KIND = { novo: 'Preço novo', atualizado: 'Preço atualizado', solicitacao: 'Solicitação enviada', proposta: 'Proposta lançada', cobranca: 'Cobrança' };
const ZERO = { novo: 0, atualizado: 0, solicitacao: 0, proposta: 0, cobranca: 0 };
const WEEK = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const shift = (d, n) => new Date(Date.parse(d) + n * 86400e3).toISOString().slice(0, 10);
const dec = v => (Math.round(v * 10) / 10).toLocaleString('pt-BR');
const pctOf = (a, b) => (b ? Math.floor((a / b) * 100) : null);
const sum = (a, b) => { const o = {}; for (const k of Object.keys(ZERO)) o[k] = a[k] + b[k]; return o; };
const mapHref = r => `#/projetos/${r.project_id}/cotacoes?item=${r.item_id}`;

// ---------- Evolução (gráfico por pessoa) ----------
// Situação: média por dia do período × período anterior de mesmo tamanho; variação de até 10% é considerada estável
function evolution(p) {
  if (!p.now_days || (!p.now && !p.before)) return null;
  const now = p.now / p.now_days, before = p.before_days ? p.before / p.before_days : 0;
  if (!before) return { k: 'new', label: 'Começou a lançar', now, before: null };
  const pct = Math.round(((now - before) / before) * 100);
  return { k: pct >= 10 ? 'up' : pct <= -10 ? 'down' : 'flat', label: pct >= 10 ? 'Progredindo' : pct <= -10 ? 'Em queda' : 'Estável', now, before, pct };
}
const ARROW = { up: 'M12 19V5M6 11l6-6 6 6', down: 'M12 5v14M6 13l6 6 6-6', flat: 'M5 12h14', new: 'M12 5v14M5 12h14' };
const nice = v => { if (v <= 4) return 4; const p = 10 ** Math.floor(Math.log10(v)); return [1, 2, 4, 5, 6, 8, 10].map(m => m * p).find(x => x >= v && x % 2 === 0) || 10 * p; };

// Barras = quantidade do dia; linha = média dos últimos 5 dias de trabalho
function chart({ days, values, trend, top, uid, name, today }) {
  const W = 360, H = 150, L = 28, R = 6, T = 8, B = 20, pw = W - L - R, ph = H - T - B, step = pw / days.length;
  const bw = Math.max(1.5, Math.min(24, step - 2)), x = i => L + step * (i + 0.5), y = v => T + ph * (1 - v / top);
  const every = Math.ceil(days.length / 7);
  const bar = (v, i) => {
    if (!v) return '';
    const h = y(0) - y(v), r = Math.min(4, bw / 2, h), a = x(i) - bw / 2, b = a + bw;
    return `<path class="qpr-bar${days[i].day === today ? ' is-now' : ''}" d="M${a} ${y(0)}V${y(v) + r}Q${a} ${y(v)} ${a + r} ${y(v)}H${b - r}Q${b} ${y(v)} ${b} ${y(v) + r}V${y(0)}Z"/>`;
  };
  const pts = trend.map((v, i) => (v === null || v === undefined ? null : `${x(i).toFixed(1)} ${y(Math.min(v, top)).toFixed(1)}`)).filter(Boolean);
  return html`<svg class="qpr-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${name}: quantidade por dia e tendência. Os números estão na tabela Dia a dia.">
    ${raw([0, top / 2, top].map(v => `<line class="qpr-grid" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text class="qpr-ax" x="${L - 5}" y="${y(v) + 3.5}" text-anchor="end">${v}</text>`).join(''))}
    ${raw(days.map((d, i) => ((days.length - 1 - i) % every ? '' : `<text class="qpr-ax" x="${Math.min(x(i), W - 15)}" y="${H - 5}" text-anchor="middle">${fmtDate(d.day).slice(0, 5)}</text>`)).join(''))}
    ${raw(values.map(bar).join(''))}
    ${pts.length > 1 ? raw(`<polyline class="qpr-line" points="${pts.join(' ')}"/>`) : ''}
    ${raw(days.map((d, i) => `<rect class="qpr-hit" x="${L + step * i}" y="${T}" width="${step}" height="${ph + B}" data-tip-day="${i}" ${uid ? `data-tip-who="${uid}"` : ''}/>`).join(''))}</svg>`;
}

export async function view({ params, query, setQuery, render }) {
  const t0 = todayISO(), all = query.get('todos') === '1';
  const from = query.get('de') || shift(t0, -6), to = query.get('ate') || t0;
  const base = `/projects/${params.id}/quotes/productivity`;
  const d = await api(base, { query: { de: from, ate: to, todos: all ? '1' : '' } });
  // Equipe = liderados diretos + o próprio líder
  const teams = [...new Map(d.people.filter(p => p.manager_id).map(p => [String(p.manager_id), p.manager_name]))].sort((a, b) => a[1].localeCompare(b[1], 'pt-BR'));
  const team = teams.some(t => t[0] === query.get('equipe')) ? query.get('equipe') : '';
  const met = METRICS[query.get('ver')] ? query.get('ver') : 'precos';
  const people = d.people.filter(p => !team || String(p.manager_id) === team || String(p.id) === team);
  const cell = (uid, day) => d.counts[uid]?.[day] || ZERO;
  const rows = people.map(p => {
    const t = Object.values(d.counts[p.id] || {}).reduce(sum, ZERO), prices = t.novo + t.atualizado;
    return { ...p, t, prices, avg: p.work_days ? prices / p.work_days : null };
  }).sort((a, b) => b.prices - a.prices || a.name.localeCompare(b.name, 'pt-BR'));
  const tot = rows.map(r => r.t).reduce(sum, ZERO), prices = tot.novo + tot.atualizado;
  const workSum = rows.reduce((s, r) => s + (r.work_days || 0), 0);
  const value = METRICS[met][1];
  const todayPrices = rows.reduce((s, r) => s + METRICS.precos[1](cell(r.id, d.today)), 0);
  const nameOf = new Map(d.people.map(p => [p.id, p.name]));
  // Nome curto na tabela do dia a dia; com o último nome quando há dois iguais
  const first = n => n.split(' ')[0];
  const short = r => (rows.filter(x => first(x.name) === first(r.name)).length > 1 ? `${first(r.name)} ${r.name.split(' ').slice(-1)[0]}` : first(r.name));
  const fill = d.filling.filter(f => (f.user_id ? people.some(p => p.id === f.user_id) : !team))
    .map(f => ({ ...f, name: f.user_id ? nameOf.get(f.user_id) || '—' : 'Sem responsável', pct: pctOf(f.ok, f.total) }))
    .sort((a, b) => (!a.user_id) - (!b.user_id) || b.pending - a.pending || a.name.localeCompare(b.name, 'pt-BR'));
  const max = Math.max(1, ...rows.flatMap(r => d.days.map(x => value(cell(r.id, x.day)))));
  // Gráficos: mesma escala para todas as pessoas (dá para comparar); a equipe tem escala própria
  const unit = METRICS[met][0].toLowerCase();
  const series = rows.map(r => ({ id: r.id, name: r.name, values: d.days.map(x => value(cell(r.id, x.day))), p: r.progress[met], trend: r.progress[met].trend }))
    .map(s => ({ ...s, ev: evolution(s.p) }));
  const active = series.filter(s => s.ev || s.values.some(Boolean)), idle = series.filter(s => !active.includes(s));
  if (active.length > 1) {
    const p = active.reduce((a, s) => ({ now: a.now + s.p.now, now_days: a.now_days + s.p.now_days, before: a.before + s.p.before, before_days: a.before_days + s.p.before_days }), { now: 0, now_days: 0, before: 0, before_days: 0 });
    active.unshift({ id: 0, name: team ? `Equipe de ${teams.find(t => t[0] === team)[1]}` : 'Todos juntos', values: d.days.map((_, i) => active.reduce((a, s) => a + s.values[i], 0)),
      trend: d.days.map((_, i) => active.reduce((a, s) => a + (s.trend[i] || 0), 0)), ev: evolution(p) });
  }
  const topOf = list => nice(Math.max(1, ...list.flatMap(s => [...s.values, ...s.trend.map(v => v || 0)])));
  const topPeople = topOf(active.filter(s => s.id)), seriesOf = new Map(active.map(s => [s.id, s]));
  const evoCard = s => html`<figure class="qpr-fig"><figcaption><b>${s.name}</b>${s.ev ? html`<span class="qpr-ev qpr-${s.ev.k}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ARROW[s.ev.k]}"/></svg>${s.ev.label}${s.ev.pct && s.ev.pct < 1000 ? ` ${s.ev.pct > 0 ? '+' : '−'}${Math.abs(s.ev.pct)}%` : ''}</span>` : ''}
      <small>${!s.ev ? 'Ainda sem base para comparar' : s.ev.before === null ? `${dec(s.ev.now)} por dia; nada no período anterior` : `De ${dec(s.ev.before)} para ${dec(s.ev.now)} por dia${s.id ? '' : ', por pessoa'}`}</small></figcaption>
    ${chart({ days: d.days, values: s.values, trend: s.trend, top: s.id ? topPeople : topOf([s]), uid: s.id, name: s.name, today: d.today })}</figure>`;
  const evoBody = d.days.length < 3 ? html`<p class="muted">Escolha um período de 3 dias ou mais para ver a evolução.</p>`
    : !active.length ? html`<p class="muted">Nenhum lançamento no período nem no anterior.</p>`
      : html`<div class="qpr-leg"><span><i class="qpr-k-bar"></i>${METRICS[met][0]} no dia</span><span><i class="qpr-k-line"></i>Tendência (média dos últimos 5 dias de trabalho)</span></div>
        <div class="qpr-figs">${active.map(evoCard)}</div>
        <p class="qpr-note">Comparação com ${fmtDate(d.previous.from)} a ${fmtDate(d.previous.to)}${d.to >= d.today ? ', sem contar hoje' : ''}.${idle.length ? ` Sem ${unit}: ${idle.map(s => s.name).join(', ')}.` : ''}</p>`;
  const presets = [['Hoje', t0, t0], ['7 dias', shift(t0, -6), t0], ['Este mês', `${t0.slice(0, 8)}01`, t0], ['30 dias', shift(t0, -29), t0]];
  const q = over => ({ de: from, ate: to, todos: all ? '1' : '', equipe: team, ver: met === 'precos' ? '' : met, ...over });

  const peopleTable = html`<div class="table-wrap"><table class="data qpr-t"><thead><tr><th>Pessoa</th><th class="num">Preços</th><th class="num">Novos</th><th class="num">Atualizados</th><th class="num">Média/dia útil</th><th class="num">Solicitações</th><th class="num">Propostas</th><th class="num">Cobranças</th></tr></thead>
    <tbody>${rows.map(r => html`<tr data-who="${r.id}" tabindex="0"><td><b>${r.name}</b></td><td class="num"><b>${r.prices}</b></td><td class="num">${r.t.novo}</td><td class="num">${r.t.atualizado}</td>
      <td class="num">${r.avg === null ? '—' : dec(r.avg)}</td><td class="num">${r.t.solicitacao}</td><td class="num">${r.t.proposta}</td><td class="num">${r.t.cobranca}</td></tr>`)}</tbody></table></div>`;
  const dayCell = (r, x) => {
    const n = value(cell(r.id, x.day));
    return html`<td class="num">${n ? html`<button type="button" class="qpr-cell" style="--a:${Math.round(12 + (n / max) * 33)}%" data-who="${r.id}" data-day="${x.day}" aria-label="${r.name}, ${fmtDate(x.day)}: ${n}">${n}</button>` : html`<span class="qpr-zero">${x.off ? '' : '0'}</span>`}</td>`;
  };
  const daysTable = html`<div class="table-wrap"><table class="data qpr-t qpr-days"><thead><tr><th>Dia</th>${rows.map(r => html`<th class="num" title="${r.name}">${short(r)}</th>`)}${rows.length > 1 ? html`<th class="num">Total</th>` : ''}</tr></thead>
    <tbody>${[...d.days].reverse().map(x => {
      const n = rows.reduce((s, r) => s + value(cell(r.id, x.day)), 0);
      return html`<tr class="${x.off ? 'qpr-off' : ''}"><td>${fmtDate(x.day).slice(0, 5)} <small>${WEEK[new Date(`${x.day}T12:00:00Z`).getUTCDay()]}</small></td>${rows.map(r => dayCell(r, x))}${rows.length > 1 ? html`<td class="num"><b>${n || (x.off ? '' : '0')}</b></td>` : ''}</tr>`;
    })}</tbody></table></div>`;
  const fillTable = html`<div class="table-wrap"><table class="data qpr-t"><thead><tr><th>Responsável</th><th class="num">Dados preenchidos</th><th class="num">Pendências</th><th class="num">Itens</th><th class="num">Com ${d.target}+ propostas</th><th class="num">Sem solicitação</th><th class="num">Vencidas sem cobrança</th></tr></thead>
    <tbody>${fill.map(f => html`<tr data-pend="${f.user_id}" tabindex="0"><td><b>${f.name}</b></td><td class="num">${f.pct === null ? '—' : html`<span class="qpr-pct"><i style="width:${f.pct}%"></i></span>${f.pct}%`}</td>
      <td class="num"><b>${f.pending}</b></td><td class="num">${f.items}</td><td class="num">${f.three} <small>(${pctOf(f.three, f.items)}%)</small></td><td class="num">${f.no_request}</td><td class="num">${f.late}</td></tr>`)}</tbody></table></div>`;

  return {
    title: `Produtividade · Cotações · ${d.project.code}`,
    html: html`${pageHead({ back: { href: `#/projetos/${d.project.id}/cotacoes`, label: 'Mapa de cotações' }, eyebrow: 'Cotações', title: 'Produtividade',
        sub: all ? `Todos os projetos com cotações (${d.projects})` : `${d.project.code} · ${d.project.name}` })}
      <section class="card section"><div class="card-body">
        <div class="chips pr-chips" role="group" aria-label="Período">${presets.map(([l, a, b]) => html`<button type="button" class="chip" data-from="${a}" data-to="${b}" aria-pressed="${a === from && b === to}">${l}</button>`)}</div>
        <div class="qpr-frow">
          <label>De<input type="date" id="qpr-de" value="${from}" max="${t0}"></label>
          <label>Até<input type="date" id="qpr-ate" value="${to}" max="${t0}"></label>
          <label>Projeto<select id="qpr-proj"><option value="">${d.project.code}</option><option value="1" ${all ? 'selected' : ''}>Todos com cotações</option></select></label>
          ${teams.length && d.sees_all ? html`<label>Equipe<select id="qpr-team"><option value="">Todas</option>${teams.map(([id, n]) => html`<option value="${id}" ${id === team ? 'selected' : ''}>Equipe de ${n}</option>`)}</select></label>` : ''}</div></div></section>
      <div class="kpis qpr-kpis section">
        ${kpi({ label: 'Preços no período', value: prices, foot: `${tot.novo} novos · ${tot.atualizado} atualizados` })}
        ${kpi({ label: 'Preços hoje', value: d.today >= from && d.today <= to ? todayPrices : '—', foot: fmtDate(d.today) })}
        ${kpi({ label: 'Média por pessoa', value: workSum ? dec(prices / workSum) : '—', foot: 'preços por dia útil' })}
        ${kpi({ label: 'Solicitações enviadas', value: tot.solicitacao, foot: `${tot.proposta} propostas · ${tot.cobranca} cobranças` })}</div>
      ${rows.length ? html`<section class="card section"><div class="card-head"><h2>Evolução</h2></div><div class="card-body">
        <div class="chips pr-chips" role="group" aria-label="O que contar">${Object.entries(METRICS).map(([k, [l]]) => html`<button type="button" class="chip" data-met="${k}" aria-pressed="${k === met}">${l}</button>`)}</div>
        ${evoBody}</div></section>` : ''}
      <section class="card section"><div class="card-head"><h2>Por pessoa</h2></div>${rows.length ? peopleTable : html`<div class="card-body"><p class="muted">Nenhum lançamento no período e nenhum responsável definido nos itens.</p></div>`}</section>
      ${rows.length ? html`<section class="card section"><div class="card-head"><h2>Dia a dia · ${METRICS[met][0]}</h2></div>${daysTable}</section>` : ''}
      <div data-detail></div>
      <section class="card section"><div class="card-head"><h2>Preenchimento do mapa</h2><span class="sub">situação de hoje</span></div>${fill.length ? fillTable : html`<div class="card-body"><p class="muted">Nenhum item para acompanhar.</p></div>`}</section>
      <div data-pending></div>
      <details class="qpr-how section"><summary>Como é calculado</summary><ul>
        <li><b>Preço novo:</b> primeiro preço do item naquele fornecedor. <b>Atualizado:</b> o valor mudou. Salvar uma revisão sem mudar o valor não conta.</li>
        <li>O mesmo preço conta uma vez por dia para cada pessoa. Vale a data em que foi lançado no sistema.</li>
        <li>Preços importados da planilha e propostas reabertas ou excluídas não contam.</li>
        <li><b>Média por dia útil:</b> desconta feriados, férias e folgas de cada pessoa, exceto os dias em que ela lançou preços.</li>
        <li><b>Evolução:</b> compara a média por dia do período com a do período anterior de mesmo tamanho. Até 10% de diferença é estável.</li>
        <li><b>Dados preenchidos:</b> quantidade, unidade e curva ABC do item; evidência, meio e prazo do envio; arquivo e validade da proposta. Item com mais de um responsável conta para cada um.</li></ul></details>`,
    mount(root) {
      const go = over => { setQuery(q(over)); render(); };
      root.querySelectorAll('[data-from]').forEach(b => b.addEventListener('click', () => go({ de: b.dataset.from, ate: b.dataset.to })));
      root.querySelector('#qpr-de').addEventListener('change', e => { const v = e.target.value; if (v) go({ de: v, ate: v > to ? v : to }); });
      root.querySelector('#qpr-ate').addEventListener('change', e => { const v = e.target.value; if (v) go({ ate: v, de: v < from ? v : from }); });
      root.querySelector('#qpr-proj').addEventListener('change', e => go({ todos: e.target.value, equipe: '' }));
      root.querySelector('#qpr-team')?.addEventListener('change', e => go({ equipe: e.target.value }));
      root.querySelectorAll('[data-met]').forEach(b => b.addEventListener('click', () => go({ ver: b.dataset.met })));
      // Gráfico: ao passar o mouse ou tocar, mostra o dia; tocar no dia de uma pessoa abre os lançamentos
      const tip = document.createElement('div');
      tip.className = 'qpr-tip'; tip.hidden = true;
      root.querySelector('.qpr-figs')?.append(tip);
      root.querySelectorAll('.qpr-hit').forEach(h => {
        const s = seriesOf.get(Number(h.dataset.tipWho) || 0), i = Number(h.dataset.tipDay), x = d.days[i];
        const open = () => {
          tip.innerHTML = html`<b>${fmtDate(x.day)}, ${WEEK[new Date(`${x.day}T12:00:00Z`).getUTCDay()]}</b><span>${METRICS[met][0]}: <b>${s.values[i]}</b></span>${s.trend[i] === null ? '' : html`<span>Tendência: <b>${dec(s.trend[i])}</b></span>`}`.toString();
          tip.hidden = false;
          const box = tip.parentElement.getBoundingClientRect(), r = h.getBoundingClientRect();
          tip.style.left = `${Math.max(0, Math.min(box.width - tip.offsetWidth, r.left - box.left + r.width / 2 - tip.offsetWidth / 2))}px`;
          tip.style.top = `${Math.max(0, r.top - box.top - tip.offsetHeight - 4)}px`;
        };
        h.addEventListener('pointerenter', open);
        h.addEventListener('pointerleave', () => { tip.hidden = true; });
        h.addEventListener('click', () => { open(); if (s.id && s.values[i]) detail(s.id, x.day); });
      });
      const show = async (box, path, qs, draw) => {
        try {
          const r = await api(`${base}${path}`, { query: { ...qs, todos: all ? '1' : '' } });
          box.innerHTML = draw(r).toString();
          box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        } catch (e) { toast(e.message, 'error'); }
      };
      const cut = r => (r.total > r.rows.length ? html`<p class="qpr-cut">Mostrando ${r.rows.length} de ${r.total}.</p>` : '');
      const detailRow = x => html`<li><a href="${mapHref(x)}"><b>${KIND[x.kind]}</b><span>${x.item ? `${x.item} · ` : ''}${x.supplier}${x.items ? ` · ${x.items} ${x.items === 1 ? 'item' : 'itens'}` : ''}</span>
        ${x.price ? html`<span>${x.before ? `${BRL.format(x.before)} → ` : ''}<b>${BRL.format(x.price)}</b></span>` : ''}<small>${x.project_code} · ${fmtDateTime(x.at)}</small></a></li>`;
      const detail = (uid, day) => show(root.querySelector('[data-detail]'), '/detail', { pessoa: uid, de: day || from, ate: day || to }, r => html`<section class="card section">
        <div class="card-head"><h2>${nameOf.get(Number(uid))}</h2><span class="sub">${day ? fmtDate(day) : `${fmtDate(from)} a ${fmtDate(to)}`}</span></div>
        ${r.rows.length ? html`<ul class="qpr-list">${r.rows.map(detailRow)}</ul>${cut(r)}` : html`<div class="card-body"><p class="muted">Nenhum lançamento no período.</p></div>`}</section>`);
      const pending = uid => show(root.querySelector('[data-pending]'), '/pending', { pessoa: uid }, r => html`<section class="card section">
        <div class="card-head"><h2>Pendências · ${Number(uid) ? nameOf.get(Number(uid)) : 'Sem responsável'}</h2><span class="sub">${r.total}</span></div>
        ${r.rows.length ? html`<ul class="qpr-list">${r.rows.map(x => html`<li><a href="${mapHref(x)}"><b>${x.what}</b><span>${x.about}</span><small>${x.project_code}</small></a></li>`)}</ul>${cut(r)}` : html`<div class="card-body"><p class="muted">Tudo preenchido.</p></div>`}</section>`);
      const bind = (el, fn) => { el.addEventListener('click', fn); if (el.tagName === 'TR') el.addEventListener('keydown', e => { if (e.key === 'Enter') fn(); }); };
      root.querySelectorAll('[data-who]').forEach(el => bind(el, () => detail(el.dataset.who, el.dataset.day)));
      root.querySelectorAll('[data-pend]').forEach(el => bind(el, () => pending(el.dataset.pend)));
    },
  };
}
