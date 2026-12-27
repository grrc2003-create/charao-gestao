// Configurações gerais (Gestor e Administrador). Organizada em seções para receber novos cadastros no futuro.
import { html, api, icon } from '../core.js';
import { REC_ICONS, recBadge } from './record-icons.js';
import { toast } from '../ui.js';
import { pageHead } from './shared.js';
import { storageCard, bindStorage } from './storage-ui.js';
// Menu das configurações: uma seção por vez (sem precisar rolar a tela). Grupos e nomes curtos por seção.
const CFG_MENU = [
  ['Sistema', [['storage-card', 'Espaço e uso'], ['general-card', 'Indicadores de prazo'], ['health-card', 'Situação dos projetos'], ['goals-card', 'Metas dos indicadores'], ['weekly-card', 'Resumo semanal'], ['cal-card', 'Calendário de trabalho'], ['reasons-card', 'Justificativas de reagendamento']]],
  ['Empresas e projetos', [['co-card', 'Empresas'], ['types-card', 'Tipos de projeto'], ['ml-types-card', 'Lista Mestra'], ['rtypes-card', 'Tipos de registro'],
    ['stage-tpl-card', 'Modelos de classificação'], ['specs-card', 'Especialidades do check-list']]],
  ['Contratos', [['ctypes-card', 'Tipos de contrato']]],
  ['Vendas', [['sl-source-card', 'Origens'], ['sl-loss-card', 'Motivos de perda'], ['sl-profile-card', 'Avaliações do cliente']]],
];
let cfgCurrent = null; // seção aberta (continua a mesma depois de salvar)

function bindCfgMenu(root, query) {
  const panels = root.querySelector('.cfg-panels');
  const nav = root.querySelector('.cfg-menu');
  if (!panels || !nav) return;
  const cards = new Map([...panels.querySelectorAll(':scope > section.card[id]')].map(c => [c.id, c]));
  const groups = CFG_MENU.map(([g, items]) => [g, items.filter(([id]) => cards.has(id))]).filter(([, items]) => items.length);
  const listed = new Set(groups.flatMap(([, items]) => items.map(([id]) => id)));
  // Seções novas que ainda não estão no menu entram em "Outras", com o título do cartão
  const extra = [...cards.keys()].filter(id => !listed.has(id)).map(id => [id, cards.get(id).querySelector('h2')?.textContent.trim() || id]);
  if (extra.length) groups.push(['Outras', extra]);
  nav.innerHTML = groups.map(([g, items]) => html`<div class="cfg-group"><span class="cfg-gt">${g}</span>${items.map(([id, label]) => html`<button type="button" class="cfg-item" data-cfg="${id}">${label}</button>`)}</div>`).join('');
  const show = (id, { scroll = false } = {}) => {
    if (!cards.has(id)) id = groups[0][1][0][0];
    cfgCurrent = id;
    cards.forEach((c, k) => { c.hidden = k !== id; });
    nav.querySelectorAll('[data-cfg]').forEach(b => {
      const on = b.dataset.cfg === id;
      b.classList.toggle('active', on);
      if (on) { b.setAttribute('aria-current', 'true'); if (nav.scrollWidth > nav.clientWidth) nav.scrollLeft = b.offsetLeft - 16; } else b.removeAttribute('aria-current');
    });
    if (scroll) {
      const top = panels.closest('.cfg-layout').getBoundingClientRect().top + window.scrollY - 70;
      if (window.scrollY > top) window.scrollTo({ top: Math.max(0, top) });
    }
  };
  nav.addEventListener('click', e => { const b = e.target.closest('[data-cfg]'); if (b) show(b.dataset.cfg, { scroll: true }); });
  show(query?.get('secao') || cfgCurrent);
}

import { typesSection, bindTypesSection } from './master-list.js';

const reasonItem = r => html`<li class="stage-item reason-item ${r.active ? '' : 'is-inactive'}" data-id="${r.id || ''}">
  <span class="stage-move"><button type="button" class="icon-btn" data-move="-1" aria-label="Mover para cima">▲</button><button type="button" class="icon-btn" data-move="1" aria-label="Mover para baixo">▼</button></span>
  <input type="text" maxlength="120" value="${r.name}" aria-label="Texto da justificativa" required>
  <label class="reason-active" title="Inativas não aparecem para novos reagendamentos"><input type="checkbox" data-active ${r.active ? 'checked' : ''}><span>Ativa</span></label>
  <label class="reason-active reason-client" title="Adiamento causado pelo cliente: não pesa nos indicadores da pessoa"><input type="checkbox" data-client ${r.by_client ? 'checked' : ''}><span>Cliente</span></label>
  <span class="stage-count">${r.use_count ? `usada ${r.use_count}x` : 'nunca usada'}</span>
  <button type="button" class="icon-btn" data-rm aria-disabled="${r.use_count ? 'true' : 'false'}" aria-label="Excluir justificativa"
    title="${r.use_count ? 'Já usada: inative em vez de excluir' : 'Excluir'}">✕</button></li>`;

const typeItem = (t, unit = 'projeto(s)') => html`<li class="stage-item reason-item type-item ${t.active ? '' : 'is-inactive'}" data-id="${t.id || ''}">
  <span class="stage-move"><button type="button" class="icon-btn" data-move="-1" aria-label="Mover para cima">▲</button><button type="button" class="icon-btn" data-move="1" aria-label="Mover para baixo">▼</button></span>
  <input type="text" maxlength="60" value="${t.name}" aria-label="Nome do tipo" required>
  <label class="reason-active" title="Inativos não aparecem para novos projetos"><input type="checkbox" data-active ${t.active ? 'checked' : ''}><span>Ativo</span></label>
  <span class="stage-count">${t.use_count ? `${t.use_count} ${unit}` : `nenhum ${unit.replace('(s)', '')}`}</span>
  <button type="button" class="icon-btn" data-rm aria-disabled="${t.use_count ? 'true' : 'false'}" aria-label="Excluir tipo"
    title="${t.use_count ? 'Em uso: troque o tipo nesses projetos ou inative-o' : 'Excluir'}">✕</button></li>`;

// Tipos de registro do projeto: nome, cor, comportamento, numeração e regras
const REC_BEH = [['nota', 'Nota — texto e anexos'], ['decisao', 'Decisão — vigente / substituída'], ['reuniao', 'Reunião — ata com itens'], ['pendencia', 'Pendência — gera tarefa']];
const recTypeItem = t => html`<li class="rt-item ${t.active === 0 ? 'is-inactive' : ''}" data-id="${t.id || ''}">
  <div class="rt-main">
    <span class="stage-move"><button type="button" class="icon-btn" data-move="-1" aria-label="Mover para cima">▲</button><button type="button" class="icon-btn" data-move="1" aria-label="Mover para baixo">▼</button></span>
    <input type="color" data-color value="${t.color || '#2A3D50'}" aria-label="Cor do tipo">
    <span class="rt-icon"><span data-prev>${recBadge(t.icon || 'nota', t.color || '#2A3D50')}</span>
      <select data-icon aria-label="Ícone do tipo">${Object.entries(REC_ICONS).map(([k, [l]]) => html`<option value="${k}" ${(t.icon || 'nota') === k ? 'selected' : ''}>${l}</option>`)}</select></span>
    <input type="text" data-name maxlength="60" value="${t.name || ''}" aria-label="Nome do tipo" placeholder="Nome do tipo" required>
    <select data-beh aria-label="Comportamento" ${t.use_count ? 'disabled title="Em uso: o comportamento não pode ser trocado"' : ''}>${REC_BEH.map(([k, l]) => html`<option value="${k}" ${t.behavior === k ? 'selected' : ''}>${l}</option>`)}</select>
    <input type="text" data-prefix maxlength="6" value="${t.prefix || ''}" aria-label="Numeração" placeholder="Nº (ex.: ATA)">
    <button type="button" class="icon-btn" data-rm aria-label="Excluir tipo" title="${t.use_count ? 'Em uso: inative em vez de excluir' : 'Excluir'}">✕</button>
  </div>
  <div class="rt-flags">
    <label><input type="checkbox" data-f="requires_approval" ${t.requires_approval ? 'checked' : ''}>Exige aprovação</label>
    <label><input type="checkbox" data-f="internal" ${t.internal ? 'checked' : ''}>Interno (terceirizados não veem)</label>
    <label><input type="checkbox" data-f="allow_colab" ${t.allow_colab ? 'checked' : ''}>Colaboradores criam</label>
    <label><input type="checkbox" data-f="in_report" ${t.in_report !== 0 ? 'checked' : ''}>Entra na história do projeto</label>
    <label><input type="checkbox" data-active ${t.active !== 0 ? 'checked' : ''}>Ativo</label>
    <span class="stage-count">${t.use_count ? `${t.use_count} registro(s)` : 'nenhum registro'}</span>
  </div></li>`;

// Modelo (especialidades ou classificações): nome + um item por linha
const tplItem = t => html`<li class="spec-tpl" data-id="${t.id || ''}">
  <div class="spec-tpl-head">
    <input type="text" maxlength="80" value="${t.name}" data-name aria-label="Nome do modelo" placeholder="Nome do modelo (ex.: Acabamentos — padrão)" required>
    <span class="stage-count">${t.kind === 'stage' ? `${(t.items || []).length} classificação(ões)` : t.project_count ? `usado em ${t.project_count} obra(s)` : 'nenhuma obra'}</span>
    <button type="button" class="icon-btn" data-rm-tpl aria-disabled="${t.project_count ? 'true' : 'false'}" aria-label="Excluir modelo"
      title="${t.project_count ? 'Em uso: troque o modelo nessas obras antes de excluir' : 'Excluir modelo'}">✕</button>
  </div>
  <textarea rows="${Math.min(Math.max((t.items || []).length, 4), 12)}" data-items aria-label="Itens do modelo (um por linha)" placeholder="${t.kind === 'stage' ? 'Uma classificação por linha&#10;Fundação&#10;Estrutura&#10;Bloco A' : 'Uma especialidade por linha&#10;Pintura&#10;Revestimento&#10;Elétrica'}">${(t.items || []).join('\n')}</textarea>
</li>`;

export async function view({ state, reloadMeta, query }) {
  if (!state.meta.can.manage_settings) throw new Error('Apenas gestores e administradores acessam as configurações.');
  const [reasons, general, templates, stageTpls, cal, types] = await Promise.all([api('/settings/reasons', { query: { all: '1' } }), api('/settings/general'),
    api('/settings/specialties'), api('/settings/stage-templates'), api('/settings/calendar'), api('/settings/project-types', { query: { all: '1' } })]);
  const recTypes = await api('/settings/record-types', { query: { all: '1' } });
  const companies = state.user.role === 'admin' ? await api('/settings/companies', { query: { all: '1' } }).catch(() => null) : null;
  const CO_KIND = { grupo: 'Do grupo', parceira: 'Outra empresa', terceirizada: 'Terceirizada' };
  const coItem = c => html`<li class="co-item ${c.active ? '' : 'is-inactive'}" data-id="${c.id || ''}" data-group="${c.group_key ? '1' : ''}">
    <span class="co-logo">${c.id && !c.is_default ? html`<button type="button" class="co-logo-btn" data-co-logo="${c.id}" title="${c.logo_url ? 'Trocar o logo' : 'Enviar o logo'}">${c.logo_url ? html`<img src="${c.logo_url}" alt="Logo ${c.name}">` : html`${icon('plus')}<small>Logo</small>`}</button>
      ${c.logo_file ? html`<button type="button" class="co-logo-rm" data-co-logo-rm="${c.id}" aria-label="Remover o logo">✕</button>` : ''}` : c.is_default ? html`<img src="/assets/logo.webp" alt="Logo do sistema" title="Logo padrão do sistema">` : html`<small class="muted" title="Salve a empresa para enviar o logo">Logo</small>`}</span>
    <input type="text" data-co="name" maxlength="160" value="${c.name || ''}" aria-label="Nome da empresa" required>
    <select data-co="kind" aria-label="Tipo" ${c.group_key ? 'disabled' : ''}>${(c.group_key ? ['grupo'] : ['parceira', 'terceirizada']).map(k => html`<option value="${k}" ${c.kind === k ? 'selected' : ''}>${CO_KIND[k]}</option>`)}</select>
    <input type="text" data-co="cnpj" maxlength="20" value="${c.cnpj || ''}" placeholder="CNPJ (opcional)" aria-label="CNPJ">
    <span class="co-use">${c.people || 0} pessoa(s) · ${c.projects || 0} projeto(s)</span>
    <label class="switch" title="${c.is_default ? 'Empresa principal: sempre ativa' : 'Ativa'}"><input type="checkbox" data-co="active" ${c.active ? 'checked' : ''} ${c.is_default ? 'disabled' : ''}>Ativa</label>
    ${c.group_key || c.people || c.projects ? html`<span class="co-rm-ph"></span>` : html`<button type="button" class="icon-btn" data-co-rm aria-label="Excluir empresa">✕</button>`}
  </li>`;
  const mlTypes = await api('/settings/master-list-types').catch(() => null);
  // Espaço e uso (Render e GitHub): só administradores
  const storage = state.user.role === 'admin' ? await api('/settings/storage').catch(() => null) : null;
  const ctTypes = state.meta.can.contracts ? await api('/settings/contract-types', { query: { all: '1' } }).catch(() => null) : null;
  const SALES_CARDS = [['source', 'Origens das oportunidades', 'De onde o cliente veio (indicação, site, Instagram…). Escolhida no cadastro da oportunidade.', 'Nova origem (ex.: Feira)'],
    ['loss', 'Motivos de perda', 'Lista do “Contrato perdido”: o motivo é obrigatório e há um campo de observação para detalhar.', 'Novo motivo (ex.: Cliente desistiu)'],
    ['profile', 'Avaliações do cliente (negociação)', 'Como o cliente se comporta para fechar (ex.: Duro na negociação, Tranquilo). Obrigatória na Negociação.', 'Nova avaliação (ex.: Indeciso)']];
  const salesLists = state.meta.can.sales ? await Promise.all(SALES_CARDS.map(([k]) => api(`/settings/sales-lists/${k}`).catch(() => null))) : [];

  return {
    title: 'Configurações',
    html: html`
      ${pageHead({ eyebrow: 'Cadastros gerais do sistema', title: 'Configurações',
        sub: 'Cadastros válidos para todos os projetos. As classificações (Grupo/Local/Etapa) de cada projeto ficam no cadastro dele — aqui você mantém modelos para aplicar.' })}
      <div class="cfg-layout"><nav class="cfg-menu" aria-label="Seções das configurações"></nav><div class="cfg-panels">
      ${storageCard(storage)}
      <section class="card" id="general-card" style="max-width:900px;margin-bottom:16px">
        <div class="card-head"><h2>${icon('alert')}Indicadores de prazo</h2></div>
        <form class="card-body form" id="general-form" novalidate>
          <div class="field" style="max-width:420px"><label for="chronic">Tarefa crônica a partir de quantos reagendamentos?</label>
            <input id="chronic" name="chronic_reschedule_threshold" type="number" min="2" max="10" step="1" inputmode="numeric" value="${general.chronic_reschedule_threshold}">
            <span class="hint">Tarefas reagendadas este número de vezes ou mais são destacadas como <b>crônicas</b> no Dashboard, nas listas e nos relatórios. Entre 2 e 10.</span></div>
          <div class="form-error" hidden></div>
          <div class="form-actions" style="justify-content:flex-start"><button type="submit" class="btn btn-primary">${icon('check')}Salvar</button></div>
        </form>
      </section>
      <section class="card" id="health-card" style="max-width:900px;margin-bottom:16px">
        <div class="card-head"><h2>${icon('projects')}Situação dos projetos</h2><span class="sub">usada em Projetos → Resumo</span></div>
        <form class="card-body form" id="health-form" novalidate>
          <div class="gv-limits">
            ${[['health_gap_critical', 'Crítico: avanço abaixo do esperado', 'pontos ou mais', 2, 90], ['health_slip_critical', 'Crítico: fim previsto depois do prazo', 'dias, acima disso', 1, 365],
              ['health_gap_attention', 'Atenção: avanço abaixo do esperado', 'pontos ou mais', 1, 89], ['health_late_pct', 'Atenção: tarefas atrasadas', '% das tarefas, acima disso', 1, 99],
              ['health_idle_days', 'Atenção: sem atualização', 'dias ou mais', 1, 180]].map(([k, l, u, min, max]) => html`<div class="field"><label for="${k}">${l}</label>
              <input id="${k}" name="${k}" type="number" min="${min}" max="${max}" step="1" inputmode="numeric" value="${general[k]}"><span class="hint">${u}</span></div>`)}
          </div>
          <span class="hint">O esperado é a parte do prazo que já passou. Fim previsto depois do prazo do projeto, até o limite de Crítico, conta como Atenção.</span>
          <div class="form-error" hidden></div>
          <div class="form-actions" style="justify-content:flex-start"><button type="submit" class="btn btn-primary">${icon('check')}Salvar</button></div>
        </form>
      </section>
      ${state.user.role === 'admin' ? html`<section class="card" id="goals-card" style="max-width:900px;margin-bottom:16px">
        <div class="card-head"><h2>${icon('spark')}Metas dos indicadores</h2><span class="sub">usadas na Visão da empresa e no Meu painel</span></div>
        <form class="card-body form" id="goals-form" novalidate>
          <table class="gl-table gl-cfg"><thead><tr><th>Indicador</th><th>Meta</th><th>Crítico</th></tr></thead><tbody>
            ${[['ontime', 'Cumprimento do prazo', '%', 'min'], ['late', 'Tarefas que atrasaram', '%', 'max'], ['record', 'Registro em dia', '%', 'min'],
              ['deliveries', 'Entregas por mês (por pessoa)', 'entregas', 'min'], ['progress', 'Avanço da obra × esperado', '%', 'min'], ['client', 'Desvio pelo cliente (empresa e obras)', '%', 'max'],
              ['real', 'Pontualidade real', '%', 'min', 1], ['resched', 'Repactuação', '%', 'max', 1], ['lateopen', 'Atrasadas em aberto (por pessoa)', 'tarefas', 'max', 1],
              ['early', 'Antecipadas por mês (por pessoa)', 'tarefas', 'min', 1], ['filling', 'Atrasos de preenchimento por mês (por pessoa)', 'registros', 'max', 1]].map(([k, l, u, dir, evo], n) => html`${evo && k === 'real' ? html`<tr class="gl-cfg-sep"><th colspan="3">Só no gráfico Evolução (Corrida dos indicadores)<small>"Concluídas" usa a meta de entregas por mês; "No prazo" usa a de cumprimento do prazo</small></th></tr>` : ''}<tr>
              <th scope="row">${l}<small>${dir === 'min' ? 'quanto maior, melhor' : 'quanto menor, melhor'}</small></th>
              <td><label class="gl-in"><span>${dir === 'min' ? '≥' : '≤'}</span><input name="goal_${k}_meta" type="number" min="0" max="300" step="1" inputmode="numeric" value="${general[`goal_${k}_meta`]}" aria-label="Meta: ${l}"><span>${u}</span></label></td>
              <td><label class="gl-in"><span>${dir === 'min' ? '<' : '>'}</span><input name="goal_${k}_crit" type="number" min="0" max="300" step="1" inputmode="numeric" value="${general[`goal_${k}_crit`]}" aria-label="Crítico: ${l}"><span>${u}</span></label></td></tr>`)}
          </tbody></table>
          <span class="hint">Entre a meta e o limite crítico, o indicador fica em <b>Atenção</b>. Valem para a empresa, para cada pessoa e para cada obra (o desvio pelo cliente não conta para as pessoas).</span>
          <div class="form-error" hidden></div>
          <div class="form-actions" style="justify-content:flex-start"><button type="submit" class="btn btn-primary">${icon('check')}Salvar metas</button></div>
        </form>
      </section>
      <section class="card" id="weekly-card" style="max-width:900px;margin-bottom:16px">
        <div class="card-head"><h2>${icon('calendar')}Resumo semanal</h2><span class="sub">aberto pelo Charão para cada pessoa</span></div>
        <form class="card-body form" id="weekly-form" novalidate>
          <label class="field"><span>Dia em que o resumo abre</span><select name="weekly_day">${['Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado', 'Domingo'].map((d, i) => html`<option value="${i + 1}" ${general.weekly_day === i + 1 ? 'selected' : ''}>${d}</option>`)}</select></label>
          <span class="hint">Nesse dia, o Charão abre uma vez, para cada pessoa, o resumo da <b>semana passada</b> (segunda a domingo): indicadores, falhas e melhoras. Cada um vê só o próprio. Nos outros dias, basta tocar no Charão.</span>
          <div class="form-error" hidden></div>
          <div class="form-actions" style="justify-content:flex-start"><button type="submit" class="btn btn-primary">${icon('check')}Salvar</button></div>
        </form>
      </section>` : ''}
      ${companies ? html`<section class="card" id="co-card" style="max-width:900px;margin-bottom:16px">
        <div class="card-head"><h2>${icon('team')}Empresas</h2><span class="sub">${companies.filter(c => c.active).length} ativa(s)</span></div>
        <form class="card-body form" id="co-form" novalidate>
          <p class="muted" style="margin:0 0 6px"><b>Logo:</b> quem é de uma empresa com logo vê o logo dela no sistema (menu, topo do celular e aba do navegador). Toque no quadrado à esquerda para enviar (PNG, JPG ou WEBP, de preferência horizontal e com fundo transparente).</p>
          <p class="muted" style="margin:0">Empresa de cada pessoa (Cadastro da Equipe) e de cada projeto. Não muda o acesso: perfil e projetos liberados continuam valendo.
            Quem é de uma empresa <b>de fora do grupo</b> vê apenas as pessoas da própria empresa (organograma, cadastro, ranking); administradores veem todos.
            Empresas em uso não podem ser excluídas — inative-as.</p>
          <ul class="co-list" id="co-list">${companies.map(coItem)}</ul>
          <div class="stage-add"><input type="text" id="co-new" maxlength="160" placeholder="Nova empresa (ex.: Construtora Parceira Ltda.)" aria-label="Nova empresa">
            <button type="button" class="btn btn-ghost" id="co-add">${icon('plus')}Adicionar</button></div>
          <div class="form-error" hidden></div>
          <div class="form-actions"><button type="submit" class="btn btn-primary">${icon('check')}Salvar empresas</button></div>
        </form>
      </section>` : ''}
      <section class="card" id="types-card" style="max-width:900px;margin-bottom:16px">
        <div class="card-head"><h2>${icon('projects')}Tipos de projeto</h2><span class="sub">${types.filter(t => t.active).length} ativo(s)</span></div>
        <form class="card-body form" id="types-form" novalidate>
          <p class="muted" style="margin:0">Classificação dos projetos (ex.: Orçamento, Consultoria, Obra, Reforma). O tipo é escolhido no cadastro de cada projeto;
            a tela de Projetos agrupa por tipo e o Dashboard mostra a análise por tipo. A ordem abaixo é a ordem de exibição.
            Tipos em uso não podem ser excluídos — inative-os para que não apareçam em novos projetos.</p>
          <ul class="stage-list" id="type-list">${types.map(typeItem)}</ul>
          <div class="stage-add">
            <input type="text" id="type-new" maxlength="60" placeholder="Novo tipo (ex.: Manutenção predial)" aria-label="Novo tipo de projeto">
            <button type="button" class="btn btn-ghost" id="type-add">${icon('plus')}Adicionar</button>
          </div>
          <div class="form-error" hidden></div>
          <div class="form-actions"><button type="submit" class="btn btn-primary">${icon('check')}Salvar tipos</button></div>
        </form>
      </section>
      ${mlTypes ? typesSection(mlTypes) : ''}
      ${ctTypes ? html`<section class="card" id="ctypes-card" style="max-width:900px;margin-bottom:16px">
        <div class="card-head"><h2>${icon('contract')}Tipos de contrato</h2><span class="sub">${ctTypes.filter(t => t.active).length} ativo(s)</span></div>
        <form class="card-body form" id="ctypes-form" novalidate>
          <p class="muted" style="margin:0">Classificação dos contratos (ex.: Administração, Fiscalização, Projeto, Orçamento). O tipo é escolhido no cadastro do contrato
            e o painel de Contratos filtra por tipo e por empresa. A ordem abaixo é a ordem de exibição. Tipos em uso não podem ser excluídos — inative-os.</p>
          <ul class="stage-list" id="ctype-list">${ctTypes.map(t => typeItem(t, 'contrato(s)'))}</ul>
          <div class="stage-add">
            <input type="text" id="ctype-new" maxlength="60" placeholder="Novo tipo (ex.: Laudo técnico)" aria-label="Novo tipo de contrato">
            <button type="button" class="btn btn-ghost" id="ctype-add">${icon('plus')}Adicionar</button>
          </div>
          <div class="form-error" hidden></div>
          <div class="form-actions"><button type="submit" class="btn btn-primary">${icon('check')}Salvar tipos de contrato</button></div>
        </form>
      </section>` : ''}
      ${salesLists.map((list, i) => (list ? html`<section class="card" id="sl-${SALES_CARDS[i][0]}-card" style="max-width:900px;margin-bottom:16px">
        <div class="card-head"><h2>${icon('sales')}Vendas · ${SALES_CARDS[i][1]}</h2><span class="sub">${list.filter(t => t.active).length} ativo(s)</span></div>
        <form class="card-body form" id="sl-${SALES_CARDS[i][0]}-form" novalidate>
          <p class="muted" style="margin:0">${SALES_CARDS[i][2]} A ordem abaixo é a ordem de exibição. Itens em uso não podem ser excluídos — inative-os.</p>
          <ul class="stage-list" id="sl-${SALES_CARDS[i][0]}-list">${list.map(t => typeItem(t, 'oportunidade(s)'))}</ul>
          <div class="stage-add">
            <input type="text" id="sl-${SALES_CARDS[i][0]}-new" maxlength="60" placeholder="${SALES_CARDS[i][3]}" aria-label="${SALES_CARDS[i][3]}">
            <button type="button" class="btn btn-ghost" id="sl-${SALES_CARDS[i][0]}-add">${icon('plus')}Adicionar</button>
          </div>
          <div class="form-error" hidden></div>
          <div class="form-actions"><button type="submit" class="btn btn-primary">${icon('check')}Salvar</button></div>
        </form>
      </section>` : ''))}
      <section class="card" id="rtypes-card" style="max-width:900px;margin-bottom:16px">
        <div class="card-head"><h2>${icon('note')}Tipos de registro do projeto</h2><span class="sub">${recTypes.filter(t => t.active).length} ativo(s)</span></div>
        <form class="card-body form" id="rtypes-form" novalidate>
          <p class="muted" style="margin:0">Tipos usados nos <b>Registros do projeto</b> (observações, definições, atas, solicitações, ocorrências…). O <b>comportamento</b> define o que o registro faz:
            Nota (texto e anexos) · Decisão (fica vigente e pode ser substituída) · Reunião (ata com itens que geram definições e tarefas) · Pendência (gera uma tarefa com responsável e prazo).
            A <b>numeração</b> cria códigos como ATA-PRJ-001-001. Tipos com registros não podem ser excluídos — inative-os.</p>
          <ul class="rt-list" id="rtype-list">${recTypes.map(recTypeItem)}</ul>
          <button type="button" class="btn btn-ghost btn-sm" id="rtype-add" style="justify-self:start">${icon('plus')}Novo tipo de registro</button>
          <div class="form-error" hidden></div>
          <div class="form-actions" style="justify-content:flex-start"><button type="submit" class="btn btn-primary">${icon('check')}Salvar tipos de registro</button></div>
        </form>
      </section>
      <section class="card" id="cal-card" style="max-width:900px;margin-bottom:16px">
        <div class="card-head"><h2>${icon('calendar')}Calendário de trabalho</h2><span class="sub">dias úteis de todas as obras</span></div>
        <form class="card-body form" id="cal-form" novalidate>
          <p class="muted" style="margin:0">Os feriados nacionais são calculados pelo sistema; os do estado e do município vêm da internet pelo local de cada obra
            (Projetos → Editar). Aqui ficam as regras gerais e os <b>dias não trabalhados da empresa</b> (recesso, pontes), que valem para todas as obras.</p>
          <div class="checks">
            <label><input type="checkbox" name="work_saturday" ${cal.work_saturday ? 'checked' : ''}>Sábado é dia útil</label>
            <label><input type="checkbox" name="work_sunday" ${cal.work_sunday ? 'checked' : ''}>Domingo é dia útil</label>
            <label><input type="checkbox" name="carnaval_off" ${cal.carnaval_off ? 'checked' : ''}>Carnaval (segunda e terça) não é trabalhado</label>
            <label><input type="checkbox" name="corpus_off" ${cal.corpus_off ? 'checked' : ''}>Corpus Christi não é trabalhado</label>
          </div>
          <div class="sub-label">Dias não trabalhados da empresa</div>
          <ul class="cal-company" id="cal-company">${cal.company_days.map(d => html`<li class="cal-crow"><input type="date" value="${d.date}" data-cd-date required><input type="text" maxlength="120" value="${d.name}" data-cd-name placeholder="Motivo (ex.: Recesso de fim de ano)" required><button type="button" class="icon-btn" data-cd-rm aria-label="Remover">✕</button></li>`)}</ul>
          <div><button type="button" class="btn btn-ghost btn-sm" id="cal-add">${icon('plus')}Incluir dia</button></div>
          <div class="form-error" hidden></div>
          <div class="form-actions"><button type="submit" class="btn btn-primary">${icon('check')}Salvar calendário</button></div>
        </form>
      </section>
      <section class="card" id="specs-card" style="max-width:900px;margin-bottom:16px">
        <div class="card-head"><h2>${icon('checklist')}Especialidades do check-list</h2><span class="sub">${templates.length} modelo(s)</span></div>
        <form class="card-body form" id="specs-form" novalidate>
          <p class="muted" style="margin:0">Cadastre modelos com as especialidades (ex.: Pintura, Revestimento, Bancadas, Louças e Metais, Forro, Hidráulica, Elétrica).
            Em cada obra, escolha o modelo em <b>Projetos → Editar</b>: as especialidades aparecem ao criar itens do check-list e servem para filtrar e agrupar a tela e o relatório.
            A ordem das linhas é a ordem de exibição. Modelos em uso não podem ser excluídos.</p>
          <ul class="spec-tpl-list" id="spec-list">${templates.map(tplItem)}</ul>
          <div><button type="button" class="btn btn-ghost" id="spec-add">${icon('plus')}Novo modelo</button></div>
          <div class="form-error" hidden></div>
          <div class="form-actions"><button type="submit" class="btn btn-primary">${icon('check')}Salvar modelos</button></div>
        </form>
      </section>
      <section class="card" id="stage-tpl-card" style="max-width:900px;margin-bottom:16px">
        <div class="card-head"><h2>${icon('projects')}Modelos de classificação (Grupo/Local/Etapa)</h2><span class="sub">${stageTpls.length} modelo(s)</span></div>
        <form class="card-body form" id="stage-tpl-form" novalidate>
          <p class="muted" style="margin:0">Listas prontas de classificações (etapas, blocos, pavimentos ou ambientes). No cadastro do projeto, em
            <b>Classificação das tarefas</b>, escolha um modelo e toque em <b>Aplicar modelo</b>: as classificações são copiadas para o projeto
            (as que já existem não se repetem) e podem ser ajustadas lá. Alterar ou excluir um modelo não muda os projetos já cadastrados.</p>
          <ul class="spec-tpl-list" id="stage-tpl-list">${stageTpls.map(x => tplItem({ ...x, kind: 'stage' }))}</ul>
          <div><button type="button" class="btn btn-ghost" id="stage-tpl-add">${icon('plus')}Novo modelo</button></div>
          <div class="form-error" hidden></div>
          <div class="form-actions"><button type="submit" class="btn btn-primary">${icon('check')}Salvar modelos</button></div>
        </form>
      </section>
      <section class="card" id="reasons-card" style="max-width:900px">
        <div class="card-head"><h2>${icon('reschedule')}Justificativas de reagendamento</h2><span class="sub">${reasons.filter(r => r.active).length} ativa(s)</span></div>
        <form class="card-body form" id="reasons-form" novalidate>
          <p class="muted" style="margin:0">Ao alterar o prazo de uma tarefa já com prazo definido, é obrigatório escolher uma destas justificativas.
            A ordem abaixo é a ordem da lista suspensa. Justificativas já usadas não podem ser excluídas — inative-as para que não apareçam mais.</p>
          <p class="muted" style="margin:0">Marque <b>Cliente</b> nas que são causadas por ele: o adiamento não pesa nos indicadores da pessoa e entra no indicador <b>Desvio pelo cliente</b>. A marca vale para os próximos reagendamentos; os já registrados não mudam.</p>
          <ul class="stage-list" id="reason-list">${reasons.map(reasonItem)}</ul>
          <div class="stage-add">
            <input type="text" id="reason-new" maxlength="120" placeholder="Nova justificativa (ex.: Interdição da via de acesso)" aria-label="Nova justificativa">
            <button type="button" class="btn btn-ghost" id="reason-add">${icon('plus')}Adicionar</button>
          </div>
          <div class="form-error" hidden></div>
          <div class="form-actions"><button type="submit" class="btn btn-primary">${icon('check')}Salvar justificativas</button></div>
        </form>
      </section>
      </div></div>`,
    mount(root, ctx) {
      bindCfgMenu(root, query);
      bindStorage(root);
      // Modelos (especialidades do check-list e classificações): mesma edição, endpoints diferentes
      const bindTemplates = (formSel, listSel, addSel, kind, endpoint, okMsg) => {
        const sf = root.querySelector(formSel);
        const sl = root.querySelector(listSel);
        root.querySelector(addSel).addEventListener('click', () => {
          sl.insertAdjacentHTML('beforeend', tplItem({ name: '', items: [], project_count: 0, kind }).toString());
          sl.lastElementChild.querySelector('[data-name]').focus();
        });
        sl.addEventListener('click', e => { if (e.target.closest('[data-rm-tpl]')) e.target.closest('.spec-tpl').remove(); });
        sf.addEventListener('submit', async e => {
          e.preventDefault();
          const serr = sf.querySelector('.form-error');
          serr.hidden = true;
          const payload = [...sl.querySelectorAll('.spec-tpl')].map(li => ({
            id: li.dataset.id ? Number(li.dataset.id) : null,
            name: li.querySelector('[data-name]').value,
            items: li.querySelector('[data-items]').value.split(/\r?\n/),
          }));
          try {
            await api(endpoint, { method: 'PUT', body: { templates: payload } });
            await reloadMeta?.();
            toast(okMsg);
            ctx.render();
          } catch (ex) { serr.textContent = ex.message; serr.hidden = false; }
        });
      };
      // Calendário de trabalho
      const cf = root.querySelector('#cal-form');
      const cl = root.querySelector('#cal-company');
      const rowHtml = '<li class="cal-crow"><input type="date" data-cd-date required><input type="text" maxlength="120" data-cd-name placeholder="Motivo (ex.: Recesso de fim de ano)" required><button type="button" class="icon-btn" data-cd-rm aria-label="Remover">✕</button></li>';
      root.querySelector('#cal-add').addEventListener('click', () => { cl.insertAdjacentHTML('beforeend', rowHtml); cl.lastElementChild.querySelector('input').focus(); });
      cl.addEventListener('click', e => { if (e.target.closest('[data-cd-rm]')) e.target.closest('li').remove(); });
      cf.addEventListener('submit', async e => {
        e.preventDefault();
        const cerr = cf.querySelector('.form-error');
        cerr.hidden = true;
        const body = { work_saturday: cf.work_saturday.checked, work_sunday: cf.work_sunday.checked, carnaval_off: cf.carnaval_off.checked, corpus_off: cf.corpus_off.checked,
          company_days: [...cl.querySelectorAll('li')].map(li => ({ date: li.querySelector('[data-cd-date]').value, name: li.querySelector('[data-cd-name]').value })) };
        try { await api('/settings/calendar', { method: 'PUT', body }); toast('Calendário de trabalho salvo.'); ctx.render(); } catch (ex) { cerr.textContent = ex.message; cerr.hidden = false; }
      });
      // Tipos de registro do projeto
      const rf = root.querySelector('#rtypes-form');
      const rl = root.querySelector('#rtype-list');
      root.querySelector('#rtype-add').addEventListener('click', () => {
        rl.insertAdjacentHTML('beforeend', recTypeItem({ name: '', behavior: 'nota', color: '#5B6B7A', icon: 'bandeira', active: 1, in_report: 1, allow_colab: 1, use_count: 0 }).toString());
        rl.lastElementChild.querySelector('[data-name]').focus();
      });
      rl.addEventListener('click', e => {
        const li = e.target.closest('.rt-item');
        if (!li) return;
        if (e.target.closest('[data-rm]')) li.remove();
        const mv = e.target.closest('[data-move]');
        if (mv) {
          const sib = Number(mv.dataset.move) < 0 ? li.previousElementSibling : li.nextElementSibling;
          if (sib) Number(mv.dataset.move) < 0 ? sib.before(li) : sib.after(li);
        }
      });
      const prevIcon = li => { li.querySelector('[data-prev]').innerHTML = recBadge(li.querySelector('[data-icon]').value, li.querySelector('[data-color]').value).toString(); };
      rl.addEventListener('change', e => {
        if (e.target.matches('[data-active]')) e.target.closest('.rt-item').classList.toggle('is-inactive', !e.target.checked);
        if (e.target.matches('[data-icon], [data-color]')) prevIcon(e.target.closest('.rt-item'));
      });
      rl.addEventListener('input', e => { if (e.target.matches('[data-color]')) prevIcon(e.target.closest('.rt-item')); });
      rf.addEventListener('submit', async e => {
        e.preventDefault();
        const rerr = rf.querySelector('.form-error');
        rerr.hidden = true;
        const payload = [...rl.querySelectorAll('.rt-item')].map(li => ({
          id: li.dataset.id ? Number(li.dataset.id) : null,
          name: li.querySelector('[data-name]').value,
          color: li.querySelector('[data-color]').value,
          icon: li.querySelector('[data-icon]').value,
          behavior: li.querySelector('[data-beh]').value,
          prefix: li.querySelector('[data-prefix]').value,
          active: li.querySelector('[data-active]').checked,
          ...Object.fromEntries([...li.querySelectorAll('[data-f]')].map(c => [c.dataset.f, c.checked])),
        }));
        try {
          await api('/settings/record-types', { method: 'PUT', body: { types: payload } });
          toast('Tipos de registro salvos.');
          ctx.render();
        } catch (ex) { rerr.textContent = ex.message; rerr.hidden = false; }
      });
      // Tipos de projeto e tipos de contrato (mesma edição)
      const bindTypes = (formSel, listSel, inSel, addSel, url, unit, okMsg) => {
        const tf = root.querySelector(formSel);
        if (!tf) return;
        const tl = root.querySelector(listSel);
        const tIn = root.querySelector(inSel);
        const addType = () => {
          const name = tIn.value.replace(/\s+/g, ' ').trim();
          if (!name) return tIn.focus();
          if ([...tl.querySelectorAll('input[type=text]')].some(i => i.value.trim().toLocaleLowerCase('pt-BR') === name.toLocaleLowerCase('pt-BR'))) {
            toast('Esse tipo já existe.', 'warn');
            return tIn.select();
          }
          tl.insertAdjacentHTML('beforeend', typeItem({ name, active: 1, use_count: 0 }, unit).toString());
          tIn.value = '';
          tIn.focus();
        };
        root.querySelector(addSel).addEventListener('click', addType);
        tIn.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); addType(); } });
        tl.addEventListener('click', e => {
          const li = e.target.closest('.type-item');
          if (!li) return;
          if (e.target.closest('[data-rm]')) li.remove();
          const mv = e.target.closest('[data-move]');
          if (mv) {
            const sib = Number(mv.dataset.move) < 0 ? li.previousElementSibling : li.nextElementSibling;
            if (sib) Number(mv.dataset.move) < 0 ? sib.before(li) : sib.after(li);
          }
        });
        tl.addEventListener('change', e => {
          if (e.target.matches('[data-active]')) e.target.closest('.type-item').classList.toggle('is-inactive', !e.target.checked);
        });
        tf.addEventListener('submit', async e => {
          e.preventDefault();
          const terr = tf.querySelector('.form-error');
          terr.hidden = true;
          const payload = [...tl.querySelectorAll('.type-item')].map(li => ({
            id: li.dataset.id ? Number(li.dataset.id) : null,
            name: li.querySelector('input[type=text]').value,
            active: li.querySelector('[data-active]').checked,
          }));
          try {
            await api(url, { method: 'PUT', body: { types: payload } });
            toast(okMsg);
            ctx.render();
          } catch (ex) { terr.textContent = ex.message; terr.hidden = false; }
        });
      };
      bindTypesSection(root);
      // Empresas
      const coForm = root.querySelector('#co-form');
      if (coForm) {
        const cl = coForm.querySelector('#co-list'), cIn = coForm.querySelector('#co-new');
        const addCo = () => {
          const name = cIn.value.trim();
          if (!name) return cIn.focus();
          cl.insertAdjacentHTML('beforeend', coItem({ name, kind: 'parceira', active: 1 }).toString());
          cIn.value = ''; cIn.focus();
        };
        coForm.querySelector('#co-add').addEventListener('click', addCo);
        cIn.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); addCo(); } });
        cl.addEventListener('click', async e => {
          if (e.target.closest('[data-co-rm]')) return e.target.closest('.co-item').remove();
          const up = e.target.closest('[data-co-logo]'), rm = e.target.closest('[data-co-logo-rm]');
          if (rm) {
            try { await api(`/settings/companies/${rm.dataset.coLogoRm}/logo`, { method: 'DELETE' }); toast('Logo removido.'); await reloadMeta?.(); ctx.render(); } catch (ex) { toast(ex.message, 'error'); }
            return;
          }
          if (!up) return;
          const inp = document.createElement('input');
          inp.type = 'file'; inp.accept = 'image/png,image/jpeg,image/webp';
          inp.addEventListener('change', () => {
            const file = inp.files[0];
            if (!file) return;
            if (file.size > 4 * 1024 * 1024) return toast('Use uma imagem de até 4 MB.', 'error');
            const rd = new FileReader();
            rd.onload = async () => {
              try { await api(`/settings/companies/${up.dataset.coLogo}/logo`, { method: 'POST', body: { data: rd.result } }); toast('Logo da empresa salvo.'); await reloadMeta?.(); ctx.render(); }
              catch (ex) { toast(ex.message, 'error'); }
            };
            rd.readAsDataURL(file);
          });
          inp.click();
        });
        cl.addEventListener('change', e => { if (e.target.matches('[data-co=active]')) e.target.closest('.co-item').classList.toggle('is-inactive', !e.target.checked); });
        coForm.addEventListener('submit', async e => {
          e.preventDefault();
          const err = coForm.querySelector('.form-error');
          err.hidden = true;
          const list = [...cl.querySelectorAll('.co-item')].map(li => ({
            id: li.dataset.id ? Number(li.dataset.id) : null,
            name: li.querySelector('[data-co=name]').value, kind: li.querySelector('[data-co=kind]').value,
            cnpj: li.querySelector('[data-co=cnpj]').value, active: li.querySelector('[data-co=active]').checked,
          }));
          try { await api('/settings/companies', { method: 'PUT', body: { companies: list } }); toast('Empresas salvas.'); await reloadMeta?.(); ctx.render(); }
          catch (ex) { err.textContent = ex.message; err.hidden = false; }
        });
      }
      if (query?.get('sec') === 'lista-mestra') setTimeout(() => root.querySelector('#ml-types-card')?.scrollIntoView({ block: 'start' }), 60);
      bindTypes('#types-form', '#type-list', '#type-new', '#type-add', '/settings/project-types', 'projeto(s)', 'Tipos de projeto salvos.');
      bindTypes('#ctypes-form', '#ctype-list', '#ctype-new', '#ctype-add', '/settings/contract-types', 'contrato(s)', 'Tipos de contrato salvos.');
      for (const [k, title] of SALES_CARDS) bindTypes(`#sl-${k}-form`, `#sl-${k}-list`, `#sl-${k}-new`, `#sl-${k}-add`, `/settings/sales-lists/${k}`, 'oportunidade(s)', `${title}: salvo.`);
      bindTemplates('#specs-form', '#spec-list', '#spec-add', 'specialty', '/settings/specialties', 'Modelos de especialidades salvos.');
      bindTemplates('#stage-tpl-form', '#stage-tpl-list', '#stage-tpl-add', 'stage', '/settings/stage-templates', 'Modelos de classificação salvos.');
      const gf = root.querySelector('#general-form');
      gf.addEventListener('submit', async e => {
        e.preventDefault();
        const gerr = gf.querySelector('.form-error');
        gerr.hidden = true;
        try {
          await api('/settings/general', { method: 'PUT', body: { chronic_reschedule_threshold: Number(gf.chronic.value) } });
          toast('Limite de tarefa crônica salvo.');
        } catch (ex) { gerr.textContent = ex.message; gerr.hidden = false; }
      });
      root.querySelector('#health-form')?.addEventListener('submit', async e => {
        e.preventDefault();
        const hf = e.currentTarget, herr = hf.querySelector('.form-error');
        herr.hidden = true;
        try {
          await api('/settings/general', { method: 'PUT', body: Object.fromEntries([...hf.querySelectorAll('input')].map(i => [i.name, Number(i.value)])) });
          toast('Limites da situação dos projetos salvos.');
          await reloadMeta?.();
        } catch (ex) { herr.textContent = ex.message; herr.hidden = false; }
      });
      root.querySelector('#weekly-form')?.addEventListener('submit', async e => {
        e.preventDefault();
        const wf = e.currentTarget, werr = wf.querySelector('.form-error');
        werr.hidden = true;
        try {
          await api('/settings/general', { method: 'PUT', body: { weekly_day: Number(wf.weekly_day.value) } });
          toast(`Resumo semanal: abre na ${wf.weekly_day.selectedOptions[0].text.toLowerCase()}.`.replace('na sábado', 'no sábado').replace('na domingo', 'no domingo'));
        } catch (ex) { werr.textContent = ex.message; werr.hidden = false; }
      });
      root.querySelector('#goals-form')?.addEventListener('submit', async e => {
        e.preventDefault();
        const gf2 = e.currentTarget, err2 = gf2.querySelector('.form-error');
        err2.hidden = true;
        try {
          await api('/settings/general', { method: 'PUT', body: Object.fromEntries([...gf2.querySelectorAll('input')].map(i => [i.name, Number(i.value)])) });
          toast('Metas dos indicadores salvas.');
        } catch (ex) { err2.textContent = ex.message; err2.hidden = false; }
      });
      const f = root.querySelector('#reasons-form');
      const list = root.querySelector('#reason-list');
      const input = root.querySelector('#reason-new');
      const err = f.querySelector('.form-error');
      const add = () => {
        const name = input.value.replace(/\s+/g, ' ').trim();
        if (!name) return input.focus();
        if ([...list.querySelectorAll('input[type=text]')].some(i => i.value.trim().toLowerCase() === name.toLowerCase())) {
          toast('Essa justificativa já existe.', 'warn');
          return input.select();
        }
        list.insertAdjacentHTML('beforeend', reasonItem({ name, active: 1, use_count: 0 }).toString());
        input.value = '';
        input.focus();
      };
      root.querySelector('#reason-add').addEventListener('click', add);
      input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); add(); } });
      list.addEventListener('click', e => {
        const li = e.target.closest('.reason-item');
        if (!li) return;
        if (e.target.closest('[data-rm]')) li.remove();
        const mv = e.target.closest('[data-move]');
        if (mv) {
          const sib = Number(mv.dataset.move) < 0 ? li.previousElementSibling : li.nextElementSibling;
          if (sib) Number(mv.dataset.move) < 0 ? sib.before(li) : sib.after(li);
        }
      });
      list.addEventListener('change', e => {
        if (e.target.matches('[data-active]')) e.target.closest('.reason-item').classList.toggle('is-inactive', !e.target.checked);
      });
      f.addEventListener('submit', async e => {
        e.preventDefault();
        err.hidden = true;
        const payload = [...list.querySelectorAll('.reason-item')].map(li => ({
          id: li.dataset.id ? Number(li.dataset.id) : null,
          name: li.querySelector('input[type=text]').value,
          active: li.querySelector('[data-active]').checked,
          by_client: li.querySelector('[data-client]').checked,
        }));
        try {
          await api('/settings/reasons', { method: 'PUT', body: { reasons: payload } });
          toast('Justificativas salvas.');
          ctx.render();
        } catch (ex) {
          err.textContent = ex.message;
          err.hidden = false;
        }
      });
    },
  };
}
