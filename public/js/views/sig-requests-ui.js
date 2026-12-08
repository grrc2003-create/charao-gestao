// Pedidos de troca/remoção de assinatura salva: o administrador aprova ou recusa (card no topo do Meu painel)
import { html, api, icon, fmtDateTime, scopedSignal } from '../core.js';
import { toast, sheet } from '../ui.js';

export async function loadSigRequests(user) {
  if (user?.role !== 'admin') return [];
  return api('/signature-requests').catch(() => []);
}

export function sigRequestsCard(list) {
  if (!list?.length) return '';
  return html`<section class="mr-alert section sig-req-card" aria-label="Trocas de assinatura aguardando aprovação">
    <div class="mr-alert-h">${icon('shield')}<div><b>${list.length === 1 ? '1 pedido de assinatura aguardando aprovação' : `${list.length} pedidos de assinatura aguardando aprovação`}</b><small>A troca só vale depois de aprovada. As assinaturas já feitas nos documentos não mudam.</small></div></div>
    ${list.map(r => html`<div class="sig-req">
      <div class="sig-req-who"><b>${r.user_name}</b><span class="muted">${r.job_title ? `${r.job_title} · ` : ''}${r.kind === 'remocao' ? 'pede a remoção' : `pede a troca (${r.source === 'arquivo' ? 'imagem enviada' : 'desenho'})`} · ${fmtDateTime(r.requested_at)}</span>
        ${r.reason ? html`<span class="muted">Motivo: ${r.reason}</span>` : ''}</div>
      <div class="sig-req-imgs">
        <figure><figcaption>Atual</figcaption>${r.current_url ? html`<img src="${r.current_url}" alt="Assinatura atual de ${r.user_name}">` : html`<span class="muted">—</span>`}</figure>
        <figure><figcaption>${r.kind === 'remocao' ? 'Depois' : 'Nova'}</figcaption>${r.new_url ? html`<img src="${r.new_url}" alt="Nova assinatura de ${r.user_name}">` : html`<span class="muted">sem assinatura</span>`}</figure>
      </div>
      <div class="sig-req-acts">
        <button type="button" class="btn btn-primary btn-sm" data-sigreq-ok="${r.id}">${icon('check')}Aprovar</button>
        <button type="button" class="btn btn-ghost btn-sm" data-sigreq-no="${r.id}">${icon('x')}Recusar</button>
      </div>
    </div>`)}
  </section>`;
}

export function bindSigRequests(root, render) {
  root.addEventListener('click', async e => {
    const ok = e.target.closest('[data-sigreq-ok]'), no = e.target.closest('[data-sigreq-no]');
    if (!ok && !no) return;
    e.preventDefault();
    const id = Number((ok || no).dataset[ok ? 'sigreqOk' : 'sigreqNo']);
    let note = '';
    if (no) {
      const r = await sheet({ title: 'Recusar pedido de assinatura', submitLabel: 'Recusar',
        body: html`<div class="field"><label for="sr-note">Motivo (aparece para a pessoa)</label><input type="text" id="sr-note" name="note" maxlength="500"></div>`,
        onSubmit: f => f });
      if (!r) return;
      note = r.note || '';
    }
    try {
      await api(`/signature-requests/${id}/decide`, { method: 'POST', body: { approve: !!ok, note } });
      toast(ok ? 'Troca de assinatura aprovada.' : 'Pedido recusado.');
      render();
    } catch (ex) { toast(ex.message, 'error'); }
  }, { signal: scopedSignal(root, 'sigreq') });
}
