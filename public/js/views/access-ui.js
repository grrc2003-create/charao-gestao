// Configurações → Acessos e Permissões: quem acessa o sistema, com que perfil e quem pode liberar acessos.
// A edição é a mesma tela do Cadastro da Equipe (#/usuarios/:id/editar); ?de=config faz ela voltar para cá.
import { html, icon, avatar, roleLabel } from '../core.js';

const canGrant = u => !!u.active && !!u.login_enabled && (u.section_list || []).includes('cadastro_usuarios');
const FILTERS = [['', 'Todos', () => true], ['com', 'Com acesso', u => u.active && u.login_enabled], ['sem', 'Sem acesso', u => u.active && !u.login_enabled],
  ['liberam', 'Podem liberar acessos', canGrant], ['inativos', 'Inativos', u => !u.active]];
const scopeOf = u => (u.role === 'admin' || u.access_scope === 'total' ? 'Acesso total' : u.access_scope === 'proprias' ? 'Só tarefas próprias' : 'Por projeto');

export function accessCard(users, state) {
  if (!users) return '';
  const admin = state.user.role === 'admin';
  const row = u => {
    const editable = admin || u.role !== 'admin';
    const inner = html`${avatar(u.name, 'sm', u.id)}
      <div class="grow"><div class="row-title">${u.name}</div>
        <div class="row-meta"><span>${u.job_title || 'Função não informada'}</span>${u.login_enabled ? html`<span>${scopeOf(u)}</span>${u.is_external ? '' : html`<span>${(u.section_list || []).length} seções</span>`}` : ''}</div></div>
      <div class="tm-pills">${canGrant(u) ? html`<span class="org-tag ac-grant">Pode liberar acessos</span>` : ''}
        <span class="org-tag">${!u.active ? 'Inativo' : u.login_enabled ? roleLabel(u) : 'Sem acesso'}</span></div>`;
    return html`<li data-text="${`${u.name} ${u.job_title || ''} ${roleLabel(u)}`.toLowerCase()}" data-ac="${FILTERS.filter(([k, , fn]) => k && fn(u)).map(([k]) => k).join(' ')}">
      ${editable ? html`<a class="row-link" href="#/usuarios/${u.id}/editar?de=config">${inner}<span class="chev">${icon('chevron')}</span></a>`
        : html`<div class="row-link" title="Somente administradores alteram administradores">${inner}</div>`}</li>`;
  };
  return html`<section class="card" id="access-card" style="max-width:900px;margin-bottom:16px">
    <div class="card-head"><h2>${icon('key')}Acessos e Permissões</h2></div>
    <div class="card-body form">
      <p class="muted" style="margin:0">Quem libera acessos: administradores e quem tiver a seção <b>Cadastro da Equipe</b> marcada. ${admin
        ? 'Quem não é administrador só libera até o acesso que ele mesmo tem (seções e projetos), não altera administradores nem o próprio acesso.'
        : 'Você libera até o acesso que você mesmo tem (seções e projetos) e não altera administradores nem o próprio acesso.'}</p>
      <div class="chips" role="group" aria-label="Filtrar pessoas">${FILTERS.map(([k, l, fn]) => html`<button type="button" class="chip" data-acf="${k}" aria-pressed="${String(!k)}">${l} (${users.filter(fn).length})</button>`)}</div>
      <div class="ac-bar"><input type="search" id="ac-q" placeholder="Buscar por nome, função ou perfil…" aria-label="Buscar pessoa">
        <a class="btn btn-primary no-print" href="#/usuarios/novo?de=config">${icon('plus')}Novo usuário</a></div>
      <span class="hint">Toque na pessoa para ver e alterar o acesso dela.</span>
    </div>
    <ul class="rows">${users.map(row)}</ul>
    <p class="card-body muted" id="ac-none" style="margin:0" hidden>Ninguém neste filtro.</p>
  </section>`;
}

export function bindAccess(root) {
  const card = root.querySelector('#access-card');
  if (!card) return;
  let f = '';
  const apply = () => {
    const q = card.querySelector('#ac-q').value.trim().toLowerCase();
    let n = 0;
    card.querySelectorAll('li[data-text]').forEach(li => {
      li.hidden = (!!f && !li.dataset.ac.split(' ').includes(f)) || (!!q && !li.dataset.text.includes(q));
      if (!li.hidden) n++;
    });
    card.querySelector('#ac-none').hidden = n > 0;
  };
  card.querySelectorAll('[data-acf]').forEach(b => b.addEventListener('click', () => {
    f = b.dataset.acf;
    card.querySelectorAll('[data-acf]').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
    apply();
  }));
  card.querySelector('#ac-q').addEventListener('input', apply);
}
