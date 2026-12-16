// Início do projeto: troca da data e a pergunta sobre empurrar as atividades que ainda não têm avanço.
import { html, api, icon, fmtDate, plural } from '../core.js';
import { sheet, toast } from '../ui.js';

const move = (a, b) => (a || b ? html`${fmtDate(a)} → <b>${fmtDate(b)}</b>` : html`<span class="muted">sem data</span>`);
const yesNo = (name, label, yes, no) => html`<div class="segmented" role="radiogroup" aria-label="${label}">
  <label><input type="radio" name="${name}" value="sim">Sim<small>${yes}</small></label>
  <label><input type="radio" name="${name}" value="nao">Não<small>${no}</small></label></div>`;

// Pergunta antes de gravar. Devolve null se a pessoa cancelar; {} quando não há o que perguntar; ou a resposta a enviar com o projeto.
// end: término que será gravado · endTouched: a pessoa já mudou o término na mesma edição
export async function askShift(id, { start, end, endTouched = false }) {
  if (!start) return {};
  const r = await api(`/projects/${id}/start-preview`, { query: { start } });
  const askEnd = !endTouched && !!end && !!r.end_new && r.end_new !== end;
  if (!r.total && !(askEnd && start > end)) return {};
  const n = Math.abs(r.work_days), later = r.work_days > 0;
  const kept = [[r.kept.progress, 'com avanço ou já concluída', 'com avanço ou já concluídas'], [r.kept.recurring, 'de tarefa recorrente', 'de tarefas recorrentes'], [r.kept.undated, 'sem datas', 'sem datas']]
    .filter(([q]) => q).map(([q, a, b]) => `${q} ${q === 1 ? a : b}`);
  const ans = await sheet({
    title: 'O início do projeto mudou', submitLabel: 'Salvar', wide: true,
    body: html`
      <p class="ps-sum">${icon('calendar')}<span><b>${fmtDate(r.from)} → ${fmtDate(r.to)}</b><small>${r.had_start ? '' : 'O projeto estava sem início: a referência é a atividade que começa mais cedo. '}${plural(n, 'dia útil', 'dias úteis')} ${later ? 'para a frente' : 'para trás'}</small></span></p>
      ${r.total ? html`<div class="field"><span class="label req">${later ? 'Empurrar' : 'Antecipar'} também as datas ${r.total === 1 ? 'da atividade que ainda não tem' : `das ${r.total} atividades que ainda não têm`} avanço?</span>
        ${yesNo('shift_tasks', 'Mudar as datas das atividades?', 'Tarefas e subtarefas andam junto, com a mesma duração', 'Só a data do projeto muda')}
        <span class="hint">Não conta como reagendamento.${kept.length ? ` Ficam como estão: ${kept.join(', ')}.` : ''}</span></div>
      ${r.late_after ? html`<p class="ps-warn">${icon('alert')}<span>Se responder Sim, ${plural(r.late_after, 'atividade fica', 'atividades ficam')} com o prazo antes de hoje.</span></p>` : ''}
      ${r.moves.length ? html`<details class="ps-list"><summary>Ver as novas datas</summary><ul>${r.moves.map(m => html`<li class="${m.sub ? 'is-sub' : ''}"><div><span class="mono">${m.code}</span> ${m.title}</div>
        <small>Início ${move(m.start, m.new_start)} · Término ${move(m.due, m.new_due)}${m.items ? ` · ${plural(m.items, 'item', 'itens')} do check-list` : ''}</small></li>`)}</ul></details>` : ''}` : ''}
      ${askEnd ? html`<div class="field"><span class="label req">Mudar também a previsão de término do projeto?</span>
        ${yesNo('shift_end', 'Mudar a previsão de término?', `De ${fmtDate(end)} para ${fmtDate(r.end_new)}`, `Continua ${fmtDate(end)}`)}</div>` : ''}`,
    onSubmit: d => {
      if (r.total && !d.shift_tasks) throw new Error('Responda Sim ou Não sobre as datas das atividades.');
      if (askEnd && !d.shift_end) throw new Error('Responda Sim ou Não sobre a previsão de término.');
      return d;
    },
  });
  if (!ans) return null;
  return { shift_tasks: ans.shift_tasks || 'nao', moved: ans.shift_tasks === 'sim' ? r.total : 0, ...(ans.shift_end === 'sim' ? { end_date: r.end_new } : {}) };
}
export const movedText = n => (n ? ` ${n === 1 ? '1 atividade mudou' : `${n} atividades mudaram`} de data.` : '');

// Na tela do projeto: muda só o início
export async function startSheet(p, done) {
  const d = await sheet({
    title: p.start_date ? 'Alterar o início do projeto' : 'Definir o início do projeto', submitLabel: 'Continuar',
    body: html`<div class="field"><label class="req" for="ps-start">Início do projeto</label><input type="date" id="ps-start" name="start" value="${p.start_date || ''}">
      <span class="hint">Se houver atividades sem avanço, a próxima tela pergunta se as datas delas andam junto.</span></div>`,
    onSubmit: f => {
      if (!f.start) throw new Error('Informe o início do projeto.');
      if (f.start === p.start_date) throw new Error('Esta já é a data de início.');
      return f;
    },
  });
  if (!d) return;
  try {
    const r = await askShift(p.id, { start: d.start, end: p.end_date });
    if (!r) return;
    const { moved, ...body } = r;
    await api(`/projects/${p.id}`, { method: 'PUT', body: { start_date: d.start, ...body } });
    toast(`Início do projeto alterado.${movedText(moved)}`);
    done();
  } catch (ex) { toast(ex.message, 'error'); }
}

// Projeto que ainda não começou: o que isso quer dizer e como sair desta situação
export function notStartedBanner(p) {
  if (!p.not_started) return '';
  const n = p.summary.uncounted?.not_started || 0;
  const when = p.status === 'planejamento' ? 'a situação mudar para Em andamento' : `chegar o início (${fmtDate(p.start_date)})`;
  return html`<div class="uncounted is-wait section">${icon('calendar')}<span><b>Projeto não iniciado.</b> ${n ? `${n === 1 ? 'A atividade aparece' : `As ${n} atividades aparecem`} na lista, mas ainda não ${n === 1 ? 'conta' : 'contam'} nos indicadores nem como ${n === 1 ? 'atrasada' : 'atrasadas'}. ` : ''}Passa a contar quando ${when} ou quando a primeira atividade tiver avanço.</span></div>`;
}
