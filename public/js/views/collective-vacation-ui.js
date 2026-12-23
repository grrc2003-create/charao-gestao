// Férias coletivas e recesso: lançamento para várias pessoas (com prévia por pessoa), lista e cancelamento.
import { html, api, icon, fmtDate, plural } from '../core.js';
import { toast, sheet } from '../ui.js';

const isRec = c => c.kind === 'recesso';
const ACTIVE = ['planejamento', 'em_andamento', 'pausado'];

export const collectivesCard = list => (list.length ? html`<section class="card section" id="vac-col"><div class="card-head"><h2>${icon('team')}Férias coletivas e recesso</h2><span class="sub">${list.length}</span></div>
  <ul class="rows">${list.map(c => html`<li><div class="row-link"><div class="grow"><div class="row-title">${isRec(c) ? 'Recesso' : 'Férias coletivas'} · ${fmtDate(c.start_date)} a ${fmtDate(c.end_date)} · ${plural(c.days, 'dia', 'dias')}</div>
    <div class="row-meta"><span>${plural(c.people, 'pessoa', 'pessoas')}</span><span>${c.projects ? plural(c.projects, 'obra com os dias parados', 'obras com os dias parados') : 'calendário das obras sem mudança'}</span><span>por ${c.created_by_name || '—'}</span>${c.note ? html`<span>“${c.note}”</span>` : ''}</div></div>
    ${c.can_cancel ? html`<button type="button" class="btn btn-ghost btn-sm" data-col-cancel="${c.id}" data-kind="${c.kind}">Cancelar</button>` : ''}</div></li>`)}</ul></section>` : '');

export function bindCollectives(root, after) {
  root.querySelectorAll('[data-col-cancel]').forEach(b => b.addEventListener('click', async () => {
    const what = isRec(b.dataset) ? 'recesso' : 'férias coletivas';
    const r = await sheet({ title: `Cancelar ${what}`, danger: true, submitLabel: `Cancelar ${what}`,
      body: html`<p class="muted" style="margin-top:0">Os dias voltam ao saldo de férias de cada pessoa e saem do calendário das obras. Prazos de tarefas já reagendados continuam como estão.</p>
        <div class="field"><label for="cc-n">Motivo</label><textarea id="cc-n" name="note" rows="2" maxlength="1000"></textarea></div>`,
      onSubmit: d => api(`/vacations/collective/${b.dataset.colCancel}/cancel`, { method: 'POST', body: d }) });
    if (r) { toast(isRec(b.dataset) ? 'Recesso cancelado.' : 'Férias coletivas canceladas.'); after(); }
  }));
}

const personRow = r => html`<tr class="${r.skip ? 'is-skip' : ''}"><td><b>${r.name}</b><small>${[r.job_title, r.mode !== 'clt' ? r.label : ''].filter(Boolean).join(' · ')}</small></td>
  ${r.skip ? html`<td colspan="2" class="cv-skip">Fica fora: ${r.skip}</td>` : html`<td class="num"><b>${r.vacation_days}</b></td><td class="num ${r.paid_leave ? 'cv-leave' : ''}">${r.paid_leave || '—'}</td>`}
  <td class="cv-notes">${(r.notes || []).map(n => html`<div>${n}</div>`)}</td></tr>`;

const RULES = {
  ferias: 'Regras: até 2 períodos por ano, nenhum com menos de 10 dias, e início fora dos 2 dias antes de feriado ou domingo. Cada pessoa recebe as próprias férias, descontadas do saldo; o que passar do saldo vira licença remunerada.',
  recesso: 'Recesso: a partir de 1 dia, com início em qualquer dia e sem limite por ano. Os dias são descontados das férias de cada pessoa; o que passar do saldo vira licença remunerada.',
};
export async function collectiveSheet(people, projects) {
  const depts = [...new Set(people.map(p => p.department || ''))].sort((a, b) => (!a) - (!b) || a.localeCompare(b, 'pt-BR'));
  const works = projects.filter(p => p.kind !== 'interno' && ACTIVE.includes(p.status));
  let last = null;
  const p = sheet({
    title: 'Férias coletivas ou recesso', wide: true, submitLabel: 'Lançar',
    body: html`
      <div class="segmented" role="radiogroup" aria-label="Tipo de lançamento"><label><input type="radio" name="kind" value="ferias" checked>Férias coletivas<small>10 dias ou mais, até 2 por ano</small></label>
        <label><input type="radio" name="kind" value="recesso">Recesso<small>Sem mínimo de dias; desconta das férias</small></label></div>
      <p class="hint" id="cv-rules" style="margin:0">${RULES.ferias}</p>
      <div class="form-row">
        <div class="field"><label class="req" for="cv-s">Início</label><input id="cv-s" name="start_date" type="date" required></div>
        <div class="field"><label class="req" for="cv-e">Fim</label><input id="cv-e" name="end_date" type="date" required></div>
      </div>
      <fieldset class="fieldset cv-box"><legend>Quem entra</legend>
        <div class="cv-tools"><button type="button" class="btn btn-ghost btn-sm" data-cv-all="1">Marcar todos</button><button type="button" class="btn btn-ghost btn-sm" data-cv-all="0">Desmarcar todos</button><span class="muted" id="cv-n"></span></div>
        <div class="cv-people">${depts.map(dp => html`<div class="cv-dept"><label class="cv-dh"><input type="checkbox" data-cv-dept="${dp}" checked><b>${dp || 'Sem departamento'}</b></label>
          ${people.filter(x => (x.department || '') === dp).map(x => html`<label class="cv-p"><input type="checkbox" name="cv_user" value="${x.id}" data-dept="${dp}" checked>${x.name}${x.job_title ? html` <small>${x.job_title}</small>` : ''}</label>`)}</div>`)}</div></fieldset>
      <fieldset class="fieldset cv-box"><legend>Calendário das obras</legend>
        <span class="hint">Obras marcadas ficam com esses dias como não trabalhados (prazos novos pulam o período). Desmarque as obras que continuam trabalhando.</span>
        <div class="cv-works">${works.map(w => html`<label class="cv-p"><input type="checkbox" name="cv_proj" value="${w.id}" checked><span class="mono">${w.code}</span> ${w.name}</label>`)}</div>
        ${works.length ? '' : html`<p class="muted">Nenhuma obra ativa.</p>`}</fieldset>
      <div class="field"><label for="cv-note">Observação</label><textarea id="cv-note" name="note" rows="2" maxlength="1000" placeholder="Ex.: recesso de fim de ano"></textarea></div>
      <div id="cv-prev" class="cv-prev"><span class="muted">Informe o início e o fim para ver a prévia de cada pessoa.</span></div>`,
    onSubmit: (d, form) => {
      if (!last) throw new Error('Aguarde a prévia e confira antes de lançar.');
      if (last.tasks.length && !d.shift_tasks) throw new Error('Responda Sim ou Não sobre os prazos das tarefas.');
      return api('/vacations/collective', { method: 'POST', body: { ...body(form), shift_tasks: d.shift_tasks || null } });
    },
  });
  const form = document.querySelector('.sheet-backdrop:last-child form');
  const prev = form.querySelector('#cv-prev');
  const kindOf = f => f.querySelector('[name=kind]:checked').value;
  const body = f => ({ kind: kindOf(f), start_date: f.querySelector('#cv-s').value, end_date: f.querySelector('#cv-e').value, note: f.querySelector('#cv-note').value,
    user_ids: [...f.querySelectorAll('[name=cv_user]:checked')].map(i => Number(i.value)), project_ids: [...f.querySelectorAll('[name=cv_proj]:checked')].map(i => Number(i.value)) });
  const count = () => { form.querySelector('#cv-n').textContent = `${form.querySelectorAll('[name=cv_user]:checked').length} de ${people.length} marcadas`; };
  let seq = 0;
  const refresh = async () => {
    count();
    form.querySelector('#cv-rules').textContent = RULES[kindOf(form)];
    last = null;
    const b = body(form);
    const my = ++seq;
    if (!b.start_date || !b.end_date) return;
    try {
      const r = await api('/vacations/collective/preview', { method: 'POST', body: b });
      if (my !== seq) return;
      last = r;
      const out = r.people.filter(x => x.skip).length, leave = r.people.filter(x => x.paid_leave).length;
      prev.innerHTML = html`<div class="vs-ok">${icon('check')}<span><b>${fmtDate(r.start)} a ${fmtDate(r.end)}</b> (${plural(r.days, 'dia', 'dias')}) · ${plural(r.included, 'pessoa entra', 'pessoas entram')}${out ? ` · ${out} fica(m) fora` : ''}${leave ? ` · ${leave} com licença remunerada` : ''} · ${r.projects.length ? plural(r.projects.length, 'obra parada', 'obras paradas') : 'calendário das obras sem mudança'}</span></div>
        ${r.warnings.map(w => html`<div class="vs-warn">${icon('alert')}<span>${w}</span></div>`)}
        <div class="table-wrap"><table class="data cv-t"><thead><tr><th>Pessoa</th><th class="num">${isRec(r) ? 'Desconta das férias' : 'Férias (dias)'}</th><th class="num">Licença remunerada</th><th>Observações</th></tr></thead>
          <tbody>${r.people.map(personRow)}</tbody></table></div>
        ${r.tasks.length ? html`<div class="field"><span class="label req">${plural(r.tasks.length, 'tarefa vence', 'tarefas vencem')} durante ${isRec(r) ? 'o recesso' : 'as férias coletivas'}. Passar o prazo para o primeiro dia útil depois da volta?</span>
          <div class="segmented" role="radiogroup" aria-label="Reagendar as tarefas?"><label><input type="radio" name="shift_tasks" value="sim">Sim<small>Reagendadas com a justificativa “${isRec(r) ? 'Recesso' : 'Férias coletivas'}”</small></label><label><input type="radio" name="shift_tasks" value="nao">Não<small>Os prazos ficam como estão</small></label></div>
          <details class="ps-list"><summary>Ver as tarefas</summary><ul>${r.tasks.map(t => html`<li><div><span class="mono">${t.code}</span> ${t.title}</div><small>${t.user_name} · prazo ${fmtDate(t.due_date)}${t.project_code ? ` · ${t.project_code}` : ''}</small></li>`)}</ul></details></div>` : ''}`.toString();
    } catch (e) { if (my === seq) prev.innerHTML = html`<div class="vs-err">${icon('x')}<span>${e.message}</span></div>`.toString(); }
  };
  form.addEventListener('change', e => {
    if (e.target.name === 'shift_tasks') return;
    if (e.target.dataset.cvDept !== undefined) form.querySelectorAll(`[name=cv_user][data-dept="${CSS.escape(e.target.dataset.cvDept)}"]`).forEach(i => { i.checked = e.target.checked; });
    refresh();
  });
  form.querySelectorAll('[data-cv-all]').forEach(b => b.addEventListener('click', () => { form.querySelectorAll('[name=cv_user],[data-cv-dept]').forEach(i => { i.checked = b.dataset.cvAll === '1'; }); refresh(); }));
  count();
  const res = await p;
  if (res) toast(`${isRec(res) ? 'Recesso lançado' : 'Férias coletivas lançadas'} para ${plural(res.people, 'pessoa', 'pessoas')}${res.moved ? ` · ${plural(res.moved, 'prazo reagendado', 'prazos reagendados')}` : ''}.`);
  return res;
}
