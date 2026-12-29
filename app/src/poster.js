// A printed poster of the family (or a PDF, from the same print window): the tree drawn again on
// its own page, without buttons, lotuses or paper texture, sized to the paper picked.

import { S, lookup } from './model.js';
import { api } from './store.js';
import { computeLayout } from './layout.js';
import { drawTree, esc } from './tree.js';

const PAPER = {
  A4: [210, 297], A3: [297, 420], A2: [420, 594], A1: [594, 841], A0: [841, 1189],
  Letter: [215.9, 279.4], Tabloid: [279.4, 431.8],
};
const MARGIN = 10; // mm
const HEAD = 16; // mm for the title
const LAYERS = ['deco', 'ties', 'edges', 'wash', 'photos', 'enso', 'labels', 'seals', 'hits'];

/** The drawing's edges, with room for circles above and names below. */
export function extent(pos) {
  const xs = [...pos.values()].map((p) => p.x);
  const ys = [...pos.values()].map((p) => p.y);
  const x = Math.min(...xs) - 90;
  const y = Math.min(...ys) - 100;
  return { x, y, w: Math.max(...xs) + 90 - x, h: Math.max(...ys) + 110 - y };
}

/** How a drawing of this size sits on the paper: which way round, and how big its names print. */
export function fitPaper(box, paper, nameSize = 14) {
  const [short, long] = PAPER[paper];
  const at = (w, h) => Math.min((w - 2 * MARGIN) / box.w, (h - 2 * MARGIN - HEAD) / box.h);
  const wide = at(long, short) >= at(short, long);
  const [w, h] = wide ? [long, short] : [short, long];
  return { w, h, wide, pt: at(w, h) * nameSize * (72 / 25.4) };
}

const verdict = (pt) =>
  pt >= 7 ? ['Names will be easy to read.', true] : pt >= 4.5 ? ['Names will be small, but readable up close.', true] : ['Names will be too small to read. Pick bigger paper, or one branch.', false];

/**
 * ctx: { dialog, toast, title, easy, selfId, sides, shown: { pos, buds, folded }, selected, branch }
 */
export async function openPoster(ctx) {
  const all = new Set(Object.keys(S.people));
  const cache = new Map();
  const layout = (what) => {
    if (what === 'shown') return ctx.shown.pos;
    if (!cache.has(what)) {
      const who = what === 'branch' ? ctx.branch : all;
      const root = ctx.selfId && who.has(ctx.selfId) ? ctx.selfId : what === 'branch' ? ctx.selected : [...all][0];
      cache.set(what, lookup(() => computeLayout(who, root)));
    }
    return cache.get(what);
  };
  const people = (n) => `${n} ${n === 1 ? 'person' : 'people'}`;
  const sel = ctx.selected && S.people[ctx.selected];
  const { d, closed } = ctx.dialog(`
    <h2>Print or save as PDF</h2>
    <div class="fld"><label for="po-title">Title</label><input id="po-title" name="title" value="${esc(ctx.title)}" autocomplete="off"></div>
    <div class="fld"><label for="po-what">Who to show</label><select id="po-what" name="what">
      <option value="all">Everyone (${people(all.size)})</option>
      ${ctx.shown.pos.size < all.size ? `<option value="shown">As the tree is showing now (${people(ctx.shown.pos.size)})</option>` : ''}
      ${sel && ctx.branch.size > 1 && ctx.branch.size < all.size ? `<option value="branch">${esc(sel.given || 'The selected person')} and descendants (${people(ctx.branch.size)})</option>` : ''}
    </select></div>
    <div class="fld"><label for="po-paper">Paper</label><select id="po-paper" name="paper">${Object.keys(PAPER).map((p) => `<option${p === 'A3' ? ' selected' : ''}>${p}</option>`).join('')}</select></div>
    <p class="hint" id="po-fit" aria-live="polite"></p>
    <p class="fine">In the print window, pick your printer, or <b>Save as PDF</b> to send it or have a shop print it large. Check that the paper size there matches.</p>
    <div class="actions"><button class="btn" value="cancel">Cancel</button><button class="btn primary" value="ok">Print…</button></div>`);
  const form = d.querySelector('form');
  const val = (n) => form.elements[n].value;
  const pick = () => fitPaper(extent(layout(val('what'))), val('paper'), ctx.easy ? 18 : 14);
  const tell = () => {
    const f = pick();
    const [text, ok] = verdict(f.pt);
    const p = d.querySelector('#po-fit');
    p.textContent = `One ${val('paper')} page, ${f.wide ? 'landscape' : 'portrait'}. ${text}`;
    p.classList.toggle('warn', !ok);
  };
  form.addEventListener('change', tell);
  tell();
  if ((await closed) !== 'ok') return;
  const what = val('what');
  draw(document.querySelector('#poster'), { ...ctx, pos: layout(what), title: val('title').trim(), page: pick(), as: what });
  try {
    await document.fonts?.ready;
    await Promise.all([...document.querySelectorAll('#poster image')].map((i) => i.decode?.().catch(() => {})));
    await api.print();
  } catch (e) {
    ctx.toast(`Couldn’t open the print window: ${e?.message || e}`, true);
  }
}

/** Draws the page into `el`, which only shows on paper (styles.css, "poster"). */
export function draw(el, { pos, title, page, as, selfId, sides, easy, shown }) {
  const b = extent(pos);
  const date = new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
  el.innerHTML = `
    <style>@page { size: ${page.w}mm ${page.h}mm; margin: ${MARGIN}mm; }
      #poster { width: ${page.w - 2 * MARGIN}mm; height: ${page.h - 2 * MARGIN - 1}mm; }</style>
    <header><h1>${esc(title)}</h1><span>${esc(date)}</span></header>
    <svg viewBox="${b.x} ${b.y} ${b.w} ${b.h}" preserveAspectRatio="xMidYMid meet"><g>${LAYERS.map((l) => `<g id="l-${l}"${['deco', 'edges', 'enso'].includes(l) ? ' fill="none"' : ''}></g>`).join('')}</g></svg>`;
  const world = el.querySelector('svg > g');
  lookup(() =>
    drawTree(world, { pos, selfId, selectedId: null, sides, easy, path: [], buds: as === 'shown' ? shown.buds : null, folded: as === 'shown' ? shown.folded : null }),
  );
  world.querySelectorAll('.add-family, #l-hits, #l-deco').forEach((x) => x.remove());
  // the tree on screen has clip paths with the same names: these need their own
  const photos = world.querySelector('#l-photos');
  photos.innerHTML = photos.innerHTML.replace(/(id="|url\((?:#|&quot;#|"#))clip/g, '$1print-clip');
  world.querySelectorAll('[id^="l-"]').forEach((g) => g.removeAttribute('id'));
}
