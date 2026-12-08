// Nota fiscal da Folha (Administrativa): quem emite nota informa número, data e arquivo da nota do mês
import { html, api, icon, todayISO } from '../core.js';
import { toast, sheet, readAttachments } from '../ui.js';

const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const money = v => (v === null || v === undefined ? '—' : BRL.format(Number(v) || 0));
const refLabel = ref => `${ref.slice(5, 7)}/${ref.slice(0, 4)}`;

// Janela de informar a nota (a própria pessoa no Meu painel, ou quem tem a Folha na folha do mês)
export async function invoiceSheet({ entryId, ref, amount, company, who, current }) {
  const r = await sheet({
    title: `Nota fiscal · Folha ${refLabel(ref)}${who ? ` · ${who}` : ''}`,
    body: html`<p class="muted" style="margin:0 0 8px">Valor do mês: <b>${money(amount)}</b>${company ? html` · emitir para <b>${company}</b>` : ''}</p>
      <div class="form-row"><div class="field"><label class="req" for="nf-n">Número da nota</label><input type="text" id="nf-n" name="number" maxlength="40" required value="${current?.number || ''}"></div>
        <div class="field"><label class="req" for="nf-d">Data de emissão</label><input type="date" id="nf-d" name="issue_date" max="${todayISO()}" required value="${current?.issue_date || todayISO()}"></div></div>
      <div class="field"><label for="nf-f">Arquivo da nota (PDF ou imagem)</label><input type="file" id="nf-f" name="nf_file" accept="application/pdf,image/png,image/jpeg,image/webp">
        ${current?.file_url ? html`<span class="hint">Já existe um arquivo: escolha outro só se quiser trocar.</span>` : html`<span class="hint">Anexe o PDF da nota para o Financeiro conferir.</span>`}</div>`,
    submitLabel: current ? 'Salvar nota' : 'Informar nota',
    onSubmit: async (x, form) => {
      if (!String(x.number || '').trim()) throw new Error('Informe o número da nota.');
      if (!x.issue_date) throw new Error('Informe a data de emissão.');
      const files = form.querySelector('[name=nf_file]').files;
      const att = files.length ? (await readAttachments(files))[0] : null;
      return api(`/payroll/entries/${entryId}/invoice`, { method: 'PUT', body: { number: x.number, issue_date: x.issue_date, file: att ? { data: att.data, name: att.name } : null } });
    },
  });
  if (r) toast('Nota fiscal informada.');
  return r;
}

// Alerta destacado no Meu painel: notas a emitir (folha fechada)
export function pendingInvoiceAlert(list) {
  if (!list?.length) return '';
  return html`<section class="mr-alert section nf-alert" role="alert">
    <div class="mr-alert-h">${icon('file')}<div><b>${list.length === 1 ? 'Emita a nota fiscal da folha' : `Emita as ${list.length} notas fiscais da folha`}</b>
      <small>A folha do mês foi fechada. Emita a nota do valor abaixo e informe o número, a data e o arquivo.</small></div></div>
    <ul class="mr-alert-l">${list.map(i => html`<li><span><b>Folha ${refLabel(i.ref)}</b><small>${i.company_name ? `${i.company_name} · ` : ''}${money(i.amount)}</small></span>
      <button type="button" class="btn btn-sm mr-sign-btn" data-nf-entry="${i.entry_id}">${icon('file')}Informar nota emitida</button></li>`)}</ul>
  </section>`;
}
export function bindInvoiceAlert(root, list, reload) {
  root.querySelectorAll('[data-nf-entry]').forEach(b => b.addEventListener('click', async () => {
    const i = list.find(x => x.entry_id === Number(b.dataset.nfEntry));
    if (i && await invoiceSheet({ entryId: i.entry_id, ref: i.ref, amount: i.amount, company: i.company_name })) reload();
  }));
}
