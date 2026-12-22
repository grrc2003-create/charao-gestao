import { html, api, icon, plural } from '../core.js';
import { moodSummary } from '../mood.js';
import { pageHead, bindCommon, companiesIn } from './shared.js';
import { trendChart } from './deadlines.js';
import { evolutionSection, bindEvolution } from './evolution.js';
import { loadKpis, bindKpis, savedPeriod, periodChips, goalsBoard, projectsMap, peopleMap, myGoals, method } from './kpis.js';

// Visão da empresa: só indicadores. 1. Metas da empresa (cartões com a evolução dos últimos 6 meses) · 2. Obras × metas ·
// 3. Pessoas × metas · 4. Evolução (corrida dos indicadores e evolução mensal de atrasos e repactuações).
// As metas ficam em Configurações → Metas. Só o administrador vê obras e pessoas; os demais veem as próprias metas.
// Listas de tarefas, check-lists e os números do dia ficam no Meu painel, em Tarefas e nos projetos.
const group = (id, ic, title, sub) => html`<h2 class="kpx-group" id="${id}">${icon(ic)}${title}${sub ? html`<small>${sub}</small>` : ''}</h2>`;
const companyChips = (cos, empresa) => (cos.length > 1 || empresa ? html`<div class="chips" role="group" aria-label="Filtrar por empresa">
  <button type="button" class="chip" data-dco="" aria-pressed="${!empresa}">Todas as empresas</button>
  ${cos.map(c => html`<button type="button" class="chip" data-dco="${c.id}" aria-pressed="${String(c.id) === empresa}">${c.name}</button>`)}</div>` : '');

// "Sem terceirizados": tira quem não é da empresa de fato da corrida e dos comparativos entre responsáveis (fica salvo no aparelho)
const EXT_KEY = 'charao-dash-sem-terceiros';
const noExternals = () => { try { return localStorage.getItem(EXT_KEY) === '1'; } catch { return false; } };
const extToggle = on => html`<button type="button" class="chip ext-toggle no-print" data-ext-toggle aria-pressed="${String(on)}" title="Desconsiderar os terceirizados nestes quadros">Sem terceirizados</button>`;


export async function view({ state, query, setQuery }) {
  const empresa = query?.get('empresa') || '';
  const period = savedPeriod(query?.get('periodo'));
  const [k, d] = await Promise.all([loadKpis(period, empresa), api('/dashboard', { query: { empresa } })]);
  // Empresa do projeto: filtro só quando há projetos de mais de uma empresa
  const cos = companiesIn(state.meta, state.meta.projects.map(p => p.company_id));
  const u = state.user;
  const G = Object.fromEntries(k.goals.map(g => [g.key, g]));
  const s = d.summary;
  const mood = moodSummary(s, empresa ? ' nesta empresa' : ' na empresa',
    { late: d.late || [], more: { label: 'Ver todas as atrasadas em Tarefas', href: `#/tarefas?status=atrasada${empresa ? `&empresa=${encodeURIComponent(empresa)}` : ''}` } });
  // "Sem terceirizados": o botão só aparece quando há terceirizados com tarefas no período
  const hasExt = (k.people || []).some(x => x.is_external) || d.users.some(x => x.is_external);
  const noExt = hasExt && noExternals();
  const kPeople = (k.people || []).filter(x => !noExt || !x.is_external);
  const tog = hasExt ? extToggle(noExt) : '';
  const sections = k.admin ? [['dash-metas', 'Metas'], ['dash-obras', 'Obras'], ['dash-pessoas', 'Pessoas'], ['dash-evolucao', 'Evolução']] : [['dash-metas', 'Minhas metas'], ['dash-evolucao', 'Evolução']];
  return {
    mood,
    title: 'Visão da empresa',
    html: html`
      ${pageHead({
        eyebrow: 'Visão da empresa',
        title: `Olá, ${u.name.split(' ')[0]}`,
        sub: `${plural(d.projects.filter(p => p.status === 'em_andamento').length, 'obra ativa', 'obras ativas')} · indicadores e metas da empresa`,
        actions: html`<a class="btn btn-ghost" href="#/painel">${icon('user')}Meu painel</a>${u.role === 'admin' ? html`<a class="btn btn-ghost" href="#/configuracoes?secao=goals-card">${icon('settings')}Metas</a>` : ''}<a class="btn btn-ghost" href="#/relatorios">${icon('reports')}Relatórios</a>`,
      })}
      <div class="dash-filters no-print">
        ${companyChips(cos, empresa)}
        <div class="dash-filter"><span class="dash-filter-l">Período</span>${periodChips(period)}</div>
        <nav class="dash-jump" aria-label="Ir para"><span class="dash-filter-l">Ir para</span>${sections.map(([id, l]) => html`<button type="button" class="chip" data-kjump="${id}">${l}</button>`)}</nav>
      </div>

      ${group('dash-metas', 'spark', k.admin ? 'Metas da empresa' : 'Minhas metas', k.admin ? '' : 'só o administrador vê as metas de todos')}
      ${k.admin ? goalsBoard(k) : myGoals(k.me, k, { chips: false })}

      ${k.admin ? html`
        ${group('dash-obras', 'projects', 'Obras', 'cada obra comparada com as metas')}
        <div class="section">${projectsMap(k)}</div>
        ${group('dash-pessoas', 'team', 'Pessoas', 'cada pessoa comparada com as metas')}
        <div class="section">${peopleMap(k, kPeople, { tools: tog })}</div>` : ''}

      ${group('dash-evolucao', 'history', 'Evolução', 'mês a mês')}
      ${evolutionSection({ scope: 'empresa', internal: noExt, tools: tog, sub: noExt ? 'mês a mês, acumulado · sem terceirizados' : undefined })}
      <section class="card section"><div class="card-head"><h2>${icon('reschedule')}Atrasos e repactuações</h2><span class="sub">% das tarefas de cada mês (pelo mês do prazo original)</span></div>
        <div class="card-body">${trendChart(d.trend, { scope: 'empresa' }, { v: G.late.meta })}</div></section>
      ${method(k)}`,
    mount: (root, ctx) => {
      root.querySelectorAll('[data-dco]').forEach(b => b.addEventListener('click', () => { setQuery({ empresa: b.dataset.dco, periodo: period }); ctx.render(); }));
      bindKpis(root, p => { setQuery({ empresa, periodo: p }); ctx.render(); });
      bindCommon(root);
      bindEvolution(root);
      root.querySelectorAll('[data-ext-toggle]').forEach(b => b.addEventListener('click', e => {
        e.stopPropagation(); // dentro do cabeçalho do quadro: não dispara outras ações
        try { localStorage.setItem(EXT_KEY, noExternals() ? '0' : '1'); } catch { /* sem armazenamento: não guarda */ }
        ctx.render();
      }));
    },
  };
}
