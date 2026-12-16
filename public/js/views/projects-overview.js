// Projetos → Resumo: visão gerencial para a conversa com os gestores. Quatro situações com a regra escrita, quadro de projetos por
// tipo (ou gestor) × situação e o avanço de cada projeto com o motivo. A situação vem do servidor (services/project-health.js).
import { html, raw, icon, avatar, fmtDate, plural, PROJECT_STATUS } from '../core.js';
import { pageHead, bindCommon } from './shared.js';
import { typeColor } from './projects.js';

// O que cada situação quer dizer, em uma frase, e a regra com os limites de Configurações
const LEVELS = {
  critico: { label: 'Crítico', icon: 'alert', means: 'Muito atrasado. Precisa de decisão agora.',
    rule: l => [`Avanço ${l.gap_critical} pontos ou mais atrás do esperado`, `ou vai terminar mais de ${plural(l.slip_critical, 'dia', 'dias')} depois do prazo`] },
  atencao: { label: 'Atenção', icon: 'clock', means: 'Começou a atrasar ou está parado.',
    rule: l => [`Avanço ${l.gap_attention} a ${l.gap_critical - 1} pontos atrás`, `vai terminar até ${plural(l.slip_critical, 'dia', 'dias')} depois do prazo`, `mais de ${l.late_pct}% das tarefas atrasadas`, `ou ${plural(l.idle_days, 'dia', 'dias')} sem atualização`] },
  no_rumo: { label: 'No rumo', icon: 'check', means: 'Andando conforme o prazo.', rule: () => ['Nenhum sinal de atraso'] },
  nao_iniciado: { label: 'Não iniciado', icon: 'reschedule', means: 'Ainda não começou. Não é avaliado.', rule: () => ['Início no futuro ou situação Planejamento', 'sem nenhuma tarefa com avanço'] },
  sem_prazo: { label: 'Sem prazo', icon: 'calendar', means: 'Não dá para avaliar.', rule: () => ['Faltam início e fim do projeto', 'ou não há tarefas com prazo'] },
};
const ORDER = Object.keys(LEVELS);
const ACTIVE = ['planejamento', 'em_andamento', 'pausado'];
const clamp = v => Math.max(0, Math.min(100, v));
const avg = a => (a.length ? Math.round(a.reduce((x, y) => x + y, 0) / a.length) : null);
const count = (list, k) => list.filter(p => p.health.level === k).length;

export const viewTabs = (cur, empresa = '') => html`<nav class="gv-tabs no-print" aria-label="Visões de projetos">
  ${[['resumo', 'Resumo', 'dashboard'], ['lista', 'Lista', 'tasks']].map(([k, l, ic]) => html`<a href="#/projetos?visao=${k}${empresa ? `&empresa=${empresa}` : ''}" aria-current="${cur === k ? 'page' : 'false'}">${icon(ic)}${l}</a>`)}</nav>`;

// Trocar de visão começa do topo da tela
export const bindViewTabs = root => root.querySelectorAll('.gv-tabs a').forEach(a => a.addEventListener('click', () => window.scrollTo(0, 0)));

export const levelPill = k => html`<span class="gv-pill lv-${k}" title="${LEVELS[k].means}">${icon(LEVELS[k].icon)}${LEVELS[k].label}</span>`;

// Projeto que ainda não começou: quando começa, ou há quanto tempo deveria ter começado
const startText = h => (h.starts_in === null ? 'Sem data de início definida' : h.starts_in > 0 ? `Começa em ${fmtDate(h.start)} (${plural(h.starts_in, 'dia', 'dias')})`
  : h.starts_in === 0 ? 'Início previsto para hoje' : `O início era ${fmtDate(h.start)}, há ${plural(-h.starts_in, 'dia', 'dias')}`);

// Motivos em frase
const reasonText = (r, h) => ({
  avanco: `Está em ${Math.round(h.progress)}% e deveria estar em ${h.expected}%`,
  fim: `Vai terminar ${plural(r.value, 'dia', 'dias')} depois do prazo`,
  vencido: `Prazo vencido há ${plural(r.value, 'dia', 'dias')}`,
  atrasadas: plural(r.value, 'tarefa atrasada', 'tarefas atrasadas'),
  parado: `Sem atualização há ${plural(r.value, 'dia', 'dias')}`,
}[r.kind]);
export const reasonsOf = h => (h.reasons.length ? h.reasons.map(r => reasonText(r, h))
  : [h.level === 'nao_iniciado' ? startText(h) : h.level === 'no_rumo' ? 'Dentro do esperado' : h.progress === null ? (h.undated ? `${plural(h.undated, 'tarefa', 'tarefas')} sem prazo definido` : 'Nenhuma tarefa cadastrada') : 'Sem início e fim definidos']);

// Barra do avanço (na cor da situação) com a marca de onde deveria estar
export const advance = h => html`<div class="gv-adv lv-${h.level}"><div class="gv-track" role="img" aria-label="Avanço ${Math.round(h.progress ?? 0)}%${h.expected !== null ? `, esperado ${h.expected}%` : ''}">
    <i style="width:${clamp(h.progress ?? 0)}%"></i>${h.expected !== null ? html`<b style="left:${clamp(h.expected)}%"></b>` : ''}</div>
  <div class="gv-adv-n">${h.expected !== null ? html`<span>esperado <strong>${h.expected}%</strong></span>` : html`<span>${h.level === 'nao_iniciado' ? 'ainda não começou' : 'sem prazo para comparar'}</span>`}</div></div>`;

// Cotações: barra por faixa de propostas e o percentual de itens que já têm 3 ou mais (a meta do mapa de cotações)
const QB = [['tres', '3 ou mais propostas', 'qt-b3'], ['dois', '2 propostas', 'qt-b2'], ['um', '1 proposta', 'qt-b1'], ['nenhuma', 'sem proposta', 'qt-b0']];
export const quotesLine = (q, { title = true } = {}) => {
  if (!q) return '';
  if (!q.items) return html`<div class="gv-qt">${title ? html`<em>Cotações</em>` : ''}<span class="muted">nenhum item cadastrado</span></div>`;
  return html`<div class="gv-qt">${title ? html`<em>Cotações <strong>${q.pct}%</strong></em>` : ''}
    <div class="qt-bar" role="img" aria-label="${QB.map(([k, l]) => `${l}: ${q.buckets[k]}`).join(', ')}" title="${QB.map(([k, l]) => `${l}: ${q.buckets[k]}`).join(' · ')}">${QB.map(([k, , c]) => (q.buckets[k] ? html`<span class="${c}" style="width:${(q.buckets[k] / q.items) * 100}%"></span>` : ''))}</div>
    <small>${q.buckets.tres} de ${plural(q.items, 'item', 'itens')} com 3+ propostas${q.overdue ? html` · <b class="gv-late">${plural(q.overdue, 'solicitação vencida', 'solicitações vencidas')}</b>` : q.waiting ? ` · ${q.waiting} aguardando` : ''}</small></div>`;
};

const chip = p => html`<a class="gv-chip lv-${p.health.level}" href="#/projetos/${p.id}" title="${p.code} · ${p.name}: ${reasonsOf(p.health).join('; ')}"><b>${p.name}</b><small>${p.code}${p.health.progress !== null ? ` · tarefas ${Math.round(p.health.progress)}%` : ''}${p.quotes?.items ? ` · cotações ${p.quotes.pct}%` : ''}</small></a>`;

const row = p => html`<a class="gv-row lv-${p.health.level}" href="#/projetos/${p.id}">
  <div class="gv-c-name">${levelPill(p.health.level)}<b>${p.name}</b><small>${p.code}${p.type_name ? ` · ${p.type_name}` : ''}${p.status !== 'em_andamento' ? ` · ${PROJECT_STATUS[p.status]}` : ''}</small></div>
  <div class="gv-c-adv"><div class="gv-qt"><em>Tarefas <strong>${p.health.progress === null ? '—' : `${Math.round(p.health.progress)}%`}</strong></em></div>${advance(p.health)}${quotesLine(p.quotes)}</div>
  <ul class="gv-c-why">${reasonsOf(p.health).map((t, i) => html`<li class="lv-${p.health.reasons[i]?.level || p.health.level}">${t}</li>`)}</ul>
  <div class="gv-c-end"><small>Prazo</small><b>${p.health.end ? fmtDate(p.health.end) : 'não definido'}</b>${p.health.slip > 0 && p.health.reasons.some(r => r.kind === 'fim') ? html`<span>previsto ${fmtDate(p.health.end_forecast)}</span>` : ''}</div>
  <div class="gv-c-lead">${p.lead_name ? html`${avatar(p.lead_name, 'sm', p.lead_id)}<span>${p.lead_name}</span>` : html`<span class="muted">Sem gestor</span>`}</div></a>`;

export function overview({ state, projects, types, cos, query, setQuery, actions, canCreate }) {
  const lim = state.meta.health_limits;
  const works = projects.filter(p => p.kind !== 'interno' && p.health && ACTIVE.includes(p.status));
  const keyType = p => (types.some(t => t.id === p.type_id) ? String(p.type_id) : 'none');
  const keyLead = p => String(p.lead_id || 'none');
  const q = { empresa: query.get('empresa') || '', gestor: query.get('gestor') || '', tipo: query.get('tipo') || '', nivel: LEVELS[query.get('nivel')] ? query.get('nivel') : '', por: query.get('por') === 'gestor' ? 'gestor' : '' };
  const base = works.filter(p => (!q.empresa || String(p.company_id) === q.empresa) && (!q.gestor || keyLead(p) === q.gestor) && (!q.tipo || keyType(p) === q.tipo));
  const list = base.filter(p => !q.nivel || p.health.level === q.nivel);
  const groupBy = (rows, key, name) => [...rows.reduce((m, p) => m.set(key(p), [...(m.get(key(p)) || []), p]), new Map())].map(([k, items]) => ({ k, name: name(items[0]), items }));
  const typeAt = g => types.findIndex(t => String(t.id) === g.k);
  const byPos = (a, b) => (typeAt(a) < 0 ? 999 : typeAt(a)) - (typeAt(b) < 0 ? 999 : typeAt(b));
  const byName = (a, b) => (a.k === 'none') - (b.k === 'none') || a.name.localeCompare(b.name, 'pt-BR');
  const typesOf = rows => groupBy(rows, keyType, p => (keyType(p) === 'none' ? 'Sem tipo' : p.type_name)).sort(byPos);
  const leadsOf = rows => groupBy(rows, keyLead, p => p.lead_name || 'Sem gestor').sort(byName);
  const worst = (a, b) => ORDER.indexOf(a.health.level) - ORDER.indexOf(b.health.level) || (b.health.gap ?? -999) - (a.health.gap ?? -999) || b.health.slip - a.health.slip;
  const sorted = [...list].sort(worst), crit = sorted.filter(p => p.health.level === 'critico');
  const groups = q.por ? leadsOf(sorted) : typesOf(sorted);
  const select = (name, label, opts) => html`<label class="gv-f"><span>${label}</span><select data-gv="${name}"><option value="">Todos</option>${opts.map(o => html`<option value="${o.k}" ${q[name] === o.k ? raw('selected') : ''}>${o.name}</option>`)}</select></label>`;
  const pace = items => {
    const b = items.filter(p => p.health.gap !== null), q = items.filter(p => p.quotes?.items);
    const qt = q.length ? html`<small>cotações <strong>${Math.round((q.reduce((n, p) => n + p.quotes.buckets.tres, 0) / q.reduce((n, p) => n + p.quotes.items, 0)) * 100)}%</strong></small>` : '';
    return b.length ? html`<small>tarefas <strong>${avg(b.map(p => p.health.progress))}%</strong> · esperado <strong>${avg(b.map(p => p.health.expected))}%</strong></small>${qt}` : qt;
  };

  return {
    title: 'Projetos',
    mood: !list.length ? { tone: 'espera', text: 'Nenhum projeto neste filtro.' }
      : crit.length ? { tone: 'insatisfacao', text: `${plural(crit.length, 'projeto crítico', 'projetos críticos')} para discutir.`, total: crit.length,
        points: crit.slice(0, 30).map(p => ({ label: `${p.code} · ${p.name}`, sub: reasonsOf(p.health).join(' · '), href: `#/projetos/${p.id}` })) }
        : list.every(p => ['no_rumo', 'nao_iniciado'].includes(p.health.level)) ? { tone: 'parabens', text: 'Nenhum projeto com atraso.' }
          : { tone: 'espera', text: 'Nenhum projeto crítico, mas há projetos para acompanhar.' },
    html: html`
      ${pageHead({ eyebrow: 'Visão gerencial', title: 'Projetos', sub: `${plural(base.length, 'projeto ativo', 'projetos ativos')}${q.gestor || q.tipo || q.empresa ? ' neste filtro' : ''}.`, actions })}
      <div class="gv-bar">${viewTabs('resumo', q.empresa)}
        <div class="gv-filters no-print">
          ${cos.length > 1 ? select('empresa', 'Empresa', cos.map(c => ({ k: String(c.id), name: c.name }))) : ''}
          ${select('tipo', 'Tipo', typesOf(works))}${select('gestor', 'Gestor', leadsOf(works))}
          ${q.empresa || q.gestor || q.tipo || q.nivel ? html`<button type="button" class="btn btn-ghost" data-gv-clear>${icon('x')}Limpar</button>` : ''}
        </div></div>
      <section class="card"><div class="card-head"><h2>${icon('dashboard')}Situação dos projetos</h2><span class="sub">clique em uma situação para filtrar</span></div>
        <div class="card-body">
          ${base.length ? html`<div class="gv-total" aria-hidden="true">${ORDER.filter(k => count(base, k)).map(k => html`<i class="lv-${k}" style="flex:${count(base, k)}"></i>`)}</div>` : ''}
          <div class="gv-levels">${ORDER.map(k => html`<button type="button" class="gv-level lv-${k}" data-nivel="${k}" aria-pressed="${q.nivel === k ? 'true' : 'false'}">
            <span class="gv-level-h">${icon(LEVELS[k].icon)}<b>${LEVELS[k].label}</b><strong>${count(base, k)}</strong></span>
            <span class="gv-level-m">${LEVELS[k].means}</span>
            <span class="gv-level-r">${LEVELS[k].rule(lim).join(', ').replace(', ou ', ' ou ')}.</span></button>`)}</div>
          <p class="gv-help">${icon('info')}<span><b>Tarefas</b> é o percentual de tarefas concluídas. <b>Esperado</b> é quanto do prazo já passou: na metade do prazo, deveria estar em 50%. <b>Cotações</b> é o percentual de itens com 3 ou mais propostas e aparece nos projetos que têm cotações; não muda a situação.</span></p></div></section>
      <section class="card section"><div class="card-head"><h2>${icon('projects')}Onde estão os problemas</h2>
          <div class="gv-switch no-print" role="group" aria-label="Agrupar por">${[['', 'Por tipo'], ['gestor', 'Por gestor']].map(([k, l]) => html`<button type="button" data-por="${k}" aria-pressed="${q.por === k ? 'true' : 'false'}">${l}</button>`)}</div></div>
        <div class="card-body">${groups.length ? html`<div class="gv-board">
          <div class="gv-bh" aria-hidden="true"><span>${q.por ? 'Gestor' : 'Tipo'}</span>${ORDER.map(k => html`<span class="lv-${k}">${icon(LEVELS[k].icon)}${LEVELS[k].label}</span>`)}</div>
          ${groups.map(g => html`<div class="gv-br"><div class="gv-bt">${q.por ? (g.k === 'none' ? html`<span class="avatar sm" aria-hidden="true">?</span>` : avatar(g.name, 'sm', Number(g.k))) : html`<i class="dot" style="background:${typeColor(typeAt(g))}"></i>`}
              <div><b>${g.name}</b><small>${plural(g.items.length, 'projeto', 'projetos')}</small>${pace(g.items)}</div></div>
            ${ORDER.map(k => { const items = g.items.filter(p => p.health.level === k); return html`<div class="gv-cell ${items.length ? '' : 'is-empty'}">${items.length ? html`<em>${levelPill(k)}</em>${items.map(chip)}` : html`<span aria-hidden="true">–</span>`}</div>`; })}</div>`)}</div>` : html`<p class="muted">Nenhum projeto neste filtro.</p>`}</div></section>
      <section class="card section"><div class="card-head"><h2>${icon('note')}Para discutir, projeto a projeto</h2><span class="sub">do mais atrasado ao mais em dia</span></div>
        <div class="gv-rows">${sorted.length ? html`<div class="gv-rh" aria-hidden="true"><span>Projeto</span><span>Tarefas × <i class="gv-mark"></i> esperado e cotações</span><span>Por quê</span><span>Prazo</span><span>Gestor</span></div>${sorted.map(row)}` : html`<p class="muted" style="padding:14px">Nenhum projeto neste filtro.</p>`}</div></section>
      <p class="muted gv-foot">Projetos concluídos, cancelados e áreas internas aparecem na Lista. Os limites podem ser ajustados em Configurações.</p>
      ${canCreate ? html`<a class="fab" href="#/projetos/novo" aria-label="Novo projeto">${icon('plus')}</a>` : ''}`,
    mount(root, ctx) {
      bindCommon(root);
      bindViewTabs(root);
      const go = change => { setQuery({ visao: 'resumo', ...q, ...change }); ctx.render(); };
      root.querySelectorAll('[data-gv]').forEach(s => s.addEventListener('change', () => go({ [s.dataset.gv]: s.value })));
      root.querySelector('[data-gv-clear]')?.addEventListener('click', () => go({ empresa: '', gestor: '', tipo: '', nivel: '' }));
      root.querySelectorAll('[data-nivel]').forEach(b => b.addEventListener('click', () => go({ nivel: q.nivel === b.dataset.nivel ? '' : b.dataset.nivel })));
      root.querySelectorAll('[data-por]').forEach(b => b.addEventListener('click', () => go({ por: b.dataset.por })));
    },
  };
}
