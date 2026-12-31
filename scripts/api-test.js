// Testes de API ponta a ponta (fluxos e permissões). Usa um banco temporário — não altera os dados reais.
// Uso: npm test
import { spawn, execFileSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { writeXlsx } from '../server/lib/xlsx-write.js';
import { readXlsx, readXlsxSheets } from '../server/lib/xlsx.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'charao-test-'));
const PORT = 3999;
const BASE = `http://localhost:${PORT}`;
const PW = 'charao2026'; // senha das contas de demonstração (server/seed.js)
// API do Mais Controle simulada (dados fictícios; credencial de teste)
const MC_PORT = 3998, MC_AUTH = `Basic ${Buffer.from('mc-teste:mc-senha-teste').toString('base64')}`;
const mcY = new Date().toISOString().slice(0, 4), mcM = new Date().toISOString().slice(5, 7);
const mcP = String(Number(mcY) - 1), mcD = new Date().toISOString().slice(8, 10);
const MC_HEAD = 'id_lancamento;data_competencia;data_vencimento;data_pagamento;numero_parcela;valor_parcela;valor_pago;valor_desconto;valor_juros_e_multa;fornecedor;descricao;numero_documento;categoria;grupo;plano_de_conta;condicao_pagamento;forma_pagamento;quem_paga;conta_bancaria;id_obra;centro_de_custo';
const mcRow = (id, due, paid, val, fees, sup, desc, cat, acc, cc, payer = 'Empresa', plano = 'Gerais e Administrativas') => [id, due, due, paid, 1, val, paid ? val : '', '0.00', fees, sup, desc, '', cat, 'Outros', plano, 'À Vista', 'Boleto', payer, acc, '', cc].join(';');
const MC_CSV = [MC_HEAD,
  mcRow(101, `${mcP}-01-10`, `${mcP}-01-10`, '280.00', '0.00', 'Fornecedor Teste A', 'Honorários teste', 'Contabilidade MC teste', 'Conta Teste PJ', 'Empresa', 'Empresa', 'Serviços Contábeis'),
  mcRow(102, `${mcP}-02-10`, `${mcP}-02-10`, '285.00', '5.00', 'Fornecedor Teste A', 'Honorários teste', 'Contabilidade MC teste', 'Conta Teste PJ', 'Empresa'),
  mcRow(111, `${mcY}-01-10`, `${mcY}-01-10`, '300.00', '0.00', 'Fornecedor Teste A', 'Honorários teste', 'Contabilidade MC teste', 'Conta Teste PJ', 'Empresa'),
  mcRow(112, `${mcY}-01-15`, `${mcY}-01-15`, '50.00', '0.00', 'Banco Teste', '"Tarifa; teste"', 'Tarifa MC teste', 'Conta Teste PJ', 'Empresa'),
  mcRow(113, `${mcY}-01-20`, '', '80.00', '0.00', 'Fornecedor Teste B', 'Sem pagamento', 'Contabilidade MC teste', 'Conta Teste PJ', 'Empresa'),
  mcRow(114, `${mcY}-01-18`, `${mcY}-01-18`, '900.00', '0.00', 'Fornecedor Obra', 'Material obra teste', 'Materiais', 'Conta Teste PJ', 'Obra Teste 1'),
  mcRow(115, `${mcY}-01-19`, `${mcY}-01-19`, '70.00', '0.00', 'Loja Teste', 'Compra cartão teste', 'Materiais de Copa', 'Cartão Teste', 'Empresa', ''),
  mcRow(116, `${mcY}-${mcM}-01`, `${mcY}-${mcM}-01`, '120.00', '0.00', 'Fornecedor Teste A', 'Serviço avulso teste', 'Outra categoria MC teste', 'Conta Teste PJ', 'Empresa'),
  mcRow(117, `${mcY}-01-12`, `${mcY}-01-12`, '100.00', '0.00', 'Fornecedor Manual', 'Manual teste', 'Manual MC teste', 'Conta Teste PJ', 'Empresa'),
  mcRow(118, `${mcY}-${mcM}-02`, `${mcY}-${mcM}-02`, '40.00', '0.00', 'Fornecedor Novo Teste', 'Primeira compra teste', 'Outra categoria MC teste', 'Conta Teste PJ', 'Empresa'),
  mcRow(119, `${mcY}-01-22`, `${mcY}-01-22`, '555.00', '0.00', 'Fornecedor Cliente', 'Pago pelo cliente teste', 'Contabilidade MC teste', 'Conta Teste PJ', 'Empresa', 'Cliente'),
  mcRow(120, `${mcY}-01-23`, `${mcY}-01-23`, '1000.00', '0.00', 'Fornecedor Obra', 'Material pago pelo cliente teste', 'Materiais', 'Conta Cliente Teste', 'Obra Teste 1', 'Cliente'),
  mcRow(121, `${mcY}-01-24`, `${mcY}-01-24`, '200.00', '0.00', 'Loja Teste', 'Despesa da empresa na conta do cliente', 'Materiais de Copa', 'Conta Cliente Teste', 'Empresa', 'Cliente')].join('\r\n');
let mcHits = 0;
const mcServer = http.createServer((req, res) => {
  mcHits++;
  if (req.headers.authorization !== MC_AUTH) { res.writeHead(401); return res.end(); }
  res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8' }); res.end('\uFEFF' + MC_CSV);
}).listen(MC_PORT);
// Data de corte do Financeiro: 2 dias atrás, para o teste não depender do dia em que roda
const FIN_CUT = new Date(Date.now() - 2 * 86400e3).toISOString().slice(0, 10);
const env = { ...process.env, DATA_DIR, PORT: String(PORT), HOLIDAYS_OFFLINE: '1', FINANCE_INDICATORS_AFTER: FIN_CUT,
  MAISCONTROLE_URL: `http://localhost:${MC_PORT}/data-exports/pagamentos`, MAISCONTROLE_USUARIO: 'mc-teste', MAISCONTROLE_SENHA: 'mc-senha-teste', MAISCONTROLE_PLANO: 'semanal', MAISCONTROLE_AUTO: '0' };
const NODE = [process.execPath, '--disable-warning=ExperimentalWarning'];

execFileSync(NODE[0], [NODE[1], path.join(ROOT, 'server/seed.js')], { env, stdio: 'ignore' });
const server = spawn(NODE[0], [NODE[1], path.join(ROOT, 'server/index.js')], { env, stdio: 'ignore' });

let passed = 0, failed = 0;
const ok = (cond, name) => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed++; console.log(`  ✗ ${name}`); } };

function client() {
  let cookie = '';
  return async (method, p, body) => {
    const res = await fetch(BASE + '/api' + p, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'charao-app', cookie },
      body: body ? JSON.stringify(body) : undefined,
    });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    let data = null;
    try { data = await res.json(); } catch {}
    return { status: res.status, data, headers: res.headers };
  };
}
async function cookieOf(email, password = PW) {
  const r = await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'charao-app' }, body: JSON.stringify({ email, password }) });
  return (r.headers.get('set-cookie') || '').split(';')[0];
}
async function login(email, password = PW) {
  const c = client();
  const r = await c('POST', '/auth/login', { email, password });
  if (r.status !== 200) throw new Error(`login ${email}: ${r.status}`);
  return c;
}

// PNG 2x2 válido gerado em memória
const r2t = v => Math.round(v * 100) / 100;
function tinyPng() {
  const crc = buf => { let c, crc = 0xffffffff; for (const b of buf) { c = (crc ^ b) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crc = (crc >>> 8) ^ c; } return (crc ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(2, 0); ihdr.writeUInt32BE(2, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.from([0, 255, 0, 0, 0, 255, 0, 0, 0, 0, 255, 255, 255, 255]);
  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
  return 'data:image/png;base64,' + png.toString('base64');
}

let felipeLoginCheck;
// Tarefa sem data de início: avanço, envio e conclusão exigem informar o início (testes enviam uma data passada)
const SD = { start_date: '2020-01-01' };

async function main() {
  for (let i = 0; i < 50; i++) { try { await fetch(BASE + '/api/config'); break; } catch { await new Promise(r => setTimeout(r, 100)); } }

  console.log('Autenticação e sessão');
  const anon = client();
  ok((await anon('GET', '/dashboard')).status === 401, 'rota protegida exige login');
  ok((await anon('POST', '/auth/login', { email: 'ana@charao.eng.br', password: 'errada123' })).status === 401, 'senha inválida é rejeitada');
  const noCsrf = await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  ok(noCsrf.status === 403, 'mutação sem cabeçalho anti-CSRF é bloqueada');
  const ana = await login('ana@charao.eng.br');
  felipeLoginCheck = async () => { const f = await login('felipe@charao.eng.br'); const tl = (await f('GET', '/tasks?q=Assentar')).data; return tl[0] ? (await f('GET', `/tasks/${tl[0].id}`)).data : null; };
  const ricardo = await login('ricardo@charao.eng.br');
  const juliana = await login('juliana@charao.eng.br');
  const marcos = await login('marcos@charao.eng.br');
  const bruno = await login('bruno@charao.eng.br');
  const camila = await login('camila@charao.eng.br');
  ok((await ana('GET', '/auth/me')).data.user.password_hash === undefined, 'hash de senha nunca é exposto');

  console.log('Restrição por projeto e perfil');
  const julProjects = (await juliana('GET', '/projects')).data.map(p => p.code);
  ok(julProjects.join() === 'PRJ-002,PRJ-004,INT-001', `gestora restrita vê só PRJ-002, PRJ-004 e a área interna (${julProjects})`);
  ok((await juliana('GET', '/projects/1')).status === 404, 'gestora restrita não abre PRJ-001');
  const brunoTasks = (await bruno('GET', '/tasks')).data;
  ok(brunoTasks.every(t => t.assignee_name === 'Bruno Costa' || t.creator_name === 'Bruno Costa' || t.task_type === 'checklist'), 'escopo "somente próprias" vê apenas as próprias tarefas (e check-lists com itens dele)');
  ok(brunoTasks.filter(t => t.task_type === 'checklist').every(t => t.title.includes('Unidade 501')), 'check-list visível ao Bruno é o que tem itens atribuídos a ele');
  const camilaUsers = (await camila('GET', '/users')).data;
  ok(camilaUsers.length === 1 && camilaUsers[0].name === 'Camila Rocha', 'colaborador vê apenas o próprio perfil');
  ok((await camila('GET', '/users/1')).status === 404, 'colaborador não abre perfil de terceiros');
  ok((await camila('POST', '/users', { name: 'X', email: 'x@x.com', role: 'admin', password: 'abc12345' })).status === 403, 'colaborador não cria usuários');
  ok((await camila('POST', '/projects', { name: 'X', client: 'Y' })).status === 403, 'colaborador não cria projetos');
  const ricTeam = (await ricardo('GET', '/users')).data.map(u => u.name).sort();
  ok(ricTeam.includes('Marcos Silva') && !ricTeam.includes('Camila Rocha'), 'gestor vê a própria equipe e não a de outros gestores');
  const marcosForRic = (await ricardo('GET', '/users/4')).data;
  ok(marcosForRic.user.email === 'marcos@charao.eng.br', 'gestor vê dados pessoais da equipe');

  console.log('Fluxo da tarefa: criação → execução → conferência → conclusão');
  const created = await ricardo('POST', '/tasks', {
    project_id: 1, title: 'Teste automatizado', description: 'Executar verificação de teste.', assignee_id: 4,
    due_date: '2099-01-10', priority: 'alta', proof_type: 'foto_descricao', images: [{ data: tinyPng() }],
  });
  ok(created.status === 201, 'gestor cria tarefa com imagem de referência');
  const tid = created.data.id;
  let t = (await ricardo('GET', `/tasks/${tid}`)).data;
  ok(/^PRJ-001-\d{5}$/.test(t.code), `código padronizado (${t.code})`);
  ok(t.files.length === 1 && t.files[0].kind === 'referencia', 'imagem de referência armazenada');
  ok((await camila('GET', `/tasks/${tid}`)).status === 404, 'usuário sem acesso ao projeto não vê a tarefa');
  ok((await ricardo('PATCH', `/tasks/${tid}/execution`, { exec_description: 'x' })).status === 403, 'apenas o responsável registra a execução');
  ok((await marcos('POST', `/tasks/${tid}/actions/submit`, SD)).status === 400, 'envio bloqueado sem comprovação exigida');
  await marcos('PATCH', `/tasks/${tid}/execution`, { exec_description: 'Armação conferida e liberada.', exec_notes: 'Sem pendências.' });
  t = (await marcos('GET', `/tasks/${tid}`)).data;
  ok(t.status === 'em_andamento', 'registro de execução inicia a tarefa automaticamente');
  const bad = await marcos('POST', `/tasks/${tid}/files`, { kind: 'execucao', images: [{ data: 'data:image/png;base64,' + Buffer.from('<svg></svg>').toString('base64') }] });
  ok(bad.status === 400, 'arquivo que não é imagem real é rejeitado');
  ok((await marcos('POST', `/tasks/${tid}/files`, { kind: 'execucao', images: [{ data: tinyPng() }] })).status === 200, 'responsável envia foto da execução');
  ok((await marcos('POST', `/tasks/${tid}/actions/approve`)).status === 403, 'responsável não confere a própria entrega');
  ok((await marcos('POST', `/tasks/${tid}/actions/submit`, SD)).data.status === 'aguardando_conferencia', 'enviada para conferência');
  ok((await ricardo('POST', `/tasks/${tid}/actions/return`, {})).status === 400, 'devolução exige motivo');
  ok((await ricardo('POST', `/tasks/${tid}/actions/return`, { comment: 'Ajustar foto' })).data.status === 'em_andamento', 'gestor devolve para ajustes');
  // Aviso de conclusão: quem entrega escolhe pessoas para avisar ("Concluí" ou "Concluí com ressalvas")
  const nOpts = (await marcos('GET', `/tasks/${tid}/notify-options`)).data;
  const ricOpt = nOpts.find(u => u.name.startsWith('Ricardo'));
  ok(ricOpt?.involved && !nOpts.some(u => u.name.startsWith('Marcos')), 'avisar: quem pediu/líder aparece na lista (mesmo sem ver o perfil) e a própria pessoa não');
  ok((await marcos('POST', `/tasks/${tid}/actions/submit`, { ...SD, notify_ids: [99999] })).status === 400, 'avisar: pessoa fora da lista é recusada');
  ok((await marcos('POST', `/tasks/${tid}/actions/submit`, { ...SD, notify_ids: [ricOpt.id], notify_kind: 'ressalvas' })).status === 400
    && (await marcos('GET', `/tasks/${tid}`)).data.status === 'em_andamento', 'avisar: "com ressalvas" exige descrever as ressalvas (e nada muda)');
  ok((await marcos('POST', `/tasks/${tid}/actions/submit`, { ...SD, notify_ids: [ricOpt.id], notify_kind: 'ressalvas', notify_note: 'Falta limpar o local.' })).data.status === 'aguardando_conferencia', 'entrega com aviso "com ressalvas"');
  const ricAl = (await ricardo('GET', '/alerts')).data.filter(x => x.task_id === tid);
  ok(ricAl.length === 1 && ricAl[0].kind === 'ressalvas' && ricAl[0].note === 'Falta limpar o local.' && ricAl[0].sender_name.startsWith('Marcos') && ricAl[0].can_open, 'aviso aparece para quem foi escolhido');
  ok(!(await marcos('GET', '/alerts')).data.some(x => x.task_id === tid), 'aviso não aparece para quem enviou');
  ok((await marcos('POST', `/alerts/${ricAl[0].id}/seen`)).status === 404, 'só quem recebeu marca "Ciente"');
  ok((await ricardo('POST', `/alerts/${ricAl[0].id}/seen`)).status === 200 && !(await ricardo('GET', '/alerts')).data.some(x => x.task_id === tid), '"Ciente" tira o aviso do topo');
  const nHist = (await ricardo('GET', `/tasks/${tid}`)).data.history.map(h => h.action);
  ok(nHist.includes('Aviso de conclusão enviado') && nHist.includes('Aviso de conclusão: ciente'), 'aviso e "Ciente" ficam no histórico da tarefa');
  // Alertas configurados na tarefa (nenhum por padrão): eventos escolhidos na criação, para quem foi escolhido
  {
    const tz = d => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(d);
    const tomorrow = tz(new Date(Date.now() + 86400e3));
    const ricId = (await ricardo('GET', '/auth/me')).data.user.id;
    const base = { project_id: 1, title: 'Teste alertas da tarefa', description: 'x', assignee_id: 4, due_date: tomorrow, priority: 'media', proof_type: 'nenhuma' };
    const nTasks = (await ricardo('GET', '/tasks')).data.length;
    ok((await ricardo('POST', '/tasks', { ...base, alerts: { events: ['status'], user_ids: [99999] } })).status === 400
      && (await ricardo('GET', '/tasks')).data.length === nTasks, 'alertas com pessoa fora da lista: recusado e a tarefa não é criada');
    ok((await ricardo('POST', '/tasks', { ...base, alerts: { events: ['status'], user_ids: [] } })).status === 400 && (await ricardo('GET', '/tasks')).data.length === nTasks, 'alertas com evento e sem quem recebe: recusado');
    const plain = await ricardo('POST', '/tasks', base);
    ok(plain.status === 201 && (await ricardo('GET', `/tasks/${plain.data.id}/alerts-config`)).data.users.length === 0, 'sem marcar nada: tarefa criada sem alertas (padrão)');
    const wt = await ricardo('POST', '/tasks', { ...base, alerts: { events: ['status', 'prazo', 'avanco', 'alteracao'], due_days: 3, user_ids: [ricId] } });
    const cfg = (await ricardo('GET', `/tasks/${wt.data.id}/alerts-config`)).data;
    ok(wt.status === 201 && cfg.users.length === 1 && cfg.users[0].id === ricId && cfg.events.length === 4 && cfg.due_days === 3 && cfg.can_edit, 'alertas escolhidos na criação ficam gravados na tarefa');
    const mine = () => ricardo('GET', '/alerts').then(r => r.data.filter(x => x.task_id === wt.data.id));
    ok((await mine()).some(x => x.kind === 'prazo' && x.kind_label === 'Prazo em 1 dia(s)' && x.tone === 'atencao'), 'prazo dentro dos dias escolhidos: alerta de prazo');
    ok((await mine()).filter(x => x.kind === 'prazo').length === 1, 'alerta de prazo não se repete');
    await marcos('POST', `/tasks/${wt.data.id}/progress`, { progress: 50, ...SD });
    let al = await mine();
    ok(al.some(x => x.kind === 'avanco' && x.kind_label === 'Avanço: 50%' && x.sender_name.startsWith('Marcos')) && al.some(x => x.kind === 'status' && x.kind_label === 'Status: Em andamento'), 'avanço e mudança de status avisam quem foi escolhido');
    await marcos('POST', `/tasks/${wt.data.id}/progress`, { progress: 60 });
    al = await mine();
    ok(al.filter(x => x.kind === 'avanco').length === 1 && al.some(x => x.kind_label === 'Avanço: 60%'), 'avisos do mesmo tipo não se acumulam: o mais recente substitui');
    ok(!(await marcos('GET', '/alerts')).data.some(x => x.task_id === wt.data.id), 'quem não foi escolhido não recebe');
    await ricardo('POST', `/tasks/${wt.data.id}/assignee`, { assignee_id: 1 }).catch(() => null);
    ok(!(await mine()).some(x => x.kind === 'alteracao'), 'a própria ação não avisa quem a fez');
    ok((await marcos('PUT', `/tasks/${wt.data.id}/alerts-config`, { events: ['status'], user_ids: [4] })).status === 403, 'só quem gerencia a tarefa altera os alertas');
    ok((await ricardo('PUT', `/tasks/${wt.data.id}/alerts-config`, { events: [], user_ids: [] })).data.users.length === 0, 'alertas removidos');
    ok((await ricardo('POST', '/alerts/seen-all')).status === 200 && (await ricardo('GET', '/alerts')).data.length === 0, '"Ciente em todos" limpa os avisos');
    const wHist = (await ricardo('GET', `/tasks/${wt.data.id}`)).data.history.map(h => h.action);
    ok(wHist.includes('Alertas da tarefa configurados') && wHist.includes('Alertas da tarefa removidos'), 'configuração dos alertas fica no histórico');
  }
  // Espaço e uso (Configurações): só administradores
  {
    const st = await ana('GET', '/settings/storage');
    ok(st.status === 200 && st.data.db_bytes > 0 && Number.isInteger(st.data.files_count) && Array.isArray(st.data.areas) && st.data.history.length >= 1, 'espaço: banco, fotos/anexos e histórico diário');
    ok(st.data.disk === null || (st.data.disk.total > 0 && st.data.disk.used <= st.data.disk.total && ['ok', 'atencao', 'critico'].includes(st.data.disk.level)), 'espaço: disco com total, usado e faixa');
    ok(st.data.areas.reduce((n, a) => n + a.bytes, 0) === st.data.files_bytes, 'espaço: áreas somam o total de fotos/anexos');
    ok((await ricardo('GET', '/settings/storage')).status === 403 && (await ricardo('GET', '/settings/storage/github')).status === 403, 'espaço: só administrador vê');
  }
  // Charão: reações às telas ligadas por padrão; cada pessoa desliga/liga em Minha conta
  ok((await ricardo('GET', '/auth/me')).data.user.charao_reactions === 1, 'Charão: reações às telas ligadas por padrão');
  ok((await ricardo('PUT', '/me/prefs', { charao_reactions: false })).data.charao_reactions === 0 && (await ricardo('GET', '/auth/me')).data.user.charao_reactions === 0, 'Charão: pessoa desliga as reações');
  ok((await ricardo('PUT', '/me/prefs', { charao_reactions: true })).data.charao_reactions === 1, 'Charão: pessoa religa as reações');
  t = (await ricardo('POST', `/tasks/${tid}/actions/approve`, { comment: 'Ok' })).data;
  ok(t.status === 'concluida' && t.on_time === true, 'gestor aprova; entrega no prazo');
  const actions = t.history.map(h => h.action);
  // Responsável do projeto também confere as entregas dos colaboradores no projeto (além do líder da pessoa)
  {
    const camId = (await ana('GET', '/users/directory')).data.find(u => u.name.startsWith('Camila')).id;
    await ana('PUT', '/projects/1', { lead_id: camId });
    const lt = (await ricardo('POST', '/tasks', { project_id: 1, title: 'Conferência pelo responsável do projeto', description: 'Teste', assignee_id: 4, priority: 'media', proof_type: 'nenhuma', due_date: '2099-06-30' })).data.id;
    await marcos('POST', `/tasks/${lt}/actions/submit`, SD);
    const lv = await camila('GET', `/tasks/${lt}`);
    ok(lv.status === 200 && lv.data.can.review === true && lv.data.project_lead_name?.startsWith('Camila'), 'responsável do projeto vê e pode conferir a entrega do colaborador');
    ok((await ricardo('GET', `/tasks/${lt}`)).data.can.review === true, 'o líder da pessoa continua conferindo');
    ok((await camila('POST', `/tasks/${lt}/actions/approve`, { comment: 'Conferido pelo responsável do projeto' })).data.status === 'concluida', 'responsável do projeto aprova a entrega');
    // Fila "Para conferir" do Meu painel: equipe do líder e projetos em que é responsável
    const lt2 = (await ricardo('POST', '/tasks', { project_id: 1, title: 'Fila de conferência', description: 'Teste', assignee_id: 4, priority: 'media', proof_type: 'nenhuma', due_date: '2099-06-30', start_date: '2099-06-01' })).data.id;
    await marcos('POST', `/tasks/${lt2}/actions/submit`, SD);
    const qCam = (await camila('GET', '/review-queue')).data, qRic = (await ricardo('GET', '/review-queue')).data;
    ok(qCam.some(t => t.id === lt2 && t.group === 'projeto') && qRic.some(t => t.id === lt2 && t.group === 'equipe'), 'Para conferir: aparece para o líder (equipe) e para o responsável do projeto');
    ok(!(await marcos('GET', '/review-queue')).data.some(t => t.id === lt2), 'Para conferir: quem entregou não vê a própria entrega');
    ok((await camila('POST', `/tasks/${lt2}/actions/return`, { comment: 'Ajustar' })).data.status === 'em_andamento' && !(await camila('GET', '/review-queue')).data.some(t => t.id === lt2), 'devolvida pela fila sai da lista');
    await ana('PUT', '/projects/1', { lead_id: 2 });
    ok((await camila('GET', `/tasks/${lt}`)).status === 404, 'deixando de ser responsável do projeto, deixa de conferir');
  }
  ok(['Tarefa criada', 'Enviada para conferência', 'Devolvida para ajustes', 'Conferência aprovada — tarefa concluída'].every(a => actions.includes(a)), 'histórico registra criação, envio, devolução e conclusão');
  ok(t.history.every(h => h.user_name && h.created_at), 'histórico registra usuário, data e hora');
  const fileId = t.files[0].id;
  ok((await fetch(`${BASE}/api/files/${fileId}`)).status === 401, 'imagens exigem autenticação');
  ok((await camila('GET', `/files/${fileId}`)).status === 404, 'imagens respeitam permissão do projeto');

  console.log('Alterações rastreadas');
  const t2 = (await ricardo('POST', '/tasks', { project_id: 1, title: 'Prazo', description: 'Teste de prazo', assignee_id: 5, due_date: '2099-02-01' })).data.id;
  const reason1 = (await ricardo('GET', '/settings/reasons')).data[0].id;
  const upd = (await ricardo('PATCH', `/tasks/${t2}`, { due_date: '2099-03-01', assignee_id: 4, reschedule_reason_id: reason1 })).data;
  ok(upd.history.some(h => h.action.startsWith('Prazo reagendado') && h.details.includes('01/03/2099')), 'mudança de prazo registrada');
  ok(upd.history.some(h => h.action === 'Responsável alterado'), 'mudança de responsável registrada');
  ok((await ricardo('PATCH', `/tasks/${t2}`, { assignee_id: 6 })).status === 400, 'responsável sem acesso ao projeto é recusado');

  console.log('Relatórios e lista de campo');
  for (const [type, id] of [['projeto', 1], ['usuario', 4], ['equipe', 2], ['geral', null]]) {
    for (const level of ['resumo', 'detalhado', 'completo']) {
      const r = await ana('GET', `/reports?type=${type}&level=${level}${id ? `&id=${id}` : ''}`);
      ok(r.status === 200 && r.data.summary.total >= 0 && (level === 'resumo' ? r.data.tasks.length === 0 : true), `relatório ${type}/${level}`);
    }
  }
  ok((await juliana('GET', '/reports?type=projeto&id=1&level=resumo')).status === 404, 'relatório respeita restrição de projeto');
  const flp = (await ricardo('GET', '/field-list?project=1')).data;
  ok(flp.tasks.length > 0 && flp.tasks.every(x => x.eff_status !== 'concluida'), 'lista de campo do projeto (sem concluídas)');
  const flu = (await ricardo('GET', '/field-list?user=4')).data;
  ok(flu.context.show_project && flu.tasks.length > 0, 'lista de campo do usuário');

  console.log('Subtarefas');
  // ---------- Mais de um responsável ----------
  {
    const felipe = client();
    await felipe('POST', '/auth/login', { email: 'felipe@charao.eng.br', password: PW });
    const totalOf = async () => (await ana('GET', '/dashboard')).data;
    const assignedOf = (d, id) => d.users.find(u => u.id === id)?.stats.assigned || 0;
    const b = await totalOf();
    const base = { project_id: 1, title: 'Tarefa de dois', description: 'Teste de vários responsáveis', assignee_id: 4, due_date: '2099-06-01', start_date: '2026-01-05', proof_type: 'nenhuma' };
    const cr = await ricardo('POST', '/tasks', { ...base, co_assignee_ids: [5, 4, 5] });
    const id = cr.data.id;
    const g = (await ricardo('GET', `/tasks/${id}`)).data;
    ok(cr.status === 201 && g.assignee_id === 4 && g.co_assignees.length === 1 && g.co_assignees[0].id === 5 && g.assignee_names === 'Marcos Silva, Felipe Andrade', 'tarefa criada com dois responsáveis (repetidos são ignorados)');
    ok((await ricardo('POST', '/tasks', { ...base, co_assignee_ids: [6] })).status === 400, 'outro responsável sem acesso ao projeto é recusado');
    const a = await totalOf();
    ok(a.summary.total === b.summary.total + 1 && assignedOf(a, 4) === assignedOf(b, 4) + 1 && assignedOf(a, 5) === assignedOf(b, 5) + 1, 'indicadores: conta para cada responsável e uma vez no total da empresa');
    const ev = (await ana('GET', '/evolution?scope=projeto&id=1')).data;
    ok(ev.people.find(p => p.id === 5)?.series.assigned.at(-1) === (await ana('GET', '/projects/1')).data.people.find(p => p.id === 5).summary.total, 'corrida do projeto igual à tabela por responsável');
    ok((await ana('GET', '/tasks?assignee=5')).data.some(t => t.id === id), 'filtro por responsável encontra pelo segundo responsável');
    const fv = (await felipe('GET', `/tasks/${id}`)).data;
    ok(fv.can?.execute && fv.can.submit && fv.can.progress && !fv.can.review, 'o outro responsável executa e envia, mas não confere');
    ok((await felipe('POST', `/tasks/${id}/progress`, { progress: 40 })).status === 200, 'o outro responsável informa o avanço');
    ok((await felipe('POST', `/tasks/${id}/actions/submit`, {})).data.status === 'aguardando_conferencia', 'a entrega de um vale para todos');
    ok((await marcos('POST', `/tasks/${id}/actions/approve`, {})).status === 403 && (await felipe('POST', `/tasks/${id}/actions/approve`, {})).status === 403, 'nenhum dos responsáveis confere a própria entrega');
    ok((await ricardo('POST', `/tasks/${id}/actions/return`, { comment: 'Ajustar' })).status === 200, 'o líder confere e devolve');
    const own = (await ricardo('POST', '/tasks', { ...base, title: 'Gestor junto', co_assignee_ids: [2] })).data.id;
    await marcos('POST', `/tasks/${own}/actions/submit`, {});
    ok((await ricardo('POST', `/tasks/${own}/actions/approve`, {})).status === 403 && (await ana('POST', `/tasks/${own}/actions/approve`, {})).status === 200, 'gestor que também é responsável não aprova; o administrador aprova');
    await ricardo('PATCH', `/tasks/${id}`, { title: 'Tarefa de dois (editada)' });
    ok((await ricardo('GET', `/tasks/${id}`)).data.co_assignees.length === 1, 'editar outro campo mantém os responsáveis');
    ok((await ricardo('PATCH', `/tasks/${id}`, { co_assignee_ids: [] })).data.co_assignees.length === 0, 'edição só dos outros responsáveis é gravada');
    const noAcc = (await felipe('POST', `/tasks/${id}/progress`, { progress: 50 })).status;
    ok(noAcc === 403 || noAcc === 404, 'quem saiu da tarefa não registra mais a execução');
    const re = await ricardo('POST', `/tasks/${id}/assignee`, { assignee_id: 5, co_assignee_ids: [4] });
    ok(re.status === 200 && re.data.assignee_id === 5 && re.data.co_assignees[0]?.id === 4 && re.data.history.some(h => h.action === 'Responsável alterado' && h.details.includes('Marcos Silva → Felipe Andrade, Marcos Silva')), 'troca de responsáveis com histórico');
    ok((await ricardo('POST', `/tasks/${id}/assignee`, { assignee_id: 5, co_assignee_ids: [4] })).status === 400, 'mesmos responsáveis: nada a alterar');
    ok((await ricardo('POST', `/tasks/${id}/assignee`, { assignee_id: 4 })).data.co_assignees.length === 0, 'outro responsável que vira principal não fica repetido');
    await ricardo('PATCH', `/tasks/${id}`, { co_assignee_ids: [5] });
    const dup = (await ricardo('POST', `/tasks/${id}/duplicate`, { keep_assignees: true })).data.id;
    ok((await ricardo('GET', `/tasks/${dup}`)).data.assignee_names === 'Marcos Silva, Felipe Andrade', 'duplicar mantendo os responsáveis copia todos');
    const rr = await ricardo('POST', '/recurrences', { ...base, title: 'Recorrente de dois', co_assignee_ids: [5], freq: 'semanal', interval: 1, weekdays: [1], start_date: new Date().toISOString().slice(0, 10), end_type: 'ocorrencias', end_count: 3, lead_days: 14 });
    const rg = rr.status < 300 ? (await ricardo('GET', `/recurrences/${rr.data.id}`)).data : {};
    ok(rg.co_assignees?.[0]?.id === 5 && rg.tasks?.length > 0 && rg.tasks.every(t => t.assignee_names === 'Marcos Silva, Felipe Andrade'), 'recorrência passa todos os responsáveis para as ocorrências');
  }

  const mother = (await ricardo('POST', '/tasks', { project_id: 1, title: 'Tarefa com etapas', description: 'Principal', assignee_id: 4, due_date: '2099-05-01', proof_type: 'nenhuma' })).data.id;
  const motherT = (await ricardo('GET', `/tasks/${mother}`)).data;
  ok(motherT.can.add_subtask, 'gestor pode criar subtarefas');
  const s1r = await ricardo('POST', '/tasks', { parent_id: mother, project_id: 3, title: 'Etapa 1', description: 'Primeira etapa', assignee_id: 5, due_date: '2099-04-20', proof_type: 'foto', images: [{ data: tinyPng() }] });
  ok(s1r.status === 201, 'subtarefa criada com imagem de referência');
  const s1 = (await ricardo('GET', `/tasks/${s1r.data.id}`)).data;
  ok(s1.code === `${motherT.code}-01` && s1.project_id === 1 && s1.parent_id === mother, `código e projeto herdados da tarefa principal (${s1.code})`);
  ok(s1.proof_type === 'foto' && s1.files.length === 1 && s1.assignee_name === 'Felipe Andrade', 'subtarefa tem responsável, comprovação e imagens próprios');
  const s2 = (await marcos('POST', '/tasks', { parent_id: mother, title: 'Etapa 2', description: 'Segunda etapa', assignee_id: 4, proof_type: 'nenhuma' })).data.id;
  ok(!!s2, 'responsável pela tarefa principal também pode dividi-la');
  ok((await ricardo('POST', '/tasks', { parent_id: s1.id, title: 'Neta', description: 'x' })).status === 400, 'subtarefa não aceita nova subtarefa');
  ok((await camila('POST', '/tasks', { parent_id: mother, title: 'X', description: 'x' })).status === 404, 'sem acesso ao projeto não cria subtarefa');
  let m = (await ricardo('GET', `/tasks/${mother}`)).data;
  ok(m.subtasks.length === 2 && m.sub_total === 2 && m.history.some(h => h.action === 'Subtarefa adicionada'), 'tarefa principal lista subtarefas e registra no histórico');
  ok((await marcos('POST', `/tasks/${mother}/actions/submit`, SD)).status >= 400 && m.can.auto_from_subtasks && !m.can.start && !m.can.progress, 'principal não vai para conferência com subtarefas pendentes (status e avanço pelas subtarefas)');
  ok((await ricardo('POST', `/tasks/${mother}/actions/conclude`, SD)).status >= 400, 'principal não é concluída com subtarefas pendentes');
  const fel = await login('felipe@charao.eng.br');
  ok((await fel('POST', `/tasks/${s1.id}/actions/submit`, SD)).status === 400, 'subtarefa exige a própria comprovação');
  await fel('POST', `/tasks/${s1.id}/files`, { kind: 'execucao', images: [{ data: tinyPng() }] });
  ok((await fel('POST', `/tasks/${s1.id}/actions/submit`, SD)).data.status === 'aguardando_conferencia', 'subtarefa segue o fluxo de execução e conferência');
  m = (await ricardo('GET', `/tasks/${mother}`)).data;
  ok(m.status === 'em_andamento' && m.progress_pct === 50, 'principal em andamento e avanço pela média das subtarefas (50%)');
  await ricardo('POST', `/tasks/${s1.id}/actions/approve`, SD);
  await marcos('POST', `/tasks/${s2}/actions/submit`, SD);
  await ricardo('POST', `/tasks/${s2}/actions/approve`, SD);
  m = (await ricardo('GET', `/tasks/${mother}`)).data;
  ok(m.sub_done === 2 && m.history.filter(h => h.action === 'Subtarefa concluída').length === 2, 'conclusão das subtarefas registrada na principal');
  ok(m.status === 'aguardando_conferencia' && m.progress_pct === 100 && m.history.some(h => h.details === 'Automático: todas as subtarefas foram concluídas'), 'principal vai sozinha para conferência quando todas as subtarefas são concluídas');
  await ricardo('POST', `/tasks/${mother}/actions/approve`, SD);
  ok((await ricardo('POST', `/tasks/${s1.id}/actions/reopen`, { comment: 'x' })).status === 400, 'subtarefa não reabre com a principal concluída');
  const onlySubs = (await ricardo('GET', '/tasks?nivel=subtarefas')).data;
  ok(onlySubs.length >= 2 && onlySubs.every(t => t.parent_id), 'filtro "somente subtarefas"');
  ok((await ricardo('GET', '/field-list?user=5&include_done=1')).data.tasks.some(t => t.parent_code === motherT.code), 'subtarefas aparecem na lista de campo');

  console.log('Classificação (Grupo/Local/Etapa) e Gantt');
  const np = await ricardo('POST', '/projects', { name: 'Obra Teste Classificação', status: 'em_andamento', client: 'Cliente X', stages: [{ name: 'Fundação' }, { name: 'Bloco A' }] });
  ok(np.status === 201, 'projeto criado com classificações');
  let pj = (await ricardo('GET', `/projects/${np.data.id}`)).data;
  ok(pj.stages.map(s => s.name).join() === 'Geral,Fundação,Bloco A' && pj.stages[0].is_default, 'cada projeto tem "Geral" + as próprias classificações');
  const metaStages = (await ricardo('GET', '/meta')).data.projects.find(p => p.id === np.data.id).stages;
  ok(metaStages.length === 3, 'classificações disponíveis para a lista suspensa');
  const fund = pj.stages.find(s => s.name === 'Fundação').id;
  const geral = pj.stages.find(s => s.is_default).id;
  const otherProjStage = (await ricardo('GET', '/projects/1')).data.stages.find(s => !s.is_default)?.id;
  const tFund = (await ricardo('POST', '/tasks', { project_id: np.data.id, title: 'Estacas', description: 'Cravar estacas', stage_id: fund, start_date: '2099-01-01', due_date: '2099-01-10' })).data.id;
  const tSem = (await ricardo('POST', '/tasks', { project_id: np.data.id, title: 'Sem classe', description: 'Sem classificação' })).data.id;
  ok((await ricardo('GET', `/tasks/${tFund}`)).data.stage_name === 'Fundação', 'tarefa classificada na criação');
  ok((await ricardo('GET', `/tasks/${tSem}`)).data.stage_id === geral, 'sem classificação assume "Geral" automaticamente');
  ok((await ricardo('POST', '/tasks', { project_id: np.data.id, title: 'X', description: 'x', stage_id: otherProjStage })).status === 400, 'classificação de outro projeto é recusada');
  ok((await ricardo('POST', '/tasks', { project_id: np.data.id, title: 'X', description: 'x', start_date: '2099-02-01', due_date: '2099-01-01' })).status === 400, 'início previsto após o prazo é recusado');
  const moved = (await ricardo('PATCH', `/tasks/${tSem}`, { stage_id: fund })).data;
  ok(moved.stage_name === 'Fundação' && moved.history.some(h => h.action === 'Classificação alterada'), 'reclassificação registrada no histórico');
  const sub = (await ricardo('POST', '/tasks', { parent_id: tFund, title: 'Sub', description: 'sub', stage_id: fund })).data.id;
  ok((await ricardo('GET', `/tasks/${sub}`)).data.stage_name === 'Fundação', 'subtarefa também é classificada');
  const filtered = (await ricardo('GET', `/tasks?stage=${fund}`)).data;
  ok(filtered.length === 3 && filtered.every(t => t.stage_id === fund), 'filtro de tarefas por classificação');
  ok((await ricardo('PUT', `/projects/${np.data.id}`, { stages: [{ id: pj.stages[2].id, name: 'Bloco A' }] })).status === 400, 'classificação com tarefas não pode ser removida');
  ok((await ricardo('PUT', `/projects/${np.data.id}`, { stages: [{ id: fund, name: 'Fundações' }, { name: 'Cobertura' }] })).status === 200, 'renomear, adicionar e remover classificação sem tarefas');
  pj = (await ricardo('GET', `/projects/${np.data.id}`)).data;
  ok(pj.stages.map(s => s.name).join() === 'Geral,Fundações,Cobertura' && (await ricardo('GET', `/tasks/${tFund}`)).data.stage_name === 'Fundações', 'tarefas acompanham a classificação renomeada');
  ok((await ricardo('PUT', `/projects/${np.data.id}`, { stages: [{ name: 'Geral' }] })).status === 400, '"Geral" é reservada');
  const rep = (await ricardo('GET', `/reports?type=projeto&id=${np.data.id}&level=detalhado&group=classificacao`)).data;
  ok(rep.by_stage.some(g => g.label === 'Fundações' && g.summary.total + g.summary.uncounted.no_due === 3) && rep.tasks.every(t => t.stage_name === 'Fundações'), 'relatório agrupado por classificação');
  ok(rep.gantt_tasks.length === rep.tasks.length && rep.gantt_tasks.find(t => t.id === tFund).start_date === '2099-01-01', 'relatório traz dados do Gantt');
  const repF = (await ricardo('GET', `/reports?type=projeto&id=${np.data.id}&level=resumo&stage=${geral}`)).data;
  ok(repF.summary.total === 0 && repF.stage_filter.join() === 'Geral', 'relatório filtrado por classificação');
  ok((await ricardo('GET', `/reports?type=geral&level=resumo&gantt=0`)).data.gantt_tasks.length === 0, 'Gantt pode ser desligado');
  ok((await juliana('GET', `/tasks?stage=${fund}`)).data.length === 0, 'filtro por classificação respeita restrição de projeto');
  const fl = (await ricardo('GET', `/field-list?project=${np.data.id}&stage=${fund}`)).data;
  ok(fl.context.stage === 'Fundações' && fl.tasks.length === 3 && fl.tasks.every(t => t.stage_name === 'Fundações'), 'lista de campo por classificação');

  console.log('Reagendamento de prazos e Configurações');
  const reasons = (await marcos('GET', '/settings/reasons')).data;
  ok(reasons.length >= 5 && reasons.every(r => r.active), 'justificativas pré-cadastradas disponíveis a todos os usuários');
  ok((await marcos('PUT', '/settings/reasons', { reasons: [] })).status === 403, 'colaborador não altera as justificativas');
  ok((await marcos('GET', '/meta')).data.can.manage_settings === false && (await ricardo('GET', '/meta')).data.can.manage_settings === true, 'Configurações liberada para gestor e oculta para colaborador');
  const gAll = (await ricardo('GET', '/settings/reasons?all=1')).data;
  const gSave = await ricardo('PUT', '/settings/reasons', { reasons: [...gAll, { name: 'Embargo / fiscalização' }] });
  ok(gSave.status === 200 && gSave.data.some(r => r.name === 'Embargo / fiscalização'), 'gestor altera as justificativas');
  ok((await ana('GET', '/audit')).data.some(a => a.action === 'Justificativas de reagendamento atualizadas' && a.actor_name === 'Ricardo Menezes'), 'alteração do gestor registrada na auditoria');
  const rTask = (await ricardo('POST', '/tasks', { project_id: 1, title: 'Prazo a reagendar', description: 'Teste de reagendamento', assignee_id: 4, due_date: '2099-03-10' })).data.id;
  ok((await ricardo('PATCH', `/tasks/${rTask}`, { due_date: '2099-03-20' })).status === 400, 'alterar prazo sem justificativa é recusado');
  ok((await ricardo('POST', `/tasks/${rTask}/reschedule`, { due_date: '2099-03-20' })).status === 400, 'reagendar exige justificativa');
  ok((await marcos('POST', `/tasks/${rTask}/reschedule`, { due_date: '2099-03-20', reason_id: reasons[0].id })).status === 403, 'responsável colaborador não reagenda (regra de edição mantida)');
  let rt = (await ricardo('POST', `/tasks/${rTask}/reschedule`, { due_date: '2099-03-20', reason_id: reasons[1].id, note: 'Fornecedor atrasou' })).data;
  ok(rt.due_date === '2099-03-20' && rt.reschedule_count === 1 && rt.original_due === '2099-03-10', 'reagendamento registrado (contagem e prazo original)');
  rt = (await ricardo('PATCH', `/tasks/${rTask}`, { due_date: '2099-04-02', reschedule_reason_id: reasons[0].id })).data;
  ok(rt.reschedule_count === 2 && rt.reschedules.length === 2 && rt.reschedules[1].old_due === '2099-03-20', 'reagendamento também pela edição da tarefa');
  ok(rt.history.some(h => h.action === 'Prazo reagendado (2º reagendamento)' && h.details.includes(reasons[0].name)), 'histórico registra o reagendamento com a justificativa');
  const outro = reasons.find(r => /outro/i.test(r.name));
  ok((await ricardo('POST', `/tasks/${rTask}/reschedule`, { due_date: '2099-04-05', reason_id: outro.id })).status === 400, '"Outro motivo" exige observação');
  const noDue = (await ricardo('POST', '/tasks', { project_id: 1, title: 'Sem prazo', description: 'x' })).data.id;
  ok((await ricardo('PATCH', `/tasks/${noDue}`, { due_date: '2099-05-01' })).data.reschedule_count === 0, 'definir o primeiro prazo não é reagendamento');
  ok((await ricardo('GET', '/tasks?due=reagendadas')).data.some(t => t.id === rTask), 'filtro "reagendadas"');
  const rr = (await ricardo('GET', '/reports?type=projeto&id=1&level=detalhado')).data;
  ok(rr.summary.rescheduled >= 1 && rr.reschedules.reasons.length >= 2 && rr.reschedules.tasks.find(t => t.id === rTask).entries.length === 2, 'relatório traz reagendamentos e motivos');
  ok(rr.gantt_tasks.find(t => t.id === rTask).original_due === '2099-03-10', 'Gantt recebe o prazo original');
  // Configurações (administrador)
  const all1 = (await ana('GET', '/settings/reasons?all=1')).data;
  const used = all1.find(r => r.id === reasons[1].id);
  ok(used.use_count >= 1 && all1.some(r => r.use_count === 0), 'contagem de uso da justificativa');
  ok((await ana('PUT', '/settings/reasons', { reasons: all1.filter(r => r.id !== used.id) })).status === 400, 'justificativa já usada não pode ser excluída');
  const edited = [{ ...all1[0], name: 'Chuva / clima' }, { ...used, active: false }, ...all1.slice(2).filter(r => r.id !== used.id), { name: 'Interdição da via de acesso' }];
  const saved = await ana('PUT', '/settings/reasons', { reasons: edited });
  ok(saved.status === 200 && saved.data.some(r => r.name === 'Interdição da via de acesso') && !saved.data.find(r => r.id === used.id).active, 'renomear, inativar e incluir justificativas');
  ok(!(await marcos('GET', '/settings/reasons')).data.some(r => r.id === used.id), 'justificativa inativa some da lista suspensa');
  ok((await ricardo('GET', `/tasks/${rTask}`)).data.reschedules[0].reason_name === reasons[1].name, 'histórico preserva o texto original da justificativa');
  ok((await ricardo('POST', `/tasks/${rTask}/reschedule`, { due_date: '2099-04-09', reason_id: used.id })).status === 400, 'justificativa inativa não pode ser usada');

  console.log('Indicadores de prazo e repactuação');
  const rsn = (await ricardo('GET', '/settings/reasons')).data[0].id;
  const np2 = (await ricardo('POST', '/projects', { name: 'Obra Indicadores', status: 'em_andamento', client: 'Cliente Y' })).data.id;
  const mk = async (title, due) => (await ricardo('POST', '/tasks', { project_id: np2, title, description: title, assignee_id: 2, due_date: due })).data.id;
  const tPrev = await mk('Preventiva', '2099-06-10');
  await ricardo('POST', `/tasks/${tPrev}/reschedule`, { due_date: '2099-06-20', reason_id: rsn });
  const tCorr = await mk('Corretiva ainda atrasada', '2020-01-10');
  await ricardo('POST', `/tasks/${tCorr}/reschedule`, { due_date: '2020-02-10', reason_id: rsn }); // vencido → corretiva; segue vencido
  const tChr = await mk('Crônica', '2099-01-01');
  for (const d of ['2099-01-05', '2099-01-09', '2099-01-12']) await ricardo('POST', `/tasks/${tChr}/reschedule`, { due_date: d, reason_id: rsn });
  const tOk = await mk('Sem repactuação', '2099-01-01');
  let x = (await ricardo('GET', `/tasks/${tPrev}`)).data;
  ok(x.reschedules[0].kind === 'preventiva' && x.reschedules_preventive === 1 && x.late_episodes === 0, 'reagendamento antes do vencimento = preventivo (sem atraso)');
  x = (await ricardo('GET', `/tasks/${tCorr}`)).data;
  ok(x.reschedules[0].kind === 'corretiva' && x.reschedules_corrective === 1, 'reagendamento com prazo vencido = corretivo');
  ok(x.late_episodes === 2 && x.ever_late, 'episódios de atraso: repactuação corretiva + atraso atual = 2');
  ok((await ricardo('GET', `/tasks/${tChr}`)).data.chronic === true, 'tarefa reagendada 3x é crônica (limite padrão 3)');
  ok(x.original_due === '2020-01-10' && (await ricardo('GET', `/tasks/${tPrev}`)).data.days_added === 10, 'prazo original e dias acrescidos');
  const ps = (await ricardo('GET', `/projects/${np2}`)).data.summary;
  ok(ps.with_due === 4 && ps.rescheduled === 3 && ps.reschedule_rate === 75, `taxa de repactuação (${ps.reschedule_rate}%)`);
  ok(ps.preventive === 4 && ps.corrective === 1 && ps.corrective_pct === 20, 'preventivas × corretivas');
  ok(ps.ever_late === 1 && ps.late_rate === 25 && ps.late_episodes === 2, 'taxa de atraso (alguma vez) e episódios');
  ok(ps.chronic === 1 && ps.reschedule_dist.r0 === 1 && ps.reschedule_dist.r1 === 2 && ps.reschedule_dist.r3 === 1, 'distribuição 0/1/2/3+ e crônicas');
  // Pontualidade real × repactuada: entrega após o prazo original e antes do prazo vigente
  const tReal = await mk('Pontualidade', '2020-03-01');
  await ricardo('POST', `/tasks/${tReal}/reschedule`, { due_date: '2099-03-01', reason_id: rsn });
  await ricardo('POST', `/tasks/${tReal}/actions/submit`, SD); // responsável = Ricardo (mk)
  x = (await ricardo('GET', `/tasks/${tReal}`)).data;
  ok(x.on_time === true && x.on_time_original === false, 'entrega no prazo repactuado, mas fora do prazo original');
  ok((await ricardo('GET', '/tasks?due=ja_atrasadas')).data.some(t => t.id === tCorr) && !(await ricardo('GET', '/tasks?due=ja_atrasadas')).data.some(t => t.id === tPrev), 'filtro "ficaram atrasadas"');
  ok((await ricardo('GET', '/tasks?due=corretivas')).data.every(t => t.reschedules_corrective > 0), 'filtro "repactuadas após atraso"');
  ok((await ricardo('GET', '/tasks?due=cronicas')).data.some(t => t.id === tChr), 'filtro "crônicas"');
  // Concluída com atraso: entrega após o prazo vigente
  const tLateDone = await mk('Concluída com atraso', '2020-05-01');
  await ricardo('POST', `/tasks/${tLateDone}/actions/conclude`, SD);
  const lateDone = (await ricardo('GET', '/tasks?due=concluidas_atraso')).data;
  ok(lateDone.some(t => t.id === tLateDone && t.days_late > 0) && lateDone.every(t => t.status === 'concluida' && t.on_time === false), 'filtro "concluídas com atraso"');
  ok(!lateDone.some(t => t.id === tOk), 'tarefas no prazo não entram no filtro de concluídas com atraso');
  const dash = (await ricardo('GET', '/dashboard')).data;
  ok(dash.trend.length === 6 && dash.summary.late_rate !== undefined && dash.deadline_watch.length > 0, 'dashboard com indicadores, evolução mensal e tarefas em atenção');
  const urep = (await ricardo('GET', `/reports?type=projeto&id=${np2}&level=detalhado`)).data;
  ok(urep.trend.length === 6 && urep.reschedules.tasks.find(t => t.id === tCorr).entries[0].kind === 'corretiva', 'relatório com evolução mensal e tipo de repactuação');
  ok((await ricardo('GET', `/users/2`)).data.stats.behavior.some(l => l.includes('Repactuou')), 'resumo de comportamento comenta a repactuação');
  // Limite de crônica configurável (gestor/admin)
  ok((await marcos('PUT', '/settings/general', { chronic_reschedule_threshold: 2 })).status === 403, 'colaborador não altera o limite de crônica');
  ok((await ricardo('PUT', '/settings/general', { chronic_reschedule_threshold: 1 })).status === 400, 'limite inválido é recusado');
  ok((await ricardo('PUT', '/settings/general', { chronic_reschedule_threshold: 4 })).data.chronic_reschedule_threshold === 4, 'gestor altera o limite de crônica');
  ok((await ricardo('GET', `/tasks/${tChr}`)).data.chronic === false, 'com limite 4, a tarefa reagendada 3x deixa de ser crônica');
  await ricardo('PUT', '/settings/general', { chronic_reschedule_threshold: 3 });
  // Situação dos projetos (Projetos → Resumo)
  const hl = (await ricardo('GET', '/projects')).data;
  ok(hl.filter(p => p.kind !== 'interno').every(p => ['critico', 'atencao', 'no_rumo', 'nao_iniciado', 'sem_prazo'].includes(p.health.level)) && hl.filter(p => p.kind === 'interno').every(p => p.health === null), 'projetos trazem a situação; áreas internas não');
  ok((await ricardo('PUT', '/settings/general', { health_gap_attention: 25 })).status === 400, 'limite de Atenção não pode passar o de Crítico');
  ok((await marcos('PUT', '/settings/general', { health_idle_days: 5 })).status === 403, 'colaborador não altera os limites da situação');
  {
    const { projectHealth } = await import('../server/services/project-health.js');
    const lim = { gap_critical: 20, gap_attention: 10, slip_critical: 15, late_pct: 15, idle_days: 10 };
    const P = { start_date: '2026-01-01', end_date: '2026-04-11', status: 'em_andamento' };
    const run = (pct, sc = null, late = 0, last = '2026-02-19', p = P) => projectHealth(p, { total: 20, completion_pct: pct, late }, sc, last, lim, '2026-02-20');
    ok(run(50).level === 'no_rumo' && run(50).expected === 50, 'metade do prazo espera 50% e fica no rumo');
    ok(run(41).level === 'no_rumo' && run(40).level === 'atencao' && run(31).level === 'atencao' && run(30).level === 'critico', 'limites de 10 e 20 pontos abaixo do esperado');
    ok(run(50, { end: '2026-04-26' }).level === 'atencao' && run(50, { end: '2026-04-27' }).level === 'critico', 'fim previsto depois do prazo: até 15 dias é atenção, acima é crítico');
    const over = run(95, { end: '2026-02-01' }, 0, '2026-02-19', { ...P, end_date: '2026-02-10' });
    ok(over.level === 'atencao' && over.reasons[0].kind === 'vencido' && over.slip === 10, 'prazo vencido com pendência conta os dias até hoje');
    ok(run(50, null, 3).level === 'no_rumo' && run(50, null, 4).level === 'atencao', 'mais de 15% de tarefas atrasadas é atenção');
    ok(run(50, null, 0, '2026-02-10').level === 'atencao' && run(50, null, 0, '2026-02-11').level === 'no_rumo', '10 dias sem atualização é atenção');
    ok(run(50, null, 0, '2026-02-19', { status: 'em_andamento' }).level === 'sem_prazo', 'projeto sem datas fica sem prazo definido');
    const ns = run(0, null, 9, '2026-01-01', { ...P, start_date: '2026-03-02', not_started: true });
    ok(ns.level === 'nao_iniciado' && !ns.reasons.length && ns.expected === null && ns.starts_in === 10, 'projeto não iniciado não é avaliado e mostra em quantos dias começa');
  }

  console.log('Início do projeto: empurrar as datas e o que conta nos indicadores');
  {
    const mkP = async (name, extra = {}) => (await ricardo('POST', '/projects', { name, client: 'Cliente Início', status: 'em_andamento', member_ids: [4], ...extra })).data.id;
    const P = await mkP('Obra Início', { start_date: '2026-03-02', end_date: '2026-06-30' });
    const mkT = async (title, start_date, due_date, extra = {}) => (await ricardo('POST', '/tasks', { project_id: P, title, description: title, assignee_id: 4, priority: 'media', proof_type: 'nenhuma',
      start_date: start_date || undefined, due_date: due_date || undefined, ...extra })).data.id;
    const get = async id => (await ricardo('GET', `/tasks/${id}`)).data;
    const put = b => ricardo('PUT', `/projects/${P}`, b);
    const prev = async d => (await ricardo('GET', `/projects/${P}/start-preview?start=${d}`)).data;
    const solo = await mkT('Sem avanço', '2026-03-02', '2026-03-06');
    const main = await mkT('Principal', '2026-03-09', '2026-03-13');
    const s1 = await mkT('Sub com avanço', '2026-03-09', '2026-03-10', { parent_id: main });
    const s2 = await mkT('Sub sem avanço', '2026-03-11', '2026-03-13', { parent_id: main });
    const folga = await mkT('Principal com folga', '2026-03-09', '2026-03-20');
    const sf = await mkT('Sub da folga', '2026-03-09', '2026-03-12', { parent_id: folga });
    const semPrazo = await mkT('Sem datas', null, null);
    const cl = (await ricardo('POST', '/tasks', { project_id: P, task_type: 'checklist', title: 'Check-list', description: 'x', assignee_id: 4, start_date: '2026-03-16',
      items: [{ text: 'Item 1', start_date: '2026-03-16', due_date: '2026-03-17' }, { text: 'Item 2', due_date: '2026-03-20' }] })).data.id;
    const base = (await ricardo('GET', `/projects/${P}`)).data;
    ok(base.summary.total === 7 && base.summary.uncounted.no_due === 1 && base.tasks.length === 8, 'atividade sem prazo fica na lista e fora dos indicadores');
    await marcos('POST', `/tasks/${s1}/actions/start`, {});
    ok((await get(s1)).status === 'em_andamento', 'subtarefa iniciada (preparo)');

    const pv = await prev('2026-03-16');
    ok(pv.work_days === 10 && pv.total === 5 && pv.kept.progress === 2 && pv.kept.undated === 1, `prévia: o que anda e o que fica (${pv.work_days}, ${pv.total}, ${JSON.stringify(pv.kept)})`);
    ok(pv.moves.some(m => m.id === s2 && m.new_start === '2026-03-25' && m.new_due === '2026-03-27') && pv.end_new === '2026-07-14', 'prévia mostra as novas datas e o novo término do projeto');
    ok((await get(solo)).start_date === '2026-03-02', 'a prévia não altera nada');
    ok((await marcos('GET', `/projects/${P}/start-preview?start=2026-03-16`)).status === 403, 'colaborador não vê a prévia');
    ok((await put({ start_date: '2026-03-03' })).status === 200 && (await get(solo)).start_date === '2026-03-02', 'sem a resposta Sim, as atividades não mudam');
    ok((await put({ start_date: '2026-03-02', shift_tasks: 'nao' })).status === 200 && (await get(solo)).start_date === '2026-03-02', 'resposta Não: só o início do projeto muda');

    ok((await put({ start_date: '2026-03-16', end_date: pv.end_new, shift_tasks: 'sim' })).status === 200, 'resposta Sim: início alterado e datas empurradas');
    const a = await get(solo), b = await get(s1), c = await get(s2), m = await get(main), k = await get(cl);
    ok(a.start_date === '2026-03-16' && a.due_date === '2026-03-20', 'atividade sem avanço anda com a mesma duração');
    ok(b.start_date === '2026-03-09' && b.due_date === '2026-03-10', 'subtarefa com avanço fica como está');
    ok(c.start_date === '2026-03-25' && c.due_date === '2026-03-27' && m.start_date === '2026-03-09' && m.due_date === '2026-03-27', 'subtarefa sem avanço anda e a principal acompanha');
    ok((await get(folga)).due_date === '2026-04-06' && (await get(sf)).due_date === '2026-03-26', 'principal que anda junto mantém a folga depois da última subtarefa');
    ok(k.due_date === '2026-04-06', `check-list anda com os itens (${k.due_date})`);
    ok(k.checklist.items[0].start_date === '2026-03-30' && k.checklist.items[1].due_date === k.due_date, 'itens do check-list andam junto');
    ok(a.reschedule_count === 0 && !a.original_due && a.history.some(h => h.action === 'Datas ajustadas pelo início do projeto'), 'não conta como reagendamento e fica no histórico');
    ok((await get(semPrazo)).due_date === null, 'atividade sem datas continua sem datas');
    const sch = (await ricardo('GET', `/projects/${P}`)).data.schedule;
    ok(sch.net_days === 0 && sch.end === sch.end_original, 'mudar o início não vira atraso no prazo do projeto');
    // Reagendada antes da mudança do início: o prazo original passa a ser o novo
    const rsn = (await ricardo('GET', '/reschedule-reasons')).data?.find?.(r => !/outro/i.test(r.name))?.id || 1;
    await ricardo('POST', `/tasks/${solo}/reschedule`, { due_date: '2026-03-25', reason_id: rsn });
    ok((await get(solo)).original_due === '2026-03-20', 'reagendada depois: o original é o prazo já movido');
    ok((await put({ start_date: '2026-03-02', end_date: '2026-06-30', shift_tasks: 'sim' })).status === 200 && (await get(s2)).start_date === '2026-03-11' && (await get(s2)).due_date === '2026-03-13', 'voltar o início devolve as datas');
    const back = await get(solo);
    ok(back.due_date === '2026-03-11' && !back.original_due && back.reschedule_count === 1, 'histórico de reagendamento preservado, prazo original refeito');
    ok((await put({ start_date: '2026-12-01', end_date: '2026-06-30', shift_tasks: 'sim' })).status === 400 && (await get(s2)).start_date === '2026-03-11', 'início depois do término é recusado sem mover nada');

    // Dependência: antecipar não coloca a sucessora antes da predecessora que ficou
    const P2 = await mkP('Obra Início Dep', { start_date: '2026-03-16' });
    const mk2 = async (t, s, d) => (await ricardo('POST', '/tasks', { project_id: P2, title: t, description: t, assignee_id: 4, priority: 'media', proof_type: 'nenhuma', start_date: s, due_date: d })).data.id;
    const d1 = await mk2('Predecessora', '2026-03-16', '2026-03-20'), d2 = await mk2('Sucessora', '2026-03-23', '2026-03-25');
    const dep = await ricardo('POST', '/dependencies', { pred: `t:${d1}`, succ: `t:${d2}` });
    ok(dep.status < 300, `dependência criada (preparo) ${dep.status} ${JSON.stringify(dep.data)}`);
    await marcos('POST', `/tasks/${d1}/actions/start`, {});
    await ricardo('PUT', `/projects/${P2}`, { start_date: '2026-03-02', shift_tasks: 'sim' });
    ok((await get(d1)).due_date === '2026-03-20' && (await get(d2)).start_date === '2026-03-23', 'antecipação respeita a predecessora que já começou');

    // Projeto não iniciado: aparece nas listas, não conta nos indicadores nem como atrasado
    const P3 = await mkP('Obra Não Iniciada', { status: 'planejamento', start_date: '2020-01-06' });
    const n1 = (await ricardo('POST', '/tasks', { project_id: P3, title: 'Vencida', description: 'x', assignee_id: 4, priority: 'media', proof_type: 'nenhuma', start_date: '2020-01-06', due_date: '2020-01-10' })).data.id;
    const dash0 = (await ricardo('GET', '/dashboard')).data.summary;
    let g = (await ricardo('GET', `/projects/${P3}`)).data;
    ok(g.not_started && g.summary.total === 0 && g.summary.uncounted.not_started === 1 && g.tasks.length === 1 && g.tasks[0].eff_status === 'aberta', 'projeto em planejamento sem avanço não conta e nada fica atrasado');
    ok((await ricardo('GET', '/projects')).data.find(p => p.id === P3).health.level === 'nao_iniciado', 'situação "Não iniciado" no Resumo');
    await ricardo('PUT', `/projects/${P3}`, { status: 'em_andamento' });
    g = (await ricardo('GET', `/projects/${P3}`)).data;
    ok(!g.not_started && g.summary.total === 1 && g.summary.late === 1 && (await ricardo('GET', '/dashboard')).data.summary.late === dash0.late + 1, 'em andamento com início no passado volta a contar');
    await ricardo('PUT', `/projects/${P3}`, { start_date: '2099-01-05' });
    ok((await ricardo('GET', `/projects/${P3}`)).data.not_started, 'início no futuro: não iniciado');
    await marcos('POST', `/tasks/${n1}/actions/start`, {});
    g = (await ricardo('GET', `/projects/${P3}`)).data;
    ok(!g.not_started && g.summary.late === 1, 'a primeira atividade com avanço inicia o projeto');
  }

  console.log('Organização por dia, semana e mês');
  const npP = (await ricardo('POST', '/projects', { name: 'Obra Períodos', status: 'em_andamento', client: 'Cliente Z' })).data.id;
  for (const [t, d] of [['Seg', '2099-06-01'], ['Dom', '2099-06-07'], ['Seg seguinte', '2099-06-08'], ['Julho', '2099-07-02'], ['Sem prazo', '']]) {
    await ricardo('POST', '/tasks', { project_id: npP, title: t, description: t, due_date: d || undefined });
  }
  const rw = (await ricardo('GET', `/reports?type=projeto&id=${npP}&level=detalhado&group=semana`)).data;
  ok(rw.by_period.map(g => g.key).join() === '2099-06-01,2099-06-08,2099-06-29,9999', `semanas de segunda a domingo (${rw.by_period.map(g => g.key).join()})`);
  ok(rw.by_period[0].summary.total === 2 && rw.by_period.at(-1).label === 'Sem prazo', 'agrupamento semanal com "Sem prazo" por último');
  ok(rw.tasks.map(t => t.due_date || '-').join() === '2099-06-01,2099-06-07,2099-06-08,2099-07-02,-', 'tarefas em ordem cronológica do prazo');
  const rm = (await ricardo('GET', `/reports?type=projeto&id=${npP}&level=resumo&group=mes`)).data;
  ok(rm.by_period.map(g => g.label).join('|') === 'Junho de 2099|Julho de 2099|Sem prazo' && rm.by_period[0].summary.total === 3, 'agrupamento mensal');
  const rd = (await ricardo('GET', `/reports?type=projeto&id=${npP}&level=resumo&group=dia`)).data;
  ok(rd.by_period.length === 5 && rd.by_period[0].label.startsWith('Seg,'), 'agrupamento diário com dia da semana');
  ok((await ricardo('GET', `/reports?type=projeto&id=${npP}&level=resumo&group=quinzena`)).status === 400, 'organização inválida é recusada');
  const flw = (await ricardo('GET', `/field-list?project=${npP}&org=semana`)).data;
  ok(flw.context.org === 'semana' && flw.tasks[0].period_label.startsWith('Semana de 01/06') && flw.tasks.at(-1).period_label === 'Sem prazo', 'lista de campo organizada por semana');

  console.log('Cancelamento e exclusão de tarefas');
  const npC = (await ricardo('POST', '/projects', { name: 'Obra Cancelamentos', status: 'em_andamento', client: 'Cliente C' })).data.id;
  const mkC = async (title, extra = {}) => (await ricardo('POST', '/tasks', { project_id: npC, title, description: title, assignee_id: 2, due_date: '2020-01-01', ...extra })).data.id;
  const cA = await mkC('Atrasada a cancelar');
  let sumBefore = (await ricardo('GET', `/projects/${npC}`)).data.summary;
  ok(sumBefore.total === 1 && sumBefore.late === 1, 'antes: tarefa conta nos indicadores');
  ok((await marcos('POST', `/tasks/${cA}/cancel`, { reason: 'Duplicada' })).status === 404, 'usuário sem acesso não cancela');
  ok((await ricardo('POST', `/tasks/${cA}/cancel`, { reason: '' })).status === 400, 'cancelamento exige motivo');
  let cT = (await ricardo('POST', `/tasks/${cA}/cancel`, { reason: 'Serviço retirado do escopo pelo cliente' })).data;
  ok(cT.eff_status === 'cancelada' && cT.cancelled_by_name === 'Ricardo Menezes' && cT.cancel_reason.includes('escopo'), 'tarefa cancelada com motivo e responsável');
  ok(cT.history.some(h => h.action === 'Tarefa cancelada'), 'cancelamento registrado no histórico');
  ok(cT.can.reactivate && !cT.can.edit && !cT.can.reschedule, 'tarefa cancelada fica bloqueada (só reativar)');
  ok((await ricardo('PATCH', `/tasks/${cA}`, { title: 'x' })).status === 400, 'não edita tarefa cancelada');
  const sumAfter = (await ricardo('GET', `/projects/${npC}`)).data.summary;
  ok(sumAfter.total === 0 && sumAfter.late === 0, 'cancelada sai dos indicadores do projeto');
  ok(!(await ricardo('GET', '/tasks')).data.some(t => t.id === cA), 'cancelada sai da lista padrão');
  ok((await ricardo('GET', '/tasks?status=cancelada')).data.some(t => t.id === cA && t.eff_status === 'cancelada'), 'filtro "Canceladas"');
  ok(!(await ricardo('GET', `/field-list?project=${npC}`)).data.tasks.some(t => t.id === cA), 'cancelada sai da lista de campo');
  ok((await ricardo('GET', `/reports?type=projeto&id=${npC}&level=detalhado`)).data.summary.total === 0, 'cancelada sai dos relatórios');
  cT = (await ricardo('POST', `/tasks/${cA}/reactivate`, {})).data;
  ok(!cT.cancelled_at && cT.eff_status === 'atrasada' && cT.history.some(h => h.action === 'Tarefa reativada'), 'reativação devolve o status anterior');
  // Principal com subtarefas: cancelamento em cascata
  const cP = await mkC('Principal', { due_date: '2099-01-01' });
  const cS1 = (await ricardo('POST', '/tasks', { parent_id: cP, title: 'Sub 1', description: 'Sub 1' })).data.id;
  const cS2 = (await ricardo('POST', '/tasks', { parent_id: cP, title: 'Sub 2', description: 'Sub 2' })).data.id;
  await ricardo('POST', `/tasks/${cS2}/actions/conclude`, SD);
  await ricardo('POST', `/tasks/${cP}/cancel`, { reason: 'Etapa eliminada do projeto' });
  ok((await ricardo('GET', `/tasks/${cS1}`)).data.cancelled_at && !(await ricardo('GET', `/tasks/${cS2}`)).data.cancelled_at, 'cancelar a principal cancela as subtarefas não concluídas');
  ok((await ricardo('POST', `/tasks/${cS1}/reactivate`, {})).status === 400, 'subtarefa só reativa com a principal ativa');
  // Subtarefa cancelada não trava a conclusão da principal
  const cP2 = await mkC('Principal 2', { due_date: '2099-01-01' });
  const cS3 = (await ricardo('POST', '/tasks', { parent_id: cP2, title: 'Sub 3', description: 'Sub 3' })).data.id;
  await ricardo('POST', `/tasks/${cS3}/cancel`, { reason: 'Não será mais necessária' });
  ok((await ricardo('POST', `/tasks/${cP2}/actions/conclude`, SD)).data.status === 'concluida', 'subtarefa cancelada não impede concluir a principal');
  // Exclusão definitiva
  const dOk = await mkC('Criada por engano', { images: [{ data: tinyPng() }] });
  ok((await ricardo('GET', `/tasks/${dOk}`)).data.can.delete === false, 'gestor não vê a opção de excluir');
  ok((await ricardo('DELETE', `/tasks/${dOk}`, { reason: 'Duplicada' })).status === 403, 'gestor não exclui');
  ok((await ana('GET', `/tasks/${dOk}`)).data.can.delete === true, 'administrador pode excluir tarefa sem execução');
  ok((await ana('DELETE', `/tasks/${dOk}`, { reason: '' })).status === 400, 'exclusão exige motivo');
  const del = await ana('DELETE', `/tasks/${dOk}`, { reason: 'Cadastrada em duplicidade' });
  ok(del.status === 200 && (await ana('GET', `/tasks/${dOk}`)).status === 404, 'tarefa excluída definitivamente');
  ok((await ana('GET', '/audit')).data.some(a => a.action === 'Tarefa excluída definitivamente' && a.details.includes('Cadastrada em duplicidade') && a.details.includes('"imagens":1')), 'exclusão registrada na auditoria com motivo');
  const dExec = await mkC('Com execução', { due_date: '2099-01-01' });
  await ricardo('PATCH', `/tasks/${dExec}/execution`, { exec_description: 'Iniciado o serviço' });
  const blocked = (await ana('GET', `/tasks/${dExec}`)).data.can;
  ok(blocked.delete === false && blocked.delete_blocked.includes('Cancelar'), 'tarefa com execução não pode ser excluída (orienta cancelar)');
  ok((await ana('DELETE', `/tasks/${dExec}`, { reason: 'Teste de bloqueio' })).status === 400, 'servidor recusa excluir tarefa com execução');
  ok((await ana('DELETE', `/tasks/${cP2}`, { reason: 'Teste de bloqueio' })).status === 400, 'servidor recusa excluir tarefa com subtarefas');
  // Exclusão em lote
  const bA = await mkC('Lote A'), bB = await mkC('Lote B'), bP = await mkC('Lote principal');
  const bS = (await ricardo('POST', '/tasks', { parent_id: bP, title: 'Lote sub', description: 'Lote sub' })).data.id;
  ok((await ricardo('POST', '/tasks/bulk-delete', { ids: [bA, bB], reason: 'Teste em lote' })).status === 403, 'exclusão em lote: só administrador');
  ok((await ana('POST', '/tasks/bulk-delete', { ids: [bA], reason: '' })).status === 400, 'exclusão em lote exige motivo');
  const bulk = (await ana('POST', '/tasks/bulk-delete', { ids: [bA, bB, bP, bS, dExec], reason: 'Cadastradas por engano' })).data;
  ok(bulk.deleted === 4 && bulk.blocked.length === 1 && bulk.blocked[0].id === dExec && /Cancelar/.test(bulk.blocked[0].reason)
    && (await ana('GET', `/tasks/${bP}`)).status === 404 && (await ana('GET', `/tasks/${dExec}`)).status === 200, 'exclusão em lote: exclui (subtarefa antes da principal) e devolve as bloqueadas com o motivo');
  ok((await ana('GET', '/audit')).data.some(a => a.action === 'Exclusão de tarefas em lote' && a.details.includes('Cadastradas por engano')), 'exclusão em lote registrada na auditoria');

  console.log('Tarefas recorrentes');
  const TODAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
  const plus = n => new Date(Date.parse(TODAY + 'T00:00:00Z') + n * 86400e3).toISOString().slice(0, 10);
  const wd = d => new Date(Date.parse(d + 'T00:00:00Z')).getUTCDay();
  let nextMon = plus(1); while (wd(nextMon) !== 1) nextMon = plus((Date.parse(nextMon) - Date.parse(TODAY)) / 86400e3 + 1);
  const npR = (await ricardo('POST', '/projects', { name: 'Obra Recorrências', status: 'em_andamento', client: 'Cliente R', stages: [{ name: 'Segurança' }] })).data.id;
  const segStage = (await ricardo('GET', `/projects/${npR}`)).data.stages.find(s => s.name === 'Segurança').id;
  const pv = (await ricardo('POST', '/recurrences/preview', { freq: 'semanal', weekdays: [1, 3], start_date: nextMon, end_type: 'ocorrencias', end_count: 6 })).data;
  ok(pv.description.startsWith('Toda semana: segunda e quarta') && pv.next.length === 6 && pv.total === 6, 'prévia da regra (descrição e próximas datas)');
  ok((await ricardo('POST', '/recurrences', { project_id: npR, title: 'X', description: 'x', freq: 'diaria', start_date: plus(-1), end_type: 'nunca' })).status === 400, '1ª ocorrência no passado é recusada');
  ok((await ricardo('POST', '/recurrences', { project_id: npR, title: 'X', description: 'x', freq: 'diaria', start_date: plus(1), end_type: 'data', end_date: TODAY })).status === 400, 'término antes da 1ª ocorrência é recusado');
  const recW = await ricardo('POST', '/recurrences', { project_id: npR, title: 'Inspeção de segurança (DDS)', description: 'Inspeção semanal de EPIs e andaimes', assignee_id: 2,
    stage_id: segStage, priority: 'alta', proof_type: 'foto', freq: 'semanal', weekdays: [1, 3], start_date: nextMon, end_type: 'ocorrencias', end_count: 6,
    lead_days: 14, duration_days: 1, images: [{ data: tinyPng() }] });
  ok(recW.status === 201, 'recorrência semanal criada');
  let rw2 = (await ricardo('GET', `/recurrences/${recW.data.id}`)).data;
  const expectedW = [...Array(15).keys()].map(plus).filter(d => d >= nextMon && [1, 3].includes(wd(d))).slice(0, 6);
  ok(rw2.tasks.length === expectedW.length && rw2.tasks.map(t => t.due_date).join() === expectedW.join(), `ocorrências criadas até hoje + 14 dias (${rw2.tasks.length})`);
  ok(rw2.tasks.every(t => t.recurrence_id === recW.data.id && /^PRJ-\d{3}-\d{5}$/.test(t.code) && t.stage_name === 'Segurança' && t.priority === 'alta' && t.ref_count === 1), 'ocorrências são tarefas normais com molde, classificação e imagem');
  ok(rw2.description === 'Inspeção semanal de EPIs e andaimes' && rw2.rule_text.startsWith('Toda semana: segunda e quarta'), 'molde e regra preservados separadamente');
  ok(rw2.generated_count === rw2.tasks.length && rw2.next_dates.length > 0 && rw2.active, 'série acompanha quantas foram criadas e as próximas datas');
  const occ = (await ricardo('GET', `/tasks/${rw2.tasks[0].id}`)).data;
  ok(occ.recurrence_title === 'Inspeção de segurança (DDS)' && occ.recurrence_seq === 1 && occ.history.some(h => h.action.includes('automaticamente pela recorrência')), 'tarefa mostra a série de origem e o histórico');
  ok((await ricardo('GET', `/projects/${npR}`)).data.summary.total === rw2.tasks.length, 'ocorrências entram nos indicadores do projeto');
  ok((await ricardo('PUT', `/projects/${npR}`, { stages: [] })).status === 400, 'classificação usada por recorrência não pode ser removida');
  // Término por número de ocorrências: série termina sozinha
  const recD = (await ricardo('POST', '/recurrences', { project_id: npR, title: 'Limpeza diária', description: 'Limpeza do canteiro', freq: 'diaria', start_date: plus(1), end_type: 'ocorrencias', end_count: 3, lead_days: 30 })).data;
  const rd2 = (await ricardo('GET', `/recurrences/${recD.id}`)).data;
  ok(rd2.tasks.length === 3 && !rd2.active && rd2.end_reason === 'Término da recorrência atingido', 'após a última ocorrência, a recorrência encerra sozinha');
  // Mensal ainda fora da antecedência: nada criado agora
  const recM = (await ricardo('POST', '/recurrences', { project_id: npR, title: 'Medição mensal', description: 'Boletim de medição', freq: 'mensal', start_date: plus(40), month_day: 31, end_type: 'nunca', lead_days: 5 })).data;
  const rm2 = (await ricardo('GET', `/recurrences/${recM.id}`)).data;
  ok(recM.generated === 0 && rm2.tasks.length === 0 && rm2.next_dates[0] >= plus(40) && rm2.next_dates[0].slice(0, 7) === plus(40).slice(0, 7) && rm2.active, 'ocorrência só é criada dentro da antecedência configurada');
  // Período: início + N dias úteis ou corridos = término (mensal e anual)
  {
    const isoAdd = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400e3).toISOString().slice(0, 10);
    const dow = d => new Date(Date.parse(d + 'T00:00:00Z')).getUTCDay();
    // Início numa segunda-feira daqui a 2 a 8 semanas, num dia sem feriado nacional por perto (calendário da empresa)
    let st = plus(14); while (dow(st) !== 1) st = isoAdd(st, 1);
    ok((await ricardo('POST', '/recurrences', { project_id: npR, title: 'X', description: 'x', freq: 'mensal', start_date: st, period_days: 0.5, end_type: 'nunca' })).status === 400, 'período: quantidade de dias inválida é recusada');
    ok((await ricardo('POST', '/recurrences', { project_id: npR, title: 'X', description: 'x', freq: 'mensal', start_date: st, period_days: 3, period_day_type: 'x', end_type: 'nunca' })).status === 400, 'período: tipo de dias inválido é recusado');
    const pvC = (await ricardo('POST', '/recurrences/preview', { project_id: npR, freq: 'mensal', start_date: st, period_days: 10, period_day_type: 'corridos', end_type: 'ocorrencias', end_count: 3 })).data;
    ok(pvC.periods?.length === 3 && pvC.periods[0].start === st && pvC.periods[0].due === isoAdd(st, 9) && /\+ 10 dias corridos/.test(pvC.description), 'corridos: início + 10 dias = término no 10º dia');
    const pvU = (await ricardo('POST', '/recurrences/preview', { project_id: npR, freq: 'mensal', start_date: st, period_days: 5, period_day_type: 'uteis', end_type: 'ocorrencias', end_count: 2 })).data;
    const wd = (await ricardo('GET', `/projects/${npR}/plan-dates?start=${st}&days=5`)).data;
    ok(pvU.periods[0].start === st && pvU.periods[0].due === wd.due && pvU.periods[0].due >= isoAdd(st, 4), 'úteis: término igual ao prazo rápido (5 dias úteis)');
    // Início no fim de semana: em dias úteis começa no próximo dia útil
    const sat = isoAdd(st, 5);
    const pvS = (await ricardo('POST', '/recurrences/preview', { project_id: npR, freq: 'mensal', start_date: sat, period_days: 1, period_day_type: 'uteis', end_type: 'ocorrencias', end_count: 1 })).data;
    ok(pvS.periods[0].start > sat && dow(pvS.periods[0].start) !== 0 && dow(pvS.periods[0].start) !== 6 && pvS.periods[0].due === pvS.periods[0].start, 'úteis: início no sábado passa para o próximo dia útil');
    // A antecedência conta do início: início em ~14+ dias com antecedência de 60 já cria a 1ª
    const recP = (await ricardo('POST', '/recurrences', { project_id: npR, title: 'Relatório mensal (período)', description: 'Relatório do período', freq: 'mensal', start_date: st, period_days: 10, period_day_type: 'corridos', end_type: 'ocorrencias', end_count: 2, lead_days: 20 })).data;
    const rp = (await ricardo('GET', `/recurrences/${recP.id}`)).data;
    const t1 = rp.tasks[0];
    ok(recP.generated >= 1 && t1.start_date === st && t1.due_date === isoAdd(st, 9) && rp.has_period && rp.next_periods !== undefined, 'mensal com período: tarefa com início e término calculado');
    const recY = (await ricardo('POST', '/recurrences', { project_id: npR, title: 'Renovação anual', description: 'Renovar licenças', freq: 'anual', start_date: st, period_days: 30, period_day_type: 'corridos', end_type: 'nunca', lead_days: 0 })).data;
    const ry = (await ricardo('GET', `/recurrences/${recY.id}`)).data;
    ok(ry.freq === 'anual' && recY.generated === 0 && ry.next_periods?.[0]?.start === st && ry.next_periods[0].due === isoAdd(st, 29) && ry.next_periods[1]?.start === `${Number(st.slice(0, 4)) + 1}${st.slice(4)}` && /Todo ano, início em/.test(ry.rule_text), 'anual com período (início + 30 dias corridos; repete no ano seguinte)');
    ok((await ricardo('PUT', `/recurrences/${recY.id}`, { period_days: '' })).status === 400, 'editar: não dá para tirar o período (a data da regra é o início)');
    ok((await ricardo('PUT', `/recurrences/${recY.id}`, { period_days: 15, period_day_type: 'uteis' })).status === 200 && (await ricardo('GET', `/recurrences/${recY.id}`)).data.period_days === 15, 'editar: muda a quantidade e o tipo de dias');
    await ricardo('POST', `/recurrences/${recY.id}/end`, { reason: 'teste' });
    await ricardo('POST', `/recurrences/${recP.id}/end`, { reason: 'teste', cancel_future: true });
  }

  // Permissões
  ok((await camila('POST', '/recurrences', { project_id: 1, title: 'X', description: 'x', freq: 'diaria', start_date: plus(1), end_type: 'nunca' })).status === 403, 'sem acesso ao projeto não cria recorrência');
  ok((await camila('GET', `/recurrences/${recW.data.id}`)).status === 404, 'sem acesso ao projeto não vê a recorrência');
  const recMarcos = (await marcos('POST', '/recurrences', { project_id: 1, title: 'Diário de obra', description: 'Preencher diário', assignee_id: 4, freq: 'diaria', workdays_only: true, start_date: plus(1), end_type: 'nunca', lead_days: 3 })).data;
  ok(recMarcos.id && (await ricardo('GET', `/recurrences/${recMarcos.id}`)).data.can_manage, 'colaborador cria recorrência no projeto liberado; gestor pode gerenciá-la');
  ok((await marcos('PUT', `/recurrences/${recW.data.id}`, { title: 'X' })).status === 404 || (await marcos('PUT', `/recurrences/${recW.data.id}`, { title: 'X' })).status === 403, 'colaborador não edita recorrência de outro');
  const md = (await marcos('GET', `/recurrences/${recMarcos.id}`)).data;
  ok(md.tasks.every(t => ![0, 6].includes(wd(t.due_date))), 'somente dias úteis respeitado nas ocorrências');
  // Edição vale para as próximas ocorrências
  const before = rw2.tasks.length;
  const updR = (await ricardo('PUT', `/recurrences/${recW.data.id}`, { title: 'Inspeção de segurança e EPIs', lead_days: 30 })).data;
  ok(updR.tasks.length > before || updR.tasks.length === 6, 'aumentar a antecedência cria as ocorrências que entraram no prazo');
  ok(updR.tasks.slice(0, before).every(t => t.title === 'Inspeção de segurança (DDS)') && updR.tasks.slice(before).every(t => t.title === 'Inspeção de segurança e EPIs'), 'edição não altera ocorrências já criadas');
  ok((await ricardo('PUT', `/recurrences/${recW.data.id}`, { end_type: 'ocorrencias', end_count: 1 })).status === 400, 'não é possível reduzir o total abaixo do já criado');
  // Encerrar com cancelamento das futuras
  const recE = (await ricardo('POST', '/recurrences', { project_id: npR, title: 'Vistoria', description: 'Vistoria', freq: 'diaria', start_date: plus(1), end_type: 'nunca', lead_days: 4 })).data;
  ok((await ricardo('POST', `/recurrences/${recE.id}/end`, {})).status === 400, 'encerrar exige motivo');
  const ended = (await ricardo('POST', `/recurrences/${recE.id}/end`, { reason: 'Vistorias passaram a ser semanais', cancel_future: true })).data;
  ok(!ended.active && ended.cancelled === 4 && ended.tasks.every(t => t.cancelled_at), 'encerrar cancela as ocorrências futuras não iniciadas');
  ok((await ana('GET', '/audit')).data.some(a => a.action === 'Recorrência encerrada'), 'criação e encerramento registrados na auditoria');
  // Trocar a frequência, aplicar às já criadas, reabrir e editar em lote
  {
    const rget = async id => (await ricardo('GET', `/recurrences/${id}`)).data;
    const mk = async b => (await ricardo('POST', '/recurrences', { project_id: npR, description: 'x', assignee_id: 2, end_type: 'nunca', ...b })).data.id;
    const dues = r => r.tasks.filter(t => !t.cancelled_at).map(t => t.due_date);
    const uniq = a => new Set(a).size === a.length;
    // Diária (4 criadas) → semanal, mantendo as já criadas
    const f1 = await mk({ title: 'Freq 1', freq: 'diaria', start_date: plus(1), lead_days: 4 });
    const was = dues(await rget(f1));
    const c1 = (await ricardo('PUT', `/recurrences/${f1}`, { freq: 'semanal', weekdays: [wd(plus(2))], start_from: plus(1) })).data;
    ok(was.length === 4 && c1.applied === 0 && was.every((d, i) => dues(c1)[i] === d) && c1.freq === 'semanal', 'mudar a frequência sem aplicar: as já criadas não mudam');
    ok(c1.next_dates[0] === plus(9) && c1.next_dates[1] === plus(16) && c1.generated_count === 4, 'a nova frequência continua depois da última já criada, sem repetir data');
    // Semanal → outro dia da semana, aplicando às já criadas
    const f2 = await mk({ title: 'Freq 2', freq: 'semanal', weekdays: [wd(plus(3))], start_date: plus(3), lead_days: 12 });
    const c2 = (await ricardo('PUT', `/recurrences/${f2}`, { weekdays: [wd(plus(5))], start_from: plus(1), apply_open: true, priority: 'urgente' })).data;
    ok(c2.applied === 2 && dues(c2).join() === [plus(5), plus(12)].join() && c2.tasks.every(t => t.priority === 'urgente') && c2.next_dates[0] === plus(19), 'aplicando: as não iniciadas vão para as novas datas e a série segue delas', JSON.stringify([c2.applied, dues(c2), c2.next_dates]));
    const h2 = (await ricardo('GET', `/tasks/${c2.tasks[0].id}`)).data;
    ok(h2.history.some(h => h.action === 'Datas ajustadas pela recorrência') && !(h2.reschedules || []).length, 'mudança de data pela recorrência fica no histórico e não conta como reagendamento');
    // Iniciada não muda
    const f3 = await mk({ title: 'Freq 3', freq: 'semanal', weekdays: [wd(plus(3))], start_date: plus(3), lead_days: 12 });
    const t3 = (await rget(f3)).tasks;
    await ricardo('POST', `/tasks/${t3[0].id}/actions/start`, {});
    const st3 = (await ana('GET', `/tasks/${t3[0].id}`)).data.status;
    const c3 = (await ricardo('PUT', `/recurrences/${f3}`, { title: 'Freq 3 nova', weekdays: [wd(plus(5))], start_from: plus(1), apply_open: true })).data;
    ok(st3 === 'aberta' || (c3.tasks[0].title === 'Freq 3' && c3.tasks[0].due_date === plus(3) && c3.applied === 1), 'tarefa iniciada não muda ao aplicar', st3);
    ok(st3 !== 'aberta', 'a tarefa do teste foi mesmo iniciada', st3);
    // Diária → mensal com período, e volta para prazo
    const f4 = await mk({ title: 'Freq 4', freq: 'diaria', start_date: plus(1), lead_days: 0 });
    const c4 = (await ricardo('PUT', `/recurrences/${f4}`, { freq: 'mensal', month_day: 10, period_mode: 'inicio', period_days: 5, period_day_type: 'corridos', start_from: plus(1) })).data;
    ok(c4.has_period && c4.next_dates[0].slice(8) === '10' && c4.next_dates[0] > TODAY, 'diária vira mensal com período');
    const c4b = (await ricardo('PUT', `/recurrences/${f4}`, { period_mode: 'prazo', start_from: plus(1) })).data;
    ok(!c4b.has_period && c4b.freq === 'mensal' && c4b.next_dates[0] === c4.next_dates[0], 'período pode sair da regra quando o modo é informado');
    // Trimestral: mudar só o dia não pula nem repete o ciclo
    const m0 = plus(32).slice(0, 8);
    const f5 = await mk({ title: 'Freq 5', freq: 'mensal', interval: 3, month_day: 10, start_date: `${m0}01`, lead_days: 0 });
    const c5 = (await ricardo('PUT', `/recurrences/${f5}`, { month_day: 5 })).data;
    ok(c5.next_dates[0] === `${m0}05` && c5.rule.interval === 3, 'trimestral: mudar o dia mantém o mesmo mês', c5.next_dates[0]);
    ok((await ricardo('PUT', `/recurrences/${f5}`, { month_day: 6, start_from: plus(-1) })).status === 400, 'nova frequência a partir do passado é recusada');
    // Término menor que as já criadas, ao aplicar
    ok((await ricardo('PUT', `/recurrences/${f2}`, { freq: 'mensal', month_day: Number(plus(5).slice(8)), start_from: plus(1), end_type: 'data', end_date: plus(6), apply_open: true })).status === 400
      && dues(await rget(f2)).join() === [plus(5), plus(12)].join(), 'nova frequência sem datas para as já criadas é recusada e nada muda');
    // Total de ocorrências conta as anteriores à troca
    const f6 = await mk({ title: 'Freq 6', freq: 'diaria', start_date: plus(1), lead_days: 2, end_type: 'ocorrencias', end_count: 5 });
    const c6 = (await ricardo('PUT', `/recurrences/${f6}`, { freq: 'semanal', weekdays: [1], lead_days: 60 })).data;
    ok(c6.tasks.length === 5 && !c6.active && uniq(dues(c6)) && c6.total_planned === 5, 'total de ocorrências inclui as criadas antes da troca', JSON.stringify([c6.tasks.length, c6.total_planned]));
    // Reabrir
    ok((await ricardo('PUT', `/recurrences/${f6}`, { title: 'X' })).status === 400, 'encerrada só é editada ao reabrir');
    ok((await ricardo('PUT', `/recurrences/${f6}`, { reopen: true })).status === 400, 'reabrir exige um término maior que o já criado');
    const c7 = (await ricardo('PUT', `/recurrences/${f6}`, { reopen: true, end_count: 6, lead_days: 0 })).data;
    ok(c7.active && !c7.end_reason && c7.tasks.length === 5 && c7.next_dates.length === 1 && c7.next_dates[0] > dues(c7).at(-1), 'reabrir volta a criar só a partir da próxima data');
    const f8 = await mk({ title: 'Freq 8', freq: 'diaria', start_date: plus(1), lead_days: 0 });
    await ricardo('POST', `/recurrences/${f8}/end`, { reason: 'pausa' });
    const c8 = (await ricardo('PUT', `/recurrences/${f8}`, { reopen: true, start_from: plus(20), lead_days: 0 })).data;
    ok(c8.active && c8.tasks.length === 0 && c8.next_dates[0] === plus(20), 'reabrir em data futura não cria as datas do período parado');
    // Lote
    ok((await ricardo('POST', '/recurrences/bulk', { op: 'editar', ids: [f1] })).status === 400, 'lote sem mudança é recusado');
    const b1 = (await ricardo('POST', '/recurrences/bulk', { op: 'editar', ids: [f1, f2, recE.id], priority: 'baixa', lead_days: 3 })).data;
    ok(b1.done === 2 && b1.applied === 0 && b1.blocked.length === 1 && b1.blocked[0].id === recE.id && (await rget(f1)).priority === 'baixa' && (await rget(f2)).tasks[0].priority === 'urgente', 'lote altera as marcadas e informa a que não mudou');
    const b2 = (await ricardo('POST', '/recurrences/bulk', { op: 'editar', ids: [f1, f2], assignee_id: null, apply_open: true })).data;
    ok(b2.applied === 6 && (await rget(f2)).tasks.every(t => !t.assignee_id), 'lote aplicado às já criadas', JSON.stringify(b2));
    ok((await camila('POST', '/recurrences/bulk', { op: 'encerrar', ids: [f1], reason: 'x' })).data.blocked?.length === 1 && (await rget(f1)).active, 'lote respeita o acesso de cada um');
    const mb = (await marcos('POST', '/recurrences/bulk', { op: 'editar', ids: [recW.data.id, recMarcos.id], lead_days: 2 })).data;
    ok(mb.done === 1 && mb.blocked.length === 1, 'colaborador só altera em lote as recorrências dele');
    ok((await ricardo('POST', '/recurrences/bulk', { op: 'encerrar', ids: [f1] })).status === 400, 'encerrar em lote exige motivo');
    const b3 = (await ricardo('POST', '/recurrences/bulk', { op: 'encerrar', ids: [f1, f2, f3, f4, f5, f6, f8], reason: 'fim do teste', cancel_future: true })).data;
    ok(b3.done === 7 && b3.cancelled >= 6 && !(await rget(f4)).active, 'encerrar em lote', JSON.stringify(b3));
  }

  console.log('Áreas internas da empresa');
  const intArea = (await ana('GET', '/projects')).data.find(p => p.kind === 'interno');
  ok(intArea && intArea.code === 'INT-001' && intArea.name === 'Charão — Interno', 'área interna padrão criada (INT-001)');
  // Acesso total pode ou não incluir os projetos internos
  const tiNew = await ana('POST', '/users', { name: 'Gestor Total Teste', email: 'gestor.total@teste.com', role: 'gestor', access_scope: 'total', total_internal: 0, password: 'gestor12345' });
  ok(tiNew.status === 201, 'cria gestor com acesso total sem os projetos internos');
  const tiG = await login('gestor.total@teste.com', 'gestor12345');
  const tiList = (await tiG('GET', '/projects')).data;
  ok(tiList.some(p => p.kind === 'obra') && !tiList.some(p => p.id === intArea.id), 'acesso total sem internos: vê as obras e não vê o projeto interno');
  ok((await tiG('GET', `/projects/${intArea.id}`)).status >= 400, 'acesso total sem internos: projeto interno bloqueado');
  ok(!(await ana('GET', `/projects/${intArea.id}/assignees`)).data.some(u => u.id === tiNew.data.id), 'sem internos: não aparece como responsável no projeto interno');
  ok((await ana('GET', '/projects/1/assignees')).data.some(u => u.id === tiNew.data.id), 'sem internos: continua disponível nas obras');
  const tiT = (await ana('POST', '/tasks', { project_id: intArea.id, title: 'Tarefa interna criada por quem tem acesso', description: 'teste', due_date: '2099-01-01' }));
  ok((await tiG('GET', `/tasks/${tiT.data.id}`)).status === 404, 'sem internos: não abre tarefa interna de outra pessoa');
  // Marcado na equipe do projeto interno: libera só aquele projeto
  const tiP = (await ana('GET', `/projects/${intArea.id}`)).data;
  const tiMem = (tiP.members || []).map(x => x.id);
  const tiPut = ids => ana('PUT', `/projects/${intArea.id}`, { kind: 'interno', name: tiP.name, client: tiP.client, status: tiP.status, member_ids: ids });
  const tiMark = await tiPut([...tiMem, tiNew.data.id]);
  ok(tiMark.status === 200 && (await tiG('GET', `/projects/${intArea.id}`)).status === 200, 'marcado na equipe do projeto interno: libera aquele projeto');
  await tiPut(tiMem);
  ok((await tiG('GET', `/projects/${intArea.id}`)).status >= 400, 'desmarcado da equipe: volta a ficar sem o projeto interno');
  const tiU = (await ana('GET', `/users/${tiNew.data.id}`)).data.user;
  ok(tiU.total_internal === 0, 'cadastro devolve a opção de projetos internos');
  await ana('PUT', `/users/${tiNew.data.id}`, { name: tiU.name, email: tiU.email, role: 'gestor', access_scope: 'total', total_internal: 1 });
  const tiG2 = await login('gestor.total@teste.com', 'gestor12345');
  ok((await tiG2('GET', '/projects')).data.some(p => p.id === intArea.id), 'marcar a opção libera os projetos internos');
  ok((await ricardo('GET', '/projects')).data.some(p => p.id === intArea.id), 'quem já tinha acesso total continua vendo os internos');
  const intDet = (await ana('GET', `/projects/${intArea.id}`)).data;
  ok(['Administrativo', 'Financeiro', 'Equipamentos e manutenção'].every(n => intDet.stages.some(s => s.name === n)), 'departamentos como classificações');
  ok((await ricardo('GET', '/projects')).data.some(p => p.id === intArea.id), 'gestor tem acesso à área interna');
  ok(!(await marcos('GET', '/projects')).data.some(p => p.id === intArea.id) && (await marcos('GET', `/projects/${intArea.id}`)).status === 404, 'colaborador sem liberação não vê a área interna');
  const tInt = (await ricardo('POST', '/tasks', { project_id: intArea.id, title: 'Pagar fornecedores', description: 'Conferir e pagar notas da semana', assignee_id: 2,
    stage_id: intDet.stages.find(s => s.name === 'Financeiro').id, due_date: '2099-01-05' })).data.id;
  const tIntD = (await ricardo('GET', `/tasks/${tInt}`)).data;
  ok(/^INT-001-\d{5}$/.test(tIntD.code) && tIntD.project_kind === 'interno' && tIntD.stage_name === 'Financeiro', `tarefa interna com código próprio (${tIntD.code})`);
  const nInt = await ricardo('POST', '/projects', { kind: 'interno', name: 'Manutenção de frota' });
  const nIntD = (await ricardo('GET', `/projects/${nInt.data.id}`)).data;
  ok(nInt.status === 201 && nIntD.code === 'INT-004' && nIntD.client === 'Charão Engenharia e Construção', 'nova área interna sem cliente (INT-004; INT-002 Contratos e INT-003 Financeiro são áreas restritas)');
  ok((await ricardo('POST', '/projects', { name: 'Obra sem cliente' })).status === 400, 'obra continua exigindo cliente');
  await ricardo('PUT', `/projects/${nIntD.id}`, { kind: 'obra', name: 'Manutenção de frota' });
  ok((await ricardo('GET', `/projects/${nIntD.id}`)).data.kind === 'interno', 'tipo do projeto não muda na edição');
  const nObra = (await ricardo('POST', '/projects', { name: 'Obra nova', client: 'Cliente N' })).data.id;
  ok(/^PRJ-\d{3}$/.test((await ricardo('GET', `/projects/${nObra}`)).data.code), 'numeração das obras continua PRJ');
  const dsh = (await ricardo('GET', '/dashboard')).data;
  ok(dsh.projects.every(p => p.kind === 'obra') && dsh.internal_areas.some(p => p.id === intArea.id), 'dashboard separa obras e áreas internas');
  ok(dsh.summary.total >= 1 && (await ricardo('GET', '/tasks?kind=interno')).data.every(t => t.project_kind === 'interno'), 'filtro de tarefas por tipo (interno)');
  ok((await ricardo('GET', '/tasks?kind=obra')).data.every(t => t.project_kind === 'obra'), 'filtro de tarefas por tipo (obras)');
  const rk = (await ricardo('GET', '/reports?type=geral&level=resumo&kind=interno')).data;
  ok(rk.kind === 'interno' && rk.by_project.every(g => g.label.startsWith('INT-')), 'relatório geral só das áreas internas');

  console.log('Terceirizados (com líder; login opcional)');
  ok((await ana('POST', '/users', { role: 'terceirizado', name: 'José Pedreiro', project_ids: [1] })).status === 400, 'terceirizado exige líder');
  ok((await ana('POST', '/users', { role: 'terceirizado', name: 'José Pedreiro', manager_id: 4, project_ids: [] })).status === 400, 'terceirizado exige projeto liberado');
  const extR = await ana('POST', '/users', { role: 'terceirizado', name: 'José Pedreiro', company: 'Empreiteira Alfa', job_title: 'Pedreiro', manager_id: 4, project_ids: [1] });
  ok(extR.status === 201, 'terceirizado cadastrado sem e-mail e sem senha, com líder colaborador');
  const extId = extR.data.id;
  ok((await ana('POST', '/users', { role: 'terceirizado', name: 'X', manager_id: extId, project_ids: [1] })).status === 400, 'outro terceirizado não pode ser líder');
  const extU = (await ana('GET', `/users/${extId}`)).data.user;
  ok(extU.is_external === 1 && extU.company === 'Empreiteira Alfa' && extU.email === null && extU.manager_id === 4 && extU.login_enabled === 0, 'perfil terceirizado sem login (e-mail fictício nunca exposto)');
  ok((await ana('POST', `/users/${extId}/password`, { password: 'senha12345' })).status === 400, 'terceirizado sem login não recebe senha');
  await ana('POST', '/users', { role: 'terceirizado', name: 'Ana Eletricista', email: 'ana.eletrica@alfa.com', manager_id: 2, project_ids: [1] });
  ok((await client()('POST', '/auth/login', { email: 'ana.eletrica@alfa.com', password: 'qualquer123' })).status === 401, 'terceirizado sem acesso não consegue fazer login');
  ok((await ana('PUT', '/users/4', { manager_id: extId })).status === 400, 'terceirizado não pode ser gestor de usuário interno');
  ok((await ana('PUT', '/projects/1', { lead_id: extId })).status === 400, 'terceirizado não pode ser responsável técnico de projeto');
  // Projetos próprios: liberado só na PRJ-001, embora o líder (Marcos) tenha PRJ-001..003
  ok((await ricardo('GET', '/projects/1/assignees')).data.some(u => u.id === extId) && !(await ricardo('GET', '/projects/2/assignees')).data.some(u => u.id === extId), 'terceirizado só aparece nos projetos liberados a ele');
  ok((await ricardo('POST', '/tasks', { project_id: 2, title: 'X', description: 'x', assignee_id: extId })).status === 400, 'não pode ser responsável fora dos projetos liberados');
  const tExt = (await ricardo('POST', '/tasks', { project_id: 1, title: 'Assentar blocos do 5º pavimento', description: 'Alvenaria do 5º pavimento', assignee_id: extId, proof_type: 'foto_descricao', due_date: '2099-02-01' })).data.id;
  let te = (await marcos('GET', `/tasks/${tExt}`)).data;
  ok(te.assignee_external === 1 && te.can.execute && te.can.submit, 'líder registra a execução em nome do terceirizado');
  ok(!(await felipeLoginCheck())?.can?.execute, 'outro colaborador não executa pelo terceirizado');
  await marcos('PATCH', `/tasks/${tExt}/execution`, { exec_description: 'Alvenaria do 5º pavimento executada pela equipe da Alfa.' });
  await marcos('POST', `/tasks/${tExt}/files`, { kind: 'execucao', images: [{ data: tinyPng() }] });
  te = (await marcos('POST', `/tasks/${tExt}/actions/submit`, SD)).data;
  ok(te.status === 'aguardando_conferencia' && te.history.some(h => h.action === 'Enviada para conferência' && h.details.includes('em nome de José Pedreiro (terceirizado)')), 'histórico registra "em nome de" o terceirizado');
  ok(te.can.review, 'líder (colaborador) pode conferir a entrega do terceirizado sem login');
  ok((await marcos('POST', `/tasks/${tExt}/actions/return`, { comment: 'Faltou a foto do encunhamento.' })).data.status === 'em_andamento', 'líder devolve a entrega do terceirizado');
  await marcos('POST', `/tasks/${tExt}/actions/submit`, SD);
  ok((await marcos('POST', `/tasks/${tExt}/actions/approve`, SD)).data.status === 'concluida', 'líder aprova e conclui a entrega do terceirizado');
  const leaderView = (await marcos('GET', `/users/${extId}`)).data;
  ok(leaderView.stats.assigned === 1 && leaderView.stats.done === 1, 'líder avalia o desempenho do terceirizado');
  ok((await marcos('GET', '/users/4')).data.team.some(m => m.id === extId), 'terceirizado aparece na equipe do líder');
  ok((await camila('GET', `/users/${extId}`)).status === 404, 'quem não é líder nem admin não vê o terceirizado');
  ok((await ana('PUT', `/users/${extId}`, { role: 'admin', name: 'José Pedreiro', manager_id: 4 })).status === 200 && (await ana('GET', `/users/${extId}`)).data.user.role === 'colaborador', 'terceirizado não pode virar administrador');
  ok((await ana('PUT', '/users/6', { role: 'terceirizado' })).status === 400, 'usuário interno não é convertido em terceirizado');
  ok((await ana('GET', '/audit')).data.some(a => a.action === 'Terceirizado cadastrado (sem login)'), 'cadastro registrado na auditoria');

  // Com acesso ao sistema: regras de Colaborador
  ok((await ana('POST', '/users', { role: 'terceirizado', name: 'Paulo Gesseiro', login_enabled: true, manager_id: 4, project_ids: [1], password: 'gesso1234' })).status === 400, 'acesso ao sistema exige e-mail');
  ok((await ana('POST', '/users', { role: 'terceirizado', name: 'Paulo Gesseiro', email: 'paulo@gesso.com', login_enabled: true, manager_id: 4, project_ids: [1] })).status === 400, 'acesso ao sistema exige senha');
  const extL = (await ana('POST', '/users', { role: 'terceirizado', name: 'Paulo Gesseiro', email: 'paulo@gesso.com', company: 'Gesso Sul', login_enabled: true, access_scope: 'projetos', manager_id: 4, project_ids: [1], password: 'gesso1234' })).data.id;
  const paulo = await login('paulo@gesso.com', 'gesso1234');
  ok((await paulo('GET', '/projects')).data.map(p => p.code).join() === 'PRJ-001', 'terceirizado com acesso vê só os projetos liberados');
  const tL = (await ricardo('POST', '/tasks', { project_id: 1, title: 'Forro de gesso do hall', description: 'Executar forro', assignee_id: extL, proof_type: 'descricao', due_date: '2099-02-01' })).data.id;
  ok(!(await marcos('GET', `/tasks/${tL}`)).data.can.execute, 'com acesso: o líder não executa em nome dele');
  let tl = (await paulo('GET', `/tasks/${tL}`)).data;
  ok(tl.can.execute && !tl.can.review, 'com acesso: o próprio terceirizado executa e não confere');
  await paulo('PATCH', `/tasks/${tL}/execution`, { exec_description: 'Forro executado.' });
  tl = (await paulo('POST', `/tasks/${tL}/actions/submit`, SD)).data;
  ok(tl.status === 'aguardando_conferencia' && !tl.history.some(h => (h.details || '').includes('em nome de')), 'com acesso: envio registrado pelo próprio terceirizado');
  ok(!(await marcos('GET', `/tasks/${tL}`)).data.can.review, 'com acesso: líder colaborador não confere (regra de Colaborador)');
  ok((await ricardo('POST', `/tasks/${tL}/actions/approve`, SD)).data.status === 'concluida', 'com acesso: gestor confere');
  await ana('PUT', `/users/${extL}`, { login_enabled: false });
  ok((await paulo('GET', '/projects')).status === 401 && (await client()('POST', '/auth/login', { email: 'paulo@gesso.com', password: 'gesso1234' })).status === 401, 'desligar o acesso encerra a sessão e bloqueia o login');
  ok((await ana('PUT', `/users/${extId}`, { login_enabled: true, email: 'jose@alfa.com' })).status === 400, 'ligar o acesso exige senha');
  ok((await ana('PUT', `/users/${extId}`, { login_enabled: true, email: 'jose@alfa.com', password: 'jose12345' })).status === 200, 'ligar o acesso na edição');
  ok((await client()('POST', '/auth/login', { email: 'jose@alfa.com', password: 'jose12345' })).data?.user?.must_change_password === 1, 'terceirizado liberado faz login e precisa trocar a senha');

  console.log('Anexos em PDF');
  const pdfData = 'data:application/pdf;base64,' + Buffer.from('%PDF-1.4 1 0 obj<<>>endobj trailer<<>> %%EOF').toString('base64');
  const tPdf = (await ricardo('POST', '/tasks', { project_id: 1, title: 'Laudo de estanqueidade', description: 'Teste da laje', assignee_id: 4, proof_type: 'foto', due_date: '2099-03-01',
    images: [{ data: pdfData, name: 'Projeto impermeabilização.pdf' }] })).data.id;
  let tp = (await marcos('GET', `/tasks/${tPdf}`)).data;
  ok(tp.files.length === 1 && tp.files[0].mime === 'application/pdf' && tp.files[0].original_name === 'Projeto impermeabilização.pdf', 'PDF de referência anexado na criação, com nome original');
  ok(tp.history.some(h => h.action === 'Imagens de referência anexadas' && h.details === '1 PDF'), 'histórico registra o PDF anexado');
  const fakePdf = 'data:application/pdf;base64,' + Buffer.from('<script>alert(1)</script>').toString('base64');
  ok((await marcos('POST', `/tasks/${tPdf}/files`, { kind: 'execucao', images: [{ data: fakePdf, name: 'x.pdf' }] })).status === 400, 'arquivo que não é PDF de verdade é recusado');
  tp = (await marcos('POST', `/tasks/${tPdf}/files`, { kind: 'execucao', images: [{ data: pdfData, name: '../../laudo final.pdf' }] })).data;
  const exPdf = tp.files.find(f => f.kind === 'execucao');
  ok(exPdf?.original_name === 'laudo final.pdf', 'PDF da execução anexado (nome sem caminho)');
  ok(!tp.proof_check.ok && tp.proof_check.missing.includes('foto da execução'), 'PDF não substitui a foto quando a comprovação exige foto');
  tp = (await marcos('POST', `/tasks/${tPdf}/files`, { kind: 'execucao', images: [{ data: tinyPng() }, { data: pdfData, name: 'ART.pdf' }] })).data;
  ok(tp.proof_check.ok && tp.history.some(h => h.details === '1 imagem(ns) e 1 PDF'), 'foto + PDF juntos no mesmo envio');
  const dl = await fetch(`${BASE}/api/files/${exPdf.id}`, { headers: { cookie: await cookieOf('marcos@charao.eng.br') } });
  ok(dl.status === 200 && dl.headers.get('content-type') === 'application/pdf' && /inline; filename=/.test(dl.headers.get('content-disposition') || '') && dl.headers.get('x-content-type-options') === 'nosniff', 'PDF abre no navegador com o nome original');
  const etag = dl.headers.get('etag');
  ok(etag && (await fetch(`${BASE}/api/files/${exPdf.id}`, { headers: { cookie: await cookieOf('marcos@charao.eng.br'), 'if-none-match': etag } })).status === 304, 'navegador revalida o arquivo pelo ETag (sem servir anexo antigo do cache)');
  ok((await camila('GET', `/tasks/${tPdf}`)).status === 404 && (await fetch(`${BASE}/api/files/${exPdf.id}`, { headers: { cookie: await cookieOf('camila@charao.eng.br') } })).status !== 200, 'quem não vê a tarefa não abre o PDF');
  const rp = (await ricardo('GET', `/reports?type=projeto&id=1&level=completo`)).data;
  ok(JSON.stringify(rp).includes('laudo final.pdf'), 'relatório completo lista os PDFs anexados');

  console.log('Relatório da tela Tarefas (filtros aplicados)');
  const lst = (await ricardo('GET', '/tasks?project=1&status=atrasada&status=em_andamento')).data;
  const rtF = (await ricardo('GET', '/reports?type=tarefas&level=detalhado&project=1&status=atrasada,em_andamento')).data;
  ok(rtF.type === 'tarefas' && rtF.summary.total === lst.length && rtF.tasks.map(t => t.id).sort().join() === lst.map(t => t.id).sort().join(), 'relatório traz exatamente as tarefas da lista filtrada');
  ok(rtF.scope.subtitle.includes('Status: Atrasada, Em andamento') && rtF.scope.subtitle.includes('Projeto: PRJ-001'), 'cabeçalho descreve os filtros aplicados');
  const lstMe = (await marcos('GET', '/tasks?assignee=me&due=7d')).data;
  const rtMe = (await marcos('GET', '/reports?type=tarefas&level=resumo&assignee=me&due=7d')).data;
  ok(rtMe.summary.total === lstMe.length && rtMe.scope.subtitle.includes('Responsável: Marcos Silva') && rtMe.scope.subtitle.includes('Próximos 7 dias'), 'filtros "Minhas tarefas" e prazo respeitados');
  const rtAll = (await ricardo('GET', '/reports?type=tarefas&level=resumo')).data;
  ok(rtAll.summary.total + rtAll.summary.uncounted.no_due + rtAll.summary.uncounted.not_started === (await ricardo('GET', '/tasks')).data.filter(t => t.project_restricted !== 2).length && /sem filtros/.test(rtAll.scope.subtitle), 'sem filtros: todas as tarefas visíveis');
  const rtJ = (await juliana('GET', '/reports?type=tarefas&level=detalhado&project=1')).data;
  ok(rtJ.summary.total === 0 && !rtJ.scope.subtitle.includes('PRJ-001'), 'relatório não expõe projeto sem acesso');
  const rtC = (await ricardo('GET', '/reports?type=tarefas&level=detalhado&status=cancelada')).data;
  ok(rtC.tasks.every(t => t.eff_status !== 'cancelada'), 'canceladas não entram no relatório');
  const rtQ = (await ricardo('GET', `/reports?type=tarefas&level=detalhado&q=${encodeURIComponent('alvenaria')}`)).data;
  ok(rtQ.summary.total === (await ricardo('GET', '/tasks?q=alvenaria')).data.length && rtQ.scope.subtitle.includes('Busca'), 'busca por texto vale no relatório');

  console.log('Equipe do projeto libera o acesso (responsáveis)');
  const extT = (await ana('POST', '/users', { role: 'terceirizado', name: 'Carlos Pintor', manager_id: 4, project_ids: [1] })).data.id;
  const pNew = (await ricardo('POST', '/projects', { name: 'Obra Equipe', client: 'Cliente E', member_ids: [5, extT] })).data.id;
  let asg = (await ricardo('GET', `/projects/${pNew}/assignees`)).data.map(u => u.id);
  ok(asg.includes(5) && asg.includes(extT), 'quem é marcado na equipe aparece como responsável (colaborador e terceirizado)');
  ok(!asg.includes(6), 'quem não está na equipe nem tem acesso total não aparece');
  const felipeC = await login('felipe@charao.eng.br');
  ok((await felipeC('GET', '/projects')).data.some(p => p.id === pNew), 'integrante da equipe passa a ver o projeto');
  ok((await ana('GET', '/users/5')).data.user.project_ids.includes(pNew), 'liberação aparece em Usuários → Permissões');
  await ana('PUT', '/users/7', { project_ids: [...(await ana('GET', '/users/7')).data.user.project_ids, pNew] });
  ok((await ricardo('GET', `/projects/${pNew}`)).data.members.some(m => m.id === 7), 'liberação feita em Usuários aparece na equipe do projeto');
  await ricardo('PUT', `/projects/${pNew}`, { member_ids: [extT, 7] });
  asg = (await ricardo('GET', `/projects/${pNew}/assignees`)).data.map(u => u.id);
  ok(!asg.includes(5) && !(await felipeC('GET', '/projects')).data.some(p => p.id === pNew), 'desmarcar da equipe retira a liberação');
  await ricardo('PUT', `/projects/${pNew}`, { name: 'Obra Equipe 2' });
  ok((await ricardo('GET', `/projects/${pNew}/assignees`)).data.some(u => u.id === 7), 'editar o projeto sem mexer na equipe mantém as liberações');
  ok((await ana('GET', '/audit')).data.some(a => a.action === 'Projeto atualizado' && /equipe_e_acesso/.test(JSON.stringify(a.details || a))), 'alteração de equipe/acesso registrada na auditoria');

  console.log('Alocar tarefa para outra pessoa do projeto');
  const tA = (await ricardo('POST', '/tasks', { project_id: 1, title: 'Tarefa para repassar', description: 'x', assignee_id: 4, proof_type: 'nenhuma', due_date: '2099-05-01' })).data.id;
  let ta = (await felipeC('GET', `/tasks/${tA}`)).data;
  ok(ta.can.reassign && !ta.can.edit, 'colaborador do projeto pode alocar a tarefa (sem poder editar o resto)');
  ta = (await felipeC('POST', `/tasks/${tA}/assignee`, { assignee_id: 7, note: 'Bruno assume as instalações' })).data;
  ok(ta.assignee_id === 7 && ta.history.some(h => h.action === 'Responsável alterado' && h.details.includes('Marcos Silva → Bruno Costa') && h.details.includes('Bruno assume')), 'colaborador aloca para outra pessoa do projeto, com histórico');
  ok((await felipeC('POST', `/tasks/${tA}/assignee`, { assignee_id: 3 })).status === 400, 'não aloca para quem não tem acesso ao projeto');
  ok((await felipeC('POST', `/tasks/${tA}/assignee`, { assignee_id: 7 })).status === 400, 'não aloca para quem já é o responsável');
  ok((await camila('POST', `/tasks/${tA}/assignee`, { assignee_id: 5 })).status === 404, 'quem não está no projeto não aloca');
  const brunoC = await login('bruno@charao.eng.br');
  const rb = (await brunoC('POST', `/tasks/${tA}/assignee`, { assignee_id: 4 })).data;
  ok(rb.assignee_name === 'Marcos Silva' && (rb.hidden || rb.assignee_id === 4), 'quem só vê as próprias tarefas pode repassar a sua (e deixa de vê-la sem erro)');
  await marcos('PATCH', `/tasks/${tA}/execution`, { exec_description: 'ok' });
  await marcos('POST', `/tasks/${tA}/actions/submit`, SD);
  ok((await felipeC('POST', `/tasks/${tA}/assignee`, { assignee_id: 5 })).status === 400 && !(await felipeC('GET', `/tasks/${tA}`)).data.can.reassign, 'tarefa entregue para conferência não troca de responsável');

  console.log('Check-list (itens, responsáveis por item, foto obrigatória, conferência)');
  const clBase = { project_id: 1, task_type: 'checklist', title: 'Check-list final de obra — Bloco A', assignee_id: 4, photo_rule: 'obrigatoria', due_date: '2099-06-01' };
  ok((await ricardo('POST', '/tasks', { ...clBase, items: [] })).status === 400, 'check-list exige ao menos um item');
  const ph = () => [{ data: tinyPng() }];
  ok((await ricardo('POST', '/tasks', { ...clBase, items: [{ text: 'X', assignee_id: 6, images: ph() }] })).status === 400, 'responsável do item precisa ter acesso ao projeto');
  const semFoto = await ricardo('POST', '/tasks', { ...clBase, items: [{ text: 'Item sem foto' }] });
  ok(semFoto.status === 400 && /foto de entrada/.test(semFoto.data.error), 'foto obrigatória: item novo precisa da foto de entrada');
  const clR = await ricardo('POST', '/tasks', { ...clBase, items: [
    { group: 'Cozinha', text: 'Tomadas e interruptores funcionando', assignee_id: 7, images: ph(), description: 'Testar todas as tomadas com o testador.', start_date: '2099-05-20', duration_days: 3 },
    { group: 'Cozinha', text: 'Pia sem vazamentos', images: ph() },
    { group: 'Sala', text: 'Pintura sem manchas', assignee_id: 5, images: ph() },
    { group: 'Sala', text: 'Rejunte do piso', assignee_id: extT, images: ph(), start_date: '2020-01-01', duration_days: 2 },
  ] });
  ok(clR.status === 201, 'gestor cria check-list sem descrição, com itens agrupados, responsáveis e fotos de entrada');
  const clId = clR.data.id;
  let cl = (await ricardo('GET', `/tasks/${clId}`)).data;
  ok(cl.task_type === 'checklist' && cl.checklist.items.length === 4 && cl.checklist.photo_rule === 'obrigatoria' && !cl.can.add_subtask, 'check-list com 4 itens, regra de foto e sem subtarefas');
  ok(cl.checklist.items[1].responsible_name === 'Marcos Silva' && cl.checklist.items[0].responsible_name === 'Bruno Costa', 'item sem responsável fica com o responsável global');
  const it0 = cl.checklist.items[0];
  ok(it0.description === 'Testar todas as tomadas com o testador.' && it0.due_date === '2099-05-23' && it0.refs.length === 1 && it0.cover?.id === it0.refs[0].id && !it0.overdue,
    'item com descrição, prazo (início + 3 dias = 23/05) e foto de entrada como capa');
  ok(cl.checklist.items[3].overdue && cl.checklist.summary.overdue === 1, 'item com prazo vencido aparece como atrasado');
  ok(it0.open_nc && it0.nc_count === 1 && cl.checklist.summary.nao_conforme === 4 && cl.checklist.summary.pending === 4 && cl.cl_nc === 4,
    'item cadastrado já é uma não conformidade em aberto (ainda não verificada)');
  ok(!cl.checklist.check.ok && cl.checklist.check.missing.some(m => m.includes('não conformidades em aberto')), 'não conformidades cadastradas bloqueiam o envio até serem corrigidas');
  ok(cl.history.some(h => h.action === 'Check-list criado' && h.details.includes('4 item(ns)')), 'histórico registra a criação do check-list');
  // Bruno só vê as próprias tarefas, mas tem item no check-list
  ok((await brunoC('GET', `/tasks/${clId}`)).status === 200, 'responsável por item vê o check-list (mesmo com escopo só próprias)');
  ok((await brunoC('GET', '/tasks?assignee=me')).data.some(t => t.id === clId), '"Minhas tarefas" inclui o check-list com itens meus');
  ok((await brunoC('GET', '/dashboard')).data.my_checklist.some(c => c.id === clId && c.pending === 1), 'Dashboard avisa os itens pendentes do usuário');
  const [iTom, iPia, iPint, iRej] = cl.checklist.items.map(i => i.id);
  ok((await brunoC('POST', `/tasks/${clId}/items/${iPint}/answer`, { result: 'conforme', images: [{ data: tinyPng() }] })).status === 403, 'não responde item de outro responsável');
  const viewRic = (await ricardo('GET', `/tasks/${clId}`)).data.checklist.items;
  ok(viewRic.every(i => i.can_answer), 'quem gerencia o check-list (gestor que criou) pode responder e incluir fotos em qualquer item');
  ok((await ricardo('POST', `/tasks/${clId}/items/${iPint}/answer`, { images: [{ data: tinyPng() }] })).data.checklist.items.find(i => i.id === iPint).files.length === 1, 'foto incluída no item antes de responder');
  ok((await brunoC('POST', `/tasks/${clId}/items/${iTom}/answer`, { result: 'conforme' })).status === 400, 'foto obrigatória bloqueia resposta sem foto (a foto de entrada não vale como a do depois)');
  cl = (await brunoC('POST', `/tasks/${clId}/items/${iTom}/answer`, { result: 'conforme', images: [{ data: tinyPng() }] })).data;
  ok(cl.checklist.items[0].result === 'conforme' && cl.checklist.items[0].files.length === 1 && cl.checklist.items[0].answered_by_name === 'Bruno Costa' && cl.status === 'em_andamento', 'responsável do item responde com foto (tarefa entra em andamento)');
  ok(cl.checklist.items[0].before?.id === cl.checklist.items[0].refs[0].id && cl.checklist.items[0].after?.id === cl.checklist.items[0].files[0].id, 'Conforme: antes (foto de entrada) × depois (foto da resposta)');
  const refId = cl.checklist.items[0].refs[0].id;
  ok((await ricardo('DELETE', `/tasks/${clId}/items/${iTom}/files/${refId}`)).status === 400, 'não remove a única foto de entrada obrigatória');
  ok((await ricardo('POST', `/tasks/${clId}/items/${iTom}/reference`, { images: ph() })).data.checklist.items[0].refs.length === 2, 'inclui outra foto de entrada no item');
  // Limite de 3 fotos por não conformidade (cadastro) e por resposta
  const four = () => [1, 2, 3, 4].map(() => ({ data: tinyPng() }));
  ok((await ricardo('POST', `/tasks/${clId}/items`, { items: [{ text: 'Muitas fotos', images: four() }] })).status === 400, 'cadastro aceita no máximo 3 fotos por item');
  ok((await ricardo('POST', `/tasks/${clId}/items/${iTom}/reference`, { images: [{ data: tinyPng() }, { data: tinyPng() }] })).status === 400, 'fotos de entrada: 2 + 2 passa do limite de 3');
  ok((await ricardo('POST', `/tasks/${clId}/items/${iTom}/reference`, { images: ph() })).data.checklist.items[0].refs.length === 3, 'fotos de entrada: completa as 3');
  ok((await ricardo('POST', `/tasks/${clId}/items/${iTom}/reference`, { images: ph() })).status === 400, 'fotos de entrada: a 4ª é recusada');
  ok((await brunoC('POST', `/tasks/${clId}/items/${iTom}/answer`, { images: [{ data: tinyPng() }, { data: tinyPng() }, { data: tinyPng() }] })).status === 400, 'correção já com 1 foto não aceita mais 3');
  ok((await brunoC('POST', `/tasks/${clId}/items/${iTom}/answer`, { images: [{ data: 'data:application/pdf;base64,' + Buffer.from('%PDF-1.4 x %%EOF').toString('base64') }] })).status === 400, 'item do check-list aceita só fotos');
  const clFileId = cl.checklist.items[0].files[0].id;
  ok((await brunoC('DELETE', `/tasks/${clId}/items/${iTom}/files/${clFileId}`)).status === 400, 'não remove a única foto obrigatória de item respondido');
  ok((await brunoC('POST', `/tasks/${clId}/items/${iTom}/answer`, { result: 'nao_conforme', images: [{ data: tinyPng() }] })).status === 400, 'alterar item que estava Conforme exige justificativa');
  cl = (await brunoC('POST', `/tasks/${clId}/items/${iTom}/answer`, { result: 'nao_conforme', reason: 'Tomada da bancada sem energia', note: 'Tomada da bancada sem energia', images: [{ data: tinyPng() }] })).data;
  let itTom = cl.checklist.items.find(i => i.id === iTom);
  ok(itTom.result === 'nao_conforme' && !itTom.resolved && itTom.open_nc && itTom.nc_count === 2 && itTom.cover && cl.history.some(h => h.action === 'Resposta de item alterada' && h.details.includes('Justificativa: Tomada')),
    'Conforme → Não conforme com justificativa: item volta a ficar pendente, conta 2x (cadastro + nova) e a capa é a foto do problema');
  ok((await brunoC('POST', `/tasks/${clId}/items/${iTom}/answer`, { images: [{ data: tinyPng() }, { data: tinyPng() }] })).data.checklist.items.find(i => i.id === iTom).files.length === 3, 'não conformidade completa 3 fotos');
  ok((await brunoC('POST', `/tasks/${clId}/items/${iTom}/answer`, { images: [{ data: tinyPng() }] })).status === 400, 'não conformidade: a 4ª foto é recusada');
  ok((await brunoC('POST', `/tasks/${clId}/items/${iTom}/answer`, { result: 'conforme', images: four() })).status === 400, 'correção com 4 fotos é recusada');
  ok((await brunoC('POST', `/tasks/${clId}/items/${iTom}/answer`, { result: 'conforme' })).status === 400, 'a correção (depois) também exige foto nova');
  cl = (await brunoC('POST', `/tasks/${clId}/items/${iTom}/answer`, { result: 'conforme', images: [{ data: tinyPng() }] })).data;
  itTom = cl.checklist.items.find(i => i.id === iTom);
  ok(itTom.resolved && !itTom.open_nc && itTom.before && itTom.after && itTom.before.id !== itTom.after.id && itTom.history.length === 4 && itTom.history[0].registration && itTom.nc_count === 2,
    'corrigido: antes (não conformidade) × depois (conforme) e histórico com o cadastro + 3 respostas');
  ok((await felipeC('POST', `/tasks/${clId}/items/${iPint}/answer`, { result: 'na' })).status === 200, 'N/A não exige foto');
  cl = (await marcos('POST', `/tasks/${clId}/items/${iPia}/answer`, { result: 'nao_conforme', note: 'Sifão gotejando', images: [{ data: tinyPng() }] })).data;
  ok(cl.checklist.items[1].result === 'nao_conforme' && cl.checklist.items[1].note === 'Sifão gotejando', 'responsável global responde item sem responsável, com observação');
  ok(!cl.checklist.check.ok && (await marcos('POST', `/tasks/${clId}/actions/submit`, SD)).status === 400, 'envio bloqueado com item sem resposta');
  cl = (await marcos('POST', `/tasks/${clId}/items/${iRej}/answer`, { result: 'conforme', images: [{ data: tinyPng() }] })).data;
  ok(cl.history.some(h => h.action === 'Item do check-list respondido' && h.details.includes('em nome de Carlos Pintor')), 'líder responde o item do terceirizado sem acesso (histórico "em nome de")');
  ok((await felipeC('POST', `/tasks/${clId}/items`, { items: [{ text: 'Novo' }] })).status === 403, 'responsável só de itens não altera a lista do check-list');
  cl = (await marcos('PATCH', `/tasks/${clId}/items/${iPia}`, { text: 'Pia e sifão sem vazamentos', group: 'Cozinha' })).data;
  ok(cl.checklist.items.find(i => i.id === iPia).text === 'Pia e sifão sem vazamentos' && cl.history.some(h => h.action === 'Item do check-list alterado'), 'responsável global edita o texto do item');
  cl = (await marcos('PATCH', `/tasks/${clId}/items/${iPia}`, { description: 'Verificar sifão e flexíveis', start_date: '2099-06-01', duration_days: 4 })).data;
  ok(cl.checklist.items.find(i => i.id === iPia).due_date === '2099-06-05' && cl.checklist.items.find(i => i.id === iPia).description === 'Verificar sifão e flexíveis', 'edita descrição e prazo do item (início + dias)');
  cl = (await marcos('PATCH', `/tasks/${clId}/items/${iPia}`, { start_date: '2099-06-01', due_date: '2099-06-10' })).data;
  ok(cl.checklist.items.find(i => i.id === iPia).due_date === '2099-06-10', 'edita o prazo pela data de término');
  ok((await marcos('PATCH', `/tasks/${clId}/items/${iPia}`, { start_date: '2099-06-10', due_date: '2099-06-01' })).status === 400, 'término antes do início é recusado');
  // Especialidades: modelos em Configurações, escolhidos por obra; o item guarda o nome
  const tpls = (await ricardo('GET', '/settings/specialties')).data;
  ok(tpls.length >= 1 && tpls[0].items.includes('Louças e Metais'), 'modelo padrão de especialidades cadastrado');
  ok((await marcos('PUT', '/settings/specialties', { templates: [] })).status === 403, 'colaborador não altera os modelos de especialidades');
  const keepTpls = tpls.map(x => ({ id: x.id, name: x.name, items: x.items }));
  let spSaved = (await ricardo('PUT', '/settings/specialties', { templates: [...keepTpls, { name: 'Instalações', items: ['Hidráulica', 'Elétrica', ' elétrica ', ''] }] })).data;
  const inst = spSaved.find(x => x.name === 'Instalações');
  ok(inst && inst.items.join('|') === 'Hidráulica|Elétrica', 'novo modelo criado sem linhas vazias nem repetidas');
  ok((await ricardo('PUT', '/settings/specialties', { templates: [...keepTpls, { name: 'Vazio', items: [' '] }] })).status === 400, 'modelo precisa de ao menos uma especialidade');
  const clProj = cl.project_id;
  let meta = (await ricardo('GET', '/meta')).data.projects.find(x => x.id === clProj);
  ok(meta.specialty_template_id === tpls[0].id && meta.specialties.includes('Pintura'), 'obra com modelo: especialidades disponíveis no cadastro dos itens');
  ok((await ricardo('PUT', '/settings/specialties', { templates: [{ id: inst.id, name: inst.name, items: inst.items }] })).status === 400, 'modelo em uso numa obra não pode ser excluído');
  cl = (await marcos('PATCH', `/tasks/${clId}/items/${iPia}`, { specialty: 'Louças e Metais' })).data;
  ok(cl.checklist.items.find(i => i.id === iPia).specialty === 'Louças e Metais' && cl.history.some(h => h.details?.includes('especialidade: Louças e Metais')), 'especialidade do item alterada e registrada no histórico');
  cl = (await ricardo('POST', `/tasks/${clId}/items`, { items: [{ group: 'Cozinha', specialty: 'Elétrica', text: 'Disjuntores identificados', images: ph() }] })).data;
  const iDisj = cl.checklist.items.find(i => i.text === 'Disjuntores identificados');
  ok(iDisj?.specialty === 'Elétrica', 'item novo com especialidade');
  cl = (await ricardo('DELETE', `/tasks/${clId}/items/${iDisj.id}`)).data;
  ok((await ricardo('PUT', `/projects/${clProj}`, { specialty_template_id: 99999 })).status === 400, 'modelo inexistente é recusado no projeto');
  ok((await ricardo('PUT', `/projects/${clProj}`, { specialty_template_id: inst.id })).status === 200, 'obra troca o modelo de especialidades');
  meta = (await ricardo('GET', '/meta')).data.projects.find(x => x.id === clProj);
  const clAfter = (await ricardo('GET', `/tasks/${clId}`)).data;
  ok(meta.specialties.join('|') === 'Hidráulica|Elétrica' && clAfter.checklist.items.find(i => i.id === iPia).specialty === 'Louças e Metais', 'trocar o modelo não altera os itens já cadastrados');
  await ricardo('PUT', `/projects/${clProj}`, { specialty_template_id: tpls[0].id });
  spSaved = (await ricardo('PUT', '/settings/specialties', { templates: keepTpls })).data;
  ok(spSaved.length === tpls.length, 'modelo sem uso pode ser excluído');
  // Modelos de classificação (Grupo/Local/Etapa): cadastrados em Configurações e copiados no projeto
  const stTpls = (await ricardo('GET', '/settings/stage-templates')).data;
  ok(stTpls.length >= 2 && stTpls[0].items.includes('Fundação'), 'modelos de classificação padrão cadastrados');
  ok((await marcos('PUT', '/settings/stage-templates', { templates: [] })).status === 403, 'colaborador não altera os modelos de classificação');
  const stKeep = stTpls.map(x => ({ id: x.id, name: x.name, items: x.items }));
  let stSaved = (await ricardo('PUT', '/settings/stage-templates', { templates: [...stKeep, { name: 'Torres', items: ['Torre A', 'Torre B', 'torre a'] }] })).data;
  ok(stSaved.find(x => x.name === 'Torres')?.items.join('|') === 'Torre A|Torre B', 'novo modelo de classificação (sem repetidos)');
  ok((await ricardo('PUT', '/settings/stage-templates', { templates: [...stKeep, { name: 'Etapas de obra — PADRÃO', items: ['X'] }] })).status === 400, 'nome de modelo repetido é recusado');
  stSaved = (await ricardo('PUT', '/settings/stage-templates', { templates: stKeep })).data;
  ok(stSaved.length === stTpls.length, 'modelo de classificação pode ser excluído (projetos guardam a própria lista)');
  ok((await ricardo('POST', `/tasks/${clId}/items`, { items: [{ group: 'Área externa', text: 'Calçada limpa' }] })).status === 400, 'item incluído depois também exige foto de entrada');
  cl = (await ricardo('POST', `/tasks/${clId}/items`, { items: [{ group: 'Área externa', text: 'Calçada limpa', images: ph(), start_date: '2099-07-01', due_date: '2099-07-04' }] })).data;
  ok(cl.checklist.items.find(i => i.text === 'Calçada limpa').due_date === '2099-07-04', 'item novo com data de início e de término');
  const iCal = cl.checklist.items.find(i => i.text === 'Calçada limpa').id;
  ok(cl.checklist.items.length === 5, 'gestor adiciona item depois de criado');
  cl = (await ricardo('POST', `/tasks/${clId}/items`, { items: [{ group: 'Cozinha', text: 'Exaustor funcionando', images: ph() }] })).data;
  const seqOrder = cl.checklist.items.map(i => `${i.seq}:${i.group}`).join(',');
  ok(cl.checklist.items.findIndex(i => i.text === 'Exaustor funcionando') === 2 && cl.checklist.items.every((i, k) => i.seq === k + 1), `item novo entra no fim do próprio grupo e a numeração segue em ordem (${seqOrder})`);
  const iExa = cl.checklist.items.find(i => i.text === 'Exaustor funcionando').id;
  cl = (await ricardo('PATCH', `/tasks/${clId}/items/${iExa}`, { group: 'Área externa' })).data;
  ok(cl.checklist.items.at(-1).id === iExa && cl.checklist.items.every((i, k) => i.seq === k + 1), 'trocar o grupo move o item para o fim do novo grupo');
  await ricardo('DELETE', `/tasks/${clId}/items/${iExa}`);
  cl = (await ricardo('POST', `/tasks/${clId}/items/assign`, { item_ids: [iCal], assignee_id: 5 })).data;
  ok(cl.checklist.items.find(i => i.id === iCal).assignee_id === 5, 'atribui responsável a itens em lote');
  ok((await ricardo('DELETE', `/tasks/${clId}/items/${iTom}`)).status === 400, 'item respondido não pode ser excluído');
  ok((await felipeC('POST', `/tasks/${clId}/items/${iCal}/answer`, { result: 'conforme', images: [{ data: tinyPng() }] })).status === 200, 'novo responsável responde o item atribuído');
  ok((await fetch(`${BASE}/api/checklist-files/${clFileId}`, { headers: { cookie: await cookieOf('bruno@charao.eng.br') } })).status === 200
    && (await fetch(`${BASE}/api/checklist-files/${clFileId}`, { headers: { cookie: await cookieOf('camila@charao.eng.br') } })).status === 404, 'foto do item só abre para quem vê o check-list');
  const byType = (await ricardo('GET', '/tasks?tipo=checklist')).data;
  ok(byType.every(t => t.task_type === 'checklist') && byType.some(t => t.id === clId), 'filtro por tipo Check-list');
  ok((await ana('GET', `/tasks/${clId}`)).data.can.delete === false, 'check-list com itens respondidos não pode ser excluído definitivamente');
  ok((await marcos('POST', `/tasks/${clId}/actions/submit`, SD)).status === 400 && (await marcos('GET', `/tasks/${clId}`)).data.checklist.check.missing.some(m => m.includes('não conformidade')), 'não conformidade em aberto bloqueia o envio');
  await marcos('POST', `/tasks/${clId}/items/${iPia}/answer`, { result: 'conforme', images: [{ data: tinyPng() }] });
  cl = (await marcos('POST', `/tasks/${clId}/actions/submit`, SD)).data;
  ok(cl.status === 'aguardando_conferencia' && cl.cl_total === 5 && cl.cl_done === 5 && cl.cl_nc === 0 && cl.checklist.summary.nc_total === 7, `tudo Conforme/N/A: vai para conferência, guardando as não conformidades no histórico (5 cadastradas com foto + 2 respondidas = ${cl.checklist.summary.nc_total})`);
  ok((await brunoC('POST', `/tasks/${clId}/items/${iTom}/answer`, { result: 'na' })).status === 400, 'depois de entregue os itens não mudam');
  ok((await ricardo('POST', `/tasks/${clId}/actions/approve`, SD)).data.status === 'concluida', 'gestor confere e conclui o check-list');
  const clLivre = (await ricardo('POST', '/tasks', { ...clBase, photo_rule: 'livre', items: [{ text: 'Item livre' }] })).data.id;
  const clLivreView = (await ricardo('GET', `/tasks/${clLivre}`)).data;
  const il = clLivreView.checklist.items[0].id;
  ok(clLivreView.checklist.items[0].open_nc && clLivreView.checklist.items[0].nc_count === 1 && clLivreView.cl_nc === 1
    && clLivreView.checklist.items[0].history[0]?.registration, 'item cadastrado sem foto também é não conformidade (registrada no histórico do item)');
  ok((await marcos('POST', `/tasks/${clLivre}/items/${il}/answer`, { result: 'conforme' })).status === 200, 'foto livre: responde sem foto');
  // Dashboard: cada item do check-list conta como subtarefa nos indicadores
  const d0 = (await ricardo('GET', '/dashboard')).data;
  const clK = (await ricardo('POST', '/tasks', { ...clBase, photo_rule: 'livre', assignee_id: 5, items: [
    { text: 'Item atrasado', start_date: '2020-01-01', due_date: '2020-01-05' }, { text: 'Item em dia' }, { text: 'Item resolvido' }] })).data.id;
  const iRes = (await ricardo('GET', `/tasks/${clK}`)).data.checklist.items[2].id;
  await ricardo('POST', `/tasks/${clK}/items/${iRes}/answer`, { result: 'conforme' });
  const d1 = (await ricardo('GET', '/dashboard')).data;
  ok(d1.summary.total === d0.summary.total + 4 && d1.checklist_items >= 3, `dashboard soma o check-list e os 3 itens como subtarefas (${d0.summary.total} → ${d1.summary.total})`);
  ok(d1.summary.late === d0.summary.late + 3 && d1.summary.done === d0.summary.done + 1, `atrasados: o item vencido, o item sem prazo próprio (segue o do check-list) e o próprio check-list; item Conforme concluído (late ${d0.summary.late}→${d1.summary.late}, done ${d0.summary.done}→${d1.summary.done})`);
  // Prazo do check-list acompanha o maior prazo dos itens
  let ck = (await ricardo('GET', `/tasks/${clK}`)).data;
  ok(ck.due_date === '2020-01-05' && ck.can.due_from_items && !ck.can.reschedule, 'check-list criado com o prazo do item mais longo (sem reagendamento manual)');
  const iEmDia = ck.checklist.items[1].id;
  ck = (await ricardo('PATCH', `/tasks/${clK}/items/${iEmDia}`, { start_date: '2099-03-01', due_date: '2099-03-20' })).data;
  ok(ck.due_date === '2099-03-20' && ck.history.some(h => h.action === 'Prazo do check-list ajustado' && h.details.includes('20/03/2099')), 'prazo do item maior: prazo do check-list acompanha e fica no histórico');
  ok((await ricardo('PATCH', `/tasks/${clK}`, { due_date: '2099-12-31', reschedule_reason_id: 1 })).status === 400, 'prazo do check-list não muda à mão enquanto os itens têm prazo');
  ck = (await ricardo('PATCH', `/tasks/${clK}/items/${iEmDia}`, { due_date: '2099-02-10', start_date: '2099-02-01' })).data;
  ok(ck.due_date === '2099-02-10', 'prazo do item reduzido: o check-list acompanha o novo maior prazo');
  ck = (await ricardo('POST', `/tasks/${clK}/items`, { items: [{ text: 'Item tardio', due_date: '2099-05-05' }] })).data;
  const iTard = ck.checklist.items.find(i => i.text === 'Item tardio').id;
  ok(ck.due_date === '2099-05-05', 'item novo com prazo maior estende o prazo do check-list');
  ck = (await ricardo('DELETE', `/tasks/${clK}/items/${iTard}`)).data;
  ok(ck.due_date === '2099-02-10', 'item excluído: o prazo volta ao maior dos itens restantes');
  ok(d1.users.find(u => u.id === 5)?.stats.assigned > (d0.users.find(u => u.id === 5)?.stats.assigned || 0), 'itens entram no desempenho do responsável');
  const cd = d1.checklists.find(c => c.id === clK);
  ok(cd && cd.total === 3 && cd.resolved === 1 && cd.pending === 2 && cd.overdue === 1 && cd.pct === 33, 'Dashboard: situação de cada check-list (itens, concluídos, sem resposta, atrasados)');
  const cdNc = d1.checklists.find(c => c.id === clId);
  ok(cdNc && cdNc.nc_resolved === 5 && cdNc.nc_open === 0 && cdNc.eff_status === 'concluida', 'Dashboard: não conformidades resolvidas do check-list concluído');
  ok((await ricardo('GET', '/projects/1')).data.checklists.some(c => c.id === clK), 'página do projeto traz a seção de check-lists');
  const felipeCl = (await ricardo('GET', '/users/5')).data.checklists;
  const fk = felipeCl.find(c => c.id === clK);
  ok(fk && fk.user_global && fk.user_items === 3 && fk.user_open === 2 && felipeCl.some(c => c.id === clId && !c.user_global && c.user_items >= 1),
    'página do usuário: check-lists como responsável global e com itens próprios (itens da pessoa e pendentes)');

  console.log('Perfil Coordenador (gestor que também aprova as próprias tarefas)');
  const coordId = (await ana('POST', '/users', { name: 'Carla Coordenadora', email: 'carla@charao.eng.br', role: 'coordenador', access_scope: 'projetos', project_ids: [1], password: 'coord1234' })).data.id;
  ok((await ana('GET', `/users/${coordId}`)).data.user.role === 'coordenador', 'administrador cadastra o perfil Coordenador');
  const membroId = (await ana('POST', '/users', { name: 'Diego Equipe', email: 'diego@charao.eng.br', role: 'colaborador', access_scope: 'projetos', project_ids: [1], password: 'diego1234', manager_id: coordId })).data.id;
  ok((await ana('GET', `/users/${membroId}`)).data.user.manager_id === coordId, 'coordenador pode ser gestor direto de uma equipe');
  const carla = await login('carla@charao.eng.br', 'coord1234');
  const meCoord = (await carla('GET', '/meta')).data;
  ok(meCoord?.can?.manage_projects === true, 'coordenador tem as permissões de gestão (projetos)');
  ok((await carla('GET', '/users/directory')).status === 200, 'coordenador acessa o diretório de usuários (como o gestor)');
  const thr = (await carla('GET', '/settings/general')).data.chronic_reschedule_threshold;
  ok((await carla('PUT', '/settings/general', { chronic_reschedule_threshold: thr })).status === 200, 'coordenador altera as configurações (como o gestor)');
  // Própria tarefa: executa, envia e aprova
  const tOwn = (await carla('POST', '/tasks', { project_id: 1, title: 'Vistoria do coordenador', description: 'Vistoria', assignee_id: coordId, proof_type: 'descricao', due_date: '2099-04-01' })).data.id;
  await carla('PATCH', `/tasks/${tOwn}/execution`, { exec_description: 'Vistoria realizada.' });
  let tc = (await carla('POST', `/tasks/${tOwn}/actions/submit`, SD)).data;
  ok(tc.status === 'aguardando_conferencia' && tc.can.review, 'coordenador pode conferir a própria entrega');
  ok((await carla('POST', `/tasks/${tOwn}/actions/approve`, SD)).data.status === 'concluida', 'coordenador aprova a própria tarefa');
  // Tarefa da equipe
  const diego = await login('diego@charao.eng.br', 'diego1234');
  const tTeam = (await carla('POST', '/tasks', { project_id: 1, title: 'Tarefa do Diego', description: 'x', assignee_id: membroId, proof_type: 'descricao', due_date: '2099-04-02' })).data.id;
  await diego('PATCH', `/tasks/${tTeam}/execution`, { exec_description: 'Feito.' });
  await diego('POST', `/tasks/${tTeam}/actions/submit`, SD);
  ok(!(await diego('GET', `/tasks/${tTeam}`)).data.can.review, 'colaborador continua sem conferir a própria entrega');
  ok((await carla('POST', `/tasks/${tTeam}/actions/approve`, SD)).data.status === 'concluida', 'coordenador aprova a tarefa da equipe');
  // Gestor continua sem aprovar a própria
  const tGest = (await ricardo('POST', '/tasks', { project_id: 1, title: 'Tarefa do gestor', description: 'x', assignee_id: 2, proof_type: 'descricao', due_date: '2099-04-03' })).data.id;
  await ricardo('PATCH', `/tasks/${tGest}/execution`, { exec_description: 'Feito.' });
  const tg = (await ricardo('POST', `/tasks/${tGest}/actions/submit`, SD)).data;
  ok(!tg.can.review && (await ricardo('POST', `/tasks/${tGest}/actions/approve`, SD)).status === 403, 'gestor continua sem aprovar a própria tarefa');
  ok((await carla('GET', '/projects')).data.every(p => p.id === 1 || p.lead_id === coordId), 'coordenador respeita a restrição por projeto');

  console.log('Administração de usuários');
  const nu = await ana('POST', '/users', { name: 'Novo Teste', email: 'novo@teste.com', role: 'colaborador', access_scope: 'projetos', project_ids: [3], password: 'senha1234', manager_id: 2 });
  ok(nu.status === 201, 'admin cria usuário com acesso restrito');
  const novo = await login('novo@teste.com', 'senha1234');
  ok((await novo('GET', '/projects')).data.map(p => p.code).join() === 'PRJ-003', 'novo usuário vê apenas o projeto liberado');
  await ana('PUT', `/users/${nu.data.id}`, { project_ids: [3, 1] });
  ok((await novo('GET', '/projects')).status === 401, 'alteração de permissão encerra sessão ativa');
  ok((await ana('PUT', '/users/2', { manager_id: 4 })).status === 400, 'hierarquia circular é recusada');
  ok((await ana('PUT', '/users/1', { role: 'gestor' })).status === 400, 'sistema mantém ao menos um administrador');
  const audit = (await ana('GET', '/audit')).data;
  ok(audit.some(a => a.action === 'Permissões alteradas') && audit.some(a => a.action === 'Falha de login'), 'auditoria registra permissões e falhas de login');
  console.log('Duplicar tarefa');
  const tasksP1 = (await ricardo('GET', '/tasks?project=1')).data;
  const mae = tasksP1.find(t => !t.parent_id && tasksP1.some(s => s.parent_id === t.id) && !t.cancelled_at);
  const maeView = (await ricardo('GET', `/tasks/${mae.id}`)).data;
  const nSubs = maeView.subtasks.filter(s => !s.cancelled_at).length;
  ok(maeView.can.duplicate, 'gestor pode duplicar a tarefa');
  const dup = await ricardo('POST', `/tasks/${mae.id}/duplicate`, { title: 'Cópia da tarefa' });
  ok(dup.status === 201 && dup.data.subtasks === nSubs, `tarefa duplicada com as ${nSubs} subtarefas`);
  const dupView = (await ricardo('GET', `/tasks/${dup.data.id}`)).data;
  ok(dupView.title === 'Cópia da tarefa' && dupView.status === 'aberta' && !dupView.assignee_id && !dupView.due_date && dupView.subtasks.length === nSubs
    && dupView.subtasks.every(s => !s.assignee_id && !s.due_date && s.status === 'aberta') && dupView.stage_id && dupView.history.some(h => h.action === 'Tarefa duplicada'),
    'cópia aberta, sem responsáveis e sem prazos, com a mesma classificação e registro no histórico');
  const dup2 = (await ricardo('POST', `/tasks/${mae.id}/duplicate`, { keep_assignees: '1', keep_dates: '1' })).data;
  const dup2View = (await ricardo('GET', `/tasks/${dup2.id}`)).data;
  ok(dup2View.assignee_id === maeView.assignee_id && dup2View.due_date === maeView.due_date && dup2View.title === maeView.title, 'com as opções, mantém responsável e prazo');
  const dupCl = (await ricardo('POST', `/tasks/${clId}/duplicate`, {})).data;
  const dupClView = (await ricardo('GET', `/tasks/${dupCl.id}`)).data;
  const srcCl = (await ricardo('GET', `/tasks/${clId}`)).data;
  ok(dupClView.checklist.items.length === srcCl.checklist.items.length && dupClView.checklist.items.every(i => !i.result && !i.refs.length && !i.assignee_id),
    'check-list duplicado com os itens, sem respostas, fotos nem responsáveis');

  console.log('Dependências');
  const dpNodes = (await ricardo('GET', '/projects/1/nodes')).data;
  ok(dpNodes.some(n => n.type === 'tarefa') && dpNodes.some(n => n.type === 'subtarefa') && dpNodes.some(n => n.type === 'item'), 'opções: tarefas, subtarefas e itens de check-list do projeto');
  const [dpA, dpB, dpC] = tasksP1.filter(t => !t.parent_id && t.task_type !== 'checklist' && t.status !== 'concluida').map(t => t.id);
  const dpAB = await ricardo('POST', '/dependencies', { pred: `t:${dpA}`, succ: `t:${dpB}`, lag_days: 2 });
  ok(dpAB.status === 201, 'cria dependência entre tarefas (com folga)');
  let dpVB = (await ricardo('GET', `/tasks/${dpB}`)).data;
  ok(dpVB.dependencies.predecessors.length === 1 && dpVB.dependencies.predecessors[0].lag_days === 2 && dpVB.dependencies.waiting.length === 1 && dpVB.waiting_on === 1,
    'sucessora mostra a predecessora e fica "aguardando"');
  ok((await ricardo('GET', `/tasks/${dpA}`)).data.dependencies.successors.some(s => s.key === `t:${dpB}`), 'predecessora mostra que libera a sucessora');
  ok((await ricardo('POST', '/dependencies', { pred: `t:${dpA}`, succ: `t:${dpB}` })).status === 400, 'dependência repetida é recusada');
  await ricardo('POST', '/dependencies', { pred: `t:${dpB}`, succ: `t:${dpC}` });
  ok((await ricardo('POST', '/dependencies', { pred: `t:${dpC}`, succ: `t:${dpA}` })).status === 400, 'ligação circular (A→B→C→A) é recusada');
  ok((await ricardo('POST', '/dependencies', { pred: `t:${dpA}`, succ: `t:${dpA}` })).status === 400, 'tarefa não depende dela mesma');
  // Mapa de vínculos: atividades, responsáveis, funções e ligações do projeto, sem valores e respeitando o acesso
  const dpMap = (await ricardo('GET', '/projects/1/dep-map')).data;
  const dpMapA = dpMap.nodes.find(n => n.key === `t:${dpA}`);
  ok(dpMap.can_edit && dpMapA?.responsible_name && Array.isArray(dpMapA.functions) && dpMap.nodes.some(n => n.type === 'item'), 'mapa de vínculos traz tarefas e itens com responsável e funções');
  ok(dpMap.edges.some(e => e.pred === `t:${dpA}` && e.succ === `t:${dpB}` && e.lag_days === 2), 'mapa de vínculos traz as ligações com a folga');
  ok(!/"(rate|daily_rate|cost)"/.test(JSON.stringify(dpMap)), 'mapa de vínculos não traz valores');
  const dpMapRm = dpMap.edges.find(e => e.pred === `t:${dpB}`);
  ok(dpMapRm && dpMap.nodes.some(n => n.key === dpMapRm.succ), 'toda ligação do mapa aponta para atividades do próprio mapa');
  const dpOutro = (await ricardo('GET', '/tasks?project=3')).data.find(t => !t.parent_id);
  ok((await ricardo('POST', '/dependencies', { pred: `t:${dpOutro.id}`, succ: `t:${dpA}` })).status === 400, 'não liga tarefas de projetos diferentes');
  const dpItem = dpNodes.find(n => n.type === 'item');
  ok((await ricardo('POST', '/dependencies', { pred: dpItem.key, succ: `t:${dpC}` })).status === 201, 'item de check-list pode ser predecessor de tarefa');
  const dpClItem = srcCl.checklist.items[0];
  ok((await ricardo('POST', '/dependencies', { pred: `t:${clId}`, succ: `i:${dpClItem.id}` })).status === 400, 'item não depende do próprio check-list');
  ok((await ricardo('POST', '/dependencies', { pred: `i:${srcCl.checklist.items[1].id}`, succ: `i:${dpClItem.id}` })).status === 201
    && (await ricardo('GET', `/tasks/${clId}`)).data.checklist.item_deps[dpClItem.id]?.predecessors.length === 1, 'itens do mesmo check-list podem depender entre si');
  const dpSub = tasksP1.find(t => t.parent_id === mae.id);
  ok((await ricardo('POST', '/dependencies', { pred: `t:${mae.id}`, succ: `t:${dpSub.id}` })).status === 400, 'subtarefa não depende da própria tarefa principal');
  ok((await marcos('POST', '/dependencies', { pred: `t:${dpA}`, succ: `t:${dpC}` })).status === 403, 'colaborador sem gestão das tarefas não cria dependência');
  ok((await ricardo('DELETE', `/dependencies/${dpAB.data.id}`)).status === 200 && !(await ricardo('GET', `/tasks/${dpB}`)).data.dependencies.predecessors.length, 'dependência removida');
  ok((await ricardo('GET', `/tasks/${dpB}`)).data.history.some(h => h.action === 'Dependência removida'), 'adição e remoção ficam no histórico');

  console.log('Dependências: empurrar sucessoras e impacto');
  const mkDep = async (title, start, due) => (await ricardo('POST', '/tasks', { project_id: 1, title, description: 'Teste de dependência', assignee_id: 4, start_date: start, due_date: due, priority: 'media', proof_type: 'nenhuma' })).data.id;
  const xA = await mkDep('Dep A', '2099-01-01', '2099-01-10');
  const xB = await mkDep('Dep B', '2099-01-12', '2099-01-20');
  const xC = await mkDep('Dep C', '2099-01-21', '2099-01-25');
  const xD = await mkDep('Dep D (com folga)', '2099-03-01', '2099-03-05');
  await ricardo('POST', '/dependencies', { pred: `t:${xA}`, succ: `t:${xB}`, lag_days: 1 });
  await ricardo('POST', '/dependencies', { pred: `t:${xB}`, succ: `t:${xC}` });
  await ricardo('POST', '/dependencies', { pred: `t:${xA}`, succ: `t:${xD}` });
  const dpVB1 = (await ricardo('GET', `/tasks/${xB}`)).data;
  const dpVC1 = (await ricardo('GET', `/tasks/${xC}`)).data;
  ok(dpVB1.start_date > '2099-01-10' && dpVC1.start_date > dpVB1.due_date, `ao ligar, a sucessora que começava antes do permitido é alinhada (B ${dpVB1.start_date}→${dpVB1.due_date}, C ${dpVC1.start_date})`);
  ok(!dpVB1.reschedule_count && !dpVB1.impact && dpVB1.history.some(h => h.action === 'Datas ajustadas pela dependência'), 'alinhamento de planejamento não conta como reagendamento nem impacto');
  const dpPrev = (await ricardo('POST', `/tasks/${xA}/impact-preview`, { due_date: '2099-01-15' })).data;
  ok(dpPrev.impacted.length === 2 && dpPrev.impacted.every(i => i.days > 0) && dpPrev.impacted.every(i => i.code !== dpVB1.code || i.new_due > dpVB1.due_date),
    `prévia: reagendar A empurra B e C (D tem folga) (${JSON.stringify(dpPrev.impacted.map(i => [i.code, i.days]))})`);
  const dpReason = (await ricardo('GET', '/settings/reasons')).data[0].id;
  ok((await ricardo('PATCH', `/tasks/${xA}`, { due_date: '2099-01-15', reschedule_reason_id: dpReason })).status === 200, 'reagenda a predecessora (com justificativa)');
  const dpVA = (await ricardo('GET', `/tasks/${xA}`)).data;
  const dpVB2 = (await ricardo('GET', `/tasks/${xB}`)).data;
  const dpVC2 = (await ricardo('GET', `/tasks/${xC}`)).data;
  const dpVD2 = (await ricardo('GET', `/tasks/${xD}`)).data;
  ok(dpVB2.start_date > '2099-01-15' && dpVB2.work_days === dpVB1.work_days && dpVC2.start_date > dpVB2.due_date && dpVC2.work_days === dpVC1.work_days && dpVD2.due_date === '2099-03-05',
    `sucessoras empurradas em cascata mantendo a duração em dias úteis (B ${dpVB2.start_date}→${dpVB2.due_date}, ${dpVB2.work_days} úteis); D não muda`);
  ok(!dpVB2.reschedule_count && !dpVC2.reschedule_count && dpVA.reschedule_count === 1, 'só a causa conta como reagendada; as empurradas não');
  ok(dpVB2.history.some(h => h.action === 'Prazo ajustado por dependência' && h.details.includes('Dep A')) && dpVB2.dep_shift?.days > 0, 'sucessora registra o ajuste e a causa');
  ok(dpVA.impact?.tasks === 2 && dpVA.impact.days > 0 && dpVA.history.some(h => h.action === 'Impacto em outras tarefas'), `impacto na causa: 2 tarefas e os dias-tarefa (${JSON.stringify({ t: dpVA.impact?.tasks, d: dpVA.impact?.days, fim: dpVA.impact?.project_end_days })})`);
  const dpRank = (await ricardo('GET', '/impact-ranking?project=1')).data;
  ok(dpRank[0]?.id === xA && dpRank[0].days === dpVA.impact.days, 'ranking "atrasos com maior impacto" traz a causa');
  // Antecipar não puxa as sucessoras de volta
  await ricardo('PATCH', `/tasks/${xA}`, { due_date: '2099-01-11', reschedule_reason_id: dpReason });
  ok((await ricardo('GET', `/tasks/${xB}`)).data.due_date === dpVB2.due_date, 'antecipar a predecessora não puxa as sucessoras de volta');
  // Antecipar com a opção: puxa as sucessoras o mesmo número de dias, mantendo a duração
  const pvPull = (await ricardo('POST', `/tasks/${xA}/impact-preview`, { due_date: '2099-01-06' })).data;
  ok(!pvPull.impacted.length && pvPull.pullable.some(i => i.key === `t:${xB}`) && pvPull.pullable.every(i => i.days < 0), `prévia ao antecipar: oferece puxar as sucessoras (${JSON.stringify(pvPull.pullable.map(i => [i.code, i.days]))})`);
  const pB0 = (await ricardo('GET', `/tasks/${xB}`)).data, pC0 = (await ricardo('GET', `/tasks/${xC}`)).data, pD0 = (await ricardo('GET', `/tasks/${xD}`)).data;
  ok((await ricardo('POST', `/tasks/${xA}/reschedule`, { due_date: '2099-01-06', reason_id: dpReason, pull_successors: true })).status === 200, 'antecipa a predecessora puxando as sucessoras');
  const pB1 = (await ricardo('GET', `/tasks/${xB}`)).data, pC1 = (await ricardo('GET', `/tasks/${xC}`)).data, pD1 = (await ricardo('GET', `/tasks/${xD}`)).data;
  ok(pB1.start_date < pB0.start_date && pB1.work_days === pB0.work_days && pB1.start_date > '2099-01-06' && pC1.start_date < pC0.start_date && pC1.work_days === pC0.work_days && pC1.start_date > pB1.due_date && pD1.start_date < pD0.start_date,
    `sucessoras puxadas em cascata mantendo a duração (B ${pB0.start_date}→${pB1.start_date}, C ${pC0.start_date}→${pC1.start_date}, D ${pD0.start_date}→${pD1.start_date})`);
  ok(!pB1.reschedule_count && pB1.history.some(h => h.action === 'Prazo antecipado por dependência') && (await ricardo('GET', `/tasks/${xA}`)).data.history.some(h => h.action === 'Sucessoras antecipadas'), 'puxada não conta como reagendamento e fica no histórico das duas pontas');
  // Término com atraso: empurra pelo atraso real
  const xE = await mkDep('Dep E (atrasada)', '2020-01-01', '2020-01-05');
  const xF = await mkDep('Dep F', '2020-01-06', '2020-01-08');
  await ricardo('POST', '/dependencies', { pred: `t:${xE}`, succ: `t:${xF}` });
  await ricardo('POST', `/tasks/${xE}/actions/conclude`, { ...SD, comment: 'Concluída com atraso' });
  const dpVF = (await ricardo('GET', `/tasks/${xF}`)).data;
  ok(dpVF.start_date > '2020-01-06' && dpVF.due_date > '2020-01-08' && !dpVF.reschedule_count && (await ricardo('GET', `/tasks/${xE}`)).data.impact?.tasks === 1,
    'predecessora concluída com atraso empurra a sucessora (sem penalizá-la) e registra o impacto');
  const dpFin = (await ricardo('GET', `/tasks/${xF}`)).data.dependencies.predecessors.find(p => p.key === `t:${xE}`);
  ok(dpFin?.done && dpFin.finish_date && dpFin.finish_date > '2020-01-05', `dependências mostram a data real da finalização (${dpFin?.finish_date})`);
  // Etapa 3: Gantt com ligações e caminho crítico; impacto no relatório e na pessoa
  const dpXG = await mkDep('Dep G (fim)', '2099-12-01', '2099-12-31');
  await ricardo('POST', '/dependencies', { pred: `t:${xC}`, succ: `t:${dpXG}` });
  await ricardo('PATCH', `/tasks/${xC}`, { due_date: '2099-12-10', reschedule_reason_id: dpReason });
  const dpRep = (await ricardo('GET', '/reports?type=projeto&id=1&level=resumo')).data;
  const dpGG = dpRep.gantt_tasks.find(t => t.id === dpXG), dpGC = dpRep.gantt_tasks.find(t => t.id === xC);
  ok(dpGG?.preds.some(p => p.key === `t:${xC}`) && dpGG.critical && dpGC.critical && !dpRep.gantt_tasks.find(t => t.id === xD).critical,
    'Gantt do relatório: ligações e caminho crítico (C → G, sem folga, até a data final)');
  ok(dpRep.impact_rank.some(r => r.id === xA) && dpRep.impact_rank.some(r => r.id === xC), 'relatório traz os atrasos com maior impacto');
  const dpUImp = (await ricardo('GET', '/users/4')).data.impact;
  ok(dpUImp && dpUImp.days >= 10 && dpUImp.list.some(x => x.id === xA), 'página da pessoa soma o impacto dos atrasos das tarefas dela');

  console.log('Calendário de trabalho');
  const muns = (await ricardo('GET', '/ibge/municipios?uf=RS')).data;
  ok(muns.some(m => m.nome === 'Canoas' && m.id === 4304606), 'lista de municípios do estado (IBGE)');
  const calProj = await ricardo('POST', '/projects', { name: 'Obra Canoas', client: 'Cliente Teste', status: 'em_andamento', uf: 'RS', municipio: 'Canoas', ibge_code: 4304606 });
  ok(calProj.status === 201 && calProj.data.holidays?.ok && calProj.data.holidays.count >= 3 && calProj.data.holidays.municipal_found,
    `ao cadastrar a obra com estado/município, os feriados são buscados (${JSON.stringify(calProj.data.holidays)})`);
  const cpId = calProj.data.id;
  const yr = new Date().getFullYear();
  let cal = (await ricardo('GET', `/projects/${cpId}/calendar?year=${yr}`)).data;
  ok(cal.days.some(d => d.scope === 'municipal' && d.name === 'Dia do Município' && d.date === `${yr}-06-27`)
    && cal.days.some(d => d.scope === 'estadual' && d.date === `${yr}-09-20`) && cal.days.some(d => d.scope === 'nacional' && d.name === 'Natal'),
    'calendário da obra: nacionais (calculados), estadual e municipal');
  ok(cal.days.find(d => d.name === 'Corpus Christi')?.off && cal.days.find(d => d.name === 'Carnaval (segunda)')?.off, 'Carnaval e Corpus Christi não trabalhados por padrão');
  // Dias úteis: semana com o feriado municipal de 27/06 (no ano seguinte, para não depender do dia da semana deste ano)
  const mkCal = async (title, start, due) => (await ricardo('POST', '/tasks', { project_id: cpId, title, description: 'Teste de calendário', start_date: start, due_date: due, priority: 'media', proof_type: 'nenhuma' })).data.id;
  const tW = await mkCal('Semana comum', '2099-03-09', '2099-03-13');
  const tWv = (await ricardo('GET', `/tasks/${tW}`)).data;
  ok(tWv.work_days === 5 && tWv.calendar_days === 5, 'quadro de prazo: 5 dias úteis em uma semana de segunda a sexta');
  const tWe = await mkCal('Com fim de semana', '2099-03-09', '2099-03-20');
  ok((await ricardo('GET', `/tasks/${tWe}`)).data.work_days === 10, 'fim de semana não conta como dia útil (12 corridos = 10 úteis)');
  // Natal de 2098 cai numa quinta: semana de 22 (seg) a 26/12 (sex) tem 4 dias úteis
  const tNat = await mkCal('Semana do Natal', '2098-12-22', '2098-12-26');
  ok((await ricardo('GET', `/tasks/${tNat}`)).data.work_days === 4, 'feriado nacional (Natal) não conta como dia útil');
  // A obra trabalha no Natal → volta a contar
  ok((await ricardo('PATCH', `/projects/${cpId}/calendar/days`, { date: '2098-12-25', working: true, name: 'Natal' })).status === 200, 'obra marca que trabalha num feriado');
  ok((await ricardo('GET', `/tasks/${tNat}`)).data.work_days === 5, 'feriado trabalhado volta a contar como dia útil');
  // Dia não trabalhado só da obra
  ok((await ricardo('POST', `/projects/${cpId}/calendar/days`, { date: '2099-03-11', name: 'Paralisação' })).status === 201
    && (await ricardo('GET', `/tasks/${tW}`)).data.work_days === 4, 'dia não trabalhado da obra desconta dos dias úteis');
  // Dia não trabalhado da empresa (Configurações) e sábado trabalhado
  ok((await marcos('PUT', '/settings/calendar', { work_saturday: true })).status === 403, 'colaborador não altera o calendário da empresa');
  await ricardo('PUT', '/settings/calendar', { company_days: [{ date: '2099-03-10', name: 'Recesso' }] });
  ok((await ricardo('GET', `/tasks/${tW}`)).data.work_days === 3, 'dia não trabalhado da empresa vale para todas as obras');
  await ricardo('PUT', '/settings/calendar', { work_saturday: true, company_days: [] });
  ok((await ricardo('GET', `/tasks/${tWe}`)).data.work_days === 9 + 1, 'com sábado trabalhado, o sábado passa a contar (9 úteis com a paralisação + 1 sábado)');
  await ricardo('PUT', '/settings/calendar', { work_saturday: false });
  ok((await ricardo('GET', '/settings/calendar')).data.company_days.length === 0, 'configurações do calendário salvas');


  console.log('Datas automáticas e datas da tarefa principal');
  const mkBlank = async title => (await ricardo('POST', '/tasks', { project_id: cpId, title, description: 'Sem datas', priority: 'media', proof_type: 'nenhuma' })).data.id;
  const pFix = await mkCal('Predecessora com datas', '2099-03-02', '2099-03-06');
  const sBlank = await mkBlank('Sucessora sem datas');
  await ricardo('POST', '/dependencies', { pred: `t:${pFix}`, succ: `t:${sBlank}`, lag_days: 2 });
  let sbv = (await ricardo('GET', `/tasks/${sBlank}`)).data;
  ok(sbv.start_date === '2099-03-12' && !sbv.due_date && sbv.history.some(h => h.action === 'Datas definidas pelas dependências'),
    `sem início: começa depois do término da predecessora + folga em dias úteis (sex 06/03 → seg 09, ter 10, qua 11 é paralisação da obra → qui 12/03) → ${sbv.start_date}`);
  const preBlank = await mkBlank('Predecessora sem término');
  await ricardo('PATCH', `/tasks/${preBlank}`, { start_date: '2099-02-23' });
  await ricardo('POST', '/dependencies', { pred: `t:${preBlank}`, succ: `t:${pFix}` });
  const pbv = (await ricardo('GET', `/tasks/${preBlank}`)).data;
  ok(pbv.due_date === '2099-02-27', `sem término: termina no dia útil antes da sucessora (sucessora começa seg 02/03 → sex 27/02) → ${pbv.due_date}`);
  // Subtarefa sem datas: usa as datas da tarefa principal
  const subNo = (await ricardo('POST', '/tasks', { parent_id: pFix, title: 'Sub sem datas', description: 'x', priority: 'media', proof_type: 'nenhuma' })).data.id;
  const subV = (await ricardo('POST', `/tasks/${subNo}/parent-dates`, {})).data;
  ok(subV.start_date === '2099-03-02' && subV.due_date === '2099-03-06' && subV.history.some(h => h.action === 'Datas copiadas da tarefa principal'), 'botão copia início e término da tarefa principal para a subtarefa');
  ok((await ricardo('POST', `/tasks/${subNo}/parent-dates`, {})).status === 400, 'botão só vale para subtarefa sem datas');
  ok((await ricardo('POST', `/tasks/${pFix}/parent-dates`, {})).status === 400, 'botão só existe em subtarefas');


  // Subtarefa criada em branco, ligada a uma predecessora e a uma sucessora: as datas saem dos dois vínculos
  const pX = await mkCal('Pred da sub', '2099-03-16', '2099-03-20');
  const sX = await mkCal('Suc da sub', '2099-03-30', '2099-04-03');
  const subX = (await ricardo('POST', '/tasks', { parent_id: pFix, title: 'Sub em branco', description: 'x', priority: 'media', proof_type: 'nenhuma' })).data.id;
  ok(!(await ricardo('GET', `/tasks/${subX}`)).data.due_date, 'subtarefa nasce sem datas');
  await ricardo('POST', '/dependencies', { pred: `t:${pX}`, succ: `t:${subX}` });
  await ricardo('POST', '/dependencies', { pred: `t:${subX}`, succ: `t:${sX}` });
  const subXv = (await ricardo('GET', `/tasks/${subX}`)).data;
  ok(subXv.start_date === '2099-03-23' && subXv.due_date === '2099-03-27' && subXv.work_days === 5,
    `subtarefa em branco recebe início pela predecessora (seg 23/03) e término antes da sucessora (sex 27/03) → ${subXv.start_date} a ${subXv.due_date}`);

  // Tipos de projeto: cadastro em Configurações, escolha no projeto, agrupamento e análise no Dashboard
  const pTypes = (await ricardo('GET', '/settings/project-types')).data;
  ok(pTypes.map(t => t.name).join('|') === 'Orçamento|Consultoria|Obra|Reforma', 'tipos de projeto padrão cadastrados');
  ok((await marcos('PUT', '/settings/project-types', { types: [] })).status === 403, 'colaborador não altera os tipos de projeto');
  const tObra = pTypes.find(t => t.name === 'Obra').id;
  const tRef = pTypes.find(t => t.name === 'Reforma').id;
  const ptA = (await ricardo('POST', '/projects', { name: 'Obra Tipo A', client: 'Cliente T', type_id: tObra })).data.id;
  const ptB = (await ricardo('POST', '/projects', { name: 'Reforma Tipo B', status: 'em_andamento', client: 'Cliente T', type_id: tRef })).data.id;
  ok((await ricardo('GET', `/projects/${ptA}`)).data.type_name === 'Obra', 'projeto guarda o tipo escolhido');
  ok((await ricardo('POST', '/projects', { name: 'X', client: 'Y', type_id: 99999 })).status === 400, 'tipo inexistente é recusado');
  const ptInt = (await ricardo('POST', '/projects', { name: 'Área T', kind: 'interno', type_id: tObra })).data.id;
  ok((await ricardo('GET', `/projects/${ptInt}`)).data.type_id === null, 'área interna não recebe tipo');
  await ricardo('POST', '/tasks', { project_id: ptB, title: 'Demolição', description: 'x', priority: 'media', proof_type: 'nenhuma', due_date: '2000-01-10' });
  const dTypes = (await ricardo('GET', '/dashboard')).data.by_type;
  const dRef = dTypes.find(t => t.name === 'Reforma');
  ok(dRef && dRef.projects >= 1 && dRef.summary.total >= 1 && dRef.summary.late >= 1, 'Dashboard: análise por tipo conta projetos, tarefas e atrasos do tipo');
  ok(dTypes.some(t => t.id === null && t.name === 'Sem tipo'), 'Dashboard: projetos sem tipo aparecem em "Sem tipo"');
  ok(!dTypes.some(t => t.name === 'Orçamento'), 'Dashboard: tipos sem projetos não aparecem');
  // Configurações: renomear, inativar, incluir e excluir
  const typeBody = list => list.map(t => ({ id: t.id, name: t.name, active: t.active }));
  ok((await ricardo('PUT', '/settings/project-types', { types: typeBody(pTypes).filter(t => t.id !== tRef) })).status === 400, 'tipo em uso não pode ser excluído');
  ok((await ricardo('PUT', '/settings/project-types', { types: [...typeBody(pTypes), { name: 'obra' }] })).status === 400, 'tipo repetido é recusado');
  let tSaved = (await ricardo('PUT', '/settings/project-types', { types: [...typeBody(pTypes).map(t => (t.id === tRef ? { ...t, active: false } : t)), { name: 'Manutenção predial' }] })).data;
  ok(tSaved.length === 5 && !tSaved.find(t => t.id === tRef).active && tSaved.find(t => t.id === tRef).use_count >= 1, 'inclui tipo novo e inativa tipo em uso');
  ok(!(await ricardo('GET', '/settings/project-types')).data.some(t => t.id === tRef), 'tipo inativo some da lista para novos projetos');
  ok((await ricardo('POST', '/projects', { name: 'X2', client: 'Y', type_id: tRef })).status === 400, 'tipo inativo não vale para novo projeto');
  ok((await ricardo('PUT', `/projects/${ptB}`, { name: 'Reforma Tipo B (editada)' })).status === 200 && (await ricardo('GET', `/projects/${ptB}`)).data.type_id === tRef, 'projeto mantém o tipo inativo ao ser editado');
  tSaved = (await ricardo('PUT', '/settings/project-types', { types: typeBody(tSaved).filter(t => t.name !== 'Manutenção predial') })).data;
  ok(tSaved.length === 4, 'tipo sem uso pode ser excluído');

  // Planejamento da semana (tela do usuário): projetos disponíveis e criação já direcionada à pessoa
  const marcosId = 4;
  const planM = (await ricardo('GET', `/users/${marcosId}`)).data;
  ok(Array.isArray(planM.plan_projects) && planM.plan_projects.length > 0 && planM.plan_projects.every(p => p.code && p.name), 'tela do usuário traz os projetos para planejar a semana');
  const wpProj = planM.plan_projects[0].id;
  const wpId = (await ricardo('POST', '/tasks', { project_id: wpProj, title: 'Planejada na semana', description: 'Planejada na semana', assignee_id: marcosId, start_date: '2099-05-04', due_date: '2099-05-04', priority: 'alta', proof_type: 'foto' })).data.id;
  const wpT = (await ricardo('GET', `/users/${marcosId}`)).data.tasks.find(t => t.id === wpId);
  ok(wpT && wpT.due_date === '2099-05-04' && wpT.assignee_id === marcosId, 'tarefa criada pelo planejamento aparece na semana da pessoa');
  const encerrado = (await ricardo('GET', '/projects')).data.find(p => p.status === 'concluido');
  ok(!encerrado || !planM.plan_projects.some(p => p.id === encerrado.id), 'projeto concluído não aparece para planejar');

  // Avanço parcial (%) opcional: tarefa, subtarefa e item de check-list; preenche o Gantt
  const pgT = (await ricardo('POST', '/tasks', { project_id: 1, title: 'Tarefa com avanço', description: 'x', assignee_id: 4, priority: 'media', proof_type: 'nenhuma', start_date: '2099-08-03', due_date: '2099-08-14' })).data.id;
  ok((await ricardo('GET', `/tasks/${pgT}`)).data.progress_pct === null, 'avanço nasce não informado');
  ok((await camila('POST', `/tasks/${pgT}/progress`, { progress: 10 })).status === 404 || (await camila('POST', `/tasks/${pgT}/progress`, { progress: 10 })).status === 403, 'quem não é responsável nem gestor não informa avanço');
  ok((await marcos('POST', `/tasks/${pgT}/progress`, { progress: 140 })).status === 400, 'avanço fora de 0–100 é recusado');
  let pgV = (await marcos('POST', `/tasks/${pgT}/progress`, { progress: 40 })).data;
  ok(pgV.progress_pct === 40 && pgV.status === 'em_andamento' && pgV.history.some(h => h.action === 'Avanço atualizado' && /não informado → 40%/.test(h.details || '')), 'responsável informa 40%: tarefa entra em andamento e fica no histórico');
  const pgG = (await ricardo('GET', '/gantt?project=1')).data.tasks.find(x => x.id === pgT);
  ok(pgG && pgG.progress_pct === 40, 'Gantt recebe o avanço da tarefa');
  pgV = (await marcos('POST', `/tasks/${pgT}/progress`, { progress: null })).data;
  ok(pgV.progress_pct === null && pgV.history.some(h => h.action === 'Avanço removido'), 'avanço pode ser removido (opcional)');
  const pgSub = (await ricardo('POST', '/tasks', { parent_id: pgT, title: 'Sub com avanço', description: 'x', assignee_id: 4, priority: 'media', proof_type: 'nenhuma' })).data.id;
  const pgNoStart = await marcos('POST', `/tasks/${pgSub}/progress`, { progress: 75 });
  ok(pgNoStart.status === 400 && /data de início/.test(pgNoStart.data.error), 'subtarefa sem data de início: avanço exige informar o início');
  ok((await marcos('POST', `/tasks/${pgSub}/progress`, { progress: 75, start_date: '2099-01-01' })).status === 400, 'data de início no futuro é recusada');
  const pgSubV = (await marcos('POST', `/tasks/${pgSub}/progress`, { progress: 75, start_date: '2026-01-05' })).data;
  ok(pgSubV.progress_pct === 75 && pgSubV.start_date === '2026-01-05' && pgSubV.history.some(h => h.action === 'Data de início informada'), 'subtarefa aceita avanço com a data de início (gravada no histórico)');
  // Enviar e concluir sem data de início também exigem informar o início
  const nsT = (await ricardo('POST', '/tasks', { project_id: 1, title: 'Sem início', description: 'x', assignee_id: 4, priority: 'media', proof_type: 'nenhuma' })).data.id;
  const nsSub = await marcos('POST', `/tasks/${nsT}/actions/submit`);
  ok(nsSub.status === 400 && /data de início/.test(nsSub.data.error), 'enviar para conferência sem data de início é bloqueado');
  ok((await ricardo('POST', `/tasks/${nsT}/actions/conclude`, {})).status === 400, 'concluir diretamente sem data de início é bloqueado');
  const nsV = (await ricardo('POST', `/tasks/${nsT}/actions/conclude`, { start_date: '2026-02-02' })).data;
  ok(nsV.start_date === '2026-02-02', 'concluir informando a data de início');
  ok(nsV.due_date === nsV.completed_at.slice(0, 10) || !!nsV.due_date, 'sem prazo: ao concluir, o prazo final vira o dia da conclusão');
  ok(nsV.history.some(h => h.action === 'Prazo definido na conclusão') && nsV.on_time === true && !nsV.reschedule_count, 'prazo automático fica no histórico, não conta como reagendamento e a entrega fica no prazo');
  const nsT2 = (await ricardo('POST', '/tasks', { project_id: 1, title: 'Sem prazo — envio', description: 'x', assignee_id: 4, priority: 'media', proof_type: 'nenhuma', start_date: '2026-03-02' })).data.id;
  const nsV2 = (await marcos('POST', `/tasks/${nsT2}/actions/submit`)).data;
  ok(!!nsV2.due_date && nsV2.history.some(h => h.action === 'Prazo definido na conclusão'), 'sem prazo: ao enviar para conferência, o prazo final vira o dia da entrega');
  // Realizado x previsto: conclusão real, antecipação/atraso e tempo total percorrido
  const rlT = (await ricardo('POST', '/tasks', { project_id: 1, title: 'Antecipada', description: 'x', assignee_id: 4, priority: 'media', proof_type: 'nenhuma', start_date: '2026-03-02', due_date: '2099-03-31' })).data.id;
  const rlV = (await ricardo('POST', `/tasks/${rlT}/actions/conclude`, {})).data;
  ok(rlV.actual && rlV.actual.vs_due < 0 && rlV.actual.start === '2026-03-02' && rlV.actual.calendar_days > 1 && rlV.actual.work_days > 0, 'concluída antes do prazo: desvio negativo (antecipada) e tempo total em dias úteis e corridos');
  const rlL = (await ricardo('POST', '/tasks', { project_id: 1, title: 'Atrasada', description: 'x', assignee_id: 4, priority: 'media', proof_type: 'nenhuma', start_date: '2026-03-02', due_date: '2026-03-06' })).data.id;
  const rlLV = (await ricardo('POST', `/tasks/${rlL}/actions/conclude`, {})).data;
  ok(rlLV.actual.vs_due > 0 && rlLV.actual.planned_work_days === 5, 'concluída após o prazo: desvio positivo e duração planejada');
  const rlG = (await ricardo('GET', '/gantt?project=1')).data.tasks.find(x => x.id === rlL);
  ok(rlG && rlG.actual && rlG.actual.vs_due === rlLV.actual.vs_due, 'Gantt recebe a conclusão real e o desvio');
  // Avanço 100%: o status muda (responsável → Aguardando conferência; gestor pode concluir direto)
  const mk100 = async (title, proof) => (await ricardo('POST', '/tasks', { project_id: 1, title, description: 'x', assignee_id: 4, priority: 'media', proof_type: proof, start_date: '2026-03-02', due_date: '2099-03-31' })).data.id;
  const h1 = await mk100('100 envio', 'nenhuma');
  const h1v = (await marcos('POST', `/tasks/${h1}/progress`, { progress: 100 })).data;
  ok(h1v.status === 'aguardando_conferencia' && h1v.progress_pct === 100, 'responsável dá 100%: tarefa vai para Aguardando conferência');
  const h2 = await mk100('100 conclui', 'nenhuma');
  const h2v = (await ricardo('POST', `/tasks/${h2}/progress`, { progress: 100, finish: 'conclude' })).data;
  ok(h2v.status === 'concluida', 'gestor dá 100% escolhendo concluir: tarefa concluída');
  const h3 = await mk100('100 sem foto', 'foto');
  const h3r = await marcos('POST', `/tasks/${h3}/progress`, { progress: 100 });
  const h3v = (await ricardo('GET', `/tasks/${h3}`)).data;
  ok(h3r.status === 400 && /Comprovação/.test(h3r.data.error) && h3v.progress_pct === null && h3v.status === 'aberta', '100% sem a comprovação exigida é recusado e nada é gravado');
  // Data de conclusão informada com atraso: vai para autorização de quem confere
  const mkDone = async title => (await ricardo('POST', '/tasks', { project_id: 1, title, description: 'x', assignee_id: 4, priority: 'media', proof_type: 'nenhuma', start_date: '2026-03-02', due_date: '2026-03-10' })).data.id;
  const c1 = await mkDone('Data autorizada');
  ok((await marcos('POST', `/tasks/${c1}/actions/submit`, { done_date: '2099-01-01' })).status === 400, 'data de conclusão no futuro é recusada');
  ok((await marcos('POST', `/tasks/${c1}/actions/submit`, { done_date: '2026-02-01' })).status === 400, 'data de conclusão antes do início é recusada');
  let c1v = (await marcos('POST', `/tasks/${c1}/actions/submit`, { done_date: '2026-03-09' })).data;
  ok(c1v.status === 'aguardando_conferencia' && c1v.done_date_status === 'pendente' && c1v.claimed_done_date === '2026-03-09' && c1v.on_time === false, 'responsável informa que terminou em 09/03: fica aguardando autorização (até lá vale o registro)');
  ok((await ricardo('POST', `/tasks/${c1}/actions/approve`, {})).status === 400, 'aprovar exige decidir sobre a data informada');
  c1v = (await ricardo('POST', `/tasks/${c1}/actions/approve`, { date_decision: 'autorizar' })).data;
  ok(c1v.status === 'concluida' && c1v.delivered_date === '2026-03-09' && c1v.on_time === true && c1v.done_date_status === 'autorizada'
    && c1v.actual.filling_delay_days > 0 && c1v.actual.registered > '2026-03-09', 'superior autoriza: conta como entregue no prazo e registra o atraso de preenchimento');
  const c2 = await mkDone('Data negada');
  await marcos('POST', `/tasks/${c2}/actions/submit`, { done_date: '2026-03-09' });
  const c2v = (await ricardo('POST', `/tasks/${c2}/actions/approve`, { date_decision: 'registro' })).data;
  ok(c2v.done_date_status === 'negada' && c2v.on_time === false && c2v.delivered_date > '2026-03-10' && !c2v.filling_delay_days, 'superior nega: vale a data do registro (atrasada)');
  const c3 = await mkDone('Outra data');
  await marcos('POST', `/tasks/${c3}/actions/submit`, { done_date: '2026-03-09' });
  ok((await ricardo('POST', `/tasks/${c3}/actions/approve`, { date_decision: 'outra' })).status === 400, 'negar com outra data exige a data');
  const c3v = (await ricardo('POST', `/tasks/${c3}/actions/approve`, { date_decision: 'outra', decided_date: '2026-03-12' })).data;
  ok(c3v.delivered_date === '2026-03-12' && c3v.done_date_status === 'negada' && c3v.on_time === false && c3v.filling_delay_days > 0, 'superior define outra data (12/03): vale essa data, com atraso de preenchimento');
  const c4 = await mkDone('Devolvida');
  await marcos('POST', `/tasks/${c4}/actions/submit`, { done_date: '2026-03-09' });
  const c4v = (await ricardo('POST', `/tasks/${c4}/actions/return`, { comment: 'Refazer acabamento' })).data;
  ok(c4v.status === 'em_andamento' && !c4v.claimed_done_date && !c4v.done_date_status, 'devolver para ajustes descarta a data informada');
  const c5 = await mkDone('Conclusão direta com data');
  const c5v = (await ricardo('POST', `/tasks/${c5}/actions/conclude`, { done_date: '2026-03-08' })).data;
  ok(c5v.delivered_date === '2026-03-08' && c5v.on_time === true && c5v.filling_delay_days > 0, 'superior conclui direto informando o dia real (com atraso de preenchimento)');
  // Indicadores de execução do usuário: média de dias, antecipadas e atraso de preenchimento
  const ust = (await ricardo('GET', '/users/4')).data.stats;
  ok(ust.exec_days_avg > 0 && ust.exec_work_days_avg > 0 && ust.exec_count > 0, `média de dias de execução (${ust.exec_days_avg} corridos · ${ust.exec_work_days_avg} úteis)`);
  ok(ust.early >= 2 && ust.early_days_avg > 0, `tarefas antecipadas contadas (${ust.early})`);
  ok(ust.filling_delays >= 3 && ust.filling_delay_days_avg > 0 && ust.behavior.some(b => /atraso de preenchimento/.test(b)), `atraso de preenchimento contado (${ust.filling_delays}) e no resumo do comportamento`);
  // ---------- Contratos: liberação, área restrita, medições e faturamento ----------
  const kAnaId = (await ana('GET', '/auth/me')).data.user.id;
  ok((await ana('GET', '/contracts')).status === 403, 'sem liberação, nem o administrador acessa Contratos');
  ok(!(await ana('GET', '/meta')).data.can.contracts, 'menu Contratos oculto sem liberação');
  const kAnaU = (await ana('GET', `/users/${kAnaId}`)).data.user;
  ok((await ana('PUT', `/users/${kAnaId}`, { ...kAnaU, can_contracts: true })).status === 200, 'administrador libera Contratos para si');
  const kAnaC = await login('ana@charao.eng.br');
  ok((await kAnaC('GET', '/meta')).data.can.contracts === true, 'liberado: menu Contratos aparece');
  const kCtBody = { client: 'Orbe Consultoria', title: 'Gerenciamento', scope: 'Relatórios técnicos e planejamento', bulletin_prefix: 'orbe', payment_info: 'Santander', start_date: '2026-01-01',
    items: [{ description: 'Entrega de projetos', unit: 'vb', unit_price: '10.000,00', quantity: 12 }, { description: 'Aditivo - apoio', unit: 'vb', unit_price: 3500, quantity: 2, additive: true }] };
  const kCtId = (await kAnaC('POST', '/contracts', kCtBody)).data.id;
  let kCt = (await kAnaC('GET', `/contracts/${kCtId}`)).data;
  ok(kCt.code === 'CT-001' && kCt.bulletin_prefix === 'ORBE' && kCt.summary.value === 127000 && kCt.items[0].unit_price === 10000, `contrato cadastrado com itens e aditivo (valor ${kCt.summary.value})`);
  ok((await ricardo('GET', `/contracts/${kCtId}`)).status === 403, 'gestor sem liberação não vê o contrato');
  ok((await kAnaC('PUT', `/contracts/${kCtId}`, { status: 'suspenso' })).data.status === 'suspenso' && (await kAnaC('PUT', `/contracts/${kCtId}`, { status: 'vigente' })).data.items.length === 2, 'muda a situação do contrato sem reenviar os itens');
  const kM1 = (await kAnaC('POST', `/contracts/${kCtId}/measurements`, { ref_month: '2026-01' })).data.id;
  ok((await kAnaC('POST', `/contracts/${kCtId}/measurements`, { ref_month: '2026-02' })).status === 400, 'só um rascunho por vez');
  let kMv = (await kAnaC('GET', `/measurements/${kM1}`)).data;
  ok(kMv.code === 'ORBE0001.26' && kMv.period_start === '2026-01-01' && kMv.period_end === '2026-01-31' && kMv.status === 'rascunho', 'boletim numerado (ORBE0001.26) com o período do mês');
  ok((await kAnaC('POST', `/measurements/${kM1}/actions/issue`)).status === 400, 'não emite medição vazia');
  const kIt1 = kCt.items[0].id;
  const dec8 = (await kAnaC('PUT', `/measurements/${kM1}`, { lines: { [kIt1]: '0,12345678' } })).data;
  ok(dec8.rows[0].qty === 0.12345678 && dec8.rows[0].bal_qty === 11.87654322, 'quantidade medida aceita até 8 casas decimais');
  kMv = (await kAnaC('PUT', `/measurements/${kM1}`, { lines: { [kIt1]: 1 }, adjustments: [{ description: 'Desconto AMIL', amount: '-158,95' }] })).data;
  ok(kMv.totals.measured === 10000 && kMv.totals.adj === -158.95 && kMv.totals.to_bill === 9841.05 && kMv.rows[0].bal_qty === 11, `totais do boletim: medição 10.000, desconto −158,95, a faturar ${kMv.totals.to_bill}`);
  kMv = (await kAnaC('POST', `/measurements/${kM1}/actions/issue`)).data;
  ok(kMv.status === 'emitida' && !kMv.can.edit, 'medição emitida (não edita mais)');
  ok((await kAnaC('PUT', `/measurements/${kM1}`, { lines: { [kIt1]: 2 } })).status === 400, 'emitida não aceita alteração');
  const kM2 = (await kAnaC('POST', `/contracts/${kCtId}/measurements`, { ref_month: '2026-02' })).data.id;
  let kMv2 = (await kAnaC('GET', `/measurements/${kM2}`)).data;
  ok(kMv2.adjustments.some(a => a.description === 'Desconto AMIL' && a.prev === -158.95 && a.amount === 0), 'desconto recorrente repetido na medição seguinte, com o acumulado anterior');
  kMv2 = (await kAnaC('PUT', `/measurements/${kM2}`, { lines: { [kIt1]: 1 } })).data;
  ok(kMv2.rows[0].prev_qty === 1 && kMv2.rows[0].acc_qty === 2 && kMv2.rows[0].bal_qty === 10 && kMv2.totals.prev === 10000, 'acumulado anterior, acumulado atual e saldo contratual');
  ok((await kAnaC('POST', `/measurements/${kM1}/actions/bill`, {})).status === 400, 'faturar exige o nº da NF');
  kMv = (await kAnaC('POST', `/measurements/${kM1}/actions/bill`, { nf_number: '123', nf_date: '2026-02-05' })).data;
  ok(kMv.status === 'faturada' && kMv.nf_number === '123', 'medição faturada com NF');
  kMv = (await kAnaC('POST', `/measurements/${kM1}/actions/receive`, { paid_date: '2026-02-20' })).data;
  ok(kMv.status === 'recebida' && kMv.paid_amount === 9841.05, 'recebimento registrado (valor do boletim)');
  ok(!kMv.mc_task, 'recebimento sem resposta não cria a tarefa do Mais Controle (o sistema sempre pergunta)');
  await kAnaC('POST', '/measurements/' + kM1 + '/actions/undo');
  kMv = (await kAnaC('POST', '/measurements/' + kM1 + '/actions/receive', { paid_date: '2026-02-20', mc_task: true })).data;
  // Com o Sim, o recebimento cria no Financeiro a tarefa de atualizar o Mais Controle (desfazer cancela; dá para não criar)
  // (a tarefa fica na área restrita do Financeiro: quem não tem o Financeiro não a abre, mas vê o código e a situação na medição)
  ok(kMv.mc_task?.code && !kMv.mc_task.cancelled_at && kMv.mc_task.status !== 'concluida' && (await kAnaC('GET', `/tasks/${kMv.mc_task.id}`)).status === 404, 'recebimento cria a tarefa do Mais Controle na área restrita do Financeiro');
  const kUndo = (await kAnaC('POST', `/measurements/${kM1}/actions/undo`)).data;
  ok(kUndo.status === 'faturada' && kUndo.mc_task?.cancelled_at, 'desfazer o recebimento cancela a tarefa do Mais Controle aberta');
  kMv = (await kAnaC('POST', `/measurements/${kM1}/actions/receive`, { paid_date: '2026-02-20', mc_task: false })).data;
  ok(kMv.status === 'recebida' && !kMv.mc_task, 'recebimento sem criar a tarefa do Mais Controle (resposta Não)');
  const kDsh = (await kAnaC('GET', '/contracts/dashboard')).data;
  ok(kDsh.totals.value === 127000 && kDsh.totals.measured === 9841.05 && kDsh.totals.received === 9841.05 && kDsh.totals.drafts === 1 && kDsh.series.length === 12, 'faturamento global: contratado, medido, recebido e série mensal');
  const kAnn = kDsh.annual.find(y => y.year === '2026');
  ok(kAnn && kAnn.billed[1] === 9841.05 && kAnn.received[1] === 9841.05 && kAnn.measured[0] === 9841.05 && kAnn.totals.billed === 9841.05, 'comparativo anual: meses de medido (jan), faturado e recebido (fev)');
  ok((await kAnaC('POST', `/measurements/${kM2}/actions/delete`)).data.deleted, 'rascunho pode ser excluído');
  // Área restrita: tarefas só para liberados (inclusive administradores)
  const kArea = kDsh.area_id;
  ok(!!kArea, 'área interna restrita de Contratos criada');
  const kCtTask = (await kAnaC('POST', '/tasks', { project_id: kArea, title: 'Emitir medição de outubro', description: 'x', priority: 'media', proof_type: 'nenhuma' })).data.id;
  ok(!!kCtTask, 'liberado cria tarefa na área restrita');
  ok((await ricardo('GET', `/tasks/${kCtTask}`)).status === 404 && !(await ricardo('GET', '/tasks')).data.some(t => t.id === kCtTask), 'sem liberação, a tarefa da área restrita não aparece');
  ok(!(await ricardo('GET', '/projects')).data.some(p => p.id === kArea), 'sem liberação, a área restrita não aparece em Projetos');
  ok((await ricardo('POST', '/tasks', { project_id: kArea, title: 'x', description: 'x', priority: 'media', proof_type: 'nenhuma' })).status === 403, 'sem liberação não cria tarefa na área restrita');
  ok((await kAnaC('POST', '/tasks', { project_id: kArea, title: 'y', description: 'x', assignee_id: (await ricardo('GET', '/auth/me')).data.user.id, priority: 'media', proof_type: 'nenhuma' })).status === 400, 'não atribui tarefa restrita a quem não é liberado');
  ok(!(await ricardo('GET', '/dashboard')).data.internal_areas.some(p => p.id === kArea), 'Dashboard de quem não é liberado não mostra a área restrita');

  // ---------- Tarefas financeiras: liberação própria, parcelas pendente/paga e tarefas na área restrita ----------
  ok((await kAnaC('GET', '/finance/month')).status === 403, 'sem a liberação própria, Tarefas financeiras ficam fechadas (mesmo com Contratos)');
  const fAnaU = (await kAnaC('GET', `/users/${kAnaId}`)).data.user;
  await kAnaC('PUT', `/users/${kAnaId}`, { ...fAnaU, can_contracts: true, can_finance: true });
  const fAna = await login('ana@charao.eng.br');
  ok((await fAna('GET', '/meta')).data.can.finance === true, 'liberado: menu Tarefas financeiras aparece');
  const fRef = new Date().toISOString().slice(0, 7);
  ok((await fAna('POST', '/finance/obligations', { title: 'X', amount: 10, assignee_id: (await ricardo('GET', '/auth/me')).data.user.id })).status === 400, 'responsável precisa ter a liberação financeira');
  const fObId = (await fAna('POST', '/finance/obligations', { title: 'DAS Simples Nacional', category: 'Impostos', payee: 'Receita Federal', amount: '1.234,50', frequency: 'mensal', due_day: 20, start_month: fRef })).data.id;
  let fMonth = (await fAna('GET', '/finance/month')).data;
  const fIt0 = fMonth.items.find(i => i.obligation_id === fObId && i.ref_month === fRef);
  ok(fIt0 && fIt0.amount_expected === 1234.5 && fIt0.planned_date === `${fRef}-20` && fIt0.due_date === new Date(Date.UTC(+fRef.slice(0, 4), +fRef.slice(5, 7), 0)).toISOString().slice(0, 10) && fIt0.status === 'pendente' && !fIt0.task_id, 'obrigação mensal gera a parcela do mês (previsto dia 20, vence no fim do mês), sem criar a tarefa sozinha');
  // Tarefa antiga (uma por despesa), como as que já existem do modelo anterior
  const legacyFinTask = async (sess, areaId, itemId, title, assigneeId) => {
    const id = (await sess('POST', '/tasks', { project_id: areaId, title, description: 'Tarefa antiga da parcela (modelo anterior)', assignee_id: assigneeId, priority: 'media', proof_type: 'nenhuma', due_date: '2050-01-01' })).data.id;
    const db = new DatabaseSync(path.join(DATA_DIR, 'charao.db'));
    db.prepare('UPDATE finance_items SET task_id = ? WHERE id = ?').run(id, itemId);
    db.close();
    return id;
  };
  // Lista do mês: uma tarefa "Contas do mês" por mês e responsável (pergunta Sim/Não, sem padrão); cada despesa é um check
  const fLast = ym => new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 0)).toISOString().slice(0, 10);
  const fSug = (await fAna('GET', '/finance/task-suggestions')).data;
  const fGrp = fSug.find(g => g.ref_month === fRef && g.assignee_id === kAnaId);
  ok(fGrp && fGrp.title.startsWith('Contas do mês —') && fGrp.count >= 1 && fGrp.start === `${fRef}-01` && fGrp.due === fLast(fRef), 'Criar tarefa?: a lista do mês do responsável aparece para a pessoa decidir (do 1º ao último dia do mês)');
  ok((await fAna('POST', '/finance/task-suggestions', { groups: [{ ref_month: fRef, assignee_id: kAnaId }] })).status === 400, 'a pergunta exige Sim ou Não (sem padrão)');
  const fOb = (await fAna('GET', `/finance/obligations/${fObId}`)).data;
  ok(fOb.items.length === 3, 'gera as parcelas até 2 meses à frente');
  const fOld = await legacyFinTask(fAna, fMonth.area_id, fIt0.id, 'DAS (tarefa antiga)', kAnaId);
  const fSugR = (await fAna('POST', '/finance/task-suggestions', { groups: [{ ref_month: fRef, assignee_id: kAnaId }], create: true })).data;
  ok(fSugR.count === 1 && fSugR.converted === 1, 'Sim: cria a lista do mês e converte a tarefa antiga aberta da despesa');
  const fOldT = (await fAna('GET', `/tasks/${fOld}`)).data;
  ok(fOldT.cancelled_at && /Convertida/.test(fOldT.cancel_reason || ''), 'a tarefa antiga fica encerrada como convertida (com histórico)');
  let fIt = (await fAna('GET', `/finance/items/${fIt0.id}`)).data;
  ok(!fIt.task_id && fIt.legacy_task_id === fOld && fIt.check === 'a_confirmar', 'a despesa vira check "a confirmar" (a tarefa antiga fica no histórico)');
  const fMT = (await fAna('GET', '/finance/month')).data.month_lists.find(l => l.assignee_id === kAnaId).task.id;
  const fTask = (await fAna('GET', `/tasks/${fMT}`)).data;
  ok(fTask.title.startsWith('Contas do mês —') && fTask.assignee_id === kAnaId && fTask.stage_name === 'Contas do mês' && fTask.start_date === `${fRef}-01` && fTask.due_date === fLast(fRef), 'tarefa "Contas do mês": do 1º ao último dia do mês, com responsável e classificação próprias');
  ok(!(await fAna('GET', '/finance/task-suggestions')).data.some(g => g.ref_month === fRef && g.assignee_id === kAnaId), 'lista com tarefa sai da pergunta');
  ok((await ricardo('GET', `/tasks/${fMT}`)).status === 404 && (await ricardo('GET', `/finance/month-tasks/${fMT}`)).status === 403, 'sem liberação financeira, a lista do mês não aparece');
  ok((await fAna('GET', '/tasks')).data.some(t => t.id === fMT), 'liberado vê a lista do mês em Tarefas');
  const fCk = async () => (await fAna('GET', `/finance/month-tasks/${fMT}`)).data;
  let fC = await fCk();
  ok(fC.items.some(i => i.id === fIt0.id && i.check === 'a_confirmar') && fC.summary.pct === 0 && fC.summary.total >= 1, 'lista do mês: os checks começam "a confirmar"');
  ok((await fAna('POST', `/tasks/${fMT}/actions/conclude`, {})).status === 400, 'a lista do mês não é concluída na mão');
  ok((await fAna('POST', `/finance/items/${fIt0.id}/confirm`, { amount: '0' })).status === 400, 'vai ter com valor zero é recusado (para isso existe "não vai ter")');
  fIt = (await fAna('POST', `/finance/items/${fIt0.id}/confirm`, { amount: '1.250,00' })).data;
  fC = await fCk();
  const fT1 = (await fAna('GET', `/tasks/${fMT}`)).data;
  ok(fIt.check === 'vai_ter' && fIt.amount_expected === 1250 && fC.summary.pct === Math.round(50 / fC.summary.total) && fT1.progress_pct === fC.summary.pct && fT1.status === 'em_andamento', 'vai ter (com o valor do mês): avanço parcial na tarefa');
  ok((await fAna('POST', `/finance/items/${fIt0.id}/unconfirm`)).data.check === 'a_confirmar', 'desfazer o "vai ter" volta a confirmar');
  let fPaid = (await fAna('POST', `/finance/items/${fIt.id}/pay`, { paid_date: new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date()), paid_amount: '1.200,00', files: [{ data: tinyPng(), name: 'comprovante.png' }] })).data;
  ok(fPaid.status === 'paga' && fPaid.paid_amount === 1200 && fPaid.files.length === 1 && fPaid.check === 'pago', 'pagamento registrado com valor e comprovante: check pago');
  ok((await fetch(`${BASE}/api/finance-item-files/${fPaid.files.find(f => f.src === 'item').id}`, { headers: { cookie: await cookieOf('ana@charao.eng.br') } })).status === 200, 'o comprovante da despesa abre para quem tem o Financeiro');
  ok((await fCk()).items.find(i => i.id === fIt0.id).files.length === 1, 'a lista do mês mostra o comprovante da despesa');
  ok((await fAna('POST', `/finance/items/${fIt.id}/pay`, {})).status === 400, 'não paga duas vezes');
  for (const i of (await fCk()).items) if (!['pago', 'nao_vai_ter', 'pago_aguardando'].includes(i.check)) await fAna('POST', `/finance/items/${i.id}/skip`, {});
  ok((await fCk()).summary.pct === 100 && (await fAna('GET', `/tasks/${fMT}`)).data.status === 'concluida', 'com todos os checks resolvidos (pagos ou sem despesa no mês), a tarefa conclui sozinha');
  fPaid = (await fAna('POST', `/finance/items/${fIt.id}/unpay`)).data;
  ok(fPaid.status === 'pendente' && fPaid.check === 'a_confirmar' && (await fAna('GET', `/tasks/${fMT}`)).data.status !== 'concluida', 'desfazer um pagamento: o check volta e a tarefa reabre sozinha');
  {
    const sk = (await fCk()).items.find(i => i.check === 'nao_vai_ter');
    if (sk) ok(sk.reason === null || sk.reason === undefined || sk.reason === '', 'não vai ter: motivo opcional');
  }
  const fNext = fOb.items.find(i => i.ref_month !== fRef);
  ok((await fAna('PUT', `/finance/items/${fNext.id}/amount`, { amount_expected: '1.500,00' })).data.amount_expected === 1500, 'ajusta o valor previsto de uma parcela');
  await fAna('PUT', `/finance/obligations/${fObId}`, { due_day: 25 });
  ok((await fAna('GET', `/finance/items/${fIt.id}`)).data.due_date === `${fRef}-25`, 'mudar o dia de vencimento atualiza as parcelas pendentes');
  await fAna('PUT', `/finance/obligations/${fObId}`, { active: false });
  ok((await fAna('GET', `/finance/obligations/${fObId}`)).data.items.length === 1, 'inativar remove as parcelas futuras pendentes (mantém a do mês)');
  fMonth = (await fAna('GET', '/finance/month')).data;
  ok(fMonth.totals.count >= 1 && fMonth.categories.some(c => c.category === 'Impostos'), 'visão do mês com totais e resumo por categoria');
  ok(fMonth.month_lists.some(l => l.assignee_id === kAnaId && l.task && l.summary.total >= 1), 'visão do mês mostra a lista do mês de cada responsável');
  // Tarefa antiga (não convertida) concluída pela tela de tarefas continua marcando a parcela como paga
  const fOb2 = (await fAna('POST', '/finance/obligations', { title: 'Aluguel do escritório', category: 'Aluguel e condomínio', amount: 3000, due_day: 5, start_month: fRef })).data.id;
  const fIt2 = (await fAna('GET', `/finance/obligations/${fOb2}`)).data.items.find(i => i.ref_month === fRef);
  ok(!fIt2.task_id && (await fCk()).items.some(i => i.id === fIt2.id && i.check === 'a_confirmar'), 'despesa nova não cria tarefa própria: entra como check na lista do mês');
  const fOld2 = await legacyFinTask(fAna, fMonth.area_id, fIt2.id, 'Aluguel (tarefa antiga)', kAnaId);
  await fAna('POST', `/tasks/${fOld2}/actions/conclude`, { start_date: '2020-01-01' });
  ok((await fAna('GET', `/finance/items/${fIt2.id}`)).data.status === 'paga' && (await fCk()).items.find(i => i.id === fIt2.id).check === 'pago', 'concluir uma tarefa antiga da parcela marca a parcela como paga (e o check)');
  // Análise comparativa: gastos x faturado por período, com variação
  for (const [por, n] of [['mes', 12], ['tri', 8], ['sem', 6], ['ano', 5]]) {
    const an = (await fAna('GET', `/finance/analysis?por=${por}`)).data;
    ok(an.periods.length >= 1 && an.periods.length <= n && an.periods.at(-1).partial && an.show_billed && an.periods.at(-1).spend > 0, `análise ${por}: até ${n} períodos (sem os vazios do início), atual parcial, gastos e faturado`);
  }
  const anMes = (await fAna('GET', '/finance/analysis?por=mes')).data;
  ok(anMes.categories.some(c => c.category === 'Aluguel e condomínio' && c.current === 3000), 'análise por categoria no período atual');
  {
    // Categorias por ano: só o que foi pago, por ano e mês
    const y1 = String(new Date().getFullYear() - 1), base0 = anMes.annual;
    const oid = (await fAna('POST', '/finance/obligations', { title: 'Anual teste', category: 'Seguros', amount: 80, frequency: 'mensal', due_day: 5, start_month: `${y1}-01` })).data.id;
    const i1 = (await fAna('POST', `/finance/obligations/${oid}/months/${y1}-02`)).data.id;
    await fAna('POST', `/finance/items/${i1}/pay`, { paid_date: `${y1}-02-05`, paid_amount: 75 });
    const an2 = (await fAna('GET', '/finance/analysis?por=ano')).data.annual, r = an2.rows.find(x => x.id === oid);
    ok(Array.isArray(base0.rows) && /^\d{4}-\d{2}$/.test(an2.through) && an2.years.includes(y1) && r?.group === 'Seguros' && r.real[y1][1] === 75 && r.real[y1].reduce((s, v) => s + v, 0) === 75, 'análise por ano: categoria com o pago de cada mês (previsto não pago fica de fora)');
    await fAna('POST', `/finance/items/${i1}/unpay`);
    ok(!(await fAna('GET', '/finance/analysis?por=ano')).data.annual.rows.some(x => x.id === oid), 'análise por ano: sem pagamento, a despesa não aparece');
    await fAna('DELETE', `/finance/obligations/${oid}`);
  }
  ok((await ricardo('GET', '/finance/analysis')).status === 403, 'análise financeira exige a liberação');
  // Início do controle: pendências de meses anteriores viram histórico (sem atraso, tarefa cancelada), nada é apagado
  {
    const ymAdd = (ym, k) => { const d = new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1 + k, 1)); return d.toISOString().slice(0, 7); };
    const csOb = (await fAna('POST', '/finance/obligations', { title: 'Controle teste', category: 'Outros', amount: 100, frequency: 'mensal', due_day: 1, start_month: ymAdd(fRef, -3) })).data.id;
    let csItems = (await fAna('GET', `/finance/obligations/${csOb}`)).data.items;
    const old3 = csItems.find(i => i.ref_month === ymAdd(fRef, -3)), old2 = csItems.find(i => i.ref_month === ymAdd(fRef, -2));
    await fAna('POST', `/finance/items/${old3.id}/pay`, { paid_date: old3.due_date, paid_amount: 90 });
    const oldTask = await legacyFinTask(fAna, fMonth.area_id, old2.id, 'Controle teste (tarefa antiga)', kAnaId);
    ok((await fAna('GET', '/finance/month')).data.items.some(i => i.id === old2.id && i.situation === 'atrasada'), 'sem início do controle: parcela antiga aparece atrasada');
    ok((await ricardo('GET', '/finance/control-start')).status === 403, 'início do controle exige a liberação do Financeiro');
    ok((await fAna('PUT', '/finance/control-start', { month: ymAdd(fRef, 1) })).status === 400, 'início do controle não pode ser depois do mês atual');
    const csPrev = (await fAna('GET', `/finance/control-start?mes=${fRef}`)).data;
    ok(csPrev.count >= 2 && csPrev.tasks >= 1 && !csPrev.current, 'prévia: quantas parcelas pendentes e tarefas abertas ficam antes do controle');
    const csSet = (await fAna('PUT', '/finance/control-start', { month: fRef })).data;
    ok(csSet.current === fRef && csSet.cancelled >= 1, 'início do controle definido e tarefas antigas abertas canceladas');
    const csM = (await fAna('GET', '/finance/month')).data;
    ok(!csM.items.some(i => i.id === old2.id) && csM.control_start === fRef, 'visão do mês não mostra mais as atrasadas anteriores ao controle');
    ok(!csM.items.some(i => i.late && i.ref_month < fRef), 'nenhuma atrasada de antes do início do controle');
    ok((await fAna('GET', `/tasks/${oldTask}`)).data.cancelled_at, 'tarefa da parcela antiga fica cancelada (com histórico)');
    csItems = (await fAna('GET', `/finance/obligations/${csOb}`)).data.items;
    ok(csItems.length === 6 && csItems.find(i => i.id === old3.id).status === 'paga' && csItems.find(i => i.id === old2.id).status === 'pendente', 'nada é apagado: pagamento antigo e parcela antiga continuam');
    ok((await fAna('GET', '/finance/obligations')).data.find(o => o.id === csOb).overdue <= 1, 'obrigação deixa de contar atrasadas anteriores ao controle (só a do mês, se já venceu)');
    const csYear = (await fAna('GET', `/finance/year?ano=${old2.ref_month.slice(0, 4)}`)).data;
    const csRow = csYear.groups.flatMap(g => g.rows).find(r => r.id === csOb);
    ok(csRow && csRow.cells.find(c => c?.ym === old2.ref_month).status === 'sem_pagamento' && csRow.cells.find(c => c?.ym === old3.ref_month).real === 90, 'planejamento anual mantém o histórico (pago e sem pagamento), sem atraso');
    ok(!(await fAna('GET', `/finance/month?mes=${old2.ref_month}`)).data.items.some(i => i.id === old2.id && i.situation !== 'antes'), 'mês antigo mostra a parcela como "antes do controle"');
    const csBack = (await fAna('PUT', '/finance/control-start', { month: null })).data;
    ok(!csBack.current && csBack.restored >= 1 && !(await fAna('GET', `/tasks/${oldTask}`)).data.cancelled_at, 'remover o início do controle reabre as tarefas canceladas por ele');
    await fAna('PUT', `/finance/obligations/${csOb}`, { active: false });
    await fAna('POST', `/finance/items/${old2.id}/pay`, { paid_date: old2.due_date, paid_amount: 0 });
    for (const i of (await fAna('GET', `/finance/obligations/${csOb}`)).data.items.filter(x => x.status === 'pendente')) await fAna('POST', `/finance/items/${i.id}/pay`, { paid_date: fRef + '-01', paid_amount: 0 });
  }

  // Sem responsável indicado: a tarefa/subtarefa fica com quem a criou
  const rpT = (await marcos('POST', '/tasks', { project_id: 1, title: 'Sem responsável indicado', description: 'x', priority: 'media', proof_type: 'nenhuma' })).data.id;
  ok((await ricardo('GET', `/tasks/${rpT}`)).data.assignee_id === 4, 'tarefa criada sem responsável fica com quem criou');
  const rpS = (await ricardo('POST', '/tasks', { parent_id: rpT, title: 'Sub sem responsável', description: 'x', priority: 'media', proof_type: 'nenhuma' })).data.id;
  ok((await ricardo('GET', `/tasks/${rpS}`)).data.assignee_name === 'Ricardo Menezes', 'subtarefa criada sem responsável fica com quem criou');

  // Prazo rápido: início + nº de dias (úteis pelo calendário da obra, ou corridos)
  const qd1 = (await ricardo('GET', '/projects/1/plan-dates?start=2099-03-02&days=5')).data;
  ok(qd1.due === '2099-03-06' && qd1.work_days === 5, `5 dias úteis a partir de seg 02/03 → sex 06/03 (${qd1.due})`);
  const qd2 = (await ricardo('GET', '/projects/1/plan-dates?start=2099-03-02&days=10&mode=corridos')).data;
  ok(qd2.due === '2099-03-11' && qd2.calendar_days === 10, `10 dias corridos → 11/03 (${qd2.due})`);
  const qd3 = (await ricardo('GET', '/projects/1/plan-dates?start=2099-03-02&due=2099-03-13')).data;
  ok(qd3.work_days === 10 && qd3.calendar_days === 12, 'início + prazo → dias úteis e corridos');
  ok((await ricardo('GET', '/projects/1/plan-dates?start=2099-03-02')).status === 400, 'sem dias nem prazo é recusado');
  // Datas sugeridas pelas dependências (botões Puxar)
  const pullA = (await ricardo('POST', '/tasks', { project_id: 1, title: 'Pred puxar', description: 'x', priority: 'media', proof_type: 'nenhuma', start_date: '2099-04-06', due_date: '2099-04-10' })).data.id;
  const pullB = (await ricardo('POST', '/tasks', { project_id: 1, title: 'Meio puxar', description: 'x', priority: 'media', proof_type: 'nenhuma' })).data.id;
  const pullC = (await ricardo('POST', '/tasks', { project_id: 1, title: 'Suc puxar', description: 'x', priority: 'media', proof_type: 'nenhuma', start_date: '2099-04-27', due_date: '2099-04-30' })).data.id;
  await ricardo('POST', '/dependencies', { pred: `t:${pullA}`, succ: `t:${pullB}` });
  await ricardo('POST', '/dependencies', { pred: `t:${pullB}`, succ: `t:${pullC}` });
  const pullS = (await ricardo('GET', `/tasks/${pullB}/dep-dates`)).data;
  ok(pullS.from_pred?.start === '2099-04-13' && pullS.from_succ?.due === '2099-04-24', `sugestão: início pela predecessora (seg 13/04) e término pela sucessora (sex 24/04) → ${pullS.from_pred?.start} / ${pullS.from_succ?.due}`);
  ok(!(await ricardo('GET', `/tasks/${pullA}/dep-dates`)).data.has_pred, 'sem predecessora: não sugere início');

  // Os mesmos indicadores por projeto, por classificação e nas subtarefas de uma tarefa
  const pj1 = (await ricardo('GET', '/projects/1')).data;
  ok(pj1.summary.exec_count > 0 && pj1.summary.early >= 1 && pj1.summary.filling_delays >= 1 && pj1.summary.exec_work_days_avg > 0, 'projeto: média de execução, antecipadas e atraso de preenchimento');
  ok(pj1.stages.some(st => st.summary.exec_count > 0 && 'filling_delays' in st.summary && 'exec_work_days_avg' in st.summary), 'classificações trazem os indicadores de execução');
  ok((await ricardo('GET', '/projects')).data.find(x => x.id === 1).summary.exec_work_days_avg > 0, 'lista de projetos traz a média de execução');
  const sumT = (await ricardo('GET', `/tasks/${pgT}`)).data;
  ok(sumT.sub_summary && sumT.sub_summary.total >= 1 && 'early' in sumT.sub_summary, 'tarefa com subtarefas traz o desempenho das subtarefas');
  const pgCl = (await ricardo('POST', '/tasks', { project_id: 1, task_type: 'checklist', title: 'CL avanço', assignee_id: 4, photo_rule: 'livre', items: [{ text: 'Item A', start_date: '2099-08-03', due_date: '2099-08-05' }, { text: 'Item B' }] })).data.id;
  let pgClV = (await ricardo('GET', `/tasks/${pgCl}`)).data;
  ok((await marcos('POST', `/tasks/${pgCl}/progress`, { progress: 10 })).status === 400, 'check-list: avanço vem dos itens, não é informado na tarefa');
  const pgIa = pgClV.checklist.items.find(i => i.text === 'Item A').id;
  pgClV = (await marcos('POST', `/tasks/${pgCl}/items/${pgIa}/progress`, { progress: 60 })).data;
  ok(pgClV.checklist.items.find(i => i.id === pgIa).progress_pct === 60 && pgClV.checklist.summary.progress === 30, 'item recebe 60% e o check-list mostra a média (30%)');
  ok(((await ricardo('GET', '/gantt?project=1')).data.tasks.find(x => x.id === pgCl) || {}).progress_pct === 30, 'Gantt do projeto usa o avanço calculado do check-list');
  pgClV = (await marcos('POST', `/tasks/${pgCl}/items/${pgIa}/answer`, { result: 'conforme' })).data;
  ok(pgClV.checklist.items.find(i => i.id === pgIa).progress_pct === 100 && pgClV.checklist.summary.progress === 50, 'item conforme conta 100%');
  ok((await marcos('POST', `/tasks/${pgCl}/items/${pgIa}/progress`, { progress: 20 })).status === 400, 'item resolvido não recebe avanço');

  // ---------- Seções liberadas por usuário ----------
  const secM = (await fAna('GET', '/users/4')).data.user;
  ok(secM.section_list.includes('dashboard') && secM.section_list.includes('tarefas') && !secM.section_list.includes('auditoria'), 'sem lista salva: seções padrão do perfil');
  await fAna('PUT', '/users/4', { ...secM, sections: ['tarefas', 'financeiro'] });
  const secMarcos = await login('marcos@charao.eng.br');
  const secMeta = (await secMarcos('GET', '/meta')).data;
  ok(secMeta.can.sections.join(',') === 'tarefas,financeiro' && secMeta.can.finance === true, 'seções salvas: só Tarefas e Tarefas financeiras (liberação financeira espelhada)');
  ok((await secMarcos('GET', '/dashboard')).status === 403 && (await secMarcos('GET', '/projects')).status === 403 && (await secMarcos('GET', '/reports')).status === 403, 'seções desligadas são bloqueadas no servidor');
  ok((await secMarcos('GET', '/tasks')).status === 200 && (await secMarcos('GET', '/users/4')).status === 200 && (await secMarcos('GET', '/users/5')).status === 403, 'Tarefas liberada; a própria tela de usuário sempre abre, a de outros não');
  ok((await secMarcos('GET', '/finance/month')).status === 200, 'Tarefas financeiras liberada pela lista de seções');
  await fAna('PUT', '/users/4', { ...secM, sections: ['dashboard', 'projetos', 'usuarios', 'relatorios'] });
  const secMarcos2 = await login('marcos@charao.eng.br');
  ok((await secMarcos2('GET', '/tasks')).status === 403 && (await secMarcos2('GET', `/tasks/${(await secMarcos2('GET', '/users/4')).data.tasks[0].id}`)).status === 200, 'sem a seção Tarefas: some a lista, mas as próprias tarefas abrem');
  const secAna = (await fAna('GET', `/users/${kAnaId}`)).data.user;
  await fAna('PUT', `/users/${kAnaId}`, { ...secAna, sections: ['dashboard', 'contratos', 'financeiro'] });
  const secAna2 = await login('ana@charao.eng.br');
  ok((await secAna2('GET', '/meta')).data.can.sections.includes('cadastro_usuarios') && (await secAna2('GET', '/audit')).status === 403, 'administrador nunca perde o Cadastro de usuários; Auditoria pode ser desligada');
  ok((await secAna2('GET', '/meta')).data.can.home === 'pessoal', 'tela de entrada padrão: Meu painel');
  await secAna2('PUT', `/users/${kAnaId}`, { ...secAna, sections: ['dashboard', 'projetos', 'tarefas', 'usuarios', 'relatorios', 'contratos', 'financeiro', 'auditoria', 'configuracoes', 'fornecedores'] });
  // Cadastro de usuários como seção própria (gestor liberado) e tela de entrada
  const cuAna = await login('ana@charao.eng.br');
  const cuR = (await cuAna('GET', '/users/2')).data.user;
  ok((await ricardo('POST', '/users', { name: 'X', email: 'x@x.com', role: 'colaborador', password: 'Senha!2026x' })).status === 403, 'sem a seção Cadastro de usuários, o gestor não cadastra');
  const cuPut = await cuAna('PUT', '/users/2', { ...cuR, sections: ['dashboard', 'usuarios', 'cadastro_usuarios'], home: 'empresa' });
  const cuRic = await login('ricardo@charao.eng.br');
  ok((await cuRic('GET', '/meta')).data.can.manage_users === true && (await cuRic('GET', '/meta')).data.can.home === 'empresa', 'gestor com Cadastro de usuários e entrada na Visão da empresa');
  const cuNew = await cuRic('POST', '/users', { name: 'Novo Colab', email: 'novo.colab@charao.eng.br', role: 'colaborador', password: 'Senha!2026x', sections: ['usuarios', 'dashboard'] });
  ok(cuNew.status === 201, 'gestor liberado cadastra usuário');
  ok((await cuRic('POST', '/users', { name: 'Adm', email: 'adm2@charao.eng.br', role: 'admin', password: 'Senha!2026x' })).status === 403, 'quem não é administrador não cria administrador');
  ok((await cuRic('POST', '/users', { name: 'Y', email: 'y2@charao.eng.br', role: 'colaborador', password: 'Senha!2026x', sections: ['auditoria'] })).status === 403, 'só libera seções que ele mesmo tem');
  ok((await cuRic('PUT', `/users/${kAnaId}`, { name: 'Ana' })).status === 403, 'quem não é administrador não edita administrador');
  // Quem não é administrador libera só até o próprio acesso
  {
    const pj = (await cuAna('GET', '/projects')).data.map(p => p.id);
    const mk = async (name, email, extra) => (await cuAna('POST', '/users', { name, email, password: 'Senha!2026x', ...extra })).data.id;
    const secs = ['dashboard', 'projetos', 'tarefas', 'usuarios', 'cadastro_usuarios'];
    const lcId = await mk('Coord Limite', 'coord.limite@teste.com', { role: 'coordenador', access_scope: 'projetos', project_ids: [pj[0]], sections: secs });
    const alvo = await mk('Alvo Limite', 'alvo.limite@teste.com', { role: 'colaborador', access_scope: 'projetos', project_ids: [pj[1]], sections: ['tarefas'] });
    const tot = await mk('Total Limite', 'total.limite@teste.com', { role: 'colaborador', access_scope: 'total', sections: ['tarefas'] });
    const lc = await login('coord.limite@teste.com', 'Senha!2026x');
    const st = async (id, b) => (await lc('PUT', `/users/${id}`, b)).status;
    const see = async id => (await cuAna('GET', `/users/${id}`)).data.user;
    ok(await st(lcId, { access_scope: 'total' }) === 403 && await st(lcId, { project_ids: [pj[0], pj[1]] }) === 403 && await st(lcId, { role: 'gestor' }) === 403
      && await st(lcId, { sections: ['dashboard', 'cadastro_usuarios'] }) === 403 && await st(lcId, { can_finance: 1 }) === 403 && (await see(lcId)).access_scope === 'projetos', 'não altera o próprio acesso');
    ok(await st(lcId, { ...(await lc('GET', `/users/${lcId}`)).data.user, sections: [...secs].reverse(), phone: '51 0000-0000' }) === 200 && (await see(lcId)).phone === '51 0000-0000' && (await lc('GET', '/meta')).status === 200, 'continua editando os próprios dados pessoais');
    ok(await st(alvo, { access_scope: 'total' }) === 403, 'não dá acesso total sem ter');
    ok(await st(alvo, { project_ids: [pj[2]] }) === 403, 'não libera projeto que não acessa');
    ok(await st(alvo, { can_finance: 1 }) === 403 && await st(alvo, { can_contracts: true }) === 403, 'não libera Contratos/Financeiro por fora das seções');
    ok(await st(alvo, { project_ids: [pj[0]] }) === 200 && [...(await see(alvo)).project_ids].sort().join() === [pj[0], pj[1]].sort().join(), 'libera projeto que acessa e mantém o que a pessoa já tinha');
    ok(await st(alvo, { project_ids: [] }) === 200 && (await see(alvo)).project_ids.join() === String(pj[1]), 'retira só os projetos que enxerga');
    ok(await st(tot, { phone: '51 1111-1111' }) === 200 && (await see(tot)).access_scope === 'total', 'quem já tinha acesso total continua com ele');
    // Senha e e-mail de login: só de quem tem acesso igual ou menor
    const pw = async id => (await lc('POST', `/users/${id}/password`, { password: 'Outra!2026x' })).status;
    ok(await pw(tot) === 403 && await st(tot, { email: 'trocado.limite@teste.com' }) === 403 && (await see(tot)).email === 'total.limite@teste.com', 'não troca senha nem e-mail de quem tem acesso maior');
    ok(await pw(alvo) === 403 && (await lc('GET', `/users/${alvo}`)).data.can_login === false, 'projeto que ele não acessa também conta como acesso maior');
    await cuAna('PUT', `/users/${alvo}`, { project_ids: [pj[0]] });
    ok(await pw(alvo) === 200 && await st(alvo, { email: 'alvo2.limite@teste.com' }) === 200 && (await lc('GET', `/users/${alvo}`)).data.can_login === true, 'troca senha e e-mail de quem tem acesso igual ou menor');
    await cuAna('PUT', `/users/${alvo}`, { sections: ['tarefas', 'financeiro'] });
    ok(await pw(alvo) === 403, 'seção que ele não tem (Financeiro) bloqueia a troca de senha');
    const semLogin = (await cuAna('POST', '/users', { name: 'Terc Limite', role: 'terceirizado', manager_id: 1, project_ids: [pj[1]] })).data.id;
    ok(await st(semLogin, { login_enabled: 1, email: 'terc.limite@teste.com', password: 'Outra!2026x' }) === 403, 'não liga o login de quem acessa projeto que ele não acessa');
    ok((await cuAna('POST', `/users/${tot}/password`, { password: 'Outra!2026x' })).status === 200 && (await cuAna('DELETE', `/users/${semLogin}`)).status === 200, 'administrador continua podendo');
    ok((await lc('POST', '/users', { name: 'Z', email: 'z.limite@teste.com', role: 'colaborador', access_scope: 'total', password: 'Senha!2026x', sections: ['tarefas'] })).status === 403
      && (await lc('POST', '/users', { name: 'Z', email: 'z.limite@teste.com', role: 'colaborador', can_finance: 1, password: 'Senha!2026x' })).status === 403
      && (await lc('POST', '/users', { name: 'Z', email: 'z.limite@teste.com', role: 'terceirizado', manager_id: lcId, project_ids: [pj[1]] })).status === 403, 'cadastro novo segue os mesmos limites');
    await cuAna('PUT', `/users/${lcId}`, { access_scope: 'total', total_internal: 0 });
    const lc2 = await login('coord.limite@teste.com', 'Senha!2026x');
    ok((await lc2('PUT', `/users/${alvo}`, { access_scope: 'total', total_internal: 1 })).status === 403 && (await lc2('PUT', `/users/${alvo}`, { access_scope: 'total', total_internal: 0 })).status === 200, 'acesso total só sem os internos quando ele mesmo não tem os internos');
    for (const id of [lcId, alvo, tot]) ok((await cuAna('DELETE', `/users/${id}`)).status === 200, 'pessoa de teste removida');
  }

  // ---------- Registros do projeto ----------
  console.log('Registros do projeto');
  const rgAna = await login('ana@charao.eng.br');
  const rgRicU = (await rgAna('GET', '/users/2')).data.user;
  await rgAna('PUT', '/users/2', { ...rgRicU, sections: ['dashboard', 'projetos', 'tarefas', 'usuarios', 'relatorios', 'configuracoes'], home: 'pessoal' });
  const rgRic = await login('ricardo@charao.eng.br');
  const rgMar = await login('marcos@charao.eng.br');
  const rgTypes = (await rgAna('GET', '/settings/record-types')).data;
  ok(rgTypes.length === 10 && rgTypes.some(t => t.behavior === 'reuniao') && rgTypes.some(t => t.requires_approval), 'tipos de registro padrão cadastrados (10)');
  const rgTid = n => rgTypes.find(t => t.name === n).id;
  const rgObs = await rgMar('POST', '/projects/1/records', { type_id: rgTid('Observação'), title: 'Acesso de caminhões só após 8h', body: 'Combinado com o condomínio.', pinned: true, files: [{ data: tinyPng(), caption: 'Placa' }] });
  ok(rgObs.status === 201, 'colaborador registra observação (tipo liberado a colaboradores)');
  const rgObsV = (await rgMar('GET', `/records/${rgObs.data.id}`)).data;
  ok(rgObsV.status === 'ativo' && rgObsV.pinned === 1 && rgObsV.files.length === 1 && !rgObsV.code, 'observação fixada, com anexo e sem numeração');
  ok((await rgMar('GET', `/record-files/${rgObsV.files[0].id}`)).status === 200, 'anexo do registro abre para quem acessa o projeto');
  ok((await rgMar('POST', '/projects/1/records', { type_id: rgTid('Definição'), title: 'X' })).status === 403, 'colaborador não registra definição (tipo não liberado)');
  ok((await rgRic('POST', '/projects/1/records', { type_id: rgTid('Definição'), title: 'X', record_date: '2099-01-01' })).status === 400, 'data do registro não pode ser futura');
  const rgD1 = (await rgRic('POST', '/projects/1/records', { type_id: rgTid('Definição'), title: 'Piso do térreo: porcelanato 60x60', decided_by: 'Cliente', origin: 'E-mail' })).data.id;
  const rgD1v = (await rgRic('GET', `/records/${rgD1}`)).data;
  ok(rgD1v.status === 'vigente' && rgD1v.code === 'DEF-PRJ-001-001', 'definição vigente com numeração própria (DEF-PRJ-001-001)');
  const rgD2 = (await rgRic('POST', '/projects/1/records', { type_id: rgTid('Definição'), title: 'Piso do térreo: porcelanato 90x90 cinza', replaces_id: rgD1 })).data.id;
  ok((await rgRic('GET', `/records/${rgD1}`)).data.status === 'substituida' && (await rgRic('GET', `/records/${rgD2}`)).data.history_chain.length === 1, 'nova definição substitui a anterior e guarda o histórico');
  // Pendência gera tarefa automaticamente
  const rgP = (await rgRic('POST', '/projects/1/records', { type_id: rgTid('Solicitação do cliente'), title: 'Instalar ponto extra de tomada na sala', decided_by: 'Cliente', assignee_id: 4, due_date: '2099-03-10', create_task: true })).data.id;
  const rgPv = (await rgRic('GET', `/records/${rgP}`)).data;
  ok(rgPv.status === 'aberta' && rgPv.task_id && rgPv.code === 'SOL-PRJ-001-001', 'pendência aberta gera a tarefa automaticamente');
  const rgPt = (await rgMar('GET', `/tasks/${rgPv.task_id}`)).data;
  ok(rgPt.assignee_id === 4 && rgPt.due_date === '2099-03-10' && rgPt.origin_record?.code === 'SOL-PRJ-001-001', 'tarefa gerada com responsável, prazo e origem');
  await rgRic('POST', `/tasks/${rgPv.task_id}/actions/conclude`, SD);
  ok((await rgRic('GET', `/records/${rgP}`)).data.eff_status === 'resolvida', 'pendência fica resolvida quando a tarefa é concluída');
  // Aprovação
  const rgA = (await rgRic('POST', '/projects/1/records', { type_id: rgTid('Alteração de escopo / aditivo'), title: 'Incluir pérgola na cobertura' })).data.id;
  ok((await rgRic('GET', `/records/${rgA}`)).data.status === 'aguardando_aprovacao', 'tipo que exige aprovação fica aguardando');
  ok((await rgRic('POST', `/records/${rgA}/actions/approve`)).status === 403, 'quem registrou não aprova o próprio registro');
  ok((await rgAna('POST', `/records/${rgA}/actions/approve`, { note: 'ok' })).data.status === 'vigente', 'administrador aprova e a alteração fica vigente');
  // Ata: rascunho → emitida (definições e demandas)
  const rgAta = await rgRic('POST', '/projects/1/records', { type_id: rgTid('Ata de reunião'), title: 'Reunião de alinhamento com o cliente', meeting_time: '09:30', location: 'Canteiro',
    participants: 'Ricardo Menezes\nCarlos Souza - Incorporadora Horizonte', agenda: 'Acabamentos e prazos',
    items: [{ kind: 'info', text: 'Cliente aprovou o cronograma' }, { kind: 'definicao', text: 'Bancadas em granito preto São Gabriel' }, { kind: 'demanda', text: 'Enviar amostras de rejunte', assignee_id: 4, due_date: '2099-02-15', create_task: true }, { kind: 'demanda', text: 'Conferir medidas no local', assignee_id: 4 }] });
  ok(rgAta.status === 201, 'ata criada em rascunho');
  let rgAv = (await rgRic('GET', `/records/${rgAta.data.id}`)).data;
  ok(rgAv.status === 'rascunho' && rgAv.items.length === 4 && !rgAv.items.some(i => i.task_id) && rgAv.participants[1].company === 'Incorporadora Horizonte', 'rascunho guarda itens e participantes (sem gerar nada ainda)');
  rgAv = (await rgRic('POST', `/records/${rgAta.data.id}/actions/emit`)).data;
  const rgDem = rgAv.items.find(i => i.kind === 'demanda');
  const rgDef = rgAv.items.find(i => i.kind === 'definicao');
  ok(rgAv.status === 'emitida' && rgDem.task_id && rgDef.decision_id && rgAv.code === 'ATA-PRJ-001-001', 'emitir a ata cria a tarefa da demanda e a definição vigente');
  ok((await rgRic('GET', `/records/${rgDef.decision_id}`)).data.source_code === 'ATA-PRJ-001-001', 'definição gerada aponta a ata de origem');
  ok((await rgMar('GET', `/tasks/${rgDem.task_id}`)).data.origin_record?.code === 'ATA-PRJ-001-001', 'tarefa da demanda mostra a ata de origem');
  ok((await rgRic('PUT', `/records/${rgAta.data.id}`, { title: 'Mudou' })).status === 403, 'ata emitida não é editada');
  ok((await rgMar('POST', `/records/${rgAta.data.id}/actions/addendum`, { items: [{ kind: 'demanda', text: 'X' }] })).status === 403, 'colaborador não inclui adendo');
  rgAv = (await rgRic('POST', `/records/${rgAta.data.id}/actions/addendum`, { items: [{ kind: 'demanda', text: 'Revisar memorial de acabamentos', assignee_id: 4, create_task: true }] })).data;
  ok(rgAv.items.length === 5 && rgAv.items[4].addendum === 1 && rgAv.items[4].task_id, 'adendo na ata emitida gera a nova tarefa');
  // Tarefa opcional: sem marcar, a demanda/pendência fica só registrada (dá para gerar depois)
  const rgSem = rgAv.items.find(i => i.text === 'Conferir medidas no local');
  ok(rgSem && !rgSem.task_id, 'demanda sem “Gerar tarefa” não cria tarefa ao emitir');
  const rgAv2 = (await rgRic('POST', `/records/${rgAta.data.id}/actions/item_task`, { item_id: rgSem.id })).data;
  ok(rgAv2.items.find(i => i.id === rgSem.id).task_id, 'gerar a tarefa da demanda depois, pela ata');
  const rgP2 = (await rgRic('POST', '/projects/1/records', { type_id: rgTid('Solicitação do cliente'), title: 'Trocar torneira do lavabo', assignee_id: 4, due_date: '2099-03-12' })).data.id;
  const rgP2v = (await rgRic('GET', `/records/${rgP2}`)).data;
  ok(rgP2v.status === 'aberta' && !rgP2v.task_id && rgP2v.can.task && rgP2v.can.resolve, 'pendência sem a opção marcada não gera tarefa');
  ok((await rgRic('POST', `/records/${rgP2}/actions/task`)).data.task_id, 'opção de gerar a tarefa da pendência depois');
  const rgP3 = (await rgRic('POST', '/projects/1/records', { type_id: rgTid('Solicitação do cliente'), title: 'Retocar pintura do hall' })).data.id;
  ok((await rgRic('POST', `/records/${rgP3}/actions/resolve`)).data.eff_status === 'resolvida', 'pendência sem tarefa pode ser marcada como resolvida');
  // Cancelar a definição atual devolve a anterior
  await rgRic('POST', `/records/${rgD2}/actions/cancel`, { reason: 'Cliente voltou atrás' });
  ok((await rgRic('GET', `/records/${rgD1}`)).data.status === 'vigente', 'cancelar a definição que substituiu reativa a anterior');
  // Terceirizado com acesso não vê tipos internos
  const rgExt = await rgAna('POST', '/users', { role: 'terceirizado', name: 'Lia Pintora', email: 'lia@pinta.com', company: 'Pinta Bem', login_enabled: true, access_scope: 'projetos', manager_id: 4, project_ids: [1], password: 'pinta12345' });
  const rgLia = await login('lia@pinta.com', 'pinta12345');
  const rgLiaList = (await rgLia('GET', '/projects/1/records')).data;
  ok(rgExt.status === 201 && rgLiaList.records.length > 0 && !rgLiaList.records.some(r => r.internal) && (await rgLia('GET', `/records/${rgA}`)).status === 404, 'terceirizado não vê registros de tipos internos');
  // Gantt e história
  const rgG = (await rgRic('GET', '/gantt?project=1')).data;
  ok(rgG.marks.some(m => m.code === 'ATA-PRJ-001-001') && !rgG.marks.some(m => m.status === 'cancelada'), 'Gantt do projeto traz as marcas dos registros');
  ok((await rgRic('GET', '/gantt?user=4')).data.marks.length === 0, 'Gantt por usuário não traz marcas de registros');
  const rgH = (await rgRic('GET', '/projects/1/history')).data;
  ok(rgH.chapters.length > 0 && rgH.chapters.some(c => c.paragraphs.some(x => x.includes('ATA-PRJ-001-001'))) && rgH.intro[0].includes('PRJ-001'), 'história do projeto narra a reunião no capítulo do mês');
  ok(rgH.vigentes.some(v => v.code === 'DEF-PRJ-001-001') && rgH.timeline.some(e => e.kind === 'registro'), 'história traz definições vigentes e a linha do tempo');
  // Interferência do cliente: marca no registro e destaque na história
  {
    const nota = rgTid('Ocorrência / incidente');
    const cid = (await rgRic('POST', '/projects/1/records', { type_id: nota, title: 'Cliente atrasou a liberação da fachada', body: 'Obra parada na frente norte.', client_impact: true })).data.id;
    ok((await rgRic('GET', `/records/${cid}`)).data.client_impact === 1 && !rgH.client.records.length && rgH.chapters.every(c => !c.client_kinds.includes('impacto')), 'registro marcado como interferência do cliente; nenhum antigo é marcado sozinho');
    const hh = async () => (await rgRic('GET', '/projects/1/history')).data;
    let hc = await hh();
    const ch = hc.chapters.at(-1);
    ok(hc.client.records.length === 1 && hc.client.records[0].body.includes('frente norte') && ch.client_kinds.filter(k => k === 'impacto').length === 1 && ch.paragraphs[ch.client_paragraphs[ch.client_kinds.indexOf('impacto')]].includes('liberação da fachada'), 'história destaca a interferência no resumo e no parágrafo do mês');
    ok(ch.detail.records.filter(r => r.client).length === 1 && hc.timeline.filter(e => e.kind === 'registro' && e.client).length === 1, 'destaque também na tabela do mês e na linha do tempo');
    await rgRic('PUT', `/records/${cid}`, { title: 'Cliente atrasou a liberação', record_date: undefined });
    ok((await rgRic('GET', `/records/${cid}`)).data.client_impact === 1, 'editar sem informar a marca mantém como estava');
    ok((await rgRic('POST', `/records/${cid}/actions/unclient`)).data.client_impact === 0 && !(await hh()).client.records.length, 'desmarcar tira o destaque');
    ok((await rgRic('POST', `/records/${rgAv.id}/actions/client`)).data.client_impact === 1 && (await hh()).client.records.some(r => r.id === rgAv.id), 'ata já emitida também pode ser marcada');
    // Impacto: dias, o que foi afetado e prazos alterados por causa do cliente
    const im = await rgRic('POST', `/records/${cid}/actions/client`, { client_days: 3, client_effect: 'Fachada norte parada' });
    hc = await hh();
    const ir = hc.client.records.find(r => r.id === cid);
    ok(im.data.client_days === 3 && ir.days === 3 && ir.effect === 'Fachada norte parada' && hc.client.days === 3 && hc.chapters.at(-1).client_notes.some(n => n.startsWith('3 dias de atraso')), 'impacto informado aparece no quadro e no parágrafo');
    ok((await rgRic('POST', `/records/${cid}/actions/client`, { client_days: 'x' })).status === 400, 'dias de atraso inválidos são recusados');
    await rgRic('PUT', `/records/${cid}`, { title: 'Cliente atrasou a liberação' });
    ok((await rgRic('GET', `/records/${cid}`)).data.client_days === 3, 'editar sem informar o impacto mantém os dias');
    ok(hc.client.candidates.some(r => r.id === cid) && !(await rgLia('GET', '/projects/1/history')).data.client?.candidates?.some(r => r.id === cid), 'relatório só oferece marcar registros que a pessoa pode marcar');
    ok(hc.client.changes.every(c => c.title && c.old && (c.days === null || c.days > 0)), 'só prazos adiados contam como impacto do cliente (antecipação não)');
    const un = await rgRic('POST', `/records/${cid}/actions/unclient`);
    ok(un.data.client_days === null && un.data.client_effect === null, 'tirar a marca limpa o impacto');
    ok((await rgLia('POST', `/records/${cid}/actions/client`)).status === 403, 'quem não criou nem gerencia não marca');
    await rgRic('POST', `/records/${rgAv.id}/actions/unclient`);
    // Solicitações e alterações do cliente: reconhecidas sozinhas, com a resposta da pessoa prevalecendo
    const mk = async x => (await rgRic('POST', '/projects/1/records', { type_id: nota, title: 'Pedido (teste)', ...x })).data.id;
    const ids = [await mk({ origin: 'Cliente' }), await mk({ decided_by: 'Cliente — Fulano' }), await mk({ origin: 'Pedido do cliente' }), await mk({ client_request: true })];
    const non = [await mk({ origin: 'Obra' }), await mk({ origin: 'Reunião com o cliente' }), await mk({ origin: 'Cliente', client_request: false })];
    const hq = (await hh());
    const rqs = hq.client.requests.map(r => r.id);
    ok(ids.every(i => rqs.includes(i)) && non.every(i => !rqs.includes(i)), 'pedidos do cliente destacados sozinhos (origem, quem definiu ou marcado); os demais não');
    ok(hq.chapters.at(-1).client_kinds.filter(k => k === 'pedido').length >= 4 && hq.timeline.filter(e => e.request).length >= 4, 'pedido do cliente destacado no mês e na linha do tempo');
    await rgRic('POST', `/records/${ids[0]}/actions/unrequest`);
    await rgRic('POST', `/records/${non[0]}/actions/request`);
    await rgRic('PUT', `/records/${ids[0]}`, { title: 'Pedido (teste)', origin: 'Cliente' });
    const rq2 = (await hh()).client.requests.map(r => r.id);
    ok(!rq2.includes(ids[0]) && rq2.includes(non[0]) && (await rgLia('POST', `/records/${ids[1]}/actions/request`)).status === 403, 'a escolha da pessoa prevalece e se mantém ao editar; quem não pode marcar é recusado');
    await rgRic('POST', `/records/${ids[1]}/actions/client`, {});
    const hr = (await hh()).client;
    ok(!hr.requests.some(r => r.id === ids[1]) && hr.records.some(r => r.id === ids[1]) && hr.requests_total > hr.requests.length, 'pedido que causou atraso aparece só no quadro de atrasos');
    for (const i of [...ids, ...non]) await rgRic('POST', `/records/${i}/actions/cancel`, { reason: 'Teste' });
    await rgRic('POST', `/records/${cid}/actions/client`);
    await rgRic('POST', `/records/${cid}/actions/cancel`, { reason: 'Teste' });
    ok(!(await hh()).client.records.length, 'registro cancelado não aparece');
  }
  // Fotos na história: só com ?fotos=1; cada item uma vez, com o link do arquivo
  ok(rgH.chapters.every(c => c.photos === null), 'história sem a opção Fotos não carrega fotos');
  ok((await rgRic('POST', `/records/${rgAv.id}/files`, { files: [{ data: tinyPng(), caption: 'Quadro da reunião' }] })).status === 200, 'foto anexada à ata');
  const rgHF = (await rgRic('GET', '/projects/1/history?fotos=1')).data;
  const rgPh = rgHF.chapters.flatMap(c => c.photos);
  const rgPhAta = rgPh.find(x => x.kind === 'registro' && x.code === 'ATA-PRJ-001-001');
  ok(rgPhAta && rgPhAta.photos.length === 1 && rgPhAta.photos[0].url.startsWith('/api/record-files/') && rgPhAta.photos[0].caption === 'Quadro da reunião', 'história com Fotos traz a foto do registro');
  ok((await rgRic('GET', rgPhAta.photos[0].url.replace('/api', ''))).status === 200, 'link da foto da história abre para quem vê o projeto');
  const rgPhT = rgPh.filter(x => x.kind === 'tarefa');
  ok(rgPhT.length > 0 && new Set(rgPhT.map(x => x.code)).size === rgPhT.length && rgPhT.every(x => x.photos.every(f => /^\/api\/(files|checklist-files)\//.test(f.url))), 'história com Fotos traz as fotos das tarefas, cada tarefa uma vez');
  // Vínculo de registro com tarefas existentes (pelo registro e pela tarefa)
  const rgLinkT = (await rgRic('GET', '/projects/1/record-tasks')).data;
  const rgT1 = rgLinkT.find(t => !t.parent_code).id;
  const rgT2x = rgLinkT.filter(t => !t.parent_code)[1].id;
  const rgOc = (await rgRic('POST', '/projects/1/records', { type_id: rgTid('Ocorrência / incidente'), title: 'Falta de energia no canteiro', task_ids: [rgT1] })).data.id;
  let rgOcV = (await rgRic('GET', `/records/${rgOc}`)).data;
  ok(rgOcV.linked_tasks.length === 1 && rgOcV.linked_tasks[0].id === rgT1, 'registro criado já vinculado a uma tarefa existente');
  let rgTv = (await rgRic('GET', `/tasks/${rgT1}`)).data;
  ok(rgTv.records.some(r => r.id === rgOc && r.linked) && rgTv.history.some(h => h.action === 'Registro do projeto vinculado'), 'a tarefa mostra o registro vinculado e registra no histórico');
  rgTv = (await rgMar('POST', `/tasks/${rgT2x}/record-links`, { record_id: rgOc })).data;
  ok(rgTv.records.some(r => r.id === rgOc), 'vínculo feito pela tela da tarefa');
  ok((await rgRic('GET', `/records/${rgOc}`)).data.linked_tasks.length === 2, 'registro lista as duas tarefas vinculadas');
  const rgOther = (await rgAna('GET', '/projects/2/record-tasks')).data[0];
  ok((await rgAna('POST', `/records/${rgOc}/links`, { task_id: rgOther.id })).status === 400, 'tarefa de outro projeto não é vinculada');
  rgOcV = (await rgRic('DELETE', `/records/${rgOc}/links/${rgT1}`)).data;
  ok(rgOcV.linked_tasks.length === 1 && !(await rgRic('GET', `/tasks/${rgT1}`)).data.records.some(r => r.id === rgOc), 'desvincular remove dos dois lados');
  ok((await rgMar('GET', `/tasks/${rgDem.task_id}`)).data.records.some(r => r.origin && r.code === 'ATA-PRJ-001-001'), 'tarefa gerada pela ata lista a ata como origem');
  const rgHm = rgH.chapters.find(c => c.detail.records.some(r => r.code === 'ATA-PRJ-001-001'));
  ok(rgHm && rgHm.detail.opened.some(t => t.title === 'Enviar amostras de rejunte') && rgH.chapters.some(c => c.detail.done.length && c.detail.done[0].code), 'história detalha no mês as tarefas abertas, concluídas e os registros');
  ok(rgG.marks.every(m => m.icon) && rgTypes.find(t => t.name === 'Ata de reunião').icon === 'reuniao', 'cada tipo de registro tem ícone próprio (Gantt e listas)');
  const rgRep = (await rgRic('GET', '/reports?type=projeto&id=1&level=resumo')).data;
  ok(rgRep.gantt_marks.length > 0, 'relatório do projeto leva as marcas para o Gantt');
  // Tipos editáveis em Configurações
  const rgT2 = [...rgTypes.map(t => ({ ...t })), { name: 'Diário de obra', behavior: 'nota', color: '#336699', prefix: 'RDO', allow_colab: 1 }];
  ok((await rgAna('PUT', '/settings/record-types', { types: rgT2 })).data.some(t => t.name === 'Diário de obra' && t.prefix === 'RDO'), 'novo tipo de registro cadastrado');
  ok((await rgAna('PUT', '/settings/record-types', { types: rgT2.map(t => (t.name === 'Definição' ? { ...t, behavior: 'nota' } : t)) })).status === 400, 'tipo com registros não troca de comportamento');
  ok((await rgMar('PUT', '/settings/record-types', { types: rgT2 })).status === 403, 'sem Configurações não altera os tipos');

  // ---------- Gestão da Equipe: organograma, cadastro e férias ----------
  console.log('Gestão da Equipe');
  const eqAna0 = await login('ana@charao.eng.br');
  const eqAnaU = (await eqAna0('GET', `/users/${kAnaId}`)).data.user;
  await eqAna0('PUT', `/users/${kAnaId}`, { ...eqAnaU, sections: [...eqAnaU.section_list, 'equipe'] });
  const eqAna = await login('ana@charao.eng.br');
  const eqRic = await login('ricardo@charao.eng.br');
  const eqMar = await login('marcos@charao.eng.br');
  const eqOrg = await eqAna('GET', '/team/org');
  ok(eqOrg.status === 200 && eqOrg.data.people.some(p => p.id === 4 && p.manager_id === 2) && 'missing_function' in eqOrg.data.people[0], 'organograma traz a hierarquia (gestor de cada pessoa)');
  ok((await eqRic('GET', '/team/org')).status === 403 && (await eqRic('GET', '/vacations/overview')).status === 403, 'sem a liberação Gestão da Equipe, não abre organograma nem férias da empresa');
  ok((await eqAna('POST', '/team', { name: 'João Servente', job_title: 'Servente' })).status === 400, 'cadastro da equipe exige responsabilidades');
  const eqNew = await eqAna('POST', '/team', { name: 'João Servente', job_title: 'Servente de obras', responsibilities: 'Apoio aos pedreiros, limpeza e organização do canteiro.', department: 'Obras', manager_id: 4, admission_date: new Date(Date.now() - 100 * 86400e3).toISOString().slice(0, 10) });
  ok(eqNew.status === 201 && eqNew.data.login_enabled === 0 && eqNew.data.manager_id === 4, 'pessoa sem acesso ao sistema cadastrada na equipe');
  ok((await eqAna('GET', '/users')).data.some(u => u.id === eqNew.data.id && !u.login_enabled), 'pessoa sem acesso aparece nos usuários como sem login');
  // Função e responsabilidades obrigatórias também ao editar quem já é usuário
  ok((await eqAna('PUT', '/team/4', { job_title: 'Mestre de Obras', responsibilities: '' })).status === 400, 'editar sem responsabilidades é bloqueado');
  const eqRef = new Date(); const eqIso = d => d.toISOString().slice(0, 10);
  const eqAdm = eqIso(new Date(eqRef.getTime() - 450 * 86400e3));
  const eqM = await eqAna('PUT', '/team/4', { job_title: 'Mestre de Obras', responsibilities: 'Coordena as equipes de campo, confere a execução e organiza o canteiro.', department: 'Obras', admission_date: eqAdm, manager_id: 2 });
  ok(eqM.status === 200 && eqM.data.responsibilities.startsWith('Coordena') && !eqM.data.missing_function, 'cadastro da equipe salva função, responsabilidades e admissão');
  // Organograma: mover gestor (com proteção contra ciclo)
  ok((await eqAna('PUT', '/team/2/manager', { manager_id: 4 })).status === 400, 'organograma impede ciclo na hierarquia');
  const eqMv = await eqAna('PUT', `/team/${eqNew.data.id}/manager`, { manager_id: 2 });
  ok(eqMv.status === 200 && eqMv.data.people.find(p => p.id === eqNew.data.id).manager_id === 2, 'arrastar no organograma troca o gestor');
  // Férias: períodos e saldo
  const eqMe = (await eqMar('GET', '/vacations/me')).data;
  ok(eqMe.periods.length >= 2 && eqMe.summary.available === 30 && eqMe.periods.some(p => !p.acquired), 'férias: período aquisitivo completo com 30 dias e o atual em aquisição');
  // Início válido: segunda-feira daqui a ~60 dias (sem feriado nos 2 dias seguintes)
  let eqSt = new Date(eqRef.getTime() + 60 * 86400e3);
  while (eqSt.getUTCDay() !== 1) eqSt = new Date(eqSt.getTime() + 86400e3);
  let eqPv = (await eqMar('POST', '/vacations/preview', { start_date: eqIso(eqSt), days: 10 })).data;
  for (let k = 0; !eqPv.ok && /feriado/.test(eqPv.error || '') && k < 6; k++) { eqSt = new Date(eqSt.getTime() + 7 * 86400e3); eqPv = (await eqMar('POST', '/vacations/preview', { start_date: eqIso(eqSt), days: 10 })).data; }
  ok(eqPv.ok && eqPv.end_date && eqPv.period.balance_after === 20, 'prévia calcula o término e o saldo restante');
  const eqFri = new Date(eqSt.getTime() - 3 * 86400e3);
  const eqPvFri = (await eqMar('POST', '/vacations/preview', { start_date: eqIso(eqFri), days: 10 })).data;
  ok(!eqPvFri.ok && /repouso|domingo/.test(eqPvFri.error), 'férias: não começa nos 2 dias antes do repouso semanal');
  ok(!(await eqMar('POST', '/vacations/preview', { start_date: eqIso(eqSt), days: 4 })).data.ok, 'férias: cada parte com no mínimo 5 dias');
  ok(/Sobrariam/.test((await eqMar('POST', '/vacations/preview', { start_date: eqIso(eqSt), days: 27 })).data.error || ''), 'férias: não deixa sobra menor que 5 dias');
  const eqReq = await eqMar('POST', '/vacations', { start_date: eqIso(eqSt), days: 10, note: 'Viagem em família' });
  ok(eqReq.status === 201 && eqReq.data.status === 'solicitada', 'a própria pessoa solicita as férias');
  const eqSt2 = new Date(eqSt.getTime() + 21 * 86400e3);
  const eqPv2 = (await eqMar('POST', '/vacations/preview', { start_date: eqIso(eqSt2), days: 10 })).data;
  ok(!eqPv2.ok && /14 dias/.test(eqPv2.error || ''), 'férias: uma das partes precisa ter ao menos 14 dias');
  ok((await eqMar('POST', `/vacations/${eqReq.data.id}/approve`)).status === 403, 'quem solicita não aprova as próprias férias');
  const eqRicMe = (await eqRic('GET', '/vacations/me')).data;
  ok(eqRicMe.approvals.some(v => v.id === eqReq.data.id), 'gestor direto vê a solicitação para aprovar no Meu painel');
  ok((await eqRic('POST', `/vacations/${eqReq.data.id}/approve`)).status === 200 && (await eqMar('GET', '/vacations/me')).data.summary.available === 20, 'gestor aprova e o saldo cai para 20 dias');
  // Visão do ano das férias solicitadas (perto do fim do ano, o início "daqui a ~60 dias" cai no ano seguinte)
  const eqOv = (await eqAna('GET', `/vacations/overview?ano=${eqIso(eqSt).slice(0, 4)}`)).data;
  ok(eqOv.people.some(p => p.id === 4 && p.vacations.length) && 'expiring' in eqOv.kpis, 'férias da empresa: visão geral do ano');
  const eqLaunch = await eqAna('POST', '/vacations', { user_id: eqNew.data.id, start_date: eqIso(new Date(eqSt.getTime() + 35 * 86400e3)), days: 30 });
  ok(eqLaunch.status === 400 && /ainda não completou|período aquisitivo/.test(eqLaunch.data.error), 'sem período aquisitivo completo não há férias');
  // Liberar acesso de quem foi cadastrado sem login
  const eqU = (await eqAna('GET', `/users/${eqNew.data.id}`)).data.user;
  const eqGrant = await eqAna('PUT', `/users/${eqNew.data.id}`, { ...eqU, email: 'joao.servente@charao.eng.br', password: 'Servente!2026', sections: ['tarefas'] });
  ok(eqGrant.status === 200 && (await client()('POST', '/auth/login', { email: 'joao.servente@charao.eng.br', password: 'Servente!2026' })).status === 200, 'Cadastro de usuários libera o acesso de quem não tinha login');

  // Férias × prazos: dias de férias não contam como úteis; entregas no período exigem novo prazo proposto
  const fpIso = d => d.toISOString().slice(0, 10);
  const fpVacEnd = fpIso(new Date(eqSt.getTime() + 9 * 86400e3));
  const fpPlanU = (await eqRic('GET', `/projects/1/plan-dates?start=${fpIso(eqSt)}&days=3&user=4`)).data;
  const fpPlan = (await eqRic('GET', `/projects/1/plan-dates?start=${fpIso(eqSt)}&days=3`)).data;
  ok(fpPlanU.due > fpVacEnd && fpPlan.due < fpVacEnd && fpPlanU.vacations.length === 1, 'prazo em dias úteis pula as férias aprovadas do responsável');
  const fpStart = new Date(eqSt.getTime() + 28 * 86400e3);
  const fpDueIn = fpIso(new Date(fpStart.getTime() + 3 * 86400e3));
  const fpTask = (await eqRic('POST', '/tasks', { project_id: 1, title: 'Entrega durante as férias', description: 'Teste de conflito com férias', assignee_id: 4, due_date: fpDueIn })).data.id;
  const fpPv = (await eqMar('POST', '/vacations/preview', { start_date: fpIso(fpStart), days: 20 })).data;
  ok(fpPv.ok && fpPv.conflicts.some(c => c.id === fpTask && c.suggested > fpPv.end_date), 'prévia lista as entregas no período com sugestão de novo prazo');
  const fpNo = await eqMar('POST', '/vacations', { start_date: fpIso(fpStart), days: 20 });
  ok(fpNo.status === 400 && /proponha um novo prazo ou explique/.test(fpNo.data.error), 'sem propor o novo prazo (ou explicar) das entregas, não solicita');
  ok((await eqMar('POST', '/vacations', { start_date: fpIso(fpStart), days: 20, reschedules: [{ task_id: fpTask, new_due: fpDueIn }] })).status === 400, 'novo prazo dentro das férias é recusado');
  const fpNew = fpPv.conflicts.find(c => c.id === fpTask).suggested;
  const fpReq = await eqMar('POST', '/vacations', { start_date: fpIso(fpStart), days: 20, reschedules: fpPv.conflicts.map(c => ({ task_id: c.id, new_due: c.suggested })) });
  ok(fpReq.status === 201 && fpReq.data.reschedules >= 1 && (await eqRic('GET', `/tasks/${fpTask}`)).data.due_date === fpDueIn, 'solicitação guarda a proposta; o prazo só muda na aprovação');
  ok((await eqRic('GET', '/vacations/me')).data.approvals.find(v => v.id === fpReq.data.id).reschedules.some(r => r.task_id === fpTask && r.new_due === fpNew), 'gestor vê os reagendamentos propostos');
  ok((await eqRic('POST', `/vacations/${fpReq.data.id}/approve`)).status === 200, 'gestor aprova as férias');
  const fpT = (await eqRic('GET', `/tasks/${fpTask}`)).data;
  ok(fpT.due_date === fpNew && fpT.reschedules.some(r => r.reason_name === 'Férias do responsável'), 'aprovação aplica o reagendamento com a justificativa Férias do responsável');
  // Foto de perfil
  ok((await eqMar('POST', '/users/4/avatar', { data: tinyPng() })).status === 200, 'a própria pessoa coloca a foto de perfil');
  ok((await eqAna('GET', '/meta')).data.avatars.some(a => a.id === 4) && (await eqAna('GET', '/avatars/4')).status === 200, 'a foto aparece para os demais (meta e imagem)');
  ok((await eqRic('POST', '/users/5/avatar', { data: tinyPng() })).status === 403, 'sem Cadastro/Gestão da Equipe não troca a foto de outra pessoa');
  ok((await eqAna('POST', '/users/5/avatar', { data: tinyPng() })).status === 200, 'quem tem a Gestão da Equipe troca a foto de outra pessoa');
  ok((await eqMar('POST', '/users/4/avatar', { data: 'data:application/pdf;base64,' + Buffer.from('%PDF-1.4 teste').toString('base64') })).status === 400, 'foto precisa ser imagem');
  ok((await eqMar('DELETE', '/users/4/avatar')).status === 200 && (await eqAna('GET', '/avatars/4')).status === 404, 'remover a foto volta às iniciais');
  // Cadastro da Equipe também com a seção Cadastro de usuários (sem a Gestão da Equipe)
  const nuRicU = (await eqAna('GET', '/users/2')).data.user;
  await eqAna('PUT', '/users/2', { ...nuRicU, sections: ['dashboard', 'projetos', 'cadastro_usuarios'] });
  const nuRic = await login('ricardo@charao.eng.br');
  ok((await nuRic('GET', '/team')).status === 200 && (await nuRic('GET', '/team/org')).status === 403 && (await nuRic('GET', '/vacations/overview')).status === 403, 'Cadastro de usuários abre o Cadastro da Equipe; organograma e férias seguem na Gestão da Equipe');

  // ---------- Processos da Empresa ----------
  // Ana tem lista de seções salva (testes anteriores): recebe a edição de processos
  const prAnaU = (await eqAna('GET', '/users/1')).data.user;
  await eqAna('PUT', '/users/1', { ...prAnaU, sections: [...prAnaU.section_list, 'processos'] });
  const prAna = await login('ana@charao.eng.br');
  const prFel = await login('felipe@charao.eng.br');
  const prList = (await prFel('GET', '/processes')).data;
  const prPrc = prList.items.filter(i => i.code.startsWith('PRC-'));
  ok(prPrc.length === 8 && prPrc.reduce((n, i) => n + i.controls, 0) === 13 && new Set(prPrc.map(i => i.area)).size === 5 && !prList.can_edit, 'carga inicial: 8 processos publicados, 13 pontos de controle, leitura para todos');
  const prSis = (await prAna('GET', '/processes')).data.items.filter(i => i.code.startsWith('SIS-'));
  const prFelSecs = (await prFel('GET', '/meta')).data.can.sections;
  const prFelSis = prList.items.filter(i => i.code.startsWith('SIS-'));
  const prExp = prSis.filter(i => !i.section || i.section.split('|').some(k => prFelSecs.includes(k)));
  ok(prFelSis.length === prExp.length && prFelSis.length < 25 && !prFelSis.some(i => i.code === 'SIS-12' && !prFelSecs.includes('contratos')), 'tutoriais aparecem só para quem tem acesso à seção correspondente');
  ok(prFelSecs.includes('contratos') || (await prFel('GET', `/processes/${prSis.find(i => i.code === 'SIS-12').id}`)).status === 404, 'sem a seção, o tutorial não abre nem pelo endereço');
  const prSis5 = (await prFel('GET', `/processes/${prSis.find(i => i.code === 'SIS-05').id}`)).data;
  ok(prSis.length === 25 && prSis.every(i => i.status === 'publicado' && i.area.startsWith('Sistema · ')) && prSis5.content.related_items.some(r => r.code === 'SIS-06') && prSis5.versions.length === 2, 'tutoriais do sistema: 25 processos SIS publicados, com relacionados (SIS-05 na versão 2)');
  const prSis20 = (await prAna('GET', `/processes/${prSis.find(i => i.code === 'SIS-20').id}`)).data;
  ok(prSis20.content.section === 'projetos' && prSis20.content.steps.length === 9 && prSis20.content.steps.some(st => st.control && st.back_to === 4) && prSis20.content.related_items.some(r => r.code === 'PRC-05') && /Evidência do envio/.test(JSON.stringify(prSis20.content)), 'tutorial de cotações (SIS-20): passo a passo do preenchimento, ponto de controle da meta e relacionados');
  const prSis25 = (await prAna('GET', `/processes/${prSis.find(i => i.code === 'SIS-25').id}`)).data;
  ok(prSis25.content.section === 'projetos' && prSis25.content.steps.length === 7 && prSis25.content.steps.some(st => st.control && st.back_to === 4) && prSis25.content.related_items.some(r => r.code === 'SIS-18') && prSis25.versions.length === 1, 'tutorial da Lista Mestra (SIS-25): passo a passo, ponto de controle do motivo e relacionados');
  ok(['SIS-21', 'SIS-22', 'SIS-23', 'SIS-24'].every(c => prSis.some(i => i.code === c)) && prSis.find(i => i.code === 'SIS-13').title.startsWith('Financeiro: lista do mês'), 'novos tutoriais (Vendas, Folha de Campo, Folha Administrativa, Ausência) e Financeiro atualizado');
  ok((await prAna('GET', '/meta')).data.can.edit_processes && !(await prFel('GET', '/meta')).data.can.edit_processes, 'edição de processos: administrador sim, colaborador não');
  const prRdo = (await prFel('GET', '/processes/1')).data;
  ok(prRdo.content.steps.length === 5 && prRdo.content.steps[2].control && prRdo.content.steps[2].back_to === 1 && prRdo.content.links[0].kind === 'video', 'ficha do RDO com etapas, ponto de controle, retorno e vídeo');
  ok((await prFel('PUT', '/processes/1', { ...prRdo.content })).status === 403 && (await prFel('POST', '/processes', { title: 'X' })).status === 403, 'colaborador não edita nem cria processos');
  const prBody = { title: 'Fechamento de Obra', area: 'Obras', frequency: 'Sob demanda', objective: 'Encerrar a obra com a documentação completa.',
    links: [{ kind: 'video', label: 'Treinamento', url: 'https://www.youtube.com/watch?v=abc' }], indicators: 'Prazo de entrega da documentação\n- Pendências no recebimento',
    steps: [{ responsible: 'Engenheiro de Obra', activity: 'Vistoria final', details: '- conferir itens\n**assinar** o termo' }, { responsible: 'Diretoria', activity: 'Aprova o encerramento', control: true, fail: 'Reprovado → nova vistoria', back_to: 1 }], related: [1, 7] };
  ok((await prAna('POST', '/processes', { ...prBody, steps: [] })).status === 400, 'processo sem etapas é recusado');
  ok((await prAna('POST', '/processes', { ...prBody, links: [{ kind: 'link', url: 'javascript:alert(1)' }] })).status === 400, 'link de material de apoio precisa ser http(s)');
  ok((await prAna('POST', '/processes', { ...prBody, steps: [{ responsible: 'A', activity: 'B', control: true, back_to: 1 }] })).status === 400, 'etapa não pode retornar para ela mesma');
  const prNew = (await prAna('POST', '/processes', prBody)).data;
  ok(prNew.code === 'PRC-09' && prNew.status === 'rascunho' && prNew.content.indicators.length === 2 && prNew.content.related_items.length === 2, 'novo processo nasce como rascunho com código automático');
  ok(!(await prFel('GET', '/processes')).data.items.some(i => i.id === prNew.id) && (await prFel('GET', `/processes/${prNew.id}`)).status === 404, 'rascunho não aparece para os leitores');
  ok((await prAna('POST', `/processes/${prNew.id}/publicar`, { note: 'Primeira versão' })).data.version === 1 && (await prFel('GET', `/processes/${prNew.id}`)).status === 200, 'publicado, passa a aparecer para todos');
  await prAna('PUT', `/processes/${prNew.id}`, { ...prBody, title: 'Fechamento e Entrega de Obra' });
  ok((await prFel('GET', `/processes/${prNew.id}`)).data.content.title === 'Fechamento de Obra' && (await prAna('GET', `/processes/${prNew.id}`, null)).data.has_draft, 'alteração fica em rascunho; leitores seguem vendo a versão publicada');
  ok((await prAna('GET', `/processes/${prNew.id}?ver=rascunho`)).data.content.title === 'Fechamento e Entrega de Obra', 'quem edita vê o rascunho');
  const prV2 = (await prAna('POST', `/processes/${prNew.id}/publicar`, { note: 'Nome ajustado' })).data;
  ok(prV2.version === 2 && prV2.versions.length === 2 && prV2.versions[0].note === 'Nome ajustado' && (await prFel('GET', `/processes/${prNew.id}?ver=1`)).data.content.title === 'Fechamento de Obra', 'nova versão publicada; a anterior fica no histórico');
  ok((await prAna('PUT', `/processes/${prNew.id}`, { ...prBody, code: 'PRC-01' })).status === 400, 'código repetido é recusado');
  const prFile = (await prAna('POST', `/processes/${prNew.id}/files`, { files: [{ data: tinyPng(), name: 'modelo.png' }] })).data.files[0];
  ok(prFile && (await prFel('GET', `/process-files/${prFile.id}`)).status === 200 && (await prFel('POST', `/processes/${prNew.id}/files`, { files: [{ data: tinyPng() }] })).status === 403, 'documentos: quem edita anexa, todos baixam');
  ok((await prAna('DELETE', `/processes/${prNew.id}`)).status === 400, 'processo publicado não é excluído (só arquivado)');
  await prAna('POST', `/processes/${prNew.id}/arquivar`);
  ok((await prFel('GET', `/processes/${prNew.id}`)).status === 404 && (await prFel('GET', `/process-files/${prFile.id}`)).status === 404 && (await prAna('GET', '/processes?arquivados=1')).data.items.some(i => i.id === prNew.id), 'arquivado some para os leitores e segue para quem edita');
  ok((await prAna('POST', `/processes/${prNew.id}/restaurar`)).data.status === 'publicado', 'processo restaurado');
  const prDel = (await prAna('POST', '/processes', { ...prBody, title: 'Rascunho descartável' })).data;
  ok((await prAna('DELETE', `/processes/${prDel.id}`)).status === 200 && (await prAna('GET', `/processes/${prDel.id}`)).status === 404, 'rascunho nunca publicado pode ser excluído');
  ok((await prAna('GET', '/processes/manual')).data.processes.length === 34, 'manual completo com os processos publicados (8 PRC, 25 SIS e o novo)');
  // Aprovação: gestor/coordenador criam e enviam; só o administrador publica
  const prJu = await login('juliana@charao.eng.br');
  const prJuMeta = (await prJu('GET', '/meta')).data.can;
  ok(prJuMeta.edit_processes && !prJuMeta.approve_processes && (await prAna('GET', '/meta')).data.can.approve_processes, 'gestor edita processos por padrão; só o administrador aprova');
  const prJ = (await prJu('POST', '/processes', { ...prBody, title: 'Entrega de Chaves', related: [], submit: true, note: 'Novo processo' })).data;
  ok(prJ.status === 'rascunho' && prJ.review.status === 'enviado' && prJ.can.submit === false && prJ.can.publish === false, 'gestor cria e envia para aprovação');
  ok((await prFel('GET', `/processes/${prJ.id}`)).status === 404, 'enviado ainda não aparece para os leitores');
  ok((await prJu('POST', `/processes/${prJ.id}/publicar`, {})).status === 403 && (await prJu('POST', '/processes/1/arquivar')).status === 403, 'gestor não publica nem arquiva');
  ok((await prJu('POST', '/processes/1/files', { files: [{ data: tinyPng() }] })).status === 403 && (await prJu('POST', `/processes/${prJ.id}/files`, { files: [{ data: tinyPng() }] })).status === 200, 'documentos: gestor só anexa em processo ainda não publicado');
  ok((await prAna('GET', '/processes')).data.summary.pending >= 1, 'administrador vê os processos aguardando aprovação');
  ok((await prAna('POST', `/processes/${prJ.id}/devolver`, { note: '' })).status === 400, 'devolver exige o motivo');
  const prRet = (await prAna('POST', `/processes/${prJ.id}/devolver`, { note: 'Detalhar a vistoria' })).data;
  ok(prRet.review.status === 'devolvido' && prRet.review.note === 'Detalhar a vistoria' && (await prJu('GET', `/processes/${prJ.id}`)).data.review.note === 'Detalhar a vistoria', 'administrador devolve e o gestor vê o motivo');
  const prJ2 = (await prJu('PUT', `/processes/${prJ.id}`, { ...prBody, title: 'Entrega de Chaves', objective: 'Entregar as chaves com a vistoria detalhada.', related: [] })).data;
  ok(prJ2.review.status === null && prJ2.can.submit, 'ajustado, volta a rascunho para novo envio');
  await prJu('POST', `/processes/${prJ.id}/enviar`, { note: 'Vistoria detalhada' });
  const prPub = (await prAna('POST', `/processes/${prJ.id}/publicar`, {})).data;
  ok(prPub.status === 'publicado' && prPub.version === 1 && prPub.versions[0].note === 'Vistoria detalhada' && (await prFel('GET', `/processes/${prJ.id}`)).status === 200, 'administrador aprova e publica; nota do envio vai para o histórico');
  // Alteração de processo publicado: nada muda para os leitores até a aprovação (inclusive responsável)
  const prP1 = (await prAna('GET', '/processes/1')).data;
  await prJu('PUT', '/processes/1', { ...prP1.editable, title: 'RDO (revisado)', owner_id: 3, submit: true });
  const prFelP1 = (await prFel('GET', '/processes/1')).data;
  ok(prFelP1.content.title === 'Relatório Diário de Obra (RDO)' && !prFelP1.owner_id, 'alteração enviada não muda a versão publicada nem o responsável');
  const prP1b = (await prAna('POST', '/processes/1/publicar', {})).data;
  ok(prP1b.version === 2 && prP1b.owner_id === 3 && (await prFel('GET', '/processes/1')).data.content.title === 'RDO (revisado)', 'na aprovação valem o novo conteúdo e o novo responsável');

  // ---------- Folha (Administrativa) ----------
  const fpAnaU = (await prAna('GET', '/users/1')).data.user;
  await prAna('PUT', '/users/1', { ...fpAnaU, sections: [...fpAnaU.section_list, 'folha'] });
  const fo = await login('ana@charao.eng.br');
  ok((await prFel('GET', '/payroll/months')).status === 403 && !(await prFel('GET', '/meta')).data.can.payroll && (await fo('GET', '/meta')).data.can.payroll, 'Folha: só quem tem a seção');
  const allVt = { 1: { vt: 1 }, 2: { vt: 1 }, 3: { vt: 1 }, 4: { vt: 1 }, 5: { vt: 1 } };
  const foP1 = (await fo('POST', '/payroll/people', { user_id: 6, company: 'charao', kind: 'estagio', monthly_value: '900', shift: '08:00 às 12:00', schedule: allVt, pix: 'chave-teste', start_date: '2026-01-01' })).data;
  const foP2 = (await fo('POST', '/payroll/people', { user_id: 8, company: 'lus', kind: 'estagio', monthly_value: 900, schedule: { 2: { vr: 1 }, 4: { vr: 1 }, 5: { vr: 1 } } })).data;
  const foP3 = (await fo('POST', '/payroll/people', { user_id: 7, kind: 'profissional', monthly_value: 3000, schedule: allVt })).data;
  ok(foP1.id && foP2.company_name.startsWith('Ludimila') && foP3.kind === 'profissional', 'pessoas incluídas na folha (empresa e tipo)');
  ok((await fo('POST', '/payroll/people', { user_id: 6, monthly_value: 1 })).status === 400, 'a mesma pessoa não entra duas vezes');
  {
    const t1 = (await fo('PUT', `/payroll/people/${foP2.id}`, { ...foP2, pix: '(51) 90000-0002', pix_type: 'Telefone' })).data;
    const t2 = (await fo('PUT', `/payroll/people/${foP2.id}`, { ...foP2, pix: '(51) 90000-0002', pix_type: 'Qualquer' })).data;
    ok(t1.pix_type === 'Telefone' && t2.pix_type === null, 'tipo da chave PIX salvo no cadastro da folha (só tipos válidos)');
    await fo('PUT', `/payroll/people/${foP2.id}`, { ...foP2 });
  }
  const foM = (await fo('POST', '/payroll/months', { ref: '2026-10', vt_fare: 5.9, vr_daily: 22 })).data;
  const foE = id => foM.entries.find(e => e.person_id === id);
  // Setembro/2026: 22 dias de seg a sex, menos o feriado de 7/9 = 21. Outubro/2026: 22, menos 12/10 = 21.
  ok(foM.business_days === 21 && foM.benefit_days === 21 && foM.entries.length >= 3, 'dias úteis pelo calendário da empresa (com feriados)');
  ok(foE(foP1.id).calc.base === 900 && foE(foP1.id).calc.vt_days === 21 && foE(foP1.id).calc.vt === 247.8 && foE(foP1.id).calc.vr === 0, 'bolsa integral e VT = dias da escala × 2 × tarifa');
  ok(foE(foP2.id).calc.vt === 0 && foE(foP2.id).calc.vr === foE(foP2.id).calc.vr_days * 22 && foE(foP2.id).calc.vr_days === 14, 'VR só nos dias marcados (ter, qui, sex)');
  ok(foE(foP3.id).calc.vt === 0 && foE(foP3.id).calc.vr === 0 && foE(foP3.id).calc.total === 3000, 'profissional: valor proporcional, sem VT/VR');
  const foM2 = (await fo('PUT', `/payroll/entries/${foE(foP1.id).id}`, { absences: 2, ho_days: 3, reimbursement: '821.38', reimbursement_note: 'Material', vt_adjust: 10 })).data;
  const foC = foM2.entries.find(e => e.person_id === foP1.id).calc;
  ok(foC.worked_days === 19 && foC.base === 814.29 && foC.ho_discount === 35.4 && foC.vt === 222.4 && foC.total === 1858.07, 'faltas descontam a bolsa; home office desconta o VT; reembolso e diferença somam');
  ok((await fo('PUT', `/payroll/entries/${foE(foP1.id).id}`, { start_date: '2026-10-02' })).status === 400, 'período trabalhado precisa estar no mês da bolsa');
  const foClosed = (await fo('POST', `/payroll/months/${foM.id}/close`)).data;
  ok(foClosed.status === 'fechada' && foClosed.generated === foClosed.entries.filter(e => e.calc.total > 0).length && foClosed.entries.every(e => e.obligation_id), 'fechar a folha gera um pagamento por pessoa em Tarefas financeiras');
  ok((await fo('PUT', `/payroll/entries/${foE(foP1.id).id}`, { absences: 0 })).status === 400, 'folha fechada não aceita alteração');
  await fo('PUT', `/payroll/people/${foP1.id}`, { ...foP1, monthly_value: 1200 });
  ok((await fo('GET', `/payroll/months/${foM.id}`)).data.entries.find(e => e.person_id === foP1.id).calc.base === 814.29, 'folha fechada mantém os valores congelados');
  const foOb = (await fo('GET', '/finance/obligations')).data.find(o => o.title === 'Folha 10/2026 — Camila Rocha');
  ok(foOb && foOb.amount === 1858.07 && foOb.category === 'Folha de pagamento', 'pagamento gerado com o total e a categoria Folha');
  const foItem = (await fo('GET', `/finance/obligations/${foOb.id}`)).data.items[0];
  await fo('POST', `/finance/items/${foItem.id}/pay`, { paid_date: '2026-10-05', paid_amount: 1858.07 });
  ok((await fo('POST', `/payroll/months/${foM.id}/reopen`)).status === 400, 'com pagamento registrado, a folha não reabre');
  await fo('POST', `/finance/items/${foItem.id}/unpay`);
  const foRe = (await fo('POST', `/payroll/months/${foM.id}/reopen`)).data;
  ok(foRe.status === 'aberta' && !(await fo('GET', '/finance/obligations')).data.some(o => o.title === 'Folha 10/2026 — Camila Rocha') && foRe.entries.find(e => e.person_id === foP1.id).calc.base === 1085.71, 'reabrir remove os pagamentos pendentes e volta a calcular com os dados atuais');
  ok((await fo('POST', '/payroll/months', { ref: '2026-10' })).status === 400, 'uma folha por mês');
  // Pagamentos registrados na própria folha (valor, data, comprovante), como na Folha de Campo
  {
    // Quem emite nota: ao fechar a folha, recebe no Meu painel o alerta para emitir a nota do valor do mês
    const nfP = (await fo('GET', `/payroll/people/${foP1.id}`)).data;
    ok((await fo('PUT', `/payroll/people/${foP1.id}`, { ...nfP, needs_invoice: true })).data.needs_invoice === 1, 'pessoa da folha marcada como "emite nota fiscal"');
    const nfCam = await login('camila@charao.eng.br');
    ok((await nfCam('GET', '/me/invoices')).data.length === 0, 'com a folha aberta, ainda não pede a nota');
    const pg = (await fo('POST', `/payroll/months/${foM.id}/close`)).data;
    const pgE = pg.entries.find(e => e.person_id === foP1.id);
    const pgDue = pgE.calc.total;
    {
      let nfL = (await nfCam('GET', '/me/invoices')).data;
      ok(nfL.length === 1 && nfL[0].entry_id === pgE.id && Math.abs(nfL[0].amount - pgDue) < 0.01 && pgE.invoice_required && !pgE.invoice, 'folha fechada: alerta para emitir a nota do valor do mês');
      ok((await nfCam('PUT', `/payroll/entries/${pgE.id}/invoice`, { issue_date: '2026-10-03' })).status === 400, 'nota exige o número');
      ok((await nfCam('PUT', `/payroll/entries/${pgE.id}/invoice`, { number: '1', issue_date: '2099-01-01' })).status === 400, 'data de emissão não pode ser futura');
      ok((await prFel('PUT', `/payroll/entries/${pgE.id}/invoice`, { number: '1', issue_date: '2026-10-03' })).status === 404, 'outra pessoa não informa a nota de quem não é ela');
      const nfS = (await nfCam('PUT', `/payroll/entries/${pgE.id}/invoice`, { number: 'NF-123 (teste)', issue_date: '2026-10-03', file: { data: tinyPng(), name: 'nota.png' } })).data;
      ok(nfS.invoice.number === 'NF-123 (teste)' && nfS.invoice.file_url && (await nfCam('GET', '/me/invoices')).data.length === 0, 'a pessoa informa a nota e o alerta sai');
      ok((await nfCam('GET', nfS.invoice.file_url.replace('/api', ''))).status === 200 && (await prFel('GET', nfS.invoice.file_url.replace('/api', ''))).status === 404, 'arquivo da nota: abre para a pessoa, não para outros');
      const nfMv = (await fo('GET', `/payroll/months/${foM.id}`)).data.entries.find(e => e.id === pgE.id);
      ok(nfMv.invoice?.number === 'NF-123 (teste)' && (await fo('GET', nfS.invoice.file_url.replace('/api', ''))).status === 200, 'na folha do mês, quem tem a Folha vê a nota e o arquivo');
      ok((await fo('POST', `/payroll/months/${foM.id}/reopen`)).status === 400, 'com nota informada, a folha não reabre');
      ok((await nfCam('DELETE', `/payroll/entries/${pgE.id}/invoice`)).status === 403, 'a pessoa não exclui a nota (quem tem a Folha exclui)');
      ok((await fo('DELETE', `/payroll/entries/${pgE.id}/invoice`)).status === 200 && (await nfCam('GET', '/me/invoices')).data.length === 1, 'nota excluída: o alerta volta');
      ok((await fo('PUT', `/payroll/people/${foP1.id}`, { ...nfP, needs_invoice: false })).status === 200 && (await nfCam('GET', '/me/invoices')).data.length === 0, 'deixou de emitir nota: o alerta pendente sai');
      ok((await fo('PUT', `/payroll/people/${foP1.id}`, { ...nfP, needs_invoice: true })).status === 200 && (await nfCam('GET', '/me/invoices')).data.length === 1, 'voltou a emitir: as folhas já fechadas sem nota pedem a nota de novo');
      // Resumo da Folha: análises e pendências (de quem cuida da folha e das pessoas)
      const sm = (await fo('GET', '/payroll/summary')).data;
      const smM = sm.series.find(x => x.id === foM.id);
      ok(smM && Math.abs(smM.total - pg.entries.reduce((a, e) => a + e.calc.total, 0)) < 0.01 && sm.people.length > 0, 'resumo: total de cada folha e valores por pessoa');
      ok(sm.pending.mine.some(i => i.kind === 'pagar' && i.href === `#/folha/${foM.id}`), 'resumo: folha fechada e não paga aparece nas pendências de quem cuida da folha');
      ok(sm.pending.team.some(p => p.person_id === foP1.id && p.items.some(i => i.kind === 'nf' && i.month_id === foM.id)), 'resumo: nota fiscal pendente aparece nas pendências da pessoa');
      ok((await prFel('GET', '/payroll/summary')).status === 403, 'resumo: só quem tem a seção Folha');
      await fo('PUT', `/payroll/people/${foP1.id}`, { ...nfP, needs_invoice: false });
    }
    const pgItem = async () => (await fo('GET', `/finance/obligations/${pgE.obligation_id}`)).data.items[0];
    ok((await fo('POST', `/payroll/months/${foRe.id}/paid`, { entries: [pgE.id], paid_date: '2099-01-01' })).status === 400, 'pagamento: data futura recusada');
    let pr = (await fo('POST', `/payroll/months/${foM.id}/paid`, { entries: [pgE.id], amount: 500, paid_date: '2026-10-05', notes: 'Primeira parte', files: [{ data: tinyPng(), name: 'comprovante.png' }] })).data;
    let pe = pr.entries.find(e => e.id === pgE.id);
    ok(pr.partial === 1 && pe.paid_amount === 500 && !pe.paid_at && pe.payments.length === 1 && pe.payments[0].files.length === 1 && (await pgItem()).status !== 'paga', 'pagamento parcial com comprovante: o restante continua a pagar');
    ok((await fetch(`${BASE}/api/payroll-pay-files/${pe.payments[0].files[0].id}`, { headers: { cookie: await cookieOf('ana@charao.eng.br') } })).status === 200, 'comprovante abre para quem tem a Folha');
    ok((await prFel('GET', `/payroll-pay-files/${pe.payments[0].files[0].id}`)).status === 403, 'comprovante não abre sem a seção Folha');
    // Meus comprovantes: a própria pessoa vê o que recebeu (e só o dela)
    const rcCam = await login('camila@charao.eng.br');
    const rcMine = (await rcCam('GET', '/me/receipts')).data.items;
    const rcIt = rcMine.find(i => i.kind === 'folha' && i.month_id === foM.id);
    ok(rcIt && rcIt.amount === 500 && !rcIt.complete && rcIt.files.length === 1 && !rcIt.shared, 'Meu painel: a pessoa vê o pagamento e o comprovante dela');
    ok((await rcCam('GET', `/payroll-pay-files/${rcIt.files[0].id}`)).status === 200, 'o próprio comprovante abre sem a seção Folha');
    // Alerta do Meu painel: demonstrativo pendente de assinatura até o funcionário assinar
    ok(rcIt.signed === false && rcIt.entry_id === pgE.id, 'demonstrativo aparece como pendente de assinatura');
    const rcPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
    const rcSig = await rcCam('POST', '/signatures', { type: 'folha', key: `${foM.id}:${pgE.id}`, slot: 'funcionario', slot_label: 'Funcionário', method: 'desenho', signer_name: 'Camila (teste)', data: rcPng });
    ok(rcSig.status === 201 && (await rcCam('GET', '/me/receipts')).data.items.find(i => i.kind === 'folha' && i.month_id === foM.id).signed === true, 'depois de assinar, sai da lista de pendentes');
    // Assinatura travada: o desenho do primeiro demonstrativo fica salvo; trocar depende do administrador
    let rcMy = (await rcCam('GET', '/me/signature')).data;
    ok(rcSig.data.saved === true && rcMy.has === true && rcMy.locked === true, 'o desenho do demonstrativo vira a assinatura salva (travada)');
    const rcRe = await rcCam('POST', '/signatures', { type: 'folha', key: `${foM.id}:${pgE.id}`, slot: 'funcionario', method: 'desenho', signer_name: 'Camila (teste)', data: rcPng });
    ok(rcRe.status === 400 && /assinatura salva/.test(rcRe.data.error || rcRe.data.message || ''), 'com assinatura salva, o demonstrativo não aceita outro desenho');
    const rcOld = rcMy.image_url;
    const rcReq = (await rcCam('PUT', '/me/signature', { data: rcPng, source: 'desenho', reason: 'teste' })).data;
    ok(rcReq.requested === true && rcReq.pending?.kind === 'troca' && rcReq.image_url === rcOld, 'quem não é administrador só pede a troca (a atual continua valendo)');
    ok((await rcCam('GET', '/signature-requests')).status === 403, 'só o administrador vê os pedidos de troca');
    const rcAdm = await login('ana@charao.eng.br');
    let rcList = (await rcAdm('GET', '/signature-requests')).data;
    const rcR = rcList.find(r => r.user_name && r.kind === 'troca' && r.reason === 'teste');
    ok(rcR && rcR.new_url && rcR.current_url, 'o administrador vê o pedido com a assinatura atual e a nova');
    ok((await rcAdm('GET', rcR.new_url.replace('/api', ''))).status === 200, 'a imagem nova abre para o administrador');
    ok((await rcAdm('POST', `/signature-requests/${rcR.id}/decide`, { approve: true })).status === 200, 'administrador aprova a troca');
    rcMy = (await rcCam('GET', '/me/signature')).data;
    ok(rcMy.has === true && !rcMy.pending && rcMy.image_url !== rcOld && rcMy.last_decision?.status === 'aprovada', 'aprovada: a nova assinatura passa a valer');
    ok((await rcCam('DELETE', '/me/signature')).data.requested === true && (await rcCam('GET', '/me/signature')).data.has === true, 'remover também vira pedido');
    rcList = (await rcAdm('GET', '/signature-requests')).data;
    const rcD = rcList.find(r => r.kind === 'remocao');
    ok((await rcAdm('POST', `/signature-requests/${rcD.id}/decide`, { approve: false, note: 'mantida' })).status === 200, 'administrador recusa o pedido');
    rcMy = (await rcCam('GET', '/me/signature')).data;
    ok(rcMy.has === true && !rcMy.pending && rcMy.last_decision?.status === 'recusada' && rcMy.last_decision.decision_note === 'mantida', 'recusado: a assinatura continua e a pessoa vê o motivo');
    ok((await rcCam('PUT', '/me/signature', { data: rcPng })).data.requested && (await rcCam('DELETE', '/me/signature/request')).data.pending === null, 'a pessoa cancela o próprio pedido');
    ok((await rcCam('GET', '/payroll/months')).status === 403 && (await rcCam('GET', `/payroll/months/${foM.id}`)).status === 403, 'ver os próprios comprovantes não libera a Folha');
    const rcMonth = (await rcCam('GET', `/me/receipts/folha/${foM.id}`)).data;
    ok(rcMonth.entries.length === 1 && rcMonth.entries[0].id === pgE.id && !('totals' in rcMonth) && !('obligation_id' in rcMonth.entries[0]), 'recibo: só o lançamento da própria pessoa');
    ok(!(await prFel('GET', '/me/receipts')).data.items.length && (await prFel('GET', `/me/receipts/folha/${foM.id}`)).status === 404, 'outra pessoa não vê o comprovante nem o recibo');
    pr = (await fo('POST', `/payroll/months/${foM.id}/paid`, { entries: [pgE.id], paid_date: '2026-10-06' })).data;
    pe = pr.entries.find(e => e.id === pgE.id);
    ok(pe.paid_at === '2026-10-06' && Math.abs(pe.paid_amount - pgDue) < 0.01 && (await pgItem()).status === 'paga', 'pagar o restante: pessoa paga e o pagamento dela baixado no Financeiro');
    ok((await fo('POST', `/payroll/months/${foM.id}/paid`, { entries: [pgE.id] })).status === 400, 'não paga duas vezes');
    ok((await fo('PUT', `/payroll/people/${foP1.id}`, { ...nfP, needs_invoice: true })).status === 200 && (await nfCam('GET', '/me/invoices')).data.some(i => i.entry_id === pgE.id), 'marcar "emite nota" agora: a folha já fechada e paga também pede a nota');
    await fo('PUT', `/payroll/people/${foP1.id}`, { ...nfP, needs_invoice: false });
    ok((await fo('POST', `/payroll/months/${foM.id}/reopen`)).status === 400, 'com pagamentos registrados na folha, ela não reabre');
    const others = pr.entries.filter(e => e.calc.total > 0 && e.id !== pgE.id);
    pr = (await fo('POST', `/payroll/months/${foM.id}/paid`, { entries: others.map(e => e.id), paid_date: '2026-10-06' })).data;
    ok(pr.entries.filter(e => e.calc.total > 0).every(e => e.paid_at), 'marcar todos pagos de uma vez');
    pr = (await fo('POST', `/payroll/months/${foM.id}/paid`, { entries: pr.entries.filter(e => e.calc.total > 0).map(e => e.id), paid: false })).data;
    ok(pr.entries.every(e => !e.paid_at && !e.paid_amount && !e.payments.length) && (await pgItem()).status === 'pendente', 'desfazer: volta a pagar, apaga os comprovantes e o Financeiro volta a pendente');
    // Comprovante de pagamento feito junto para várias pessoas não aparece para cada uma
    const rcAll = pr.entries.filter(e => e.calc.total > 0);
    const rcLot = (await fo('POST', `/payroll/months/${foM.id}/paid`, { entries: rcAll.map(e => e.id), paid_date: '2026-10-07', notes: 'Lote', files: [{ data: tinyPng(), name: 'lote.png' }] })).data;
    const rcLotFile = rcLot.entries.find(e => e.id === pgE.id).payments[0].files[0].id;
    const rcCam2 = await login('camila@charao.eng.br');
    const rcShared = (await rcCam2('GET', '/me/receipts')).data.items.find(i => i.month_id === foM.id);
    ok(rcShared.shared && !rcShared.files.length && rcShared.complete && (await rcCam2('GET', `/payroll-pay-files/${rcLotFile}`)).status === 403 && !(await rcCam2('GET', `/me/receipts/folha/${foM.id}`)).data.entries[0].payments[0].notes, 'pagamento em lote: aparece o valor, mas o arquivo e a observação do lote não');
    await fo('POST', `/payroll/months/${foM.id}/paid`, { entries: rcAll.map(e => e.id), paid: false });
    ok((await fo('POST', `/payroll/months/${foM.id}/reopen`)).data.status === 'aberta', 'sem pagamentos, a folha reabre');
    ok((await fo('POST', `/payroll/months/${foM.id}/paid`, { entries: [pgE.id] })).status === 400, 'folha aberta: não marca pagamento');
  }
  // Folha pré-lançada em Tarefas financeiras (valor estimado, corrigido no fechamento)
  const ffOb = (await fo('POST', '/finance/obligations', { title: 'Folha estagiários', category: 'Folha de pagamento', amount: 4000, variable: true, repeat_last: true, frequency: 'mensal', due_day: 5, start_month: '2026-11' })).data;
  const ffObD = (await fo('GET', `/finance/obligations/${ffOb.id || ffOb}`)).data;
  const ffNov = ffObD.items.find(i => i.ref_month === '2026-11');
  ok(ffObD.repeat_last === 1 && ffNov && ffNov.estimated === 1 && ffNov.amount_expected === 4000, 'folha pré-lançada nasce com valor estimado');
  ok((await fo('PUT', `/finance/items/${ffNov.id}/amount`, { use_previous: true })).status === 400, 'sem mês anterior, não copia valor');
  await fo('PUT', `/finance/items/${ffNov.id}/amount`, { amount_expected: 4200, estimated: true });
  const ffDec = (await fo('GET', `/finance/obligations/${ffObD.id}`)).data.items.find(i => i.ref_month === '2026-12');
  if (ffDec) {
    await fo('PUT', `/finance/items/${ffDec.id}/amount`, { amount_expected: 1, estimated: true });
    ok((await fo('PUT', `/finance/items/${ffDec.id}/amount`, { use_previous: true })).data.amount_expected === 4200, 'opção de usar o valor do mês anterior');
  }
  ok((await fo('POST', '/payroll/months', { ref: '2026-11' })).status === 400, 'nova folha exige escolher a folha pré-lançada');
  const ffM = (await fo('POST', '/payroll/months', { ref: '2026-11', finance_item_id: ffNov.id })).data;
  ok(ffM.finance_item?.id === ffNov.id && ffM.pay_date === ffNov.due_date && !(await fo('GET', '/payroll/months')).data.finance_candidates.some(c => c.id === ffNov.id), 'folha vinculada à parcela pré-lançada (que deixa de ser opção para outras folhas)');
  const ffClosed = (await fo('POST', `/payroll/months/${ffM.id}/close`)).data;
  const ffItem = (await fo('GET', `/finance/items/${ffNov.id}`)).data;
  const ffOther = (await fo('POST', '/payroll/months', { ref: '2027-02', finance_item_id: 'nenhuma' })).data;
  ok((await fo('POST', '/payroll/months', { ref: '2027-03', finance_item_id: ffNov.id })).status === 400 && (await fo('PUT', `/payroll/months/${ffOther.id}`, { finance_item_id: ffNov.id })).status === 400, 'duas folhas não podem usar a mesma folha pré-lançada');
  await fo('DELETE', `/payroll/months/${ffOther.id}`);
  ok(ffClosed.corrected && ffClosed.generated === 0 && ffClosed.entries.every(e => !e.obligation_id) && ffItem.amount_expected === ffClosed.totals.total && ffItem.estimated === 0, 'fechar corrige o valor da folha pré-lançada (sem pagamentos por pessoa)');
  {
    const due = ffClosed.entries.filter(e => e.calc.total > 0);
    let r = (await fo('POST', `/payroll/months/${ffM.id}/paid`, { entries: [due[0].id], paid_date: '2026-11-05' })).data;
    ok((await fo('GET', `/finance/items/${ffNov.id}`)).data.status !== 'paga', 'folha pré-lançada: com uma pessoa paga, a parcela segue pendente');
    r = (await fo('POST', `/payroll/months/${ffM.id}/paid`, { entries: due.slice(1).map(e => e.id), paid_date: '2026-11-05' })).data;
    ok((await fo('GET', `/finance/items/${ffNov.id}`)).data.status === 'paga', 'folha pré-lançada: todos pagos baixa a parcela no Financeiro');
    r = (await fo('POST', `/payroll/months/${ffM.id}/paid`, { entries: due.map(e => e.id), paid: false })).data;
    ok((await fo('GET', `/finance/items/${ffNov.id}`)).data.status === 'pendente' && r.entries.every(e => !e.paid_at), 'desfazer volta a parcela pré-lançada a pendente');
  }
  const ffRe = (await fo('POST', `/payroll/months/${ffM.id}/reopen`)).data;
  const ffItem2 = (await fo('GET', `/finance/items/${ffNov.id}`)).data;
  ok(ffRe.status === 'aberta' && ffItem2.amount_expected === 4200 && ffItem2.estimated === 1, 'reabrir volta a parcela ao valor estimado');
  ok((await fo('POST', '/payroll/months', { ref: '2027-01', finance_item_id: 'nenhuma' })).status === 201, 'sem folha pré-lançada: “Nenhuma” gera pagamentos por pessoa');
  // Reembolsos: a pessoa lança no Meu painel; a Folha puxa para o pagamento
  const rbCam = await login('camila@charao.eng.br');
  ok((await rbCam('POST', '/reimbursements', { expense_date: '2026-10-01', amount: '50', description: 'Táxi' })).status === 400, 'reembolso exige comprovante');
  ok((await rbCam('POST', '/reimbursements', { expense_date: '2099-01-01', amount: 50, description: 'Táxi', files: [{ data: tinyPng() }] })).status === 400, 'data da despesa não pode ser futura');
  const rb1 = (await rbCam('POST', '/reimbursements', { expense_date: '2026-10-10', amount: '120.50', description: 'Material de escritório', files: [{ data: tinyPng(), name: 'nota.png' }] })).data;
  const rb2 = (await rbCam('POST', '/reimbursements', { expense_date: '2026-10-11', amount: 30, description: 'Estacionamento', files: [{ data: tinyPng() }] })).data;
  ok(rb1.status === 'enviado' && rb1.situation === 'enviado' && rb1.files.length === 1 && (await rbCam('GET', '/reimbursements/me')).data.pending_total === 150.5, 'pessoa lança reembolsos com comprovante no Meu painel');
  ok((await rbCam('GET', `/reimbursement-files/${rb1.files[0].id}`)).status === 200 && (await prFel('GET', `/reimbursement-files/${rb1.files[0].id}`)).status === 404 && (await fo('GET', `/reimbursement-files/${rb1.files[0].id}`)).status === 200, 'comprovante: só a pessoa e quem cuida da folha');
  ok((await prFel('GET', '/reimbursements/pending')).status === 403 && (await fo('GET', '/reimbursements/pending')).data.some(r => r.id === rb1.id && r.in_payroll), 'Folha vê os reembolsos aguardando');
  const rbM = (await fo('GET', `/payroll/months/${ffM.id}`)).data;
  const rbPend = rbM.pending_reimbursements.find(r => r.id === rb1.id);
  const rbCamEntry = rbM.entries.find(e => e.person_id === foP1.id);
  const rbOther = rbM.entries.find(e => e.person_id === foP2.id);
  ok(rbPend && rbPend.entry_id === rbCamEntry.id, 'na montagem da folha aparecem os reembolsos das pessoas da folha');
  ok((await fo('POST', `/reimbursements/${rb1.id}/include`, { entry_id: rbOther.id })).status === 400, 'reembolso só entra no lançamento da própria pessoa');
  const rbM2 = (await fo('POST', `/reimbursements/${rb1.id}/include`, { entry_id: rbCamEntry.id })).data;
  const rbE2 = rbM2.entries.find(e => e.id === rbCamEntry.id);
  ok(rbE2.requests.length === 1 && rbE2.calc.reimb_requests === 120.5 && rbE2.calc.reimbursement === r2t(rbCamEntry.calc.reimbursement + 120.5) && rbE2.calc.total === r2t(rbCamEntry.calc.total + 120.5), 'reembolso puxado soma no pagamento da pessoa');
  ok((await rbCam('GET', '/reimbursements/me')).data.items.find(r => r.id === rb1.id).situation === 'incluido' && (await rbCam('POST', `/reimbursements/${rb1.id}/cancel`)).status === 400, 'pessoa vê “incluído na folha” e não cancela mais');
  ok((await fo('POST', `/reimbursements/${rb1.id}/release`)).data.entries.find(e => e.id === rbCamEntry.id).requests.length === 0, 'tirar da folha devolve o reembolso para aguardar');
  await fo('POST', `/reimbursements/${rb1.id}/include`, { entry_id: rbCamEntry.id });
  ok((await fo('POST', `/reimbursements/${rb2.id}/reject`, { note: '' })).status === 400, 'recusar exige o motivo');
  await fo('POST', `/reimbursements/${rb2.id}/reject`, { note: 'Sem nota fiscal válida' });
  const rbClosed = (await fo('POST', `/payroll/months/${ffM.id}/close`)).data;
  const rbMe = (await rbCam('GET', '/reimbursements/me')).data.items;
  ok(rbClosed.entries.find(e => e.id === rbCamEntry.id).requests.length === 1 && rbMe.find(r => r.id === rb1.id).situation === 'pago' && rbMe.find(r => r.id === rb2.id).decision_note === 'Sem nota fiscal válida', 'folha fechada: reembolso pago; recusado com o motivo para a pessoa');
  // Exclusão permanente de pessoa (administrador, sem tarefas)
  const duX = (await fo('POST', '/team', { name: 'Pessoa Teste Exclusão', job_title: 'Auxiliar', responsibilities: 'Cadastro feito por engano para testar a exclusão.', manager_id: 1 })).data;
  const duY = (await fo('POST', '/team', { name: 'Subordinado Teste', job_title: 'Auxiliar', responsibilities: 'Subordinado da pessoa que será excluída.', manager_id: duX.id })).data;
  ok((await prFel('GET', `/users/${duX.id}/deletion`)).status === 403 && (await prFel('DELETE', `/users/${duX.id}`)).status === 403, 'só o administrador exclui pessoas');
  const duInfo = (await fo('GET', `/users/${duX.id}/deletion`)).data;
  ok(duInfo.can_delete && duInfo.tasks === 0 && duInfo.subordinates === 1, 'pessoa sem tarefas pode ser excluída');
  const duMar = (await fo('GET', '/users/4/deletion')).data;
  ok(!duMar.can_delete && duMar.blockers.some(b => b.label === 'Tarefas') && (await fo('DELETE', '/users/4')).status === 400, 'pessoa com tarefas não é excluída (mostra o motivo)');
  ok((await fo('DELETE', '/users/1')).status === 400, 'administrador não exclui a si mesmo');
  ok((await fo('DELETE', `/users/${duX.id}`)).status === 200 && (await fo('GET', `/users/${duX.id}`)).status === 404, 'exclusão permanente');
  ok((await fo('GET', `/team/${duY.id}`)).data.manager_id === 1, 'subordinados passam para o gestor da pessoa excluída');
  ok((await fo('GET', '/audit')).data.some(a => a.action === 'Usuário excluído permanentemente'), 'exclusão registrada na auditoria');
  // Tarefa principal acompanha a maior data final das subtarefas
  const pdP = (await fo('POST', '/tasks', { project_id: 1, title: 'Tarefa mãe (prazos)', description: 'Teste de prazo da tarefa principal', assignee_id: 4, start_date: '2099-05-01', due_date: '2099-05-10' })).data.id;
  const pdS1 = (await fo('POST', '/tasks', { parent_id: pdP, project_id: 1, title: 'Sub 1', description: 'Subtarefa 1', assignee_id: 4, start_date: '2099-05-01', due_date: '2099-05-05' })).data.id;
  const pdS2 = (await fo('POST', '/tasks', { parent_id: pdP, project_id: 1, title: 'Sub 2', description: 'Subtarefa 2', assignee_id: 4, start_date: '2099-05-02', due_date: '2099-05-07' })).data.id;
  ok((await fo('GET', `/tasks/${pdP}`)).data.due_date === '2099-05-10', 'subtarefa nova com prazo menor não encolhe a tarefa principal');
  const pdReason = reasons[0].id;
  await fo('POST', `/tasks/${pdS1}/reschedule`, { due_date: '2099-05-20', reason_id: pdReason });
  let pdPv = (await fo('GET', `/tasks/${pdP}`)).data;
  ok(pdPv.due_date === '2099-05-20' && pdPv.can.due_from_subtasks && !pdPv.can.reschedule, 'subtarefa reagendada depois da principal: a principal estende para a maior data final');
  await fo('POST', `/tasks/${pdS1}/reschedule`, { due_date: '2099-05-06', reason_id: pdReason });
  pdPv = (await fo('GET', `/tasks/${pdP}`)).data;
  ok(pdPv.due_date === '2099-05-07' && pdPv.reschedule_count === 0 && pdPv.history.some(h => h.action === 'Datas ajustadas pelas subtarefas'), 'subtarefa antecipada: a principal antecipa para a maior data final (sem contar como reagendamento)');
  ok((await fo('PATCH', `/tasks/${pdP}`, { due_date: '2099-06-01', reschedule_reason_id: pdReason })).status === 400, 'prazo da principal não é alterado direto quando acompanha as subtarefas');
  await fo('PATCH', `/tasks/${pdS2}`, { start_date: '2099-04-25' });
  ok((await fo('GET', `/tasks/${pdP}`)).data.start_date === '2099-04-25', 'subtarefa começando antes: o início da principal acompanha a que começa mais cedo');
  await fo('PATCH', `/tasks/${pdS2}`, { start_date: '2099-05-03' });
  ok((await fo('GET', `/tasks/${pdP}`)).data.start_date === '2099-05-01', 'início adiado: a principal passa a começar com a subtarefa mais cedo');
  ok((await fo('PATCH', `/tasks/${pdP}`, { start_date: '2099-04-01' })).status === 400, 'início da principal não é alterado direto quando acompanha as subtarefas');
  const pdS3 = (await fo('POST', '/tasks', { parent_id: pdP, project_id: 1, title: 'Sub 3 sem datas', description: 'Subtarefa sem datas', assignee_id: 4 })).data.id;
  await fo('POST', `/tasks/${pdS3}/parent-dates`);
  const pdS3v = (await fo('GET', `/tasks/${pdS3}`)).data, pdPv3 = (await fo('GET', `/tasks/${pdP}`)).data;
  ok(pdS3v.start_date === pdPv3.start_date && pdS3v.due_date === pdPv3.due_date && pdPv3.due_date === '2099-05-07', 'subtarefa continua podendo puxar as datas da tarefa mãe (sem alterar a mãe)');
  // Mãe empurrada por dependência: as subtarefas em aberto andam junto
  const mvA = (await fo('POST', '/tasks', { project_id: 1, title: 'Predecessora (mover subtarefas)', description: 'Teste', assignee_id: 4, start_date: '2099-07-01', due_date: '2099-07-03' })).data.id;
  const mvP = (await fo('POST', '/tasks', { project_id: 1, title: 'Mãe sucessora', description: 'Teste', assignee_id: 4, start_date: '2099-07-06', due_date: '2099-07-10' })).data.id;
  const mvS = (await fo('POST', '/tasks', { parent_id: mvP, project_id: 1, title: 'Sub da mãe sucessora', description: 'Teste', assignee_id: 4, start_date: '2099-07-06', due_date: '2099-07-10' })).data.id;
  await fo('POST', '/dependencies', { pred: `t:${mvA}`, succ: `t:${mvP}` });
  await fo('POST', `/tasks/${mvA}/reschedule`, { due_date: '2099-07-15', reason_id: pdReason });
  const mvPv = (await fo('GET', `/tasks/${mvP}`)).data, mvSv = (await fo('GET', `/tasks/${mvS}`)).data;
  ok(mvPv.start_date > '2099-07-15' && mvSv.start_date === mvPv.start_date && mvSv.due_date === mvPv.due_date && mvSv.reschedule_count === 0, 'mãe empurrada por dependência leva as subtarefas junto (sem contar como reagendamento)');

  // ---------- Contratos: importar BMs das planilhas de recebimentos ----------
  const biFile = n => ({ name: n, data: fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', n)).toString('base64') });
  const biFiles = [biFile('recebimentos-exemplo.xlsx')];
  const biNo = await login('marcos@charao.eng.br');
  ok((await biNo('POST', '/contracts/import-bms/preview', { files: biFiles })).status === 403, 'sem liberação de Contratos não importa BMs');
  ok((await fo('POST', '/contracts/import-bms/preview', { files: [{ name: 'x.xlsx', data: Buffer.from('não é planilha').toString('base64') }] })).status === 400, 'arquivo que não é .xlsx é recusado');
  const biPv = (await fo('POST', '/contracts/import-bms/preview', { files: biFiles })).data;
  const biA1 = biPv.groups.find(g => g.obra === 'Reforma - Casa Exemplo A1'), biA2 = biPv.groups.find(g => g.obra === 'Projeto - Sala Exemplo A2'), biGer = biPv.groups.find(g => g.obra === 'Gerenciamento');
  ok(biPv.total_rows === 12 && biPv.groups.length === 4 && biPv.skipped.others === 2, `prévia: 4 obras e 2 outras entradas fora (${biPv.groups.length}/${biPv.skipped.others})`);
  ok(biA1.client === 'Cliente Exemplo Alfa' && biA1.bms === 3 && biA1.value_add === 40000 && biA1.open_add === 10000 && biA1.rt === 750.5, 'obra: valor do contrato com todas as parcelas, BM só dos meses recebidos (jan, fev, mar)');
  const biMar = biA1.months.find(m => m.month === '2025-03'), biFev = biA1.months.find(m => m.month === '2025-02');
  ok(biMar.total === 10750.5 && biMar.adjustments.some(a => a.description === 'RT - Fornecedor Exemplo Móveis' && a.amount === 750.5), 'RT do fornecedor entra como acréscimo no BM do mês');
  ok(biFev.measured === 10000 && biFev.total === 9800 && biFev.adjustments.some(a => a.description === 'Descontos no recebimento' && a.amount === -200), 'desconto do recebimento entra como desconto (total = valor recebido)');
  ok(biA2.months.length === 1 && biA2.months[0].measured === 5000 && biA2.months[0].count === 2 && biA2.value_add === 9000, 'linhas do mesmo mês somam num único BM');
  ok(biGer.match && biGer.match.code === 'CT-001', 'obra com o nome de um contrato existente já vem ligada a ele');
  const biCt1Before = (await fo('GET', `/contracts/${kCtId}`)).data;
  const biImp = (await fo('POST', '/contracts/import-bms', { files: biFiles, mapping: { [biA2.key]: 'skip' } })).data;
  ok(biImp.bms === 5 && biImp.contracts_created.length === 2 && biImp.value_added === 40000 + 6000 + 9841.05, `importação: 5 BMs, 2 contratos novos e valor somado (${JSON.stringify(biImp)})`);
  const biCts = (await fo('GET', '/contracts')).data;
  ok(!biCts.some(c => c.title === 'Projeto - Sala Exemplo A2'), 'obra marcada "não importar" fica de fora');
  const biCtA1 = biCts.find(c => c.title === 'Reforma - Casa Exemplo A1');
  let biA1v = (await fo('GET', `/contracts/${biCtA1.id}`)).data;
  ok(biA1v.client === 'Cliente Exemplo Alfa' && biA1v.status === 'vigente' && biA1v.items.length === 1 && biA1v.items[0].unit === 'R$' && biA1v.items[0].description === 'Execução de Obras' && biA1v.items[0].quantity === 40000,
    'contrato novo: item por natureza com o valor de todas as parcelas (recebidas + em aberto)');
  ok(biA1v.measurements.length === 3 && biA1v.measurements.every(m => m.status === 'recebida') && biA1v.summary.received === 30550.5 && biA1v.summary.value === 40000 && biA1v.summary.balance === 10000,
    'BMs só do recebido; parcela em aberto fica como saldo a medir');
  const biM = (await fo('GET', `/measurements/${biA1v.measurements.find(m => m.ref_month === '2025-03').id}`)).data;
  ok(biM.code === `${biA1v.bulletin_prefix}0003.25` && biM.totals.to_bill === 10750.5 && biM.paid_amount === 10750.5 && biM.nf_date === '2025-03-10' && biM.rows[0].acc_value === 30000 && biM.rows[0].bal_value === 10000, 'boletim completo: código, acumulado, saldo e valor recebido');
  ok(biCts.find(c => c.title === 'Orçamento - Estudo Exemplo B1').status === 'encerrado', 'contrato antigo, sem nada em aberto, nasce encerrado');
  const biCt1 = (await fo('GET', `/contracts/${kCtId}`)).data;
  ok(biCt1.measurements.length === biCt1Before.measurements.length + 1 && biCt1.items.some(i => i.additive && i.description.includes('importado')) && biCt1.summary.value === biCt1Before.summary.value + 9841.05,
    'contrato lançado à mão: BM do mês acrescentado e item importado entra como aditivo');
  const biAgain = (await fo('POST', '/contracts/import-bms', { files: biFiles, mapping: { [biA2.key]: 'skip' } })).data;
  ok(biAgain.bms === 0 && biAgain.value_added === 0 && biAgain.contracts_created.length === 0, 'reenviar não duplica (nem BM, nem valor do contrato)');
  ok((await fo('POST', '/contracts/import-bms/preview', { files: biFiles })).data.groups.filter(g => g.key !== biA2.key).every(g => !g.pending), 'prévia de reenvio: obras já importadas aparecem como concluídas');
  // Planilha mais nova: a parcela que estava em aberto foi recebida (com juros) → ganha o BM, sem somar de novo no contrato
  const biBx = (await fo('POST', '/contracts/import-bms', { files: [biFile('recebimentos-exemplo-baixa.xlsx')] })).data;
  biA1v = (await fo('GET', `/contracts/${biCtA1.id}`)).data;
  const biAbr = biA1v.measurements.find(m => m.ref_month === '2025-04');
  ok(biBx.bms === 1 && biBx.value_added === 0 && biAbr && biAbr.paid_amount === 10150 && biA1v.summary.value === 40000 && biA1v.summary.balance === 0, 'parcela recebida depois ganha o BM (com juros) e o saldo zera, sem mudar o valor do contrato');
  ok((await fo('GET', '/audit')).data.some(a => a.action === 'BMs importados das planilhas de recebimentos'), 'importação registrada na auditoria');

  // ---------- Contratos: empresa (Charão / LuS) e tipo ----------
  const ctTypes = (await fo('GET', '/settings/contract-types')).data;
  ok(Array.isArray(ctTypes) && ctTypes.length === 9 && ctTypes[0].name === 'Administração', 'tipos de contrato já vêm cadastrados');
  ok((await biNo('GET', '/settings/contract-types')).status === 403, 'tipos de contrato só para quem tem Contratos');
  const tyId = n => ctTypes.find(t => t.name === n).id;
  const biCtsCls = (await fo('GET', '/contracts')).data;
  const clsA1 = biCtsCls.find(c => c.title === 'Reforma - Casa Exemplo A1'), clsB1 = biCtsCls.find(c => c.title === 'Orçamento - Estudo Exemplo B1');
  ok(clsA1.company === 'charao' && clsA1.type_id === tyId('Reforma') && clsA1.type_name === 'Reforma', 'importação: tipo pelo início do nome (Reforma) e empresa Charão');
  ok(clsB1.company === 'lus' && clsB1.company_name.startsWith('Ludimila') && clsB1.type_id === tyId('Orçamento'), 'importação: recebimento na conta "(LUS)" → contrato da LuS');
  const clsBm = (await fo('GET', `/measurements/${(await fo('GET', `/contracts/${clsB1.id}`)).data.measurements[0].id}`)).data;
  ok(clsBm.contract.company_logo === '/assets/logo-lus-h.png' && clsBm.contract.company_name.startsWith('Ludimila'), 'boletim do contrato LuS sai com o logo e o nome da LuS');
  const ctLus = (await fo('POST', '/contracts', { client: 'Cliente Teste LuS', title: 'Projeto de interiores', bulletin_prefix: 'LUS', company: 'lus', type_id: tyId('Projeto'), items: [{ description: 'Projeto', unit: 'vb', unit_price: 1000, quantity: 1 }] })).data.id;
  let ctLusV = (await fo('GET', `/contracts/${ctLus}`)).data;
  ok(ctLusV.company === 'lus' && ctLusV.company_auto === 0 && ctLusV.type_name === 'Projeto', 'contrato cadastrado com empresa e tipo');
  ok((await fo('POST', '/contracts', { client: 'X', title: 'Y', bulletin_prefix: 'X', company: 'outra' })).status === 400, 'empresa inválida é recusada');
  ok((await fo('PUT', `/contracts/${ctLus}`, { type_id: '' })).data.type_id === null, 'contrato pode ficar sem tipo');
  // Painel filtrado por empresa e tipo
  const dCoLus = (await fo('GET', '/contracts/dashboard?empresa=lus')).data;
  ok(dCoLus.contracts.length >= 2 && dCoLus.contracts.every(c => c.company === 'lus') && dCoLus.filter.company === 'lus', 'painel filtrado: só contratos da LuS');
  const dCoAll = (await fo('GET', '/contracts/dashboard')).data;
  const omSum = (d, st) => Math.round(d.open_measurements.filter(m => m.status === st).reduce((s, m) => s + m.total, 0) * 100) / 100;
  ok(dCoAll.open_measurements.every(m => m.status === 'emitida' || m.status === 'faturada') && omSum(dCoAll, 'emitida') === dCoAll.totals.to_bill && omSum(dCoAll, 'faturada') === dCoAll.totals.to_receive, 'medições em aberto: emitidas somam o aguardando faturamento e faturadas somam o a receber');
  ok(dCoLus.open_measurements.every(m => m.company === 'lus'), 'medições em aberto seguem o filtro de empresa');
  ok(dCoAll.open_measurements.filter(m => m.status === 'rascunho').length === dCoAll.totals.drafts, 'medições em aberto incluem os rascunhos');
  ok(dCoAll.open_measurements.every((m, i, a) => !i || (a[i - 1].since || '9999') <= (m.since || '9999')), 'medições em aberto: as mais antigas primeiro');
  ok(dCoAll.totals.contracts > dCoLus.totals.contracts && dCoLus.companies.find(c => c.key === 'lus').contracts === dCoLus.contracts.length, 'totais seguem o filtro; contagem por empresa sempre completa');
  const dTySem = (await fo('GET', '/contracts/dashboard?tipo=sem')).data;
  ok(dTySem.contracts.every(c => !c.type_id) && dTySem.contracts.some(c => c.id === ctLus), 'filtro "Sem tipo" para revisar');
  const dTyRef = (await fo('GET', `/contracts/dashboard?tipo=${tyId('Reforma')}`)).data;
  ok(dTyRef.contracts.length && dTyRef.contracts.every(c => c.type_id === tyId('Reforma')), 'filtro por tipo');
  // Reenviar a planilha ajusta empresa/tipo do contrato importado (empresa automática), sem duplicar nada
  await fo('PUT', `/contracts/${clsA1.id}`, { company: 'lus' });
  ok((await fo('GET', `/contracts/${clsA1.id}`)).data.company_auto === 0, 'empresa escolhida à mão deixa de ser automática');
  const clsPv = (await fo('POST', '/contracts/import-bms/preview', { files: biFiles })).data;
  ok(clsPv.groups.find(g => g.obra === 'Reforma - Casa Exemplo A1').company === 'lus', 'reenvio respeita a empresa escolhida à mão');
  const clsApply = (await fo('POST', '/contracts/import-bms', { files: biFiles, mapping: { [biA2.key]: 'skip' }, classify: { [biA1.key]: { company: 'charao', type_id: tyId('Construção') } } })).data;
  const clsA1b = (await fo('GET', `/contracts/${clsA1.id}`)).data;
  ok(clsApply.bms === 0 && clsApply.reclassified >= 1 && clsA1b.company === 'charao' && clsA1b.type_name === 'Construção', 'na prévia dá para corrigir empresa e tipo dos contratos já importados');
  // Configurações: tipos de contrato
  const ctTypes2 = (await fo('PUT', '/settings/contract-types', { types: [...ctTypes.map(t => ({ id: t.id, name: t.name, active: true })), { name: 'Laudo técnico', active: true }] })).data;
  ok(ctTypes2.length === 10 && ctTypes2.at(-1).name === 'Laudo técnico', 'novo tipo de contrato em Configurações');
  ok((await fo('PUT', '/settings/contract-types', { types: ctTypes2.filter(t => t.name !== 'Orçamento').map(t => ({ id: t.id, name: t.name, active: true })) })).status === 400, 'tipo em uso não pode ser excluído');

  // ---------- Importar BMs: descartar um pagamento antes de importar ----------
  const dsPv = (await fo('POST', '/contracts/import-bms/preview', { files: biFiles })).data;
  const dsA2 = dsPv.groups.find(g => g.key === biA2.key);
  const dsOpen = dsA2.items.find(i => !i.received_date);
  ok(dsA2.items.length === 3 && dsA2.items.every(i => i.state === 'novo') && dsA2.value_add === 9000, 'prévia lista os pagamentos da obra, um a um');
  const dsPv2 = (await fo('POST', '/contracts/import-bms/preview', { files: biFiles, exclude: [dsOpen.key] })).data.groups.find(g => g.key === biA2.key);
  ok(dsPv2.value_add === 5000 && dsPv2.discarded === 1 && dsPv2.items.find(i => i.key === dsOpen.key).state === 'descartado', 'pagamento desmarcado sai do valor do contrato na prévia');
  const dsImp = (await fo('POST', '/contracts/import-bms', { files: biFiles, exclude: [dsOpen.key] })).data;
  const dsCt = (await fo('GET', '/contracts')).data.find(c => c.title === 'Projeto - Sala Exemplo A2');
  ok(dsImp.discarded === 1 && dsCt && dsCt.summary.value === 5000 && dsCt.summary.balance === 0, 'importado sem o pagamento descartado (contrato só com o que ficou)');
  const dsPv3 = (await fo('POST', '/contracts/import-bms/preview', { files: biFiles })).data.groups.find(g => g.key === biA2.key);
  ok(!dsPv3.pending && dsPv3.items.find(i => i.key === dsOpen.key).state === 'descartado' && dsPv3.items.find(i => i.key === dsOpen.key).saved_off, 'reenviar a planilha: o descartado continua fora');
  const dsPv4 = (await fo('POST', '/contracts/import-bms/preview', { files: biFiles, restore: [dsOpen.key] })).data.groups.find(g => g.key === biA2.key);
  ok(dsPv4.pending && dsPv4.value_add === 4000, 'pagamento descartado pode ser reativado na prévia');
  const dsRest = (await fo('POST', '/contracts/import-bms', { files: biFiles, restore: [dsOpen.key] })).data;
  ok(dsRest.restored === 1 && (await fo('GET', `/contracts/${dsCt.id}`)).data.summary.value === 9000, 'reativado: volta a somar no contrato');
  const dsDone = dsA2.items.find(i => i.received_date);
  ok((await fo('POST', '/contracts/import-bms', { files: biFiles, exclude: [dsDone.key] })).data.discarded === 0, 'pagamento já importado não é descartado');

  // ---------- Tarefas financeiras: planilha modelo e importação ----------
  const fiCookie = await cookieOf('ana@charao.eng.br');
  const fiTpl = await fetch(BASE + '/api/finance/import/template', { headers: { 'X-Requested-With': 'charao-app', cookie: fiCookie } });
  const fiBuf = Buffer.from(await fiTpl.arrayBuffer());
  const fiGrid = readXlsx(fiBuf);
  ok(fiTpl.status === 200 && fiTpl.headers.get('content-type').includes('spreadsheetml') && fiBuf.slice(0, 2).toString() === 'PK' && fiGrid[0][0] === 'Descrição *' && fiGrid[0][5] === 'Periodicidade *' && !fiGrid[0].includes('Favorecido') && fiGrid.length === 1,
    'planilha modelo: cabeçalho na aba Tarefas, sem linhas de exemplo');
  ok((await (await fetch(BASE + '/api/finance/import/template', { headers: { 'X-Requested-With': 'charao-app', cookie: await cookieOf('marcos@charao.eng.br') } })).status) === 403, 'planilha modelo só para quem tem Tarefas financeiras');
  await fo('POST', '/finance/obligations', { title: 'Aluguel teste importação', category: 'Aluguel e condomínio', amount: 2000, frequency: 'mensal', due_day: 5, start_month: '2099-01' });
  const fiAna = (await fo('GET', '/auth/me')).data.user;
  const fiHead = fiGrid[0];
  const fiFile = writeXlsx([{ name: 'Tarefas', header: true, rows: [fiHead,
    ['DAS teste importação', 'Impostos', '1.850,00', 'Sim', 'Sim', 'Mensal', 20, '01/2099', null, fiAna.name, 'Guia no portal'],
    ['Seguro anual teste', 'Seguros', 3600, 'Não', null, 'Anual', 15, 'mar/2099', '12/2101', null, null],
    ['Taxa única teste', null, 120.5, null, null, 'Única', 31, 72718, null, null, null],
    [null, 'Impostos', null, null, null, 'Quinzenal', 40, '13/2099', null, 'Pessoa Inexistente', null],
    ['Aluguel teste importação', 'Aluguel e condomínio', 2000, null, null, 'Mensal', 5, '01/2099', null, null, null],
    ['DAS teste importação', 'Impostos', 1850, null, null, 'Mensal', 20, '02/2099', null, null, null],
    ['Linha desmarcada teste', 'Outros', 10, null, null, 'Mensal', 1, '01/2099', null, null, null],
  ] }]).toString('base64');
  const fiPv = (await fo('POST', '/finance/import/preview', { file: { name: 'teste.xlsx', data: fiFile } })).data;
  const fiRow = n => fiPv.rows.find(r => r.line === n);
  ok(fiPv.totals.rows === 7 && fiPv.totals.ok === 4 && fiPv.totals.erro === 1 && fiPv.totals.existe === 1 && fiPv.totals.repetida === 1, `prévia: 4 prontas, 1 com erro, 1 já existe, 1 repetida (${JSON.stringify(fiPv.totals)})`);
  ok(fiRow(2).view.amount === 1850 && fiRow(2).view.variable && fiRow(2).view.repeat_last && fiRow(2).view.assignee_name === fiAna.name && fiRow(3).view.start_month === '2099-03' && fiRow(3).view.end_month === '2101-12' && fiRow(4).view.start_month === '2099-02' && fiRow(4).view.frequency === 'unica',
    'valores, Sim/Não, responsável e meses em vários formatos (MM/AAAA, mar/2099, data do Excel)');
  ok(fiRow(5).errors.length >= 4 && fiRow(5).errors.some(e => e.includes('Descrição')) && fiRow(5).errors.some(e => e.includes('Quinzenal')) && fiRow(5).errors.some(e => e.includes('Pessoa Inexistente')), 'linha com erro mostra o que corrigir');
  ok(fiRow(7).repeated_line === 2, 'repetida aponta a linha original');
  ok((await biNo('POST', '/finance/import/preview', { file: { name: 'teste.xlsx', data: fiFile } })).status === 403, 'sem liberação não importa');
  const fiImp = (await fo('POST', '/finance/import', { file: { name: 'teste.xlsx', data: fiFile }, skip: [8] })).data;
  const fiObs = (await fo('GET', '/finance/obligations')).data;
  ok(fiImp.imported === 3 && fiObs.some(o => o.title === 'DAS teste importação' && o.variable && o.repeat_last && o.due_day === 20) && fiObs.some(o => o.title === 'Seguro anual teste' && o.frequency === 'anual' && o.end_month === '2101-12')
    && !fiObs.some(o => o.title === 'Linha desmarcada teste') && fiObs.filter(o => o.title === 'Aluguel teste importação').length === 1, 'importa só as prontas e marcadas; a que já existia não duplica');
  ok((await fo('POST', '/finance/import', { file: { name: 'teste.xlsx', data: fiFile } })).data.imported === 1, 'reenviar: só a que ficou de fora entra (as importadas viram "já existe")');
  ok((await fo('POST', '/finance/import/preview', { file: { name: 'x.xlsx', data: writeXlsx([{ name: 'A', rows: [['outra coisa']] }]).toString('base64') } })).status === 400, 'planilha fora do modelo é recusada');
  {
    const reord = writeXlsx([{ name: 'Listas', rows: [['x']] }, { name: 'Tarefas', header: true, rows: [fiHead, ['Reordenada teste', 'Impostos', 100, null, null, 'Mensal', 5, '02/2099', null, null, null]] }]).toString('base64');
    const pv = await fo('POST', '/finance/import/preview', { file: { name: 'reord.xlsx', data: reord } });
    ok(pv.status === 200 && pv.data.rows.length === 1 && pv.data.rows[0].status === 'ok', 'cabeçalho achado mesmo com a aba "Tarefas" fora da primeira posição');
    const wrong = await fo('POST', '/finance/import/preview', { file: { name: 'p.xlsx', data: writeXlsx([{ name: 'Planejamento', rows: [['ID', 'Título *']] }]).toString('base64') } });
    ok(wrong.status === 400 && /planejamento de projeto/.test(wrong.data.error), 'planilha de planejamento de projeto: aviso de modelo trocado');
  }
  {
    // Desfazer a última importação
    const reord = writeXlsx([{ name: 'Tarefas', header: true, rows: [fiHead, ['Desfazer teste importação', 'Impostos', 100, null, null, 'Mensal', 5, '02/2099', null, null, null]] }]).toString('base64');
    const imp = (await fo('POST', '/finance/import', { file: { name: 'desfazer.xlsx', data: reord } })).data;
    const last = (await fo('GET', '/finance/import/last')).data.last;
    ok(imp.imported === 1 && last.file === 'desfazer.xlsx' && last.items.length === 1 && last.items[0].title === 'Desfazer teste importação', 'última importação: arquivo e tarefas do lote');
    ok((await biNo('GET', '/finance/import/last')).status === 403, 'sem liberação não vê a última importação');
    ok((await fo('POST', `/finance/import/${last.id - 1}/undo`, {})).status === 404, 'só a última importação pode ser desfeita');
    const undo = (await fo('POST', `/finance/import/${last.id}/undo`, {})).data;
    ok(undo.removed === 1 && (await fo('GET', `/finance/obligations/${imp.ids[0]}`)).status === 404, 'desfazer exclui as tarefas importadas no lote');
    const prev = (await fo('GET', '/finance/import/last')).data.last;
    ok(prev && prev.id !== last.id && prev.items.some(o => o.title === 'Linha desmarcada teste'), 'depois de desfazer, a "última" passa a ser a importação anterior');
  }
  {
    // Pagamentos (aba "Pagamentos", grade do ano): tarefa cadastrada e tarefa nova do mesmo arquivo
    const cur = new Date().toISOString().slice(0, 7), y = Number(cur.slice(0, 4)), mi = Number(cur.slice(5, 7)) - 1;
    const tpl = readXlsxSheets(fiBuf);
    ok(tpl.map(x => x.name).join(',') === 'Tarefas,Pagamentos,Previsto,Instruções,Listas' && tpl[1].rows[0][0] === 'Tarefa *' && tpl[1].rows.length > 1, 'modelo: aba Pagamentos com as tarefas cadastradas');
    const base = (await fo('POST', '/finance/obligations', { title: 'Pagamento importado teste', category: 'Impostos', amount: 300, frequency: 'mensal', due_day: 1, start_month: `${y}-01` })).data.id;
    const months = Array(12).fill(null); months[0] = 310; months[mi] = 320;
    const fut = Array(12).fill(null); if (mi < 11) fut[mi + 1] = 50; else fut[0] = 'abc';
    const file = writeXlsx([
      { name: 'Tarefas', header: true, rows: [fiHead, ['Nova com pagamento teste', 'Seguros', 80, null, null, 'Mensal', 1, `01/${y}`, null, null, null]] },
      { name: 'Pagamentos', header: true, rows: [['Tarefa *', 'Tipo da despesa', 'Ano *', 'JAN', 'FEV', 'MAR', 'ABR', 'MAI', 'JUN', 'JUL', 'AGO', 'SET', 'OUT', 'NOV', 'DEZ'],
        ['Pagamento importado teste', null, y, ...months], ['Nova com pagamento teste', null, y, 81, ...Array(11).fill(null)],
        ['Pagamento importado teste', null, y, ...fut], ['Tarefa que não existe', null, y, 10, ...Array(11).fill(null)]] },
    ]).toString('base64');
    const pv = (await fo('POST', '/finance/import/preview', { file: { name: 'pag.xlsx', data: file } })).data;
    const pr = l => pv.pays.find(r => r.line === l);
    ok(pv.totals.pay_ok === 2 && pv.totals.pay_erro === 2 && pr(2).months.length === (mi ? 2 : 1) && pr(3).target.line === 2 && /não encontrada/.test(pr(5).errors[0]) && pr(4).status === 'erro',
      'prévia dos pagamentos: tarefa cadastrada, tarefa nova, mês futuro/valor inválido e tarefa inexistente');
    const imp = (await fo('POST', '/finance/import', { file: { name: 'pag.xlsx', data: file } })).data;
    const yr = (await fo('GET', `/finance/year?ano=${y}`)).data;
    const yOld = (await fo('GET', '/finance/year?ano=2019')).data;
    ok(yr.years.includes(String(y)) && yr.years.includes(String(new Date().getFullYear() + 1)) && yOld.year === '2019' && yOld.years[0] === '2019' && !yr.years.includes('2019'), 'planejamento anual: lista os anos para navegar');
    const row = t => yr.groups.flatMap(g => g.rows).find(r => r.title === t);
    ok(imp.imported === 1 && imp.paid === (mi ? 3 : 2) && row('Pagamento importado teste').cells[0].status === 'pago' && row('Pagamento importado teste').cells[0].real === 310
      && row('Pagamento importado teste').cells[mi].real === 320 && row('Nova com pagamento teste').cells[0].real === 81, 'pagamentos lançados nas parcelas (real na grade)');
    const again = (await fo('POST', '/finance/import/preview', { file: { name: 'pag.xlsx', data: file } })).data;
    ok(again.pays.find(r => r.line === 2).status === 'pago', 'reenviar: meses já pagos são ignorados');
    const last = (await fo('GET', '/finance/import/last')).data.last;
    const undo = (await fo('POST', `/finance/import/${last.id}/undo`, {})).data;
    const yr2 = (await fo('GET', `/finance/year?ano=${y}`)).data;
    const row2 = t => yr2.groups.flatMap(g => g.rows).find(r => r.title === t);
    ok(undo.removed === 1 && undo.unpaid === (mi ? 2 : 1) && row2('Pagamento importado teste').cells[0].status !== 'pago' && !row2('Nova com pagamento teste'), 'desfazer: pagamentos voltam a pendente e a tarefa nova sai');
    await fo('PUT', `/finance/obligations/${base}`, { title: 'Pagamento importado teste', category: 'Impostos', amount: 300, frequency: 'mensal', due_day: 1, start_month: `${y}-01`, active: false });
  }
  {
    // Real = 0: a previsão não ocorreu no mês (resolvido, não conta como atrasada)
    const y = new Date().toISOString().slice(0, 4);
    const zid = (await fo('POST', '/finance/obligations', { title: 'Zero não ocorreu teste', category: 'Outros', amount: 150, frequency: 'mensal', due_day: 1, start_month: `${y}-01` })).data.id;
    const before = (await fo('GET', `/finance/year?ano=${y}`)).data;
    const zr = d => d.groups.flatMap(g => g.rows).find(r => r.title === 'Zero não ocorreu teste');
    const jan = zr(before).cells[0];
    const paid0 = await fo('POST', `/finance/items/${jan.item_id || (await fo('POST', `/finance/obligations/${zid}/months/${y}-01`)).data.id}/pay`, { paid_date: `${y}-01-01`, paid_amount: 0 });
    const after = (await fo('GET', `/finance/year?ano=${y}`)).data;
    ok(paid0.status === 200 && zr(after).cells[0].status === 'nao_ocorreu' && zr(after).cells[0].real === 0 && after.totals.late === before.totals.late - (jan.status === 'atrasada' ? 1 : 0),
      'real 0 = não ocorreu no mês (não fica atrasada)');
    const zfile = writeXlsx([{ name: 'Pagamentos', header: true, rows: [['Tarefa *', 'Tipo da despesa', 'Ano *', 'JAN', 'FEV'], ['Zero não ocorreu teste', null, Number(y), null, 0]] }]).toString('base64');
    const zpv = (await fo('POST', '/finance/import/preview', { file: { name: 'z.xlsx', data: zfile } })).data;
    ok(new Date().getMonth() === 0 || (zpv.pays[0].status === 'ok' && zpv.pays[0].months[0].amount === 0), 'importação: 0 é aceito (não ocorreu)');
    await fo('PUT', `/finance/obligations/${zid}`, { title: 'Zero não ocorreu teste', category: 'Outros', amount: 150, frequency: 'mensal', due_day: 1, start_month: `${y}-01`, active: false });
  }
  {
    // Término antecipado depois de geradas as parcelas: as pendentes depois do término somem (mesmo meses passados)
    const y = new Date().toISOString().slice(0, 4), cm = new Date().toISOString().slice(0, 7);
    const body = { title: 'Termino antecipado teste', category: 'Outros', amount: 90, variable: true, repeat_last: true, frequency: 'mensal', due_day: 1, start_month: `${y}-01` };
    const tid = (await fo('POST', '/finance/obligations', body)).data.id;
    const cells = d => d.groups.flatMap(g => g.rows).find(r => r.title === body.title)?.cells || [];
    const before = cells((await fo('GET', `/finance/year?ano=${y}`)).data).filter(c => c && c.item_id).length;
    await fo('PUT', `/finance/obligations/${tid}`, { ...body, end_month: `${y}-01` });
    const after = cells((await fo('GET', `/finance/year?ano=${y}`)).data);
    ok(before > 1 && after.filter(Boolean).length === 1 && after[0] && cm >= `${y}-01`, 'término antecipado: parcelas pendentes depois do término saem (com "valor do mês anterior")');
    await fo('PUT', `/finance/obligations/${tid}`, { ...body, end_month: `${y}-01`, active: false });
  }
  {
    // Excluir tarefa financeira: só sem pagamento registrado
    const y = new Date().toISOString().slice(0, 4);
    const del = (await fo('POST', '/finance/obligations', { title: 'Excluir teste', category: 'Outros', amount: 10, frequency: 'mensal', due_day: 1, start_month: `${y}-01` })).data.id;
    const keep = (await fo('POST', '/finance/obligations', { title: 'Nao excluir teste', category: 'Outros', amount: 10, frequency: 'mensal', due_day: 1, start_month: `${y}-01` })).data.id;
    const kit = (await fo('POST', `/finance/obligations/${keep}/months/${y}-01`)).data.id;
    await fo('POST', `/finance/items/${kit}/pay`, { paid_date: `${y}-01-01`, paid_amount: 10 });
    ok((await fo('GET', `/finance/obligations/${del}`)).data.deletable === true && (await fo('GET', `/finance/obligations/${keep}`)).data.deletable === false, 'exclusão liberada só para tarefa sem pagamento');
    ok((await fo('DELETE', `/finance/obligations/${keep}`)).status === 400, 'tarefa com pagamento não pode ser excluída');
    ok((await biNo('DELETE', `/finance/obligations/${del}`)).status === 403, 'sem liberação não exclui');
    ok((await fo('DELETE', `/finance/obligations/${del}`)).status === 200 && (await fo('GET', `/finance/obligations/${del}`)).status === 404, 'tarefa sem pagamento é excluída (com parcelas)');
    await fo('PUT', `/finance/obligations/${keep}`, { title: 'Nao excluir teste', category: 'Outros', amount: 10, frequency: 'mensal', due_day: 1, start_month: `${y}-01`, active: false });
  }
  {
    // Mais Controle como fonte do realizado: histórico, contas, centro de custo, previsto pelo ano anterior, correção e alocação
    const y = mcY, yp = mcP;
    const mk = (title, cat) => fo('POST', '/finance/obligations', { title, category: cat, amount: 1, frequency: 'mensal', due_day: 10, start_month: `${y}-01` }).then(r => r.data.id);
    const cont = await mk('Contabilidade MC teste', 'Serviços e assinaturas'), outra = await mk('Outra categoria MC teste', 'Outros'), man = await mk('Manual MC teste', 'Outros');
    const st = (await fo('GET', '/finance/maiscontrole')).data;
    ok(st.configured === true && st.plan === 'semanal' && !st.next_allowed, 'Mais Controle: configurado pelas variáveis do servidor');
    ok((await biNo('GET', '/finance/maiscontrole')).status === 403, 'Mais Controle: sem liberação não acessa');
    const f1 = await fo('POST', '/finance/maiscontrole/fetch', {});
    ok(f1.status === 200 && f1.data.rows === 13 && mcHits === 1, 'busca na API: lê o CSV no formato da API (data_vencimento, valor_pago, id_lancamento; BOM, ; e aspas) com a credencial do servidor');
    ok((await fo('POST', '/finance/maiscontrole/reprocess', {})).status === 404 && !(await fo('GET', '/finance/maiscontrole')).data.pending, 'resposta da API lida: nada pendente para reprocessar');
    const f2 = await fo('POST', '/finance/maiscontrole/fetch', {});
    ok(f2.status === 400 && /próxima busca/.test(f2.data.error) && mcHits === 1, 'plano semanal: segunda busca na mesma semana é bloqueada sem consultar a API');
    {
      // Busca automática só na segunda, 8h (SP), e nunca antes de a cota liberar: busca manual não a empurra para outro dia
      const stA = (await fo('GET', '/finance/maiscontrole')).data;
      const na = new Date(stA.next_auto), sp = new Date(na.getTime() - 3 * 3600e3);
      ok(sp.getUTCDay() === 1 && sp.getUTCHours() >= 8 && na.getTime() >= Date.parse(stA.next_allowed), `busca automática: próxima numa segunda a partir das 8h, depois da cota liberar (${stA.next_auto})`);
      const todayIso = new Date().toISOString().slice(0, 10);
      ok(/^\d{4}-\d{2}-\d{2}$/.test(stA.snapshot.ultimo_pagamento || '') && stA.snapshot.ultimo_pagamento <= todayIso,
        `dados até: a maior data de pagamento que veio do Mais Controle (${stA.snapshot.ultimo_pagamento})`);
      ok(Date.parse(stA.next_auto) - Date.now() > 6 * 86400e3 && Date.parse(stA.next_auto) - Date.now() <= 14 * 86400e3, 'busca automática: a cota presa pula para a segunda seguinte (regulariza)');
    }
    let pv = (await fo('GET', '/finance/maiscontrole/preview')).data;
    const acc0 = l => pv.accounts.find(a => a.label === l);
    ok(pv.accounts.length === 3 && acc0('Conta Teste PJ')?.kind === 'empresa' && !acc0('Conta Teste PJ').manual_kind && acc0('Conta Cliente Teste')?.kind === 'cliente' && !acc0('Cartão Teste')?.kind && pv.totals.other_account === 1,
      'contas bancárias: tipo vem do Quem Paga do Mais Controle; conta sem Quem Paga fica não classificada');
    await fo('PUT', '/finance/maiscontrole/account', { key: 'Conta Teste PJ', label: 'Conta Teste PJ', active: true });
    await fo('PUT', '/finance/maiscontrole/account', { key: 'Conta Cliente Teste', label: 'Conta Cliente Teste', kind: 'empresa' });
    pv = (await fo('GET', '/finance/maiscontrole/preview')).data;
    ok(acc0('Conta Cliente Teste')?.kind === 'empresa' && acc0('Conta Cliente Teste').manual_kind === 'empresa' && acc0('Conta Cliente Teste').auto_kind === 'cliente', 'tipo manual vale sobre o do Mais Controle');
    await fo('PUT', '/finance/maiscontrole/account', { key: 'Conta Cliente Teste', label: 'Conta Cliente Teste', kind: '' });
    pv = (await fo('GET', '/finance/maiscontrole/preview')).data;
    ok(pv.accounts.find(a => a.label === 'Conta Teste PJ')?.kind === 'empresa' && pv.accounts.find(a => a.label === 'Conta Cliente Teste')?.kind === 'cliente', 'contas bancárias: todas do Mais Controle, tipo Empresa ou Cliente');
    ok(pv.clients.length === 1 && pv.clients[0].client === 'Conta Cliente Teste' && pv.clients[0].cost_center === 'Obra Teste 1' && pv.clients[0].amount === 1000, 'conta de cliente: gasto do cliente por obra (fora dos Projetos e do realizado)');
    const ver = pv.issues.find(i => i.kind === 'conta_cliente');
    ok(ver && ver.amount === 200 && !ver.marked_at, 'verificador: conta de cliente pagando despesa do centro de custo Empresa');
    const rawV = (await fo('GET', `/finance/maiscontrole/raw?key=${encodeURIComponent(ver.key)}`)).data;
    ok(rawV.fetch?.fetched_at && rawV.stored.account === 'Conta Cliente Teste' && rawV.stored.account_kind === 'cliente' && rawV.stored.amount === 200,
      'dado bruto: como o sistema leu o lançamento e de qual busca');
    ok(Array.isArray(rawV.raw) && rawV.raw.some(c => c.col === 'conta_bancaria' && c.value === 'Conta Cliente Teste') && rawV.raw.some(c => c.col === 'id_lancamento'), 'dado bruto: a linha original da API com todas as colunas');
    ok((await biNo('GET', `/finance/maiscontrole/raw?key=${encodeURIComponent(ver.key)}`)).status === 403, 'dado bruto exige a liberação do Financeiro');
    ok((await fo('GET', '/finance/week')).data.alerts.client_issues === 1, 'verificador: aparece no alerta das contas da semana');
    const adjI = (await fo('GET', '/finance/maiscontrole/adjust-info')).data;
    ok(adjI.project?.code === 'INT-001' && adjI.assignees.length > 0 && adjI.stage === 'Mais Controle', 'ajuste no Mais Controle: projeto interno INT-001 e quem pode ajustar');
    const due3 = new Date(Date.now() + 3 * 86400e3).toISOString().slice(0, 10);
    ok((await fo('POST', '/finance/maiscontrole/issue', { key: ver.key, action: 'ajustar', task: { assignee_id: adjI.assignees[0].id } })).status === 400, 'tarefa de ajuste exige o prazo');
    await fo('POST', '/finance/maiscontrole/issue', { key: ver.key, action: 'ajustar', task: { assignee_id: adjI.assignees[0].id, due_date: due3, notes: 'trocar a conta' } });
    pv = (await fo('GET', '/finance/maiscontrole/preview')).data;
    const vt = pv.issues.find(i => i.key === ver.key)?.task;
    const vtask = vt ? (await fo('GET', `/tasks/${vt.id}`)).data : null;
    ok(vt && /^INT-001-/.test(vt.code) && vt.due_date === due3 && vt.assignee === adjI.assignees[0].name && vtask?.stage_name === 'Mais Controle' && /trocar a conta/.test(vtask?.description || ''),
      'verificador: "ajustar no Mais Controle" cria tarefa no INT-001 (classificação Mais Controle) com responsável e prazo');
    ok(pv.issues.find(i => i.key === ver.key)?.marked_at && (await fo('GET', '/finance/week')).data.alerts.client_issues === 0, 'verificador: decisão "ajustar no Mais Controle" registrada');
    await fo('POST', '/finance/maiscontrole/issue', { key: ver.key, action: 'reabrir' });
    const cartao = pv.accounts.find(a => a.label === 'Cartão Teste');
    ok(pv.totals.other_account === 1 && cartao && !cartao.active && cartao.total === 70 && cartao.categories[0].label === 'Materiais de Copa', 'conta não cadastrada: alerta com o custo e a categoria');
    ok(pv.totals.projects === 1 && pv.projects[0].cost_center === 'Obra Teste 1', 'outro centro de custo: vai para Custos destinados a Projetos');
    ok(pv.issues.length === 3 && pv.issues.some(i => i.kind === 'cliente' && i.amount === 555) && pv.issues.some(i => i.kind === 'conta' && i.account === 'Cartão Teste'), 'ajustar no Mais Controle: pago pelo cliente e conta não cadastrada no centro de custo Empresa');
    ok(pv.categories.length === 1 && pv.categories[0].label === 'Tarifa MC teste' && pv.totals.unpaid === 1, 'a tarefa é a categoria (mesmo nome); categoria sem tarefa vira alerta; linha sem pagamento fora');
    ok(pv.first_year === Number(yp) && pv.changes.filter(c => c.kind === 'novo' && c.title === 'Contabilidade MC teste').length === 3 && pv.changes.some(c => c.kind === 'novo' && c.title === 'Manual MC teste'), 'prévia: meses novos do histórico (ano anterior e atual)');
    const rv = pv.reviews.find(r => r.category === 'Outra categoria MC teste');
    ok(rv && rv.usual === 'Contabilidade MC teste' && rv.state === 'conferir', 'conferência: despesa do mês em categoria diferente da habitual do fornecedor');
    ok(pv.reviews.some(r => r.supplier === 'Fornecedor Novo Teste' && r.state === 'nova') && (mcM <= '02' || !pv.reviews.some(r => r.supplier === 'Fornecedor Manual')), 'conferência: despesa nova (primeira vez do fornecedor) no período da atualização');
    // Pagamento lançado à mão (diferente do Mais Controle) não é mexido
    const mi = (await fo('POST', `/finance/obligations/${man}/months/${y}-01`)).data.id;
    await fo('POST', `/finance/items/${mi}/pay`, { paid_date: `${y}-01-12`, paid_amount: 999 });
    // "Vai ter": só confirma (sem valor nem comprovante) e a despesa fica aberta até puxar a base do Mais Controle
    const vtId = (await fo('POST', `/finance/obligations/${cont}/months/${y}-01`)).data.id;
    const vtIt = (await fo('POST', `/finance/items/${vtId}/confirm`, {})).data;
    ok(vtIt.check === 'vai_ter' && vtIt.status === 'pendente' && !vtIt.paid_date && !vtIt.files?.length, '"vai ter" sem valor nem comprovante: a despesa fica aberta');
    const sy = (await fo('POST', '/finance/maiscontrole/sync', {})).data;
    const vtPaid = (await fo('GET', `/finance/items/${vtId}`)).data;
    ok(vtPaid.status === 'paga' && vtPaid.check === 'pago' && vtPaid.paid_amount === 300 && !vtPaid.files?.length, 'ao puxar a base, o Mais Controle dá a baixa na despesa com o valor real');
    const grid = async yr => (await fo('GET', `/finance/year?ano=${yr}`)).data;
    const row = (d, id) => d.groups.flatMap(g => g.rows).find(r => r.id === id);
    const gp = await grid(yp), gy = await grid(y);
    ok(sy.pagos >= 4 && sy.manual === 1 && row(gp, cont)?.cells[0].status === 'pago' && row(gp, cont).cells[0].real === 280 && row(gp, cont).cells[1].real === 290 /* 285 + 5 de juros */, 'sincronizar: histórico do ano anterior entra na tarefa (desde o primeiro pagamento)');
    ok(row(gp, cont).cells[0].planned === 280 && row(gy, cont).cells[0].planned === 280 && row(gy, cont).cells[1].planned === 290 && row(gy, cont).cells[0].real === 300, 'previsto: 1º ano = o próprio realizado; ano seguinte = realizado do ano anterior');
    ok(['sem_previsto', 'nao_ocorreu'].includes(row(gy, cont).cells[2]?.status) || mcM <= '03', 'mês sem realizado no ano anterior: previsto 0 (nada esperado)');
    // Categoria que só aparece no ano atual: previsto = o próprio realizado; meses futuros = média do que já foi pago no ano
    const outraRow = row(gy, outra), mIdx = Number(mcM) - 1;
    ok(outraRow.cells[mIdx]?.planned === 160 && (mIdx === 11 || outraRow.cells[11]?.planned === 160), 'primeiro ano da categoria: previsto = o próprio realizado; meses futuros = média do ano');
    ok(row(gy, man).cells[0].real === 999, 'pago à mão diferente do Mais Controle: mantido');
    const hist = (await fo('GET', `/finance/obligations/${cont}`)).data.items.find(i => i.ref_month === `${yp}-01`);
    ok(hist && !hist.task_id, 'meses do histórico não geram tarefas "a fazer"');
    ok(gy.projects.some(p => p.cost_center === 'Obra Teste 1' && p.months[0] === 900), 'grade: Custos destinados a Projetos por centro de custo');
    ok(gy.groups.some(g => g.category === 'Gerais e Administrativas' && g.rows.some(r => r.title === 'Contabilidade MC teste')), 'grade: agrupada pelo Plano de Contas do Mais Controle (o mais frequente da categoria)');
    const cpj = (await fo('GET', `/finance/maiscontrole/cost-payments?tipo=projeto&cc=${encodeURIComponent('Obra Teste 1')}&mes=${y}-01`)).data;
    ok(cpj.length === 1 && cpj[0].amount === 900 && cpj[0].supplier === 'Fornecedor Obra', 'Projetos: clicar no mês lista os lançamentos do centro de custo');
    const ccl = (await fo('GET', `/finance/maiscontrole/cost-payments?tipo=cliente&cc=${encodeURIComponent('Obra Teste 1')}&conta=${gy.clients?.[0]?.accounts?.[0]?.key}&mes=${y}-01`)).data;
    const cob = (await fo('GET', `/finance/maiscontrole/cost-payments?tipo=cliente&cc=${encodeURIComponent('Obra Teste 1')}&mes=${y}-01`)).data;
    ok(ccl.length === 1 && ccl[0].amount === 1000 && cob.length === 1 && cob[0].account === 'Conta Cliente Teste', 'Clientes: clicar no mês lista os lançamentos da obra (todas as contas) ou da conta na obra');
    ok((await biNo('GET', `/finance/maiscontrole/cost-payments?tipo=projeto&cc=x&mes=${y}-01`)).status === 403, 'lançamentos por obra: sem liberação não acessa');
    const crP = cpj[0];
    ok(crP.key && crP.request === null, 'lista de lançamentos traz a chave para solicitar alteração');
    ok((await fo('POST', '/finance/maiscontrole/change-request', { key: crP.key, what: 'centro_custo', details: 'Obra Teste 2' })).status === 400, 'solicitar alteração exige responsável e prazo');
    const crR = await fo('POST', '/finance/maiscontrole/change-request', { key: crP.key, what: 'centro_custo', details: 'Mudar para a Obra Teste 2', task: { assignee_id: adjI.assignees[0].id, due_date: due3 } });
    const crL = (await fo('GET', `/finance/maiscontrole/cost-payments?tipo=projeto&cc=${encodeURIComponent('Obra Teste 1')}&mes=${y}-01`)).data[0];
    const crT = crR.data.task ? (await fo('GET', `/tasks/${crR.data.task.id}`)).data : null;
    ok(crR.status === 200 && /^INT-001-/.test(crR.data.task.code) && crT?.stage_name === 'Mais Controle' && /Mudar para a Obra Teste 2/.test(crT.description) && crL.request?.task?.id === crR.data.task.id && crL.request.what === 'Centro de custo / obra',
      'solicitar alteração do lançamento: tarefa no INT-001 (Mais Controle) e a solicitação aparece na lista');
    ok(gy.clients?.length === 1 && gy.clients[0].cost_center === 'Obra Teste 1' && gy.clients[0].accounts[0].client === 'Conta Cliente Teste' && gy.clients[0].months[0] === 1000 && gy.clients[0].total === 1000, 'grade: gastos dos clientes agrupados por obra e depois por conta');
    pv = (await fo('GET', '/finance/maiscontrole/preview')).data;
    ok(pv.totals.novo === 0 && pv.totals.alterado === 0 && pv.totals.removido === 0, 'sincronizar de novo não muda nada (idempotente)');
    // Conferência: stand by (fora do realizado até vir corrigido), corrigir a categoria no sistema, reabrir e "Está OK"
    // Regra por categoria: enviar todos os pagamentos para outra tarefa / ajustar no Mais Controle
    pv = (await fo('GET', '/finance/maiscontrole/preview')).data;
    const tar0 = pv.categories.find(c => c.label === 'Tarifa MC teste');
    if (tar0) {
      await fo('POST', '/finance/maiscontrole/category-rule', { label: 'Tarifa MC teste', action: 'mapear', obligation_id: man });
      pv = (await fo('GET', '/finance/maiscontrole/preview')).data;
      ok(!pv.categories.some(c => c.label === 'Tarifa MC teste') && pv.category_rules.some(r => r.action === 'mapear' && r.target === 'Manual MC teste'), 'enviar categoria para outra tarefa: sai dos alertas e soma na tarefa escolhida');
      await fo('POST', '/finance/maiscontrole/category-rule', { label: 'Tarifa MC teste', action: 'ajustar' });
      pv = (await fo('GET', '/finance/maiscontrole/preview')).data;
      ok(pv.category_rules.find(r => r.label === 'Tarifa MC teste')?.pending?.count === 1 && pv.totals.adjust === 1, 'ajustar no Mais Controle: categoria fora do realizado e em alerta');
      await fo('POST', '/finance/maiscontrole/category-rule', { label: 'Tarifa MC teste', action: 'remover' });
      ok((await fo('GET', '/finance/maiscontrole/preview')).data.categories.some(c => c.label === 'Tarifa MC teste'), 'desfazer regra: volta a ser categoria sem tarefa');
    } else ok(false, 'regra por categoria: categoria de teste não encontrada');
    const mi2 = Number(mcM) - 1, realAt = async id => row(await grid(y), id)?.cells[mi2]?.real ?? null;
    const contBefore = await realAt(cont), outraBefore = await realAt(outra);
    await fo('POST', '/finance/maiscontrole/review', { key: rv.key, decision: 'standby', usual: rv.usual });
    pv = (await fo('GET', '/finance/maiscontrole/preview')).data;
    ok(pv.reviews.find(r => r.key === rv.key)?.state === 'standby' && pv.totals.standby === 1 && (await realAt(outra) || 0) === r2t(outraBefore - 120), 'stand by: sai do realizado e fica no alerta até vir corrigido do Mais Controle');
    await fo('POST', '/finance/maiscontrole/review', { key: rv.key, decision: 'corrigido', obligation_id: cont, usual: rv.usual });
    pv = (await fo('GET', '/finance/maiscontrole/preview')).data;
    ok(!pv.reviews.some(r => r.key === rv.key) && await realAt(cont) === r2t((contBefore || 0) + 120), 'corrigir a categoria no sistema: a despesa vai para a tarefa escolhida');
    const pc = (await fo('GET', `/finance/maiscontrole/payments?tarefa=${cont}&mes=${y}-${mcM}`)).data.find(x => x.key === rv.key);
    ok(pc && pc.fixed_from === 'Outra categoria MC teste', 'lista do mês mostra a despesa corrigida (categoria original)');
    await fo('POST', '/finance/maiscontrole/review', { key: rv.key, decision: 'reabrir' });
    ok(await realAt(outra) === outraBefore, 'desfazer a decisão: volta para a categoria do Mais Controle');
    await fo('POST', '/finance/maiscontrole/review', { key: rv.key, decision: 'ok', usual: rv.usual });
    pv = (await fo('GET', '/finance/maiscontrole/preview')).data;
    ok(!pv.reviews.some(r => r.key === rv.key), '"Está OK": sai da conferência (fornecedor passa a valer nesta categoria)');
    // Categoria corrigida no Mais Controle (arquivo do mês): o valor sai de uma tarefa e vai para a outra
    const fix = writeXlsx([{ name: 'Pagamentos', header: true, rows: [['Data de Vencimento', 'Data de Pagamento', 'Valor Total Pago', 'Fornecedor', 'Descrição', 'Categoria', 'Conta Bancária', 'Centro de Custo'],
      [`10/01/${y}`, `10/01/${y}`, 300, 'Fornecedor Teste A', 'Honorários teste', 'Outra categoria MC teste', 'Conta Teste PJ', 'Empresa'],
      [`12/01/${y}`, `12/01/${y}`, 100, 'Fornecedor Manual', 'Manual teste', 'Manual MC teste', 'Conta Teste PJ', 'Empresa']] }]).toString('base64');
    await fo('POST', '/finance/maiscontrole/upload', { file: { name: 'jan.xlsx', data: fix } });
    pv = (await fo('GET', '/finance/maiscontrole/preview')).data;
    ok(pv.changes.some(c => c.kind === 'removido' && c.title === 'Contabilidade MC teste') && pv.changes.some(c => c.kind === 'novo' && c.title === 'Outra categoria MC teste'), 'prévia: correção de categoria no Mais Controle (retira de uma tarefa e põe na outra)');
    await fo('POST', '/finance/maiscontrole/sync', {});
    const gy2 = await grid(y);
    ok(row(gy2, cont).cells[0].status !== 'pago' && row(gy2, outra).cells[0].real === 300 && row((await grid(yp)), cont).cells[0].real === 280, 'sincronizar: realocação feita sozinha; o histórico dos outros meses fica');
    // Meses que a atualização já passou: sem pagamento = não ocorreu; mudança no passado fica em destaque até a próxima
    {
      const jan2 = async (...rows) => { const x = writeXlsx([{ name: 'Pagamentos', header: true, rows: [['Data de Vencimento', 'Data de Pagamento', 'Valor Total Pago', 'Fornecedor', 'Descrição', 'Categoria', 'Conta Bancária', 'Centro de Custo'], ...rows] }]).toString('base64');
        await fo('POST', '/finance/maiscontrole/upload', { file: { name: 'passado.xlsx', data: x } }); return (await fo('POST', '/finance/maiscontrole/sync', {})).data; };
      const fj = ym => { const [a, b] = ym.split('-').map(Number); return `${String(new Date(Date.UTC(a, b, 0)).getUTCDate()).padStart(2, '0')}/${ym.slice(5)}/${ym.slice(0, 4)}`; };
      const pm = `${yp}-11`, d1 = fj(pm);
      const base = [d1, d1, 50, 'Fornecedor Passado', 'Base', 'Outra coisa teste', 'Conta Teste PJ', 'Empresa'];
      const oP = (await fo('POST', '/finance/obligations', { title: 'Passado MC teste', category: 'Outros', amount: 500, frequency: 'mensal', due_day: 10, start_month: `${yp}-10` })).data.id;
      const oF = (await fo('POST', '/finance/obligations', { title: 'Folha fora do MC teste', category: 'Folha de pagamento', amount: 700, frequency: 'unica', due_day: 10, start_month: pm })).data.id;
      const cell = async (id, m = 10) => row(await grid(yp), id)?.cells[m];
      const mk = (await fo('GET', `/finance/obligations/${oP}`)).data.items.find(i => i.ref_month === `${yp}-12`) || { id: (await fo('POST', `/finance/obligations/${oP}/months/${yp}-12`)).data.id };
      await fo('POST', `/finance/items/${mk.id}/mark`, { amount: 500 });
      await fo('POST', `/finance/obligations/${oP}/months/${pm}`); await fo('POST', `/finance/obligations/${oF}/months/${pm}`);
      const s1 = await jan2(base);
      let c = await cell(oP);
      ok(s1.nao_ocorreu >= 1 && c.status === 'nao_ocorreu' && c.auto && c.real === 0 && !c.changed && (await grid(yp)).closed_through >= `${yp}-12`, 'mês que a atualização já passou, sem pagamento: não ocorreu automático (sem contar como mudança)');
      ok((await cell(oP, 11)).status !== 'nao_ocorreu' && (await cell(oF)).status !== 'nao_ocorreu', '"Paguei" sem confirmação e folha de pagamento fora do Mais Controle não viram "não ocorreu"');
      ok(!(await fo('GET', `/finance/obligations/${oP}`)).data.items.some(i => i.status === 'paga' && i.ref_month >= mcY + '-' + mcM), 'mês em andamento não é fechado');
      const s2 = await jan2(base, [d1, d1, 480, 'Fornecedor Passado', 'Atrasado', 'Passado MC teste', 'Conta Teste PJ', 'Empresa']);
      c = await cell(oP); let g = await grid(yp);
      ok(s2.passado >= 1 && c.status === 'pago' && c.real === 480 && c.changed?.before === 0 && c.changed.after === 480 && g.changes.list.some(x => x.obligation_id === oP && x.ym === pm), 'lançamento que aparece depois no Mais Controle corrige o passado e fica em destaque');
      await fo('POST', '/finance/maiscontrole/sync', {});
      ok((await cell(oP)).changed?.after === 480, 'recalcular a mesma busca mantém o destaque');
      await jan2(base, [d1, d1, 450, 'Fornecedor Passado', 'Atrasado', 'Passado MC teste', 'Conta Teste PJ', 'Empresa']);
      c = await cell(oP);
      ok(c.real === 450 && c.changed?.before === 480 && c.changed.after === 450 && c.history.length === 2, 'valor alterado no Mais Controle: mostra o de antes e o de agora');
      const s4 = await jan2(base, [d1, d1, 450, 'Fornecedor Passado', 'Atrasado', 'Passado MC teste', 'Conta Teste PJ', 'Empresa']);
      c = await cell(oP); g = await grid(yp);
      ok(s4.passado === 0 && c.real === 450 && !c.changed && c.history.length === 2 && !g.changes.list.length, 'na atualização seguinte a mudança vira definitiva (fica só no histórico da célula)');
      await jan2(base);
      c = await cell(oP);
      ok(c.status === 'nao_ocorreu' && c.changed?.before === 450 && c.changed.after === 0, 'pagamento retirado no Mais Controle: volta a não ocorreu, em destaque');
      await jan2(base, [d1, '', 450, 'Fornecedor Passado', 'Em aberto', 'Passado MC teste', 'Conta Teste PJ', 'Empresa']);
      ok((await cell(oP)).status !== 'nao_ocorreu', 'conta lançada e ainda não paga no Mais Controle não é "não ocorreu"');
      const itP = (await fo('GET', `/finance/obligations/${oP}`)).data.items.find(i => i.ref_month === `${yp}-10`);
      if (itP?.status === 'paga') await fo('POST', `/finance/items/${itP.id}/unpay`);
      const id10 = itP?.id || (await fo('POST', `/finance/obligations/${oP}/months/${yp}-10`)).data.id;
      await fo('POST', `/finance/items/${id10}/pay`, { paid_date: `${yp}-10-20`, paid_amount: 333 });
      await fo('POST', '/finance/maiscontrole/sync', {});
      ok((await cell(oP, 9)).real === 333 && !(await cell(oP, 9)).auto, 'pagamento lançado à mão no mês fechado é mantido');
      await fo('POST', `/finance/items/${mk.id}/unmark`);
      for (const [id, t] of [[oP, 'Passado MC teste'], [oF, 'Folha fora do MC teste']]) await fo('PUT', `/finance/obligations/${id}`, { title: `${t} inativa`, category: 'Outros', amount: 1, frequency: 'mensal', due_day: 10, start_month: `${yp}-10`, active: false });
    }
    // Não trazer: um pagamento, um fornecedor ou uma categoria inteira (e voltar a trazer)
    const pays = (await fo('GET', `/finance/maiscontrole/payments?tarefa=${outra}&mes=${y}-01`)).data;
    ok(pays.length === 1 && pays[0].amount === 300 && !pays[0].excluded, 'pagamentos que formam o realizado do mês');
    await fo('POST', '/finance/maiscontrole/exclusions', { kind: 'pagamento', key: pays[0].key });
    ok(row(await grid(y), outra).cells[0].status !== 'pago', 'não trazer um pagamento: sai do realizado na hora');
    await fo('POST', '/finance/maiscontrole/exclusions/remove', { kind: 'pagamento', key: pays[0].key });
    ok(row(await grid(y), outra).cells[0].real === 300, 'voltar a trazer: o pagamento entra de novo');
    await fo('POST', '/finance/maiscontrole/exclusions', { kind: 'fornecedor', label: 'Fornecedor Teste A' });
    ok(row(await grid(yp), cont).cells[0].status !== 'pago' && row(await grid(y), outra).cells[0].status !== 'pago', 'não trazer um fornecedor: todos os pagamentos dele saem');
    let ex = (await fo('GET', '/finance/maiscontrole/preview')).data.exclusions;
    await fo('POST', '/finance/maiscontrole/exclusions/remove', { kind: 'fornecedor', key: ex.find(e => e.kind === 'fornecedor').ext_key });
    await fo('POST', '/finance/maiscontrole/exclusions', { kind: 'categoria', label: 'Contabilidade MC teste' });
    pv = (await fo('GET', '/finance/maiscontrole/preview')).data;
    ok(row(await grid(yp), cont).cells[0].status !== 'pago' && pv.exclusions.some(e => e.kind === 'categoria') && pv.totals.excluded >= 2, 'ignorar categoria: sai do realizado e dos alertas');
    await fo('POST', '/finance/maiscontrole/exclusions/remove', { kind: 'categoria', key: pv.exclusions.find(e => e.kind === 'categoria').ext_key });
    ok(row(await grid(yp), cont).cells[0].real === 280, 'categoria volta a entrar');
    // Zero no primeiro ano da categoria, depois realizado do ano anterior
    await fo('PUT', `/finance/obligations/${cont}`, { title: 'Contabilidade MC teste', category: 'Serviços e assinaturas', amount: 0, frequency: 'mensal', due_day: 10, start_month: `${y}-01`, plan_zero: 2 });
    await fo('POST', '/finance/maiscontrole/sync', {});
    ok(row(await grid(yp), cont).cells[0].planned === 0 && row(await grid(y), cont).cells[0].planned === 280, 'zero no primeiro ano da categoria; no ano seguinte, o realizado do ano anterior');
    // Previsto sempre zero
    await fo('PUT', `/finance/obligations/${outra}`, { title: 'Outra categoria MC teste', category: 'Outros', amount: 0, frequency: 'mensal', due_day: 10, start_month: `${y}-01`, plan_zero: 1 });
    await fo('POST', '/finance/maiscontrole/sync', {});
    const oz = row(await grid(y), outra);
    ok(oz.cells.filter(Boolean).every(c => c.planned === 0) && oz.cells[0].real === 300, 'previsto sempre zero: nenhum mês com previsto (o realizado continua)');
    for (const id of [cont, outra, man]) await fo('PUT', `/finance/obligations/${id}`, { title: 'MC teste inativa ' + id, category: 'Outros', amount: 1, frequency: 'mensal', due_day: 10, start_month: `${y}-01`, active: false });
  }
  {
    // Lembretes da semana: "Paguei" (aguardando → não encontrado após a busca) e justificativa (vai ocorrer / não vai ocorrer)
    const t0 = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }), ym = t0.slice(0, 7), day = Number(t0.slice(8, 10));
    const a = (await fo('POST', '/finance/obligations', { title: 'Aluguel semana teste', category: 'Aluguel e condomínio', amount: 1000, frequency: 'unica', due_day: day, start_month: ym })).data.id;
    const wk = (await fo('GET', '/finance/week')).data;
    const it = wk.items.find(i => i.obligation_id === a);
    ok(it && it.days === 0 && ['hoje', 'justificar'].includes(it.state), 'lembretes da semana: conta que vence hoje');
    const mk = await fo('POST', `/finance/items/${it.id}/mark`, { amount: '1.000,00' });
    const wk2 = (await fo('GET', '/finance/week')).data.items.find(i => i.id === it.id);
    ok(mk.status === 200 && wk2.state === 'aguardando' && wk2.marked_amount === 1000, '"Paguei": fica aguardando confirmação do Mais Controle');
    // Nova busca (arquivo) cobrindo hoje, sem esse pagamento → não encontrado
    const none = writeXlsx([{ name: 'Pagamentos', header: true, rows: [['Data de Vencimento', 'Data de Pagamento', 'Valor Total Pago', 'Categoria', 'Conta Bancária', 'Centro de Custo'], [`01/01/${mcY}`, `01/01/${mcY}`, 1, 'Outra coisa teste', 'Conta Teste PJ', 'Empresa']] }]).toString('base64');
    await new Promise(r => setTimeout(r, 1100));
    await fo('POST', '/finance/maiscontrole/upload', { file: { name: 'semana.xlsx', data: none } });
    const wk3 = (await fo('GET', '/finance/week')).data.items.find(i => i.id === it.id);
    // No último dia do mês a busca de hoje já cobre o fim do mês
    const lastDay = new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 0)).getUTCDate() === day;
    ok(wk3.state === (lastDay ? 'nao_encontrado' : 'aguardando'), 'busca dentro do mês sem o pagamento marcado: continua aguardando até o fim do mês');
    // Busca que já cobre o fim do mês, ainda sem o pagamento → não encontrado
    const wkDb = new DatabaseSync(path.join(DATA_DIR, 'charao.db'));
    const wkFetch = wkDb.prepare("SELECT id, data_until FROM ext_fetches WHERE source = 'maiscontrole' AND row_count > 0 ORDER BY id DESC LIMIT 1").get();
    const wkEnd = new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 0)).toISOString().slice(0, 10);
    wkDb.prepare('UPDATE ext_fetches SET data_until = ? WHERE id = ?').run(wkEnd, wkFetch.id);
    const wk3b = (await fo('GET', '/finance/week')).data.items.find(i => i.id === it.id);
    wkDb.prepare('UPDATE ext_fetches SET data_until = ? WHERE id = ?').run(wkFetch.data_until, wkFetch.id);
    wkDb.close();
    ok(wk3b.state === 'nao_encontrado', 'busca que cobre o fim do mês sem o pagamento marcado: alerta "não realizado ou não lançado"');
    ok((await fo('POST', `/finance/items/${it.id}/justify`, { kind: 'vai_ocorrer', reason: '' })).status === 400, 'justificativa exige motivo');
    const nd = new Date(Date.parse(t0) + 3 * 86400e3).toISOString().slice(0, 10);
    const j1 = await fo('POST', `/finance/items/${it.id}/justify`, { kind: 'vai_ocorrer', reason: 'Boleto atrasou', new_date: nd });
    const wk4 = (await fo('GET', '/finance/week')).data.items.find(i => i.id === it.id);
    ok(j1.status === 200 && j1.data.due_date === nd && (!wk4 || ['a_pagar'].includes(wk4.state)), 'vai ocorrer: nova data prevista e sai do alerta');
    const j2 = await fo('POST', `/finance/items/${it.id}/justify`, { kind: 'nao_ocorre', reason: 'Contrato cancelado' });
    ok(j2.status === 200 && j2.data.status === 'paga' && j2.data.paid_amount === 0, 'não vai ocorrer: vira "não ocorreu" (real 0)');
    await fo('PUT', `/finance/obligations/${a}`, { title: 'Aluguel semana teste', category: 'Aluguel e condomínio', amount: 1000, frequency: 'unica', due_day: day, start_month: ym, active: false });
  }
  {
    // Aba "Previsto": previsto de cada mês; 0 = nada esperado (não atrasa, tarefa do mês cancelada); desfazer volta
    const y = Number(new Date().toISOString().slice(0, 4)), mi = Number(new Date().toISOString().slice(5, 7)) - 1;
    const body = { title: 'Previsto mensal teste', category: 'Impostos', amount: 100, variable: true, repeat_last: true, frequency: 'mensal', due_day: 1, start_month: `${y}-01` };
    const oid = (await fo('POST', '/finance/obligations', body)).data.id;
    const row = async () => (await fo('GET', `/finance/year?ano=${y}`)).data.groups.flatMap(g => g.rows).find(r => r.id === oid);
    const before = await row();
    { const its = (await fo('GET', `/finance/obligations/${oid}`)).data.items; const area = (await fo('GET', '/finance/month')).data.area_id; const me = (await fo('GET', '/auth/me')).data.user.id;
      for (const i of its) await legacyFinTask(fo, area, i.id, `Previsto teste ${i.ref_month} (tarefa antiga)`, me); }
    const plan = Array(12).fill(0); plan[11] = 250; // tudo 0, só DEZ com 250
    const file = writeXlsx([{ name: 'Previsto 2026', header: true, rows: [['Tarefa *', 'Tipo da despesa', 'Ano *', 'JAN', 'FEV', 'MAR', 'ABR', 'MAI', 'JUN', 'JUL', 'AGO', 'SET', 'OUT', 'NOV', 'DEZ'],
      ['Previsto mensal teste', null, y, ...plan], ['TOTAL', null, null, ...plan]] }]).toString('base64');
    const pv = (await fo('POST', '/finance/import/preview', { file: { name: 'prev.xlsx', data: file } })).data;
    ok(pv.plans.length === 1 && pv.totals.plan_months === 12 && pv.totals.plan_zeros === 11 && !pv.pays.length, 'prévia do previsto: lê a aba "Previsto…" (ignora a linha TOTAL)');
    const imp = (await fo('POST', '/finance/import', { file: { name: 'prev.xlsx', data: file } })).data;
    const after = await row();
    ok(imp.planned === 12 && !after.cells.some(c => c && c.status === 'atrasada') && after.cells[11].planned === 250 && after.cells[0].status === 'sem_previsto',
      'previsto 0: mês sem previsão (não fica atrasada); DEZ com o previsto da planilha');
    const it0 = (await fo('GET', `/finance/obligations/${oid}`)).data.items.find(i => i.ref_month === `${y}-01`);
    const t0 = (await fo('GET', `/tasks/${it0.task_id}`)).data;
    ok(t0.cancelled_at && /Sem previsão/.test(t0.cancel_reason || ''), 'previsto 0: a tarefa do mês é cancelada');
    const last = (await fo('GET', '/finance/import/last')).data.last;
    ok(last.plan_months === 12, 'última importação lista o previsto ajustado');
    await fo('POST', `/finance/import/${last.id}/undo`, {});
    const back = await row();
    const t1 = (await fo('GET', `/tasks/${it0.task_id}`)).data;
    ok(back.cells[0].status === before.cells[0].status && back.cells[0].planned === before.cells[0].planned && !t1.cancelled_at, 'desfazer: previsto volta ao anterior e a tarefa reabre');
    await fo('PUT', `/finance/obligations/${oid}`, { ...body, active: false });
  }

  // ---------- Tarefas financeiras › Planejamento anual ----------
  const pyRec = (await fo('POST', '/finance/obligations', { title: 'Planejamento recorrente teste', category: 'Impostos', amount: 1000, frequency: 'mensal', due_day: 10, start_month: '2099-01' })).data.id;
  const pyOne = (await fo('POST', '/finance/obligations', { title: 'Planejamento pontual teste', category: 'Outros', amount: 350, frequency: 'unica', due_day: 5, start_month: '2099-06' })).data.id;
  let pyY = (await fo('GET', '/finance/year?ano=2099')).data;
  const pyRow = id => pyY.groups.flatMap(g => g.rows).find(r => r.id === id);
  ok(pyRow(pyRec).cells.every(c => c && c.status === 'projetado' && c.planned === 1000) && pyRow(pyRec).planned === 12000, 'recorrente: o ano inteiro projetado pela recorrência');
  ok(pyRow(pyOne).cells.filter(Boolean).length === 1 && pyRow(pyOne).cells[5].planned === 350, 'pontual: só no mês dela');
  await fo('PUT', '/finance/plan', { obligation_id: pyRec, ref_month: '2099-03', amount: '1.500,00' });
  pyY = (await fo('GET', '/finance/year?ano=2099')).data;
  ok(pyRow(pyRec).cells[2].planned === 1500 && pyRow(pyRec).cells[2].custom && pyRow(pyRec).cells[3].planned === 1000, 'previsto ajustado só no mês escolhido');
  ok((await fo('PUT', '/finance/plan', { obligation_id: pyOne, ref_month: '2099-07', amount: 10 })).status === 400, 'não ajusta mês sem vencimento');
  const pyIt = (await fo('POST', `/finance/obligations/${pyRec}/months/2099-03`)).data;
  ok(pyIt.amount_expected === 1500 && pyIt.status === 'pendente', 'parcela gerada no mês ajustado nasce com o previsto do planejamento');
  await fo('POST', `/finance/items/${pyIt.id}/pay`, { paid_amount: 1480.5 });
  const pyIt2 = (await fo('POST', `/finance/obligations/${pyRec}/months/2099-04`)).data;
  await fo('PUT', '/finance/plan', { obligation_id: pyRec, ref_month: '2099-04', amount: 1200 });
  pyY = (await fo('GET', '/finance/year?ano=2099')).data;
  const pyC = pyRow(pyRec).cells;
  ok(pyC[2].status === 'pago' && pyC[2].real === 1480.5 && pyC[3].status === 'pendente' && pyC[3].planned === 1200 && pyC[3].item_id === pyIt2.id, 'real lançado no mês (pago) e previsto de parcela pendente ajustado');
  ok(pyY.month_totals[2].real === 1480.5 && pyY.totals.real >= 1480.5 && pyRow(pyRec).real === 1480.5, 'totais do mês e do ano com o real');
  ok((await biNo('GET', '/finance/year?ano=2099')).status === 403, 'planejamento só para quem tem Tarefas financeiras');

  // ---------- Projeto: datas pelas tarefas e efeito dos reagendamentos no fim do projeto ----------
  const scP = (await fo('POST', '/projects', { name: 'Obra Prazo Teste', client: 'Cliente Prazo', start_date: '2099-02-01', end_date: '2099-03-31' })).data.id;
  const scT1 = (await fo('POST', '/tasks', { project_id: scP, title: 'Prazo A', description: 'x', start_date: '2099-03-01', due_date: '2099-03-10' })).data.id;
  const scT2 = (await fo('POST', '/tasks', { project_id: scP, title: 'Prazo B', description: 'x', start_date: '2099-03-05', due_date: '2099-03-20' })).data.id;
  let scS = (await fo('GET', `/projects/${scP}`)).data.schedule;
  ok(scS.start === '2099-03-01' && scS.end === '2099-03-20' && scS.impacting_count === 0, 'datas do projeto pelas tarefas (início mais cedo e maior prazo)');
  await fo('POST', `/tasks/${scT2}/reschedule`, { due_date: '2099-03-25', reason_id: pdReason });
  await fo('POST', `/tasks/${scT1}/reschedule`, { due_date: '2099-03-15', reason_id: pdReason });
  scS = (await fo('GET', `/projects/${scP}`)).data.schedule;
  ok(scS.end === '2099-03-25' && scS.end_original === '2099-03-20' && scS.delayed_days === 5 && scS.net_days === 5 && scS.impacting_count === 1 && scS.impacting[0].id === scT2 && scS.rescheduled_tasks === 2,
    `reagendamento que empurrou o fim conta (+5 d); o que não mudou o fim não conta (${JSON.stringify(scS)})`);
  await fo('POST', `/tasks/${scT2}/reschedule`, { due_date: '2099-03-12', reason_id: pdReason });
  scS = (await fo('GET', `/projects/${scP}`)).data.schedule;
  ok(scS.end === '2099-03-15' && scS.net_days === -5 && scS.advanced_days === 10 && scS.delayed_days === 5, 'antecipação também é contada (fim 5 dias antes do original)');
  ok((await fo('GET', '/projects')).data.find(x => x.id === scP).schedule.end === '2099-03-15', 'cartão do projeto recebe as datas pelas tarefas');

  // ---------- Projeto: planejamento por planilha (tarefas, subtarefas, dependências) ----------
  const plPid = (await fo('POST', '/projects', { name: 'Obra Planejamento Planilha', client: 'Cliente Plan', stages: [{ name: 'Fundação' }, { name: 'Bloco A' }] })).data.id;
  const plTplRes = await fetch(BASE + `/api/planning/template?projeto=${plPid}`, { headers: { 'X-Requested-With': 'charao-app', cookie: fiCookie } });
  const plTpl = readXlsx(Buffer.from(await plTplRes.arrayBuffer()));
  ok(plTplRes.status === 200 && plTpl[0][0] === 'ID *' && plTpl[0][2] === 'Título *' && plTpl[0][10] === 'Predecessoras (IDs)' && plTpl[0][11] === 'Sucessoras (IDs)', 'planilha modelo do planejamento (predecessoras e sucessoras)');
  const plCam = (await fo('GET', '/users')).data.find(u => u.email === 'camila@charao.eng.br');
  const plHead = plTpl[0];
  const plRows = [
    ['1', null, 'Fundação', 'Executar fundação', 'Fundação', null, '03/11/2099', '28/11/2099', 'Alta', 'Foto', null, '4', null, null],
    ['2', '1', 'Escavação', null, 'Fundação', plCam.name, '03/11/2099', '10/11/2099', null, 'Foto', null, null, null, 'subtarefa'],
    ['3', '1', 'Concretagem', null, 'Fundação', null, '11/11/2099', '28/11/2099', 'Urgente', null, null, null, null, null],
    ['4', null, 'Estrutura', 'Pilares e vigas', 'Bloco A', null, '01/11/2099', '20/12/2099', 'Média', 'Foto e descrição', null, null, '2', null],
  ];
  const plFile = rows => ({ name: 'plan.xlsx', data: writeXlsx([{ name: 'Planejamento', header: true, rows: [plHead, ...rows] }]).toString('base64') });
  const plPv = (await fo('POST', `/projects/${plPid}/planning/preview`, { file: plFile(plRows) })).data;
  ok(plPv.totals.ok === 4 && plPv.totals.erro === 0 && plPv.totals.subtasks === 2 && plPv.totals.deps === 1, `prévia do planejamento: 2 tarefas, 2 subtarefas, 1 dependência (${JSON.stringify(plPv.totals)})`);
  const plP4 = plPv.rows.find(r => r.ref === '4').view, plP1 = plPv.rows.find(r => r.ref === '1').view;
  ok(plP4.preds.length === 1 && plP4.preds[0].ref === '1' && plP4.preds[0].auto && plP1.succs[0].ref === '4' && !plP1.succs[0].auto && plPv.totals.auto === 1, 'sucessora preenchida: a predecessora do outro lado é completada automaticamente');
  const plBoth = (await fo('POST', `/projects/${plPid}/planning/preview`, { file: plFile([plRows[0], ['4', null, 'Estrutura', 'x', null, null, null, null, null, null, '1', null, '2', null]]) })).data;
  ok(plBoth.totals.deps === 1 && plBoth.totals.auto === 0, 'predecessora e sucessora preenchidas nos dois lados: uma ligação só');
  const plOnlyPred = (await fo('POST', `/projects/${plPid}/planning/preview`, { file: plFile([['1', null, 'A', 'x', null, null, null, null, null, null, null, null, null, null], ['2', null, 'B', 'x', null, null, null, null, null, null, '1', null, null, null]]) })).data;
  ok(plOnlyPred.rows.find(r => r.ref === '1').view.succs.some(x => x.ref === '2' && x.auto), 'predecessora preenchida: a sucessora do outro lado é completada automaticamente');
  ok(plPv.rows.find(r => r.ref === '2').view.description === null && plPv.rows.find(r => r.ref === '4').view.proof === 'Foto e descrição', 'descrição em branco e comprovação por nome');
  const plBad = (await fo('POST', `/projects/${plPid}/planning/preview`, { file: plFile([...plRows,
    ['5', '2', 'Neta', null, 'Bloco C', 'Ninguém Existe', '40/11/2099', null, 'Altíssima', null, '9', null, null, null],
    ['6', null, 'Ciclo A', 'x', null, null, null, null, null, null, null, '7', null, null],
    ['7', null, 'Ciclo B', 'x', null, null, null, null, null, null, null, '6', null, null],
    ['8', null, 'Depende de erro', 'x', null, null, null, null, null, null, '5', null, null, null],
    ['1', null, 'ID repetido', 'x', null, null, null, null, null, null, null, null, null, null],
  ]) })).data;
  const plErr = ref => plBad.rows.filter(r => r.ref === ref).flatMap(r => r.errors).join(' | ');
  ok(plErr('5').includes('já é subtarefa') && plErr('5').includes('Bloco C') && plErr('5').includes('Ninguém Existe') && plErr('5').includes('Início previsto inválido') && plErr('5').includes('Prioridade') && plErr('5').includes('9'), `erros por linha (subtarefa de subtarefa, classificação, responsável, prioridade, dependência inexistente): ${plErr('5')}`);
  ok(plErr('6').includes('circular') && plErr('7').includes('circular') && plErr('8').includes('erro') && plBad.rows.some(r => r.errors.some(e => e.includes('repetido'))), 'dependência circular, ID repetido e linha ligada a linha com erro');
  ok((await fo('POST', `/projects/${plPid}/planning`, { file: plFile([...plRows, ['9', null, 'Com erro', 'x', 'Inexistente', null, null, null, null, null, null, null, null, null]]) })).status === 400, 'com qualquer erro, nada é importado');
  ok((await fo('GET', `/projects/${plPid}`)).data.tasks.length === 0, 'nada gravado quando há erro');
  ok((await biNo('POST', `/projects/${plPid}/planning/preview`, { file: plFile(plRows) })).status === 403, 'sem acesso ao projeto não importa');
  const plImp = (await fo('POST', `/projects/${plPid}/planning`, { file: plFile(plRows) })).data;
  const plTasks = (await fo('GET', `/projects/${plPid}`)).data.tasks;
  const plT = t => plTasks.find(x => x.title === t);
  ok(plImp.tasks === 2 && plImp.subtasks === 2 && plImp.deps === 1 && plImp.granted.includes(plCam.name), `importado: 2 tarefas, 2 subtarefas, 1 dependência e acesso liberado (${JSON.stringify(plImp)})`);
  ok(plT('Escavação').parent_id === plT('Fundação').id && plT('Escavação').assignee_id === plCam.id && plT('Escavação').description === 'Escavação' && plT('Concretagem').priority === 'urgente', 'subtarefas ligadas à principal, responsável e descrição = título');
  ok(plT('Fundação').start_date === '2099-11-03' && plT('Fundação').due_date === '2099-11-28', 'principal acompanha as datas das subtarefas');
  ok(plT('Estrutura').start_date > '2099-11-28', `dependência ajusta o início da sucessora (fim da Fundação + 2 dias de folga): ${plT('Estrutura').start_date}`);
  ok((await login('camila@charao.eng.br').then(c => c('GET', `/projects/${plPid}`))).status === 200, 'responsável ganhou acesso ao projeto');

  // ---------- Contratos › Próximas ações ----------
  const acD = (await fo('GET', '/contracts/dashboard')).data;
  const acA1 = (await fo('GET', `/contracts/${clsA1.id}`)).data, acA2 = (await fo('GET', `/contracts/${dsCt.id}`)).data;
  ok(acA1.status === 'vigente' && acA1.summary.balance === 0 && acD.actions.some(a => a.kind === 'encerrar' && a.code === acA1.code && a.group), 'contrato vigente 100% medido: sugere encerrar (aviso agrupável)');
  ok(!acD.actions.some(a => a.kind === 'medir' && a.code === acA1.code), '100% medido não é cobrado de medição mensal');
  ok(acA2.summary.balance > 0 && !acD.actions.some(a => a.kind === 'medir' && a.code === acA2.code), 'contrato com saldo, mas sem medição mês a mês recente, não é cobrado de medição');
  ok(acD.actions.filter(a => a.kind === 'medir').every(a => a.group && a.group.startsWith('Sem medição de')), 'avisos de medição agrupáveis pelo mês');
  // Consistência: boletim emitido (aguardando NF) aparece igual no painel, no contrato e por cliente; contrato com pendência não é "encerrar"
  const csId = (await fo('POST', '/contracts', { client: 'Cliente Consistência', title: 'Serviço único', bulletin_prefix: 'CONS', items: [{ description: 'Serviço', unit: 'vb', unit_price: 5000, quantity: 1 }] })).data.id;
  const csM = (await fo('POST', `/contracts/${csId}/measurements`, { ref_month: '2026-01' })).data.id;
  const csIt = (await fo('GET', `/contracts/${csId}`)).data.items[0].id;
  await fo('PUT', `/measurements/${csM}`, { lines: { [csIt]: 1 }, adjustments: [{ description: 'Desconto comercial', amount: -300 }] });
  await fo('POST', `/measurements/${csM}/actions/issue`);
  const csD = (await fo('GET', '/contracts/dashboard')).data;
  const csC = csD.contracts.find(c => c.id === csId), csB = csD.by_client.find(b => b.client === 'Cliente Consistência');
  ok(csC.summary.to_bill === 4700 && csC.summary.balance === 0 && csB.to_bill === 4700 && csB.balance === 0, `aguardando NF igual no contrato e por cliente, mesmo com desconto (${csC.summary.to_bill}/${csB.to_bill})`);
  ok(csD.actions.some(a => a.kind === 'faturar' && a.client === 'Cliente Consistência') && !csD.actions.some(a => a.kind === 'encerrar' && a.code === csC.code), '100% medido com boletim aguardando NF: aparece em Faturar e não em "encerrar"');
  // Corrigir medição já emitida/recebida (somente administrador), mantendo situação, NF e recebimento
  const crM = (await fo('GET', `/measurements/${csM}`)).data;
  ok(crM.can.correct && crM.status === 'emitida', 'administrador pode corrigir boletim emitido');
  ok((await fo('PUT', `/measurements/${csM}/correction`, { adjustments: [{ description: 'Desconto comercial', amount: -500 }] })).status === 400, 'correção exige motivo');
  const crM2 = (await fo('PUT', `/measurements/${csM}/correction`, { reason: 'Desconto combinado era 500', adjustments: [{ description: 'Desconto comercial', amount: -500 }] })).data;
  ok(crM2.status === 'emitida' && crM2.totals.to_bill === 4500 && crM2.code === crM.code, 'boletim emitido corrigido: total novo, mesma situação e número');
  const crR = (await fo('GET', `/measurements/${kM1}`)).data;
  const crLines = Object.fromEntries(crR.rows.map(r => [r.item_id, r.qty]));
  const crKeep = (await fo('PUT', `/measurements/${kM1}/correction`, { reason: 'Inclui reajuste', lines: crLines, adjustments: [...crR.adjustments.filter(a => a.id).map(a => ({ description: a.description, amount: a.amount })), { description: 'Reajuste', amount: 100 }], paid: 'keep' })).data;
  ok(crKeep.status === 'recebida' && crKeep.totals.to_bill === r2t(crR.totals.to_bill + 100) && crKeep.paid_amount === crR.paid_amount && crKeep.nf_number === crR.nf_number, 'boletim recebido corrigido mantendo NF e valor recebido');
  const crTot = (await fo('PUT', `/measurements/${kM1}/correction`, { reason: 'Recebido com o reajuste', paid: 'total' })).data;
  ok(crTot.paid_amount === crTot.totals.to_bill, 'opção: valor recebido acompanha o novo total');
  ok((await fo('GET', '/audit')).data.some(a => a.action === 'Medição corrigida (boletim já emitido)'), 'correção registrada na auditoria com motivo');
  const crCam = await login('camila@charao.eng.br');
  ok((await crCam('PUT', `/measurements/${csM}/correction`, { reason: 'x' })).status === 403, 'quem não é administrador não corrige');
  // Nota fiscal não é pré-requisito: faturar sem NF e receber direto do boletim emitido
  const nfCt = (await fo('POST', '/contracts', { client: 'Cliente Sem NF', title: 'Serviço sem nota', bulletin_prefix: 'SNF', items: [{ description: 'Serviço', unit: 'vb', unit_price: 1000, quantity: 3 }] })).data.id;
  const nfIt = (await fo('GET', `/contracts/${nfCt}`)).data.items[0].id;
  const nfNew = async ref => { const id = (await fo('POST', `/contracts/${nfCt}/measurements`, { ref_month: ref })).data.id; await fo('PUT', `/measurements/${id}`, { lines: { [nfIt]: 1 } }); await fo('POST', `/measurements/${id}/actions/issue`); return id; };
  const nfA = await nfNew('2026-01');
  const nfAv = (await fo('POST', `/measurements/${nfA}/actions/bill`, { no_nf: true, nf_date: '2026-02-03' })).data;
  ok(nfAv.status === 'faturada' && nfAv.nf_number === null && nfAv.nf_date === '2026-02-03', 'faturar sem nota fiscal (data do faturamento/cobrança)');
  const nfB = await nfNew('2026-02');
  ok((await fo('GET', `/measurements/${nfB}`)).data.can.receive, 'boletim emitido já pode registrar recebimento');
  const nfBv = (await fo('POST', `/measurements/${nfB}/actions/receive`, { paid_date: '2026-03-10' })).data;
  ok(nfBv.status === 'recebida' && nfBv.nf_number === null && nfBv.nf_date === '2026-03-10' && nfBv.paid_amount === 1000, 'recebido direto do emitido, sem NF: data do recebimento vale como faturamento');
  const nfD = (await fo('GET', '/contracts/dashboard')).data;
  const nfAnn = nfD.annual.find(y => y.year === '2026');
  ok(nfD.contracts.find(c => c.id === nfCt).summary.billed === 2000 && nfAnn.billed[2] >= 1000 && nfAnn.received[2] >= 1000, 'sem NF também conta no faturado e recebido do painel');
  ok((await fo('POST', `/measurements/${nfB}/actions/undo`)).data.status === 'faturada' && (await fo('POST', `/measurements/${nfB}/actions/undo`)).data.status === 'emitida', 'desfazer volta para faturada e depois emitida');
  // Recebimento parcial: o saldo fica em aberto (com alerta) até quitar; desfazer tira o último pagamento
  {
    const pp = async (body) => fo('POST', `/measurements/${nfA}/actions/receive`, body);
    const pv = async () => (await fo('GET', `/measurements/${nfA}`)).data;
    ok((await pp({ paid_date: '2026-02-10', paid_amount: 400 })).status === 400, 'parcial: valor menor que o saldo exige responder parcial ou quitar');
    ok((await pp({ paid_date: '2026-02-10', paid_amount: 0, settle: 'parcial' })).status === 400, 'parcial: valor zero é recusado');
    let v = (await pp({ paid_date: '2026-02-10', paid_amount: 400, settle: 'parcial', notes: '1ª parcela (teste)' })).data;
    ok(v.status === 'faturada' && v.partial === true && v.totals.paid === 400 && v.totals.open === 600 && v.payments.length === 1 && v.payments[0].notes === '1ª parcela (teste)' && v.can.receive && v.can.undo,
      'parcial: continua faturada, recebido 400 e saldo 600 em aberto');
    let dd = (await fo('GET', '/contracts/dashboard')).data;
    const ctS = dd.contracts.find(c => c.id === nfCt).summary;
    ok(ctS.partial === 1 && ctS.partial_open === 600 && ctS.received === 400 && ctS.to_receive === 600, 'parcial: contrato soma recebido 400 e a receber 600 (saldo)');
    const al = dd.actions.find(a => a.kind === 'saldo' && a.href === `#/medicoes/${nfA}`);
    ok(al && /Saldo pendente/.test(al.text), 'parcial: alerta de saldo pendente nas próximas ações');
    const om = dd.open_measurements.find(m => m.id === nfA);
    ok(om && om.partial && om.total === 600 && om.paid === 400 && om.bulletin === 1000, 'parcial: medição em aberto mostra o saldo');
    ok(dd.annual.find(y => y.year === '2026').received[1] >= 400, 'parcial: recebido entra no mês do pagamento');
    ok((await fo('GET', `/contracts/${nfCt}`)).data.measurements.find(m => m.id === nfA).open === 600, 'parcial: tabela do contrato traz o saldo');
    v = (await pp({ paid_date: '2026-02-15', paid_amount: 300, settle: 'parcial' })).data;
    ok(v.status === 'faturada' && v.totals.paid === 700 && v.totals.open === 300 && v.payments.length === 2, 'parcial: segundo pagamento, saldo 300');
    ok((await fo('POST', `/measurements/${nfA}/actions/undo`)).data.totals.open === 600 && (await pv()).payments.length === 1, 'desfazer tira só o último pagamento (saldo volta a 600)');
    v = (await pp({ paid_date: '2026-02-20', paid_amount: 500, settle: 'quitar' })).data;
    ok(v.status === 'recebida' && v.totals.paid === 900 && v.totals.open === 0 && !v.partial && v.paid_amount === 900 && v.paid_date === '2026-02-20', 'quitar com diferença: recebida com 900 (diferença de 100 aceita)');
    dd = (await fo('GET', '/contracts/dashboard')).data;
    ok(!dd.actions.some(a => a.kind === 'saldo' && a.href === `#/medicoes/${nfA}`), 'quitada: alerta de saldo some');
    v = (await fo('POST', `/measurements/${nfA}/actions/undo`)).data;
    ok(v.status === 'faturada' && v.partial && v.totals.open === 600, 'desfazer a quitação volta a parcial com saldo 600');
    v = (await pp({ paid_date: '2026-02-25' })).data;
    ok(v.status === 'recebida' && v.totals.paid === 1000 && v.payments.length === 2 && v.payments[1].amount === 600, 'em branco recebe o saldo e quita');
  }

  // ---------- Folha de Campo (dados fictícios) ----------
  { const g = await login('ana@charao.eng.br'); const u = (await g('GET', '/users/1')).data.user; await g('PUT', '/users/1', { ...u, sections: [...u.section_list, 'folha_campo'] }); }
  const fcAna = await login('ana@charao.eng.br'), fcJul = await login('juliana@charao.eng.br'), fcCam = await login('camila@charao.eng.br');
  // Controle de folha de campo no cadastro do projeto: só as obras marcadas entram na Folha de Campo
  const fcObras = (await fcAna('GET', '/projects')).data.filter(p => p.kind !== 'interno').map(p => p.id);
  ok((await fcAna('GET', '/field/sheets')).data.projects.length === 0, 'Folha de Campo: sem obra marcada no cadastro, nenhuma obra aparece');
  for (const id of fcObras) await fcAna('PUT', `/projects/${id}`, { field_control: 1 });
  const fcSemFolha = fcObras.find(id => id !== 2 && id !== 1 && id !== 3);
  if (fcSemFolha) await fcAna('PUT', `/projects/${fcSemFolha}`, { field_control: 0 });
  ok((await fcAna('GET', '/projects/2')).data.project?.field_control === 1 || (await fcAna('GET', '/projects/2')).data.field_control === 1, 'cadastro do projeto guarda o controle de folha de campo');
  ok(!fcSemFolha || (!(await fcAna('GET', '/field/sheets')).data.projects.some(p => p.id === fcSemFolha)
    && (await fcAna('POST', '/field/sheets', { project_id: fcSemFolha, start_date: '2026-09-01', end_date: '2026-09-05' })).status === 403), 'obra desmarcada não aparece nem aceita folha');
  ok((await fcAna('PUT', `/projects/2`, { name: (await fcAna('GET', '/projects/2')).data.project?.name || undefined })).status === 200 && (await fcAna('GET', '/field/sheets')).data.projects.some(p => p.id === 2), 'editar o projeto sem mexer na opção mantém o controle de folha');
  const fcMetaA = (await fcAna('GET', '/meta')).data.can, fcMetaJ = (await fcJul('GET', '/meta')).data.can, fcMetaC = (await fcCam('GET', '/meta')).data.can;
  ok(fcMetaA.field && fcMetaA.field_money && fcMetaJ.field && !fcMetaJ.field_money && !fcMetaC.field, 'Folha de Campo: admin vê valores; responsável do projeto só lança; colaborador sem obra não acessa');
  ok((await fcCam('GET', '/field/sheets')).status === 403, 'colaborador que não é responsável não acessa a Folha de Campo');
  const fcP = (await fcAna('POST', '/field/workers', { name: 'Pedreiro Teste FC', kind: 'diarista', role: 'Pedreiro', daily_rate: 180, pix: 'pix-ficticio-1', pix_type: 'E-mail' })).data;
  const fcH = (await fcAna('POST', '/field/workers', { name: 'Ajudante Teste FC', kind: 'diarista', role: 'Ajudante', daily_rate: '110' })).data;
  const fcE = (await fcAna('POST', '/field/workers', { name: 'Empreiteiro Teste FC', kind: 'empreiteiro', pix: 'pix-ficticio-2' })).data;
  const fcJw = (await fcJul('POST', '/field/workers', { name: 'Servente Teste FC', role: 'Servente', daily_rate: 999, pix: 'x' })).data;
  ok(fcJw.id && fcJw.daily_rate === undefined && (await fcAna('GET', '/field/workers')).data.workers.find(w => w.id === fcJw.id).daily_rate === 0, 'responsável cadastra profissional sem valor/PIX (o escritório completa)');
  ok((await fcJul('GET', '/field/workers')).data.workers.every(w => w.pix === undefined && w.daily_rate === undefined), 'sem a seção: lista de profissionais sem diária e PIX');
  ok((await fcJul('PUT', `/field/workers/${fcP.id}`, { name: 'x' })).status === 403, 'sem a seção não edita o cadastro do profissional');
  // Líder do profissional (pessoa da equipe) → cartão da equipe de campo no organograma
  const fcLd = (await fcJul('GET', '/field/workers')).data.leaders;
  const fcOrg0 = (await fcAna('GET', '/team/org')).data;
  const fcExt = fcOrg0.people.find(p => p.is_external);
  ok(fcLd.some(x => x.id === 3) && (!fcExt || fcLd.some(x => x.id === fcExt.id && x.is_external)), 'Folha de Campo: líderes possíveis são as pessoas ativas do organograma, inclusive terceirizados');
  const fcHl = (await fcAna('PUT', `/field/workers/${fcH.id}`, { name: 'Ajudante Teste FC', kind: 'diarista', role: 'Ajudante', daily_rate: 110, leader_id: 3, active: 1 })).data;
  const fcJl = (await fcJul('POST', '/field/workers', { name: 'Ajudante 2 Teste FC', role: 'Ajudante', leader_id: 3 })).data;
  const fcPl = (await fcAna('PUT', `/field/workers/${fcP.id}`, { name: 'Pedreiro Teste FC', kind: 'diarista', role: 'Pedreiro', daily_rate: 180, pix: 'pix-ficticio-1', pix_type: 'E-mail', leader_id: 3, active: 1 })).data;
  ok(fcHl.leader_id === 3 && fcHl.leader_name && fcJl.leader_id === 3 && fcPl.leader_id === 3, 'líder definido no cadastro e na edição do profissional');
  ok((await fcAna('POST', '/field/workers', { name: 'X', leader_id: 99999 })).status === 400, 'líder precisa ser pessoa ativa do organograma');
  if (fcExt) {
    const fcXl = (await fcAna('POST', '/field/workers', { name: 'Servente Terceirizado Teste FC', role: 'Servente', leader_id: fcExt.id })).data;
    ok(fcXl.leader_id === fcExt.id && fcXl.leader_external && (await fcAna('GET', '/team/org')).data.people.find(p => p.id === fcExt.id).field_team.some(r => r.role === 'Servente'), 'terceirizado pode ser líder e mostra a equipe de campo no organograma');
    await fcAna('PUT', `/field/workers/${fcXl.id}`, { name: 'Servente Terceirizado Teste FC', role: 'Servente', active: 0 });
  }
  const fcOrg = (await fcAna('GET', '/team/org')).data;
  const fcTeam = fcOrg.people.find(p => p.id === 3).field_team;
  ok(fcTeam.find(r => r.role === 'Ajudante')?.n === 2 && fcTeam.find(r => r.role === 'Pedreiro')?.n === 1 && fcOrg.summary.field >= 3 && !JSON.stringify(fcTeam).includes('Teste FC'), 'organograma: líder mostra a equipe de campo por função (só contagem, sem nomes)');
  await fcAna('PUT', `/field/workers/${fcJl.id}`, { name: 'Ajudante 2 Teste FC', role: 'Ajudante', active: 0 });
  ok((await fcAna('GET', '/team/org')).data.people.find(p => p.id === 3).field_team.find(r => r.role === 'Ajudante').n === 1, 'profissional inativo sai da contagem da equipe de campo');
  // Obras do profissional: aparece só nas obras escolhidas (sem obra = todas)
  const fcObA = (await fcAna('GET', '/field/workers')).data.projects.map(p => p.id);
  const fcObJ = (await fcJul('GET', '/field/workers')).data.projects.map(p => p.id);
  const fcOutra = fcObA.find(id => id !== 2);
  const fcW2 = (await fcJul('POST', '/field/workers', { name: 'Carpinteiro Obra 2 Teste FC', role: 'Carpinteiro', project_ids: [2] })).data;
  ok(fcW2.project_ids.length === 1 && fcW2.project_ids[0] === 2 && fcW2.projects[0].code, 'profissional cadastrado já ligado à obra escolhida');
  const fcJnot = fcObA.find(id => !fcObJ.includes(id));
  ok(!fcJnot || (await fcJul('POST', '/field/workers', { name: 'X', project_ids: [fcJnot] })).status === 400, 'só escolhe obra liberada para quem cadastra');
  const fcWo = fcOutra ? (await fcAna('POST', '/field/workers', { name: 'Pintor Outra Obra Teste FC', role: 'Pintor', project_ids: [fcOutra] })).data : null;
  const fcEo = fcOutra ? (await fcAna('POST', '/field/workers', { name: 'Empreiteiro Outra Obra Teste FC', kind: 'empreiteiro', project_ids: [fcOutra] })).data : null;
  ok(!fcEo || (await fcAna('POST', '/field/contracts', { project_id: 2, worker_id: fcEo.id, service: 'x', total: 10 })).status === 400, 'empreitada só com empreiteiro ligado à obra (ou sem obra definida)');
  const fcWu = (await fcAna('PUT', `/field/workers/${fcW2.id}`, { name: 'Carpinteiro Obra 2 Teste FC', role: 'Carpinteiro', active: 1 })).data;
  ok(fcWu.project_ids.includes(2), 'editar sem mandar as obras mantém as obras do profissional');
  ok((await fcAna('POST', '/field/contracts', { project_id: 2, worker_id: fcP.id, service: 'x', total: 10 })).status === 400, 'empreitada exige um empreiteiro');
  const fcC = (await fcAna('POST', '/field/contracts', { project_id: 2, worker_id: fcE.id, service: 'Pintura teste', total: 5000 })).data;
  ok(fcC.measured_pct === 0 && fcC.balance === 5000, 'empreitada cadastrada com saldo integral');
  const fcC2 = (await fcAna('POST', '/field/contracts', { project_id: 2, worker_id: fcE.id, service: 'Reboco teste', total: 1000 })).data;
  const fcC2p = (await fcAna('PUT', `/field/contracts/${fcC2.id}`, { worker_id: fcE.id, service: 'Reboco teste', total: 1000, status: 'paralisada' })).data;
  ok(fcC2.status === 'andamento' && fcC2p.status === 'paralisada', 'empreitada nasce em andamento e pode ser paralisada');
  ok((await fcJul('POST', '/field/contracts', { project_id: 2, worker_id: fcE.id, service: 'y', total: 1 })).status === 403, 'só a seção cadastra empreitada');
  ok((await fcCam('POST', '/field/sheets', { project_id: 2, start_date: '2026-09-07', end_date: '2026-09-13' })).status === 403, 'colaborador não cria folha na obra');
  ok((await fcJul('POST', '/field/sheets', { project_id: 2, start_date: '2026-09-07', end_date: '2026-10-20' })).status === 400, 'período da folha até 31 dias');
  const fcS = (await fcJul('POST', '/field/sheets', { project_id: 2, start_date: '2026-09-07', end_date: '2026-09-13' })).data;
  ok(fcS.code === 'FC-01' && fcS.days.length === 7 && fcS.can.edit && !fcS.can.close, 'responsável cria a folha FC-01 (período livre), sem poder fechar');
  ok(fcS.available_contracts.some(c => c.id === fcC.id) && !fcS.available_contracts.some(c => c.id === fcC2.id), 'só empreitada em andamento aparece para medir');
  ok(fcS.available_workers.some(w => w.id === fcW2.id) && fcS.available_workers.some(w => w.id === fcP.id) && (!fcWo || !fcS.available_workers.some(w => w.id === fcWo.id)), 'na folha aparecem os profissionais da obra e os sem obra definida, não os de outra obra');
  // Check-list: equipe necessária do item (profissional ou só a função), dias, valor do item e total
  ok((await fcJul('POST', '/field/roles', { name: 'Pintor Teste', daily_rate: 150 })).status === 403, 'funções e diárias genéricas: só a seção Folha de Campo cadastra');
  const ctRole = (await fcAna('POST', '/field/roles', { name: 'Pintor Teste', daily_rate: '150' })).data.roles.find(r => r.name === 'Pintor Teste');
  ok(ctRole?.daily_rate === 150 && (await fcAna('POST', '/field/roles', { name: 'pintor teste' })).status === 400, 'função cadastrada com diária genérica; nome repetido recusado');
  const ctOptA = (await fcAna('GET', '/projects/2/checklist-team')).data, ctOptJ = (await fcJul('GET', '/projects/2/checklist-team')).data;
  ok(ctOptA.can_see_cost && ctOptA.workers.find(w => w.id === fcP.id)?.rate === 180 && ctOptA.roles.find(r => r.name === 'Pintor Teste')?.rate === 150, 'opções da equipe trazem as diárias para a seção Folha de Campo');
  ok(!ctOptJ.can_see_cost && ctOptJ.workers.some(w => w.id === fcP.id) && !JSON.stringify(ctOptJ).includes('"rate"'), 'sem a seção Folha de Campo: vê pessoas e funções, sem diárias');
  const ctBase = { project_id: 2, task_type: 'checklist', title: 'CL equipe', photo_rule: 'livre', due_date: '2099-06-01' };
  ok((await fcAna('POST', '/tasks', { ...ctBase, items: [{ text: 'X', team: [{ worker_id: fcE.id, days: 1 }] }] })).status === 400, 'empreiteiro não entra na equipe por diárias');
  ok((await fcAna('POST', '/tasks', { ...ctBase, items: [{ text: 'X', team: [{ role: 'Inexistente', days: 1 }] }] })).status === 400, 'função não cadastrada é recusada');
  ok((await fcAna('POST', '/tasks', { ...ctBase, items: [{ text: 'X', team: [{ role: 'Pintor Teste', days: 0 }] }] })).status === 400, 'dias da equipe precisam ser maiores que zero');
  const ctTask = (await fcAna('POST', '/tasks', { ...ctBase, items: [
    { text: 'Com profissional e função', start_date: '2099-05-01', duration_days: 5, team: [{ worker_id: fcP.id, days: 3 }, { role: 'Pintor Teste', qty: 2, days: '1,5' }] },
    { text: 'Só função', team: [{ role: 'Pintor Teste', qty: 1, days: 2 }] },
    { text: 'Sem equipe' }] })).data;
  const ctId = ctTask.id;
  const ctGet = async who => (await who('GET', `/tasks/${ctId}`)).data.checklist;
  let ctA = await ctGet(fcAna);
  ok(ctA.items[0].cost === 990 && ctA.items[0].team.length === 2 && ctA.items[1].cost === 300 && ctA.items[2].cost === 0, 'valor do item = quantidade × dias × diária (profissional e função)');
  ok(ctA.cost.total === 1290 && ctA.cost.items === 2 && ctA.items[0].due_date === '2099-05-06', 'total do check-list soma os itens; prazo do item em dias');
  const ctJul = await ctGet(fcJul);
  ok(ctJul.items[0].team.length === 2 && ctJul.items[0].team[0].days === 3 && !ctJul.can_see_cost && !/"(rate|value|cost)"/.test(JSON.stringify(ctJul)), 'sem a seção Folha de Campo: vê equipe e dias, nenhum valor');
  // Item em aberto acompanha a diária; Conforme guarda o valor; N/A sai do total
  await fcAna('PUT', `/field/roles/${ctRole.id}`, { name: 'Pintor Teste', daily_rate: 200 });
  ctA = await ctGet(fcAna);
  ok(ctA.items[1].cost === 400 && ctA.items[0].cost === 1140, 'item em aberto acompanha a diária atual');
  await fcAna('POST', `/tasks/${ctId}/items/${ctA.items[1].id}/answer`, { result: 'conforme' });
  await fcAna('PUT', `/field/roles/${ctRole.id}`, { name: 'Pintor Teste', daily_rate: 300 });
  ctA = await ctGet(fcAna);
  ok(ctA.items[1].cost === 400 && ctA.cost.done === 400 && ctA.items[0].cost === 1440, 'item Conforme mantém o valor da época');
  await fcAna('POST', `/tasks/${ctId}/items/${ctA.items[2].id}/answer`, { result: 'na' });
  const ctItem0 = ctA.items[0].id;
  const ctPatch = await fcAna('PATCH', `/tasks/${ctId}/items/${ctItem0}`, { team: [{ role: 'Pintor Teste', qty: 1, days: 1 }] });
  ctA = ctPatch.data.checklist;
  ok(ctA.items[0].cost === 300 && ctA.items[0].team.length === 1, 'equipe do item pode ser alterada');
  ok(!/R$|300/.test(JSON.stringify(ctPatch.data.history?.filter(h => /Item do check-list alterado/.test(h.action || h.title || '')) || [])), 'histórico da equipe não mostra valores');
  await fcAna('POST', `/tasks/${ctId}/items/${ctA.items[0].id}/answer`, { result: 'na' });
  ctA = await ctGet(fcAna);
  ok(ctA.cost.total === 400 && ctA.cost.na === 300, 'item N/A fica fora do total');
  ok((await fcAna('DELETE', `/field/roles/${ctRole.id}`)).status === 400, 'função em uso na equipe de um item não pode ser excluída');
  await fcAna('PUT', `/field/roles/${ctRole.id}`, { name: 'Pintor Teste 2', daily_rate: 300 });
  ctA = await ctGet(fcAna);
  ok(ctA.items[1].team[0].role === 'Pintor Teste 2', 'renomear a função acompanha a equipe dos itens');
  // Programação do profissional: pendências da função, tempo do período, sequência e limite
  await fcAna('POST', '/field/roles', { name: 'Pedreiro', daily_rate: 200 }).catch(() => null);
  const cplT = (await fcAna('POST', '/tasks', { ...ctBase, title: 'CL programação', items: [
    { text: 'P1', team: [{ role: 'Pedreiro', qty: 2, days: 2 }] },
    { text: 'P2', team: [{ role: 'Pedreiro', days: 3 }] },
    { text: 'P3', team: [{ role: 'Pedreiro', days: 4 }] },
    { text: 'P4 outra função', team: [{ role: 'Pintor Teste 2', days: 1 }] }] })).data.id;
  // Semana de 5 dias úteis sem feriado (segunda a sexta)
  const cplPer = { start: '2099-03-02', end: '2099-03-06' };
  const cplGet = (who, q = '') => who('GET', `/tasks/${cplT}/plan?worker=${fcP.id}${q}`);
  let cpl = (await cplGet(fcAna)).data;
  ok(cpl.pending.length === 3 && cpl.pending.every(i => i.fits) && cpl.capacity === null, 'programação: pendências da função do profissional, sem limite sem período');
  ok(cpl.pending[0].value === 360 && !/"(rate|value)"/.test(JSON.stringify((await cplGet(fcJul)).data)), 'programação: valores só para a seção Folha de Campo');
  const cplQ = `&de=${cplPer.start}&ate=${cplPer.end}`;
  cpl = (await cplGet(fcAna, cplQ)).data;
  const cplDays = cpl.capacity.available;
  ok(cplDays >= 1 && cpl.capacity.remaining === cplDays, 'programação: período começa com todo o tempo livre');
  const cplLink = (id, per = cplPer, who = fcAna) => who('POST', `/tasks/${cplT}/plan/link`, { worker_id: fcP.id, item_id: id, ...per });
  const [cplI1, cplI2, cplI3] = cpl.pending.map(i => i.id);
  const cplA = await cplLink(cplI1);
  ok(cplA.status === 200 && cplA.data.capacity.remaining === cplDays - 2 && cplA.data.sequence[0].id === cplI1 && cplA.data.sequence[0].start_date === '2099-03-02', 'vincular consome o tempo e agenda o item no início do período');
  const cplTask1 = (await fcAna('GET', `/tasks/${cplT}`)).data.checklist.items.find(i => i.id === cplI1);
  ok(cplTask1.team.some(e => e.worker_id === fcP.id) && cplTask1.team.some(e => !e.worker_id && e.role === 'Pedreiro' && e.qty === 1), 'vincular troca uma vaga da função pelo profissional');
  const cplB = await cplLink(cplI2);
  ok(cplB.status === 200 && cplB.data.sequence[1].start_date > cplB.data.sequence[0].due_date, 'o próximo item começa depois do anterior');
  const cplDeps = (await fcAna('GET', `/tasks/${cplT}`)).data.checklist.item_deps?.[cplI2]?.predecessors || [];
  ok(cplDeps.some(p => p.key === `i:${cplI1}`), 'vincular liga o item ao anterior da sequência');
  ok(cplB.data.capacity.remaining === 0 && cplB.data.pending.find(i => i.id === cplI3).fits === false, 'tempo esgotado: o item seguinte fica bloqueado');
  const cplNo = await cplLink(cplI3);
  ok(cplNo.status === 400 && /Ultrapassa/.test(cplNo.data.error), 'servidor recusa item que ultrapassa o período');
  ok((await cplLink(cplI3, {}, fcCam)).status >= 400, 'quem não gerencia o check-list não vincula');
  const cplSem = await cplLink(cplI3, {});
  ok(cplSem.status === 200 && cplSem.data.capacity === null && cplSem.data.sequence.length === 3 && !cplSem.data.sequence[2].due_date, 'sem período não há limite e as datas não mudam');
  const cplU = await fcAna('POST', `/tasks/${cplT}/plan/unlink`, { worker_id: fcP.id, item_id: cplI2, ...cplPer });
  const cplDepsAfter = (await fcAna('GET', `/tasks/${cplT}`)).data.checklist.item_deps?.[cplI3]?.predecessors || [];
  ok(cplU.status === 200 && cplU.data.sequence.map(i => i.id).join() === [cplI1, cplI3].join() && cplU.data.pending.some(i => i.id === cplI2) && cplDepsAfter.some(p => p.key === `i:${cplI1}`), 'tirar da sequência devolve a vaga e religa os vizinhos');
  // Só o dia de início: define as datas a partir dele, sem limite; a sequência pode ser movida para outro dia
  const cplStart = (await cplGet(fcAna, '&de=2099-04-06')).data;
  ok(cplStart.capacity === null && cplStart.pending.every(i => i.fits) && cplStart.schedule.first_free === '2099-04-06' && cplStart.schedule.can_reschedule, 'só o dia de início: sem limite e oferece reprogramar');
  const cplS1 = await cplLink(cplI2, { start: '2099-04-06' });
  ok(cplS1.status === 200 && cplS1.data.sequence[1].id === cplI3 && cplS1.data.sequence[1].start_date === '2099-04-06' && cplS1.data.sequence.at(-1).id === cplI2 && cplS1.data.sequence.at(-1).start_date === '2099-04-13', 'com o dia de início, itens sem data entram primeiro e a sequência pula o feriado');
  const cplRe = (body) => fcAna('POST', `/tasks/${cplT}/plan/reschedule`, { worker_id: fcP.id, ...body });
  ok((await cplRe({ start: '2099-03-09', end: '2099-03-10' })).status === 400, 'reprogramar recusa o que não cabe até a data final');
  const cplRe2 = await cplRe({ start: '2099-03-09' });
  ok(cplRe2.status === 200 && cplRe2.data.sequence[0].start_date === '2099-03-09' && cplRe2.data.sequence[1].start_date > cplRe2.data.sequence[0].due_date && !cplRe2.data.schedule.can_reschedule, 'reprogramar move a sequência para o novo dia de início');
  // Alterar o prazo: muda dias, valor e término; os seguintes se ajustam; o que não cabe é recusado
  const cplD = body => fcAna('POST', `/tasks/${cplT}/plan/days`, { worker_id: fcP.id, ...body });
  ok((await cplD({ item_id: cplI1, days: 0 })).status === 400, 'prazo precisa ser maior que zero');
  const cplD1 = await cplD({ item_id: cplI1, days: '3' });
  const cplS = cplD1.data.sequence;
  ok(cplD1.status === 200 && cplS[0].days === 3 && cplS[0].value === 540 && cplS[0].start_date === '2099-03-09' && cplS[0].due_date === '2099-03-11' && cplS[1].start_date === '2099-03-12', 'alterar o prazo muda valor e término, e o item seguinte se ajusta');
  const cplD2 = await cplD({ item_id: cplI3, days: 30, start: '2099-03-09', end: '2099-03-20' });
  ok(cplD2.status === 400 && /Ultrapassa/.test(cplD2.data.error), 'prazo que passa da data final é recusado');
  ok((await cplGet(fcAna)).data.sequence[1].days === 4, 'prazo recusado não altera nada');
  await fcAna('POST', `/tasks/${cplT}/plan/unlink`, { worker_id: fcP.id, item_id: cplI2 });
  const cplD3 = await cplD({ item_id: cplI2, days: '1,5' });
  ok(cplD3.status === 200 && cplD3.data.pending.find(i => i.id === cplI2).days === 1.5, 'prazo também pode ser alterado nas pendências');
  ok((await fcCam('POST', `/tasks/${cplT}/plan/days`, { worker_id: fcP.id, item_id: cplI2, days: 2 })).status >= 400, 'quem não gerencia o check-list não altera o prazo');
  const cplView = (await fcJul('GET', `/tasks/${cplT}`)).data.checklist.items;
  const cplRow = cplView.find(i => i.id === cplI1).team.find(e => e.worker_id === fcP.id);
  ok(cplRow.plan_seq >= 1 && cplRow.name && cplRow.value === undefined, 'equipe do item traz a ordem da sequência para o relatório por profissional, sem valores');
  // Intervalo entre dois itens: empurra os seguintes, consome o período e aparece na equipe do item
  const cplGap = body => fcAna('POST', `/tasks/${cplT}/plan/gap`, { worker_id: fcP.id, ...body });
  const cplG0 = (await cplGet(fcAna)).data.sequence;
  ok((await cplGap({ item_id: cplG0[0].id, gap_days: 2 })).status === 400, 'o primeiro item não tem intervalo: ele começa no dia de início');
  ok((await cplGap({ item_id: cplG0[1].id, gap_days: -1 })).status === 400, 'intervalo inválido é recusado');
  const cplG1 = await cplGap({ item_id: cplG0[1].id, gap_days: 2 });
  ok(cplG1.status === 200 && cplG1.data.sequence[1].gap_days === 2 && cplG1.data.sequence[1].start_date === '2099-03-16', 'intervalo de 2 dias úteis empurra o item (quarta 11 → segunda 16)');
  const cplGd = (await fcAna('GET', `/tasks/${cplT}`)).data.checklist;
  ok(cplGd.items.find(i => i.id === cplG0[1].id).team.find(e => e.worker_id === fcP.id).plan_gap === 2 && cplGd.item_deps[cplG0[1].id].predecessors.some(p => p.lag_days === 2), 'intervalo fica na equipe do item e na folga da dependência');
  const cplGL = (await cplGet(fcAna, '&de=2099-03-09&ate=2099-03-27')).data;
  ok(cplGL.capacity.gaps === 2, 'intervalo aparece no consumo do período');
  const cplGN = await cplGap({ item_id: cplG0[1].id, gap_days: 30, start: '2099-03-09', end: '2099-03-27' });
  ok(cplGN.status === 400 && /Ultrapassa/.test(cplGN.data.error), 'intervalo que passa da data final é recusado');
  ok((await cplGet(fcAna)).data.sequence[1].gap_days === 2, 'intervalo recusado não altera nada');
  const cplG3 = await cplGap({ item_id: cplG0[1].id, gap_days: 0 });
  ok(cplG3.status === 200 && cplG3.data.sequence[1].start_date === '2099-03-12' && cplG3.data.sequence[1].gap_days === 0, 'intervalo 0 tira o intervalo e o item volta');
  // Atividade sem data recebe as datas pelo dia de início; quem já tem data não muda
  const cplF = (await fcAna('POST', '/tasks', { ...ctBase, title: 'CL sem data', items: [{ text: 'F1', team: [{ role: 'Pedreiro', days: 2 }] }, { text: 'F2', team: [{ role: 'Pedreiro', days: 1 }] }] })).data.id;
  const cplFi = (await fcAna('GET', `/tasks/${cplF}/plan?worker=${fcP.id}`)).data.pending.map(i => i.id);
  const cplFl = (id, per) => fcAna('POST', `/tasks/${cplF}/plan/link`, { worker_id: fcP.id, item_id: id, ...per });
  await cplFl(cplFi[0], { start: '2099-06-01' });
  const cplF0 = (await cplFl(cplFi[1], {})).data.sequence;
  ok(cplF0[0].start_date === '2099-06-01' && !cplF0[1].due_date, 'vinculado sem dia de início fica sem data');
  ok((await fcAna('GET', `/tasks/${cplF}/plan?worker=${fcP.id}&de=0202-05-04`)).status === 400, 'data com ano incompleto não vira agenda');
  ok((await fcAna('GET', `/tasks/${cplF}/plan?worker=${fcP.id}&de=2099-06-01`)).data.schedule.undated === 1, 'tela sabe quantas atividades estão sem data');
  const cplF1 = await fcAna('POST', `/tasks/${cplF}/plan/reschedule`, { worker_id: fcP.id, only_undated: true, start: '2099-06-01' });
  ok(cplF1.status === 200 && cplF1.data.sequence[0].start_date === '2099-06-01' && cplF1.data.sequence[0].due_date === '2099-06-02' && cplF1.data.sequence[1].start_date === '2099-06-03' && cplF1.data.schedule.undated === 0, 'só a atividade sem data recebe as datas; a outra fica onde está');
  await fcAna('POST', `/tasks/${cplF}/cancel`, { reason: 'teste da programação' }).catch(() => null);
  // Compromisso em outro check-list da obra consome o período
  const cplOther = (await fcAna('POST', '/tasks', { ...ctBase, title: 'CL outro', items: [{ text: 'Outro', start_date: '2099-03-02', due_date: '2099-03-03', team: [{ worker_id: fcP.id, days: 2 }] }] })).data.id;
  const cplOut = (await cplGet(fcAna, cplQ)).data;
  ok(cplOut.capacity.others === 2 && cplOut.others.some(o => o.title === 'Outro'), 'itens em outros check-lists da obra consomem o período');
  // Compromisso de outro check-list no meio da sequência: o início é adiado e a tela avisa
  const cplPush = (await fcAna('POST', '/tasks', { ...ctBase, title: 'CL outro 2', items: [{ text: 'Outro 2', start_date: '2099-03-12', due_date: '2099-03-13', team: [{ worker_id: fcP.id, days: 2 }] }] })).data.id;
  const cplPr = (await fcAna('POST', `/tasks/${cplT}/plan/reschedule`, { worker_id: fcP.id, start: '2099-03-09' })).data.sequence;
  ok(cplPr[1].start_date === '2099-03-16' && cplPr[1].pushed_days === 2, 'início adiado por compromisso em outro check-list fica indicado');
  await fcAna('POST', `/tasks/${cplPush}/cancel`, { reason: 'teste da programação' }).catch(() => null);
  await fcAna('POST', `/tasks/${cplOther}/cancel`, { reason: 'teste da programação' }).catch(() => null);
  // Cartão do check-list: pessoas envolvidas (profissional 1x; função pela maior quantidade) e valor total (só Folha de Campo)
  const ctCard = (await fcAna('POST', '/tasks', { ...ctBase, title: 'CL cartão', items: [
    { text: 'A', team: [{ worker_id: fcP.id, days: 1 }, { role: 'Pintor Teste 2', qty: 2, days: 1 }] },
    { text: 'B', team: [{ worker_id: fcP.id, days: 1 }, { role: 'Pintor Teste 2', qty: 3, days: 1 }] }] })).data;
  const ctCardOf = async who => (await who('GET', '/projects/2')).data.checklists.find(c => c.id === ctCard.id);
  const ctCA = await ctCardOf(fcAna), ctCJ = await ctCardOf(fcJul);
  ok(ctCA.people === 4 && ctCA.cost === 1860, 'cartão: pessoas sem contar em dobro e valor total do check-list');
  ok(ctCJ.people === 4 && ctCJ.cost === undefined && ctCJ.cost_missing === undefined, 'cartão: sem a seção Folha de Campo vê as pessoas, sem o valor');
  const ctDup = (await fcAna('POST', `/tasks/${ctId}/duplicate`, { title: 'CL equipe cópia' })).data;
  ok((await fcAna('GET', `/tasks/${ctDup.id}`)).data.checklist.items[1].team[0].role === 'Pintor Teste 2', 'duplicar o check-list leva a equipe por função');
  const fcOv = (await fcJul('GET', '/field/sheets')).data.overview;
  const fcOv2 = fcOv.find(o => o.id === 2);
  ok(fcOv2 && fcOv2.sheets >= 1 && fcOv2.open >= 1 && fcOv2.last?.code && fcOv2.workers >= 1 && fcOv2.total === undefined, 'entrada por obra: resumo de cada obra (sem valores para quem não tem a seção)');
  const fcOvA = (await fcAna('GET', '/field/sheets?obra=2')).data.overview;
  ok(fcOvA.length === 1 && fcOvA[0].id === 2 && typeof fcOvA[0].total === 'number' && typeof fcOvA[0].pending === 'number', 'resumo da obra com valores para a seção Folha de Campo');
  const fcDays = { '2026-09-07': 1, '2026-09-08': 1, '2026-09-09': 1, '2026-09-10': 1, '2026-09-11': 1 };
  const fcNew = (await fcJul('PUT', `/field/sheets/${fcS.id}`, { people: [{ worker_id: fcP.id, days: fcDays, service: 'Serviço digitado teste' }] })).data;
  ok(fcNew.people[0].service === 'Serviço digitado teste' && fcNew.services.includes('Serviço digitado teste'), 'serviço digitado (fora da lista) é gravado e entra na lista da obra');
  const fcJs = (await fcJul('PUT', `/field/sheets/${fcS.id}`, { activities: 'Atividade teste', people: [
    { worker_id: fcP.id, days: fcDays, service: 'Alvenaria' },
    { worker_id: fcH.id, days: { ...fcDays, '2026-09-11': 0.5 }, service: 'Alvenaria', client_paid: 999 }],
    contracts: [{ contract_id: fcC.id, pct: 40 }] })).data;
  ok(fcJs.totals.diarias === 9.5 && fcJs.people.every(e => e.rate === undefined && e.total === undefined && e.pix === undefined) && fcJs.contracts[0].amount === undefined, 'responsável lança diárias (½ inclusive) e % sem ver valores');
  ok((await fcJul('PUT', `/field/sheets/${fcS.id}`, { people: [{ worker_id: fcP.id, days: { '2026-09-20': 1 } }] })).status === 400, 'diária fora do período é recusada');
  const fcA1 = (await fcAna('GET', `/field/sheets/${fcS.id}`)).data;
  ok(fcA1.people.find(e => e.worker_id === fcH.id).client_paid === 0, 'quem não tem a seção não grava pago pelo cliente');
  const fcA2 = (await fcAna('PUT', `/field/sheets/${fcS.id}`, { people: fcA1.people.map(e => ({ worker_id: e.worker_id, days: e.days, service: e.service, ...(e.worker_id === fcH.id ? { client_paid: 100, adjust: -20, adjust_note: 'Adiantamento teste' } : {}) })),
    contracts: [{ contract_id: fcC.id, pct: 40 }] })).data;
  const fcPe = fcA2.people.find(e => e.worker_id === fcP.id), fcHe = fcA2.people.find(e => e.worker_id === fcH.id);
  ok(fcPe.total === 900 && fcHe.gross === 495 && fcHe.total === 475 && fcHe.company === 375, 'valor = diárias × diária + ajuste; empresa paga o valor menos o cliente');
  // Medição do terceiro (BM) x folhas: valor medido, BM anexado e comparação (pago a mais / a menos)
  ok((await fcJul('GET', '/field/measurements?obra=2')).status === 403, 'medição do terceiro: só a seção Folha de Campo vê');
  const fmTot = fcA2.totals.total;
  const fmPdf = 'data:application/pdf;base64,' + Buffer.from('%PDF-1.4\n% BM ficticio de teste\n%%EOF\n').toString('base64');
  ok((await fcAna('POST', '/field/measurements', { project_id: 2, ref_date: '2026-09-15', amount: 10, files: [{ data: tinyPng(), name: 'bm.png' }] })).status === 400, 'BM precisa ser PDF (imagem é recusada)');
  const fmC = await fcAna('POST', '/field/measurements', { project_id: 2, supplier: 'Terceiro Exemplo', ref_date: '2026-09-15', amount: fmTot + 500, sheet_ids: [fcS.id], files: [{ data: fmPdf, name: 'bm-teste.pdf' }] });
  const fmM = fmC.data.measurements?.find(x => x.id === fmC.data.id);
  ok(fmC.status === 201 && fmM.sheets.length === 1 && fmM.sheets_total === fmTot && fmM.diff === 500 && fmM.result === 'pago_menos' && fmM.files.length === 1, 'medição lançada com BM: medido acima da folha = pago a menos');
  ok((await fcAna('GET', `/field-measurement-files/${fmM.files[0].id}`)).status === 200 && (await fcJul('GET', `/field-measurement-files/${fmM.files[0].id}`)).status === 403, 'BM abre só para a seção Folha de Campo');
  ok((await fcAna('POST', '/field/measurements', { project_id: 2, ref_date: '2026-09-20', amount: 10, sheet_ids: [fcS.id] })).status === 400, 'a mesma folha não entra em duas medições');
  ok((await fcAna('POST', '/field/measurements', { project_id: 2, ref_date: '2026-09-20', amount: 0 })).status === 400, 'medição exige o valor');
  const fmU = (await fcAna('PUT', `/field/measurements/${fmM.id}`, { supplier: 'Terceiro Exemplo', ref_date: '2026-09-15', amount: fmTot - 300, sheet_ids: [fcS.id] })).data.measurements.find(x => x.id === fmM.id);
  ok(fmU.diff === -300 && fmU.result === 'pago_mais' && fmU.files.length === 1, 'folha acima do medido = pago a mais (e o BM continua anexado)');
  const fmL = (await fcAna('GET', '/field/measurements?obra=2')).data;
  ok(fmL.totals.measured === fmTot - 300 && fmL.totals.covered === fmTot && fmL.totals.diff === -300 && fmL.sheets.find(s => s.id === fcS.id).measurement_id === fmM.id && fmL.totals.paid_more === 300 && fmL.totals.left_over === 0, 'resumo da obra: medido x folhas cobertas, pago a mais e sobrando');
  // Dívidas anteriores: com motivo, separadas por tipo; entram nos resumos, na medição e em Pagamentos
  ok((await fcJul('GET', '/field/debts?obra=2')).status === 403, 'dívidas anteriores: só a seção Folha de Campo vê');
  ok((await fcAna('POST', '/field/debts', { project_id: 2, kind: 'empresa_deve', worker_id: fcP.id, origin_date: '2026-08-10', amount: 300 })).status === 400, 'dívida exige o motivo');
  ok((await fcAna('POST', '/field/debts', { project_id: 2, kind: 'empresa_deve', origin_date: '2026-08-10', amount: 300, reason: 'x' })).status === 400, 'dívida da empresa/profissional exige o profissional');
  ok((await fcAna('POST', '/field/debts', { project_id: 2, kind: 'pago_mais', origin_date: '2026-08-10', amount: 10, reason: 'x', files: [{ data: tinyPng(), name: 'c.png' }] })).status === 400, 'comprovante da dívida precisa ser PDF');
  const fdA = (await fcAna('POST', '/field/debts', { project_id: 2, kind: 'empresa_deve', worker_id: fcP.id, origin_date: '2026-08-10', amount: 300, reason: 'Diárias de agosto pagas em parte (teste)', files: [{ data: fmPdf, name: 'comprovante.pdf' }] })).data;
  const fdB = (await fcAna('POST', '/field/debts', { project_id: 2, kind: 'profissional_deve', worker_id: fcH.id, origin_date: '2026-08-12', amount: 50, reason: 'Adiantamento (teste)' })).data;
  const fdC = (await fcAna('POST', '/field/debts', { project_id: 2, kind: 'pago_mais', worker_id: fcP.id, origin_date: '2026-08-15', amount: 120, reason: 'Pago a mais antes do sistema (teste)' })).data;
  ok(fdA.totals.empresa_deve === 300 && fdC.totals.profissional_deve === 50 && fdC.totals.pago_mais === 120 && fdC.debts.find(d => d.id === fdC.id).worker_id === null && fdA.debts.find(d => d.id === fdA.id).files.length === 1, 'dívidas lançadas por tipo (pago a mais anterior sem profissional) e com comprovante');
  ok((await fcAna('GET', `/field-debt-files/${fdA.debts.find(d => d.id === fdA.id).files[0].id}`)).status === 200, 'comprovante da dívida abre para a seção');
  ok((await fcAna('GET', '/field/measurements?obra=2')).data.totals.paid_more_prior === 120, 'pago a mais anterior entra no saldo da medição (discriminado)');
  const fdPay = (await fcAna('GET', '/field/payments?obra=2&pagos=1')).data;
  const fdPP = fdPay.people.find(p => p.worker_id === fcP.id), fdPH = fdPay.people.find(p => p.worker_id === fcH.id);
  ok(fdPP.debt === 300 && fdPP.debts.length === 1 && fdPH.debt === -50 && fdPay.totals.debt_owed === 300 && fdPay.totals.debt_due === 50 && !fdPP.items.some(i => String(i.line).startsWith('d')), 'Pagamentos: dívida anterior separada por pessoa (+ empresa deve, − deve à empresa), fora do Marcar pago');
  ok((await fcAna('GET', '/field/sheets?obra=2')).data.overview[0].debts.empresa_deve === 300, 'resumo da obra traz as dívidas anteriores em aberto');
  ok(fdPH.debt_due === 50 && fdPH.debt_owed === 0 && fdPP.debt_owed === 300, 'Pagamentos: coluna do que o profissional deve à empresa (adiantamento) separada do que a empresa deve');
  const fdAn = (await fcAna('GET', '/field/analysis?obra=2')).data;
  ok(fdAn.totals.debts.empresa_deve === 300 && fdAn.totals.debts.profissional_deve === 50 && fdAn.obras[0].meas.prior === 120 && fdAn.obras[0].debts.pago_mais === 120, 'Resumo e análise: medição do terceiro e dívidas anteriores por obra');
  const fdS = (await fcAna('POST', `/field/debts/${fdA.id}/settle`, { settled_date: '2026-09-01', settled_note: 'Pago em dinheiro (teste)' })).data;
  ok(fdS.debts.find(d => d.id === fdA.id).status === 'quitada' && fdS.totals.empresa_deve === 0 && fdS.totals.settled === 300, 'quitar a dívida tira dos totais em aberto');
  ok((await fcAna('GET', '/field/payments?obra=2')).data.people.find(p => p.worker_id === fcP.id)?.debt !== 300, 'dívida quitada sai do a receber em Pagamentos');
  ok((await fcAna('POST', `/field/debts/${fdA.id}/settle`, { settled: false })).data.totals.empresa_deve === 300, 'reabrir a dívida volta para em aberto');
  for (const id of [fdA.id, fdB.id, fdC.id]) await fcAna('DELETE', `/field/debts/${id}`);
  ok((await fcAna('GET', '/field/debts?obra=2')).data.debts.length === 0, 'dívidas excluídas');
  ok((await fcAna('DELETE', `/field/measurements/${fmM.id}/files/${fmM.files[0].id}`)).data.measurements.find(x => x.id === fmM.id).files.length === 0, 'BM removido da medição');
  ok((await fcAna('DELETE', `/field/measurements/${fmM.id}`)).data.measurements.length === 0 && (await fcAna('GET', `/field/sheets/${fcS.id}`)).data.totals.total === fmTot, 'excluir a medição não mexe na folha');
  ok(fcA2.contracts[0].amount === 2000 && fcA2.contracts[0].after_pct === 40 && fcA2.totals.total === 3375 && fcA2.totals.company === 3275, 'empreitada medida em % do contrato; totais da folha');
  const fcS2 = (await fcJul('POST', '/field/sheets', { project_id: 2, start_date: '2026-09-14', end_date: '2026-09-20' })).data;
  ok(fcS2.code === 'FC-02' && fcS2.people.length === 2 && fcS2.people.find(e => e.worker_id === fcP.id).service === 'Alvenaria', 'nova folha começa com as pessoas e serviços da anterior');
  ok((await fcJul('PUT', `/field/sheets/${fcS2.id}`, { contracts: [{ contract_id: fcC.id, pct: 70 }] })).status === 400, 'empreitada não passa de 100% medido');
  const fcS2b = (await fcJul('PUT', `/field/sheets/${fcS2.id}`, { contracts: [{ contract_id: fcC.id, pct: 60 }] })).data;
  ok(fcS2b.contracts[0].before_pct === 40 && fcS2b.contracts[0].after_pct === 100 && fcS2b.contracts[0].balance_pct === 0, 'acumulado e saldo da empreitada entre as folhas');
  ok((await fcJul('POST', `/field/sheets/${fcS.id}/close`, {})).status === 403, 'sem a seção não fecha a folha');
  const fcCl = (await fcAna('POST', `/field/sheets/${fcS.id}/close`, { pay_date: '2026-09-18', payer: 'empresa' })).data;
  ok(fcCl.status === 'fechada' && fcCl.generated && fcCl.payment?.amount === 3275 && fcCl.payment.due_date === '2026-09-18' && fcCl.payment.status === 'pendente', 'fechar gera o pagamento (parte da empresa) no Financeiro');
  const fcObl = (await fcAna('GET', '/finance/obligations')).data;
  const fcOb = (Array.isArray(fcObl) ? fcObl : fcObl.obligations || []).find(o => /Folha de Campo PRJ-002 FC-01/.test(o.title));
  ok(fcOb && /pix-ficticio-1/.test(fcOb.notes || '') && /Empreiteiro Teste FC/.test(fcOb.notes || ''), 'pagamento com a lista de PIX por pessoa e empreiteiro');
  ok(!(await fcAna('GET', '/payroll/months')).data.finance_candidates.some(c => /Folha de Campo/.test(c.title)), 'pagamento da Folha de Campo não vira folha pré-lançada da Folha Administrativa');
  ok((await fcAna('PUT', `/field/sheets/${fcS.id}`, { activities: 'x' })).status === 400, 'folha fechada não aceita alteração');
  await fcAna('PUT', `/field/workers/${fcP.id}`, { name: 'Pedreiro Teste FC', kind: 'diarista', role: 'Pedreiro', daily_rate: 300, active: 1 });
  ok((await fcAna('GET', `/field/sheets/${fcS.id}`)).data.people.find(e => e.worker_id === fcP.id).total === 900, 'folha fechada mantém a diária congelada');
  ok((await fcJul('POST', `/field/sheets/${fcS.id}/reopen`)).status === 403 && (await fcJul('DELETE', `/field/sheets/${fcS.id}`)).status === 400, 'sem a seção não reabre; folha fechada não é excluída');
  const fcRe = (await fcAna('POST', `/field/sheets/${fcS.id}/reopen`)).data;
  ok(fcRe.status === 'aberta' && !fcRe.payment && fcRe.people.find(e => e.worker_id === fcP.id).total === 1500, 'reabrir remove o pagamento pendente e volta aos valores do cadastro');
  const fcCl2 = (await fcAna('POST', `/field/sheets/${fcS.id}/close`, { pay_date: '2026-09-18', payer: 'empresa' })).data;
  const fcSum = (await fcAna('GET', '/field/summary?obra=2')).data;
  const fcSumP = fcSum.workers.find(w => w.worker_id === fcP.id);
  ok(fcSum.sheets === 2 && fcSumP.diarias === 5 && fcSumP.company_pending === 1500 && fcSum.totals.pending === fcCl2.payment.amount && fcSum.contracts.find(c => c.id === fcC.id).measured_pct === 100, 'consolidado da obra: diárias, a pagar e empreitada');
  ok((await fcJul('GET', '/field/summary?obra=2')).status === 403, 'consolidado com valores só para a seção');
  // Contrato de mão de obra: encontro de contas (medição do fornecedor × pago na folha), aditivos e retrabalhos
  {
    const lcT1 = (await fcAna('GET', `/field/sheets/${fcS.id}`)).data.totals.total, lcT2 = (await fcAna('GET', `/field/sheets/${fcS2.id}`)).data.totals.total;
    ok((await fcJul('GET', '/field/labor?obra=2')).status === 403 && (await fcJul('PUT', '/field/labor', { project_id: 2, supplier: 'X', total: 1 })).status === 403, 'contrato de mão de obra: só a seção Folha de Campo');
    ok((await fcAna('PUT', '/field/labor', { project_id: 2, supplier: 'Empreiteira Teste', total: 0 })).status === 400 && (await fcAna('PUT', '/field/labor', { project_id: 2, total: 1000 })).status === 400, 'contrato exige fornecedor e valor');
    let L = (await fcAna('PUT', '/field/labor', { project_id: 2, supplier: 'Empreiteira Teste', total: 100000 })).data.contract;
    ok(L.rows.length === 2 && L.pending_sheets === 2 && Math.abs(L.pending - (lcT1 + lcT2)) < 0.01 && Math.abs(L.balance + lcT1 + lcT2) < 0.01 && L.to_measure === 100000, 'sem medição: folhas aguardando medição já contam como pagas (saldo negativo)');
    ok((await fcJul('GET', `/field/sheets/${fcS.id}`)).data.labor === null && (await fcAna('GET', `/field/sheets/${fcS.id}`)).data.labor.supplier === 'Empreiteira Teste', 'a folha mostra o contrato só para a seção');
    const m1 = (await fcAna('PUT', `/field/sheets/${fcS.id}/measurement`, { amount: lcT1 + 500 })).data;
    ok(m1.labor.measurement.amount === lcT1 + 500 && !m1.labor.measurement.shared, 'medição do fornecedor lançada na própria folha');
    L = (await fcAna('GET', '/field/labor?obra=2')).data.contract;
    const r1 = L.rows.find(r => r.sheets.some(x => x.id === fcS.id));
    ok(r1.diff === 500 && Math.abs(L.balance - (500 - lcT2)) < 0.01 && L.measured === lcT1 + 500 && L.pending_sheets === 1, 'medido acima do pago na folha; a folha sem medição pesa no saldo');
    const lastRow = L.rows.at(-1);
    ok(r1.measured_acc === lcT1 + 500 && Math.abs(lastRow.paid_acc - (lcT1 + lcT2)) < 0.01 && Math.abs(lastRow.diff_acc - L.balance) < 0.01, 'acumulado folha a folha (medido × pago) para o gráfico');
    await fcAna('PUT', `/field/sheets/${fcS2.id}/measurement`, { amount: lcT2 - 800, ref_date: '2026-09-20' });
    L = (await fcAna('GET', '/field/labor?obra=2')).data.contract;
    ok(L.balance === -300 && L.pending_sheets === 0 && Math.abs(L.to_measure - (100000 - (lcT1 + lcT2 - 300))) < 0.01 && L.projection?.base === 'FC-02' && Math.abs(L.projection.per_day - Math.round(lcT2 / 7 * 100) / 100) < 0.01, 'acumulado: medido − pago das folhas; prazo pelo valor pago por dia na última folha');
    await fcAna('PUT', `/field/sheets/${fcS2.id}/measurement`, { amount: lcT2 });
    ok((await fcAna('GET', '/field/labor?obra=2')).data.contract.balance === 500 && (await fcAna('GET', '/field/measurements?obra=2')).data.measurements.filter(m => m.supplier === 'Empreiteira Teste').length === 2, 'corrigir a medição da folha atualiza a mesma medição (aparece em Medição do terceiro)');
    // Como o BM foi pago no período que também teve folha: só o saldo ou integral (em duplicidade)
    {
      const pm = async b => (await fcAna('PUT', `/field/sheets/${fcS.id}/measurement`, { amount: lcT1 + 500, ...b })).data;
      const get = async () => (await fcAna('GET', '/field/labor?obra=2')).data.contract;
      const near = (a, b) => Math.abs(a - b) < 0.01;
      let P = await get();
      ok(P.mode_missing === 2 && near(P.bm_paid, P.measured) && P.bm_known === 0, 'BM com folha sem dizer como foi pago: pede a informação e a conta não muda');
      ok((await fcAna('PUT', `/field/sheets/${fcS.id}/measurement`, { amount: lcT1 + 500, paid_mode: 'x' })).status === 400, 'forma de pagamento do BM inválida');
      ok((await pm({ paid_mode: 'saldo' })).labor.measurement.paid_mode === 'saldo', 'BM pago só no saldo fica gravado');
      P = await get();
      let R = P.rows.find(r => r.sheets.some(x => x.id === fcS.id));
      ok(near(R.bm_paid, 500) && R.duplicated === 0 && P.mode_missing === 1 && near(P.bm_paid, 500 + lcT2) && near(P.balance, 0) && near(P.paid, lcT1 + lcT2), 'só o saldo: pago no BM = BM − folha, e o saldo do fornecedor zera');
      ok((await pm({})).labor.measurement.paid_mode === 'saldo', 'salvar sem informar mantém a forma de pagamento');
      await pm({ paid_mode: 'integral' });
      P = await get();
      R = P.rows.find(r => r.sheets.some(x => x.id === fcS.id));
      ok(near(R.bm_paid, lcT1 + 500) && near(R.duplicated, lcT1) && near(P.duplicated, lcT1) && near(P.balance, -lcT1) && near(P.rows.at(-1).diff_acc, P.balance), 'integral: BM cheio, folha em duplicidade e o fornecedor fica devendo a folha');
      await pm({ paid_mode: null });
      ok((await get()).balance === 500, 'sem a informação a conta volta ao que era');
    }
    L = (await fcAna('POST', '/field/labor/entries', { project_id: 2, kind: 'aditivo', amount: 20000, ref_date: '2026-09-20', description: 'Aditivo teste' })).data.contract;
    ok(L.value === 120000 && L.balance === 500, 'aditivo aumenta o valor do contrato (não mexe no saldo do encontro)');
    L = (await fcAna('POST', '/field/labor/entries', { project_id: 2, kind: 'retrabalho', amount: 300, ref_date: '2026-09-21', description: 'Reboco refeito (falha do fornecedor)' })).data.contract;
    const rw = L.entries.find(e => e.kind === 'retrabalho');
    ok(L.noted === 300 && L.balance === 500 && !rw.deduct, 'retrabalho sem desconto fica só registrado');
    L = (await fcAna('PUT', `/field/labor-entries/${rw.id}`, { deduct: true })).data.contract;
    ok(L.deducted === 300 && L.balance === 200, 'retrabalho válido para desconto abate do saldo do fornecedor');
    ok((await fcAna('POST', '/field/labor/entries', { project_id: 2, kind: 'retrabalho', amount: 10, ref_date: '2026-09-21' })).status === 400
      && (await fcAna('POST', '/field/labor/entries', { project_id: 2, kind: 'retrabalho', amount: 10, ref_date: '2026-09-21', description: 'x', files: [{ name: 'a.txt', data: 'data:text/plain;base64,eA==' }] })).status === 400, 'retrabalho exige descrição; anexo só PDF ou foto');
    L = (await fcAna('PUT', '/field/labor', { project_id: 2, supplier: 'Empreiteira Teste', total: 100000, start_sheet_id: fcS2.id, prior_measured: 30000, prior_balance: -1000 })).data.contract;
    ok(L.rows.length === 1 && L.measured_total === 30000 + lcT2 && L.balance === -1000 - 300, 'obra já em andamento: já medido e saldo anteriores + conta a partir da folha escolhida');
    // Ajustes no saldo contratual: retrabalho marcado, ajuste avulso e dívida anterior (dados fictícios)
    ok((await fcAna('POST', '/field/labor/entries', { project_id: 2, kind: 'ajuste', amount: 100, ref_date: '2026-09-22', description: 'Ajuste teste' })).status === 400, 'ajuste exige soma ou subtrai');
    let La = (await fcAna('POST', '/field/labor/entries', { project_id: 2, kind: 'ajuste', amount: 400, ref_date: '2026-09-22', description: 'Crédito teste', saldo: 1 })).data.contract;
    ok(La.saldo_adjust === 400 && La.saldo_items.length === 1 && La.saldo_items[0].value === 400 && La.balance === L.balance, 'ajuste soma ao saldo contratual (não mexe no saldo do fornecedor)');
    La = (await fcAna('PUT', `/field/labor-entries/${rw.id}`, { saldo: -1 })).data.contract;
    ok(La.saldo_adjust === 100 && La.saldo_items.some(x => x.kind === 'retrabalho' && x.value === -300), 'retrabalho marcado subtrai do saldo contratual');
    const dvA = (await fcAna('POST', '/field/debts', { project_id: 2, kind: 'pago_mais', origin_date: '2026-09-01', amount: 50, reason: 'Dívida teste no saldo', saldo: -1 })).data;
    La = (await fcAna('GET', '/field/labor?obra=2')).data.contract;
    ok(dvA.has_labor === true && La.saldo_adjust === 50 && La.saldo_items.some(x => x.source === 'divida' && x.value === -50), 'dívida anterior marcada entra no saldo contratual');
    await fcAna('PUT', `/field/debts/${dvA.id}`, { kind: 'pago_mais', origin_date: '2026-09-01', amount: 50, reason: 'Dívida teste no saldo', saldo: 0 });
    ok((await fcAna('GET', '/field/labor?obra=2')).data.contract.saldo_adjust === 100, 'desmarcar a dívida tira do saldo contratual');
    await fcAna('DELETE', `/field/debts/${dvA.id}`);
    for (const e of La.entries.filter(x => x.kind === 'ajuste')) await fcAna('DELETE', `/field/labor-entries/${e.id}`);
    await fcAna('PUT', `/field/labor-entries/${rw.id}`, { saldo: 0 });
    // Linhas da folha fora da conta do contrato (continuam na folha e no pagamento)
    const offSh = (await fcAna('GET', `/field/sheets/${fcS2.id}`)).data;
    const offP = offSh.people[0];
    ok((await fcJul('PUT', `/field/sheets/${fcS2.id}/off-contract`, { people: [offP.id] })).status === 403, 'fora do contrato: só a seção Folha de Campo');
    const offR = (await fcAna('PUT', `/field/sheets/${fcS2.id}/off-contract`, { people: [offP.id] })).data;
    const Loff = (await fcAna('GET', '/field/labor?obra=2')).data.contract;
    ok(offR.people.find(e => e.id === offP.id).off_contract === true && offR.totals.total === offSh.totals.total && Math.abs(offR.totals.off_contract - offP.total) < 0.01, 'linha marcada fora do contrato continua no total da folha');
    ok(Math.abs(Loff.off_contract - offP.total) < 0.01 && Math.abs(Loff.paid - (L.paid - offP.total)) < 0.01 && Math.abs(Loff.balance - (L.balance + offP.total)) < 0.01, 'linha fora do contrato sai do pago em folha e do saldo do contrato');
    await fcAna('PUT', `/field/sheets/${fcS2.id}/off-contract`, { people: [] });
    ok((await fcAna('GET', '/field/labor?obra=2')).data.contract.balance === L.balance && (await fcJul('GET', `/field/sheets/${fcS2.id}`)).data.people.every(e => !('off_contract' in e)), 'desmarcar volta a entrar; sem a seção não vê a marcação');
    ok((await fcAna('DELETE', `/field/sheets/${fcS2.id}`)).status === 400, 'folha inicial do contrato não pode ser excluída');
    const lcMeas = (await fcAna('GET', '/field/measurements?obra=2')).data.measurements.filter(m => m.supplier === 'Empreiteira Teste');
    for (const m of lcMeas) await fcAna('DELETE', `/field/measurements/${m.id}`);
    ok((await fcAna('DELETE', '/field/labor/2')).data.contract === null && (await fcAna('GET', `/field/sheets/${fcS.id}`)).data.labor === null, 'contrato removido; folhas não mudam');
  }
  const fcPay = (await fcAna('GET', '/field/payments?obra=2')).data;
  const fcPayP = fcPay.people.find(p => p.worker_id === fcP.id), fcPayE = fcPay.people.find(p => p.worker_id === fcE.id);
  ok(fcPayP.pending === 1500 && !fcPayP.pix && fcPayP.items[0].state === 'pending' && fcPayE.pending === 2000 && fcPayE.open === 3000 && fcPayE.pix === 'pix-ficticio-2', 'pagamentos: quem recebe, quanto (a pagar e previsto) e o PIX (sem PIX quando o cadastro não tem)');
  ok(fcPay.totals.pending === fcCl2.payment.amount && (await fcJul('GET', '/field/payments')).status === 403, 'total a pagar confere com o Financeiro; só a seção vê');
  // Marcar como pago por pessoa
  const fcLines = (await fcAna('GET', `/field/sheets/${fcS.id}`)).data;
  const lP = `p${fcLines.people.find(e => e.worker_id === fcP.id).id}`, lH = `p${fcLines.people.find(e => e.worker_id === fcH.id).id}`, lC = `c${fcLines.contracts[0].id}`;
  ok((await fcJul('POST', '/field/paid', { lines: [lP] })).status === 403, 'sem a seção não marca pagamento');
  const fcS2open = (await fcAna('GET', `/field/sheets/${fcS2.id}`)).data;
  ok((await fcAna('POST', '/field/paid', { lines: [`p${fcS2open.people[0].id}`] })).status === 400, 'folha aberta não aceita marcar pago');
  ok((await fcAna('POST', '/field/paid', { lines: [lP], paid_date: '2099-01-01' })).status === 400, 'data do pagamento não pode ser no futuro');
  await fcAna('POST', '/field/paid', { lines: [lP], paid_date: '2026-09-18' });
  const fcPg1 = (await fcAna('GET', '/field/payments?obra=2')).data;
  ok(!fcPg1.people.find(p => p.worker_id === fcP.id) && (await fcAna('GET', `/field/sheets/${fcS.id}`)).data.payment.status === 'pendente', 'pessoa marcada como paga sai da lista a pagar; folha segue pendente até todos serem pagos');
  ok((await fcAna('GET', '/field/payments?obra=2&pagos=1')).data.people.find(p => p.worker_id === fcP.id).items[0].paid_at === '2026-09-18', 'histórico de pagos com a data');
  ok((await fcAna('POST', `/field/sheets/${fcS.id}/reopen`)).status === 400, 'com alguém marcado como pago, reabrir exige o motivo');
  await fcAna('POST', '/field/paid', { lines: [lH, lC], paid_date: '2026-09-19' });
  const fcPgS = (await fcAna('GET', `/field/sheets/${fcS.id}`)).data;
  const fcPgIt = (await fcAna('GET', '/finance/obligations')).data;
  ok(fcPgS.payment.status === 'paga' && fcPgS.payment.paid_date === '2026-09-19', 'todos pagos: pagamento da folha baixado no Financeiro');
  await fcAna('POST', '/field/paid', { lines: [lH], paid: false });
  ok((await fcAna('GET', `/field/sheets/${fcS.id}`)).data.payment.status === 'pendente', 'desfazer um pagamento volta a folha a pendente no Financeiro');
  await fcAna('POST', '/field/paid', { lines: [lP, lC], paid: false });
  ok((await fcAna('GET', '/field/payments?obra=2')).data.totals.pending === fcCl2.payment.amount, 'desfeitos: tudo volta a pagar');
  // Pagamento parcial: valor pago, observação e comprovante; o restante segue a pagar até completar
  const fcDueP = fcLines.people.find(e => e.worker_id === fcP.id).company;
  ok((await fcAna('POST', '/field/paid', { lines: [lP], amount: 0, paid_date: '2026-09-20' })).status === 400, 'pagamento exige o valor pago');
  const fcPart = (await fcAna('POST', '/field/paid', { lines: [lP], amount: 100, paid_date: '2026-09-20', notes: 'Parcial (teste)', files: [{ data: tinyPng(), name: 'pix.png' }] })).data;
  const fcPartS = (await fcAna('GET', `/field/sheets/${fcS.id}`)).data.people.find(e => e.worker_id === fcP.id);
  ok(fcPart.partial === 1 && fcPartS.paid_amount === 100 && !fcPartS.paid_at && fcPartS.payments[0].notes === 'Parcial (teste)' && fcPartS.payments[0].files.length === 1, 'pagamento parcial: registra o valor e o comprovante; a pessoa ainda não fica paga');
  const fcPartPay = (await fcAna('GET', '/field/payments?obra=2&pagos=1')).data.people.find(p => p.worker_id === fcP.id);
  const fcPartIt = fcPartPay.items.find(i => i.line === lP);
  ok(fcPartIt.state === 'pending' && fcPartIt.amount === fcDueP - 100 && fcPartIt.paid_amount === 100 && fcPartPay.paid >= 100, 'Pagamentos: o já pago conta como pago e só o restante fica a pagar');
  ok((await fcAna('GET', `/field-pay-files/${fcPartS.payments[0].files[0].id}`)).status === 200 && (await fcJul('GET', `/field-pay-files/${fcPartS.payments[0].files[0].id}`)).status === 403, 'comprovante do pagamento abre só para a seção');
  ok((await fcAna('POST', `/field/sheets/${fcS.id}/reopen`)).status === 400, 'com pagamento parcial registrado, reabrir exige o motivo');
  // Reabrir para corrigir com pagamento já feito: o pagamento e o comprovante continuam; quem recebeu não sai da folha
  const fcRo = await fcAna('POST', `/field/sheets/${fcS.id}/reopen`, { reason: 'Correção de teste' });
  const fcRoP = fcRo.data?.people?.find(e => e.worker_id === fcP.id);
  ok(fcRo.status === 200 && fcRo.data.status === 'aberta' && fcRoP.paid_amount === 100 && fcRoP.payments[0].files.length === 1 && !fcRo.data.payment, 'reabre com motivo: pagamento e comprovante mantidos, pagamento do Financeiro retirado');
  ok((await fcAna('PUT', `/field/sheets/${fcS.id}`, { people: [] })).status === 400, 'quem já recebeu não pode sair da folha reaberta');
  ok((await fcAna('DELETE', `/field/sheets/${fcS.id}`)).status === 400 && fcRo.data.can.delete === false, 'folha reaberta com pagamentos não pode ser excluída');
  const fcRc = (await fcAna('POST', `/field/sheets/${fcS.id}/close`, { pay_date: '2026-09-18', payer: 'empresa' })).data;
  const fcOw = (fcRc.owing || []).find(o => o.name === fcRoP.name);
  ok(fcRc.status === 'fechada' && fcRc.payment && fcOw && fcOw.paid === 100 && fcOw.rest === fcDueP - 100 && !(fcRc.overpaid || []).length, 'fechar de novo: confere quem já recebeu e mostra a diferença a pagar');
  ok((await fcAna('GET', `/field/sheets/${fcS.id}`)).data.people.find(e => e.worker_id === fcP.id).paid_amount === 100, 'pagamento parcial continua valendo depois de reabrir e fechar');
  // Meus comprovantes: profissional ligado ao usuário do sistema
  const fcJulId = (await fcJul('GET', '/auth/me')).data.user.id;
  const fcWk = id => fcAna('GET', '/field/workers').then(r => r.data.workers.find(w => w.id === id));
  const fcPw = await fcWk(fcP.id);
  ok(!(await fcJul('GET', '/me/receipts')).data.items.length, 'sem vínculo no cadastro, não aparece comprovante');
  ok((await fcAna('PUT', `/field/workers/${fcP.id}`, { ...fcPw, user_id: fcJulId })).data.user_id === fcJulId, 'cadastro do profissional: ligado ao usuário do sistema');
  const fcHw = await fcWk(fcH.id);
  ok((await fcAna('PUT', `/field/workers/${fcH.id}`, { ...fcHw, user_id: fcJulId })).status === 400, 'um usuário só pode estar ligado a um profissional');
  const fcMine = (await fcJul('GET', '/me/receipts')).data.items.filter(i => i.kind === 'campo');
  ok(fcMine.length === 1 && fcMine[0].amount === 100 && fcMine[0].files.length === 1 && fcMine[0].notes === 'Parcial (teste)' && (await fcJul('GET', `/field-pay-files/${fcMine[0].files[0].id}`)).status === 200, 'Meu painel: o profissional vê o pagamento e abre o comprovante dele');
  ok((await fcJul('GET', '/field/payments')).status === 403, 'ver os próprios comprovantes não libera a Folha de Campo');
  await fcAna('PUT', `/field/workers/${fcP.id}`, { ...fcPw, user_id: '' });
  await fcAna('PUT', `/field/workers/${fcH.id}`, { ...fcHw, user_id: fcJulId });
  const fcLot = (await fcAna('POST', '/field/paid', { lines: [lH, lC], paid_date: '2026-09-20', files: [{ data: tinyPng(), name: 'lote.png' }] })).data;
  const fcLotFile = (await fcAna('GET', `/field/sheets/${fcS.id}`)).data.people.find(e => e.worker_id === fcH.id).payments[0].files[0].id;
  const fcShared = (await fcJul('GET', '/me/receipts')).data.items.filter(i => i.kind === 'campo');
  ok(fcLot && fcShared.length === 1 && fcShared[0].shared && !fcShared[0].files.length && (await fcJul('GET', `/field-pay-files/${fcLotFile}`)).status === 403, 'pagamento em lote na Folha de Campo: o arquivo não aparece para cada um');
  await fcAna('POST', '/field/paid', { lines: [lH, lC], paid: false });
  await fcAna('PUT', `/field/workers/${fcH.id}`, { ...fcHw, user_id: '' });
  const fcRest = (await fcAna('POST', '/field/paid', { lines: [lP], paid_date: '2026-09-21' })).data;
  const fcRestS = (await fcAna('GET', `/field/sheets/${fcS.id}`)).data.people.find(e => e.worker_id === fcP.id);
  ok(fcRest.partial === 0 && fcRest.total === fcDueP - 100 && fcRestS.paid_at === '2026-09-21' && fcRestS.paid_amount === fcDueP && fcRestS.payments.length === 2, 'pagar o restante completa e marca a pessoa como paga');
  ok((await fcAna('POST', '/field/paid', { lines: [lP], paid_date: '2026-09-21' })).status === 400, 'quem já está pago não recebe outro pagamento');
  await fcAna('POST', '/field/paid', { lines: [lP], paid: false });
  const fcUndoS = (await fcAna('GET', `/field/sheets/${fcS.id}`)).data.people.find(e => e.worker_id === fcP.id);
  ok(!fcUndoS.paid_at && fcUndoS.paid_amount === 0 && !fcUndoS.payments.length && (await fcAna('GET', `/field-pay-files/${fcPartS.payments[0].files[0].id}`)).status === 404, 'desfazer apaga os pagamentos registrados e o comprovante');
  const fcAn = (await fcAna('GET', '/field/analysis')).data;
  const fcAnO = fcAn.obras.find(o => o.project_id === 2);
  ok(fcAnO && fcAnO.sheets === 2 && fcAnO.people === 1975 && fcAnO.contracts === 5000 && fcAnO.pending === fcCl2.payment.amount && fcAnO.diarias === 9.5, 'resumo por obra: folhas, mão de obra, empreitadas e a pagar');
  ok(fcAn.months.find(m => m.month === '2026-09').total === 6975 && fcAn.services.find(s => s.name === 'Pintura teste').contracts === 5000 && fcAn.services.find(s => s.name === 'Alvenaria').people === 1975, 'análise por mês e por serviço (apropriação e empreitada)');
  ok(fcAn.roles.find(r => r.name === 'Pedreiro').avg_daily === 300 && fcAn.workers[0].name === 'Empreiteiro Teste FC' && fcAnO.avg_team === 1.9, 'análise por função, profissionais e equipe média por dia');
  ok((await fcAna('GET', '/field/analysis?de=2026-10')).data.totals.sheets === 0 && (await fcAna('GET', '/field/analysis?obra=2&de=2026-09&ate=2026-09')).data.totals.sheets === 2, 'filtros de obra e período');
  ok((await fcJul('GET', '/field/analysis')).status === 403 && (await fcAna('GET', '/field/analysis?de=2026-10&ate=2026-09')).status === 400, 'análise só para a seção; período inválido recusado');
  ok((await fcJul('DELETE', `/field/sheets/${fcS2.id}`)).data.ok && (await fcAna('GET', '/field/contracts?obra=2')).data.find(c => c.id === fcC.id).measured_pct === 40, 'excluir folha aberta devolve o saldo da empreitada');
  ok((await fcAna('GET', '/audit')).data.some(a => a.entity === 'field' && a.action === 'Folha de campo fechada') && !(await fcCam('GET', '/audit')).data?.some?.(a => a.entity === 'field'), 'ações da Folha de Campo na auditoria (só para a seção)');

  console.log('Correção de datas pelo Administrador');
  const cdAna = await login('ana@charao.eng.br');
  const cdRic = await login('ricardo@charao.eng.br');
  const cdAnaId = (await cdAna('GET', '/auth/me')).data.user.id;
  ok((await cdAna('POST', '/users', { name: 'Admin Dois Teste', email: 'admin.dois@teste.com', role: 'admin', password: 'admin12345' })).status === 201, 'cria um segundo administrador');
  const cdOutro = await login('admin.dois@teste.com', 'admin12345');
  const cdTask = (over = {}) => cdRic('POST', '/tasks', { project_id: 1, title: 'Datas com erro', description: 'Teste', assignee_id: 4, proof_type: 'nenhuma', start_date: '2098-03-01', due_date: '2098-03-10', ...over }).then(r => r.data.id);
  const cdA = await cdTask();
  const cdB = await cdTask({ start_date: '2098-03-11', due_date: '2098-03-20' });
  await cdRic('POST', '/dependencies', { pred: `t:${cdA}`, succ: `t:${cdB}` });
  const cdB0 = (await cdAna('GET', `/tasks/${cdB}`)).data;
  ok((await cdAna('GET', `/tasks/${cdA}`)).data.can.correct_dates === true && (await cdRic('GET', `/tasks/${cdA}`)).data.can.correct_dates === false, 'só o administrador tem a correção de datas');
  ok((await cdRic('POST', `/tasks/${cdA}/correct-dates`, { due_date: '2098-04-30' })).status === 403, 'gestor não corrige datas sem reagendar');
  const cdFix = await cdAna('POST', `/tasks/${cdA}/correct-dates`, { start_date: '2098-03-02', due_date: '2098-04-30', note: 'Erro da importação' });
  ok(cdFix.status === 200 && cdFix.data.start_date === '2098-03-02' && cdFix.data.due_date === '2098-04-30', 'administrador corrige início e prazo da tarefa de outra pessoa, sem justificativa');
  ok(cdFix.data.reschedule_count === 0 && !cdFix.data.reschedules.length && !cdFix.data.original_due, 'a correção não conta como reagendamento');
  const cdHist = cdFix.data.history.find(h => h.action === 'Datas corrigidas pelo Administrador');
  ok(cdHist && cdHist.user_name === 'Ana Charão' && /2098|\/2098/.test(cdHist.details) && cdHist.details.includes('Erro da importação'), 'a correção fica no histórico, com quem fez, as datas e a observação');
  const cdB1 = (await cdAna('GET', `/tasks/${cdB}`)).data;
  ok(cdB1.start_date === cdB0.start_date && cdB1.due_date === cdB0.due_date, 'a correção não empurra as sucessoras');
  ok((await cdAna('POST', `/tasks/${cdA}/correct-dates`, { start_date: '2098-05-10', due_date: '2098-05-01' })).status === 400, 'início depois do prazo é recusado');
  const cdHistN = (await cdAna('GET', `/tasks/${cdA}`)).data.history.length;
  await cdAna('POST', `/tasks/${cdA}/correct-dates`, { start_date: '2098-03-02', due_date: '2098-04-30' });
  ok((await cdAna('GET', `/tasks/${cdA}`)).data.history.length === cdHistN, 'sem mudança de data, nada é registrado');
  const cdOwn = await cdTask({ assignee_id: cdAnaId });
  ok((await cdAna('GET', `/tasks/${cdOwn}`)).data.can.correct_dates === false && (await cdOutro('GET', `/tasks/${cdOwn}`)).data.can.correct_dates === true, 'na própria tarefa a opção só fica ativa para outro administrador');
  ok(/outro Administrador/.test((await cdAna('GET', `/tasks/${cdOwn}`)).data.can.correct_dates_blocked) && !(await cdOutro('GET', `/tasks/${cdOwn}`)).data.can.correct_dates_blocked && !(await cdRic('GET', `/tasks/${cdOwn}`)).data.can.correct_dates_blocked, 'o motivo do bloqueio vai só para o administrador responsável');
  ok((await cdAna('POST', `/tasks/${cdOwn}/correct-dates`, { due_date: '2098-04-01' })).status === 403, 'administrador não corrige as datas da própria tarefa');
  ok((await cdAna('GET', `/tasks/${cdOwn}`)).data.due_date === '2098-03-10', 'a tentativa recusada não altera a data');
  ok((await cdOutro('POST', `/tasks/${cdOwn}/correct-dates`, { due_date: '2098-04-01' })).data.due_date === '2098-04-01', 'outro administrador corrige as datas dessa tarefa');
  const cdMade = (await cdAna('POST', '/tasks', { project_id: 1, title: 'Criada pela Ana', description: 'Teste', assignee_id: 4, proof_type: 'nenhuma', due_date: '2098-03-10' })).data.id;
  ok((await cdAna('POST', `/tasks/${cdMade}/correct-dates`, { due_date: '2098-03-20' })).status === 200, 'tarefa criada pelo administrador, mas de outro responsável, pode ser corrigida por ele');
  const cdPai = await cdTask();
  const cdFilho = (await cdRic('POST', '/tasks', { project_id: 1, parent_id: cdPai, title: 'Subtarefa', description: 'Teste', assignee_id: 4, proof_type: 'nenhuma', start_date: '2098-03-02', due_date: '2098-03-05' })).data.id;
  ok((await cdAna('POST', `/tasks/${cdPai}/correct-dates`, { due_date: '2098-09-01' })).status === 400, 'término da principal continua acompanhando as subtarefas');
  ok((await cdAna('GET', `/tasks/${cdPai}`)).data.can.correct_dates === false, 'sem a opção na principal cujas datas vêm das subtarefas');
  ok(/subtarefas/.test((await cdAna('GET', `/tasks/${cdPai}`)).data.can.correct_dates_blocked), 'a principal explica por que a correção está bloqueada');
  ok((await cdAna('POST', `/tasks/${cdFilho}/correct-dates`, { due_date: '2098-08-15' })).status === 200 && (await cdAna('GET', `/tasks/${cdPai}`)).data.due_date === '2098-08-15', 'corrigir a subtarefa atualiza a principal');
  const cdCan = await cdTask();
  ok((await cdAna('POST', `/tasks/${cdCan}/cancel`, { reason: 'Teste de cancelamento' })).status === 200, 'cancela a tarefa para o teste');
  ok((await cdAna('POST', `/tasks/${cdCan}/correct-dates`, { due_date: '2098-08-15' })).status === 400, 'tarefa cancelada não é corrigida');

  console.log('Tarefas por trás dos indicadores de prazo');
  const dtAna = await login('ana@charao.eng.br');
  const dtCam = await login('camila@charao.eng.br');
  const dtPast = new Date(Date.now() - 3 * 3600e3 - 20 * 86400e3).toISOString().slice(0, 10);
  const dtTask = (await cdRic('POST', '/tasks', { project_id: 1, title: 'Vencida para o detalhe', description: 'Teste', assignee_id: 4, proof_type: 'nenhuma', due_date: dtPast })).data.id;
  const dtMonth = dtPast.slice(0, 7);
  const dtDash = (await dtAna('GET', '/dashboard')).data;
  const dtGet = (scope, id, ver, mes = '') => dtAna('GET', `/deadlines/tasks?scope=${scope}${id ? `&id=${id}` : ''}&ver=${ver}${mes ? `&mes=${mes}` : ''}`).then(r => r.data);
  let dtSame = true;
  for (const m of dtDash.trend) {
    const late = await dtGet('empresa', null, 'atrasadas', m.month), re = await dtGet('empresa', null, 'repactuadas', m.month);
    if (late.items.length !== m.ever_late || late.base !== m.total || re.items.length !== m.rescheduled) dtSame = false;
  }
  ok(dtSame, 'na empresa, cada barra do gráfico tem exatamente as tarefas da lista');
  ok((await dtGet('empresa', null, 'atrasadas')).items.length === dtDash.summary.ever_late, 'o indicador geral bate com a lista');
  ok((await dtGet('empresa', null, 'r0')).items.length === dtDash.summary.reschedule_dist.r0, 'a distribuição de reagendamentos bate com a lista');
  const dtProj = (await dtAna('GET', '/projects/1')).data;
  let dtProjSame = true;
  for (const m of dtProj.trend) if ((await dtGet('projeto', 1, 'atrasadas', m.month)).items.length !== m.ever_late) dtProjSame = false;
  ok(dtProjSame, 'no projeto, cada barra do gráfico tem exatamente as tarefas da lista');
  ok((await dtGet('projeto', 1, 'atrasadas')).items.length === dtProj.summary.ever_late, 'no projeto, o indicador geral bate com a lista');
  const dtUser = (await dtAna('GET', '/users/4')).data;
  let dtUserSame = true;
  for (const m of dtUser.trend) if ((await dtGet('usuario', 4, 'atrasadas', m.month)).items.length !== m.ever_late) dtUserSame = false;
  ok(dtUserSame, 'no usuário, cada barra do gráfico tem exatamente as tarefas da lista');
  ok((await dtGet('usuario', 4, 'atrasadas')).items.length === dtUser.stats.ever_late, 'no usuário, o indicador geral bate com a lista');
  const dtRow = (await dtGet('projeto', 1, 'atrasadas', dtMonth)).items.find(t => t.id === dtTask);
  ok(dtRow && dtRow.reasons.some(r => r.code === 'vencida' && r.days === 20) && dtRow.reasons.some(r => r.code === 'cadastro'), 'a tarefa vencida mostra o motivo e que foi cadastrada depois do prazo');
  const dtItems = (await dtGet('empresa', null, 'todas')).items;
  ok(dtItems.filter(t => t.kind === 'item').every(t => /^#\/tarefas\/\d+$/.test(t.href)), 'item de check-list abre o check-list a que pertence');
  const dtCamList = await dtCam('GET', '/deadlines/tasks?scope=empresa&ver=todas');
  const dtCamSee = new Set((await dtCam('GET', '/tasks')).data.map(t => t.id));
  ok(dtCamList.status === 200 && dtCamList.data.items.filter(t => t.kind !== 'item').every(t => dtCamSee.has(t.id)), 'a lista da empresa só traz as tarefas que a pessoa pode ver');
  ok((await dtAna('POST', '/users', { name: 'Sem Visão Teste', email: 'sem.visao@teste.com', role: 'colaborador', password: 'semvisao12345', sections: ['tarefas'] })).status === 201, 'cria usuário sem a visão da empresa');
  const dtNoDash = await login('sem.visao@teste.com', 'semvisao12345');
  ok((await dtNoDash('GET', '/dashboard')).status === 403 && (await dtNoDash('GET', '/deadlines/tasks?scope=empresa')).status === 403, 'sem a visão da empresa, a lista dela também é recusada');
  ok((await dtCam('GET', '/deadlines/tasks?scope=usuario&id=1')).status >= 403, 'colaborador não abre a lista de outra pessoa');
  ok((await dtAna('GET', '/deadlines/tasks?ver=x')).status === 400 && (await dtAna('GET', '/deadlines/tasks?mes=2026-13')).status === 400 && (await dtAna('GET', '/deadlines/tasks?scope=x')).status === 400, 'recorte, mês e escopo inválidos são recusados');
  console.log('Conta dos números de desempenho');
  const dtRank = (await dtAna('GET', '/dashboard')).data.users.filter(u => u.stats.delivered);
  ok(dtRank.length && dtRank.every(u => u.stats.on_time + u.stats.late_deliveries === u.stats.delivered), 'no prazo + depois do prazo = total de entregas');
  ok(dtRank.every(u => u.stats.open + u.stats.in_progress + u.stats.review + u.stats.late + u.stats.done === u.stats.assigned), 'a soma dos status bate com as atribuídas');
  ok(dtRank.every(u => !u.stats.exec_work_days_n || Math.round((u.stats.exec_work_days_sum / u.stats.exec_work_days_n) * 10) / 10 === u.stats.exec_work_days_avg), 'soma ÷ entregas bate com a média de dias úteis');
  ok(dtRank.some(u => u.stats.assigned_items > 0), 'os itens de check-list das atribuídas são informados');

  console.log('Tarefas do Financeiro nos indicadores');
  const ficAna = await login('ana@charao.eng.br');
  const ficId = (await ficAna('GET', '/auth/me')).data.user.id;
  const ficMonth = new Date().toISOString().slice(0, 7);
  const ficOb = (await ficAna('POST', '/finance/obligations', { title: 'Corte de indicadores', category: 'Outros', amount: 70, frequency: 'mensal', due_day: 1, start_month: ficMonth, assignee_id: ficId })).data.id;
  const ficItem = (await ficAna('GET', `/finance/obligations/${ficOb}`)).data.items[0];
  const ficTask = await legacyFinTask(ficAna, (await ficAna('GET', '/finance/month')).data.area_id, ficItem.id, 'Corte de indicadores (tarefa)', ficId);
  const ficProj = (await ficAna('GET', `/tasks/${ficTask}`)).data.project_id;
  const ficOther = (await ficAna('POST', '/tasks', { project_id: 1, title: 'Fora do Financeiro', description: 'Teste', assignee_id: ficId, proof_type: 'nenhuma', due_date: '2050-01-01' })).data.id;
  const ficDb = new DatabaseSync(path.join(DATA_DIR, 'charao.db'));
  const ficSetDate = (id, day) => ficDb.prepare('UPDATE tasks SET created_at = ? WHERE id = ?').run(`${day}T15:00:00.000Z`, id);
  const ficRead = async () => {
    const d = (await ficAna('GET', '/dashboard')).data;
    return { total: d.summary.total, user: (await ficAna('GET', `/users/${ficId}`)).data.stats.assigned, proj: (await ficAna('GET', `/projects/${ficProj}`)).data.summary.total, one: (await ficAna('GET', '/projects/1')).data.summary.total,
      list: (await ficAna('GET', '/deadlines/tasks?scope=empresa&ver=todas')).data.items.some(t => t.id === ficTask) };
  };
  const ficNew = await ficRead();
  ok(ficNew.list, 'tarefa do Financeiro criada depois da data de corte entra nos indicadores');
  ficSetDate(ficTask, FIN_CUT);
  const ficOld = await ficRead();
  ok(ficOld.total === ficNew.total - 1 && ficOld.user === ficNew.user - 1 && ficOld.proj === ficNew.proj - 1, 'criada na própria data de corte sai dos indicadores da empresa, do usuário e do projeto');
  ok(!ficOld.list, 'e sai da lista por trás dos gráficos');
  ok((await ficAna('GET', `/tasks/${ficTask}`)).status === 200 && (await ficAna('GET', '/tasks')).data.some(t => t.id === ficTask), 'continua existindo e aparecendo na lista de Tarefas');
  ok((await ficAna('GET', `/finance/items/${ficItem.id}`)).data.task_id === ficTask, 'continua ligada à parcela do Financeiro');
  ficSetDate(ficOther, '2001-01-01');
  const ficNotFin = await ficRead();
  ok(ficNotFin.total === ficOld.total && ficNotFin.one === ficOld.one, 'tarefa antiga fora do Financeiro continua nos indicadores');
  ficSetDate(ficTask, new Date(Date.parse(FIN_CUT) + 86400e3).toISOString().slice(0, 10));
  ok((await ficRead()).total === ficNew.total, 'criada no dia seguinte à data de corte volta a contar');
  ficDb.close();

  console.log('Contribuição por usuário nos gráficos de prazo');
  const ctAna = await login('ana@charao.eng.br');
  const ctDash = (await ctAna('GET', '/dashboard')).data;
  const ctSum = list => list.reduce((n, u) => n + u.n, 0);
  ok(ctDash.trend.every(m => ctSum(m.by.todas) === m.total && ctSum(m.by.atrasadas) === m.ever_late && ctSum(m.by.repactuadas) === m.rescheduled), 'em cada mês, a soma da pizza bate com a barra');
  const ctAll = [...ctDash.trend.flatMap(m => Object.values(m.by)), ...Object.values(ctDash.dist_by)];
  ok(ctAll.every(l => l.length <= 4 && l.filter(u => u.other).length <= 1 && (!l.some(u => u.other) || l[3].other)), 'no máximo 3 usuários e, depois deles, Outros');
  ok(ctAll.every(l => l.filter(u => !u.other).every((u, i, a) => !i || a[i - 1].n >= u.n)), 'os usuários vêm do maior para o menor');
  ok(ctAll.some(l => l.some(u => u.other)), 'o agrupamento em Outros é usado quando há mais de 3');
  ok(['r0', 'r1', 'r2', 'r3'].every(k => ctSum(ctDash.dist_by[k]) === ctDash.summary.reschedule_dist[k]), 'a pizza dos reagendamentos bate com a distribuição');
  const ctProj = (await ctAna('GET', '/projects/1')).data;
  ok(ctProj.trend.every(m => ctSum(m.by.atrasadas) === m.ever_late) && ['r0', 'r1', 'r2', 'r3'].every(k => ctSum(ctProj.dist_by[k]) === ctProj.summary.reschedule_dist[k]), 'no projeto, a pizza bate com os números');
  const ctUser = (await ctAna('GET', '/users/4')).data;
  ok(ctUser.trend.every(m => m.by.todas.length <= 1) && ctUser.dist_by.r0.length <= 1, 'na tela do usuário só ele aparece');

  console.log('Equipe do check-list: função genérica cadastrada na hora');
  const trAna = await login('ana@charao.eng.br');
  const trCam = await login('camila@charao.eng.br');
  const trRoleOf = async (who, name) => (await who('GET', '/projects/1/checklist-team')).data.roles.find(r => r.name === name);
  const trNew = await trAna('POST', '/projects/1/checklist-roles', { name: 'Gesseiro Teste', daily_rate: '180,50' });
  ok(trNew.status === 200 && trNew.data.created && trNew.data.role.rate === 180.5, 'quem vê valores cadastra a função com a diária');
  ok((await trRoleOf(trAna, 'Gesseiro Teste'))?.rate === 180.5, 'a função entra na lista da equipe');
  ok((await trAna('GET', '/field/workers')).data.roles?.some(r => r.name === 'Gesseiro Teste' && r.daily_rate === 180.5) ?? true, 'e na lista da Folha de Campo');
  const trRep = await trAna('POST', '/projects/1/checklist-roles', { name: 'gesseiro teste', daily_rate: 999 });
  ok(trRep.status === 200 && !trRep.data.created && trRep.data.role.name === 'Gesseiro Teste' && trRep.data.role.rate === 180.5, 'nome repetido usa a que já existe, sem mudar a diária');
  const trCamProj = (await trCam('GET', '/meta')).data.projects[0]?.id;
  const trCamNew = await trCam('POST', `/projects/${trCamProj}/checklist-roles`, { name: 'Azulejista Teste', daily_rate: 500 });
  ok(trCamNew.status === 200 && trCamNew.data.created && trCamNew.data.role.rate === undefined, 'quem tem acesso à obra cadastra só o nome, sem ver valores');
  ok((await trAna('POST', `/projects/${trCamProj}/checklist-roles`, { name: 'Azulejista Teste' })).data.role.rate === 0, 'a diária de quem não vê valores é ignorada');
  ok((await trAna('POST', '/projects/1/checklist-roles', { name: '' })).status === 400 && (await trAna('POST', '/projects/1/checklist-roles', { name: 'Diária ruim', daily_rate: 'abc' })).status === 400 && (await trAna('POST', '/projects/999999/checklist-roles', { name: 'X' })).status === 404, 'nome vazio, diária inválida e obra inexistente são recusados');
  ok((await trCam('POST', '/field/roles', { name: 'Direto Teste', daily_rate: 10 })).status === 403, 'editar valores continua só na Folha de Campo');
  const trList = (await trAna('POST', '/tasks', { project_id: 1, task_type: 'checklist', title: 'Check-list da função nova', description: 'Teste', assignee_id: 4, proof_type: 'nenhuma', due_date: '2050-01-01', items: [{ text: 'Rebaixar o forro', team: [{ role: 'Gesseiro Teste', qty: 2, days: 3 }] }] }));
  ok(trList.status === 201, 'a função nova é aceita na equipe de um item');
  const trItem = (await trAna('GET', `/tasks/${trList.data.id}`)).data.checklist?.items?.[0];
  ok(trItem?.team?.[0]?.role === 'Gesseiro Teste' && trItem.team[0].qty === 2, 'e fica salva no item');

  console.log('Jornada de trabalho da pessoa');
  const jnAna = await login('ana@charao.eng.br');
  const jnPut = (id, body) => jnAna('PUT', `/team/${id}`, body);
  const jnBase = (await jnAna('GET', '/team/4')).data;
  const jnKeep = { job_title: jnBase.job_title || 'Mestre de obras', responsibilities: jnBase.responsibilities || 'Coordena as equipes de campo da obra.', department: jnBase.department, admission_date: jnBase.admission_date, vacation_since: jnBase.vacation_since, manager_id: jnBase.manager_id };
  ok((await jnPut(4, { ...jnKeep, work_days: [] })).status === 400 && (await jnPut(4, { ...jnKeep, work_days: [9] })).status === 400, 'dias vazios ou dia inválido são recusados');
  const jnSet = await jnPut(4, { ...jnKeep, work_days: [2, 3, 4, 5, 6], work_shift: '07:00 às 16:00' });
  ok(jnSet.status === 200 && jnSet.data.work_days.join() === '2,3,4,5,6' && jnSet.data.work_shift === '07:00 às 16:00' && jnSet.data.work_hours === undefined, 'grava dias e turno');
  // 2099-03-02 é segunda; 2099-03-07 é sábado
  const jnPd = async q => (await jnAna('GET', `/projects/1/plan-dates?${q}`)).data;
  const jnMon = await jnPd('start=2099-03-02&due=2099-03-02&user=4');
  ok(jnMon.due_off?.code === 'folga' && /segundas/.test(jnMon.due_off.text), 'segunda é folga para quem trabalha de terça a sábado');
  ok((await jnPd('start=2099-03-07&due=2099-03-07&user=4')).due_off === null, 'sábado é dia de trabalho dele');
  ok((await jnPd('start=2099-03-07&due=2099-03-07&user=5')).due_off?.code === 'fim_de_semana', 'para quem segue a empresa, sábado continua fim de semana');
  ok((await jnPd('start=2099-03-02&days=5&user=4')).due === '2099-03-07', 'prazo em dias úteis conta só os dias de trabalho da pessoa');
  ok((await jnPd('start=2099-03-02&days=5&user=5')).due === '2099-03-06', 'quem segue a empresa continua de segunda a sexta');
  ok((await jnPd('start=2099-12-25&due=2099-12-25&user=4')).due_off?.code === 'feriado', 'feriado continua valendo');
  const jnT = (await jnAna('POST', '/tasks', { project_id: 1, title: 'Prazo na folga', description: 'Teste', assignee_id: 4, proof_type: 'nenhuma', start_date: '2099-02-27', due_date: '2099-03-02' })).data;
  ok(jnT.id && (await jnAna('GET', `/tasks/${jnT.id}`)).data.due_off?.code === 'folga', 'a tarefa mostra o aviso de prazo em dia sem trabalho, sem impedir o prazo');
  ok((await jnAna('GET', `/tasks/${jnT.id}`)).data.work_days === 2, 'os dias úteis da tarefa seguem a jornada da pessoa (sexta e sábado; domingo e segunda não)');
  ok((await jnAna('GET', '/team')).data.people.find(p => p.id === 4).work_shift === '07:00 às 16:00', 'a jornada aparece no organograma');
  ok((await jnPut(4, { ...jnKeep, work_days: null, work_shift: '' })).data.work_days === null, 'volta a seguir o calendário da empresa');
  ok((await jnPd('start=2099-03-02&due=2099-03-02&user=4')).due_off === null, 'e a segunda volta a ser dia de trabalho');

  console.log('Check-list: início real do item, sem mudar o planejado');
  const srT = (await fcAna('POST', '/tasks', { ...ctBase, title: 'CL início real', items: [
    { text: 'R1', start_date: '2099-03-02', due_date: '2099-03-06', team: [{ role: 'Pedreiro', days: 1 }] }, { text: 'R2', start_date: '2099-03-02', due_date: '2099-03-06' }, { text: 'R3' }, { text: 'R4', team: [{ role: 'Pedreiro', days: 1 }] }] })).data.id;
  const srRead = async () => Object.fromEntries((await fcAna('GET', `/tasks/${srT}`)).data.checklist.items.map(i => [i.text, i]));
  let srI = await srRead();
  const srToday = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
  const srStart = (txt, body, who = fcAna) => who('POST', `/tasks/${srT}/items/${srI[txt].id}/start`, body);
  ok(srI.R1.started_on === null && srI.R1.start_date === '2099-03-02', 'o item nasce sem início real, com o planejado');
  ok((await srStart('R1', {})).status === 200, 'marca que iniciou hoje');
  srI = await srRead();
  ok(srI.R1.started_on === srToday && srI.R1.start_date === '2099-03-02' && srI.R1.due_date === '2099-03-06', 'o início real é hoje e o planejado não muda');
  ok((await srStart('R1', { date: '2026-10-05' })).status === 200 && (await srRead()).R1.started_on === '2026-10-05', 'informa outro dia');
  ok((await srStart('R1', { date: '2099-01-01' })).status === 400 && (await srStart('R1', { date: '0202-01-01' })).status === 400 && (await srStart('R1', { date: 'x' })).status === 400, 'futuro, ano incompleto ou data inválida são recusados');
  ok((await srStart('R1', {}, fcCam)).status >= 403, 'quem não responde o item não marca');
  const srProg = (txt, progress) => fcAna('POST', `/tasks/${srT}/items/${srI[txt].id}/progress`, { progress });
  await srProg('R2', 30);
  srI = await srRead();
  ok(srI.R2.started_on === srToday && srI.R2.start_date === '2099-03-02', 'avanço sem início marcado: o início real vira hoje e o planejado fica');
  await srProg('R1', 50);
  srI = await srRead();
  ok(srI.R1.started_on === '2026-10-05', 'avanço não troca o início já marcado');
  await srProg('R3', 0);
  ok((await srRead()).R3.started_on === null, 'avanço zero não marca início');
  ok((await srStart('R2', { clear: true })).status === 400, 'com avanço, não desmarca');
  await srStart('R3', {});
  ok((await srStart('R3', { clear: true })).status === 200 && (await srRead()).R3.started_on === null, 'sem avanço nem resposta, desmarca');
  ok((await fcAna('GET', `/tasks/${srT}`)).data.history.some(h => h.action === 'Início real do item registrado'), 'fica no histórico');
  const srPlan = (await fcAna('GET', `/tasks/${srT}/plan?worker=${fcH.id}`)).data;
  ok(!srPlan.other_roles.some(i => i.text === 'R1') && srPlan.other_roles.some(i => i.text === 'R4'), 'na programação, item com início real não conta como não iniciado');
  await fcAna('POST', `/tasks/${srT}/plan/link`, { worker_id: fcP.id, item_id: srI.R4.id });
  await fcAna('POST', `/tasks/${srT}/plan/working`, { worker_id: fcP.id, item_id: srI.R4.id, working: true });
  ok((await srRead()).R4.started_on === srToday, 'registrar que está trabalhando também marca o início real');

  console.log('Programar profissional: outras atividades, puxar e registro de trabalho');
  const oprQ = (await fcAna('POST', '/field/workers', { name: 'Segundo Pedreiro Teste', kind: 'diarista', role: 'pedreiro', daily_rate: 200 })).data;
  const oprT = (await fcAna('POST', '/tasks', { ...ctBase, title: 'CL outras atividades', items: [
    { text: 'L1', team: [{ role: 'Pedreiro', days: 1 }] }, { text: 'L2', team: [{ role: 'Pedreiro', days: 1 }] },
    { text: 'L3', team: [{ role: 'Ajudante', days: 2 }] }, { text: 'L4', team: [{ role: 'Pedreiro', days: 1 }, { role: 'Ajudante', days: 1 }] }, { text: 'L5', team: [{ role: 'Ajudante', days: 1 }] }, { text: 'L6', team: [{ role: 'Ajudante', days: 1 }] }] })).data.id;
  const oprState = async (w, who = fcAna) => (await who('GET', `/tasks/${oprT}/plan?worker=${w.id}`)).data;
  const oprTxt = list => list.map(i => i.text).join();
  const oprPost = (act, body, who = fcAna) => who('POST', `/tasks/${oprT}/plan/${act}`, body);
  let oprS = await oprState(fcP);
  const oprId = Object.fromEntries((await fcAna('GET', `/tasks/${oprT}`)).data.checklist.items.map(i => [i.text, i.id]));
  ok(oprTxt(oprS.pending) === 'L1,L2,L4' && oprTxt(oprS.other_roles) === 'L3,L5,L6' && !oprS.taken.length, 'mostra as disponíveis da função e as de outras funções, sem repetir item');
  ok(oprS.other_roles[0].role === 'Ajudante' && oprS.other_roles[0].value === 2 * oprS.worker.rate, 'a outra função informa o que o item pede, com o valor pela diária do profissional');
  ok((await oprPost('link', { worker_id: oprQ.id, item_id: oprId.L1 })).status === 200, 'outro pedreiro assume um item');
  oprS = await oprState(fcP);
  ok(oprTxt(oprS.pending) === 'L2,L4' && oprTxt(oprS.taken) === 'L1' && oprS.taken[0].owner_id === oprQ.id && oprS.taken[0].owner_name === oprQ.name, 'o item aparece como não iniciado com o outro profissional da mesma função');
  ok(!(await oprState(fcH)).taken.length, 'profissional de outra função não vê para puxar');
  ok((await oprPost('pull', { worker_id: fcH.id, item_id: oprId.L1, from_worker_id: oprQ.id })).status === 400, 'não puxa de outra função');
  ok((await oprPost('pull', { worker_id: fcP.id, item_id: oprId.L1, from_worker_id: oprQ.id }, fcCam)).status >= 400, 'quem não gerencia o check-list não puxa');
  const oprPull = await oprPost('pull', { worker_id: fcP.id, item_id: oprId.L1, from_worker_id: oprQ.id });
  const oprTeamOf = async txt => (await fcAna('GET', `/tasks/${oprT}`)).data.checklist.items.find(i => i.text === txt).team;
  ok(oprPull.status === 200 && oprTxt(oprPull.data.sequence) === 'L1' && (await oprTeamOf('L1')).map(e => e.worker_id).join() === String(fcP.id) && !(await oprTeamOf('L1')).some(e => !e.worker_id), 'puxar passa o item para o profissional, sem sobrar vaga');
  oprS = await oprState(oprQ);
  ok(!oprS.sequence.length && oprTxt(oprS.taken) === 'L1' && oprS.taken[0].owner_id === fcP.id, 'e sai da sequência do outro, que passa a ver o item com o novo responsável');
  ok((await fcAna('GET', `/tasks/${oprT}`)).data.history.some(h => h.action === 'Atividade passada para outro profissional' && h.details.includes(oprQ.name)), 'a troca fica no histórico');
  ok((await oprPost('pull', { worker_id: oprQ.id, item_id: oprId.L1, from_worker_id: oprQ.id })).status === 400, 'não puxa de si mesmo');
  // Registro de trabalho
  const oprWork = (w, id, working, who = fcAna) => oprPost('working', { worker_id: w.id, item_id: id, working }, who);
  ok((await oprWork(fcP, oprId.L2, true)).status === 400, 'só registra em item em que o profissional está');
  ok((await oprWork(fcP, oprId.L1, true, fcCam)).status >= 400, 'quem não gerencia o check-list não registra');
  const oprW1 = await oprWork(fcP, oprId.L1, true);
  ok(oprW1.status === 200 && oprW1.data.sequence[0].working_at && oprW1.data.sequence[0].started_on, 'registra que está trabalhando no item');
  ok((await oprTeamOf('L1'))[0].working_at, 'o item do check-list mostra quem está trabalhando');
  ok(!(await oprState(oprQ)).taken.length && (await oprPost('pull', { worker_id: oprQ.id, item_id: oprId.L1, from_worker_id: fcP.id })).status === 400, 'iniciada não aparece para puxar nem pode ser puxada');
  await oprPost('link', { worker_id: fcP.id, item_id: oprId.L2 });
  const oprW2 = (await oprWork(fcP, oprId.L2, true)).data.sequence;
  ok(oprW2.find(i => i.text === 'L2').working_at && !oprW2.find(i => i.text === 'L1').working_at && oprW2.find(i => i.text === 'L1').started_on, 'um item por vez: ao mudar, o anterior para, mas continua iniciado');
  const oprW3 = (await oprWork(fcP, oprId.L2, false)).data.sequence;
  ok(!oprW3.find(i => i.text === 'L2').working_at && oprW3.find(i => i.text === 'L2').started_on, 'registra que parou');
  const oprHist = (await fcAna('GET', `/tasks/${oprT}`)).data.history.map(h => h.action);
  ok(oprHist.filter(a => a === 'Profissional trabalhando no item').length === 2 && oprHist.filter(a => a === 'Profissional parou de trabalhar no item').length === 2, 'início e parada ficam no histórico');
  // Assumir vaga de outra função
  const oprOther = await oprPost('link', { worker_id: fcP.id, item_id: oprId.L3, role: 'Ajudante' });
  ok(oprOther.status === 200 && oprOther.data.sequence.some(i => i.text === 'L3') && !oprOther.data.other_roles.some(i => i.text === 'L3') && (await oprTeamOf('L3')).every(e => e.worker_id === fcP.id), 'assume a vaga de outra função');
  ok((await oprPost('link', { worker_id: fcP.id, item_id: oprId.L5, role: 'Inexistente' })).status === 400, 'função que o item não pede é recusada');
  ok((await oprPost('link', { worker_id: fcP.id, item_id: oprId.L5 })).status === 400, 'sem informar a função, continua pedindo a do profissional');
  await oprPost('unlink', { worker_id: fcP.id, item_id: oprId.L3 });
  ok((await oprTeamOf('L3')).length === 1 && (await oprTeamOf('L3'))[0].role === 'Ajudante' && !(await oprTeamOf('L3'))[0].worker_id, 'ao sair, a vaga volta para a função original');
  await fcAna('POST', `/tasks/${oprT}/items/${oprId.L6}/progress`, { progress: 30 });
  oprS = await oprState(fcP);
  ok(!oprS.other_roles.some(i => i.text === 'L6') && (await oprPost('link', { worker_id: fcP.id, item_id: oprId.L6, role: 'Ajudante' })).status === 400, 'outra função com avanço informado é considerada iniciada');
  ok(!/"(value|rate)"/.test(JSON.stringify((await oprState(fcP, fcJul)).other_roles)) , 'valores das outras atividades só para a Folha de Campo');

  console.log('Check-list: equipe em vários itens');
  const btList = (await trAna('POST', '/tasks', { project_id: 1, task_type: 'checklist', title: 'Equipe em massa', description: 'Teste', assignee_id: 1, proof_type: 'nenhuma', due_date: '2050-01-01',
    items: [{ text: 'Item A', team: [{ role: 'Gesseiro Teste', qty: 1, days: 1 }, { role: 'Azulejista Teste', qty: 1, days: 2 }] }, { text: 'Item B' }, { text: 'Item C' }, { text: 'Item D, conforme', team: [{ role: 'Gesseiro Teste', qty: 1, days: 9 }] }] })).data;
  const btRead = async () => (await trAna('GET', `/tasks/${btList.id}`)).data.checklist.items;
  const btItems = await btRead();
  const btIds = btItems.map(i => i.id);
  const btTeam = (list, seq) => list.find(i => i.seq === seq).team.map(e => `${e.role}:${e.qty}:${e.days}`).sort().join();
  ok((await trAna('POST', `/tasks/${btList.id}/items/${btIds[3]}/answer`, { result: 'conforme' })).status === 200, 'um item é marcado Conforme');
  const btRate = (await trAna('GET', `/tasks/${btList.id}`)).data.checklist.items[3].team[0].rate;
  const btPost = (who, body) => who('POST', `/tasks/${btList.id}/items/team`, body);
  ok((await btPost(trAna, { item_ids: [], mode: 'add', team: [] })).status === 400 && (await btPost(trAna, { item_ids: btIds, mode: 'x', team: [] })).status === 400 && (await btPost(trAna, { item_ids: [999999], mode: 'add', team: [{ role: 'Gesseiro Teste', qty: 1, days: 1 }] })).status === 400, 'sem itens, modo inválido ou item de fora são recusados');
  ok((await btPost(trAna, { item_ids: btIds.slice(0, 3), mode: 'add', team: [] })).status === 400, 'adicionar exige alguém na equipe');
  ok((await btPost(trAna, { item_ids: [btIds[0]], mode: 'add', team: [{ role: 'Função Inexistente', qty: 1, days: 1 }] })).status === 400, 'função não cadastrada é recusada');
  ok((await btPost(trAna, { item_ids: [btIds[3]], mode: 'add', team: [{ role: 'Gesseiro Teste', qty: 1, days: 1 }] })).status === 400, 'só itens Conforme: nada a aplicar');
  const btAdd = await btPost(trAna, { item_ids: btIds, mode: 'add', team: [{ role: 'Gesseiro Teste', qty: 2, days: 5 }] });
  ok(btAdd.status === 200 && btAdd.data.team_result.updated === 3 && btAdd.data.team_result.skipped === 1, 'adicionar: muda os itens abertos e informa os Conforme que ficaram de fora');
  let btNow = await btRead();
  ok(btTeam(btNow, 1) === 'Azulejista Teste:1:2,Gesseiro Teste:2:5', 'quem já estava é atualizado e os demais continuam');
  ok(btTeam(btNow, 2) === 'Gesseiro Teste:2:5' && btTeam(btNow, 3) === 'Gesseiro Teste:2:5', 'item sem equipe recebe a equipe');
  ok(btTeam(btNow, 4) === 'Gesseiro Teste:1:9' && btNow[3].team[0].rate === btRate, 'item Conforme não muda e mantém a diária fechada');
  const btAgain = await btPost(trAna, { item_ids: btIds.slice(1, 3), mode: 'add', team: [{ role: 'Gesseiro Teste', qty: 2, days: 5 }] });
  ok(btAgain.data.team_result.updated === 0 && btAgain.data.team_result.unchanged === 2, 'aplicar de novo não altera nada');
  const btRep = await btPost(trAna, { item_ids: btIds.slice(0, 2), mode: 'replace', team: [{ role: 'Azulejista Teste', qty: 1, days: 3 }] });
  btNow = await btRead();
  ok(btRep.data.team_result.updated === 2 && btTeam(btNow, 1) === 'Azulejista Teste:1:3' && btTeam(btNow, 2) === 'Azulejista Teste:1:3' && btTeam(btNow, 3) === 'Gesseiro Teste:2:5', 'substituir troca só nos itens escolhidos');
  await btPost(trAna, { item_ids: [btIds[0]], mode: 'replace', team: [] });
  ok(!(await btRead())[0].team.length, 'substituir sem ninguém remove a equipe');
  const btHist = (await trAna('GET', `/tasks/${btList.id}`)).data.history.filter(h => h.action === 'Equipe de itens do check-list alterada');
  ok(btHist.length === 3 && btHist.every(h => !/R\$/.test(h.details || '')), 'cada aplicação gera uma linha no histórico, sem valores');
  const btOut = await login('marcos@charao.eng.br');
  ok((await btPost(btOut, { item_ids: btIds, mode: 'add', team: [{ role: 'Gesseiro Teste', qty: 1, days: 1 }] })).status >= 403, 'quem não gerencia os itens não aplica');

  console.log('Financeiro: conferência no fim do mês e tarefa até o 10º dia útil do mês seguinte');
  const dfcAna = await login('ana@charao.eng.br');
  const dfcToday = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
  const dfcShift = (ym, n) => new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7) - 1 + n, 1)).toISOString().slice(0, 7);
  const dfcCur = dfcToday.slice(0, 7), dfcPrev = dfcShift(dfcCur, -1), dfcPrev2 = dfcShift(dfcCur, -2), dfcNext = dfcShift(dfcCur, 1);
  const dfcEnd = ym => new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 0)).toISOString().slice(0, 10);
  const dfcOb = (await dfcAna('POST', '/finance/obligations', { title: 'Conferência no fim do mês', category: 'Outros', amount: 90, frequency: 'mensal', due_day: 1, start_month: dfcPrev2, assignee_id: 1 })).data.id;
  const dfcItems = (await dfcAna('GET', `/finance/obligations/${dfcOb}`)).data.items;
  const dfcOld = dfcItems.find(i => i.ref_month === dfcPrev2), dfcLast = dfcItems.find(i => i.ref_month === dfcPrev), dfcNow = dfcItems.find(i => i.ref_month === dfcCur);
  ok(dfcOld && dfcNow && dfcNow.due_date === `${dfcCur}-01`, 'a parcela guarda o dia previsto');
  const dfcMonth = (await dfcAna('GET', '/finance/month')).data;
  const dfcM = id => dfcMonth.items.find(i => i.id === id);
  ok(dfcM(dfcNow.id).due_date === dfcEnd(dfcCur) && dfcM(dfcNow.id).planned_date === `${dfcCur}-01` && !dfcM(dfcNow.id).late, 'o vencimento é o último dia do mês e a despesa do mês não fica atrasada');
  ok(dfcM(dfcLast.id) && dfcM(dfcLast.id).late === (dfcM(dfcLast.id).task_limit < dfcToday) && dfcM(dfcLast.id).situation === (dfcM(dfcLast.id).late ? 'atrasada' : 'a_conferir'), 'o mês passado só fica atrasado depois do 10º dia útil deste mês');
  ok(dfcM(dfcLast.id).task_limit.slice(0, 7) === dfcCur && dfcM(dfcLast.id).due_date === dfcEnd(dfcPrev), 'e o limite cai neste mês');
  ok(dfcM(dfcOld.id).late && dfcM(dfcOld.id).situation === 'atrasada', 'passado o limite sem o dado, fica atrasada');
  const dfcWeek = (await dfcAna('GET', '/finance/week')).data.items;
  const dfcW = id => dfcWeek.find(i => i.id === id);
  ok((dfcM(dfcLast.id).late ? ['atrasada', 'justificar'] : ['no_prazo', 'conferir']).includes(dfcW(dfcLast.id).state) && dfcW(dfcLast.id).conf_date === dfcEnd(dfcPrev), 'contas da semana: o mês passado só cobra depois do limite');
  if (dfcToday.slice(8) !== '01') ok(dfcW(dfcNow.id).state === 'no_mes', 'contas da semana: vencida dentro do mês não pede justificativa');
  const dfcYear = (await dfcAna('GET', `/finance/year?ano=${dfcCur.slice(0, 4)}`)).data.groups.flatMap(g => g.rows).find(r => r.id === dfcOb);
  ok(dfcYear.cells.find(c => c && c.ym === dfcCur).status === 'pendente', 'planejamento anual: despesa do mês continua a pagar');
  const dfcOverdue = (await dfcAna('GET', '/finance/obligations')).data;
  ok((Array.isArray(dfcOverdue) ? dfcOverdue : dfcOverdue.obligations).find(o => o.id === dfcOb).overdue === (dfcM(dfcLast.id).late ? 2 : 1), 'a obrigação conta como atrasado só o que passou do limite');
  ok((Array.isArray(dfcOverdue) ? dfcOverdue : dfcOverdue.obligations).find(o => o.id === dfcOb).next_due === dfcEnd(dfcPrev2), 'o próximo vencimento é o fim do mês');
  const dfcSug = (await dfcAna('GET', '/finance/task-suggestions')).data.find(g => g.ref_month === dfcCur && g.assignee_id === 1);
  ok(!dfcSug || (dfcSug.start === `${dfcCur}-01` && dfcSug.due === dfcEnd(dfcCur)), 'a pergunta da lista do mês mostra o prazo: do 1º ao último dia do mês');
  ok((await dfcAna('PUT', `/finance/obligations/${dfcOb}`, { due_day: 15 })).status === 200, 'muda o dia de vencimento da obrigação');
  ok((await dfcAna('GET', `/finance/items/${dfcNow.id}`)).data.due_date === `${dfcCur}-15`, 'o vencimento da parcela acompanha');
  const dfcNd = `${dfcNext}-20`;
  ok((await dfcAna('POST', `/finance/items/${dfcNow.id}/justify`, { kind: 'vai_ocorrer', reason: 'Boleto adiado', new_date: dfcNd })).status === 200, 'justifica: vai ocorrer no mês seguinte');
  ok((await dfcAna('GET', `/finance/items/${dfcNow.id}`)).data.check === 'vai_ter', 'despesa reprogramada conta como "vai ter" na lista do mês');

  console.log('Corrida dos indicadores');
  const evAna = await login('ana@charao.eng.br');
  const evGet = async q => (await evAna('GET', `/evolution?${q}`)).data;
  const evLast = s => s[s.length - 1];
  const evSame = (series, st) => evLast(series.on_time) === st.on_time_pct && evLast(series.done) === st.done && evLast(series.late) === st.late
    && evLast(series.early) === (st.early ?? 0) && evLast(series.filling) === (st.filling_delays ?? 0);
  const evDash = (await evAna('GET', '/dashboard')).data;
  const evCo = await evGet('scope=empresa');
  ok(evCo.overall.label === 'Empresa' && evSame(evCo.overall.series, evDash.summary) && evLast(evCo.overall.series.assigned) === evDash.summary.total, 'na empresa, o último ponto geral bate com os indicadores da tela');
  ok(evCo.people.map(p => p.id).sort().join() === evDash.users.map(u => u.id).sort().join(), 'correm exatamente as pessoas da tabela de desempenho');
  ok(evDash.users.every(u => {
    const p = evCo.people.find(x => x.id === u.id);
    return evSame(p.series, u.stats) && evLast(p.series.assigned) === u.stats.assigned && evLast(p.series.exec) === u.stats.exec_work_days_avg;
  }), 'o último ponto de cada pessoa é igual à linha dela na tabela, nos 7 indicadores');
  const evMonth = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 7);
  ok(evCo.months.length <= 12 && evLast(evCo.months) === evMonth && evCo.months.every((m, i, a) => !i || new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7) - 2, 1)).toISOString().slice(0, 7) === a[i - 1]), 'até 12 meses seguidos, terminando no mês atual');
  const evGrow = s => s.every((v, i) => !i || v >= s[i - 1]);
  ok(evCo.people.every(p => ['done', 'assigned', 'early', 'filling'].every(k => evGrow(p.series[k]))), 'os indicadores acumulados nunca diminuem');
  ok(evCo.people.every(p => p.series.done.every((v, i) => v <= p.series.assigned[i])), 'em nenhum mês há mais concluídas do que atribuídas');
  const evProj = (await evAna('GET', '/projects/1')).data;
  const evPr = await evGet('scope=projeto&id=1');
  ok(evPr.overall.label === 'Projeto' && evSame(evPr.overall.series, evProj.summary) && evLast(evPr.overall.series.assigned) === evProj.summary.total, 'no projeto, o último ponto geral bate com os indicadores do projeto');
  ok(evPr.people.length === evProj.people.length && evProj.people.every(u => {
    const p = evPr.people.find(x => (x.id || 0) === (u.id || 0));
    return p && evSame(p.series, u.summary) && evLast(p.series.assigned) === u.summary.total && evLast(p.series.exec) === u.summary.exec_work_days_avg;
  }), 'no projeto, cada pessoa é igual à linha de Desempenho por responsável');
  const evUserData = (await evAna('GET', '/users/4')).data;
  const evUs = await evGet('scope=usuario&id=4');
  ok(evUs.people.length === 1 && evUs.people[0].id === 4 && evSame(evUs.people[0].series, evUserData.stats) && evLast(evUs.people[0].series.assigned) === evUserData.stats.assigned, 'no usuário, a linha dele é igual à tela dele');
  ok(evUs.overall.label === 'Empresa' && evLast(evUs.overall.series.assigned) >= evLast(evUs.people[0].series.assigned), 'e é comparada com a empresa');
  ok(evUs.months.every((_, i) => evUs.overall.per_person.assigned[i] <= evUs.overall.series.assigned[i]) && evLast(evUs.overall.per_person.assigned) > 0, 'as contagens da empresa também vêm como média por pessoa');
  // Foto do mês: atrasada só enquanto o prazo em vigor estava vencido
  const evDay = n => new Date(Date.now() - n * 86400e3).toISOString().slice(0, 10);
  const evOld = evDay(150), evPlus = evDay(90);
  const evUserId = 4;
  const evBefore = await evGet(`scope=usuario&id=${evUserId}`);
  const evTask = (await evAna('POST', '/tasks', { project_id: 1, title: 'Corrida: foto do mês', description: 'Teste', assignee_id: evUserId, proof_type: 'nenhuma', due_date: evOld })).data.id;
  const evDb = new DatabaseSync(path.join(DATA_DIR, 'charao.db'));
  evDb.prepare('UPDATE tasks SET created_at = ? WHERE id = ?').run(`${evDay(170)}T15:00:00.000Z`, evTask);
  evDb.prepare('INSERT INTO task_reschedules (task_id, old_due, new_due, reason_name, user_id, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(evTask, evOld, '2050-01-01', 'Teste', 1, `${evPlus}T15:00:00.000Z`);
  evDb.prepare('UPDATE tasks SET due_date = ? WHERE id = ?').run('2050-01-01', evTask);
  evDb.close();
  const evAfter = await evAna('GET', `/evolution?scope=usuario&id=${evUserId}`).then(r => r.data);
  const evEnd = m => new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 0)).toISOString().slice(0, 10);
  const evDelta = evAfter.months.map(m => {
    const i = evAfter.months.indexOf(m), j = evBefore.months.indexOf(m);
    return { m, late: evAfter.people[0].series.late[i] - (j < 0 ? 0 : evBefore.people[0].series.late[j]), assigned: evAfter.people[0].series.assigned[i] - (j < 0 ? 0 : evBefore.people[0].series.assigned[j]) };
  });
  ok(evDelta.every(x => x.late === (evEnd(x.m) > evOld && evEnd(x.m) < evPlus ? 1 : 0)), 'atrasada conta só nos meses em que o prazo em vigor estava vencido');
  ok(evDelta.every(x => x.assigned === (evEnd(x.m) >= evDay(170) ? 1 : 0)), 'atribuída conta a partir do mês em que a tarefa existe');
  // Permissões
  const evCam = await login('camila@charao.eng.br');
  ok((await evCam('GET', '/evolution?scope=usuario&id=1')).status >= 403, 'colaborador não abre a corrida de outra pessoa');
  const evNoDash = await login('sem.visao@teste.com', 'semvisao12345');
  ok((await evNoDash('GET', '/evolution?scope=empresa')).status === 403, 'sem a visão da empresa, a corrida dela é recusada');
  ok((await evAna('GET', '/evolution?scope=x')).status === 400 && (await evAna('GET', '/evolution?scope=projeto&id=999999')).status === 404, 'recorte inválido e projeto inexistente são recusados');
  ok((await evAna('POST', '/users', { name: 'So Proprias Teste', email: 'so.proprias@teste.com', role: 'colaborador', access_scope: 'proprias', password: 'soproprias12345', sections: ['dashboard', 'usuarios', 'tarefas'] })).status === 201, 'cria usuário que só vê as próprias tarefas');
  const evOwn = await login('so.proprias@teste.com', 'soproprias12345');
  const evOwnId = (await evOwn('GET', '/auth/me')).data.user.id;
  const evOwnData = (await evOwn('GET', `/evolution?scope=usuario&id=${evOwnId}`)).data;
  ok(evOwnData.overall.label === 'Visível para você' && evLast(evOwnData.overall.series.assigned) === 0, 'quem só vê as próprias não recebe os números da empresa');

  console.log('Pontualidade real, repactuação e conferência acima de 36 horas');
  const rvDash0 = (await evAna('GET', '/dashboard')).data;
  const rvCo0 = await evGet('scope=empresa');
  ok(evLast(rvCo0.overall.series.real) === rvDash0.summary.on_time_original_pct && evLast(rvCo0.overall.series.resched) === rvDash0.summary.reschedule_rate, 'pontualidade real e repactuação da empresa batem com os indicadores da tela');
  ok(rvDash0.users.every(u => {
    const p = rvCo0.people.find(x => x.id === u.id);
    return evLast(p.series.real) === u.stats.on_time_original_pct && evLast(p.series.resched) === (u.stats.reschedule_rate ?? null);
  }), 'e as de cada pessoa também');
  ok(rvCo0.people.every(p => p.series.resched.every(v => v === null || (v >= 0 && v <= 100))), 'repactuação fica entre 0% e 100%');
  const rvLeaderId = (await evAna('GET', '/users/4')).data.user.manager_id;
  ok(!!rvLeaderId, 'a pessoa do teste tem líder direto');
  const rvMarcos = await login('marcos@charao.eng.br');
  const rvStats = async () => {
    const d = (await evAna('GET', '/dashboard')).data;
    return { co: d.summary.filling_delays, rev: d.summary.review_delays, own: d.users.find(u => u.id === 4).stats, lead: (await evAna('GET', `/users/${rvLeaderId}`)).data.stats };
  };
  const rvTask = (await evAna('POST', '/tasks', { project_id: 1, title: 'Conferência demorada', description: 'Teste', assignee_id: 4, proof_type: 'nenhuma', due_date: '2050-01-01' })).data.id;
  ok((await rvMarcos('POST', `/tasks/${rvTask}/actions/start`, SD)).status === 200 && (await rvMarcos('POST', `/tasks/${rvTask}/actions/submit`, SD)).status === 200, 'o liderado envia para conferência');
  const rvBase = await rvStats();
  const rvDb = new DatabaseSync(path.join(DATA_DIR, 'charao.db'));
  const rvAgo = h => new Date(Date.now() - h * 3600e3).toISOString();
  rvDb.prepare('UPDATE tasks SET delivered_at = ? WHERE id = ?').run(rvAgo(35), rvTask);
  ok((await rvStats()).co === rvBase.co, 'esperando há 35 horas ainda não conta');
  rvDb.prepare('UPDATE tasks SET delivered_at = ? WHERE id = ?').run(rvAgo(37), rvTask);
  const rvLate = await rvStats();
  ok(rvLate.lead.filling_delays === rvBase.lead.filling_delays + 1 && rvLate.lead.review_delays === rvBase.lead.review_delays + 1, 'esperando há 37 horas conta para o líder direto');
  ok(rvLate.own.filling_delays === rvBase.own.filling_delays, 'e não conta para o liderado');
  ok(rvLate.co === rvBase.co + 1, 'e conta no total da empresa');
  const rvLeadEvo = await evGet(`scope=usuario&id=${rvLeaderId}`);
  ok(evLast(rvLeadEvo.people[0].series.filling) === rvLate.lead.filling_delays, 'o gráfico do líder bate com a tela dele');
  ok(evLast((await evGet('scope=empresa')).overall.series.filling) === rvLate.co, 'o gráfico da empresa bate com a tela');
  const rvProj = (await evAna('GET', '/projects/1')).data;
  const rvProjEvo = await evGet('scope=projeto&id=1');
  const rvProjLead = rvProj.people.find(u => u.id === rvLeaderId);
  ok(rvProjLead && rvProjLead.summary.review_delays >= 1 && evLast(rvProjEvo.people.find(p => p.id === rvLeaderId).series.filling) === rvProjLead.summary.filling_delays, 'no projeto, o líder aparece com a conferência atrasada');
  ok((await evAna('GET', `/tasks/${rvTask}`)).data.actual.review_late_hours === 37, 'a tarefa mostra as horas de espera');
  ok((await evAna('POST', `/tasks/${rvTask}/actions/approve`, SD)).status === 200, 'a entrega é aprovada');
  rvDb.prepare('UPDATE tasks SET delivered_at = ?, reviewed_at = ? WHERE id = ?').run(rvAgo(100), rvAgo(70), rvTask);
  ok((await rvStats()).co === rvBase.co, 'aprovada em 30 horas não conta, mesmo depois de muito tempo');
  rvDb.prepare('UPDATE tasks SET reviewed_at = ? WHERE id = ?').run(rvAgo(50), rvTask);
  ok((await rvStats()).co === rvBase.co + 1, 'aprovada em 50 horas continua contando');
  const rvNoLeader = (await evAna('POST', '/tasks', { project_id: 1, title: 'Sem líder direto', description: 'Teste', assignee_id: rvLeaderId, proof_type: 'nenhuma', due_date: '2050-01-01' })).data.id;
  const rvHasBoss = (await evAna('GET', `/users/${rvLeaderId}`)).data.user.manager_id;
  rvDb.prepare("UPDATE tasks SET status = 'aguardando_conferencia', review_status = 'pendente', delivered_at = ? WHERE id = ?").run(rvAgo(100), rvNoLeader);
  rvDb.prepare('UPDATE users SET manager_id = NULL WHERE id = ?').run(rvLeaderId);
  const rvBefore = (await rvStats()).co;
  ok(rvBefore === rvBase.co + 1, 'quem não tem líder direto não gera atraso de conferência');
  rvDb.prepare('UPDATE users SET manager_id = ? WHERE id = ?').run(rvHasBoss, rvLeaderId);
  rvDb.prepare("UPDATE tasks SET status = 'aberta', review_status = NULL, delivered_at = NULL WHERE id = ?").run(rvNoLeader);
  rvDb.close();

  // ---------- Folha de Campo: editar o período da folha aberta ----------
  console.log('\nFolha de Campo: período');
  {
    const fpA = await login('ana@charao.eng.br');
    const fpProj = (await fpA('GET', '/field/sheets')).data.projects?.[0];
    const fpW = fpProj && (await fpA('POST', '/field/workers', { name: 'Diarista Fictício Período', kind: 'diarista', daily_rate: '150' })).data;
    if (fpProj && fpW?.id) {
      const fpS = (await fpA('POST', '/field/sheets', { project_id: fpProj.id, start_date: '2030-03-01', end_date: '2030-03-07' })).data;
      await fpA('PUT', `/field/sheets/${fpS.id}`, { people: [{ worker_id: fpW.id, days: { '2030-03-02': 1, '2030-03-06': 1 } }] });
      ok((await fpA('PUT', `/field/sheets/${fpS.id}/period`, { start_date: '2030-03-10', end_date: '2030-03-01' })).status === 400, 'período: fim antes do início é recusado');
      ok((await fpA('PUT', `/field/sheets/${fpS.id}/period`, { start_date: '2030-03-01', end_date: '2030-04-15' })).status === 400, 'período: no máximo 31 dias');
      let fpR = await fpA('PUT', `/field/sheets/${fpS.id}/period`, { start_date: '2030-02-26', end_date: '2030-03-08' });
      ok(fpR.status === 200 && fpR.data.start_date === '2030-02-26' && fpR.data.end_date === '2030-03-08' && fpR.data.days.length === 11, 'período ampliado com a folha aberta');
      ok(fpR.data.people.find(e => e.worker_id === fpW.id)?.days['2030-03-06'] === 1, 'diárias lançadas continuam nos mesmos dias');
      fpR = await fpA('PUT', `/field/sheets/${fpS.id}/period`, { start_date: '2030-03-01', end_date: '2030-03-04' });
      ok(fpR.status === 400 && /06\/03/.test(fpR.data.error || fpR.data.message || ''), 'reduzir o período sem confirmar é recusado e lista a diária que ficaria de fora');
      fpR = await fpA('PUT', `/field/sheets/${fpS.id}/period`, { start_date: '2030-03-01', end_date: '2030-03-04', drop_outside: true });
      const fpDays = fpR.data.people.find(e => e.worker_id === fpW.id)?.days || {};
      ok(fpR.status === 200 && fpDays['2030-03-02'] === 1 && !fpDays['2030-03-06'], 'com confirmação, o período é reduzido e só a diária de fora sai');
      // Quem paga a folha: só a da empresa vai para o Financeiro; dá para mudar em folha fechada
      {
        const pay = (b, who = fpA) => who('PUT', `/field/sheets/${fpS.id}/payer`, b);
        const inFin = async () => (await fpA('GET', '/finance/obligations')).data.filter(o => /Folha de Campo/.test(o.title) && /02\/03|01\/03 a 04\/03/.test(o.title));
        const kM = await login('marcos@charao.eng.br');
        ok(fpR.data.payer === null && (await pay({ payer: 'outro' })).status === 400 && (await pay({ payer: 'empresa' }, kM)).status === 403, 'quem paga: folha nova sem informar; valor inválido e sem a seção são recusados');
        let c = (await fpA('POST', `/field/sheets/${fpS.id}/close`, { pay_date: '2030-03-10' })).data;
        const list = async () => (await fpA('GET', `/field/payments?obra=${fpProj.id}&pagos=1`)).data;
        ok(c.status === 'fechada' && !c.payment && !c.generated && !(await inFin()).length && (await list()).payers.unset >= 1 && (await list()).people.find(x => x.worker_id === fpW.id)?.pending === 150, 'sem informar quem paga: fecha, não vai para o Financeiro e segue a pagar na Folha de Campo');
        c = (await pay({ payer: 'cliente' })).data;
        ok(c.payer === 'cliente' && !c.payment && c.totals.client === 150 && c.totals.company === 0 && !(await list()).people.some(x => x.worker_id === fpW.id), 'cliente paga: valor sai da parte da empresa e da lista a pagar');
        const cw = (await fpA('GET', `/field/summary?obra=${fpProj.id}`)).data.workers.find(w => w.worker_id === fpW.id);
        ok(cw.client === 150 && cw.company_pending === 0 && cw.company_paid === 0, 'consolidado: folha do cliente conta como paga pelo cliente');
        c = (await pay({ payer: 'empresa', pay_date: '2030-03-12' })).data;
        ok(c.generated && c.payment?.amount === 150 && c.payment.due_date === '2030-03-12' && (await inFin()).length === 1, 'folha fechada passa para empresa: pagamento gerado no Financeiro');
        ok((await pay({ payer: 'empresa' })).status === 200 && (await inFin()).length === 1, 'repetir a mesma escolha não duplica no Financeiro');
        const line = `p${c.people[0].id}`;
        await fpA('POST', '/field/paid', { lines: [line], paid_date: '2026-01-05' });
        ok((await pay({ payer: 'cliente' })).status === 400 && (await inFin()).length === 1, 'pagamento já baixado: só sai do Financeiro com confirmação');
        c = (await pay({ payer: 'cliente', confirm_paid: true })).data;
        ok(c.removed && !c.payment && !(await inFin()).length && c.people[0].paid_at === '2026-01-05' && c.people[0].payments.length === 1, 'com confirmação sai do Financeiro e o pagamento marcado na folha continua');
        c = (await pay({ payer: 'empresa' })).data;
        ok(c.payment?.status === 'paga' && c.payment.paid_date === '2026-01-05', 'volta para empresa com todos pagos: entra no Financeiro como pago');
        await fpA('POST', '/field/paid', { lines: [line], paid: false });
        c = (await pay({ payer: '' })).data;
        ok(c.payer === null && !c.payment && !(await inFin()).length, 'limpar quem paga retira do Financeiro');
        await fpA('POST', `/field/sheets/${fpS.id}/reopen`);
      }
      await fpA('POST', `/field/sheets/${fpS.id}/close`, { pay_date: '2030-03-10', payer: 'empresa' });
      ok((await fpA('PUT', `/field/sheets/${fpS.id}/period`, { start_date: '2030-03-01', end_date: '2030-03-05' })).status === 400, 'folha fechada: período não pode ser alterado');
      await fpA('POST', `/field/sheets/${fpS.id}/reopen`);
      ok((await fpA('DELETE', `/field/sheets/${fpS.id}`)).status === 200, 'folha de teste do período excluída');
    } else ok(false, 'período: obra/profissional de teste indisponível');
  }

  // ---------- Almoxarifado e Ferramentaria ----------
  console.log('\nAlmoxarifado e Ferramentaria');
  {
    const sA = await login('ana@charao.eng.br');
    const sM = await login('marcos@charao.eng.br');
    ok((await sM('GET', '/almox/summary')).status === 403, 'sem a seção liberada, o colaborador não abre o Almoxarifado');
    const obra = (await sA('POST', '/projects', { name: 'Obra Almox Teste', client: 'Cliente Almox', status: 'em_andamento' })).data.id;
    ok(!(await sA('GET', '/almox/summary')).data.cards.some(c => c.id === obra) && (await sA('GET', '/almox/summary')).data.cards.some(c => c.id === 0), 'Resumo: obra sem nenhum registro de almoxarifado não aparece (a SEDE sempre)');
    { const fl = (await sA('GET', '/almox/form-data')).data.locations.find(l => l.id === obra); ok(fl && fl.used === false, 'obra nova continua disponível nos lançamentos, marcada como sem registro (fora dos filtros)'); }
    const cim = (await sA('POST', '/almox/materials', { code: 'TST-CIM', name: 'Cimento teste 50 kg', unit: 'saco', unit_value: 38.9 })).data;
    ok(cim.id && cim.unit === 'saco', 'material cadastrado com código, descrição e unidade');
    ok((await sA('POST', '/almox/materials', { code: 'tst-cim', name: 'Outro', unit: 'un', unit_value: 1 })).status === 400, 'código de material duplicado é recusado');
    const card = async id => (await sA('GET', '/almox/summary')).data.cards.find(c => c.id === id);
    const mat = (c, id) => c.materials.find(m => m.id === id) || { qty: 0, transit: 0, consumed: 0 };
    // 1. Cimento: 100 na SEDE, remessa de 20, recebe 18 + 2, consumo de 8
    const k1 = `tst-${Date.now()}-ent`;
    const e1 = await sA('POST', '/almox/ops', { kind: 'entrada', to_loc: 'sede', request_key: k1, lines: [{ material_id: cim.id, qty: 100 }] });
    const e1b = await sA('POST', '/almox/ops', { kind: 'entrada', to_loc: 'sede', request_key: k1, lines: [{ material_id: cim.id, qty: 100 }] });
    ok(e1.status === 201 && e1b.data.duplicate && mat(await card(0), cim.id).qty === 100, 'entrada de 100 sacos na SEDE (duplo clique não duplica)');
    ok((await sA('POST', '/almox/ops', { kind: 'remessa', to_loc: obra, lines: [{ material_id: cim.id, qty: 101 }] })).status === 400, 'remessa acima do saldo da SEDE é bloqueada');
    const rem = (await sA('POST', '/almox/ops', { kind: 'remessa', to_loc: obra, lines: [{ material_id: cim.id, qty: 20 }] })).data.id;
    let sede = await card(0), ob = await card(obra);
    ok(mat(sede, cim.id).qty === 80 && mat(ob, cim.id).transit === 20 && mat(ob, cim.id).qty === 0 && ob.pending_in === 1 && sede.transit_out >= 1, 'despacho de 20: SEDE 80, 20 em trânsito, obra 0');
    ok((await sA('POST', `/almox/shipments/${rem}/receive`, { lines: [{ material_id: cim.id, qty: 21 }] })).status === 400, 'recebimento acima do que está em trânsito é bloqueado');
    ok((await sA('POST', `/almox/shipments/${rem}/receive`, { lines: [{ material_id: cim.id, qty: 18 }] })).data.pending === 2, 'recebe 18: 2 continuam pendentes');
    ob = await card(obra);
    ok(mat(ob, cim.id).qty === 18 && mat(ob, cim.id).transit === 2 && ob.pending_in === 1, 'obra com 18 disponíveis e a remessa ainda a conferir (contada uma vez)');
    await sA('POST', `/almox/shipments/${rem}/receive`, { lines: [{ material_id: cim.id, qty: 2 }] });
    const people = (await sA('GET', '/almox/form-data')).data.people;
    const pm = people.find(p => p.key === 'u:4').key;
    ok((await sA('POST', '/almox/ops', { kind: 'consumo', from_loc: obra, consumer_project_id: obra, lines: [{ material_id: cim.id, qty: 8 }] })).status === 400, 'saída para consumo exige quem recebeu');
    const cons = (await sA('POST', '/almox/ops', { kind: 'consumo', from_loc: obra, consumer_project_id: obra, person: pm, lines: [{ material_id: cim.id, qty: 8 }] })).data.id;
    ob = await card(obra);
    ok(mat(ob, cim.id).qty === 12 && mat(ob, cim.id).consumed === 8 && mat(ob, cim.id).transit === 0 && ob.pending_in === 0, 'obra termina com 12 sacos disponíveis e 8 consumidos');
    ok((await sA('POST', '/almox/ops', { kind: 'consumo', from_loc: obra, consumer_project_id: obra, person: pm, lines: [{ material_id: cim.id, qty: 13 }] })).status === 400, 'estoque negativo é bloqueado');
    ok((await sA('POST', '/almox/ops', { kind: 'consumo', from_loc: obra, consumer_project_id: obra, person: 'outro', lines: [{ material_id: cim.id, qty: 1 }] })).status === 400, 'pessoa não cadastrada exige o nome');
    const free = await sA('POST', '/almox/ops', { kind: 'consumo', from_loc: obra, consumer_project_id: obra, person: 'outro', person_name: 'Fulano Avulso Teste', lines: [{ material_id: cim.id, qty: 1 }] });
    const hFree = (await sA('GET', `/almox/history?pessoa=${encodeURIComponent('n:Fulano Avulso Teste')}`)).data;
    ok(free.status === 201 && hFree.rows.some(r => r.op_id === free.data.id && r.person === 'Fulano Avulso Teste') && hFree.people.some(p => p.key === 'n:Fulano Avulso Teste'), 'quem recebeu pode ser uma pessoa não cadastrada (nome digitado, filtrável no histórico)');
    await sA('POST', `/almox/ops/${free.data.id}/reverse`, { note: 'teste' });
    // Sobra volta ao depósito e reduz o consumo líquido; estorno preserva o histórico
    ok((await sA('POST', '/almox/ops', { kind: 'sobra', parent_id: cons, to_loc: obra, lines: [{ material_id: cim.id, qty: 9 }] })).status === 400, 'sobra maior que o entregue é recusada');
    const sob = (await sA('POST', '/almox/ops', { kind: 'sobra', parent_id: cons, to_loc: obra, lines: [{ material_id: cim.id, qty: 3 }] })).data.id;
    ob = await card(obra);
    ok(mat(ob, cim.id).qty === 15 && mat(ob, cim.id).consumed === 5, 'devolução de sobra de 3: consumo líquido 5, obra 15');
    ok((await sA('POST', `/almox/ops/${cons}/reverse`, { note: 'teste' })).status === 400, 'consumo com sobra só estorna depois da sobra');
    ok((await sA('POST', `/almox/ops/${sob}/reverse`, { note: 'Lançada errada' })).status === 200 && mat(await card(obra), cim.id).consumed === 8, 'estorno da sobra volta o consumo para 8');
    const hist = (await sA('GET', `/almox/history?material=${cim.id}`)).data.rows;
    ok(hist.some(r => r.op_id === sob && r.reversed) && hist.some(r => r.type === 'estorno'), 'histórico mantém o lançamento estornado e o estorno');
    const hS = (await sA('GET', '/almox/history?local=sede&tipo=remessa')).data.rows, hO = (await sA('GET', `/almox/history?local=${obra}&tipo=remessa`)).data.rows;
    ok(hS.some(r => r.op_id === rem) && hO.some(r => r.op_id === rem), 'a remessa aparece no histórico da SEDE e da obra como a mesma operação');
    // Transferência obra → SEDE e obra → obra, com o mesmo fluxo de conferência
    const obra2 = (await sA('POST', '/projects', { name: 'Obra Almox Teste 2', client: 'Cliente Almox', status: 'em_andamento' })).data.id;
    ok((await sA('POST', '/almox/ops', { kind: 'remessa', from_loc: obra, to_loc: obra, lines: [{ material_id: cim.id, qty: 1 }] })).status === 400, 'origem e destino iguais são recusados');
    ok((await sA('POST', '/almox/ops', { kind: 'remessa', from_loc: obra, to_loc: 'sede', lines: [{ material_id: cim.id, qty: 13 }] })).status === 400, 'transferência acima do saldo da obra é bloqueada');
    const back = (await sA('POST', '/almox/ops', { kind: 'remessa', from_loc: obra, to_loc: 'sede', lines: [{ material_id: cim.id, qty: 5 }] })).data.id;
    sede = await card(0); ob = await card(obra);
    ok(mat(ob, cim.id).qty === 7 && mat(sede, cim.id).transit === 5 && mat(sede, cim.id).qty === 80 && sede.pending_in === 1 && ob.transit_out === 1, 'obra → SEDE: sai 5 da obra e fica em trânsito para a SEDE');
    await sA('POST', `/almox/shipments/${back}/receive`, { lines: [{ material_id: cim.id, qty: 5 }] });
    sede = await card(0);
    ok(mat(sede, cim.id).qty === 85 && mat(sede, cim.id).transit === 0 && sede.pending_in === 0, 'SEDE confere e recebe os 5 (85 sacos)');
    const o2o = (await sA('POST', '/almox/ops', { kind: 'remessa', from_loc: obra, to_loc: obra2, lines: [{ material_id: cim.id, qty: 4 }] })).data.id;
    ok((await sA('POST', `/almox/ops/${o2o}/reverse`, { note: 'Desistiu' })).status === 200 && mat(await card(obra), cim.id).qty === 7 && mat(await card(obra2), cim.id).transit === 0, 'obra → obra: cancelar devolve o pendente à obra de origem');
    const hO2 = (await sA('GET', `/almox/history?local=${obra2}&tipo=remessa`)).data.rows;
    ok(hO2.some(r => r.op_id === o2o && /Obra Almox Teste 2/.test(r.dest) && /Obra Almox Teste ·|Obra Almox Teste$/.test(r.origin)), 'transferência entre obras aparece com origem e destino');
    // 2. Furadeira: pré-cadastro com foto, chegada, empréstimo, avaria e manutenção
    const pat = `TST-${Date.now() % 1e6}`;
    ok((await sA('POST', '/almox/tools', { name: 'Furadeira teste', patrimonio: pat, kind: 'unidade', unit_value: 459.9 })).status === 400, 'cadastro exige responder se a ferramenta chegou');
    const fur = (await sA('POST', '/almox/tools', { name: 'Furadeira teste', patrimonio: pat, kind: 'unidade', arrived: 'nao', unit_value: 459.9, photo: tinyPng() })).data.id;
    ok((await sA('POST', '/almox/tools', { name: 'Outra', patrimonio: pat.toLowerCase(), kind: 'unidade', arrived: 'sim', unit_value: 10 })).status === 400, 'patrimônio duplicado é bloqueado');
    let ft = (await sA('GET', `/almox/tools/${fur}`)).data;
    ok(ft.status === 'pre' && ft.photo, 'furadeira pré-cadastrada (aguardando chegada) com foto');
    const ph = await fetch(BASE + '/api' + ft.photo.replace('/api', ''), { headers: { cookie: '' } });
    ok(ph.status === 401 || ph.status === 403, 'foto não abre sem login');
    const due = new Date(Date.now() + 5 * 86400e3).toISOString().slice(0, 10);
    ok(/chegada/.test((await sA('POST', `/almox/tools/${fur}/loan`, { project_id: obra, person: pm, due_date: due })).data.error || ''), 'pré-cadastrada não pode ser emprestada');
    await sA('POST', `/almox/tools/${fur}/arrive`, {});
    const ln = await sA('POST', `/almox/tools/${fur}/loan`, { project_id: obra, person: pm, due_date: due });
    ft = (await sA('GET', `/almox/tools/${fur}`)).data;
    ok(ln.status === 201 && ft.status === 'emprestada' && ft.where.includes('Obra Almox Teste') && ft.loans[0].person_name === 'Marcos Silva', 'emprestada: local e responsável no detalhe');
    ok((await sA('POST', `/almox/tools/${fur}/loan`, { project_id: obra, person: pm, due_date: due })).status === 400, 'ferramenta emprestada não pode ser emprestada de novo');
    ob = await card(obra);
    ok(ob.tools.emprestada >= 1 && (await sA('GET', `/almox/tools?local=${obra}`)).data.some(t => t.id === fur), 'cartão e lista da obra mostram a furadeira');
    ok((await sA('POST', `/almox/loans/${ln.data.id}/return`, { condition: 'avaria' })).status === 400, 'devolução com avaria exige descrever a avaria');
    await sA('POST', `/almox/loans/${ln.data.id}/return`, { condition: 'avaria', note: 'Mandril quebrado' });
    ft = (await sA('GET', `/almox/tools/${fur}`)).data;
    ok(ft.status === 'manutencao' && !ft.loans.length && (await card(0)).tools.manutencao >= 1, 'devolvida com avaria: em manutenção na SEDE e sem responsável');
    ok((await sA('POST', `/almox/tools/${fur}/release`, {})).data.status === 'disponivel', 'liberada do reparo: disponível na SEDE');
    // 3. Escoras: 10 emprestadas, 7 devolvidas
    const esc = (await sA('POST', '/almox/tools', { name: 'Escora teste', patrimonio: `${pat}-E`, kind: 'quantidade', total_qty: 10, arrived: 'sim', unit_value: 85 })).data.id;
    const le = await sA('POST', `/almox/tools/${esc}/loan`, { project_id: obra, person: pm, due_date: due, qty: 10 });
    await sA('POST', `/almox/loans/${le.data.id}/return`, { condition: 'bom', qty: 7 });
    let et = (await sA('GET', `/almox/tools/${esc}`)).data;
    ok(et.out === 3 && et.available === 7 && et.loans[0].open === 3 && et.loans[0].person_name === 'Marcos Silva', 'escoras: 3 continuam com a obra e o colaborador');
    ok((await sA('POST', `/almox/loans/${le.data.id}/return`, { condition: 'bom', qty: 4 })).status === 400, 'devolução acima do que está em aberto é bloqueada');
    ok((await card(obra)).tools.emprestada === 3, 'cartão da obra: 3 ferramentas sob responsabilidade');
    // 4. Ferramenta comprada pela obra: fica na obra e, no fim, é transferida para a SEDE
    const sedeBefore = (await card(0)).tools.disponivel;
    const ser = (await sA('POST', '/almox/tools', { name: 'Serra circular da obra', patrimonio: `${pat}-S`, kind: 'unidade', owner_loc: obra, arrived: 'sim', unit_value: 699 })).data.id;
    let sr = (await sA('GET', `/almox/tools/${ser}`)).data;
    ob = await card(obra);
    ok(sr.owner_loc === obra && sr.status === 'disponivel' && ob.own_tools.total === 1 && (await card(0)).tools.disponivel === sedeBefore, 'comprada pela obra: é da obra e não conta na SEDE');
    ok((await sA('GET', `/almox/tools?local=${obra}`)).data.some(t => t.id === ser) && !(await sA('GET', '/almox/tools?local=sede')).data.some(t => t.id === ser), 'aparece na lista da obra, não na da SEDE');
    const sl = await sA('POST', `/almox/tools/${ser}/loan`, { project_id: obra, person: pm, due_date: due });
    ok(sl.status === 201 && /Bloqueada|devolução/.test((await sA('POST', `/almox/tools/${ser}/transfer`, {})).data.error || ''), 'com empréstimo em aberto, não transfere');
    await sA('POST', `/almox/loans/${sl.data.id}/return`, { condition: 'bom' });
    sr = (await sA('POST', `/almox/tools/${ser}/transfer`, { note: 'Fim da obra' })).data;
    ok(sr.owner_loc === 0 && sr.status === 'pre' && (await card(obra)).own_tools.total === 0, 'transferida: passa a ser da SEDE, aguardando chegada');
    await sA('POST', `/almox/tools/${ser}/arrive`, {});
    ok((await card(0)).tools.disponivel === sedeBefore + 1 && (await sA('GET', '/almox/history?tipo=transferencia')).data.rows.some(r => r.tool_id === ser && r.dest === 'SEDE'), 'chegou à SEDE: disponível para empréstimo, com a transferência no histórico');
    // 5. Valores (R$)
    const areia = (await sA('POST', '/almox/materials', { code: 'TST-AREIA', name: 'Areia média teste', unit: 'm³', unit_value: '120,50' })).data;
    ok(areia.unit_value === 120.5, 'material com valor unitário (aceita vírgula)');
    ok((await sA('POST', '/almox/materials', { code: 'TST-X', name: 'X', unit: 'un', unit_value: 'abc' })).status === 400, 'valor inválido é recusado');
    ok((await sA('POST', '/almox/materials', { code: 'TST-X', name: 'X', unit: 'un' })).status === 400 && (await sA('POST', '/almox/materials', { code: 'TST-X', name: 'X', unit: 'un', unit_value: 0 })).status === 400, 'valor do material é obrigatório e maior que zero');
    ok((await sA('POST', '/almox/tools', { name: 'Sem valor', patrimonio: `${pat}-N`, kind: 'unidade', arrived: 'sim' })).status === 400, 'valor da ferramenta é obrigatório');
    const v0 = (await card(0)).stock_value;
    await sA('POST', '/almox/ops', { kind: 'entrada', to_loc: 'sede', lines: [{ material_id: areia.id, qty: 10, unit_value: '130' }] });
    const mv = (await sA('GET', '/almox/materials')).data.materials.find(m => m.id === areia.id);
    ok(mv.unit_value === 130 && Math.abs((await card(0)).stock_value - v0 - 1300) < 0.01, 'valor pago na entrada vira a referência e soma no valor do estoque da SEDE');
    ok((await sA('GET', `/almox/history?material=${areia.id}`)).data.rows.some(r => r.items?.some(i => /R\$ 130,00/.test(i.qty))), 'histórico mostra o valor da entrada');
    const tv = (await sA('POST', '/almox/tools', { name: 'Martelete teste', patrimonio: `${pat}-V`, kind: 'unidade', arrived: 'sim', unit_value: '1.890,00' })).data.id;
    ok((await sA('GET', `/almox/tools/${tv}`)).data.unit_value === 1890, 'ferramenta com valor de compra');
    ok((await sA('PUT', `/almox/tools/${tv}`, { name: 'Martelete teste', patrimonio: `${pat}-V`, unit_value: '1750' })).data.history.some(e => e.kind === 'edicao' && /valor/.test(e.note || '')), 'mudança de valor fica no histórico da ferramenta');
    // 6. Importação por planilha (materiais e ferramentas)
    const tpl = await sA('GET', '/almox/import/template');
    ok(tpl.status === 200 && /spreadsheetml/.test(tpl.headers.get('content-type') || ''), 'planilha modelo do almoxarifado para baixar');
    const MH = ['Código *', 'Descrição *', 'Unidade *', 'Valor unitário (R$)', 'Saldo inicial', 'Local do saldo'];
    const TH = ['Patrimônio', 'Nome ou descrição *', 'Controle', 'Quantidade', 'Valor (R$)', 'De quem é', 'Já chegou? *', 'Observação'];
    const obraCode = (await sA('GET', `/projects/${obra}`)).data.code;
    const xf = (mats, tls) => ({ name: 'almox.xlsx', data: writeXlsx([{ name: 'Materiais', header: true, rows: [MH, ...mats] }, { name: 'Ferramentas', header: true, rows: [TH, ...tls] }]).toString('base64') });
    const bad = xf([['TST-IMP1', 'Brita 1 teste', 'm³', 'xx', 5, 'OBRA-INEXISTENTE']], [['', 'Betoneira teste', 'Individual', 1, 3500, 'SEDE', 'talvez', ''], [`${pat}-V`, 'Duplicada', '', '', '', '', 'Sim', ''], ['', 'Sem valor', '', '', '', '', 'Sim', '']]);
    const pvb = (await sA('POST', '/almox/import/preview', { file: bad })).data;
    ok(pvb.totals.errors === 4 && pvb.materials[0].errors.length === 2 && pvb.tools[1].errors.some(e => /já existe/.test(e)) && pvb.tools[2].errors.some(e => /valor/i.test(e)), 'prévia aponta erros por linha (valor, local, chegou, patrimônio repetido, valor obrigatório)');
    ok((await sA('POST', '/almox/import', { file: bad })).status === 400 && !(await sA('GET', '/almox/materials')).data.materials.some(m => m.code === 'TST-IMP1'), 'com erro, nada é importado');
    const good = xf([['TST-IMP1', 'Brita 1 teste', 'm³', '95,00', 5, 'SEDE'], ['TST-IMP1', 'Brita 1 teste', 'm³', '', 2, obraCode], ['', 'Prego 17x21 teste', 'kg', 22, '', ''], ['TST-AREIA', 'Areia média teste', 'm³', 140, 3, 'SEDE']],
      [['', 'Betoneira teste', 'Individual', 1, 3500, 'SEDE', 'Sim', ''], ['', 'Andaime teste', 'Por quantidade', 20, '85,5', obraCode, 'Não', 'comprado pela obra']]);
    const pvg = (await sA('POST', '/almox/import/preview', { file: good })).data;
    ok(pvg.totals.errors === 0 && pvg.totals.new_materials === 2 && pvg.materials[2].code.startsWith('MAT-') && pvg.tools[0].patrimonio.startsWith('FER-') && pvg.totals.tools_value === 3500 + 20 * 85.5, 'prévia sem erros: códigos e patrimônios gerados, valores somados');
    const ik = `tst-${Date.now()}-imp`;
    const ir = (await sA('POST', '/almox/import', { file: good, request_key: ik })).data;
    ok(ir.materials === 3 && ir.entries === 2 && ir.tools === 2 && (await sA('POST', '/almox/import', { file: good, request_key: ik })).data.duplicate, 'importa materiais, saldo inicial por local e ferramentas (duplo clique não duplica)');
    const md = (await sA('GET', '/almox/materials')).data.materials;
    const brita = md.find(m => m.code === 'TST-IMP1');
    ok(brita.unit_value === 95 && brita.disp[0] === 5 && brita.disp[obra] === 2 && md.find(m => m.id === areia.id).unit_value === 140 && md.find(m => m.id === areia.id).disp[0] === 13, 'saldos e valores importados (material existente recebe saldo e novo valor)');
    const itl = (await sA('GET', '/almox/tools?q=teste')).data;
    const anda = itl.find(t => t.name === 'Andaime teste');
    ok(itl.find(t => t.name === 'Betoneira teste')?.status === 'disponivel' && anda?.owner_loc === obra && anda.pre && anda.total_qty === 20 && anda.unit_value === 85.5, 'ferramentas importadas com dona, situação e valor');
    ok((await sM('POST', '/almox/import/preview', { file: good })).status === 403, 'sem a seção liberada, não importa');
  }

  // ---------- Férias coletivas ----------
  console.log('\nFérias coletivas');
  {
    const cA = await login('ana@charao.eng.br');
    const cM = await login('marcos@charao.eng.br');
    const ymd = d => d.toISOString().slice(0, 10);
    const ago = n => ymd(new Date(Date.now() - n * 86400e3));
    const Y = Number(ymd(new Date()).slice(0, 4)) + 1;
    const team = async (name, extra) => (await cA('POST', '/team', { name, job_title: 'Teste coletiva', responsibilities: 'Pessoa fictícia para o teste de férias coletivas.', department: 'Coletiva', ...extra })).data.id;
    const pA = await team('Coletiva Veterano', { admission_date: ago(500) });
    const pB = await team('Coletiva Novato', { admission_date: ago(100) });
    const pC = await team('Coletiva PJ', { admission_date: ago(130), employment: 'pj' });
    const pD = await team('Coletiva Sem Admissão', {});
    const ids = [pA, pB, pC, pD];
    // Início válido (segunda-feira, sem feriado nos 2 dias seguintes)
    const monday = async (from, days) => {
      let d = new Date(`${from}T00:00:00Z`);
      for (let k = 0; k < 12; k++) {
        while (d.getUTCDay() !== 1) d = new Date(d.getTime() + 86400e3);
        const r = await cA('POST', '/vacations/collective/preview', { start_date: ymd(d), end_date: ymd(new Date(d.getTime() + (days - 1) * 86400e3)), user_ids: ids });
        if (r.status === 200 || !/feriado/.test(r.data.error || '')) return { s: ymd(d), e: ymd(new Date(d.getTime() + (days - 1) * 86400e3)), r };
        d = new Date(d.getTime() + 7 * 86400e3);
      }
    };
    const P1 = await monday(`${Y}-02-01`, 20);
    const pv = P1.r.data;
    const row = id => pv.people.find(p => p.id === id);
    ok(P1.r.status === 200 && pv.days === 20 && pv.included === 3, `prévia da coletiva: 20 dias, 3 pessoas entram (${pv.included})`);
    ok(row(pA).vacation_days === 20 && row(pA).paid_leave === 0, 'quem tem saldo desconta os 20 dias das férias');
    ok(row(pB).paid_leave > 0 && row(pB).vacation_days + row(pB).paid_leave === 20 && row(pB).notes.some(n => /Menos de 12 meses/.test(n)), 'menos de 12 meses: proporcional + licença remunerada, com aviso ao RH');
    ok(row(pC).mode === 'pj' && row(pC).paid_leave > 0, 'PJ: desconta o saldo do acordo e o resto vira licença remunerada');
    ok(/admissão/.test(row(pD).skip || ''), 'sem data de admissão fica fora, com o motivo');
    ok(pv.warnings.some(w => /15 dias/.test(w)), 'lembra a comunicação ao Ministério do Trabalho e ao sindicato');
    const short = await cA('POST', '/vacations/collective/preview', { start_date: P1.s, end_date: ymd(new Date(Date.parse(P1.s) + 8 * 86400e3)), user_ids: ids });
    ok(short.status === 400 && /mínimo 10 dias/.test(short.data.error), 'coletiva com menos de 10 dias é recusada');
    const sat = ymd(new Date(Date.parse(P1.s) - 2 * 86400e3));
    ok(/domingo/.test((await cA('POST', '/vacations/collective/preview', { start_date: sat, end_date: ymd(new Date(Date.parse(sat) + 19 * 86400e3)), user_ids: ids })).data.error || ''), 'não começa nos 2 dias antes do domingo');
    ok((await cM('POST', '/vacations/collective/preview', { start_date: P1.s, end_date: P1.e, user_ids: ids })).status === 403, 'colaborador não lança férias coletivas');
    // Tarefa que vence no período e obra com o calendário parado
    const proj = (await cA('POST', '/projects', { name: 'Obra Coletiva Teste', client: 'Cliente Coletiva', status: 'em_andamento', member_ids: [pA] })).data.id;
    const due = ymd(new Date(Date.parse(P1.s) + 3 * 86400e3));
    const tk = (await cA('POST', '/tasks', { project_id: proj, title: 'Entrega na coletiva', description: 'Teste', assignee_id: pA, priority: 'media', proof_type: 'nenhuma', due_date: due })).data.id;
    const body = { start_date: P1.s, end_date: P1.e, user_ids: ids, project_ids: [proj], note: 'Recesso fictício' };
    ok((await cA('POST', '/vacations/collective/preview', body)).data.tasks.some(t => t.id === tk), 'prévia lista as tarefas que vencem no período');
    const noAns = await cA('POST', '/vacations/collective', body);
    ok(noAns.status === 400 && /Sim ou Não/.test(noAns.data.error), 'sem a resposta Sim/Não sobre os prazos, não lança');
    const made = await cA('POST', '/vacations/collective', { ...body, shift_tasks: 'sim' });
    ok(made.status === 201 && made.data.people === 3 && made.data.moved >= 1, 'férias coletivas lançadas para 3 pessoas e prazos reagendados');
    const t = (await cA('GET', `/tasks/${tk}`)).data;
    ok(t.due_date > P1.e && t.reschedule_count === 1 && t.reschedules[0].reason_name === 'Férias coletivas', 'prazo vai para depois da volta, com a justificativa "Férias coletivas"');
    const ua = (await cA('GET', `/vacations/user/${pA}`)).data;
    ok(ua.summary.available === 10 && ua.requests.some(v => v.collective_id === made.data.id && v.status === 'aprovada'), 'férias aprovadas na ficha da pessoa e saldo descontado');
    ok((await cA('GET', `/vacations/user/${pB}`)).data.requests.some(v => v.paid_leave_days > 0), 'licença remunerada registrada nas férias da pessoa');
    const cal = (await cA('GET', `/projects/${proj}/calendar?year=${Y}`)).data;
    ok(JSON.stringify(cal).split('Férias coletivas').length - 1 >= 20, 'dias da coletiva parados no calendário da obra escolhida');
    ok(/Já tem férias/.test((await cA('POST', '/vacations/collective/preview', body)).data.people.find(p => p.id === pA).skip || ''), 'quem já está nas coletivas não entra de novo (outro setor pode ter coletiva no mesmo período)');
    // Limite de 2 por ano
    const P2 = await monday(`${Y}-06-01`, 10);
    ok((await cA('POST', '/vacations/collective', { start_date: P2.s, end_date: P2.e, user_ids: [pA] })).status === 201, 'segunda coletiva no ano');
    const P3 = await monday(`${Y}-10-01`, 10);
    ok(P3.r.status === 200 && /até 2 por ano/.test(P3.r.data.people.find(p => p.id === pA).skip || '') && !P3.r.data.people.find(p => p.id === pB).skip, 'terceira coletiva no ano: a pessoa que já teve 2 fica fora; as outras entram');
    // Cancelar devolve o saldo e libera o calendário
    const list = (await cA('GET', '/vacations/collective')).data;
    ok(list.some(c => c.id === made.data.id && c.people === 3 && c.can_cancel), 'lista das coletivas com o número de pessoas');
    ok((await cA('POST', `/vacations/collective/${made.data.id}/cancel`, { note: 'Teste' })).status === 200, 'coletiva cancelada antes de começar');
    ok((await cA('GET', `/vacations/user/${pA}`)).data.summary.available === 20 && !JSON.stringify((await cA('GET', `/projects/${proj}/calendar?year=${Y}`)).data).includes('Férias coletivas'), 'cancelar devolve o saldo e tira os dias do calendário');
    ok(!(await cA('GET', '/vacations/collective')).data.some(c => c.id === made.data.id), 'cancelada sai da lista');
    // Recesso: sem mínimo de dias, desconta das férias
    const plus = (d, n) => ymd(new Date(Date.parse(d) + n * 86400e3));
    const pR = await team('Recesso Veterano', { admission_date: ago(500) });
    const rec = (s, n, users = [pR], extra = {}) => ({ kind: 'recesso', start_date: s, end_date: plus(s, n - 1), user_ids: users, ...extra });
    const avail = async id => (await cA('GET', `/vacations/user/${id}`)).data.summary.available;
    const s0 = P1.s;
    ok((await cM('POST', '/vacations/collective/preview', rec(s0, 3))).status === 403, 'colaborador não lança recesso');
    ok((await cA('POST', '/vacations/collective/preview', { ...rec(s0, 3), kind: 'outro' })).status === 400, 'tipo desconhecido é recusado');
    const rs = await cA('POST', '/vacations/collective/preview', rec(plus(s0, -2), 3));
    ok(rs.status === 200 && rs.data.people[0].vacation_days === 3 && rs.data.warnings.some(w => /5 dias/.test(w)), 'recesso de 3 dias começando no sábado é aceito, com aviso sobre a regra das férias');
    const r1 = await cA('POST', '/vacations/collective', rec(s0, 1, [pR, pB], { project_ids: [proj] }));
    ok(r1.status === 201 && r1.data.kind === 'recesso' && await avail(pR) === 29, 'recesso de 1 dia desconta 1 dia das férias');
    ok(JSON.stringify((await cA('GET', `/projects/${proj}/calendar?year=${Y}`)).data).includes('Recesso'), 'dia do recesso parado no calendário da obra');
    const r2 = await cA('POST', '/vacations/collective', rec(plus(s0, 7), 2));
    const r3 = await cA('POST', '/vacations/collective', rec(plus(s0, 14), 3));
    ok(r2.status === 201 && r3.status === 201 && await avail(pR) === 24, 'vários recessos no ano, sem limite');
    ok((await cA('GET', `/vacations/user/${pR}`)).data.requests.every(v => v.collective_kind === 'recesso'), 'histórico da pessoa identifica o recesso');
    ok(!(await cA('POST', '/vacations/collective/preview', { start_date: P2.s, end_date: P2.e, user_ids: [pR] })).data.people[0].skip, 'recessos não contam no limite de 2 férias coletivas por ano');
    const vp = (s, days) => cA('POST', '/vacations/preview', { user_id: pR, start_date: s, days });
    ok((await vp(P2.s, 14)).data.ok === true, 'recessos não gastam as 3 partes das férias');
    ok((await vp(P2.s, 4)).data.ok === false, 'férias comuns continuam com o mínimo de 5 dias');
    ok((await cA('POST', '/vacations/collective', rec(plus(s0, 21), 21))).status === 201 && await avail(pR) === 3, 'recesso maior deixa 3 dias de saldo');
    ok((await vp(P2.s, 3)).data.ok === true && (await vp(P2.s, 2)).data.ok === false, 'sobra menor que 5 dias pode ser tirada inteira');
    const over = (await cA('POST', '/vacations/collective/preview', rec(plus(s0, 60), 5))).data.people[0];
    ok(over.vacation_days + over.paid_leave === 5 && over.vacation_days >= 3, 'o que passa do saldo vira licença remunerada');
    ok((await cA('GET', '/vacations/collective')).data.some(c => c.id === r1.data.id && c.kind === 'recesso' && c.people === 2), 'recesso aparece na lista');
    ok((await cA('POST', `/vacations/collective/${r1.data.id}/cancel`, {})).status === 200 && await avail(pR) === 4, 'cancelar o recesso devolve o dia ao saldo');
  }

  // ---------- Vínculo (Efetivo, PJ, Estagiário): férias por vínculo e ausência combinada ----------
  console.log('\nVínculo e ausência combinada');
  {
    const vA = await login('ana@charao.eng.br');
    const ymd = d => d.toISOString().slice(0, 10);
    const ago = n => ymd(new Date(Date.now() - n * 86400e3));
    const fut = n => ymd(new Date(Date.now() + n * 86400e3));
    const pj = (await vA('POST', '/team', { name: 'PJ Fictício', job_title: 'Projetista', responsibilities: 'Desenvolve projetos executivos e compatibilização.', admission_date: ago(130), employment: 'pj' })).data;
    ok(pj.employment === 'pj', 'vínculo PJ salvo no Cadastro da Equipe');
    ok((await vA('POST', '/team', { name: 'Vínculo inválido', job_title: 'Teste', responsibilities: 'Responsabilidades de teste.', employment: 'outro' })).status === 400, 'vínculo inválido é recusado');
    let vu = (await vA('GET', `/vacations/user/${pj.id}`)).data;
    ok(vu.summary.mode === 'pj' && vu.summary.available === 10, `PJ: proporcional — 4 meses completos = 10 dias (${vu.summary.available})`);
    ok(!(await vA('POST', '/vacations/preview', { user_id: pj.id, start_date: fut(10), days: 11 })).data.ok, 'PJ: não passa do proporcional já adquirido');
    const pv1 = (await vA('POST', '/vacations/preview', { user_id: pj.id, start_date: fut(10), days: 1 })).data;
    ok(pv1.ok && pv1.mode === 'pj' && pv1.period.balance_after === 9, 'PJ: pode tirar 1 dia (partes livres), antes de completar 12 meses');
    ok((await vA('POST', '/vacations', { user_id: pj.id, start_date: fut(10), days: 3 })).status === 201, 'PJ: férias do acordo lançadas pelo gestor');
    vu = (await vA('GET', `/vacations/user/${pj.id}`)).data;
    ok(vu.summary.available === 7 && vu.periods.some(p => p.right === 10), 'PJ: saldo desconta o que foi tirado');
    const es = (await vA('POST', '/team', { name: 'Estagiária Fictícia', job_title: 'Estagiária de engenharia', responsibilities: 'Apoio ao planejamento e às medições de obra.', admission_date: ago(40), employment: 'estagio' })).data;
    const esV = (await vA('GET', `/vacations/user/${es.id}`)).data.summary;
    ok(esV.mode === 'estagio' && esV.label === 'Recesso' && esV.available === 2 && esV.advance === 5, 'Estagiário: recesso proporcional (1 mês = 2 dias) e pode antecipar até 5');
    const esP = (await vA('POST', '/vacations/preview', { user_id: es.id, start_date: fut(15), days: 7 })).data;
    ok(esP.ok && esP.period.balance_after === -5 && esP.warnings.some(w => /Antecipa 5/.test(w)), 'Estagiário: antecipa até 5 dias além do saldo (aviso de desconto nos próximos meses)');
    ok(!(await vA('POST', '/vacations/preview', { user_id: es.id, start_date: fut(15), days: 8 })).data.ok, 'Estagiário: não antecipa mais que 5 dias');
    const vMar = await login('marcos@charao.eng.br');
    ok(!(await vMar('POST', '/vacations/preview', { start_date: fut(40), days: 1 })).data.ok, 'Efetivo (sem vínculo informado): continua a regra padrão (mínimo 5 dias)');
    // Ausência combinada
    ok((await vMar('POST', '/absences', { kind: 'reposicao', off_date: fut(5) })).status === 400, 'falta com reposição exige o dia da reposição');
    ok(/fim do mês seguinte/.test((await vMar('POST', '/absences', { kind: 'reposicao', off_date: fut(5), makeup_date: fut(80) })).data.error || ''), 'a reposição é até o fim do mês seguinte à falta');
    ok((await vMar('POST', '/absences', { kind: 'reposicao', off_date: ago(2), makeup_date: fut(3) })).status === 400, 'a pessoa não combina ausência no passado');
    const abTask = (await vA('POST', '/tasks', { project_id: 1, title: 'Entrega no dia da ausência', description: 'Teste', assignee_id: 4, proof_type: 'nenhuma', start_date: fut(1), due_date: fut(5) })).data.id;
    ok((await vMar('POST', '/absences/preview', { off_date: fut(5) })).data.conflicts.some(c => c.id === abTask), 'prévia da ausência lista as tarefas com entrega no dia');
    const abNo = await vMar('POST', '/absences', { kind: 'reposicao', off_date: fut(5), makeup_date: fut(8) });
    ok(abNo.status === 400 && /proponha um novo prazo ou explique/.test(abNo.data.error || ''), 'ausência em dia com entrega exige novo prazo ou explicação');
    ok((await vMar('POST', '/absences', { kind: 'reposicao', off_date: fut(5), makeup_date: fut(8), reschedules: [{ task_id: abTask, new_due: fut(5) }] })).status === 400, 'novo prazo não pode cair no dia da ausência');
    // todas as tarefas com entrega no dia (inclusive as do banco de exemplo, conforme a hora em que o teste roda)
    const abAll = (await vMar('POST', '/absences/preview', { off_date: fut(5) })).data.conflicts.map(c => ({ task_id: c.id, explanation: 'Entrego no dia anterior' }));
    const ab = await vMar('POST', '/absences', { kind: 'reposicao', off_date: fut(5), makeup_date: fut(8), note: 'Consulta médica', reschedules: abAll });
    ok(ab.status === 201 && ab.data.status === 'solicitada', 'a pessoa combina a ausência (aguarda o gestor)');
    ok((await vMar('POST', `/absences/${ab.data.id}/approve`, {})).status === 403, 'a própria pessoa não aprova');
    ok((await vMar('POST', '/absences', { kind: 'descontada', off_date: fut(5) })).status === 400, 'não combina duas ausências no mesmo dia');
    ok((await vA('GET', '/absences/me')).data.approvals.some(a => a.id === ab.data.id), 'aparece para o gestor aprovar');
    ok((await vA('GET', '/absences/me')).data.approvals.find(a => a.id === ab.data.id).reschedules.some(r => r.task_id === abTask && r.explanation === 'Entrego no dia anterior'), 'o líder vê a explicação de cada tarefa');
    ok(/Responda se cria a tarefa/.test((await vA('POST', `/absences/${ab.data.id}/approve`, {})).data.error || ''), 'aprovar falta com reposição pergunta se cria a tarefa de confirmação (sem padrão)');
    ok((await vA('POST', `/absences/${ab.data.id}/approve`, { create_task: true })).status === 200, 'gestor aprova o combinado (Sim: cria a tarefa)');
    const abMk = (await vMar('GET', '/absences/me')).data.mine.find(a => a.id === ab.data.id);
    const abMkT = (await vA('GET', `/tasks/${abMk.task_id}`)).data;
    ok(abMk.task_id && abMkT.assignee_id === 4 && abMkT.due_date === fut(8) && abMkT.start_date === fut(8) && /Confirmar presença/.test(abMkT.title), 'tarefa no dia da reposição para a pessoa confirmar a presença');
    const abT = (await vA('GET', `/tasks/${abTask}`)).data;
    ok(abT.due_date === fut(5) && abT.history.some(h => h.action === 'Prazo mantido (acordado com o líder)' && /Entrego no dia anterior/.test(h.details || '')), 'aprovado: prazo mantido e explicação no histórico da tarefa');
    ok((await vA('POST', `/absences/${ab.data.id}/makeup_done`, {})).status === 400, 'reposição só é conferida a partir do dia combinado');
    ok((await vMar('POST', `/absences/${ab.data.id}/cancel`, {})).status === 403 && (await vA('POST', `/absences/${ab.data.id}/cancel`, {})).status === 200, 'aprovada: só o gestor cancela');
    ok((await vA('GET', `/tasks/${abMk.task_id}`)).data.cancelled_at, 'ausência cancelada: a tarefa de confirmação é cancelada');
    ok((await vA('POST', '/absences', { user_id: es.id, kind: 'reposicao', off_date: ago(3), makeup_date: ago(1) })).status === 400, 'gestor lançando falta com reposição responde se cria a tarefa');
    const ab2 = (await vA('POST', '/absences', { user_id: es.id, kind: 'reposicao', off_date: ago(3), makeup_date: ago(1), create_task: false })).data;
    ok(ab2.status === 'aprovada', 'lançada pelo gestor já fica aprovada');
    ok((await vA('GET', '/absences/me')).data.checks.some(a => a.id === ab2.id), 'reposição com data passada aparece para conferir');
    ok((await vA('POST', `/absences/${ab2.id}/makeup_missed`, {})).status === 200 && !(await vA('GET', '/absences/me')).data.checks.some(a => a.id === ab2.id), 'reposição não cumprida: sai da conferência (vira falta descontada)');
    const ab4 = (await vA('POST', '/absences', { user_id: es.id, kind: 'reposicao', off_date: fut(25), makeup_date: fut(27), create_task: true })).data;
    const ab4a = (await vA('GET', '/absences/me')).data.upcoming.find(a => a.id === ab4.id);
    ok(ab4a.task_id, 'lançada pelo gestor com Sim: tarefa criada');
    const ab4c = await vA('POST', `/tasks/${ab4a.task_id}/actions/conclude`, {}); if (ab4c.status !== 200) console.log('conclude', ab4c.status, ab4c.data);
    ok((await vA('GET', '/absences/me')).data.upcoming.find(a => a.id === ab4.id).makeup_status === 'cumprida', 'tarefa de confirmação concluída/aprovada: reposição cumprida');
    const ab3 = (await vA('POST', '/absences', { user_id: pj.id, kind: 'descontada', off_date: fut(20) })).data;
    ok(ab3.status === 'aprovada', 'falta descontada lançada pelo gestor');
    ok((await vA('POST', '/absences', { user_id: pj.id, kind: 'descontada', off_date: fut(10) })).status === 400, 'não lança ausência dentro de férias/recesso já lançados');
    // Histórico: quem solicitou e quem aprovou conferem; só o administrador exclui as aprovadas
    const lhFel = await login('felipe@charao.eng.br');
    const lhRic = await login('ricardo@charao.eng.br');
    const lhReq = (await lhFel('POST', '/absences', { kind: 'descontada', off_date: fut(60), note: 'Assunto pessoal' })).data;
    ok((await vA('POST', `/absences/${lhReq.id}/delete`, { note: 'x' })).status === 400, 'solicitação ainda não aprovada não é excluída');
    ok((await lhRic('POST', `/absences/${lhReq.id}/approve`, {})).status === 200, 'gestor aprova a ausência');
    const lhKey = `a${lhReq.id}`;
    const lhMine = (await lhFel('GET', '/leave-history')).data;
    ok(lhMine.mine.some(r => r.key === lhKey && r.status === 'aprovada' && r.decided_by_name) && !lhMine.all && !lhMine.can_delete, 'quem solicitou confere a solicitação e quem aprovou');
    ok((await lhRic('GET', '/leave-history')).data.approved.some(r => r.key === lhKey && r.user_name.startsWith('Felipe')), 'o gestor confere as que aprovou');
    ok(!(await vMar('GET', '/leave-history')).data.mine.some(r => r.key === lhKey) && !(await vMar('GET', '/leave-history')).data.approved.some(r => r.key === lhKey), 'outra pessoa não vê');
    const lhAna = (await vA('GET', '/leave-history')).data;
    ok(lhAna.can_delete && lhAna.all.some(r => r.key === lhKey) && lhAna.all.every(r => r.status === 'aprovada'), 'administrador vê todas as aprovadas');
    ok((await lhRic('POST', `/absences/${lhReq.id}/delete`, { note: 'x' })).status === 403 && (await lhFel('POST', `/absences/${lhReq.id}/delete`, { note: 'x' })).status === 403, 'gestor e solicitante não excluem');
    ok((await vA('POST', `/absences/${lhReq.id}/delete`, {})).status === 400, 'exclusão exige o motivo');
    ok((await vA('POST', `/absences/${lhReq.id}/delete`, { note: 'Lançada por engano' })).status === 200 && !(await lhFel('GET', '/leave-history')).data.mine.some(r => r.key === lhKey), 'administrador exclui a ausência aprovada');
    const lhAud = (await vA('GET', '/audit')).data; ok((Array.isArray(lhAud) ? lhAud : lhAud.items || lhAud.logs).some(l => l.entity === 'absence' && l.entity_id === lhReq.id && /excluída/.test(l.action) && /Lançada por engano/.test(typeof l.details === 'string' ? l.details : JSON.stringify(l.details || ''))), 'exclusão registrada na Auditoria');
    const lhTaskAb = (await vA('POST', '/absences', { user_id: es.id, kind: 'reposicao', off_date: fut(45), makeup_date: fut(47), create_task: true })).data;
    const lhTaskId = (await vA('GET', '/absences/me')).data.upcoming.find(a => a.id === lhTaskAb.id).task_id;
    await vA('POST', `/absences/${lhTaskAb.id}/delete`, { note: 'Teste' });
    ok(!!(await vA('GET', `/tasks/${lhTaskId}`)).data.cancelled_at, 'excluir a ausência cancela a tarefa de confirmação de presença');
    const lhVac = (await vA('GET', `/vacations/user/${pj.id}`)).data;
    const lhVacR = lhVac.requests.find(r => r.status === 'aprovada' && r.days === 3);
    ok((await lhRic('POST', `/vacations/${lhVacR.id}/delete`, { note: 'x' })).status === 403, 'gestor não exclui férias aprovadas');
    ok((await vA('POST', `/vacations/${lhVacR.id}/delete`, { note: 'Teste' })).status === 200, 'administrador exclui férias aprovadas');
    const lhVac2 = (await vA('GET', `/vacations/user/${pj.id}`)).data;
    ok(!lhVac2.requests.some(r => r.id === lhVacR.id) && lhVac2.summary.available === lhVac.summary.available + 3, 'os dias voltam para o saldo');
  }

  // ---------- Alertas dos indicadores do projeto ----------
  console.log('\nAlertas dos indicadores do projeto');
  {
    const paA = await login('ana@charao.eng.br');
    ok((await paA('GET', '/projects/1/alerts')).data.alerts.length === 0 && (await paA('GET', '/projects/1/alerts')).data.can_edit === true, 'projeto sem alertas configurados');
    ok((await paA('PUT', '/projects/1/alerts', { alerts: [{ indicator: 'atrasadas', warn: 5, crit: 3 }] })).status === 400, 'atrasadas: crítico não pode ser menor que atenção');
    ok((await paA('PUT', '/projects/1/alerts', { alerts: [{ indicator: 'no_prazo', warn: 70, crit: 90 }] })).status === 400, 'no prazo: crítico não pode ser maior que atenção');
    const paS = (await paA('PUT', '/projects/1/alerts', { alerts: [{ indicator: 'atrasadas', warn: '2', crit: 5 }, { indicator: 'no_prazo', warn: '80,5', crit: '' }, { indicator: 'inexistente', warn: 1 }, { indicator: 'vencem_7d', warn: '', crit: '' }] })).data;
    ok(paS.alerts.length === 2 && paS.alerts.find(a => a.indicator === 'no_prazo').warn === 80.5 && paS.alerts.find(a => a.indicator === 'no_prazo').crit === null, 'alertas salvos (em branco = sem alerta; indicador desconhecido ignorado)');
    ok((await login('marcos@charao.eng.br').then(c => c('PUT', '/projects/1/alerts', { alerts: [] }))).status >= 403, 'só quem gerencia o projeto define os alertas');
    ok((await paA('GET', '/projects/2/alerts')).data.alerts.length === 0, 'alertas são de cada projeto');
    await paA('PUT', '/projects/1/alerts', { alerts: [] });
  }

  // ---------- Cotações do projeto ----------
  console.log('\nCotações');
  {
    const qA = await login('ana@charao.eng.br');
    const qP = 1;
    const ymd = d => d.toISOString().slice(0, 10);
    const qToday = ymd(new Date(Date.now() - 3 * 3600e3));
    ok((await qA('GET', `/projects/${qP}/quotes/summary`)).data.enabled === false && (await qA('GET', `/projects/${qP}/quotes`)).status === 400, 'cotações só existem no projeto marcado no cadastro');
    ok((await qA('PUT', `/projects/${qP}`, { has_quotes: 1 })).status === 200 && (await qA('GET', `/projects/${qP}`)).data.has_quotes === 1, 'cadastro do projeto: "Este projeto terá cotações" marcado');
    ok((await qA('GET', `/projects/${qP}/quotes/summary`)).data.enabled === true && (await qA('GET', `/projects/${qP}/quotes/summary`)).data.items === 0, 'projeto marcado sem itens: resumo vazio');
    const qS1 = (await qA('POST', '/suppliers', { name: 'Fornecedor Fictício Alfa', cnpj: '00.000.000/0001-01', disciplines: 'Climatização, Elétrica' })).data;
    const qS2 = (await qA('POST', '/suppliers', { name: 'Fornecedor Fictício Beta' })).data;
    const qS3 = (await qA('POST', '/suppliers', { name: 'Fornecedor Fictício Gama' })).data;
    ok(qS1.id && qS1.disciplines.length === 2, 'fornecedor cadastrado com disciplinas');
    ok(qS1.name === 'FORNECEDOR FICTÍCIO ALFA', 'nome do fornecedor gravado em maiúsculas, com acentos');
    ok((await qA('GET', '/suppliers')).data.every(x => x.name === x.name.toLocaleUpperCase('pt-BR')), 'todos os fornecedores em maiúsculas');
    ok((await qA('POST', '/suppliers', { name: 'Duplicado', cnpj: '00.000.000/0001-01' })).status === 400, 'CNPJ não se repete no cadastro');
    const qI1 = (await qA('POST', `/projects/${qP}/quotes/items`, { discipline: 'Climatização', description: 'Sistema fictício de água gelada', qty: '1', unit: 'vb', abc: 'a' })).data.id;
    const qI2 = (await qA('POST', `/projects/${qP}/quotes/items`, { discipline: 'Climatização', description: 'Dutos fictícios', qty: '120,5', unit: 'm' })).data.id;
    const qI3 = (await qA('POST', `/projects/${qP}/quotes/items`, { discipline: 'Elétrica', description: 'Quadro fictício' })).data.id;
    ok(qI1 && qI2 && qI3, 'itens cadastrados por disciplina');
    ok((await qA('POST', `/projects/${qP}/quotes/requests`, { supplier_id: qS1.id, item_ids: [qI1, qI2], sent_date: qToday })).status === 400, 'solicitação exige a evidência do envio');
    const qPng = [{ data: tinyPng(), name: 'envio.png' }];
    const qR1 = (await qA('POST', `/projects/${qP}/quotes/requests`, { supplier_id: qS1.id, item_ids: [qI1, qI2], sent_date: qToday, channel: 'E-mail', due_date: qToday, files: qPng })).data.id;
    const qR2 = (await qA('POST', `/projects/${qP}/quotes/requests`, { supplier_id: qS2.id, item_ids: [qI1], sent_date: qToday, channel: 'WhatsApp', files: qPng })).data.id;
    const qR3 = (await qA('POST', `/projects/${qP}/quotes/requests`, { supplier_id: qS3.id, item_ids: [qI1, qI2], sent_date: qToday, files: qPng })).data.id;
    ok(qR1 && qR2 && qR3, 'solicitações registradas com evidência');
    ok((await qA('POST', `/projects/${qP}/quotes/requests`, { supplier_id: qS1.id, item_ids: [qI1], sent_date: '2099-01-01', files: qPng })).status === 400, 'envio não pode ser no futuro');
    let qM = (await qA('GET', `/projects/${qP}/quotes`)).data;
    ok(qM.summary.buckets.nenhuma === 3 && qM.summary.requests.total === 3 && qM.summary.requests.enviada === 3 && qM.summary.no_request === 1, 'mapa: nenhuma proposta ainda, 3 enviadas, 1 item sem solicitação');
    ok((await qA('POST', `/quote-requests/${qR1}/receive`, { prices: [{ item_id: qI3, price: 10 }] })).status === 400, 'preço só para itens da solicitação');
    await qA('POST', `/quote-requests/${qR1}/receive`, { prices: [{ item_id: qI1, price: '1.000,00' }, { item_id: qI2, price: 200 }], conditions: '30 dias', files: [{ data: tinyPng(), name: 'proposta.png' }] });
    await qA('POST', `/quote-requests/${qR2}/receive`, { prices: [{ item_id: qI1, price: 1300 }] });
    await qA('POST', `/quote-requests/${qR3}/receive`, { prices: [{ item_id: qI1, price: 900 }] });
    qM = (await qA('GET', `/projects/${qP}/quotes`)).data;
    const qIt1 = qM.items.find(i => i.id === qI1), qIt2 = qM.items.find(i => i.id === qI2);
    // Seção Fornecedores: cadastro, histórico por fornecedor e pesquisa por item cotado
    {
      const dir = (await qA('GET', '/suppliers/directory')).data;
      const dA = dir.suppliers.find(x => x.id === qS1.id), dG = dir.suppliers.find(x => x.id === qS3.id);
      ok(dir.can_edit && dA.projects === 1 && dA.requests === 1 && dA.prices === 2 && dG.wins === 1, 'Fornecedores: estatísticas por fornecedor (projetos, solicitações, preços, menores preços)');
      const sr = (await qA('GET', '/suppliers/search?q=agua gelada ficticio')).data.rows;
      ok(sr.length === 3 && sr[0].supplier_id === qS3.id && sr[0].price === 900 && sr.every(x => x.project_id === qP), 'pesquisa por item cotado (sem acento): preços do menor para o maior');
      ok((await qA('GET', '/suppliers/search?q=x')).data.rows.length === 0, 'pesquisa curta demais não traz nada');
      const hs = (await qA('GET', `/suppliers/${qS1.id}/history`)).data;
      ok(hs.supplier.id === qS1.id && hs.rows.length === 2 && hs.rows.every(x => x.project_code && x.price !== null), 'histórico do fornecedor: itens cotados com projeto e preço');
      const ed = await qA('PUT', `/suppliers/${qS2.id}`, { name: 'Fornecedor Fictício Beta Ltda', contact: 'Contato Fictício', disciplines: 'Climatização', active: true });
      ok(ed.status === 200 && ed.data.name === 'FORNECEDOR FICTÍCIO BETA LTDA' && ed.data.contact === 'Contato Fictício' && ed.data.disciplines[0] === 'Climatização', 'fornecedor editado depois de cadastrado');
      ok((await qA('GET', `/projects/${qP}/quotes`)).data.items.find(i => i.id === qI1).offers.some(o => o.supplier_name === 'FORNECEDOR FICTÍCIO BETA LTDA'), 'o mapa de cotação mostra o nome novo');
      ok((await qA('PUT', '/suppliers/999999', { name: 'X' })).status === 404 && (await qA('GET', '/suppliers/999999/history')).status === 404, 'fornecedor inexistente');
      await qA('PUT', `/suppliers/${qS2.id}`, { name: 'Fornecedor Fictício Beta', active: true });
      // Fornecedores é uma seção liberável no Cadastro da Equipe (teste com o gestor fictício Ricardo)
      const qRiId = (await (await login('ricardo@charao.eng.br'))('GET', '/auth/me')).data.user.id;
      const qRiU = (await qA('GET', `/users/${qRiId}`)).data.user;
      const qRiSec = list => qA('PUT', `/users/${qRiId}`, { ...qRiU, sections: list });
      await qRiSec([...new Set([...qRiU.section_list, 'projetos', 'fornecedores'])]);
      const qRi = await login('ricardo@charao.eng.br');
      ok((await qRi('GET', '/meta')).data.can.suppliers && (await qRi('GET', '/suppliers/directory')).status === 200, 'seção Fornecedores liberada: aparece no menu');
      await qRiSec(qRiU.section_list.filter(x => x !== 'fornecedores'));
      const qRi2 = await login('ricardo@charao.eng.br');
      ok(!(await qRi2('GET', '/meta')).data.can.suppliers && (await qRi2('GET', '/suppliers/directory')).status === 403, 'seção Fornecedores desmarcada: some do menu e fica bloqueada');
      await qRiSec(qRiU.section_list); // volta como estava
    }
    ok(qIt1.received === 3 && qIt1.median === 1000 && qIt1.min === 900, `item com 3 propostas: mediano ${qIt1.median}, menor ${qIt1.min}`);
    ok(qIt2.received === 1 && qM.summary.buckets.tres === 1 && qM.summary.buckets.um === 1 && qM.summary.buckets.nenhuma === 1, 'resumo: 1 item com 3+, 1 com 1, 1 sem nenhuma');
    const qList = (await qA('GET', '/projects')).data.filter(p => p.has_quotes);
    for (const p of qList) {
      const s = (await qA('GET', `/projects/${p.id}/quotes/summary`)).data, b = s.buckets || { tres: 0, dois: 0, um: 0, nenhuma: 0 };
      ok(p.quotes.items === s.items && Object.keys(b).every(k => p.quotes.buckets[k] === b[k]) && p.quotes.waiting === (s.requests?.enviada ?? 0) && p.quotes.overdue === (s.requests?.vencida ?? 0)
        && p.quotes.pct === (s.items ? Math.round((b.tres / s.items) * 100) : null), `lista de projetos: cotações de ${p.code} iguais ao resumo do mapa`);
    }
    await qA('POST', `/quote-requests/${qR1}/receive`, { prices: [{ item_id: qI1, price: 950 }] });
    qM = (await qA('GET', `/projects/${qP}/quotes`)).data;
    ok(qM.items.find(i => i.id === qI1).offers.find(o => o.request_id === qR1).price === 950 && qM.items.find(i => i.id === qI1).offers.find(o => o.request_id === qR1).revision === 1, 'revisão R01: vale o preço mais recente');
    const qR4 = (await qA('POST', `/projects/${qP}/quotes/requests`, { supplier_id: qS2.id, item_ids: [qI3], sent_date: qToday, due_date: qToday, files: qPng })).data.id;
    ok((await qA('POST', `/quote-requests/${qR4}/followup`, { notes: 'Cobrado por telefone', new_due_date: '2099-12-31', files: [{ data: tinyPng(), name: 'cobranca.png' }] })).status === 200, 'cobrança registrada com evidência e novo prazo');
    ok((await qA('POST', `/quote-requests/${qR4}/decline`, { notes: 'Não atende' })).status === 200 && (await qA('GET', `/projects/${qP}/quotes/summary`)).data.requests.declinou === 1, 'fornecedor declinou');
    ok((await qA('POST', `/quote-requests/${qR4}/receive`, { prices: [{ item_id: qI3, price: 5 }] })).status === 400, 'declinou: reabrir antes de lançar proposta');
    ok((await qA('POST', `/quote-requests/${qR3}/reopen`, {})).status === 200 && (await qA('GET', `/projects/${qP}/quotes`)).data.items.find(i => i.id === qI1).received === 2, 'reabrir retira a proposta (volta a 2 propostas)');
    const qFile = (await qA('GET', `/projects/${qP}/quotes`)).data.requests.find(r => r.id === qR1).files.find(f => f.kind === 'envio');
    ok((await fetch(`${BASE}/api/quote-files/${qFile.id}`, { headers: { cookie: await cookieOf('ana@charao.eng.br') } })).status === 200, 'evidência do envio abre para quem vê o projeto');
    // Produtividade: preços novos/atualizados por pessoa e dia, e o que falta preencher
    {
      const pr = async (c = qA, qs = '') => (await c('GET', `/projects/${qP}/quotes/productivity${qs}`)).data;
      const us = (await qA('GET', '/meta')).data.users;
      const me = us.find(u => u.name === 'Ana Charão').id, rid = us.find(u => u.name === 'Ricardo Menezes').id;
      const of = (x, uid) => Object.values(x.counts[uid] || {}).reduce((a, c) => { for (const k in c) a[k] += c[k]; return a; }, { novo: 0, atualizado: 0, proposta: 0, solicitacao: 0, cobranca: 0 });
      const pI = (await qA('POST', `/projects/${qP}/quotes/items`, { discipline: 'Produtividade', description: 'Item fictício P1' })).data.id;
      const pJ = (await qA('POST', `/projects/${qP}/quotes/items`, { discipline: 'Produtividade', description: 'Item fictício P2', qty: 1, unit: 'un', abc: 'a' })).data.id;
      const p0 = of(await pr(), me);
      const pR = (await qA('POST', `/projects/${qP}/quotes/requests`, { supplier_id: qS1.id, item_ids: [pI, pJ], sent_date: qToday, files: qPng })).data.id;
      await qA('POST', `/quote-requests/${pR}/receive`, { prices: [{ item_id: pI, price: 10 }, { item_id: pJ, price: 20 }] });
      const p1 = of(await pr(), me);
      ok(p1.novo === p0.novo + 2 && p1.atualizado === p0.atualizado && p1.proposta === p0.proposta + 1 && p1.solicitacao === p0.solicitacao + 1, 'produtividade: preços novos, proposta e solicitação contados para quem lançou');
      await qA('POST', `/quote-requests/${pR}/receive`, { prices: [{ item_id: pI, price: 10 }, { item_id: pJ, price: 20 }] });
      const p2 = of(await pr(), me);
      ok(p2.novo === p1.novo && p2.atualizado === p1.atualizado && p2.proposta === p1.proposta, 'produtividade: revisão sem mudar valores não conta');
      const rC = await login('ricardo@charao.eng.br');
      const r0 = of(await pr(), rid);
      const rOk = (await rC('POST', `/quote-requests/${pR}/receive`, { prices: [{ item_id: pI, price: 12 }, { item_id: pJ, price: 20 }] })).status === 200;
      const p3 = await pr();
      ok(rOk && of(p3, rid).atualizado === r0.atualizado + 1 && of(p3, rid).novo === r0.novo && of(p3, me).novo === p2.novo, 'produtividade: valor alterado conta como atualizado só para quem alterou');
      {
        const at = n => new Date(Date.parse(p3.today) + n * 864e5).toISOString().slice(0, 10);
        const ev = (await pr(qA, `?de=${at(-1)}&ate=${at(1)}`));
        const a = ev.people.find(p => p.id === me).progress.precos, now = (await pr()).people.find(p => p.id === me).progress.precos;
        ok(ev.previous.from === at(-4) && ev.previous.to === at(-2) && a.trend.length === 2 && now.trend.length === 7, 'produtividade: evolução compara com o período anterior de mesmo tamanho');
        ok(a.now === 0 && now.now === 0 && now.before === 0 && now.now_days >= 1, 'produtividade: o dia de hoje (ainda aberto) não entra na comparação');
      }
      const det = (await qA('GET', `/projects/${qP}/quotes/productivity/detail?pessoa=${rid}`)).data.rows.find(x => x.kind === 'atualizado');
      ok(det.before === 10 && det.price === 12 && det.item === 'Item fictício P1', 'produtividade: detalhe mostra o valor anterior e o novo');
      await qA('POST', `/projects/${qP}/quotes/owners`, { item_ids: [pI], user_ids: [rid], mode: 'add' });
      const fl = (await pr()).filling.find(f => f.user_id === rid);
      const pn = (await qA('GET', `/projects/${qP}/quotes/productivity/pending?pessoa=${rid}`)).data.rows.map(x => x.what);
      ok(fl.items === 1 && fl.pending === pn.length && ['Quantidade do item', 'Unidade do item', 'Curva ABC do item', 'Meio do envio', 'Arquivo da proposta', 'Validade da proposta'].every(w => pn.includes(w))
        && !pn.includes('Evidência do envio') && fl.ok === 1 && fl.total === 7, 'produtividade: aponta o que falta preencher no item e na proposta do responsável');
      await qA('POST', '/users', { name: 'Cotador Teste', email: 'cotador@teste.com', role: 'colaborador', access_scope: 'projetos', project_ids: [qP], password: 'cotador12345' });
      const cot = await login('cotador@teste.com', 'cotador12345');
      const pc = await pr(cot);
      ok(!pc.sees_all && pc.people.length === 1 && pc.people[0].name === 'Cotador Teste' && !pc.filling.length
        && !(await cot('GET', `/projects/${qP}/quotes/productivity/detail?pessoa=${me}`)).data.rows.length
        && !(await cot('GET', `/projects/${qP}/quotes/productivity/pending?pessoa=${rid}`)).data.rows.length, 'produtividade: colaborador vê só a própria');
      ok((await qA('GET', `/projects/${qP}/quotes/productivity?de=2020-01-01&ate=2026-01-01`)).status === 400 && (await pr(qA, '?todos=1')).projects >= 1, 'produtividade: período limitado e visão de todos os projetos');
      await qA('DELETE', `/quote-requests/${pR}`);
      ok(of(await pr(), me).novo === p0.novo, 'produtividade: solicitação excluída deixa de contar');
      for (const id of [pI, pJ]) await qA('DELETE', `/projects/${qP}/quotes/items/${id}`);
    }
    const qNewPrices = async () => Object.values((await qA('GET', `/projects/${qP}/quotes/productivity`)).data.counts).flatMap(o => Object.values(o)).reduce((s, c) => s + c.novo, 0);
    const qBeforeImport = await qNewPrices();
    // Importar o mapa no modelo atual (planilha fictícia)
    const qX = writeXlsx([{ name: 'HVAC', rows: [
      ['PLANILHA COTAÇÃO - CLIMATIZAÇÃO FICTÍCIA', null, null, null, null, null, null, null, null],
      ['CÓD ORÇ', 'LOCAL', 'DESCRIÇÃO', 'QTDE.', 'UND', 'DADOS', 'VALOR MEDIANO', 'EMPRESA 01', 'EMPRESA 02'],
      ['X-1', null, 'Chiller fictício', 1, 'UND', 'PREÇO', 100, 100, null],
      [null, null, null, null, null, 'NOME', null, 'Fornecedor Planilha Um', 'Fornecedor Planilha Dois'],
      [null, null, null, null, null, 'CNPJ', null, '11.111.111/0001-11', null],
      [null, null, null, null, null, 'SOLICITAÇÃO DE PREÇO', null, 'RECEBIDO', 'ENVIADO'],
      [null, null, 'Fancoil fictício', 4, 'UND', 'PREÇO', null, 50, 70],
      [null, null, null, null, null, 'NOME', null, 'Fornecedor Planilha Um', 'Fornecedor Planilha Dois'],
    ] }, { name: 'Outra obra', rows: [['nada aqui']] }]).toString('base64');
    const qPv = (await qA('POST', `/projects/${qP}/quotes/import/preview`, { file: { name: 'mapa.xlsx', data: qX } })).data;
    ok(qPv.sheets.length === 1 && qPv.sheets[0].items === 2 && qPv.sheets[0].discipline === 'CLIMATIZAÇÃO FICTÍCIA' && qPv.sheets[0].prices === 3, 'prévia da importação: aba no modelo, itens e preços');
    ok((await qA('POST', `/projects/${qP}/quotes/import`, { file: { name: 'mapa.xlsx', data: qX }, sheets: [] })).status === 400, 'importação exige escolher as abas');
    const qImp = (await qA('POST', `/projects/${qP}/quotes/import`, { file: { name: 'mapa.xlsx', data: qX }, sheets: ['HVAC'] })).data;
    ok(await qNewPrices() === qBeforeImport, 'produtividade: preços importados da planilha não contam');
    ok(qImp.items === 2 && qImp.requests === 2 && qImp.prices === 3 && qImp.suppliers === 2, 'importado: itens, uma solicitação por fornecedor, preços e fornecedores novos');
    const qM2 = (await qA('GET', `/projects/${qP}/quotes`)).data;
    ok(qM2.items.find(i => i.description === 'Fancoil fictício').received === 2 && qM2.requests.filter(r => r.imported).every(r => r.status === 'recebida'), 'itens importados com as propostas recebidas');
    ok((await qA('GET', `/projects/${qP}/quotes/summary`)).data.items === 5, 'resumo para a tela do projeto');
    // Importada da planilha: completar a solicitação (envio, meio, evidência, recebimento, arquivo da proposta) sem mexer nos preços
    const qEd = qM2.requests.find(r => r.imported && r.status === 'recebida');
    const qEdPrices = JSON.stringify(qM2.items.flatMap(i => i.offers.filter(o => o.request_id === qEd.id).map(o => o.price)));
    const qD = n => new Date(Date.now() - n * 86400e3).toISOString().slice(0, 10);
    ok((await qA('POST', `/quote-requests/${qEd.id}/edit`, { sent_date: '2099-01-01' })).status === 400, 'editar: envio no futuro é recusado');
    ok((await qA('POST', `/quote-requests/${qEd.id}/edit`, { sent_date: qD(10), received_date: qD(12) })).status === 400, 'editar: recebimento antes do envio é recusado');
    ok((await qA('POST', `/quote-requests/${qEd.id}/edit`, { sent_date: qD(10), due_date: qD(12) })).status === 400, 'editar: prazo antes do envio é recusado');
    ok((await qA('POST', `/quote-requests/${qEd.id}/edit`, { sent_date: qD(10), channel: 'E-mail', due_date: qD(5), received_date: qD(6), valid_until: qD(-30), conditions: '30 dias (teste)', files: qPng, proposal_files: [{ data: tinyPng(), name: 'proposta-importada.png' }] })).status === 200, 'editar a solicitação importada');
    const qEdR = (await qA('GET', `/projects/${qP}/quotes`)).data;
    const qEdE = qEdR.requests.find(r => r.id === qEd.id);
    ok(qEdE.sent_date === qD(10) && qEdE.channel === 'E-mail' && qEdE.received_date === qEdE.received_date && qEdE.received_date === qD(6) && qEdE.conditions === '30 dias (teste)' && qEdE.files.filter(f => f.kind === 'envio').length === 1 && qEdE.files.some(f => f.kind === 'proposta' && f.revision === 0) && qEdE.notes === 'Importada do mapa de cotações',
      'importada completada: envio, meio, recebimento, evidência e arquivo da proposta (revisão atual)');
    ok(JSON.stringify(qEdR.items.flatMap(i => i.offers.filter(o => o.request_id === qEd.id).map(o => o.price))) === qEdPrices && qEdE.revision === 0, 'os preços e a revisão não mudam ao editar');
    ok((await qA('POST', `/quote-requests/${qEd.id}/followup`, { date: qD(8), channel: 'WhatsApp', notes: 'Cobrado (teste)' })).status === 200 && (await qA('POST', `/quote-requests/${qEd.id}/followup`, { date: qD(20) })).status === 400, 'importada recebida aceita registrar a cobrança (não antes do envio)');
    ok((await qA('POST', `/quote-requests/${qEd.id}/edit`, { sent_date: qD(7) })).status === 400, 'o envio não pode ficar depois de uma cobrança registrada');
    ok((await qA('POST', '/quote-requests/999999/edit', { channel: 'Telefone' })).status === 404, 'solicitação inexistente não é editada');
    // Exportar: Excel no modelo da planilha (relido pelo próprio importador) e dados do PDF
    const qXr = await fetch(`${BASE}/api/projects/${qP}/quotes/export.xlsx`, { headers: { cookie: await cookieOf('ana@charao.eng.br') } });
    const qXb = Buffer.from(await qXr.arrayBuffer());
    const qXs = readXlsxSheets(qXb);
    ok(qXr.status === 200 && /spreadsheetml/.test(qXr.headers.get('content-type') || '') && qXs[0].name === 'Resumo' && qXs.some(x => x.name === 'Climatização'), 'exporta o Excel: aba Resumo e uma aba por disciplina');
    const qClim = qXs.find(x => x.name === 'Climatização').rows;
    ok(qClim.some(r => r && r.includes('PREÇO') && r.includes('Sistema fictício de água gelada')) && qClim.some(r => r && r.includes('SOLICITAÇÃO DE PREÇO')) && qClim.some(r => r && r.includes('EMPRESA 03')), 'aba no mesmo modelo: bloco PREÇO / NOME / … / SOLICITAÇÃO DE PREÇO e colunas EMPRESA');
    const qRe = (await qA('POST', `/projects/${qP}/quotes/import/preview`, { file: { name: 'export.xlsx', data: qXb.toString('base64') } })).data;
    ok(qRe.sheets.find(x => x.sheet === 'Climatização')?.items === qM2.items.filter(i => i.discipline === 'Climatização').length, 'o Excel exportado é relido pela importação (mesmo modelo)');
    const qMap = (await qA('GET', `/projects/${qP}/quotes/map`)).data;
    ok(qMap.disciplines.length === 3 && qMap.disciplines.every(x => x.cols >= 3) && qMap.summary.items === 5, 'dados do PDF: disciplinas, colunas de empresas e resumo');
    ok((await login('felipe@charao.eng.br').then(c => c('GET', '/projects/999999/quotes/map'))).status === 404, 'mapa de projeto inexistente/sem acesso não abre');
    // Propostas anexas: número na linha NOME DO ARQUIVO, igual no PDF e no Excel; só a revisão vigente é anexada
    await qA('POST', `/quote-requests/${qR1}/receive`, { prices: [{ item_id: qI1, price: 940 }], files: [{ data: tinyPng(), name: 'proposta-r2.png' }] });
    const qAx = (await qA('GET', `/projects/${qP}/quotes/map`)).data;
    const qAxOne = qAx.annexes.find(a => a.original === 'proposta-r2.png');
    const qAxOffer = qAx.disciplines.flatMap(x => x.items).flatMap(i => i.offers).find(o => o.file.includes(qAxOne?.name || '§'));
    ok(qAxOne && qAx.annexes.every((a, i) => a.no === i + 1) && !qAx.annexes.some(a => a.original === 'proposta.png') && qAxOne.revision === 'R02' && qAxOne.items >= 1 && qAxOne.disciplines.length >= 1, 'anexos numerados na ordem do mapa, só com a revisão vigente da proposta');
    ok(new RegExp(`^${qMap.project.code}-[A-Za-z0-9_+]+-FORNECEDOR_FICTICIO_ALFA-${String(qAxOne.file_id).padStart(4, '0')}\.png$`).test(qAxOne.name), `proposta renomeada Projeto-Disciplina-Fornecedor-ID → ${qAxOne.name}`);
    ok(qAxOffer.file.startsWith(qAxOne.name) && !/Anexo/.test(qAxOffer.file) && /-FORNECEDOR_FICTICIO_ALFA-\d{4}\.png \(R00 substituída\)/.test(qAxOffer.file), 'NOME DO ARQUIVO traz o nome padrão e cita a revisão substituída');
    ok((await qA('GET', `/projects/${qP}/quotes`)).data.requests.some(r => r.files.some(f => f.id === qAxOne.file_id && f.original_name === 'proposta-r2.png')), 'o nome do arquivo enviado continua guardado (o nome padrão é calculado)');
    const qAxXls = readXlsxSheets(Buffer.from(await (await fetch(`${BASE}/api/projects/${qP}/quotes/export.xlsx`, { headers: { cookie: await cookieOf('ana@charao.eng.br') } })).arrayBuffer()));
    ok(qAxXls.some(x => x.rows.some(r => r && r.some(c => String(c ?? '').startsWith(qAxOne.name)))), 'o Excel traz o mesmo nome do arquivo');
    const qZr = await fetch(`${BASE}/api/projects/${qP}/quotes/propostas.zip`, { headers: { cookie: await cookieOf('ana@charao.eng.br') } });
    const qZb = Buffer.from(await qZr.arrayBuffer());
    const qZn = []; for (let i = 0; i + 30 < qZb.length; i++) if (qZb.readUInt32LE(i) === 0x04034b50) { const n = qZb.readUInt16LE(i + 26); qZn.push(qZb.toString('utf8', i + 30, i + 30 + n)); }
    ok(qZr.status === 200 && /zip/.test(qZr.headers.get('content-type') || '') && qZn.length === qAx.annexes.length && qZn.every(n => qAx.annexes.some(a => a.name === n)), `zip com as propostas renomeadas (${qZn.join(', ')})`);
    // Proposta em PDF: ao abrir ou baixar sozinha, já vem com o nome padrão
    await qA('POST', `/quote-requests/${qR1}/receive`, { prices: [{ item_id: qI1, price: 930 }], files: [{ data: 'data:application/pdf;base64,' + Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF').toString('base64'), name: 'Proposta Revisada.pdf' }] });
    const qAxPdf = (await qA('GET', `/projects/${qP}/quotes/map`)).data.annexes.find(a => a.original === 'Proposta Revisada.pdf');
    const qAxFile = await fetch(`${BASE}/api/quote-files/${qAxPdf?.file_id}`, { headers: { cookie: await cookieOf('ana@charao.eng.br') } });
    ok(qAxPdf && /.pdf$/.test(qAxPdf.name) && qAxFile.status === 200 && decodeURIComponent(qAxFile.headers.get('content-disposition') || '').includes(qAxPdf.name), `proposta em PDF abre já com o nome padrão (${qAxPdf?.name})`);
    ok((await login('felipe@charao.eng.br').then(c => c('GET', '/projects/999999/quotes/propostas.zip'))).status === 404, 'zip de projeto sem acesso não baixa');
    // Frete da proposta: somado ao total e rateado entre os itens pelo valor de cada um (preço × quantidade)
    const qF1 = (await qA('POST', `/projects/${qP}/quotes/items`, { discipline: 'Frete teste', description: 'Item fictício A (frete)', qty: '2', unit: 'un' })).data.id;
    const qF2 = (await qA('POST', `/projects/${qP}/quotes/items`, { discipline: 'Frete teste', description: 'Item fictício B (frete)', qty: '1', unit: 'un' })).data.id;
    const qFR = (await qA('POST', `/projects/${qP}/quotes/requests`, { supplier_id: qS3.id, item_ids: [qF1, qF2], sent_date: qToday, channel: 'E-mail', files: qPng })).data.id;
    ok((await qA('POST', `/quote-requests/${qFR}/receive`, { prices: [{ item_id: qF1, price: 1000 }], freight: -10 })).status === 400, 'frete negativo é recusado');
    ok((await qA('POST', `/quote-requests/${qFR}/receive`, { prices: [{ item_id: qF1, price: 1000 }, { item_id: qF2, price: 2000 }], freight: 400 })).status === 200, 'proposta com frete registrada');
    let qFm = (await qA('GET', `/projects/${qP}/quotes`)).data;
    const qFo = id => qFm.items.find(i => i.id === id).offers.find(o => o.request_id === qFR);
    const qFrq = qFm.requests.find(r => r.id === qFR);
    ok(qFrq.freight === 400 && qFrq.subtotal === 4000 && qFrq.total === 4400, 'total da proposta = itens (preço × quantidade) + frete');
    ok(qFo(qF1).price === 1100 && qFo(qF1).price_raw === 1000 && qFo(qF1).freight_unit === 100 && qFo(qF2).price === 2200 && qFo(qF2).freight_unit === 200, 'frete rateado proporcionalmente ao valor de cada item');
    // Relatório (PDF e Excel): memorial do rateio na observação do fornecedor em cada item
    const qFmap = (await qA('GET', `/projects/${qP}/quotes/map`)).data;
    const qFobs = id => qFmap.disciplines.flatMap(dd => dd.items).find(i => i.id === id).offers.find(o => o.name === qS3.name).obs;
    ok(/Frete da proposta R\$\s400,00 rateado pelo valor dos itens \(\+10,00% sobre R\$\s4\.000,00/.test(qFobs(qF1))
      && /R\$\s1\.000,00 \+ R\$\s100,00 de frete = R\$\s1\.100,00 por unidade · frete deste item R\$\s200,00 \(2 un\)/.test(qFobs(qF1))
      && /frete deste item R\$\s200,00 \(1 un\)/.test(qFobs(qF2)), 'relatório detalha o rateio do frete na observação de cada item');
    await qA('POST', `/quote-requests/${qFR}/receive`, { prices: [{ item_id: qF1, price: 1000 }, { item_id: qF2, price: 2000 }], freight: 0 });
    qFm = (await qA('GET', `/projects/${qP}/quotes`)).data;
    ok(qFo(qF1).price === 1000 && qFo(qF1).revision === 1 && qFm.requests.find(r => r.id === qFR).freight === 0, 'revisão sem frete: vale o frete da revisão mais recente');
    await qA('DELETE', `/quote-requests/${qFR}`);
    for (const id of [qF1, qF2]) await qA('DELETE', `/projects/${qP}/quotes/items/${id}`);
    // Responsáveis por item, filtro "sem responsável", tarefa do mapa (uma subtarefa por responsável) e curva ABC pelo código
    {
      const oI1 = (await qA('POST', `/projects/${qP}/quotes/items`, { discipline: 'Teste Resp', code: 'R-01', description: 'Item fictício um' })).data.id;
      const oI2 = (await qA('POST', `/projects/${qP}/quotes/items`, { discipline: 'Teste Resp', code: 'r 02', description: 'Item fictício dois', abc: 'C' })).data.id;
      const oI3 = (await qA('POST', `/projects/${qP}/quotes/items`, { discipline: 'Teste Resp', code: 'R-03', description: 'Item fictício três', abc: 'B' })).data.id;
      let oM = (await qA('GET', `/projects/${qP}/quotes`)).data;
      const [pA, pB] = oM.people;
      ok(oM.people.length >= 2 && oM.items.find(i => i.id === oI1).owners.length === 0, 'item novo começa sem responsável; pessoas do projeto disponíveis');
      ok((await qA('POST', `/projects/${qP}/quotes/owners`, { item_ids: [oI1, oI2], user_ids: [pA.id], mode: 'add' })).status === 200, 'responsável definido em vários itens');
      ok((await qA('POST', `/projects/${qP}/quotes/owners`, { item_ids: [oI2], user_ids: [pB.id], mode: 'add' })).status === 200, 'segundo responsável acrescentado ao item');
      ok((await qA('PUT', `/projects/${qP}/quotes/items/${oI3}`, { discipline: 'Teste Resp', code: 'R-03', description: 'Item fictício três', abc: 'B', owner_ids: [pB.id] })).status === 200, 'responsável escolhido ao editar o item');
      ok((await qA('POST', `/projects/${qP}/quotes/owners`, { item_ids: [oI1], user_ids: [999999], mode: 'add' })).status === 400, 'responsável precisa ter acesso ao projeto');
      oM = (await qA('GET', `/projects/${qP}/quotes`)).data;
      const own = id => oM.items.find(i => i.id === id).owners.map(o => o.id).sort();
      ok(own(oI1).join() === String(pA.id) && own(oI2).length === 2 && own(oI3).join() === String(pB.id), 'responsáveis por item gravados');
      await qA('POST', `/projects/${qP}/quotes/owners`, { item_ids: [oI3], mode: 'clear' });
      oM = (await qA('GET', `/projects/${qP}/quotes`)).data;
      ok(own(oI3).length === 0, 'item volta a ficar sem responsável');
      // Tarefa do mapa: subtarefas só para quem foi marcado
      const oT = (await qA('POST', `/projects/${qP}/quotes/tasks`, { due_date: '2099-12-31', user_ids: [pA.id, pB.id] })).data.id;
      oM = (await qA('GET', `/projects/${qP}/quotes`)).data;
      const oTk = oM.tasks.find(t => t.id === oT);
      ok(oTk && oTk.subtasks.length === 2 && oTk.subtasks.some(st => st.assignee_id === pA.id) && oTk.subtasks.some(st => st.assignee_id === pB.id), 'tarefa do mapa criada com uma subtarefa por responsável marcado');
      const oSubA = (await qA('GET', `/tasks/${oTk.subtasks.find(st => st.assignee_id === pA.id).id}`)).data;
      ok(/Item fictício um/.test(oSubA.task?.description || oSubA.description || '') && /2 itens/.test(oSubA.task?.title || oSubA.title || ''), 'subtarefa leva a lista dos itens da pessoa');
      ok((await qA('POST', `/projects/${qP}/quotes/tasks/${oT}/subtasks`, { user_ids: [pA.id] })).data.created === 0, 'não repete subtarefa para quem já tem');
      const oT0 = (await qA('POST', `/projects/${qP}/quotes/tasks`, { user_ids: [] })).data.id;
      ok((await qA('GET', `/projects/${qP}/quotes`)).data.tasks.find(t => t.id === oT0).subtasks.length === 0, 'sem ninguém marcado, nenhuma subtarefa é criada');
      ok((await qA('DELETE', `/projects/${qP}/quotes/tasks/${oT0}`)).status === 200 && !(await qA('GET', `/projects/${qP}/quotes`)).data.tasks.some(t => t.id === oT0)
        && (await qA('GET', `/tasks/${oT0}`)).status === 200, 'desvincular tira do mapa sem excluir a tarefa');
      ok((await qA('GET', `/projects/${qP}/quotes/tasks/linkable`)).data.some(t => t.id === oT0) && (await qA('POST', `/projects/${qP}/quotes/tasks/link`, { task_id: oT0 })).status === 200
        && (await qA('GET', `/projects/${qP}/quotes`)).data.tasks.some(t => t.id === oT0), 'tarefa existente vinculada ao mapa');
      // Item novo: subtarefa na tarefa do mapa só com o "Sim" explícito
      const oNs = (await qA('POST', `/projects/${qP}/quotes/items`, { discipline: 'Teste Resp', description: 'Item fictício sem subtarefa' })).data;
      ok(oNs.id && !oNs.subtask, 'sem a resposta "Sim", incluir o item não cria subtarefa');
      ok((await qA('POST', `/projects/${qP}/quotes/items`, { discipline: 'Teste Resp', description: 'Item fictício x', create_subtask: true })).status === 400
        && !(await qA('GET', `/projects/${qP}/quotes`)).data.items.some(i => i.description === 'Item fictício x'), 'com duas tarefas no mapa, exige escolher a tarefa (e não grava o item)');
      const oSi = (await qA('POST', `/projects/${qP}/quotes/items`, { discipline: 'Teste Resp', code: 'R-04', description: 'Item fictício com subtarefa', owner_ids: [pB.id, pA.id], create_subtask: true, task_id: oT })).data;
      const oSt = (await qA('GET', `/tasks/${oSi.subtask?.id}`)).data;
      ok(oSi.subtask && oSt.parent_id === oT && oSt.assignee_id === pA.id && /Item fictício com subtarefa/.test(oSt.title) && /R-04/.test(oSt.description), 'subtarefa do item criada na tarefa escolhida, com o primeiro responsável (na ordem da lista de pessoas)');
      ok((await qA('GET', `/projects/${qP}/quotes`)).data.items.find(i => i.id === oSi.id).tasks.some(t => t.id === oSi.subtask.id), 'item mostra a subtarefa criada');
      for (const id of [oNs.id, oSi.id]) await qA('DELETE', `/projects/${qP}/quotes/items/${id}`);
      ok((await qA('GET', `/tasks/${oSi.subtask.id}`)).status === 200, 'excluir o item não exclui a subtarefa');
      // Mapa já com itens: subtarefa por item na tarefa vinculada, acompanhando os responsáveis do item
      const oNItems = (await qA('GET', `/projects/${qP}/quotes`)).data.items.length;
      const oPar = (await qA('GET', `/tasks/${oT0}`)).data;
      ok((await qA('POST', `/projects/${qP}/quotes/tasks/${oT0}/item-subtasks`, {})).data.created === oNItems, 'uma subtarefa criada para cada item do mapa na tarefa vinculada');
      ok((await qA('POST', `/projects/${qP}/quotes/tasks/${oT0}/item-subtasks`, {})).data.created === 0, 'não repete subtarefa de item que já tem');
      const subOf = async iid => { const it = (await qA('GET', `/projects/${qP}/quotes`)).data.items.find(i => i.id === iid); return (await qA('GET', `/tasks/${it.tasks.find(x => x.parent_id === oT0).id}`)).data; };
      ok((await subOf(oI3)).assignee_id === oPar.assignee_id && (await subOf(oI1)).assignee_id === pA.id, 'subtarefa do item fica com o responsável do item (sem responsável: o da tarefa principal)');
      const oSy = (await qA('POST', `/projects/${qP}/quotes/owners`, { item_ids: [oI3], user_ids: [pB.id], mode: 'set' })).data;
      const oS3 = await subOf(oI3);
      ok(oSy.synced.changed >= 1 && oS3.assignee_id === pB.id && oS3.description.includes(`Responsáveis pelo item: ${pB.name}`), 'trocar o responsável do item atualiza a subtarefa (responsável e descrição)');
      await qA('POST', `/projects/${qP}/quotes/owners`, { item_ids: [oI3], mode: 'clear' });
      ok((await subOf(oI3)).assignee_id === oPar.assignee_id && (await subOf(oI3)).description.includes('Responsáveis pelo item: sem responsável'), 'item sem responsável: subtarefa volta para o responsável da tarefa principal');
      const oT2 = (await qA('POST', `/projects/${qP}/quotes/tasks`, { item_subtasks: true })).data.id;
      ok((await qA('GET', `/projects/${qP}/quotes`)).data.tasks.find(t => t.id === oT2).subtasks.length === oNItems, 'criar a tarefa do mapa com "uma subtarefa por item"');
      // Retirar o preço de um item numa revisão: fica sem preço; preço zero não conta como recebido
      const zR = (await qA('POST', `/projects/${qP}/quotes/requests`, { supplier_id: qS1.id, item_ids: [oI1, oI2], sent_date: qToday, files: qPng })).data.id;
      await qA('POST', `/quote-requests/${zR}/receive`, { prices: [{ item_id: oI1, price: 100 }, { item_id: oI2, price: 50 }] });
      const zOf = async iid => (await qA('GET', `/projects/${qP}/quotes`)).data.items.find(i => i.id === iid).offers.find(o => o.request_id === zR);
      ok((await zOf(oI2)).price === 50, 'proposta lançada com preço nos dois itens');
      await qA('POST', `/quote-requests/${zR}/receive`, { prices: [{ item_id: oI2, price: 0 }] });
      let zM = (await qA('GET', `/projects/${qP}/quotes`)).data;
      ok((await zOf(oI2)).price === null && (await zOf(oI1)).price === 100 && zM.requests.find(r => r.id === zR).status === 'recebida'
        && !zM.items.find(i => i.id === oI2).offers.some(o => o.request_id === zR && o.price !== null), 'preço retirado na revisão: item fica sem preço e não conta como recebido');
      await qA('POST', `/quote-requests/${zR}/receive`, { prices: [{ item_id: oI1, price: 0 }] });
      zM = (await qA('GET', `/projects/${qP}/quotes`)).data;
      ok(zM.requests.find(r => r.id === zR).status === 'enviada' && zM.requests.find(r => r.id === zR).total === 0, 'sem nenhum preço válido, a solicitação volta a aguardar');
      await qA('DELETE', `/quote-requests/${zR}`);
      // Curva ABC pelo código do orçamento (planilha fictícia; código sem diferença de espaços/maiúsculas)
      const oX = writeXlsx([{ name: 'Curva ABC', rows: [['CURVA ABC FICTÍCIA'], ['ITEM', 'CÓDIGO', 'DESCRIÇÃO', 'TOTAL', 'CLASSE'], ['1.1', 'R-01', 'x', 900, 'A'], ['1.2', 'R 02', 'y', 50, 'B'], ['1.3', 'R-03', 'z', 10, 'B'], ['1.4', 'Z-99', 'w', 5, 'C']] }]).toString('base64');
      const oPv = (await qA('POST', `/projects/${qP}/quotes/abc/preview`, { file: { name: 'abc.xlsx', data: oX } })).data;
      ok(oPv.code_column === 'CÓDIGO' && oPv.class_column === 'CLASSE' && oPv.fill === 1 && oPv.change === 1 && oPv.same === 1, 'prévia da curva ABC: acha a coluna do código e separa preencher / diferente / igual');
      ok((await qA('POST', `/projects/${qP}/quotes/abc`, { file: { name: 'abc.xlsx', data: oX } })).data.filled === 1, 'curva ABC aplicada nos itens sem curva');
      oM = (await qA('GET', `/projects/${qP}/quotes`)).data;
      const abc = id => oM.items.find(i => i.id === id).abc;
      ok(abc(oI1) === 'A' && abc(oI2) === 'C' && abc(oI3) === 'B', 'curva já preenchida diferente é mantida sem a opção de trocar');
      await qA('POST', `/projects/${qP}/quotes/abc`, { file: { name: 'abc.xlsx', data: oX }, overwrite: true });
      ok((await qA('GET', `/projects/${qP}/quotes`)).data.items.find(i => i.id === oI2).abc === 'B', 'com a opção marcada, troca a curva pela da planilha');
      ok((await qA('POST', `/projects/${qP}/quotes/abc/preview`, { file: { name: 'x.xlsx', data: writeXlsx([{ name: 'A', rows: [['NADA', 'AQUI']] }]).toString('base64') } })).status === 400, 'planilha sem coluna de código e curva é recusada');
      // limpeza da parte de responsáveis/tarefa
      const oAll = (await qA('GET', `/projects/${qP}/quotes`)).data.tasks;
      for (const t of oAll) { for (const st of t.subtasks) await qA('DELETE', `/tasks/${st.id}`, { reason: 'Teste automático' }); await qA('DELETE', `/tasks/${t.id}`, { reason: 'Teste automático' }); }
      for (const id of [oI1, oI2, oI3]) await qA('DELETE', `/projects/${qP}/quotes/items/${id}`);
      ok(!(await qA('GET', `/projects/${qP}/quotes`)).data.tasks.length, 'tarefas de teste do mapa excluídas');
    }
    // limpeza
    for (const it of qM2.items) await qA('DELETE', `/projects/${qP}/quotes/items/${it.id}`);
    for (const r of qM2.requests) await qA('DELETE', `/quote-requests/${r.id}`);
    ok((await qA('GET', `/projects/${qP}/quotes/summary`)).data.items === 0, 'itens e solicitações de teste excluídos');
    await qA('PUT', `/projects/${qP}`, { has_quotes: 0 });
    ok((await qA('GET', `/projects/${qP}/quotes/summary`)).data.enabled === false && (await qA('POST', `/projects/${qP}/quotes/items`, { discipline: 'X', description: 'Y' })).status === 400, 'desmarcado: a área some e não aceita itens');
  }

  // ---------- Vendas e Prospecção ----------
  console.log('\nVendas e Prospecção');
  const svA = await login('ana@charao.eng.br');
  const svB = (await svA('GET', '/sales/board')).data;
  ok(svB.stages.length === 6 && svB.stages.map(s => s.kind).join(',') === 'prospeccao,apresentacao,proposta,negociacao,ganho,perdido', 'funil começa com as 6 colunas sugeridas');
  ok(svB.lists.source.length >= 5 && svB.lists.loss.length >= 5 && svB.lists.profile.length >= 4, 'origens, motivos de perda e avaliações vêm pré-cadastrados');
  const svSt = k => svB.stages.find(s => s.kind === k).id;
  const svSrc = svB.lists.source[0].id;
  ok((await login('felipe@charao.eng.br').then(c => c('GET', '/sales/board'))).status === 403, 'colaborador sem a seção não vê o funil');
  const svRic = await login('ricardo@charao.eng.br');
  const svRicId = (await svRic('GET', '/auth/me')).data.user.id;
  const svRicU = (await svA('GET', `/users/${svRicId}`)).data.user;
  ok((await svA('PUT', `/users/${svRicId}`, { ...svRicU, can_contracts: true })).status === 200, 'gestor recebe Contratos');
  ok((await login('ricardo@charao.eng.br').then(c => c('GET', '/sales/board'))).status === 403, 'por padrão só o administrador vê Vendas (Contratos não libera)');
  await svA('PUT', `/users/${svRicId}`, { ...svRicU });
  ok((await svA('POST', '/sales/opportunities', { client: 'Cliente Fictício A', company: 'lus', source_id: svSrc })).status === 400, 'prospecção exige endereço');
  const svId = (await svA('POST', '/sales/opportunities', { client: 'Cliente Fictício A', company: 'lus', address: 'Rua Teste, 100', city: 'Cidade Teste', source_id: svSrc, source_detail: 'Indicado por fulano', title: 'Reforma de escritório' })).data.id;
  let svO = (await svA('GET', `/sales/opportunities/${svId}`)).data;
  ok(/^OP-\d{3}$/.test(svO.code) && svO.stage_kind === 'prospeccao' && svO.company === 'lus' && svO.owner_id, `oportunidade cadastrada em Prospecção (${svO.code}, LuS, responsável = quem cadastrou)`);
  ok((await svA('PUT', `/sales/opportunities/${svId}`, { stage_id: svSt('apresentacao'), possible_scope: 'Projeto e obra', position: 0 })).status === 200, 'vai para Apresentação com o escopo possível (solto no topo da coluna, posição 0)');
  ok((await svA('GET', '/sales/board')).data.opportunities.filter(x => x.stage_id === svSt('apresentacao')).sort((a, b) => a.sort_order - b.sort_order)[0]?.id === svId, 'cartão fica no topo da coluna');
  ok((await svA('PUT', `/sales/opportunities/${svId}`, { position: 0 })).status === 200, 'reordenar para o topo da mesma coluna');
  const svPdf = 'data:application/pdf;base64,' + Buffer.from('%PDF-1.4\n% proposta ficticia\n').toString('base64');
  ok((await svA('PUT', `/sales/opportunities/${svId}`, { stage_id: svSt('proposta'), final_scope: 'Escopo final' })).status === 400, 'Proposta exige o valor');
  const svNoFile = await svA('POST', '/sales/opportunities', { client: 'Cliente Fictício Sem Arquivo', address: 'Rua X, 9', source_id: svSrc, stage_id: svSt('proposta'), final_scope: 'Escopo X', proposal_value: '7.500,00' });
  ok(svNoFile.status === 201 && (await svA('DELETE', `/sales/opportunities/${svNoFile.data.id}`)).status === 200, 'arquivo da proposta é opcional');
  svO = (await svA('PUT', `/sales/opportunities/${svId}`, { stage_id: svSt('proposta'), final_scope: 'Escopo final fictício', proposal_value: '12.000,00', proposals: [{ file: svPdf, name: 'proposta.pdf', notes: 'Proposta inicial' }] })).data;
  ok(svO.stage_kind === 'proposta' && svO.proposal_value === 12000 && svO.proposals.length === 1 && svO.proposals[0].has_file && svO.proposals[0].rev === 0, 'proposta anexada (R00) e valor gravado');
  ok((await svA('PUT', `/sales/opportunities/${svId}`, { stage_id: svSt('negociacao') })).status === 400, 'Negociação exige a avaliação do cliente');
  svO = (await svA('PUT', `/sales/opportunities/${svId}`, { stage_id: svSt('negociacao'), profile_id: svB.lists.profile[0].id, proposals: [{ value: '10.000', discount_pct: '10', notes: 'Revisão pedida pelo cliente' }] })).data;
  ok(svO.stage_kind === 'negociacao' && svO.proposals.length === 2 && svO.proposals[1].rev === 1 && svO.final_value === 9000, `revisão R01 com desconto: valor final ${svO.final_value}`);
  ok((await svA('PUT', `/sales/opportunities/${svId}`, { final_scope: '' })).status === 400, 'não deixa apagar um campo exigido pela coluna atual');
  ok(svO.moves.length === 4, 'histórico registra as movimentações');
  // Contrato a partir da oportunidade
  const svDraft = (await svA('GET', `/sales/opportunities/${svId}/contract-draft`)).data;
  ok(svDraft.client === 'Cliente Fictício A' && svDraft.company === 'lus' && svDraft.scope === 'Escopo final fictício' && svDraft.items[0].unit_price === 9000, 'rascunho do contrato aproveita cliente, empresa, escopo e valor final');
  const svCt = await svA('POST', '/contracts', { ...svDraft, bulletin_prefix: 'TSTV', opportunity_id: svId });
  ok(svCt.status === 201, 'contrato cadastrado a partir da oportunidade');
  svO = (await svA('GET', `/sales/opportunities/${svId}`)).data;
  ok(svO.contract_id === svCt.data.id && svO.stage_kind === 'ganho' && svO.closed_at, 'oportunidade ligada ao contrato e levada para Contrato fechado');
  ok((await svA('GET', `/contracts/${svCt.data.id}`)).data.opportunity?.id === svId, 'o contrato mostra a oportunidade de origem');
  ok((await svA('POST', '/contracts', { ...svDraft, bulletin_prefix: 'TSTW', opportunity_id: svId })).status === 400, 'a mesma oportunidade não gera dois contratos');
  ok((await svA('DELETE', `/sales/opportunities/${svId}`)).status === 400, 'oportunidade com contrato não é excluída');
  // Perda
  const svId2 = (await svA('POST', '/sales/opportunities', { client: 'Cliente Fictício B', address: 'Av. Teste, 5', source_id: svSrc })).data.id;
  ok((await svA('PUT', `/sales/opportunities/${svId2}`, { stage_id: svSt('perdido') })).status === 400, 'Contrato perdido exige o motivo');
  const svNewReason = (await svA('POST', '/sales/lists/loss', { name: 'Motivo fictício novo' })).data;
  ok(svNewReason.id && svNewReason.list.some(t => t.name === 'Motivo fictício novo'), 'novo motivo de perda incluído pela própria oportunidade');
  svO = (await svA('PUT', `/sales/opportunities/${svId2}`, { stage_id: svSt('perdido'), lost_reason_id: svNewReason.id, lost_notes: 'Detalhe fictício' })).data;
  ok(svO.stage_kind === 'perdido' && svO.lost_reason_name === 'Motivo fictício novo' && svO.closed_at, 'perdida com motivo e observação');
  // Colunas personalizadas
  const svStages = (await svA('GET', '/sales/board')).data.stages;
  const svSave = list => svA('PUT', '/sales/stages', { stages: list });
  const svWith = [...svStages.slice(0, 2), { name: 'Visita técnica', kind: 'livre' }, ...svStages.slice(2)].map(s => ({ id: s.id || null, name: s.name, kind: s.kind }));
  const svSaved = (await svSave(svWith)).data;
  ok(svSaved.length === 7 && svSaved[2].name === 'Visita técnica' && svSaved[2].kind === 'livre', 'coluna personalizada criada na posição escolhida');
  ok((await svSave(svSaved.filter(s => s.kind !== 'perdido').map(s => ({ id: s.id, name: s.name, kind: s.kind })))).status === 400, 'coluna com oportunidades não é excluída');
  ok((await svSave(svSaved.map(s => (s.kind === 'perdido' ? { id: s.id, name: s.name, kind: 'proposta' } : { id: s.id, name: s.name, kind: s.kind })))).status === 400, 'não muda o tipo da coluna se as oportunidades não atendem');
  ok((await svSave(svSaved.filter(s => s.name !== 'Visita técnica').map(s => ({ id: s.id, name: s.name, kind: s.kind })))).status === 200, 'coluna vazia é excluída');
  ok((await svA('DELETE', `/sales/opportunities/${svId2}`)).status === 200, 'oportunidade sem contrato é excluída');
  ok((await svA('GET', '/settings/sales-lists/profile')).data.length >= 5, 'Configurações listam as avaliações do cliente');
  // Cadastro direto na coluna e observações por etapa
  const snStages = (await svA('GET', '/sales/board')).data.stages;
  const snSt = k => snStages.find(x => x.kind === k);
  const snPdf = 'data:application/pdf;base64,' + Buffer.from('%PDF-1.4\n% proposta ficticia 2\n').toString('base64');
  ok((await svA('POST', '/sales/opportunities', { client: 'Cliente Fictício C', address: 'Rua C, 1', source_id: svSrc, stage_id: snSt('proposta').id })).status === 400, 'cadastrar direto em Proposta exige os dados da proposta');
  const snId = (await svA('POST', '/sales/opportunities', { client: 'Cliente Fictício C', address: 'Rua C, 1', source_id: svSrc, stage_id: snSt('proposta').id,
    final_scope: 'Escopo C', proposal_value: '5.000', proposals: [{ file: snPdf, name: 'proposta-c.pdf', value: '5.000' }], stage_note: 'Cliente pediu urgência' })).data.id;
  let snO = (await svA('GET', `/sales/opportunities/${snId}`)).data;
  ok(snO.stage_kind === 'proposta' && snO.proposal_value === 5000 && snO.notes.length === 1 && snO.notes[0].stage_id === snSt('proposta').id && snO.notes[0].body === 'Cliente pediu urgência', 'cadastrada direto em Proposta, com a observação da etapa');
  const snNote = (await svA('POST', `/sales/opportunities/${snId}/notes`, { stage_id: snSt('prospeccao').id, body: 'Primeiro contato por telefone' })).data;
  ok(snNote.stage_name === snSt('prospeccao').name && snNote.can_edit, 'observação incluída numa etapa anterior');
  ok((await svA('POST', `/sales/opportunities/${snId}/notes`, { stage_id: snSt('prospeccao').id, body: '  ' })).status === 400, 'observação vazia é recusada');
  const snEd = (await svA('PUT', `/sales/notes/${snNote.id}`, { body: 'Primeiro contato por telefone e e-mail' })).data;
  ok(snEd.body === 'Primeiro contato por telefone e e-mail' && snEd.updated_at && snEd.editor_name, 'observação editada (registra quem e quando)');
  snO = (await svA('PUT', `/sales/opportunities/${snId}`, { stage_id: snSt('negociacao').id, profile_id: svB.lists.profile[1].id, stage_note: 'Pediu 5% de desconto' })).data;
  ok(snO.notes.some(n => n.stage_id === snSt('negociacao').id && n.body === 'Pediu 5% de desconto'), 'ao mover, a observação vai para a nova etapa');
  ok((await svA('GET', '/sales/board')).data.opportunities.find(x => x.id === snId).notes_count === 3, 'o cartão conta as observações');
  ok((await svA('DELETE', `/sales/notes/${snNote.id}`)).status === 200 && (await svA('GET', `/sales/opportunities/${snId}`)).data.notes.length === 2, 'observação excluída');
  const snWon = (await svA('POST', '/sales/opportunities', { client: 'Cliente Fictício D', address: 'Rua D, 2', source_id: svSrc, stage_id: snSt('ganho').id,
    final_scope: 'Escopo D', proposal_value: 3000, proposals: [{ file: snPdf, name: 'proposta-d.pdf' }] }));
  ok(snWon.status === 201 && (await svA('GET', `/sales/opportunities/${snWon.data.id}`)).data.closed_at, 'pode cadastrar direto em Contrato fechado (com os dados da proposta)');
  ok((await svA('DELETE', `/sales/opportunities/${snId}`)).status === 200 && (await svA('DELETE', `/sales/opportunities/${snWon.data.id}`)).status === 200, 'oportunidades com observações são excluídas');
  // Exigências editáveis por coluna: para entrar e para sair e seguir
  {
    const rb = (await svA('GET', '/sales/board')).data;
    const st = k => rb.stages.find(x => x.kind === k);
    ok(st('proposta').rules.entry.join() === 'final_scope,proposal_value' && st('negociacao').rules.entry.includes('profile_id') && !st('apresentacao').rules.exit.length && rb.rule_fields.includes('contact_name'), 'exigências padrão de cada coluna (como antes)');
    const asSave = rb.stages.map(x => ({ id: x.id, name: x.name, kind: x.kind, entry_fields: x.rules.entry, exit_fields: x.id === st('apresentacao').id ? ['contact_name', 'phone'] : x.rules.exit }));
    const rs = await svA('PUT', '/sales/stages', { stages: asSave });
    ok(rs.status === 200 && rs.data.find(x => x.id === st('apresentacao').id).exit_fields.includes('contact_name'), 'Apresentação passa a exigir contato e telefone para sair');
    const rid = (await svA('POST', '/sales/opportunities', { client: 'Cliente Regras Fictício', address: 'Rua R, 1', source_id: svSrc, stage_id: st('apresentacao').id })).data.id;
    const mv = await svA('PUT', `/sales/opportunities/${rid}`, { stage_id: st('proposta').id, final_scope: 'Escopo R', proposal_value: '1.000,00' });
    ok(mv.status === 400 && /Para sair de "Apresentação"/.test(mv.data.error || '') && mv.data.details?.missing?.includes('contact_name'), 'para seguir adiante, pede o que a coluna exige para sair');
    ok((await svA('PUT', `/sales/opportunities/${rid}`, { stage_id: st('prospeccao').id })).status === 200, 'voltar para uma coluna anterior não pede as exigências de saída');
    ok((await svA('PUT', `/sales/opportunities/${rid}`, { stage_id: st('proposta').id, final_scope: 'Escopo R', proposal_value: '1.000,00' })).status === 400, 'pular colunas pede também o que as colunas do caminho exigem para sair');
    ok((await svA('POST', '/sales/opportunities', { client: 'Direto Fictício', address: 'Rua D', source_id: svSrc, stage_id: st('proposta').id, final_scope: 'E', proposal_value: 100 })).status === 400, 'cadastro direto numa coluna pede as saídas das colunas anteriores');
    ok((await svA('PUT', `/sales/opportunities/${rid}`, { stage_id: st('proposta').id, final_scope: 'Escopo R', proposal_value: '1.000,00', contact_name: 'Contato Fictício', phone: '(51) 0000-0000' })).status === 200, 'com os campos preenchidos, segue para a próxima coluna');
    ok((await svA('PUT', `/sales/opportunities/${rid}`, { stage_id: st('perdido').id, lost_reason_id: svB.lists.loss[0].id })).status === 200, 'Contrato perdido pede só o motivo');
    const block = rb.stages.map(x => ({ id: x.id, name: x.name, kind: x.kind, entry_fields: x.id === st('perdido').id ? ['email'] : x.rules.entry, exit_fields: x.rules.exit }));
    ok((await svA('PUT', '/sales/stages', { stages: block })).status === 400, 'coluna com oportunidades só passa a exigir para entrar o que elas já têm');
    ok((await svA('PUT', '/sales/stages', { stages: rb.stages.map(x => ({ id: x.id, name: x.name, kind: x.kind, entry_fields: x.rules.entry, exit_fields: x.rules.exit })) })).status === 200 && (await svA('DELETE', `/sales/opportunities/${rid}`)).status === 200, 'exigências restauradas');
  }

  // ---------- Lista Mestra de projetos ----------
  console.log('\nLista Mestra');
  {
    const mA = await login('ana@charao.eng.br');
    const mOff = (await mA('GET', '/master-list?project=1')).data;
    ok(mOff.enabled === false && !mOff.items.length, 'Lista Mestra só existe no projeto marcado no cadastro (como as cotações)');
    ok((await mA('POST', '/master-list/items', { project_id: 1, type_id: (await mA('GET', '/settings/master-list-types')).data[0].id })).status === 400, 'projeto sem a opção não recebe itens na Lista Mestra');
    ok((await mA('PUT', '/projects/1', { has_master_list: 1 })).status === 200 && (await mA('GET', '/projects/1')).data.has_master_list === 1, 'cadastro do projeto: "Este projeto terá Lista Mestra" marcado');
    const mL = (await mA('GET', '/master-list?project=1')).data;
    const mT = mL.today;
    const mAdd = n => { const d = new Date(`${mT}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
    const mArq = mL.types.find(t => t.name === 'Arquitetura');
    const mEst = mL.types.find(t => t.name === 'Estrutural');
    ok(mL.types.length >= 9 && mArq.stages.length === 7 && mEst.stages.length === 5 && mL.reasons.includes('Aprovações e licenças'), 'tipos de projeto com etapas e motivos de alteração cadastrados');
    ok(mL.enabled && mL.project.can_edit && mL.can_manage_types && mL.projects.every(p => p.kind !== 'interno'), 'projeto marcado: administrador inclui e mantém os tipos (áreas internas ficam de fora)');
    const mInt = (await mA('GET', '/projects')).data;
    const mIntId = (Array.isArray(mInt) ? mInt : mInt.projects || []).find(p => p.kind === 'interno')?.id;
    if (mIntId) {
      await mA('PUT', `/projects/${mIntId}`, { has_master_list: 1 });
      ok((await mA('GET', `/projects/${mIntId}`)).data.has_master_list === 0 && (await mA('POST', '/master-list/items', { project_id: mIntId, type_id: mArq.id })).status === 400, 'área interna não tem Lista Mestra');
    }
    const mI = (await mA('POST', '/master-list/items', { project_id: 1, type_id: mArq.id, designer: 'Escritório Fictício', revision: 'R00',
      stages: mArq.stages.map((s, i) => ({ stage_id: s.id, planned_date: mAdd(-30 + i * 10) })) }));
    ok(mI.status === 201 && mI.data.stages.every(s => s.base_date === s.planned_date) && mI.data.current.name === 'Levantamento de dados', 'projeto incluído: a primeira previsão vira a data base');
    ok(mI.data.status === 'atrasado' && mI.data.late === 3, 'etapas com previsão vencida e não concluídas deixam o projeto atrasado');
    ok((await mA('POST', '/master-list/items', { project_id: 1, type_id: mArq.id })).status === 400, 'o mesmo projeto não se repete na obra (use o complemento)');
    const mId = mI.data.id;
    const mSt = mI.data.stages;
    const mPut = b => mA('PUT', `/master-list/items/${mId}/stages`, b);
    let r = await mPut({ stages: mSt.map((s, i) => ({ stage_id: s.id, planned_date: s.planned_date, done_date: i < 3 ? mAdd(-31 + i * 10) : null })) });
    ok(r.status === 200 && r.data.current.name === 'Projeto legal (aprovação)' && r.data.done_count === 3 && r.data.status === 'em_dia', 'datas realizadas concluem as etapas e avançam a etapa atual (sem exigir motivo)');
    ok((await mPut({ stages: [{ stage_id: mSt[0].id, planned_date: mSt[0].planned_date, done_date: mAdd(2) }] })).status === 400, 'data realizada não pode ser futura');
    const mShift = mSt.map((s, i) => ({ stage_id: s.id, planned_date: i >= 3 ? mAdd(-30 + i * 10 + 15) : s.planned_date, done_date: i < 3 ? mAdd(-31 + i * 10) : null, auto: i > 3 }));
    ok((await mPut({ stages: mShift })).status === 400, 'mudar uma previsão já existente exige o motivo');
    ok((await mPut({ stages: mShift, reason: 'Aprovações e licenças' })).status === 400, 'e a explicação do porquê');
    ok((await mPut({ stages: mShift, reason: 'Motivo inventado', explanation: 'x' })).status === 400, 'motivo precisa ser da lista');
    r = await mPut({ stages: mShift, reason: 'Aprovações e licenças', explanation: 'Prefeitura pediu complementação (teste)' });
    ok(r.status === 200 && r.data.current.shift === 15 && r.data.finish.shift === 15 && r.data.stages[3].base_date === mSt[3].base_date && r.data.changes === 1 && r.data.last_change.reason === 'Aprovações e licenças',
      'previsão alterada: base mantida, desvio de +15 dias, conta 1 alteração (as deslocadas junto não contam)');
    const mH = (await mA('GET', `/master-list/items/${mId}/history`)).data.changes;
    ok(mH.filter(c => c.kind === 'previsto' && c.old_date).length === 4 && mH.filter(c => c.cascade).length === 3 && mH.some(c => c.kind === 'cadastro') && mH.find(c => !c.cascade && c.reason).explanation.includes('Prefeitura'),
      'histórico: alteração principal com motivo e explicação, etapas deslocadas junto e o cadastro');
    r = await mPut({ stages: r.data.stages.map(s => ({ stage_id: s.id, planned_date: s.planned_date, done_date: s.done_date })), rebaseline: true, reason: 'Escopo / aditivo', explanation: 'Aditivo assinado (teste)' });
    ok(r.status === 200 && r.data.stages.every(s => !s.planned_date || s.base_date === s.planned_date) && r.data.current.shift === 0, 'nova linha de base (gestor/administrador) zera o desvio e fica registrada');
    const mSum = (await mA('GET', '/master-list?project=1')).data;
    ok(mSum.items.length === 1 && mSum.summary.reasons.some(x => x.reason === 'Aprovações e licenças') && mSum.summary.by_stage.length === 1, 'resumo da obra: motivos das alterações e etapa atual');
    // Concluir uma etapa conclui as anteriores sem data realizada, com a mesma data (registrado como automático)
    {
      const ax = (await mA('POST', '/master-list/items', { project_id: 1, type_id: mArq.id, name: 'Auto (teste)' })).data;
      const ar = await mA('PUT', `/master-list/items/${ax.id}/stages`, { stages: [{ stage_id: ax.stages[2].id, done_date: mAdd(-5) }] });
      ok(ar.status === 200 && ar.data.stages.slice(0, 3).every(x => x.done_date === mAdd(-5)) && !ar.data.stages[3].done_date && ar.data.current.name === ax.stages[3].name, 'realizado numa etapa: as anteriores vazias ficam concluídas na mesma data');
      const ah = (await mA('GET', `/master-list/items/${ax.id}/history`)).data.changes;
      ok(ah.filter(c => c.kind === 'realizado' && c.cascade).length === 2 && ah.filter(c => c.kind === 'realizado' && !c.cascade).length === 1, 'histórico: a etapa informada e as concluídas automaticamente');
      const ar2 = await mA('PUT', `/master-list/items/${ax.id}/stages`, { stages: [{ stage_id: ax.stages[0].id, done_date: mAdd(-9) }, { stage_id: ax.stages[0].id, done_date: mAdd(-9) }], reason: 'Outro', explanation: 'Correção (teste)' });
      const ar3 = await mA('PUT', `/master-list/items/${ax.id}/stages`, { stages: [{ stage_id: ax.stages[5].id, done_date: mAdd(-1) }] });
      ok(ar2.status === 200 && ar3.data.stages[0].done_date === mAdd(-9) && ar3.data.stages[3].done_date === mAdd(-1) && ar3.data.stages[4].done_date === mAdd(-1), 'etapas já concluídas mantêm a data; só as vazias recebem a nova');
      await mA('DELETE', `/master-list/items/${ax.id}`);
    }
    // Atualizar datas: apagar o realizado também exige motivo; com motivo, pode criar o registro com anexos
    {
      const cx = (await mA('POST', '/master-list/items', { project_id: 1, type_id: mArq.id, name: 'Datas (teste)', stages: mArq.stages.map((s, i) => ({ stage_id: s.id, planned_date: mAdd(5 + i * 10) })) })).data;
      const s0 = cx.stages[0];
      const put = b => mA('PUT', `/master-list/items/${cx.id}/stages`, b);
      const type = (await mA('GET', '/master-list?project=1')).data.record_types.find(t => t.behavior === 'nota');
      await put({ stages: [{ stage_id: s0.id, planned_date: s0.planned_date, done_date: mAdd(-2) }] });
      const redo = { stages: [{ stage_id: s0.id, planned_date: s0.planned_date, done_date: mAdd(-1) }] };
      ok((await put(redo)).status === 400 && (await put({ ...redo, reason: 'Outro' })).status === 400, 'trocar uma data realizada já lançada exige motivo e explicação');
      const rd = await put({ ...redo, reason: 'Outro', explanation: 'Data digitada errada (teste)', create_record: 'sim', record: { type_id: type.id, title: 'Correção do realizado (teste)' } });
      const rh = (await mA('GET', `/master-list/items/${cx.id}/history`)).data;
      ok(rd.status === 200 && rd.data.stages[0].done_date === mAdd(-1) && rh.changes[0].reason === 'Outro' && rh.changes[0].record_id === rd.data.record_id && rh.item.changes === 1, 'realizado trocado: motivo no histórico, registro ligado e conta como alteração');
      ok((await put(redo)).status === 200, 'salvar sem mudar nenhuma data não pede motivo');
      const clear = { stages: [{ stage_id: s0.id, planned_date: s0.planned_date, done_date: null }] };
      const why = { reason: 'Planejamento interno', explanation: 'Conclusão lançada na etapa errada (teste)' };
      ok((await put(clear)).status === 400 && (await put({ ...clear, reason: why.reason })).status === 400, 'apagar a data realizada exige motivo e explicação');
      ok((await put({ ...clear, ...why, create_record: 'sim', record: { title: 'Sem tipo' } })).status === 400 && (await put({ ...clear, ...why, create_record: 'sim', record: { type_id: type.id, title: 'x', files: [{ data: 'x' }] } })).status === 400
        && (await mA('GET', `/master-list/items/${cx.id}/history`)).data.item.done_count === 1, 'registro sem tipo ou com anexo inválido: nada muda nas datas');
      const c1 = await put({ ...clear, ...why, create_record: 'sim', record: { type_id: type.id, title: 'Correção de datas (teste)', client_impact: true, files: [{ data: tinyPng() }] } });
      const cr = (await mA('GET', `/records/${c1.data.record_id}`)).data;
      const crD = cr.record || cr;
      const ch = (await mA('GET', `/master-list/items/${cx.id}/history`)).data.changes;
      ok(c1.status === 200 && crD.client_impact === 1 && c1.data.done_count === 0 && crD.files.length === 1 && crD.body.includes('etapa errada') && crD.body.includes('(realizado)') && ch[0].record_id === c1.data.record_id && ch[0].reason === why.reason && !ch[0].back,
        'com Sim: datas salvas, registro criado com a imagem e ligado ao histórico');
      const c2 = await put({ stages: cx.stages.map((s, i) => ({ stage_id: s.id, planned_date: mAdd(8 + i * 10), done_date: null, auto: i > 0 })), ...why, create_record: 'sim', record: { type_id: type.id, title: 'Nova previsão (teste)' } });
      const ch2 = (await mA('GET', `/master-list/items/${cx.id}/history`)).data.changes;
      ok(c2.status === 200 && ch2.filter(c => c.record_id === c2.data.record_id).length === 1 && ch2.find(c => c.record_id === c2.data.record_id).cascade === 0, 'previsão alterada com registro: um só link, na alteração principal');
      ok((await put({ stages: [{ stage_id: s0.id, planned_date: mAdd(9) }], ...why, create_record: 'nao' })).data.record_id === null, 'com Não, só o histórico da Lista Mestra');
      await mA('DELETE', `/master-list/items/${cx.id}`);
    }
    // Retroceder etapa: motivo, explicação, nova previsão e a resposta sobre o registro são obrigatórios
    {
      const bx = (await mA('POST', '/master-list/items', { project_id: 1, type_id: mArq.id, name: 'Retorno (teste)', stages: mArq.stages.map((s, i) => ({ stage_id: s.id, planned_date: mAdd(-30 + i * 10) })) })).data;
      const S = bx.stages;
      await mA('PUT', `/master-list/items/${bx.id}/stages`, { stages: S.map((s, i) => ({ stage_id: s.id, planned_date: s.planned_date, done_date: i < 3 ? mAdd(-29 + i * 10) : null })) });
      const back = (b, who = mA) => who('POST', `/master-list/items/${bx.id}/back`, b);
      const good = { stage_id: S[1].id, reason: 'Cliente (solicitação ou decisão)', explanation: 'Cliente mudou o programa (teste)', create_record: 'nao',
        stages: S.slice(1).map((s, i) => ({ stage_id: s.id, planned_date: mAdd(10 + i * 10) })) };
      const st = [];
      for (const bad of [{ reason: '' }, { reason: 'Inventado' }, { explanation: ' ' }, { create_record: null }, { stage_id: S[4].id }, { stage_id: 999999 }, { stages: [] }, { stages: [{ stage_id: S[1].id, planned_date: mAdd(-1) }] },
        { stages: [...good.stages, { stage_id: S[0].id, planned_date: mAdd(5) }] }, { create_record: 'sim' }, { create_record: 'sim', record: { type_id: 1, title: '' } }]) st.push((await back({ ...good, ...bad })).status);
      const same0 = (await mA('GET', `/master-list/items/${bx.id}/history`)).data;
      ok(st.every(x => x === 400) && same0.item.done_count === 3 && !same0.item.backs, 'retroceder exige motivo, explicação, nova previsão, etapa concluída e a resposta sobre o registro (nada muda na recusa)');
      ok(same0.record_types.length >= 5 && same0.record_types.every(t => t.behavior !== 'reuniao'), 'tipos de registro oferecidos no retrocesso (sem ata)');
      const recs = async () => (await mA('GET', '/projects/1/records')).data;
      const nRec = JSON.stringify(await recs()).split('Lista Mestra').length;
      const b1 = await back(good);
      const i1 = b1.data.item;
      ok(b1.status === 200 && b1.data.record_id === null && i1.current.id === S[1].id && i1.done_count === 1 && i1.stages[0].done_date === mAdd(-29) && !i1.stages[2].done_date && i1.status === 'em_dia', 'retrocesso: volta à etapa escolhida, reabre as seguintes e mantém as anteriores');
      ok(i1.stages.every((s, i) => s.base_date === S[i].base_date) && i1.backs === 1 && i1.changes === 0 && i1.stages[1].planned_date === mAdd(10) && i1.current.shift === 30, 'data base intacta, nova previsão com desvio e 1 retrocesso contado');
      const h1 = (await mA('GET', `/master-list/items/${bx.id}/history`)).data.changes;
      const hcl = (await mA('GET', '/projects/1/history')).data.client.changes.filter(c => c.code === 'Lista Mestra' && c.title.includes('Retorno (teste)'));
      ok(hcl.length === 1 && hcl[0].title.endsWith(S[1].name) && hcl[0].old === mAdd(-19) && hcl[0].new === mAdd(10) && hcl[0].days === 29 && hcl[0].reason.startsWith('Etapa retrocedida.') && (await mA('GET', '/projects/1/history')).data.chapters.at(-1).paragraphs.some(t => t.startsWith('Prazos alterados pelo cliente') && t.includes('Retorno (teste)')), 'história do projeto: etapa retrocedida por causa do cliente com o impacto em dias');
      ok(h1[0].back === 1 && !h1[0].cascade && h1[0].stage_name === S[1].name && h1[0].old_date === mAdd(-19) && h1[0].new_date === null && h1[0].explanation.includes('programa') && h1.filter(c => c.back && c.kind === 'realizado').length === 2,
        'histórico: datas realizadas guardadas, com o motivo e a explicação');
      ok(JSON.stringify(await recs()).split('Lista Mestra').length === nRec, 'com "Não", nenhum registro é criado');
      await mA('PUT', `/master-list/items/${bx.id}/stages`, { stages: i1.stages.map((s, i) => ({ stage_id: s.id, planned_date: s.planned_date, done_date: i < 2 ? s.done_date || mAdd(0) : null })) });
      const nT = (await mA('GET', '/tasks?project=1&per=1')).data.total;
      const typeN = same0.record_types.find(t => t.behavior === 'pendencia');
      const b2 = await back({ ...good, create_record: 'sim', record: { type_id: typeN.id, title: 'Retorno do estudo (teste)', files: [{ data: tinyPng(), name: 'layout.png' }, { data: tinyPng() }] } });
      const rc = await mA('GET', `/records/${b2.data.record_id}`);
      const rcD = rc.data.record || rc.data;
      ok(b2.status === 200 && rc.status === 200 && rcD.title === 'Retorno do estudo (teste)' && rcD.origin === 'Lista Mestra' && rcD.client_req === true && rcD.body.includes('Voltou para: Estudo preliminar') && rcD.body.includes('Cliente mudou o programa'), 'com "Sim", o registro nasce no projeto com o motivo e as etapas');
      ok(rcD.files.length === 2 && (await mA('GET', `/record-files/${rcD.files[0].id}`)).status === 200, 'imagens anexadas no retrocesso ficam no registro');
      const bBad = await back({ ...good, stage_id: S[0].id, stages: [{ stage_id: S[0].id, planned_date: mAdd(5) }], create_record: 'sim', record: { type_id: typeN.id, title: 'Anexo ruim', files: [{ data: 'x' }] } });
      ok(bBad.status === 400 && (await mA('GET', `/master-list/items/${bx.id}/history`)).data.item.stages[0].done_date, 'anexo inválido é recusado sem retroceder a etapa');
      ok(!rcD.task_id && (await mA('GET', '/tasks?project=1&per=1')).data.total === nT, 'o registro do retrocesso não cria tarefa');
      const h2 = (await mA('GET', `/master-list/items/${bx.id}/history`)).data;
      ok(h2.changes[0].record_id === b2.data.record_id && h2.changes[0].record_type === typeN.name && h2.item.backs === 2, 'o histórico leva ao registro criado');
      const sm = (await mA('GET', '/master-list?project=1&history=1')).data;
      ok(sm.summary.retrocessos === 2 && sm.summary.reasons.some(x => x.reason.startsWith('Cliente')) && sm.history.some(c => c.back && !c.cascade), 'resumo e PDF da obra contam os retrocessos e os motivos');
      ok((await mA('GET', '/master-list/export.xlsx?project=1')).status === 200, 'Excel com retrocessos');
      const bF = await login('felipe@charao.eng.br');
      ok([403, 404].includes((await back(good, bF)).status), 'quem não altera as datas não retrocede etapas');
      await mA('DELETE', `/master-list/items/${bx.id}`);
      ok((await mA('GET', `/records/${b2.data.record_id}`)).status === 200, 'excluir o projeto da Lista Mestra mantém o registro');
    }
    // permissões: colaborador sem ser responsável da obra não altera
    const mF = await login('felipe@charao.eng.br');
    const mFl = await mF('GET', '/master-list?project=1');
    ok((mFl.status === 200 && !mFl.data.can_manage_types) || mFl.status === 404, 'colaborador consulta a Lista Mestra, mas não mantém os tipos');
    const mFi = mFl.data.items?.find(i => i.id === mId);
    if (mFi) {
      ok(!mFi.can_edit && (await mF('PUT', `/master-list/items/${mId}/stages`, { stages: [] })).status === 403, 'colaborador (não responsável da obra) não altera as datas');
    }
    ok((await mF('PUT', '/settings/master-list-types', { types: [] })).status === 403 && (await mF('PUT', '/projects/1/master-list-types', { types: [] })).status === 403, 'colaborador não altera os tipos e etapas (padrão nem da obra)');
    // Tipos e etapas da obra: cópia do formato padrão, editável só na obra
    const mTy = (await mA('GET', '/projects/1/master-list-types')).data.types;
    const mDef = (await mA('GET', '/settings/master-list-types')).data;
    ok(mTy.some(t => t.id === mArq.id) && !mDef.some(t => t.id === mArq.id) && mDef.some(t => t.name === 'Arquitetura'), 'a obra tem a própria cópia dos tipos (o padrão continua separado)');
    ok((await mA('POST', '/master-list/items', { project_id: 1, type_id: mDef.find(t => t.name === 'Estrutural').id, name: 'Outro' })).status === 400, 'o projeto só usa tipos da própria obra');
    let mSave = await mA('PUT', '/projects/1/master-list-types', { types: mTy.map(t => (t.id === mArq.id ? { ...t, stages: t.stages.slice(1) } : t)) });
    ok(mSave.status === 400, 'etapa com datas não pode ser excluída (inative)');
    mSave = await mA('PUT', '/projects/1/master-list-types', { types: [...mTy.map(t => (t.id === mArq.id ? { ...t, stages: [...t.stages.map((s, i) => (i === 1 ? { ...s, name: 'Estudo preliminar (EP)' } : s)), { name: 'As built', active: true }] } : t)), { name: 'Paisagismo', stages: [{ name: 'Estudo' }, { name: 'Executivo' }] }] });
    ok(mSave.status === 200 && mSave.data.find(t => t.name === 'Paisagismo')?.stages.length === 2, 'tipo novo com etapas cadastrado na obra');
    const mAfter = (await mA('GET', `/master-list/items/${mId}/history`)).data.item;
    ok(mAfter.stages.length === 8 && mAfter.stages[1].name === 'Estudo preliminar (EP)' && mAfter.stages[1].done_date && !mAfter.stages[7].planned_date, 'renomear e incluir etapas na obra vale para os projetos dela, sem perder as datas');
    ok(!(await mA('GET', '/settings/master-list-types')).data.some(t => t.name === 'Paisagismo') && (await mA('GET', '/settings/master-list-types')).data.find(t => t.name === 'Arquitetura').stages[1].name === 'Estudo preliminar', 'mudar a obra não mexe no formato padrão');
    ok((await mA('PUT', '/projects/1/master-list-types', { types: mSave.data.filter(t => t.id !== mArq.id) })).status === 400, 'tipo em uso não pode ser excluído');
    // Mudar o padrão repassa às obras que já têm a Lista Mestra, mantendo o que a obra ajustou por conta própria
    await mA('PUT', '/settings/master-list-types', { types: [...mDef, { name: 'Topografia', stages: [{ name: 'Levantamento' }] }] });
    let pTy = (await mA('GET', '/projects/1/master-list-types')).data.types;
    ok(pTy.some(t => t.name === 'Topografia' && t.stages.some(x => x.name === 'Levantamento')), 'novo tipo no padrão entra na obra que já usa a Lista Mestra');
    ok(pTy.some(t => t.name === 'Paisagismo') && pTy.find(t => t.name === 'Arquitetura').stages.some(x => x.name === 'Estudo preliminar (EP)'), 'o que a obra criou ou renomeou por conta própria é mantido');
    let dNow = (await mA('GET', '/settings/master-list-types')).data;
    const dArq = dNow.find(t => t.name === 'Arquitetura');
    await mA('PUT', '/settings/master-list-types', { types: dNow.map(t => (t.name === 'Topografia' ? { ...t, name: 'Topografia e cadastro' } : t.id === dArq.id ? { ...t, stages: [t.stages[0], { name: 'Viabilidade' }, ...t.stages.slice(1)] } : t)) });
    pTy = (await mA('GET', '/projects/1/master-list-types')).data.types;
    const pArq = pTy.find(t => t.name === 'Arquitetura');
    ok(pTy.some(t => t.name === 'Topografia e cadastro') && !pTy.some(t => t.name === 'Topografia'), 'renomear no padrão renomeia na obra');
    ok(pArq.stages.some(x => x.name === 'Viabilidade') && pArq.stages.some(x => x.name === 'Estudo preliminar (EP)'), 'etapa nova no padrão entra na obra, sem desfazer o nome ajustado na obra');
    dNow = (await mA('GET', '/settings/master-list-types')).data;
    await mA('PUT', '/settings/master-list-types', { types: dNow.filter(t => t.name !== 'Topografia e cadastro') });
    ok(!(await mA('GET', '/projects/1/master-list-types')).data.types.some(t => t.name.startsWith('Topografia')), 'tipo excluído do padrão (sem uso na obra) sai da obra');
    await mA('PUT', '/settings/master-list-types', { types: [...(await mA('GET', '/settings/master-list-types')).data, { name: 'Topografia', stages: [{ name: 'Levantamento' }] }] });
    ok((await mA('PUT', '/projects/3', { has_master_list: 1 })).status === 200 && (await mA('GET', '/master-list?project=3')).data.types.some(t => t.name === 'Topografia'), 'obra que liga a Lista Mestra recebe a cópia do padrão atual');
    await mA('PUT', '/projects/3', { has_master_list: 0 });
    const mX = await fetch(BASE + '/api/master-list/export.xlsx?project=1', { headers: { Cookie: await cookieOf('ana@charao.eng.br'), 'X-Requested-With': 'charao-app' } });
    ok(mX.status === 200 && /spreadsheetml/.test(mX.headers.get('content-type')) && (await mX.arrayBuffer()).byteLength > 2000, 'Excel da Lista Mestra (lista, etapas e histórico)');
    ok((await mA('PUT', `/master-list/items/${mId}`, { type_id: mEst.id })).status === 400, 'com datas registradas o tipo não pode ser trocado');
    ok((await mA('DELETE', `/master-list/items/${mId}`)).status === 200 && !(await mA('GET', '/master-list?project=1')).data.items.length, 'projeto excluído da Lista Mestra');
  }

  // ---------- Empresas: pessoa e projeto de outra empresa (dados fictícios) ----------
  console.log('Empresas');
  {
    const eA = await login('ana@charao.eng.br');
    const coList = (await eA('GET', '/settings/companies?all=1')).data;
    const charaoId = coList.find(c => c.is_default)?.id;
    ok(charaoId && coList.some(c => c.kind === 'grupo' && c.group_key === 'lus') && coList.some(c => c.name === 'Empreiteira Alfa' && c.kind === 'terceirizada'),
      'empresas: Charão e LuS do grupo; empresa digitada no terceirizado virou cadastro');
    ok((await (await login('camila@charao.eng.br'))('PUT', '/settings/companies', { companies: coList })).status === 403, 'só administrador altera o cadastro de empresas');
    const saved = (await eA('PUT', '/settings/companies', { companies: [...coList, { name: 'Construtora Parceira Teste', kind: 'parceira', cnpj: '00.000.000/0001-00' }] })).data;
    const pId = saved.find(c => c.name === 'Construtora Parceira Teste')?.id;
    ok(pId && saved.find(c => c.id === pId).kind === 'parceira', 'empresa parceira cadastrada');
    ok((await eA('PUT', '/settings/companies', { companies: saved.filter(c => !c.is_default) })).status === 400, 'empresa do grupo não pode ser excluída');
    // Gestor da outra empresa (mesmo acesso de um gestor) e um colaborador da equipe dele
    const gP = await eA('POST', '/users', { name: 'Gestor Parceira Teste', email: 'gestor.parceira@teste.com', role: 'gestor', access_scope: 'projetos', project_ids: [1], company_id: pId, password: 'parceira12345' });
    ok(gP.status === 201, 'pessoa cadastrada como gestor da outra empresa');
    const cP = await eA('POST', '/users', { name: 'Colaborador Parceira Teste', email: 'colab.parceira@teste.com', role: 'colaborador', access_scope: 'projetos', project_ids: [1], manager_id: gP.data.id, company_id: pId, password: 'parceira12345' });
    const gU = (await eA('GET', `/users/${gP.data.id}`)).data.user;
    ok(cP.status === 201 && gU.company_id === pId && gU.company === 'Construtora Parceira Teste' && gU.role === 'gestor', 'empresa gravada na pessoa (perfil continua gestor)');
    ok((await eA('PUT', '/settings/companies', { companies: saved.filter(c => c.id !== pId) })).status === 400, 'empresa em uso não pode ser excluída');
    const gL = await login('gestor.parceira@teste.com', 'parceira12345');
    const gMeta = (await gL('GET', '/meta')).data;
    ok(gMeta.my_company === pId && gMeta.users.length >= 2 && gMeta.users.every(u => u.company_id === pId), 'quem é da outra empresa vê só as pessoas da própria empresa');
    ok((await gL('GET', '/users/1')).status === 404 && (await gL('GET', `/users/${cP.data.id}`)).status === 200, 'pessoa da Charão não abre; a da própria equipe abre');
    ok((await eA('GET', `/users/${cP.data.id}`)).status === 200 && (await eA('GET', '/meta')).data.users.some(u => u.company_id === charaoId), 'administrador vê as pessoas de todas as empresas');
    // Equipe sem login cadastrada pela Gestão da Equipe com empresa
    const mP = await eA('POST', '/team', { name: 'Encarregado Parceira Teste', job_title: 'Encarregado', responsibilities: 'Coordenar a equipe de campo da parceira', company_id: pId });
    ok(mP.status === 201 && mP.data.company_id === pId, 'Cadastro da Equipe grava a empresa da pessoa');
    // Projeto da outra empresa: filtro em projetos, tarefas e Visão da empresa
    const prP = await eA('POST', '/projects', { name: 'Obra Parceira Teste', client: 'Cliente Parceiro', company_id: pId });
    const prV = (await eA('GET', `/projects/${prP.data.id}`)).data;
    ok(prP.status === 201 && prV.company_id === pId && prV.company_name === 'Construtora Parceira Teste', 'projeto associado à outra empresa');
    const prN = (await eA('POST', '/projects', { name: 'Obra Padrão Teste', client: 'Cliente X' })).data;
    ok((await eA('GET', `/projects/${prN.id}`)).data.company_id === charaoId, 'projeto sem empresa escolhida fica na empresa principal');
    const tAll = (await eA('GET', '/tasks')).data, tCh = (await eA('GET', `/tasks?empresa=${charaoId}`)).data, tPa = (await eA('GET', `/tasks?empresa=${pId}`)).data;
    ok(tCh.length && tCh.every(t => t.project_company_id === charaoId) && tPa.every(t => t.project_company_id === pId) && tCh.length + tPa.length <= tAll.length, 'tarefas filtradas pela empresa do projeto');
    const dP = (await eA('GET', `/dashboard?empresa=${pId}`)).data;
    ok(dP.empresa === pId && dP.projects.every(p => p.company_id === pId) && dP.projects.some(p => p.id === prP.data.id), 'Visão da empresa filtrada pela empresa');
    ok((await eA('POST', '/projects', { name: 'X', client: 'Y', company_id: 99999 })).status === 400, 'empresa inexistente é recusada');
    // Logo da empresa: quem é dela vê o logo no sistema; a Charão continua com o logo padrão
    ok((await gL('POST', `/settings/companies/${pId}/logo`, { data: tinyPng() })).status === 403, 'só administrador envia o logo');
    ok((await eA('POST', `/settings/companies/${charaoId}/logo`, { data: tinyPng() })).status === 400, 'logo da empresa principal é o do sistema');
    const lg = (await eA('POST', `/settings/companies/${pId}/logo`, { data: tinyPng() })).data;
    const gBrand = (await gL('GET', '/meta')).data.brand;
    ok(lg.logo_url && gBrand?.id === pId && gBrand.logo === lg.logo_url && gBrand.name === 'Construtora Parceira Teste', 'quem é da outra empresa vê o logo dela');
    ok((await eA('GET', '/meta')).data.brand === null, 'quem é da Charão continua com o logo padrão');
    const lgF = await fetch(BASE + lg.logo_url, { headers: { Cookie: await cookieOf('gestor.parceira@teste.com', 'parceira12345'), 'X-Requested-With': 'charao-app' } });
    ok(lgF.status === 200 && /image\//.test(lgF.headers.get('content-type')), 'arquivo do logo servido');
    ok((await eA('DELETE', `/settings/companies/${pId}/logo`)).status === 200 && (await gL('GET', '/meta')).data.brand === null, 'sem logo: volta ao logo padrão');
    // Empresas que cada pessoa pode ver (só administrador marca; a própria empresa sempre)
    const vG = await eA('POST', '/users', { name: 'Gestor Escolha Teste', email: 'gestor.escolha@teste.com', role: 'gestor', access_scope: 'total', company_id: charaoId, password: 'escolha12345', visible_companies: [], sections: ['dashboard', 'projetos', 'tarefas', 'cadastro_usuarios'] });
    ok(vG.status === 201 && (await eA('GET', `/users/${vG.data.id}`)).data.user.visible_companies?.length === 0, 'empresas visíveis gravadas no cadastro (só a própria)');
    let vL = await login('gestor.escolha@teste.com', 'escolha12345');
    let vM = (await vL('GET', '/meta')).data;
    ok(!vM.projects.some(p => p.id === prP.data.id) && vM.projects.some(p => p.company_id === charaoId) && vM.users.every(u => u.company_id === charaoId) && vM.companies.every(c => c.id === charaoId),
      'só a própria empresa: projetos e pessoas das outras empresas somem (mesmo com acesso total)');
    ok((await vL('GET', `/projects/${prP.data.id}`)).status !== 200 && (await vL('GET', `/users/${cP.data.id}`)).status === 404, 'projeto e pessoa de empresa não marcada não abrem');
    ok((await vL('GET', '/tasks')).data.every(t => t.project_company_id !== pId), 'tarefas de projetos de empresa não marcada somem');
    ok((await vL('POST', '/projects', { name: 'Obra Escondida Teste', client: 'X', company_id: pId })).status === 400, 'não cria projeto em empresa que não vê');
    ok((await eA('PUT', `/users/${vG.data.id}`, { visible_companies: [pId] })).status === 200, 'administrador libera outra empresa');
    vL = await login('gestor.escolha@teste.com', 'escolha12345');
    vM = (await vL('GET', '/meta')).data;
    ok(vM.projects.some(p => p.id === prP.data.id) && vM.users.some(u => u.company_id === pId) && vM.users.some(u => u.company_id === charaoId) && !vM.users.some(u => u.company_id && u.company_id !== pId && u.company_id !== charaoId),
      'empresa marcada: vê a própria e a liberada, e nenhuma outra');
    ok((await gL('PUT', `/users/${vG.data.id}`, { visible_companies: 'padrao' })).status === 403, 'só administrador altera as empresas visíveis');
    ok((await eA('PUT', `/users/${vG.data.id}`, { visible_companies: [99999] })).status === 400, 'empresa inexistente na lista é recusada');
    // Parceira com outra empresa liberada passa a ver também as pessoas dela
    ok((await eA('PUT', `/users/${gP.data.id}`, { visible_companies: [charaoId], sections: ['dashboard', 'projetos', 'tarefas', 'cadastro_usuarios'] })).status === 200, 'pessoa de fora do grupo com a Charão liberada');
    const gL2 = await login('gestor.parceira@teste.com', 'parceira12345');
    ok((await gL2('GET', '/meta')).data.users.some(u => u.company_id === charaoId) && (await gL2('GET', '/users/1')).status === 200, 'de fora do grupo: vê também as pessoas da empresa liberada');
    ok((await eA('PUT', `/users/${vG.data.id}`, { visible_companies: 'padrao' })).status === 200 && (await eA('PUT', `/users/${gP.data.id}`, { visible_companies: 'padrao' })).status === 200, 'volta ao padrão');
    vL = await login('gestor.escolha@teste.com', 'escolha12345');
    vM = (await vL('GET', '/meta')).data;
    ok(vM.projects.some(p => p.id === prP.data.id) && vM.users.some(u => u.company_id === pId) && (await eA('GET', `/users/${vG.data.id}`)).data.user.visible_companies === null, 'padrão: quem é do grupo volta a ver todas as empresas');
    ok((await (await login('gestor.parceira@teste.com', 'parceira12345'))('GET', '/users/1')).status === 404, 'padrão: quem é de fora volta a ver só a própria');
  }

  // ---------- Ferramentas de Gestão: IAs, skills e orientações (dados fictícios) ----------
  console.log('Ferramentas de Gestão');
  {
    let tA = await login('ana@charao.eng.br');
    const uA = (await tA('GET', '/users/1')).data.user;
    await tA('PUT', '/users/1', { ...uA, sections: uA.section_list.filter(x => x !== 'ferramentas') });
    tA = await login('ana@charao.eng.br');
    ok((await tA('GET', '/ai-tools')).status === 403, 'sem a seção liberada não abre as ferramentas');
    await tA('PUT', '/users/1', { ...uA, sections: [...new Set([...uA.section_list, 'ferramentas'])] });
    tA = await login('ana@charao.eng.br'); // mudar as próprias seções encerra a sessão
    ok((await tA('POST', '/users', { name: 'Leitor Ferramentas Teste', email: 'leitor.ferramentas@teste.com', role: 'colaborador', password: 'leitor12345' })).status === 201, 'colaborador novo, sem lista de seções');
    const tF = await login('leitor.ferramentas@teste.com', 'leitor12345');
    const skill = { type_id: 2, title: 'Skill Teste', area: 'Orçamentos', ai: 'Claude', summary: 'Confere planilha', url: 'https://exemplo.com', content: '- passo 1', copy_text: 'Confira a planilha' };
    ok((await tF('POST', '/ai-tools', skill)).status === 403, 'colaborador não cadastra');
    ok((await tA('POST', '/ai-tools', { ...skill, title: '' })).status === 400 && (await tA('POST', '/ai-tools', { ...skill, type_id: 999 })).status === 400, 'nome e tipo são obrigatórios');
    ok((await tA('POST', '/ai-tools', { ...skill, url: 'javascript:alert(1)' })).status === 400, 'link precisa ser http(s)');
    const c = await tA('POST', '/ai-tools', skill), id = c.data.id;
    ok(c.status === 201 && (await tF('GET', `/ai-tools/${id}`)).data.copy_text === 'Confira a planilha' && (await tF('GET', '/ai-tools')).data.can_edit === false, 'colaborador com a seção consulta a skill');
    const b64 = b => 'data:application/octet-stream;base64,' + Buffer.from(b).toString('base64');
    const zip = b64([0x50, 0x4b, 3, 4, 1, 2, 3]);
    const up = await tA('POST', `/ai-tools/${id}/files`, { files: [{ name: 'minha.skill', data: zip }, { name: 'SKILL.md', data: b64('# Olá') }, { name: 'tela.png', data: tinyPng() }] });
    ok(up.status === 200 && up.data.files.length === 3, 'anexa skill, texto e imagem');
    ok((await tA('POST', `/ai-tools/${id}/files`, { files: [{ name: 'ok.md', data: b64('x') }, { name: 'falso.zip', data: b64('nao sou zip') }] })).status === 400
      && (await tA('POST', `/ai-tools/${id}/files`, { files: [{ name: 'pagina.html', data: b64('<script>1</script>') }] })).status === 400
      && (await tA('GET', `/ai-tools/${id}`)).data.files.length === 3, 'arquivo falso ou de tipo não aceito é recusado (e nada fica pela metade)');
    const dl = await tF('GET', `/ai-tool-files/${up.data.files[0].id}`);
    ok(dl.status === 200 && /^attachment/.test(dl.headers.get('content-disposition')) && dl.headers.get('content-disposition').includes('minha.skill'), 'skill é baixada com o nome original');
    ok((await tF('POST', `/ai-tools/${id}/files`, { files: [{ name: 'a.md', data: b64('x') }] })).status === 403 && (await tF('DELETE', `/ai-tools/${id}/files/${up.data.files[0].id}`)).status === 403, 'colaborador não mexe nos arquivos');
    ok((await tA('PUT', `/ai-tools/${id}`, { ...skill, title: 'Skill Teste 2' })).data.title === 'Skill Teste 2' && (await tF('PUT', `/ai-tools/${id}`, skill)).status === 403, 'edição só de quem cadastra');
    // Tipos cadastráveis
    const nt = await tA('POST', '/ai-tools', { ...skill, type_id: undefined, title: 'Com tipo novo', new_type: 'Prompts prontos' });
    const types = async () => (await tA('GET', '/ai-tools')).data.types;
    ok(nt.status === 201 && nt.data.type_name === 'Prompts prontos' && (await types()).length === 4, 'tipo novo criado junto com o item');
    ok((await tA('PUT', `/ai-tools/${id}`, { ...skill, new_type: 'prompts PRONTOS' })).data.type_id === nt.data.type_id && (await types()).length === 4, 'nome igual usa o tipo que já existe');
    await tA('POST', '/ai-tools', { ...skill, title: '', new_type: 'Nao deve ficar' });
    ok((await types()).length === 4, 'item recusado não deixa o tipo novo para trás');
    ok((await tF('PUT', '/ai-tool-types', { add: ['X'] })).status === 403, 'colaborador não mexe nos tipos');
    ok((await tA('PUT', '/ai-tool-types', { remove: [nt.data.type_id] })).status === 400 && (await tA('PUT', '/ai-tool-types', { add: ['skills'] })).status === 400 && (await types()).length === 4, 'tipo em uso não é excluído e nome repetido é recusado');
    const ty = await tA('PUT', '/ai-tool-types', { items: [{ id: nt.data.type_id, name: 'Prompts' }], add: ['Vídeos'], remove: [1] });
    ok(ty.status === 200 && ty.data.types.map(y => y.name).join() === 'Skills,Orientações,Prompts,Vídeos' && (await tF('GET', `/ai-tools/${id}`)).data.type_name === 'Prompts', 'renomeia, inclui e exclui tipos');
    await tA('POST', `/ai-tools/${nt.data.id}/archive`, { archived: true }); await tA('DELETE', `/ai-tools/${nt.data.id}`);
    ok((await tA('DELETE', `/ai-tools/${id}`)).status === 400, 'só exclui depois de arquivar');
    await tA('POST', `/ai-tools/${id}/archive`, { archived: true });
    ok((await tF('GET', `/ai-tools/${id}`)).status === 404 && (await tF('GET', `/ai-tool-files/${up.data.files[0].id}`)).status === 404 && !(await tF('GET', '/ai-tools')).data.items.length && (await tA('GET', '/ai-tools')).data.items.length === 1, 'arquivado (e seus arquivos) some para a equipe');
    ok((await tA('DELETE', `/ai-tools/${id}`)).status === 200 && (await tA('GET', `/ai-tools/${id}`)).status === 404 && (await tA('GET', `/ai-tool-files/${up.data.files[0].id}`)).status === 404, 'excluído com os arquivos');
  }

  // ---------- Assinatura eletrônica dos documentos (dados fictícios) ----------
  console.log('Assinatura eletrônica');
  {
    const sA = await login('ana@charao.eng.br'), sC = await login('camila@charao.eng.br'), sM = await login('marcos@charao.eng.br');
    const doc = { type: 'historia', key: '1', slot: 'emissor', slot_label: 'Responsável pela emissão' };
    ok((await sA('POST', '/signatures', { ...doc, method: 'desenho', signer_name: 'Ana Teste' })).status === 400, 'assinar exige o desenho');
    ok((await sA('POST', '/signatures', { ...doc, method: 'desenho', data: tinyPng() })).status === 400, 'assinar exige o nome de quem assina');
    ok((await sA('POST', '/signatures', { ...doc, type: 'xyz', method: 'desenho', signer_name: 'X', data: tinyPng() })).status === 400, 'tipo de documento inválido é recusado');
    ok((await sA('POST', '/signatures', { type: 'folha', key: '999:999', slot: 'funcionario', method: 'desenho', signer_name: 'X', data: tinyPng() })).status === 404, 'documento inexistente não é assinado');
    const s1 = await sA('POST', '/signatures', { ...doc, method: 'desenho', signer_name: 'Assinante Teste', signer_doc: '000.000.000-00', data: tinyPng(), fp: 'conteudo-v1' });
    ok(s1.status === 201 && s1.data.id, 'documento assinado desenhando no aparelho');
    let q = (await sA('POST', '/signatures/query', { items: [{ type: 'historia', key: '1', fp: 'conteudo-v1' }] })).data;
    const sig = q.docs['historia:1']?.slots?.emissor;
    ok(sig && sig.signer_name === 'Assinante Teste' && sig.signer_doc === '000.000.000-00' && sig.method === 'desenho' && !sig.changed && sig.collected_by_name, 'assinatura registrada com quem assinou e quem coletou');
    ok((await sA('POST', '/signatures/query', { items: [{ type: 'historia', key: '1', fp: 'conteudo-v2' }] })).data.docs['historia:1'].slots.emissor.changed === true, 'documento alterado depois da assinatura é sinalizado');
    const img = await fetch(BASE + sig.image_url, { headers: { Cookie: await cookieOf('ana@charao.eng.br'), 'X-Requested-With': 'charao-app' } });
    ok(img.status === 200 && /image\//.test(img.headers.get('content-type')), 'imagem da assinatura servida');
    // Assinatura salva: só com a senha da própria pessoa
    ok((await sA('POST', '/signatures', { ...doc, method: 'salva' })).status === 400, 'sem assinatura salva não usa o modo salvo');
    ok((await sA('PUT', '/me/signature', { data: tinyPng(), source: 'arquivo' })).status === 200 && (await sA('GET', '/me/signature')).data.has === true, 'pessoa carrega a assinatura de uma imagem do computador');
    ok((await sA('PUT', '/me/signature', { data: 'data:image/png;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>').toString('base64'), source: 'arquivo' })).status === 400, 'arquivo que não é imagem de verdade é recusado');
    ok((await sA('PUT', '/me/signature', { data: tinyPng() })).status === 200 && (await sA('GET', '/me/signature')).data.has === true, 'pessoa salva a própria assinatura');
    ok((await sC('GET', '/signatures/signers')).data.some(u => u.name === 'Ana Charão'), 'pessoas com assinatura salva aparecem para escolher');
    ok((await sM('POST', '/signatures', { ...doc, slot: 'gestor', method: 'salva', signer_user_id: 1, password: 'senha-errada1' })).status === 400, 'assinatura salva com senha errada é recusada');
    const s2 = await sM('POST', '/signatures', { ...doc, slot: 'gestor', slot_label: 'Gestor', method: 'salva', signer_user_id: 1, password: PW, fp: 'conteudo-v1' });
    ok((await sC('POST', '/signatures', { ...doc, slot: 'gestor', method: 'salva', signer_user_id: 1, password: PW })).status === 404, 'quem não acessa o documento não assina');
    const g2 = (await sA('POST', '/signatures/query', { items: [{ type: 'historia', key: '1', fp: 'conteudo-v1' }] })).data.docs['historia:1'].slots.gestor;
    ok(s2.status === 201 && g2?.method === 'salva' && g2.signer_user_id === 1 && g2.signer_name === 'Ana Charão' && g2.collected_by_name, 'assinatura salva aplicada no aparelho de outra pessoa com a senha da dona');
    // Remover: só administrador, com motivo
    ok((await sC('POST', `/signatures/${s1.data.id}/remove`, { reason: 'teste' })).status === 403, 'só administrador remove assinatura');
    ok((await sA('POST', `/signatures/${s1.data.id}/remove`, {})).status === 400, 'remover exige motivo');
    ok((await sA('POST', `/signatures/${s1.data.id}/remove`, { reason: 'Assinatura de teste' })).status === 200
      && !(await sA('POST', '/signatures/query', { items: [{ type: 'historia', key: '1' }] })).data.docs['historia:1'].slots.emissor, 'assinatura removida sai do documento');
    ok((await sA('DELETE', '/me/signature')).status === 200 && (await sA('GET', '/me/signature')).data.has === false, 'pessoa remove a assinatura salva (as já feitas continuam)');
    ok((await sA('POST', '/signatures/query', { items: [{ type: 'historia', key: '1' }] })).data.docs['historia:1'].slots.gestor, 'assinatura já aplicada continua depois de remover a salva');
  }

  {
    console.log('Desvio pelo cliente');
    const ka = await login('ana@charao.eng.br');
    const kr = await login('ricardo@charao.eng.br');
    const rs = (await ka('GET', '/settings/reasons?all=1')).data;
    const cli = rs.find(r => r.by_client && r.active), own = rs.find(r => !r.by_client && r.active && !/outro/i.test(r.name));
    ok(cli && /cliente/i.test(cli.name) && own, 'justificativa que cita o cliente já vem marcada');
    const pid = (await kr('POST', '/projects', { name: 'Obra Cliente', status: 'em_andamento', client: 'Cliente Z' })).data.id;
    const day = n => { const d = new Date(Date.now() + n * 86400e3); return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(d); };
    const mk = async (title, due) => (await kr('POST', '/tasks', { project_id: pid, title, description: title, assignee_id: 2, due_date: due })).data.id;
    const move = (id, due, r) => kr('POST', `/tasks/${id}/reschedule`, { due_date: due, reason_id: r.id, note: 'Teste' });
    const get = async id => (await kr('GET', `/tasks/${id}`)).data;
    // Vencida e adiada pelo cliente 4 vezes: neutra
    const a = await mk('Cliente atrasou', day(-20));
    for (const n of [3, 6, 9, 12]) await move(a, day(n), cli);
    let t = await get(a);
    ok(t.reschedules[0].kind === 'cliente' && !t.reschedules_corrective && !t.reschedules_preventive && t.late_episodes === 0 && !t.ever_late && !t.chronic && t.days_added === 0, 'adiada pelo cliente depois de vencida: sem atraso, corretiva nem crônica', t);
    ok(t.reschedule_count === 4 && t.client_reschedules === 4 && t.client_days === 32 && t.original_due === day(-20) && t.base_due === day(12), 'fica no histórico, com os dias do cliente', t);
    // Mista: a pessoa pediu 5 dias, o cliente 10; entregue no prazo vigente
    const b = await mk('Mista', day(-14));
    await move(b, day(-9), own); await move(b, day(1), cli);
    t = await get(b);
    ok(t.base_due === day(-4) && t.reschedules_corrective === 1 && t.client_days === 10 && t.days_added === 5, 'mista: só o que é da pessoa conta', t);
    await kr('POST', `/tasks/${b}/actions/conclude`, SD);
    // Só do cliente e entregue: no prazo também contra o original
    const c = await mk('Entregue após cliente', day(-10));
    await move(c, day(2), cli);
    await kr('POST', `/tasks/${c}/actions/conclude`, SD);
    t = await get(c);
    ok(t.delivered && t.on_time === true && t.on_time_original === true, 'entregue no prazo dado pelo cliente: pontual também contra o original', t);
    // Prazo do cliente vencido: aí o atraso é da pessoa
    const e = await mk('Atrasou depois do cliente', day(-15));
    await move(e, day(-3), cli);
    t = await get(e);
    ok(t.eff_status === 'atrasada' && t.late_episodes === 1 && t.days_late === 3, 'passou do prazo dado pelo cliente: conta o atraso', t);
    const s = (await kr('GET', `/projects/${pid}`)).data.summary;
    ok(s.with_due === 4 && s.client_tasks === 4 && s.client_days === 32 + 10 + 12 + 12 && s.rescheduled === 1 && s.reschedules === 1 && s.chronic === 0 && s.ever_late === 2, 'resumo da obra: desvio do cliente à parte', s);
    const det = (await kr('GET', `/deadlines/tasks?scope=projeto&id=${pid}&ver=cliente`)).data;
    ok(det.items.length === 4 && det.items.every(i => i.reasons.some(r => r.code === 'cliente')), 'lista das tarefas adiadas pelo cliente', det);
    ok((await ka('GET', `/tasks?project=${pid}&due=cliente`)).data.length === 4, 'filtro "Adiadas pelo cliente"');
    const k = (await ka('GET', '/kpis?periodo=mes')).data;
    const ob = k.projects.find(p => p.id === pid);
    ok(ob.ind.client.tasks === 4 && ob.ind.client.value === 100 && ob.ind.client.days === 66 && ob.ind.client.status === 'critico', 'obra: indicador com % e dias', ob.ind.client);
    ok(k.board.find(x => x.key === 'client').tasks >= 4 && k.board.find(x => x.key === 'client').history.length === 6, 'empresa: indicador com evolução');
    const rep = (await ka('GET', `/reports?type=projeto&id=${pid}&level=detalhado`)).data;
    ok(rep.reschedules.tasks.find(x => x.id === a).entries.every(x => x.kind === 'cliente'), 'relatório identifica o adiamento do cliente');
    const evo = (await ka('GET', `/evolution?scope=projeto&id=${pid}`)).data;
    ok(evo.overall.series.resched.at(-1) === 25, 'gráfico Evolução: só a repactuação da pessoa', evo.overall?.series?.resched);
    // Marca em Configurações: vale para os próximos; o que já foi registrado não muda
    ok((await ka('PUT', '/settings/reasons', { reasons: rs.map(({ by_client, ...r }) => r) })).data.find(r => r.id === cli.id).by_client === 1, 'salvar sem informar a marca mantém como estava');
    await ka('PUT', '/settings/reasons', { reasons: rs.map(r => (r.id === cli.id ? { ...r, by_client: false } : r)) });
    ok((await get(a)).client_reschedules === 4 && (await ka('GET', '/settings/reasons')).data.find(r => r.id === cli.id).by_client === 0, 'desmarcar não altera o histórico');
    await ka('PUT', '/settings/reasons', { reasons: rs });
  }

  {
    console.log('Metas dos indicadores');
    const ka = await login('ana@charao.eng.br');
    const kr = await login('ricardo@charao.eng.br');
    const km = await login('marcos@charao.eng.br');
    const all3 = (await ka('GET', '/kpis?periodo=3m')).data;
    ok(all3.admin === true && Array.isArray(all3.people) && Array.isArray(all3.projects) && all3.board?.length === 6, 'administrador vê o quadro da empresa, pessoas e obras');
    const g = Object.fromEntries(all3.goals.map(x => [x.key, x]));
    ok(g.ontime.meta === 90 && g.ontime.crit === 70 && g.late.dir === 'max' && g.deliveries.meta === 8, 'metas padrão sugeridas');
    const stOk = (gg, c) => c.status === (c.value === null ? 'sem_dados' : gg.dir === 'min' ? (c.value >= gg.meta ? 'meta' : c.value < gg.crit ? 'critico' : 'atencao') : (c.value <= gg.meta ? 'meta' : c.value > gg.crit ? 'critico' : 'atencao'));
    ok([...all3.people, ...all3.projects].every(r => Object.entries(r.ind).every(([k, c]) => stOk(g[k], c))), 'situação segue a meta e o limite crítico');
    ok(all3.people.every(r => Object.values(r.ind).every(c => c.base >= 3 || c.value === null)), 'com menos de 3 itens fica sem dados');
    ok(all3.people.every(r => r.hits === Object.values(r.ind).filter(c => c.status === 'meta').length && r.of === Object.values(r.ind).filter(c => c.status !== 'sem_dados').length), 'metas atingidas: x de y');
    ok(all3.people.every(r => !('progress' in r.ind)) && all3.projects.every(r => !('record' in r.ind) && 'progress' in r.ind && 'client' in r.ind) && all3.people.every(r => !('client' in r.ind)) && !('client' in all3.me.ind), 'pessoas e obras têm os indicadores certos');
    ok(all3.board.filter(b => b.key !== 'progress').every(b => b.history?.length === 6 && b.history.at(-1).month === new Date().toISOString().slice(0, 7))
      && all3.me.history.ontime.length === 6, 'evolução dos últimos 6 meses em cada meta (empresa e pessoa)');
    const evg = (await ka('GET', '/evolution?scope=empresa')).data.goals;
    ok(evg.on_time.v === 90 && evg.real.v === 80 && evg.resched.dir === 'max' && evg.done.per === 'month' && evg.late.v === 2 && !evg.assigned, 'metas no gráfico Evolução');
    ok((await ka('PUT', '/settings/general', { goal_resched_meta: 40, goal_resched_crit: 30 })).status === 400, 'metas do gráfico Evolução também validam o limite crítico');
    const r = (await kr('GET', '/kpis?periodo=12m')).data;
    ok(r.admin === false && !r.people && !r.projects && !r.board && r.me.name === 'Ricardo Menezes', 'gestor vê só as próprias metas');
    const m = (await km('GET', '/kpis?periodo=mes')).data;
    ok(!m.people && m.me.name === 'Marcos Silva' && m.start.endsWith('-01') && m.prev.end < m.start, 'colaborador vê só as próprias · mês atual com mês anterior para comparar');
    ok((await km('GET', '/kpis?periodo=5anos')).status === 400, 'período inválido é recusado');
    ok(!(await ka('GET', '/kpis?periodo=3m&so=eu')).data.people, 'Meu painel do administrador pede só as próprias');
    const a12 = (await ka('GET', '/kpis?periodo=12m')).data;
    const ricInAdmin = a12.people.find(p => p.id === r.me.id);
    ok(!ricInAdmin || JSON.stringify(ricInAdmin.ind) === JSON.stringify(r.me.ind), 'os valores da pessoa são os mesmos na tela dela e na do administrador');
    // Metas em Configurações: só o administrador; crítico do lado pior da meta
    ok((await kr('PUT', '/settings/general', { goal_ontime_meta: 80 })).status === 403, 'só o administrador altera as metas');
    ok((await ka('PUT', '/settings/general', { goal_ontime_meta: 60, goal_ontime_crit: 70 })).status === 400, 'crítico acima da meta (indicador de mínimo) é recusado');
    ok((await ka('PUT', '/settings/general', { goal_late_meta: 40, goal_late_crit: 30 })).status === 400, 'crítico abaixo da meta (indicador de máximo) é recusado');
    ok((await ka('PUT', '/settings/general', { goal_ontime_meta: 85, goal_ontime_crit: 60 })).status === 200
      && (await ka('GET', '/kpis?periodo=3m&so=eu')).data.goals.find(x => x.key === 'ontime').meta === 85, 'administrador altera a meta e ela passa a valer');
    await ka('PUT', '/settings/general', { goal_ontime_meta: 90, goal_ontime_crit: 70 });
  }

  {
    console.log('Resumo semanal do Charão');
    const ka = await login('ana@charao.eng.br');
    const kr = await login('ricardo@charao.eng.br');
    const km = await login('marcos@charao.eng.br');
    const iso = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
    const wd = ((new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
    ok((await ka('GET', '/settings/general')).data.weekly_day === 1, 'resumo semanal abre na segunda-feira por padrão');
    ok((await kr('PUT', '/settings/general', { weekly_day: 2 })).status === 403 && (await km('PUT', '/settings/general', { weekly_day: 2 })).status === 403, 'só o administrador muda o dia do resumo');
    ok((await ka('PUT', '/settings/general', { weekly_day: 8 })).status === 400, 'dia inválido é recusado');
    ok((await ka('PUT', '/settings/general', { weekly_day: wd })).data.weekly_day === wd && (await km('GET', '/me/weekly/status')).data.due === true, 'no dia definido o resumo abre');
    const w = await km('GET', '/me/weekly');
    ok(w.status === 200 && w.data.name === 'Marcos Silva' && w.data.metrics.length === 4 && w.data.history.length === 6, 'a pessoa recebe o próprio resumo');
    ok((await km('POST', '/me/weekly/seen')).status === 200 && (await km('GET', '/me/weekly/status')).data.due === false && (await kr('GET', '/me/weekly/status')).data.due === true, 'visto por um, não abre de novo para ele e continua para os outros');
    const tk = (await kr('GET', '/weekly-team')).data;
    ok(tk.people.some(p => p.name === 'Marcos Silva') && !tk.people.some(p => p.name === 'Camila Rocha') && !tk.can_everyone && (await kr('GET', '/weekly-team?todos=1')).status === 403, 'gestor vê o resumo da semana só da equipe dele');
    ok((await ka('GET', '/weekly-team?todos=1')).data.people.length > tk.people.length && (await km('GET', '/weekly-team')).status === 403 && (await km('GET', '/meta')).data.can.weekly_team === false, 'administrador vê todos; colaborador não vê a equipe');
    ok((await fetch(BASE + '/api/me/weekly', { headers: { 'X-Requested-With': 'charao-app' } })).status === 401, 'sem login não há resumo');
    await ka('PUT', '/settings/general', { weekly_day: 1 });
  }
}

main()
  .catch(e => { failed++; console.error(e); })
  .finally(() => {
    server.kill();
    mcServer.close();
    setTimeout(() => fs.rmSync(DATA_DIR, { recursive: true, force: true }), 300);
    console.log(`\n${passed} passaram, ${failed} falharam`);
    process.exitCode = failed ? 1 : 0;
  });
