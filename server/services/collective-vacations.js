// Férias coletivas: um lançamento para várias pessoas no mesmo período.
// Até 2 períodos por ano para cada pessoa (a coletiva pode ser da empresa toda ou de um setor), nenhum com menos de 10 dias; início fora dos 2 dias antes de feriado ou domingo.
// Recesso (kind = 'recesso'): mesmo lançamento, sem mínimo de dias, sem limite por ano e com início em qualquer dia.
// Cada pessoa recebe as férias dela, descontadas do saldo (períodos já adquiridos primeiro, depois o proporcional do período
// em curso); o que passar do saldo vira licença remunerada. Quem tem menos de 12 meses tira o proporcional e começa um novo
// período aquisitivo (fica o aviso para o RH). Opcional: dias não trabalhados nas obras e novos prazos das tarefas.
import { all, one, run, tx } from '../db.js';
import { badRequest, forbidden, notFound, str, oneOf, date, intOrNull } from '../lib/http.js';
import { isAdmin, hasSection } from '../lib/permissions.js';
import { audit } from './audit.js';
import { today, daysBetween } from './metrics.js';
import { nextWorkingDay } from './calendar.js';
import { updateTask } from './tasks.js';
import { modeOf, LABEL, DIREITO, periodsOf, flexState, monthsDone, addMonths, holidaySet, conflictsOf } from './vacations.js';

const fmtD = d => (d ? d.split('-').reverse().join('/') : '—');
const addDays = (d, n) => new Date(Date.parse(d) + n * 86400e3).toISOString().slice(0, 10);
const nowSql = () => new Date().toISOString().replace('T', ' ').slice(0, 19);
const MIN_DAYS = 10, PER_YEAR = 2;
// Nomes por tipo de lançamento
const KIND = {
  ferias: { name: 'Férias coletivas', of: 'das férias coletivas', on: 'nas férias coletivas', have: 'Férias coletivas têm', by: 'lançadas' },
  recesso: { name: 'Recesso', of: 'do recesso', on: 'no recesso', have: 'O recesso tem', by: 'lançado' },
};
const readKind = body => (body.kind === undefined || body.kind === null || body.kind === '' ? 'ferias' : oneOf(body.kind, Object.keys(KIND), 'Tipo'));

const requireTeam = ctx => { if (!isAdmin(ctx.user) && !hasSection(ctx.user, 'equipe')) throw forbidden('Somente a Gestão da Equipe lança férias coletivas.'); };

// Período: regras da coletiva (bloqueiam) e avisos
function readPeriod(body, kind) {
  const start = date(body.start_date, 'Início'), end = date(body.end_date, 'Fim');
  if (!start || !end) throw badRequest(`Informe o início e o fim ${KIND[kind].of}.`);
  if (end < start) throw badRequest('O fim não pode ser antes do início.');
  const days = daysBetween(start, end) + 1;
  if (kind === 'ferias' && days < MIN_DAYS) throw badRequest(`Férias coletivas têm no mínimo ${MIN_DAYS} dias (este período tem ${days}).`);
  if (days > DIREITO) throw badRequest(`${KIND[kind].have} no máximo ${DIREITO} dias.`);
  if (kind === 'recesso') {
    return { start, end, days, warnings: ['Contam os dias corridos, inclusive fins de semana e feriados do período. Para não descontar um deles, lance o recesso em partes.',
      'Pela regra das férias, partes com menos de 5 dias podem não ser aceitas como férias de quem é efetivo. Confirme o desconto com o RH ou a contabilidade.'] };
  }
  const hol = holidaySet([Number(start.slice(0, 4)), Number(start.slice(0, 4)) + 1]);
  for (const i of [1, 2]) {
    const d = addDays(start, i);
    if (new Date(d + 'T00:00:00Z').getUTCDay() === 0 || hol.has(d)) throw badRequest(`As férias não podem começar nos 2 dias que antecedem feriado ou domingo (${fmtD(d)}${hol.has(d) ? ', feriado' : ', domingo'}). Escolha outro início.`);
  }
  const warnings = [];
  const ahead = daysBetween(today(), start);
  if (ahead < 15) warnings.push(`Comunique o Ministério do Trabalho e o sindicato com 15 dias de antecedência (faltam ${Math.max(0, ahead)}). O sistema não envia essa comunicação.`);
  else warnings.push('Lembrete: comunicar o Ministério do Trabalho e o sindicato com 15 dias de antecedência e avisar a equipe. O sistema não envia essa comunicação.');
  return { start, end, days, warnings };
}

// Quanto de cada pessoa sai do saldo (por período aquisitivo) e quanto vira licença remunerada
function planPerson(u, start, end, days, kind) {
  const mode = modeOf(u);
  const base = { id: u.id, name: u.name, job_title: u.job_title, department: u.department, mode, label: LABEL[mode] };
  if (!u.admission_date) return { ...base, skip: 'Sem data de admissão no Cadastro da Equipe' };
  if (u.admission_date > start) return { ...base, skip: `Admissão em ${fmtD(u.admission_date)}, depois do início` };
  const clash = one(`SELECT start_date, end_date FROM vacations WHERE user_id = ? AND status IN ('solicitada','aprovada') AND start_date <= ? AND end_date >= ?`, u.id, end, start);
  if (clash) return { ...base, skip: `Já tem férias de ${fmtD(clash.start_date)} a ${fmtD(clash.end_date)}` };
  const year = kind === 'recesso' ? [] : all(`SELECT DISTINCT v.collective_id FROM vacations v JOIN collective_vacations c ON c.id = v.collective_id AND c.kind = 'ferias'
    WHERE v.user_id = ? AND v.status = 'aprovada' AND substr(v.start_date, 1, 4) = ?`, u.id, start.slice(0, 4));
  if (year.length >= PER_YEAR) return { ...base, skip: `Já teve ${PER_YEAR} férias coletivas em ${start.slice(0, 4)} (limite de até 2 por ano)` };
  const parts = [];
  let left = days;
  const notes = [];
  if (mode === 'clt') {
    const ps = periodsOf(u, start);
    for (const p of ps.filter(p => p.acquired && p.status !== 'quitado' && p.balance > 0)) {
      if (!left) break;
      const n = Math.min(p.balance, left);
      parts.push({ period_start: p.start, days: n });
      left -= n;
    }
    const cur = ps.find(p => !p.acquired);
    if (left && cur) {
      const prop = Math.floor(monthsDone(cur.start, start) * 2.5) - cur.used - cur.pending;
      const n = Math.max(0, Math.min(prop, left));
      if (n) { parts.push({ period_start: cur.start, days: n }); left -= n; notes.push(`${n} dia(s) antecipado(s) do período em curso (${fmtD(cur.start)}–${fmtD(cur.end)})`); }
      if (kind === 'ferias' && !ps.some(p => p.acquired)) notes.push('Menos de 12 meses de empresa: tira o proporcional e começa um novo período aquisitivo no início das coletivas. Ajuste com o RH.');
    }
    if (!parts.length) parts.push({ period_start: (cur || ps.at(-1)).start, days: 0 });
  } else {
    const st = flexState(u, start);
    const n = Math.max(0, Math.min(st.available, left));
    const per = [...st.periods].reverse().find(p => p.start <= start) || st.periods[0];
    parts.push({ period_start: per.start, days: n });
    left -= n;
  }
  if (left) notes.push(`${left} dia(s) sem saldo: licença remunerada (não descontam das ${mode === 'estagio' ? 'férias/recesso' : 'férias'})`);
  return { ...base, parts, vacation_days: days - left, paid_leave: left, notes };
}

function plan(ctx, body) {
  requireTeam(ctx);
  const kind = readKind(body);
  const per = readPeriod(body, kind);
  const ids = [...new Set((Array.isArray(body.user_ids) ? body.user_ids : []).map(intOrNull).filter(Boolean))];
  if (!ids.length) throw badRequest(`Escolha quem entra ${KIND[kind].on}.`);
  const people = all(`SELECT * FROM users WHERE active = 1 AND is_external = 0 AND id IN (${ids.map(() => '?').join(',')}) ORDER BY name`, ...ids);
  const rows = people.map(u => planPerson(u, per.start, per.end, per.days, kind));
  const inc = rows.filter(r => !r.skip);
  const seen = new Set();
  const tasks = inc.flatMap(r => conflictsOf(r.id, per.start, per.end).map(t => ({ ...t, user_id: r.id, user_name: r.name })))
    .filter(t => !seen.has(t.id) && seen.add(t.id));
  const pids = [...new Set((Array.isArray(body.project_ids) ? body.project_ids : []).map(intOrNull).filter(Boolean))];
  const projects = pids.length ? all(`SELECT id, code, name FROM projects WHERE id IN (${pids.map(() => '?').join(',')})`, ...pids) : [];
  return { ...per, kind, people: rows, included: inc.length, tasks, projects };
}

// Prévia (nada é gravado)
export function previewCollective(ctx, body) {
  const p = plan(ctx, body);
  return { ...p, tasks: p.tasks.map(t => ({ id: t.id, code: t.code, title: t.title, due_date: t.due_date, user_name: t.user_name, project_code: t.project_code })) };
}

export function createCollective(ctx, body, ip) {
  const p = plan(ctx, body);
  if (!p.included) throw badRequest('Nenhuma das pessoas escolhidas pode entrar (veja os motivos na prévia).');
  const k = KIND[p.kind];
  const shift = body.shift_tasks;
  if (p.tasks.length && !['sim', 'nao'].includes(shift)) throw badRequest(`Responda Sim ou Não sobre os prazos das tarefas que vencem ${k.on}.`);
  const note = str(body.note, { max: 1000, label: 'Observação' });
  const now = nowSql();
  return tx(() => {
    const cid = Number(run('INSERT INTO collective_vacations (start_date, end_date, days, note, created_by, kind) VALUES (?,?,?,?,?,?)', p.start, p.end, p.days, note, ctx.user.id, p.kind).lastInsertRowid);
    for (const r of p.people.filter(x => !x.skip)) {
      r.parts.forEach((part, i) => {
        const leave = i === r.parts.length - 1 ? r.paid_leave : 0;
        run(`INSERT INTO vacations (user_id, period_start, start_date, end_date, days, status, note, requested_by, decided_by, decided_at, collective_id, paid_leave_days)
          VALUES (?,?,?,?,?, 'aprovada', ?,?,?,?,?,?)`, r.id, part.period_start, p.start, p.end, part.days,
          [k.name, note, ...(i === r.parts.length - 1 ? r.notes : [])].filter(Boolean).join(' · '), ctx.user.id, ctx.user.id, now, cid, leave);
      });
    }
    // Dias não trabalhados nas obras escolhidas (desfeitos se a coletiva for cancelada)
    for (const pr of p.projects) for (let d = p.start; d <= p.end; d = addDays(d, 1)) {
      run(`INSERT INTO calendar_days (project_id, date, name, scope, source, created_by) VALUES (?, ?, ?, 'obra', ?, ?)`, pr.id, d, k.name, `coletiva:${cid}`, ctx.user.id);
    }
    let moved = 0;
    if (shift === 'sim' && p.tasks.length) {
      const reason = one(`SELECT id FROM reschedule_reasons WHERE name = ? COLLATE NOCASE`, k.name) || one(`SELECT id FROM reschedule_reasons WHERE active = 1 ORDER BY sort_order LIMIT 1`);
      for (const t of p.tasks) {
        const nd = nextWorkingDay(t.project_id, addDays(p.end, 1), t.user_id);
        updateTask(ctx, t.id, { due_date: nd, reschedule_reason_id: reason.id, reschedule_note: `${k.name} de ${fmtD(p.start)} a ${fmtD(p.end)} · ${k.by} por ${ctx.user.name}` }, { trusted: true });
        moved++;
      }
    }
    audit(ctx.user.id, 'vacation', cid, `${k.name} ${k.by}`, { periodo: `${fmtD(p.start)} a ${fmtD(p.end)}`, dias: p.days, pessoas: p.included,
      fora: p.people.filter(x => x.skip).map(x => `${x.name}: ${x.skip}`), licenca_remunerada: p.people.filter(x => x.paid_leave).map(x => `${x.name}: ${x.paid_leave} dia(s)`),
      obras: p.projects.map(x => x.code), prazos_reagendados: moved }, ip);
    return { id: cid, kind: p.kind, people: p.included, moved, projects: p.projects.length };
  });
}

export function listCollectives(ctx) {
  requireTeam(ctx);
  return all(`SELECT c.*, u.name AS created_by_name, (SELECT COUNT(DISTINCT v.user_id) FROM vacations v WHERE v.collective_id = c.id AND v.status = 'aprovada') AS people,
      (SELECT COUNT(DISTINCT project_id) FROM calendar_days d WHERE d.source = 'coletiva:' || c.id) AS projects
    FROM collective_vacations c LEFT JOIN users u ON u.id = c.created_by WHERE c.cancelled_at IS NULL ORDER BY c.start_date DESC LIMIT 12`)
    .map(c => ({ ...c, can_cancel: c.start_date > today() }));
}

// Cancelar antes de começar: as férias de cada pessoa e os dias do calendário saem; prazos já reagendados ficam como estão
export function cancelCollective(ctx, id, body, ip) {
  requireTeam(ctx);
  const c = one('SELECT * FROM collective_vacations WHERE id = ? AND cancelled_at IS NULL', id);
  if (!c) throw notFound('Férias coletivas não encontradas.');
  if (c.start_date <= today()) throw badRequest(c.kind === 'recesso' ? 'O recesso que já começou não pode ser cancelado aqui. Cancele o de cada pessoa, se for o caso.' : 'Férias coletivas que já começaram não podem ser canceladas. Cancele as férias de cada pessoa, se for o caso.');
  const why = str(body?.note, { max: 1000, label: 'Motivo' });
  const now = nowSql();
  tx(() => {
    run(`UPDATE vacations SET status = 'cancelada', decided_by = ?, decided_at = ?, decision_note = ?, updated_at = datetime('now') WHERE collective_id = ? AND status IN ('solicitada','aprovada')`,
      ctx.user.id, now, why || (c.kind === 'recesso' ? 'Recesso cancelado' : 'Férias coletivas canceladas'), id);
    run(`DELETE FROM calendar_days WHERE source = ?`, `coletiva:${id}`);
    run('UPDATE collective_vacations SET cancelled_at = ?, cancelled_by = ? WHERE id = ?', now, ctx.user.id, id);
    audit(ctx.user.id, 'vacation', id, c.kind === 'recesso' ? 'Recesso cancelado' : 'Férias coletivas canceladas', { periodo: `${fmtD(c.start_date)} a ${fmtD(c.end_date)}`, motivo: why || undefined }, ip);
  });
  return { ok: true };
}
