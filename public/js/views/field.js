// Folha de Campo: folhas por obra (diárias da mão de obra própria e % das empreitadas), profissionais, empreitadas e consolidado.
// Valores, documento e PIX aparecem só para quem tem a seção Folha de Campo (que também fecha a folha e gera o pagamento).
import { html, raw, api, icon, fmtDate, todayISO, chartW } from '../core.js';
import { toast, sheet, confirmSheet, readAttachments, batchBySize, isPdfFile } from '../ui.js';
import { pageHead } from './shared.js';
import { pixButton, bindPixButtons } from '../pix.js';

const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const money = v => BRL.format(Number(v) || 0);
const n2 = v => String(Math.round((Number(v) || 0) * 100) / 100).replace('.', ',');
const dm = d => (d ? fmtDate(d).slice(0, 5) : '—');
const WD = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const wd = d => new Date(`${d}T12:00:00Z`).getUTCDay();
const addDays = (d, n) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const stTag = st => html`<span class="pf-st pf-st-${st}">${st === 'fechada' ? 'Fechada' : 'Aberta'}</span>`;
const payTag = p => (!p ? '' : p.status === 'paga' ? html`<span class="fc-pay fc-pay-ok">Pago</span>` : html`<span class="fc-pay">A pagar ${fmtDate(p.due_date)}</span>`);
// Quem paga a folha: só a da empresa vai para o Financeiro
const payerTag = s => (s.payer === 'cliente' ? html`<span class="fc-payer is-cli">Cliente paga</span>` : s.payer === 'empresa' ? html`<span class="fc-payer">Empresa paga</span>` : html`<span class="fc-payer is-none">Quem paga? não informado</span>`);
const payerField = (id, val, none) => html`<div class="field"><label for="${id}">Quem paga esta folha?</label><select id="${id}" name="payer">
  <option value="" ${!val ? 'selected' : ''}>${none}</option><option value="empresa" ${val === 'empresa' ? 'selected' : ''}>Empresa (vai para o Financeiro)</option><option value="cliente" ${val === 'cliente' ? 'selected' : ''}>Cliente (não vai para o Financeiro)</option></select></div>`;
const qLabel = q => (q === 1 ? '1' : q === 0.5 ? '½' : q ? n2(q) : '');
const NEXT = { 0: 1, 1: 0.5, 0.5: 0 };
const num = v => { const n = Number(String(v ?? '').replace(',', '.')); return Number.isFinite(n) ? n : 0; };
const fieldTabs = (cur, obra) => html`<nav class="fc-tabs">
  <a href="#/campo${obra ? `?obra=${obra}` : ''}" class="${cur === 'folhas' ? 'on' : ''}">Folhas</a>
  <a href="#/campo/profissionais${obra ? `?obra=${obra}` : ''}" class="${cur === 'prof' ? 'on' : ''}">Profissionais</a>
  <a href="#/campo/empreitadas${obra ? `?obra=${obra}` : ''}" class="${cur === 'emp' ? 'on' : ''}">Empreitadas</a>
  <a href="#/campo/pagamentos${obra ? `?obra=${obra}` : ''}" class="${cur === 'pag' ? 'on' : ''}" data-money-tab>Pagamentos</a>
  <a href="#/campo/resumo${obra ? `?obra=${obra}` : ''}" class="${cur === 'ana' ? 'on' : ''}" data-money-tab>Resumo e análise</a>
  ${cur === 'cons' || obra ? html`<a href="#/campo/consolidado?obra=${obra || ''}" class="${cur === 'cons' ? 'on' : ''}" data-money-tab>Consolidado</a>` : ''}</nav>`;

// ---------- Obras (entrada da Folha de Campo) ----------
const PST = { planejamento: 'Planejamento', em_andamento: 'Em andamento', pausado: 'Pausada', concluido: 'Concluída', cancelado: 'Cancelada' };
function obrasView(d) {
  const mny = d.can_money;
  const card = o => html`<a class="pf-mcard fc-ocard" href="#/campo?obra=${o.id}">
    <div class="pf-mtop"><b>${o.code}</b>${o.open ? html`<span class="pf-st pf-st-aberta">${o.open} aberta(s)</span>` : html`<span class="fc-ost">${PST[o.status] || ''}</span>`}</div>
    <div class="fc-oname">${o.name}</div>
    ${o.client ? html`<div class="pf-mper">${o.client}</div>` : ''}
    <div class="pf-mper">${o.last ? `Última: ${o.last.code} · ${dm(o.last.start_date)} a ${dm(o.last.end_date)}` : 'Nenhuma folha ainda'}</div>
    ${mny && o.sheets ? html`<div class="pf-mtotal">${money(o.total)}</div>` : ''}
    ${o.sheets && o.first_date ? html`<div class="fc-operiod">${mny ? 'Total de' : 'Período:'} ${fmtDate(o.first_date)} a ${fmtDate(o.last_date)}</div>` : ''}
    <div class="pf-mfoot"><span>${o.sheets} folha(s)</span><span>${n2(o.diarias)} diária(s)</span>${o.workers ? html`<span>${o.workers} profissional(is)</span>` : ''}${o.contracts ? html`<span>${o.contracts} empreitada(s)</span>` : ''}
      ${mny && o.pending ? html`<span class="fc-pay">A pagar ${money(o.pending)}</span>` : ''}</div>
  </a>`;
  const active = d.overview.filter(o => !['concluido', 'cancelado'].includes(o.status) || o.open);
  const ended = d.overview.filter(o => !active.includes(o));
  return {
    title: 'Folha de Campo',
    html: html`
      ${pageHead({ eyebrow: 'Gestão de Obras', title: 'Folha de Campo', sub: 'Escolha a obra para ver o resumo e criar ou abrir as folhas (diárias da mão de obra própria e % das empreitadas).' })}
      ${fieldTabs('folhas', 0)}
      ${d.overview.length ? html`<div class="pf-months fc-obras">${active.map(card)}</div>
        ${ended.length ? html`<details class="section fc-ended"><summary>Obras concluídas ou canceladas (${ended.length})</summary><div class="pf-months fc-obras">${ended.map(card)}</div></details>` : ''}`
        : html`<div class="empty-state"><h2>Nenhuma obra liberada</h2><p>A Folha de Campo aparece para o responsável e os gestores de cada obra.</p></div>`}`,
    mount(root) { if (!mny) root.querySelectorAll('[data-money-tab]').forEach(x => x.remove()); },
  };
}

// ---------- Medição do terceiro (BM) x folhas ----------
// Medido acima das folhas = pago a menos (sobra); folhas acima do medido = pago a mais
const MEAS_RES = {
  pago_mais: { label: 'Pago a mais', cls: 'fm-mais' },
  pago_menos: { label: 'Pago a menos', cls: 'fm-menos' },
  igual: { label: 'Igual ao medido', cls: 'fm-igual' },
  sem_folhas: { label: 'Sem folhas ligadas', cls: 'fm-sem' },
};
const diffBadge = (result, diff) => { const r = MEAS_RES[result] || MEAS_RES.sem_folhas; return html`<span class="fm-badge ${r.cls}">${r.label}${['pago_mais', 'pago_menos'].includes(result) ? ` ${money(Math.abs(diff))}` : ''}</span>`; };
const resultOf = (amount, total, n) => (!n ? 'sem_folhas' : Math.abs(amount - total) < 0.005 ? 'igual' : amount > total ? 'pago_menos' : 'pago_mais');
const bmLink = f => html`<a class="fm-file" href="/api/field-measurement-files/${f.id}" target="_blank" rel="noopener">${icon(f.mime === 'application/pdf' ? 'file' : 'image')}${f.original_name || (f.mime === 'application/pdf' ? 'BM.pdf' : 'BM (imagem)')}</a>`;
// BM com folha no mesmo período: como o valor do BM foi pago (só o saldo, ou inteiro, em duplicidade com a folha)
export const PAID_MODE = { saldo: 'pago só o saldo, descontando a folha', integral: 'pago integral, em duplicidade com a folha' };
const paidModeField = (name, cur) => html`<div class="field bm-mode" data-bm-mode hidden><span class="label">Como este BM foi pago?</span>
  <div class="segmented">
    <label><input type="radio" name="${name}" value="saldo" ${cur === 'saldo' ? 'checked' : ''}>Só o saldo<small>Descontou a folha: pagou <b data-bm-s></b></small></label>
    <label><input type="radio" name="${name}" value="integral" ${cur === 'integral' ? 'checked' : ''}>Integral<small>Pagou <b data-bm-i></b>, em duplicidade com a folha</small></label>
  </div></div>`;
// Só pergunta quando há BM e folha com valor; mostra quanto foi pago em cada opção
const syncPaidMode = (root, amount, paid) => {
  const box = root.querySelector('[data-bm-mode]');
  if (!box) return;
  box.hidden = !(amount > 0.004 && paid > 0.004);
  box.querySelector('[data-bm-s]').textContent = money(Math.max(0, amount - paid));
  box.querySelector('[data-bm-i]').textContent = money(amount);
};
const readPaidMode = root => {
  const box = root.querySelector('[data-bm-mode]');
  if (!box || box.hidden) return undefined;
  const v = box.querySelector('input:checked')?.value;
  if (!v) throw new Error('Diga como o BM foi pago: só o saldo (descontando a folha) ou integral (em duplicidade).');
  return v;
};
// Um card só: medição do terceiro + dívidas anteriores — totais juntos, o detalhe do "anterior" e as duas listas
function measSection(m, dv) {
  const t = m.totals, dt = dv?.totals || { empresa_deve: 0, profissional_deve: 0, pago_mais: 0 };
  const debts = dv?.debts || [];
  const priorOpen = debts.filter(d => d.kind === 'pago_mais' && d.status === 'aberta');
  const any = m.measurements.length || debts.length;
  const saldo = t.diff - t.paid_more_prior;
  return html`<section class="card section fm-card"><div class="card-head"><h2>${icon('contract')}Medição do terceiro e dívidas anteriores</h2>
      <button type="button" class="btn btn-ghost btn-sm" data-meas-new>${icon('plus')}Nova medição</button>
      ${dv ? html`<button type="button" class="btn btn-ghost btn-sm" data-debt-new>${icon('plus')}Dívida anterior</button>` : ''}</div>
    ${any ? html`<div class="pf-kpis fm-kpis">
        <div><span>Medido (BM)</span><b>${money(t.measured)}</b><small>${m.measurements.length} medição(ões)</small></div>
        <div><span>Folhas cobertas</span><b>${money(t.covered)}</b><small>mão de obra + empreitadas</small></div>
        <div><span>Pago a mais até agora</span><b class="${t.paid_more + t.paid_more_prior > 0.004 ? 'fm-neg' : ''}">${money(t.paid_more + t.paid_more_prior)}</b><small>${t.paid_more_prior ? `folhas ${money(t.paid_more)} + anterior ${money(t.paid_more_prior)}` : 'folhas acima do medido'}</small></div>
        <div><span>Sobrando da medição</span><b class="${t.left_over > 0.004 ? 'fm-pos' : ''}">${money(t.left_over)}</b><small>medido acima das folhas</small></div>
        <div><span>Saldo (medido − folhas${t.paid_more_prior ? ' − anterior' : ''})</span><b class="${saldo < -0.004 ? 'fm-neg' : saldo > 0.004 ? 'fm-pos' : ''}">${money(saldo)}</b>${m.measurements.length ? diffBadge(resultOf(t.measured, t.covered + t.paid_more_prior, m.sheets.length - t.uncovered_sheets), saldo) : ''}</div>
        <div><span>Folhas sem medição</span><b>${t.uncovered_sheets}</b><small>${money(t.uncovered_total)}</small></div>
        ${dv && (dt.empresa_deve || dt.profissional_deve) ? html`<div><span>Empresa deve (anterior)</span><b class="fd-owed">${money(dt.empresa_deve)}</b><small>a pagar aos profissionais</small></div>
          <div><span>Devem à empresa (anterior)</span><b class="fd-due">${money(dt.profissional_deve)}</b><small>a descontar dos profissionais</small></div>` : ''}
      </div>
      ${priorOpen.length ? html`<div class="fd-prior"><b>O que é o "anterior" (${money(t.paid_more_prior)}):</b>
        <ul>${priorOpen.map(d => html`<li><b class="fd-more">${money(d.amount)}</b> · origem ${fmtDate(d.origin_date)} — ${d.reason}</li>`)}</ul></div>` : ''}` : ''}
    <div class="fm-sub"><h3 class="fm-subh">Medições do terceiro ${m.measurements.length ? html`<small>(${m.measurements.length})</small>` : ''}</h3>
    ${m.measurements.length ? html`<ul class="fm-list">${m.measurements.map(x => html`<li class="fm-item">
        <div class="fm-top"><div><b>${x.supplier || 'Terceiro'}</b><small>Medição de ${fmtDate(x.ref_date)}</small></div>
          <button type="button" class="btn btn-ghost btn-sm" data-meas-ed="${x.id}">${icon('edit')}Editar</button></div>
        <div class="fm-cmp">
          <div><span>Medido</span><b>${money(x.amount)}</b></div>
          <div><span>Folhas (${x.sheets.length})</span><b>${money(x.sheets_total)}</b></div>
          <div><span>Diferença</span><b class="${x.diff < -0.004 ? 'fm-neg' : x.diff > 0.004 ? 'fm-pos' : ''}">${money(x.diff)}</b></div>
          ${diffBadge(x.result, x.diff)}
        </div>
        ${x.sheets.length ? html`<div class="fm-sheets">${x.sheets.map(s => html`<a href="#/campo/${s.id}">${s.code} <small>${dm(s.start_date)}–${dm(s.end_date)} · ${money(s.total)}</small></a>`)}</div>` : ''}
        ${x.sheets_total > 0.004 ? (x.paid_mode ? html`<p class="small fm-mode">BM ${PAID_MODE[x.paid_mode]}</p>` : html`<p class="fc-warn fm-nofile">${icon('alert')}Falta dizer como o BM foi pago (toque em Editar)</p>`) : ''}
        ${x.files.length ? html`<div class="fm-files">${x.files.map(bmLink)}</div>` : html`<p class="fc-warn fm-nofile">${icon('alert')}BM não anexado</p>`}
        ${x.notes ? html`<p class="muted fm-notes">${x.notes}</p>` : ''}
      </li>`)}</ul>`
    : html`<p class="muted card-body">Quando o terceiro medir o serviço desta obra, lance o valor da medição, anexe o BM e escolha as folhas que ela deveria cobrir. O sistema mostra se a folha ficou acima (pago a mais) ou abaixo (pago a menos) do medido.</p>`}</div>
    ${dv ? html`<div class="fm-sub"><h3 class="fm-subh">Dívidas anteriores ${debts.length ? html`<small>(${debts.length})</small>` : ''}</h3>${debtList(debts)}</div>` : ''}
  </section>`;
}
function measForm(m, x, obra, done) {
  const sheets = m.sheets.filter(s => !s.measurement_id || s.measurement_id === x?.id);
  const sel = new Set((x?.sheets || []).map(s => s.id));
  const p = sheet({
    title: x ? 'Editar medição do terceiro' : 'Nova medição do terceiro',
    wide: true,
    body: html`<div class="form-row"><div class="field"><label for="fm-s">Terceiro</label><input type="text" id="fm-s" name="supplier" maxlength="120" list="fm-sup" value="${x?.supplier || ''}" placeholder="Empresa ou pessoa que mediu">
        <datalist id="fm-sup">${m.suppliers.map(s => html`<option value="${s}">`)}</datalist></div>
      <div class="field"><label class="req" for="fm-d">Data da medição</label><input type="date" id="fm-d" name="ref_date" required value="${x?.ref_date || todayISO()}"></div></div>
      <div class="field"><label class="req" for="fm-v">Valor da medição (BM)</label><input type="number" step="0.01" min="0" id="fm-v" name="amount" required value="${x?.amount ?? ''}"></div>
      <fieldset class="field fw-obras"><legend>Folhas que a medição deveria cobrir</legend>
        ${sheets.length ? html`<div class="fw-ob">${sheets.map(s => html`<label><input type="checkbox" data-fm-sheet="${s.id}" data-total="${s.total}" data-inc="${s.in_contract ?? s.total}" ${sel.has(s.id) ? 'checked' : ''}><span><b>${s.code}</b> ${fmtDate(s.start_date)} a ${fmtDate(s.end_date)} · ${money(s.total)}${s.status === 'aberta' ? ' · aberta' : ''}</span></label>`)}</div>`
          : html`<p class="muted">Todas as folhas desta obra já estão em outra medição.</p>`}</fieldset>
      <div class="fm-live" id="fm-live"></div>
      ${paidModeField('bm_paid_mode', x?.paid_mode)}
      <div class="field"><label for="fm-f">Anexar BM (PDF)</label><input type="file" id="fm-f" accept="application/pdf,.pdf" multiple>
        <span class="hint">Somente PDF, até 8 MB por arquivo. No relatório, o BM é unido ao final do PDF.</span>
        ${x?.files.length ? html`<div class="fm-files fm-files-ed">${x.files.map(f => html`<span>${bmLink(f)}<button type="button" class="icon-btn" data-fm-rmf="${f.id}" aria-label="Remover ${f.original_name || 'arquivo'}">${icon('x')}</button></span>`)}</div>` : ''}</div>
      <div class="field"><label for="fm-n">Observações</label><textarea id="fm-n" name="notes" rows="2">${x?.notes || ''}</textarea></div>
      ${x ? html`<button type="button" class="btn btn-ghost btn-sm pf-danger" id="fm-del" data-close>${icon('trash')}Excluir medição</button>` : ''}`,
    submitLabel: x ? 'Salvar' : 'Lançar medição',
    async onSubmit(f, form) {
      const { bm_paid_mode: _m, ...fields } = f;
      const body = { ...fields, project_id: obra, paid_mode: readPaidMode(form), sheet_ids: [...form.querySelectorAll('[data-fm-sheet]:checked')].map(c => Number(c.dataset.fmSheet)) };
      // BM vai junto no mesmo envio; se for grande demais, o restante segue em lotes depois
      const picked = [...(form.querySelector('#fm-f').files || [])];
      const notPdf = picked.find(x => !isPdfFile(x));
      if (notPdf) throw new Error(`O BM precisa ser PDF ("${notPdf.name}" não é).`);
      const parts = batchBySize(await readAttachments(picked));
      const r = await api(x ? `/field/measurements/${x.id}` : '/field/measurements', { method: x ? 'PUT' : 'POST', body: { ...body, files: parts[0] || [] } });
      for (const part of parts.slice(1)) await api(`/field/measurements/${r.id}/files`, { method: 'POST', body: { files: part } });
      return r;
    },
  });
  // Comparação ao vivo: valor da medição x folhas marcadas
  const live = document.getElementById('fm-live'), form = live.closest('form');
  let del = false;
  const upd = () => {
    const marked = [...form.querySelectorAll('[data-fm-sheet]:checked')];
    const total = marked.reduce((a, c) => a + Number(c.dataset.total), 0), amount = num(form.querySelector('#fm-v').value);
    syncPaidMode(form, amount, marked.reduce((a, c) => a + Number(c.dataset.inc), 0));
    live.innerHTML = html`<span>Folhas marcadas: <b>${money(total)}</b> (${marked.length})</span><span>Diferença: <b>${money(amount - total)}</b></span>${diffBadge(resultOf(amount, total, marked.length), amount - total)}`.toString();
  };
  form.addEventListener('input', upd); form.addEventListener('change', upd); upd();
  form.querySelectorAll('[data-fm-rmf]').forEach(b => b.addEventListener('click', async () => {
    try { await api(`/field/measurements/${x.id}/files/${b.dataset.fmRmf}`, { method: 'DELETE' }); b.parentElement.remove(); toast('Arquivo removido.'); x.files = x.files.filter(f => f.id !== Number(b.dataset.fmRmf)); }
    catch (ex) { toast(ex.message, 'error'); }
  }));
  document.getElementById('fm-del')?.addEventListener('click', () => { del = true; });
  return p.then(async r => {
    if (del) {
      if (!(await confirmSheet('Excluir medição', `Excluir a medição de ${money(x.amount)}${x.supplier ? ` (${x.supplier})` : ''}? O BM anexado também é apagado. As folhas não mudam.`, 'Excluir', true))) return done(false);
      try { await api(`/field/measurements/${x.id}`, { method: 'DELETE' }); toast('Medição excluída.'); } catch (ex) { toast(ex.message, 'error'); }
      return done(true);
    }
    if (r) toast(x ? 'Medição salva.' : 'Medição lançada.');
    return done(!!r || !!x);
  });
}
// ---------- Dívidas anteriores da obra ----------
const DEBT_CLS = { empresa_deve: 'fd-owed', profissional_deve: 'fd-due', pago_mais: 'fd-more' };
const debtFile = f => html`<a class="fm-file" href="/api/field-debt-files/${f.id}" target="_blank" rel="noopener">${icon('file')}${f.original_name || 'comprovante.pdf'}</a>`;
// Lista detalhada das dívidas: tipo, pessoa, origem, valor, situação, motivo, quitação e comprovante
function debtList(debts) {
  return debts.length ? html`<ul class="fm-list">${debts.map(d => html`<li class="fm-item fd-item ${d.status === 'quitada' ? 'fd-done' : ''}">
        <div class="fm-top"><div><b>${d.worker_name || 'Obra (medição do terceiro)'}</b><small>${d.kind_label} · origem ${fmtDate(d.origin_date)}</small></div>
          <span class="fd-acts">${d.status === 'aberta' ? html`<button type="button" class="btn btn-ghost btn-sm" data-debt-settle="${d.id}">${icon('check')}Quitar</button>` : html`<button type="button" class="btn btn-ghost btn-sm" data-debt-reopen="${d.id}">Reabrir</button>`}
            <button type="button" class="btn btn-ghost btn-sm" data-debt-ed="${d.id}">${icon('edit')}Editar</button></span></div>
        <div class="fm-cmp"><div><span>Valor</span><b class="${DEBT_CLS[d.kind]}">${money(d.amount)}</b></div>
          <span class="fm-badge ${d.status === 'quitada' ? 'fm-menos' : 'fm-igual'}">${d.status === 'quitada' ? `Quitada ${fmtDate(d.settled_date)}` : 'Em aberto'}</span></div>
        <p class="fd-reason"><b>Motivo:</b> ${d.reason}</p>
        ${d.saldo ? html`<p class="small muted">${d.saldo > 0 ? 'Soma ao' : 'Subtrai do'} saldo contratual.</p>` : ''}
        ${d.status === 'quitada' && d.settled_note ? html`<p class="muted fm-notes">Quitação: ${d.settled_note}${d.settled_by_name ? ` · ${d.settled_by_name}` : ''}</p>` : ''}
        ${d.files.length ? html`<div class="fm-files">${d.files.map(debtFile)}</div>` : ''}
      </li>`)}</ul>`
    : html`<p class="muted card-body">Lance o que já se devia antes das folhas do sistema, com o motivo: quanto a empresa deve a um profissional, quanto um profissional deve à empresa (ex.: adiantamento) ou quanto a obra já tinha pago a mais do que o terceiro mediu.</p>`;
}
function debtForm(dv, x, obra, done) {
  const kindOpts = Object.entries(dv.kinds).map(([k, l]) => html`<option value="${k}" ${(x?.kind || 'empresa_deve') === k ? 'selected' : ''}>${l}</option>`);
  const p = sheet({
    title: x ? 'Editar dívida anterior' : 'Lançar dívida anterior',
    wide: true,
    body: html`<div class="field"><label class="req" for="fd-k">Tipo</label><select id="fd-k" name="kind">${kindOpts}</select></div>
      <div class="field" id="fd-wf"><label class="req" for="fd-w">Profissional</label><select id="fd-w" name="worker_id"><option value="">Escolha…</option>${dv.workers.map(w => html`<option value="${w.id}" ${x?.worker_id === w.id ? 'selected' : ''}>${w.name}${w.role ? ` · ${w.role}` : ''}${w.active ? '' : ' (inativo)'}</option>`)}</select></div>
      <div class="form-row"><div class="field"><label class="req" for="fd-d">Data de origem</label><input type="date" id="fd-d" name="origin_date" required value="${x?.origin_date || ''}"></div>
        <div class="field"><label class="req" for="fd-v">Valor</label><input type="number" step="0.01" min="0" id="fd-v" name="amount" required value="${x?.amount ?? ''}"></div></div>
      <div class="field"><label class="req" for="fd-r">Motivo (por que existe essa dívida)</label><textarea id="fd-r" name="reason" rows="3" maxlength="1000" required placeholder="Ex.: diárias de agosto pagas só em parte; adiantamento para compra de ferramenta…">${x?.reason || ''}</textarea></div>
      ${dv.has_labor ? html`<div class="field"><label for="fd-s">No saldo do contrato de mão de obra</label><select id="fd-s" name="saldo">${SALDO_OPTS.map(([v, l]) => html`<option value="${v}" ${(x?.saldo || 0) === v ? 'selected' : ''}>${l}</option>`)}</select></div>` : ''}
      <div class="field"><label for="fd-f">Comprovante (PDF, opcional)</label><input type="file" id="fd-f" accept="application/pdf,.pdf" multiple>
        ${x?.files.length ? html`<div class="fm-files fm-files-ed">${x.files.map(f => html`<span>${debtFile(f)}<button type="button" class="icon-btn" data-fd-rmf="${f.id}" aria-label="Remover ${f.original_name || 'arquivo'}">${icon('x')}</button></span>`)}</div>` : ''}</div>
      ${x ? html`<button type="button" class="btn btn-ghost btn-sm pf-danger" id="fd-del" data-close>${icon('trash')}Excluir dívida</button>` : ''}`,
    submitLabel: x ? 'Salvar' : 'Lançar dívida',
    async onSubmit(f, form) {
      const picked = [...(form.querySelector('#fd-f').files || [])];
      const notPdf = picked.find(y => !isPdfFile(y));
      if (notPdf) throw new Error(`O comprovante precisa ser PDF ("${notPdf.name}" não é).`);
      const files = await readAttachments(picked);
      return api(x ? `/field/debts/${x.id}` : '/field/debts', { method: x ? 'PUT' : 'POST', body: { ...f, project_id: obra, files } });
    },
  });
  // O profissional só vale para "a empresa deve" e "o profissional deve"
  const k = document.getElementById('fd-k'), wf = document.getElementById('fd-wf');
  const sync = () => { wf.hidden = k.value === 'pago_mais'; };
  k.addEventListener('change', sync); sync();
  let del = false;
  wf.closest('form').querySelectorAll('[data-fd-rmf]').forEach(b => b.addEventListener('click', async () => {
    try { await api(`/field/debts/${x.id}/files/${b.dataset.fdRmf}`, { method: 'DELETE' }); b.parentElement.remove(); toast('Arquivo removido.'); } catch (ex) { toast(ex.message, 'error'); }
  }));
  document.getElementById('fd-del')?.addEventListener('click', () => { del = true; });
  return p.then(async r => {
    if (del) {
      if (!(await confirmSheet('Excluir dívida', `Excluir a dívida de ${money(x.amount)}${x.worker_name ? ` (${x.worker_name})` : ''}? O comprovante também é apagado.`, 'Excluir', true))) return done(false);
      try { await api(`/field/debts/${x.id}`, { method: 'DELETE' }); toast('Dívida excluída.'); } catch (ex) { toast(ex.message, 'error'); }
      return done(true);
    }
    if (r) toast(x ? 'Dívida salva.' : 'Dívida lançada.');
    return done(!!r || !!x);
  });
}
async function settleForm(d, done) {
  const r = await sheet({
    title: 'Quitar dívida anterior',
    body: html`<p class="muted" style="margin-top:0">${d.worker_name || 'Obra'} · ${d.kind_label} · <b>${money(d.amount)}</b></p>
      <div class="field"><label class="req" for="fq-d">Data da quitação</label><input type="date" id="fq-d" name="settled_date" required value="${todayISO()}" max="${todayISO()}"></div>
      <div class="field"><label for="fq-n">Observação</label><input type="text" id="fq-n" name="settled_note" maxlength="500" placeholder="Ex.: pago em dinheiro; descontado na FC-05…"></div>`,
    submitLabel: 'Marcar quitada',
    onSubmit: f => api(`/field/debts/${d.id}/settle`, { method: 'POST', body: f }),
  });
  if (r) { toast('Dívida quitada.'); done(true); }
}
function bindDebts(root, dv, obra, render) {
  const find = id => dv.debts.find(d => d.id === Number(id));
  root.querySelector('[data-debt-new]')?.addEventListener('click', () => debtForm(dv, null, obra, ch => ch && render()));
  root.querySelectorAll('[data-debt-ed]').forEach(b => b.addEventListener('click', () => debtForm(dv, find(b.dataset.debtEd), obra, ch => ch && render())));
  root.querySelectorAll('[data-debt-settle]').forEach(b => b.addEventListener('click', () => settleForm(find(b.dataset.debtSettle), ch => ch && render())));
  root.querySelectorAll('[data-debt-reopen]').forEach(b => b.addEventListener('click', async () => {
    if (!(await confirmSheet('Reabrir dívida', 'A dívida volta a ficar em aberto (a quitação é apagada).', 'Reabrir'))) return;
    try { await api(`/field/debts/${b.dataset.debtReopen}/settle`, { method: 'POST', body: { settled: false } }); toast('Dívida reaberta.'); render(); } catch (ex) { toast(ex.message, 'error'); }
  }));
}
function bindMeasurements(root, m, obra, render) {
  root.querySelector('[data-meas-new]')?.addEventListener('click', () => measForm(m, null, obra, ch => ch && render()));
  root.querySelectorAll('[data-meas-ed]').forEach(b => b.addEventListener('click', () => measForm(m, m.measurements.find(x => x.id === Number(b.dataset.measEd)), obra, ch => ch && render())));
}

// ---------- Contrato de mão de obra: encontro de contas com o fornecedor (medido × pago nas folhas) ----------
export const pctTxt = v => `${Math.round(Number(v) || 0)}%`;
export const signed = v => `${v > 0.004 ? '+\u00a0' : v < -0.004 ? '−\u00a0' : ''}${money(Math.abs(v))}`;
export const saldoTxt = v => (v > 0.004 ? 'a Charão deve ao fornecedor' : v < -0.004 ? 'o fornecedor recebeu a mais' : 'contas batendo');
export const saldoCls = v => (v > 0.004 ? 'lc-pos' : v < -0.004 ? 'lc-neg' : '');
export const howLong = p => {
  if (!p || !p.days) return null;
  if (p.days >= 45) return `${p.months >= 3 ? Math.round(p.months) : n2(Math.round(p.months * 10) / 10)} meses (${p.days} dias)`;
  if (p.days >= 14) return `${Math.round(p.weeks)} semanas (${p.days} dias)`;
  return `${p.days} ${p.days === 1 ? 'dia' : 'dias'}`;
};
const laborFile = f => html`<a class="fm-file" href="/api/field-labor-files/${f.id}" target="_blank" rel="noopener">${icon(f.mime === 'application/pdf' ? 'file' : 'image')}${f.original_name || (f.mime === 'application/pdf' ? 'comprovante.pdf' : 'foto')}</a>`;
const openLc = new Set(); // detalhes abertos continuam abertos ao atualizar
function laborSection(L) {
  if (L.contract) return '';
  return html`<section class="card section lc-card"><div class="card-head"><h2>${icon('contract')}Contrato de mão de obra</h2>
      <button type="button" class="btn btn-ghost btn-sm" data-lc-edit>${icon('plus')}Cadastrar contrato</button></div>
    <p class="muted card-body">A mão de obra desta obra tem contrato com um fornecedor? Cadastre o fornecedor e o valor. Em cada folha você lança a medição do fornecedor do período,
      e esta tela vira o resumo do encontro de contas: medido × pago nas folhas, com gráfico do acumulado.</p></section>`;
}
export const BRLs = v => { const a = Math.abs(v); return a >= 1e6 ? `R$ ${(v / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mi` : a >= 1e3 ? `R$ ${(v / 1e3).toLocaleString('pt-BR', { maximumFractionDigits: a >= 1e5 ? 0 : 1 })} mil` : money(v); };
const niceTop = v => { if (v <= 0) return 1000; const p = 10 ** Math.floor(Math.log10(v)); return [1, 2, 2.5, 5, 10].map(m => m * p).find(x => x >= v); };
const r2c = v => Math.round(v * 100) / 100;
// ---- Gráfico por data: semanal, quinzenal ou mensal ----
export const GRAN = { semanal: 'Semanal', quinzenal: 'Quinzenal', mensal: 'Mensal' };
const MESC = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
let lcGran = null; // escolha da pessoa (fica enquanto navega)
const isoD = d => d.toISOString().slice(0, 10);
const dt = s => new Date(`${s}T12:00:00Z`);
const addD = (s, n) => { const d = dt(s); d.setUTCDate(d.getUTCDate() + n); return isoD(d); };
// Fim do período que contém a data
function bucketEnd(s, g) {
  const d = dt(s);
  if (g === 'semanal') { const w = d.getUTCDay(); return addD(s, (7 - w) % 7); } // domingo
  const y = d.getUTCFullYear(), m = d.getUTCMonth();
  const last = isoD(new Date(Date.UTC(y, m + 1, 0, 12)));
  if (g === 'quinzenal' && d.getUTCDate() <= 15) return `${s.slice(0, 8)}15`;
  return last;
}
function bucketStart(end, g) {
  if (g === 'semanal') return addD(end, -6);
  if (g === 'mensal') return `${end.slice(0, 8)}01`;
  return end.slice(8) === '15' ? `${end.slice(0, 8)}01` : `${end.slice(0, 8)}16`;
}
const bucketLabel = (end, g) => {
  const m = MESC[Number(end.slice(5, 7)) - 1], yy = end.slice(2, 4);
  if (g === 'mensal') return `${m}/${yy}`;
  if (g === 'quinzenal') return `${end.slice(8) === '15' ? '1ª' : '2ª'} qz ${m}`;
  return dm(end);
};
// Lançamentos com data: folha paga (fim do período da folha), BM (data da medição; o que dele foi pago, quando informado), retrabalho descontado e aditivo
export function laborEvents(c) {
  const ev = [];
  for (const r of c.rows) {
    for (const s of r.sheets) ev.push({ date: s.end_date, kind: 'folha', paid: s.total, text: `${s.code} (${dm(s.start_date)}–${dm(s.end_date)}) paga`, amount: s.total });
    if (r.measured !== null) ev.push({ date: r.measurement.ref_date, kind: 'bm', med: r.measured, paid: r.bm_known || 0, text: `medição de ${fmtDate(r.measurement.ref_date)}${r.sheets.length ? ` (${r.sheets.map(x => x.code).join(', ')})` : ''}${r.measurement.paid_mode && r.paid > 0.004 ? ` · pago ${money(r.bm_paid)}` : ''}`, amount: r.measured });
  }
  for (const e of c.entries) {
    if (e.kind === 'retrabalho' && e.deduct) ev.push({ date: e.ref_date, kind: 'retrabalho', med: -e.amount, text: `descontado · ${e.description}`, amount: -e.amount });
    else if (e.kind === 'retrabalho') ev.push({ date: e.ref_date, kind: 'info', text: `Retrabalho só registrado · ${e.description}`, amount: e.amount, info: true });
    else ev.push({ date: e.ref_date, kind: 'info', text: `Aditivo no contrato · ${e.description}`, amount: e.amount, info: true });
  }
  return ev.sort((a, b) => a.date.localeCompare(b.date));
}
export function autoGran(ev) {
  if (!ev.length) return 'quinzenal';
  const span = (dt(ev.at(-1).date) - dt(ev[0].date)) / 86400e3;
  return span <= 70 ? 'semanal' : span <= 200 ? 'quinzenal' : 'mensal';
}
function laborSeries(c, g) {
  const ev = laborEvents(c);
  const start = { label: 'Início', med: c.start.measured, paid: c.start.paid, events: [], first: true };
  if (!ev.length) return [start];
  const ends = [];
  for (let e = bucketEnd(ev[0].date, g); e <= bucketEnd(ev.at(-1).date, g); e = bucketEnd(addD(e, 1), g)) ends.push(e);
  let med = start.med, paid = start.paid;
  return [start, ...ends.map(end => {
    const ini = bucketStart(end, g);
    const here = ev.filter(x => x.date >= ini && x.date <= end);
    for (const x of here) { med = r2c(med + (x.med || 0)); paid = r2c(paid + (x.paid || 0)); }
    return { label: bucketLabel(end, g), ini, end, med, paid, events: here };
  })];
}
export function laborChart(c, g, W = chartW()) {
  const pts = laborSeries(c, g);
  const H = 270, L = 72, R = 96, T = 16, B = 34;
  const iw = W - L - R, ih = H - T - B;
  // Eixo Y dinâmico: se tudo está bem acima de zero (obra que entrou já em andamento), começa perto do menor valor
  // A linha do valor final do contrato entra na escala (mostra quanto falta, mesmo sem medição)
  const vals = [...pts.flatMap(p => [p.med, p.paid]), c.value];
  const hi = Math.max(...vals), lo = Math.min(...vals);
  let y0 = 0, max = niceTop(hi), ticks = [0, 0.25, 0.5, 0.75, 1].map(f => f * max);
  if (lo > 0 && lo > hi * 0.35) {
    const st = niceTop((hi - lo) / 4 || hi * 0.02);
    y0 = Math.max(0, Math.floor((lo - st * 0.25) / st) * st);
    max = y0 + st * 4;
    while (max < hi) max += st;
    ticks = [];
    for (let t = y0; t <= max + st / 2; t += st) ticks.push(t);
  }
  const x = i => L + (pts.length > 1 ? (i / (pts.length - 1)) * iw : iw / 2);
  const y = v => T + ih - ((Math.min(max, Math.max(y0, v)) - y0) / (max - y0)) * ih;
  // Áreas entre as linhas, cortadas no cruzamento: verde = medido acima (a Charão deve), vermelho = folha acima
  const areas = [];
  const seg = (x1, m1, p1, x2, m2, p2, d) => (Math.abs(d) < 0.005 ? '' : `<path class="${d > 0 ? 'lc-ar-pos' : 'lc-ar-neg'}" d="M${x1},${y(m1)} L${x2},${y(m2)} L${x2},${y(p2)} L${x1},${y(p1)} Z"/>`);
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1], da = a.med - a.paid, db = b.med - b.paid;
    if (da * db < 0) {
      const t = da / (da - db), xm = x(i) + t * (x(i + 1) - x(i)), vm = a.med + t * (b.med - a.med);
      areas.push(seg(x(i), a.med, a.paid, xm, vm, vm, da), seg(xm, vm, vm, x(i + 1), b.med, b.paid, db));
    } else areas.push(seg(x(i), a.med, a.paid, x(i + 1), b.med, b.paid, da + db));
  }
  const line = (k, cls) => `<polyline class="${cls}" points="${pts.map((p, i) => `${x(i).toFixed(1)},${y(p[k]).toFixed(1)}`).join(' ')}"/>`;
  const dots = (k, cls) => pts.map((p, i) => (p.first || p.events.some(e => !e.info) ? `<circle class="${cls}" cx="${x(i)}" cy="${y(p[k])}" r="${pts.length > 30 ? 2.5 : 4}"/>` : '')).join('');
  const last = pts.at(-1), li = pts.length - 1;
  const ly = [y(last.med), y(last.paid)];
  if (Math.abs(ly[0] - ly[1]) < 14) { const mid = (ly[0] + ly[1]) / 2; const up = last.med >= last.paid; ly[0] = mid + (up ? -8 : 8); ly[1] = mid + (up ? 8 : -8); }
  const step = Math.ceil(pts.length / 9);
  const bw = pts.length > 1 ? iw / (pts.length - 1) : iw;
  const svg = `<svg viewBox="0 0 ${W} ${H}" class="ct-svg lc-svg" role="img" aria-label="Medido acumulado e pago nas folhas acumulado por período">
    ${ticks.map(t => `<line class="g-grid" x1="${L}" x2="${W - R}" y1="${y(t)}" y2="${y(t)}"/><text class="g-ytick" x="${L - 8}" y="${y(t) + 4}" text-anchor="end">${BRLs(t)}</text>`).join('')}
    <line class="g-base" x1="${L}" x2="${W - R}" y1="${T + ih}" y2="${T + ih}"/>
    ${areas.join('')}
    <line class="lc-ln-ct" x1="${L}" x2="${W - R}" y1="${y(c.value)}" y2="${y(c.value)}"/>
    <text class="lc-ct-lbl" x="${L + 6}" y="${y(c.value) - 6}">Contrato ${BRLs(c.value)} · falta ${BRLs(Math.max(0, c.value - last.paid))} pelo ${c.start?.paid || c.bm_known ? 'total pago' : 'pago em folha'}</text>
    ${pts.map((p, i) => ((li - i) % step === 0 || i === 0 ? `<text class="g-xtick" x="${x(i)}" y="${H - 12}" text-anchor="middle">${p.label}</text>` : '')).join('')}
    <line class="g-cross" x1="0" x2="0" y1="${T}" y2="${T + ih}" visibility="hidden"/>
    ${line('paid', 'lc-ln-pago')}${line('med', 'lc-ln-med')}
    ${dots('paid', 'lc-dt-pago')}${dots('med', 'lc-dt-med')}
    <text class="g-peak" x="${x(li) + 8}" y="${ly[0] + 4}">${BRLs(last.med)}</text>
    <text class="g-peak" x="${x(li) + 8}" y="${ly[1] + 4}">${BRLs(last.paid)}</text>
    ${pts.map((p, i) => `<rect class="g-hit" data-pt="${i}" x="${x(i) - bw / 2}" y="${T}" width="${bw}" height="${ih}" tabindex="0"/>`).join('')}
  </svg>`;
  return { svg, pts, y0 };
}
// Totais comparáveis (incluem o que já vinha de antes do sistema)
export function laborNums(c) {
  const r = v => Math.round(v * 100) / 100;
  const before = c.start?.paid || 0;
  const bmKnown = c.bm_known || 0; // BM com pagamento informado
  const paidAll = r(c.paid + before + bmKnown);
  const pct = v => (c.value > 0 ? r((v / c.value) * 100) : 0);
  // Comparação no mesmo período: avanço (BM ÷ contrato) × folha paga das folhas já cobertas por medição
  const lastBM = c.rows.filter(x => x.measurement).map(x => x.measurement.ref_date).sort().at(-1) || null;
  const paidToBM = r(before + (c.paid_measured || 0));
  // folha = só o que foi pago nas folhas lançadas; paidAll = tudo o que foi pago (antes da 1ª folha + folhas + o que foi pago dos BMs)
  return { before, folha: r(c.paid), folhaPct: pct(c.paid), paidAll, paidPct: pct(paidAll), medPct: c.measured_pct, diff: r(c.measured_total - paidAll),
    leftPaid: r(c.value - paidAll), leftMed: c.to_measure, sheetsN: c.rows.reduce((a, x) => a + x.sheets.length, 0),
    lastBM, paidToBM, paidToBMPct: pct(paidToBM), leftBMPaid: r(c.value - paidToBM), gapPts: r(pct(paidToBM) - (c.measured_pct || 0)),
    hasBM: !!lastBM || c.prior_measured > 0 };
}
// Linha do pago no gráfico: acumula também o que foi pago antes da 1ª folha do sistema
export const paidLine = c => (c.start?.paid || c.bm_known ? `Total pago (${[c.start?.paid ? `antes da ${c.start_sheet?.code || 'conta'}` : '', 'folhas', c.bm_known ? 'BMs' : ''].filter(Boolean).join(' + ')})` : 'Pago nas folhas');
// Destaque: pagamento de folha × o que o fornecedor mediu, com a diferença e o saldo do fornecedor
export function laborHighlight(c) {
  const n = laborNums(c);
  const w = v => Math.min(100, Math.max(0, v));
  return html`<div class="lc-hl">
    <div class="lc-hl-col lc-hl-pago"><span class="lc-hl-l">Pago em folha</span><b class="lc-hl-v">${money(n.folha)}</b>
      <small>${pctTxt(n.folhaPct)} do contrato · ${n.sheetsN} folha(s)${n.before ? ` · fora ${money(n.before)} pagos antes da ${c.start_sheet?.code || 'conta'}` : ''}${c.bm_known ? ` · fora ${money(c.bm_known)} pagos nos BMs` : ''}</small>
      <div class="lc-hl-bar"><span style="width:${w(n.folhaPct)}%"></span></div></div>
    <div class="lc-hl-col lc-hl-med"><span class="lc-hl-l">Medido pelo fornecedor</span><b class="lc-hl-v">${money(c.measured_total)}</b>
      <small>${pctTxt(n.medPct)} do contrato${c.pending ? ` · ${money(c.pending)} de folha ainda sem medição` : ''}</small>
      <div class="lc-hl-bar"><span style="width:${w(n.medPct)}%"></span></div></div>
    <div class="lc-hl-res ${saldoCls(n.diff)}">
      <div><span class="lc-hl-l">${n.before || c.bm_known ? `Medido − total pago (${money(n.paidAll)})` : 'Medido − pago em folha'}</span><b>${signed(n.diff)}</b>
        <small>${n.diff < -0.004 ? 'foi pago mais do que o fornecedor mediu' : n.diff > 0.004 ? 'o fornecedor mediu mais do que foi pago' : 'pago e medido iguais'}</small></div>
      ${c.deducted ? html`<div><span class="lc-hl-l">Retrabalhos descontados</span><b class="lc-neg">${signed(-c.deducted)}</b><small>falhas do fornecedor pagas pelo cliente</small></div>` : ''}
      <div class="lc-hl-sal ${saldoCls(c.balance)}"><span class="lc-hl-l">Saldo do fornecedor</span><b>${signed(c.balance)}</b><small>${saldoTxt(c.balance)}</small></div>
    </div></div>`;
}
// Saldo contratual até a última medição: pelo medido (avanço = BM ÷ contrato) e pela folha paga no mesmo período,
// com a comparação avanço × folha. Folhas depois da última medição ficam à parte (aguardando BM).
const bmDate = n => (n.lastBM ? fmtDate(n.lastBM) : n.hasBM ? 'medição anterior ao sistema' : 'sem medição ainda');
// Avanço medido (BM ÷ contrato) × tudo o que já foi pago (antes do sistema + todas as folhas, inclusive as ainda sem BM)
export function laborAvCompare(c, n = laborNums(c)) {
  const w = v => Math.min(100, Math.max(0, v));
  const gap = r2m(n.paidPct - (n.medPct || 0));
  const pts = v => `${String(Math.round(v * 10) / 10).replace('.', ',')} ${Math.abs(v) === 1 ? 'ponto' : 'pontos'}`;
  const gapTxt = Math.abs(gap) < 0.05 ? 'Pago igual ao avanço medido' : gap > 0 ? `Pago acima do avanço medido: ${pts(gap)} do contrato a mais` : `Pago abaixo do avanço medido: ${pts(-gap)} do contrato a menos`;
  const parts = [n.before ? `${money(n.before)} antes da ${c.start_sheet?.code || 'conta'}` : '', c.paid ? `${money(c.paid)} em ${n.sheetsN} folha(s)` : '', c.bm_known ? `${money(c.bm_known)} nos BMs` : ''].filter(Boolean).join(' + ');
  return html`<h4 class="fr-h4 lc-av-h">Avanço medido × pago até hoje (última medição: ${bmDate(n)})</h4>
    <div class="lc-av ${gap > 0.05 ? 'is-over' : gap < -0.05 ? 'is-under' : ''}">
      <div class="lc-av-row"><span>Avanço medido (BM ÷ contrato)</span><div class="lc-av-bar lc-av-med"><i style="width:${w(n.medPct)}%"></i></div><b>${pctTxt(n.medPct)}</b></div>
      <div class="lc-av-row"><span>Pago até hoje, com as folhas ÷ contrato</span><div class="lc-av-bar lc-av-pago"><i style="width:${w(n.paidPct)}%"></i></div><b>${pctTxt(n.paidPct)}</b></div>
      <p class="lc-av-res"><b>${gapTxt}</b>${Math.abs(gap) >= 0.05 ? ` (${signed(n.diff)} entre medido e pago)` : ''}</p>
      ${parts ? html`<p class="small muted lc-av-note">Pago até hoje: ${parts}${c.pending ? (Math.abs(c.pending - c.paid) < 0.01 ? ', todas ainda sem BM' : ` (${money(c.pending)} em ${c.pending_sheets} folha(s) ainda sem BM)`) : ''}.</p>` : ''}
    </div>`;
}
const r2m = v => Math.round(v * 100) / 100;
const signedOrMoney = v => (v < -0.004 ? signed(v) : money(v));
export const SALDO_OPTS = [[0, 'Não entra no saldo contratual'], [1, 'Soma ao saldo contratual (+)'], [-1, 'Subtrai do saldo contratual (−)']];
// Final: saldo contratual (o contrato e o que ainda falta, pelo medido e pelo pago em folha) e a previsão de prazo
export function laborSaldoBlock(c) {
  const n = laborNums(c);
  const p = c.projection;
  return laborContractOnly(c, html`
    ${laborAvCompare(c, n)}
    ${p && howLong(p) ? html`<p class="lc-sc-prev">${icon('calendar')}<span>No ritmo da última folha (${p.base}: ${money(p.per_day)} pago por dia), o saldo a medir dá para mais ou menos <b>${howLong(p)}</b> de obra${p.end_date ? html`, até por volta de <b>${fmtDate(p.end_date)}</b>` : ''}.</span></p>` : ''}
    ${c.noted ? html`<p class="small muted lc-sc-note">Retrabalhos só registrados (não descontados do fornecedor): ${money(c.noted)}.</p>` : ''}`);
}
// Status do contrato (resumo, sem o detalhe das medições): valor pago = medição + folha; saldo contratual = contrato − valor pago.
// Linhas de folha sinalizadas como fora do contrato não entram.
// Folha = só o pago nas folhas lançadas (o "pago antes" do encontro de contas é a própria medição anterior e não entra de novo)
export const laborStatus = (c, n = laborNums(c)) => {
  const folha = r2m(c.paid || 0);
  const bm = r2m(c.bm_paid ?? c.measured_total); // o que foi pago nas medições (só o saldo ou integral, conforme informado em cada BM)
  const paid = r2m(bm + folha);
  const adjust = r2m(c.saldo_adjust || 0);
  return { folha, bm, bmPct: c.value > 0 ? r2m((bm / c.value) * 100) : 0, folhaPct: c.value > 0 ? r2m((folha / c.value) * 100) : 0, paid, adjust, items: c.saldo_items || [], left: r2m(c.value - paid + adjust), pct: c.value > 0 ? r2m((paid / c.value) * 100) : 0 };
};
export const offNote = c => (c.off_contract > 0.004 ? html`<p class="small muted lc-sc-note">Não entram na conta: ${money(c.off_contract)} de linhas das folhas sinalizadas como fora do contrato.</p>` : '');
export function laborContractOnly(c, tail = '') {
  const n = laborNums(c);
  const st = laborStatus(c, n);
  const adds = c.entries.filter(e => e.kind === 'aditivo');
  const neg = st.left < -0.004;
  return html`<div class="lc-sc">
    <table class="lc-sc-t lc-st-t"><tbody>
      <tr class="lc-sc-sub"><td>Valor do contrato${adds.length ? ` (original ${money(c.total)} + ${adds.length} aditivo(s) ${signed(c.additions)})` : ''}</td><td class="num">${money(c.value)}</td></tr>
      <tr><td>Valor pago em medição (até ${n.lastBM ? fmtDate(n.lastBM) : 'a data'} · ${pctTxt(st.bmPct)} do contrato)${c.prior_measured ? ` · inclui ${money(c.prior_measured)} antes da ${c.start_sheet?.code || 'conta'}` : ''}</td><td class="num">${money(st.bm)}</td></tr>
      <tr><td>Valor pago em folha (${n.sheetsN} folha(s) · ${pctTxt(st.folhaPct)} do contrato)</td><td class="num">${money(st.folha)}</td></tr>
      <tr class="lc-sc-sub"><td>= Valor pago (medição + folha · ${pctTxt(st.pct)} do contrato)</td><td class="num">${money(st.paid)}</td></tr>
      ${st.items.length ? html`<tr class="lc-sc-sub"><td>Contrato − valor pago</td><td class="num">${signedOrMoney(r2m(c.value - st.paid))}</td></tr>
      ${st.items.map(x => html`<tr class="lc-sc-det"><td>&nbsp;&nbsp;${x.saldo > 0 ? '+' : '−'} ${x.kind_label} · ${fmtDate(x.ref_date)} · ${x.description}${x.status === 'quitada' ? ' (quitada)' : ''}</td><td class="num">${signed(x.value)}</td></tr>`)}
      <tr><td>± Ajustes no saldo contratual (${st.items.length})</td><td class="num">${signed(st.adjust)}</td></tr>` : ''}
    </tbody></table>
    <div class="lc-sc-big lc-sc-one">
      <div class="${neg ? 'lc-neg' : ''}"><span>Saldo contratual</span><b>${neg ? signed(st.left) : money(st.left)}</b>
        <small>contrato ${money(c.value)} − valor pago ${money(st.paid)} (medição ${money(st.bm)} + folha ${money(st.folha)})${st.items.length ? ` ${st.adjust < 0 ? '−' : '+'} ajustes ${money(Math.abs(st.adjust))}` : ''}</small></div>
    </div>
    ${laborPaidBreak(c, n, st)}
    ${tail}
    ${offNote(c)}
  </div>`;
}
// Valor pago destrinchado: o que foi pago em folha e o que foi pago em medição (ao fornecedor), por folha/medição
function laborPaidBreak(c, n, st) {
  const rows = c.rows.filter(x => x.paid > 0.004 || (x.measured || 0) > 0.004);
  const prior = (c.prior_measured || 0) > 0.004;
  if (!rows.length && !prior) return '';
  const w = v => (st.paid > 0 ? Math.max(0, Math.min(100, (v / st.paid) * 100)) : 0);
  const label = x => (x.sheets.length ? x.sheets.map(y => y.code).join(', ') : 'Medição avulsa');
  return html`<div class="lc-pb">
    <h4 class="fr-h4">Valor pago destrinchado: folha × medição</h4>
    <div class="lc-pb-bar" role="img" aria-label="Folha ${pctTxt(w(st.folha))}, medição ${pctTxt(w(st.bm))} do valor pago">
      <span class="lc-pb-f" style="width:${w(st.folha)}%"></span><span class="lc-pb-m" style="width:${w(st.bm)}%"></span></div>
    <p class="small lc-pb-leg"><i class="lc-pb-f"></i>Pago em folha ${money(st.folha)} (${pctTxt(w(st.folha))}) <i class="lc-pb-m"></i>Pago em medição ${money(st.bm)} (${pctTxt(w(st.bm))})</p>
    <div class="table-wrap"><table class="r-table lc-pb-t"><thead><tr><th>Folha / medição</th><th>Período</th><th class="num">Pago em folha</th><th class="num">Valor do BM</th><th class="num">Pago no BM</th><th class="num">Total pago</th></tr></thead><tbody>
      ${prior ? html`<tr><td><b>Antes da ${c.start_sheet?.code || 'conta'}</b></td><td class="small">medição anterior</td><td class="num muted">—</td><td class="num">${money(c.prior_measured || 0)}</td><td class="num">${money(c.prior_measured || 0)}</td><td class="num">${money(c.prior_measured || 0)}</td></tr>` : ''}
      ${rows.map(x => html`<tr><td class="nowrap"><b>${label(x)}</b></td><td class="small nowrap">${fmtDate(x.start_date).slice(0, 5)}${x.end_date !== x.start_date ? ` a ${fmtDate(x.end_date).slice(0, 5)}` : ''}${x.measurement ? html`<br><span class="muted">BM ${fmtDate(x.measurement.ref_date)}</span>` : ''}</td>
        <td class="num">${money(x.paid)}</td><td class="num">${x.measured === null ? html`<span class="muted">aguardando BM</span>` : money(x.measured)}</td>
        <td class="num">${x.measured === null ? html`<span class="muted">—</span>` : html`${money(x.bm_paid)}${x.mode_missing ? html`<br><span class="small lc-neg-t">informar como foi pago</span>` : x.duplicated ? html`<br><span class="small lc-neg-t">integral · ${money(x.duplicated)} em duplicidade</span>` : x.measurement.paid_mode && x.paid > 0.004 ? html`<br><span class="small muted">só o saldo</span>` : ''}`}</td><td class="num">${money(x.paid + x.bm_paid)}</td></tr>`)}
      <tr class="fr-sum"><td colspan="2">Total</td><td class="num">${money(st.folha)}</td><td class="num">${money(c.measured_total)}</td><td class="num">${money(st.bm)}</td><td class="num">${money(st.paid)}</td></tr>
    </tbody></table></div>
    ${c.duplicated ? html`<p class="small lc-neg-t">Pago em duplicidade (BM integral sobre período com folha): <b>${money(c.duplicated)}</b>.</p>` : ''}
  </div>`;
}
function laborResumo(c) {
  const g = lcGran || autoGran(laborEvents(c));
  const ch = c.rows.length || c.entries.length ? laborChart(c, g) : null;
  const n = laborNums(c);
  return html`<section class="card section lc-card lc-resumo"><div class="card-head">
      <h2>${icon('dashboard')}<span class="lc-title"><span>Resumo do contrato de mão de obra</span><small>Fornecedor: ${c.supplier}${c.supplier_doc ? ` · ${c.supplier_doc}` : ''}</small></span></h2></div>
    <div class="lc-kpis">
      <div><span>Contrato</span><b>${money(c.value)}</b><small>${c.additions ? `${money(c.total)} + aditivos` : 'sem aditivos'}</small></div>
      <div class="lc-kp-pago"><span>Pago em folha</span><b>${money(n.folha)}</b><small>${pctTxt(n.folhaPct)} do contrato · ${n.sheetsN} folha(s)</small></div>
      <div class="lc-kp-med"><span>Medido</span><b>${money(c.measured_total)}</b><small>${pctTxt(n.medPct)} do contrato</small></div>
      <div class="lc-sal ${saldoCls(c.balance)}"><span>Saldo do fornecedor</span><b>${signed(c.balance)}</b><small>${saldoTxt(c.balance)}</small></div>
      ${(() => { const st = laborStatus(c, n); return html`<div class="${st.left < -0.004 ? 'lc-sal lc-neg' : ''}"><span>Saldo contratual</span><b>${st.left < -0.004 ? signed(st.left) : money(st.left)}</b><small>contrato − valor pago ${money(st.paid)} (medição + folha)</small></div>`; })()}
    </div>
    <div class="card-body lc-body">
      ${c.mode_missing ? html`<div class="lc-say lc-warn">${icon('alert')}<span>${c.mode_missing === 1 ? '1 BM tem' : `${c.mode_missing} BMs têm`} folha no mesmo período e ainda não ${c.mode_missing === 1 ? 'diz' : 'dizem'} como ${c.mode_missing === 1 ? 'foi pago' : 'foram pagos'}. Até informar, o saldo contratual considera o BM pago por inteiro.<br>${c.rows.filter(x => x.mode_missing).map(x => html`<button type="button" class="btn btn-ghost btn-sm" data-meas-ed="${x.measurement.id}">${icon('edit')}BM de ${fmtDate(x.measurement.ref_date)}</button> `)}</span></div>` : ''}
      <h3 class="fm-subh lc-hl-h">Pagamento de folha × medição do fornecedor</h3>
      ${laborHighlight(c)}
      ${ch ? html`<div class="lc-chart-head"><h3 class="fm-subh">Acumulado: medido × ${c.start?.paid || c.bm_known ? 'total pago' : 'pago nas folhas'}</h3>
          <div class="chips lc-gran" role="group" aria-label="Período do gráfico">${Object.entries(GRAN).map(([k, l]) => html`<button type="button" class="chip" data-lc-gran="${k}" aria-pressed="${k === g}">${l}</button>`)}</div></div>
        <ul class="ct-legend lc-legend2"><li><i class="ln-key lc-k-med"></i>Medido (− retrabalhos descontados)</li><li><i class="ln-key lc-k-pago"></i>${paidLine(c)}</li><li><i class="ln-key lc-k-ct"></i>Valor final do contrato</li>
          <li><i class="lc-k-area lc-ar-pos"></i>Medido acima (a Charão deve)</li><li><i class="lc-k-area lc-ar-neg"></i>Pago acima da medição</li></ul>
        <div class="ct-chart-box lc-chart">${raw(ch.svg)}<div class="ct-tip lc-tip" hidden></div></div>
        <p class="hint lc-hint">Passe o mouse (ou toque) num ponto para ver as folhas, BMs e retrabalhos daquele período. A folha entra na data de fim do período dela; o BM, na data da medição.${ch.y0 ? ` O eixo vertical começa em ${BRLs(ch.y0)} (não em zero) para mostrar melhor a diferença.` : ''}</p>`
        : html`<p class="muted">O gráfico aparece com a primeira folha da obra. Lance a medição do fornecedor dentro de cada folha.</p>`}
    </div></section>`;
}
// Card final da tela: saldo contratual
function laborSaldoCard(c) {
  return html`<section class="card section lc-card lc-final-card"><div class="card-head"><h2>${icon('contract')}Saldo contratual</h2></div>
    <div class="card-body">${laborSaldoBlock(c)}</div></section>`;
}
function laborContractCard(c) {
  const add = c.entries.filter(e => e.kind === 'aditivo');
  return html`<section class="card section lc-card"><div class="card-head"><h2>${icon('contract')}Contrato e aditivos</h2>
      <button type="button" class="btn btn-ghost btn-sm" data-lc-new="aditivo">${icon('plus')}Novo aditivo</button>
      <button type="button" class="btn btn-ghost btn-sm" data-lc-edit>${icon('edit')}Editar contrato</button></div>
    <div class="lc-rt"><table class="fc-table lc-ct-table"><thead><tr><th>Data</th><th>Descrição</th><th class="num">Valor</th><th></th></tr></thead><tbody>
      <tr><td data-label="Data">—</td><td data-label="Descrição" class="lc-wide"><b>Contrato original</b> · ${c.supplier}${c.notes ? html`<small class="lc-sub">${c.notes}</small>` : ''}</td><td data-label="Valor" class="num">${money(c.total)}</td><td class="lc-act"></td></tr>
      ${add.map(e => html`<tr><td data-label="Data">${fmtDate(e.ref_date)}</td><td data-label="Descrição" class="lc-wide">Aditivo · ${e.description}${e.files.length ? html`<span class="lc-sub fm-files">${e.files.map(laborFile)}</span>` : ''}</td>
        <td data-label="Valor" class="num">${signed(e.amount)}</td><td class="lc-act"><button type="button" class="icon-btn" data-lc-ed="${e.id}" aria-label="Editar aditivo">${icon('edit')}</button></td></tr>`)}
    </tbody><tfoot><tr class="lc-tot"><td class="lc-hide-s"></td><td data-label="" class="lc-wide">Valor atualizado do contrato</td><td data-label="Total" class="num">${money(c.value)}</td><td class="lc-act"></td></tr></tfoot></table></div></section>`;
}
function laborReworkCard(c) {
  const rw = c.entries.filter(e => e.kind === 'retrabalho');
  return html`<section class="card section lc-card"><div class="card-head"><h2>${icon('alert')}Retrabalhos e gastos extras do fornecedor</h2>
      <button type="button" class="btn btn-ghost btn-sm" data-lc-new="retrabalho">${icon('plus')}Novo retrabalho</button></div>
    ${rw.length ? html`<div class="lc-rt"><table class="fc-table lc-ct-table"><thead><tr><th>Data</th><th>O que aconteceu</th><th class="num">Valor</th><th>Desconta do fornecedor?</th><th></th></tr></thead><tbody>
      ${rw.map(e => html`<tr><td data-label="Data">${fmtDate(e.ref_date)}</td><td data-label="O que aconteceu" class="lc-wide">${e.description}${e.files.length ? html`<span class="lc-sub fm-files">${e.files.map(laborFile)}</span>` : ''}</td><td data-label="Valor" class="num">${money(e.amount)}${e.saldo ? html`<small class="lc-sub">${e.saldo > 0 ? 'soma' : 'subtrai'} no saldo contratual</small>` : ''}</td>
        <td data-label="Desconta do fornecedor?"><label class="switch lc-ded"><input type="checkbox" data-lc-ded="${e.id}" ${e.deduct ? 'checked' : ''}>${e.deduct ? 'Sim' : 'Não'}</label></td>
        <td class="lc-act"><button type="button" class="icon-btn" data-lc-ed="${e.id}" aria-label="Editar retrabalho">${icon('edit')}</button></td></tr>`)}
    </tbody><tfoot><tr class="lc-tot"><td class="lc-hide-s"></td><td data-label="" class="lc-wide">Descontado do fornecedor${c.noted ? html` <small>(+ ${money(c.noted)} só registrado)</small>` : ''}</td><td data-label="Total" class="num">${money(c.deducted)}</td><td class="lc-hide-s"></td><td class="lc-act"></td></tr></tfoot></table></div>`
      : html`<p class="muted card-body">Gasto pago pelo cliente por falha do fornecedor. Marque "desconta do fornecedor" quando for válido; aí o valor sai do saldo dele.</p>`}</section>`;
}
// Ajustes no saldo contratual: lançamentos (retrabalhos, ajustes) e dívidas anteriores que somam ou subtraem do saldo
function laborAdjustCard(c) {
  const items = c.saldo_items || [];
  return html`<section class="card section lc-card"><div class="card-head"><h2>${icon('plus')}Ajustes no saldo contratual</h2>
      <button type="button" class="btn btn-ghost btn-sm" data-lc-new="ajuste">${icon('plus')}Novo ajuste</button></div>
    ${items.length ? html`<div class="lc-rt"><table class="fc-table lc-ct-table"><thead><tr><th>Data</th><th>Origem e motivo</th><th class="num">No saldo</th><th></th></tr></thead><tbody>
      ${items.map(x => html`<tr><td data-label="Data">${fmtDate(x.ref_date)}</td><td data-label="Origem e motivo" class="lc-wide"><b>${x.kind_label}</b>${x.status === 'quitada' ? ' · quitada' : ''}<small class="lc-sub">${x.description}</small></td>
        <td data-label="No saldo" class="num ${x.value < 0 ? 'lc-neg-t' : 'lc-pos-t'}">${signed(x.value)}</td>
        <td class="lc-act">${x.source === 'divida' ? html`<button type="button" class="icon-btn" data-debt-ed="${x.id}" aria-label="Editar dívida anterior">${icon('edit')}</button>` : html`<button type="button" class="icon-btn" data-lc-ed="${x.id}" aria-label="Editar lançamento">${icon('edit')}</button>`}</td></tr>`)}
    </tbody><tfoot><tr class="lc-tot"><td class="lc-hide-s"></td><td data-label="" class="lc-wide">Total dos ajustes no saldo</td><td data-label="Total" class="num">${signed(c.saldo_adjust)}</td><td class="lc-act"></td></tr></tfoot></table></div>`
      : html`<p class="muted card-body">Acréscimos ou descontos no saldo contratual. Use "Novo ajuste" ou marque, no retrabalho ou na dívida anterior (em "Outros controles da obra"), se ele soma ou subtrai do saldo.</p>`}</section>`;
}
// Folhas da obra em tabela, com o que foi pago, a medição do fornecedor e os totais (em tela estreita, cada folha vira um bloco)
function laborSheetsTable(c, sheets) {
  const byId = new Map();
  for (const r of c.rows) r.sheets.forEach((x, i) => byId.set(x.id, { r, first: i === 0, n: r.sheets.length }));
  const list = [...sheets].sort((a, b) => a.start_date.localeCompare(b.start_date) || a.id - b.id);
  const inC = list.filter(s => byId.has(s.id));
  const tot = { paid: inC.reduce((a, s) => a + s.totals.total, 0), client: inC.reduce((a, s) => a + s.totals.client, 0), diarias: inC.reduce((a, s) => a + s.diarias, 0) };
  return html`<div class="lc-rt lc-sheets"><table class="fc-table lc-sh-table"><thead><tr><th>Folha</th><th>Período</th><th>Situação</th><th class="num">Diárias</th><th class="num">Pago na folha</th><th class="num">Medido</th><th class="num">Diferença</th><th class="num">Saldo acumulado</th><th>Pagamento</th></tr></thead>
    <tbody>${list.map(s => {
      const k = byId.get(s.id);
      const r = k?.r;
      return html`<tr class="${!k ? 'lc-out' : r.measured === null ? 'lc-row-wait' : ''}"><td class="lc-key"><a href="#/campo/${s.id}"><b>${s.code}</b></a> <span class="lc-key-per">${dm(s.start_date)}–${dm(s.end_date)}</span></td>
        <td data-label="Período" class="lc-hide-s">${dm(s.start_date)}–${dm(s.end_date)}</td><td data-label="Situação">${stTag(s.status)}</td>
        <td data-label="Diárias" class="num">${n2(s.diarias)}</td><td data-label="Pago na folha" class="num">${money(s.totals.total)}</td>
        ${!k ? html`<td data-label="Medição" class="num muted" colspan="3">antes do contrato</td>`
          : r.measured === null ? html`<td data-label="Medido" class="num"><a href="#/campo/${s.id}" class="lc-wait-link">aguardando</a></td><td data-label="Diferença" class="num">—</td><td data-label="Saldo acumulado" class="num ${saldoCls(r.diff_acc)}">${signed(r.diff_acc)}</td>`
          : k.n > 1 && !k.first ? html`<td data-label="Medido" class="num muted" colspan="2">mesma medição da ${r.sheets[0].code}</td><td class="num lc-hide-s"></td>`
          : html`<td data-label="Medido" class="num">${money(r.measured)}${k.n > 1 ? html`<small class="lc-sub">cobre ${r.sheets.map(x => x.code).join(', ')}</small>` : ''}</td><td data-label="Diferença" class="num ${saldoCls(r.diff)}">${signed(r.diff)}</td><td data-label="Saldo acumulado" class="num ${saldoCls(r.diff_acc)}">${signed(r.diff_acc)}</td>`}
        <td data-label="Pagamento">${payerTag(s)} ${payTag(s.payment)}</td></tr>`;
    })}</tbody>
    <tfoot><tr class="lc-tot"><td class="lc-key" colspan="3">Total no contrato (${inC.length} folha${inC.length === 1 ? '' : 's'})</td><td data-label="Diárias" class="num">${n2(tot.diarias)}</td><td data-label="Pago na folha" class="num">${money(tot.paid)}</td>
      <td data-label="Medido" class="num">${money(c.measured)}</td><td data-label="Medido − pago" class="num ${saldoCls(c.measured - c.paid)}">${signed(c.measured - c.paid)}</td><td class="num lc-hide-s"></td><td data-label="Cliente pagou" class="${tot.client ? '' : 'lc-hide-s'}">${tot.client ? money(tot.client) : ''}</td></tr></tfoot></table></div>`;
}
function bindLaborChart(root, c, render) {
  root.querySelectorAll('[data-lc-gran]').forEach(b => b.addEventListener('click', () => { lcGran = b.dataset.lcGran; render(); }));
  const box = root.querySelector('.lc-chart');
  if (!box) return;
  const tip = box.querySelector('.ct-tip'), cross = box.querySelector('.g-cross');
  const pts = laborSeries(c, lcGran || autoGran(laborEvents(c)));
  const ICON = { folha: 'Folha', bm: 'BM', retrabalho: 'Retrabalho', info: '' };
  const show = r => {
    const p = pts[Number(r.dataset.pt)];
    const cx = Number(r.getAttribute('x')) + Number(r.getAttribute('width')) / 2;
    cross.setAttribute('x1', cx); cross.setAttribute('x2', cx); cross.setAttribute('visibility', 'visible');
    const d = p.med - p.paid;
    tip.innerHTML = html`<div class="ct-tip-h">${p.first ? 'Início do contrato' : `${p.label} · ${dm(p.ini)} a ${dm(p.end)}`}</div>
      <div class="ct-tip-r"><i class="ln lc-k-med"></i><b>${money(p.med)}</b><span>medido acumulado</span></div>
      <div class="ct-tip-r"><i class="ln lc-k-pago"></i><b>${money(p.paid)}</b><span>pago acumulado</span></div>
      <div class="ct-tip-r"><i class="ln" style="background:transparent"></i><b class="${saldoCls(d)}">${signed(d)}</b><span>${d < -0.004 ? 'pago acima da medição' : d > 0.004 ? 'medido acima' : 'empatado'}</span></div>
      ${p.first ? (c.prior_measured || c.prior_balance ? html`<div class="lc-tip-ev"><span>Já medido e saldo de antes da ${c.start_sheet?.code || 'conta'}</span></div>` : '')
        : html`<div class="lc-tip-sub">Neste período</div>${p.events.length ? p.events.map(e => html`<div class="lc-tip-ev ${e.info ? 'is-info' : ''}"><span>${ICON[e.kind] ? html`<em>${ICON[e.kind]}</em> ` : ''}${e.text.length > 70 ? `${e.text.slice(0, 68)}…` : e.text}</span><b>${e.kind === 'folha' ? money(e.amount) : signed(e.amount)}</b></div>`)
          : html`<div class="lc-tip-ev is-info"><span>nenhum lançamento</span></div>`}`}`.toString();
    tip.hidden = false;
    const br = box.getBoundingClientRect(), rr = r.getBoundingClientRect();
    tip.style.left = `${Math.min(br.width - tip.offsetWidth - 4, Math.max(4, rr.left - br.left + rr.width / 2 + 12))}px`;
  };
  box.querySelectorAll('.g-hit').forEach(r => { r.addEventListener('pointerenter', () => show(r)); r.addEventListener('focus', () => show(r)); r.addEventListener('click', () => show(r)); });
  box.addEventListener('pointerleave', () => { tip.hidden = true; cross.setAttribute('visibility', 'hidden'); });
}
function laborForm(L, obra, done) {
  const c = L.contract;
  const mid = !!c?.start_sheet;
  let del = false;
  setTimeout(() => {
    const box = document.querySelector('.sheet .lc-form');
    if (!box) return;
    const sync = () => { box.querySelector('.lc-mid').hidden = !box.querySelector('[name=midway]').checked; };
    box.querySelector('[name=midway]').addEventListener('change', sync); sync();
    box.querySelector('[data-lc-del]')?.addEventListener('click', () => { del = true; box.closest('.sheet').querySelector('[data-close]').click(); });
  }, 60);
  return sheet({
    title: c ? 'Contrato de mão de obra' : 'Cadastrar contrato de mão de obra', wide: true, submitLabel: 'Salvar contrato',
    body: html`<div class="lc-form">
      <div class="form-row"><div class="field"><label class="req" for="lc-s">Fornecedor</label><input type="text" id="lc-s" name="supplier" maxlength="160" required list="lc-sup" value="${c?.supplier || ''}" placeholder="Empresa ou pessoa contratada">
          <datalist id="lc-sup">${(L.suppliers || []).map(v => html`<option value="${v}">`)}</datalist></div>
        <div class="field"><label for="lc-d">CPF/CNPJ</label><input type="text" id="lc-d" name="supplier_doc" maxlength="30" value="${c?.supplier_doc || ''}"></div></div>
      <div class="field"><label class="req" for="lc-t">Valor do contrato (R$)</label><input type="number" id="lc-t" name="total" step="0.01" min="0" inputmode="decimal" required value="${c ? c.total : ''}">
        <span class="hint">Se o valor mudar depois, lance um aditivo.</span></div>
      <label class="switch"><input type="checkbox" name="midway" ${mid ? 'checked' : ''}>A obra já começou antes do sistema</label>
      <div class="lc-mid" hidden>
        <div class="field"><label class="req" for="lc-st">A conta começa na folha</label><select id="lc-st" name="start_sheet_id">${L.sheets_options.length ? '' : html`<option value="">(ainda não há folhas)</option>`}
          ${[...L.sheets_options].reverse().map(o => html`<option value="${o.id}" ${c?.start_sheet?.id === o.id ? 'selected' : ''}>${o.code} · ${dm(o.start_date)} a ${dm(o.end_date)}</option>`)}</select></div>
        <div class="form-row"><div class="field"><label for="lc-pm">Já medido antes (R$)</label><input type="number" id="lc-pm" name="prior_measured" step="0.01" min="0" inputmode="decimal" value="${c?.prior_measured || ''}"></div>
          <div class="field"><label for="lc-pb">Saldo do fornecedor até ali (R$)</label><input type="number" id="lc-pb" name="prior_balance" step="0.01" inputmode="decimal" value="${c?.prior_balance || ''}">
            <span class="hint">Positivo: a Charão devia a ele. Negativo: ele tinha recebido a mais.</span></div></div>
      </div>
      <div class="field"><label for="lc-n">Observações</label><textarea id="lc-n" name="notes" rows="2" maxlength="1000">${c?.notes || ''}</textarea></div>
      ${c ? html`<button type="button" class="btn btn-ghost btn-sm pf-danger" data-lc-del>${icon('trash')}Remover contrato</button>` : ''}
    </div>`,
    async onSubmit(f) {
      const m = !!f.midway;
      if (m && !f.start_sheet_id) throw new Error('Escolha a folha em que a conta começa (crie a folha antes, se ainda não existe).');
      const r = await api('/field/labor', { method: 'PUT', body: { project_id: obra, supplier: f.supplier, supplier_doc: f.supplier_doc, total: f.total, notes: f.notes,
        start_sheet_id: m ? f.start_sheet_id : null, prior_measured: m ? f.prior_measured : 0, prior_balance: m ? f.prior_balance : 0 } });
      toast('Contrato de mão de obra salvo.');
      return r;
    },
  }).then(async r => {
    if (!del) return done(!!r);
    if (!await confirmSheet('Remover contrato de mão de obra', 'Remover o contrato, os aditivos e os retrabalhos? As folhas e as medições continuam.', 'Remover', true)) return done(false);
    try { await api(`/field/labor/${obra}`, { method: 'DELETE' }); toast('Contrato removido.'); done(true); } catch (ex) { toast(ex.message, 'error'); done(false); }
  });
}
function laborEntryForm(obra, supplier, kind, e, done) {
  const rw = kind === 'retrabalho', aj = kind === 'ajuste';
  const NAME = { aditivo: 'aditivo', retrabalho: 'retrabalho / gasto extra', ajuste: 'ajuste no saldo contratual' };
  let del = false;
  setTimeout(() => {
    const box = document.querySelector('.sheet .le-form');
    if (!box) return;
    box.querySelectorAll('[data-le-rmf]').forEach(b => b.addEventListener('click', async () => {
      try { await api(`/field/labor-entries/${e.id}/files/${b.dataset.leRmf}`, { method: 'DELETE' }); b.parentElement.remove(); toast('Anexo removido.'); } catch (ex) { toast(ex.message, 'error'); }
    }));
    box.querySelector('[data-le-del]')?.addEventListener('click', () => { del = true; box.closest('.sheet').querySelector('[data-close]').click(); });
  }, 60);
  return sheet({
    title: `${e ? 'Editar' : 'Lançar'} ${NAME[kind]}`, wide: true, submitLabel: e ? 'Salvar' : 'Lançar',
    body: html`<div class="le-form lc-form">
      <p class="muted" style="margin:0">${aj ? 'Acréscimo ou desconto no saldo contratual (ex.: dívida acertada fora das folhas, desconto combinado, multa, crédito do fornecedor…).' : rw ? `Gasto pago pelo cliente por falha de ${supplier} (refazer serviço, material perdido, outra equipe…).` : `Aumento do valor do contrato a favor de ${supplier}. Para redução, use valor negativo.`}</p>
      <div class="form-row"><div class="field"><label class="req" for="le-v">Valor (R$)</label><input type="number" id="le-v" name="amount" step="0.01" ${rw || aj ? 'min="0"' : ''} inputmode="decimal" required value="${e ? e.amount : ''}"></div>
        <div class="field"><label class="req" for="le-d">Data</label><input type="date" id="le-d" name="ref_date" required value="${e?.ref_date || todayISO()}"></div></div>
      ${rw || aj ? html`<div class="field"><label class="${aj ? 'req' : ''}" for="le-s">No saldo contratual</label><select id="le-s" name="saldo" ${aj ? 'required' : ''}>${aj ? html`<option value="">Escolha…</option>` : ''}${SALDO_OPTS.filter(([v]) => !aj || v).map(([v, l]) => html`<option value="${v}" ${e && e.saldo === v ? 'selected' : ''}>${l}</option>`)}</select></div>` : ''}
      <div class="field"><label class="req" for="le-t">${aj ? 'Motivo do ajuste' : rw ? 'O que aconteceu' : 'Motivo do aditivo'}</label><textarea id="le-t" name="description" rows="3" maxlength="1000" required>${e?.description || ''}</textarea></div>
      ${rw ? html`<label class="switch"><input type="checkbox" name="deduct" ${e?.deduct ? 'checked' : ''}>Válido para desconto do fornecedor</label>
        <span class="hint">Marcado, o valor sai do saldo do fornecedor. Desmarcado, fica só registrado (dá para marcar depois).</span>` : ''}
      <div class="field"><label for="le-f">Comprovante ou fotos (PDF, JPG, PNG)</label><input type="file" id="le-f" accept="application/pdf,.pdf,image/jpeg,image/png,image/webp" multiple>
        ${e?.files.length ? html`<div class="fm-files fm-files-ed">${e.files.map(f => html`<span>${laborFile(f)}<button type="button" class="icon-btn" data-le-rmf="${f.id}" aria-label="Remover ${f.original_name || 'anexo'}">${icon('x')}</button></span>`)}</div>` : ''}</div>
      ${e ? html`<button type="button" class="btn btn-ghost btn-sm pf-danger" data-le-del>${icon('trash')}Excluir lançamento</button>` : ''}
    </div>`,
    async onSubmit(f, form) {
      const picked = [...(form.querySelector('#le-f').files || [])];
      const bad = picked.find(y => !isPdfFile(y) && !/^image\/(jpeg|png|webp)$/.test(y.type));
      if (bad) throw new Error(`Anexe PDF ou foto ("${bad.name}" não é).`);
      const files = await readAttachments(picked);
      const body = { project_id: obra, kind, amount: f.amount, ref_date: f.ref_date, description: f.description, deduct: !!f.deduct, ...(rw || aj ? { saldo: Number(f.saldo) || 0 } : {}), files };
      const r = await api(e ? `/field/labor-entries/${e.id}` : '/field/labor/entries', { method: e ? 'PUT' : 'POST', body });
      toast(e ? 'Lançamento salvo.' : aj ? 'Ajuste lançado.' : rw ? 'Retrabalho lançado.' : 'Aditivo lançado.');
      return r;
    },
  }).then(async r => {
    if (!del) return done(!!r);
    if (!await confirmSheet('Excluir lançamento', `Excluir ${aj ? 'o ajuste' : rw ? 'o retrabalho' : 'o aditivo'} de ${money(e.amount)}? Os anexos também são apagados.`, 'Excluir', true)) return done(false);
    try { await api(`/field/labor-entries/${e.id}`, { method: 'DELETE' }); toast('Lançamento excluído.'); done(true); } catch (ex) { toast(ex.message, 'error'); done(false); }
  });
}
function bindLabor(root, L, obra, render) {
  const c = L.contract;
  if (c) bindLaborChart(root, c, render);
  root.querySelectorAll('[data-lc-det]').forEach(d => d.addEventListener('toggle', () => { if (d.open) openLc.add(d.dataset.lcDet); else openLc.delete(d.dataset.lcDet); }));
  root.querySelectorAll('[data-lc-edit]').forEach(b => b.addEventListener('click', () => laborForm(L, obra, ch => ch && render())));
  if (!c) return;
  root.querySelectorAll('[data-lc-new]').forEach(b => b.addEventListener('click', () => laborEntryForm(obra, c.supplier, b.dataset.lcNew, null, ch => ch && render())));
  root.querySelectorAll('[data-lc-ed]').forEach(b => b.addEventListener('click', () => { const e = c.entries.find(x => x.id === Number(b.dataset.lcEd)); laborEntryForm(obra, c.supplier, e.kind, e, ch => ch && render()); }));
  root.querySelectorAll('[data-lc-ded]').forEach(b => b.addEventListener('change', async () => {
    try { await api(`/field/labor-entries/${b.dataset.lcDed}`, { method: 'PUT', body: { deduct: b.checked } }); toast(b.checked ? 'Retrabalho descontado do fornecedor.' : 'Retrabalho só registrado (sem desconto).'); render(); }
    catch (ex) { b.checked = !b.checked; toast(ex.message, 'error'); }
  }));
}
// Na folha: medição do fornecedor do período × pago nesta folha
const bmFile = f => html`<a class="fm-file" href="/api/field-measurement-files/${f.id}" target="_blank" rel="noopener">${icon('file')}${f.original_name || 'BM.pdf'}</a>`;
function sheetLaborCard(s) {
  const lb = s.labor, m = lb.measurement;
  return html`<section class="card section lc-card lc-sheet"><div class="card-head"><h2>${icon('contract')}<span class="lc-title"><span>Encontro de contas</span><small>Contrato de mão de obra · ${lb.supplier}</small></span></h2></div>
    <div class="card-body lc-body">
      ${m?.shared ? html`<p class="lc-say">${icon('info')}<span>Esta folha está na medição de <b>${fmtDate(m.ref_date)}</b> (${money(m.amount)}) junto com outras folhas. Para alterar, use "Medição do terceiro" na obra.</span></p>` : html`
      <div class="lc-cmp">
        <div><span>Pago nesta folha</span><b id="lc-paid">—</b></div>
        <label><span>Medição do fornecedor (R$)</span><input type="number" id="lc-mv" step="0.01" min="0" inputmode="decimal" value="${m ? m.amount : ''}" placeholder="valor do BM"></label>
        <div><span>Diferença</span><b id="lc-diff">—</b><small id="lc-difft"></small></div>
      </div>
      ${paidModeField('lc-pm', m?.paid_mode)}
      <div class="form-row"><label class="fc-payd">Data da medição<input type="date" id="lc-md" value="${m?.ref_date || s.end_date}"></label>
        <label class="fc-payd">Anexar BM (PDF)<input type="file" id="lc-mf" accept="application/pdf,.pdf" multiple></label></div>
      ${m?.files.length ? html`<div class="fm-files">${m.files.map(bmFile)}</div>` : ''}
      <div><button type="button" class="btn btn-primary btn-sm" id="lc-msave">${icon('check')}${m ? 'Salvar medição' : 'Lançar medição'}</button></div>`}
      ${sheetOffBlock(s)}
    </div></section>`;
}
// Linhas da folha que não entram na conta do contrato (continuam na folha e no pagamento). Só linhas já salvas.
function sheetOffBlock(s) {
  const ppl = s.people.filter(e => e.id), ctr = s.contracts.filter(x => x.id);
  if (!ppl.length && !ctr.length) return '';
  const n = ppl.filter(e => e.off_contract).length + ctr.filter(x => x.off_contract).length;
  return html`<details class="lc-off" ${n ? 'open' : ''}><summary>${icon('filter')}<span>O que não entra na conta do contrato</span><em id="lc-offn">${n ? `${n} linha(s) fora` : 'tudo entra'}</em></summary>
    <p class="small muted">Marque as pessoas ou empreitadas desta folha que não são do contrato de mão de obra. Elas continuam na folha e no pagamento; só saem do encontro de contas e do saldo do contrato.</p>
    <ul class="lc-off-l">
      ${ppl.map(e => html`<li><label><input type="checkbox" data-offp="${e.id}" ${e.off_contract ? 'checked' : ''}><span><b>${e.name}</b><small>${[e.role, e.service].filter(Boolean).join(' · ') || 'diárias'}</small></span><em data-offv="p${e.id}"></em></label></li>`)}
      ${ctr.map(x => html`<li><label><input type="checkbox" data-offc="${x.id}" ${x.off_contract ? 'checked' : ''}><span><b>${x.worker_name}</b><small>empreitada · ${x.service}</small></span><em data-offv="c${x.id}"></em></label></li>`)}
    </ul>
    <p class="small muted lc-off-new">Pessoas incluídas agora aparecem aqui depois de salvar a folha.</p>
    <div><button type="button" class="btn btn-ghost btn-sm" id="lc-offsave" disabled>${icon('check')}Salvar o que entra no contrato</button></div>
  </details>`;
}
// Linha marcada como fora do contrato (pela caixa na tela, antes mesmo de salvar)
export const offChecked = (root, kind, id) => !!root.querySelector(`[data-off${kind}="${id}"]`)?.checked;
function bindSheetOff(root, s, lineVal, onChange) {
  const boxes = [...root.querySelectorAll('[data-offp],[data-offc]')];
  const btn = root.querySelector('#lc-offsave');
  if (!btn) return () => {};
  const key = () => boxes.filter(b => b.checked).map(b => (b.dataset.offp ? `p${b.dataset.offp}` : `c${b.dataset.offc}`)).sort().join(',');
  let saved = key();
  const sync = () => {
    const n = boxes.filter(b => b.checked).length;
    root.querySelector('#lc-offn').textContent = n ? `${n} linha(s) fora` : 'tudo entra';
    btn.disabled = key() === saved;
    for (const el of root.querySelectorAll('[data-offv]')) { const v = lineVal(el.dataset.offv); el.textContent = v === null ? '' : money(v); }
    onChange();
  };
  boxes.forEach(b => b.addEventListener('change', sync));
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    try {
      const r = await api(`/field/sheets/${s.id}/off-contract`, { method: 'PUT', body: {
        people: boxes.filter(b => b.dataset.offp && b.checked).map(b => Number(b.dataset.offp)),
        contracts: boxes.filter(b => b.dataset.offc && b.checked).map(b => Number(b.dataset.offc)) } });
      for (const e of r.people) { const x = s.people.find(y => y.id === e.id); if (x) x.off_contract = e.off_contract; }
      for (const c of r.contracts) { const x = s.contracts.find(y => y.id === c.id); if (x) x.off_contract = c.off_contract; }
      saved = key();
      toast('Conta do contrato atualizada.');
      sync();
    } catch (ex) { toast(ex.message, 'error'); btn.disabled = false; }
  });
  return sync;
}
function bindSheetLabor(root, s, paidNow) {
  const v = root.querySelector('#lc-mv');
  if (!v) return () => {};
  const upd = () => {
    const paid = paidNow();
    root.querySelector('#lc-paid').textContent = money(paid);
    syncPaidMode(root, num(v.value) || 0, paid);
    const d = v.value === '' ? null : num(v.value) - paid;
    const el = root.querySelector('#lc-diff');
    el.textContent = d === null ? '—' : signed(d);
    el.className = d === null ? '' : saldoCls(d);
    // Com a forma de pagamento informada: saldo pago ou folha em duplicidade (não é mais dívida da Charão)
    const box = root.querySelector('[data-bm-mode]'), mode = box && !box.hidden ? box.querySelector('input:checked')?.value : null;
    root.querySelector('#lc-difft').textContent = d === null ? 'lance a medição do período'
      : mode === 'integral' ? `BM pago integral: ${money(Math.min(paid, num(v.value)))} em duplicidade` : mode === 'saldo' && d > 0.004 ? 'saldo já pago no BM' : saldoTxt(d);
  };
  v.addEventListener('input', upd);
  root.querySelector('[data-bm-mode]')?.addEventListener('change', upd);
  root.querySelector('#lc-msave').addEventListener('click', async e => {
    const btn = e.currentTarget;
    if (v.value === '' || num(v.value) <= 0) return toast('Informe o valor da medição do fornecedor.', 'error');
    const picked = [...(root.querySelector('#lc-mf').files || [])];
    const notPdf = picked.find(x => !isPdfFile(x));
    if (notPdf) return toast(`O BM precisa ser PDF ("${notPdf.name}" não é).`, 'error');
    let mode;
    try { mode = readPaidMode(root); } catch (ex) { return toast(ex.message, 'error'); }
    btn.disabled = true;
    try {
      const files = await readAttachments(picked);
      await api(`/field/sheets/${s.id}/measurement`, { method: 'PUT', body: { amount: v.value, paid_mode: mode, ref_date: root.querySelector('#lc-md').value, files } });
      toast(files.length ? 'Medição e BM salvos.' : 'Medição do fornecedor salva.');
      root.querySelector('#lc-mf').value = '';
      btn.innerHTML = `${icon('check')}Salvar medição`;
      btn.disabled = false;
    } catch (ex) { toast(ex.message, 'error'); btn.disabled = false; }
  });
  upd();
  return upd;
}

// ---------- Folhas da obra (resumo + folhas) ----------
export async function list({ query, navigate, state, render }) {
  const obra = Number(query.get('obra')) || 0;
  const d = await api('/field/sheets', { query: { obra: obra || '' } });
  if (!obra || !d.projects.some(p => p.id === obra)) return obrasView(d);
  const mny = d.can_money;
  const [meas, debts, labor] = mny ? await Promise.all([api('/field/measurements', { query: { obra } }), api('/field/debts', { query: { obra } }), api('/field/labor', { query: { obra } })]) : [null, null, null];
  const measOf = new Map((meas?.sheets || []).filter(x => x.measurement_id).map(x => [x.id, x.measurement_id]));
  const o = d.overview.find(x => x.id === obra);
  const lc = labor?.contract || null; // obra com contrato de mão de obra: a tela abre pelo resumo do encontro de contas
  const projOpts = sel => d.projects.map(p => html`<option value="${p.id}" ${sel === p.id ? 'selected' : ''}>${p.code} · ${p.name}</option>`);
  const kp = (l, v, sub) => html`<div><span>${l}</span><b>${v}</b>${sub ? html`<small>${sub}</small>` : ''}</div>`;
  return {
    title: `${o.code} · Folha de Campo`,
    html: html`
      ${pageHead({
        back: { href: '#/campo', label: 'Voltar · Obras' },
        eyebrow: 'Folha de Campo',
        title: `${o.code} · ${o.name}`,
        sub: o.client || '',
        actions: html`<a class="btn btn-ghost" href="#/campo/relatorio?obra=${obra}">${icon('print')}Relatório</a><button type="button" class="btn btn-primary" data-new>${icon('plus')}Nova folha</button>`,
      })}
      ${fieldTabs('folhas', mny ? obra : 0)}
      <div class="fc-filter section"><label for="fc-obra">Obra</label><select id="fc-obra"><option value="">Todas as obras</option>${projOpts(obra)}</select></div>
      ${lc ? html`${laborResumo(lc)}${laborContractCard(lc)}${laborReworkCard(lc)}${laborAdjustCard(lc)}
      <div class="lc-sh-head section"><h2 class="fc-h2">Folhas</h2><span class="muted">pago na folha × medição do fornecedor, com o saldo acumulado</span></div>
      ${d.sheets.length ? laborSheetsTable(lc, d.sheets) : html`<div class="empty-state"><h2>Nenhuma folha nesta obra</h2><p>Crie a folha do período e lance a medição do fornecedor dentro dela.</p></div>`}
      ${laborSaldoCard(lc)}
      <h2 class="fc-h2 section">Folhas em cartões</h2>
      ${d.sheets.length ? html`<div class="pf-months">${d.sheets.map(s => html`<a class="pf-mcard" href="#/campo/${s.id}">
          <div class="pf-mtop"><b>${s.project_code} · ${s.code}</b>${stTag(s.status)}</div>
          <div class="pf-mper">${s.project_name}</div>
          <div class="pf-mper">${fmtDate(s.start_date)} a ${fmtDate(s.end_date)}</div>
          ${mny ? html`<div class="pf-mtotal">${money(s.totals.total)}</div>` : html`<div class="pf-mtotal">${n2(s.diarias)} diária(s)</div>`}
          <div class="pf-mfoot"><span>${s.people} pessoa(s)</span>${s.contracts ? html`<span>${s.contracts} empreitada(s)</span>` : ''}${mny ? html`<span>${n2(s.diarias)} diária(s)</span>${s.totals.client ? html`<span>Cliente ${money(s.totals.client)}</span>` : ''}${payerTag(s)}${payTag(s.payment)}` : ''}
            ${measOf.has(s.id) ? html`<span class="fc-mtag">${icon('file')}Na medição do terceiro</span>` : ''}</div>
        </a>`)}</div>`
        : html`<div class="empty-state"><h2>Nenhuma folha${obra ? ' nesta obra' : ''}</h2><p>Crie a folha do período: marque as diárias de cada pessoa por dia e o % executado das empreitadas.</p></div>`}
      <details class="section fc-more"><summary>Outros controles da obra: resumo, medição do terceiro e dívidas anteriores</summary>
      <section class="card section fc-resumo"><div class="card-head"><h2>${icon('dashboard')}Resumo da obra</h2></div>
        <div class="pf-kpis">
          ${kp('Folhas', o.sheets, o.open ? `${o.open} aberta(s)` : o.sheets ? 'todas fechadas' : '')}
          ${kp('Diárias', n2(o.diarias), o.last ? `última ${o.last.code}` : '')}
          ${kp('Profissionais', o.workers, html`<a href="#/campo/profissionais?obra=${obra}">ver lista</a>`)}
          ${kp('Empreitadas', o.contracts, html`<a href="#/campo/empreitadas?obra=${obra}">em andamento</a>`)}
          ${mny ? html`${kp('Total das folhas', money(o.total))}${kp('Em folhas abertas', money(o.in_open))}${kp('A pagar', money(o.pending))}${kp('Pago', money(o.paid))}` : ''}
          ${mny && (o.debts.empresa_deve || o.debts.profissional_deve) ? html`${kp('Empresa deve (anterior)', money(o.debts.empresa_deve), 'dívida anterior em aberto')}${kp('Devem à empresa (anterior)', money(o.debts.profissional_deve), 'dívida anterior em aberto')}` : ''}
        </div></section>
      ${meas ? measSection(meas, debts) : ''}
      </details>` : html`
      <section class="card section fc-resumo"><div class="card-head"><h2>${icon('dashboard')}Resumo da obra</h2></div>
        <div class="pf-kpis">
          ${kp('Folhas', o.sheets, o.open ? `${o.open} aberta(s)` : o.sheets ? 'todas fechadas' : '')}
          ${kp('Diárias', n2(o.diarias), o.last ? `última ${o.last.code}` : '')}
          ${kp('Profissionais', o.workers, html`<a href="#/campo/profissionais?obra=${obra}">ver lista</a>`)}
          ${kp('Empreitadas', o.contracts, html`<a href="#/campo/empreitadas?obra=${obra}">em andamento</a>`)}
          ${mny ? html`${kp('Total das folhas', money(o.total))}${kp('Em folhas abertas', money(o.in_open))}${kp('A pagar', money(o.pending))}${kp('Pago', money(o.paid))}` : ''}
          ${mny && (o.debts.empresa_deve || o.debts.profissional_deve) ? html`${kp('Empresa deve (anterior)', money(o.debts.empresa_deve), 'dívida anterior em aberto')}${kp('Devem à empresa (anterior)', money(o.debts.profissional_deve), 'dívida anterior em aberto')}` : ''}
        </div></section>
      ${labor ? laborSection(labor) : ''}
      ${meas ? measSection(meas, debts) : ''}
      <h2 class="fc-h2 section">Folhas</h2>
      ${d.sheets.length ? html`<div class="pf-months">${d.sheets.map(s => html`<a class="pf-mcard" href="#/campo/${s.id}">
          <div class="pf-mtop"><b>${s.project_code} · ${s.code}</b>${stTag(s.status)}</div>
          <div class="pf-mper">${s.project_name}</div>
          <div class="pf-mper">${fmtDate(s.start_date)} a ${fmtDate(s.end_date)}</div>
          ${mny ? html`<div class="pf-mtotal">${money(s.totals.total)}</div>` : html`<div class="pf-mtotal">${n2(s.diarias)} diária(s)</div>`}
          <div class="pf-mfoot"><span>${s.people} pessoa(s)</span>${s.contracts ? html`<span>${s.contracts} empreitada(s)</span>` : ''}${mny ? html`<span>${n2(s.diarias)} diária(s)</span>${s.totals.client ? html`<span>Cliente ${money(s.totals.client)}</span>` : ''}${payerTag(s)}${payTag(s.payment)}` : ''}
            ${measOf.has(s.id) ? html`<span class="fc-mtag">${icon('file')}Na medição do terceiro</span>` : ''}</div>
        </a>`)}</div>`
        : html`<div class="empty-state"><h2>Nenhuma folha${obra ? ' nesta obra' : ''}</h2><p>Crie a folha do período: marque as diárias de cada pessoa por dia e o % executado das empreitadas.</p></div>`}
`}
      <button type="button" class="fab" data-new aria-label="Nova folha">${icon('plus')}</button>`,
    mount(root) {
      root.querySelector('#fc-obra').addEventListener('change', e => navigate(`/campo${e.target.value ? `?obra=${e.target.value}` : ''}`));
      if (!mny) root.querySelectorAll('[data-money-tab]').forEach(x => x.remove());
      if (labor) bindLabor(root, labor, obra, render);
      if (meas) bindMeasurements(root, meas, obra, render);
      if (debts) bindDebts(root, debts, obra, render);
      root.querySelectorAll('[data-new]').forEach(b => b.addEventListener('click', () => {
        if (!d.projects.length) return toast('Nenhuma obra liberada para a Folha de Campo.', 'error');
        const last = obra && d.sheets.find(s => s.project_id === obra);
        const start = last ? addDays(last.end_date, 1) : addDays(todayISO(), -6);
        const end = start > todayISO() ? start : todayISO();
        sheet({
          title: 'Nova folha de campo',
          body: html`<div class="field"><label class="req" for="nf-p">Obra</label><select id="nf-p" name="project_id" required>${d.projects.length > 1 && !obra ? html`<option value="">Escolha…</option>` : ''}${projOpts(obra)}</select></div>
            <div class="form-row"><div class="field"><label class="req" for="nf-s">Início</label><input type="date" id="nf-s" name="start_date" required value="${start}"></div>
            <div class="field"><label class="req" for="nf-e">Fim</label><input type="date" id="nf-e" name="end_date" required value="${end}"></div></div>
            ${mny ? payerField('nf-pg', '', 'Definir depois') : ''}
            <span class="hint">Período livre (até 31 dias). As pessoas da folha anterior da obra já entram na nova.</span>`,
          submitLabel: 'Criar folha',
          async onSubmit(f) {
            if (!f.project_id) throw new Error('Escolha a obra.');
            const s = await api('/field/sheets', { method: 'POST', body: f });
            toast('Folha criada.');
            navigate(`/campo/${s.id}`);
            return s;
          },
        });
      }));
    },
  };
}

// ---------- Folha ----------
export async function view({ params, navigate, render }) {
  const s = await api(`/field/sheets/${params.id}`);
  const mny = s.can.money, edit = s.can.edit;
  const st = {
    people: s.people.map(e => ({ ...e, days: { ...e.days } })),
    contracts: s.contracts.map(c => ({ ...c })),
  };
  let dirty = false;
  const byCli = s.payer === 'cliente', whoPays = byCli ? 'cliente paga' : s.payer ? 'empresa paga' : 'a pagar';
  const pCalc = e => {
    const diarias = Object.values(e.days).reduce((a, v) => a + (Number(v) || 0), 0);
    const gross = diarias * (e.rate || 0), total = gross + num(e.adjust);
    return { diarias, gross, total, company: total - num(e.client_paid) };
  };
  const cCalc = c => { const amount = (c.contract_total || 0) * num(c.pct) / 100; return { amount, company: amount - num(c.client_paid), after: (c.before_pct || 0) + num(c.pct) }; };
  const dis = edit ? '' : 'disabled';
  const chip = (d, q) => html`<button type="button" class="fc-day ${q === 1 ? 'q1' : q ? 'qh' : ''} ${[0, 6].includes(wd(d)) ? 'we' : ''}" data-day="${d}" ${dis} aria-label="${WD[wd(d)]} ${dm(d)}: ${q || 0} diária">
      <small>${WD[wd(d)]}</small><span>${d.slice(8, 10)}</span><b>${qLabel(q)}</b></button>`;
  const dayChips = e => html`<div class="fc-days">${s.days.map(d => chip(d, Number(e.days[d]) || 0))}</div>`;
  const personCalc = e => {
    const c = pCalc(e);
    return mny ? html`${n2(c.diarias)} diária(s) × ${money(e.rate)} = <b>${money(c.gross)}</b>${num(e.adjust) ? html` · ajuste ${money(e.adjust)}` : ''}${num(e.client_paid) ? html` · cliente ${money(e.client_paid)}` : ''} · <b>${whoPays} ${money(c.company)}</b>`
      : html`<b>${n2(c.diarias)} diária(s)</b>`;
  };
  // Linha compacta da pessoa (abre a janela das diárias)
  const dots = e => html`<span class="fc-dots" aria-hidden="true">${s.days.map(d => { const q = Number(e.days[d]) || 0; return html`<i class="${q === 1 ? 'q1' : q ? 'qh' : ''} ${[0, 6].includes(wd(d)) ? 'we' : ''}"></i>`; })}</span>`;
  const personRow = e => html`<li><button type="button" class="fc-prow" data-open-p="${e.worker_id}">
    <span class="fc-pw"><b>${e.name}</b><small>${e.role || 'Diarista'}${e.service ? ` · ${e.service}` : ''}</small></span>
    ${dots(e)}<span class="fc-pn">${n2(pCalc(e).diarias)} diária(s)</span>${icon('chevron')}</button></li>`;
  const contractCalc = c => {
    const x = cCalc(c);
    return html`Antes ${n2(c.before_pct)}% · nesta folha ${n2(num(c.pct))}% · acumulado <b>${n2(x.after)}%</b> · saldo ${n2(100 - x.after)}%${mny ? html` · medido <b>${money(x.amount)}</b>${num(c.client_paid) ? html` · cliente ${money(c.client_paid)}` : ''} · ${whoPays} <b>${money(x.company)}</b>` : ''}`;
  };
  const contractCard = c => html`<li class="fc-person" data-c="${c.contract_id}">
    <div class="fc-ph"><div><b>${c.service}</b><small>${c.worker_name}${mny ? ` · contrato ${money(c.contract_total)}` : ''}${mny && c.pix ? ` · PIX ${c.pix_type ? `(${c.pix_type}) ` : ''}${c.pix}` : ''}</small></div>
      ${edit ? html`<button type="button" class="icon-btn" data-rmc="${c.contract_id}" aria-label="Retirar empreitada da folha">${icon('x')}</button>` : ''}</div>
    <div class="fc-bar"><span style="width:${Math.min(100, c.before_pct)}%"></span><i data-bar="${c.contract_id}" style="left:${Math.min(100, c.before_pct)}%;width:${Math.min(100 - c.before_pct, num(c.pct))}%"></i></div>
    <div class="fc-pf">
      <label>% executado nesta folha<input type="number" step="0.1" min="0" max="${n2(100 - c.before_pct).replace(',', '.')}" data-cf="pct" value="${c.pct || ''}" ${dis}></label>
      ${mny ? html`<label>Pago pelo cliente<input type="number" step="0.01" min="0" data-cf="client_paid" value="${c.client_paid || ''}" ${dis}></label>` : ''}
      <label>Observação<input type="text" data-cf="notes" value="${c.notes || ''}" ${dis}></label>
    </div>
    <div class="fc-calc" data-ccalc="${c.contract_id}">${contractCalc(c)}</div>
  </li>`;
  const totals = () => {
    const ps = st.people.map(pCalc), cs = st.contracts.map(cCalc);
    const diarias = ps.reduce((a, x) => a + x.diarias, 0);
    if (!mny) return html`<div><span>Diárias</span><b>${n2(diarias)}</b></div><div><span>Pessoas</span><b>${st.people.length}</b></div><div><span>Empreitadas</span><b>${st.contracts.length}</b></div>`;
    const mo = ps.reduce((a, x) => a + x.total, 0), emp = cs.reduce((a, x) => a + x.amount, 0);
    const cli = byCli ? mo + emp : st.people.reduce((a, e) => a + num(e.client_paid), 0) + st.contracts.reduce((a, c) => a + num(c.client_paid), 0);
    return html`<div><span>Diárias</span><b>${n2(diarias)}</b></div><div><span>Mão de obra</span><b>${money(mo)}</b></div><div><span>Empreitadas</span><b>${money(emp)}</b></div>
      <div><span>${byCli ? 'Cliente paga' : 'Pago pelo cliente'}</span><b>${money(cli)}</b></div><div class="pf-kt"><span>${s.payer ? 'Empresa paga' : 'A pagar (não informado quem)'}</span><b>${money(mo + emp - cli)}</b></div>`;
  };
  // Incluir pessoa: abre a janela para marcar os dias em que compareceu
  const addBar = edit ? html`<div class="card-body pf-add fc-add"><select id="fc-addp" aria-label="Profissional"><option value="">Incluir profissional…</option>${s.available_workers.map(w => html`<option value="${w.id}">${w.name}${w.role ? ` · ${w.role}` : ''}</option>`)}</select>
    <button type="button" class="btn btn-ghost btn-sm" id="fc-addb">${icon('plus')}Incluir</button>
    <button type="button" class="btn btn-ghost btn-sm" id="fc-neww">${icon('user')}Novo profissional</button></div>` : '';
  return {
    title: `${s.project.code} · ${s.code}`,
    html: html`
      ${pageHead({
        back: { href: `#/campo?obra=${s.project.id}`, label: 'Folha de Campo' },
        eyebrow: `${s.project.code} · ${s.project.name}`,
        title: html`Folha ${s.code} ${stTag(s.status)}`,
        sub: html`${fmtDate(s.start_date)} a ${fmtDate(s.end_date)}${edit ? html` <button type="button" class="btn btn-ghost btn-sm fc-per-btn" data-period title="Alterar o início e o fim desta folha">${icon('edit')}Editar período</button>` : ''}${s.status === 'fechada' ? ` · fechada por ${s.closed_by_name || '—'} em ${fmtDate(s.closed_at?.slice(0, 10))}` : ''}`,
        actions: html`<a class="btn btn-ghost" href="#/campo/relatorio?obra=${s.project.id}&por=folhas&folhas=${s.id}" title="Relatório só desta folha">${icon('print')}Relatório</a>
          ${mny && (s.people.length || s.contracts.length) ? html`<a class="btn btn-ghost" href="#/campo/recibos/${s.id}" title="Recibos para cada profissional assinar">${icon('print')}Recibos</a>` : ''}
          ${s.can.delete ? html`<button type="button" class="btn btn-ghost pf-danger" data-del>${icon('trash')}Excluir</button>` : ''}
          ${s.can.close ? html`<button type="button" class="btn btn-primary" data-close>${icon('check')}Fechar folha</button>` : ''}
          ${s.can.reopen ? html`<button type="button" class="btn btn-ghost" data-reopen>${icon('edit')}Reabrir</button>` : ''}`,
      })}
      ${!mny ? html`<div class="notice section">${icon('info')}<span>Inclua a pessoa e marque os dias em que ela compareceu (toque: 1 → ½ → vazio). Para corrigir, toque no nome dela na lista. Valores e fechamento ficam com o escritório.</span></div>` : ''}
      ${mny && edit && [...(s.people || []), ...(s.contracts || [])].some(x => (x.paid_amount || 0) > 0.005) ? html`<div class="notice notice-warn section">${icon('alert')}<span><b>Folha reaberta com pagamentos já feitos:</b>
        ${[...(s.people || []).map(e => [e.name, e.paid_amount]), ...(s.contracts || []).map(x => [x.worker_name, x.paid_amount])].filter(([, v]) => (v || 0) > 0.005).map(([n, v]) => `${n} (${money(v)})`).join(', ')}.
        Esses pagamentos continuam registrados. Ao fechar, cada pessoa é conferida com o novo valor.</span></div>` : ''}
      ${mny ? html`<section class="card section fc-payerbox ${s.payer ? '' : 'is-none'}"><div><h2>${icon('wallet')}Quem paga esta folha?</h2>
          <p>${s.payer === 'empresa' ? (edit ? 'Ao fechar a folha, o pagamento é gerado no Financeiro.' : s.payment ? 'O pagamento desta folha está no Financeiro.' : 'Sem valor a pagar pela empresa.')
            : s.payer === 'cliente' ? 'Não vai para o Financeiro. Os pagamentos abaixo servem para acompanhar quem já recebeu do cliente.' : html`<b>Não informado:</b> enquanto não escolher “Empresa”, esta folha não vai para o Financeiro.`}</p></div>
        <div class="chips" role="group" aria-label="Quem paga esta folha"><button type="button" class="chip" data-payer="empresa" aria-pressed="${String(s.payer === 'empresa')}">Empresa</button>
          <button type="button" class="chip" data-payer="cliente" aria-pressed="${String(byCli)}">Cliente</button>
          ${s.payer ? html`<button type="button" class="btn btn-ghost btn-sm" data-payer="">Limpar</button>` : ''}</div></section>` : ''}
      <div class="pf-kpis section" id="fc-tot">${totals()}</div>
      <section class="card section"><div class="card-head"><h2>${icon('reports')}Resumo da folha</h2></div><div class="card-body fr-grid" id="fc-sum"></div></section>
      ${mny ? html`<section class="card section fp-card"><div class="card-head"><h2>${icon('wallet')}${edit ? 'A pagar nesta folha' : 'Pagamentos desta folha'}${byCli ? ' (pelo cliente)' : ''}</h2><span id="fc-paytot" class="fp-tot"></span>
          <button type="button" class="btn btn-ghost btn-sm" id="fc-paycopy" data-copy="" data-copy-msg="Lista de pagamentos copiada.">${icon('file')}Copiar lista</button></div>
        ${s.payment ? html`<p class="card-body fp-state">${icon('wallet')}No Financeiro: <b>${money(s.payment.amount)}</b> · vence ${fmtDate(s.payment.due_date)} · ${s.payment.status === 'paga' ? html`<span class="fc-pay fc-pay-ok">Pago</span>` : html`<span class="fc-pay">A pagar</span>`}</p>` : ''}
        <ul class="fp-list" id="fc-pay"></ul>${addBar}</section>` : ''}
      ${s.labor ? sheetLaborCard(s) : ''}
      ${!mny ? html`<section class="card section">
        <div class="card-head"><h2>${icon('users')}Mão de obra própria</h2><span class="sub">${st.people.length}</span></div>
        ${st.people.length ? html`<ul class="fc-plist">${st.people.map(personRow)}</ul>` : html`<p class="muted card-body">Nenhuma pessoa nesta folha.</p>`}
        ${addBar}</section>` : ''}
      <section class="card section">
        <div class="card-head"><h2>${icon('contract')}Empreitadas</h2><span class="sub">${st.contracts.length}</span></div>
        ${st.contracts.length ? html`<ul class="fc-list">${st.contracts.map(contractCard)}</ul>` : html`<p class="muted card-body">Nenhuma empreitada medida nesta folha.</p>`}
        ${edit && s.available_contracts.length ? html`<div class="card-body pf-add fc-add"><select id="fc-addc"><option value="">Medir empreitada…</option>${s.available_contracts.map(c => html`<option value="${c.id}">${c.worker_name} · ${c.service} (saldo ${n2(c.balance_pct)}%)</option>`)}</select>
          <button type="button" class="btn btn-ghost btn-sm" id="fc-addcb">${icon('plus')}Incluir</button></div>`
          : edit && !st.contracts.length ? html`<p class="hint card-body">${mny ? html`Cadastre as empreitadas da obra em <a href="#/campo/empreitadas?obra=${s.project.id}">Empreitadas</a>.` : 'Nenhuma empreitada ativa com saldo nesta obra.'}</p>` : ''}
      </section>
      <section class="card section"><div class="card-head"><h2>${icon('note')}Atividades desenvolvidas</h2></div>
        <div class="card-body"><textarea id="fc-act" rows="4" ${dis} placeholder="Serviços executados no período, observações…">${s.activities || ''}</textarea>
        ${mny && edit ? html`<label class="fc-payd">Pagamento previsto<input type="date" id="fc-payd" value="${s.pay_date || ''}"></label>` : ''}</div></section>
      ${edit ? html`<div class="fc-save"><span id="fc-dirty" hidden>Alterações não salvas</span><button type="button" class="btn btn-primary" id="fc-save">${icon('check')}Salvar folha</button></div>` : ''}`,
    mount(root) {
      const signal = scoped(root);
      bindCopy(root, signal);
      bindPaid(root, render, signal);
      const markDirty = () => { dirty = true; const el = root.querySelector('#fc-dirty'); if (el) el.hidden = false; };
      const payBox = () => {
        const box = root.querySelector('#fc-pay');
        if (!box) return;
        const list = sheetPayList(st.people, st.contracts, pCalc, cCalc);
        const sum = list.reduce((a, p) => a + p.amount, 0);
        const closed = s.status === 'fechada', finPaid = s.payment?.status === 'paga';
        const open = p => (p.worker_id ? { open: p.worker_id } : {});
        // Pago em parte: mostra o já pago e o que falta; "Pagar restante" abre a janela com o valor que falta
        const rec = p => `#/campo/recibos/${s.id}?pessoa=${p.line}`;
        const act = p => (!closed ? open(p) : p.paid_at || finPaid ? { ...open(p), paidAt: p.paid_at || s.payment?.paid_date || '', lines: p.line, pays: p.payments, rec: rec(p) }
          : { ...open(p), canPay: true, lines: p.line, rec: p.paid_amount > 0.004 ? rec(p) : null, due: Math.max(0, p.amount - (p.paid_amount || 0)), paidSoFar: p.paid_amount || 0, pays: p.payments });
        const pend = closed ? list.filter(p => !p.paid_at && !finPaid) : [];
        const paidSum = closed ? list.reduce((a, p) => a + (p.paid_at || finPaid ? p.amount : Math.min(p.amount, p.paid_amount || 0)), 0) : 0;
        // Pessoas incluídas sem dia marcado (ou sem valor) também aparecem, com R$ 0,00 — tocam para lançar
        const zero = st.people.filter(e => pCalc(e).company <= 0.004).map(e => ({ worker_id: e.worker_id, name: e.name, role: e.role, pix: e.pix, pix_type: e.pix_type, amount: 0,
          what: `${e.role || 'Diarista'} · ${pCalc(e).diarias ? `${n2(pCalc(e).diarias)} diária(s)` : 'nenhum dia marcado'}` }));
        const rows = [...list.map(p => payRow(p, act(p))), ...zero.map(p => payRow(p, open(p)))];
        box.innerHTML = rows.length ? html`${!closed ? html`<li class="fp-hint">${icon('info')}Toque no nome para ver ou editar as diárias. Feche a folha para marcar os pagamentos (os valores ainda podem mudar).</li>` : ''}${payHead}${rows}
          <li class="fp-row fp-foot"><span><b>Total</b>${closed ? html`<small>Pago ${money(paidSum)} · falta ${money(sum - paidSum)}</small>` : ''}</span><span></span><strong class="fp-num fp-val">${money(sum)}</strong>
          <span class="fp-copy">${pend.length > 1 ? html`<button type="button" class="btn btn-primary btn-sm" data-pay="${pend.map(p => p.line).join(',')}" data-who="Todos que faltam (${pend.length})" data-amt="${pend.reduce((a, p) => a + Math.max(0, p.amount - (p.paid_amount || 0)), 0)}">${icon('check')}Marcar todos pagos</button>` : ''}</span></li>`.toString()
          : html`<li class="muted fp-none">Nenhuma pessoa nesta folha. Inclua abaixo e marque os dias em que ela compareceu.</li>`.toString();
        root.querySelector('#fc-paytot').textContent = list.length ? `${list.length} · ${money(list.reduce((a, p) => a + p.amount, 0))}` : '';
        root.querySelector('#fc-paycopy').dataset.copy = payText(list);
      };
      // Resumo da folha: equipe por dia, por serviço, por função e situação do pagamento
      const sumBox = () => {
        const box = root.querySelector('#fc-sum');
        const perDay = s.days.map(d => ({ d, n: st.people.filter(e => Number(e.days[d]) > 0).length, q: st.people.reduce((a, e) => a + (Number(e.days[d]) || 0), 0) }));
        const maxQ = Math.max(1, ...perDay.map(x => x.q));
        const group = key => {
          const m = new Map();
          for (const e of st.people) {
            const k = (key === 'service' ? e.service : e.role) || (key === 'service' ? 'Sem apropriação' : 'Sem função');
            const c = pCalc(e);
            const g = m.get(k) || { name: k, people: 0, diarias: 0, value: 0 };
            g.people++; g.diarias += c.diarias; g.value += c.total; m.set(k, g);
          }
          if (key === 'service') for (const c of st.contracts) { const g = m.get(c.service) || { name: c.service, people: 0, diarias: 0, value: 0, emp: true }; g.value += cCalc(c).amount; g.emp = true; m.set(c.service, g); }
          return [...m.values()].sort((a, b) => (mny ? b.value - a.value : b.diarias - a.diarias));
        };
        const svc = group('service'), fun = group('role');
        const tot = mny ? svc.reduce((a, g) => a + g.value, 0) : svc.reduce((a, g) => a + g.diarias, 0);
        const bar = v => html`<div class="fr-bar"><span style="width:${tot ? (v / tot) * 100 : 0}%"></span></div>`;
        const pay = (() => {
          if (!mny) return '';
          const list = sheetPayList(st.people, st.contracts, pCalc, cCalc);
          const total = list.reduce((a, p) => a + p.amount, 0);
          if (s.status !== 'fechada') return html`<div class="fr-block"><h3>Pagamento</h3><p class="fr-big">${money(total)}</p><small class="muted">a pagar ${byCli ? 'pelo cliente' : s.payer ? 'pela empresa' : '(quem paga não informado)'} a ${list.length} pessoa(s) · folha aberta</small></div>`;
          const finPaid = s.payment?.status === 'paga';
          const paid = list.filter(p => p.paid_at || finPaid).reduce((a, p) => a + p.amount, 0);
          const nPaid = list.filter(p => p.paid_at || finPaid).length;
          return html`<div class="fr-block"><h3>Pagamento</h3>
            <div class="fr-pay"><div><small>Pago</small><b class="fr-ok">${money(paid)}</b><small>${nPaid} de ${list.length}</small></div><div><small>Falta pagar</small><b class="${total - paid > 0.004 ? 'fr-due' : ''}">${money(total - paid)}</b><small>${list.length - nPaid} pessoa(s)</small></div></div>
            <div class="fr-bar fr-bar-pay"><span style="width:${total ? (paid / total) * 100 : 0}%"></span></div></div>`;
        })();
        box.innerHTML = html`
          <div class="fr-block"><h3>Equipe por dia</h3><div class="fr-days">${perDay.map(x => html`<div class="fr-day" title="${WD[wd(x.d)]} ${dm(x.d)}: ${x.n} pessoa(s), ${n2(x.q)} diária(s)">
            <em>${x.n || ''}</em><div class="fr-col"><span style="height:${(x.q / maxQ) * 100}%"></span></div><small>${WD[wd(x.d)].slice(0, 1)}<br>${x.d.slice(8, 10)}</small></div>`)}</div>
            <small class="muted">${n2(perDay.reduce((a, x) => a + x.q, 0))} diária(s) · média de ${n2(perDay.filter(x => x.n).length ? perDay.reduce((a, x) => a + x.q, 0) / perDay.filter(x => x.n).length : 0)} pessoa(s) por dia trabalhado</small></div>
          <div class="fr-block"><h3>Por serviço</h3>${svc.length ? html`<ul class="fr-list">${svc.map(g => html`<li><div><span>${g.name}${g.emp ? html` <i class="fr-emp">empreitada</i>` : ''}</span><b>${mny ? money(g.value) : `${n2(g.diarias)} diária(s)`}</b></div>${bar(mny ? g.value : g.diarias)}${g.diarias ? html`<small>${n2(g.diarias)} diária(s) · ${g.people} pessoa(s)</small>` : ''}</li>`)}</ul>` : html`<p class="muted">—</p>`}</div>
          <div class="fr-block"><h3>Por função</h3>${fun.length ? html`<ul class="fr-list">${fun.map(g => html`<li><div><span>${g.name}</span><b>${mny ? money(g.value) : `${n2(g.diarias)} diária(s)`}</b></div><small>${g.people} pessoa(s) · ${n2(g.diarias)} diária(s)</small></li>`)}</ul>` : html`<p class="muted">—</p>`}</div>
          ${pay}`.toString();
      };
      // Pago desta folha para o contrato: sem as linhas marcadas como fora do contrato
      const lcPaid = () => st.people.filter(e => !(e.id && offChecked(root, 'p', e.id))).reduce((a, e) => a + pCalc(e).total, 0)
        + st.contracts.filter(c => !(c.id && offChecked(root, 'c', c.id))).reduce((a, c) => a + cCalc(c).amount, 0);
      const lcMed = s.labor ? bindSheetLabor(root, s, lcPaid) : () => {};
      const lcLine = k => { const id = Number(k.slice(1)); const e = k[0] === 'p' ? st.people.find(x => x.id === id) : st.contracts.find(x => x.id === id); return e ? (k[0] === 'p' ? pCalc(e).total : cCalc(e).amount) : null; };
      const lcOff = s.labor ? bindSheetOff(root, s, lcLine, lcMed) : () => {};
      const lcUpd = () => { lcMed(); lcOff(); };
      const refresh = () => {
        sumBox();
        payBox();
        lcUpd();
        root.querySelector('#fc-tot').innerHTML = totals().toString();
        for (const e of st.people) { const el = root.querySelector(`[data-calc="${e.worker_id}"]`); if (el) el.innerHTML = personCalc(e).toString(); }
        for (const c of st.contracts) {
          const el = root.querySelector(`[data-ccalc="${c.contract_id}"]`); if (el) el.innerHTML = contractCalc(c).toString();
          const bar = root.querySelector(`[data-bar="${c.contract_id}"]`); if (bar) bar.style.width = `${Math.min(100 - c.before_pct, num(c.pct))}%`;
        }
      };
      payBox();
      sumBox();
      lcOff();
      const body = () => ({
        activities: root.querySelector('#fc-act').value,
        ...(root.querySelector('#fc-payd') ? { pay_date: root.querySelector('#fc-payd').value } : {}),
        people: st.people.map(e => ({ worker_id: e.worker_id, days: e.days, service: e.service, client_paid: e.client_paid, adjust: e.adjust, adjust_note: e.adjust_note })),
        contracts: st.contracts.map(c => ({ contract_id: c.contract_id, pct: c.pct, client_paid: c.client_paid, notes: c.notes })),
      });
      const save = async (quiet = false) => {
        const r = await api(`/field/sheets/${s.id}`, { method: 'PUT', body: body() });
        dirty = false;
        if (!quiet) toast('Folha salva.');
        return r;
      };
      root.addEventListener('input', e => {
        const cf = e.target.dataset.cf;
        if (cf) { st.contracts.find(x => x.contract_id === Number(e.target.closest('[data-c]').dataset.c))[cf] = e.target.value; markDirty(); refresh(); }
        if (e.target.id === 'fc-act' || e.target.id === 'fc-payd') markDirty();
      }, { signal });
      // Incluir/retirar salva o que já foi lançado e recarrega
      const saveAnd = async (fn, msg) => { try { const b = body(); fn(b); await api(`/field/sheets/${s.id}`, { method: 'PUT', body: b }); dirty = false; if (msg) toast(msg); render(); } catch (ex) { toast(ex.message, 'error'); } };

      // Janela das diárias da pessoa: abre ao incluir e ao tocar no nome dela; salva a folha ao confirmar
      const openPerson = async (workerId, base = {}) => {
        const cur = st.people.find(x => x.worker_id === workerId);
        const isNew = !cur;
        const e = cur ? { ...cur, days: { ...cur.days } } : { worker_id: workerId, name: base.name, role: base.role, rate: base.rate ?? base.daily_rate ?? 0, days: {}, service: '' };
        let remove = false;
        // Serviço: escolhido na lista da obra ou digitado (o novo passa a aparecer na lista)
        const NEW_SVC = '__novo__';
        const svcList = [...new Set([...s.services, ...st.people.map(x => x.service), e.service].filter(Boolean))];
        const done = sheet({
          title: e.name,
          wide: true,
          body: html`<p class="muted fc-pd-sub">${e.role || 'Diarista'} · ${fmtDate(s.start_date)} a ${fmtDate(s.end_date)}${edit ? ' · toque no dia: 1 → ½ → vazio' : ''}</p>
            <div id="pd-days">${dayChips(e)}</div>
            ${edit ? html`<div class="fc-pd-acts"><button type="button" class="btn btn-ghost btn-sm" id="pd-wk">Marcar seg a sex</button><button type="button" class="btn btn-ghost btn-sm" id="pd-clr">Limpar dias</button></div>` : ''}
            <div class="fc-pf">
              <div class="fc-svc"><label>Apropriar (serviço)<select id="pd-svc" ${dis}><option value="">Sem apropriação</option>
                ${svcList.map(x => html`<option value="${x}" ${x === e.service ? 'selected' : ''}>${x}</option>`)}<option value="${NEW_SVC}">+ Outro serviço (digitar)…</option></select></label>
                <label id="pd-svc-new" hidden>Nome do serviço<input type="text" name="service_new" maxlength="120" autocomplete="off" placeholder="Ex.: Demolição"><small class="hint">Fica na lista desta obra para as próximas folhas.</small></label></div>
              ${mny ? html`<label>Pago pelo cliente<input type="number" step="0.01" min="0" name="client_paid" value="${e.client_paid || ''}" ${dis}></label>
                <label>Ajuste (±)<input type="number" step="0.01" name="adjust" value="${e.adjust || ''}" ${dis} placeholder="desconto / adiantamento"></label>
                <label>Motivo do ajuste<input type="text" name="adjust_note" value="${e.adjust_note || ''}" ${dis}></label>` : ''}
            </div>
            <div class="fc-calc" id="pd-calc">${personCalc(e)}</div>
            ${edit && !isNew ? html`<button type="button" class="btn btn-ghost btn-sm pf-danger fc-pd-rm" id="pd-rm" data-close>${icon('x')}Retirar da folha</button>` : ''}`,
          submitLabel: !edit ? 'Fechar' : isNew ? 'Incluir na folha' : 'Salvar',
          async onSubmit(f) {
            if (!edit) return true;
            const pick = document.getElementById('pd-svc').value;
            const typed = (f.service_new || '').replace(/\s+/g, ' ').trim();
            if (pick === NEW_SVC && !typed) throw new Error('Digite o nome do serviço ou escolha um da lista.');
            // Já existe com outra grafia de maiúsculas: usa o da lista, para não separar o custo em dois
            const service = pick === NEW_SVC ? svcList.find(x => x.toLowerCase() === typed.toLowerCase()) || typed : pick;
            Object.assign(e, { service }, mny ? { client_paid: f.client_paid, adjust: f.adjust, adjust_note: f.adjust_note } : {});
            const b = body();
            const row = { worker_id: e.worker_id, days: e.days, service: e.service, client_paid: e.client_paid, adjust: e.adjust, adjust_note: e.adjust_note };
            b.people = isNew ? [...b.people, row] : b.people.map(x => (x.worker_id === e.worker_id ? row : x));
            await api(`/field/sheets/${s.id}`, { method: 'PUT', body: b });
            return true;
          },
        });
        const box = document.getElementById('pd-days');
        const form = box?.closest('form');
        document.getElementById('pd-svc')?.addEventListener('change', ev => {
          const nw = document.getElementById('pd-svc-new');
          nw.hidden = ev.target.value !== NEW_SVC;
          if (!nw.hidden) nw.querySelector('input').focus();
        });
        const paint = () => {
          box.querySelectorAll('.fc-day').forEach(c => { const q = Number(e.days[c.dataset.day]) || 0; c.classList.toggle('q1', q === 1); c.classList.toggle('qh', q === 0.5); c.querySelector('b').textContent = qLabel(q); });
          document.getElementById('pd-calc').innerHTML = personCalc(e).toString();
        };
        if (edit && box) {
          box.addEventListener('click', ev => {
            const c = ev.target.closest('.fc-day');
            if (!c) return;
            const q = NEXT[Number(e.days[c.dataset.day]) || 0] ?? 0;
            if (q) e.days[c.dataset.day] = q; else delete e.days[c.dataset.day];
            paint();
          });
          document.getElementById('pd-wk').addEventListener('click', () => { for (const d of s.days) if (wd(d) >= 1 && wd(d) <= 5) e.days[d] = 1; paint(); });
          document.getElementById('pd-clr').addEventListener('click', () => { e.days = {}; paint(); });
          form.addEventListener('input', ev => { if (['client_paid', 'adjust'].includes(ev.target.name)) { e[ev.target.name] = ev.target.value; paint(); } });
          document.getElementById('pd-rm')?.addEventListener('click', () => { remove = true; });
        }
        const r = await done;
        if (remove) {
          if (!(await confirmSheet('Retirar da folha', `Retirar ${e.name} desta folha? As diárias marcadas serão perdidas.`, 'Retirar', true))) return;
          return saveAnd(x => { x.people = x.people.filter(y => y.worker_id !== e.worker_id); }, `${e.name} retirado(a) da folha.`);
        }
        if (r && edit) { dirty = false; toast(isNew ? `${e.name} incluído(a) na folha.` : 'Diárias salvas.'); render(); }
      };
      root.addEventListener('click', ev => {
        const b = ev.target.closest('[data-open-p]');
        if (b) openPerson(Number(b.dataset.openP));
      }, { signal });
      root.querySelectorAll('[data-rmc]').forEach(b => b.addEventListener('click', () => saveAnd(x => { x.contracts = x.contracts.filter(y => y.contract_id !== Number(b.dataset.rmc)); })));
      root.querySelector('#fc-addb')?.addEventListener('click', () => {
        const v = Number(root.querySelector('#fc-addp').value);
        if (!v) return toast('Escolha o profissional.', 'error');
        openPerson(v, s.available_workers.find(w => w.id === v));
      });
      root.querySelector('#fc-addp')?.addEventListener('change', ev => { const v = Number(ev.target.value); if (v) openPerson(v, s.available_workers.find(w => w.id === v)); });
      root.querySelector('#fc-addcb')?.addEventListener('click', () => {
        const v = Number(root.querySelector('#fc-addc').value);
        if (v) saveAnd(x => { x.contracts.push({ contract_id: v, pct: 0 }); });
      });
      root.querySelector('#fc-neww')?.addEventListener('click', () => workerSheet(null, mny, async w => { setTimeout(() => openPerson(w.id, w), 220); }, { obra: s.project.id }));
      root.querySelector('#fc-save')?.addEventListener('click', async e => {
        e.target.disabled = true;
        try { await save(); render(); } catch (ex) { toast(ex.message, 'error'); e.target.disabled = false; }
      });
      root.querySelectorAll('[data-payer]').forEach(b => b.addEventListener('click', async () => {
        const payer = b.dataset.payer;
        if (payer === (s.payer || '')) return;
        const put = extra => api(`/field/sheets/${s.id}/payer`, { method: 'PUT', body: { payer, ...extra } });
        try {
          if (dirty) await save(true);
          let r;
          if (!edit && payer === 'empresa') {
            // Folha já fechada: passa a ter pagamento no Financeiro
            r = await sheet({ title: 'A empresa paga esta folha', submitLabel: 'Gerar no Financeiro',
              body: html`<p class="muted" style="margin-top:0">A folha já está fechada: o pagamento é gerado agora no Financeiro. Se todas as pessoas já estão marcadas como pagas, ele entra como pago.</p>
                <div class="field"><label class="req" for="pg-d">Vencimento do pagamento</label><input type="date" id="pg-d" name="pay_date" required value="${s.pay_date || todayISO()}"></div>`,
              onSubmit: f => put({ pay_date: f.pay_date }) });
          } else if (s.payment) {
            const paid = s.payment.status === 'paga';
            if (!(await confirmSheet(payer ? 'O cliente paga esta folha' : 'Limpar quem paga', `O pagamento de ${money(s.payment.amount)} ${paid ? `já está baixado como pago no Financeiro${s.payment.paid_date ? ` (${fmtDate(s.payment.paid_date)})` : ''} e` : ''} será retirado ${paid ? 'de lá' : 'do Financeiro'}. ${paid ? 'As datas e os comprovantes marcados na folha continuam aqui. ' : ''}Para voltar, escolha “Empresa”.`, 'Retirar do Financeiro', true))) return;
            r = await put({ confirm_paid: paid });
          } else r = await put();
          if (!r) return;
          toast(r.generated ? 'Pagamento gerado no Financeiro.' : r.removed ? 'Pagamento retirado do Financeiro.' : payer ? `Folha marcada: ${payer} paga.` : 'Quem paga ficou sem informar.');
          render();
        } catch (ex) { toast(ex.message, 'error'); }
      }));
      root.querySelector('[data-del]')?.addEventListener('click', async () => {
        if (!(await confirmSheet('Excluir folha', `Excluir a folha ${s.code} de ${s.project.code}? As diárias e medições lançadas nela serão apagadas.`, 'Excluir', true))) return;
        try { await api(`/field/sheets/${s.id}`, { method: 'DELETE' }); dirty = false; toast('Folha excluída.'); navigate(`/campo?obra=${s.project.id}`); } catch (ex) { toast(ex.message, 'error'); }
      });
      root.querySelector('[data-close]')?.addEventListener('click', async () => {
        try { if (dirty) await save(true); } catch (ex) { return toast(ex.message, 'error'); }
        const r = await api(`/field/sheets/${s.id}`);
        const pd = root.querySelector('#fc-payd')?.value || r.pay_date || todayISO();
        const ok = await sheet({
          title: `Fechar a folha ${s.code}`,
          body: html`<p class="muted" style="margin-top:0">Total ${money(r.totals.total)}${r.totals.client ? ` · pago pelo cliente ${money(r.totals.client)}` : ''}. Os valores, diárias e PIX ficam congelados. Se a <b>empresa</b> paga, o pagamento da parte dela é gerado no Financeiro, com a lista de PIX por pessoa; se o <b>cliente</b> paga ou não for informado, nada vai para o Financeiro. Para corrigir depois, use Reabrir.</p>
            ${payerField('fc-cpg', r.payer, 'Não informado (não vai para o Financeiro)')}
            <div class="field"><label class="req" for="fc-cpd">Vencimento do pagamento</label><input type="date" id="fc-cpd" name="pay_date" required value="${pd}"></div>`,
          submitLabel: 'Fechar folha',
          onSubmit: f => api(`/field/sheets/${s.id}/close`, { method: 'POST', body: f }),
        });
        if (ok) {
          toast(ok.generated ? 'Folha fechada. Pagamento gerado no Financeiro.' : ok.payer === 'cliente' ? 'Folha fechada: o cliente paga, nada foi para o Financeiro.' : ok.payer ? 'Folha fechada (sem valor a pagar pela empresa).' : 'Folha fechada sem informar quem paga: não foi para o Financeiro.');
          // Conferência dos pagamentos já feitos (folha reaberta e corrigida)
          if (ok.owing?.length || ok.overpaid?.length) {
            await sheet({ title: 'Conferência dos pagamentos já feitos', submitLabel: 'Entendi',
              body: html`${ok.owing?.length ? html`<p style="margin-top:0"><b>Ainda a pagar</b> a quem já recebeu parte do valor:</p>
                  <ul class="fc-reopen-list">${ok.owing.map(o => html`<li><span>${o.name} · recebeu ${money(o.paid)} de ${money(o.due)}</span><b>${money(o.rest)}</b></li>`)}</ul>` : ''}
                ${ok.overpaid?.length ? html`<p><b>Pago a mais</b> (o valor diminuiu na correção):</p>
                  <ul class="fc-reopen-list fc-over">${ok.overpaid.map(o => html`<li><span>${o.name} · recebeu ${money(o.paid)}, devido ${money(o.due)}</span><b>+${money(o.extra)}</b></li>`)}</ul>
                  <p class="muted">Combine a devolução ou desconte numa próxima folha (por exemplo, como ajuste ou dívida do profissional).</p>` : ''}`,
              onSubmit: () => true });
          }
          render();
        }
      });
      // Editar o período (só com a folha aberta). Salva antes o que estiver pendente.
      root.querySelector('[data-period]')?.addEventListener('click', async () => {
        try { if (dirty) await save(true); } catch (ex) { return toast(ex.message, 'error'); }
        const cur = await api(`/field/sheets/${s.id}`);
        const r = await sheet({
          title: `Período da folha ${s.code}`,
          body: html`<div class="form-row"><div class="field"><label class="req" for="fp-s">Início</label><input type="date" id="fp-s" name="start_date" required value="${cur.start_date}"></div>
            <div class="field"><label class="req" for="fp-e">Fim</label><input type="date" id="fp-e" name="end_date" required value="${cur.end_date}"></div></div>
            <span class="hint">Até 31 dias. As diárias lançadas continuam nos mesmos dias; se algum dia lançado ficar fora do novo período, o sistema pergunta antes de removê-lo.</span>`,
          submitLabel: 'Salvar período',
          async onSubmit(f) {
            if (!f.start_date || !f.end_date) throw new Error('Informe o início e o fim do período.');
            if (f.end_date < f.start_date) throw new Error('O fim não pode ser antes do início.');
            return f;
          },
        });
        if (!r) return;
        if (r.start_date === cur.start_date && r.end_date === cur.end_date) return;
        const out = cur.people.map(e => ({ name: e.name, days: Object.keys(e.days || {}).filter(d => Number(e.days[d]) && (d < r.start_date || d > r.end_date)).sort() })).filter(x => x.days.length);
        let drop = false;
        if (out.length) {
          const n = out.reduce((a, x) => a + x.days.length, 0);
          drop = await sheet({
            title: 'Diárias fora do novo período',
            danger: true,
            submitLabel: 'Sim, alterar e remover',
            body: html`<p class="muted" style="margin-top:0">Com o período ${fmtDate(r.start_date)} a ${fmtDate(r.end_date)}, ${n === 1 ? 'esta diária fica' : `estas ${n} diárias ficam`} de fora e ${n === 1 ? 'será removida' : 'serão removidas'} da folha:</p>
              <ul class="fc-per-out">${out.map(x => html`<li><b>${x.name}</b> — ${x.days.map(dm).join(', ')}</li>`)}</ul>
              <p class="muted">Quer continuar? Para manter essas diárias, cancele e escolha um período que inclua esses dias.</p>`,
          }).then(x => x !== null);
          if (!drop) return;
        }
        try {
          await api(`/field/sheets/${s.id}/period`, { method: 'PUT', body: { ...r, drop_outside: drop } });
          dirty = false;
          toast(`Período alterado para ${fmtDate(r.start_date)} a ${fmtDate(r.end_date)}.`);
          render();
        } catch (ex) { toast(ex.message, 'error'); }
      });
      root.querySelector('[data-reopen]')?.addEventListener('click', async () => {
        // Quem já recebeu nesta folha (no todo ou em parte): os pagamentos continuam registrados; o motivo é obrigatório
        const paidL = [...(s.people || []).map(e => ({ name: e.name, paid: e.paid_amount || 0 })), ...(s.contracts || []).map(x => ({ name: x.worker_name, paid: x.paid_amount || 0 }))].filter(x => x.paid > 0.005);
        if (!paidL.length) {
          if (!(await confirmSheet('Reabrir a folha', s.payment ? 'O pagamento pendente gerado por esta folha será removido do Financeiro e gerado de novo no próximo fechamento.' : 'A folha volta a ficar aberta para correção.', 'Reabrir', true))) return;
          try { await api(`/field/sheets/${s.id}/reopen`, { method: 'POST' }); toast('Folha reaberta.'); render(); } catch (ex) { toast(ex.message, 'error'); }
          return;
        }
        const ok = await sheet({ title: `Reabrir a folha ${s.code}`, submitLabel: 'Reabrir para corrigir', danger: true,
          body: html`<p class="muted" style="margin-top:0">Já receberam nesta folha:</p>
            <ul class="fc-reopen-list">${paidL.map(x => html`<li><span>${x.name}</span><b>${money(x.paid)}</b></li>`)}</ul>
            <p class="muted">Os pagamentos e comprovantes <b>continuam registrados</b>. Quem já recebeu não pode sair da folha, mas dias e valores podem ser corrigidos.
              Ao fechar de novo, cada pessoa é conferida: se o valor aumentar, a diferença fica a pagar; se diminuir e ela tiver recebido a mais, aparece o aviso.
              O pagamento no Financeiro é removido e gerado de novo no fechamento.</p>
            <div class="field"><label class="req" for="fc-rr">Motivo da reabertura</label><textarea id="fc-rr" name="reason" rows="2" maxlength="500" required placeholder="Ex.: diária do João lançada errada"></textarea></div>`,
          onSubmit: f => { if (!String(f.reason || '').trim()) throw new Error('Informe o motivo da reabertura.'); return api(`/field/sheets/${s.id}/reopen`, { method: 'POST', body: f }); } });
        if (ok) { toast('Folha reaberta para correção. Os pagamentos feitos continuam registrados.'); render(); }
      });
      // Aviso ao sair com alterações não salvas
      const onLeave = e => { if (dirty && root.isConnected) { e.preventDefault(); e.returnValue = ''; } };
      window.addEventListener('beforeunload', onLeave);
      window.addEventListener('hashchange', function off() {
        if (root.isConnected) return;
        window.removeEventListener('beforeunload', onLeave); window.removeEventListener('hashchange', off);
      });
    },
  };
}

// ---------- Profissionais ----------
async function workerSheet(w, mny, done, { pixTypes = ['CPF', 'CNPJ', 'Telefone', 'E-mail', 'Aleatória'], leaders = null, projects = null, obra = 0 } = {}) {
  const v = w || { kind: 'diarista', active: 1 };
  // Líder: pessoa da equipe interna; no organograma ela mostra a equipe de campo por função
  const base = leaders && projects ? null : await api('/field/workers');
  const ld = [...(leaders || base.leaders || [])];
  const obras = projects || base.projects || [];
  if (v.leader_id && !ld.some(x => x.id === v.leader_id)) ld.push({ id: v.leader_id, name: v.leader_name || 'Líder atual', is_external: v.leader_external });
  const ldOpt = x => html`<option value="${x.id}" ${x.id === v.leader_id ? 'selected' : ''}>${x.name}${x.job_title ? ` · ${x.job_title}` : ''}</option>`;
  // Obras em que o profissional aparece; no cadastro feito dentro de uma obra, ela já vem marcada
  const sel = new Set(w ? v.project_ids || [] : obra ? [obra] : []);
  return sheet({
    title: w ? w.name : 'Novo profissional',
    body: html`<div class="field"><label class="req" for="fw-n">Nome</label><input type="text" id="fw-n" name="name" required maxlength="120" value="${v.name || ''}"></div>
      <div class="form-row"><div class="field"><label for="fw-k">Tipo</label><select id="fw-k" name="kind"><option value="diarista" ${v.kind === 'diarista' ? 'selected' : ''}>Diarista (mão de obra própria)</option><option value="empreiteiro" ${v.kind === 'empreiteiro' ? 'selected' : ''}>Empreiteiro</option></select></div>
        <div class="field"><label for="fw-r">Função</label><input type="text" id="fw-r" name="role" maxlength="60" value="${v.role || ''}" placeholder="Pedreiro, Ajudante, Mestre…"></div></div>
      <div class="field"><label for="fw-l">Líder</label><select id="fw-l" name="leader_id"><option value="">Sem líder</option>
          <optgroup label="Equipe">${ld.filter(x => !x.is_external).map(ldOpt)}</optgroup>
          ${ld.some(x => x.is_external) ? html`<optgroup label="Terceirizados">${ld.filter(x => x.is_external).map(ldOpt)}</optgroup>` : ''}</select>
        <span class="hint">Qualquer pessoa do organograma, inclusive terceirizados. No organograma, o líder mostra quantas pessoas por função estão ligadas a ele.</span></div>
      <fieldset class="field fw-obras"><legend>Obras em que aparece</legend>
        ${obras.length ? html`<div class="fw-ob">${obras.map(p => html`<label><input type="checkbox" data-obra="${p.id}" ${sel.has(p.id) ? 'checked' : ''}><span><b>${p.code}</b> ${p.name}</span></label>`)}</div>` : html`<p class="muted">Nenhuma obra liberada.</p>`}
        <span class="hint">O profissional aparece para incluir nas folhas (e nas empreitadas) só das obras marcadas. Sem nenhuma marcada, aparece em todas.</span></fieldset>
      ${mny ? html`<div class="form-row"><div class="field"><label for="fw-d">Valor da diária</label><input type="number" step="0.01" min="0" id="fw-d" name="daily_rate" value="${v.daily_rate ?? ''}"></div>
          <div class="field"><label for="fw-doc">CPF / CNPJ</label><input type="text" id="fw-doc" name="doc" maxlength="30" value="${v.doc || ''}"></div></div>
        <div class="form-row"><div class="field"><label for="fw-pt">Tipo do PIX</label><select id="fw-pt" name="pix_type"><option value="">—</option>${pixTypes.map(t => html`<option ${v.pix_type === t ? 'selected' : ''}>${t}</option>`)}</select></div>
          <div class="field"><label for="fw-p">Chave PIX</label><input type="text" id="fw-p" name="pix" maxlength="120" value="${v.pix || ''}"></div></div>
        <div class="field"><label for="fw-u">Usuário do sistema</label><select id="fw-u" name="user_id"><option value="">Sem usuário</option>${(v.user_id && !ld.some(x => x.id === v.user_id) ? [{ id: v.user_id, name: v.user_name || 'Usuário atual' }, ...ld] : ld).map(x => html`<option value="${x.id}" ${x.id === v.user_id ? 'selected' : ''}>${x.name}${x.job_title ? ` · ${x.job_title}` : ''}</option>`)}</select>
          <span class="hint">Se o profissional tem acesso ao sistema, escolha o usuário dele: os comprovantes dos pagamentos aparecem no Meu painel dessa pessoa.</span></div>
        <div class="field"><label for="fw-ph">Telefone</label><input type="text" id="fw-ph" name="phone" maxlength="30" value="${v.phone || ''}"></div>
        <div class="field"><label for="fw-no">Observações</label><textarea id="fw-no" name="notes" rows="2">${v.notes || ''}</textarea></div>
        ${w ? html`<label class="pr-se-check"><input type="checkbox" name="active" value="1" ${v.active ? 'checked' : ''}> Ativo</label>` : ''}`
        : html`<span class="hint">Valor da diária, documento e PIX são preenchidos pelo escritório.</span>`}`,
    submitLabel: w ? 'Salvar' : 'Cadastrar',
    async onSubmit(f, form) {
      if (w) f.active = f.active ? 1 : 0;
      f.project_ids = [...form.querySelectorAll('[data-obra]:checked')].map(x => Number(x.dataset.obra));
      const r = await api(w ? `/field/workers/${w.id}` : '/field/workers', { method: w ? 'PUT' : 'POST', body: f });
      await done?.(r);
      return r;
    },
  });
}

// Função com a diária genérica (usada na equipe dos itens do check-list)
function roleSheet(r, done) {
  const pending = sheet({ title: r ? 'Editar função' : 'Nova função', submitLabel: 'Salvar',
    body: html`<div class="field"><label class="req" for="fr-name">Função</label><input id="fr-name" name="name" type="text" maxlength="80" required value="${r?.name || ''}" placeholder="Ex.: Pedreiro"></div>
      <div class="field"><label for="fr-rate">Diária genérica (R$)</label><input id="fr-rate" name="daily_rate" type="text" inputmode="decimal" value="${r?.daily_rate ? n2(r.daily_rate) : ''}" placeholder="0,00">
        <span class="hint">Itens em aberto acompanham o valor atual. Itens já marcados como Conforme mantêm o valor da época.</span></div>
      ${r ? html`<button type="button" class="btn btn-danger-ghost btn-sm" data-role-del>${icon('trash')}Excluir função</button>` : ''}`,
    onSubmit: d => api(r ? `/field/roles/${r.id}` : '/field/roles', { method: r ? 'PUT' : 'POST', body: { name: d.name, daily_rate: num(d.daily_rate) } }) });
  document.querySelector('.sheet [data-role-del]')?.addEventListener('click', async () => {
    try {
      await api(`/field/roles/${r.id}`, { method: 'DELETE' });
      document.querySelector('.sheet [data-close]')?.click();
      toast('Função excluída.');
      done();
    } catch (ex) { toast(ex.message, 'err'); }
  });
  pending.then(saved => { if (saved) { toast('Função salva.'); done(); } });
}

export async function workers({ render, query, navigate }) {
  const d = await api('/field/workers');
  const sit = ['inativos', 'todos'].includes(query.get('sit')) ? query.get('sit') : 'ativos';
  const obra = Number(query.get('obra')) || 0;
  // Filtro por obra: os ligados a ela e os sem obra escolhida (aparecem em todas)
  const inObra = w => !obra || !w.project_ids.length || w.project_ids.includes(obra);
  const base = d.workers.filter(inObra);
  const shown = base.filter(w => sit === 'todos' || (sit === 'ativos' ? w.active : !w.active));
  const nAt = base.filter(w => w.active).length;
  const mny = d.can_money;
  const sitHref = k => { const q = new URLSearchParams(); if (obra) q.set('obra', obra); if (k !== 'ativos') q.set('sit', k); const x = q.toString(); return `#/campo/profissionais${x ? `?${x}` : ''}`; };
  const row = w => html`<li class="fc-wrow ${w.active ? '' : 'fc-off'}"><div class="grow"><div class="row-title">${w.name}${w.active ? '' : ' (inativo)'}</div>
    <div class="row-meta"><span>${w.kind === 'empreiteiro' ? 'Empreiteiro' : 'Diarista'}</span>${w.role ? html`<span>${w.role}</span>` : ''}${w.leader_name ? html`<span>Líder: ${w.leader_name}${w.leader_external ? ' (terceirizado)' : ''}</span>` : ''}
      <span class="${w.projects.length ? '' : 'muted'}">${w.projects.length ? `Obras: ${w.projects.map(p => p.code).join(', ')}` : 'Todas as obras'}</span>${mny && w.kind === 'diarista' ? html`<span>Diária ${money(w.daily_rate)}</span>` : ''}${mny && w.pix ? html`<span>PIX ${w.pix_type ? `(${w.pix_type}) ` : ''}${w.pix}</span>` : ''}${mny && !w.daily_rate && w.kind === 'diarista' ? html`<span class="fc-warn">sem valor da diária</span>` : ''}</div></div>
    ${mny ? html`<button type="button" class="btn btn-ghost btn-sm" data-ed="${w.id}">${icon('edit')}Editar</button>` : ''}</li>`;
  const group = (k, label) => { const l = shown.filter(w => w.kind === k); return html`<section class="card section"><div class="card-head"><h2>${label}</h2><span class="sub">${l.length}</span></div>
    ${l.length ? html`<ul class="rows">${l.map(row)}</ul>` : html`<p class="muted card-body">Nenhum cadastrado.</p>`}</section>`; };
  return {
    title: 'Profissionais · Folha de Campo',
    html: html`${pageHead({ eyebrow: 'Folha de Campo', title: 'Profissionais', sub: mny ? 'Diaristas (função e valor da diária) e empreiteiros, com documento e PIX.' : 'Diaristas e empreiteiros da Folha de Campo.',
        actions: html`<button type="button" class="btn btn-primary" data-new>${icon('plus')}Novo profissional</button>` })}
      ${fieldTabs('prof', 0)}
      ${d.projects.length > 1 ? html`<div class="fc-filter section"><label for="fw-obra">Obra</label><select id="fw-obra"><option value="">Todas as obras</option>${d.projects.map(p => html`<option value="${p.id}" ${obra === p.id ? 'selected' : ''}>${p.code} · ${p.name}</option>`)}</select></div>` : ''}
      <div class="fc-chips section">${[['ativos', 'Ativos', nAt], ['inativos', 'Inativos', base.length - nAt], ['todos', 'Todos', base.length]].map(([k, l, n]) => html`<a href="${sitHref(k)}" class="fc-chip ${sit === k ? 'on' : ''}">${l} <b>${n}</b></a>`)}</div>
      ${group('diarista', 'Diaristas (mão de obra própria)')}${group('empreiteiro', 'Empreiteiros')}
      ${mny ? html`<section class="card section"><div class="card-head"><h2>Funções e diária genérica</h2><button type="button" class="btn btn-ghost btn-sm fc-role-new" data-role-new>${icon('plus')}Nova função</button></div>
        <p class="muted card-body fc-role-hint">Usada na equipe dos itens do check-list quando você indica só a função, sem escolher o profissional.</p>
        ${d.roles.length ? html`<ul class="rows">${d.roles.map(r => html`<li class="fc-wrow"><div class="grow"><div class="row-title">${r.name}</div>
          <div class="row-meta">${r.daily_rate ? html`<span>Diária ${money(r.daily_rate)}</span>` : html`<span class="fc-warn">sem valor da diária</span>`}</div></div>
          <button type="button" class="btn btn-ghost btn-sm" data-role-ed="${r.id}">${icon('edit')}Editar</button></li>`)}</ul>` : html`<p class="muted card-body">Nenhuma função cadastrada.</p>`}</section>` : ''}`,
    mount(root) {
      if (!mny) root.querySelectorAll('[data-money-tab]').forEach(x => x.remove());
      const opts = { pixTypes: d.pix_types, leaders: d.leaders, projects: d.projects, obra };
      root.querySelector('[data-new]').addEventListener('click', () => workerSheet(null, mny, () => { toast('Profissional cadastrado.'); render(); }, opts));
      root.querySelectorAll('[data-ed]').forEach(b => b.addEventListener('click', () => workerSheet(d.workers.find(w => w.id === Number(b.dataset.ed)), mny, () => { toast('Cadastro salvo.'); render(); }, opts)));
      root.querySelector('#fw-obra')?.addEventListener('change', e => { const q = new URLSearchParams(); if (e.target.value) q.set('obra', e.target.value); if (sit !== 'ativos') q.set('sit', sit); const x = q.toString(); navigate(`/campo/profissionais${x ? `?${x}` : ''}`); });
      root.querySelector('[data-role-new]')?.addEventListener('click', () => roleSheet(null, render));
      root.querySelectorAll('[data-role-ed]').forEach(b => b.addEventListener('click', () => roleSheet(d.roles.find(r => r.id === Number(b.dataset.roleEd)), render)));
    },
  };
}

// ---------- Empreitadas ----------
const C_ST = { andamento: 'Em andamento', paralisada: 'Paralisada', concluida: 'Concluída', cancelada: 'Cancelada' };
const cTag = st => html`<span class="fc-cst fc-cst-${st}">${C_ST[st] || st}</span>`;
export async function contracts({ query, navigate, render }) {
  const obra = Number(query.get('obra')) || 0;
  const sit = C_ST[query.get('sit')] ? query.get('sit') : 'todas';
  const [all_, sh, wk] = await Promise.all([api('/field/contracts', { query: { obra: obra || '' } }), api('/field/sheets'), api('/field/workers')]);
  const list = all_.filter(c => sit === 'todas' || c.status === sit);
  const sitUrl = k => { const q = new URLSearchParams(); if (obra) q.set('obra', obra); if (k !== 'todas') q.set('sit', k); const x = q.toString(); return `#/campo/empreitadas${x ? `?${x}` : ''}`; };
  const mny = wk.can_money;
  const projects = sh.projects;
  const emp = wk.workers.filter(w => w.kind === 'empreiteiro' && w.active);
  const form = c => sheet({
    title: c ? c.service : 'Nova empreitada',
    body: html`<div class="field"><label class="req" for="ec-p">Obra</label><select id="ec-p" name="project_id" required ${c ? 'disabled' : ''}>${!obra && !c ? html`<option value="">Escolha…</option>` : ''}${projects.map(p => html`<option value="${p.id}" ${(c ? c.project_id : obra) === p.id ? 'selected' : ''}>${p.code} · ${p.name}</option>`)}</select></div>
      <div class="field"><label class="req" for="ec-w">Empreiteiro</label><select id="ec-w" name="worker_id" required><option value="">Escolha…</option>${emp.map(w => html`<option value="${w.id}" data-ob="${w.project_ids.join(',')}" ${c?.worker_id === w.id ? 'selected' : ''}>${w.name}</option>`)}</select>
        ${!emp.length ? html`<span class="hint">Cadastre o empreiteiro em Profissionais (tipo Empreiteiro).</span>` : ''}</div>
      <div class="field"><label class="req" for="ec-s">Serviço</label><input type="text" id="ec-s" name="service" required maxlength="200" value="${c?.service || ''}" placeholder="Ex.: Pintura da fachada"></div>
      <div class="form-row"><div class="field"><label class="req" for="ec-t">Valor total</label><input type="number" step="0.01" min="0" id="ec-t" name="total" required value="${c?.total ?? ''}"></div>
        <div class="field"><label for="ec-d">Início</label><input type="date" id="ec-d" name="start_date" value="${c?.start_date || ''}"></div></div>
      <div class="field"><label for="ec-n">Observações</label><textarea id="ec-n" name="notes" rows="2">${c?.notes || ''}</textarea></div>
      <div class="field"><label for="ec-st">Situação</label><select id="ec-st" name="status">${Object.entries(C_ST).map(([k, l]) => html`<option value="${k}" ${(c?.status || 'andamento') === k ? 'selected' : ''}>${l}</option>`)}</select>
        <span class="hint">Só empreitadas em andamento podem ser medidas nas folhas.</span></div>`,
    submitLabel: c ? 'Salvar' : 'Cadastrar',
    async onSubmit(f) {
      if (c) f.project_id = c.project_id;
      const r = await api(c ? `/field/contracts/${c.id}` : '/field/contracts', { method: c ? 'PUT' : 'POST', body: f });
      toast(c ? 'Empreitada salva.' : 'Empreitada cadastrada.');
      render();
      return r;
    },
  });
  return {
    title: 'Empreitadas · Folha de Campo',
    html: html`${pageHead({ eyebrow: 'Folha de Campo', title: 'Empreitadas', sub: 'Contrato com o empreiteiro na obra: medido em % a cada folha, com acumulado e saldo.',
        actions: mny ? html`<button type="button" class="btn btn-primary" data-new>${icon('plus')}Nova empreitada</button>` : '' })}
      ${fieldTabs('emp', mny ? obra : 0)}
      <div class="fc-filter section"><label for="ec-obra">Obra</label><select id="ec-obra"><option value="">Todas as obras</option>${projects.map(p => html`<option value="${p.id}" ${obra === p.id ? 'selected' : ''}>${p.code} · ${p.name}</option>`)}</select></div>
      <div class="fc-chips section">${[['todas', 'Todas', all_.length], ...Object.entries(C_ST).map(([k, l]) => [k, l, all_.filter(c => c.status === k).length])].map(([k, l, n]) => html`<a href="${sitUrl(k)}" class="fc-chip ${sit === k ? 'on' : ''}">${l} <b>${n}</b></a>`)}</div>
      ${list.length ? html`<section class="card section"><ul class="rows">${list.map(c => html`<li class="fc-wrow ${['concluida', 'cancelada'].includes(c.status) ? 'fc-off' : ''}"><div class="grow">
          <div class="row-title">${c.service} · ${c.worker_name} ${cTag(c.status)}</div>
          <div class="row-meta"><span>${c.project_code}</span>${mny ? html`<span>Contrato ${money(c.total)}</span><span>Medido ${money(c.measured)}</span><span>Saldo ${money(c.balance)}</span>` : ''}<span>${n2(c.measured_pct)}% medido</span></div>
          <div class="fc-bar"><span style="width:${Math.min(100, c.measured_pct)}%"></span></div></div>
          ${mny ? html`<button type="button" class="btn btn-ghost btn-sm" data-ed="${c.id}">${icon('edit')}Editar</button>` : ''}</li>`)}</ul></section>`
        : html`<div class="empty-state"><h2>Nenhuma empreitada${sit !== 'todas' ? ` ${C_ST[sit].toLowerCase()}` : ''}${obra ? ' nesta obra' : ''}</h2><p>${mny ? 'Cadastre a empreitada (empreiteiro, serviço e valor total) para medi-la nas folhas.' : 'O escritório cadastra as empreitadas da obra.'}</p></div>`}`,
    mount(root) {
      if (!mny) root.querySelectorAll('[data-money-tab]').forEach(x => x.remove());
      root.querySelector('#ec-obra').addEventListener('change', e => { const q = new URLSearchParams(); if (e.target.value) q.set('obra', e.target.value); if (sit !== 'todas') q.set('sit', sit); const x = q.toString(); navigate(`/campo/empreitadas${x ? `?${x}` : ''}`); });
      // Empreiteiros da obra escolhida (ou sem obra definida); o atual da empreitada sempre aparece
      const open = c => {
        const done = form(c);
        const p = document.getElementById('ec-p'), w = document.getElementById('ec-w');
        const filter = () => w && [...w.options].forEach(o => {
          if (!o.value) return;
          const ob = o.dataset.ob ? o.dataset.ob.split(',').map(Number) : [];
          const ok = !ob.length || !p.value || ob.includes(Number(p.value)) || Number(o.value) === c?.worker_id;
          o.hidden = !ok; o.disabled = !ok;
          if (!ok && o.selected) w.value = '';
        });
        p?.addEventListener('change', filter);
        filter();
        return done;
      };
      root.querySelector('[data-new]')?.addEventListener('click', () => open(null));
      root.querySelectorAll('[data-ed]').forEach(b => b.addEventListener('click', () => open(list.find(c => c.id === Number(b.dataset.ed)))));
    },
  };
}

// ---------- Consolidado da obra ----------
export async function summary({ query, navigate }) {
  const sh = await api('/field/sheets');
  const obra = Number(query.get('obra')) || sh.projects[0]?.id || 0;
  const d = obra ? await api('/field/summary', { query: { obra } }) : null;
  return {
    title: 'Consolidado · Folha de Campo',
    html: html`${pageHead({ eyebrow: 'Folha de Campo', title: 'Consolidado da obra', sub: 'Por profissional: diárias, medido, pago pelo cliente e parte da empresa (paga ou a pagar no Financeiro).' })}
      ${fieldTabs('cons', obra)}
      <div class="fc-filter section"><label for="cs-obra">Obra</label><select id="cs-obra">${sh.projects.map(p => html`<option value="${p.id}" ${obra === p.id ? 'selected' : ''}>${p.code} · ${p.name}</option>`)}</select></div>
      ${!d ? html`<div class="empty-state"><h2>Nenhuma obra</h2></div>` : html`
        <div class="pf-kpis section">
          <div><span>Folhas</span><b>${d.sheets}</b></div>
          <div><span>Em folhas abertas</span><b>${money(d.totals.open)}</b></div>
          <div><span>A pagar (Financeiro)</span><b>${money(d.totals.pending)}</b></div>
          <div class="pf-kt"><span>Pago pela empresa</span><b>${money(d.totals.paid)}</b></div>
        </div>
        <section class="card section"><div class="card-head"><h2>${icon('users')}Mão de obra própria</h2><span class="sub">${d.workers.length}</span></div>
          ${d.workers.length ? html`<div class="fc-table-wrap"><table class="fc-table"><thead><tr><th>Profissional</th><th>Diárias</th><th>Medido</th><th>Pago cliente</th><th>Empresa paga</th><th>Empresa a pagar</th><th>Em aberto</th></tr></thead>
            <tbody>${d.workers.map(w => html`<tr><td><b>${w.name}</b><small>${w.role || ''} · ${w.sheets} folha(s)</small></td><td>${n2(w.diarias)}</td><td>${money(w.total)}</td><td>${money(w.client)}</td><td>${money(w.company_paid)}</td>
              <td class="${w.company_pending ? 'fc-warn' : ''}">${money(w.company_pending)}</td><td>${money(w.open)}</td></tr>`)}</tbody></table></div>`
            : html`<p class="muted card-body">Nenhuma diária lançada.</p>`}</section>
        <section class="card section"><div class="card-head"><h2>${icon('contract')}Empreitadas</h2><span class="sub">${money(d.totals.contracts_measured)} de ${money(d.totals.contracts_total)}</span></div>
          ${d.contracts.length ? html`<ul class="rows">${d.contracts.map(c => html`<li class="fc-wrow"><div class="grow"><div class="row-title">${c.service} · ${c.worker_name}</div>
            <div class="row-meta"><span>Contrato ${money(c.total)}</span><span>Medido ${money(c.measured)} (${n2(c.measured_pct)}%)</span><span>Saldo ${money(c.balance)}</span></div>
            <div class="fc-bar"><span style="width:${Math.min(100, c.measured_pct)}%"></span></div></div></li>`)}</ul>` : html`<p class="muted card-body">Nenhuma empreitada.</p>`}</section>`}`,
    mount(root) {
      root.querySelector('#cs-obra')?.addEventListener('change', e => navigate(`/campo/consolidado?obra=${e.target.value}`));
    },
  };
}

// ---------- Resumo por obra e análise ----------
// Cores validadas (daltonismo e contraste): mão de obra própria e empreitadas
const C_MO = '#2563A8', C_EMP = '#E0661C';
const MON = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const monLabel = ym => `${MON[Number(ym.slice(5, 7)) - 1]}/${ym.slice(2, 4)}`;
const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
const kfmt = v => (Math.abs(v) >= 1000 ? `R$ ${n2(Math.round(v / 100) / 10)} mil` : money(v));
const tip = (title, rows) => `${title}|${rows.join('|')}`;
const legend = html`<div class="fa-legend"><span><i style="background:${C_MO}"></i>Mão de obra própria</span><span><i style="background:${C_EMP}"></i>Empreitadas</span></div>`;

function insights(d) {
  const t = d.totals, out = [];
  if (!t.sheets) return out;
  out.push(`Total medido de ${money(t.total)} em ${t.sheets} folha(s): ${pct(t.people, t.total)}% mão de obra própria e ${pct(t.contracts, t.total)}% empreitadas.`);
  if (t.diarias) out.push(`${n2(t.diarias)} diárias com custo médio de ${money(t.avg_daily)} por diária e equipe média de ${n2(t.avg_team)} pessoa(s) por dia trabalhado.`);
  if (d.obras.length > 1) { const o = d.obras[0]; out.push(`${o.code} · ${o.name} concentra ${pct(o.total, t.total)}% do custo medido (${money(o.total)}).`); }
  if (d.months.length > 1) {
    const top = [...d.months].sort((a, b) => b.total - a.total)[0];
    const [prev, last] = d.months.slice(-2);
    const v = prev.total ? Math.round(((last.total - prev.total) / prev.total) * 100) : null;
    out.push(`Mês de maior custo: ${monLabel(top.month)} (${money(top.total)}).${v !== null ? ` ${monLabel(last.month)} ${v >= 0 ? 'subiu' : 'caiu'} ${Math.abs(v)}% em relação a ${monLabel(prev.month)}.` : ''}`);
  }
  const sv = d.services.filter(s => s.name !== 'Sem apropriação');
  if (sv.length) out.push(`Serviço com maior custo: ${sv[0].name} (${money(sv[0].total)}, ${pct(sv[0].total, t.total)}%).`);
  const none = d.services.find(s => s.name === 'Sem apropriação');
  if (none && none.total) out.push(`${money(none.total)} de mão de obra sem serviço apropriado — preencha "Apropriar" nas folhas para a análise por serviço ficar completa.`);
  if (t.client) out.push(`O cliente pagou diretamente ${money(t.client)} (${pct(t.client, t.total)}% do medido).`);
  if (t.pending) out.push(`${money(t.pending)} a pagar no Financeiro (folhas fechadas ainda não pagas).`);
  if (t.open) out.push(`${money(t.open)} em folhas ainda abertas (não fechadas).`);
  const ct = d.contracts.filter(c => c.status === 'andamento');
  if (ct.length) { const tot = ct.reduce((a, c) => a + c.total, 0), med = ct.reduce((a, c) => a + c.measured, 0); out.push(`Empreitadas em andamento: ${pct(med, tot)}% medido, saldo de ${money(tot - med)} a medir.`); }
  // Medição do terceiro e dívidas anteriores (situação das obras até hoje)
  const m = t.meas, db = t.debts;
  if (m?.count) out.push(`Medição do terceiro: medido ${money(m.measured)} contra ${money(m.covered)} de folhas cobertas — ${m.paid_more > 0.004 ? `pago a mais ${money(m.paid_more)}${m.prior ? ` (dos quais ${money(m.prior)} anterior)` : ''}` : 'sem valor pago a mais'}${m.left_over > 0.004 ? `, sobrando ${money(m.left_over)}` : ''}.`);
  if (db?.empresa_deve) out.push(`A empresa ainda deve ${money(db.empresa_deve)} de dívidas anteriores aos profissionais.`);
  if (db?.profissional_deve) out.push(`Os profissionais devem ${money(db.profissional_deve)} à empresa (adiantamentos/dívidas anteriores em aberto).`);
  return out;
}

export async function analysisView({ query, navigate }) {
  const qs = { obra: query.get('obra') || '', de: query.get('de') || '', ate: query.get('ate') || '' };
  const d = await api('/field/analysis', { query: qs });
  const t = d.totals;
  const maxM = Math.max(1, ...d.months.map(m => m.total));
  const maxS = Math.max(1, ...d.services.map(s => s.total));
  const maxO = Math.max(1, ...d.obras.map(o => o.total));
  const maxW = Math.max(1, ...d.workers.map(w => w.total));
  const sbar = (a, b, max) => html`<div class="fa-hbar">${a ? html`<span style="width:${(a / max) * 100}%;background:${C_MO}"></span>` : ''}${b ? html`<span style="width:${(b / max) * 100}%;background:${C_EMP}"></span>` : ''}</div>`;
  const ins = insights(d);
  return {
    title: 'Resumo e análise · Folha de Campo',
    html: html`${pageHead({ eyebrow: 'Folha de Campo', title: 'Resumo e análise', sub: 'Resumo por obra e análise do custo de mão de obra própria e empreitadas. Cada folha entra no mês do seu fim.' })}
      ${fieldTabs('ana', Number(qs.obra) || 0)}
      <form class="fa-filters section" id="fa-f">
        <label>Obra<select name="obra"><option value="">Todas as obras</option>${d.projects.map(p => html`<option value="${p.id}" ${Number(qs.obra) === p.id ? 'selected' : ''}>${p.code} · ${p.name}</option>`)}</select></label>
        <label>De<input type="month" name="de" value="${qs.de}"></label>
        <label>Até<input type="month" name="ate" value="${qs.ate}"></label>
        ${qs.obra || qs.de || qs.ate ? html`<a class="btn btn-ghost btn-sm" href="#/campo/resumo">Limpar</a>` : ''}
      </form>
      ${!t.sheets ? html`<div class="empty-state"><h2>Nenhuma folha no filtro</h2><p>Ajuste a obra ou o período.</p></div>` : html`
      <div class="pf-kpis fa-kpis section">
        <div class="pf-kt"><span>Total medido</span><b>${money(t.total)}</b></div>
        <div><span>Mão de obra própria</span><b>${money(t.people)}</b></div>
        <div><span>Empreitadas</span><b>${money(t.contracts)}</b></div>
        <div><span>Diárias</span><b>${n2(t.diarias)}</b></div>
        <div><span>Custo médio / diária</span><b>${money(t.avg_daily)}</b></div>
        <div><span>Equipe média / dia</span><b>${n2(t.avg_team)}</b></div>
        <div><span>Pago pelo cliente</span><b>${money(t.client)}</b></div>
        <div><span>Empresa: pago</span><b>${money(t.paid)}</b></div>
        <div><span>Empresa: a pagar</span><b>${money(t.pending)}</b></div>
        <div><span>Em folhas abertas</span><b>${money(t.open)}</b></div>
      </div>
      ${t.meas.count || t.debts.empresa_deve || t.debts.profissional_deve || t.debts.pago_mais ? html`<h3 class="fa-subh">Medição do terceiro e dívidas anteriores <small>(obras do filtro, situação até hoje)</small></h3>
      <div class="pf-kpis fa-kpis fa-kpis2 section">
        <div><span>Medido (BM)</span><b>${money(t.meas.measured)}</b><small>${t.meas.count} medição(ões)</small></div>
        <div><span>Folhas cobertas</span><b>${money(t.meas.covered)}</b></div>
        <div><span>Pago a mais</span><b class="${t.meas.paid_more > 0.004 ? 'fm-neg' : ''}">${money(t.meas.paid_more)}</b><small>${t.meas.prior ? `dos quais anterior ${money(t.meas.prior)}` : 'folhas acima do medido'}</small></div>
        <div><span>Sobrando da medição</span><b class="${t.meas.left_over > 0.004 ? 'fm-pos' : ''}">${money(t.meas.left_over)}</b></div>
        <div><span>Empresa deve (anterior)</span><b class="fd-owed">${money(t.debts.empresa_deve)}</b><small>a pagar aos profissionais</small></div>
        <div><span>Devem à empresa</span><b class="fd-due">${money(t.debts.profissional_deve)}</b><small>adiantamentos / dívidas</small></div>
      </div>` : ''}
      ${ins.length ? html`<section class="card section"><div class="card-head"><h2>${icon('info')}Destaques</h2></div><ul class="fa-ins">${ins.map(x => html`<li>${x}</li>`)}</ul></section>` : ''}
      <section class="card section"><div class="card-head"><h2>${icon('projects')}Resumo por obra</h2><span class="sub">${d.obras.length}</span></div>
        <div class="fc-table-wrap"><table class="fc-table fa-obras"><thead><tr><th>Obra</th><th>Folhas</th><th>Diárias</th><th>Equipe/dia</th><th>Mão de obra</th><th>Empreitadas</th><th>Total</th><th class="fa-barcol"></th><th>Cliente</th><th>Empresa paga</th><th>A pagar</th><th>Em aberto</th></tr></thead>
          <tbody>${d.obras.map(o => html`<tr data-href="#/campo/consolidado?obra=${o.project_id}" data-tip="${tip(`${o.code} · ${o.name}`, [`Mão de obra: ${money(o.people)}`, `Empreitadas: ${money(o.contracts)}`, `Custo médio/diária: ${money(o.avg_daily)}`, `Última folha até ${fmtDate(o.last_end)}`])}">
            <td><b>${o.code}</b><small>${o.name}${o.open_sheets ? ` · ${o.open_sheets} aberta(s)` : ''}</small></td><td>${o.sheets}</td><td>${n2(o.diarias)}</td><td>${n2(o.avg_team)}</td>
            <td>${money(o.people)}</td><td>${money(o.contracts)}</td><td><b>${money(o.total)}</b></td><td class="fa-barcol">${sbar(o.people, o.contracts, maxO)}</td>
            <td>${money(o.client)}</td><td>${money(o.paid)}</td><td class="${o.pending ? 'fc-warn' : ''}">${money(o.pending)}</td><td>${money(o.open)}</td></tr>`)}</tbody>
          ${d.obras.length > 1 ? html`<tfoot><tr><td><b>Total</b></td><td>${t.sheets}</td><td>${n2(t.diarias)}</td><td>${n2(t.avg_team)}</td><td>${money(t.people)}</td><td>${money(t.contracts)}</td><td><b>${money(t.total)}</b></td><td class="fa-barcol"></td><td>${money(t.client)}</td><td>${money(t.paid)}</td><td>${money(t.pending)}</td><td>${money(t.open)}</td></tr></tfoot>` : ''}</table></div>
        <p class="hint card-body">Toque na obra para ver o consolidado por profissional.</p></section>
      ${d.obras.some(o => o.meas.count || o.debts.empresa_deve || o.debts.profissional_deve || o.debts.pago_mais) ? html`<section class="card section"><div class="card-head"><h2>${icon('contract')}Medição do terceiro e dívidas por obra</h2><span class="sub">até hoje</span></div>
        <div class="fc-table-wrap"><table class="fc-table"><thead><tr><th>Obra</th><th>Medido (BM)</th><th>Folhas cobertas</th><th>Pago a mais</th><th>Sobrando</th><th>Saldo</th><th>Empresa deve</th><th>Devem à empresa</th></tr></thead>
          <tbody>${d.obras.filter(o => o.meas.count || o.debts.empresa_deve || o.debts.profissional_deve || o.debts.pago_mais).map(o => html`<tr data-href="#/campo?obra=${o.project_id}">
            <td><b>${o.code}</b><small>${o.name}</small></td><td>${money(o.meas.measured)}</td><td>${money(o.meas.covered)}</td>
            <td class="${o.meas.paid_more > 0.004 ? 'fm-neg' : ''}">${money(o.meas.paid_more)}${o.meas.prior ? html`<small>anterior ${money(o.meas.prior)}</small>` : ''}</td>
            <td class="${o.meas.left_over > 0.004 ? 'fm-pos' : ''}">${money(o.meas.left_over)}</td><td class="${o.meas.saldo < -0.004 ? 'fm-neg' : o.meas.saldo > 0.004 ? 'fm-pos' : ''}">${money(o.meas.saldo)}</td>
            <td class="fd-owed">${money(o.debts.empresa_deve)}</td><td class="fd-due">${money(o.debts.profissional_deve)}</td></tr>`)}</tbody></table></div>
        <p class="hint card-body">Toque na obra para ver a medição e as dívidas com o detalhe.</p></section>` : ''}
      <div class="fa-grid">
        <section class="card section"><div class="card-head"><h2>${icon('calendar')}Custo por mês</h2></div><div class="card-body">${legend}
          <div class="fa-cols">${d.months.map(m => html`<div class="fa-col" data-tip="${tip(monLabel(m.month), [`Mão de obra: ${money(m.people)}`, `Empreitadas: ${money(m.contracts)}`, `Total: ${money(m.total)}`, `${n2(m.diarias)} diárias`])}">
            <em>${kfmt(m.total)}</em><div class="fa-stack" style="height:${(m.total / maxM) * 100}%">${m.contracts ? html`<span style="flex:${m.contracts};background:${C_EMP}"></span>` : ''}${m.people ? html`<span style="flex:${m.people};background:${C_MO}"></span>` : ''}</div><small>${monLabel(m.month)}</small></div>`)}</div></div></section>
        <section class="card section"><div class="card-head"><h2>${icon('checklist')}Custo por serviço (apropriação)</h2></div><div class="card-body">${legend}
          <ul class="fa-bars">${d.services.slice(0, 12).map(s => html`<li data-tip="${tip(s.name, [`Mão de obra: ${money(s.people)} (${n2(s.diarias)} diárias)`, `Empreitadas: ${money(s.contracts)}`, `${pct(s.total, t.total)}% do total`])}"><div class="fa-bl"><span>${s.name}</span><b>${money(s.total)}</b></div>${sbar(s.people, s.contracts, maxS)}</li>`)}</ul></div></section>
      </div>
      <div class="fa-grid">
        <section class="card section"><div class="card-head"><h2>${icon('users')}Por função</h2></div>
          <div class="fc-table-wrap"><table class="fc-table"><thead><tr><th>Função</th><th>Pessoas</th><th>Diárias</th><th>Custo</th><th>Média/diária</th></tr></thead>
            <tbody>${d.roles.map(r => html`<tr><td><b>${r.name}</b></td><td>${r.workers}</td><td>${n2(r.diarias)}</td><td>${money(r.total)}</td><td>${money(r.avg_daily)}</td></tr>`)}</tbody></table></div></section>
        <section class="card section"><div class="card-head"><h2>${icon('user')}Maiores valores por profissional</h2></div><div class="card-body">${legend}
          <ul class="fa-bars">${d.workers.map(w => html`<li data-tip="${tip(w.name, [w.kind === 'empreiteiro' ? 'Empreiteiro' : `${w.role || 'Diarista'} · ${n2(w.diarias)} diárias`, `Total: ${money(w.total)}`, `Obras: ${w.obras.join(', ')}`])}"><div class="fa-bl"><span>${w.name}<small>${w.kind === 'empreiteiro' ? 'Empreiteiro' : `${w.role || ''} · ${n2(w.diarias)} diárias`}</small></span><b>${money(w.total)}</b></div>
            <div class="fa-hbar"><span style="width:${(w.total / maxW) * 100}%;background:${w.kind === 'empreiteiro' ? C_EMP : C_MO}"></span></div></li>`)}</ul></div></section>
      </div>
      ${d.contracts.length ? html`<section class="card section"><div class="card-head"><h2>${icon('contract')}Empreitadas: medido e saldo</h2></div><ul class="rows">${d.contracts.map(c => html`<li class="fc-wrow ${['concluida', 'cancelada'].includes(c.status) ? 'fc-off' : ''}"><div class="grow">
        <div class="row-title">${c.service} · ${c.worker_name} ${cTag(c.status)}</div><div class="row-meta"><span>${c.project_code}</span><span>Contrato ${money(c.total)}</span><span>Medido ${money(c.measured)} (${n2(c.measured_pct)}%)</span><span>Saldo ${money(c.balance)}</span></div>
        <div class="fc-bar"><span style="width:${Math.min(100, c.measured_pct)}%"></span></div></div></li>`)}</ul></section>` : ''}`}
      <div class="fa-tip" hidden></div>`,
    mount(root) {
      const form = root.querySelector('#fa-f');
      form.addEventListener('change', () => {
        const q = new URLSearchParams([...new FormData(form)].filter(([, v]) => v)).toString();
        navigate(`/campo/resumo${q ? `?${q}` : ''}`);
      });
      root.querySelectorAll('tr[data-href]').forEach(tr => tr.addEventListener('click', () => { location.hash = tr.dataset.href; }));
      // Dica ao passar o mouse (ou tocar) em barras, colunas e linhas
      const box = root.querySelector('.fa-tip');
      const show = (el, x, y) => {
        const [title, ...rows] = el.dataset.tip.split('|');
        box.innerHTML = html`<b>${title}</b>${rows.map(r => html`<span>${r}</span>`)}`.toString();
        box.hidden = false;
        const w = box.offsetWidth, h = box.offsetHeight;
        box.style.left = `${Math.max(8, Math.min(window.innerWidth - w - 8, x + 12))}px`;
        box.style.top = `${Math.max(8, y - h - 12)}px`;
      };
      root.querySelectorAll('[data-tip]').forEach(el => {
        el.addEventListener('mousemove', e => show(el, e.clientX, e.clientY));
        el.addEventListener('mouseleave', () => { box.hidden = true; });
        el.addEventListener('touchstart', e => { const p = e.touches[0]; show(el, p.clientX, p.clientY); }, { passive: true });
      });
      window.addEventListener('scroll', function hide() { if (!root.isConnected) return window.removeEventListener('scroll', hide); box.hidden = true; }, { passive: true });
    },
  };
}

// ---------- Pagamentos: quem recebe, quanto e o PIX ----------
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); }
  catch {
    const ta = document.createElement('textarea'); ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove();
  }
}
// O container da tela é reaproveitado (entre telas e ao redesenhar a mesma): os cliques ligados nele valem só
// até o próximo desenho ou a saída da tela — senão cada "Reabrir"/"Salvar" somava outra cópia (janelas em dobro)
function scoped(root) {
  root.__fcOff?.abort();
  const c = new AbortController();
  root.__fcOff = c;
  window.addEventListener('hashchange', () => c.abort(), { once: true, signal: c.signal });
  return c.signal;
}
// Botões "Copiar" (PIX ou lista) em qualquer tela da Folha de Campo
function bindCopy(root, signal) {
  bindPixButtons(root, signal);
  root.addEventListener('click', async e => {
    const b = e.target.closest('[data-copy]');
    if (!b) return;
    await copyText(b.dataset.copy);
    toast(b.dataset.copyMsg || 'Copiado.');
  }, { signal });
}
const pixCell = p => (p.pix
  ? html`<span class="fp-pix"><span class="fp-pt">${p.pix_type || 'PIX'}</span><code>${p.pix}</code></span>`
  : html`<span class="fp-pix fp-nopix">${icon('alert')}<span>Sem PIX — <a href="#/campo/profissionais">completar</a></span></span>`);
const copyOnly = p => (p.pix ? html`<button type="button" class="btn btn-ghost btn-sm" data-copy="${p.pix}" data-copy-msg="PIX de ${p.name} copiado.">Copiar PIX</button>` : '');
// Comprovantes dos pagamentos registrados (links pequenos)
const payFiles = (pays = []) => {
  const files = pays.flatMap(x => x.files || []);
  return files.length ? html`<span class="fp-files">${files.map((f, i) => html`<a href="/api/field-pay-files/${f.id}" target="_blank" rel="noopener" title="${f.original_name || 'comprovante'}">${icon(f.mime === 'application/pdf' ? 'file' : 'image')}${files.length > 1 ? i + 1 : 'comprovante'}</a>`)}</span>` : '';
};
// Recibo da pessoa com o comprovante do pagamento na página seguinte (um PDF só para enviar)
const recLink = rec => (rec ? html`<a class="pf-reclink" href="${rec}" title="Recibo com o comprovante do pagamento, num PDF só para enviar à pessoa">${icon('print')}recibo + comprovante</a>` : '');
const paidTag = (d, lines, pays, rec) => html`<span class="fp-paid">${icon('check')}Pago${d ? ` ${dm(d)}` : ''}${lines ? html` <button type="button" class="fp-undo" data-unpay="${lines}">desfazer</button>` : ''}${payFiles(pays)}${recLink(rec)}</span>`;
// paid: undefined = sem ação (folha aberta); lines = lançamentos a marcar; due/paidSoFar = pagamento parcial
const actCell = (p, { lines, paidAt, canPay, due, paidSoFar = 0, pays, rec } = {}) => html`<span class="fp-copy">${paidAt !== undefined && paidAt !== null ? paidTag(paidAt, lines, pays, rec) : html`${copyOnly(p)}${pixButton({ name: p.name, pix: p.pix, pix_type: p.pix_type, amount: canPay ? due ?? p.amount : Math.max(0, (p.amount || 0) - paidSoFar), description: 'Folha de Campo' })}
  ${paidSoFar > 0.004 ? html`<span class="fp-part">Pago ${money(paidSoFar)} · falta ${money(due)} <button type="button" class="fp-undo" data-unpay="${lines}">desfazer</button>${payFiles(pays)}${recLink(rec)}</span>` : ''}
  ${canPay ? html`<button type="button" class="btn btn-primary btn-sm" data-pay="${lines}" data-who="${p.name}" data-amt="${due ?? p.amount}" data-paid="${paidSoFar}">${icon('check')}${paidSoFar > 0.004 ? 'Pagar restante' : 'Marcar pago'}</button>` : ''}`}</span>`;
const copyBtn = p => actCell(p);
const payText = list => list.map(p => `${p.name} — ${money(p.amount)}${p.pix ? ` — PIX ${p.pix_type ? `(${p.pix_type}) ` : ''}${p.pix}` : ' — SEM PIX'}`).join('\n');
// Lista da folha: Quem recebe · PIX · Valor · Copiar
const payHead = html`<li class="fp-row fp-head"><span>Quem recebe</span><span>PIX</span><span class="fp-num">Valor</span><span></span></li>`;
// open: id do profissional — o nome vira botão que abre a janela das diárias
const payRow = (p, act = {}) => html`<li class="fp-row ${act.paidAt ? 'fp-isPaid' : ''}">${act.open
  ? html`<button type="button" class="fp-who fp-edit" data-open-p="${act.open}" title="Ver ou editar as diárias"><b>${p.name}</b><small>${p.what || p.role || ''}</small></button>`
  : html`<span class="fp-who"><b>${p.name}</b><small>${p.what || p.role || ''}</small></span>`}${pixCell(p)}<strong class="fp-num fp-val">${money(p.amount)}</strong>${actCell(p, act)}</li>`;

// Pagar: janela com quanto pagou (um lançamento: pode ser parcial), data, observação e comprovante (foto ou PDF)
async function askPaid(lines, who, due, done, paidSoFar = 0) {
  const single = lines.length === 1;
  const p = sheet({
    title: paidSoFar > 0.004 ? 'Pagar o restante' : 'Registrar pagamento',
    body: html`<p class="muted" style="margin-top:0">${who}${single ? html` · a pagar <b>${money(due)}</b>${paidSoFar > 0.004 ? html` (já pago ${money(paidSoFar)})` : ''}` : html` · total <b>${money(due)}</b>`}</p>
      ${single ? html`<div class="field"><label class="req" for="mp-v">Quanto pagou</label><input type="number" step="0.01" min="0.01" id="mp-v" name="amount" required value="${(Math.round(due * 100) / 100).toFixed(2)}"></div>
        <div class="fm-live" id="mp-live"></div>`
        : html`<p class="hint">Cada um recebe o valor que falta. Para pagar parte de alguém, use o botão da própria pessoa.</p>`}
      <div class="field"><label class="req" for="mp-d">Data do pagamento</label><input type="date" id="mp-d" name="paid_date" required value="${todayISO()}" max="${todayISO()}"></div>
      <div class="field"><label for="mp-n">Observação</label><input type="text" id="mp-n" name="notes" maxlength="500" placeholder="Ex.: PIX enviado pelo celular da obra; adiantamento…"></div>
      <div class="field"><label for="mp-f">Comprovante (foto ou PDF, opcional)</label><input type="file" id="mp-f" accept="image/*,application/pdf,.pdf" multiple></div>
      <span class="hint">Quando todos da folha estiverem pagos, o pagamento da folha é baixado no Financeiro automaticamente.</span>`,
    submitLabel: 'Registrar pagamento',
    async onSubmit(f, form) {
      const files = await readAttachments(form.querySelector('#mp-f').files || []);
      const body = { lines, paid: true, paid_date: f.paid_date, notes: f.notes, files };
      if (single) {
        const v = num(f.amount);
        if (!(v > 0)) throw new Error('Informe quanto pagou.');
        body.amount = v;
      }
      return api('/field/paid', { method: 'POST', body });
    },
  });
  // Mostra na hora se o pagamento é parcial (o restante segue a pagar) ou se passou do valor
  const v = document.getElementById('mp-v'), live = document.getElementById('mp-live');
  const upd = () => {
    if (!live) return;
    const x = num(v.value), rest = Math.round((due - x) * 100) / 100;
    live.innerHTML = (rest > 0.004 ? html`<span>Pagamento <b>parcial</b>: continua a pagar <b>${money(rest)}</b></span>`
      : rest < -0.004 ? html`<span class="fc-warn">Pagou <b>${money(-rest)}</b> a mais do que o valor a pagar</span>` : html`<span>Quita o valor a pagar</span>`).toString();
  };
  v?.addEventListener('input', upd); upd();
  const r = await p;
  if (r) { toast(r.partial ? 'Pagamento parcial registrado. O restante continua a pagar.' : 'Pagamento registrado.'); done(); }
}
function bindPaid(root, done, signal) {
  root.addEventListener('click', async e => {
    const p = e.target.closest('[data-pay]');
    if (p) return askPaid(p.dataset.pay.split(','), p.dataset.who, Number(p.dataset.amt) || 0, done, Number(p.dataset.paid) || 0);
    const u = e.target.closest('[data-unpay]');
    if (u) {
      if (!(await confirmSheet('Desfazer pagamento', 'Volta a ficar a pagar. Se o pagamento da folha já estava baixado no Financeiro, ele volta a pendente.', 'Desfazer', true))) return;
      try { await api('/field/paid', { method: 'POST', body: { lines: u.dataset.unpay.split(','), paid: false } }); toast('Pagamento desfeito.'); done(); } catch (ex) { toast(ex.message, 'error'); }
    }
  }, { signal });
}

// Lista da própria folha (valores ao vivo enquanto aberta)
function sheetPayList(people, contracts, calcP, calcC) {
  return [...people.map(e => ({ line: `p${e.id}`, worker_id: e.worker_id, paid_at: e.paid_at, paid_amount: e.paid_amount || 0, payments: e.payments || [], name: e.name, role: e.role, pix: e.pix, pix_type: e.pix_type, amount: calcP(e).company, what: `${e.role || 'Diarista'} · ${n2(calcP(e).diarias)} diária(s)` })),
    ...contracts.map(c => ({ line: `c${c.id}`, paid_at: c.paid_at, paid_amount: c.paid_amount || 0, payments: c.payments || [], name: c.worker_name, role: 'Empreiteiro', pix: c.pix, pix_type: c.pix_type, amount: calcC(c).company, what: `Empreitada ${c.service} · ${n2(num(c.pct))}%` }))]
    .filter(p => p.amount > 0.004).sort((a, b) => b.amount - a.amount);
}

export async function paymentsView({ query, navigate, render }) {
  const obra = Number(query.get('obra')) || 0;
  // Sempre com o histórico: já pago, a pagar e previsto por pessoa. Filtro: todos ou só quem tem a receber
  const onlyDue = query.get('ver') === 'areceber';
  const d = await api('/field/payments', { query: { obra: obra || '', pagos: '1' } });
  const qsOf = (o, due) => { const q = new URLSearchParams(); if (o) q.set('obra', o); if (due) q.set('ver', 'areceber'); const x = q.toString(); return `/campo/pagamentos${x ? `?${x}` : ''}`; };
  const t = d.totals;
  const people = d.people.filter(p => !onlyDue || p.pending > 0 || p.open > 0 || p.debt > 0)
    .map(p => ({ ...p, items: [...p.items].sort((a, b) => ({ pending: 0, open: 1, paid: 2 }[a.state] - { pending: 0, open: 1, paid: 2 }[b.state]) || String(b.paid_at || b.period).localeCompare(String(a.paid_at || a.period))) }));
  const nDue = d.people.filter(p => p.pending > 0 || p.open > 0 || p.debt > 0).length;
  // Dívida anterior da pessoa (separada das folhas): + a empresa deve · − a pessoa deve à empresa
  const debtLi = x => html`<li class="fd-li"><a href="#/campo?obra=${x.project_id}"><b>Dívida anterior</b> · ${fmtDate(x.origin_date)}</a><small>${x.project_code} · ${x.kind_label} · ${x.reason}</small>
    <span class="${x.signed > 0 ? 'fd-owed' : 'fd-due'}">${x.signed > 0 ? '+' : '−'}${money(x.amount)} ${x.status === 'quitada' ? html`<span class="fp-paid">Quitada ${dm(x.settled_date)}</span>` : html`<span class="fc-pay">Em aberto</span>`}</span></li>`;
  const pendList = d.people.filter(p => p.pending > 0).map(p => ({ ...p, amount: p.pending }));
  // Lançamento: a pagar (com o já pago, se parcial), pago (com comprovante) ou previsto; abaixo, o histórico dos pagamentos
  const payHist = i => (i.payments?.length ? html`<small class="fp-hist">${i.payments.map(x => html`<span>${dm(x.paid_date)} · ${money(x.amount)}${x.notes ? ` · ${x.notes}` : ''}${payFiles([x])}</span>`)}</small>` : '');
  const stTxt = i => (i.state === 'pending' ? html`<span class="fc-pay">A pagar${i.due_date ? ` ${fmtDate(i.due_date)}` : ''}</span>${i.paid_amount ? html`<span class="fp-part">pago ${money(i.paid_amount)} de ${money(i.total)} <button type="button" class="fp-undo" data-unpay="${i.line}">desfazer</button></span>` : ''}<button type="button" class="btn btn-ghost btn-sm" data-pay="${i.line}" data-who="${i.code}" data-amt="${i.amount}" data-paid="${i.paid_amount || 0}">${i.paid_amount ? 'Pagar restante' : 'Marcar pago'}</button>${payHist(i)}`
    : i.state === 'paid' ? html`${paidTag(i.paid_at, i.line, i.payments, `#/campo/recibos/${i.sheet_id}?pessoa=${i.line}`)}${payHist(i)}` : html`<span class="fp-prev">Folha aberta (previsto)</span>`);
  return {
    title: 'Pagamentos · Folha de Campo',
    html: html`${pageHead({ eyebrow: 'Folha de Campo', title: 'Pagamentos', sub: 'Quem recebe, quanto e o PIX: o que já foi pago, o que está a pagar e o previsto de cada pessoa, em todas as folhas.',
        actions: pendList.length ? html`<button type="button" class="btn btn-primary" data-copy="${payText(pendList)}" data-copy-msg="Lista de pagamentos copiada.">${icon('file')}Copiar lista a pagar</button>` : '' })}
      ${fieldTabs('pag', obra)}
      <div class="fc-filter section"><label for="fp-obra">Obra</label><select id="fp-obra"><option value="">Todas as obras</option>${d.projects.map(p => html`<option value="${p.id}" ${obra === p.id ? 'selected' : ''}>${p.code} · ${p.name}</option>`)}</select>
      </div>
      <div class="fc-chips section"><a href="#${qsOf(obra, false)}" class="fc-chip ${!onlyDue ? 'on' : ''}">Todos <b>${d.people.length}</b></a><a href="#${qsOf(obra, true)}" class="fc-chip ${onlyDue ? 'on' : ''}">Com valor a receber <b>${nDue}</b></a></div>
      <div class="pf-kpis fp-kpis section">
        <div class="pf-kt"><span>A pagar (folhas fechadas)</span><b>${money(t.pending)}</b></div>
        <div><span>Previsto (folhas abertas)</span><b>${money(t.open)}</b></div>
        <div><span>Já pago</span><b class="fr-ok">${money(t.paid)}</b></div>
        ${t.debt_owed ? html`<div><span>Dívida anterior (empresa deve)</span><b class="fd-owed">${money(t.debt_owed)}</b></div>` : ''}
        ${t.debt_due ? html`<div><span>Dívida anterior (devem à empresa)</span><b class="fd-due">${money(t.debt_due)}</b></div>` : ''}
      </div>
      ${d.payers.unset || d.payers.client ? html`<div class="notice ${d.payers.unset ? 'notice-warn' : ''} section">${icon(d.payers.unset ? 'alert' : 'info')}<span>${[d.payers.unset ? `${d.payers.unset} folha(s) sem informar quem paga: aparecem aqui, mas não vão para o Financeiro. Abra a folha e escolha.` : '',
        d.payers.client ? `${d.payers.client} folha(s) paga(s) pelo cliente não entram nesta lista.` : ''].filter(Boolean).join(' ')}</span></div>` : ''}
      ${people.length ? html`<section class="card section"><ul class="fpp-list">
          <li class="fpp-row fpp-head"><span>Quem recebe</span><span>PIX</span><span class="fpp-nums"><span>Já pago</span><span>A pagar</span><span>Previsto</span><span>Adiantamento / deve à empresa</span></span><span></span></li>
          ${people.map(p => html`<li class="fpp-row"><span class="fp-who fpp-who"><b>${p.name}</b><small>${p.role || ''}</small>${p.debt_owed ? html`<small class="fd-tag fd-owed">Dívida anterior: empresa deve ${money(p.debt_owed)}</small>` : ''}</span>
            <span class="fpp-pix">${pixCell(p)}</span>
            <span class="fpp-nums"><span class="fp-pd" data-l="Já pago">${p.paid ? money(p.paid) : '—'}</span><strong class="fp-val" data-l="A pagar">${p.pending ? money(p.pending) : '—'}</strong>
              <span class="fp-open" data-l="Previsto">${p.open ? money(p.open) : '—'}</span><span class="fd-due" data-l="Adiantamento / deve à empresa">${p.debt_due ? money(p.debt_due) : '—'}</span></span>
            <span class="fpp-act">${(() => { const pend = p.items.filter(i => i.state === 'pending'); const one = pend.length === 1 ? pend[0] : null;
              return actCell({ ...p, amount: p.pending }, { canPay: p.pending > 0, lines: pend.map(i => i.line).join(','), due: p.pending, paidSoFar: one ? one.paid_amount || 0 : 0, pays: one ? one.payments : [] }); })()}</span>
            <details class="fp-det fpp-det"><summary>${p.items.length} lançamento(s) · total ${money(p.paid + p.pending + p.open)}${p.debts.length ? ` · ${p.debts.length} dívida(s) anterior(es)` : ''}</summary><ul>${p.items.map(i => html`<li><a href="#/campo/${i.sheet_id}"><b>${i.code}</b> · ${i.period}</a><small>${i.project_name} · ${i.what}</small><span>${money(i.amount)} ${stTxt(i)}</span></li>`)}${p.debts.map(debtLi)}</ul></details></li>`)}
          <li class="fpp-row fpp-foot"><span class="fpp-who"><b>Total</b></span><span class="fpp-pix"></span><span class="fpp-nums"><span class="fp-pd" data-l="Já pago">${money(people.reduce((a, p) => a + p.paid, 0))}</span><strong class="fp-val" data-l="A pagar">${money(people.reduce((a, p) => a + p.pending, 0))}</strong>
            <span class="fp-open" data-l="Previsto">${money(people.reduce((a, p) => a + p.open, 0))}</span><span class="fd-due" data-l="Adiantamento / deve à empresa">${money(people.reduce((a, p) => a + p.debt_due, 0))}</span></span><span></span></li></ul></section>`
        : html`<div class="empty-state"><h2>${onlyDue ? 'Ninguém com valor a receber' : 'Nenhum pagamento ainda'}</h2><p>${onlyDue ? 'Todas as folhas fechadas estão pagas.' : 'Os valores aparecem aqui quando houver folhas com diárias ou empreitadas.'}</p></div>`}
      <p class="muted pf-foot">O pagamento das folhas que a empresa paga é registrado no Financeiro (uma tarefa por folha fechada, com esta mesma lista). Folhas abertas aparecem como previsto até serem fechadas.</p>`,
    mount(root) {
      const signal = scoped(root);
      bindCopy(root, signal);
      bindPaid(root, render, signal);
      root.querySelector('#fp-obra').addEventListener('change', e => navigate(qsOf(e.target.value, onlyDue)));
    },
  };
}
