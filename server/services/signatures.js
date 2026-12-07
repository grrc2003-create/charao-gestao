// Assinatura eletrônica dos documentos (recibos das folhas, boletim de medição, check-list, relatórios e História do projeto).
// Assinatura eletrônica simples: imagem desenhada no tablet/celular (ou a assinatura salva da pessoa, com a senha dela),
// com registro de quem assinou, quem coletou, quando e de qual aparelho. Não é certificado digital ICP-Brasil.
// Quem pode ver/assinar um documento é quem pode abrir o próprio documento.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { all, one, run, UPLOAD_DIR } from '../db.js';
import { badRequest, forbidden, notFound, str, intOrNull, HttpError } from '../lib/http.js';
import { isAdmin, hasSection, canAccessProject, sameCompanyOk } from '../lib/permissions.js';
import { verifyPassword } from '../lib/auth.js';
import { saveImageFromDataUrl, deleteStored, readStored } from './files.js';
import { audit } from './audit.js';
import { getMeasurement } from './contracts.js';
import { loadVisible } from './tasks.js';
import { getSheet } from './field.js';
import { canPayroll } from './payroll.js';

export const DOC_TYPES = ['campo', 'folha', 'medicao', 'checklist', 'relatorio', 'historia'];
const MAX_IMAGE = 800 * 1024; // assinatura desenhada: imagem pequena

// ---------- Acesso ao documento (mesmas regras de abrir o documento) ----------
function docAccess(ctx, type, key) {
  const k = String(key || '');
  try {
    if (type === 'medicao') { getMeasurement(ctx, intOrNull(k)); return true; }
    if (type === 'checklist') { loadVisible(ctx, intOrNull(k)); return true; }
    if (type === 'historia') return canAccessProject(ctx.user, intOrNull(k), ctx.projects);
    if (type === 'relatorio') return hasSection(ctx.user, 'relatorios');
    if (type === 'campo') {
      const [sid] = k.split(':');
      return !!getSheet(ctx, intOrNull(sid))?.can?.money;
    }
    if (type === 'folha') {
      const [mid, eid] = k.split(':').map(intOrNull);
      const e = one('SELECT e.id, p.user_id FROM payroll_entries e JOIN payroll_people p ON p.id = e.person_id WHERE e.id = ? AND e.month_id = ?', eid, mid);
      return !!e && (canPayroll(ctx.user) || e.user_id === ctx.user.id);
    }
  } catch { return false; }
  return false;
}
function requireDoc(ctx, type, key) {
  if (!DOC_TYPES.includes(type)) throw badRequest('Tipo de documento inválido.');
  if (!key || String(key).length > 400) throw badRequest('Documento inválido.');
  if (!docAccess(ctx, type, key)) throw notFound('Documento não encontrado.');
}
const hashOf = fp => (fp === undefined || fp === null || fp === '' ? null : crypto.createHash('sha256').update(String(fp)).digest('hex'));

const view = (s, curHash) => ({
  id: s.id, slot: s.slot, slot_label: s.slot_label, signer_name: s.signer_name, signer_doc: s.signer_doc, signer_user_id: s.signer_user_id,
  method: s.method, signed_at: s.signed_at, collected_by_name: s.collected_by_name, image_url: `/api/signatures/${s.id}/image`,
  // Documento alterado depois da assinatura (a impressão do conteúdo mudou)
  changed: !!(s.content_hash && curHash && s.content_hash !== curHash),
});

// Assinaturas válidas (a mais recente de cada linha) de vários documentos de uma vez
export function querySignatures(ctx, items) {
  if (!Array.isArray(items) || items.length > 300) throw badRequest('Lista de documentos inválida.');
  const out = {};
  for (const it of items) {
    const type = String(it?.type || ''), key = String(it?.key || '');
    if (!DOC_TYPES.includes(type) || !key || !docAccess(ctx, type, key)) continue;
    const cur = hashOf(it.fp);
    const rows = all(`SELECT s.*, c.name AS collected_by_name FROM document_signatures s LEFT JOIN users c ON c.id = s.collected_by
      WHERE s.doc_type = ? AND s.doc_key = ? AND s.removed_at IS NULL ORDER BY s.id DESC`, type, key);
    const slots = {};
    for (const r of rows) if (!slots[r.slot]) slots[r.slot] = view(r, cur);
    out[`${type}:${key}`] = { slots, history: rows.length };
  }
  return { docs: out, can_remove: isAdmin(ctx.user), me: { id: ctx.user.id, has_saved: !!one('SELECT signature_file FROM users WHERE id = ?', ctx.user.id)?.signature_file } };
}

// Tentativas de senha ao usar a assinatura salva: 5 erros bloqueiam a pessoa por 15 minutos
const fails = new Map();
function checkPassword(user, password) {
  const f = fails.get(user.id);
  if (f && f.until > Date.now()) throw new HttpError(429, 'Muitas tentativas com a senha. Aguarde 15 minutos ou assine desenhando.');
  if (!password || !verifyPassword(String(password), user.password_hash)) {
    const n = (f && f.until > Date.now() - 15 * 60e3 ? f.n : 0) + 1;
    fails.set(user.id, { n, until: n >= 5 ? Date.now() + 15 * 60e3 : 0 });
    throw badRequest('Senha incorreta para usar a assinatura salva.');
  }
  fails.delete(user.id);
}
function copyStored(stored) {
  const buf = readStored(stored);
  if (!buf) throw badRequest('A assinatura salva não foi encontrada. Desenhe a assinatura.');
  const name = `${crypto.randomUUID()}.${stored.split('.').pop()}`;
  fs.writeFileSync(path.join(UPLOAD_DIR, name), buf);
  return name;
}
function readDrawing(data) {
  if (typeof data !== 'string' || !data.startsWith('data:image/')) throw badRequest('Desenhe a assinatura.');
  if (data.length > MAX_IMAGE * 1.4) throw badRequest('Imagem da assinatura grande demais.');
  const saved = saveImageFromDataUrl(data);
  if (!/^image\//.test(saved.mime)) { deleteStored(saved.stored_name); throw badRequest('Assinatura inválida.'); }
  return saved.stored_name;
}

// Linha do funcionário no demonstrativo: de quem é (own = a própria pessoa logada) e se ela já tem assinatura salva (lockUser)
function payslipOwner(type, key, slot) {
  if (type !== 'folha' || slot !== 'funcionario') return { own: false, lockUser: null };
  const [mid, eid] = String(key).split(':').map(intOrNull);
  const e = one('SELECT p.user_id FROM payroll_entries e JOIN payroll_people p ON p.id = e.person_id WHERE e.id = ? AND e.month_id = ?', eid, mid);
  if (!e?.user_id) return { own: false, lockUser: null };
  const u = one('SELECT id, signature_file, active, login_enabled FROM users WHERE id = ?', e.user_id);
  return { userId: e.user_id, lockUser: u?.signature_file && u.active && u.login_enabled ? u.id : null };
}
// Assinar uma linha do documento: desenhando, ou com a assinatura salva de uma pessoa cadastrada (senha dela)
export function signDocument(ctx, body, req) {
  const type = String(body.type || ''), key = String(body.key || '');
  requireDoc(ctx, type, key);
  const slot = str(body.slot, { max: 120, required: true, label: 'Linha de assinatura' });
  const slotLabel = str(body.slot_label, { max: 160, label: 'Descrição da linha' });
  let signerUserId = null, signerName, image, method;
  // Demonstrativo da Folha (linha do funcionário): com assinatura salva, só ela vale; sem, o desenho da própria pessoa fica salvo
  const pay = payslipOwner(type, key, slot);
  pay.own = !!pay.userId && pay.userId === ctx.user.id;
  if (pay.lockUser && (body.method !== 'salva' || (intOrNull(body.signer_user_id) || ctx.user.id) !== pay.lockUser)) {
    throw badRequest('Este demonstrativo é assinado com a assinatura salva do funcionário (com a senha dele). Para trocar a assinatura, peça em Minha conta: o administrador aprova.');
  }
  if (body.method === 'salva') {
    const uid = intOrNull(body.signer_user_id) || ctx.user.id;
    const u = one('SELECT * FROM users WHERE id = ? AND active = 1', uid);
    if (!u || !u.signature_file || !u.login_enabled) throw badRequest('Esta pessoa não tem assinatura salva.');
    if (!sameCompanyOk(ctx, uid)) throw notFound('Pessoa não encontrada.');
    checkPassword(u, body.password);
    signerUserId = u.id; signerName = u.name; method = 'salva';
    image = copyStored(u.signature_file);
  } else {
    signerName = str(body.signer_name, { max: 160, required: true, label: 'Nome de quem assina' });
    image = readDrawing(body.data);
    method = 'desenho';
  }
  const signerDoc = str(body.signer_doc, { max: 30, label: 'CPF/CNPJ' }) || null;
  const now = new Date().toISOString();
  const id = Number(run(`INSERT INTO document_signatures (doc_type, doc_key, slot, slot_label, signer_user_id, signer_name, signer_doc, method, image_file, content_hash, collected_by, ip, user_agent, signed_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, type, key, slot, slotLabel, signerUserId, signerName, signerDoc, method, image, hashOf(body.fp), ctx.user.id,
    req?.ip || null, String(req?.ua || '').slice(0, 300) || null, now).lastInsertRowid);
  audit(ctx.user.id, 'signature', id, 'Documento assinado eletronicamente', { documento: `${type}:${key}`, linha: slotLabel || slot, assinou: signerName, forma: method === 'salva' ? 'assinatura salva (senha confirmada)' : 'desenhada no aparelho' }, req?.ip);
  let saved = false;
  if (method === 'desenho' && pay.own && !one('SELECT signature_file FROM users WHERE id = ?', ctx.user.id)?.signature_file) {
    run('UPDATE users SET signature_file = ?, signature_updated_at = ? WHERE id = ?', copyStored(image), now, ctx.user.id);
    audit(ctx.user.id, 'user', ctx.user.id, 'Assinatura salva a partir do demonstrativo', { documento: `${type}:${key}` }, req?.ip);
    saved = true;
  }
  return { id, saved };
}

// Remover uma assinatura (administrador, com motivo): fica no histórico como removida
export function removeSignature(ctx, id, body, ip) {
  if (!isAdmin(ctx.user)) throw forbidden('Somente administradores removem assinaturas.');
  const s = one('SELECT * FROM document_signatures WHERE id = ? AND removed_at IS NULL', id);
  if (!s) throw notFound('Assinatura não encontrada.');
  const reason = str(body.reason, { max: 500, required: true, label: 'Motivo' });
  run('UPDATE document_signatures SET removed_at = ?, removed_by = ?, remove_reason = ? WHERE id = ?', new Date().toISOString(), ctx.user.id, reason, id);
  audit(ctx.user.id, 'signature', id, 'Assinatura removida', { documento: `${s.doc_type}:${s.doc_key}`, linha: s.slot_label || s.slot, assinou: s.signer_name, motivo: reason }, ip);
  return { ok: true };
}

export function signatureImage(ctx, id) {
  const s = one('SELECT * FROM document_signatures WHERE id = ?', id);
  if (!s || !docAccess(ctx, s.doc_type, s.doc_key)) throw notFound();
  return { stored_name: s.image_file, mime: s.image_file.endsWith('.png') ? 'image/png' : s.image_file.endsWith('.webp') ? 'image/webp' : 'image/jpeg' };
}

// Pessoas com assinatura salva (para escolher na hora de assinar; a senha da pessoa é pedida)
export function signers(ctx) {
  return all(`SELECT id, name, job_title FROM users WHERE active = 1 AND login_enabled = 1 AND signature_file IS NOT NULL ORDER BY name`)
    .filter(u => sameCompanyOk(ctx, u.id));
}

// ---------- Minha assinatura salva ----------
const pendingOf = userId => one("SELECT * FROM signature_change_requests WHERE user_id = ? AND status = 'pendente' ORDER BY id DESC", userId);
export function mySignature(ctx) {
  const u = one('SELECT signature_file, signature_updated_at FROM users WHERE id = ?', ctx.user.id);
  const p = pendingOf(ctx.user.id);
  const last = one("SELECT status, decided_at, decision_note FROM signature_change_requests WHERE user_id = ? AND status IN ('aprovada','recusada') ORDER BY id DESC", ctx.user.id);
  return { has: !!u?.signature_file, updated_at: u?.signature_updated_at || null, image_url: u?.signature_file ? `/api/me/signature/image?v=${u.signature_file.slice(0, 8)}` : null,
    // Travada: depois de salva, quem não é administrador só troca com aprovação
    locked: !!u?.signature_file && !isAdmin(ctx.user),
    pending: p ? { id: p.id, kind: p.kind, requested_at: p.requested_at, reason: p.reason, image_url: p.image_file ? `/api/signature-requests/${p.id}/image` : null } : null,
    last_decision: last || null };
}
// Pedido de troca/remoção (quem não é administrador e já tem assinatura salva). Um pedido pendente por pessoa.
function requestChange(ctx, kind, body, ip) {
  const stored = kind === 'troca' ? readDrawing(body.data) : null;
  const old = pendingOf(ctx.user.id);
  if (old) { run("UPDATE signature_change_requests SET status = 'cancelada', decided_at = datetime('now') WHERE id = ?", old.id); if (old.image_file) deleteStored(old.image_file); }
  const id = Number(run('INSERT INTO signature_change_requests (user_id, kind, image_file, source, reason) VALUES (?,?,?,?,?)', ctx.user.id, kind, stored,
    kind === 'troca' ? (body.source === 'arquivo' ? 'arquivo' : 'desenho') : null, str(body.reason, { max: 500, label: 'Motivo' }) || null).lastInsertRowid);
  audit(ctx.user.id, 'user', ctx.user.id, kind === 'troca' ? 'Troca de assinatura solicitada' : 'Remoção de assinatura solicitada', { pedido: id }, ip);
  return { ...mySignature(ctx), requested: true };
}
export function cancelMySignatureRequest(ctx, ip) {
  const p = pendingOf(ctx.user.id);
  if (p) { run("UPDATE signature_change_requests SET status = 'cancelada', decided_at = datetime('now') WHERE id = ?", p.id); if (p.image_file) deleteStored(p.image_file); audit(ctx.user.id, 'user', ctx.user.id, 'Pedido de troca de assinatura cancelado', { pedido: p.id }, ip); }
  return mySignature(ctx);
}
export function saveMySignature(ctx, body, ip) {
  const cur = one('SELECT signature_file FROM users WHERE id = ?', ctx.user.id)?.signature_file;
  if (cur && !isAdmin(ctx.user)) return requestChange(ctx, 'troca', body, ip);
  const stored = readDrawing(body.data);
  const old = cur;
  run(`UPDATE users SET signature_file = ?, signature_updated_at = ? WHERE id = ?`, stored, new Date().toISOString(), ctx.user.id);
  if (old) deleteStored(old); // as assinaturas já feitas têm cópia própria
  audit(ctx.user.id, 'user', ctx.user.id, 'Assinatura salva atualizada', { origem: body.source === 'arquivo' ? 'imagem carregada do computador' : 'desenhada no quadro' }, ip);
  return mySignature(ctx);
}
export function removeMySignature(ctx, ip, body = {}) {
  const old = one('SELECT signature_file FROM users WHERE id = ?', ctx.user.id)?.signature_file;
  if (old && !isAdmin(ctx.user)) return requestChange(ctx, 'remocao', body, ip);
  if (old) {
    run('UPDATE users SET signature_file = NULL, signature_updated_at = NULL WHERE id = ?', ctx.user.id);
    deleteStored(old);
    audit(ctx.user.id, 'user', ctx.user.id, 'Assinatura salva removida', {}, ip);
  }
  return mySignature(ctx);
}
export function mySignatureImage(ctx) {
  const f = one('SELECT signature_file FROM users WHERE id = ?', ctx.user.id)?.signature_file;
  if (!f) throw notFound();
  return { stored_name: f, mime: f.endsWith('.png') ? 'image/png' : f.endsWith('.webp') ? 'image/webp' : 'image/jpeg' };
}

// ---------- Pedidos de troca de assinatura (administrador aprova ou recusa) ----------
const requireAdmin = ctx => { if (!isAdmin(ctx.user)) throw forbidden('Somente administradores aprovam a troca de assinatura.'); };
export function signatureRequests(ctx) {
  requireAdmin(ctx);
  return all(`SELECT r.*, u.name AS user_name, u.job_title, u.signature_file AS current_file FROM signature_change_requests r JOIN users u ON u.id = r.user_id
    WHERE r.status = 'pendente' ORDER BY r.requested_at`).filter(r => sameCompanyOk(ctx, r.user_id)).map(r => ({
    id: r.id, user_id: r.user_id, user_name: r.user_name, job_title: r.job_title, kind: r.kind, source: r.source, reason: r.reason, requested_at: r.requested_at,
    new_url: r.image_file ? `/api/signature-requests/${r.id}/image` : null, current_url: r.current_file ? `/api/signature-requests/${r.id}/image?atual=1` : null,
  }));
}
export function signatureRequestImage(ctx, id, current) {
  const r = one('SELECT r.*, u.signature_file AS current_file FROM signature_change_requests r JOIN users u ON u.id = r.user_id WHERE r.id = ?', id);
  if (!r || (r.user_id !== ctx.user.id && !isAdmin(ctx.user))) throw notFound();
  const f = current ? r.current_file : r.image_file;
  if (!f) throw notFound();
  return { stored_name: f, mime: f.endsWith('.png') ? 'image/png' : f.endsWith('.webp') ? 'image/webp' : 'image/jpeg' };
}
export function decideSignatureRequest(ctx, id, body, ip) {
  requireAdmin(ctx);
  const r = one("SELECT * FROM signature_change_requests WHERE id = ? AND status = 'pendente'", id);
  if (!r || !sameCompanyOk(ctx, r.user_id)) throw notFound('Pedido não encontrado.');
  const ok = body?.approve === true;
  const note = str(body?.note, { max: 500, label: 'Observação' }) || null;
  if (ok) {
    const old = one('SELECT signature_file FROM users WHERE id = ?', r.user_id)?.signature_file;
    if (r.kind === 'troca') run('UPDATE users SET signature_file = ?, signature_updated_at = ? WHERE id = ?', r.image_file, new Date().toISOString(), r.user_id);
    else run('UPDATE users SET signature_file = NULL, signature_updated_at = NULL WHERE id = ?', r.user_id);
    if (old) deleteStored(old); // as assinaturas já feitas têm cópia própria
  } else if (r.image_file) deleteStored(r.image_file);
  run("UPDATE signature_change_requests SET status = ?, decided_by = ?, decided_at = datetime('now'), decision_note = ? WHERE id = ?", ok ? 'aprovada' : 'recusada', ctx.user.id, note, r.id);
  const name = one('SELECT name FROM users WHERE id = ?', r.user_id)?.name;
  audit(ctx.user.id, 'user', r.user_id, ok ? (r.kind === 'troca' ? 'Troca de assinatura aprovada' : 'Remoção de assinatura aprovada') : 'Pedido de assinatura recusado', { pessoa: name, pedido: r.id, ...(note ? { observacao: note } : {}) }, ip);
  return { ok: true, requests: signatureRequests(ctx) };
}
