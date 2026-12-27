import { html, api, icon, STATUS, STATUS_ORDER, PRIORITY } from '../core.js';
import { sheet, toast, setBlocked } from '../ui.js';
import { pageHead, taskList, bindCommon, STATUS_COLOR, projectOptions, companiesIn } from './shared.js';
import { readOrg, saveOrg, orgControl } from './periods.js';
import { moodTasks } from '../mood.js';

const DUE = { '': 'Qualquer prazo', vencidas: 'Vencidas', hoje: 'Vencem hoje', '7d': 'Próximos 7 dias', '30d': 'Próximos 30 dias', sem_prazo: 'Sem prazo', reagendadas: 'Reagendadas', cliente: 'Adiadas pelo cliente', ja_atrasadas: 'Ficaram atrasadas alguma vez', corretivas: 'Repactuadas após vencer', cronicas: 'Crônicas (muitos reagendamentos)', concluidas_atraso: 'Concluídas com atraso' };

export async function view({ state, query, setQuery }) {
  const f = {
    q: query.get('q') || '',
    status: query.getAll('status'),
    project: query.get('project') || '',
    assignee: query.get('assignee') || '',
    priority: query.get('priority') || '',
    due: query.get('due') || '',
    nivel: query.get('nivel') || '',
    stage: query.get('stage') || '',
    org: readOrg(query),
    kind: query.get('kind') || '',
    tipo: query.get('tipo') || '',
    empresa: query.get('empresa') || '',
  };
  // Contagem por status sem o filtro de status (para os chips)
  const [tasks, base, cancelled] = await Promise.all([
    api('/tasks', { query: f }),
    api('/tasks', { query: { ...f, status: [] } }),
    api('/tasks', { query: { ...f, status: ['cancelada'] } }),
  ]);
  const counts = Object.fromEntries(STATUS_ORDER.map(s => [s, base.filter(t => t.eff_status === s).length]));
  const meta = state.meta;
  const advCount = ['project', 'assignee', 'priority', 'due', 'nivel', 'stage', 'kind', 'tipo', 'empresa'].filter(k => f[k]).length;
  const cos = companiesIn(meta, meta.projects.map(p => p.company_id));
  const opt = (v, l, cur) => html`<option value="${v}" ${cur === String(v) ? 'selected' : ''}>${l}</option>`;
  // Classificações: do projeto escolhido, ou agrupadas por projeto
  const selProject = meta.projects.find(p => String(p.id) === f.project);
  const stageOptions = selProject
    ? html`${selProject.stages.map(s => opt(s.id, s.name, f.stage))}`
    : html`${meta.projects.filter(p => p.stages.length).map(p => html`<optgroup label="${p.code} · ${p.name}">${p.stages.map(s => opt(s.id, s.name, f.stage))}</optgroup>`)}`;

  const filtered = !!(f.q || f.status.length || ['project', 'assignee', 'priority', 'due', 'nivel', 'stage', 'kind', 'tipo', 'empresa'].some(k => f[k]));
  return {
    title: 'Tarefas',
    mood: moodTasks(tasks, filtered ? ' neste filtro' : ''),
    html: html`
      ${pageHead({
        eyebrow: 'Execução e pendências',
        title: 'Tarefas',
        sub: 'Busque, filtre e acompanhe as tarefas de todos os projetos liberados para você.',
        actions: html`
          ${f.project ? html`<a class="btn btn-ghost" href="#/imprimir/campo?project=${f.project}${f.stage ? `&stage=${f.stage}` : ''}">${icon('checklist')}Lista de campo</a>` : ''}
          ${f.assignee && f.assignee !== 'none' && !f.project ? html`<a class="btn btn-ghost" href="#/imprimir/campo?user=${f.assignee === 'me' ? state.user.id : f.assignee}">${icon('checklist')}Lista de campo</a>` : ''}
          <button type="button" class="btn btn-ghost" id="emit-report">${icon('reports')}Emitir relatório</button>
          ${state.user.role === 'admin' && tasks.length ? html`<button type="button" class="btn btn-ghost" id="bulk-on">${icon('trash')}Excluir em lote</button>` : ''}
          <a class="btn btn-ghost" href="#/recorrencias${f.project ? `?project=${f.project}` : ''}">${icon('history')}Recorrentes</a>
          <button type="button" class="btn btn-ghost" id="import-tasks">${icon('file')}Importar tarefas</button>
          <a class="btn btn-ghost" href="#/tarefas/nova?tipo=checklist${f.project ? `&projeto=${f.project}` : ''}">${icon('checklist')}Novo check-list</a>
          <a class="btn btn-accent" href="#/tarefas/nova${f.project ? `?projeto=${f.project}` : ''}">${icon('plus')}Nova tarefa</a>`,
      })}
      <form class="toolbar" id="filters" role="search">
        <div style="display:flex;gap:8px">
          <label class="search" style="flex:1">${icon('search')}<span class="sr-only">Buscar</span>
            <input type="search" name="q" value="${f.q}" placeholder="Buscar por código, título, projeto ou responsável" autocomplete="off"></label>
          <button type="button" class="btn btn-ghost filters-toggle" id="toggle-adv" aria-expanded="${advCount > 0}">${icon('filter')}${advCount ? `Filtros (${advCount})` : 'Filtros'}</button>
        </div>
        <div class="chips" role="group" aria-label="Filtrar por status">
          <button type="button" class="chip" data-st="" aria-pressed="${!f.status.length}">Todas<span class="n">${base.length}</span></button>
          ${STATUS_ORDER.map(s => html`<button type="button" class="chip" data-st="${s}" aria-pressed="${f.status.includes(s)}" style="--c:${STATUS_COLOR[s]}"><span class="dot"></span>${STATUS[s].label}<span class="n">${counts[s]}</span></button>`)}
          ${cancelled.length || f.status.includes('cancelada') ? html`<button type="button" class="chip chip-cancel" data-st="cancelada" aria-pressed="${f.status.includes('cancelada')}" style="--c:#5D6670" title="Canceladas não entram em indicadores nem relatórios"><span class="dot"></span>Canceladas<span class="n">${cancelled.length}</span></button>` : ''}
        </div>
        <div class="filters-adv" id="adv" ${advCount ? '' : 'hidden'}>
          ${cos.length > 1 || f.empresa ? html`<select name="empresa" aria-label="Empresa">${opt('', 'Todas as empresas', f.empresa)}${cos.map(c => opt(c.id, c.name, f.empresa))}</select>` : ''}
          <select name="project" aria-label="Projeto">${opt('', 'Todos os projetos', f.project)}${projectOptions(meta.projects, f.project, opt)}</select>
          <select name="assignee" aria-label="Responsável">${opt('', 'Todos os responsáveis', f.assignee)}${opt('me', 'Minhas tarefas', f.assignee)}${opt('none', 'Sem responsável', f.assignee)}${meta.assignees.map(u => opt(u.id, u.name, f.assignee))}</select>
          <select name="due" aria-label="Prazo">${Object.entries(DUE).map(([k, l]) => opt(k, l, f.due))}</select>
          <select name="priority" aria-label="Prioridade">${opt('', 'Todas as prioridades', f.priority)}${Object.entries(PRIORITY).map(([k, l]) => opt(k, l, f.priority))}</select>
          <select name="stage" aria-label="Classificação">${opt('', 'Todas as classificações', f.stage)}${stageOptions}</select>
          ${meta.projects.some(p => p.kind === 'interno') ? html`<select name="kind" aria-label="Obras ou interno">${opt('', 'Obras e interno', f.kind)}${opt('obra', 'Somente obras', f.kind)}${opt('interno', 'Somente interno (empresa)', f.kind)}</select>` : ''}
          <select name="tipo" aria-label="Tarefas ou check-lists">${opt('', 'Tarefas e check-lists', f.tipo)}${opt('tarefa', 'Somente tarefas', f.tipo)}${opt('checklist', 'Somente check-lists', f.tipo)}</select>
          <select name="nivel" aria-label="Tipo">${opt('', 'Tarefas e subtarefas', f.nivel)}${opt('principais', 'Somente tarefas principais', f.nivel)}${opt('subtarefas', 'Somente subtarefas', f.nivel)}</select>
          ${advCount || f.q || f.status.length ? html`<button type="button" class="btn btn-ghost btn-sm" id="clear">${icon('x')}Limpar</button>` : ''}
        </div>
      </form>
      <div class="result-count"><span>${tasks.length} ${tasks.length === 1 ? 'tarefa' : 'tarefas'}${f.org ? ' · organizadas pelo prazo' : ''}</span>${orgControl(f.org)}</div>
      ${state.user.role === 'admin' ? html`<div class="bulk-bar" id="bulk-bar" hidden>
        <span><b id="bulk-n">0</b> selecionada(s) · toque nas tarefas para marcar</span>
        <span class="bulk-acts"><button type="button" class="btn btn-ghost btn-sm" id="bulk-all">Selecionar todas (${tasks.length})</button>
          <button type="button" class="btn btn-ghost btn-sm" id="bulk-off">Cancelar</button>
          <button type="button" class="btn btn-danger btn-sm" id="bulk-go" aria-disabled="true" data-why="Marque ao menos uma tarefa para excluir.">${icon('trash')}Excluir</button></span></div>` : ''}
      ${taskList(tasks, { groupBy: f.org })}
      <a class="fab" href="#/tarefas/nova${f.project ? `?projeto=${f.project}` : ''}" aria-label="Nova tarefa">${icon('plus')}</a>`,
    mount(root, ctx) {
      bindCommon(root);
      const form = root.querySelector('#filters');
      form.addEventListener('submit', e => e.preventDefault());
      const apply = patch => { setQuery({ ...f, ...patch }); ctx.render(); };
      root.querySelectorAll('[data-org]').forEach(b => b.addEventListener('click', () => { saveOrg(b.dataset.org); apply({ org: b.dataset.org }); }));
      let timer;
      const qInput = form.q;
      qInput.addEventListener('input', () => {
        clearTimeout(timer);
        timer = setTimeout(() => apply({ q: qInput.value.trim() }), 350);
      });
      if (f.q) { qInput.focus(); qInput.setSelectionRange(qInput.value.length, qInput.value.length); }
      root.querySelectorAll('[data-st]').forEach(b => b.addEventListener('click', () => {
        const s = b.dataset.st;
        if (!s) return apply({ status: [] });
        const set = new Set(f.status);
        set.has(s) ? set.delete(s) : set.add(s);
        apply({ status: [...set] });
      }));
      // Ao trocar de projeto, a classificação anterior (de outro projeto) deixa de valer
      form.querySelectorAll('select').forEach(sel => sel.addEventListener('change', () =>
        apply(sel.name === 'project' ? { project: sel.value, stage: '' } : { [sel.name]: sel.value })));
      root.querySelector('#toggle-adv').addEventListener('click', e => {
        const adv = root.querySelector('#adv');
        adv.hidden = !adv.hidden;
        e.currentTarget.setAttribute('aria-expanded', String(!adv.hidden));
      });
      // Relatório A4 com exatamente os filtros aplicados na lista
      // Importar várias tarefas por planilha: escolhe o projeto e abre a importação dele (modelo, prévia e confirmação)
      root.querySelector('#import-tasks').addEventListener('click', async () => {
        const open = meta.projects.filter(p => !['concluido', 'cancelado'].includes(p.status));
        if (!open.length) return toast('Nenhum projeto ativo liberado para você.', 'error');
        const r = await sheet({ title: 'Importar tarefas', submitLabel: 'Continuar',
          onSubmit: d => { if (!d.project) throw new Error('Escolha o projeto.'); return d; },
          body: html`<div class="field"><label class="req" for="imp-p">Projeto que vai receber as tarefas</label>
              <select id="imp-p" name="project" required>${opt('', 'Selecione o projeto ou área interna', f.project)}${projectOptions(open, f.project, opt)}</select>
            <span class="hint">Na próxima tela: baixe a planilha modelo do projeto (com classificações, responsáveis, prioridade e comprovação),
              preencha uma linha por tarefa (pode ter subtarefas, datas e dependências) e envie. Você confere a prévia antes; nada é gravado sem confirmar.</span></div>` });
        if (r?.project) location.hash = `#/projetos/${r.project}/importar`;
      });
      root.querySelector('#emit-report').addEventListener('click', async () => {
        const reportable = tasks.filter(t => t.eff_status !== 'cancelada').length;
        const LV = [['resumo', 'Resumo', 'Indicadores e panorama'], ['detalhado', 'Detalhado', 'Indicadores + lista das tarefas'], ['completo', 'Completo com fotos', 'Tudo + registros, fotos e PDFs']];
        const GR = [['classificacao', 'Por classificação'], ['nenhum', 'Por status e prazo'], ['dia', 'Por dia'], ['semana', 'Por semana'], ['mes', 'Por mês']];
        const r = await sheet({
          title: 'Emitir relatório das tarefas',
          submitLabel: 'Gerar relatório',
          body: html`<p class="muted" style="margin:0 0 10px">${reportable} ${reportable === 1 ? 'tarefa' : 'tarefas'} com os filtros atuais${f.status.includes('cancelada') ? ' (canceladas não entram em relatórios)' : ''}.</p>
            <div class="field"><span class="label">Nível de detalhe</span>
              <div class="segmented seg-3">${LV.map(([k, l, d]) => html`<label><input type="radio" name="level" value="${k}" ${k === 'detalhado' ? 'checked' : ''}>${l}<small>${d}</small></label>`)}</div></div>
            <div class="field"><label for="rg">Organização</label>
              <select id="rg" name="group">${GR.map(([k, l]) => opt(k, l, f.org || 'classificacao'))}</select></div>
            <label class="switch"><input type="checkbox" name="gantt" checked>Incluir cronograma (Gantt)</label>`,
        });
        if (!r) return;
        const qs = new URLSearchParams({ type: 'tarefas', level: r.level, group: r.group });
        if (!r.gantt) qs.set('gantt', '0');
        for (const k of ['q', 'project', 'assignee', 'priority', 'due', 'nivel', 'stage', 'kind', 'tipo', 'empresa']) if (f[k]) qs.set(k, f[k]);
        const st = f.status.filter(s => s !== 'cancelada');
        if (st.length) qs.set('status', st.join(','));
        ctx.navigate(`/imprimir/relatorio?${qs}`);
      });
      // Exclusão em lote (administrador): modo de seleção sobre a lista; clique marca/desmarca em vez de abrir a tarefa
      const bar = root.querySelector('#bulk-bar');
      if (bar) {
        const sel = new Set();
        let on = false;
        const idOf = el => Number((el.getAttribute('href') || el.dataset.href || '').match(/#\/tarefas\/(\d+)$/)?.[1]) || null;
        const items = () => root.querySelectorAll('a.task-card[href^="#/tarefas/"], tr[data-href^="#/tarefas/"]');
        const paint = () => {
          items().forEach(el => el.classList.toggle('is-selected', sel.has(idOf(el))));
          root.querySelector('#bulk-n').textContent = sel.size;
          setBlocked(root.querySelector('#bulk-go'), sel.size ? '' : 'Marque ao menos uma tarefa para excluir.');
        };
        const setOn = v => { on = v; bar.hidden = !v; root.classList.toggle('is-selecting', v); if (!v) sel.clear(); paint(); };
        // Filtro sem tarefas: o botão "Excluir em lote" não aparece (antes isso quebrava a tela)
        root.querySelector('#bulk-on')?.addEventListener('click', () => setOn(!on));
        root.querySelector('#bulk-off').addEventListener('click', () => setOn(false));
        root.querySelector('#bulk-all').addEventListener('click', () => { tasks.forEach(t => sel.add(t.id)); paint(); });
        root.addEventListener('click', e => {
          if (!on || e.target.closest('[data-sub-toggle], [data-sub-all], .bulk-bar, .toolbar, .page-head')) return;
          const el = e.target.closest('a.task-card[href^="#/tarefas/"], tr[data-href^="#/tarefas/"]');
          const id = el && idOf(el);
          if (!id) return;
          e.preventDefault(); e.stopPropagation();
          sel.has(id) ? sel.delete(id) : sel.add(id);
          paint();
        }, true);
        root.querySelector('#bulk-go').addEventListener('click', async () => {
          const chosen = tasks.filter(t => sel.has(t.id));
          const r = await sheet({
            title: `Excluir ${chosen.length} tarefa(s)`, submitLabel: 'Excluir definitivamente', danger: true,
            body: html`<p class="muted" style="margin:0 0 8px">A exclusão é definitiva (histórico e imagens saem junto) e fica registrada na auditoria. Tarefas já iniciadas, enviadas para conferência, com fotos de execução, com subtarefas ou com itens de check-list respondidos não são excluídas: use “Cancelar tarefa”.</p>
              <ul class="bulk-list">${chosen.slice(0, 40).map(t => html`<li><span class="mono">${t.code}</span> ${t.title}</li>`)}${chosen.length > 40 ? html`<li class="muted">… e mais ${chosen.length - 40}</li>` : ''}</ul>
              <div class="field"><label class="req" for="bulk-reason">Motivo da exclusão</label><textarea id="bulk-reason" name="reason" rows="2" maxlength="900" required placeholder="Ex.: tarefas cadastradas em duplicidade"></textarea></div>`,
            onSubmit: d => {
              if (!d.reason || d.reason.trim().length < 5) throw new Error('Descreva o motivo da exclusão (mínimo de 5 caracteres).');
              return api('/tasks/bulk-delete', { method: 'POST', body: { ids: chosen.map(t => t.id), reason: d.reason.trim() } });
            },
          });
          if (!r) return;
          if (r.blocked.length) {
            await sheet({ title: `${r.deleted} excluída(s) · ${r.blocked.length} não excluída(s)`, submitLabel: 'Fechar',
              body: html`<ul class="bulk-list">${r.blocked.map(b => html`<li><span class="mono">${b.code}</span> ${b.title}<small>${b.reason}</small></li>`)}</ul>` });
          } else toast(`${r.deleted} tarefa(s) excluída(s).`);
          ctx.render();
        });
      }
      root.querySelector('#clear')?.addEventListener('click', () => apply({ q: '', status: [], project: '', assignee: '', priority: '', due: '', nivel: '', stage: '', kind: '', tipo: '' }));
    },
  };
}
