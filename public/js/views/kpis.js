// Metas dos indicadores: quadro da empresa, mapas de pessoas e obras (Visão da empresa) e "Minhas metas" (Meu painel).
// Cada valor é comparado com a meta e o limite crítico de Configurações → Metas: Na meta · Atenção · Crítico · Sem dados.
import { html, raw, api, icon } from '../core.js';
import { stackBar } from './shared.js';

export const PERIODS = [['mes', 'Mês atual'], ['3m', 'Últimos 3 meses'], ['12m', 'Últimos 12 meses']];
const PERIOD_KEY = 'charao-kpi-periodo';
export const savedPeriod = q => {
  const v = q || (() => { try { return localStorage.getItem(PERIOD_KEY); } catch { return null; } })();
  return PERIODS.some(p => p[0] === v) ? v : '3m';
};
const savePeriod = v => { try { localStorage.setItem(PERIOD_KEY, v); } catch { /* sem armazenamento */ } };

// Situação: texto, cor e símbolo (a cor nunca aparece sozinha)
const ST = {
  meta: ['Na meta', '#2E8B57', '✓'], atencao: ['Atenção', '#B7791F', '!'], critico: ['Crítico', '#C0392B', '✕'], sem_dados: ['Sem dados', '#8A949E', '–'],
};
const fmtD = d => d.split('-').reverse().join('/');
const dec = v => String(v).replace('.', ',');
const val = (g, v) => (v === null || v === undefined ? '—' : g.unit === '%' ? `${dec(v)}%` : dec(v));
const metaTxt = g => `${g.dir === 'min' ? '≥' : '≤'} ${val(g, g.meta)}`;
const critTxt = g => `${g.dir === 'min' ? '<' : '>'} ${val(g, g.crit)}`;
const pill = st => html`<span class="gl-pill" style="--c:${ST[st][1]}"><i aria-hidden="true">${ST[st][2]}</i>${ST[st][0]}</span>`;
// Melhorou ou piorou em relação ao período anterior (pelo sentido da meta)
const trend = (g, cur, prev) => {
  if (cur === null || cur === undefined || prev === null || prev === undefined) return '';
  const d = Math.round((cur - prev) * 10) / 10;
  if (!d) return html`<span class="gl-trend" title="Igual ao período anterior">=</span>`;
  const better = g.dir === 'min' ? d > 0 : d < 0;
  return html`<span class="gl-trend ${better ? 'up' : 'down'}" title="Período anterior: ${val(g, prev)}">${d > 0 ? '▲' : '▼'} ${dec(Math.abs(d))}${g.unit === '%' ? ' p.p.' : ''}</span>`;
};
export const legend = () => html`<div class="gl-legend">${['meta', 'atencao', 'critico', 'sem_dados'].map(k => pill(k))}</div>`;

export const periodChips = cur => html`<div class="chips kpx-periods" role="group" aria-label="Período dos indicadores">
  ${PERIODS.map(([k, l]) => html`<button type="button" class="chip" data-kperiod="${k}" aria-pressed="${k === cur}">${l}</button>`)}</div>`;
export const periodLine = d => html`<p class="muted kpx-range">${icon('calendar')} ${d.period_label}: ${fmtD(d.start)} a ${fmtD(d.end)} · comparado com ${fmtD(d.prev.start)} a ${fmtD(d.prev.end)}</p>`;

// Minigráfico: um traço por mês (últimos 6), da cor da situação, com a linha da meta
const MON = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
function spark(g, hist) {
  if (!hist?.length || !hist.some(h => h.value !== null)) return html`<div class="gc-spark is-empty">sem histórico</div>`;
  const vals = hist.map(h => h.value).filter(v => v !== null);
  const top = Math.max(g.meta, ...vals) * 1.15 || 1;
  const PW = 150, W = PW + 62, H = 40, bw = 16, gap = (PW - bw * hist.length) / (hist.length - 1);
  const y = v => H - (v / top) * H;
  const bars = hist.map((h, i) => {
    const x = i * (bw + gap);
    const label = `${MON[Number(h.month.slice(5)) - 1]}/${h.month.slice(2, 4)}: ${val(g, h.value)} · ${ST[h.status][0]}`;
    if (h.value === null) return `<rect x="${x}" y="${H - 2}" width="${bw}" height="2" rx="1" fill="#D5DAE0"><title>${label}</title></rect>`;
    const hh = Math.max(3, H - y(h.value));
    return `<rect x="${x}" y="${H - hh}" width="${bw}" height="${hh}" rx="3" fill="${ST[h.status][1]}"><title>${label}</title></rect>`;
  }).join('');
  const my = y(g.meta).toFixed(1);
  const svg = `<svg viewBox="0 0 ${W} ${H + 14}" width="100%" height="${H + 14}" role="img" aria-label="${g.label}: últimos 6 meses">${bars}
    <line x1="0" x2="${PW + 4}" y1="${my}" y2="${my}" stroke="#C9520F" stroke-width="1.5" stroke-dasharray="4 3"/>
    <text x="${PW + 8}" y="${Number(my) + 4}" font-size="10.5" font-weight="700" fill="#C9520F">meta ${g.dir === 'min' ? '≥' : '≤'} ${val(g, g.meta)}</text>
    ${hist.map((h, i) => `<text x="${i * (bw + gap) + bw / 2}" y="${H + 12}" text-anchor="middle" font-size="9" fill="#6E7A86">${MON[Number(h.month.slice(5)) - 1]}</text>`).join('')}</svg>`;
  return html`<div class="gc-spark">${raw(svg)}</div>`;
}

// Cartão de uma meta: valor grande, situação, meta, evolução e (na empresa) quantos estão na meta
function goalCard(g, c, { hist = null, prev, people = null, projects = null } = {}) {
  const st = c?.status || 'sem_dados';
  const inGoal = (x, w) => (x && x.of ? html`<span><b>${x.meta}</b> de ${x.of} ${w}</span>` : '');
  return html`<article class="gc" style="--c:${ST[st][1]}">
    <header class="gc-head"><span class="gc-title">${g.label}</span></header>
    <div class="gc-value"><b>${val(g, c?.value)}</b>${pill(st)}${prev !== undefined ? trend(g, c?.value, prev) : ''}</div>
    <div class="gc-meta">Meta ${metaTxt(g)} <span>· crítico ${critTxt(g)}</span></div>
    ${g.key === 'client' && c?.value !== null && c?.value !== undefined ? html`<div class="gc-note">${c.hint}</div>` : ''}
    ${g.key === 'progress' ? html`<div class="gc-spark is-empty">${c?.hint || ''}</div>` : spark(g, hist)}
    ${people || projects ? html`<footer class="gc-foot">${inGoal(people, 'pessoas na meta')}${inGoal(projects, 'obras na meta')}</footer>` : ''}
  </article>`;
}

// Cartões das metas da empresa (administrador)
export function goalsBoard(d) {
  const G = Object.fromEntries(d.goals.map(g => [g.key, g]));
  const hits = d.board.filter(b => b.status === 'meta').length, of = d.board.filter(b => b.status !== 'sem_dados').length;
  return html`<div class="gc-intro"><h3>A empresa atingiu <b>${hits} de ${of}</b> metas</h3><span class="muted">${d.period_label.toLowerCase()} · barras: últimos 6 meses · linha laranja: meta</span></div>
    <div class="gc-grid">${d.board.map(b => goalCard(G[b.key], b, { hist: b.history, prev: b.prev, people: b.people, projects: b.projects }))}</div>`;
}

// Minhas metas: os mesmos cartões, com os valores da pessoa (Meu painel e quem não é administrador)
export function myGoals(me, d, { chips = true } = {}) {
  const goals = d.goals.filter(g => g.for.includes('person'));
  return html`<div class="gc-wrap">
    ${chips ? periodChips(d.period) : ''}
    <div class="gc-intro"><h3>${me.of ? html`Você atingiu <b>${me.hits} de ${me.of}</b> metas` : 'Ainda sem dados suficientes no período'}</h3><span class="muted">${d.period_label.toLowerCase()} · barras: últimos 6 meses · linha laranja: meta</span></div>
    <div class="gc-grid">${goals.map(g => goalCard(g, me.ind[g.key], { hist: me.history?.[g.key] }))}</div>
    ${chips ? method(d) : ''}</div>`;
}

// Lista de pessoas ou obras: um selo por meta (nome do indicador, valor e situação)
const badge = (g, c) => html`<span class="gb" style="--c:${ST[c.status][1]}" title="${g.label}: ${val(g, c.value)} · ${ST[c.status][0]} (meta ${metaTxt(g)})${c.hint ? `\n${c.hint}` : ''}">
  <small>${g.short} <em>${metaTxt(g)}</em></small><b><i aria-hidden="true">${ST[c.status][2]}</i>${val(g, c.value)}</b><span class="sr-only">${ST[c.status][0]}</span></span>`;
function goalList({ title, ic, sub, goals, rows, nameCell, empty, tools = '' }) {
  return html`<section class="card">
    <div class="card-head"><h2>${icon(ic)}${title}</h2><span class="sub">${sub}</span>${tools}</div>
    ${rows.length ? html`<ul class="gl-list" style="--n:${goals.length}">${rows.map(r => html`<li>
      <div class="gl-l">${nameCell(r)}</div>
      <div class="gl-badges">${goals.map(g => badge(g, r.ind[g.key]))}</div>
      <div class="gl-score ${r.of && r.hits === r.of ? 'all' : ''}">${r.of ? html`<b>${r.hits}</b><small>de ${r.of} metas</small>` : html`<small>sem dados</small>`}</div></li>`)}</ul>
      <div class="card-body gl-foot">${legend()}<span class="muted">Toque ou passe o mouse num selo para ver de onde vem o número.</span></div>`
      : html`<div class="card-body muted">${empty}</div>`}</section>`;
}
export function peopleMap(d, people, { tools = '' } = {}) {
  return goalList({ title: 'Pessoas × metas', ic: 'team', sub: 'só o administrador vê todos · cada pessoa vê as próprias no Meu painel', tools,
    goals: d.goals.filter(g => g.for.includes('person')), rows: people, empty: 'Ninguém com tarefas no período.',
    nameCell: p => html`<a href="#/usuarios/${p.id}" class="gl-who"><b>${p.name}</b><small>${p.job_title || ''}${p.is_external ? ' · Terceirizado' : ''}</small></a>` });
}
export function projectsMap(d) {
  return goalList({ title: 'Obras × metas', ic: 'projects', sub: 'obras em andamento ou com tarefas no período',
    goals: d.goals.filter(g => g.for.includes('project')), rows: d.projects, empty: 'Nenhuma obra em andamento com dados no período.',
    nameCell: p => html`<a href="#/projetos/${p.id}" class="gl-who"><b><span class="mono">${p.code}</span> ${p.name}</b>
      <span class="gl-now">${stackBar(p.now.by_status)}<small>${dec(p.now.completion_pct)}% concluído</small></span></a>` });
}

export const method = d => html`<details class="kpx-method"><summary>${icon('info')} Como os indicadores são calculados</summary>
  <p>Entram as tarefas entregues no período (pela data de entrega) e as não entregues com prazo original no período; as atrasadas agora sempre entram. Tarefas sem prazo, de obras não iniciadas e canceladas ficam de fora. Cada item de check-list conta como uma subtarefa. Com menos de ${d.min_base} itens, o indicador fica "Sem dados".</p>
  <p><b>Cumprimento do prazo:</b> entregas no prazo sobre (entregas + atrasadas em aberto) — por isso é diferente de "Entregas feitas no prazo", que olha só o que já foi entregue. <b>Tarefas que atrasaram:</b> % das tarefas com prazo que atrasaram ao menos uma vez. <b>Registro em dia:</b> % das conclusões registradas no dia em que aconteceram. <b>Entregas por mês:</b> média mensal (na empresa, por pessoa com tarefas no período). <b>Avanço da obra × esperado:</b> % concluído sobre o % esperado para hoje pelas datas da obra. <b>Desvio pelo cliente:</b> % das tarefas que o cliente adiou no período (pelo dia do reagendamento) e quantos dias acrescentou. Essas mudanças não contam contra a pessoa: o prazo original dela anda junto.</p>
  <p>Na meta: atingiu a meta. Atenção: entre a meta e o limite crítico. Crítico: passou do limite. O administrador define as metas em Configurações → Metas. Salários, folha, férias e ausências não entram.</p></details>`;

export const loadKpis = (period, empresa = '', { onlyMe = false } = {}) => api('/kpis', { query: { periodo: period, empresa, so: onlyMe ? 'eu' : '' } });

// Troca de período (guarda no aparelho) e atalhos para as seções (sem mudar o endereço, que é o da navegação)
export function bindKpis(root, onPeriod) {
  root.querySelectorAll('[data-kjump]').forEach(b => b.addEventListener('click', () => root.querySelector(`#${b.dataset.kjump}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })));
  root.querySelectorAll('[data-kperiod]').forEach(b => b.addEventListener('click', () => { savePeriod(b.dataset.kperiod); onPeriod(b.dataset.kperiod); }));
}
