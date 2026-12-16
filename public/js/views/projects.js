import { html, api, icon, avatar, PROJECT_STATUS, fmtDate, fmtPct, progress, todayISO } from '../core.js';
import { toast } from '../ui.js';
import { pageHead, stackBar, bindCommon, STATUS_COLOR, execInline, scheduleLine, companyOptions, companiesIn } from './shared.js';
import { overview, viewTabs, bindViewTabs, levelPill, quotesLine } from './projects-overview.js';
import { askShift, movedText } from './project-start.js';
import { setPendingPlanning, downloadPlanningTemplate } from './planning-import.js';

export async function list({ state, query, setQuery }) {
  let [projects, types] = await Promise.all([api('/projects'), api('/settings/project-types', { query: { all: '1' } }).catch(() => [])]);
  const canCreate = state.meta.can.manage_projects;
  const filter = query.get('status') || 'ativos';
  const typeQ = query.get('type') || '';
  // Empresa do projeto: filtro só quando há projetos de mais de uma empresa
  const cos = companiesIn(state.meta, projects.map(p => p.company_id));
  const coQ = Number(query.get('empresa')) || 0;
  const allProjects = projects;
  projects = coQ ? projects.filter(p => p.company_id === coQ) : projects;
  // Resumo gerencial é a tela inicial; endereços com filtro da lista e quem não tem obra ativa continuam na lista
  const hasWork = allProjects.some(p => p.kind !== 'interno' && ['planejamento', 'em_andamento', 'pausado'].includes(p.status));
  const viewQ = query.get('visao') || (query.get('status') || query.get('type') || !hasWork ? 'lista' : 'resumo');
  const headActions = canCreate ? html`<a class="btn btn-ghost" href="#/projetos/novo?tipo=interno">${icon('plus')}Nova área interna</a><a class="btn btn-accent" href="#/projetos/novo">${icon('plus')}Novo projeto</a>` : '';
  if (viewQ !== 'lista') return overview({ state, projects: allProjects, types, cos, query, setQuery, actions: headActions, canCreate });
  const groups = {
    ativos: p => ['planejamento', 'em_andamento', 'pausado'].includes(p.status),
    concluidos: p => p.status === 'concluido',
    todos: () => true,
  };

  // Uma linha por projeto: situação, gestor, avanço, tarefas e prazo
  const row = p => html`<a class="prl-row" href="#/projetos/${p.id}" data-status="${p.status}">
    <div class="prl-name"><b>${p.name}</b><small><span class="mono">${p.code}</span>${p.client ? ` · ${p.client}` : ''}${p.company_key !== 'charao' && p.company_name ? html` · <span class="pill pill-co">${p.company_name}</span>` : ''}</small></div>
    <div class="prl-sit">${p.kind === 'interno' ? html`<span class="pill pill-orange">Interno</span>` : html`${p.health && !['concluido', 'cancelado'].includes(p.status) ? levelPill(p.health.level) : ''}<span>${PROJECT_STATUS[p.status]}</span>`}</div>
    <div class="prl-lead">${p.lead_name ? html`${avatar(p.lead_name, 'sm', p.lead_id)}<span>${p.lead_name}</span>` : html`<span class="muted">Sem gestor</span>`}</div>
    <div class="prl-adv"><div class="gv-qt"><em>Tarefas <strong>${fmtPct(p.summary.completion_pct ?? 0)}</strong></em>${progress(p.summary.completion_pct ?? 0)}</div>${quotesLine(p.quotes)}</div>
    <div class="prl-tasks">${stackBar(p.summary.by_status)}${p.not_started || (!p.summary.total && p.summary.uncounted.no_due) ? html`<p class="muted">${p.not_started ? `${p.summary.uncounted.not_started} tarefas aguardando o início` : `${p.summary.uncounted.no_due} tarefas sem prazo`}</p>` : html`<p><span><b>${p.summary.total}</b> tarefas</span><span><b>${p.summary.in_progress}</b> em andamento</span><span style="color:${p.summary.late ? STATUS_COLOR.atrasada : ''}"><b>${p.summary.late}</b> atrasadas</span></p>`}${execInline(p.summary)}</div>
    <div class="prl-term stat-inline sch-line">${scheduleLine(p) || html`<span class="muted">Sem prazo</span>`}</div></a>`;
  const table = body => html`<div class="card prl"><div class="prl-h" aria-hidden="true"><span>Projeto</span><span>Situação</span><span>Gestor</span><span>Avanço</span><span>Tarefas</span><span>Prazo</span></div>${body}</div>`;

  // Charão: projetos (do filtro) com tarefas atrasadas
  const shownP = projects.filter(groups[filter] || groups.ativos);
  const lateP = shownP.filter(p => p.summary?.late);
  const mood = !shownP.length ? { tone: 'espera', text: 'Nenhum projeto neste filtro.' }
    : lateP.length ? { tone: 'insatisfacao', text: `${lateP.length} ${lateP.length === 1 ? 'projeto' : 'projetos'} com tarefas atrasadas${lateP.length <= 2 ? `: ${lateP.map(p => p.code).join(', ')}` : ''}.`,
      total: lateP.length,
      points: [...lateP].sort((a, b) => b.summary.late - a.summary.late).slice(0, 30)
        .map(p => ({ label: `${p.code} · ${p.name}`, sub: `${p.summary.late} ${p.summary.late === 1 ? 'tarefa atrasada' : 'tarefas atrasadas'}`, href: `#/projetos/${p.id}` })) }
      : { tone: 'parabens', text: `Nenhum projeto com atraso (${shownP.length} ${shownP.length === 1 ? 'projeto' : 'projetos'}).` };
  return {
    title: 'Projetos',
    mood,
    html: html`
      ${pageHead({
        eyebrow: 'Cadastro e acompanhamento',
        title: 'Projetos',
        sub: 'Obras recebem código PRJ-000 e áreas internas da empresa INT-000; as tarefas seguem a sequência do código (ex.: PRJ-000-00000).',
        actions: headActions,
      })}
      ${viewTabs('lista', coQ)}
      ${cos.length > 1 ? html`<div class="chips" role="group" aria-label="Filtrar por empresa" style="margin-bottom:8px">
        <button class="chip" data-co="" aria-pressed="${!coQ}">Todas as empresas<span class="n">${allProjects.length}</span></button>
        ${cos.map(c => html`<button class="chip" data-co="${c.id}" aria-pressed="${coQ === c.id}">${c.name}<span class="n">${allProjects.filter(p => p.company_id === c.id).length}</span></button>`)}</div>` : ''}
      <div class="chips" role="group" aria-label="Filtrar projetos" style="margin-bottom:8px">
        ${[['ativos', 'Ativos'], ['concluidos', 'Concluídos'], ['todos', 'Todos']].map(([k, l]) =>
          html`<button class="chip" data-filter="${k}" aria-pressed="${filter === k}">${l}<span class="n">${projects.filter(groups[k]).length}</span></button>`)}
      </div>
      ${(() => {
        const shown = projects.filter(groups[filter]);
        const obras = shown.filter(p => p.kind !== 'interno');
        const internas = shown.filter(p => p.kind === 'interno');
        // Agrupamento pelo tipo do projeto (ordem de Configurações → Tipos de projeto); sem tipo por último
        const known = new Set(types.map(t => t.id));
        const sections = [...types.map(t => ({ key: String(t.id), name: t.name, items: obras.filter(p => p.type_id === t.id) })),
          { key: 'none', name: 'Sem tipo', items: obras.filter(p => !known.has(p.type_id)) }].filter(g => g.items.length);
        const visible = typeQ ? sections.filter(g => g.key === typeQ) : sections;
        const typeChips = sections.length > 1 || typeQ ? html`<div class="chips proj-type-chips" role="group" aria-label="Filtrar por tipo de projeto" style="margin-bottom:14px">
            <button class="chip" data-ptype="" aria-pressed="${!typeQ}">Todos os tipos<span class="n">${obras.length}</span></button>
            ${sections.map(g => html`<button class="chip" data-ptype="${g.key}" aria-pressed="${typeQ === g.key}"><span class="dot" style="--c:${typeColor(types.findIndex(t => String(t.id) === g.key))}"></span>${g.name}<span class="n">${g.items.length}</span></button>`)}
          </div>` : html`<div style="margin-bottom:6px"></div>`;
        return html`${typeChips}
          <div id="proj-grid">${visible.length ? table(visible.map(g => html`<div class="prl-g" data-type="${g.key}"><span class="dot" style="--c:${typeColor(types.findIndex(t => String(t.id) === g.key))}"></span><h2>${g.name}</h2><span class="n">${g.items.length} ${g.items.length === 1 ? 'projeto' : 'projetos'}</span></div>${g.items.map(row)}`)) : ''}</div>
          ${!visible.length && projects.length ? html`<p class="muted">Nenhuma obra neste filtro.</p>` : ''}
          ${internas.length && !typeQ ? html`<div class="page-head section" style="margin-bottom:10px"><div><div class="eyebrow">Empresa</div><h2>Interno (empresa)</h2>
            <p>Tarefas da própria Charão, não vinculadas a obras. Use as classificações como departamentos.</p></div></div>
            ${table(internas.map(row))}` : ''}`;
      })()}
      ${!projects.length ? html`<div class="card empty-state"><p>Nenhum projeto liberado para o seu usuário.</p></div>` : ''}
      ${canCreate ? html`<a class="fab" href="#/projetos/novo" aria-label="Novo projeto">${icon('plus')}</a>` : ''}`,
    mount(root, ctx) {
      bindCommon(root);
      bindViewTabs(root);
      root.querySelectorAll('[data-filter]').forEach(b => b.addEventListener('click', () => {
        setQuery({ visao: 'lista', status: b.dataset.filter, type: typeQ, empresa: coQ || '' });
        ctx.render();
      }));
      root.querySelectorAll('[data-co]').forEach(b => b.addEventListener('click', () => {
        setQuery({ status: filter === 'ativos' ? '' : filter, visao: 'lista', type: typeQ, empresa: b.dataset.co });
        ctx.render();
      }));
      root.querySelectorAll('[data-ptype]').forEach(b => b.addEventListener('click', () => {
        setQuery({ status: filter === 'ativos' ? '' : filter, visao: 'lista', type: b.dataset.ptype, empresa: coQ || '' });
        ctx.render();
      }));
    },
  };
}

// Cores dos tipos de projeto (pela ordem em Configurações; "Sem tipo" em cinza)
const TYPE_COLORS = ['#2A3D50', '#E07B39', '#3C8D6E', '#8E6CB0', '#C9A227', '#4A90B8', '#B5523B', '#5D7A3A'];
export const typeColor = i => (i < 0 ? '#9AA3AD' : TYPE_COLORS[i % TYPE_COLORS.length]);

const stageItem = s => html`<li class="stage-item" data-id="${s.id || ''}">
  <span class="stage-move"><button type="button" class="icon-btn" data-move="-1" aria-label="Mover para cima">▲</button><button type="button" class="icon-btn" data-move="1" aria-label="Mover para baixo">▼</button></span>
  <input type="text" maxlength="60" value="${s.name}" aria-label="Nome da classificação" required>
  <span class="stage-count">${s.task_count ? `${s.task_count} tarefa(s)` : 'sem tarefas'}</span>
  <button type="button" class="icon-btn" data-rm aria-disabled="${s.task_count ? 'true' : 'false'}" aria-label="Remover classificação"
    title="${s.task_count ? 'Possui tarefas: reclassifique-as antes de remover' : 'Remover'}">✕</button></li>`;

export async function form({ params, query, state, navigate, reloadMeta }) {
  const editing = !!params.id;
  if (!state.meta.can.manage_projects) throw new Error('Seu perfil não pode cadastrar ou editar projetos.');
  const [p, users, templates, stageTpls, ptypes] = await Promise.all([
    editing ? api(`/projects/${params.id}`) : Promise.resolve(null),
    api('/users/directory'),
    api('/settings/specialties').catch(() => []),
    api('/settings/stage-templates').catch(() => []),
    api('/settings/project-types', { query: { all: '1' } }).catch(() => []),
  ]);
  const kind = p ? p.kind : query.get('tipo') === 'interno' ? 'interno' : 'obra';
  const v = p || (kind === 'interno'
    ? { status: 'em_andamento', members: [], client: 'Charão Engenharia e Construção' }
    : { status: 'planejamento', start_date: todayISO(), members: [] });
  const isInt = kind === 'interno';
  const memberIds = new Set((v.members || []).map(m => m.id));
  const active = users.filter(u => u.active);
  const opt = (val, label, cur) => html`<option value="${val}" ${String(cur ?? '') === String(val) ? 'selected' : ''}>${label}</option>`;

  return {
    title: editing ? `Editar ${p.code}` : 'Novo projeto',
    html: html`
      ${pageHead({
        back: { href: editing ? `#/projetos/${p.id}` : '#/projetos', label: editing ? p.code : 'Projetos' },
        eyebrow: editing ? `${p.code} · ${isInt ? 'Área interna da empresa' : 'Obra'}` : `Código gerado automaticamente (${isInt ? 'INT-000' : 'PRJ-000'})`,
        title: editing ? (isInt ? 'Editar área interna' : 'Editar projeto') : (isInt ? 'Nova área interna da empresa' : 'Novo projeto'),
      })}
      <form class="card card-pad form" id="proj-form" novalidate style="max-width:860px">
        ${!editing ? html`<fieldset class="fieldset form"><legend>Tipo</legend>
          <div class="segmented">
            <label><input type="radio" name="kind" value="obra" ${!isInt ? 'checked' : ''}>Obra / projeto<small>Para um cliente, código PRJ-000</small></label>
            <label><input type="radio" name="kind" value="interno" ${isInt ? 'checked' : ''}>Área interna da empresa<small>Tarefas da própria Charão, código INT-000</small></label>
          </div></fieldset>` : ''}
        <fieldset class="fieldset form"><legend>Identificação</legend>
          <div class="field"><label class="req" for="name" id="name-label">${isInt ? 'Nome da área' : 'Nome do projeto'}</label><input id="name" name="name" type="text" maxlength="160" required value="${v.name || ''}"
            placeholder="${isInt ? 'Ex.: Charão — Interno, Manutenção de frota' : ''}"></div>
          <div class="field"><label for="company_id">Empresa</label><select id="company_id" name="company_id">${companyOptions(state.meta, v.company_id ?? (state.meta.my_company || (state.meta.companies || []).find(c => c.is_default)?.id))}</select>
            <span class="hint">Empresa responsável pelo projeto (Configurações → Empresas). Permite filtrar projetos, tarefas e a Visão da empresa.</span></div>
          <div class="field obra-only" ${isInt ? 'hidden' : ''}><label for="type_id">Tipo de projeto</label>
            <select id="type_id" name="type_id"><option value="">Sem tipo</option>
              ${ptypes.filter(t => t.active || t.id === v.type_id).map(t => opt(t.id, `${t.name}${t.active ? '' : ' (inativo)'}`, v.type_id))}</select>
            <span class="hint">Os tipos são cadastrados em <b>Configurações → Tipos de projeto</b>. A tela de Projetos e o Dashboard agrupam por tipo.</span></div>
          <div class="form-row obra-only" ${isInt ? 'hidden' : ''}>
            <div class="field"><label class="req" for="client">Cliente</label><input id="client" name="client" type="text" maxlength="160" required value="${v.client || ''}"></div>
            <div class="field"><label for="location">Endereço da obra</label><input id="location" name="location" type="text" maxlength="200" value="${v.location || ''}"></div>
          </div>
          <div class="form-row">
            <div class="field"><label for="uf">Estado (feriados)</label><select id="uf" name="uf"><option value="">—</option>${['AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO'].map(u => html`<option value="${u}" ${v.uf === u ? 'selected' : ''}>${u}</option>`)}</select></div>
            <div class="field"><label for="ibge_code">Município (feriados)</label><select id="ibge_code" name="ibge_code" ${v.uf ? '' : 'disabled'}>
                ${v.ibge_code ? html`<option value="${v.ibge_code}" selected>${v.municipio || v.ibge_code}</option>` : html`<option value="">${v.uf ? 'Carregando…' : 'Escolha o estado'}</option>`}</select>
              <input type="hidden" name="municipio" value="${v.municipio || ''}">
              <span class="hint">Os feriados nacionais, do estado e do município são buscados na internet e entram no calendário da obra (dias úteis).</span></div>
          </div>
          <div class="field"><label for="description">Escopo / descrição</label><textarea id="description" name="description" maxlength="3000">${v.description || ''}</textarea></div>
        </fieldset>
        <fieldset class="fieldset form"><legend>Andamento e datas</legend>
          <div class="form-row">
            <div class="field"><label for="status">Status</label><select id="status" name="status">${Object.entries(PROJECT_STATUS).map(([k, l]) => opt(k, l, v.status))}</select></div>
            <div class="field"><label for="lead_id">Responsável técnico</label><select id="lead_id" name="lead_id"><option value="">—</option>${active.map(u => opt(u.id, `${u.name}${u.job_title ? ` · ${u.job_title}` : ''}`, v.lead_id))}</select>
              <span class="hint">O responsável técnico recebe acesso ao projeto.</span></div>
          </div>
          <div class="form-row form-row-3">
            <div class="field"><label for="start_date">Início</label><input id="start_date" name="start_date" type="date" value="${v.start_date || ''}">${editing ? html`<span class="hint">Ao mudar, o sistema pergunta se as atividades sem avanço andam junto.</span>` : ''}</div>
            <div class="field"><label for="end_date">Previsão de término</label><input id="end_date" name="end_date" type="date" value="${v.end_date || ''}"></div>
            <div class="field"><label for="actual_end_date">Término real</label><input id="actual_end_date" name="actual_end_date" type="date" value="${v.actual_end_date || ''}"></div>
          </div>
          <label class="pr-se-check obra-only" ${isInt ? 'hidden' : ''}><input type="checkbox" name="field_control" value="1" ${v.field_control ? 'checked' : ''}> Controle de folha de campo</label>
          <label class="pr-se-check"><input type="checkbox" name="has_quotes" value="1" ${v.has_quotes ? 'checked' : ''}> Este projeto terá cotações</label>
          <label class="pr-se-check obra-only" ${isInt ? 'hidden' : ''}><input type="checkbox" name="has_master_list" value="1" ${v.has_master_list ? 'checked' : ''}> Este projeto terá Lista Mestra</label>
          <span class="hint">Marcado, o projeto ganha o <b>mapa de cotações</b> (itens, solicitações de proposta com evidência, propostas e exportação). Desmarcado, a área some do projeto, mas nada do que já foi lançado é apagado.</span>
          <span class="hint obra-only" ${isInt ? 'hidden' : ''}>Lista Mestra marcada: o projeto ganha a <b>Lista Mestra de projetos</b> (arquitetura, estrutural, complementares — etapas, datas e motivos das alterações), com os tipos e etapas do formato padrão, que podem ser ajustados só para esta obra. Desmarcada, a área some do projeto, mas nada é apagado.</span>
          <span class="hint obra-only" ${isInt ? 'hidden' : ''}>Marcado, a obra aparece na <b>Folha de Campo</b> (diárias, empreitadas, medição do terceiro e pagamentos). Desmarcado, ela some da Folha de Campo, mas nada do que já foi lançado é apagado.</span>
        </fieldset>
        <fieldset class="fieldset form"><legend>Classificação das tarefas (Grupo/Local/Etapa)</legend>
          <span class="hint">Cadastre as opções que aparecerão na lista suspensa ao criar tarefas deste projeto (ex.: Fundação, Bloco A, 2º pavimento, Instalações). Tarefas sem classificação ficam em <b>Geral</b>.</span>
          <ul class="stage-list" id="stage-list">
            <li class="stage-item stage-default"><span class="stage-handle" aria-hidden="true">•</span><input type="text" value="Geral" disabled aria-label="Classificação padrão">
              <span class="stage-count">${(p?.stages || []).find(s => s.is_default)?.task_count ?? 0} tarefa(s) · padrão</span></li>
            ${(p?.stages || []).filter(s => !s.is_default).map(s => stageItem(s))}
          </ul>
          <div class="stage-add">
            <input type="text" id="stage-new" maxlength="60" placeholder="Nova classificação (ex.: Fundação)" aria-label="Nova classificação">
            <button type="button" class="btn btn-ghost" id="stage-add-btn">${icon('plus')}Adicionar</button>
          </div>
          ${stageTpls.length ? html`<div class="stage-tpl-apply">
            <label for="stage-tpl">Usar um modelo</label>
            <div class="stage-add">
              <select id="stage-tpl"><option value="">Escolha um modelo…</option>${stageTpls.map(tp => html`<option value="${tp.id}">${tp.name} (${tp.items.length})</option>`)}</select>
              <button type="button" class="btn btn-ghost" id="stage-tpl-apply">${icon('check')}Aplicar modelo</button>
            </div>
            <span class="hint" id="stage-tpl-preview">Os modelos são cadastrados em <b>Configurações → Modelos de classificação</b>. Aplicar inclui as classificações que faltam; nada é removido.</span>
          </div>` : ''}
        </fieldset>
        <fieldset class="fieldset form"><legend>Especialidades do check-list</legend>
          <div class="field"><label for="specialty_template_id">Modelo de especialidades</label>
            <select id="specialty_template_id" name="specialty_template_id"><option value="">Nenhum (itens sem especialidade)</option>
              ${templates.map(tp => opt(tp.id, tp.name, v.specialty_template_id))}</select>
            <span class="hint" id="spec-preview"></span>
            <span class="hint">Os modelos são cadastrados em <b>Configurações → Especialidades do check-list</b>. Trocar o modelo não altera os itens já cadastrados.</span></div>
        </fieldset>
        <fieldset class="fieldset form"><legend>Equipe do projeto (acesso)</legend>
          <span class="hint">Quem estiver marcado <b>vê este projeto e pode ser responsável pelas tarefas dele</b>. É a mesma liberação de <b>Usuários → Permissões</b>: marcar libera, desmarcar retira.</span>
          <div class="checks">${active.map(u => {
            const full = u.role === 'admin' || (u.access_scope === 'total' && (!isInt || u.total_internal !== 0));
            return html`<label><input type="checkbox" name="member" value="${u.id}" ${memberIds.has(u.id) || full ? 'checked' : ''} ${full ? 'disabled' : ''}>${u.name}
              <span class="muted" style="font-size:12px">${full ? 'acesso a todos os projetos' : u.is_external ? `Terceirizado${u.company ? ` · ${u.company}` : ''}` : u.job_title || ''}</span></label>`;
          })}</div>
        </fieldset>
        ${!editing ? html`<fieldset class="fieldset form" id="plan-fs"><legend>Planejamento (opcional)</legend>
          <span class="hint">Suba o planejamento completo por planilha: tarefas, subtarefas, responsáveis, datas e dependências. Depois de cadastrar o projeto, a prévia abre para você conferir antes de importar.
            Cadastre as classificações acima antes (a planilha usa os mesmos nomes).</span>
          <div class="plan-pick">
            <button type="button" class="btn btn-ghost btn-sm" id="plan-tpl">${icon('file')}Baixar planilha modelo</button>
            <label class="btn btn-ghost btn-sm" for="plan-file">${icon('plus')}Escolher planilha preenchida</label>
            <input type="file" id="plan-file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" hidden>
            <span class="plan-name muted" id="plan-name"></span>
          </div>
        </fieldset>` : ''}
        <div class="form-error" hidden></div>
        <div class="form-actions">
          <a class="btn btn-ghost" href="${editing ? `#/projetos/${p.id}` : '#/projetos'}">Cancelar</a>
          <button class="btn btn-primary" type="submit">${icon('check')}${editing ? 'Salvar alterações' : 'Cadastrar projeto'}</button>
        </div>
      </form>`,
    mount(root) {
      const f = root.querySelector('#proj-form');
      // Troca de tipo (somente na criação): área interna não exige cliente nem local
      f.querySelectorAll('[name=kind]').forEach(r => r.addEventListener('change', () => {
        const interno = f.querySelector('[name=kind]:checked').value === 'interno';
        f.querySelectorAll('.obra-only').forEach(e => (e.hidden = interno));
        root.querySelector('#name-label').textContent = interno ? 'Nome da área' : 'Nome do projeto';
        if (interno && !f.client.value) f.client.value = 'Charão Engenharia e Construção';
      }));
      // Estado → municípios (lista do IBGE)
      const ufSel = root.querySelector('#uf');
      const munSel = root.querySelector('#ibge_code');
      const loadMun = async keep => {
        munSel.disabled = true;
        if (!ufSel.value) { munSel.innerHTML = '<option value="">Escolha o estado</option>'; f.municipio.value = ''; return; }
        munSel.innerHTML = '<option value="">Carregando…</option>';
        try {
          const list = await api('/ibge/municipios', { query: { uf: ufSel.value } });
          munSel.innerHTML = html`<option value="">Escolha o município</option>${list.map(m => html`<option value="${m.id}" ${String(m.id) === String(keep || '') ? 'selected' : ''}>${m.nome}</option>`)}`.toString();
          munSel.disabled = false;
        } catch (e) { munSel.innerHTML = '<option value="">Não foi possível carregar</option>'; toast(e.message, 'err'); }
      };
      ufSel?.addEventListener('change', () => loadMun(''));
      munSel?.addEventListener('change', () => { f.municipio.value = munSel.selectedOptions[0]?.textContent || ''; });
      if (ufSel?.value) loadMun(munSel.value);
      // Prévia das especialidades do modelo escolhido
      const tplSel = root.querySelector('#specialty_template_id');
      const showSpecs = () => {
        const tp = templates.find(x => String(x.id) === tplSel.value);
        root.querySelector('#spec-preview').textContent = tp ? tp.items.join(' · ') : '';
      };
      tplSel.addEventListener('change', showSpecs);
      showSpecs();
      const list = root.querySelector('#stage-list');
      const newInput = root.querySelector('#stage-new');
      const addStage = () => {
        const name = newInput.value.replace(/\s+/g, ' ').trim();
        if (!name) return newInput.focus();
        const exists = [...list.querySelectorAll('input')].some(i => i.value.trim().toLowerCase() === name.toLowerCase());
        if (exists) { toast('Essa classificação já existe.', 'warn'); return newInput.select(); }
        list.insertAdjacentHTML('beforeend', stageItem({ name, task_count: 0 }).toString());
        newInput.value = '';
        newInput.focus();
      };
      root.querySelector('#stage-add-btn').addEventListener('click', addStage);
      // Aplicar modelo: inclui as classificações do modelo que o projeto ainda não tem (na ordem do modelo)
      const tplPick = root.querySelector('#stage-tpl');
      tplPick?.addEventListener('change', () => {
        const tp = stageTpls.find(x => String(x.id) === tplPick.value);
        if (tp) root.querySelector('#stage-tpl-preview').textContent = tp.items.join(' · ');
      });
      root.querySelector('#stage-tpl-apply')?.addEventListener('click', () => {
        const tp = stageTpls.find(x => String(x.id) === tplPick.value);
        if (!tp) { toast('Escolha um modelo.', 'warn'); return tplPick.focus(); }
        const have = new Set([...list.querySelectorAll('input')].map(i => i.value.trim().toLowerCase()));
        const add = tp.items.filter(n => !have.has(n.toLowerCase()));
        for (const name of add) list.insertAdjacentHTML('beforeend', stageItem({ name, task_count: 0 }).toString());
        toast(add.length ? `${add.length} classificação(ões) do modelo “${tp.name}” incluída(s). Salve o projeto para gravar.` : 'O projeto já tem todas as classificações deste modelo.', add.length ? undefined : 'warn');
      });
      newInput.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); addStage(); } });
      list.addEventListener('click', e => {
        const li = e.target.closest('.stage-item');
        if (!li) return;
        if (e.target.closest('[data-rm]')) li.remove();
        const mv = e.target.closest('[data-move]');
        if (mv) {
          const dir = Number(mv.dataset.move);
          const sib = dir < 0 ? li.previousElementSibling : li.nextElementSibling;
          if (sib && !sib.classList.contains('stage-default')) dir < 0 ? sib.before(li) : sib.after(li);
        }
      });
      // Planejamento por planilha (projeto novo): modelo e arquivo escolhido
      const planFile = root.querySelector('#plan-file');
      root.querySelector('#plan-tpl')?.addEventListener('click', async ev => {
        const b = ev.currentTarget; b.disabled = true;
        try { await downloadPlanningTemplate(); toast('Planilha modelo baixada.'); } catch (ex) { toast(ex.message, 'error'); }
        b.disabled = false;
      });
      planFile?.addEventListener('change', () => {
        const fl = planFile.files[0];
        if (fl && !/\.xlsx$/i.test(fl.name)) { toast('Envie um arquivo .xlsx.', 'error'); planFile.value = ''; }
        root.querySelector('#plan-name').textContent = planFile.files[0] ? planFile.files[0].name : '';
      });
      const err = f.querySelector('.form-error');
      f.addEventListener('submit', async e => {
        e.preventDefault();
        const data = Object.fromEntries(new FormData(f));
        data.member_ids = [...f.querySelectorAll('[name=member]:checked:not(:disabled)')].map(c => Number(c.value));
        data.field_control = f.querySelector('[name=field_control]')?.checked ? 1 : 0;
        data.has_quotes = f.querySelector('[name=has_quotes]')?.checked ? 1 : 0;
        data.has_master_list = f.querySelector('[name=has_master_list]')?.checked ? 1 : 0;
        data.stages = [...f.querySelectorAll('.stage-item:not(.stage-default)')].map(li => ({ id: li.dataset.id ? Number(li.dataset.id) : null, name: li.querySelector('input').value }));
        delete data.member;
        err.hidden = true;
        try {
          let id = p?.id, moved = 0;
          // Início alterado: pergunta se as atividades sem avanço andam junto
          if (editing && data.start_date && data.start_date !== (p.start_date || '')) {
            const a = await askShift(id, { start: data.start_date, end: data.end_date, endTouched: data.end_date !== (p.end_date || '') });
            if (!a) return;
            ({ moved = 0 } = a);
            delete a.moved;
            Object.assign(data, a);
          }
          let resp;
          if (editing) resp = await api(`/projects/${id}`, { method: 'PUT', body: data });
          else { resp = await api('/projects', { method: 'POST', body: data }); id = resp.id; }
          await reloadMeta();
          // Resultado da busca de feriados
          const hol = resp?.holidays;
          if (hol) setTimeout(() => toast(hol.ok ? (hol.municipal_found ? `Feriados do estado e do município carregados (${hol.count}).` : 'Feriados do estado carregados. Não encontramos feriados municipais desta cidade: confira e inclua no calendário da obra.')
            : hol.message, hol.ok && hol.municipal_found ? undefined : 'warn'), 600);
          toast(editing ? `Projeto atualizado.${movedText(moved)}` : 'Projeto cadastrado.');
          if (!editing && planFile?.files[0]) { setPendingPlanning(planFile.files[0], id); navigate(`/projetos/${id}/importar`); return; }
          navigate(`/projetos/${id}`);
        } catch (ex) {
          err.textContent = ex.message;
          err.hidden = false;
          err.scrollIntoView({ block: 'center', behavior: 'smooth' });
        }
      });
    },
  };
}
