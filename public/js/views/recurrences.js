// Tarefas recorrentes: lista de séries, detalhe (regra, próximas datas, ocorrências) e edição.
import { html, api, icon, fmtDate, fmtDateTime, PRIORITY, PROOF } from '../core.js';
import { toast, sheet, setBlocked } from '../ui.js';
import { pageHead, taskList, bindCommon } from './shared.js';
import { endFields, ruleFields, bindSeriesRule } from './recurrence-fields.js';
import { coPicker } from './responsibles-ui.js';

const statusPill = r => (r.active
  ? html`<span class="pill" style="color:#1F6B41;background:var(--st-concluida-bg);border-color:#B7DCC6">Ativa</span>`
  : html`<span class="pill pill-sand">Encerrada</span>`);

const row = r => html`<li><a class="row-link" href="#/recorrencias/${r.id}">
  <div class="grow">
    <div class="row-title"><span class="rec-tag">${r.project_code}</span>${r.title} ${statusPill(r)}</div>
    <div class="row-meta"><span>${r.rule_text}</span></div>
    <div class="row-meta"><span>${icon('user')} ${r.assignee_names || 'Sem responsável'}</span>
      <span>${r.task_count} ocorrência(s) criada(s) · ${r.done_count} concluída(s)</span>
      ${r.active && r.next_dates.length ? html`<span>Próxima: <b>${fmtDate(r.next_dates[0])}</b></span>` : ''}</div>
  </div><span class="chev">${icon('chevron')}</span></a></li>`;

export const recurrenceRows = list => html`<ul class="rows">${list.map(row)}</ul>`;

// Filtros da lista: continuam ao voltar da edição
const F = { q: '', project: '', assignee: '', st: 'ativas' };
const STS = [['ativas', 'Ativas'], ['encerradas', 'Encerradas'], ['todas', 'Todas']];
const plural = (n, a, b) => `${n} ${n === 1 ? a : b}`;
const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const people = r => [r.assignee_id, ...(r.co_assignees || []).map(u => u.id)].filter(Boolean).map(String);

// Pergunta obrigatória (sem resposta marcada) sobre as tarefas que já existem
const applyQuestion = (n, detail) => html`<div class="field"><span class="label req">Aplicar também ${n === 1 ? 'à tarefa já criada e não iniciada' : `às ${n} tarefas já criadas e não iniciadas`}?</span>
  <div class="segmented" role="radiogroup" aria-label="Aplicar às tarefas já criadas?"><label><input type="radio" name="apply" value="sim">Sim<small>Elas recebem a mudança agora</small></label>
    <label><input type="radio" name="apply" value="nao">Não<small>Só as próximas mudam</small></label></div>
  ${detail ? html`<span class="hint">${detail}</span>` : ''}</div>`;
const needAnswer = d => { if (!d.apply) throw new Error('Responda Sim ou Não sobre as tarefas já criadas.'); return d.apply === 'sim'; };

const listRow = r => html`<li class="rc-row ${r.active ? '' : 'rc-ended'}" data-rec="${r.id}">
  ${r.can_manage && r.active ? html`<label class="rc-check"><input type="checkbox" data-pick="${r.id}" aria-label="Marcar ${r.title}"></label>` : html`<span class="rc-check"></span>`}
  <a class="rc-main" href="#/recorrencias/${r.id}">
    <span class="row-title"><span class="rec-tag">${r.project_code}</span>${r.title} ${r.active ? '' : statusPill(r)}</span>
    <span class="row-meta"><span>${r.rule_text}</span></span>
    <span class="row-meta"><span>${icon('user')} ${r.assignee_names || 'Sem responsável'}</span>
      <span>${plural(r.task_count, 'criada', 'criadas')} · ${plural(r.done_count, 'concluída', 'concluídas')}</span>
      ${r.active && r.next_dates.length ? html`<span>Próxima: <b>${fmtDate(r.next_dates[0])}</b></span>` : ''}</span></a>
  ${r.can_manage ? html`<a class="btn btn-ghost btn-sm rc-edit" href="#/recorrencias/${r.id}/editar?de=lista">${r.active ? html`${icon('edit')}Editar` : html`${icon('history')}Reabrir`}</a>` : ''}</li>`;

export async function list({ query, state }) {
  if (query.has('project')) F.project = query.get('project') || '';
  const items = await api('/recurrences');
  const proj = state.meta.projects.find(p => String(p.id) === F.project);
  const opt = (v, l, cur) => html`<option value="${v}" ${String(cur) === String(v) ? 'selected' : ''}>${l}</option>`;
  const projects = [...new Map(items.map(r => [String(r.project_id), `${r.project_code} · ${r.project_name}`]))].sort((a, b) => a[1].localeCompare(b[1], 'pt-BR'));
  if (proj && !projects.some(p => p[0] === F.project)) projects.push([F.project, `${proj.code} · ${proj.name}`]);
  const names = new Map();
  for (const r of items) { if (r.assignee_id) names.set(String(r.assignee_id), r.assignee_name); for (const u of r.co_assignees || []) names.set(String(u.id), u.name); }
  const canBulk = items.some(r => r.can_manage && r.active);
  return {
    title: 'Tarefas recorrentes',
    html: html`
      ${pageHead({
        back: { href: proj ? `#/projetos/${proj.id}` : '#/tarefas', label: proj ? proj.code : 'Tarefas' },
        eyebrow: 'Repetição automática de tarefas',
        title: 'Tarefas recorrentes',
        sub: 'Todas as recorrências que você pode ver. Cada uma cria as tarefas sozinha, com a antecedência definida.',
        actions: html`<a class="btn btn-accent" href="#/tarefas/nova${proj ? `?projeto=${proj.id}` : ''}">${icon('plus')}Nova tarefa recorrente</a>`,
      })}
      ${items.length ? html`
      <form class="toolbar" id="rc-filters" role="search">
        <label class="search">${icon('search')}<span class="sr-only">Buscar</span><input type="search" name="q" value="${F.q}" placeholder="Buscar por título, obra ou responsável" autocomplete="off"></label>
        <div class="rc-selects">
          <select name="project" aria-label="Projeto">${opt('', 'Todos os projetos', F.project)}${projects.map(([id, l]) => opt(id, l, F.project))}</select>
          <select name="assignee" aria-label="Responsável">${opt('', 'Todos os responsáveis', F.assignee)}${opt('none', 'Sem responsável', F.assignee)}${[...names].sort((a, b) => a[1].localeCompare(b[1], 'pt-BR')).map(([id, l]) => opt(id, l, F.assignee))}</select>
        </div>
        <div class="chips" role="group" aria-label="Situação">${STS.map(([k, l]) => html`<button type="button" class="chip" data-st="${k}" aria-pressed="${F.st === k}">${l}<span class="n"></span></button>`)}</div>
      </form>
      ${canBulk ? html`<div class="bulk-bar rc-bar" id="rc-bar">
        <label class="switch"><input type="checkbox" id="rc-all">Marcar todas da lista</label>
        <span class="bulk-acts"><span class="rc-n" id="rc-n" aria-live="polite"></span>
          <button type="button" class="btn btn-primary btn-sm" id="rc-edit">${icon('edit')}Editar marcadas</button>
          <button type="button" class="btn btn-danger-ghost btn-sm" id="rc-end">${icon('x')}Encerrar</button></span></div>` : ''}
      <section class="card"><ul class="rows" id="rc-list"></ul></section>`
        : html`<div class="card empty-state"><p>Nenhuma tarefa recorrente.</p>
          <p class="muted">Para criar, use <b>Nova tarefa</b> e ative <b>Repetir esta tarefa</b>.</p></div>`}`,
    mount(root, ctx) {
      const form = root.querySelector('#rc-filters');
      if (!form) return;
      const ul = root.querySelector('#rc-list');
      const sel = new Set();
      let shown = [];
      const paintSel = () => {
        const pickable = shown.filter(r => r.can_manage && r.active);
        ul.querySelectorAll('[data-pick]').forEach(c => { c.checked = sel.has(Number(c.dataset.pick)); c.closest('.rc-row').classList.toggle('is-sel', c.checked); });
        const bar = root.querySelector('#rc-bar');
        if (!bar) return;
        const allBox = bar.querySelector('#rc-all');
        allBox.disabled = !pickable.length;
        allBox.checked = !!pickable.length && pickable.every(r => sel.has(r.id));
        allBox.indeterminate = !allBox.checked && sel.size > 0;
        bar.querySelector('#rc-n').textContent = sel.size ? plural(sel.size, 'marcada', 'marcadas') : '';
        ['#rc-edit', '#rc-end'].forEach(b => setBlocked(bar.querySelector(b), sel.size ? '' : 'Marque ao menos uma recorrência.'));
      };
      const paint = () => {
        const q = norm(F.q);
        const base = items.filter(r => (!F.project || String(r.project_id) === F.project)
          && (!F.assignee || (F.assignee === 'none' ? !people(r).length : people(r).includes(F.assignee)))
          && (!q || norm(`${r.title} ${r.project_code} ${r.project_name} ${r.assignee_names}`).includes(q)));
        const n = { ativas: base.filter(r => r.active).length, encerradas: base.filter(r => !r.active).length, todas: base.length };
        form.querySelectorAll('[data-st]').forEach(b => { b.setAttribute('aria-pressed', String(b.dataset.st === F.st)); b.querySelector('.n').textContent = n[b.dataset.st]; });
        shown = base.filter(r => F.st === 'todas' || (F.st === 'ativas') === !!r.active);
        // Só continua marcado o que está à vista: nada muda sem ser visto
        for (const id of [...sel]) if (!shown.some(r => r.id === id)) sel.delete(id);
        ul.innerHTML = shown.length ? html`${shown.map(listRow)}`.toString() : html`<li class="empty-state"><p class="muted">Nenhuma recorrência com esses filtros.</p></li>`.toString();
        paintSel();
      };
      form.addEventListener('submit', e => e.preventDefault());
      form.addEventListener('input', e => { if (e.target.name) { F[e.target.name] = e.target.value; paint(); } });
      form.addEventListener('click', e => { const b = e.target.closest('[data-st]'); if (b) { F.st = b.dataset.st; paint(); } });
      ul.addEventListener('change', e => { const id = Number(e.target.dataset.pick); if (!id) return; if (e.target.checked) sel.add(id); else sel.delete(id); paintSel(); });
      root.querySelector('#rc-all')?.addEventListener('change', e => { shown.filter(r => r.can_manage && r.active).forEach(r => { if (e.target.checked) sel.add(r.id); else sel.delete(r.id); }); paintSel(); });
      const chosen = () => items.filter(r => sel.has(r.id));
      const blocked = b => b.getAttribute('aria-disabled') === 'true';
      const finish = async (r, msg) => {
        toast(msg, r.blocked.length ? 'warn' : undefined);
        if (r.blocked.length) await sheet({ title: `${plural(r.blocked.length, 'recorrência não mudou', 'recorrências não mudaram')}`, submitLabel: 'Entendi',
          body: html`<ul class="bulk-list">${r.blocked.map(b => html`<li><span class="mono">${b.code}</span> ${b.title}<small>${b.reason}</small></li>`)}</ul>` });
        ctx.render();
      };
      root.querySelector('#rc-edit')?.addEventListener('click', async e => {
        if (blocked(e.currentTarget)) return;
        const r = await bulkEdit(chosen(), state);
        if (r) finish(r, `${plural(r.done, 'recorrência atualizada', 'recorrências atualizadas')}${r.applied ? ` · ${plural(r.applied, 'tarefa ajustada', 'tarefas ajustadas')}` : ''}.`);
      });
      root.querySelector('#rc-end')?.addEventListener('click', async e => {
        if (blocked(e.currentTarget)) return;
        const list = chosen(), open = list.reduce((s, r) => s + r.open_count, 0);
        const r = await sheet({ title: `Encerrar ${plural(list.length, 'recorrência', 'recorrências')}`, submitLabel: 'Encerrar', danger: true,
          body: html`<p class="muted" style="margin:0">Nenhuma nova tarefa será criada. As já criadas continuam normalmente.</p>${names40(list)}
            <div class="field"><label class="req" for="er">Motivo do encerramento</label><textarea id="er" name="reason" rows="2" maxlength="1000" required></textarea></div>
            ${open ? html`<label class="switch"><input type="checkbox" name="cancel_future">Cancelar também as tarefas futuras ainda não iniciadas</label>` : ''}`,
          onSubmit: d => api('/recurrences/bulk', { method: 'POST', body: { op: 'encerrar', ids: list.map(x => x.id), reason: d.reason, cancel_future: !!d.cancel_future } }) });
        if (r) finish(r, `${plural(r.done, 'recorrência encerrada', 'recorrências encerradas')}${r.cancelled ? ` · ${plural(r.cancelled, 'tarefa cancelada', 'tarefas canceladas')}` : ''}.`);
      });
      paint();
    },
  };
}

const names40 = list => html`<ul class="bulk-list rc-names">${list.slice(0, 40).map(r => html`<li><span class="mono">${r.project_code}</span> ${r.title}</li>`)}${list.length > 40 ? html`<li class="muted">… e mais ${list.length - 40}</li>` : ''}</ul>`;

// Edição em lote: só o que for escolhido muda; o resto fica como está em cada recorrência
function bulkEdit(list, state) {
  const open = list.reduce((s, r) => s + r.open_count, 0);
  const keep = html`<option value="__">Não mudar</option>`;
  const p = sheet({ title: `Editar ${plural(list.length, 'recorrência', 'recorrências')}`, submitLabel: 'Aplicar',
    body: html`${names40(list)}
      <div class="form-row">
        <div class="field"><label for="be-a">Responsável principal</label><select id="be-a" name="assignee_id">${keep}<option value="">Sem responsável</option>${state.meta.assignees.map(u => html`<option value="${u.id}">${u.name}</option>`)}</select></div>
        <div class="field"><label for="be-p">Prioridade</label><select id="be-p" name="priority">${keep}${Object.entries(PRIORITY).map(([k, l]) => html`<option value="${k}">${l}</option>`)}</select></div>
      </div>
      <div class="field"><label for="be-l">Criar com quantos dias de antecedência</label><input id="be-l" name="lead_days" type="number" min="0" max="90" inputmode="numeric" placeholder="Não mudar"></div>
      <div class="form-row">
        <div class="field"><label for="be-t">Término</label><select id="be-t" name="end_type">${keep}<option value="data">Em uma data</option><option value="nunca">Sem término</option></select></div>
        <div class="field" id="be-dbox" hidden><label class="req" for="be-d">Data de término</label><input id="be-d" name="end_date" type="date"></div>
      </div>
      <div id="be-q" hidden>${applyQuestion(open, 'Vale para o responsável e a prioridade. Tarefas iniciadas ou concluídas não mudam.')}</div>`,
    onSubmit: d => {
      const ch = {};
      if (d.assignee_id !== '__') ch.assignee_id = d.assignee_id || null;
      if (d.priority !== '__') ch.priority = d.priority;
      if (d.lead_days !== '') ch.lead_days = Number(d.lead_days);
      if (d.end_type !== '__') { ch.end_type = d.end_type; if (d.end_type === 'data') { if (!d.end_date) throw new Error('Informe a data de término.'); ch.end_date = d.end_date; } }
      if (!Object.keys(ch).length) throw new Error('Escolha ao menos uma mudança.');
      const ask = open && ('assignee_id' in ch || 'priority' in ch);
      return api('/recurrences/bulk', { method: 'POST', body: { op: 'editar', ids: list.map(r => r.id), ...ch, apply_open: ask ? needAnswer(d) : false } });
    } });
  const f = document.querySelector('.sheet-backdrop:last-child form');
  f.addEventListener('change', () => {
    f.querySelector('#be-dbox').hidden = f.end_type.value !== 'data';
    f.querySelector('#be-q').hidden = !open || (f.assignee_id.value === '__' && f.priority.value === '__');
  });
  return p;
}

export async function view({ params, navigate }) {
  const r = await api(`/recurrences/${params.id}`);
  return {
    title: `Recorrência · ${r.title}`,
    html: html`
      ${pageHead({
        back: { href: `#/recorrencias?project=${r.project_id}`, label: 'Recorrências' },
        eyebrow: `${r.project_code} · Tarefa recorrente`,
        title: r.title,
        actions: r.can_manage && r.active ? html`<a class="btn btn-ghost" href="#/recorrencias/${r.id}/editar">${icon('edit')}Editar</a>
          <button type="button" class="btn btn-danger-ghost" id="end-rec">${icon('x')}Encerrar recorrência</button>` : r.can_reopen ? html`<a class="btn btn-primary" href="#/recorrencias/${r.id}/editar">${icon('history')}Reabrir</a>` : '',
      })}
      ${!r.active ? html`<div class="cancel-banner">${icon('info')}<div><b>Recorrência encerrada</b>
        ${r.ended_by_name ? `por ${r.ended_by_name} ` : ''}em ${fmtDateTime(r.ended_at)} — ${r.end_reason}</div></div>` : ''}
      <div class="grid grid-2">
        <section class="card card-pad">
          <div class="sub-label">Regra</div>
          <div style="font-weight:650;font-size:15px">${r.rule_text}</div>
          <dl class="kv" style="margin-top:12px">
            <dt>Situação</dt><dd>${statusPill(r)}</dd>
            <dt>Antecedência</dt><dd>cria cada ocorrência ${r.lead_days} dia(s) antes do ${r.has_period ? 'início do período' : 'prazo'}</dd>
            ${r.has_period ? html`<dt>Período</dt><dd>início + ${r.period_days} ${r.period_day_type === 'corridos' ? (r.period_days === 1 ? 'dia corrido' : 'dias corridos') : (r.period_days === 1 ? 'dia útil' : 'dias úteis')} até o término</dd>` : html`<dt>Duração</dt><dd>${r.duration_days} dia(s) por ocorrência</dd>`}
            <dt>Criadas</dt><dd>${r.generated_count}${r.total_planned ? ` de ${r.total_planned}` : ''} ocorrência(s)</dd>
            <dt>Criada por</dt><dd>${r.creator_name} · ${fmtDateTime(r.created_at)}</dd>
          </dl>
          ${r.active && r.next_dates.length ? html`<div class="sub-label" style="margin-top:12px">Próximas ocorrências</div>
            <div class="rec-dates">${r.next_periods ? r.next_periods.map(x => html`<span>${fmtDate(x.start)} → ${fmtDate(x.due)}</span>`) : r.next_dates.map(d => html`<span>${fmtDate(d)}</span>`)}</div>` : ''}
        </section>
        <section class="card card-pad">
          <div class="sub-label">Molde da tarefa (vale para as próximas ocorrências)</div>
          <div class="text-content" style="font-size:14px">${r.description}</div>
          <dl class="kv" style="margin-top:10px">
            <dt>${r.co_assignees?.length ? 'Responsáveis' : 'Responsável'}</dt><dd>${r.assignee_names || 'Sem responsável'}</dd>
            <dt>Classificação</dt><dd>${r.stage_name || 'Geral'}</dd>
            <dt>Prioridade</dt><dd>${PRIORITY[r.priority]}</dd>
            <dt>Comprovação</dt><dd>${PROOF[r.proof_type].label}</dd>
            ${r.notes ? html`<dt>Observações</dt><dd>${r.notes}</dd>` : ''}
          </dl>
          ${r.files.length ? html`<div class="thumbs" style="margin-top:10px">${r.files.map(f => (f.mime === 'application/pdf'
            ? html`<figure class="thumb thumb-pdf"><a href="/api/recurrence-files/${f.id}" target="_blank" rel="noopener">${icon('file')}<span class="pdf-tag">PDF</span><span class="pdf-name">${f.original_name || 'documento.pdf'}</span></a></figure>`
            : html`<figure class="thumb"><img src="/api/recurrence-files/${f.id}" alt="Referência"></figure>`))}</div>` : ''}
        </section>
      </div>
      <section class="section">
        <div class="page-head" style="margin-bottom:10px"><div><h2>Ocorrências criadas</h2><p>${r.tasks.length} tarefa(s)</p></div></div>
        ${taskList(r.tasks, { showProject: false, empty: 'Nenhuma ocorrência criada ainda — elas surgem conforme a antecedência configurada.' })}
      </section>`,
    mount(root, ctx) {
      bindCommon(root);
      root.querySelector('#end-rec')?.addEventListener('click', async () => {
        const futureOpen = r.tasks.filter(t => t.status === 'aberta' && !t.cancelled_at).length;
        const res = await sheet({
          title: 'Encerrar recorrência',
          body: html`<p class="muted" style="margin:0">Nenhuma nova ocorrência será criada. As tarefas já criadas continuam normalmente.</p>
            <div class="field"><label class="req" for="er">Motivo do encerramento</label><textarea id="er" name="reason" rows="3" maxlength="1000" required></textarea></div>
            ${futureOpen ? html`<label class="switch"><input type="checkbox" name="cancel_future">Cancelar também as ocorrências futuras ainda não iniciadas</label>` : ''}`,
          submitLabel: 'Encerrar', danger: true,
          onSubmit: d => api(`/recurrences/${r.id}/end`, { method: 'POST', body: { reason: d.reason, cancel_future: !!d.cancel_future } }),
        });
        if (res) { toast(res.cancelled ? `Recorrência encerrada · ${res.cancelled} ocorrência(s) cancelada(s).` : 'Recorrência encerrada.', 'warn'); ctx.render(); }
      });
    },
  };
}

export async function edit({ params, query, state, navigate }) {
  const r = await api(`/recurrences/${params.id}`);
  const reopening = !r.active;
  if (!r.can_manage) throw new Error('Esta recorrência não pode ser editada.');
  if (reopening && !r.can_reopen) throw new Error('O projeto está encerrado; não é possível reabrir a recorrência.');
  const back = query.get('de') === 'lista' ? { href: '/recorrencias', label: 'Recorrentes' } : { href: `/recorrencias/${r.id}`, label: 'Recorrência' };
  const [assignees] = await Promise.all([api(`/projects/${r.project_id}/assignees`)]);
  const proj = state.meta.projects.find(p => p.id === r.project_id);
  const opt = (v, l, cur) => html`<option value="${v}" ${String(cur ?? '') === String(v) ? 'selected' : ''}>${l}</option>`;
  // Semanal sem dias gravados usa o dia da 1ª ocorrência
  const ruleValues = { ...r.rule, weekdays: r.freq === 'semanal' && !r.rule.weekdays.length ? [new Date(Date.parse(`${r.start_date}T00:00:00Z`)).getUTCDay()] : r.rule.weekdays };
  return {
    title: `Editar recorrência · ${r.title}`,
    html: html`
      ${pageHead({ back: { href: `#${back.href}`, label: back.label }, eyebrow: `${r.project_code} · ${r.rule_text}`, title: reopening ? 'Reabrir tarefa recorrente' : 'Editar tarefa recorrente' })}
      <div class="notice" style="max-width:860px;margin-bottom:14px">${icon('info')}<span>${reopening ? html`Ao salvar, a recorrência <b>volta a criar tarefas</b> a partir da próxima data. As datas que passaram enquanto estava encerrada não são criadas. Confira o <b>término</b>.`
        : html`As alterações valem para as <b>próximas tarefas</b>.${r.open_count ? ' Ao salvar, você escolhe se as já criadas e não iniciadas também mudam.' : ''}`}</span></div>
      <form class="card card-pad form" id="rec-form" novalidate style="max-width:860px">
        <fieldset class="fieldset form"><legend>Molde da tarefa</legend>
          <div class="field"><label class="req" for="title">Título</label><input id="title" name="title" type="text" maxlength="160" required value="${r.title}"></div>
          <div class="field"><label class="req" for="description">Descrição detalhada</label><textarea id="description" name="description" rows="4" maxlength="5000" required>${r.description}</textarea></div>
          <div class="field"><label for="field_summary">Resumo para lista de campo</label><input id="field_summary" name="field_summary" type="text" maxlength="180" value="${r.field_summary || ''}"></div>
          <div class="field"><label for="notes">Observações</label><textarea id="notes" name="notes" rows="2" maxlength="2000">${r.notes || ''}</textarea></div>
          <div class="form-row">
            <div class="field"><label for="assignee_id">Responsável</label><select id="assignee_id" name="assignee_id"><option value="">Sem responsável</option>${assignees.map(u => opt(u.id, u.name, r.assignee_id))}</select></div>
            <div class="field"><label for="stage_id">Classificação</label><select id="stage_id" name="stage_id">${(proj?.stages || []).map(s => opt(s.id, s.is_default ? 'Geral' : s.name, r.stage_id))}</select></div>
          </div>
          <div id="co-box"></div>
          <div class="form-row">
            <div class="field"><label for="priority">Prioridade</label><select id="priority" name="priority">${Object.entries(PRIORITY).map(([k, l]) => opt(k, l, r.priority))}</select></div>
            <div class="field"><label for="proof_type">Comprovação exigida</label><select id="proof_type" name="proof_type">${Object.entries(PROOF).map(([k, p]) => opt(k, p.label, r.proof_type))}</select></div>
          </div>
        </fieldset>
        <fieldset class="fieldset form"><legend>Frequência</legend>${ruleFields(ruleValues)}
          <div id="rec-change" class="form" hidden>
            <div class="field"><label for="start_from">${reopening ? 'Volta a valer a partir de' : 'A nova frequência vale a partir de'}</label><input id="start_from" name="start_from" type="date" value="${r.change_from}">
              <span class="hint">As tarefas já criadas que ficarem como estão são respeitadas: a frequência continua depois da última delas.</span></div>
            <div class="rec-preview" id="rec-preview" aria-live="polite"></div></div></fieldset>
        <fieldset class="fieldset form"><legend>Término e antecedência</legend>${endFields(r)}</fieldset>
        <div class="form-error" hidden></div>
        <div class="form-actions"><a class="btn btn-ghost" href="#${back.href}">Cancelar</a><button class="btn btn-primary" type="submit">${icon('check')}${reopening ? 'Salvar e reabrir' : 'Salvar'}</button></div>
      </form>`,
    mount(root) {
      const f = root.querySelector('#rec-form');
      const rule = bindSeriesRule(f, { projectId: r.project_id, always: reopening });
      const co = coPicker(root.querySelector('#co-box'), { selected: r.co_assignees || [] });
      co.setPeople(assignees);
      co.setPrincipal(f.assignee_id.value);
      f.assignee_id.addEventListener('change', () => co.setPrincipal(f.assignee_id.value));
      // O que chega às tarefas já criadas: tudo, menos término e antecedência
      const content = () => { const { end_type, end_date, end_count, lead_days, start_from, ...d } = Object.fromEntries(new FormData(f)); return JSON.stringify([d, co.ids(), rule.read()]); };
      const before = content();
      f.addEventListener('submit', async e => {
        e.preventDefault();
        const err = f.querySelector('.form-error');
        err.hidden = true;
        if (rule.noDay()) { err.textContent = 'Escolha ao menos um dia da semana.'; err.hidden = false; return; }
        const d = Object.fromEntries(new FormData(f));
        const body = { ...d, ...rule.read(), co_assignee_ids: co.ids(), end_count: Number(d.end_count), lead_days: Number(d.lead_days), duration_days: Number(d.duration_days), ...(reopening ? { reopen: true } : {}) };
        delete body.weekday;
        const save = apply_open => api(`/recurrences/${r.id}`, { method: 'PUT', body: { ...body, apply_open } });
        try {
          let res;
          if (r.open_count && content() !== before) {
            const late = r.open_late ? `${plural(r.open_late, 'delas está atrasada', 'delas estão atrasadas')} e não ${r.open_late === 1 ? 'muda' : 'mudam'} de prazo. ` : '';
            res = await sheet({ title: reopening ? 'Salvar e reabrir' : 'Salvar recorrência', submitLabel: 'Salvar', onSubmit: q => save(needAnswer(q)),
              body: applyQuestion(r.open_count, `${late}${rule.changed() ? 'Se responder Sim, as que ainda não venceram vão para as novas datas, sem contar como reagendamento. ' : ''}Tarefas iniciadas ou concluídas não mudam.`) });
            if (!res) return;
          } else res = await save(false);
          toast(`${reopening ? 'Recorrência reaberta' : 'Recorrência atualizada'}${res.applied ? ` · ${plural(res.applied, 'tarefa ajustada', 'tarefas ajustadas')}` : ''}${res.generated ? ` · ${plural(res.generated, 'tarefa criada', 'tarefas criadas')}` : ''}.`);
          navigate(back.href);
        } catch (ex) { err.textContent = ex.message; err.hidden = false; }
      });
    },
  };
}
