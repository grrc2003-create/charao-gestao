// Ferramentas de Gestão (Gestão da Empresa): ferramentas de IA, skills e orientações de uso das IAs da empresa.
// Leitura: seção "ferramentas". Edição: administrador, gestor e coordenador com a seção.
// Arquivados e seus arquivos aparecem só para quem edita.
import { all, one, run, tx } from '../db.js';
import { badRequest, forbidden, notFound, str, intOrNull } from '../lib/http.js';
import { hasSection, requireSection, isAdmin, isManagerRole } from '../lib/permissions.js';
import { audit } from './audit.js';
import { saveDocFromDataUrl, cleanFileName, deleteStored } from './files.js';

const MAX_TYPES = 30;
const MAX_FILES = 20;
const nowIso = () => new Date().toISOString();

export const canEditTools = u => hasSection(u, 'ferramentas') && (isAdmin(u) || isManagerRole(u));
function requireEditor(ctx) {
  requireSection(ctx.user, 'ferramentas');
  if (!canEditTools(ctx.user)) throw forbidden('Somente administrador, gestor ou coordenador cadastra ferramentas.');
}
function load(ctx, id) {
  requireSection(ctx.user, 'ferramentas');
  const t = one('SELECT * FROM ai_tools WHERE id = ?', id);
  if (!t || (t.archived && !canEditTools(ctx.user))) throw notFound('Item não encontrado.');
  return t;
}

// ---------- Tipos (cadastro da empresa) ----------
const same = v => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
const typeName = v => str(v, { max: 40, required: true, label: 'Nome do tipo' });
const listTypes = () => all(`SELECT y.id, y.name, (SELECT COUNT(*) FROM ai_tools t WHERE t.type_id = y.id) AS used FROM ai_tool_types y ORDER BY y.id`);
function addType(name) {
  if (one('SELECT COUNT(*) AS n FROM ai_tool_types').n >= MAX_TYPES) throw badRequest(`Use no máximo ${MAX_TYPES} tipos.`);
  return Number(run('INSERT INTO ai_tool_types (name) VALUES (?)', name).lastInsertRowid);
}

// Salva a tela de tipos de uma vez: renomeia os existentes, exclui os marcados (só sem itens) e inclui os novos
export function saveTypes(ctx, body, ip) {
  requireEditor(ctx);
  const items = Array.isArray(body?.items) ? body.items : [], add = Array.isArray(body?.add) ? body.add : [];
  const remove = new Set((Array.isArray(body?.remove) ? body.remove : []).map(Number));
  tx(() => {
    for (const y of listTypes()) {
      if (remove.has(y.id)) {
        if (y.used) throw badRequest(`O tipo "${y.name}" tem ${y.used} item(ns). Mude o tipo deles antes de excluir.`);
        run('DELETE FROM ai_tool_types WHERE id = ?', y.id);
        continue;
      }
      const it = items.find(x => Number(x?.id) === y.id);
      if (it) run('UPDATE ai_tool_types SET name = ? WHERE id = ?', typeName(it.name), y.id);
    }
    for (const n of add) addType(typeName(n));
    const seen = new Set();
    for (const y of listTypes()) {
      if (seen.has(same(y.name))) throw badRequest(`O tipo "${y.name}" está repetido.`);
      seen.add(same(y.name));
    }
  });
  audit(ctx.user.id, 'ai_tool_type', null, 'update', { types: listTypes().map(y => y.name) }, ip);
  return { types: listTypes() };
}

// Tipo do item: um já cadastrado ou um novo, criado junto (nome igual a um existente usa o existente)
function typeOf(b) {
  if (b.new_type !== undefined && b.new_type !== null && b.new_type !== '') {
    const name = typeName(b.new_type);
    return listTypes().find(y => same(y.name) === same(name))?.id || addType(name);
  }
  const id = intOrNull(b.type_id);
  if (!id || !one('SELECT id FROM ai_tool_types WHERE id = ?', id)) throw badRequest('Escolha o tipo do item.');
  return id;
}

function normalize(b = {}) {
  const v = {
    title: str(b.title, { max: 120, required: true, label: 'Nome' }),
    area: str(b.area, { max: 60, label: 'Área' }),
    ai: str(b.ai, { max: 80, label: 'IA em que usar' }),
    summary: str(b.summary, { max: 400, label: 'Para que serve' }),
    url: str(b.url, { max: 600, label: 'Link' }),
    content: str(b.content, { max: 20000, label: 'Como usar' }),
    copy_text: str(b.copy_text, { max: 60000, label: 'Texto para copiar' }),
  };
  if (v.url && !/^https?:\/\/[^\s]+$/i.test(v.url)) throw badRequest('Link inválido. Use um endereço que comece com https://');
  return v;
}

export function listTools(ctx) {
  requireSection(ctx.user, 'ferramentas');
  const editor = canEditTools(ctx.user);
  const items = all(`SELECT t.id, t.type_id, t.title, t.area, t.ai, t.summary, t.url, t.archived, t.updated_at,
      (t.copy_text IS NOT NULL AND t.copy_text <> '') AS has_copy,
      (SELECT COUNT(*) FROM ai_tool_files f WHERE f.tool_id = t.id) AS files
    FROM ai_tools t ${editor ? '' : 'WHERE t.archived = 0'}`)
    .map(t => ({ ...t, archived: !!t.archived, has_copy: !!t.has_copy }))
    .sort((a, b) => a.title.localeCompare(b.title, 'pt-BR'));
  return { items, types: listTypes().map(y => (editor ? y : { id: y.id, name: y.name })), can_edit: editor };
}

export function getTool(ctx, id) {
  const t = load(ctx, id);
  const name = uid => (uid ? one('SELECT name FROM users WHERE id = ?', uid)?.name || null : null);
  return { ...t, type_name: one('SELECT name FROM ai_tool_types WHERE id = ?', t.type_id)?.name || '', archived: !!t.archived, updated_by_name: name(t.updated_by), can_edit: canEditTools(ctx.user),
    files: all('SELECT id, mime, size, original_name, created_at FROM ai_tool_files WHERE tool_id = ? ORDER BY id', t.id) };
}

export function createTool(ctx, body, ip) {
  requireEditor(ctx);
  const v = normalize(body), now = nowIso();
  // Tipo novo e item entram juntos: se um falhar, nenhum fica
  const id = tx(() => Number(run(`INSERT INTO ai_tools (type_id, title, area, ai, summary, url, content, copy_text, created_by, updated_by, created_at, updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`, typeOf(body), v.title, v.area, v.ai, v.summary, v.url, v.content, v.copy_text, ctx.user.id, ctx.user.id, now, now).lastInsertRowid));
  audit(ctx.user.id, 'ai_tool', id, 'create', { title: v.title }, ip);
  return getTool(ctx, id);
}

export function updateTool(ctx, id, body, ip) {
  requireEditor(ctx);
  const t = load(ctx, id), v = normalize(body);
  tx(() => run(`UPDATE ai_tools SET type_id = ?, title = ?, area = ?, ai = ?, summary = ?, url = ?, content = ?, copy_text = ?, updated_by = ?, updated_at = ? WHERE id = ?`,
    typeOf(body), v.title, v.area, v.ai, v.summary, v.url, v.content, v.copy_text, ctx.user.id, nowIso(), t.id));
  audit(ctx.user.id, 'ai_tool', t.id, 'update', { title: v.title }, ip);
  return getTool(ctx, t.id);
}

export function archiveTool(ctx, id, body, ip) {
  requireEditor(ctx);
  const t = load(ctx, id), on = !!body?.archived;
  run('UPDATE ai_tools SET archived = ?, updated_by = ?, updated_at = ? WHERE id = ?', on ? 1 : 0, ctx.user.id, nowIso(), t.id);
  audit(ctx.user.id, 'ai_tool', t.id, on ? 'archive' : 'restore', { title: t.title }, ip);
  return getTool(ctx, t.id);
}

// Excluir de vez: só o que já está arquivado
export function removeTool(ctx, id, ip) {
  requireEditor(ctx);
  const t = load(ctx, id);
  if (!t.archived) throw badRequest('Arquive o item antes de excluir.');
  const files = all('SELECT stored_name FROM ai_tool_files WHERE tool_id = ?', t.id);
  tx(() => {
    run('DELETE FROM ai_tool_files WHERE tool_id = ?', t.id);
    run('DELETE FROM ai_tools WHERE id = ?', t.id);
  });
  for (const f of files) deleteStored(f.stored_name);
  audit(ctx.user.id, 'ai_tool', t.id, 'delete', { title: t.title, files: files.length }, ip);
  return { ok: true };
}

export function addToolFiles(ctx, id, body, ip) {
  requireEditor(ctx);
  const t = load(ctx, id);
  const list = Array.isArray(body?.files) ? body.files : [];
  if (!list.length) throw badRequest('Nenhum arquivo enviado.');
  const have = one('SELECT COUNT(*) AS n FROM ai_tool_files WHERE tool_id = ?', t.id).n;
  if (have + list.length > MAX_FILES) throw badRequest(`Use no máximo ${MAX_FILES} arquivos por item.`);
  const saved = [];
  try {
    for (const f of list) saved.push({ ...saveDocFromDataUrl(f?.data, f?.name), name: cleanFileName(f?.name) });
    tx(() => {
      for (const s of saved) run('INSERT INTO ai_tool_files (tool_id, stored_name, mime, size, original_name, uploaded_by, created_at) VALUES (?,?,?,?,?,?,?)',
        t.id, s.stored_name, s.mime, s.size, s.name, ctx.user.id, nowIso());
      run('UPDATE ai_tools SET updated_by = ?, updated_at = ? WHERE id = ?', ctx.user.id, nowIso(), t.id);
    });
  } catch (e) {
    for (const s of saved) deleteStored(s.stored_name); // um arquivo recusado não deixa os outros soltos no disco
    throw e;
  }
  audit(ctx.user.id, 'ai_tool', t.id, 'files_add', { title: t.title, files: saved.map(s => s.name) }, ip);
  return getTool(ctx, t.id);
}

export function removeToolFile(ctx, id, fileId, ip) {
  requireEditor(ctx);
  const t = load(ctx, id);
  const f = one('SELECT * FROM ai_tool_files WHERE id = ? AND tool_id = ?', fileId, t.id);
  if (!f) throw notFound('Arquivo não encontrado.');
  run('DELETE FROM ai_tool_files WHERE id = ?', f.id);
  deleteStored(f.stored_name);
  audit(ctx.user.id, 'ai_tool', t.id, 'files_remove', { title: t.title, file: f.original_name || f.id }, ip);
  return getTool(ctx, t.id);
}

export function toolFileForUser(ctx, fileId) {
  const f = one('SELECT * FROM ai_tool_files WHERE id = ?', fileId);
  if (!f) throw notFound('Arquivo não encontrado.');
  load(ctx, f.tool_id);
  return f;
}
