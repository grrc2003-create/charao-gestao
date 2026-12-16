// Tela individual do usuário: indicadores, comportamento operacional, tarefas próprias e visão da equipe.
import { html, api, icon, avatar, ROLE, SCOPE, STATUS, STATUS_ORDER, fmtPct, roleLabel } from '../core.js';
import { ganttSection, bindGanttSections } from './gantt.js';
import { fold, bindFolds, nOf, checklistFold, pageHead, uncountedNote, kpi, donut, taskList, bindCommon, fieldListButton, userRankRow, rankUsers, STATUS_COLOR, execKpis } from './shared.js';
import { deadlineSection, deadlineTable } from './deadlines.js';
import { readOrg, saveOrg, orgControl } from './periods.js';
import { checklistSection, bindChecklistCards } from './checklist-cards.js';
import { weekPlanSection, bindWeekPlan } from './week-plan.js';
import { evolutionSection, bindEvolution } from './evolution.js';

// Meu desempenho completo: a mesma tela, aberta dentro do Meu painel (sem passar pela seção Usuários)
export const myPerformance = ctx => view({ ...ctx, params: { id: ctx.state.user.id }, panel: true });

export async function view({ params, query, setQuery, render, state, panel = false }) {
  const d = await api(`/users/${params.id}`);
  const u = d.user;
  const base = panel ? '/painel/desempenho' : `/usuarios/${u.id}`;
  const s = d.stats;
  const org = readOrg(query);
  const tab = query.get('tab') || 'tarefas';
  const st = STATUS[query.get('status')] ? query.get('status') : ''; // situação desconhecida no endereço: mostra todas
  const isMe = u.id === state.user.id;
  const filtered = st ? d.tasks.filter(t => t.eff_status === st) : d.tasks;
  const fmtDays = v => String(v).replace('.', ',');
  const week = /^\d{4}-\d{2}-\d{2}$/.test(query.get('semana') || '') ? query.get('semana') : '';

  const tabs = [
    ['tarefas', `Tarefas atribuídas (${d.tasks.length})`],
    ...(d.team.length ? [['equipe', `Equipe (${d.team.length})`]] : []),
    ['criadas', `Criadas para outros (${d.created_tasks.length})`],
  ];

  const tabContent = {
    tarefas: html`
      <div class="page-head" style="margin-bottom:10px"><div><h2>Tarefas de ${u.name.split(' ')[0]}</h2><p>${filtered.length} tarefa(s)${st ? ` · ${STATUS[st].label}` : ''}</p></div>
        <div class="page-actions">${fieldListButton(`user=${u.id}${org ? `&org=${org}` : ''}`)}</div></div>
      <div class="chips" role="group" aria-label="Filtrar por status" style="margin-bottom:12px">
        <button class="chip" data-st="" aria-pressed="${!st}">Todas<span class="n">${d.tasks.length}</span></button>
        ${STATUS_ORDER.map(k => html`<button class="chip" data-st="${k}" aria-pressed="${st === k}" style="--c:${STATUS_COLOR[k]}"><span class="dot"></span>${STATUS[k].label}<span class="n">${s.by_status[k]}</span></button>`)}
      </div>
      <div class="result-count"><span></span>${orgControl(org)}</div>
      ${taskList(filtered, { showAssignee: false, empty: 'Nenhuma tarefa atribuída.', groupBy: org })}`,
    equipe: d.team_summary ? html`
      <div class="kpis kpis-5" style="margin-bottom:14px">
        ${kpi({ label: 'Tarefas da equipe', value: d.team_summary.total, color: '#2A3D50' })}
        ${kpi({ label: 'Concluídas', value: d.team_summary.done, color: STATUS_COLOR.concluida, foot: fmtPct(d.team_summary.completion_pct) })}
        ${kpi({ label: 'Atrasadas', value: d.team_summary.late, color: STATUS_COLOR.atrasada })}
        ${kpi({ label: 'Em conferência', value: d.team_summary.review, color: STATUS_COLOR.aguardando_conferencia })}
        ${kpi({ label: 'Entregas no prazo', value: fmtPct(d.team_summary.on_time_pct), color: STATUS_COLOR.concluida })}
      </div>
      ${fold('integrantes', nOf(d.team.length, 'integrante', 'integrantes'), d.team.filter(m => m.stats?.late).length ? nOf(d.team.filter(m => m.stats?.late).length, 'com atraso', 'com atraso') : '', html`<section class="card"><div class="card-head"><h2>Integrantes</h2><span class="sub">as tarefas são de responsabilidade de cada integrante</span></div>
        <ul class="rows">${rankUsers(d.team).map((m, i) => userRankRow(m, i))}</ul></section>`)}
      <div class="page-head section" style="margin-bottom:10px"><div><h2>Tarefas da equipe</h2><p>${d.team_tasks.length} tarefa(s)</p></div>
        <div class="page-actions"><a class="btn btn-ghost" href="#/imprimir/relatorio?type=equipe&id=${u.id}&level=detalhado">${icon('print')}Relatório da equipe</a></div></div>
      <div class="result-count"><span></span>${orgControl(org)}</div>
      ${taskList(d.team_tasks, { groupBy: org })}` : '',
    criadas: taskList(d.created_tasks, { empty: 'Nenhuma tarefa criada para outros responsáveis.' }),
  };

  return {
    title: u.name,
    html: html`
      ${pageHead({
        back: panel ? { href: '#/painel', label: 'Meu painel' } : { href: '#/usuarios', label: 'Usuários' },
        title: '',
      })}
      <section class="card card-pad">
        <div class="profile-head">
          ${avatar(u.name, 'lg', u.id)}
          <div style="flex:1;min-width:0">
            <h1>${u.name}</h1>
            <div class="muted">${u.job_title || '—'}</div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px">
              <span class="pill ${u.is_external ? 'pill-ext' : u.role === 'admin' ? 'pill-orange' : ''}">${roleLabel(u)}</span>
              ${u.company ? html`<span class="pill pill-sand">${u.company}</span>` : ''}
              ${u.manager_name ? html`<span class="pill pill-sand">${u.is_external ? 'Líder' : 'Gestor'}: ${u.manager_name}</span>` : ''}
              ${d.team.length ? html`<span class="pill pill-sand">${d.team.length} na equipe</span>` : ''}
              ${!u.active ? html`<span class="pill" style="color:var(--st-atrasada)">Inativo</span>` : ''}
            </div>
          </div>
          <div class="page-actions" style="align-self:flex-start">
            ${d.can_edit && !panel ? html`<a class="btn btn-ghost btn-sm" href="#/usuarios/${u.id}/editar">${icon('edit')}Editar</a>` : ''}
            ${isMe ? html`<a class="btn btn-ghost btn-sm" href="#/conta">${icon('key')}Minha conta</a>` : ''}
          </div>
        </div>
        ${u.is_external ? html`<div class="notice" style="margin-top:12px">${icon('info')}<span>${u.login_enabled ? html`Terceirizado com acesso ao sistema (regras de Colaborador).${u.manager_name ? html` Líder: <b>${u.manager_name}</b>.` : ''}`
          : html`Terceirizado sem login. ${u.manager_name ? html`O líder <b>${u.manager_name}</b> registra a execução e confere as entregas.` : ''}`}</span></div>` : ''}
        ${u.email || u.phone ? html`<hr class="divider"><dl class="kv">${u.email ? html`<dt>E-mail</dt><dd>${u.email}</dd>` : ''}${u.phone ? html`<dt>Telefone</dt><dd>${u.phone}</dd>` : ''}
          ${d.can_edit && (!u.is_external || u.login_enabled) ? html`<dt>Acesso</dt><dd>${SCOPE[u.access_scope]}</dd>` : ''}</dl>` : ''}
      </section>

      ${weekPlanSection(d, { week, canPlan: (d.plan_projects || []).length > 0, firstName: u.name.split(' ')[0] })}

      <div class="kpis section">
        ${kpi({ label: 'Pontualidade', value: fmtPct(s.on_time_pct), hero: true, pct: s.on_time_pct ?? 0, foot: `${s.on_time} de ${s.delivered} entregas no prazo` })}
        ${kpi({ label: 'Tarefas atribuídas', value: s.assigned, color: '#2A3D50', foot: `${s.open + s.in_progress} em aberto` })}
        ${kpi({ label: 'Concluídas no prazo', value: s.on_time, color: STATUS_COLOR.concluida, foot: `${s.done} concluídas no total` })}
        ${kpi({ label: 'Atrasadas', value: s.late, color: STATUS_COLOR.atrasada, foot: `${s.late_deliveries} entrega(s) fora do prazo` })}
        ${kpi({ label: 'Média de atraso', value: fmtDays(s.avg_delay_days), unit: ' dias', color: STATUS_COLOR.aguardando_conferencia, foot: 'entregas tardias e atrasos ativos' })}
        ${kpi({ label: 'Origem das tarefas', value: s.self_created, unit: ` próprias`, color: '#707E8B', foot: `${s.assigned_by_manager} atribuídas por gestor · ${s.created_by_user} criadas no total` })}
      </div>
      ${uncountedNote(s)}
      ${execKpis(s)}

      ${evolutionSection({ scope: 'usuario', id: u.id, sub: `${u.name.split(' ')[0]} comparado com a empresa` })}

      ${d.impact ? fold('impacto', `${nOf(d.impact.causes, 'tarefa atrasou', 'tarefas atrasaram')} · ${d.impact.tasks} impactada(s)`, d.impact.days ? `${d.impact.days} dia(s)-tarefa` : '', html`<section class="card section dep-user-impact"><div class="card-head"><h2>${icon('alert')}Impacto dos atrasos em outras tarefas</h2>
          <span class="sub">${d.impact.causes} tarefa(s) que atrasaram · ${d.impact.tasks} impactada(s) · <b>${d.impact.days} dia(s)-tarefa</b></span></div>
        <ul class="rows">${d.impact.list.map(x => html`<li><a class="row-link" href="#/tarefas/${x.id}"><div class="grow"><div class="row-title"><span class="mono">${x.code}</span> ${x.title}</div>
          <div class="row-meta"><span>${x.tasks} tarefa(s) empurrada(s)</span></div></div><b>${x.days} d</b></a></li>`)}</ul>
        <div class="card-body muted" style="font-size:12.5px">Quando uma tarefa desta pessoa atrasou, as tarefas que dependiam dela foram empurradas (sem penalizá-las). Dias-tarefa = soma dos dias empurrados.</div></section>`) : ''}
      ${(() => { const f = checklistFold(d.checklists || []); return fold('checklists', f.sum, f.flag, checklistSection(d.checklists || [], { title: `Check-lists de ${u.name.split(' ')[0]}`, linkAll: '' })); })()}
      ${ganttSection({ id: `u${u.id}`, url: `/gantt?user=${u.id}`, showProject: true, groupBy: 'project', sub: `tarefas atribuídas a ${u.name.split(' ')[0]}, por projeto` })}

      <div class="grid grid-dash section">
        <section class="card"><div class="card-head"><h2>Distribuição das tarefas</h2></div>
          <div class="card-body">${donut(s.by_status, { linkBase: `#${base}`, size: 150 })}</div></section>
        <section class="card"><div class="card-head"><h2>${icon('info')}Resumo do comportamento operacional</h2></div>
          <div class="card-body"><ul class="behavior">${s.behavior.map(b => html`<li>${b}</li>`)}</ul>
          ${d.team_summary ? html`<hr class="divider"><div class="sub-label">Visão de gestor</div>
            <div class="stat-inline"><span>Equipe: <b>${d.team.length}</b> pessoas</span><span><b>${d.team_summary.total}</b> tarefas</span>
            <span><b>${fmtPct(d.team_summary.on_time_pct)}</b> no prazo</span><span style="color:${d.team_summary.late ? STATUS_COLOR.atrasada : ''}"><b style="color:inherit">${d.team_summary.late}</b> atrasadas</span></div>` : ''}
          <div class="page-actions" style="margin-top:14px">
            <a class="btn btn-ghost btn-sm" href="#/imprimir/relatorio?type=usuario&id=${u.id}&level=detalhado">${icon('print')}Relatório individual</a>
          </div></div></section>
      </div>

      ${deadlineSection(s, d.trend, {
        link: { scope: 'usuario', id: u.id },
        distBy: d.dist_by,
        chronicMin: d.chronic_min || 3,
        sub: 'tarefas atribuídas a este usuário',
        extra: d.team.length ? html`<div><div class="sub-label">Equipe sob gestão</div>
          ${deadlineTable(d.team.filter(m => m.stats.with_due).map(m => ({ label: m.name, s: m.stats, href: `#/usuarios/${m.id}` })), 'Integrante')}</div>` : '',
      })}

      <section class="section">
        <div class="tabs" role="tablist">${tabs.map(([k, l]) => html`<button role="tab" data-tab="${k}" aria-selected="${tab === k}">${l}</button>`)}</div>
        ${tabContent[tab] || tabContent.tarefas}
      </section>`,
    mount(root) {
      bindCommon(root);
      bindEvolution(root);
      bindGanttSections(root, url => api(url));
      bindChecklistCards(root);
      bindFolds(root, `u${u.id}`);
      bindWeekPlan(root, { d, user: u, meta: state.meta, week, render,
        setWeek: w => setQuery({ tab, status: st, org, semana: w }) });
      root.querySelectorAll('[data-tab]').forEach(b => b.addEventListener('click', () => { setQuery({ tab: b.dataset.tab, semana: week }); render(); }));
      root.querySelectorAll('button[data-st]').forEach(b => b.addEventListener('click', () => { setQuery({ tab: 'tarefas', status: b.dataset.st, org, semana: week }); render(); }));
      root.querySelectorAll('[data-org]').forEach(b => b.addEventListener('click', () => { saveOrg(b.dataset.org); setQuery({ tab, status: st, org: b.dataset.org, semana: week }); render(); }));
      root.querySelectorAll(`a[href^="#${base}?status="]`).forEach(a => a.addEventListener('click', e => {
        e.preventDefault();
        setQuery({ tab: 'tarefas', status: new URLSearchParams(a.getAttribute('href').split('?')[1]).get('status') });
        render();
      }));
    },
  };
}
