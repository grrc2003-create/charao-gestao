// Valores ocultos em Vendas, Contratos e Folha (Administrativa): a tela abre com "R$ ••••" e o olho mostra ou esconde.
// Só muda o que aparece na tela: os dados, os cálculos, as cópias (PIX, lista de pagamentos) e os documentos continuam iguais.
import { icon } from './core.js';

const MASK = 'R$ ••••';
const VALUE = /[-−+]?\s?R\$[\s ]?[-−+]?\d[\d.]*(?:,\d+)?(?:[\s ](?:mil|mi|bi)\b)?/g;
const ATTRS = ['title', 'aria-label', 'data-tip', 'data-calc'];
const SKIP = 'script, style, textarea, option:not([value])';

let section = null; // seção aberta com valores (ou null)
let shown = false;
const texts = new WeakMap(); // texto → [original, oculto]
const attrs = new WeakMap(); // elemento → { atributo: [original, oculto] }

const sectionOf = path => (/^\/vendas(\/|$)/.test(path) ? 'vendas' : /^\/(contratos|medicoes)(\/|$)/.test(path) ? 'contratos' : /^\/folha(\/|$)/.test(path) ? 'folha' : null);
const masked = s => (s.includes('R$') ? s.replace(VALUE, m => (/^\s/.test(m) ? ' ' : '') + MASK) : s);
const hidden = () => section && !shown;

function hideText(n) {
  const v = n.nodeValue;
  if (!v.includes('R$') || n.parentElement?.closest(SKIP)) return;
  const m = masked(v);
  if (m !== v) { texts.set(n, [v, m]); n.nodeValue = m; }
}
function hideAttrs(el) {
  for (const a of ATTRS) {
    const v = el.getAttribute(a);
    if (!v?.includes('R$')) continue;
    const m = masked(v);
    if (m === v) continue;
    if (!attrs.has(el)) attrs.set(el, {});
    attrs.get(el)[a] = [v, m];
    el.setAttribute(a, m);
  }
}
// Campos de valor: o conteúdo fica em bolinhas até a pessoa digitar nele ou clicar no olho (o valor do campo não muda)
const isMoneyInput = el => !el.matches('[name=discount_pct], [data-f=quantity], .m-qty')
  && (el.matches('input.ct-num, input[data-f=unit_price], input[name=paid_amount], input[type=number][step="0.01"]'));
const markInput = el => { if (!el.dataset.valSeen && isMoneyInput(el)) el.classList.add('val-in'); };

function each(root, onText, onEl) {
  if (root.nodeType === 3) return onText(root);
  if (root.nodeType !== 1) return;
  onEl(root);
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let n = w.nextNode(); n; n = w.nextNode()) (n.nodeType === 3 ? onText : onEl)(n);
}
const hide = root => each(root, hideText, el => { hideAttrs(el); if (el.tagName === 'INPUT') markInput(el); });
const reveal = root => each(root, n => {
  const t = texts.get(n);
  if (t && n.nodeValue === t[1]) n.nodeValue = t[0];
  texts.delete(n);
}, el => {
  const t = attrs.get(el);
  if (t) for (const a in t) if (el.getAttribute(a) === t[a][1]) el.setAttribute(a, t[a][0]);
  attrs.delete(el);
});

// Texto verdadeiro de um elemento, mesmo com os valores ocultos (para editar o que está na tela)
export function realText(el) {
  let s = '';
  each(el, n => { const t = texts.get(n); s += t && n.nodeValue === t[1] ? t[0] : n.nodeValue; }, () => {});
  return s;
}

// ---------- Botão do olho (topo da tela e das janelas que mostram valores) ----------
function paint(b) {
  const label = shown ? 'Ocultar valores' : 'Mostrar valores';
  b.innerHTML = `${icon(shown ? 'eyeOff' : 'eye')}<span>${label}</span>`;
  b.setAttribute('aria-pressed', String(shown));
  b.title = label;
}
function eyeButton(cls) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = `${cls} val-eye no-print`;
  b.addEventListener('click', e => { e.preventDefault(); toggle(); });
  paint(b);
  return b;
}
function addEyes() {
  const head = document.querySelector('#view .page-head');
  if (head && !head.querySelector('.val-eye')) {
    let box = head.querySelector('.page-actions');
    if (!box) { box = document.createElement('div'); box.className = 'page-actions'; head.appendChild(box); }
    box.prepend(eyeButton('btn btn-ghost'));
  }
  document.querySelectorAll('.sheet-backdrop .sheet').forEach(s => {
    const h = s.querySelector('.sheet-head');
    if (h && !h.querySelector('.val-eye') && (s.querySelector('.val-in') || s.textContent.includes('R$'))) h.querySelector('[data-close]')?.before(eyeButton('btn btn-ghost btn-sm'));
  });
}
function apply() {
  document.body.classList.toggle('values-hidden', !!hidden());
  (hidden() ? hide : reveal)(document.body);
}
function toggle() {
  shown = !shown;
  apply();
  document.querySelectorAll('.val-eye').forEach(paint);
}

// Conteúdo novo (tela carregada, filtro, gráfico, janela aberta): oculta antes de aparecer
new MutationObserver(list => {
  if (!section) return;
  if (hidden()) {
    for (const m of list) {
      if (m.type === 'characterData') hideText(m.target);
      else if (m.type === 'attributes') hideAttrs(m.target);
      else m.addedNodes.forEach(hide);
    }
  }
  if (list.some(m => m.addedNodes.length)) addEyes();
}).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });

// Digitou no campo: passa a mostrar o que está sendo digitado
document.addEventListener('input', e => {
  if (e.target.classList?.contains('val-in')) { e.target.classList.remove('val-in'); e.target.dataset.valSeen = '1'; }
}, true);

// A cada troca de tela. Ao entrar em uma das seções, os valores começam ocultos; dentro dela, a escolha vale até sair.
// Documentos para impressão não são seção: mostram os valores e mantêm a escolha ao voltar.
let last = null;
export function valuesRoute(path, print = false) {
  const next = print ? null : sectionOf(path);
  if (!print && next !== last) { shown = false; last = next; }
  section = next;
  apply(); // inclui o que fica entre as telas, como o balão do Charão
}
