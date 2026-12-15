// Ferramentas de Gestão (Gestão da Empresa): ferramentas de IA, skills e orientações de uso das IAs da empresa.
// Leitura: seção "ferramentas". Cadastro: administrador, gestor e coordenador.
import { html, raw, api, icon, fmtDate, fmtDateTime } from '../core.js';
import { toast, sheet, confirmSheet, readAttachments, batchBySize, isPdfFile, lightbox } from '../ui.js';
import { pageHead } from './shared.js';
import { richText } from './processes.js';

const AREAS = ['Geral', 'Orçamentos', 'Obras', 'Engenharia', 'Suprimentos', 'Financeiro', 'Administrativo', 'Comercial'];
const AIS = ['Claude', 'ChatGPT', 'Gemini', 'Copilot', 'Qualquer IA'];
const MAX = 8 * 1024 * 1024;
const norm = v => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const isImg = f => String(f.mime).startsWith('image/');
const sizeFmt = n => (n >= 1048576 ? `${(n / 1048576).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const uniq = list => [...new Set(list.filter(Boolean))];

// Endereços escritos no texto viram links (o texto já vem com os caracteres especiais tratados)
const linked = s => raw(String(richText(s)).replace(/https?:\/\/[^\s<"]+[^\s<".,;:!?)]/g, u => `<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`));

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch {
    const ta = document.createElement('textarea');
    ta.value = text; ta.style.cssText = 'position:fixed;opacity:0';
    document.body.appendChild(ta); ta.select();
    const ok = document.execCommand('copy'); ta.remove();
    return ok;
  }
}

// Imagens e PDF seguem a leitura de sempre; skills, textos e Office vão como estão
async function readDocs(files) {
  const list = [...files], isPhoto = f => /^image\//.test(f.type);
  for (const f of list) {
    if (!isPhoto(f) && !isPdfFile(f) && !/\.(skill|zip|md|txt|docx|xlsx|pptx)$/i.test(f.name)) throw new Error(`Arquivo não aceito: ${f.name}`);
    if (!isPhoto(f) && f.size > MAX) throw new Error(`O arquivo "${f.name}" passa de 8 MB.`);
  }
  const out = [];
  for (const f of list) {
    if (isPhoto(f) || isPdfFile(f)) { out.push(...await readAttachments([f])); continue; }
    out.push({ name: f.name, data: await new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result));
      r.onerror = () => reject(new Error(`Não foi possível ler ${f.name}`));
      r.readAsDataURL(f);
    }) });
  }
  return out;
}
async function sendFiles(id, files) {
  for (const batch of batchBySize(await readDocs(files))) await api(`/ai-tools/${id}/files`, { method: 'POST', body: { files: batch } });
}
const FILE_HINT = 'Skill (.skill ou .zip), texto (.md, .txt), Word, Excel, PowerPoint, PDF ou imagem, até 8 MB cada.';

// Cadastro e edição
function toolSheet(t, { types = [], type = null, areas = [], ais = [] } = {}) {
  let savedId = t?.id || null; // se o envio de um arquivo falhar, salvar de novo não duplica o item
  const v = t || { type_id: type || types[0]?.id };
  const done = sheet({
    title: t ? 'Editar' : 'Novo item', wide: true, submitLabel: t ? 'Salvar' : 'Cadastrar',
    body: html`<div class="field"><label class="req" for="at-y">Tipo</label><select id="at-y" name="type_id">${types.map(y => html`<option value="${y.id}" ${v.type_id === y.id ? 'selected' : ''}>${y.name}</option>`)}<option value="novo">+ Cadastrar novo tipo</option></select></div>
      <div class="field" data-newtype hidden><label class="req" for="at-n">Nome do novo tipo</label><input type="text" id="at-n" name="new_type" maxlength="40" autocomplete="off"></div>
      <div class="field"><label class="req" for="at-t">Nome</label><input type="text" id="at-t" name="title" maxlength="120" required value="${v.title || ''}"></div>
      <div class="field"><label for="at-s">Para que serve</label><textarea id="at-s" name="summary" rows="2" maxlength="400">${v.summary || ''}</textarea></div>
      <div class="form-row">
        <div class="field"><label for="at-a">Área</label><input type="text" id="at-a" name="area" list="at-areas" maxlength="60" value="${v.area || ''}" autocomplete="off"><datalist id="at-areas">${uniq([...AREAS, ...areas]).map(x => html`<option value="${x}">`)}</datalist></div>
        <div class="field"><label for="at-i">IA em que usar</label><input type="text" id="at-i" name="ai" list="at-ais" maxlength="80" value="${v.ai || ''}" autocomplete="off"><datalist id="at-ais">${uniq([...AIS, ...ais]).map(x => html`<option value="${x}">`)}</datalist></div>
      </div>
      <div class="field"><label for="at-u">Link</label><input type="text" inputmode="url" autocapitalize="off" id="at-u" name="url" maxlength="600" value="${v.url || ''}" placeholder="https://"></div>
      <div class="field"><label for="at-c">Como usar</label><textarea id="at-c" name="content" rows="6" maxlength="20000">${v.content || ''}</textarea><span class="hint">Comece a linha com "- " para fazer uma lista e use **texto** para negrito.</span></div>
      <div class="field"><label for="at-p">Texto para copiar</label><textarea id="at-p" name="copy_text" class="at-mono" rows="5" maxlength="60000">${v.copy_text || ''}</textarea><span class="hint">Pedido pronto ou instruções da skill. Quem consulta copia com um toque e cola na IA.</span></div>
      ${t ? '' : html`<div class="field"><label for="at-f">Arquivos</label><input type="file" id="at-f" multiple><span class="hint">${FILE_HINT}</span></div>`}
      <div class="notice">${icon('shield')}<span>Não coloque senhas nem chaves de acesso: todos que têm esta seção veem o conteúdo.</span></div>`,
    async onSubmit(d, form) {
      const files = form.querySelector('#at-f')?.files || [];
      const body = Object.fromEntries(['title', 'summary', 'area', 'ai', 'url', 'content', 'copy_text'].map(k => [k, d[k] || '']));
      if (d.type_id === 'novo') {
        if (!d.new_type.trim()) throw new Error('Informe o nome do novo tipo.');
        body.new_type = d.new_type;
      } else body.type_id = Number(d.type_id);
      const r = await api(savedId ? `/ai-tools/${savedId}` : '/ai-tools', { method: savedId ? 'PUT' : 'POST', body });
      savedId = r.id;
      if (files.length) await sendFiles(savedId, files);
      return r;
    },
  });
  const sel = document.getElementById('at-y'), box = document.querySelector('[data-newtype]');
  const toggle = () => { box.hidden = sel.value !== 'novo'; };
  sel.addEventListener('change', () => { toggle(); if (!box.hidden) box.querySelector('input').focus(); });
  toggle();
  return done;
}

// Cadastro dos tipos: renomear, incluir e excluir (só os que não têm itens)
function typesSheet(types) {
  const removed = [];
  const row = y => html`<div class="at-type" data-type="${y?.id || ''}"><input type="text" maxlength="40" value="${y?.name || ''}" aria-label="Nome do tipo" autocomplete="off">
    ${y?.used ? html`<small>${y.used} ${y.used === 1 ? 'item' : 'itens'}</small>` : html`<button type="button" class="icon-btn" data-rmtype aria-label="Excluir tipo">✕</button>`}</div>`;
  const done = sheet({
    title: 'Tipos',
    body: html`<div data-types>${types.map(row)}</div>
      <button type="button" class="btn btn-ghost btn-sm" data-addtype>${icon('plus')}Adicionar tipo</button>
      <p class="at-hint">Um tipo com itens só pode ser excluído depois que eles mudarem de tipo.</p>`,
    onSubmit: (_, form) => {
      const rows = [...form.querySelectorAll('[data-type]')].map(r => ({ id: Number(r.dataset.type) || null, name: r.querySelector('input').value.trim() }));
      return api('/ai-tool-types', { method: 'PUT', body: { items: rows.filter(r => r.id), add: rows.filter(r => !r.id && r.name).map(r => r.name), remove: removed } });
    },
  });
  const box = document.querySelector('[data-types]');
  document.querySelector('[data-addtype]').addEventListener('click', () => {
    box.insertAdjacentHTML('beforeend', row(null).toString());
    box.lastElementChild.querySelector('input').focus();
  });
  box.addEventListener('click', e => {
    const r = e.target.closest('[data-rmtype]')?.closest('[data-type]');
    if (!r) return;
    if (r.dataset.type) removed.push(Number(r.dataset.type));
    r.remove();
  });
  return done;
}

// ---------- Lista ----------
export async function list({ query, setQuery, navigate, render }) {
  const { items, types, can_edit } = await api('/ai-tools');
  const live = items.filter(i => !i.archived), arch = items.filter(i => i.archived);
  const areas = uniq(live.map(i => i.area)).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  const shownTypes = types.filter(y => live.some(i => i.type_id === y.id));
  const typeName = id => types.find(y => y.id === id)?.name || '';
  let type = shownTypes.some(y => String(y.id) === query.get('tipo')) ? query.get('tipo') : '';
  const area0 = areas.includes(query.get('area')) ? query.get('area') : '';
  const card = i => html`<a class="pr-card at-card ${i.archived ? 'is-off' : ''}" href="#/ferramentas/${i.id}" data-area="${i.area || ''}" data-text="${norm([i.title, i.summary, i.area, i.ai, typeName(i.type_id)].join(' '))}">
      ${i.area || i.ai ? html`<div class="pr-card-top"><span class="at-area">${i.area || ''}</span>${i.ai ? html`<span class="chip-s">${i.ai}</span>` : ''}</div>` : ''}
      <h3>${i.title}</h3>${i.summary ? html`<p>${i.summary}</p>` : ''}
      <div class="pr-card-foot">${i.has_copy ? html`<span>Texto para copiar</span>` : ''}${i.files ? html`<span>${i.files} ${i.files === 1 ? 'arquivo' : 'arquivos'}</span>` : ''}${i.url ? html`<span>Link</span>` : ''}<span>Atualizado em ${fmtDate(i.updated_at.slice(0, 10))}</span></div></a>`;
  const add = () => toolSheet(null, { types, type: Number(type) || null, areas, ais: items.map(i => i.ai) }).then(r => { if (r) { toast('Cadastrado.'); navigate(`/ferramentas/${r.id}`); } });
  return {
    title: 'Ferramentas de Gestão',
    html: html`${pageHead({ eyebrow: 'Gestão da Empresa', title: 'Ferramentas de Gestão', sub: 'Ferramentas de IA, skills e orientações para usar as IAs da empresa.',
        actions: can_edit ? html`<button type="button" class="btn btn-ghost" data-typesbtn>${icon('settings')}Tipos</button><button type="button" class="btn btn-primary" data-new>${icon('plus')}Novo item</button>` : '' })}
      ${live.length ? html`<div class="rg-filters section">
        <div class="chips pr-chips" role="group" aria-label="Filtrar por tipo"><button type="button" class="chip" data-kind="" aria-pressed="${!type}">Todos<span class="n">${live.length}</span></button>
          ${shownTypes.map(y => html`<button type="button" class="chip" data-kind="${y.id}" aria-pressed="${type === String(y.id)}">${y.name}<span class="n">${live.filter(i => i.type_id === y.id).length}</span></button>`)}</div>
        <div class="rg-filter-row"><select id="at-area" aria-label="Área"><option value="">Todas as áreas</option>${areas.map(a => html`<option value="${a}" ${a === area0 ? 'selected' : ''}>${a}</option>`)}</select>
          <input type="search" id="at-q" placeholder="Buscar por nome, área ou IA" aria-label="Buscar"></div></div>
        ${shownTypes.map(y => html`<section class="section" data-group="${y.id}"><h2 class="pr-area-h">${y.name}<span class="n"></span></h2><div class="pr-grid">${live.filter(i => i.type_id === y.id).map(card)}</div></section>`)}
        <p class="muted at-none" hidden>Nenhum item com esses filtros.</p>`
      : html`<div class="empty-state"><h2>Nada cadastrado ainda</h2><p>${can_edit ? 'Cadastre as IAs que a empresa usa, as skills e as orientações para a equipe.' : 'As ferramentas, skills e orientações da empresa aparecerão aqui.'}</p></div>`}
      ${arch.length ? html`<details class="at-arch section"><summary>Arquivados (${arch.length})</summary><div class="pr-grid">${arch.map(card)}</div></details>` : ''}`,
    mount(root) {
      root.querySelector('[data-new]')?.addEventListener('click', add);
      root.querySelector('[data-typesbtn]')?.addEventListener('click', async () => { if (await typesSheet(types)) { toast('Tipos salvos.'); render(); } });
      if (!live.length) return;
      const sel = root.querySelector('#at-area'), q = root.querySelector('#at-q');
      const apply = () => {
        const words = norm(q.value).split(/\s+/).filter(Boolean);
        let shown = 0;
        root.querySelectorAll('[data-group]').forEach(g => {
          let n = 0;
          g.querySelectorAll('.at-card').forEach(c => {
            const on = (!type || g.dataset.group === type) && (!sel.value || c.dataset.area === sel.value) && words.every(w => c.dataset.text.includes(w));
            c.hidden = !on; if (on) n++;
          });
          g.hidden = !n; g.querySelector('.n').textContent = n; shown += n;
        });
        root.querySelector('.at-none').hidden = shown > 0;
      };
      const keep = () => { setQuery({ tipo: type, area: sel.value }); apply(); };
      root.querySelectorAll('[data-kind]').forEach(b => b.addEventListener('click', () => {
        type = b.dataset.kind;
        root.querySelectorAll('[data-kind]').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
        keep();
      }));
      sel.addEventListener('change', keep);
      q.addEventListener('input', apply);
      apply();
    },
  };
}

// ---------- Ficha ----------
export async function view({ params, navigate, render }) {
  const t = await api(`/ai-tools/${params.id}`);
  const imgs = t.files.filter(isImg), docs = t.files.filter(f => !isImg(f)), can = t.can_edit;
  const src = f => `/api/ai-tool-files/${f.id}`;
  const act = async (fn, msg) => { try { await fn(); toast(msg); return true; } catch (e) { toast(e.message, 'error'); return false; } };
  return {
    title: t.title,
    html: html`${pageHead({ back: { href: '#/ferramentas', label: 'Ferramentas de Gestão' }, eyebrow: t.type_name, title: t.title, sub: t.summary || '',
        actions: html`${t.url ? html`<a class="btn btn-primary" href="${t.url}" target="_blank" rel="noopener noreferrer">${icon('share')}Abrir link</a>` : ''}
          ${can ? html`<button type="button" class="btn btn-ghost" data-edit>${icon('edit')}Editar</button>` : ''}` })}
      ${t.archived ? html`<div class="notice notice-warn section">${icon('info')}<span>Arquivado: aparece só para quem cadastra.</span></div>` : ''}
      <div class="at-meta section">${t.area ? html`<span>Área: <b>${t.area}</b></span>` : ''}${t.ai ? html`<span>Usar em: <b>${t.ai}</b></span>` : ''}<span>Atualizado em ${fmtDateTime(t.updated_at)}${t.updated_by_name ? ` por ${t.updated_by_name}` : ''}</span></div>
      ${t.content ? html`<section class="card section"><div class="card-head"><h2>Como usar</h2></div><div class="card-body"><div class="pr-rich at-rich">${linked(t.content)}</div></div></section>` : ''}
      ${t.copy_text ? html`<section class="card section"><div class="card-head"><h2>Texto para copiar</h2><button type="button" class="btn btn-ghost btn-sm at-cp" data-copy>${icon('file')}Copiar</button></div><div class="card-body"><pre class="at-copy" tabindex="0">${t.copy_text}</pre></div></section>` : ''}
      ${t.files.length || can ? html`<section class="card section"><div class="card-head"><h2>Arquivos</h2>${t.files.length ? html`<span class="sub">${t.files.length}</span>` : ''}</div><div class="card-body">
        ${docs.length ? html`<ul class="at-files">${docs.map(f => html`<li><a href="${src(f)}" ${f.mime === 'application/pdf' ? raw('target="_blank" rel="noopener"') : raw('download')}>${icon('file')}<span>${f.original_name || 'arquivo'}</span><small>${sizeFmt(f.size)}</small></a>${can ? html`<button type="button" class="icon-btn" data-rmf="${f.id}" aria-label="Remover ${f.original_name || 'arquivo'}">✕</button>` : ''}</li>`)}</ul>` : ''}
        ${imgs.length ? html`<div class="thumbs at-thumbs">${imgs.map(f => html`<figure class="thumb"><button type="button" class="thumb-btn" data-src="${src(f)}" data-cap="${f.original_name || ''}"><img src="${src(f)}" alt="${f.original_name || 'Imagem'}" loading="lazy"></button>${can ? html`<button type="button" class="rm" data-rmf="${f.id}" aria-label="Remover imagem">✕</button>` : ''}</figure>`)}</div>` : ''}
        ${can ? html`<label class="btn btn-ghost btn-sm">${icon('plus')}Anexar arquivos<input type="file" hidden multiple data-attach></label><p class="at-hint">${FILE_HINT}</p>` : ''}</div></section>` : ''}
      ${can ? html`<div class="pr-admin-acts at-foot">${t.archived ? html`<button type="button" class="btn btn-ghost btn-sm" data-arch="0">${icon('check')}Restaurar</button><button type="button" class="btn btn-ghost btn-sm pr-danger" data-del>${icon('trash')}Excluir</button>`
        : html`<button type="button" class="btn btn-ghost btn-sm" data-arch="1">${icon('history')}Arquivar</button>`}</div>` : ''}`,
    mount(root) {
      root.querySelector('[data-edit]')?.addEventListener('click', async () => { const { types } = await api('/ai-tools');
        if (await toolSheet(t, { types })) { toast('Alterações salvas.'); render(); } });
      root.querySelector('[data-copy]')?.addEventListener('click', async () => {
        const ok = await copyText(t.copy_text);
        toast(ok ? 'Texto copiado. Agora cole na IA.' : 'Não foi possível copiar. Selecione o texto e copie.', ok ? 'ok' : 'error');
      });
      root.querySelectorAll('.thumb-btn').forEach(b => b.addEventListener('click', () => lightbox(b.dataset.src, b.dataset.cap)));
      root.querySelector('[data-attach]')?.addEventListener('change', async e => {
        if (!e.target.files.length) return;
        toast('Enviando arquivos…', 'warn');
        await act(() => sendFiles(t.id, e.target.files), 'Arquivos incluídos.');
        render();
      });
      root.querySelectorAll('[data-rmf]').forEach(b => b.addEventListener('click', async () => {
        if (!(await confirmSheet('Remover arquivo', 'O arquivo será apagado e não poderá ser recuperado.', 'Remover', true))) return;
        if (await act(() => api(`/ai-tools/${t.id}/files/${b.dataset.rmf}`, { method: 'DELETE' }), 'Arquivo removido.')) render();
      }));
      root.querySelector('[data-arch]')?.addEventListener('click', async e => {
        const on = e.currentTarget.dataset.arch === '1';
        if (on && !(await confirmSheet('Arquivar', 'O item deixa de aparecer para a equipe. Você pode restaurar depois.', 'Arquivar'))) return;
        if (await act(() => api(`/ai-tools/${t.id}/archive`, { method: 'POST', body: { archived: on } }), on ? 'Arquivado.' : 'Restaurado.')) render();
      });
      root.querySelector('[data-del]')?.addEventListener('click', async () => {
        if (!(await confirmSheet('Excluir', `"${t.title}" e os arquivos serão apagados e não poderão ser recuperados.`, 'Excluir', true))) return;
        if (await act(() => api(`/ai-tools/${t.id}`, { method: 'DELETE' }), 'Excluído.')) navigate('/ferramentas');
      });
    },
  };
}
