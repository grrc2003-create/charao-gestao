import { html, api, icon, PRIORITY, PROOF } from '../core.js';
import { toast, readAttachments, pickAttachments, batchBySize } from '../ui.js';
import { pageHead, projectOptions } from './shared.js';
import { recurrenceFieldset, bindRecurrence } from './recurrence-fields.js';
import { renderDraft, itemForm, bindItemForm, PHOTO_RULE, projectSpecialties, teamTotal, brl } from './checklist-ui.js';
import { renderImpactPreview } from './deps-ui.js';
import { dayOffWarn } from '../dayoff.js';
import { coPicker } from './responsibles-ui.js';
import { watchField, bindWatchField, readWatchField } from './notify-ui.js';

const PROOF_HELP = {
  nenhuma: 'Envio para conferência sem anexos obrigatórios',
  foto: 'Exige ao menos uma foto da execução',
  descricao: 'Exige texto descrevendo a execução',
  foto_descricao: 'Exige foto e descrição',
};

export async function view({ params, query, state, navigate }) {
  const editing = !!params.id;
  const t = editing ? await api(`/tasks/${params.id}`) : null;
  if (editing && !t.can.edit) throw new Error('Você não pode editar esta tarefa.');
  // Subtarefa: herda o projeto da tarefa principal
  const parent = !editing && query.get('pai') ? await api(`/tasks/${query.get('pai')}`) : editing && t.parent_id ? { id: t.parent_id, code: t.parent_code, title: t.parent_title } : null;
  if (parent && !editing && !parent.can.add_subtask) throw new Error('Você não pode criar subtarefas nesta tarefa.');
  const projects = state.meta.projects.filter(p => !['concluido', 'cancelado'].includes(p.status) || (t && p.id === t.project_id));
  const projectId = String(t?.project_id || parent?.project_id || query.get('projeto') || (projects.length === 1 ? projects[0].id : ''));
  const v = t || (parent
    ? { priority: parent.priority, proof_type: parent.proof_type, assignee_id: parent.assignee_id, due_date: '', start_date: '', stage_id: parent.stage_id }
    : { priority: 'media', proof_type: 'foto', assignee_id: null });
  const pending = []; // imagens/PDFs de referência escolhidos antes de salvar
  // Tipo: tarefa comum ou check-list (escolhido só na criação; subtarefa é sempre tarefa comum)
  const canChooseType = !editing && !parent;
  const isChecklist = editing ? t.task_type === 'checklist' : query.get('tipo') === 'checklist';
  const photoRule = (t && t.photo_rule) || 'obrigatoria';
  const opt = (val, label, cur) => html`<option value="${val}" ${String(cur ?? '') === String(val) ? 'selected' : ''}>${label}</option>`;

  return {
    title: editing ? `Editar ${t.code}` : parent ? `Nova subtarefa · ${parent.code}` : 'Nova tarefa',
    html: html`
      ${pageHead({
        back: { href: editing ? `#/tarefas/${t.id}` : parent ? `#/tarefas/${parent.id}` : projectId ? `#/projetos/${projectId}` : '#/tarefas', label: editing ? t.code : parent ? parent.code : 'Voltar' },
        eyebrow: editing ? t.code : parent ? `Código gerado ao salvar (${parent.code}-00)` : 'Código gerado ao salvar (PRJ-000-00000)',
        title: editing ? 'Editar solicitação' : parent ? 'Nova subtarefa' : 'Nova tarefa',
      })}
      ${parent ? html`<div class="notice" style="max-width:860px;margin-bottom:14px">${icon('tasks')}<span>Subtarefa de <b>${parent.code}</b> · ${parent.title}. Ela tem responsável, prazo, comprovação, fotos, conferência e histórico próprios.${!editing && parent.due_date ? ` Prazo da tarefa principal: ${parent.due_date.split('-').reverse().join('/')}.` : ''}</span></div>` : ''}
      <form class="card card-pad form" id="task-form" novalidate style="max-width:860px">
        ${canChooseType ? html`<fieldset class="fieldset form"><legend>Tipo</legend>
          <div class="segmented">
            <label><input type="radio" name="task_type" value="tarefa" ${!isChecklist ? 'checked' : ''}>${icon('tasks')} Tarefa<small>Execução com comprovação (foto/descrição) e conferência</small></label>
            <label><input type="radio" name="task_type" value="checklist" ${isChecklist ? 'checked' : ''}>${icon('checklist')} Check-list<small>Lista de itens Conforme / Não conforme / N/A, preenchida numa tela só</small></label>
          </div></fieldset>` : ''}
        <fieldset class="fieldset form"><legend>Solicitação</legend>
          <div class="field"><label class="req" for="project_id">Projeto</label>
            <select id="project_id" name="project_id" required ${editing || parent ? 'disabled' : ''}>${opt('', 'Selecione o projeto ou área interna', projectId)}${projectOptions(projects, projectId, opt)}</select>
            ${editing ? html`<span class="hint">O projeto não pode ser alterado após a criação (o código da tarefa depende dele).</span>` : ''}</div>
          <div class="field"><label for="stage_id">Classificação (Grupo/Local/Etapa)</label>
            <select id="stage_id" name="stage_id"><option value="">Geral</option></select>
            <span class="hint">Opcional. Sem classificação, a tarefa fica em <b>Geral</b>. As opções são cadastradas no projeto.</span></div>
          <div class="field"><label class="req" for="title">Título</label><input id="title" name="title" type="text" maxlength="160" required value="${v.title || ''}" placeholder="Ex.: Conferir armação das vigas do 4º pavimento"></div>
          <div class="field"><label class="${isChecklist ? '' : 'req'}" for="description" id="desc-label">${isChecklist ? 'Descrição (opcional)' : 'Descrição detalhada'}</label>
            <textarea id="description" name="description" rows="5" maxlength="5000" required placeholder="O que deve ser feito, onde, critérios de aceite e referências de projeto.">${v.description || ''}</textarea></div>
          <div class="field"><label for="field_summary">Resumo para lista de campo</label>
            <input id="field_summary" name="field_summary" type="text" maxlength="180" value="${v.field_summary || ''}" placeholder="Frase curta e objetiva (até 180 caracteres)">
            <span class="hint">Aparece na lista de campo impressa. Se vazio, usamos o início da descrição.</span></div>
          <div class="field"><label for="notes">Observações</label><textarea id="notes" name="notes" rows="2" maxlength="2000" placeholder="Informação importante para quem vai executar">${v.notes || ''}</textarea></div>
        </fieldset>

        <fieldset class="fieldset form"><legend>Responsável e prazo</legend>
          <div class="form-row">
            <div class="field"><label for="assignee_id">Responsável</label>
              <select id="assignee_id" name="assignee_id"><option value="">Selecione o projeto primeiro</option></select>
              <span class="hint cl-only" ${isChecklist ? '' : 'hidden'}><b>Responsável global</b>: acompanha todos os itens, responde os que não têm responsável próprio e envia o check-list para conferência.</span>
              <span class="hint" id="assignee-hint">Aparecem os usuários e terceirizados da equipe do projeto. Não encontrou alguém? Inclua a pessoa na equipe (Projetos → Editar) ou libere o projeto em Usuários.</span></div>
          </div>
          <div id="co-box"></div>
          <div class="form-row form-row-3 dates-row">
            <div class="field" id="start-row"><label for="start_date">Início previsto</label><input id="start_date" name="start_date" type="date" value="${v.start_date || ''}" ${editing && t.can?.start_from_subtasks ? 'readonly' : ''}>
              <span class="hint">Opcional. Usado no cronograma (Gantt).</span></div>
            <div class="field quick-due" id="quick-due" ${editing && (t.can?.due_from_items || t.can?.due_from_subtasks) ? 'hidden' : ''}><label for="qd-days">Duração</label>
              <div class="qd-line"><input id="qd-days" type="number" min="1" max="2000" step="1" inputmode="numeric" placeholder="nº de dias" aria-label="Quantidade de dias">
                <select id="qd-mode" aria-label="Tipo de dia"><option value="uteis">dias úteis</option><option value="corridos">dias corridos</option></select></div>
              <div class="chips qd-chips">${[1, 2, 3, 5, 10, 15, 20, 30].map(n => html`<button type="button" class="chip" data-qd="${n}">${n}</button>`)}</div>
              <span class="hint" id="qd-info">Preencha o início e a quantidade de dias: o prazo é calculado (o dia de início conta como 1º dia).</span></div>
            <div class="field"><label for="due_date" id="due-label">Prazo</label><input id="due_date" name="due_date" type="date" value="${v.due_date || ''}" ${editing && (t.can?.due_from_items || t.can?.due_from_subtasks) ? 'readonly' : ''}>
              ${editing && t.can?.due_from_subtasks ? html`<span class="hint">Início e término acompanham as subtarefas (a que começa mais cedo e a que termina mais tarde) — ajuste as subtarefas para mudar.</span>` : ''}
              <span class="hint cl-only" id="due-hint" ${isChecklist ? '' : 'hidden'}>No check-list, o prazo acompanha o <b>maior prazo dos itens</b>${editing && t.can?.due_from_items ? ' — altere o prazo dos itens para mudar.' : ' (se algum item tiver data de término).'}</span></div>
          </div>
          ${editing ? html`<div class="dep-dates" id="dep-dates" hidden></div>` : ''}
          ${!editing && parent && (parent.start_date || parent.due_date) ? html`<div class="parent-dates">
            <button type="button" class="btn btn-ghost btn-sm" id="copy-parent-dates">${icon('calendar')}Copiar datas da tarefa principal</button>
            <span class="hint">${parent.code}: início ${parent.start_date ? parent.start_date.split('-').reverse().join('/') : '—'} → término ${parent.due_date ? parent.due_date.split('-').reverse().join('/') : '—'}.
              Deixando em branco, as datas podem ser definidas depois pelas dependências (predecessora e sucessora).</span></div>` : ''}
          ${editing && t.due_date ? html`<div class="notice notice-proto" id="resched-fields" hidden>
            <div style="display:grid;gap:10px;width:100%">
              <span>${icon('reschedule')} <b>Reagendamento</b> — o prazo atual é ${t.due_date.split('-').reverse().join('/')}${t.reschedule_count ? ` (já reagendada ${t.reschedule_count}x)` : ''}. Informe a justificativa.</span>
              <div class="field"><label class="req" for="reschedule_reason_id">Justificativa</label>
                <select id="reschedule_reason_id" name="reschedule_reason_id"><option value="">Selecione a justificativa</option></select>
                <span class="resched-client" id="resched-client" hidden>Adiada pelo cliente: não pesa nos indicadores da pessoa e entra no indicador <b>Desvio pelo cliente</b>. Descreva na observação o que ele pediu.</span></div>
              <div class="field"><label for="reschedule_note">Observação do reagendamento</label>
                <textarea id="reschedule_note" name="reschedule_note" rows="2" maxlength="1000" placeholder="Obrigatória para “Outro motivo”"></textarea></div>
            </div></div>` : ''}
          <div class="field"><span class="label">Prioridade</span>
            <div class="segmented seg-4">${Object.entries(PRIORITY).map(([k, l]) => html`<label><input type="radio" name="priority" value="${k}" ${v.priority === k ? 'checked' : ''}><span class="prio prio-${k}">${l}</span></label>`)}</div></div>
        </fieldset>

        <fieldset class="fieldset form cl-only" id="cl-fs" ${isChecklist ? '' : 'hidden'}><legend>Itens do check-list</legend>
          <div class="field"><span class="label">Fotos dos itens</span>
            <div class="segmented">
              <label><input type="radio" name="photo_rule" value="obrigatoria" ${photoRule === 'obrigatoria' ? 'checked' : ''}>${icon('camera')} Obrigatória em todos<small>Para marcar Conforme ou Não conforme é preciso tirar foto (N/A não exige)</small></label>
              <label><input type="radio" name="photo_rule" value="livre" ${photoRule === 'livre' ? 'checked' : ''}>${icon('image')} Livre escolha<small>Cada item pode ter foto, mas não é obrigatório</small></label>
            </div></div>
          ${!editing ? html`<div class="cl-add-panel" id="cl-new-form">
            <div class="cl-add-head"><b>${icon('plus')} Novo item</b></div>
            ${itemForm()}</div>
          <div class="cl-draft-head"><b id="cl-count">0 itens</b><button type="button" class="btn btn-ghost btn-sm" id="cl-clear" hidden>${icon('x')}Limpar lista</button></div>
          <div class="cl-draft" id="cl-draft"></div>` : html`<span class="hint">Os itens são incluídos, atribuídos e excluídos na própria tela do check-list.</span>`}
        </fieldset>

        <fieldset class="fieldset form task-only" id="proof-fs" ${isChecklist ? 'hidden' : ''}><legend>Comprovação exigida</legend>
          <div class="segmented seg-4">${Object.entries(PROOF).map(([k, p]) => html`<label><input type="radio" name="proof_type" value="${k}" ${v.proof_type === k ? 'checked' : ''}>
            <span class="seg-ic" aria-hidden="true">${p.icon}</span>${k === 'nenhuma' ? 'Nenhuma' : p.label}<small>${PROOF_HELP[k]}</small></label>`)}</div>
        </fieldset>

        ${!editing && !parent ? html`<div class="task-only" ${isChecklist ? 'hidden' : ''}>${recurrenceFieldset()}</div>` : ''}

        ${!editing ? html`<fieldset class="fieldset form task-only" ${isChecklist ? 'hidden' : ''}><legend>Referências (imagens ou PDF)</legend>
          <div class="thumbs" id="ref-thumbs"><button type="button" class="add-thumb" id="add-ref">${icon('image')}Foto, imagem ou PDF</button></div>
          <span class="hint">Fotos do local, croquis, trechos de projeto ou PDFs (até 8 MB cada). Fotos são reduzidas automaticamente para envio.</span>
        </fieldset>` : ''}

        ${!editing ? watchField((state.meta.users || []).filter(u => u.active && u.login_enabled !== 0).map(u => ({ id: u.id, name: u.name, job_title: u.job_title, involved: false, self: u.id === state.user.id }))) : ''}

        <div class="form-error" hidden></div>
        <div class="form-actions">
          <a class="btn btn-ghost" href="${editing ? `#/tarefas/${t.id}` : parent ? `#/tarefas/${parent.id}` : '#/tarefas'}">Cancelar</a>
          <button class="btn btn-primary" type="submit">${icon('check')}<span id="submit-label">${editing ? 'Salvar alterações' : isChecklist ? 'Criar check-list' : 'Criar tarefa'}</span></button>
        </div>
      </form>`,
    mount(root) {
      const f = root.querySelector('#task-form');
      bindWatchField(root);
      const err = f.querySelector('.form-error');
      // Tarefa recorrente: o prazo passa a ser o da 1ª ocorrência; início previsto vem da duração
      const rec = root.querySelector('#rec-fs') ? bindRecurrence(root, f, {
        onToggle: on => {
          root.querySelector('#due-label').textContent = on ? 'Prazo da 1ª ocorrência' : 'Prazo';
          root.querySelector('#due-label').classList.toggle('req', on);
          root.querySelector('#start-row').hidden = on;
          root.querySelector('#quick-due').hidden = on;
          root.querySelector('#submit-label').textContent = on ? 'Criar tarefa recorrente' : 'Criar tarefa';
        },
      }) : null;
      // Reagendamento: alterar um prazo já definido exige justificativa
      const reschedBox = root.querySelector('#resched-fields');
      if (reschedBox) {
        api('/settings/reasons').then(list => {
          f.reschedule_reason_id.insertAdjacentHTML('beforeend', html`${list.map(x => html`<option value="${x.id}">${x.name}</option>`)}`.toString());
          f.reschedule_reason_id.addEventListener('change', () => {
            root.querySelector('#resched-client').hidden = !list.find(x => x.id === Number(f.reschedule_reason_id.value))?.by_client;
          });
        }).catch(e => toast(e.message, 'err'));
        const sync = () => {
          reschedBox.hidden = f.due_date.value === t.due_date;
          // Prévia das sucessoras empurradas (dependências)
          let box = reschedBox.querySelector('#impact-prev');
          if (!box) { box = document.createElement('div'); box.id = 'impact-prev'; reschedBox.querySelector('div')?.appendChild(box); }
          if (f.due_date.value && f.due_date.value !== t.due_date) renderImpactPreview(box, t.id, f.due_date.value); else box.innerHTML = '';
        };
        f.due_date.addEventListener('input', sync);
        f.due_date.addEventListener('change', sync);
      }
      // ---------- Prazo rápido: início + nº de dias (úteis pelo calendário da obra, ou corridos) → prazo ----------
      const qdDays = root.querySelector('#qd-days');
      const qdMode = root.querySelector('#qd-mode');
      const qdInfo = root.querySelector('#qd-info');
      const setDue = val => { f.due_date.value = val; f.due_date.dispatchEvent(new Event('input')); f.due_date.dispatchEvent(new Event('change')); };
      const fmtBR = d => d.split('-').reverse().join('/');
      // Férias aprovadas do responsável no período: esses dias não contam como úteis
      const vacNote = r => (r.vacations?.length ? html`<span class="qd-vac"> · responsável de férias ${r.vacations.map(v => `${fmtBR(v.start_date).slice(0, 5)}–${fmtBR(v.end_date).slice(0, 5)}`).join(', ')} (dias não contados)</span>` : '');
      let qdTimer = null;
      const showSpan = async () => {
        // Início + prazo já preenchidos: mostra a duração em dias úteis e corridos
        const pid = f.project_id.value;
        if (!pid || !f.start_date.value || !f.due_date.value || f.due_date.value < f.start_date.value) return;
        try {
          const r = await api(`/projects/${pid}/plan-dates`, { query: { start: f.start_date.value, due: f.due_date.value, user: f.assignee_id?.value || '' } });
          qdInfo.innerHTML = html`${fmtBR(r.start)} → ${fmtBR(r.due)} · <b>${r.work_days} dia(s) útil(eis)</b> (${r.calendar_days} corridos)${vacNote(r)}`.toString();
        } catch { /* só informativo */ }
      };
      const calc = async () => {
        const pid = f.project_id.value;
        const n = Number(qdDays.value);
        if (!n) return showSpan();
        if (!f.start_date.value) { qdInfo.textContent = 'Preencha primeiro o início.'; return f.start_date.focus(); }
        if (!pid) { qdInfo.textContent = 'Escolha o projeto (o calendário de dias úteis é o da obra).'; return; }
        if (f.due_date.readOnly) return;
        try {
          const r = await api(`/projects/${pid}/plan-dates`, { query: { start: f.start_date.value, days: n, mode: qdMode.value, user: f.assignee_id?.value || '' } });
          setDue(r.due);
          qdInfo.innerHTML = html`Prazo: <b>${fmtBR(r.due)}</b> · ${r.work_days} dia(s) útil(eis) (${r.calendar_days} corridos)${!r.start_working ? ' · atenção: o início cai em dia não útil' : ''}${vacNote(r)}`.toString();
        } catch (e) { qdInfo.textContent = e.message; }
      };
      qdDays?.addEventListener('input', () => { clearTimeout(qdTimer); qdTimer = setTimeout(calc, 300); });
      qdMode?.addEventListener('change', calc);
      root.querySelectorAll('[data-qd]').forEach(b => b.addEventListener('click', () => { qdDays.value = b.dataset.qd; calc(); }));
      f.start_date.addEventListener('change', () => (qdDays?.value ? calc() : showSpan()));
      f.assignee_id?.addEventListener('change', () => (qdDays?.value ? calc() : showSpan()));
      f.due_date.addEventListener('change', () => { if (document.activeElement === f.due_date) { if (qdDays) qdDays.value = ''; } showSpan(); });
      showSpan();
      // Prazo em dia em que o responsável não trabalha: aviso (a data pode ser mantida)
      const dueWarn = document.createElement('div');
      dueWarn.className = 'day-off-warn';
      dueWarn.setAttribute('role', 'status');
      dueWarn.hidden = true;
      f.due_date.closest('.field')?.appendChild(dueWarn);
      const checkDue = () => {
        const sel = f.assignee_id;
        const opt = sel?.selectedOptions?.[0];
        dayOffWarn(dueWarn, { projectId: f.project_id.value, date: f.due_date.value, userId: sel?.value || '', name: opt && sel.value ? opt.textContent.split('·')[0].trim() : '' });
      };
      ['change', 'input'].forEach(ev => f.due_date.addEventListener(ev, checkDue));
      f.assignee_id?.addEventListener('change', checkDue);
      f.project_id?.addEventListener('change', checkDue);
      checkDue();
      // ---------- Datas pelas dependências (predecessora / sucessora) ----------
      const depBox = root.querySelector('#dep-dates');
      if (depBox) {
        api(`/tasks/${t.id}/dep-dates`).then(d => {
          const predOk = d.has_pred && !t.can?.start_from_subtasks;
          if (!predOk && !(d.has_succ && !t.can?.due_from_subtasks && !t.can?.due_from_items)) return;
          depBox.hidden = false;
          depBox.innerHTML = html`<span class="sub-label">Datas pelas dependências</span>
            <div class="dep-dates-btns">
              ${predOk ? (d.from_pred ? html`<button type="button" class="btn btn-ghost btn-sm" data-pull="start">${icon('calendar')}Puxar início da predecessora · ${fmtBR(d.from_pred.start)}</button>
                <span class="hint">${d.from_pred.code} termina em ${fmtBR(d.from_pred.finish)}${d.from_pred.lag ? ` + ${d.from_pred.lag} dia(s) de folga` : ''} → início no dia útil seguinte.</span>`
                : html`<span class="hint">A predecessora ainda não tem término.</span>`) : ''}
              ${d.has_succ && !t.can?.due_from_subtasks && !t.can?.due_from_items ? (d.from_succ ? html`<button type="button" class="btn btn-ghost btn-sm" data-pull="due">${icon('calendar')}Puxar término pela sucessora · ${fmtBR(d.from_succ.due)}</button>
                <span class="hint">${d.from_succ.code} começa em ${fmtBR(d.from_succ.start)}${d.from_succ.lag ? ` (folga ${d.from_succ.lag} dia(s))` : ''} → término no dia útil anterior.</span>`
                : html`<span class="hint">A sucessora ainda não tem início.</span>`) : ''}
            </div>`.toString();
          depBox.querySelector('[data-pull=start]')?.addEventListener('click', () => {
            f.start_date.value = d.from_pred.start;
            f.start_date.dispatchEvent(new Event('change'));
            toast(`Início puxado da predecessora: ${fmtBR(d.from_pred.start)}.${qdDays?.value ? ' Prazo recalculado pela duração.' : ''}`);
          });
          depBox.querySelector('[data-pull=due]')?.addEventListener('click', () => {
            if (f.due_date.readOnly) return toast('No check-list, o prazo vem dos itens.', 'warn');
            setDue(d.from_succ.due);
            if (qdDays) qdDays.value = '';
            showSpan();
            toast(`Término puxado pela sucessora: ${fmtBR(d.from_succ.due)}.`);
          });
        }).catch(() => {});
      }
      // Subtarefa: copiar início e término da tarefa principal (opcional)
      root.querySelector('#copy-parent-dates')?.addEventListener('click', () => {
        if (parent.start_date) f.start_date.value = parent.start_date;
        if (parent.due_date) f.due_date.value = parent.due_date;
        toast('Datas da tarefa principal copiadas.');
      });
      const assigneeSel = f.querySelector('#assignee_id');
      // Outros responsáveis: some da lista quem for escolhido como principal
      const co = coPicker(root.querySelector('#co-box'), { selected: (editing && t.co_assignees) || [] });
      const syncCo = () => co.setPrincipal(assigneeSel.value || (editing ? 0 : state.user.id));
      assigneeSel.addEventListener('change', syncCo);
      // ---------- Check-list: tipo, itens e cadastro rápido ----------
      let team = [];
      const items = [];
      const typeIs = () => (f.querySelector('[name=task_type]:checked')?.value || (isChecklist ? 'checklist' : 'tarefa')) === 'checklist';
      const globalName = () => team.find(u => String(u.id) === assigneeSel.value)?.name || '';
      const draft = root.querySelector('#cl-draft');
      const drawItems = () => {
        if (!draft) return;
        // Prazo do check-list = maior prazo dos itens do rascunho
        const maxDue = items.map(i => i.due_date).filter(Boolean).sort().at(-1);
        if (maxDue) f.due_date.value = maxDue;
        f.due_date.readOnly = !!maxDue;
        draft.innerHTML = renderDraft(items, team, globalName()).toString();
        const clTotal = items.reduce((n, i) => n + teamTotal(i.team), 0);
        root.querySelector('#cl-count').textContent = `${items.length} ${items.length === 1 ? 'item' : 'itens'}${clTotal ? ` · total ${brl(clTotal)}` : ''}`;
        root.querySelector('#cl-clear').hidden = !items.length;
      };
      const syncType = () => {
        const cl = typeIs();
        root.querySelectorAll('.cl-only').forEach(e => (e.hidden = !cl));
        root.querySelectorAll('.task-only').forEach(e => (e.hidden = cl));
        const rec = root.querySelector('#rec-on');
        if (cl && rec?.checked) rec.click();
        root.querySelector('#desc-label').textContent = cl ? 'Descrição (opcional)' : 'Descrição detalhada';
        root.querySelector('#desc-label').classList.toggle('req', !cl);
        root.querySelector('#submit-label').textContent = editing ? 'Salvar alterações' : cl ? 'Criar check-list' : 'Criar tarefa';
        f.title.placeholder = cl ? 'Ex.: Check-list final de obra — Bloco A' : 'Ex.: Conferir armação das vigas do 4º pavimento';
      };
      f.querySelectorAll('[name=task_type]').forEach(r => r.addEventListener('change', syncType));
      // Novo item passo a passo (grupo, foto, descrição, responsável, início, término, observação)
      const itemEl = root.querySelector('#cl-new-form [data-cl-form]');
      const ruleRequired = () => f.querySelector('[name=photo_rule]:checked')?.value === 'obrigatoria';
      // Grupos do passo a passo: classificações cadastradas no projeto escolhido
      const projectGroups = () => (state.meta.projects.find(p => String(p.id) === String(f.project_id.value))?.stages || []).map(st => st.name);
      let wizard = null;
      const syncTeam = () => wizard?.refresh();
      if (draft) {
        wizard = bindItemForm(itemEl, {
          users: () => team, keep: {}, photoRequired: ruleRequired, quickList: () => !ruleRequired(), projectId: () => Number(f.project_id.value) || null,
          groups: () => [...new Set([...projectGroups(), ...items.map(i => i.group).filter(Boolean)])], globalName,
          specialties: () => projectSpecialties(state.meta, f.project_id.value).list,
          specialtiesOwn: () => projectSpecialties(state.meta, f.project_id.value).own,
          onAdd: async list => {
            items.push(...list);
            drawItems();
            syncTeam();
          },
        });
        f.querySelectorAll('[name=photo_rule]').forEach(r => r.addEventListener('change', () => wizard.refresh()));
        f.project_id.addEventListener('change', () => wizard.refresh());
        draft.addEventListener('click', e => {
          const rm = e.target.closest('.cl-draft-rm');
          if (!rm) return;
          items.splice(Number(rm.closest('[data-i]').dataset.i), 1);
          drawItems();
        });
        root.querySelector('#cl-clear').addEventListener('click', () => { items.length = 0; drawItems(); });
        assigneeSel.addEventListener('change', () => { drawItems(); syncTeam(); });
        drawItems();
      }

      const loadAssignees = async (pid, reset = false) => {
        root.querySelector('#co-box').hidden = !pid;
        if (!pid) { assigneeSel.innerHTML = '<option value="">Selecione o projeto primeiro</option>'; return; }
        try {
          const users = await api(`/projects/${pid}/assignees`);
          team = users;
          drawItems();
          syncTeam();
          const cur = assigneeSel.value || v.assignee_id || (editing ? '' : state.user.id);
          assigneeSel.innerHTML = html`<option value="">${editing ? 'Sem responsável (definir depois)' : `Quem cria a tarefa (${state.user.name})`}</option>${users.map(u => opt(u.id, `${u.name}${u.is_external ? ` · Terceirizado${u.company ? ` (${u.company})` : ''}` : u.job_title ? ` · ${u.job_title}` : ''}`, cur))}`.toString();
          co.setPeople(users, { reset });
          syncCo();
        } catch (e) { toast(e.message, 'err'); }
      };
      loadAssignees(projectId);
      // Classificações do projeto selecionado (cadastradas no projeto; "Geral" é a padrão)
      const stageSel = f.querySelector('#stage_id');
      const loadStages = (pid, cur) => {
        const proj = state.meta.projects.find(p => String(p.id) === String(pid));
        const stages = proj?.stages || [];
        const def = stages.find(s => s.is_default);
        const others = stages.filter(s => !s.is_default);
        stageSel.innerHTML = html`<option value="${def?.id || ''}">Geral</option>${others.map(s => opt(s.id, s.name, cur))}`.toString();
        stageSel.disabled = !pid;
        if (cur && others.some(s => String(s.id) === String(cur))) stageSel.value = String(cur);
      };
      loadStages(projectId, v.stage_id);
      f.project_id.addEventListener('change', () => { loadAssignees(f.project_id.value, true); loadStages(f.project_id.value, null); });

      const thumbsEl = root.querySelector('#ref-thumbs');
      const drawThumbs = () => {
        thumbsEl.querySelectorAll('.thumb').forEach(n => n.remove());
        pending.forEach((img, i) => {
          const fig = document.createElement('figure');
          fig.className = img.pdf ? 'thumb thumb-pdf' : 'thumb';
          if (img.pdf) {
            fig.innerHTML = `<a>${icon('file')}<span class="pdf-tag">PDF</span><span class="pdf-name"></span></a><button type="button" class="rm" aria-label="Remover">✕</button>`;
            fig.querySelector('.pdf-name').textContent = img.name;
          } else {
            fig.innerHTML = `<img alt="Referência ${i + 1}"><button type="button" class="rm" aria-label="Remover">✕</button>`;
            fig.querySelector('img').src = img.data;
          }
          fig.querySelector('.rm').onclick = () => { pending.splice(i, 1); drawThumbs(); };
          thumbsEl.insertBefore(fig, thumbsEl.lastElementChild);
        });
      };
      root.querySelector('#add-ref')?.addEventListener('click', async () => {
        const files = await pickAttachments();
        if (!files) return;
        try { pending.push(...(await readAttachments(files))); drawThumbs(); } catch (e) { toast(e.message, 'err'); }
      });

      f.addEventListener('submit', async e => {
        e.preventDefault();
        const data = Object.fromEntries(new FormData(f));
        data.co_assignee_ids = co.ids();
        err.hidden = true;
        let watch = null;
        try { watch = readWatchField(f, data); } catch (ex) { err.textContent = ex.message; err.hidden = false; return; }
        const btn = f.querySelector('[type=submit]');
        btn.disabled = true;
        try {
          if (editing) {
            delete data.project_id;
            if (reschedBox && reschedBox.hidden) { delete data.reschedule_reason_id; delete data.reschedule_note; }
            if (reschedBox && !reschedBox.hidden && !data.reschedule_reason_id) throw new Error('Selecione a justificativa do reagendamento.');
            await api(`/tasks/${t.id}`, { method: 'PATCH', body: data });
            toast('Tarefa atualizada.');
            navigate(`/tarefas/${t.id}`);
          } else {
            if (pending.reduce((n, p) => n + p.data.length, 0) > 10_000_000) throw new Error('As referências somam mais de 10 MB. Crie a tarefa com menos arquivos e anexe os demais depois, na própria tarefa.');
            // Check-list não usa referências da tarefa (cada item tem a própria foto de entrada)
            data.images = typeIs() ? [] : pending.map(p => ({ data: p.data, name: p.name }));
            if (parent) { data.parent_id = parent.id; data.project_id = parent.project_id; }
            let rest = [];
            if (typeIs()) {
              const list = items.map(i => ({ ...i, text: i.text.trim() })).filter(i => i.text);
              if (!list.length) throw new Error('Inclua ao menos um item no check-list (preencha o item e toque em “Adicionar”).');
              const noPhoto = ruleRequired() ? list.filter(i => !i.images?.length).length : 0;
              if (noPhoto) throw new Error(`Foto obrigatória: ${noPhoto} item(ns) sem foto de entrada. Remova e inclua novamente com a foto, ou escolha “Livre escolha”.`);
              // Fotos de entrada: o 1º lote vai na criação e os demais logo em seguida (limite por envio)
              const batches = batchBySize(list.map(i => ({ ...i, data: JSON.stringify(i) })), 8_000_000).map(b => b.map(({ data: _, ...i }) => i));
              data.task_type = 'checklist';
              data.items = batches[0];
              rest = batches.slice(1);
              delete data.proof_type;
            }
            if (!typeIs() && rec?.enabled()) {
              if (watch?.user_ids.length) throw new Error('Os alertas da tarefa ainda não valem para tarefas recorrentes: desmarque os alertas ou configure-os depois em cada tarefa gerada.');
              const r = await api('/recurrences', { method: 'POST', body: { ...data, ...rec.read() } });
              toast(r.generated ? `Recorrência criada: ${r.generated} ocorrência(s) já gerada(s).` : 'Recorrência criada. As ocorrências serão geradas conforme a antecedência.');
              navigate(`/recorrencias/${r.id}`);
              return;
            }
            if (watch?.user_ids.length) data.alerts = watch;
            const r = await api('/tasks', { method: 'POST', body: data });
            for (const batch of rest) await api(`/tasks/${r.id}/items`, { method: 'POST', body: { items: batch } });
            toast(data.task_type === 'checklist' ? 'Check-list criado.' : 'Tarefa criada.');
            navigate(`/tarefas/${r.id}`);
          }
        } catch (ex) {
          err.textContent = ex.message;
          err.hidden = false;
          btn.disabled = false;
          err.scrollIntoView({ block: 'center', behavior: 'smooth' });
        }
      });
    },
  };
}
