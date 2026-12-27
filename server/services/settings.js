// Configurações gerais do sistema (Gestor e Administrador). Hoje: justificativas de reagendamento (válidas para todos os projetos).
import { all, one, run, tx } from '../db.js';
import { badRequest, forbidden, intOrNull } from '../lib/http.js';
import { requireSettingsManager } from '../lib/permissions.js';
import { audit } from './audit.js';

export function listReasons({ includeInactive = false } = {}) {
  return all(`SELECT r.id, r.name, r.active, r.by_client, r.sort_order,
      (SELECT COUNT(*) FROM task_reschedules x WHERE x.reason_id = r.id) AS use_count
    FROM reschedule_reasons r ${includeInactive ? '' : 'WHERE r.active = 1'} ORDER BY r.sort_order, r.id`);
}

export function activeReason(id) {
  const r = one('SELECT * FROM reschedule_reasons WHERE id = ? AND active = 1', intOrNull(id));
  if (!r) throw badRequest('Selecione uma justificativa válida para o reagendamento.');
  return r;
}

// Sincroniza a lista editada em Configurações: cria, renomeia, ordena, ativa/inativa e remove (somente nunca usadas).
export function saveReasons(ctx, input, ip) {
  requireSettingsManager(ctx.user);
  if (!Array.isArray(input)) throw badRequest('Lista de justificativas inválida.');
  const current = listReasons({ includeInactive: true });
  const byId = new Map(current.map(r => [r.id, r]));
  const items = input.slice(0, 200).map((x, i) => ({
    id: intOrNull(x?.id),
    name: String(x?.name ?? '').replace(/\s+/g, ' ').trim(),
    active: x?.active === false || x?.active === 0 ? 0 : 1,
    // Causada pelo cliente: sem o campo, mantém como está
    by_client: x?.by_client === undefined ? byId.get(intOrNull(x?.id))?.by_client || 0 : x.by_client ? 1 : 0,
    order: i + 1,
  }));
  const seen = new Set();
  for (const x of items) {
    if (!x.name) throw badRequest('Informe o texto de todas as justificativas.');
    if (x.name.length > 120) throw badRequest(`Justificativa "${x.name.slice(0, 30)}…" excede 120 caracteres.`);
    const k = x.name.toLowerCase();
    if (seen.has(k)) throw badRequest(`Justificativa repetida: ${x.name}.`);
    seen.add(k);
    if (x.id && !byId.has(x.id)) throw badRequest('Justificativa inválida.');
  }
  if (!items.some(x => x.active)) throw badRequest('Mantenha pelo menos uma justificativa ativa.');
  const keep = new Set(items.filter(x => x.id).map(x => x.id));
  const removed = current.filter(r => !keep.has(r.id));
  for (const r of removed) {
    if (r.use_count) throw badRequest(`"${r.name}" já foi usada em ${r.use_count} reagendamento(s). Inative-a em vez de excluir.`);
  }
  const log = { criadas: [], renomeadas: [], inativadas: [], reativadas: [], do_cliente: [], nao_do_cliente: [], excluidas: removed.map(r => r.name) };
  tx(() => {
    for (const r of removed) run('DELETE FROM reschedule_reasons WHERE id = ?', r.id);
    // Nomes temporários evitam conflito do índice único ao trocar textos entre itens
    for (const x of items.filter(x => x.id)) run('UPDATE reschedule_reasons SET name = ? WHERE id = ?', `~tmp~${x.id}`, x.id);
    for (const x of items) {
      if (x.id) {
        const old = byId.get(x.id);
        if (old.name !== x.name) log.renomeadas.push(`${old.name} → ${x.name}`);
        if (old.active && !x.active) log.inativadas.push(x.name);
        if (!old.active && x.active) log.reativadas.push(x.name);
        if (old.by_client !== x.by_client) (x.by_client ? log.do_cliente : log.nao_do_cliente).push(x.name);
        run(`UPDATE reschedule_reasons SET name = ?, active = ?, by_client = ?, sort_order = ?, updated_at = datetime('now') WHERE id = ?`, x.name, x.active, x.by_client, x.order, x.id);
      } else {
        run('INSERT INTO reschedule_reasons (name, active, by_client, sort_order) VALUES (?, ?, ?, ?)', x.name, x.active, x.by_client, x.order);
        log.criadas.push(x.name);
        if (x.by_client) log.do_cliente.push(x.name);
      }
    }
    audit(ctx.user.id, 'settings', null, 'Justificativas de reagendamento atualizadas', log, ip);
  });
  return listReasons({ includeInactive: true });
}

// ---------- Tipos de projeto (Orçamento, Consultoria, Obra, Reforma…) e tipos de contrato ----------
// Mesma rotina para as duas listas: cria, renomeia, ordena, ativa/inativa e exclui (somente sem uso)
const TYPE_LISTS = {
  project: { table: 'project_types', usage: 'SELECT COUNT(*) FROM projects p WHERE p.type_id = t.id', label: 'Tipo de projeto', plural: 'Tipos de projeto', unit: 'projeto(s)' },
  contract: { table: 'contract_types', usage: 'SELECT COUNT(*) FROM contracts c WHERE c.type_id = t.id', label: 'Tipo de contrato', plural: 'Tipos de contrato', unit: 'contrato(s)' },
  // Vendas e Prospecção
  source: { table: 'sales_sources', usage: 'SELECT COUNT(*) FROM sales_opportunities o WHERE o.source_id = t.id', label: 'Origem', plural: 'Origens das oportunidades', unit: 'oportunidade(s)' },
  loss: { table: 'sales_loss_reasons', usage: 'SELECT COUNT(*) FROM sales_opportunities o WHERE o.lost_reason_id = t.id', label: 'Motivo de perda', plural: 'Motivos de perda', unit: 'oportunidade(s)' },
  profile: { table: 'sales_profiles', usage: 'SELECT COUNT(*) FROM sales_opportunities o WHERE o.profile_id = t.id', label: 'Avaliação do cliente', plural: 'Avaliações do cliente', unit: 'oportunidade(s)' },
};
function listTypes(kind, { includeInactive = false } = {}) {
  const L = TYPE_LISTS[kind];
  return all(`SELECT t.id, t.name, t.active, t.sort_order, (${L.usage}) AS use_count
    FROM ${L.table} t ${includeInactive ? '' : 'WHERE t.active = 1'} ORDER BY t.sort_order, t.id`);
}
// Tipo escolhido: precisa existir e estar ativo (o tipo atual continua válido mesmo inativo)
function validTypeId(kind, v, current = null) {
  const id = intOrNull(v);
  if (!id) return null;
  const t = one(`SELECT id, active FROM ${TYPE_LISTS[kind].table} WHERE id = ?`, id);
  if (!t || (!t.active && id !== current)) throw badRequest(`${TYPE_LISTS[kind].label} inválido.`);
  return id;
}
function saveTypes(kind, ctx, input, ip) {
  const L = TYPE_LISTS[kind];
  requireSettingsManager(ctx.user);
  if (!Array.isArray(input)) throw badRequest('Lista de tipos inválida.');
  const current = listTypes(kind, { includeInactive: true });
  const byId = new Map(current.map(t => [t.id, t]));
  const items = input.slice(0, 50).map((x, i) => ({
    id: intOrNull(x?.id),
    name: String(x?.name ?? '').replace(/\s+/g, ' ').trim(),
    active: x?.active === false || x?.active === 0 ? 0 : 1,
    order: i + 1,
  }));
  const seen = new Set();
  for (const x of items) {
    if (!x.name) throw badRequest('Informe o nome de todos os tipos.');
    if (x.name.length > 60) throw badRequest(`Tipo "${x.name.slice(0, 30)}…" excede 60 caracteres.`);
    const k = x.name.toLocaleLowerCase('pt-BR');
    if (seen.has(k)) throw badRequest(`Tipo repetido: ${x.name}.`);
    seen.add(k);
    if (x.id && !byId.has(x.id)) throw badRequest('Tipo inválido.');
  }
  const keep = new Set(items.filter(x => x.id).map(x => x.id));
  const removed = current.filter(t => !keep.has(t.id));
  for (const t of removed) {
    if (t.use_count) throw badRequest(`"${t.name}" está em ${t.use_count} ${L.unit}. Troque o tipo nesses ${L.unit.replace('(s)', 's')} ou inative-o em vez de excluir.`);
  }
  const log = { criados: [], renomeados: [], inativados: [], reativados: [], excluidos: removed.map(t => t.name) };
  tx(() => {
    for (const t of removed) run(`DELETE FROM ${L.table} WHERE id = ?`, t.id);
    for (const x of items.filter(x => x.id)) run(`UPDATE ${L.table} SET name = ? WHERE id = ?`, `~tmp~${x.id}`, x.id);
    for (const x of items) {
      if (x.id) {
        const old = byId.get(x.id);
        if (old.name !== x.name) log.renomeados.push(`${old.name} → ${x.name}`);
        if (old.active && !x.active) log.inativados.push(x.name);
        if (!old.active && x.active) log.reativados.push(x.name);
        run(`UPDATE ${L.table} SET name = ?, active = ?, sort_order = ?, updated_at = datetime('now') WHERE id = ?`, x.name, x.active, x.order, x.id);
      } else {
        run(`INSERT INTO ${L.table} (name, active, sort_order) VALUES (?, ?, ?)`, x.name, x.active, x.order);
        log.criados.push(x.name);
      }
    }
    audit(ctx.user.id, 'settings', null, `${L.plural} atualizados`, log, ip);
  });
  return listTypes(kind, { includeInactive: true });
}
export const listProjectTypes = opts => listTypes('project', opts);
export const validProjectTypeId = (v, current = null) => validTypeId('project', v, current);
export const saveProjectTypes = (ctx, input, ip) => saveTypes('project', ctx, input, ip);
export const listContractTypes = opts => listTypes('contract', opts);
export const validContractTypeId = (v, current = null) => validTypeId('contract', v, current);
export const saveContractTypes = (ctx, input, ip) => saveTypes('contract', ctx, input, ip);
// Listas de Vendas (origem, motivo de perda, avaliação do cliente)
export const SALES_LISTS = ['source', 'loss', 'profile'];
export const listSalesList = (kind, opts) => listTypes(kind, opts);
export const validSalesListId = (kind, v, current = null) => validTypeId(kind, v, current);
export const saveSalesList = (kind, ctx, input, ip) => saveTypes(kind, ctx, input, ip);
// Inclusão rápida (na própria oportunidade): reaproveita um item com o mesmo nome, reativando-o se estiver inativo
export function addSalesListItem(kind, ctx, name, ip) {
  const L = TYPE_LISTS[kind];
  const n = String(name ?? '').replace(/s+/g, ' ').trim();
  if (!n) throw badRequest('Informe o nome.');
  if (n.length > 60) throw badRequest('O nome deve ter até 60 caracteres.');
  const ex = one(`SELECT id, active FROM ${L.table} WHERE name = ? COLLATE NOCASE`, n);
  if (ex) { if (!ex.active) run(`UPDATE ${L.table} SET active = 1, updated_at = datetime('now') WHERE id = ?`, ex.id); return ex.id; }
  const order = (one(`SELECT MAX(sort_order) AS n FROM ${L.table}`)?.n || 0) + 1;
  const id = Number(run(`INSERT INTO ${L.table} (name, sort_order) VALUES (?, ?)`, n, order).lastInsertRowid);
  audit(ctx.user.id, 'settings', null, `${L.label} incluído(a)`, { nome: n }, ip);
  return id;
}

// ---------- Configurações gerais (chave/valor) ----------
const GENERAL = {
  chronic_reschedule_threshold: { def: 3, min: 2, max: 10, label: 'Limite de tarefa crônica' },
  // Situação dos projetos (Projetos → Resumo)
  health_gap_critical: { def: 20, min: 2, max: 90, label: 'Crítico: pontos abaixo do esperado' },
  health_gap_attention: { def: 10, min: 1, max: 89, label: 'Atenção: pontos abaixo do esperado' },
  health_slip_critical: { def: 15, min: 1, max: 365, label: 'Crítico: dias do fim previsto depois do prazo' },
  health_late_pct: { def: 15, min: 1, max: 99, label: 'Atenção: percentual de tarefas atrasadas' },
  health_idle_days: { def: 10, min: 1, max: 180, label: 'Atenção: dias sem atualização' },
  // Metas dos indicadores (Visão da empresa): meta e limite crítico; entre os dois é Atenção. Só o administrador altera.
  goal_ontime_meta: { def: 90, min: 1, max: 100, label: 'Meta: cumprimento do prazo (%)', admin: true },
  goal_ontime_crit: { def: 70, min: 0, max: 99, label: 'Crítico: cumprimento do prazo (%)', admin: true },
  goal_late_meta: { def: 10, min: 0, max: 99, label: 'Meta: tarefas que atrasaram (%)', admin: true },
  goal_late_crit: { def: 30, min: 1, max: 100, label: 'Crítico: tarefas que atrasaram (%)', admin: true },
  goal_record_meta: { def: 95, min: 1, max: 100, label: 'Meta: registro em dia (%)', admin: true },
  goal_record_crit: { def: 80, min: 0, max: 99, label: 'Crítico: registro em dia (%)', admin: true },
  goal_deliveries_meta: { def: 8, min: 1, max: 300, label: 'Meta: entregas por mês (por pessoa)', admin: true },
  goal_deliveries_crit: { def: 3, min: 0, max: 299, label: 'Crítico: entregas por mês (por pessoa)', admin: true },
  goal_progress_meta: { def: 100, min: 1, max: 150, label: 'Meta: avanço da obra × esperado (%)', admin: true },
  goal_progress_crit: { def: 75, min: 0, max: 149, label: 'Crítico: avanço da obra × esperado (%)', admin: true },
  goal_client_meta: { def: 10, min: 0, max: 99, label: 'Meta: desvio pelo cliente (%)', admin: true },
  goal_client_crit: { def: 25, min: 1, max: 100, label: 'Crítico: desvio pelo cliente (%)', admin: true },
  // Metas usadas só no gráfico Evolução (Corrida dos indicadores)
  goal_real_meta: { def: 80, min: 1, max: 100, label: 'Meta: pontualidade real (%)', admin: true },
  goal_real_crit: { def: 60, min: 0, max: 99, label: 'Crítico: pontualidade real (%)', admin: true },
  goal_resched_meta: { def: 15, min: 0, max: 99, label: 'Meta: repactuação (%)', admin: true },
  goal_resched_crit: { def: 30, min: 1, max: 100, label: 'Crítico: repactuação (%)', admin: true },
  goal_lateopen_meta: { def: 2, min: 0, max: 99, label: 'Meta: atrasadas em aberto (por pessoa)', admin: true },
  goal_lateopen_crit: { def: 5, min: 1, max: 100, label: 'Crítico: atrasadas em aberto (por pessoa)', admin: true },
  goal_early_meta: { def: 2, min: 1, max: 100, label: 'Meta: antecipadas por mês (por pessoa)', admin: true },
  goal_early_crit: { def: 1, min: 0, max: 99, label: 'Crítico: antecipadas por mês (por pessoa)', admin: true },
  goal_filling_meta: { def: 1, min: 0, max: 99, label: 'Meta: atrasos de preenchimento por mês (por pessoa)', admin: true },
  goal_filling_crit: { def: 3, min: 1, max: 100, label: 'Crítico: atrasos de preenchimento por mês (por pessoa)', admin: true },
  // Resumo semanal do Charão: dia em que abre sozinho (1 = segunda ... 7 = domingo)
  weekly_day: { def: 1, min: 1, max: 7, label: 'Resumo semanal: dia em que abre', admin: true, fmt: v => WEEKDAY_NAMES[v] },
};
// Dias da semana do resumo do Charão (1 = segunda)
const WEEKDAY_NAMES = [null, 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado', 'domingo'];
// Sentido de cada meta: 'min' = quanto maior melhor (crítico abaixo da meta); 'max' = quanto menor melhor (crítico acima)
export const GOAL_DIRS = { ontime: 'min', late: 'max', record: 'min', deliveries: 'min', progress: 'min', client: 'max', real: 'min', resched: 'max', lateopen: 'max', early: 'min', filling: 'max' };

// Metas no gráfico Evolução, pela chave do indicador do gráfico. per: 'month' = contagem acumulada (a meta é por mês, por pessoa)
const EVO_GOALS = { on_time: ['ontime'], real: ['real'], resched: ['resched'], done: ['deliveries', 'month'], late: ['lateopen'], early: ['early', 'month'], filling: ['filling', 'month'] };
export const evolutionGoals = () => Object.fromEntries(Object.entries(EVO_GOALS).map(([k, [g, per]]) => [k, { v: getSetting(`goal_${g}_meta`), crit: getSetting(`goal_${g}_crit`), dir: GOAL_DIRS[g], per: per || null }]));

export function getSetting(key) {
  const r = one('SELECT value FROM app_settings WHERE key = ?', key);
  const n = Number(r?.value);
  return Number.isFinite(n) ? n : GENERAL[key].def;
}

export function getGeneral() {
  return Object.fromEntries(Object.keys(GENERAL).map(k => [k, getSetting(k)]));
}

export function saveGeneral(ctx, body, ip) {
  requireSettingsManager(ctx.user);
  const changes = {};
  const gapOf = k => Number(body?.[k] ?? getSetting(k));
  if (gapOf('health_gap_attention') >= gapOf('health_gap_critical')) throw badRequest('O limite de Atenção precisa ser menor que o de Crítico.');
  // Metas: só o administrador; o limite crítico fica do lado "pior" da meta
  if (Object.keys(body || {}).some(k => GENERAL[k]?.admin) && ctx.user.role !== 'admin') throw forbidden('weekly_day' in body ? 'Só o administrador altera o dia do resumo semanal.' : 'Só o administrador altera as metas dos indicadores.');
  for (const [g, dir] of Object.entries(GOAL_DIRS)) {
    const meta = gapOf(`goal_${g}_meta`), crit = gapOf(`goal_${g}_crit`);
    if (dir === 'min' ? crit >= meta : crit <= meta) throw badRequest(`${GENERAL[`goal_${g}_meta`].label.replace('Meta: ', '')}: o limite crítico precisa ficar ${dir === 'min' ? 'abaixo' : 'acima'} da meta.`);
  }
  for (const [k, spec] of Object.entries(GENERAL)) {
    if (!(k in (body || {}))) continue;
    const v = Number(body[k]);
    if (!Number.isInteger(v) || v < spec.min || v > spec.max) throw badRequest(`${spec.label}: informe um número entre ${spec.min} e ${spec.max}.`);
    const old = getSetting(k);
    if (old !== v) {
      run(`INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, datetime('now'))
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`, k, String(v));
      changes[spec.label] = spec.fmt ? `${spec.fmt(old)} → ${spec.fmt(v)}` : `${old} → ${v}`;
    }
  }
  if (Object.keys(changes).length) audit(ctx.user.id, 'settings', null, 'Configurações gerais alteradas', changes, ip);
  return getGeneral();
}

// ---------- Modelos de listas (especialidades do check-list e classificações Grupo/Local/Etapa) ----------
const parseList = s => { try { const a = JSON.parse(s); return Array.isArray(a) ? a.filter(x => typeof x === 'string') : []; } catch { return []; } };

// table: tabela do modelo · usage: SQL que conta as obras que usam o modelo (ou null) · what: textos das mensagens
const TEMPLATE_KINDS = {
  specialty: { table: 'specialty_templates', usage: 'SELECT COUNT(*) FROM projects p WHERE p.specialty_template_id = t.id',
    item: 'especialidade', items: 'especialidades', maxLen: 60, audit: 'Modelos de especialidades atualizados' },
  stage: { table: 'stage_templates', usage: null,
    item: 'classificação', items: 'classificações', maxLen: 60, audit: 'Modelos de classificação (Grupo/Local/Etapa) atualizados' },
};

function listTemplates(kind) {
  const k = TEMPLATE_KINDS[kind];
  return all(`SELECT t.id, t.name, t.items, ${k.usage ? `(${k.usage})` : '0'} AS project_count
    FROM ${k.table} t ORDER BY t.sort_order, t.id`).map(t => ({ ...t, items: parseList(t.items) }));
}

// Sincroniza os modelos editados em Configurações (cria, renomeia, altera a lista, ordena e exclui os que nenhuma obra usa)
function saveTemplates(ctx, kind, input, ip) {
  requireSettingsManager(ctx.user);
  const k = TEMPLATE_KINDS[kind];
  if (!Array.isArray(input)) throw badRequest('Lista de modelos inválida.');
  if (input.length > 50) throw badRequest('No máximo 50 modelos.');
  const current = listTemplates(kind);
  const byId = new Map(current.map(t => [t.id, t]));
  const seen = new Set();
  const items = input.map((x, i) => {
    const name = String(x?.name ?? '').replace(/\s+/g, ' ').trim();
    if (!name) throw badRequest('Informe o nome de todos os modelos.');
    if (name.length > 80) throw badRequest(`Nome do modelo "${name.slice(0, 30)}…" excede 80 caracteres.`);
    if (seen.has(name.toLowerCase())) throw badRequest(`Modelo repetido: ${name}.`);
    seen.add(name.toLowerCase());
    const id = intOrNull(x?.id);
    if (id && !byId.has(id)) throw badRequest('Modelo inválido.');
    const names = [];
    for (const raw of Array.isArray(x?.items) ? x.items : []) {
      const n = String(raw ?? '').replace(/\s+/g, ' ').trim();
      if (!n) continue;
      if (n.length > k.maxLen) throw badRequest(`"${n.slice(0, 30)}…" excede ${k.maxLen} caracteres.`);
      if (!names.some(o => o.toLowerCase() === n.toLowerCase())) names.push(n);
    }
    if (!names.length) throw badRequest(`O modelo "${name}" precisa de ao menos uma ${k.item}.`);
    if (names.length > 60) throw badRequest(`O modelo "${name}" aceita no máximo 60 ${k.items}.`);
    return { id, name, items: names, order: i + 1 };
  });
  const keep = new Set(items.filter(x => x.id).map(x => x.id));
  const removed = current.filter(t => !keep.has(t.id));
  for (const t of removed) {
    if (t.project_count) throw badRequest(`O modelo "${t.name}" está em uso em ${t.project_count} obra(s). Troque o modelo nessas obras antes de excluir.`);
  }
  const log = { criados: [], alterados: [], excluidos: removed.map(t => t.name) };
  tx(() => {
    for (const t of removed) run(`DELETE FROM ${k.table} WHERE id = ?`, t.id);
    for (const x of items.filter(x => x.id)) run(`UPDATE ${k.table} SET name = ? WHERE id = ?`, `~tmp~${x.id}`, x.id);
    for (const x of items) {
      if (x.id) {
        const old = byId.get(x.id);
        if (old.name !== x.name || JSON.stringify(old.items) !== JSON.stringify(x.items)) log.alterados.push(x.name);
        run(`UPDATE ${k.table} SET name = ?, items = ?, sort_order = ?, updated_at = datetime('now') WHERE id = ?`, x.name, JSON.stringify(x.items), x.order, x.id);
      } else {
        run(`INSERT INTO ${k.table} (name, items, sort_order) VALUES (?, ?, ?)`, x.name, JSON.stringify(x.items), x.order);
        log.criados.push(x.name);
      }
    }
    audit(ctx.user.id, 'settings', null, k.audit, log, ip);
  });
  return listTemplates(kind);
}

// Especialidades do check-list: modelo escolhido em cada obra
export const listSpecialtyTemplates = () => listTemplates('specialty');
export const saveSpecialtyTemplates = (ctx, input, ip) => saveTemplates(ctx, 'specialty', input, ip);

// Classificações (Grupo/Local/Etapa): modelo aplicado (copiado) no cadastro do projeto
export const listStageTemplates = () => listTemplates('stage');
export const saveStageTemplates = (ctx, input, ip) => saveTemplates(ctx, 'stage', input, ip);

// Especialidades da obra (do modelo escolhido no projeto)
export function specialtiesOf(templateId) {
  if (!templateId) return [];
  const r = one('SELECT items FROM specialty_templates WHERE id = ?', templateId);
  return r ? parseList(r.items) : [];
}

export function validTemplateId(v) {
  const id = intOrNull(v);
  if (id && !one('SELECT id FROM specialty_templates WHERE id = ?', id)) throw badRequest('Modelo de especialidades inválido.');
  return id;
}
