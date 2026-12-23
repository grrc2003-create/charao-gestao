// Meu painel: o dashboard da própria pessoa — indicadores, planejamento da semana, atrasadas e próximos dias;
// para quem tem equipe abaixo, a análise de desempenho da equipe. Atalho para a Visão da empresa (se liberada).
import { html, api, icon, statusBadge, dueInfo, fmtPct, fmtDate } from '../core.js';
import { moodSummary } from '../mood.js';
import { toast, sheet, lightbox } from '../ui.js';
import { fold, bindFolds, nOf, checklistFold, pageHead, uncountedNote, kpi, stackBar, bindCommon, STATUS_COLOR } from './shared.js';
import { deadlineTable } from './deadlines.js';
import { checklistSection, bindChecklistCards } from './checklist-cards.js';
import { weekPlanSection, bindWeekPlan } from './week-plan.js';
import { myVacationCard, bindMyVacationCard } from './vacation-ui.js';
import { myAbsenceCard, bindAbsenceCard } from './absence-ui.js';
import { myReimbCard, bindMyReimbCard } from './reimb-ui.js';
import { evolutionSection, bindEvolution } from './evolution.js';
import { myReceiptsCard, receiptsSummary, pendingSignAlert } from './my-receipts.js';
import { loadSigRequests, sigRequestsCard, bindSigRequests } from './sig-requests-ui.js';
import { pendingInvoiceAlert, bindInvoiceAlert } from './invoice-ui.js';
import { myGoals, loadKpis, bindKpis, savedPeriod } from './kpis.js';

const dec = v => String(v ?? '—').replace('.', ',');

export async function view({ state, query, setQuery, render }) {
  const me = state.user;
  const kPeriod = savedPeriod(query.get('periodo'));
  const [myRc, sigReqs, myNf, kd] = await Promise.all([api('/me/receipts').catch(() => ({ items: [] })), loadSigRequests(me), api('/me/invoices').catch(() => []), loadKpis(kPeriod, '', { onlyMe: true }).catch(() => null)]);
  const [d, vac, reimb, rq, abs] = await Promise.all([api(`/users/${me.id}`), api('/vacations/me').catch(() => null), api('/reimbursements/me').catch(() => null), api('/review-queue').catch(() => []), me.is_external ? null : api('/absences/me').catch(() => null)]);
  const s = d.stats;
  const reviewN = Array.isArray(rq) ? rq.length : 0;
  const first = me.name.split(' ')[0];
  const can = state.meta.can;
  const sec = k => !can.sections || can.sections.includes(k);
  const week = /^\d{4}-\d{2}-\d{2}$/.test(query.get('semana') || '') ? query.get('semana') : '';
  const open = d.tasks.filter(t => !t.delivered && !t.cancelled_at);
  const late = open.filter(t => t.eff_status === 'atrasada').sort((a, b) => b.days_late - a.days_late);
  const soon = open.filter(t => t.eff_status !== 'atrasada' && t.days_to_due !== null && t.days_to_due <= 7).sort((a, b) => a.days_to_due - b.days_to_due);
  const review = d.tasks.filter(t => t.eff_status === 'aguardando_conferencia');
  const mood = moodSummary(s, ' nas suas tarefas', {
    awaiting: reviewN, awaitingText: `${reviewN} ${reviewN === 1 ? 'entrega esperando' : 'entregas esperando'} você conferir.`,
    late, review: Array.isArray(rq) ? rq : [], more: { label: 'Ver minhas atrasadas em Tarefas', href: `#/tarefas?status=atrasada&assignee=${me.id}` },
  });

  const taskRow = (t, who = false) => {
    const due = dueInfo(t);
    return html`<li><a class="row-link" href="#/tarefas/${t.id}"><div class="grow">
      <div class="row-title"><span class="mono muted" style="font-size:12px">${t.code}</span></div>
      <div class="truncate" style="font-weight:600">${t.title}</div>
      <div class="row-meta">${who ? html`<span>${(t.assignee_names || t.assignee_name) || 'Sem responsável'}</span>` : html`<span>${t.project_code}</span>`}<span class="${due.cls}">${due.text}</span></div></div>
      ${statusBadge(t.eff_status, { short: true })}</a></li>`;
  };

  // ---------- Para conferir: entregas da equipe e dos projetos em que sou responsável ----------
  const rqItem = t => html`<li class="rq-item" data-rq="${t.id}">
    <div class="rq-main">
      <a class="rq-title" href="#/tarefas/${t.id}"><span class="mono">${t.code}</span> ${t.title}</a>
      <small>${(t.assignee_names || t.assignee_name) || '—'} · ${t.project_code} · entregue em ${fmtDate(t.delivered_date)}
        · <span class="${t.on_time === false ? 'rq-late' : 'rq-ok'}">${t.on_time === false ? `${t.days_late} dia(s) de atraso` : 'no prazo'}</span>${t.task_type === 'checklist' ? ` · check-list ${t.cl_done}/${t.cl_total}` : ''}</small>
      ${t.exec_description ? html`<p class="rq-desc">${t.exec_description}</p>` : ''}
      ${t.exec_notes ? html`<p class="rq-desc rq-note"><b>Obs.:</b> ${t.exec_notes}</p>` : ''}
      ${t.photos.length || t.pdfs ? html`<div class="rq-photos">${t.photos.slice(0, 4).map(f => html`<button type="button" class="rq-ph" data-src="/api/files/${f.id}" data-caption="${t.code} · ${f.caption || 'execução'}"><img src="/api/files/${f.id}" alt="Foto da execução" loading="lazy"></button>`)}
        ${t.photos.length > 4 ? html`<span class="rq-more">+${t.photos.length - 4}</span>` : ''}${t.pdfs ? html`<span class="rq-more">${t.pdfs} PDF</span>` : ''}</div>` : ''}
    </div>
    <div class="rq-acts">${t.blockers.length
      ? html`<small class="rq-block">${icon('info')}${t.blockers.join(' · ')}</small><a class="btn btn-ghost btn-sm" href="#/tarefas/${t.id}">Abrir para conferir</a>`
      : html`<button type="button" class="btn btn-sm rq-approve" data-rq-ok="${t.id}">${icon('check')}Aprovar</button>
        <button type="button" class="btn btn-ghost btn-sm rq-return" data-rq-back="${t.id}">Devolver</button>`}</div>
  </li>`;
  const rqTeam = rq.filter(t => t.group !== 'projeto'), rqProj = rq.filter(t => t.group === 'projeto');
  const reviewSection = rq.length ? html`<section class="card section rq-card">
    <div class="card-head"><h2>${icon('check')}Para conferir</h2><span class="sub">${rq.length} entrega(s) aguardando · aprove ou devolva daqui</span></div>
    ${rqTeam.length ? html`<div class="rq-group"><div class="sub-label">Da minha equipe (${rqTeam.length})</div><ul class="rq-list">${rqTeam.map(rqItem)}</ul></div>` : ''}
    ${rqProj.length ? html`<div class="rq-group"><div class="sub-label">Nos projetos em que sou responsável (${rqProj.length})</div><ul class="rq-list">${rqProj.map(rqItem)}</ul></div>` : ''}
  </section>` : '';

  // ---------- Equipe ----------
  const team = d.team || [];
  const ts = d.team_summary;
  const teamOpen = (d.team_tasks || []).filter(t => !t.delivered && !t.cancelled_at);
  const teamLate = teamOpen.filter(t => t.eff_status === 'atrasada').sort((a, b) => b.days_late - a.days_late);
  const byMember = [...team].sort((a, b) => b.stats.late - a.stats.late || (b.stats.open + b.stats.in_progress) - (a.stats.open + a.stats.in_progress));
  const maxLoad = Math.max(1, ...team.map(m => m.stats.assigned));
  const memberRow = m => {
    const st = m.stats;
    const openN = st.open + st.in_progress + st.late;
    return html`<li><a class="row-link tm-row" href="#/usuarios/${m.id}">
      <div class="tm-name"><b>${m.name}</b><small>${m.job_title || ''}</small></div>
      <div class="tm-bar"><div style="width:${Math.max(4, (st.assigned / maxLoad) * 100)}%">${stackBar(st.by_status)}</div>
        <small>${st.assigned} tarefa(s) · ${openN} em aberto${st.review ? ` · ${st.review} em conferência` : ''}</small></div>
      <div class="tm-nums">
        <span class="${st.late ? 'is-late' : ''}"><b>${st.late}</b>atrasadas</span>
        <span><b>${fmtPct(st.on_time_pct)}</b>no prazo</span>
        <span><b>${dec(st.exec_work_days_avg ?? st.exec_days_avg)}</b>dias/exec.</span>
        <span><b>${st.early || 0}</b>antecip.</span>
      </div>
      <span class="chev">${icon('chevron')}</span></a></li>`;
  };
  const teamSection = team.length ? html`
    <div class="page-head section" style="margin-bottom:10px"><div><div class="eyebrow">Equipe abaixo de você</div><h2>${icon('team')} Desempenho da equipe</h2>
      <p>${team.length} integrante(s) · as tarefas são de responsabilidade de cada integrante</p></div></div>
    <div class="kpis kpis-5">
      ${kpi({ label: 'Tarefas da equipe', value: ts.total, color: '#2A3D50', foot: `${ts.open + ts.in_progress + ts.late} em aberto` })}
      ${kpi({ label: 'Atrasadas', value: ts.late, color: STATUS_COLOR.atrasada, foot: ts.late ? `${teamLate.length} tarefa(s) para cobrar` : 'nenhuma atrasada' })}
      ${kpi({ label: 'Em conferência', value: ts.review, color: STATUS_COLOR.aguardando_conferencia, foot: 'aguardando aprovação' })}
      ${kpi({ label: 'Entregas feitas no prazo', value: fmtPct(ts.on_time_pct), color: STATUS_COLOR.concluida, foot: `${ts.on_time} de ${ts.delivered} entregas` })}
      ${kpi({ label: 'Média de execução', value: dec(ts.exec_days_avg), unit: ts.exec_days_avg !== null ? ' dias' : '', color: '#707E8B', foot: `${ts.early || 0} antecipada(s) · ${ts.filling_delays || 0} atraso(s) de preenchimento` })}
    </div>
    ${fold('carga', nOf(team.length, 'integrante', 'integrantes'), team.filter(m => m.stats.late).length ? nOf(team.filter(m => m.stats.late).length, 'integrante com atraso', 'integrantes com atraso') : '', html`<section class="card section"><div class="card-head"><h2>Carga e situação por integrante</h2><span class="sub">barra = tarefas por situação · ordenado por atrasadas</span></div>
      <ul class="rows">${byMember.map(memberRow)}</ul></section>`)}
    <div class="grid grid-dash section grid-one">
      ${fold('eq-atrasadas', teamLate.length ? 'as mais atrasadas primeiro' : 'nenhuma atrasada', teamLate.length ? nOf(teamLate.length, 'atrasada', 'atrasadas') : '', html`<section class="card"><div class="card-head"><h2>${icon('alert')}Atrasadas da equipe</h2><span class="sub">${teamLate.length}</span></div>
        ${teamLate.length ? html`<ul class="rows">${teamLate.slice(0, 8).map(t => taskRow(t, true))}</ul>` : html`<div class="card-body muted">Nenhuma tarefa atrasada na equipe. 👍</div>`}</section>`)}
    </div>
    ${team.some(m => m.stats.with_due) ? fold('prazos', nOf(team.filter(m => m.stats.with_due).length, 'integrante com prazos', 'integrantes com prazos'), '', html`<section class="card section"><div class="card-head"><h2>Prazos e repactuações da equipe</h2></div><div class="card-body">
      ${deadlineTable(team.filter(m => m.stats.with_due).map(m => ({ label: m.name, s: m.stats, href: `#/usuarios/${m.id}` })), 'Integrante')}</div></section>`) : ''}` : '';

  // ---------- Meus números: lista discreta ao lado das metas (abaixo delas no celular) ----------
  const num = (label, value, foot = '', color = '#707E8B', unit = '') => html`<li style="--c:${color}"><span class="mp-l">${label}${foot ? html`<small>${foot}</small>` : ''}</span><b>${value}${unit ? html`<small>${unit}</small>` : ''}</b></li>`;
  const execAvg = s.exec_work_days_avg ?? s.exec_days_avg;
  const filling = [s.filling_own ? `${s.filling_own} registrada(s) depois do dia real · média ${dec(s.filling_delay_days_avg)} dia(s)` : '', s.review_delays ? `${s.review_delays} conferência(s) acima de 36 h · média ${s.review_delay_hours_avg} h` : ''].filter(Boolean).join(' · ');
  const numbersList = html`<aside class="card mp-nums" aria-label="Meus números">
    <div class="card-head"><h2>${icon('checklist')}Meus números</h2></div>
    <div class="mp-group"><div class="sub-label">Agora</div><ul>
      ${num('Em aberto', open.length, `${s.in_progress} em andamento`, '#2A3D50')}
      ${num('Atrasadas', late.length, late.length && s.avg_delay_days ? `atraso médio ${dec(s.avg_delay_days)} dia(s)` : '', STATUS_COLOR.atrasada)}
      ${num('Vencem em 7 dias', soon.length, '', '#C99100')}
      ${num('Em conferência', review.length, '', STATUS_COLOR.aguardando_conferencia)}</ul></div>
    <div class="mp-group"><div class="sub-label">Todo o histórico</div><ul>
      ${num('Entregas feitas no prazo', fmtPct(s.on_time_pct), `${s.on_time} de ${s.delivered} entregas`, STATUS_COLOR.concluida)}
      ${num('Concluídas', s.done, `${s.assigned} atribuídas`)}
      ${num('Média de execução', execAvg !== null && execAvg !== undefined ? dec(execAvg) : '—', s.exec_count ? `${dec(s.exec_days_avg)} dias corridos · do início à conclusão real · ${s.exec_count} entrega(s)` : 'sem entregas ainda', '#2A3D50', s.exec_count ? (s.exec_work_days_avg !== null && s.exec_work_days_avg !== undefined ? ' dias úteis' : ' dias') : '')}
      ${num('Tarefas antecipadas', s.early ?? 0, s.early ? `${fmtPct(s.early_pct)} das entregas · em média ${dec(s.early_days_avg)} dia(s) antes do prazo` : 'nenhuma entrega antes do prazo', STATUS_COLOR.concluida)}
      ${num('Atraso de preenchimento', s.filling_delays ?? 0, s.filling_delays ? filling : 'registros e conferências em dia', '#B7791F')}</ul></div>
    ${uncountedNote(s)}
  </aside>`;

  return {
    mood,
    title: 'Meu painel',
    html: html`
      ${pageHead({
        eyebrow: 'Meu painel',
        title: `Olá, ${first}`,
        sub: `${open.length} tarefa(s) em aberto · ${late.length} atrasada(s) · ${soon.length} vencendo em 7 dias${team.length ? ` · equipe de ${team.length}` : ''}`,
        actions: html`${sec('dashboard') ? html`<a class="btn btn-ghost" href="#/empresa">${icon('dashboard')}Visão da empresa</a>` : ''}
          <a class="btn btn-ghost" href="#/painel/desempenho">${icon('user')}Meu desempenho completo</a>`,
      })}
      ${pendingInvoiceAlert(myNf)}
      ${pendingSignAlert(myRc.items)}
      ${sigRequestsCard(sigReqs)}
      <div class="mp-top ${kd ? '' : 'is-solo'}">
        ${kd ? html`<div class="mp-goals"><section class="card"><div class="card-head"><h2>${icon('spark')}Minhas metas</h2><span class="sub">metas da empresa em cada indicador</span></div><div class="card-body">${myGoals(kd.me, kd)}</div></section></div>` : ''}
        ${numbersList}
      </div>
      ${reviewSection}
      ${weekPlanSection(d, { week, canPlan: (d.plan_projects || []).length > 0, firstName: first })}
      <div class="grid grid-dash section">
        <section class="card"><div class="card-head"><h2>${icon('alert')}Minhas atrasadas</h2><span class="sub">${late.length}</span></div>
          ${late.length ? html`<ul class="rows">${late.slice(0, 8).map(t => taskRow(t))}</ul>` : html`<div class="card-body muted">Nenhuma tarefa atrasada. 👍</div>`}</section>
        <section class="card"><div class="card-head"><h2>${icon('calendar')}Próximos 7 dias</h2><span class="sub">${soon.length}</span></div>
          ${soon.length ? html`<ul class="rows">${soon.slice(0, 8).map(t => taskRow(t))}</ul>` : html`<div class="card-body muted">Nada vencendo nos próximos dias.</div>`}</section>
      </div>
      ${evolutionSection({ scope: 'usuario', id: me.id, sub: 'você comparado com a empresa' })}
      ${(() => {
        // Férias (e aprovações) à esquerda, reembolsos à direita: sem colunas vazias
        const vacCards = vac ? myVacationCard(vac, me, { bare: true }) : '';
        const absCards = abs ? myAbsenceCard(abs) : '';
        const left = vacCards || absCards ? html`<div class="panel-stack">${vacCards}${absCards}</div>` : '';
        const right = reimb ? myReimbCard(reimb, { bare: true }) : '';
        return left || right ? html`<div class="grid grid-dash section ${left && right ? '' : 'grid-one'}">${left}${right}</div>` : '';
      })()}
      ${fold('comprovantes', receiptsSummary(myRc.items), '', myReceiptsCard(myRc.items))}
      ${(() => { const f = checklistFold(d.checklists || []); return fold('checklists', f.sum, f.flag, checklistSection(d.checklists || [], { title: 'Meus check-lists', linkAll: '' })); })()}
      ${teamSection}`,
    mount(root) {
      if (sigReqs.length) bindSigRequests(root, render);
      if (myNf.length) bindInvoiceAlert(root, myNf, render);
      bindCommon(root);
      bindEvolution(root);
      bindChecklistCards(root);
      bindFolds(root, 'painel');
      bindKpis(root, p => { setQuery({ semana: week, periodo: p }); render(); });
      if (vac) bindMyVacationCard(root, vac, render);
      if (abs) bindAbsenceCard(root, abs, vac?.summary?.mode, render);
      if (reimb) bindMyReimbCard(root, render);
      bindWeekPlan(root, { d, user: d.user, meta: state.meta, week, render, setWeek: w => setQuery({ semana: w }) });
      // Conferência rápida: aprovar (um toque) ou devolver (com o motivo), sem abrir a tarefa
      const done = (id, msg) => {
        const li = root.querySelector(`[data-rq="${id}"]`);
        if (li) { li.classList.add('is-done'); li.querySelector('.rq-acts').innerHTML = `<span class="rq-doneTxt">${msg}</span>`; }
      };
      root.querySelectorAll('[data-rq-ok]').forEach(b => b.addEventListener('click', async () => {
        b.disabled = true;
        try { await api(`/tasks/${b.dataset.rqOk}/actions/approve`, { method: 'POST', body: {} }); done(b.dataset.rqOk, '✓ Aprovada e concluída'); toast('Entrega aprovada.'); }
        catch (ex) { toast(ex.message, 'error'); b.disabled = false; }
      }));
      root.querySelectorAll('[data-rq-back]').forEach(b => b.addEventListener('click', async () => {
        const t = rq.find(x => String(x.id) === b.dataset.rqBack);
        const r = await sheet({
          title: `Devolver · ${t.code}`, submitLabel: 'Devolver para ajustes', danger: true,
          body: html`<p class="muted" style="margin:0 0 8px"><b>${t.title}</b> · ${(t.assignee_names || t.assignee_name) || ''}</p>
            <div class="field"><label class="req" for="rq-why">O que precisa ser ajustado</label><textarea id="rq-why" name="comment" rows="3" maxlength="1000" required></textarea></div>`,
          onSubmit: v => {
            if (!v.comment?.trim()) throw new Error('Informe o que precisa ser ajustado.');
            return api(`/tasks/${t.id}/actions/return`, { method: 'POST', body: { comment: v.comment.trim() } });
          },
        });
        if (r) { done(t.id, '↩ Devolvida para ajustes'); toast('Entrega devolvida.'); }
      }));
      root.querySelectorAll('.rq-ph').forEach(b => b.addEventListener('click', () => {
        const li = b.closest('.rq-item');
        lightbox(b.dataset.src, b.dataset.caption, [...li.querySelectorAll('.rq-ph')].map(x => ({ src: x.dataset.src, caption: x.dataset.caption })));
      }));
    },
  };
}
