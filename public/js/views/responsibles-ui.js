// "Outros responsáveis": lista de marcar, com busca, usada no formulário da tarefa, na troca de responsável e na recorrência
import { html, icon } from '../core.js';

export const respNames = t => t.assignee_names || t.assignee_name || '';
const roleOf = u => (u.is_external ? `Terceirizado${u.company ? ` · ${u.company}` : ''}` : u.job_title || '');

// selected: [{ id, name }] já na tarefa. people e principal mudam com o projeto e com o responsável escolhido.
export function coPicker(box, { selected = [] } = {}) {
  const chosen = new Map(selected.map(u => [u.id, u]));
  let people = [], principal = 0, q = '', open = chosen.size > 0;
  const list = () => [...people, ...selected.filter(s => !people.some(p => p.id === s.id)).map(s => ({ ...s, gone: true }))].filter(u => u.id !== principal);
  const ids = () => list().filter(u => chosen.has(u.id)).map(u => u.id);
  const summary = () => {
    const names = list().filter(u => chosen.has(u.id)).map(u => u.name);
    box.querySelector('[data-co-sum]').textContent = names.length ? names.join(', ') : 'nenhum';
  };
  const filter = () => box.querySelectorAll('.nt-person').forEach(l => { l.hidden = !!q && !l.dataset.ntName.includes(q) && !l.querySelector('input').checked; });
  const draw = () => {
    const all = list();
    box.innerHTML = html`<details class="co-box" ${open ? 'open' : ''}>
      <summary>${icon('users')}<span>Outros responsáveis: <b data-co-sum></b></span><em class="co-add">${icon('plus')}Adicionar</em></summary>
      <span class="hint">Opcional. Todos podem registrar a execução e enviar para conferência; a entrega de um vale para todos. A tarefa conta nos indicadores de cada responsável.</span>
      ${all.length > 8 ? html`<input type="search" class="nt-search" placeholder="Buscar pessoa…" aria-label="Buscar outros responsáveis" value="${q}">` : ''}
      ${all.length ? html`<div class="nt-list">${all.map(u => html`<label class="nt-person" data-nt-name="${u.name.toLowerCase()}"><input type="checkbox" data-co="${u.id}" ${chosen.has(u.id) ? 'checked' : ''}>
        <span>${u.name}<small>${u.gone ? 'Sem acesso ao projeto hoje' : roleOf(u)}</small></span></label>`)}</div>`
        : html`<span class="muted small">Não há outras pessoas com acesso a este projeto.</span>`}
    </details>`.toString();
    summary();
    filter();
  };
  box.addEventListener('toggle', e => { if (e.target.matches?.('.co-box')) open = e.target.open; }, true);
  box.addEventListener('change', e => {
    const id = Number(e.target.dataset?.co);
    if (!id) return;
    if (e.target.checked) chosen.set(id, list().find(u => u.id === id)); else chosen.delete(id);
    summary();
  });
  box.addEventListener('input', e => { if (e.target.matches('.nt-search')) { q = e.target.value.trim().toLowerCase(); filter(); } });
  draw();
  return {
    ids,
    setPeople(list_, { reset = false } = {}) { people = list_; if (reset) chosen.clear(); draw(); },
    setPrincipal(id) { principal = Number(id) || 0; draw(); },
  };
}
