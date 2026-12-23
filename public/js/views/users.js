import { html, api, icon, avatar, ROLE, SCOPE, fmtPct, fmtDateTime, roleLabel } from '../core.js';
import { toast, sheet } from '../ui.js';
import { avatarEditor, bindAvatarEditor } from './avatar-ui.js';
import { pageHead, bindCommon, STATUS_COLOR, companyOptions } from './shared.js';

export async function list({ state }) {
  const users = await api('/users');
  const isAdmin = state.meta.can.manage_users;
  const byRole = r => users.filter(u => (r === 'terceirizado' ? u.is_external : !u.is_external && u.role === r));
  const canEditRow = u => isAdmin && (state.user.role === 'admin' || u.role !== 'admin');
  const row = u => html`<li><a class="row-link rank" href="#/usuarios/${u.id}${canEditRow(u) ? '/editar' : ''}">
    ${avatar(u.name, '', u.id)}
    <div class="grow">
      <div class="row-title">${u.name} <span class="pill ${u.is_external ? 'pill-ext' : u.role === 'admin' ? 'pill-orange' : u.role === 'gestor' || u.role === 'coordenador' ? '' : 'pill-sand'}">${roleLabel(u)}</span>
        ${!u.active ? html`<span class="pill" style="color:var(--st-atrasada)">Inativo</span>` : ''}</div>
      <div class="row-meta"><span>${u.job_title || '—'}</span>${u.company ? html`<span>${u.company}</span>` : ''}
        ${u.manager_name ? html`<span>${u.is_external ? 'Líder' : 'Gestor'}: ${u.manager_name}</span>` : ''}
        ${u.team_size ? html`<span>${u.team_size} na equipe</span>` : ''}
        ${isAdmin ? html`<span>${!u.login_enabled ? 'Sem acesso ao sistema' : u.access_scope === 'total' ? 'Acesso total' : u.access_scope === 'proprias' ? 'Só tarefas próprias' : 'Acesso por projeto'}</span>` : ''}</div>
    </div>
    <div class="rank-metrics">
      <div class="ok"><b>${fmtPct(u.stats.on_time_pct)}</b>no prazo</div>
      <div><b>${u.stats.done}</b>concluídas</div>
      <div class="late"><b>${u.stats.late}</b>atrasadas</div>
      <div><b>${u.stats.assigned}</b>atribuídas</div>
    </div><span class="chev">${icon('chevron')}</span></a></li>`;

  return {
    title: 'Usuários',
    html: html`
      ${pageHead({
        eyebrow: isAdmin ? 'Acessos, perfis e equipes' : 'Sua equipe',
        title: 'Usuários',
        sub: isAdmin ? 'Gerencie logins individuais, perfis (Administrador, Gestor, Coordenador, Colaborador, Terceirizado), hierarquia e restrição por projeto.'
          : 'Você visualiza o próprio perfil e os integrantes da equipe sob sua gestão.',
        actions: isAdmin ? html`<a class="btn btn-ghost" href="#/configuracoes">${icon('settings')}Configurações</a><a class="btn btn-ghost" href="#/auditoria">${icon('shield')}Auditoria</a><a class="btn btn-ghost" href="#/usuarios/novo?perfil=terceirizado">${icon('plus')}Novo terceirizado</a><a class="btn btn-accent" href="#/usuarios/novo">${icon('plus')}Novo usuário</a>`
          : state.meta.can.manage_settings ? html`<a class="btn btn-ghost" href="#/configuracoes">${icon('settings')}Configurações</a>` : '',
      })}
      ${['admin', 'gestor', 'coordenador', 'colaborador', 'terceirizado'].filter(r => byRole(r).length).map(r => html`<section class="card section">
        <div class="card-head"><h2>${ROLE[r]}${r === 'terceirizado' ? 's' : 'es'}</h2><span class="sub">${r === 'terceirizado' ? `${byRole(r).length} · sem login: o líder registra e confere` : byRole(r).length}</span></div>
        <ul class="rows">${byRole(r).map(row)}</ul></section>`)}
      ${isAdmin ? html`<a class="fab" href="#/usuarios/novo" aria-label="Novo usuário">${icon('plus')}</a>` : ''}`,
    mount: root => bindCommon(root),
  };
}

// Seções que o administrador libera por usuário
const SECTION_GROUPS = [
  ['Gestão de Obras', [['dashboard', 'Visão da empresa', 'dashboard geral'], ['projetos', 'Projetos', 'obras e áreas'], ['tarefas', 'Tarefas', 'lista e criação de tarefas'], ['usuarios', 'Desempenho das pessoas', 'telas de desempenho de outras pessoas'], ['relatorios', 'Relatórios', 'relatórios em PDF'], ['fornecedores', 'Fornecedores', 'diretório e histórico de cotações dos projetos que a pessoa acessa'], ['almoxarifado', 'Almoxarifado e Ferramentaria', 'estoque da SEDE e das obras, remessas, consumo e empréstimo de ferramentas']]],
  ['Gestão da Empresa', [['vendas', 'Vendas e Prospecção', 'funil de oportunidades, propostas e fechamento'], ['contratos', 'Contratos', 'medições e faturamento'], ['financeiro', 'Financeiro', 'obrigações e pagamentos'], ['folha', 'Folha (Administrativa)', 'pessoas da folha, cálculo mensal, recibos e pagamentos (dados sensíveis)'], ['folha_campo', 'Folha de Campo (valores e fechamento)', 'diárias, empreitadas, PIX e fechamento com pagamento; sem a seção, o responsável e o gestor do projeto só lançam diárias e % das empreitadas'], ['processos', 'Processos da Empresa (edição)', 'criar e editar processos; a publicação depende da aprovação do administrador (leitura livre para todos)'], ['ferramentas', 'Ferramentas de Gestão', 'ferramentas de IA, skills e orientações; administrador, gestor e coordenador cadastram, os demais consultam']]],
  ['Gestão da Equipe', [['cadastro_usuarios', 'Cadastro da Equipe', 'cadastrar pessoas, função, acesso e permissões'], ['equipe', 'Organograma e Férias', 'organograma, mapa de férias e aprovações']]],
  ['Administração', [['auditoria', 'Auditoria', 'registro de ações'], ['configuracoes', 'Configurações', 'cadastros gerais']]],
];

export async function form({ params, query, state, navigate, reloadMeta }) {
  if (!state.meta.can.manage_users) throw new Error('A seção Cadastro da Equipe não está liberada para o seu usuário.');
  const editing = !!params.id;
  // Aberto por Configurações → Acessos e Permissões: volta para lá
  const fromCfg = query?.get('de') === 'config' && state.meta.can.manage_settings;
  const CFG_BACK = '/configuracoes?secao=access-card';
  const [detail, users, projects] = await Promise.all([
    editing ? api(`/users/${params.id}`) : Promise.resolve(null),
    api('/users'),
    api('/projects'),
  ]);
  const u = detail?.user || { role: 'colaborador', access_scope: 'projetos', project_ids: [], active: 1, is_external: query.get('perfil') === 'terceirizado' ? 1 : 0 };
  // Seções: as salvas, ou o padrão do perfil para um usuário novo
  const secSet = new Set(u.section_list || ['dashboard', 'projetos', 'tarefas', 'usuarios', 'relatorios', 'fornecedores', ...(u.is_external ? [] : ['ferramentas'])]);
  // Quem não é administrador só libera as seções que ele mesmo tem
  const mySecs = new Set(state.meta.can.sections || []);
  const isAdminMe = state.user.role === 'admin';
  // Quem não é administrador não muda o próprio acesso nem libera mais do que tem (o servidor confere)
  // Senha e e-mail de login: só de quem tem acesso igual ou menor (administradores: todos)
  const loginLock = editing && detail.can_login === false;
  const lockOwn = editing && !isAdminMe && u.id === state.user.id;
  const RANK = { proprias: 0, projetos: 1, total: 2 };
  const scopeOff = k => !isAdminMe && u.access_scope !== k && (lockOwn || RANK[k] > Math.max(RANK[state.user.access_scope] ?? 2, editing ? RANK[u.access_scope] : 0));
  if (!editing && scopeOff(u.access_scope)) u.access_scope = state.user.access_scope;
  const intOff = !isAdminMe && (lockOwn || !state.user.total_internal) && !(editing && !lockOwn && u.access_scope === 'total' && u.total_internal);
  if (intOff && !lockOwn) u.total_internal = 0;
  const ext = !!u.is_external;
  const hadLogin = editing && !!u.login_enabled;
  // Líderes possíveis de terceirizado: qualquer usuário interno ativo
  const leaders = users.filter(x => x.id !== u.id && x.active && !x.is_external);
  const projectSet = new Set(u.project_ids || []);
  const opt = (val, label, cur) => html`<option value="${val}" ${String(cur ?? '') === String(val) ? 'selected' : ''}>${label}</option>`;
  const managers = users.filter(x => x.id !== u.id && x.active && x.role !== 'colaborador' && !x.is_external);
  const leaderOptions = isExt => (isExt ? leaders : managers).map(m => opt(m.id, `${m.name} · ${roleLabel(m)}`, u.manager_id));

  return {
    title: editing ? `Editar ${u.name}` : ext ? 'Novo terceirizado' : 'Novo usuário',
    html: html`
      ${pageHead({
        back: fromCfg ? { href: `#${CFG_BACK}`, label: 'Acessos e Permissões' } : (state.meta.can.sections || []).some(k => k === 'equipe' || k === 'cadastro_usuarios') ? { href: '#/equipe/cadastro', label: 'Cadastro da Equipe' } : { href: '#/usuarios', label: 'Usuários' },
        eyebrow: 'Cadastro da Equipe',
        title: editing ? (ext ? 'Terceirizado: acesso e permissões' : 'Acesso e permissões') : ext ? 'Novo terceirizado' : 'Novo usuário (com acesso)',
        sub: editing ? u.name : '',
        actions: editing ? html`<a class="btn btn-ghost" href="#/usuarios/${u.id}">${icon('dashboard')}Ver desempenho</a>` : '',
      })}
      <div class="notice ext-only" style="max-width:860px;margin-bottom:14px" ${ext ? '' : 'hidden'}>${icon('info')}<span id="ext-notice"></span></div>
      <form class="card card-pad form" id="user-form" novalidate style="max-width:860px">
        ${editing ? avatarEditor(u, { canEdit: u.role !== 'admin' || state.user.role === 'admin' }) : ''}
        <fieldset class="fieldset form"><legend>Dados do usuário</legend>
          <div class="form-row">
            <div class="field"><label class="req" for="name">Nome completo</label><input id="name" name="name" type="text" maxlength="120" required value="${u.name || ''}"></div>
            <div class="field"><label for="email" id="email-label">E-mail (login)</label><input id="email" name="email" type="email" maxlength="160" value="${u.email || ''}" autocomplete="off" ${loginLock && u.login_enabled ? 'readonly' : ''}></div>
          </div>
          ${loginLock ? html`<div class="notice">${icon('key')}<span>Esta pessoa tem um acesso maior que o seu: a senha e o e-mail de login só mudam por um <b>administrador</b>.</span></div>` : ''}
          <div class="field"><label for="company_id">Empresa</label><select id="company_id" name="company_id">${companyOptions(state.meta, u.company_id ?? (ext ? '' : (state.meta.my_company || (state.meta.companies || []).find(c => c.is_default)?.id)), { empty: ext ? 'Não informada' : '' })}</select>
            <span class="hint">Empresa à qual a pessoa pertence. Não muda o acesso; quem é de empresa de fora do grupo vê só as pessoas da própria empresa (dá para mudar em <b>Empresas que pode ver</b>). Cadastre empresas em <b>Configurações → Empresas</b>.</span></div>
          <div class="form-row">
            <div class="field"><label for="job_title">Cargo / função</label><input id="job_title" name="job_title" type="text" maxlength="120" value="${u.job_title || ''}"></div>
            <div class="field"><label for="phone">Telefone</label><input id="phone" name="phone" type="tel" maxlength="40" value="${u.phone || ''}"></div>
          </div>
          <label class="switch ext-only" ${ext ? '' : 'hidden'}><input type="checkbox" name="login_enabled" id="login_enabled" ${hadLogin ? 'checked' : ''} ${loginLock && !hadLogin ? 'disabled' : ''}>Dar acesso ao sistema (login) — passa a seguir as regras de Colaborador</label>
          ${editing && !ext && !hadLogin && !loginLock ? html`<div class="notice">${icon('key')}<span>Esta pessoa ainda <b>não tem acesso ao sistema</b> (cadastrada na Gestão da Equipe). Para liberar, informe o e-mail (login) e uma senha provisória.</span></div>` : ''}
          ${!loginLock && (!editing || !hadLogin) ? html`<div class="field" id="pw-field"><label class="${editing && !ext ? '' : 'req'}" for="password">Senha provisória</label><input id="password" name="password" type="password" minlength="8" autocomplete="new-password">
            <span class="hint">Mínimo de 8 caracteres com letras e números. O usuário deverá trocá-la no primeiro acesso.</span></div>` : ''}
        </fieldset>

        <fieldset class="fieldset form"><legend>Perfil e hierarquia</legend>
          <div class="segmented ${editing && ext ? '' : 'seg-4'}">
            ${[['admin', 'Controle total, usuários e permissões'], ['gestor', 'Gerencia projetos e confere tarefas da equipe'], ['coordenador', 'Igual ao gestor e também aprova as próprias tarefas'], ['colaborador', 'Executa e cria tarefas nos projetos liberados'],
              ['terceirizado', 'Responsável por tarefas, com líder; login opcional']]
              .filter(([k]) => isAdminMe || k !== 'admin')
              .filter(([k]) => !editing || (ext ? k === 'terceirizado' : k !== 'terceirizado'))
              .map(([k, d]) => html`<label><input type="radio" name="role" value="${k}" ${(ext ? k === 'terceirizado' : u.role === k) ? 'checked' : ''} ${lockOwn && u.role !== k ? 'disabled' : ''}>${ROLE[k]}<small>${d}</small></label>`)}
          </div>
          ${editing ? html`<span class="hint">${ext ? 'Um terceirizado continua terceirizado; o acesso ao sistema pode ser ligado ou desligado acima.' : 'Usuários internos não podem ser convertidos em terceirizados.'}</span>` : ''}
          <div class="field"><label for="manager_id" id="manager-label" class="${ext ? 'req' : ''}">${ext ? 'Líder (obrigatório)' : 'Gestor direto'}</label>
            <select id="manager_id" name="manager_id"><option value="">${ext ? 'Selecione o líder' : 'Sem gestor'}</option>${leaderOptions(ext)}</select>
            <span class="hint" id="manager-hint">${ext ? 'Colaborador, gestor ou administrador responsável pelo terceirizado.' : 'O gestor acompanha as tarefas e o desempenho deste usuário, mas não se torna responsável por elas.'}</span></div>
        </fieldset>

        ${lockOwn ? html`<div class="notice">${icon('info')}<span>Este é o seu próprio acesso: perfil, projetos e seções só mudam por um <b>administrador</b>. Os dados pessoais você pode editar.</span></div>` : ''}
        <fieldset class="fieldset form" id="scope-fs"><legend>Acesso a dados</legend>
          ${!isAdminMe && !lockOwn ? html`<span class="hint">Você libera até o acesso que você mesmo tem. Projetos que você não acessa não aparecem aqui; se a pessoa já tiver algum, ele é mantido.</span>` : ''}
          <div class="segmented seg-3" id="scope-seg">${Object.entries(SCOPE).map(([k, l]) => html`<label><input type="radio" name="access_scope" value="${k}" ${u.access_scope === k ? 'checked' : ''} ${scopeOff(k) ? 'disabled' : ''}>
            ${k === 'total' ? 'Total' : k === 'projetos' ? 'Por projeto' : 'Somente próprias'}<small>${l}</small></label>`)}</div>
          <label class="switch" id="total-internal"><input type="checkbox" id="ti" ${u.total_internal === 0 ? '' : 'checked'} ${intOff ? 'disabled' : ''}><span><b>Acessa os projetos internos da Charão</b><small class="muted" style="display:block">Desmarcado: vê todas as obras, mas nenhum projeto interno. Continua vendo as próprias tarefas, os internos que lidera e aqueles em que for marcado na equipe. Contratos e Financeiro seguem as seções liberadas abaixo.</small></span></label>
          <div class="field" id="proj-access"><span class="label">Projetos liberados</span>
            <div class="checks">${projects.map(p => html`<label><input type="checkbox" name="project" value="${p.id}" ${projectSet.has(p.id) ? 'checked' : ''} ${lockOwn ? 'disabled' : ''}><span class="mono muted">${p.code}</span>${p.name}</label>`)}</div>
            <span class="hint" id="proj-hint"></span></div>
        </fieldset>

        ${isAdminMe ? html`<fieldset class="fieldset form" id="co-fs"><legend>Empresas que pode ver</legend>
          <div class="segmented seg-2">
            <label><input type="radio" name="co_mode" value="padrao" ${u.visible_companies == null ? 'checked' : ''}>Padrão<small>Quem é do grupo vê todas as empresas; quem é de fora vê só a própria.</small></label>
            <label><input type="radio" name="co_mode" value="escolher" ${u.visible_companies != null ? 'checked' : ''}>Escolher empresas<small>Vê a própria empresa e as marcadas abaixo.</small></label>
          </div>
          <div class="field" id="co-list"><div class="checks">${(state.meta.companies_all || []).map(c => html`<label data-co="${c.id}"><input type="checkbox" name="vis_co" value="${c.id}" ${(u.visible_companies || []).includes(c.id) ? 'checked' : ''}>${c.name}<span class="muted co-own" style="font-size:12px" hidden>empresa da pessoa (sempre vê)</span>${c.active ? '' : html`<span class="muted" style="font-size:12px">inativa</span>`}</label>`)}</div>
            <span class="hint">Das empresas não marcadas ficam escondidas as pessoas (organograma, equipe, listas e responsáveis) e também os projetos e as tarefas, mesmo que o projeto esteja liberado acima. A pessoa continua vendo as tarefas atribuídas a ela. Contratos e Financeiro seguem as seções liberadas. Administradores sempre veem todas.</span></div>
        </fieldset>` : ''}

        <fieldset class="fieldset form int-only" ${ext ? 'hidden' : ''} id="sec-fs"><legend>Seções liberadas</legend>
          <span class="hint">Marque as seções que esta pessoa pode abrir. O que não estiver marcado some do menu e fica bloqueado. A própria tela do usuário (com o Planejamento da semana) e as tarefas atribuídas a ela sempre abrem.</span>
          ${SECTION_GROUPS.map(([g, list]) => html`<div class="sec-group"><div class="sub-label">${g}</div>
            <div class="checks sec-checks">${list.map(([k, l, hint]) => html`<label><input type="checkbox" name="section" value="${k}" ${secSet.has(k) ? 'checked' : ''} ${lockOwn || (!isAdminMe && !mySecs.has(k) && !secSet.has(k)) ? 'disabled' : ''}>${l}<span class="muted" style="font-size:12px">${hint}</span></label>`)}</div></div>`)}
          <span class="hint">Contratos e Financeiro também liberam as tarefas das áreas restritas correspondentes — inclusive para administradores. Administradores mantêm sempre o Cadastro da Equipe.</span>
          <div class="field" style="max-width:420px"><label for="home">Tela de entrada</label>
            <select id="home" name="home">
              <option value="pessoal" ${u.home !== 'empresa' ? 'selected' : ''}>Meu painel (dashboard da própria pessoa)</option>
              <option value="empresa" ${u.home === 'empresa' ? 'selected' : ''}>Visão da empresa (dashboard geral)</option>
            </select>
            <span class="hint">Para travar a pessoa só no próprio painel, escolha “Meu painel” e desmarque a seção Visão da empresa.</span></div>
        </fieldset>

        ${editing ? html`<fieldset class="fieldset form"><legend>Situação</legend>
          <label class="switch"><input type="checkbox" name="active" ${u.active ? 'checked' : ''}>Usuário ativo (pode fazer login)</label>
          <div style="display:flex;gap:8px;flex-wrap:wrap" ${!hadLogin || loginLock ? 'hidden' : ''}><button type="button" class="btn btn-ghost btn-sm" id="reset-pw">${icon('key')}Redefinir senha</button></div>
          <span class="hint">Alterar permissões ou desativar encerra as sessões ativas do usuário. Último acesso: ${fmtDateTime(u.last_login_at)}</span>
        </fieldset>` : ''}

        <div class="form-error" hidden></div>
        <div class="form-actions">
          <a class="btn btn-ghost" href="${fromCfg ? `#${CFG_BACK}` : editing ? `#/usuarios/${u.id}` : '#/usuarios'}">Cancelar</a>
          <button class="btn btn-primary" type="submit">${icon('check')}${editing ? 'Salvar' : 'Criar usuário'}</button>
        </div>
      </form>`,
    mount(root) {
      if (editing) bindAvatarEditor(root, u, { self: u.id === state.user.id, after: () => location.reload() });
      const f = root.querySelector('#user-form');
      const err = f.querySelector('.form-error');
      const managerSel = f.querySelector('#manager_id');
      let lastExt = ext;
      const sync = () => {
        const role = f.querySelector('[name=role]:checked')?.value;
        const isExt = role === 'terceirizado';
        const hasLogin = !isExt || f.querySelector('#login_enabled').checked;
        root.querySelectorAll('.ext-only').forEach(e => (e.hidden = !isExt));
        root.querySelectorAll('.int-only').forEach(e => (e.hidden = isExt));
        root.querySelector('#email-label').textContent = hasLogin ? 'E-mail (login)' : 'E-mail (contato, opcional)';
        root.querySelector('#email-label').classList.toggle('req', hasLogin);
        const pw = root.querySelector('#pw-field');
        if (pw) pw.hidden = !hasLogin;
        root.querySelector('#ext-notice').innerHTML = hasLogin
          ? '<b>Terceirizado com acesso ao sistema.</b> Segue as mesmas regras de um Colaborador: faz login, registra a execução das próprias tarefas e envia para conferência. O líder acompanha como gestor direto.'
          : '<b>Terceirizado sem login.</b> Serve para ser responsável por tarefas. O <b>líder</b> conduz a tarefa: registra a execução em nome dele (descrição, fotos), aprova ou devolve a entrega e acompanha o desempenho.';
        root.querySelector('#proj-hint').textContent = isExt
          ? 'O terceirizado só aparece (e só pode ser responsável) nos projetos marcados.'
          : 'Usuários veem apenas dados dos projetos marcados. Administradores sempre têm acesso total.';
        root.querySelector('#manager-label').textContent = isExt ? 'Líder (obrigatório)' : 'Gestor direto';
        root.querySelector('#manager-label').classList.toggle('req', isExt);
        root.querySelector('#manager-hint').textContent = isExt ? 'Colaborador, gestor ou administrador responsável pelo terceirizado.'
          : 'O gestor acompanha as tarefas e o desempenho deste usuário, mas não se torna responsável por elas.';
        if (isExt !== lastExt) {
          managerSel.innerHTML = html`<option value="">${isExt ? 'Selecione o líder' : 'Sem gestor'}</option>${leaderOptions(isExt)}`.toString();
          lastExt = isExt;
        }
        const scope = f.querySelector('[name=access_scope]:checked')?.value;
        root.querySelector('#scope-fs').style.display = role === 'admin' ? 'none' : '';
        root.querySelector('#scope-seg').style.display = hasLogin ? '' : 'none';
        root.querySelector('#proj-access').style.display = hasLogin && scope === 'total' ? 'none' : '';
        root.querySelector('#total-internal').style.display = hasLogin && scope === 'total' ? '' : 'none';
        // Empresas que pode ver: a própria sempre marcada; escondido para administradores
        const coFs = root.querySelector('#co-fs');
        if (coFs) {
          coFs.style.display = role === 'admin' ? 'none' : '';
          const choose = f.querySelector('[name=co_mode]:checked')?.value === 'escolher';
          root.querySelector('#co-list').style.display = choose ? '' : 'none';
          const own = f.querySelector('#company_id').value;
          coFs.querySelectorAll('[data-co]').forEach(l => {
            const isOwn = l.dataset.co === own, cb = l.querySelector('input');
            cb.disabled = isOwn; if (isOwn) cb.checked = true; l.querySelector('.co-own').hidden = !isOwn;
          });
        }
      };
      f.addEventListener('change', sync);
      sync();
      root.querySelector('#reset-pw')?.addEventListener('click', async () => {
        const r = await sheet({
          title: `Redefinir senha de ${u.name}`,
          body: html`<div class="field"><label class="req" for="np">Nova senha provisória</label><input id="np" name="password" type="password" minlength="8" required autocomplete="new-password">
            <span class="hint">O usuário será desconectado e deverá trocar a senha no próximo acesso.</span></div>`,
          submitLabel: 'Redefinir',
          onSubmit: d => api(`/users/${u.id}/password`, { method: 'POST', body: d }),
        });
        if (r) toast('Senha redefinida.');
      });
      f.addEventListener('submit', async e => {
        e.preventDefault();
        const data = Object.fromEntries(new FormData(f));
        // Seções liberadas (usuários internos); terceirizados seguem o padrão
        if (!f.querySelector('#sec-fs')?.hidden) data.sections = [...f.querySelectorAll('[name=section]:checked')].map(c => c.value);
        delete data.section;
        data.project_ids = [...f.querySelectorAll('[name=project]:checked')].map(c => Number(c.value));
        data.total_internal = root.querySelector('#ti').checked ? 1 : 0;
        delete data.project;
        if (editing) data.active = f.querySelector('[name=active]').checked;
        if (f.querySelector('#co-fs') && data.role !== 'admin') data.visible_companies = data.co_mode === 'escolher' ? [...f.querySelectorAll('[name=vis_co]:checked:not(:disabled)')].map(c => Number(c.value)) : 'padrao';
        delete data.co_mode; delete data.vis_co;
        if (data.role === 'terceirizado' || (editing && ext)) data.login_enabled = f.querySelector('#login_enabled').checked;
        err.hidden = true;
        try {
          let id = u.id;
          if (editing) await api(`/users/${id}`, { method: 'PUT', body: data });
          else id = (await api('/users', { method: 'POST', body: data })).id;
          await reloadMeta();
          toast(editing ? 'Usuário atualizado.' : 'Usuário criado.');
          navigate(fromCfg && state.meta.can.manage_settings ? CFG_BACK : (state.meta.can.sections || []).some(k => k === 'equipe' || k === 'cadastro_usuarios') ? '/equipe/cadastro' : '/usuarios');
        } catch (ex) {
          err.textContent = ex.message;
          err.hidden = false;
          err.scrollIntoView({ block: 'center', behavior: 'smooth' });
        }
      });
    },
  };
}
