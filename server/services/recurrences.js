// Tarefas recorrentes: séries (molde + regra) e geração automática das ocorrências.
// Cada ocorrência é uma tarefa normal, criada `lead_days` dias antes do seu prazo.
import { all, one, run, tx } from '../db.js';
import { badRequest, forbidden, notFound, str, oneOf, date, intOrNull } from '../lib/http.js';
import { isAdmin, canAccessProject, canCreateTaskIn, userHasProjectAccess, isManagerRole } from '../lib/permissions.js';
import { today, addDays } from './metrics.js';
import { FREQS, END_TYPES, weekday, occurrenceDates, describeRule, hasPeriod } from './recurrence-rules.js';
import { addWorkingDays, nextWorkingDay } from './calendar.js';
import { insertTask, updateTask, setRecurrenceDates, validateAssignee, readCoAssignees, arrangeResponsibles, listVisible, listCancelled, PRIORITIES, PROOF_TYPES } from './tasks.js';
import { resolveStage } from './stages.js';
import { saveImageFromDataUrl, cleanFileName, isPdf } from './files.js';
import { taskHistory, audit } from './audit.js';

const nowIso = () => new Date().toISOString();
const BASE = `SELECT r.*, p.code AS project_code, p.name AS project_name, p.status AS project_status,
    a.name AS assignee_name, c.name AS creator_name, e.name AS ended_by_name, s.name AS stage_name,
    (SELECT COUNT(*) FROM tasks t WHERE t.recurrence_id = r.id) AS task_count,
    (SELECT COUNT(*) FROM tasks t WHERE t.recurrence_id = r.id AND t.status = 'concluida' AND t.cancelled_at IS NULL) AS done_count,
    (SELECT COUNT(*) FROM tasks t WHERE t.recurrence_id = r.id AND t.status = 'aberta' AND t.started_at IS NULL AND t.cancelled_at IS NULL) AS open_count
  FROM recurrences r JOIN projects p ON p.id = r.project_id
  LEFT JOIN users a ON a.id = r.assignee_id LEFT JOIN users c ON c.id = r.created_by
  LEFT JOIN users e ON e.id = r.ended_by LEFT JOIN project_stages s ON s.id = r.stage_id`;

// ---------- Regra ----------
export const ruleOf = r => ({
  freq: r.freq, interval: r.interval_n, weekdays: r.weekdays ? r.weekdays.split(',').map(Number) : [],
  month_day: r.month_day, year_month: r.year_month ?? null, period_days: r.period_days ?? null, period_day_type: r.period_day_type ?? null,
  workdays_only: !!r.workdays_only, start_date: r.start_date,
  end_type: r.end_type, end_date: r.end_date, end_count: r.end_count,
});
// Regra para gerar datas: conta só as ocorrências da regra atual (as criadas antes de uma troca de frequência ficam em seq_base)
const engineOf = r => ({ ...ruleOf(r), end_count: r.end_count === null ? null : r.end_count - r.seq_base });
const upcoming = (r, n) => { const done = r.generated_count - r.seq_base; return [...occurrenceDates(engineOf(r), { limit: done + n })].slice(done); };

function readRule(body, { creating, current } = {}) {
  const freq = oneOf(body.freq, FREQS, 'Frequência');
  const interval = Number(body.interval || 1);
  if (!Number.isInteger(interval) || interval < 1 || interval > 99) throw badRequest('Intervalo da repetição inválido (1 a 99).');
  const weekdays = freq === 'semanal'
    ? [...new Set((Array.isArray(body.weekdays) ? body.weekdays : String(body.weekdays || '').split(',')).filter(x => x !== '').map(Number))]
    : [];
  if (weekdays.some(d => !Number.isInteger(d) || d < 0 || d > 6)) throw badRequest('Dias da semana inválidos.');
  const start = date(body.start_date ?? body.due_date, 'Prazo da 1ª ocorrência');
  if (!start) throw badRequest('Informe o prazo da 1ª ocorrência.');
  if (creating && start < today()) throw badRequest('A 1ª ocorrência deve ser hoje ou uma data futura.');
  const monthly = freq === 'mensal' || freq === 'anual';
  const monthDay = monthly ? Number(body.month_day || start.slice(8, 10)) : null;
  if (monthly && (!Number.isInteger(monthDay) || monthDay < 1 || monthDay > 31)) throw badRequest(freq === 'anual' ? 'Dia do prazo inválido.' : 'Dia do mês inválido.');
  const yearMonth = freq === 'anual' ? Number(body.year_month || start.slice(5, 7)) : null;
  if (freq === 'anual' && (!Number.isInteger(yearMonth) || yearMonth < 1 || yearMonth > 12)) throw badRequest('Mês do prazo inválido.');
  if (freq === 'anual' && monthDay > lastDay(yearMonth)) throw badRequest('Esse dia não existe no mês escolhido.');
  // Período (opcional, mensal e anual): a data da regra passa a ser o INÍCIO; o término sai de N dias úteis ou corridos
  const period = readPeriod(body, freq);
  const endType = oneOf(body.end_type, END_TYPES, 'Término da recorrência');
  const endDate = endType === 'data' ? date(body.end_date, 'Data de término') : null;
  if (endType === 'data' && (!endDate || endDate < start)) throw badRequest('A data de término deve ser igual ou posterior à 1ª ocorrência.');
  const endCount = endType === 'ocorrencias' ? Number(body.end_count) : null;
  if (endType === 'ocorrencias' && (!Number.isInteger(endCount) || endCount < 1 || endCount > 500)) throw badRequest('Número de ocorrências inválido (1 a 500).');
  if (current && endType === 'ocorrencias' && endCount < current.generated_count) throw badRequest(`Já foram criadas ${current.generated_count} ocorrência(s); o total não pode ser menor.`);
  if (current && endType === 'data' && current.last_generated_date && endDate < current.last_generated_date) throw badRequest(`Já existe ocorrência com prazo em ${current.last_generated_date.split('-').reverse().join('/')}; escolha uma data igual ou posterior.`);
  return { freq, interval, weekdays, month_day: monthDay, year_month: yearMonth, ...period, workdays_only: freq === 'diaria' && !!body.workdays_only, start_date: start, end_type: endType, end_date: endDate, end_count: endCount };
}
const lastDay = m => [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
const blank = v => v === undefined || v === null || v === '' || v === 0 || v === '0';
function readPeriod(body, freq) {
  const none = { period_days: null, period_day_type: null };
  if ((freq !== 'mensal' && freq !== 'anual') || blank(body.period_days)) return none;
  const days = Number(body.period_days);
  if (!Number.isInteger(days) || days < 1 || days > 366) throw badRequest('Quantidade de dias do período inválida (1 a 366).');
  return { period_days: days, period_day_type: oneOf(body.period_day_type, ['uteis', 'corridos'], 'Tipo de dias do período', 'uteis') };
}
// Período de uma ocorrência: início na data da regra (úteis: no próximo dia útil da obra/responsável) e término após N dias
export function periodOf(rule, start, projectId, userId = null) {
  if (!hasPeriod(rule)) return null;
  if (rule.period_day_type === 'corridos') return { start, due: addDays(start, rule.period_days - 1) };
  const s = nextWorkingDay(projectId || null, start, userId || null);
  return { start: s, due: addWorkingDays(projectId || null, s, rule.period_days - 1, userId || null) };
}

function readOptions(body) {
  const lead = Number(body.lead_days ?? 7);
  if (!Number.isInteger(lead) || lead < 0 || lead > 90) throw badRequest('Antecedência de criação inválida (0 a 90 dias).');
  const duration = Number(body.duration_days ?? 1);
  if (!Number.isInteger(duration) || duration < 1 || duration > 60) throw badRequest('Duração inválida (1 a 60 dias).');
  return { lead_days: lead, duration_days: duration };
}

// Demais responsáveis do molde (o principal fica em recurrences.assignee_id)
const coOfRec = r => all(`SELECT u.id, u.name FROM recurrence_assignees ra JOIN users u ON u.id = ra.user_id WHERE ra.recurrence_id = ? ORDER BY u.name`, r.id).filter(u => u.id !== r.assignee_id);
function saveCo(recId, ids) {
  run('DELETE FROM recurrence_assignees WHERE recurrence_id = ?', recId);
  for (const id of ids) run('INSERT INTO recurrence_assignees (recurrence_id, user_id) VALUES (?,?)', recId, id);
}

function readTemplate(body, projectId, currentCo = []) {
  return {
    title: str(body.title, { max: 160, required: true, label: 'Título' }),
    description: str(body.description, { max: 5000, required: true, label: 'Descrição' }),
    field_summary: str(body.field_summary, { max: 180, label: 'Resumo para campo' }),
    notes: str(body.notes, { max: 2000, label: 'Observações' }),
    priority: oneOf(body.priority, PRIORITIES, 'Prioridade', 'media'),
    proof_type: oneOf(body.proof_type, PROOF_TYPES, 'Tipo de comprovação', 'nenhuma'),
    ...arrangeResponsibles(validateAssignee(intOrNull(body.assignee_id), projectId), readCoAssignees(body.co_assignee_ids, projectId, currentCo)),
    stage_id: resolveStage(projectId, body.stage_id),
  };
}

// Prévia (formulário): descrição e próximas datas, sem gravar nada
export function previewRule(body) {
  const rule = readRule(body, { creating: false });
  const next = [...occurrenceDates(rule, { limit: 8 })];
  const total = rule.end_type === 'nunca' ? null : [...occurrenceDates(rule, { limit: 501 })].length;
  const pid = intOrNull(body.project_id), uid = intOrNull(body.assignee_id);
  return { description: describeRule(rule), next, total, periods: hasPeriod(rule) ? next.map(d => periodOf(rule, d, pid, uid)) : null };
}

// ---------- Permissões ----------
function canSee(ctx, r) {
  const { user } = ctx;
  if (isAdmin(user)) return true;
  if (r.created_by === user.id || r.assignee_id === user.id || coOfRec(r).some(u => u.id === user.id)) return true;
  return canAccessProject(user, r.project_id, ctx.projects) && user.access_scope !== 'proprias';
}
function canManage(ctx, r) {
  const { user } = ctx;
  if (isAdmin(user) || r.created_by === user.id) return true;
  return isManagerRole(user) && canAccessProject(user, r.project_id, ctx.projects) && user.access_scope !== 'proprias';
}
function load(ctx, id) {
  const r = one(`${BASE} WHERE r.id = ?`, id);
  if (!r || !canSee(ctx, r)) throw notFound('Recorrência não encontrada.');
  return r;
}

// ---------- Geração das ocorrências ----------
// Cria as ocorrências com prazo até hoje + antecedência. Idempotente: usa generated_count para não repetir datas.
export function generateFor(recId, ref = today()) {
  const r = one(`${BASE} WHERE r.id = ?`, recId);
  if (!r || !r.active) return [];
  const project = one('SELECT * FROM projects WHERE id = ?', r.project_id);
  if (['concluido', 'cancelado'].includes(project.status)) {
    endInternal(r, null, `Projeto ${project.status === 'concluido' ? 'concluído' : 'cancelado'}`);
    return [];
  }
  const rule = ruleOf(r);
  const horizon = addDays(ref, r.lead_days);
  // Com período, as datas da regra são os inícios: a ocorrência é criada N dias antes do início
  const done = r.generated_count - r.seq_base;
  const dates = [...occurrenceDates(engineOf(r), { until: horizon, limit: done + 200 })].slice(done);
  const files = all('SELECT stored_name, mime, caption, original_name FROM recurrence_files WHERE recurrence_id = ?', r.id);
  const created = [];
  tx(() => {
    let seq = r.generated_count;
    for (const due of dates) {
      seq++;
      // Responsável que perdeu acesso ao projeto: ocorrência criada sem responsável (fica registrado)
      const assigneeOk = !r.assignee_id || userHasProjectAccess(r.assignee_id, r.project_id);
      const resp = arrangeResponsibles(assigneeOk ? r.assignee_id : null, coOfRec(r).map(u => u.id).filter(uid => userHasProjectAccess(uid, r.project_id)));
      const data = {
        title: r.title, description: r.description, field_summary: r.field_summary, notes: r.notes,
        priority: r.priority, proof_type: r.proof_type, ...resp,
        ...(() => { const per = periodOf(rule, due, r.project_id, resp.assignee_id);
          return per ? { due_date: per.due, start_date: per.start } : { due_date: due, start_date: r.duration_days > 1 ? addDays(due, -(r.duration_days - 1)) : null }; })(),
      };
      // Classificação removida do projeto: ocorrência vai para "Geral"
      const stageOk = r.stage_id && one('SELECT id FROM project_stages WHERE id = ? AND project_id = ?', r.stage_id, r.project_id);
      const id = insertTask({ project, data, stageInput: stageOk ? r.stage_id : null, creatorId: r.created_by, copyFiles: files,
        recurrence: { id: r.id, seq, label: describeRule(rule) } });
      if (!assigneeOk) taskHistory(id, r.created_by, resp.assignee_id ? 'Responsável ajustado' : 'Sem responsável', 'O responsável definido na recorrência não tem mais acesso ao projeto.');
      created.push(id);
    }
    const last = dates.at(-1) || r.last_generated_date;
    run('UPDATE recurrences SET generated_count = ?, last_generated_date = ?, updated_at = ? WHERE id = ?', seq, last, nowIso(), r.id);
    // Fim natural: não há mais datas na regra
    const remaining = upcoming({ ...r, generated_count: seq }, 1).length > 0;
    if (!remaining) endInternal({ ...r, generated_count: seq }, null, 'Término da recorrência atingido');
  });
  return created;
}

export function generateAll(ref = today()) {
  let total = 0;
  for (const { id } of all('SELECT id FROM recurrences WHERE active = 1')) {
    try { total += generateFor(id, ref).length; } catch (e) { console.error(`[recorrência ${id}]`, e.message); }
  }
  return total;
}

function endInternal(r, userId, reason) {
  run('UPDATE recurrences SET active = 0, ended_at = ?, ended_by = ?, end_reason = ?, updated_at = ? WHERE id = ?',
    nowIso(), userId, reason, nowIso(), r.id);
}

// ---------- Operações ----------
export function createRecurrence(ctx, body, ip) {
  const projectId = intOrNull(body.project_id);
  const project = projectId && one('SELECT * FROM projects WHERE id = ?', projectId);
  if (!project) throw badRequest('Projeto é obrigatório.');
  if (!canCreateTaskIn(ctx, projectId)) throw forbidden('Você não tem acesso a este projeto.');
  if (['concluido', 'cancelado'].includes(project.status)) throw badRequest('Projeto encerrado não recebe novas tarefas.');
  const t = readTemplate(body, projectId);
  const rule = readRule(body, { creating: true });
  const opt = readOptions(body);
  const images = Array.isArray(body.images) ? body.images.slice(0, 10) : [];
  const id = tx(() => {
    const r = run(`INSERT INTO recurrences (project_id, title, description, field_summary, notes, assignee_id, stage_id, priority, proof_type,
        duration_days, freq, interval_n, weekdays, month_day, year_month, period_days, period_day_type, workdays_only, start_date, end_type, end_date, end_count, lead_days, created_by, created_at, updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      projectId, t.title, t.description, t.field_summary, t.notes, t.assignee_id, t.stage_id, t.priority, t.proof_type,
      opt.duration_days, rule.freq, rule.interval, rule.weekdays.join(',') || null, rule.month_day, rule.year_month, rule.period_days, rule.period_day_type, rule.workdays_only ? 1 : 0,
      rule.start_date, rule.end_type, rule.end_date, rule.end_count, opt.lead_days, ctx.user.id, nowIso(), nowIso());
    const rid = Number(r.lastInsertRowid);
    saveCo(rid, t.co_ids);
    for (const img of images) {
      const f = saveImageFromDataUrl(img.data);
      run('INSERT INTO recurrence_files (recurrence_id, stored_name, mime, size, caption, original_name, uploaded_by) VALUES (?,?,?,?,?,?,?)',
        rid, f.stored_name, f.mime, f.size, str(img.caption, { max: 200, label: 'Legenda' }), isPdf(f.mime) ? cleanFileName(img.name) || 'documento.pdf' : null, ctx.user.id);
    }
    audit(ctx.user.id, 'recurrence', rid, 'Recorrência criada', { projeto: project.code, titulo: t.title, regra: describeRule(rule) }, ip);
    return rid;
  });
  const generated = generateFor(id);
  return { id, generated: generated.length, first_task_id: generated[0] || null };
}

export function listRecurrences(ctx, { project } = {}) {
  const pid = intOrNull(project);
  return all(`${BASE} ${pid ? 'WHERE r.project_id = ?' : ''} ORDER BY r.active DESC, r.id DESC`, ...(pid ? [pid] : []))
    .filter(r => canSee(ctx, r))
    .map(r => decorate(ctx, r));
}

function decorate(ctx, r) {
  const rule = ruleOf(r);
  const next = r.active ? upcoming(r, 3) : [];
  const co = coOfRec(r);
  return { ...r, co_assignees: co, assignee_names: [r.assignee_name, ...co.map(u => u.name)].filter(Boolean).join(', ') || null, rule, rule_text: describeRule(rule), next_dates: next, has_period: hasPeriod(rule), can_manage: canManage(ctx, r) };
}

export function getRecurrence(ctx, id) {
  const r = load(ctx, id);
  const d = decorate(ctx, r);
  const rule = ruleOf(r);
  d.next_dates = r.active ? upcoming(r, 6) : [];
  d.next_periods = d.has_period ? d.next_dates.map(x => periodOf(rule, x, r.project_id, r.assignee_id)) : null;
  d.total_planned = r.end_type === 'nunca' ? null : r.seq_base + [...occurrenceDates(engineOf(r), { limit: 501 })].length;
  d.open_late = openTasks(id).filter(t => t.due_date && t.due_date < today()).length;
  d.change_from = changeFrom(r);
  d.can_reopen = d.can_manage && !r.active && !['concluido', 'cancelado'].includes(r.project_status);
  d.files = all('SELECT id, mime, caption, original_name FROM recurrence_files WHERE recurrence_id = ? ORDER BY id', id);
  d.tasks = [...listVisible(ctx, 'WHERE t.recurrence_id = ?', id), ...listCancelled(ctx, 'WHERE t.recurrence_id = ?', id)]
    .sort((a, b) => (a.recurrence_seq || 0) - (b.recurrence_seq || 0));
  return d;
}

// ---------- Edição ----------
// Tarefas já criadas e ainda não iniciadas (as únicas que uma edição pode ajustar, e só com o Sim de quem edita)
const openTasks = id => all(`SELECT id, start_date, due_date, recurrence_seq FROM tasks WHERE recurrence_id = ? AND status = 'aberta' AND started_at IS NULL AND cancelled_at IS NULL ORDER BY recurrence_seq`, id);
const isFuture = t => t.due_date && t.due_date >= today();
const later = (a, b) => (a > b ? a : b);
const fmt = d => d.split('-').reverse().join('/');
// O que define a frequência (término, antecedência e duração ficam de fora)
const ruleSig = r => JSON.stringify([r.freq, r.interval, r.freq === 'semanal' ? (r.weekdays.length ? [...r.weekdays] : [weekday(r.start_date)]).sort() : null,
  r.month_day, r.year_month, !!r.workdays_only, hasPeriod(r)]);
const firstDate = (rule, from) => {
  for (const d of occurrenceDates({ ...rule, end_type: 'nunca' }, { limit: 20000 })) if (d >= from) return d;
  return null;
};
// Próxima data que a regra atual criaria (ignora o término)
const nextDate = r => (r.last_generated_date ? firstDate(ruleOf(r), addDays(r.last_generated_date, 1)) : r.start_date) || today();
// Início da semana, do mês ou do ano da data: mudar só o dia não pula nem repete um ciclo
const cycleStart = (freq, d) => (freq === 'semanal' ? addDays(d, -((weekday(d) + 6) % 7)) : freq === 'mensal' ? `${d.slice(0, 8)}01` : freq === 'anual' ? `${d.slice(0, 4)}-01-01` : d);
// Sugestão de "vale a partir de" para uma nova frequência
function changeFrom(r) {
  const first = r.active ? openTasks(r.id).find(isFuture) : null;
  return later(today(), cycleStart(r.freq, first ? (hasPeriod(ruleOf(r)) && first.start_date) || first.due_date : nextDate(r)));
}

const CONTENT = ['title', 'description', 'field_summary', 'notes', 'priority', 'proof_type'];

/**
 * Edita a série. Sem apply_open, as tarefas já criadas não mudam. Com apply_open === true, as não iniciadas recebem só o que mudou;
 * a data só muda nas que ainda não venceram (atraso não é apagado). reopen === true reabre uma série encerrada, sem criar as datas passadas.
 */
export function updateRecurrence(ctx, id, body, ip) {
  const r = load(ctx, id);
  if (!canManage(ctx, r)) throw forbidden('Você não pode editar esta recorrência.');
  const reopening = !r.active;
  if (reopening && body.reopen !== true) throw badRequest('Recorrência encerrada não pode ser editada.');
  if (reopening && ['concluido', 'cancelado'].includes(r.project_status)) throw badRequest('O projeto está encerrado; não é possível reabrir a recorrência.');
  const curCo = coOfRec(r).map(u => u.id);
  const t = readTemplate({ ...r, co_assignee_ids: curCo, ...body }, r.project_id, curCo);
  const opt = readOptions({ lead_days: body.lead_days ?? r.lead_days, duration_days: body.duration_days ?? r.duration_days });
  const cur = ruleOf(r);
  const hadPeriod = hasPeriod(cur);
  // Período: só entra ou sai da regra quando o formulário diz o modo (pelo prazo ou início + dias)
  const period = body.period_mode === 'prazo' ? { period_days: null, period_day_type: null }
    : body.period_mode === 'inicio' || hadPeriod ? pick(body, ['period_days', 'period_day_type']) : {};
  const wanted = { ...cur, ...pick(body, ['freq', 'interval', 'weekdays', 'month_day', 'year_month', 'workdays_only', 'end_type', 'end_date', 'end_count']), ...period };
  const probe = readRule({ ...wanted, start_date: cur.start_date, end_type: 'nunca' });
  if (body.period_mode !== 'prazo' && (hadPeriod || body.period_mode === 'inicio') && ['mensal', 'anual'].includes(probe.freq) && !hasPeriod(probe)) throw badRequest('Informe a quantidade de dias do período.');
  const changed = ruleSig(probe) !== ruleSig(cur);

  const open = body.apply_open === true ? openTasks(id) : [];
  const future = open.filter(isFuture);
  const redate = changed && future.length > 0;
  let start = cur.start_date, base = r.seq_base;
  if (changed || reopening) {
    const asked = date(body.start_from, 'Data de início da nova frequência');
    if (asked && asked < today()) throw badRequest('A nova frequência deve valer a partir de hoje ou de uma data futura.');
    let from = asked || changeFrom(r);
    // As tarefas já criadas ficam como estão: a regra continua depois da última
    if (!redate && r.last_generated_date) {
      from = later(from, addDays(r.last_generated_date, 1));
      if (changed && probe.freq === cur.freq) from = later(from, cycleStart(cur.freq, nextDate(r)));
    }
    start = (changed ? firstDate({ ...probe, start_date: from }, from) : firstDate(cur, from)) || from;
    base = r.generated_count - (redate ? future.length : 0);
    if (wanted.end_type === 'data' && wanted.end_date && wanted.end_date < start) throw badRequest(`A próxima data da recorrência é ${fmt(start)}. Escolha um término igual ou posterior.`);
    if (wanted.end_type === 'ocorrencias' && !redate && Number(wanted.end_count) <= r.generated_count) throw badRequest(`Já foram criadas ${r.generated_count} ocorrência(s). Informe um total maior para a recorrência continuar.`);
  }
  const rule = readRule({ ...wanted, start_date: start }, { current: redate ? { generated_count: r.generated_count } : r });
  const engine = { ...rule, end_count: rule.end_count === null ? null : rule.end_count - base };
  const newDates = redate ? [...occurrenceDates(engine, { limit: future.length })] : [];
  if (redate && newDates.length < future.length) throw badRequest(`A nova frequência só tem ${newDates.length} data(s) até o término, e há ${future.length} tarefa(s) já criada(s). Escolha um término maior ou mantenha as já criadas como estão.`);

  // Só o que mudou na série vai para as tarefas já criadas (ajustes feitos em uma tarefa não são desfeitos)
  const patch = Object.fromEntries(CONTENT.filter(k => (t[k] ?? null) !== (r[k] ?? null)).map(k => [k, t[k]]));
  if (t.stage_id !== resolveStage(r.project_id, r.stage_id)) patch.stage_id = t.stage_id;
  if (t.assignee_id !== r.assignee_id || t.co_ids.length !== curCo.length || t.co_ids.some(x => !curCo.includes(x))) Object.assign(patch, { assignee_id: t.assignee_id, co_assignee_ids: t.co_ids });
  const spanChanged = hasPeriod(rule) ? rule.period_days !== cur.period_days || rule.period_day_type !== cur.period_day_type : opt.duration_days !== r.duration_days;
  const span = d => (hasPeriod(rule) ? periodOf(rule, d, r.project_id, t.assignee_id) : { due: d, start: opt.duration_days > 1 ? addDays(d, -(opt.duration_days - 1)) : null });

  const touched = new Set();
  tx(() => {
    run(`UPDATE recurrences SET title=?, description=?, field_summary=?, notes=?, assignee_id=?, stage_id=?, priority=?, proof_type=?,
        duration_days=?, lead_days=?, freq=?, interval_n=?, weekdays=?, month_day=?, year_month=?, workdays_only=?, start_date=?, seq_base=?, last_generated_date=?,
        end_type=?, end_date=?, end_count=?, period_days=?, period_day_type=?, active=1, ended_at=NULL, ended_by=NULL, end_reason=NULL, updated_at=? WHERE id=?`,
      t.title, t.description, t.field_summary, t.notes, t.assignee_id, t.stage_id, t.priority, t.proof_type,
      opt.duration_days, opt.lead_days, rule.freq, rule.interval, rule.weekdays.join(',') || null, rule.month_day, rule.year_month, rule.workdays_only ? 1 : 0, start, base,
      redate ? newDates.at(-1) : r.last_generated_date,
      rule.end_type, rule.end_date, rule.end_count, rule.period_days, rule.period_day_type, nowIso(), id);
    saveCo(id, t.co_ids);
    if (Object.keys(patch).length) for (const k of open) { updateTask(ctx, k.id, patch, { trusted: true }); touched.add(k.id); }
    if (redate || spanChanged) {
      future.forEach((k, i) => {
        const d = redate ? newDates[i] : hasPeriod(rule) ? k.start_date || k.due_date : k.due_date;
        const n = span(d);
        if (setRecurrenceDates(ctx, k.id, n.start, n.due, describeRule(rule))) touched.add(k.id);
      });
    }
    audit(ctx.user.id, 'recurrence', id, reopening ? 'Recorrência reaberta' : touched.size ? 'Recorrência alterada (com as tarefas não iniciadas)' : 'Recorrência alterada (vale para as próximas ocorrências)',
      { titulo: t.title, regra: describeRule(rule), ...(changed ? { regra_anterior: describeRule(cur) } : {}), antecedencia: opt.lead_days, ...(touched.size ? { tarefas_ajustadas: touched.size } : {}) }, ip);
  });
  const created = generateFor(id);
  return { applied: touched.size, generated: created.length };
}

/** Edição em lote: a mesma mudança (ou o encerramento) em várias séries. O que não puder ser alterado volta com o motivo. */
export function bulkRecurrences(ctx, body, ip) {
  const ids = [...new Set((Array.isArray(body.ids) ? body.ids : []).map(intOrNull).filter(Boolean))];
  if (!ids.length) throw badRequest('Marque ao menos uma recorrência.');
  if (ids.length > 300) throw badRequest('Marque no máximo 300 recorrências por vez.');
  const op = oneOf(body.op, ['editar', 'encerrar'], 'Operação');
  const changes = pick(body, ['assignee_id', 'priority', 'lead_days', 'end_type', 'end_date']);
  if (op === 'editar' && !Object.keys(changes).length) throw badRequest('Escolha ao menos uma mudança.');
  if (op === 'encerrar') str(body.reason, { max: 1000, required: true, label: 'Motivo do encerramento' });
  const out = { done: 0, applied: 0, cancelled: 0, blocked: [] };
  for (const id of ids) {
    try {
      const r = op === 'encerrar' ? endRecurrence(ctx, id, { reason: body.reason, cancel_future: body.cancel_future === true }, ip)
        : updateRecurrence(ctx, id, { ...changes, apply_open: body.apply_open === true }, ip);
      out.done++;
      out.applied += r.applied || 0;
      out.cancelled += r.cancelled || 0;
    } catch (e) {
      if (!e.status || e.status >= 500) throw e;
      const x = e.status === 404 ? null : one('SELECT r.title, p.code FROM recurrences r JOIN projects p ON p.id = r.project_id WHERE r.id = ?', id);
      out.blocked.push({ id, title: x?.title || `Recorrência ${id}`, code: x?.code || '', reason: e.message });
    }
  }
  return out;
}

const pick = (o, keys) => Object.fromEntries(keys.filter(k => k in o).map(k => [k, o[k]]));

export function endRecurrence(ctx, id, body, ip) {
  const r = load(ctx, id);
  if (!canManage(ctx, r)) throw forbidden('Você não pode encerrar esta recorrência.');
  if (!r.active) throw badRequest('A recorrência já está encerrada.');
  const reason = str(body.reason, { max: 1000, required: true, label: 'Motivo do encerramento' });
  let cancelled = 0;
  tx(() => {
    endInternal(r, ctx.user.id, reason);
    if (body.cancel_future) {
      // Cancela ocorrências futuras ainda não iniciadas
      const now = nowIso();
      for (const t of all(`SELECT id FROM tasks WHERE recurrence_id = ? AND status = 'aberta' AND cancelled_at IS NULL AND due_date >= ?`, id, today())) {
        run('UPDATE tasks SET cancelled_at = ?, cancelled_by = ?, cancel_reason = ?, updated_at = ? WHERE id = ?', now, ctx.user.id, `Recorrência encerrada: ${reason}`, now, t.id);
        taskHistory(t.id, ctx.user.id, 'Tarefa cancelada', `Recorrência encerrada: ${reason}`);
        cancelled++;
      }
    }
    audit(ctx.user.id, 'recurrence', id, 'Recorrência encerrada', { titulo: r.title, motivo: reason, ocorrencias_canceladas: cancelled }, ip);
  });
  return { cancelled };
}

export function recurrenceFileForUser(ctx, fileId) {
  const f = one('SELECT * FROM recurrence_files WHERE id = ?', fileId);
  if (!f) throw notFound();
  load(ctx, f.recurrence_id);
  return f;
}

