// Gestão da Equipe › Resumo da semana: a semana passada de cada pessoa vinculada, com quem precisa de atenção primeiro.
// Tocar na pessoa abre o mesmo resumo que ela recebe.
import { html, api, avatar, fmtDate } from '../core.js';
import { pageHead } from './shared.js';
import { openPersonWeekly } from '../weekly.js';

const br = v => String(v).replace('.', ',');
const pct = v => (v === null ? '—' : `${br(v)}%`);
const ST = { meta: 'Na meta', atencao: 'Atenção', critico: 'Crítico' };

function trend(o) {
  if (o.value === null || o.prev === null) return '';
  const d = Math.round((o.value - o.prev) * 10) / 10;
  return d ? html`<small class="wk-d ${d > 0 ? 'is-good' : 'is-bad'}">${d > 0 ? '▲' : '▼'} era ${pct(o.prev)}</small>` : html`<small class="wk-d">igual à anterior</small>`;
}

const cell = (label, v, bad) => html`<span class="tw-n ${bad && v ? 'is-bad' : ''}"><b>${v}</b><small>${label}</small></span>`;

function row(p) {
  return html`<li><button type="button" class="tw-row" data-person="${p.id}">
    ${avatar(p.name, '', p.id)}
    <span class="tw-who"><b>${p.name}</b><small>${[p.job_title || (p.external ? 'Terceirizado' : ''), p.direct ? '' : p.manager_name ? `líder: ${p.manager_name}` : 'sem líder', p.vacation ? `férias (${p.vacation.days} dia(s) na semana)` : ''].filter(Boolean).join(' · ')}</small></span>
    <span class="tw-pct"><b>${pct(p.ontime.value)}</b><small>no prazo</small>${ST[p.ontime.status] ? html`<small class="wk-goal st-${p.ontime.status}">${ST[p.ontime.status]}</small>` : ''}${trend(p.ontime)}</span>
    <span class="tw-nums">${cell(p.delivered === 1 ? 'entrega' : 'entregas', p.delivered)}${cell('com atraso', p.late, true)}${cell('sem entrega', p.missed, true)}${cell('atrasadas', p.overdue, true)}</span>
  </button></li>`;
}

export async function view({ query, setQuery, render }) {
  // Administrador sem ninguém vinculado: já abre com a empresa toda
  let everyone = query.get('todos') === '1';
  let d = await api('/weekly-team', { query: everyone ? { todos: '1' } : {} });
  if (!everyone && d.can_everyone && !d.people.length && query.get('todos') !== '0') { everyone = true; d = await api('/weekly-team', { query: { todos: '1' } }); }
  const t = d.totals;
  const active = d.people.filter(p => !p.empty), idle = d.people.filter(p => p.empty);
  return {
    title: 'Resumo da semana',
    html: html`
      ${pageHead({ eyebrow: 'Gestão da Equipe', title: 'Resumo da semana', sub: `Semana passada: ${fmtDate(d.start, 'short')} a ${fmtDate(d.end)}. Toque em uma pessoa para ver as falhas e as melhoras dela.` })}
      ${d.can_everyone ? html`<div class="chips tw-chips" role="group" aria-label="Quem mostrar">
        <button type="button" class="chip" data-all="0" aria-pressed="${String(!d.everyone)}">Vinculados a mim</button>
        <button type="button" class="chip" data-all="1" aria-pressed="${String(d.everyone)}">Todos da empresa</button></div>` : ''}
      ${d.people.length ? html`<div class="wk-metrics tw-tot">
        <div class="wk-m1"><span>Cumprimento do prazo</span><b>${pct(t.ontime)}</b><small>${t.on_time} no prazo de ${t.on_time + t.late + t.missed}</small><small class="wk-goal st-${t.status}">Meta ≥ ${d.goal}%${ST[t.status] ? ` · ${ST[t.status]}` : ''}</small></div>
        <div class="wk-m1"><span>Entregas</span><b>${t.delivered}</b><small>${t.late} com atraso</small></div>
        <div class="wk-m1"><span>Venceram sem entrega</span><b>${t.missed}</b><small>na semana</small></div>
        <div class="wk-m1"><span>Atrasadas acumuladas</span><b>${t.overdue}</b><small>no fim de ${fmtDate(d.end, 'short')}</small></div></div>
      <section class="card section"><div class="card-head"><h2>Pessoas</h2><span class="sub">${active.length} com atividade · quem precisa de atenção primeiro</span></div>
        ${active.length ? html`<ul class="rows tw-list">${active.map(row)}</ul>` : html`<div class="card-body muted">Ninguém teve tarefas com prazo nem entregas nas últimas duas semanas.</div>`}
        ${idle.length ? html`<div class="card-body tw-idle"><b>Sem tarefas nas últimas duas semanas (${idle.length}):</b> ${idle.map(p => p.name).join(', ')}</div>` : ''}</section>
      <p class="wk-note">Uma tarefa com mais de um responsável conta para cada um deles. A meta só é avaliada com ${d.min_base} itens ou mais na semana.</p>`
      : html`<div class="card card-body muted">Nenhuma pessoa vinculada a você. O vínculo é o líder informado no Cadastro da Equipe.</div>`}`,
    mount(root) {
      root.querySelectorAll('[data-all]').forEach(b => b.addEventListener('click', () => { setQuery({ todos: b.dataset.all }); render(); }));
      root.querySelectorAll('[data-person]').forEach(b => b.addEventListener('click', () => openPersonWeekly(Number(b.dataset.person))));
    },
  };
}
