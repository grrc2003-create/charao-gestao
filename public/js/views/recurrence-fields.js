// Campos de repetição (tarefa recorrente) e prévia ao vivo das próximas datas.
import { html, api, icon, fmtDate } from '../core.js';

const WD = [[1, 'Seg'], [2, 'Ter'], [3, 'Qua'], [4, 'Qui'], [5, 'Sex'], [6, 'Sáb'], [0, 'Dom']];
const FREQ = [['diaria', 'Diária', 'dia(s)'], ['semanal', 'Semanal', 'semana(s)'], ['mensal', 'Mensal', 'mês(es)'], ['anual', 'Anual', 'ano(s)']];
export const MONTHS = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const monthOpts = (cur, empty) => html`${empty ? html`<option value="">${empty}</option>` : ''}${MONTHS.map((m, i) => html`<option value="${i + 1}" ${Number(cur) === i + 1 ? 'selected' : ''}>${m}</option>`)}`;
// Período de cada ocorrência (mensal e anual): início na data da regra + N dias úteis ou corridos = término
export const periodFields = (v = {}) => html`<div class="rec-period">
  <div class="form-row">
    <div class="field"><label for="period_days">Duração do período (dias)</label><input id="period_days" name="period_days" type="number" min="1" max="366" inputmode="numeric" value="${v.period_days || 5}"></div>
    <div class="field"><span class="label">Contar em</span>
      <div class="segmented"><label><input type="radio" name="period_day_type" value="uteis" ${v.period_day_type !== 'corridos' ? 'checked' : ''}>Dias úteis<small>calendário da obra</small></label>
        <label><input type="radio" name="period_day_type" value="corridos" ${v.period_day_type === 'corridos' ? 'checked' : ''}>Dias corridos<small>todos os dias</small></label></div></div>
  </div>
  <span class="hint">O dia de início conta como o 1º dia; o término (prazo) é calculado. Em dias úteis, se o início cair em fim de semana, feriado ou folga do responsável, a contagem começa no próximo dia útil.</span>
</div>`;

// Campos de término/antecedência/duração (reutilizados na edição da série)
export const endFields = (v = {}) => html`
  <div class="field"><span class="label">Término da recorrência</span>
    <div class="segmented seg-3">
      ${[['data', 'Em uma data', 'Última ocorrência até a data'], ['ocorrencias', 'Após N ocorrências', 'Número total de tarefas'], ['nunca', 'Sem término', 'Até encerrar manualmente']]
        .map(([k, l, d]) => html`<label><input type="radio" name="end_type" value="${k}" ${(v.end_type || 'data') === k ? 'checked' : ''}>${l}<small>${d}</small></label>`)}
    </div></div>
  <div class="form-row">
    <div class="field rec-end-data"><label for="end_date">Data de término</label><input id="end_date" name="end_date" type="date" value="${v.end_date || ''}"></div>
    <div class="field rec-end-count"><label for="end_count">Número de ocorrências</label><input id="end_count" name="end_count" type="number" min="1" max="500" inputmode="numeric" value="${v.end_count || 10}"></div>
  </div>
  <div class="form-row">
    <div class="field"><label for="lead_days">Criar cada ocorrência com quantos dias de antecedência?</label>
      <input id="lead_days" name="lead_days" type="number" min="0" max="90" inputmode="numeric" value="${v.lead_days ?? 7}">
      <span class="hint rec-lead-hint">A tarefa aparece nas listas esse número de dias antes do prazo (0 = no próprio dia).</span></div>
    <div class="field rec-dur"><label for="duration_days">Duração de cada ocorrência (dias)</label>
      <input id="duration_days" name="duration_days" type="number" min="1" max="60" inputmode="numeric" value="${v.duration_days || 1}">
      <span class="hint">Define o início previsto (Gantt): prazo − duração + 1.</span></div>
  </div>`;

// Campos da frequência (nova tarefa recorrente e edição da série)
export const ruleFields = (v = {}) => {
  const freq = v.freq || 'semanal';
  return html`<div class="field"><span class="label">Frequência</span>
      <div class="segmented seg-4">${FREQ.map(([k, l]) => html`<label><input type="radio" name="freq" value="${k}" ${k === freq ? 'checked' : ''}>${l}</label>`)}</div></div>
    <div class="form-row">
      <div class="field"><label for="interval">Repetir a cada</label>
        <div class="rec-inline"><input id="interval" name="interval" type="number" min="1" max="99" value="${v.interval || 1}" inputmode="numeric"><span id="rec-unit">semana(s)</span></div></div>
      <div class="field rec-md"><label for="month_day" id="md-label">Prazo: dia do mês</label><input id="month_day" name="month_day" type="number" min="1" max="31" inputmode="numeric" value="${v.month_day || ''}">
        <span class="hint">Meses sem esse dia usam o último dia do mês.</span></div>
      <div class="field rec-anual"><label for="year_month" id="ym-label">Prazo: mês</label><select id="year_month" name="year_month">${monthOpts(v.year_month, '—')}</select></div>
    </div>
    <div class="field rec-md"><span class="label">Como definir cada ocorrência</span>
      <div class="segmented"><label><input type="radio" name="period_mode" value="prazo" ${v.period_days ? '' : 'checked'}>Pelo prazo<small>dia do vencimento</small></label>
        <label><input type="radio" name="period_mode" value="inicio" ${v.period_days ? 'checked' : ''}>Início + dias<small>úteis ou corridos até o término</small></label></div></div>
    <div class="rec-md rec-per">${periodFields(v)}</div>
    <div class="field rec-semanal"><span class="label">Nos dias</span>
      <div class="rec-days">${WD.map(([n, l]) => html`<label><input type="checkbox" name="weekday" value="${n}" ${(v.weekdays || []).includes(n) ? 'checked' : ''}><span>${l}</span></label>`)}</div></div>
    <label class="switch rec-diaria"><input type="checkbox" name="workdays_only" ${v.workdays_only ? 'checked' : ''}>Somente dias úteis (segunda a sexta)</label>`;
};

export const recurrenceFieldset = () => html`<fieldset class="fieldset form" id="rec-fs"><legend>Repetição</legend>
  <label class="switch"><input type="checkbox" id="rec-on">${icon('history')} <b>Repetir esta tarefa (recorrente)</b></label>
  <div id="rec-body" hidden class="form">
    ${ruleFields()}
    ${endFields()}
    <div class="rec-preview" id="rec-preview" aria-live="polite"></div>
  </div>
</fieldset>`;

const checkedOf = (form, n) => form.querySelector(`[name=${n}]:checked`)?.value;
const periodOn = form => ['mensal', 'anual'].includes(checkedOf(form, 'freq')) && checkedOf(form, 'period_mode') === 'inicio';
// Frequência preenchida no formulário
const readRule = form => ({
  freq: checkedOf(form, 'freq'),
  interval: Number(form.interval.value || 1),
  weekdays: [...form.querySelectorAll('[name=weekday]:checked')].map(c => Number(c.value)),
  month_day: form.month_day.value ? Number(form.month_day.value) : null,
  year_month: form.year_month.value ? Number(form.year_month.value) : null,
  workdays_only: form.workdays_only.checked,
  ...(periodOn(form) ? { period_days: Number(form.period_days.value || 0) || null, period_day_type: checkedOf(form, 'period_day_type') || 'uteis' } : { period_days: null, period_day_type: null }),
});
// Mostra só os campos que valem para a frequência escolhida; d = data que preenche os valores em branco
function syncRule(root, form, d) {
  const f = checkedOf(form, 'freq');
  const show = (sel, on) => form.querySelectorAll(sel).forEach(e => (e.style.display = on ? '' : 'none'));
  show('.rec-semanal', f === 'semanal');
  show('.rec-md', f === 'mensal' || f === 'anual');
  show('.rec-anual', f === 'anual');
  // Início + dias: a data da regra é o INÍCIO de cada ocorrência; o término sai da contagem de dias
  const per = periodOn(form);
  const what = per ? 'Início' : 'Prazo';
  root.querySelector('#md-label').textContent = f === 'anual' ? `${what}: dia` : `${what}: dia do mês`;
  root.querySelector('#ym-label').textContent = `${what}: mês`;
  const dl = root.querySelector('#due-label');
  if (dl) dl.textContent = per ? 'Início da 1ª ocorrência' : 'Prazo da 1ª ocorrência';
  show('.rec-per', per);
  show('.rec-dur', !per);
  const lh = form.querySelector('.rec-lead-hint');
  if (lh) lh.textContent = per ? 'A tarefa aparece nas listas esse número de dias antes do início do período (0 = no próprio dia).' : 'A tarefa aparece nas listas esse número de dias antes do prazo (0 = no próprio dia).';
  show('.rec-diaria', f === 'diaria');
  root.querySelector('#rec-unit').textContent = FREQ.find(x => x[0] === f)[2];
  const et = checkedOf(form, 'end_type');
  show('.rec-end-data', et === 'data');
  show('.rec-end-count', et === 'ocorrencias');
  if (d && f === 'semanal' && !form.querySelector('[name=weekday]:checked')) {
    const wd = new Date(Date.parse(d + 'T00:00:00Z')).getUTCDay();
    form.querySelector(`[name=weekday][value="${wd}"]`).checked = true;
  }
  if (d && (f === 'mensal' || f === 'anual') && !form.month_day.value) form.month_day.value = Number(d.slice(8, 10));
  if (d && f === 'anual' && !form.year_month.value) form.year_month.value = String(Number(d.slice(5, 7)));
}

// Liga o comportamento; retorna { enabled(), read() } para o envio do formulário
export function bindRecurrence(root, form, { onToggle } = {}) {
  const on = root.querySelector('#rec-on');
  const body = root.querySelector('#rec-body');
  const preview = root.querySelector('#rec-preview');
  const read = () => ({
    ...readRule(form),
    project_id: form.project_id?.value || null,
    start_date: form.due_date.value,
    end_type: checkedOf(form, 'end_type'),
    end_date: form.end_date.value,
    end_count: Number(form.end_count.value || 0),
    lead_days: Number(form.lead_days.value || 0),
    duration_days: Number(form.duration_days.value || 1),
  });
  const sync = () => syncRule(root, form, form.due_date.value);
  let timer;
  const refresh = () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      if (!on.checked) return;
      if (!form.due_date.value) { preview.innerHTML = html`<span class="muted">Informe o prazo da 1ª ocorrência para ver as próximas datas.</span>`.toString(); return; }
      try {
        const p = await api('/recurrences/preview', { method: 'POST', body: read() });
        preview.innerHTML = html`<b>${p.description}</b>${p.total && read().end_type === 'data' ? html` · <span>${p.total} ocorrência(s) no total</span>` : ''}
          <div class="rec-dates">${p.periods ? p.periods.map(x => html`<span>${fmtDate(x.start)} → ${fmtDate(x.due)}</span>`) : p.next.map(d => html`<span>${fmtDate(d)}</span>`)}${p.total === null || p.total > p.next.length ? html`<span class="muted">…</span>` : ''}</div>`.toString();
      } catch (e) {
        preview.innerHTML = html`<span class="due-late">${e.message}</span>`.toString();
      }
    }, 250);
  };
  on.addEventListener('change', () => {
    body.hidden = !on.checked;
    onToggle?.(on.checked);
    sync();
    refresh();
  });
  form.addEventListener('change', () => { if (on.checked) { sync(); refresh(); } });
  form.addEventListener('input', e => { if (on.checked && ['interval', 'month_day', 'period_days', 'end_count', 'end_date', 'due_date'].includes(e.target.name)) { sync(); refresh(); } });
  return { enabled: () => on.checked, read };
}

// Edição da série: a data "vale a partir de" e a prévia aparecem quando a frequência muda (ou ao reabrir)
export function bindSeriesRule(form, { projectId, always = false } = {}) {
  const box = form.querySelector('#rec-change');
  const preview = form.querySelector('#rec-preview');
  const sig = () => JSON.stringify((({ period_days, period_day_type, freq, ...x }) => ({ freq, ...x, weekdays: freq === 'semanal' ? x.weekdays : [], month_day: periodic(freq) ? x.month_day : null,
    year_month: freq === 'anual' ? x.year_month : null, workdays_only: freq === 'diaria' && x.workdays_only, per: !!periodOn(form) }))(readRule(form)));
  const periodic = f => f === 'mensal' || f === 'anual';
  // Preenche o dia sozinho só ao trocar a frequência: desmarcar um dia para escolher outro não marca nada por conta própria
  const sync = fill => syncRule(form, form, fill ? form.start_from.value : null);
  const noDay = () => checkedOf(form, 'freq') === 'semanal' && !form.querySelector('[name=weekday]:checked');
  sync();
  const initial = sig();
  const changed = () => sig() !== initial;
  let timer, seq = 0;
  const refresh = e => {
    sync(e?.target?.name === 'freq');
    box.hidden = !changed() && !always;
    clearTimeout(timer);
    if (box.hidden || !changed()) { preview.innerHTML = ''; return; }
    const my = ++seq;
    if (noDay()) { preview.innerHTML = html`<span class="due-late">Escolha ao menos um dia da semana.</span>`.toString(); return; }
    timer = setTimeout(async () => {
      try {
        const p = await api('/recurrences/preview', { method: 'POST', body: { ...readRule(form), project_id: projectId, assignee_id: form.assignee_id.value || null, start_date: form.start_from.value,
          end_type: checkedOf(form, 'end_type') === 'data' && form.end_date.value ? 'data' : 'nunca', end_date: form.end_date.value } });
        if (my === seq) preview.innerHTML = html`<b>Próximas datas com a nova frequência</b><div class="rec-dates">${p.periods ? p.periods.map(x => html`<span>${fmtDate(x.start)} → ${fmtDate(x.due)}</span>`) : p.next.map(d => html`<span>${fmtDate(d)}</span>`)}</div>`.toString();
      } catch (e) { if (my === seq) preview.innerHTML = html`<span class="due-late">${e.message}</span>`.toString(); }
    }, 250);
  };
  form.addEventListener('change', refresh);
  form.addEventListener('input', e => { if (['interval', 'month_day', 'period_days'].includes(e.target.name)) refresh(); });
  refresh();
  return { changed, noDay, read: () => ({ ...readRule(form), period_mode: periodOn(form) ? 'inicio' : 'prazo' }) };
}
