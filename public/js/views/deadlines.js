// Bloco "Prazos e repactuação": indicadores de atraso e de constância das repactuações.
// Reutilizado no Dashboard, no painel do projeto e na tela do usuário.
import { html, icon, fmtPct } from '../core.js';
import { kpi, STATUS_COLOR } from './shared.js';

const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const n1 = v => String(v ?? 0).replace('.', ',');
const ORANGE = '#C9520F';
const RESCHED_SERIES = '#7A5BB8'; // validado contra o vermelho de atraso (inclusive daltonismo)

// Semáforo com faixas fixas (rótulo + símbolo, nunca só cor)
export function level(kind, s) {
  if (!s.with_due) return null;
  if (kind === 'late') return s.late_rate <= 15 ? 'bom' : s.late_rate <= 30 ? 'atencao' : 'critico';
  if (kind === 'corrective') return !s.reschedules || s.corrective_pct <= 30 ? 'bom' : s.corrective_pct <= 50 ? 'atencao' : 'critico';
  if (kind === 'chronic') { const p = (s.chronic / s.with_due) * 100; return !s.chronic ? 'bom' : p <= 5 ? 'atencao' : 'critico'; }
  return null;
}
const LEVEL = { bom: ['●', 'Bom'], atencao: ['▲', 'Atenção'], critico: ['■', 'Crítico'] };
export const signal = l => (l ? html`<span class="signal sig-${l}"><i aria-hidden="true">${LEVEL[l][0]}</i>${LEVEL[l][1]}</span>` : '');

// Link para as tarefas por trás de um número. link = { scope, id }; sem link, o número não é clicável.
const tasksHref = (link, ver, month = '') => (link ? `#/prazos/tarefas?scope=${link.scope}${link.id ? `&id=${link.id}` : ''}&ver=${ver}${month ? `&mes=${month}` : ''}` : null);

// selo numa linha própria abaixo do número (espaço reservado também sem selo, para os cards ficarem alinhados)
const sigRow = l => html`<span class="kpi-sig">${signal(l)}</span>`;
export function deadlineKpis(s, chronicMin = 3, link = null) {
  return html`<div class="kpis kpis-dl">
    ${kpi({ label: 'Ficaram atrasadas', value: html`${fmtPct(s.late_rate ?? 0)}${sigRow(level('late', s))}`, color: STATUS_COLOR.atrasada, href: tasksHref(link, 'atrasadas') || undefined,
      foot: `${s.ever_late} de ${s.with_due} tarefas com prazo, ao menos 1 vez` })}
    ${kpi({ label: 'Episódios de atraso', value: html`${s.late_episodes}${sigRow(null)}`, color: STATUS_COLOR.atrasada, foot: `média ${n1(s.late_episodes_avg)} por tarefa` })}
    ${kpi({ label: 'Taxa de repactuação', value: html`${fmtPct(s.reschedule_rate ?? 0)}${sigRow(null)}`, color: ORANGE,
      foot: `${s.rescheduled} tarefa(s) · ${s.reschedules} reagendamento(s)` })}
    ${kpi({ label: 'Repactuação corretiva', value: html`${fmtPct(s.corrective_pct ?? 0)}${sigRow(level('corrective', s))}`, color: ORANGE,
      foot: `${s.corrective} após vencer · ${s.preventive} antes` })}
    ${kpi({ label: 'Tarefas crônicas', value: html`${s.chronic}${sigRow(level('chronic', s))}`, color: '#707E8B',
      foot: `${chronicMin}+ reagendamentos · +${s.days_added} dia(s) acrescidos` })}
    ${kpi({ label: 'Pontualidade real × repactuada', value: html`${fmtPct(s.on_time_original_pct)}${sigRow(null)}`, color: STATUS_COLOR.concluida,
      foot: `contra o prazo original · ${fmtPct(s.on_time_pct)} contra o vigente` })}
    ${kpi({ label: 'Desvio pelo cliente', value: html`${s.client_days > 0 ? '+' : ''}${s.client_days || 0} ${Math.abs(s.client_days) === 1 ? 'dia' : 'dias'}${sigRow(null)}`, color: '#2F6FA8',
      href: s.client_tasks ? tasksHref(link, 'cliente') || undefined : undefined,
      foot: s.client_tasks ? `${s.client_tasks} tarefa(s) adiada(s) por ele · fora dos demais` : 'nenhuma tarefa adiada por ele' })}
  </div>`;
}

// Distribuição: quantas tarefas foram reagendadas 0, 1, 2, 3+ vezes
// Pizza da contribuição por usuário (janela ao passar o mouse). Uma pessoa só não pede pizza: fica o número.
const pieAttrs = (title, by, count) => (by?.length > 1
  ? html`data-pie="${JSON.stringify({ title, by })}"`
  : html`data-calc="${title}${by?.length ? `\n${by[0].name}: ${count}` : ''}"`);
const tasksLabel = n => `${n} ${n === 1 ? 'tarefa' : 'tarefas'}`;

export function distBar(s, link = null, distBy = null) {
  const d = s.reschedule_dist || { r0: 0, r1: 0, r2: 0, r3: 0 };
  const total = d.r0 + d.r1 + d.r2 + d.r3;
  if (!total) return '';
  const seg = [['r0', 'Nenhuma', '#D6DCE2'], ['r1', '1 vez', '#F3B48A'], ['r2', '2 vezes', '#E07A3A'], ['r3', '3+ vezes', '#A8430C']];
  return html`<div class="dl-dist">
    <div class="sub-label">Reagendamentos por tarefa</div>
    <div class="stackbar dl-stack">${seg.filter(([k]) => d[k]).map(([k, l, c]) => html`<span style="--c:${c};flex:${d[k] / total}" ${pieAttrs(`Reagendamentos: ${l} · ${tasksLabel(d[k])}`, distBy?.[k], d[k])}></span>`)}</div>
    <div class="dl-legend">${seg.map(([k, l, c]) => {
      const inner = html`<i style="background:${c}"></i>${l} <b>${d[k]}</b>`;
      return link && d[k] ? html`<a href="${tasksHref(link, k)}" ${pieAttrs(`Reagendamentos: ${l} · ${tasksLabel(d[k])}`, distBy?.[k], d[k])}>${inner}</a>` : html`<span>${inner}</span>`;
    })}</div>
  </div>`;
}

// Evolução mensal (mês do prazo original): % que atrasou e % repactuada
// goal: meta de "Ficaram atrasadas" ({ v: 10 }): linha laranja nas barras e o valor escrito na legenda
export function trendChart(trend, link = null, goal = null) {
  if (!trend?.some(m => m.total)) return html`<div class="muted" style="font-size:13px">Sem tarefas com prazo nos últimos meses.</div>`;
  const lab = m => `${MONTHS[Number(m.slice(5, 7)) - 1]}/${m.slice(2, 4)}`;
  // Barra com tarefas abre a lista delas; sem tarefas, não há o que abrir
  const VER = { atrasadas: 'Ficaram atrasadas', repactuadas: 'Repactuadas' };
  const bar = (m, ver, rate, count, c) => {
    const inner = html`<em>${m.total ? `${Math.round(rate || 0)}%` : ''}</em>`;
    const tip = count ? pieAttrs(`${VER[ver]} · ${lab(m.month)}: ${count} de ${tasksLabel(m.total)}`, m.by?.[ver], count)
      : m.total ? html`data-calc="${VER[ver]} · ${lab(m.month)}\nNenhuma de ${tasksLabel(m.total)}"` : '';
    return link && count
      ? html`<a class="dl-bar is-link" ${tip} href="${tasksHref(link, ver, m.month)}" style="height:${rate || 0}%;--c:${c}" aria-label="${ver === 'atrasadas' ? 'Ficaram atrasadas' : 'Repactuadas'} em ${lab(m.month)}: ${count} tarefa(s)">${inner}</a>`
      : html`<span class="dl-bar" ${tip} style="height:${rate || 0}%;--c:${c}">${inner}</span>`;
  };
  return html`<div class="dl-trend">
    <div class="sub-label">Evolução mensal (pelo mês do prazo original)</div>
    <div class="dl-legend"><span><i style="background:${STATUS_COLOR.atrasada}"></i>Ficaram atrasadas</span><span><i style="background:${RESCHED_SERIES}"></i>Repactuadas</span>${goal ? html`<span class="dl-goal-l"><i></i>Meta das atrasadas: até ${String(goal.v).replace('.', ',')}%</span>` : ''}</div>
    <div class="dl-months">${trend.map(m => html`<div class="dl-month">
      <div class="dl-bars">
        ${goal ? html`<i class="dl-goal" style="bottom:${goal.v}%" aria-hidden="true"></i>` : ''}
        ${bar(m, 'atrasadas', m.late_rate, m.ever_late, STATUS_COLOR.atrasada)}
        ${bar(m, 'repactuadas', m.reschedule_rate, m.rescheduled, RESCHED_SERIES)}
      </div>
      ${link && m.total ? html`<a class="dl-mlabel" ${pieAttrs(`Tarefas com prazo · ${lab(m.month)}: ${m.total}`, m.by?.todas, m.total)} href="${tasksHref(link, 'todas', m.month)}">${lab(m.month)}<small>${m.total}</small></a>` : html`<div class="dl-mlabel">${lab(m.month)}<small>${m.total}</small></div>`}</div>`)}</div>
    ${link ? html`<p class="hint dl-click">Passe o mouse para ver quanto cada usuário contribui e clique para ver as tarefas e o motivo de cada atraso. No celular: primeiro toque mostra a pizza, o segundo abre a lista.</p>` : ''}
  </div>`;
}

export const howToRead = chronicMin => html`<details class="dl-help"><summary>${icon('info')} Como ler estes indicadores</summary>
  <ul>
    <li><b>Ficaram atrasadas:</b> % das tarefas com prazo que passaram do prazo vigente ao menos uma vez — inclusive as que depois foram repactuadas ou entregues.</li>
    <li><b>Episódio de atraso:</b> cada repactuação feita com o prazo já vencido, a entrega após o prazo e o atraso atual contam 1.</li>
    <li><b>Preventiva × corretiva:</b> preventiva = prazo reagendado antes de vencer (planejamento); corretiva = reagendado depois de vencer (cobre um atraso).</li>
    <li><b>Crônica:</b> tarefa reagendada ${chronicMin} vezes ou mais (ajustável em Configurações).</li>
    <li><b>Pontualidade real × repactuada:</b> % das entregas feitas até o prazo original × até o prazo vigente. A diferença mostra quanto a repactuação “melhora” o indicador.</li>
    <li><b>Desvio pelo cliente:</b> dias que o cliente acrescentou aos prazos (justificativas marcadas como “Cliente” em Configurações). Não conta como atraso, repactuação nem crônica: o prazo original cobrado da pessoa anda junto, e só o que passar disso pesa para ela.</li>
    <li><b>Financeiro:</b> as tarefas do Financeiro só entram nestes indicadores se criadas depois de 03/11/2026. As anteriores continuam nas listas de tarefas e no Financeiro.</li>
    <li><b>Semáforo:</b> atraso ≤15% bom, ≤30% atenção; corretivas ≤30% bom, ≤50% atenção; crônicas: nenhuma = bom, até 5% = atenção.</li>
  </ul></details>`;

export function deadlineSection(s, trend, { chronicMin = 3, title = 'Prazos e repactuação', sub = '', extra = '', link = null, distBy = null } = {}) {
  return html`<section class="card section">
    <div class="card-head"><h2>${icon('reschedule')}${title}</h2><span class="sub">${sub}</span></div>
    <div class="card-body dl-body">
      ${deadlineKpis(s, chronicMin, link)}
      <div class="grid grid-2">${distBar(s, link, distBy) || html`<div></div>`}${trendChart(trend, link)}</div>
      ${extra}
      ${howToRead(chronicMin)}
    </div>
  </section>`;
}

// Tabela comparativa (por responsável ou por classificação)
export function deadlineTable(rows, labelHead) {
  if (!rows.length) return '';
  return html`<div class="table-wrap"><table class="data dl-table"><thead><tr><th>${labelHead}</th><th class="num">Com prazo</th>
    <th class="num">Ficaram atrasadas</th><th class="num">Repactuação</th><th class="num">Corretiva</th><th class="num">Crônicas</th><th class="num">Pont. real</th></tr></thead>
    <tbody>${rows.map(r => html`<tr style="cursor:${r.href ? 'pointer' : 'default'}" ${r.href ? html`data-href="${r.href}" tabindex="0"` : ''}>
      <td><b>${r.label}</b></td><td class="num">${r.s.with_due}</td>
      <td class="num">${fmtPct(r.s.late_rate ?? 0)} ${signal(level('late', r.s))}</td>
      <td class="num">${fmtPct(r.s.reschedule_rate ?? 0)}</td>
      <td class="num">${r.s.reschedules ? fmtPct(r.s.corrective_pct) : '—'}</td>
      <td class="num">${r.s.chronic}</td>
      <td class="num">${fmtPct(r.s.on_time_original_pct)}</td></tr>`)}</tbody></table></div>`;
}
