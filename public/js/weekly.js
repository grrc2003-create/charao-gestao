// Resumo semanal do Charão: abre sozinho no dia definido pelo administrador (uma vez por semana) e, nos outros dias, pelo mascote.
import { api, html, icon, fmtDate, todayISO } from './core.js';
import { sheet, toast } from './ui.js';

const br = v => String(v).replace('.', ',');
const show = (v, unit) => (v === null || v === undefined ? '—' : `${br(v)}${unit}`);
const ST = { meta: 'Na meta', atencao: 'Atenção', critico: 'Crítico' };

// Variação para a semana anterior: seta + texto (a cor reforça, não é a única pista)
function delta(m) {
  if (m.value === null || m.prev === null) return html`<small class="wk-d">sem comparação</small>`;
  const d = Math.round((m.value - m.prev) * 10) / 10;
  if (!d) return html`<small class="wk-d">igual à anterior</small>`;
  const good = m.dir === 'min' ? d > 0 : d < 0;
  return html`<small class="wk-d ${good ? 'is-good' : 'is-bad'}">${d > 0 ? '▲' : '▼'} era ${show(m.prev, m.unit)}</small>`;
}

const taskItem = t => html`<li><a href="${t.href}" data-close><span><b>${t.code}</b> ${t.title}</span><small>${t.sub}</small></a></li>`;

function historyChart(list) {
  const max = Math.max(1, ...list.map(w => w.on_time + w.late + w.missed));
  const seg = (k, cls) => (k ? html`<i class="${cls}" style="height:${(k * 100) / max}%"></i>` : '');
  return html`<div class="wk-hist" role="img" aria-label="${list.map(w => `Semana de ${fmtDate(w.start, 'short')}: ${w.on_time} no prazo, ${w.late} com atraso, ${w.missed} sem entrega`).join('. ')}">
      ${list.map((w, i) => html`<div class="wk-col ${i === list.length - 1 ? 'is-last' : ''}" title="${fmtDate(w.start, 'short')} a ${fmtDate(w.end, 'short')}: ${w.on_time} no prazo · ${w.late} com atraso · ${w.missed} sem entrega">
        <b>${w.pct === null ? '—' : `${br(Math.round(w.pct))}%`}</b><div class="wk-bar">${seg(w.missed, 'wk-m')}${seg(w.late, 'wk-l')}${seg(w.on_time, 'wk-o')}</div><small>${fmtDate(w.start, 'short')}</small></div>`)}
    </div>
    <p class="wk-leg"><span><i class="wk-o"></i>No prazo</span><span><i class="wk-l"></i>Com atraso</span><span><i class="wk-m"></i>Venceu sem entrega</span></p>`;
}

const teamLink = d => (d.team ? html`<a class="btn btn-ghost" href="#/equipe/resumo-semanal" data-close>${icon('team')}Ver o resumo da minha equipe</a>` : '');

function body(d) {
  return html`<div class="wk">
    <div class="wk-top wk-${d.tone}"><img src="/assets/mascote/${d.tone}.png" alt="" width="76" height="76">
      <div><small>${fmtDate(d.start, 'short')} a ${fmtDate(d.end)}</small><b>${d.name.split(' ')[0]}${d.own ? ', ' : d.headline.startsWith('nada') ? ': ' : ' '}${d.headline}</b>
        ${d.vacation ? html`<small>${d.own ? 'Você esteve' : 'Esteve'} de férias em ${d.vacation.days} dia(s) desta semana.</small>` : ''}</div></div>
    <div class="wk-metrics">${d.metrics.map(m => html`<div class="wk-m1"><span>${m.label}</span><b>${show(m.value, m.unit)}</b>${delta(m)}
      <small>${m.hint}</small>${m.goal ? html`<small class="wk-goal st-${m.status}">Meta ${m.goal}${ST[m.status] ? ` · ${ST[m.status]}` : ''}</small>` : ''}</div>`)}</div>
    <section class="wk-sec wk-bad"><h3>${icon('alert')}Falhas</h3>
      ${d.fails.length || d.worse.length ? html`${d.fails.map(f => html`<div class="wk-f"><p>${f.text}</p><ul>${f.items.map(taskItem)}</ul>${f.total > f.items.length ? html`<small class="muted">e mais ${f.total - f.items.length}.</small>` : ''}</div>`)}
        ${d.worse.length ? html`<div class="wk-f"><p>Piorou em relação à semana anterior:</p><ul class="wk-plain">${d.worse.map(t => html`<li>${t}</li>`)}</ul></div>` : ''}`
      : html`<p class="wk-none">Nenhuma falha na semana.</p>`}</section>
    <section class="wk-sec wk-good"><h3>${icon('check')}Melhoras</h3>
      ${d.better.length ? html`<ul class="wk-plain">${d.better.map(t => html`<li>${t}</li>`)}</ul>` : html`<p class="wk-none">Nenhuma melhora em relação à semana anterior.</p>`}</section>
    <section class="wk-sec"><h3>${icon('dashboard')}Últimas ${d.history.length} semanas</h3>${historyChart(d.history)}
      <p class="wk-note">O percentual é o cumprimento do prazo. A meta só é avaliada com ${d.min_base} itens ou mais na semana.</p></section>
    ${teamLink(d)}
  </div>`;
}

let opening = false;
export async function openWeekly() {
  if (opening) return;
  opening = true;
  try {
    const d = await api('/me/weekly');
    await sheet({ title: 'Resumo da semana passada', wide: true, submitLabel: 'Entendi', body: d.empty
      ? html`<div class="wk"><p class="wk-none">Você não teve tarefas com prazo nem entregas nas últimas duas semanas.</p>${teamLink(d)}</div>` : body(d) });
    await api('/me/weekly/seen', { method: 'POST' });
  } catch (e) { toast(e.message, 'err'); } finally { opening = false; }
}

// Resumo de uma pessoa da equipe (administrador, gestor ou coordenador). Não marca como visto para ela.
export async function openPersonWeekly(id) {
  if (opening) return;
  opening = true;
  try {
    const d = await api(`/weekly-team/${id}`);
    await sheet({ title: `Semana de ${d.name}`, wide: true, submitLabel: 'Fechar', body: d.empty
      ? html`<div class="wk"><p class="wk-none">Sem tarefas com prazo nem entregas nas últimas duas semanas.</p></div>` : body(d) });
  } catch (e) { toast(e.message, 'err'); } finally { opening = false; }
}

// Consultado junto com os avisos: no dia configurado, abre uma vez. Não interrompe quem está com um formulário aberto ou digitando.
let checked = null;
export const resetWeekly = () => { checked = null; }; // outra pessoa entrou neste aparelho
export async function checkWeekly() {
  const day = todayISO();
  if (opening || checked === day || document.hidden || document.body.classList.contains('print-mode')) return;
  if (document.querySelector('.sheet-backdrop') || document.activeElement?.matches?.('input, textarea, select')) return;
  checked = day;
  try {
    if (!(await api('/me/weekly/status')).due) return;
    if (document.querySelector('.sheet-backdrop')) { checked = null; return; }
    openWeekly();
  } catch { checked = null; }
}
