// Financeiro › Planejamento anual: tarefas (pontuais ou recorrentes) x 12 meses, previsto e real.
// Clique na célula: ajusta o previsto do mês e/ou lança o real (data e comprovante opcional).
// No celular: um mês por vez, com a lista das tarefas do mês.
import { html, api, icon, fmtDate } from '../core.js';
import { toast, sheet, confirmSheet, readAttachments } from '../ui.js';
import { pageHead } from './shared.js';
import { requestSlot, bindRequests, dataUntil } from './mais-controle.js';

const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const money = v => BRL.format(Number(v) || 0);
const NUM0 = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 });
const short = v => NUM0.format(Math.round(Number(v) || 0));
const MES = ['JAN', 'FEV', 'MAR', 'ABR', 'MAI', 'JUN', 'JUL', 'AGO', 'SET', 'OUT', 'NOV', 'DEZ'];
const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const ymLabel = ym => `${MESES[Number(ym.slice(5, 7)) - 1]}/${ym.slice(0, 4)}`;
const parseNum = v => { const s = String(v ?? '').trim(); if (!s) return ''; const n = Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s); return Number.isFinite(n) ? n : NaN; };
const numIn = v => (v === null || v === undefined || v === '' ? '' : Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
const ST = { pago: 'Pago', nao_ocorreu: 'Não ocorreu', sem_previsto: 'Sem previsão', aguardando: 'Paguei · aguardando Mais Controle', sem_pagamento: 'Sem pagamento no mês', nao_encontrado: 'Não encontrado no Mais Controle', atrasada: 'Atrasada', pendente: 'A pagar', projetado: 'Previsto' };
const WST = { hoje: ['pagar hoje', 'is-today'], a_pagar: ['', ''], atrasada: ['atrasada', 'is-late'], no_mes: ['', ''], no_prazo: ['', ''], conferir: ['', ''], aguardando: ['paguei · aguardando confirmação', 'is-wait'], nao_encontrado: ['não encontrado no Mais Controle: pagamento não realizado ou não lançado', 'is-late'], justificar: ['sem pagamento no Mais Controle: justifique', 'is-late'] };
const DOW = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
// Vence no fim do mês; o dia cadastrado é só o previsto para pagar
const wNote = i => ({ no_prazo: `registrar até ${fmtDate(i.task_limit)}`, conferir: `sem pagamento no Mais Controle: justifique até ${fmtDate(i.task_limit)}`, no_mes: `vence ${fmtDate(i.conf_date)}`, a_pagar: `vence ${fmtDate(i.conf_date)}`, hoje: `previsto para hoje · vence ${fmtDate(i.conf_date)}` })[i.state] || WST[i.state][0];
const dueLabel = i => (i.conf_date < today() ? `venceu ${fmtDate(i.conf_date)}` : i.days < 0 ? `previsto ${fmtDate(i.due_date)}` : i.days === 0 ? 'hoje' : i.days === 1 ? 'amanhã' : `${DOW[new Date(`${i.due_date}T12:00:00`).getDay()]} ${i.due_date.slice(8, 10)}/${i.due_date.slice(5, 7)}`);
// Filtros da tabela: situação da célula e nome da tarefa (continuam ao trocar de mês, de ano ou depois de lançar)
const FLT = { st: '', q: '' };
const CHIPS = [['mudou', 'Mudou no Mais Controle'], ['atrasada', 'Atrasadas'], ['nao_encontrado', 'Não encontradas'], ['pendente', 'A pagar'], ['aguardando', 'Paguei, aguardando'], ['pago', 'Pagas'], ['nao_ocorreu', 'Não ocorreram']];
const norm = v => String(v ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
const hits = (r, c) => !!c && (!FLT.st || (FLT.st === 'mudou' ? !!c.changed : c.status === FLT.st)) && (!FLT.q || norm(`${r.title} ${r.category}`).includes(norm(FLT.q)));
const chgText = h => `${h.before ? money(h.before) : 'sem pagamento'} → ${h.after ? money(h.after) : 'sem pagamento'}`;
const dayOf = t => (t ? new Date(/Z$|T/.test(t) ? t : `${t.replace(' ', 'T')}Z`).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : '');
const chgList = c => (c.history?.length ? html`<div class="fy-hist"><b>Mudanças vindas do Mais Controle</b><ul>${c.history.map(h => html`<li class="${h.current ? 'is-now' : ''}">${dayOf(h.at)} · ${chgText(h)}${h.current ? ' · nesta atualização' : ''}</li>`)}</ul></div>` : '');
const done = c => c.status === 'pago' || c.status === 'nao_ocorreu';

function cellHtml(row, c, i, cur) {
  if (!c) return html`<td class="fy-c is-none ${cur ? 'is-cur' : ''}"><span class="fy-dash">—</span></td>`;
  return html`<td class="fy-c is-${c.status} ${c.changed ? 'is-changed' : ''} ${cur ? 'is-cur' : ''}"><button type="button" class="fy-btn" data-o="${row.id}" data-i="${i}"
      title="${row.title} · ${ymLabel(c.ym)} · ${ST[c.status]} · previsto ${money(c.planned)}${c.real != null ? ` · real ${money(c.real)}` : ''}${c.changed ? ` · mudou no Mais Controle: ${chgText(c.changed)}` : ''}">
    <span class="fy-p ${c.custom ? 'is-custom' : ''}">${short(c.planned)}</span>
    <span class="fy-r">${c.status === 'pago' ? html`✓ ${short(c.real)}` : c.status === 'nao_ocorreu' ? 'não ocorreu' : c.status === 'atrasada' ? 'atrasada' : c.status === 'aguardando' ? html`paguei${c.marked_amount != null ? ` ${short(c.marked_amount)}` : ''}?` : c.status === 'nao_encontrado' ? 'não achado' : ''}</span>${c.changed ? html`<span class="fy-chg">era ${c.changed.before ? short(c.changed.before) : '0'}</span>` : ''}</button></td>`;
}

// Detalhamento dos quadros de Projetos e de Clientes: fechado por padrão; aberto fica aberto enquanto a página estiver aberta
const FOLD = { pj: false, cl: false, obras: new Set() };
// Categorias do planejamento com o detalhamento oculto: a escolha fica guardada neste aparelho e vale para todos os anos
const CATS_KEY = 'charao.fin.categorias-ocultas';
const hiddenCats = () => { try { return new Set(JSON.parse(localStorage.getItem(CATS_KEY) || '[]')); } catch { return new Set(); } };
const saveCats = s => { try { localStorage.setItem(CATS_KEY, JSON.stringify([...s])); } catch { /* sem armazenamento: vale só nesta tela */ } };

export async function view({ state, query, setQuery, render }) {
  if (!state.meta.can.finance) throw new Error('Acesso restrito: solicite ao administrador a liberação do Financeiro (Usuários → Editar).');
  const [d, wk, sug, mc] = await Promise.all([api('/finance/year', { query: { ano: query.get('ano') || '' } }), api('/finance/week').catch(() => null), api('/finance/task-suggestions').catch(() => []), api('/finance/maiscontrole').catch(() => null)]);
  const wItems = wk?.items || [];
  const al = wk?.alerts || { accounts: [], categories: [] };
  // Criar tarefa? As parcelas não criam tarefa sozinhas: aqui a pessoa decide
  const sugCard = !sug.length ? '' : html`<section class="card section fs-card">
      <div class="card-head"><h2>${icon('plus')}Criar a lista do mês?</h2><span class="sub">${sug.length} lista(s) do mês anterior, atual e próximo sem tarefa</span></div>
      <div class="card-body"><p class="muted" style="margin:0">As despesas não viram mais uma tarefa cada. Cada responsável tem <b>uma tarefa por mês</b> (“Contas do mês”), do dia 1º ao último dia, com um check por despesa: <b>vai ter</b> / <b>não vai ter</b> / <b>pago</b>. A tarefa avança com os checks e só conclui com todos resolvidos. Tarefas antigas ainda abertas dessas despesas são convertidas em checks.</p></div>
      <ul class="fs-list">${sug.map((g, k) => html`<li data-fs="${k}"><span><b>${g.title}</b><small>${g.count} despesa(s) · ${g.open} a resolver · previsto ${money(g.expected)} · de ${fmtDate(g.start)} a ${fmtDate(g.due)}${g.legacy_open ? ` · ${g.legacy_open} tarefa(s) antiga(s) aberta(s) viram checks` : ''}</small></span>
        <span class="fs-acts"><button type="button" class="btn btn-primary btn-sm" data-fs-yes="${k}">${icon('plus')}Sim, criar</button><button type="button" class="btn btn-ghost btn-sm" data-fs-no="${k}">Não</button></span></li>`)}</ul>
    </section>`;
  // Tela principal sem a avaliação semanal das contas (Paguei / Justificar): fica só o aviso do Mais Controle, quando houver
  const weekCard = !wk ? '' : html`${al.accounts.length || al.categories.length || al.reviews || al.issues || al.client_issues ? html`<a class="fw-alert" href="#/financeiro/mais-controle">${icon('alert')}<span><b>Mais Controle:</b>
        ${[al.client_issues ? `${al.client_issues} despesa(s) do centro de custo Empresa paga(s) por conta de cliente: decida o ajuste no Mais Controle` : '',
          ...al.accounts.map(a => `custo de ${money(a.total)} na conta ${a.label} (não classificada: ${a.categories.map(c => c.label).join(', ')})`),
          al.categories.length ? `${al.categories.length} categoria(s) sem tarefa (${money(al.categories.reduce((s, c) => s + c.total, 0))}): cadastre para trazer` : '',
          al.reviews ? `${al.reviews} despesa(s) para conferir a categoria` : '',
          al.issues ? `${al.issues} lançamento(s) para ajustar no Mais Controle (cliente ou conta fora do centro de custo Empresa)` : ''].filter(Boolean).join(' · ')}</span></a>` : ''}`;
  const T = d.totals;
  const curIdx = d.months.indexOf(d.current);
  // Saldo do mês (previsto − real): estourou (real acima do previsto) ou positivo (abaixo); mês atual só marca se já estourou
  const isPast = i => d.months[i] < d.current;
  const bal = (planned, real, i) => {
    if (!isPast(i) && i !== curIdx) return null;
    if (!real && !planned) return null;
    const v = Math.round((planned || 0) - (real || 0));
    if (v < 0) return { cls: 'is-over', v, label: 'estourou' };
    if (i === curIdx) return { cls: 'is-open', v, label: 'mês em andamento' };
    return { cls: 'is-under', v, label: v ? 'positivo' : 'no previsto' };
  };
  const sgn = v => (v > 0 ? '+' : v < 0 ? '−' : '') + short(Math.abs(v));
  const qm = query.get('m');
  let mobMonth = qm !== null && qm !== '' && Number(qm) >= 0 && Number(qm) <= 11 ? Number(qm) : curIdx >= 0 ? curIdx : 0;
  const rowsById = new Map(d.groups.flatMap(g => g.rows).map(r => [r.id, r]));
  const realToDate = d.month_totals.filter(m => m.ym <= d.current).reduce((s, m) => s + m.real, 0);
  const execPct = T.planned_to_date ? Math.round((realToDate / T.planned_to_date) * 100) : 0;

  const off = hiddenCats();
  const catTog = g => html`<button type="button" class="fy-tog fy-cat" data-cat="${g.category}" aria-expanded="${String(!off.has(g.category))}" title="Mostrar ou ocultar as tarefas desta categoria"><i>▸</i>${g.category}</button>`;
  const allOff = () => d.groups.every(g => off.has(g.category));
  const allTog = () => html`<button type="button" class="btn btn-ghost btn-sm" data-cat-all>${allOff() ? 'Mostrar detalhamento' : 'Ocultar detalhamento'}</button>`;
  const yearNav = () => html`<div class="fy-year"><button type="button" class="icon-btn" data-y="${Number(d.year) - 1}" aria-label="Ano anterior" title="Ano anterior">‹</button>
      <select data-y-sel aria-label="Ano do planejamento">${d.years.map(y => html`<option value="${y}" ${y === d.year ? 'selected' : ''}>${y}</option>`)}</select>
      <button type="button" class="icon-btn" data-y="${Number(d.year) + 1}" aria-label="Próximo ano" title="Próximo ano">›</button></div>`;

  // Busca e situações (no celular a contagem é do mês aberto; no computador, do ano)
  const chipsHtml = k => { const cells = d.groups.flatMap(g => g.rows).flatMap(r => (k === null ? r.cells : [r.cells[k]])).filter(Boolean);
    const list = CHIPS.map(([key, label]) => [key, label, cells.filter(c => (key === 'mudou' ? !!c.changed : c.status === key)).length]).filter(x => x[2] || x[0] === FLT.st);
    return html`<button type="button" class="chip" data-st="" aria-pressed="${String(!FLT.st)}">Todas</button>${list.map(([key, label, n]) => html`<button type="button" class="chip fy-ch-${key}" data-st="${key}" aria-pressed="${String(FLT.st === key)}">${label} <span class="n">${n}</span></button>`)}`; };
  const bar = k => html`<div class="fy-bar"><input type="search" data-q placeholder="Buscar tarefa ou categoria" aria-label="Buscar tarefa ou categoria" value="${FLT.q}"><div class="fy-chips" role="group" aria-label="Filtrar por situação">${chipsHtml(k)}</div></div>`;
  const chg = d.changes?.list || [];
  const chgCard = !chg.length ? '' : html`<details class="card section fy-chgs"><summary>${icon('reschedule')}<span><b>${chg.length === 1 ? '1 valor de mês já fechado mudou' : `${chg.length} valores de meses já fechados mudaram`} no Mais Controle</b><small>Atualização de ${dayOf(d.changes.at)}. O realizado já foi corrigido; na próxima atualização o destaque sai e o valor fica definitivo.</small></span></summary>
      <ul>${chg.map(c => html`<li><button type="button" data-goto="${c.ym}"><span><b>${c.title}</b><small>${ymLabel(c.ym)}</small></span><span>${chgText(c)}</span></button></li>`)}</ul></details>`;

  const mobileMonth = k => {
    const m = d.month_totals[k];
    return html`<div class="fy-mnav"><button type="button" class="icon-btn" data-mm="-1" aria-label="Mês anterior">‹</button>
        <b>${MESES[k]} ${d.year}</b><button type="button" class="icon-btn" data-mm="1" aria-label="Próximo mês">›</button></div>
      <div class="fy-mtot"><span>Previsto <b>${money(m.planned)}</b></span><span>Real <b>${money(m.real)}</b></span><span>${m.paid} de ${m.count} resolvida(s)</span>
        ${(() => { const b = bal(m.planned, m.real, k); return b ? html`<span class="fy-mbal ${b.cls}">${b.label === 'mês em andamento' ? 'Em andamento · falta do previsto' : b.cls === 'is-over' ? 'Estourou' : 'Positivo'} <b>${b.cls === 'is-over' ? money(-b.v) : money(b.v)}</b></span>` : ''; })()}</div>
      ${bar(k)}
      <div class="fy-mall">${allTog()}</div>
      ${d.groups.map(g => {
        const rows = g.rows.filter(r => r.cells[k]);
        if (!rows.length) return '';
        return html`<div class="fy-mgrp ${off.has(g.category) ? 'is-fold' : ''}" data-grp="${g.category}"><h3>${catTog(g)}<span>${money(g.months[k].real)} de ${money(g.months[k].planned)}</span></h3>${rows.map(r => { const c = r.cells[k];
          return html`<button type="button" class="fy-mrow is-${c.status} ${c.changed ? 'is-changed' : ''}" data-o="${r.id}" data-i="${k}">
            <span class="fy-mrow-t"><b>${r.title}</b><small>vence ${fmtDate(c.due_date)} · ${r.frequency_label}</small></span>
            <span class="fy-mrow-v"><small>previsto ${money(c.planned)}</small>${c.status === 'pago' ? html`<b class="ok">✓ ${money(c.real)}</b>` : html`<em class="fy-st">${ST[c.status]}</em>`}${c.changed ? html`<span class="fy-chg">era ${c.changed.before ? money(c.changed.before) : 'R$ 0'}</span>` : ''}</span></button>`; })}</div>`;
      })}
      ${(d.clients || []).some(c => c.months[k]) ? html`<div class="fy-mgrp fy-mcli"><h3>Gastos dos clientes por obra</h3>${d.clients.filter(c => c.months[k]).map(c => html`<div class="fy-mrow fy-click" data-cl="" data-cc="${c.cost_center}" data-m="${k}" role="button" tabindex="0">
          <span class="fy-mrow-t"><b>${c.cost_center}</b>${c.accounts.filter(a => a.months[k]).map(a => html`<small>${a.client} · ${money(a.months[k])}</small>`)}</span>
          <span class="fy-mrow-v"><b>${money(c.months[k])}</b></span></div>`)}</div>` : ''}`;
  };

  // Charão: contas atrasadas no ano (ou tudo em dia)
  const lateCells = d.groups.flatMap(g => g.rows.flatMap(r => r.cells.map((c, i) => c?.status === 'atrasada' ? { r, c, i } : null).filter(Boolean)));
  const mood = T.late ? { tone: 'insatisfacao', text: `${T.late} ${T.late === 1 ? 'conta atrasada' : 'contas atrasadas'} no ano (${money(T.late_amount)} previsto).`, total: lateCells.length,
    points: lateCells.slice(0, 30).map(({ r, c, i }) => ({ label: `${r.title} · ${MESES[i]}`, sub: `previsto ${money(c.planned)} · vence ${fmtDate(c.due_date)}`, sel: `[data-o="${r.id}"][data-i="${i}"]` })) }
    : { tone: 'parabens', text: 'Nenhuma conta atrasada no ano!' };
  return {
    mood,
    title: 'Financeiro',
    html: html`${pageHead({ eyebrow: 'Acesso restrito · Gestão da Empresa', title: 'Financeiro',
        sub: 'Planejamento anual: previsto de cada tarefa mês a mês e o real lançado. Clique na célula para lançar o real ou ajustar o previsto.',
        actions: html`<a class="btn btn-ghost" href="#/financeiro/mes">${icon('calendar')}Visão do mês</a>
          <a class="btn btn-ghost" href="#/financeiro/analise">${icon('reports')}Análise</a>
          <a class="btn btn-ghost" href="#/financeiro/obrigacoes">${icon('settings')}Tarefas cadastradas</a>
          <a class="btn btn-ghost" href="#/financeiro/importar">${icon('file')}Importar planilha</a>
          <a class="btn btn-ghost" href="#/financeiro/mais-controle">${icon('reschedule')}Mais Controle</a>
          <a class="btn btn-accent" href="#/financeiro/obrigacoes/nova">${icon('plus')}Nova tarefa financeira</a>` })}
      ${dataUntil(mc)}
      <div class="fy-top">
        ${yearNav()}
        <div class="ct-tiles fy-tiles">
          <div class="ct-tile"><span>Previsto no ano</span><b>${money(T.planned)}</b><small>${d.groups.reduce((s, g) => s + g.rows.length, 0)} tarefa(s)</small></div>
          <div class="ct-tile"><span>Real lançado</span><b>${money(T.real)}</b><small>${T.planned ? Math.round((T.real / T.planned) * 100) : 0}% do previsto do ano</small></div>
          <div class="ct-tile"><span>Previsto até ${MES[Math.max(0, curIdx)] || 'hoje'}</span><b>${money(T.planned_to_date)}</b><small>real ${money(realToDate)} · ${execPct}%</small></div>
          <div class="ct-tile ${T.late ? 'is-late' : ''}"><span>Atrasadas</span><b>${T.late}</b><small>${money(T.late_amount)} previsto</small></div>
        </div>
      </div>
      ${d.groups.length ? html`
      ${sugCard}
      ${weekCard}
      ${chgCard}
      <section class="card fy-card">
        <div class="card-head"><h2>${icon('calendar')}Planejamento anual</h2><span class="sub">previsto × real, mês a mês</span><div class="fy-ctl">${yearNav()}${allTog()}</div></div>
        ${bar(null)}
        <details class="fy-leg"><summary>${d.closed_through ? `Fechado até ${ymLabel(d.closed_through)}: o que não tem pagamento no Mais Controle fica como “não ocorreu”` : 'O que significam as cores'} · <u>ver cores</u></summary><div class="fy-legend"><span><i class="fy-k is-pago"></i>Pago (real)</span><span><i class="fy-k is-atrasada"></i>Atrasada</span><span><i class="fy-k is-pendente"></i>A pagar</span><span><i class="fy-k is-aguardando"></i>Paguei (aguardando Mais Controle)</span><span><i class="fy-k is-nao_ocorreu"></i>Não ocorreu (sem pagamento no mês)</span><span><i class="fy-k is-projetado"></i>Previsto (projetado)</span><span><i class="fy-k is-custom"></i>Previsto ajustado no mês</span><span><i class="fy-k is-changed"></i>Mudou na última atualização</span><span><i class="fy-k is-over"></i>Estourou (real acima do previsto)</span><span><i class="fy-k is-under"></i>Positivo (real abaixo do previsto)</span></div></details>
        <div class="fy-wrap"><table class="fy">
          <thead><tr><th class="fy-name">Tarefa</th>${MES.map((m, i) => html`<th class="${i === curIdx ? 'is-cur' : ''}">${m}</th>`)}<th class="fy-tot">Ano</th></tr></thead>
          ${d.groups.map(g => html`<tbody class="${off.has(g.category) ? 'is-fold' : ''}" data-grp="${g.category}">
            <tr class="fy-grp"><th class="fy-name">${catTog(g)}<small>${g.rows.length}</small></th>${g.months.map((m, i) => { const b = bal(m.planned, m.real, i);
              return html`<td class="${i === curIdx ? 'is-cur' : ''} ${b?.cls === 'is-over' ? 'is-over' : ''}" title="${b?.cls === 'is-over' ? `estourou ${short(-b.v)}` : ''}"><span>${m.planned ? short(m.planned) : ''}</span>${m.real ? html`<span class="ok">${b?.cls === 'is-over' ? '▲' : '✓'} ${short(m.real)}</span>` : ''}</td>`; })}
              <td class="fy-tot"><span>${short(g.planned)}</span>${g.real ? html`<span class="ok">✓ ${short(g.real)}</span>` : ''}</td></tr>
            ${g.rows.map(r => html`<tr class="${r.active ? '' : 'is-inactive'}"><th class="fy-name"><a href="#/financeiro/obrigacoes/${r.id}/editar" title="Editar a tarefa">${r.title}</a><small>${r.frequency_label} · dia ${r.due_day}${r.variable ? ' · variável' : ''}</small></th>
              ${r.cells.map((c, i) => cellHtml(r, c, i, i === curIdx))}
              <td class="fy-tot"><span>${short(r.planned)}</span>${r.real ? html`<span class="ok">✓ ${short(r.real)}</span>` : ''}</td></tr>`)}
          </tbody>`)}
          <tbody class="fy-none" hidden><tr><td colspan="14">Nenhuma tarefa com este filtro.</td></tr></tbody>
          <tfoot>
            <tr><th class="fy-name">Previsto</th>${d.month_totals.map((m, i) => html`<td class="${i === curIdx ? 'is-cur' : ''}">${m.planned ? short(m.planned) : '—'}</td>`)}<td class="fy-tot">${short(T.planned)}</td></tr>
            <tr class="fy-real"><th class="fy-name">Real</th>${d.month_totals.map((m, i) => html`<td class="${i === curIdx ? 'is-cur' : ''}">${m.real ? short(m.real) : '—'}</td>`)}<td class="fy-tot">${short(T.real)}</td></tr>
            <tr class="fy-bal"><th class="fy-name">Saldo<small>previsto − real</small></th>${d.month_totals.map((m, i) => { const b = bal(m.planned, m.real, i);
              return html`<td class="${i === curIdx ? 'is-cur' : ''} ${b?.cls || ''}" title="${b ? b.label : ''}">${b ? html`<b>${sgn(b.v)}</b><small>${b.label}</small>` : '—'}</td>`; })}
              ${(() => { const past = d.month_totals.filter((m, i) => isPast(i)); if (!past.length) return html`<td class="fy-tot">—</td>`;
                const v = Math.round(past.reduce((s, m) => s + m.planned - m.real, 0));
                const last = MES[d.month_totals.reduce((m, x, i) => (isPast(i) ? i : m), 0)];
                return html`<td class="fy-tot ${v < 0 ? 'is-over' : 'is-under'}" title="soma dos meses fechados"><b>${sgn(v)}</b><small>até ${last}</small></td>`; })()}</tr>
          </tfoot>
        </table></div>
      </section>
      <section class="card fy-mob" data-fy-mob>${mobileMonth(mobMonth)}</section>
      ${d.projects?.length ? html`<section class="card section fy-proj">
        <div class="card-head"><h2>${icon('projects')}Custos de Projetos pagos pela Empresa</h2><span class="sub">Mais Controle · contas da empresa · centros de custo diferentes de Empresa · ${money(d.projects.reduce((s, p) => s + p.total, 0))}</span></div>
        <div class="fy-wrap"><table class="fy fy-projt fy-fold ${FOLD.pj ? 'is-open' : ''}" data-fold="pj"><thead><tr><th class="fy-name">Centro de custo</th>${MES.map((m, i) => html`<th class="${i === curIdx ? 'is-cur' : ''}">${m}</th>`)}<th class="fy-tot">Ano</th></tr></thead>
          <tbody>${d.projects.map(p => html`<tr><th class="fy-name">${p.cost_center}<small>${p.count} pagamento(s)</small></th>${p.months.map((v, i) => v ? html`<td class="${i === curIdx ? 'is-cur' : ''} fy-click" data-pj="${p.cost_center}" data-m="${i}" title="Ver os lançamentos"><span class="fy-dash">${short(v)}</span></td>` : html`<td class="${i === curIdx ? 'is-cur' : ''}"><span class="fy-dash">—</span></td>`)}<td class="fy-tot">${short(p.total)}</td></tr>`)}</tbody>
          <tfoot><tr><th class="fy-name"><button type="button" class="fy-tog" data-tog="pj" aria-expanded="${FOLD.pj}"><i>▸</i>Total</button><small>${d.projects.length} centro(s) de custo · <span class="fy-tog-l">${FOLD.pj ? 'ocultar' : 'ver'}</span> detalhamento</small></th>${MES.map((m, i) => { const v = d.projects.reduce((s, p) => s + (p.months[i] || 0), 0); return html`<td class="${i === curIdx ? 'is-cur' : ''}">${v ? short(v) : '—'}</td>`; })}<td class="fy-tot">${short(d.projects.reduce((s, p) => s + p.total, 0))}</td></tr></tfoot></table></div>
      </section>` : ''}
      ${d.clients?.length ? html`<section class="card section fy-proj fy-cli">
        <div class="card-head"><h2>${icon('wallet')}Gastos dos clientes por obra</h2><span class="sub">Mais Controle · contas de cliente · ${money(d.clients.reduce((s, c) => s + c.total, 0))}</span></div>
        <div class="fy-wrap"><table class="fy fy-projt fy-fold ${FOLD.cl ? 'is-open' : ''}" data-fold="cl"><thead><tr><th class="fy-name">Obra / conta</th>${MES.map((m, i) => html`<th class="${i === curIdx ? 'is-cur' : ''}">${m}</th>`)}<th class="fy-tot">Ano</th></tr></thead>
          ${d.clients.map(c => html`<tbody class="${FOLD.obras.has(c.cost_center) ? 'is-open' : ''}"><tr class="fy-cli-h"><th class="fy-name"><button type="button" class="fy-tog" data-tog-obra="${c.cost_center}" aria-expanded="${FOLD.obras.has(c.cost_center)}"><i>▸</i>${c.cost_center}</button><small>${c.accounts.length} conta(s)</small></th>${c.months.map((v, i) => v ? html`<td class="${i === curIdx ? 'is-cur' : ''} fy-click" data-cl="" data-cc="${c.cost_center}" data-m="${i}" title="Ver os lançamentos">${short(v)}</td>` : html`<td class="${i === curIdx ? 'is-cur' : ''}">—</td>`)}<td class="fy-tot">${short(c.total)}</td></tr>
            ${c.accounts.map(a => html`<tr class="fy-acc"><th class="fy-name fy-sub">${a.client}</th>${a.months.map((v, i) => v ? html`<td class="${i === curIdx ? 'is-cur' : ''} fy-click" data-cl="${a.key}" data-cln="${a.client}" data-cc="${c.cost_center}" data-m="${i}" title="Ver os lançamentos"><span class="fy-dash">${short(v)}</span></td>` : html`<td class="${i === curIdx ? 'is-cur' : ''}"><span class="fy-dash">—</span></td>`)}<td class="fy-tot">${short(a.total)}</td></tr>`)}</tbody>`)}
          <tfoot><tr><th class="fy-name"><button type="button" class="fy-tog" data-tog="cl" aria-expanded="${FOLD.cl}"><i>▸</i>Total</button><small>${d.clients.length} obra(s) · <span class="fy-tog-l">${FOLD.cl ? 'ocultar' : 'ver'}</span> detalhamento</small></th>${MES.map((m, i) => { const v = d.clients.reduce((s, c) => s + (c.months[i] || 0), 0); return html`<td class="${i === curIdx ? 'is-cur' : ''}">${v ? short(v) : '—'}</td>`; })}<td class="fy-tot">${short(d.clients.reduce((s, c) => s + c.total, 0))}</td></tr></tfoot></table></div>
      </section>` : ''}`
      : html`<section class="card"><div class="card-body muted">Nenhuma tarefa financeira em ${d.year}. Comece em “Nova tarefa financeira” ou “Importar planilha”.</div></section>`}`,
    mount(root) {
      const goYear = (y, m = mobMonth) => { setQuery({ ano: y, m: String(m) }); render(); };
      root.querySelectorAll('[data-y]').forEach(b => b.addEventListener('click', () => goYear(b.dataset.y)));
      root.querySelectorAll('[data-y-sel]').forEach(s => s.addEventListener('change', () => goYear(s.value)));
      // Ocultar / mostrar as tarefas da categoria (os totais dela continuam na linha)
      const onCat = e => {
        const one = e.target.closest('[data-cat]'), every = e.target.closest('[data-cat-all]');
        if (!one && !every) return;
        if (every) { const show = allOff(); d.groups.forEach(g => (show ? off.delete(g.category) : off.add(g.category))); }
        else if (!off.delete(one.dataset.cat)) off.add(one.dataset.cat);
        saveCats(off);
        root.querySelectorAll('[data-grp]').forEach(g => g.classList.toggle('is-fold', off.has(g.dataset.grp)));
        root.querySelectorAll('[data-cat]').forEach(b => b.setAttribute('aria-expanded', String(!off.has(b.dataset.cat))));
        root.querySelectorAll('[data-cat-all]').forEach(b => { b.textContent = allOff() ? 'Mostrar detalhamento' : 'Ocultar detalhamento'; });
      };
      root.querySelectorAll('.fy-card, [data-fy-mob]').forEach(el => el.addEventListener('click', onCat));
      const mob = root.querySelector('[data-fy-mob]');
      // Aplica busca e situação sem recarregar: some a tarefa sem resultado, apaga a célula que não é da situação
      const applyFlt = () => {
        const on = !!(FLT.st || FLT.q);
        const card = root.querySelector('.fy-card');
        for (const box of [card, mob]) {
          if (!box) continue;
          box.classList.toggle('is-filtered', on);
          let any = false;
          box.querySelectorAll('[data-grp]').forEach(g => {
            let n = 0;
            const rows = box === mob ? [...g.querySelectorAll('.fy-mrow')].map(el => [el, [el]]) : [...g.querySelectorAll('tr:not(.fy-grp)')].map(el => [el, [...el.querySelectorAll('[data-o]')]]);
            for (const [el, btns] of rows) {
              let ok = 0;
              for (const b of btns) { const r = rowsById.get(Number(b.dataset.o)), h = hits(r, r?.cells[Number(b.dataset.i)]); if (h) ok++; if (box === card) b.classList.toggle('is-dim', on && !h); }
              el.hidden = on && !ok; if (ok) n++;
            }
            g.hidden = on && !n; if (n) any = true;
          });
          const none = box.querySelector('.fy-none'); if (none) none.hidden = !on || any;
          box.querySelectorAll('[data-st]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.st === FLT.st)));
        }
      };
      const setBar = () => { root.querySelectorAll('.fy-card .fy-chips').forEach(x => { x.innerHTML = chipsHtml(null).toString(); }); const m = mob?.querySelector('.fy-chips'); if (m) m.innerHTML = chipsHtml(mobMonth).toString(); };
      root.querySelectorAll('.fy-card, [data-fy-mob]').forEach(el => {
        el.addEventListener('input', e => { if (!e.target.matches('[data-q]')) return; FLT.q = e.target.value; root.querySelectorAll('[data-q]').forEach(i => { if (i !== e.target) i.value = FLT.q; }); applyFlt(); });
        el.addEventListener('click', e => { const b = e.target.closest('[data-st]'); if (!b) return; FLT.st = FLT.st === b.dataset.st ? '' : b.dataset.st; setBar(); applyFlt(); });
      });
      root.querySelectorAll('[data-goto]').forEach(b => b.addEventListener('click', () => {
        const [y, m] = b.dataset.goto.split('-'); FLT.st = 'mudou'; FLT.q = '';
        goYear(y, Number(m) - 1);
      }));
      applyFlt();
      mob?.addEventListener('click', e => {
        const b = e.target.closest('[data-mm]');
        if (!b) return;
        const next = mobMonth + Number(b.dataset.mm);
        if (next < 0 || next > 11) return goYear(Number(d.year) + (next < 0 ? -1 : 1), next < 0 ? 11 : 0); // passa para o ano vizinho
        mobMonth = next;
        mob.innerHTML = mobileMonth(mobMonth).toString();
        applyFlt();
        setQuery({ ano: d.year, m: String(mobMonth) });
      });
      // Célula (grade ou lista do celular): previsto do mês e lançamento do real.
      // Liga nos quadros desta renderização (o #view é reaproveitado: ligar nele acumulava um clique por recarga
      // e abria várias janelas empilhadas)
      const onCell = async e => {
        const b = e.target.closest('[data-o][data-i]');
        if (!b) return;
        const r = rowsById.get(Number(b.dataset.o));
        const i = Number(b.dataset.i);
        const c = r?.cells[i];
        if (!c) return;
        const reload = () => { setQuery({ ano: d.year, m: String(mobMonth) }); render(); };
        if (done(c) && c.source === 'maiscontrole') {
          const pays = await api('/finance/maiscontrole/payments', { query: { tarefa: r.id, mes: c.ym } }).catch(() => []);
          const p = sheet({
            title: `${r.title} · ${ymLabel(c.ym)}`, submitLabel: 'Fechar',
            body: html`<p style="margin:0 0 6px"><b class="ok">✓ Pago ${money(c.real)}</b> · Mais Controle · previsto ${money(c.planned)}</p>
              <p class="muted" style="margin:0 0 8px">Pagamentos do Mais Controle que formam o realizado do mês. Se algum não deve entrar, use “Não trazer”: o realizado é recalculado na hora.</p>
              ${chgList(c)}
              <ul class="mc-pays">${pays.map(x => html`<li class="${x.excluded || x.standby ? 'is-off' : ''}"><span><b>${x.supplier || '(sem fornecedor)'}</b><small>${fmtDate(x.paid_date)}${x.description ? ` · ${x.description}` : ''}</small>
                  ${x.fixed_from ? html`<small class="mc-note">corrigida no sistema (no Mais Controle: ${x.fixed_from})</small>` : ''}${x.standby ? html`<small class="mc-note">em stand by: fora do realizado até ser corrigida no Mais Controle (veja em Mais Controle › Conferir categorias)</small>` : ''}
                  ${requestSlot(x)}</span>
                <span class="mc-pv"><b>${money(x.amount)}</b>${x.excluded ? html`<small>não entra</small>` : html`<span class="mc-pacts">
                  <button type="button" class="btn btn-ghost btn-sm" data-ex="pagamento" data-key="${x.key}">Não trazer</button>
                  ${x.supplier ? html`<button type="button" class="btn btn-ghost btn-sm" data-ex="fornecedor" data-label="${x.supplier}">Não trazer o fornecedor</button>` : ''}</span>`}</span></li>`)}</ul>`,
          });
          bindRequests([...document.querySelectorAll('.sheet')].at(-1), pays);
          document.querySelectorAll('.sheet [data-ex]').forEach(b => b.addEventListener('click', async () => {
            const forn = b.dataset.ex === 'fornecedor';
            if (!(await confirmSheet(forn ? 'Não trazer o fornecedor' : 'Não trazer este pagamento', forn ? `Nenhum pagamento de “${b.dataset.label}” vai entrar nas tarefas financeiras. Dá para voltar em Mais Controle › Custos que não entram.` : 'Este pagamento deixa de entrar no realizado. Dá para voltar em Mais Controle › Custos que não entram.', 'Não trazer', true))) return;
            try {
              await api('/finance/maiscontrole/exclusions', { method: 'POST', body: forn ? { kind: 'fornecedor', label: b.dataset.label } : { kind: 'pagamento', key: b.dataset.key } });
              document.querySelector('.sheet [data-close]')?.click();
              toast('Feito: o realizado foi recalculado.'); reload();
            } catch (ex) { toast(ex.message, 'error'); }
          }));
          await p;
          return;
        }
        if (done(c) && !c.auto) {
          const ok = await sheet({
            title: `${r.title} · ${ymLabel(c.ym)}`, submitLabel: c.status === 'nao_ocorreu' ? 'Desfazer (voltar a pendente)' : 'Desfazer pagamento', danger: true,
            body: html`${c.status === 'nao_ocorreu' ? html`<p style="margin:0 0 6px"><b>Não ocorreu neste mês</b> (real lançado R$ 0,00)</p>` : html`<p style="margin:0 0 6px"><b class="ok">✓ Pago ${money(c.real)}</b> em ${fmtDate(c.paid_date)}</p>`}
              <p class="muted" style="margin:0">Previsto ${money(c.planned)}${c.real !== c.planned ? ` · diferença ${money(c.real - c.planned)}` : ''}${c.files ? ` · ${c.files} comprovante(s) na tarefa` : ''}.</p>
              ${chgList(c)}
              <p class="hint" style="margin:10px 0 0">Para corrigir o valor real, desfaça o pagamento e lance de novo.</p>`,
            onSubmit: () => api(`/finance/items/${c.item_id}/unpay`, { method: 'POST' }),
          });
          if (ok) { toast('Pagamento desfeito.'); reload(); }
          return;
        }
        const p = sheet({
          title: `${r.title} · ${ymLabel(c.ym)}`, submitLabel: 'Salvar',
          body: html`<p class="muted" style="margin:0 0 10px">${r.category} · vence ${fmtDate(c.due_date)} · ${ST[c.status]}${c.estimated ? ' · valor estimado' : ''}</p>
            ${c.auto ? html`<p class="hint" style="margin:0 0 10px">A atualização do Mais Controle já passou deste mês e não trouxe pagamento. Se ele aparecer numa próxima atualização, o valor entra sozinho. Se foi pago por fora, lance o valor real aqui.</p>` : ''}
            ${chgList(c)}
            <div class="fy-quick">${c.planned ? html`<button type="button" class="btn btn-ghost btn-sm" data-real="${numIn(c.planned)}">${icon('check')}Paguei o previsto (${money(c.planned)})</button>` : ''}${c.auto ? '' : html`<button type="button" class="btn btn-ghost btn-sm" data-real="0">Não ocorreu</button>`}</div>
            <div class="form-row"><div class="field"><label for="fy-p">Previsto (R$)</label><input type="text" id="fy-p" name="planned" inputmode="decimal" value="${numIn(c.planned)}">
              <span class="hint">Só deste mês${c.custom ? ' (já ajustado)' : ''}. Valor da tarefa: ${money(r.amount)}.</span></div>
              <div class="field"><label for="fy-r">Valor real pago (R$)</label><input type="text" id="fy-r" name="real" inputmode="decimal" placeholder="em branco = ainda não pago">
                <span class="hint">Preencha quando pagar. <b>0</b> = não ocorreu neste mês (não fica atrasada).</span></div></div>
            <div class="form-row"><div class="field"><label for="fy-d">Data do pagamento</label><input type="date" id="fy-d" name="paid_date" max="${today()}" value="${c.due_date < today() ? c.due_date : today()}"></div>
              <div class="field"><label for="fy-f">Comprovante (opcional)</label><input type="file" id="fy-f" accept="image/*,application/pdf,.pdf" multiple class="fin-file"></div></div>`,
          onSubmit: async (f, form) => {
            const planned = parseNum(f.planned), real = parseNum(f.real);
            if (Number.isNaN(planned) || Number.isNaN(real)) throw new Error('Valor inválido.');
            if (planned !== '' && Math.abs(planned - c.planned) > 0.004) await api('/finance/plan', { method: 'PUT', body: { obligation_id: r.id, ref_month: c.ym, amount: planned } });
            if (real === '') return { saved: 'plan' };
            if (c.auto && real === 0) return { saved: 'plan' };
            if (c.auto && c.resolved) await api(`/finance/items/${c.item_id}/unpay`, { method: 'POST' });
            const item = c.item_id || (await api(`/finance/obligations/${r.id}/months/${c.ym}`, { method: 'POST' })).id;
            const files = await readAttachments(form.querySelector('input[type=file]')?.files || []);
            await api(`/finance/items/${item}/pay`, { method: 'POST', body: { paid_date: f.paid_date, paid_amount: real, files: files.map(x => ({ data: x.data, name: x.name })) } });
            return { saved: real === 0 ? 'none' : 'paid' };
          },
        });
        // Atalhos: preenchem o valor real e salvam com a data que está no campo
        const dlg = [...document.querySelectorAll('.sheet')].at(-1);
        dlg.querySelectorAll('[data-real]').forEach(x => x.addEventListener('click', () => { dlg.querySelector('#fy-r').value = x.dataset.real; dlg.querySelector('form').requestSubmit(); }));
        const res = await p;
        if (res) { toast(res.saved === 'paid' ? 'Real lançado.' : res.saved === 'none' ? 'Marcado como não ocorrido no mês.' : 'Previsto atualizado.'); reload(); }
      };
      // Criar a lista do mês? (Sim/Não por lista; sem padrão)
      const answer = async (k, create, btn) => {
        if (btn) btn.disabled = true;
        const g = sug[k];
        try {
          const r = await api('/finance/task-suggestions', { method: 'POST', body: { groups: [{ ref_month: g.ref_month, assignee_id: g.assignee_id }], create } });
          toast(create ? `Tarefa "${g.title}" criada${r.converted ? ` · ${r.converted} tarefa(s) antiga(s) convertida(s) em checks` : ''}.` : 'Esta lista fica sem tarefa (não pergunta de novo).');
          render();
        } catch (ex) { toast(ex.message, 'error'); if (btn) btn.disabled = false; }
      };
      root.querySelectorAll('[data-fs-yes]').forEach(b => b.addEventListener('click', () => answer(Number(b.dataset.fsYes), true, b)));
      root.querySelectorAll('[data-fs-no]').forEach(b => b.addEventListener('click', () => answer(Number(b.dataset.fsNo), false, b)));
      root.querySelectorAll('.fy-card, [data-fy-mob]').forEach(el => el.addEventListener('click', onCell));
      // Custos de Projetos pagos pela Empresa / Gastos dos clientes por obra: lançamentos do mês
      const onCost = async e => {
        const t = e.target.closest('[data-pj][data-m], [data-cc][data-m]');
        if (!t) return;
        const ym = d.months[Number(t.dataset.m)];
        const cli = 'cl' in t.dataset;
        const query = cli ? { tipo: 'cliente', cc: t.dataset.cc, mes: ym, ...(t.dataset.cl ? { conta: t.dataset.cl } : {}) } : { tipo: 'projeto', cc: t.dataset.pj, mes: ym };
        let pays;
        try { pays = await api('/finance/maiscontrole/cost-payments', { query }); } catch (ex) { toast(ex.message, 'error'); return; }
        const tot = pays.reduce((s, x) => s + x.amount, 0);
        const title = cli ? `${t.dataset.cc}${t.dataset.cl ? ` · ${t.dataset.cln}` : ''}` : t.dataset.pj;
        const p = sheet({
          title: `${title} · ${ymLabel(ym)}`, submitLabel: 'Fechar',
          body: html`<p style="margin:0 0 6px"><b>${pays.length} lançamento(s) · ${money(tot)}</b> · Mais Controle</p>
            <p class="muted" style="margin:0 0 8px">${cli ? (t.dataset.cl ? 'Gastos pagos por esta conta de cliente na obra.' : 'Gastos pagos pelas contas de cliente nesta obra.') : 'Custos pagos pelas contas da empresa neste centro de custo.'}</p>
            <ul class="mc-pays">${pays.map(x => html`<li><span><b>${x.supplier || '(sem fornecedor)'}</b><small>${fmtDate(x.paid_date)} · ${x.category || '(sem categoria)'}${x.description ? ` · ${x.description}` : ''}</small>
              ${!(cli && t.dataset.cl) ? html`<small>conta ${x.account || '(sem conta)'}</small>` : ''}${requestSlot(x)}</span>
              <span class="mc-pv"><b>${money(x.amount)}</b></span></li>`)}</ul>`,
        });
        bindRequests([...document.querySelectorAll('.sheet')].at(-1), pays);
        await p;
      };
      root.querySelectorAll('.fy-proj, [data-fy-mob]').forEach(el => el.addEventListener('click', onCost));
      root.querySelectorAll('[data-tog]').forEach(b => b.addEventListener('click', () => {
        const k = b.dataset.tog, t = b.closest('table');
        FOLD[k] = !FOLD[k]; t.classList.toggle('is-open', FOLD[k]); b.setAttribute('aria-expanded', FOLD[k]);
        t.querySelector('.fy-tog-l').textContent = FOLD[k] ? 'ocultar' : 'ver';
      }));
      root.querySelectorAll('[data-tog-obra]').forEach(b => b.addEventListener('click', () => {
        const k = b.dataset.togObra, open = !FOLD.obras.has(k);
        if (open) FOLD.obras.add(k); else FOLD.obras.delete(k);
        b.closest('tbody').classList.toggle('is-open', open); b.setAttribute('aria-expanded', open);
      }));
      const wReload = () => { setQuery({ ano: d.year, m: String(mobMonth) }); render(); };
      const wItem = id => wItems.find(i => i.id === Number(id));
      root.querySelectorAll('[data-w-mark]').forEach(b => b.addEventListener('click', async () => {
        const i = wItem(b.dataset.wMark);
        const res = await sheet({ title: `Paguei · ${i.title}`, submitLabel: 'Marcar como pago',
          body: html`<p class="muted" style="margin:0 0 10px">Vence ${fmtDate(i.conf_date)} · previsto ${money(i.amount_expected)}. Na próxima atualização o sistema confere no Mais Controle; se não achar o pagamento, avisa.</p>
            <div class="field"><label for="w-v">Valor pago (opcional)</label><input type="text" id="w-v" name="amount" inputmode="decimal" placeholder="em branco = o Mais Controle informa"></div>`,
          onSubmit: f => { const v = parseNum(f.amount); if (Number.isNaN(v)) throw new Error('Valor inválido.'); return api(`/finance/items/${i.id}/mark`, { method: 'POST', body: { amount: v === '' ? null : v } }); } });
        if (res) { toast('Marcado como pago: aguardando a confirmação do Mais Controle.'); wReload(); }
      }));
      root.querySelectorAll('[data-w-unmark]').forEach(b => b.addEventListener('click', async () => {
        try { await api(`/finance/items/${b.dataset.wUnmark}/unmark`, { method: 'POST' }); toast('Marcação desfeita.'); wReload(); } catch (ex) { toast(ex.message, 'error'); }
      }));
      root.querySelectorAll('[data-w-just]').forEach(b => b.addEventListener('click', async () => {
        const i = wItem(b.dataset.wJust);
        const res = await sheet({ title: `Justificar · ${i.title}`, submitLabel: 'Salvar justificativa',
          body: html`<p class="muted" style="margin:0 0 10px">Previsto ${money(i.amount_expected)} para ${fmtDate(i.due_date)}${i.state === 'nao_encontrado' ? ', marcado como pago, mas o pagamento não apareceu no Mais Controle' : ', sem pagamento'}. A despesa ainda vai ocorrer?</p>
            <div class="segmented fo-kind" role="radiogroup" aria-label="A despesa vai ocorrer?">
              <label><input type="radio" name="kind" value="vai_ocorrer" checked>Vai ocorrer<small>informe a nova data</small></label>
              <label><input type="radio" name="kind" value="nao_ocorre">Não vai ocorrer<small>fica “não ocorreu” (real 0)</small></label></div>
            <div class="field" data-w-nd><label for="w-d">Nova data prevista</label><input type="date" id="w-d" name="new_date" min="${today()}" value="${today()}"></div>
            <div class="field"><label class="req" for="w-r">Motivo</label><textarea id="w-r" name="reason" rows="2" maxlength="500" required></textarea></div>`,
          onSubmit: f => { if (!String(f.reason || '').trim()) throw new Error('Informe o motivo.'); return api(`/finance/items/${i.id}/justify`, { method: 'POST', body: f }); } });
        if (res) { toast(res.status === 'paga' ? 'Registrado: não vai ocorrer.' : 'Justificado: nova data prevista.'); wReload(); }
      }));

    },
  };
}
