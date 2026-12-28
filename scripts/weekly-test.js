// Testes do resumo semanal do Charão, em banco temporário. Uso: node scripts/weekly-test.js
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'charao-weekly-'));
process.env.DATA_DIR = dir;
const db = await import('../server/db.js');
db.migrate?.();
const { teamWeekly, personWeekly, weeklySummary, weeklyStatus, markWeeklySeen } = await import('../server/services/weekly-summary.js');
const { today, addDays, weekStart } = await import('../server/services/metrics.js');
const { run, one } = db;

let passed = 0, failed = 0;
const ok = (cond, name, extra = '') => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed++; console.log(`  ✗ ${name} ${JSON.stringify(extra)}`); } };

const W = addDays(weekStart(today()), -7), P = addDays(W, -7); // semana passada e a anterior (segundas-feiras)
const at = (day, h = 15) => `${day}T${h}:00:00.000Z`;
const user = name => Number(run(`INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, 'x', 'colaborador')`, name, `${name}@teste.local`).lastInsertRowid);
const eva = user('Eva Teste'), leo = user('Leo Teste'), nina = user('Nina Teste');
const proj = Number(run(`INSERT INTO projects (code, name, client, status) VALUES ('TST-1', 'Obra de teste', 'Cliente', 'em_andamento')`).lastInsertRowid);
let seq = 0;
const task = (who, due, delivered = null, { fill = null } = {}) => Number(run(`INSERT INTO tasks (seq, code, title, project_id, assignee_id, creator_id, status, start_date, due_date, delivered_at, completed_at, filling_delay_days, created_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, ++seq, `T-${seq}`, `Tarefa ${seq}`, proj, who, who, delivered ? 'concluida' : 'aberta', addDays(P, -20), due, delivered && at(delivered), delivered && at(delivered), fill, at(addDays(P, -20))).lastInsertRowid);
const ctx = id => ({ user: one('SELECT * FROM users WHERE id = ?', id), projects: [] });
const has = (list, txt) => list.some(x => (x.text || x).includes(txt));

try {
  console.log('Resumo semanal');
  // Semana anterior: 1 no prazo, 2 com atraso
  task(eva, addDays(P, 2), addDays(P, 1)); task(eva, P, addDays(P, 3)); task(eva, P, addDays(P, 4));
  // Semana passada: 3 no prazo (1 registrada depois, 1 antecipada), 1 com 2 dias de atraso, 1 vencida sem entrega
  task(eva, addDays(W, 1), addDays(W, 1)); task(eva, addDays(W, 2), addDays(W, 2), { fill: 3 }); task(eva, addDays(W, 4), addDays(W, 2));
  const back = task(eva, addDays(W, 1), addDays(W, 3)); const miss = task(eva, addDays(W, 4));
  run(`INSERT INTO task_history (task_id, user_id, action, details, created_at) VALUES (?, ?, 'Devolvida para ajustes', 'Refazer', ?)`, back, leo, at(addDays(W, 2)));
  // Venceu na semana, entregue nesta semana: continua como falha daquela semana
  const after = task(eva, addDays(W, 3), weekStart(today()));
  // Prazo da semana passada refeito só nesta semana: valia o antigo; e um refeito dentro da semana, já vencido
  const moved = task(eva, addDays(today(), 20)); run(`INSERT INTO task_reschedules (task_id, old_due, new_due, reason_name, created_at) VALUES (?, ?, ?, 'Teste', ?)`, moved, addDays(W, 5), addDays(today(), 20), at(weekStart(today())));
  const corr = task(eva, addDays(today(), 20)); run(`INSERT INTO task_reschedules (task_id, old_due, new_due, reason_name, created_at) VALUES (?, ?, ?, 'Teste', ?)`, corr, W, addDays(today(), 20), at(addDays(W, 3)));
  // Vencia na semana, mas o cliente adiou depois: não é falha da pessoa (nenhum número abaixo muda)
  const cli = task(eva, addDays(today(), 20)); run(`INSERT INTO task_reschedules (task_id, old_due, new_due, reason_name, by_client, created_at) VALUES (?, ?, ?, 'Cliente', 1, ?)`, cli, W, addDays(today(), 20), at(weekStart(today())));
  const cli2 = task(eva, addDays(today(), 20)); run(`INSERT INTO task_reschedules (task_id, old_due, new_due, reason_name, by_client, created_at) VALUES (?, ?, ?, 'Cliente', 1, ?)`, cli2, W, addDays(today(), 20), at(addDays(W, 3)));
  // De outra pessoa: não entra
  task(leo, addDays(W, 1)); task(leo, addDays(W, 1), addDays(W, 5));

  const d = weeklySummary(ctx(eva));
  const m = Object.fromEntries(d.metrics.map(x => [x.key, x]));
  ok(d.start === W && d.end === addDays(W, 6), 'a semana passada vai de segunda a domingo');
  ok(m.ontime.value === 42.9 && m.ontime.hint === '3 no prazo de 7' && m.ontime.prev === 33.3, 'cumprimento do prazo da semana e da anterior', m.ontime);
  ok(m.delivered.value === 4 && m.delivered.prev === 3, 'entregas da semana e da anterior', m.delivered);
  ok(m.record.value === 75 && m.record.prev === 100, 'registro em dia', m.record);
  ok(m.overdue.value === 3 && m.overdue.prev === 0, 'atrasadas acumuladas no fim da semana', m.overdue);
  const missed = d.fails.find(f => f.text.includes('venceram e não foram entregues'));
  ok(missed?.total === 3 && [miss, after, moved].every(id => missed.items.some(i => i.href === `#/tarefas/${id}`)), 'vencidas: inclui a entregue depois e a que teve o prazo refeito depois', d.fails);
  ok(d.fails.find(f => f.text === '1 entrega saiu com atraso.')?.items[0].sub === '2 dias de atraso', 'entrega com atraso e quantos dias', d.fails);
  ok(has(d.fails, '1 prazo só foi refeito depois de vencido') && has(d.fails, '1 entrega foi devolvida') && has(d.fails, '1 conclusão foi registrada depois'), 'prazo refeito vencido, devolvida e registro atrasado', d.fails);
  ok(has(d.better, 'subiu de 33,3% para 42,9%') && has(d.better, 'Entregou mais: 4, contra 3') && has(d.better, 'antes do prazo'), 'melhoras em relação à semana anterior', d.better);
  ok(has(d.worse, 'Registro em dia caiu de 100% para 75%') && has(d.worse, 'subiram de 0 para 3'), 'pioras em relação à semana anterior', d.worse);
  ok(d.tone === 'atencao' && d.headline === 'você fez 4 entregas, 3 no prazo, e 3 tarefas venceram sem entrega.', 'frase de abertura', d.headline);
  ok(d.history.length === 6 && d.history[5].missed === 3 && d.history[4].late === 2, 'histórico das últimas semanas', d.history);
  const l = weeklySummary(ctx(leo));
  ok(l.metrics[1].value === 1 && l.fails.length === 2, 'cada pessoa vê só o que é dela', l.fails);
  const z = weeklySummary(ctx(nina));
  ok(z.empty && !z.fails.length, 'sem tarefas: resumo vazio, sem falhas', z);

  // Equipe: quem lidera vê os vinculados (diretos e indiretos); administrador pode ver todos
  const { accessContext } = await import('../server/lib/permissions.js');
  const chefe = user('Coord Teste'), adm = user('Adm Teste');
  run(`UPDATE users SET role = 'coordenador' WHERE id = ?`, chefe); run(`UPDATE users SET role = 'admin' WHERE id = ?`, adm);
  run('UPDATE users SET manager_id = ? WHERE id = ?', chefe, eva); run('UPDATE users SET manager_id = ? WHERE id = ?', eva, nina);
  const ac = id => accessContext(one('SELECT * FROM users WHERE id = ?', id));
  const no = fn => { try { fn(); return 0; } catch (e) { return e.status; } };
  const tw = teamWeekly(ac(chefe));
  ok(tw.people.map(p => p.id).join() === [eva, nina].join() && tw.people[1].empty && tw.people[0].direct && !tw.people[1].direct, 'coordenador vê os vinculados diretos e indiretos, e só eles', tw.people);
  ok(tw.totals.delivered === 4 && tw.totals.missed === 3 && tw.totals.ontime === 42.9 && tw.people[0].overdue === 3, 'totais da equipe batem com o resumo da pessoa', tw.totals);
  const pe = personWeekly(ac(chefe), eva);
  ok(JSON.stringify(pe.metrics) === JSON.stringify(d.metrics) && pe.headline.startsWith('fez 4 entregas') && pe.fails[0].items.length === d.fails[0].items.length, 'resumo da pessoa igual ao que ela vê', pe.headline);
  ok(no(() => personWeekly(ac(chefe), leo)) === 403 && no(() => personWeekly(ac(leo), eva)) === 403 && no(() => teamWeekly(ac(leo))) === 403 && no(() => teamWeekly(ac(eva))) === 403 && no(() => teamWeekly(ac(chefe), { everyone: true })) === 403, 'quem não é vinculado não aparece; colaborador não vê a equipe');
  const ta = teamWeekly(ac(adm), { everyone: true });
  ok([eva, leo, nina, chefe].every(i => ta.people.some(p => p.id === i)) && !ta.people.some(p => p.id === adm) && !teamWeekly(ac(adm)).people.length, 'administrador vê a empresa toda ou só os vinculados');
  run(`UPDATE users SET active = 0 WHERE id = ?`, nina);
  ok(!teamWeekly(ac(chefe)).people.some(p => p.id === nina) && no(() => personWeekly(ac(chefe), nina)) === 404, 'pessoa desativada sai da lista');

  // Abre uma vez, só no dia definido
  const wd = ((new Date(`${today()}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
  const setDay = v => run(`INSERT INTO app_settings (key, value) VALUES ('weekly_day', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`, String(v));
  ok(weeklyStatus(ctx(eva)).due === (wd === 1), 'sem configurar, o dia é segunda-feira');
  setDay((wd % 7) + 1); ok(!weeklyStatus(ctx(eva)).due, 'em outro dia não abre sozinho');
  setDay(wd); ok(weeklyStatus(ctx(eva)).due, 'no dia definido, abre');
  markWeeklySeen(ctx(eva)); ok(!weeklyStatus(ctx(eva)).due && weeklyStatus(ctx(leo)).due, 'depois de visto não abre de novo; para os outros continua');
} catch (e) { failed++; console.error(e); }

console.log(`\n${passed} passaram, ${failed} falharam`);
process.exitCode = failed ? 1 : 0;
db.db.close();
fs.rmSync(dir, { recursive: true, force: true });
