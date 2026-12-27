// Tela interna da tarefa — prioriza o celular: informações principais, Solicitação, Execução e Histórico.
import { html, api, icon, STATUS, PROOF, PRIORITY, statusBadge, priorityTag, fmtDate, fmtDateTime, dueInfo, avatar, progress } from '../core.js';
import { toast, sheet, confirmSheet, readAttachments, pickAttachments, batchBySize, lightbox, galleryFrom, fileInput } from '../ui.js';
import { pageHead, NAV_SEQ_KEY, doneToggle, bindDoneToggle, execInline } from './shared.js';
import { replaceNextRoute } from '../navhist.js';
import { pctBar, progressSheet, bindProgressSheet, startField, doneDateField } from './progress-ui.js';
import { loadNotifyOptions, notifyField, bindNotifyField, withNotify, watchField, bindWatchField, readWatchField } from './notify-ui.js';
import { depsBlock, waitingNotice, bindDeps, renderImpactPreview, impactBox } from './deps-ui.js';
import { checklistSection, bindChecklist, PHOTO_RULE, checklistReportLink, projectSpecialties } from './checklist-ui.js';
import { recordPickItem, pickSheet, chooseType, recStatus } from './records.js';
import { recBadge } from './record-icons.js';
import { monthChecksSection, bindChecks } from './finance-checks.js';
import { coPicker, respNames } from './responsibles-ui.js';

const relDue = t => t.eff_status === 'atrasada' ? `${t.days_late} dia(s) de atraso`
  : t.days_to_due === 0 ? 'Vence hoje' : t.days_to_due === 1 ? 'Vence amanhã' : `Faltam ${t.days_to_due} dias`;

export async function view(ctx) {
  const t = await api(`/tasks/${ctx.params.id}`);
  // Lista do mês do Financeiro: os checks das despesas
  if (t.finance_month) t._fin = await api(`/finance/month-tasks/${t.id}`).catch(() => null);
  // Check-list: equipe do projeto para atribuir itens (só para quem gerencia os itens)
  if (t.checklist?.can_manage_items) {
    t._team = await api(`/projects/${t.project_id}/assignees`).catch(() => []);
    t._groups = (ctx.state.meta.projects.find(p => p.id === t.project_id)?.stages || []).map(s => s.name);
  }
  // Especialidades do modelo escolhido na obra (ordem da lista e passo "Especialidade" do novo item)
  if (t.checklist) {
    const sp = projectSpecialties(ctx.state.meta, t.project_id);
    t._specs = sp.list;
    t._specsOwn = sp.own;
  }
  // Alertas configurados na tarefa (quem recebe e quais eventos)
  t._watch = await api(`/tasks/${t.id}/alerts-config`).catch(() => null);
  return build(t, ctx);
}

// Anterior/Próxima: segue a lista de onde a tarefa foi aberta; sem lista, as subtarefas irmãs ou as tarefas do projeto
function taskNav(t) {
  let seq = null;
  try { seq = JSON.parse(sessionStorage.getItem(NAV_SEQ_KEY) || 'null'); } catch { seq = null; }
  const idx = seq?.list?.findIndex(x => x.i === t.id) ?? -1;
  const nav = idx >= 0
    ? { prev: seq.list[idx - 1], next: seq.list[idx + 1], pos: idx + 1, total: seq.list.length, label: `na lista${seq.title ? ` “${seq.title}”` : ''}` }
    : t.neighbors ? { ...t.neighbors, label: t.neighbors.scope === 'subtarefas' ? `subtarefas de ${t.parent_code}` : `tarefas do ${t.project_code}` } : null;
  if (!nav || nav.total < 2) return '';
  const link = (x, dir) => (x ? html`<a class="tnav-btn is-${dir}" href="#/tarefas/${x.i}" data-tnav title="${x.c} · ${x.t}">
      ${dir === 'prev' ? html`<span class="tnav-arrow">‹</span>` : ''}<span class="tnav-txt"><small>${dir === 'prev' ? 'Anterior' : 'Próxima'}</small><b class="mono">${x.c}</b><em>${x.t}</em></span>${dir === 'next' ? html`<span class="tnav-arrow">›</span>` : ''}</a>`
    : html`<span class="tnav-btn is-${dir} is-off"><span class="tnav-txt"><small>${dir === 'prev' ? 'Anterior' : 'Próxima'}</small><b>—</b></span></span>`);
  return html`<nav class="task-nav" aria-label="Navegar entre tarefas">${link(nav.prev, 'prev')}<span class="tnav-pos"><b>${nav.pos}</b> de ${nav.total}<small>${nav.label}</small></span>${link(nav.next, 'next')}</nav>`;
}

function build(t, ctx) {
  const due = dueInfo(t);
  const can = t.can;
  const pc = t.proof_check;
  const refs = t.files.filter(f => f.kind === 'referencia');
  const photos = t.files.filter(f => f.kind === 'execucao');
  const hasReturn = !!(t.exec_description || t.exec_notes || photos.length);
  const proof = PROOF[t.proof_type];
  const subPending = (t.sub_total || 0) - (t.sub_done || 0);
  const canSend = pc.ok && !subPending;

  const rmBtn = (f, removable) => (removable ? html`<button type="button" class="rm" data-rm="${f.id}" aria-label="Remover anexo">✕</button>` : '');
  const thumbs = (files, removable) => html`${files.map(f => (f.mime === 'application/pdf'
    ? html`<figure class="thumb thumb-pdf"><a href="/api/files/${f.id}" target="_blank" rel="noopener" title="Abrir ${f.original_name || 'PDF'}">
        ${icon('file')}<span class="pdf-tag">PDF</span><span class="pdf-name">${f.original_name || 'documento.pdf'}</span></a>${rmBtn(f, removable)}</figure>`
    : html`<figure class="thumb" data-src="/api/files/${f.id}" data-caption="${f.caption || ''}">
    <img src="/api/files/${f.id}" alt="${f.caption || 'Imagem da tarefa'}" loading="lazy">
    ${f.caption ? html`<figcaption>${f.caption}</figcaption>` : ''}
    ${rmBtn(f, removable)}</figure>`))}`;

  const reviewBox = () => {
    if (t.status === 'aguardando_conferencia') {
      // Quem pode conferir: o líder da pessoa e o responsável do projeto
      const mates = t.co_assignees || [];
      const isResp = id => id === t.assignee_id || mates.some(c => c.id === id);
      const who = [...new Set([t.assignee_leader_name && !isResp(t.assignee_leader_id) ? `${t.assignee_leader_name} (líder${t.assignee_name ? ` de ${t.assignee_name.split(' ')[0]}` : ''})` : '',
        ...mates.filter(c => c.leader_name && c.leader_id !== t.assignee_leader_id && !isResp(c.leader_id)).map(c => `${c.leader_name} (líder de ${c.name.split(' ')[0]})`),
        t.project_lead_name && !isResp(t.project_lead_id) && t.project_lead_id !== t.assignee_leader_id ? `${t.project_lead_name} (responsável do projeto)` : ''])].filter(Boolean);
      return html`<div class="review-box review-pendente"><b>${icon('clock')} Aguardando conferência</b>
      Enviada em ${fmtDateTime(t.delivered_at)}${t.on_time === false ? ` · entregue com ${t.days_late} dia(s) de atraso` : t.on_time ? ' · dentro do prazo' : ''}.${who.length ? html`<div class="muted" style="margin-top:4px">Pode conferir: ${who.join(' ou ')}${t.project_lead_name && t.project_lead_id === t.assignee_leader_id ? ' (líder e responsável do projeto)' : ''}.</div>` : ''}</div>`;
    }
    if (t.review_status === 'aprovada') return html`<div class="review-box review-aprovada"><b>${icon('check')} Conferência aprovada</b>
      Por ${t.reviewer_name || '—'} em ${fmtDateTime(t.reviewed_at)}${t.review_comment ? html`<div class="text-content" style="margin-top:4px">“${t.review_comment}”</div>` : ''}</div>`;
    if (t.review_status === 'devolvida') return html`<div class="review-box review-devolvida"><b>${icon('alert')} Devolvida para ajustes</b>
      Por ${t.reviewer_name || '—'} em ${fmtDateTime(t.reviewed_at)}<div class="text-content" style="margin-top:4px">“${t.review_comment}”</div></div>`;
    return '';
  };

  const tile = (action, ic, label, state, required) => html`<button type="button" class="action-tile ${state ? 'done' : ''} ${required ? 'required' : ''}" data-act="${action}">
    ${icon(ic)}${label}<small>${state ? '✓ Registrado' : required ? 'Obrigatório' : 'Opcional'}</small></button>`;

  const execActions = can.execute ? html`
    <div>
      <div class="sub-label">Registrar retorno</div>
      <div class="action-grid">
        ${tile('desc', 'edit', t.exec_description ? 'Editar descrição' : 'Adicionar descrição', !!t.exec_description, pc.need_desc)}
        <label class="action-tile ${pc.has_photo ? 'done' : ''} ${pc.need_photo ? 'required' : ''}">${fileInput({ camera: true, data: 'data-upload="execucao"' })}
          ${icon('camera')}Tirar foto<small>${pc.has_photo ? '✓ Registrado' : 'Abre a câmera'}</small></label>
        ${tile('photos', 'image', 'Galeria ou PDF', photos.length > 0, false)}
        ${tile('notes', 'note', t.exec_notes ? 'Editar observação' : 'Adicionar observação', !!t.exec_notes, false)}
        ${can.start ? html`<button type="button" class="action-tile" data-act="start">${icon('clock')}Iniciar execução<small>Marca como em andamento</small></button>` : ''}
      </div>
    </div>
    <div class="submit-bar">
      <div class="sub-label">Comprovação exigida: ${proof.label}</div>
      <ul class="proof-check">
        ${pc.need_photo ? html`<li class="${pc.has_photo ? 'ok' : 'no'}">${pc.has_photo ? '✓' : '○'} Foto da execução</li>` : ''}
        ${pc.need_desc ? html`<li class="${pc.has_desc ? 'ok' : 'no'}">${pc.has_desc ? '✓' : '○'} Descrição da execução</li>` : ''}
        ${!pc.need_photo && !pc.need_desc ? html`<li class="ok">✓ Nenhuma comprovação obrigatória</li>` : ''}
      </ul>
      <button type="button" class="btn btn-success btn-block ${canSend ? 'hide-mobile' : ''}" data-act="submit" aria-disabled="${canSend ? 'false' : 'true'}" data-why="${!pc.ok ? `Para enviar, registre: ${pc.missing.join(' e ')}.` : subPending ? `Conclua antes ${subPending} subtarefa(s) pendente(s).` : ''}">${icon('send')}Enviar para conferência</button>
      ${!pc.ok ? html`<span class="muted" style="font-size:12.5px">Para enviar, registre: ${pc.missing.join(' e ')}.</span>` : ''}
      ${subPending ? html`<span class="muted" style="font-size:12.5px">Conclua antes ${subPending} subtarefa(s) pendente(s).</span>` : ''}
    </div>` : '';

  const reviewActions = can.review ? html`<div class="grid grid-2 hide-mobile-grid" style="gap:8px">
      <button type="button" class="btn btn-success" data-act="approve">${icon('check')}Aprovar e concluir</button>
      <button type="button" class="btn btn-warn" data-act="return">${icon('back')}Devolver para ajustes</button></div>` : '';

  const back = t.parent_id && t.parent_visible ? `#/tarefas/${t.parent_id}`
    : ctx.query.get('from') === 'project' ? `#/projetos/${t.project_id}` : '#/tarefas';
  const backLabel = back.startsWith('#/tarefas/') ? t.parent_code : back === '#/tarefas' ? 'Tarefas' : t.project_code;

  const activeSubs = t.subtasks.filter(s => !s.cancelled_at);
  const subDone = activeSubs.filter(s => s.status === 'concluida').length;
  // Subtarefas concluídas ficam ocultas (botão para mostrar), se houver alguma em aberto
  const subHide = t.subtasks.some(s => s.eff_status !== 'concluida');
  const subDoneN = subHide ? t.subtasks.filter(s => s.eff_status === 'concluida').length : 0;
  const subtaskRow = s => {
    const d = dueInfo(s);
    return html`<li ${s.eff_status === 'concluida' && subHide ? 'data-done' : ''}><a class="row-link subtask-row st-${s.eff_status}" href="#/tarefas/${s.id}">
      <div class="grow"><div class="row-title"><span class="mono muted" style="font-size:12px">${s.code}</span>${priorityTag(s.priority)}<span style="margin-left:auto">${statusBadge(s.eff_status, { short: true })}</span></div>
        <div style="font-weight:600">${s.title}</div>
        <div class="row-meta"><span>${icon('user')} ${respNames(s) || 'Sem responsável'}</span><span class="${d.cls}">${icon('calendar')} ${d.text}</span>
          <span>${PROOF[s.proof_type].icon} ${PROOF[s.proof_type].short}</span></div></div>
      <span class="chev">${icon('chevron')}</span></a></li>`;
  };
  const subtasksBlock = !t.parent_id && (t.subtasks.length || can.add_subtask) ? html`
      <section class="card block" aria-labelledby="blk-sub">
        <header class="block-head"><span class="step" style="background:var(--navy-700)">${icon('tasks')}</span><h2 id="blk-sub">Subtarefas</h2>
          <span class="right muted" style="font-size:12px">${activeSubs.length ? `${subDone} de ${activeSubs.length} concluídas` : ''}${t.subtasks.length > activeSubs.length ? ` · ${t.subtasks.length - activeSubs.length} cancelada(s)` : ''}</span></header>
        ${t.subtasks.length ? html`<div style="padding:12px 16px 0">${progress(activeSubs.length ? Math.round((subDone / activeSubs.length) * 100) : 0, 'Subtarefas concluídas')}
            ${t.sub_summary?.exec_count || t.sub_summary?.early || t.sub_summary?.filling_delays ? html`<div class="sub-exec"><span class="sub-label" style="margin:8px 0 2px">Desempenho das subtarefas</span>
              <div class="exec-inline"><span><b>${t.sub_summary.on_time_pct === null ? '—' : String(t.sub_summary.on_time_pct).replace('.', ',') + '%'}</b> no prazo</span></div>${execInline(t.sub_summary)}</div>` : ''}</div>
          ${subDoneN ? html`<div class="done-bar" style="padding:8px 16px 0">${doneToggle(subDoneN)}</div>` : ''}
          <ul class="rows">${t.subtasks.map(subtaskRow)}</ul>` : html`<div class="block-body"><p class="muted" style="margin:0">Divida esta tarefa em etapas com responsável, prazo e comprovação próprios.</p></div>`}
        ${can.add_subtask ? html`<div class="block-body" style="padding-top:8px"><a class="btn btn-ghost" href="#/tarefas/nova?pai=${t.id}">${icon('plus')}Adicionar subtarefa</a></div>` : ''}
        ${activeSubs.length && subDone < activeSubs.length ? html`<div class="block-body" style="padding-top:0"><div class="notice">${icon('info')}<span>A tarefa principal só pode ser enviada para conferência ou concluída depois que todas as subtarefas estiverem concluídas.</span></div></div>` : ''}
      </section>` : '';

  // Solicitação: em check-list fica recolhida (abre ao tocar no título)
  const reqBody = html`<div class="block-body">
          ${t.description || !t.checklist ? html`<div><div class="sub-label">O que precisa ser feito</div><div class="text-content">${t.description}</div></div>` : ''}
          ${t.field_summary ? html`<div><div class="sub-label">Resumo para campo</div><div>${t.field_summary}</div></div>` : ''}
          ${t.notes ? html`<div><div class="sub-label">Observações</div><div class="note-box">${t.notes}</div></div>` : ''}
          ${t.checklist && !refs.length ? '' : html`<div><div class="sub-label">${icon('image')} Imagens e referências (${refs.length})</div>
            ${refs.length || can.edit ? html`<div class="thumbs">${thumbs(refs, can.edit)}
              ${can.edit ? html`<button type="button" class="add-thumb" data-act="refs">${icon('image')}Anexar referência</button>` : ''}</div>`
              : html`<div class="muted" style="font-size:13.5px">Nenhuma imagem de referência.</div>`}
          </div>`}
          <dl class="kv" style="font-size:13px">
            <dt>Criada por</dt><dd>${t.creator_name} · ${fmtDateTime(t.created_at)}</dd>
            ${t.assigned_by_name && t.assigned_by_id !== t.assignee_id ? html`<dt>Atribuída por</dt><dd>${t.assigned_by_name}</dd>` : ''}
            <dt>Prioridade</dt><dd>${PRIORITY[t.priority]}</dd>
            <dt>Classificação</dt><dd>${t.stage_name || 'Geral'}</dd>
            ${t.start_date ? html`<dt>Início previsto</dt><dd>${fmtDate(t.start_date)}</dd>` : ''}
          </dl>
        </div>`;
  return {
    title: `${t.code} · ${t.title}`,
    html: html`
      ${pageHead({ back: { href: back, label: backLabel }, title: '' })}
      ${taskNav(t)}
      ${t.cancelled_at ? html`<div class="cancel-banner" role="status">${icon('x')}<div><b>Tarefa cancelada</b>
        por ${t.cancelled_by_name || '—'} em ${fmtDateTime(t.cancelled_at)} — ${t.cancel_reason}
        <div class="muted" style="font-size:12.5px;margin-top:2px">Não aparece nas listas, indicadores, relatórios nem na lista de campo. ${can.reactivate_blocked || ''}</div></div></div>` : ''}
      <article class="card task-hero st-${t.eff_status}">
        <div class="code"><span>${t.code}</span>${t.parent_id ? html`<span class="pill pill-sand">Subtarefa</span>` : ''}${priorityTag(t.priority)}${t.stage_name ? html`<a class="stage-tag" href="#/tarefas?project=${t.project_id}&stage=${t.stage_id}" title="Classificação (Grupo/Local/Etapa)">${t.stage_name}</a>` : ''}
          ${t.recurrence_id ? html`<a class="rec-tag" href="#/recorrencias/${t.recurrence_id}" title="Tarefa recorrente: ${t.recurrence_title}">Recorrente · ${t.recurrence_seq}ª</a>` : ''}
          ${t.due_off && t.assignee_id ? html`<span class="rec-tag rec-off" title="Pelo Cadastro da Equipe, férias e feriados">Prazo em dia sem trabalho: ${t.assignee_name || 'responsável'} ${t.due_off.text}</span>` : ''}
          ${t.assignee_vacations?.length ? html`<span class="rec-tag rec-vac" title="Os dias de férias do responsável não contam como dias úteis desta tarefa">Responsável de férias ${t.assignee_vacations.map(v => `${t.co_assignees?.length ? `${v.name.split(' ')[0]} ` : ''}${fmtDate(v.start_date).slice(0, 5)}–${fmtDate(v.end_date).slice(0, 5)}`).join(', ')}</span>` : ''}
          ${t.origin_record ? html`<a class="rec-tag rec-origin" href="#/projetos/${t.origin_record.project_id}/registros/${t.origin_record.id}" title="Gerada a partir do registro: ${t.origin_record.title}">Origem: ${t.origin_record.code || t.origin_record.type_name}</a>` : ''}</div>
        ${t.parent_id ? html`<div class="parent-link">↳ Subtarefa de ${t.parent_visible ? html`<a href="#/tarefas/${t.parent_id}"><b>${t.parent_code}</b> · ${t.parent_title}</a>` : html`<b>${t.parent_code}</b>`}</div>` : ''}
        <h1>${t.title}</h1>
        <div class="facts">
          <div class="fact"><div class="k">Status</div><div class="v">${statusBadge(t.eff_status)}${can.auto_from_subtasks && !t.cancelled_at ? html`<small>pelas subtarefas</small>` : ''}</div></div>
          <div class="fact"><div class="k">${icon('user')}${t.co_assignees?.length ? 'Responsáveis' : 'Responsável'}</div><div class="v">${t.assignee_id ? html`<a href="#/usuarios/${t.assignee_id}">${t.assignee_name}</a>` : 'Sem responsável'}
            ${t.assignee_external ? html`<small>Terceirizado${t.assignee_company ? ` · ${t.assignee_company}` : ''} · líder: ${t.assignee_leader_name || '—'}</small>` : ''}
            ${(t.co_assignees || []).map(c => html`<div class="co-name"><a href="#/usuarios/${c.id}">${c.name}</a>${c.is_external ? html`<small>Terceirizado${c.company ? ` · ${c.company}` : ''} · líder: ${c.leader_name || '—'}</small>` : ''}</div>`)}</div></div>
          <div class="fact"><div class="k">${icon('calendar')}Prazo</div><div class="v ${due.cls}">${fmtDate(t.due_date)}
            ${t.parent_id && can.edit ? html`<button type="button" class="btn btn-ghost btn-sm due-parent" data-act="parentdates" aria-disabled="${t.start_date || t.due_date ? 'true' : 'false'}"
              title="${t.start_date || t.due_date ? 'Disponível só quando a subtarefa está sem início e sem término' : 'Copia o início e o término da tarefa principal'}">${icon('calendar')}Usar datas da tarefa principal</button>` : ''}
            ${t.start_date || t.due_date ? html`<span class="due-range">Início ${t.start_date ? fmtDate(t.start_date) : '—'} → término ${t.due_date ? fmtDate(t.due_date) : '—'}${t.work_days !== null && t.work_days !== undefined ? html` · <b>${t.work_days} dia${t.work_days === 1 ? '' : 's'} út${t.work_days === 1 ? 'il' : 'eis'}</b> (${t.calendar_days} corridos)` : ''}</span>` : ''}<small>${t.cancelled_at ? 'Tarefa cancelada' : can.due_from_items && !t.delivered ? `${relDue(t)} · maior prazo dos itens` : can.due_from_subtasks && !t.delivered ? `${relDue(t)} · datas pelas subtarefas` : t.due_date && !t.delivered ? relDue(t) : t.on_time === true ? 'Entregue no prazo' : t.on_time === false ? `Entregue com ${t.days_late}d de atraso` : ''}</small>
            <span style="display:flex;flex-wrap:wrap;gap:4px;margin-top:4px">
            ${t.reschedule_count ? html`<button type="button" class="resched-badge ${t.chronic ? 'is-chronic' : ''}" data-act="goresched" style="cursor:pointer" title="Prazo original: ${fmtDate(t.original_due)}">↻ ${t.reschedule_count}x reagendada${t.chronic ? ' · crônica' : ''}</button>` : ''}
            ${t.late_episodes ? html`<i class="late-badge" title="Repactuações após vencer + entrega após o prazo + atraso atual">atrasou ${t.late_episodes}x</i>` : ''}</span></div></div>
          <div class="fact"><div class="k">${icon('projects')}Projeto</div><div class="v"><a href="#/projetos/${t.project_id}">${t.project_code}</a><small>${t.project_name}</small></div></div>
          ${(() => {
            // Conclusão real x prazo (antecipada / no prazo / atrasada) e tempo total percorrido
            const a = t.actual;
            if (!a) return '';
            const d = n => `${Math.abs(n)} dia${Math.abs(n) === 1 ? '' : 's'}`;
            const dev = a.vs_due === null ? html`<span class="dev">sem prazo</span>`
              : a.vs_due < 0 ? html`<span class="dev dev-early">Antecipada · ${d(a.vs_due)} antes do prazo</span>`
                : a.vs_due === 0 ? html`<span class="dev dev-ok">No dia do prazo</span>`
                  : html`<span class="dev dev-late">Atrasada · ${d(a.vs_due)} após o prazo</span>`;
            const plan = a.planned_work_days !== null ? a.work_days - a.planned_work_days : null;
            return html`<div class="fact fact-wide fact-real"><div class="k">${icon('check')}${t.eff_status === 'concluida' ? 'Conclusão real' : 'Entrega (aguardando conferência)'}</div>
              <div class="v"><span class="real-line"><b>${fmtDate(a.end)}</b>${dev}</span>
                <small>Tempo total: ${fmtDate(a.start)} → ${fmtDate(a.end)} · <b>${a.work_days ?? '—'} dia${a.work_days === 1 ? '' : 's'} út${a.work_days === 1 ? 'il' : 'eis'}</b> (${a.calendar_days} corrido${a.calendar_days === 1 ? '' : 's'})${a.planned_work_days !== null ? ` · planejado ${a.planned_work_days} dia(s) útil(eis)${plan ? ` (${plan > 0 ? '+' : '−'}${Math.abs(plan)})` : ''}` : ''}</small>
                ${a.original_due ? html`<small>Prazo ${a.due_shift > 0 ? 'adiado' : 'antecipado'}: original ${fmtDate(a.original_due)} → final ${fmtDate(t.due_date)} (${a.due_shift > 0 ? '+' : '−'}${d(a.due_shift)}) · contra o original: ${a.vs_original > 0 ? `${d(a.vs_original)} depois` : a.vs_original < 0 ? `${d(a.vs_original)} antes` : 'no dia'}</small>` : ''}
                ${a.registered ? html`<small class="fill-delay">${a.date_status === 'negada' ? 'Data informada negada pelo superior' : 'Data autorizada'} · registrada no sistema em ${fmtDate(a.registered)} · <b>${a.filling_delay_days} dia(s) de atraso de preenchimento</b></small>` : ''}
                ${a.review_late_hours ? html`<small class="fill-delay">Conferência: <b>${a.review_late_hours} horas de espera</b> (limite de 36 horas) · conta como atraso de preenchimento de ${a.review_leader_name}, líder direto</small>` : ''}
                ${a.approved && a.approved !== a.end ? html`<small>Conferência aprovada em ${fmtDate(a.approved)}</small>` : ''}</div></div>`;
          })()}
          ${(() => {
            // Avanço (%): opcional; concluída/entregue = 100%; check-list = média dos itens
            const done = ['concluida', 'aguardando_conferencia'].includes(t.eff_status);
            const pct = done ? 100 : t.checklist ? t.checklist.summary.progress : can.auto_from_subtasks ? (t.progress_pct ?? 0) : t.progress_pct;
            if (pct === null || pct === undefined) {
              return can.progress ? html`<div class="fact fact-wide fact-progress"><div class="k">${icon('clock')}Avanço</div><div class="v"><span class="muted">Não informado</span>
                <button type="button" class="btn btn-ghost btn-sm" data-act="progress">Informar avanço</button></div></div>` : '';
            }
            return html`<div class="fact fact-wide fact-progress"><div class="k">${icon('clock')}Avanço</div><div class="v"><span class="pg-line">${pctBar(pct)}<b>${pct}%</b>
              ${can.progress ? html`<button type="button" class="btn btn-ghost btn-sm" data-act="progress">Atualizar</button>` : ''}</span>
              <small>${done ? (t.eff_status === 'concluida' ? 'Concluída' : 'Entregue, aguardando conferência') : t.checklist ? 'Média dos itens (resolvido = 100%)' : can.auto_from_subtasks ? 'Média das subtarefas (concluída = 100%)' : t.finance_month ? 'Pelos checks da lista do mês (vai ter = ½)' : 'Informado pelo responsável'}</small></div></div>`;
          })()}
          ${t.checklist ? html`<div class="fact fact-wide"><div class="k">${icon('checklist')}Check-list</div><div class="v">${t.checklist.summary.total} itens · ${t.checklist.summary.pct}% respondido<small>${PHOTO_RULE[t.checklist.photo_rule]}</small></div></div>`
            : html`<div class="fact fact-wide"><div class="k">${icon('shield')}Comprovação exigida</div><div class="v">${proof.icon} ${proof.label}</div></div>`}
        </div>
        ${waitingNotice(t.dependencies)}
        ${t.done_date_status === 'pendente' && t.claimed_done_date ? html`<div class="notice notice-warn">${icon('clock')}<span><b>Data de conclusão aguardando autorização:</b> informada ${fmtDate(t.claimed_done_date)}, registrada em ${fmtDate(t.delivered_date)}.
          ${can.review ? 'Decida ao aprovar a conferência.' : 'Quem confere vai autorizar ou definir a data.'}</span></div>` : ''}
        ${impactBox(t)}
        ${t.checklist || can.edit || can.reassign || can.reopen || can.conclude_directly || can.cancel || can.reactivate || can.delete || can.delete_blocked || can.duplicate ? html`<details class="act-menu">
          <summary class="btn btn-ghost btn-sm">${icon('more')}Ações<span class="act-chev">${icon('chevron')}</span></summary>
          <div class="act-list" role="menu">
          ${t.checklist ? html`<a class="act-item" data-cl-report href="${checklistReportLink(t)}">${icon('print')}Relatório PDF</a>` : ''}
          ${can.edit ? html`<a class="act-item" href="#/tarefas/${t.id}/editar">${icon('edit')}Editar solicitação</a>` : ''}
          ${can.reassign ? html`<button type="button" class="act-item" data-act="reassign">${icon('user')}Alterar responsáveis</button>` : ''}
          ${can.reschedule ? html`<button type="button" class="act-item" data-act="reschedule">${icon('reschedule')}Reagendar prazo</button>` : ''}
          ${!can.reschedule && can.edit && t.due_date && (can.due_from_items || can.due_from_subtasks) ? html`<button type="button" class="act-item" aria-disabled="true" data-why="${can.due_from_items ? 'O prazo do check-list acompanha o maior prazo dos itens. Para mudar, altere o prazo dos itens.' : 'O término da tarefa principal acompanha a subtarefa que termina mais tarde. Para mudar, reagende as subtarefas.'}">${icon('reschedule')}Reagendar prazo</button>` : ''}
          ${can.correct_dates || can.correct_dates_blocked ? html`<button type="button" class="act-item" data-act="correctdates" aria-disabled="${can.correct_dates ? 'false' : 'true'}" data-why="${can.correct_dates_blocked || ''}">${icon('calendar')}Corrigir datas (sem reagendar)</button>` : ''}
          ${can.duplicate ? html`<button type="button" class="act-item" data-act="duplicate">${icon('file')}Duplicar${t.parent_id ? ' subtarefa' : t.subtasks?.length ? ' com subtarefas' : ' tarefa'}</button>` : ''}
          ${can.conclude_directly ? html`<button type="button" class="act-item" data-act="conclude">${icon('check')}Concluir diretamente</button>` : ''}
          ${can.reopen ? html`<button type="button" class="act-item" data-act="reopen">${icon('history')}Reabrir tarefa</button>` : ''}
          ${can.reactivate ? html`<button type="button" class="act-item is-primary" data-act="reactivate">${icon('history')}Reativar tarefa</button>` : ''}
          ${can.cancel ? html`<button type="button" class="act-item is-danger" data-act="cancel">${icon('x')}Cancelar tarefa</button>` : ''}
          ${can.delete ? html`<button type="button" class="act-item is-danger" data-act="delete">${icon('trash')}Excluir definitivamente</button>` : ''}
          ${!can.delete && can.delete_blocked ? html`<span class="act-note">${icon('info')} Exclusão definitiva indisponível: ${can.delete_blocked.replace(/^Não pode ser excluída: /, '')}</span>` : ''}
          </div>
        </details>` : ''}
      </article>

      ${t.checklist
        ? html`<details class="card block block-req block-fold">
        <summary class="block-head"><span class="step">1</span><h2 id="blk-req">Solicitação</h2>
          <span class="right muted" style="font-size:12px">por ${t.creator_name} · <span class="fold-hint">ver detalhes</span></span><span class="fold-chev" aria-hidden="true">${icon('chevron')}</span></summary>
        ${reqBody}</details>`
        : html`<section class="card block block-req" aria-labelledby="blk-req">
        <header class="block-head"><span class="step">1</span><h2 id="blk-req">Solicitação</h2>
          <span class="right muted" style="font-size:12px">por ${t.creator_name}</span></header>
        ${reqBody}</section>`}

      ${t._fin ? monthChecksSection(t._fin) : ''}
      ${depsBlock(t, !!can.edit)}

      ${t.checklist ? checklistSection(t, { reviewBox: reviewBox(), reviewActions, can }) : html`<section class="card block block-exec" aria-labelledby="blk-exec">
        <header class="block-head"><span class="step">2</span><h2 id="blk-exec">Execução</h2>
          <span class="right">${t.status === 'concluida' ? statusBadge('concluida', { short: true }) : t.status === 'aguardando_conferencia' ? statusBadge('aguardando_conferencia', { short: true }) : ''}</span></header>
        <div class="block-body">
          ${reviewBox()}
          ${hasReturn ? html`
            ${t.exec_description ? html`<div><div class="sub-label">Descrição da execução</div><div class="text-content">${t.exec_description}</div></div>` : ''}
            ${photos.length || can.execute ? html`<div><div class="sub-label">${icon('camera')} Fotos e anexos da execução (${photos.length})</div>
              <div class="thumbs">${thumbs(photos, can.execute)}
              ${can.execute ? html`<label class="add-thumb">${fileInput({ camera: true, data: 'data-upload="execucao"' })}${icon('camera')}Tirar foto</label>
                <button type="button" class="add-thumb" data-act="photos">${icon('image')}Galeria ou PDF</button>` : ''}</div></div>` : ''}
            ${t.exec_notes ? html`<div><div class="sub-label">Observações do responsável</div><div class="note-box">${t.exec_notes}</div></div>` : ''}`
          : html`<div class="empty-exec">
              <div class="big">Ainda não há retorno do responsável</div>
              <div class="muted" style="font-size:13.5px">${can.execute ? (t.assignee_external && !t.assignee_login && t.assignee_id !== ctx.state.user.id && !(t.co_assignees || []).some(c => c.id === ctx.state.user.id) ? `Você é o líder de ${t.assignee_name} (terceirizado sem login): registre a execução em nome dele; depois você mesmo confere a entrega.` : 'Registre a execução abaixo e envie para conferência.')
                : t.assignee_external && !t.assignee_login && !t.co_assignees?.length ? `Aguardando o registro do líder ${t.assignee_leader_name || ''} em nome de ${t.assignee_name} (terceirizado).` : `Aguardando ${respNames(t) || 'definição do responsável'}.`}</div>
            </div>`}
          ${execActions}
          ${reviewActions}
        </div>
      </section>`}

      ${subtasksBlock}

      ${recSecOk(ctx) ? html`<section class="card block" id="task-records" aria-labelledby="blk-recs">
        <header class="block-head"><span class="step" style="background:var(--navy)">${icon('note')}</span><h2 id="blk-recs">Registros do projeto</h2>
          <span class="right muted" style="font-size:12px">${t.records.length} vinculado(s)</span></header>
        ${t.records.length ? html`<ul class="rows">${t.records.map(r => html`<li class="rg-link-row"><a class="row-link" href="#/projetos/${r.project_id}/registros/${r.id}">${recBadge(r.type_icon, r.color)}
            <div class="grow"><div class="row-title">${r.title}</div><div class="row-meta"><span>${r.code ? `${r.code} · ` : ''}${r.type_name}</span><span>${fmtDate(r.record_date)}</span>
              ${r.origin ? html`<span class="rg-origin-tag">gerou esta tarefa</span>` : ''}</div></div>${recStatus(r.eff_status)}</a>
            ${r.linked ? html`<button type="button" class="icon-btn" data-runlink="${r.id}" aria-label="Desvincular registro" title="Desvincular">✕</button>` : ''}</li>`)}</ul>`
          : html`<div class="block-body muted" style="font-size:13.5px">Nenhum registro vinculado. Vincule atas, definições, solicitações ou ocorrências relacionadas a esta tarefa.</div>`}
        ${!t.cancelled_at ? html`<div class="block-body rg-task-acts"><button type="button" class="btn btn-ghost btn-sm" data-rlink>${icon('plus')}Vincular registro existente</button>
          <button type="button" class="btn btn-ghost btn-sm" data-rnew>${icon('note')}Novo registro vinculado</button></div>` : ''}
      </section>` : ''}

      ${t.reschedules.length ? html`<section class="card block" id="resched" aria-labelledby="blk-resched">
        <header class="block-head"><span class="step" style="background:var(--orange-700)">${icon('reschedule')}</span><h2 id="blk-resched">Reagendamentos</h2>
          <span class="right muted" style="font-size:12px">${t.reschedules.length}x · prazo original ${fmtDate(t.original_due)}</span></header>
        <div class="block-body" style="padding-bottom:0"><div class="stat-inline">
          <span><b>${t.reschedules_preventive}</b> preventiva(s)</span><span><b>${t.reschedules_corrective}</b> corretiva(s)</span>
          <span><b>${t.days_added > 0 ? '+' : ''}${t.days_added}</b> dia(s) no prazo</span>${t.client_reschedules ? html`<span><b>${t.client_reschedules}</b> pelo cliente (${t.client_days > 0 ? '+' : ''}${t.client_days} dia(s), fora dos indicadores da pessoa)</span>` : ''}<span>ficou atrasada <b>${t.late_episodes}</b>x</span>
          ${t.chronic ? html`<span class="resched-badge is-chronic">crônica (${t.chronic_min}+ reagendamentos)</span>` : ''}</div></div>
        <div class="block-body"><ol class="resched-list">${t.reschedules.map((r, i) => html`<li>
          <div class="dates"><span class="resched-badge">${i + 1}º</span><s>${fmtDate(r.old_due)}</s> → <span>${r.new_due ? fmtDate(r.new_due) : 'sem prazo'}</span>
            <span class="kind-tag kind-${r.kind}" title="${r.kind === 'cliente' ? 'Adiada pelo cliente: não pesa nos indicadores da pessoa' : r.kind === 'corretiva' ? 'Reagendada com o prazo já vencido' : 'Reagendada antes de vencer'}">${r.kind === 'cliente' ? 'Pelo cliente' : r.kind === 'corretiva' ? `Corretiva · ${r.late_days_at}d após vencer` : 'Preventiva'}</span></div>
          <div class="why"><b>Justificativa:</b> ${r.reason_name}${r.note ? html` — ${r.note}` : ''}</div>
          <div class="who">${r.user_name || '—'} · ${fmtDateTime(r.created_at)}</div></li>`)}</ol></div>
      </section>` : ''}

      ${t._watch && (t._watch.can_edit || t._watch.users.length) ? html`<section class="card block" id="task-alerts" aria-labelledby="blk-alerts">
        <header class="block-head"><span class="step" style="background:var(--navy-700)">${icon('bell')}</span><h2 id="blk-alerts">Alertas da tarefa</h2>
          ${t._watch.can_edit ? html`<button type="button" class="btn btn-ghost btn-sm right" data-act="alerts">${icon('settings')}Configurar</button>` : ''}</header>
        <div class="block-body">${t._watch.users.length
          ? html`<p style="margin:0 0 4px">${t._watch.label}</p><p class="muted" style="margin:0;font-size:13px">Recebem: ${t._watch.users.map(u => u.name).join(', ')}</p>`
          : html`<p class="muted" style="margin:0">Nenhum alerta configurado. Use <b>Configurar</b> para o Charão avisar sobre status, prazo, avanço ou alterações.</p>`}</div>
      </section>` : ''}

      <details class="card block block-fold block-hist">
        <summary class="block-head"><span class="step" style="background:var(--steel)">${icon('history')}</span><h2>Histórico</h2>
          <span class="right muted" style="font-size:12px">${t.history.length} registro(s) · <span class="fold-hint">ver histórico</span></span><span class="fold-chev" aria-hidden="true">${icon('chevron')}</span></summary>
        <div class="block-body"><ul class="timeline">${t.history.map(h => html`<li>
          <div class="act">${h.action}</div>${h.details ? html`<div class="det">${h.details}</div>` : ''}
          <div class="who">${h.user_name || 'Sistema'} · ${fmtDateTime(h.created_at)}</div></li>`)}</ul></div>
      </details>

      ${can.submit && canSend ? html`<div class="sticky-actions only-mobile" style="display:flex"><button type="button" class="btn btn-success" data-act="submit">${icon('send')}Enviar para conferência</button></div>` : ''}
      ${can.review ? html`<div class="sticky-actions only-mobile" style="display:flex">
        <button type="button" class="btn btn-success" data-act="approve">${icon('check')}Aprovar</button>
        <button type="button" class="btn btn-warn" data-act="return">Devolver</button></div>` : ''}`,
    mount: root => mount(root, t, ctx),
  };
}

// Registros do projeto ficam na seção Projetos
const recSecOk = ctx => !ctx.state?.meta?.can.sections || ctx.state.meta.can.sections.includes('projetos');

function mount(root, t, ctx) {
  bindDoneToggle(root);
  if (t._fin) { const ck = root.querySelector('.ck-card'); if (ck) bindChecks(ck, t._fin.items, () => ctx.render()); }
  const refresh = updated => {
    if (t._team && !updated._team) { updated._team = t._team; updated._groups = t._groups; }
    if (t._specs && !updated._specs) { updated._specs = t._specs; updated._specsOwn = t._specsOwn; }
    const v = build(updated, ctx);
    root.innerHTML = v.html.toString();
    v.mount(root);
  };
  const run = async (fn, okMsg) => {
    try {
      const updated = await fn();
      if (okMsg) toast(okMsg);
      if (updated) refresh(updated);
    } catch (e) {
      toast(e.message, 'err');
    }
  };
  // Registros do projeto: vincular, desvincular e criar já vinculado
  root.querySelector('[data-rlink]')?.addEventListener('click', async () => {
    try {
      const data = await api(`/projects/${t.project_id}/records`);
      const have = new Set(t.records.map(r => r.id));
      const list = data.records.filter(r => !have.has(r.id) && r.status !== 'cancelada');
      const id = await pickSheet({ title: 'Vincular registro', empty: 'Não há registros neste projeto para vincular.', items: list.map(recordPickItem) });
      if (id) run(() => api(`/tasks/${t.id}/record-links`, { method: 'POST', body: { record_id: id } }), 'Registro vinculado.');
    } catch (e) { toast(e.message, 'err'); }
  });
  root.querySelector('[data-rnew]')?.addEventListener('click', async () => {
    try { chooseType(await api(`/projects/${t.project_id}/records`), ctx.navigate, `&tarefa=${t.id}`); } catch (e) { toast(e.message, 'err'); }
  });
  root.querySelectorAll('[data-runlink]').forEach(b => b.addEventListener('click', () =>
    run(() => api(`/tasks/${t.id}/record-links/${b.dataset.runlink}`, { method: 'DELETE' }), 'Vínculo removido.')));
  const upload = async kind => {
    const files = await pickAttachments();
    if (files) await uploadFiles(kind, files);
  };
  const uploadFiles = async (kind, files) => {
    await run(async () => {
      toast('Enviando arquivos…', 'warn');
      const items = await readAttachments(files);
      let updated;
      for (const batch of batchBySize(items)) {
        updated = await api(`/tasks/${t.id}/files`, { method: 'POST', body: { kind, images: batch.map(i => ({ data: i.data, name: i.name })) } });
      }
      return updated;
    }, kind === 'execucao' ? 'Comprovação da execução anexada.' : 'Referências anexadas.');
  };

  const textSheet = (field, title, label, value, hint) => sheet({
    title,
    body: html`<div class="field"><label for="tx">${label}</label><textarea id="tx" name="text" rows="6" maxlength="5000">${value || ''}</textarea>
      ${hint ? html`<span class="hint">${hint}</span>` : ''}</div>`,
    onSubmit: data => api(`/tasks/${t.id}/execution`, { method: 'PATCH', body: { [field]: data.text } }),
  });

  // Sem data de início (tarefa/subtarefa): avanço, envio e conclusão pedem a data
  const needStart = !t.start_date && !t.checklist;
  // Sem prazo: ao concluir/entregar, o prazo final passa a ser o dia da conclusão
  const dueNote = t.due_date ? '' : html`<p class="notice" style="margin:0 0 10px">${icon('calendar')}<span>Tarefa sem prazo: o prazo final será registrado como o dia ${t.delivered_at ? 'da entrega' : 'de hoje'}.</span></p>`;
  const actions = {
    progress: async () => {
      // 100%: envia para conferência (responsável) ou conclui (gestor); avisa antes o que ainda falta
      const subPend = (t.subtasks || []).filter(s => !s.cancelled_at && s.status !== 'concluida').length;
      const pcx = t.proof_check || { ok: true, missing: [] };
      const blockers = [!pcx.ok ? `falta registrar ${pcx.missing.join(' e ')}` : '', subPend ? `há ${subPend} subtarefa(s) pendente(s)` : ''].filter(Boolean).join('; ');
      const finish = [
        ...(t.can.submit ? [{ k: 'submit', label: html`Enviar para conferência → <b>Aguardando conferência</b>`, warn: blockers ? `Antes de salvar 100%: ${blockers}.` : '' }] : []),
        ...(t.can.conclude_directly ? [{ k: 'conclude', label: html`Concluir diretamente → <b>Concluída</b>`, warn: subPend ? `Antes: conclua ${subPend} subtarefa(s) pendente(s).` : '' }] : []),
      ];
      const nOpts = finish.length ? await loadNotifyOptions(t.id) : [];
      const pending = progressSheet({ title: t.parent_id ? 'Avanço da subtarefa' : 'Avanço da tarefa', current: t.progress_pct ?? null, what: t.parent_id ? 'a subtarefa' : 'a tarefa', askStart: needStart, finish, doneField: doneDateField(t), notify: notifyField(nOpts) });
      bindProgressSheet();
      bindNotifyField();
      const r = await pending;
      if (r) run(() => api(`/tasks/${t.id}/progress`, { method: 'POST', body: r }), r.progress === null ? 'Avanço removido.'
        : r.progress === 100 && r.finish === 'conclude' ? 'Avanço 100%: tarefa concluída.'
          : r.progress === 100 && r.finish === 'submit' ? 'Avanço 100%: tarefa enviada para conferência (Aguardando conferência).' : `Avanço: ${r.progress}%.`);
    },
    alerts: async () => {
      setTimeout(() => bindWatchField(document.querySelector('.sheet')), 0);
      const r = await sheet({
        title: 'Alertas da tarefa',
        body: watchField(t._watch.options, t._watch, { legend: false }),
        submitLabel: 'Salvar alertas',
        onSubmit: (d, f) => api(`/tasks/${t.id}/alerts-config`, { method: 'PUT', body: readWatchField(f) }),
      });
      if (r) { toast(r.users.length ? 'Alertas da tarefa salvos.' : 'Alertas da tarefa removidos.'); ctx.render(); }
    },
    parentdates: () => run(() => api(`/tasks/${t.id}/parent-dates`, { method: 'POST' }), 'Datas da tarefa principal aplicadas.'),
    // Duplicar a tarefa (com subtarefas / itens do check-list); responsáveis e prazos só se marcados
    duplicate: async () => {
      const nSubs = (t.subtasks || []).filter(s => !s.cancelled_at).length;
      const projects = (ctx.state.meta.projects || []).filter(p => !['concluido', 'cancelado'].includes(p.status));
      const r = await sheet({
        title: t.parent_id ? 'Duplicar subtarefa' : 'Duplicar tarefa',
        submitLabel: 'Duplicar',
        body: html`<p class="muted" style="margin:0 0 10px">Cria uma cópia ${t.parent_id ? `dentro de <b>${t.parent_code}</b>` : ''} com título, descrição, observações, prioridade, comprovação,
            classificação e referências${nSubs ? html`, <b>e as ${nSubs} subtarefa(s)</b>` : ''}${t.checklist ? html`, <b>e os ${t.checklist.items.length} itens do check-list</b> (sem respostas e sem fotos)` : ''}.
            A cópia nasce aberta, sem execução nem histórico.</p>
          <div class="field"><label class="req" for="dup-t">Título da cópia</label><input id="dup-t" name="title" type="text" maxlength="160" required value="${t.title} (cópia)"></div>
          ${!t.parent_id ? html`<div class="field"><label for="dup-p">Projeto</label><select id="dup-p" name="project_id">
            ${projects.map(p => html`<option value="${p.id}" ${p.id === t.project_id ? 'selected' : ''}>${p.code} · ${p.name}</option>`)}</select>
            <span class="hint">Em outro projeto, a classificação é mantida se lá existir uma com o mesmo nome.</span></div>` : ''}
          <label class="switch"><input type="checkbox" name="keep_assignees" value="1">Manter os responsáveis</label>
          <label class="switch"><input type="checkbox" name="keep_dates" value="1">Manter os prazos</label>
          <span class="hint">Sem marcar, a cópia fica sem responsável e sem prazo, para definir depois.</span>`,
        onSubmit: d => api(`/tasks/${t.id}/duplicate`, { method: 'POST', body: d }),
      });
      if (!r || !r.id) return;
      toast(`Cópia criada: ${r.code}${r.subtasks ? ` com ${r.subtasks} subtarefa(s)` : ''}.`);
      ctx.navigate(`/tarefas/${r.id}`);
    },
    reassign: async () => {
      let people;
      try { people = await api(`/projects/${t.project_id}/assignees`); } catch (e) { return toast(e.message, 'err'); }
      if (!people.some(u => u.id !== t.assignee_id)) return toast('Não há outras pessoas com acesso a este projeto. Inclua-as na equipe do projeto.', 'warn');
      let co = null;
      const gone = t.assignee_id && !people.some(u => u.id === t.assignee_id);
      const p = sheet({
        title: 'Alterar responsáveis',
        submitLabel: 'Salvar responsáveis',
        body: html`<p class="muted" style="margin:0 0 10px">${t.co_assignees?.length ? 'Responsáveis atuais' : 'Responsável atual'}: <b>${respNames(t) || 'sem responsável'}</b></p>
          <div class="field"><label class="req" for="na">Responsável principal</label>
            <select id="na" name="assignee_id" required><option value="">Selecione</option>${gone ? html`<option value="${t.assignee_id}" selected>${t.assignee_name} · sem acesso ao projeto hoje</option>` : ''}${people.map(u => html`<option value="${u.id}" ${u.id === t.assignee_id ? 'selected' : ''}>${u.name}${u.is_external ? ` · Terceirizado${u.company ? ` (${u.company})` : ''}` : u.job_title ? ` · ${u.job_title}` : ''}</option>`)}</select>
            <span class="hint">Somente pessoas da equipe do projeto ${t.project_code}.</span></div>
          <div id="na-co"></div>
          <div class="field"><label for="nn">Motivo (opcional)</label><input id="nn" name="note" type="text" maxlength="500" placeholder="Ex.: assume a frente de serviço do bloco B"></div>`,
        onSubmit: d => {
          if (!d.assignee_id) throw new Error('Selecione o responsável principal.');
          return api(`/tasks/${t.id}/assignee`, { method: 'POST', body: { ...d, co_assignee_ids: co.ids() } });
        },
      });
      const na = document.querySelector('#na');
      co = coPicker(document.querySelector('#na-co'), { selected: t.co_assignees || [] });
      co.setPeople(people);
      co.setPrincipal(na.value);
      na.addEventListener('change', () => co.setPrincipal(na.value));
      const r = await p;
      if (!r || !r.id) return;
      toast(`Tarefa alocada para ${respNames(r)}.`);
      if (r.hidden) ctx.navigate('/tarefas'); else refresh(r);
    },
    goresched: () => root.querySelector('#resched')?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
    reschedule: async () => {
      let reasons;
      try { reasons = await api('/settings/reasons'); } catch (e) { return toast(e.message, 'err'); }
      // Prévia das sucessoras empurradas, atualizada a cada data escolhida
      setTimeout(() => {
        const nd = document.querySelector('.sheet #nd');
        const box = document.querySelector('.sheet #impact-prev');
        nd?.addEventListener('change', () => { if (nd.value && nd.value !== t.due_date) renderImpactPreview(box, t.id, nd.value); else if (box) box.innerHTML = ''; });
        const rs = document.querySelector('.sheet #rs'), cn = document.querySelector('.sheet #rs-client');
        rs?.addEventListener('change', () => { cn.hidden = !reasons.find(x => x.id === Number(rs.value))?.by_client; });
      }, 0);
      const r = await sheet({
        title: 'Reagendar prazo',
        body: html`<div class="notice">${icon('info')}<span>Prazo atual: <b>${fmtDate(t.due_date)}</b>${t.reschedule_count ? ` · já reagendada ${t.reschedule_count}x (original ${fmtDate(t.original_due)})` : ''}.</span></div>
          <div class="field"><label class="req" for="nd">Novo prazo</label><input id="nd" name="due_date" type="date" required value="${t.due_date}"></div>
          <div class="field"><label class="req" for="rs">Justificativa</label>
            <select id="rs" name="reason_id" required><option value="">Selecione a justificativa</option>${reasons.map(x => html`<option value="${x.id}">${x.name}</option>`)}</select>
            <span class="hint">Lista cadastrada em Configurações, comum a todos os projetos.</span>
            <span class="resched-client" id="rs-client" hidden>Adiada pelo cliente: não pesa nos indicadores da pessoa e entra no indicador <b>Desvio pelo cliente</b>. Descreva na observação o que ele pediu.</span></div>
          <div class="field"><label for="rn">Observação</label><textarea id="rn" name="note" rows="3" maxlength="1000" placeholder="Detalhe o motivo (obrigatório para “Outro motivo”)"></textarea></div>
          <div id="impact-prev"></div>`,
        submitLabel: 'Reagendar',
        onSubmit: d => api(`/tasks/${t.id}/reschedule`, { method: 'POST', body: d }),
      });
      if (r) { toast('Prazo reagendado.'); refresh(await api(`/tasks/${t.id}`).catch(() => r)); }
    },
    correctdates: async () => {
      const startLocked = t.can.start_from_subtasks, dueLocked = t.can.due_from_items || t.can.due_from_subtasks;
      const r = await sheet({
        title: 'Corrigir datas',
        body: html`<div class="notice">${icon('info')}<span>Para corrigir erros: não conta como reagendamento, não pede justificativa e não altera as tarefas vinculadas. A correção fica registrada no histórico.</span></div>
          ${startLocked ? '' : html`<div class="field"><label for="cd-start">Início previsto</label><input id="cd-start" name="start_date" type="date" value="${t.start_date || ''}"></div>`}
          ${dueLocked ? html`<p class="muted small">O término acompanha ${t.can.due_from_items ? 'os prazos dos itens' : 'as subtarefas'}.</p>` : html`<div class="field"><label for="cd-due">Prazo</label><input id="cd-due" name="due_date" type="date" value="${t.due_date || ''}"></div>`}
          <div class="field"><label for="cd-note">Observação</label><textarea id="cd-note" name="note" rows="2" maxlength="1000" placeholder="Opcional: o que estava errado"></textarea></div>`,
        submitLabel: 'Corrigir datas',
        onSubmit: d => api(`/tasks/${t.id}/correct-dates`, { method: 'POST', body: d }),
      });
      if (r) { toast('Datas corrigidas.'); refresh(r); }
    },
    desc: async () => {
      const r = await textSheet('exec_description', 'Descrição da execução', 'O que foi executado', t.exec_description, 'Descreva o serviço realizado, materiais e conferências feitas.');
      if (r) { toast('Descrição registrada.'); refresh(r); }
    },
    notes: async () => {
      const r = await textSheet('exec_notes', 'Observação da execução', 'Observação', t.exec_notes, 'Pendências, interferências ou informações para o conferente.');
      if (r) { toast('Observação registrada.'); refresh(r); }
    },
    photos: () => upload('execucao'),
    refs: () => upload('referencia'),
    start: () => run(() => api(`/tasks/${t.id}/actions/start`, { method: 'POST' }), 'Execução iniciada.'),
    submit: async () => {
      const nOpts = await loadNotifyOptions(t.id);
      bindNotifyField();
      const r = await sheet({
        title: 'Enviar para conferência',
        body: html`<p class="muted" style="margin:0 0 10px">A tarefa ficará bloqueada para edição até a conferência.</p>${dueNote}${needStart ? startField() : ''}${doneDateField(t)}${notifyField(nOpts)}`,
        submitLabel: 'Enviar',
        onSubmit: (d, f) => api(`/tasks/${t.id}/actions/submit`, { method: 'POST', body: withNotify(d, f) }),
      });
      if (r) { toast(r.done_date_status === 'pendente' ? 'Enviada para conferência. A data informada aguarda autorização.' : 'Enviada para conferência.'); refresh(r); }
    },
    approve: async () => {
      const nOpts = await loadNotifyOptions(t.id);
      bindNotifyField();
      // "Negar — usar outra data" mostra o campo da data (e o torna obrigatório)
      setTimeout(() => document.querySelectorAll('[name=date_decision]').forEach(x => x.addEventListener('change', () => {
        const box = document.querySelector('[data-other-date]');
        const other = document.querySelector('[name=date_decision]:checked')?.value === 'outra';
        box.hidden = !other;
        box.querySelector('input').required = other;
      })), 0);
      const r = await sheet({
        title: 'Aprovar e concluir',
        body: html`${t.done_date_status === 'pendente' && t.claimed_done_date ? (() => {
            const reg = t.delivered_date;
            return html`<fieldset class="fieldset form date-decision"><legend>Data de conclusão informada</legend>
              <p class="muted" style="margin:0">${respNames(t) || 'O responsável'} informou que terminou em <b>${fmtDate(t.claimed_done_date)}</b>, mas registrou em <b>${fmtDate(reg)}</b>.
                ${t.due_date ? html`Prazo: <b>${fmtDate(t.due_date)}</b>.` : ''}</p>
              <label class="switch"><input type="radio" name="date_decision" value="autorizar" required><span>Autorizar ${fmtDate(t.claimed_done_date)}${t.due_date ? (t.claimed_done_date <= t.due_date ? ' — fica no prazo' : ' — continua atrasada') : ''} · registra o atraso de preenchimento</span></label>
              <label class="switch"><input type="radio" name="date_decision" value="registro"><span>Negar — usar a data do registro (${fmtDate(reg)})</span></label>
              <label class="switch"><input type="radio" name="date_decision" value="outra"><span>Negar — usar outra data</span></label>
              <div class="field" data-other-date hidden><label for="dd2">Outra data de conclusão</label><input type="date" id="dd2" name="decided_date" max="${reg}" ${t.start_date ? html`min="${t.start_date}"` : ''}></div>
            </fieldset>`;
          })() : ''}${dueNote}${needStart ? startField() : ''}<div class="field"><label for="c">Comentário (opcional)</label><textarea id="c" name="comment" rows="3" maxlength="1000"></textarea></div>${notifyField(nOpts)}`,
        submitLabel: 'Aprovar',
        onSubmit: (d, f) => api(`/tasks/${t.id}/actions/approve`, { method: 'POST', body: withNotify(d, f) }),
      });
      if (r) { toast('Tarefa concluída.'); refresh(r); }
    },
    return: async () => {
      const r = await sheet({
        title: 'Devolver para ajustes',
        body: html`<div class="field"><label class="req" for="c">Motivo da devolução</label><textarea id="c" name="comment" rows="4" maxlength="1000" required></textarea>
          <span class="hint">O responsável verá este motivo no bloco de execução.</span></div>`,
        submitLabel: 'Devolver', danger: true,
        onSubmit: d => api(`/tasks/${t.id}/actions/return`, { method: 'POST', body: d }),
      });
      if (r) { toast('Tarefa devolvida ao responsável.', 'warn'); refresh(r); }
    },
    conclude: async () => {
      const nOpts = await loadNotifyOptions(t.id);
      bindNotifyField();
      const r = await sheet({
        title: 'Concluir diretamente',
        body: html`<p class="muted">Use quando a conferência já foi feita pessoalmente. A ação fica registrada no histórico.</p>
          ${dueNote}${needStart ? startField() : ''}${!t.delivered_at ? doneDateField(t, { superior: true }) : ''}<div class="field"><label for="c">Comentário</label><textarea id="c" name="comment" rows="3" maxlength="1000"></textarea></div>${notifyField(nOpts)}`,
        submitLabel: 'Concluir',
        onSubmit: (d, f) => api(`/tasks/${t.id}/actions/conclude`, { method: 'POST', body: withNotify(d, f) }),
      });
      if (r) { toast('Tarefa concluída.'); refresh(r); }
    },
    cancel: async () => {
      const subs = t.subtasks.filter(s => !s.cancelled_at && s.status !== 'concluida').length;
      const r = await sheet({
        title: 'Cancelar tarefa',
        body: html`<p class="muted" style="margin:0">A tarefa sai das listas, indicadores, relatórios e da lista de campo, mas continua consultável pelo filtro <b>Canceladas</b> e pode ser reativada.</p>
          ${subs ? html`<div class="notice notice-proto">${icon('alert')}<span>${subs} subtarefa(s) não concluída(s) também serão canceladas.</span></div>` : ''}
          <div class="field"><label class="req" for="cr">Motivo do cancelamento</label><textarea id="cr" name="reason" rows="3" maxlength="1000" required placeholder="Ex.: serviço retirado do escopo pelo cliente"></textarea></div>`,
        submitLabel: 'Cancelar tarefa', danger: true,
        onSubmit: d => api(`/tasks/${t.id}/cancel`, { method: 'POST', body: d }),
      });
      if (r) { toast('Tarefa cancelada.', 'warn'); refresh(r); }
    },
    reactivate: async () => {
      const r = await sheet({
        title: 'Reativar tarefa',
        body: html`<p class="muted" style="margin:0">A tarefa volta ao status anterior ao cancelamento e às listas e indicadores.</p>
          <div class="field"><label for="rn2">Observação (opcional)</label><textarea id="rn2" name="note" rows="2" maxlength="1000"></textarea></div>`,
        submitLabel: 'Reativar',
        onSubmit: d => api(`/tasks/${t.id}/reactivate`, { method: 'POST', body: d }),
      });
      if (r) { toast('Tarefa reativada.'); refresh(r); }
    },
    delete: async () => {
      const r = await sheet({
        title: 'Excluir definitivamente',
        body: html`<div class="notice notice-proto">${icon('alert')}<span><b>Esta ação não pode ser desfeita.</b> A tarefa ${t.code}, o histórico dela e as imagens de referência serão apagados.
          A exclusão fica registrada na Auditoria. Para tarefas que só deixaram de ser necessárias, prefira <b>Cancelar</b>.</span></div>
          <div class="field"><label class="req" for="dr">Motivo da exclusão</label><textarea id="dr" name="reason" rows="3" maxlength="1000" required placeholder="Ex.: cadastrada em duplicidade"></textarea></div>
          <label class="switch"><input type="checkbox" name="confirm" required>Entendo que a exclusão é definitiva</label>`,
        submitLabel: 'Excluir definitivamente', danger: true,
        onSubmit: d => {
          if (!d.confirm) throw new Error('Marque a confirmação para excluir.');
          return api(`/tasks/${t.id}`, { method: 'DELETE', body: { reason: d.reason } });
        },
      });
      if (r) {
        toast(`Tarefa ${t.code} excluída.`, 'warn');
        ctx.navigate(r.parent_id ? `/tarefas/${r.parent_id}` : `/projetos/${r.project_id}`);
      }
    },
    reopen: async () => {
      const r = await sheet({
        title: 'Reabrir tarefa',
        body: html`<div class="field"><label class="req" for="c">Motivo da reabertura</label><textarea id="c" name="comment" rows="3" maxlength="1000" required></textarea></div>`,
        submitLabel: 'Reabrir', danger: true,
        onSubmit: d => api(`/tasks/${t.id}/actions/reopen`, { method: 'POST', body: d }),
      });
      if (r) { toast('Tarefa reaberta.', 'warn'); refresh(r); }
    },
  };

  if (t.checklist) bindChecklist(root, t, ctx, refresh);
  // Dependências (da tarefa e dos itens do check-list): não liga com as próprias subtarefas, a tarefa principal ou os próprios itens
  const exclude = new Set([`t:${t.id}`, ...(t.subtasks || []).map(s => `t:${s.id}`), ...(t.parent_id ? [`t:${t.parent_id}`] : [])]);
  // A tarefa não liga com os próprios itens (itens entre si podem: a chave do próprio item é excluída na janela)
  const ownItems = (t.checklist?.items || []).map(i => `i:${i.id}`);
  root.querySelectorAll('[data-dep-add][data-dep-self^="t:"]').forEach(b => (b.dataset.depExclude = ownItems.join(',')));
  bindDeps(root, { projectId: t.project_id, exclude, onChange: async () => refresh(await api(`/tasks/${t.id}`)) });
  // Menu de ações da tarefa: fecha ao escolher, ao clicar fora ou com Esc
  const actMenu = root.querySelector('.act-menu');
  if (actMenu) {
    actMenu.querySelectorAll('.act-item').forEach(i => i.addEventListener('click', () => { actMenu.open = false; }));
    const outside = e => { if (!actMenu.contains(e.target)) actMenu.open = false; };
    document.addEventListener('click', outside);
    actMenu.addEventListener('keydown', e => { if (e.key === 'Escape') { actMenu.open = false; actMenu.querySelector('summary').focus(); } });
  }
  // Anterior/Próxima não empilha telas no "Voltar"
  root.querySelectorAll('[data-tnav]').forEach(a => a.addEventListener('click', () => replaceNextRoute()));
  root.querySelectorAll('[data-act]').forEach(b => b.addEventListener('click', e => {
    e.preventDefault();
    actions[b.dataset.act]?.();
  }));
  // Botões nativos de câmera: a foto chega pelo evento change do próprio input
  root.querySelectorAll('input[data-upload]').forEach(inp => inp.addEventListener('change', () => {
    const files = [...(inp.files || [])];
    inp.value = '';
    if (files.length) uploadFiles(inp.dataset.upload, files);
  }));
  root.querySelectorAll('.thumb[data-src]').forEach(f => f.addEventListener('click', e => {
    if (e.target.closest('[data-rm]')) return;
    lightbox(f.dataset.src, f.dataset.caption, galleryFrom(f.closest('.thumbs') || root, '.thumb[data-src]'));
  }));
  root.querySelectorAll('[data-rm]').forEach(b => b.addEventListener('click', async e => {
    e.stopPropagation();
    if (!(await confirmSheet('Remover anexo', 'A remoção ficará registrada no histórico.', 'Remover', true))) return;
    run(() => api(`/tasks/${t.id}/files/${b.dataset.rm}`, { method: 'DELETE' }), 'Anexo removido.');
  }));
}
