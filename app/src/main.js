import {
  S, L, tree, P, openTree, closeTree, loadLocal, setSetting, selfId, setSelf, onStatus, mutate,
  undo, redo, canUndo, canRedo, flush, fullName, yearsLabel, computeSides, auntsUnclesOf, ancestorsOf, descendantsOf,
  partnersOf, newPerson, setAppVersion, parentsOf, childrenOf, siblingsOf, coChildren, shortName,
  loneParentFixes, applyParentFixes, familySide, fatherMother,
} from './model.js';
import { planMerge, applyMerge, show as showValue } from './merge.js';
import { api, isDesktop } from './store.js';
import { computeLayout } from './layout.js';
import { drawTree, makeViewport, esc, REL } from './tree.js';
import { renderPanel } from './panel.js';
import { relate } from './kinship.js';
import { openAdd } from './add.js';
import { loadSample } from './sample.js';
import { dateInputs, readDate, daysUntil, ageOn, dayMonth, isApprox } from './dates.js';
import { personStatus, starBirthday, starNames } from './panel.js';
import { NAKSHATRAS } from './astro.js';
import { openTamilKeyboard, closeTamilKeyboard, tamilKeyboardTarget } from './tamilkb.js';
import { formatBytes, totalMediaBytes, mediaUrl } from './media.js';

const $ = (s) => document.querySelector(s);
// from: who everyone is compared with (null = you). side: '' | 'dad' | 'mum', a filter on one person's family.
// sideOf: whose family the side filter shows. It is fixed when the filter is turned on and stays put while
// others are picked or added; only a tap on empty space (or "Both sides") lets it go.
const ui = { selected: null, view: 'everyone', pos: new Map(), from: null, side: '', sideOf: null };
/** Who relationships are worked out from: the person picked in "related to", else you. */
const fromId = () => (ui.from && P(ui.from) ? ui.from : selfId());
const T = window.__TAURI__;
const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

const svg = $('#tree');
const world = $('#world');
const viewport = makeViewport(svg, world, {
  onTap: (id) => select(id),
  onDoubleTap: (id) => select(id, true),
  onAddParents: (id) => addRelative('parent', id),
  onEmptyTap: () => clearSide(),
});

/* ---------------- small helpers ---------------- */

let toastTimer = null;
function toast(msg, isError = false, action = null) {
  const t = $('#toast');
  t.textContent = msg;
  if (action) {
    const b = document.createElement('button');
    b.className = 'toast-btn';
    b.textContent = action.label;
    b.onclick = () => {
      t.hidden = true;
      action.run();
    };
    t.append(b);
  }
  t.classList.toggle('is-error', isError);
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), action ? 15000 : isError ? 7000 : 3500);
}

/** Runs an async action, turning any failure into a readable message. */
async function safely(fn) {
  try {
    return await fn();
  } catch (e) {
    console.error(e);
    toast(String(e?.message || e || 'Something went wrong.'), true);
  }
}

function confirmBox(message, okLabel = 'OK', danger = true) {
  const d = $('#confirm-dialog');
  $('#confirm-text').textContent = message;
  const ok = $('#confirm-ok');
  ok.textContent = okLabel;
  ok.classList.toggle('danger-fill', danger);
  d.returnValue = '';
  d.showModal();
  return new Promise((res) => d.addEventListener('close', () => res(d.returnValue === 'ok'), { once: true }));
}

function promptBox(title, label, value = '', okLabel = 'OK') {
  const d = $('#prompt-dialog');
  $('#prompt-title').textContent = title;
  $('#prompt-label').textContent = label;
  $('#prompt-ok').textContent = okLabel;
  const inp = $('#prompt-input');
  inp.value = value;
  d.returnValue = '';
  d.showModal();
  inp.select();
  return new Promise((res) =>
    d.addEventListener('close', () => res(d.returnValue === 'ok' && inp.value.trim() ? inp.value.trim() : null), { once: true }),
  );
}

const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;

function ago(ms) {
  if (!ms) return 'never changed';
  const s = (Date.now() - ms) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return plural(Math.round(s / 3600), 'hour') + ' ago';
  if (s < 86400 * 7) return plural(Math.round(s / 86400), 'day') + ' ago';
  return new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}
const when = (ms) =>
  new Date(ms).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

/* ---------------- rendering ---------------- */

function visibleSet() {
  let out = new Set(Object.keys(S.people));
  const sel = ui.selected;
  if (sel && P(sel) && ui.view !== 'everyone') {
    const base = ui.view === 'ancestors' ? ancestorsOf(sel) : descendantsOf([sel]);
    out = new Set(base);
    for (const id of base) for (const p of partnersOf(id)) if (ui.view === 'descendants' || base.has(p.id)) out.add(p.id);
  }
  const b = sideBase();
  if (ui.side && b) {
    const { people } = familySide(b, ui.side);
    out = new Set([...out].filter((id) => people.has(id)));
  }
  return out;
}

/**
 * Whose Dad's/Mum's side the filter shows: the person it was turned on for while it is on,
 * otherwise whoever is selected (you, if no one is).
 */
const sideBase = () =>
  ui.side && P(ui.sideOf) ? ui.sideOf : ui.selected && P(ui.selected) ? ui.selected : selfId();

/** Turns the side filter off (a tap on empty space), framing the whole tree again. */
function clearSide() {
  if (!ui.side) return;
  ui.side = '';
  ui.sideOf = null;
  renderAll();
  viewport.fit(ui.pos);
}

/**
 * The layout only depends on who is shown, how they are linked, and age order, so it is kept
 * while names or notes change: typing in a name redraws at once without re-arranging the tree.
 */
let layoutMemo = { key: '', pos: null };
let quickFrame = 0;
function layoutKey(vis, root) {
  const parts = [root];
  for (const id of vis) {
    const p = P(id);
    parts.push(id, p.born || '', p.birthOrder || '');
  }
  for (const u of Object.values(S.unions)) parts.push(u.id, u.partners.join('+'));
  for (const l of Object.values(S.links)) parts.push(l.child, l.union, l.type);
  return parts.join('|');
}
function renderTree() {
  const self = selfId();
  const vis = visibleSet();
  const root = self && vis.has(self) ? self : ui.selected;
  const key = layoutKey(vis, root);
  if (key !== layoutMemo.key || !layoutMemo.pos) layoutMemo = { key, pos: computeLayout(vis, root) };
  ui.pos = layoutMemo.pos;
  const sides = computeSides(self);
  const from = fromId();
  const rel = from && ui.selected ? relate(from, ui.selected, from === self) : null;
  const close = closeFamily(ui.selected);
  drawTree(world, { pos: ui.pos, selfId: self, selectedId: ui.selected, fromId: from !== self ? from : null, path: rel?.path || [], sides, rel: close });
  renderRelKey(close, (rel?.path || []).length > 1);
  return sides;
}

/** The selected person's parents, brothers and sisters, children and partners. */
function closeFamily(id) {
  const none = { parents: new Set(), siblings: new Set(), children: new Set(), partners: new Set(), aunts: new Set() };
  if (!id || !P(id)) return none;
  return {
    parents: new Set(parentsOf(id).filter((x) => x.type !== 'step').map((x) => x.id)),
    siblings: new Set([...siblingsOf(id).keys(), ...coChildren(id)]),
    children: new Set(childrenOf(id).map((x) => x.id)),
    partners: new Set(partnersOf(id).map((x) => x.id)),
    aunts: auntsUnclesOf(id),
  };
}

/** The little colour key over the tree: what the highlighted colours mean for whoever is selected. */
function renderRelKey(close, hasPath) {
  const el = $('#rel-key');
  const p = P(ui.selected);
  const n = (set) => [...set].filter((x) => ui.pos.has(x)).length;
  const bits = [
    [REL.parents, n(close.parents), 'parent', 'parents'],
    [REL.siblings, n(close.siblings), 'brother or sister', 'brothers & sisters'],
    [REL.children, n(close.children), 'child', 'children'],
    [REL.aunts, n(close.aunts), 'aunt or uncle', 'aunts & uncles'],
  ].filter((b) => b[1]);
  if (!p || (!bits.length && !hasPath)) {
    el.hidden = true;
    return;
  }
  el.hidden = false;
  el.innerHTML =
    `<b>${esc(shortName(p))}</b>` +
    bits.map(([c, k, one, many]) => `<span><i style="background:${c}"></i>${k} ${k === 1 ? one : many}</span>`).join('') +
    (hasPath
      ? `<span><i class="line" style="background:${REL.path}"></i>${fromId() === selfId() ? 'how you’re related' : `how they’re related to ${esc(shortName(P(fromId())))}`}</span>`
      : '');
}

let panelFor = null;
function renderPanelNow(sides = computeSides(selfId())) {
  const kbFor = tamilKeyboardTarget()?.id;
  const samePerson = panelFor === ui.selected;
  panelFor = ui.selected;
  renderPanel($('#panel'), ui.selected, {
    selfId: selfId(),
    fromId: fromId(),
    showTamil: L.showTamil !== false,
    sides,
    onChange: (structural) => {
      if (structural) {
        cancelAnimationFrame(quickFrame);
        quickFrame = 0;
        renderPanelNow(renderTree());
        renderFinder();
        return;
      }
      // typing: one redraw per frame, however fast the keys come
      if (!quickFrame)
        quickFrame = requestAnimationFrame(() => {
          quickFrame = 0;
          renderTree();
          renderFinder();
        });
    },
    onSelect: (id, center) => select(id, center),
    onAdd: addRelative,
    onRemoved: () => {
      ui.selected = selfId();
      renderAll();
    },
    onWhoAmI: () => openWhoAmI(),
    confirm: confirmBox,
    toast,
  });
  // the Tamil keyboard stays with its box while the same person is shown, else it closes
  if (kbFor) {
    const box = samePerson && document.getElementById(kbFor);
    box ? openTamilKeyboard(box) : closeTamilKeyboard();
  }
}

function renderFinder() {
  const inp = $('#finder');
  const sp = P(ui.selected);
  if (document.activeElement !== inp) {
    // given + family name (middle names make it too long to see the family name); full name on hover
    inp.value = sp ? [sp.given, sp.family].filter(Boolean).join(' ') || fullName(sp) : '';
    inp.title = sp ? `${fullName(sp)} — find someone (Ctrl+F)` : 'Find someone (Ctrl+F)';
    // a long name gets a slightly smaller font rather than being cut off
    inp.style.fontSize = '';
    const over = () => inp.scrollWidth > inp.clientWidth + 1;
    if (over()) inp.style.fontSize = '12.5px';
    // still too long (narrow window): keep the family name, shorten the given name to its initial
    if (over() && sp.given && sp.family) inp.value = `${sp.given[0]}. ${sp.family}`;
  }
  const compare = !!fromId();
  $('#finder-prefix').textContent = compare ? 'How is' : 'Find';
  $('#finder-suffix').hidden = $('#from-wrap').hidden = $('#finder-q').hidden = !compare;
  const other = ui.from && P(ui.from) && ui.from !== selfId();
  const fi = $('#from-input');
  if (document.activeElement !== fi) fi.value = other ? shortName(P(ui.from)) : '';
  fi.title = other ? `Compared with ${fullName(P(ui.from))} (✕ goes back to you)` : 'Compare with someone else (you by default)';
  fi.classList.toggle('is-other', !!other);
  $('#from-reset').hidden = !other;
  // the side filter follows whoever is selected
  const base = sideBase();
  const mine = base === selfId();
  const whose = base && !mine ? `${shortName(P(base))}’s ` : '';
  const { father, mother } = base ? fatherMother(base) : {};
  $('#side-pills').hidden = !base;
  $('#side-pills').querySelectorAll('[data-side]').forEach((b) => {
    const s = b.dataset.side;
    const missing = (s === 'dad' && !father) || (s === 'mum' && !mother);
    b.setAttribute('aria-pressed', String(s === ui.side));
    b.classList.toggle('is-missing', missing);
    b.title = missing
      ? `${mine ? 'Your' : whose} ${s === 'dad' ? 'father' : 'mother'} isn’t in the tree yet`
      : s && s === ui.side
        ? 'Stays on while you pick or add people. Click empty space (or press Esc) to see everyone.'
        : '';
    b.textContent = s ? `${whose}${whose ? (s === 'dad' ? 'dad’s' : 'mum’s') : s === 'dad' ? 'Dad’s' : 'Mum’s'} side` : 'Both sides';
  });
}

/** Changes who everyone is compared with (null: you). */
function setFrom(id) {
  ui.from = id && id !== selfId() ? id : null;
  renderAll();
}

function renderToolbar() {
  $('#undo').disabled = !canUndo();
  $('#redo').disabled = !canRedo();
  $('#tamil-toggle').checked = L.showTamil !== false;
  $('#tree-name').textContent = tree.name || 'Family tree';
  document.title = tree.name ? `${tree.name} — Vamsam` : 'Vamsam';
  document.querySelectorAll('.tab').forEach((t) => {
    const on = t.dataset.view === ui.view;
    t.classList.toggle('is-active', on);
    t.setAttribute('aria-pressed', on);
  });
}

async function renderWelcome() {
  if (!$('#w-born-slot').innerHTML) $('#w-born-slot').innerHTML = dateInputs('born', '', 'Your birthday', { idPrefix: 'w', approxOption: false });
  const trees = await api.listTrees();
  const others = trees.filter((t) => t.id !== tree.id);
  $('#welcome-trees').hidden = !others.length;
  document.title = tree.name ? `${tree.name} — Vamsam` : 'Vamsam';
  $('#tree-name').textContent = tree.name || 'Family tree';
  $('#welcome-lede').textContent = tree.id
    ? `Start “${tree.name}” by adding yourself. Then add parents, siblings, partners and children.`
    : 'Your family tree grows out from you. Start with yourself, then add parents, siblings, partners and children.';
}

function renderAll() {
  const empty = !Object.keys(S.people).length;
  $('#shell').hidden = empty;
  $('#welcome').hidden = !empty;
  if (empty) {
    renderWelcome();
    return;
  }
  if (!P(ui.selected)) ui.selected = selfId() || Object.keys(S.people)[0];
  // the person the side filter is pinned to was removed: the filter goes with them
  if (ui.side && !P(ui.sideOf)) {
    ui.side = '';
    ui.sideOf = null;
  }
  const sides = renderTree();
  renderPanelNow(sides);
  renderFinder();
  renderToolbar();
  renderBirthdayBadge();
}

function select(id, center = false) {
  if (!P(id)) return;
  ui.selected = id;
  renderAll();
  if (center) {
    const p = ui.pos.get(id);
    if (p) viewport.centerOn(p.x, p.y);
  }
}

function centerOnMe() {
  const id = selfId() || ui.selected;
  const p = ui.pos.get(id);
  if (p) viewport.centerOn(p.x, p.y, Math.max(viewport.k, 0.8));
}

/** Waits for the layout to settle, then frames the tree. */
function fitSoon() {
  setTimeout(() => viewport.fit(ui.pos), 60);
}

/* ---------------- opening trees ---------------- */

async function show(id, { ask = true } = {}) {
  await openTree(id);
  ui.selected = selfId();
  ui.view = 'everyone';
  ui.from = null; // a person from the last tree means nothing here
  ui.side = '';
  ui.sideOf = null;
  renderAll();
  fitSoon();
  if (tree.newer) newerNotice(tree.newer);
  else if (ask && !selfId() && Object.keys(S.people).length && !(L.skipWhoAmI || {})[id]) openWhoAmI(true);
  else if (ask) offerParentFixes(true);
  setTimeout(greetToday, 1500);
}

/**
 * Children linked to only one parent although that parent has a husband or wife in the tree:
 * offer to link them to both, so their branch hangs from the couple. Each can be unticked
 * (a stepchild, for example). `auto`: only suggestions not already turned down for this tree.
 */
async function offerParentFixes(auto = false) {
  const skipped = new Set((L.parentFixSkip || {})[tree.id] || []);
  const fixes = loneParentFixes().filter((f) => !auto || !skipped.has(f.key));
  if (!fixes.length) {
    if (!auto) toast('Every child is linked to both parents where the tree knows them.');
    return;
  }
  const d = $('#fix-dialog');
  const names = (ids) => {
    const n = ids.map((id) => esc(shortName(P(id))));
    return n.length > 1 ? `${n.slice(0, -1).join(', ')} and ${n.at(-1)}` : n[0];
  };
  d.innerHTML = `
    <form method="dialog">
      <h2 id="fix-title">Link children to both parents?</h2>
      <p class="hint">These children are linked to only one parent, although that parent has a husband, wife or partner in the tree. Usually that happens when one parent was added before the other. Linking them to both makes their line come from the middle of the couple.</p>
      <ul class="fix-list">
        ${fixes
          .map(
            (f, i) => `<li><label><input type="checkbox" data-fix="${i}" checked>
              <span><b>${names(f.kids)}</b><span>child${f.kids.length > 1 ? 'ren' : ''} of ${esc(fullName(P(f.parent)))} <em>and</em> ${esc(fullName(P(f.other)))}</span></span></label></li>`,
          )
          .join('')}
      </ul>
      <p class="fine">Untick any that aren’t right, for example a stepchild. You can undo this with Ctrl+Z, and find it again in ⋯ → Check family links.</p>
      <div class="actions">
        <button class="btn" value="later">Not now</button>
        <button class="btn primary" value="ok">Link the ticked ones</button>
      </div>
    </form>`;
  d.returnValue = '';
  d.showModal();
  d.addEventListener(
    'close',
    () => {
      const picked = fixes.filter((_, i) => d.querySelector(`[data-fix="${i}"]`).checked);
      const rest = fixes.filter((f) => !picked.includes(f) || d.returnValue !== 'ok');
      // don't ask again on opening about the ones left alone
      setSetting('parentFixSkip', { ...(L.parentFixSkip || {}), [tree.id]: [...skipped, ...rest.map((f) => f.key)] });
      if (d.returnValue !== 'ok' || !picked.length) return;
      mutate(() => applyParentFixes(picked));
      renderAll();
      fitSoon();
      toast(`Linked ${plural(picked.reduce((n, f) => n + f.kids.length, 0), 'child', 'children')} to both parents. Ctrl+Z undoes it.`);
    },
    { once: true },
  );
}

/** A file written by a newer Vamsam still opens; say so, and offer the update. */
function newerNotice(v) {
  toast(`Saved by Vamsam ${v}, newer than yours. Nothing will be lost, but update to see every detail.`, false, {
    label: 'Update',
    run: openAbout,
  });
}

/**
 * Opening a family file. If it's a copy of a tree you already have (someone sent it back with
 * their changes), offer to review and merge it instead of keeping two copies.
 */
async function importFile(path) {
  const rows = await api.readFile(path);
  const uid = rows.meta?.info?.uid;
  const match = uid && (await api.listTrees()).find((t) => t.uid === uid);
  if (match) {
    const choice = await chooseForFile(rows, match);
    if (choice === 'merge') {
      if (tree.id !== match.id) await show(match.id, { ask: false });
      return reviewMerge(rows, path);
    }
    if (choice !== 'copy') return;
  }
  const id = await api.importPath(path);
  if (match) await api.renameTree(id, `${match.name} (from file, ${new Date().toLocaleDateString()})`);
  await show(id);
  if (!tree.newer) toast(`Opened “${tree.name}” · ${plural(Object.keys(S.people).length, 'person', 'people')}`);
}

function fileFrom(rows) {
  const s = rows.meta?.shared || {};
  const by = s.by ? `${s.by}’s` : 'This';
  const at = s.at ? ` from ${new Date(s.at).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}` : '';
  return { by, at, people: Object.keys(rows.people || {}).length };
}

function chooseForFile(rows, match) {
  const d = $('#file-dialog');
  const f = fileFrom(rows);
  d.innerHTML = `
    <form method="dialog">
      <h2 id="file-title">${esc(f.by)} copy of “${esc(match.name)}”</h2>
      <p>${esc(f.by === 'This' ? 'This file' : `${f.by.replace(/’s$/, '')}’s file`)}${esc(f.at)} is a copy of a family tree you already have, with ${plural(f.people, 'person', 'people')}.</p>
      <div class="choice-list">
        <button class="choice" value="merge"><b>Review their changes</b><span>See what’s new or different, then choose what to bring into your tree. Recommended.</span></button>
        <button class="choice" value="copy"><b>Open as a separate tree</b><span>Keep their copy apart from yours, without merging.</span></button>
      </div>
      <div class="actions"><button class="btn" value="cancel">Cancel</button></div>
    </form>`;
  d.returnValue = '';
  d.showModal();
  return new Promise((res) => d.addEventListener('close', () => res(d.returnValue), { once: true }));
}

async function pickAndImport() {
  const file = await api.pickFile();
  if (file) await safely(() => importFile(file));
}

/** Menu: merge a file into the open tree, even one that started as a different tree. */
async function pickAndMerge() {
  if (!tree.id) return pickAndImport();
  const file = await api.pickFile();
  if (!file) return;
  await safely(async () => {
    const rows = await api.readFile(file);
    const uid = rows.meta?.info?.uid;
    if (uid !== tree.uid) {
      const other = (await api.listTrees()).find((t) => t.uid === uid);
      if (other && other.id !== tree.id) {
        const ok = await confirmBox(`That file is a copy of “${other.name}”, not “${tree.name}”. Switch to “${other.name}” and review it there?`, 'Switch and review', false);
        if (!ok) return;
        await show(other.id, { ask: false });
      } else {
        const ok = await confirmBox(
          `That file started as a different family tree (“${rows.meta?.info?.name || 'Family tree'}”). Its people can’t be matched with yours, so everyone in it will show as new. Merge anyway?`,
          'Review it',
          false,
        );
        if (!ok) return;
      }
    }
    await reviewMerge(rows, file);
  });
}

/* ---------------- merge review ---------------- */

const GROUPS = [
  ['new', 'New people', 'In their copy but not in yours.'],
  ['rels', 'New family links', 'Couples and parents they added between people you both have.'],
  ['media', 'New photos & recordings', 'From their albums. Tick the ones you want.'],
  ['changed', 'Changed details', 'Choose which version to keep for each detail.'],
  ['theyRemoved', 'Removed in their copy', 'Ticked items will be removed from your tree too.'],
  ['youRemoved', 'You removed these earlier', 'Their copy still has them. Tick to bring them back.'],
];

async function reviewMerge(rows, source) {
  await flush();
  const plan = planMerge(rows);
  if (!plan.items.length) {
    toast(`Nothing new: your tree already has everything in ${fileFrom(rows).by === 'This' ? 'this file' : `${fileFrom(rows).by} file`}.`);
    return;
  }
  const d = $('#merge-dialog');
  const f = fileFrom(rows);
  const src = plan.source;
  const thumb = (url, alt) => (url ? `<img class="m-thumb" src="${esc(url)}" alt="${esc(alt)}">` : '<span class="m-thumb none">No photo</span>');

  const count = () => {
    let n = 0;
    for (const it of plan.items) {
      if (it.kind === 'change') n += it.fields.filter((x) => x.pick === 'theirs').length;
      else if (it.on) n++;
    }
    return n;
  };

  // by person: a small label on each item says what kind of change it is
  const kindTag = (it) =>
    it.group === 'new'
      ? 'New person'
      : it.group === 'rels'
        ? it.table === 'unions' ? 'New couple' : 'New parent link'
        : it.group === 'media'
          ? it.mediaKind === 'audio' ? 'New recording' : 'New photo'
          : it.group === 'changed'
            ? it.kind === 'photo' ? 'Profile photo' : it.table === 'people' ? 'Changed details' : it.table === 'unions' ? 'Couple details' : it.table === 'media' ? 'Photo details' : 'Parent link'
            : it.group === 'theyRemoved' ? 'Removed in their copy' : 'You removed this earlier';

  const itemHtml = (it, i, byPerson) => {
    const tag = byPerson ? `<em class="m-kind">${esc(kindTag(it))}</em>` : '';
    if (it.kind === 'change')
      return `<li class="m-item m-change">
        <div class="m-head">${tag}<b>${esc(it.title)}</b></div>
        <table class="m-fields">
          <thead><tr><th></th><th>Yours</th><th>${esc(f.by === 'This' ? 'In the file' : `${f.by.replace(/’s$/, '')}’s`)}</th></tr></thead>
          <tbody>${it.fields
            .map(
              (x, j) => `<tr>
                <th scope="row">${esc(x.label)}${x.unknown ? ' <small title="Added by a newer Vamsam">new</small>' : ''}</th>
                <td><label class="pick"><input type="radio" name="f${i}-${j}" value="mine" data-i="${i}" data-j="${j}"${x.pick === 'mine' ? ' checked' : ''}><span>${esc(showValue(x.key, x.mine, plan.theirs))}</span></label></td>
                <td><label class="pick"><input type="radio" name="f${i}-${j}" value="theirs" data-i="${i}" data-j="${j}"${x.pick === 'theirs' ? ' checked' : ''}><span>${esc(showValue(x.key, x.theirs, plan.theirs))}</span></label></td>
              </tr>`,
            )
            .join('')}</tbody>
        </table>
      </li>`;
    if (it.kind === 'photo')
      return `<li class="m-item"><label class="m-row"><input type="checkbox" data-on="${i}"${it.on ? ' checked' : ''}>
        <span class="m-text">${tag}<b>${esc(it.title)}</b><span>New profile photo</span></span>
        <span class="m-photos">${thumb(it.mine, 'Yours')}<span aria-hidden="true">→</span>${thumb(it.theirs, 'Theirs')}</span></label></li>`;
    if (it.table === 'media' && it.kind === 'add')
      return `<li class="m-item"><label class="m-row"><input type="checkbox" data-on="${i}"${it.on ? ' checked' : ''}>
        ${it.mediaKind === 'photo' ? `<img class="m-thumb sq" data-file-media="${esc(it.id)}" alt="">` : '<span class="m-thumb none rec">▶</span>'}
        <span class="m-text">${tag}<b>${esc(it.title)}</b><span>${esc(it.detail || '')}</span></span>
        ${it.mediaKind === 'audio' ? `<button type="button" class="text-btn" data-listen="${esc(it.id)}">Listen</button>` : ''}</label></li>`;
    return `<li class="m-item"><label class="m-row"><input type="checkbox" data-on="${i}"${it.on ? ' checked' : ''}>
      ${it.kind === 'add' && it.table === 'people' ? thumb(it.photo, '') : ''}
      <span class="m-text">${tag}<b>${esc(it.title)}</b>${it.years ? `<span>${esc(it.years)}</span>` : ''}<span>${esc(it.detail || '')}</span></span></label></li>`;
  };

  /** Everyone the file has something about, by name; the rest ("Others") last. */
  const people = () => {
    const byWho = new Map();
    plan.items.forEach((it, i) => {
      const k = it.who || '';
      if (!byWho.has(k)) byWho.set(k, { key: k, name: it.who ? it.whoName : 'Others', list: [] });
      byWho.get(k).list.push([it, i]);
    });
    return [...byWho.values()].sort((a, b) => (!a.key) - (!b.key) || a.name.localeCompare(b.name));
  };
  const personHtml = (g) => `<section class="m-group m-person">
      <h3><label class="m-who"><input type="checkbox" data-who="${esc(g.key)}"><span class="m-who-name">${esc(g.name)}</span></label><span>${g.list.length}</span></h3>
      <ul>${g.list.map(([it, i]) => itemHtml(it, i, true)).join('')}</ul></section>`;
  /** Ticks each person fully, partly (some of their changes) or not at all. */
  const syncPeople = () => {
    d.querySelectorAll('[data-who]').forEach((box) => {
      // each detail of a change counts on its own, so taking one of two shows as partly ticked
      const picks = plan.items
        .filter((it) => (it.who || '') === box.dataset.who)
        .flatMap((it) => (it.kind === 'change' ? it.fields.map((x) => x.pick === 'theirs') : [it.on]));
      const n = picks.filter(Boolean).length;
      box.checked = n === picks.length;
      box.indeterminate = n > 0 && n < picks.length;
      box.title = n === picks.length ? 'Taking all of their changes for this person' : n ? 'Taking some of their changes for this person' : 'Taking none of their changes for this person';
    });
  };
  let byPerson = L.mergeView !== 'kind';

  const draw = () => {
    const keepScroll = d.scrollTop;
    const c = plan.counts;
    const summary = [
      c.new && plural(c.new, 'new person', 'new people'),
      c.media && plural(c.media, 'photo or recording', 'photos & recordings'),
      c.rels && plural(c.rels, 'new link'),
      c.changed && plural(c.changed, 'change'),
      c.theyRemoved && plural(c.theyRemoved, 'removal'),
    ].filter(Boolean);
    d.innerHTML = `
      <form method="dialog">
        <h2 id="merge-title">Review ${esc(f.by === 'This' ? 'this file' : `${f.by} file`)}</h2>
        <p class="hint">${esc(src.name)}${esc(f.at)} · ${esc(summary.join(' · '))}. Nothing changes until you press Merge.</p>
        ${src.newer ? `<p class="m-note">Made with a newer Vamsam${src.app ? ` (${esc(src.app)})` : ''}. Details this version doesn’t know are still kept.</p>` : ''}
        ${src.old ? '<p class="m-note">Made with an older Vamsam, so it can’t say which side changed a detail last. Check the suggestions below.</p>' : ''}
        <div class="m-bulk">
          <div class="m-view" role="group" aria-label="Show changes">
            <button type="button" data-view="person" aria-pressed="${byPerson}">By person</button><button type="button" data-view="kind" aria-pressed="${!byPerson}">By kind</button>
          </div>
          <button type="button" class="text-btn" data-all="theirs">Use all of theirs</button><button type="button" class="text-btn" data-all="mine">Keep all of mine</button>
        </div>
        ${byPerson ? '<p class="fine m-lede">Tick a person to take everything their copy has about them, or untick to leave them as they are in yours. Each change can still be picked on its own.</p>' : ''}
        <div class="m-groups">
          ${
            byPerson
              ? people().map(personHtml).join('')
              : GROUPS.map(([g, title, sub]) => {
                  const list = plan.items.map((it, i) => [it, i]).filter(([it]) => it.group === g);
                  if (!list.length) return '';
                  return `<section class="m-group"><h3>${esc(title)} <span>${list.length}</span></h3><p class="fine">${esc(sub)}</p>
              <ul>${list.map(([it, i]) => itemHtml(it, i)).join('')}</ul></section>`;
                }).join('')
          }
        </div>
        <div class="actions sticky">
          <span class="fine m-count" aria-live="polite"></span>
          <button class="btn" value="cancel">Cancel</button>
          <button class="btn primary" value="ok" id="merge-ok">Merge</button>
        </div>
      </form>`;
    refreshCount();
    syncPeople();
    d.scrollTop = keepScroll;
    // previews come from the file itself
    d.querySelectorAll('[data-file-media]').forEach(async (img) => {
      try {
        img.src = URL.createObjectURL(new Blob([await api.getFileMedia(source, img.dataset.fileMedia)]));
      } catch {
        /* no preview */
      }
    });
  };
  const refreshCount = () => {
    const n = count();
    d.querySelector('.m-count').textContent = n ? `${plural(n, 'change')} will be made` : 'Nothing selected';
    const ok = d.querySelector('#merge-ok');
    ok.disabled = !n;
    ok.textContent = n ? `Merge ${plural(n, 'change')}` : 'Merge';
  };
  d.onchange = (e) => {
    const t = e.target;
    if (t.dataset.who !== undefined) {
      // a person ticked or unticked: all of their changes follow (boxes updated in place, so the
      // list doesn't jump and photo previews aren't loaded again)
      plan.items.forEach((it, i) => {
        if ((it.who || '') !== t.dataset.who) return;
        if (it.kind === 'change')
          it.fields.forEach((x, j) => {
            x.pick = t.checked ? 'theirs' : 'mine';
            const r = d.querySelector(`input[name="f${i}-${j}"][value="${x.pick}"]`);
            if (r) r.checked = true;
          });
        else {
          it.on = t.checked;
          const c = d.querySelector(`[data-on="${i}"]`);
          if (c) c.checked = t.checked;
        }
      });
    }
    if (t.dataset.on !== undefined) plan.items[+t.dataset.on].on = t.checked;
    if (t.dataset.j !== undefined) plan.items[+t.dataset.i].fields[+t.dataset.j].pick = t.value;
    refreshCount();
    syncPeople();
  };
  d.onclick = async (e) => {
    const listen = e.target.closest('[data-listen]');
    if (listen) {
      e.preventDefault();
      const a = new Audio(URL.createObjectURL(new Blob([await api.getFileMedia(source, listen.dataset.listen)], { type: plan.theirs.media[listen.dataset.listen]?.mime })));
      a.play().catch(() => toast('Couldn’t play that recording here', true));
      return;
    }
    const view = e.target.closest('[data-view]')?.dataset.view;
    if (view) {
      byPerson = view === 'person';
      setSetting('mergeView', view);
      draw();
      return;
    }
    const all = e.target.closest('[data-all]')?.dataset.all;
    if (!all) return;
    for (const it of plan.items) {
      if (it.kind === 'change') it.fields.forEach((x) => (x.pick = all));
      else if (it.group !== 'youRemoved') it.on = all === 'theirs';
    }
    draw();
  };
  draw();
  d.returnValue = '';
  d.showModal();
  const answer = await new Promise((res) => d.addEventListener('close', () => res(d.returnValue), { once: true }));
  if (answer !== 'ok' || !count()) return;
  await safely(async () => {
    await flush();
    await api.saveVersion('before-merge'); // a whole-tree copy to go back to
    const done = mutate(() => applyMerge(plan));
    if (done.mediaIds?.length) await api.copyMedia(source, done.mediaIds); // the photos/recordings themselves
    await flush();
    renderAll();
    fitSoon();
    const parts = [done.added && `${done.added} added`, done.changed && `${done.changed} updated`, done.removed && `${done.removed} removed`].filter(Boolean);
    toast(`Merged: ${parts.join(', ') || 'no changes'}. ${IS_MAC ? '⌘' : 'Ctrl'}+Z undoes it.`, false, { label: 'Share back', run: openShare });
  });
}

/* ---------------- trees dialog ---------------- */

async function openTrees() {
  const d = $('#trees-dialog');
  const draw = async () => {
    const trees = await api.listTrees();
    d.innerHTML = `
      <h2 id="trees-title">Your family trees</h2>
      <p class="hint">Each tree is saved separately on this computer.</p>
      <ul class="tree-list">
        ${
          trees
            .map(
              (t) => `<li class="${t.id === tree.id ? 'is-current' : ''}" data-id="${esc(t.id)}">
            <button class="tree-open" data-t="open">
              <b>${esc(t.name)}</b>
              <span>${plural(t.people, 'person', 'people')} · changed ${ago(t.updated)}${t.id === tree.id ? ' · <em>open now</em>' : ''}</span>
            </button>
            <div class="tree-acts">
              <button class="text-btn" data-t="rename">Rename</button>
              <button class="text-btn" data-t="dup">Duplicate</button>
              <button class="text-btn danger" data-t="del">Delete</button>
            </div>
          </li>`,
            )
            .join('') || '<li class="muted">No trees yet.</li>'
        }
      </ul>
      <div class="actions spread">
        <div class="left">
          <button class="btn" data-t="new">New tree</button>
          <button class="btn" data-t="import">Open a family file…</button>
        </div>
        <button class="btn primary" data-t="close">Close</button>
      </div>`;
  };
  await draw();
  if (!d.open) d.showModal();
  d.onclick = async (e) => {
    if (e.target === d) return d.close(); // backdrop click
    const btn = e.target.closest('[data-t]');
    if (!btn) return;
    const act = btn.dataset.t;
    const id = btn.closest('li')?.dataset.id;
    const info = id && (await api.listTrees()).find((t) => t.id === id);
    if (act === 'close') d.close();
    if (act === 'open') {
      d.close();
      if (id !== tree.id) await safely(() => show(id));
    }
    if (act === 'new') {
      const name = await promptBox('New family tree', 'Name', '', 'Create');
      if (!name) return;
      await safely(async () => {
        const nid = await api.createTree(name);
        d.close();
        await show(nid, { ask: false });
      });
    }
    if (act === 'import') {
      d.close();
      await pickAndImport();
    }
    if (act === 'rename') {
      const name = await promptBox('Rename tree', 'Name', info.name, 'Rename');
      if (!name) return;
      await safely(async () => {
        await api.renameTree(id, name);
        if (id === tree.id) tree.name = name;
        renderToolbar();
        await draw();
      });
    }
    if (act === 'dup') {
      await safely(async () => {
        if (id === tree.id) await flush();
        const nid = await api.duplicateTree(id, `${info.name} (copy)`);
        // you are the same person in the copy
        if (L.selfByTree[id]) {
          L.selfByTree[nid] = L.selfByTree[id];
          setSetting('selfByTree', L.selfByTree);
        }
        await draw();
        toast(`Made a copy: “${info.name} (copy)”`);
      });
    }
    if (act === 'del') {
      const ok = await confirmBox(
        `Delete “${info.name}” (${plural(info.people, 'person', 'people')})? It’s moved to Vamsam’s trash folder, not destroyed, but it won’t appear here any more.`,
        'Delete tree',
      );
      if (!ok) return;
      await safely(async () => {
        const current = id === tree.id;
        if (current) closeTree(); // first, so no save can land in the deleted tree
        await api.trashTree(id);
        delete L.selfByTree[id];
        setSetting('selfByTree', L.selfByTree);
        if (current) {
          const rest = await api.listTrees();
          if (rest.length) await show(rest[0].id);
          else renderAll();
        }
        await draw();
      });
    }
  };
}

/* ---------------- who am I ---------------- */

function openWhoAmI(firstTime = false) {
  const d = $('#whoami-dialog');
  const cur = selfId();
  const people = Object.values(S.people).sort((a, b) => fullName(a).localeCompare(fullName(b)));
  d.innerHTML = `
    <form method="dialog">
      <h2 id="whoami-title">Who are you in this tree?</h2>
      <p class="hint">${firstTime ? 'This tree came from a file. ' : ''}Vamsam uses this to work out what you call everyone. It’s remembered on this computer only, so everyone sharing the file can be themselves.</p>
      <div class="fld"><label for="who-q">Search</label><input id="who-q" autocomplete="off" placeholder="Type a name"></div>
      <div class="who-list" role="radiogroup" aria-label="People in this tree">
        ${people
          .map(
            (p) => `<label class="who-row"><input type="radio" name="who" value="${esc(p.id)}"${p.id === cur ? ' checked' : ''}>
            <span><b>${esc(fullName(p))}</b> <small>${esc(yearsLabel(p))}</small></span></label>`,
          )
          .join('')}
      </div>
      <div class="actions spread">
        <button class="text-btn" value="none">I’m not in this tree</button>
        <div class="left">
          <button class="btn" value="cancel">Cancel</button>
          <button class="btn primary" value="ok">This is me</button>
        </div>
      </div>
    </form>`;
  const q = d.querySelector('#who-q');
  q.addEventListener('input', () => {
    const n = norm(q.value);
    d.querySelectorAll('.who-row').forEach((r) => (r.hidden = !!n && !norm(r.textContent).includes(n)));
  });
  q.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const first = [...d.querySelectorAll('.who-row')].find((r) => !r.hidden)?.querySelector('input');
    if (first) first.checked = true;
  });
  d.returnValue = '';
  d.showModal();
  q.focus();
  d.addEventListener(
    'close',
    () => {
      const v = d.returnValue;
      if (v === 'ok') {
        const picked = d.querySelector('input[name=who]:checked')?.value;
        if (picked) {
          setSelf(picked);
          ui.selected = picked;
          renderAll();
          centerOnMe();
        }
      } else if (v === 'none') {
        setSelf(null);
        L.skipWhoAmI = { ...(L.skipWhoAmI || {}), [tree.id]: true };
        setSetting('skipWhoAmI', L.skipWhoAmI);
        renderAll();
      }
    },
    { once: true },
  );
}

/* ---------------- versions ---------------- */

const KIND = { manual: 'Saved by you', auto: 'Automatic (when opened)', 'before-restore': 'Before a restore', 'before-merge': 'Before a merge' };

async function openVersions() {
  const d = $('#versions-dialog');
  const draw = async () => {
    const vs = await api.listVersions();
    d.innerHTML = `
      <h2 id="versions-title">Saved versions</h2>
      <p class="hint">Vamsam keeps the 3 most recent full copies of this tree, separate from undo. One is made automatically when you open the tree (at most once an hour). Restoring keeps your current tree as a version, so you can switch back.</p>
      <ul class="version-list">
        ${
          vs
            .map(
              (v) => `<li><div><b>${esc(when(v.ts))}</b><span>${esc(KIND[v.kind] || v.kind)} · ${plural(v.people, 'person', 'people')}</span></div>
              <button class="btn" data-v="${esc(v.id)}">Restore</button></li>`,
            )
            .join('') || '<li class="muted">No versions yet.</li>'
        }
      </ul>
      <div class="actions spread">
        <button class="btn" data-act="save">Save a version now</button>
        <button class="btn primary" data-act="close">Close</button>
      </div>`;
  };
  await safely(draw);
  if (!d.open) d.showModal();
  d.onclick = async (e) => {
    if (e.target === d) return d.close();
    const act = e.target.closest('[data-act]')?.dataset.act;
    const vid = e.target.closest('[data-v]')?.dataset.v;
    if (act === 'close') d.close();
    if (act === 'save')
      await safely(async () => {
        await flush();
        await api.saveVersion();
        await draw();
        toast('Version saved');
      });
    if (vid) {
      const ok = await confirmBox('Replace the tree with this version? Your current tree is kept as a version first.', 'Restore', false);
      if (!ok) return;
      await safely(async () => {
        await flush();
        await api.restoreVersion(vid);
        d.close();
        await show(tree.id, { ask: false });
        toast('Version restored');
      });
    }
  };
}

/* ---------------- birthdays ---------------- */

/** Birthdays (living people) and wedding anniversaries in the next `ahead` days. */
function upcoming(ahead = 60) {
  const out = [];
  for (const p of Object.values(S.people)) {
    if (p.living === false) continue;
    const n = daysUntil(p.born);
    if (n && n.days <= ahead) {
      const age = ageOn(p.born, new Date(n.year, 11, 31));
      out.push({ kind: 'birthday', ids: [p.id], days: n.days, date: dayMonth(p.born), turning: age, approx: isApprox(p.born) });
    }
  }
  for (const p of Object.values(S.people)) {
    const n = starBirthday(p);
    if (n && n.days <= ahead)
      out.push({ kind: 'star', ids: [p.id], days: n.days, date: dayMonth(`--${String(n.date.getMonth() + 1).padStart(2, '0')}-${String(n.date.getDate()).padStart(2, '0')}`), star: starNames(p) });
  }
  for (const u of Object.values(S.unions)) {
    if (u.partners.length !== 2 || !['married', 'partnered'].includes(u.status || 'married')) continue;
    if (u.partners.some((id) => P(id)?.living === false)) continue;
    const n = daysUntil(u.since);
    if (n && n.days <= ahead)
      out.push({ kind: 'anniversary', ids: u.partners, days: n.days, date: dayMonth(u.since), turning: ageOn(u.since, new Date(n.year, 11, 31)) });
  }
  const t0 = new Date();
  for (const b of out) {
    // one key per occasion (who, what, which day), so "seen" is remembered until the next one
    const on = new Date(t0.getFullYear(), t0.getMonth(), t0.getDate() + b.days);
    b.key = `${b.kind}:${b.ids.join('+')}:${on.getFullYear()}-${on.getMonth() + 1}-${on.getDate()}`;
  }
  return out.sort((a, b) => a.days - b.days);
}

/** The red number counts occasions in the next two weeks that you haven't looked at yet. */
const seenBdays = () => new Set(((L.bdaySeen || {})[tree.id]) || []);
function renderBirthdayBadge() {
  const soon = upcoming(14);
  const seen = seenBdays();
  const fresh = soon.filter((b) => !seen.has(b.key)).length;
  const badge = $('#bday-badge');
  badge.hidden = !fresh;
  badge.textContent = fresh;
  const today = soon.filter((b) => b.days === 0).length;
  $('#bday-btn').title = soon.length
    ? `${plural(soon.length, 'birthday or anniversary', 'birthdays and anniversaries')} in the next two weeks${today ? ` (${today} today)` : ''}`
    : 'Upcoming birthdays';
  $('#bday-btn').classList.toggle('has-today', !!today);
}
function markBirthdaysSeen() {
  if (!tree) return;
  const keep = upcoming(14).map((b) => b.key); // older keys drop off by themselves
  setSetting('bdaySeen', { ...(L.bdaySeen || {}), [tree.id]: keep });
  renderBirthdayBadge();
}
/** Once a day per tree: a note when it's someone's birthday or anniversary today. */
function greetToday() {
  if (!tree) return;
  const today = upcoming(0).filter((b) => b.days === 0);
  const stamp = new Date().toDateString();
  if (!today.length || (L.bdayGreeted || {})[tree.id] === stamp) return;
  setSetting('bdayGreeted', { ...(L.bdayGreeted || {}), [tree.id]: stamp });
  const b = today[0];
  const who = b.ids.map((id) => shortName(P(id))).join(' & ');
  const what = b.kind === 'anniversary' ? 'wedding anniversary' : b.kind === 'star' ? 'star birthday' : 'birthday';
  toast(`Today: ${who}’s ${what}${today.length > 1 ? ` (+${today.length - 1} more)` : ''}`, false, { label: 'See', run: openBirthdays });
}
// the date changes while the app is open: refresh at midnight
(function atMidnight() {
  const n = new Date();
  setTimeout(() => {
    if (tree) renderBirthdayBadge(), greetToday();
    atMidnight();
  }, new Date(n.getFullYear(), n.getMonth(), n.getDate() + 1, 0, 0, 5) - n);
})();

function openBirthdays() {
  const d = $('#bday-dialog');
  const list = upcoming(90);
  const self = selfId();
  const dayText = (n) => (n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : `In ${n} days`);
  const missing = Object.values(S.people).filter((p) => p.living !== false && daysUntil(p.born) === null).length;
  d.innerHTML = `
    <form method="dialog">
      <h2 id="bday-title">Coming up</h2>
      <p class="hint">Birthdays, star birthdays and wedding anniversaries in the next three months.</p>
      <ul class="bday-list">
        ${
          list
            .map((b) => {
              const names = b.ids.map((id) => esc(fullName(P(id)))).join(' &amp; ');
              const rel = self && b.kind !== 'anniversary' ? relate(self, b.ids[0]) : null;
              const term = b.ids[0] === self ? 'You' : rel ? (L.showTamil !== false && rel.ta?.latin ? rel.ta.latin : rel.en) : '';
              const what =
                b.kind === 'star'
                  ? `Star birthday · ${b.star}`
                  : b.kind === 'birthday'
                  ? b.approx
                    ? 'Birthday (date not exact)'
                    : b.turning != null && b.turning > 0
                    ? `Turns ${b.turning}`
                    : 'Birthday'
                  : b.turning > 0
                    ? `${b.turning} years married`
                    : 'Anniversary';
              return `<li class="${b.days === 0 ? 'is-today' : ''}"><button type="button" data-goto="${esc(b.ids[0])}">
                <span class="bday-when"><b>${dayText(b.days)}</b><small>${esc(b.date)}</small></span>
                <span class="bday-who"><b>${names}</b><small>${esc([what, term].filter(Boolean).join(' · '))}</small></span>
              </button></li>`;
            })
            .join('') || '<li class="muted">Nothing in the next three months.</li>'
        }
      </ul>
      ${missing ? `<p class="fine">${plural(missing, 'living person has', 'living people have')} no exact birthday yet. Add the day and month in their Details to see them here.</p>` : ''}
      <div class="actions"><button class="btn primary" value="ok">Done</button></div>
    </form>`;
  d.querySelectorAll('[data-goto]').forEach((b) =>
    b.addEventListener('click', () => {
      d.close();
      select(b.dataset.goto, true);
    }),
  );
  d.showModal();
  markBirthdaysSeen();
}

/* ---------------- version + updates ---------------- */

let appVersion = 'web preview';
let pendingUpdate = null; // an update found but not yet installed
const canUpdate = () => isDesktop && !!T.updater?.check;

async function checkForUpdate() {
  if (!canUpdate()) return null;
  pendingUpdate = await T.updater.check();
  return pendingUpdate;
}

async function installUpdate(statusEl) {
  const u = pendingUpdate;
  if (!u) return;
  await flush();
  let total = 0;
  let got = 0;
  await u.downloadAndInstall((ev) => {
    if (ev.event === 'Started') total = ev.data.contentLength || 0;
    if (ev.event === 'Progress') got += ev.data.chunkLength;
    if (statusEl)
      statusEl.textContent =
        ev.event === 'Finished' ? 'Installing… Vamsam will restart.' : total ? `Downloading… ${Math.round((got / total) * 100)}%` : 'Downloading…';
  });
  await T.process.relaunch();
}

function openAbout() {
  const d = $('#about-dialog');
  const auto = L.autoUpdate !== false;
  d.innerHTML = `
    <form method="dialog">
      <div class="brand"><span class="wordmark">Vamsam</span><span class="seal-mini" aria-hidden="true">V</span></div>
      <p class="about-ver" id="about-title">Version ${esc(appVersion)}</p>
      <p class="hint">A family tree that stays on your computer. Free and open source (MIT licence).</p>
      ${
        canUpdate()
          ? `<div class="update-box">
              <p id="update-status">${pendingUpdate ? `Version ${esc(pendingUpdate.version)} is ready to install.` : 'Check whether a newer version is out.'}</p>
              ${pendingUpdate?.body ? `<p class="update-notes">${esc(pendingUpdate.body)}</p>` : ''}
              <button type="button" class="btn${pendingUpdate ? ' primary' : ''}" id="update-btn">${pendingUpdate ? `Update to ${esc(pendingUpdate.version)}` : 'Check for updates'}</button>
            </div>
            <label class="radio"><input type="checkbox" id="auto-update"${auto ? ' checked' : ''}> Check for updates when Vamsam opens</label>
            <p class="fine">Updates come from the project’s GitHub page and are checked against a signature before installing. Your family trees are kept.</p>`
          : '<p class="fine">Updates are available in the desktop app.</p>'
      }
      <div class="actions"><button class="btn" value="ok">Close</button></div>
    </form>`;
  const btn = d.querySelector('#update-btn');
  const status = d.querySelector('#update-status');
  btn?.addEventListener('click', async () => {
    btn.disabled = true;
    try {
      if (pendingUpdate) {
        await installUpdate(status);
      } else {
        status.textContent = 'Checking…';
        const u = await checkForUpdate();
        if (u) openAbout(); // redraw with the update details
        else status.textContent = `You have the latest version (${appVersion}).`;
      }
    } catch (e) {
      console.error(e);
      const msg = String(e?.message || e);
      status.textContent = /release JSON|404/i.test(msg)
        ? `No update has been published yet. You have version ${appVersion}.`
        : `Couldn’t ${pendingUpdate ? 'install the update' : 'check for updates'}. Are you online? (${msg})`;
    } finally {
      btn.disabled = false;
    }
  });
  d.querySelector('#auto-update')?.addEventListener('change', (e) => setSetting('autoUpdate', e.target.checked));
  if (!d.open) d.showModal();
}

/** Quietly looks for an update a few seconds after start, and offers it if there is one. */
function autoCheckSoon() {
  if (!canUpdate() || L.autoUpdate === false) return;
  setTimeout(async () => {
    try {
      const u = await checkForUpdate();
      if (u) toast(`Vamsam ${u.version} is available.`, false, { label: 'See update', run: openAbout });
    } catch (e) {
      console.warn('update check failed', e); // offline is normal; say nothing
    }
  }, 4000);
}

/* ---------------- save / share ---------------- */

/** Written into every file: who made it and with which version, for the person who opens it. */
const stamp = () => ({ by: selfId() ? fullName(P(selfId())) : '', at: Date.now(), app: appVersion });

async function exportBackup() {
  await safely(async () => {
    await flush();
    const path = await api.exportTree(false, tree.name, stamp());
    if (path) toast('Backup file saved, including your private notes');
  });
}

function openShare() {
  const d = $('#share-dialog');
  const items = Object.values(S.media);
  const nPhotos = items.filter((x) => x.kind === 'photo').length;
  const nAudio = items.filter((x) => x.kind === 'audio').length;
  const what = [nPhotos && plural(nPhotos, 'photo'), nAudio && plural(nAudio, 'recording')].filter(Boolean).join(' and ');
  d.innerHTML = `
    <form method="dialog">
      <h2 id="share-title">Share with family</h2>
      <p class="hint">Makes a family file you can send by email, WhatsApp or a USB stick. Relatives open it with Vamsam.</p>
      <div class="share-cols">
        <div><h4>Included</h4><ul><li>Names, dates and places</li><li>Family links</li><li>Contact info</li><li>Each person’s profile photo</li><li>Your name, so they know who sent it</li></ul></div>
        <div><h4>Left out</h4><ul><li>Your private notes</li><li>What <em>you</em> call people</li><li>Your settings on this computer</li><li>Undo and version history</li><li>Photo albums and recordings</li></ul></div>
      </div>
      ${
        items.length
          ? `<div class="share-media">
              <div><b>Photos &amp; recordings</b><span>${esc(what)} · about ${esc(formatBytes(totalMediaBytes()))}. Too big for WhatsApp? Use Google Drive, email links or a USB stick.</span></div>
              <button class="btn" value="media">Share with photos &amp; recordings…</button>
            </div>`
          : ''
      }
      <p class="fine">When they send their copy back, open it in Vamsam and you can review their changes before anything is merged. It works even if you have different versions of Vamsam.</p>
      <div class="actions">
        <button class="btn" value="cancel">Cancel</button>
        <button class="btn primary" value="ok">Save family file…</button>
      </div>
    </form>`;
  d.returnValue = '';
  d.showModal();
  d.addEventListener(
    'close',
    async () => {
      if (d.returnValue !== 'ok' && d.returnValue !== 'media') return;
      const media = d.returnValue === 'media';
      await safely(async () => {
        await flush();
        const path = await api.exportTree(true, `${tree.name} - ${media ? 'with photos' : 'for family'}`, stamp(), media);
        if (path) toast(media ? 'Family file with photos & recordings saved.' : 'Family file saved. Send it to anyone with Vamsam.');
      });
    },
    { once: true },
  );
}

/* ---------------- window ---------------- */

// Windows: there's no system title bar. The top bar drags the window (double-click maximises)
// and carries minimise / maximise / close at the right, as in a browser.
const FRAMELESS = isDesktop && /Windows/.test(navigator.userAgent) && !!T.window?.getCurrentWindow;
function setupWindowButtons() {
  if (!FRAMELESS) return;
  const w = T.window.getCurrentWindow();
  document.body.classList.add('frameless');
  const box = $('#win-ctl');
  box.hidden = false;
  const max = box.querySelector('[data-win="max"]');
  const sync = async () => {
    const on = await w.isMaximized().catch(() => false);
    box.classList.toggle('is-max', on);
    max.title = max.ariaLabel = on ? 'Restore down' : 'Maximise';
  };
  box.addEventListener('click', (e) => {
    const act = e.target.closest('[data-win]')?.dataset.win;
    if (act === 'min') w.minimize();
    if (act === 'max') w.toggleMaximize().then(sync);
    if (act === 'close') w.close();
  });
  w.onResized(sync);
  sync();
}
setupWindowButtons();

/* ---------------- text size ---------------- */

const SIZES = [0.8, 0.9, 1, 1.1, 1.25, 1.4, 1.6];
// Larger text by default: the biggest size that still leaves a full-screen window room for
// the top bar and the tree (125% on a 1920-wide screen, less on small laptops, more on big ones)
const defaultSize = () => {
  const room = window.screen.availWidth || window.innerWidth;
  return [1.4, 1.25, 1.1].find((s) => (s < 1.4 || room >= 2400) && room / s >= 1360) || 1;
};
function applyTextSize() {
  const k = L.textSize || defaultSize();
  if (isDesktop && T.webview?.getCurrentWebview) T.webview.getCurrentWebview().setZoom(k).catch(console.error);
  else {
    // browser version: CSS zoom (viewport units aren't zoomed, so the layout divides by this)
    document.documentElement.style.zoom = k;
    document.documentElement.style.setProperty('--page-zoom', k);
  }
  $('#size-label').textContent = `${Math.round(k * 100)}%`;
}
function stepTextSize(dir) {
  const cur = L.textSize || defaultSize();
  let i = SIZES.findIndex((s) => Math.abs(s - cur) < 0.01);
  if (i < 0) i = SIZES.indexOf(1.25);
  const next = dir === 0 ? defaultSize() : SIZES[Math.max(0, Math.min(SIZES.length - 1, i + dir))];
  setSetting('textSize', next);
  applyTextSize();
  fitSoon();
}

/* ---------------- finding people ---------------- */

const norm = (s) =>
  String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N} ]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** Small edit distance: enough for "Mohammed"/"Muhammad", "Lakshmi"/"Laxmi". */
function near(a, b) {
  if (Math.abs(a.length - b.length) > 2) return false;
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return dp[a.length][b.length] <= (a.length >= 6 ? 2 : 1);
}

function searchPeople(q, from = fromId()) {
  const n = norm(q);
  const self = from;
  const rows = Object.values(S.people).map((p) => {
    const rel = self ? relate(self, p.id, self === selfId()) : null;
    const hay = norm([p.given, p.middle, p.family, p.nickname, p.birthName, p.nativeName, rel?.en, rel?.ta?.latin, p.callLatin, personStatus(p.id).label, p.livesIn, p.birthPlace, p.nativePlace, p.placesLived].join(' '));
    return { p, rel, hay, name: fullName(p) };
  });
  if (!n) return rows.sort((a, b) => a.name.localeCompare(b.name));
  const words = n.split(' ');
  const score = (r) => {
    if (norm(r.name).startsWith(n)) return 3;
    if (r.hay.includes(n)) return 2;
    const hw = r.hay.split(' ');
    if (words.every((w) => hw.some((h) => h.startsWith(w) || (w.length >= 4 && near(w, h))))) return 1;
    return 0;
  };
  return rows
    .map((r) => ({ ...r, s: score(r) }))
    .filter((r) => r.s)
    .sort((a, b) => b.s - a.s || a.name.localeCompare(b.name));
}

/**
 * A name box with a drop-down of matching people. `relTo()`: whose relationship terms to show
 * beside each name. `onPick(id)`. `onEmpty()`: the box was cleared and left.
 */
function makeCombo(input, listEl, { relTo, current, onPick, onEmpty, after }) {
  let hits = [];
  let active = 0;
  const key = input.id;
  const draw = () => {
    listEl.innerHTML = hits.length
      ? hits
          .slice(0, 12)
          .map((h, i) => {
            const term = h.rel ? (L.showTamil !== false && h.rel.ta?.latin ? h.rel.ta.latin : h.rel.en) : '';
            return `<li role="option" id="${key}-hit-${i}" data-id="${esc(h.p.id)}" aria-selected="${i === active}">
              <b>${esc(h.name)}</b><span>${esc([term, yearsLabel(h.p)].filter(Boolean).join(' · '))}</span></li>`;
          })
          .join('')
      : '<li class="none">No one matches</li>';
    listEl.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    input.setAttribute('aria-activedescendant', hits.length ? `${key}-hit-${active}` : '');
  };
  const close = () => {
    listEl.hidden = true;
    input.setAttribute('aria-expanded', 'false');
  };
  const pick = (i) => {
    const h = hits[i];
    close();
    if (h) {
      input.blur();
      onPick(h.p.id);
    }
  };
  input.addEventListener('focus', () => {
    input.select();
    hits = searchPeople('', relTo());
    active = Math.max(0, hits.findIndex((h) => h.p.id === current()));
    draw();
  });
  input.addEventListener('input', () => {
    hits = searchPeople(input.value, relTo());
    active = 0;
    draw();
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const max = Math.min(hits.length, 12);
      if (!max) return;
      active = (active + (e.key === 'ArrowDown' ? 1 : max - 1)) % max;
      draw();
      listEl.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (!input.value.trim() && onEmpty) {
        close();
        input.blur();
        onEmpty();
      } else pick(active);
    } else if (e.key === 'Escape') {
      close();
      input.blur();
    }
  });
  input.addEventListener('blur', () =>
    setTimeout(() => {
      close();
      if (!input.value.trim() && onEmpty) onEmpty();
      after?.();
    }, 150),
  );
  listEl.addEventListener('mousedown', (e) => {
    const li = e.target.closest('[data-id]');
    if (!li) return;
    e.preventDefault();
    pick(hits.findIndex((h) => h.p.id === li.dataset.id));
  });
}

const finder = $('#finder');
makeCombo(finder, $('#finder-list'), {
  relTo: fromId,
  current: () => ui.selected,
  onPick: (id) => select(id, true),
  after: renderFinder,
});
// "related to": compare with someone other than you; their terms are shown relative to you
makeCombo($('#from-input'), $('#from-list'), {
  relTo: selfId,
  current: fromId,
  onPick: setFrom,
  onEmpty: () => ui.from && setFrom(null),
  after: renderFinder,
});
$('#from-reset').addEventListener('click', () => setFrom(null));
// general search: find anyone and go to them
const peopleSearch = $('#people-search');
makeCombo(peopleSearch, $('#people-search-list'), {
  relTo: selfId,
  current: () => ui.selected,
  onPick: (id) => select(id, true),
  after: () => (peopleSearch.value = ''),
});
$('#side-pills').addEventListener('click', (e) => {
  const b = e.target.closest('[data-side]');
  if (!b) return;
  // pin the filter to whoever it is for now (kept if it was already on)
  ui.sideOf = b.dataset.side ? sideBase() : null;
  ui.side = b.dataset.side;
  renderAll();
  viewport.fit(ui.pos);
  if (ui.side) {
    const f = sideBase();
    const { parent } = familySide(f, ui.side);
    if (!parent) toast(`${f === selfId() ? 'Your' : `${shortName(P(f))}’s`} ${ui.side === 'dad' ? 'father' : 'mother'} isn’t in the tree yet, so only ${f === selfId() ? 'you, your brothers & sisters' : 'they, their brothers & sisters'} and children are shown.`);
  }
});

/** Arrow keys: jump to the nearest person in that direction. */
function moveSelection(dx, dy) {
  const from = ui.pos.get(ui.selected);
  if (!from) return;
  let best = null;
  let bestScore = Infinity;
  for (const [id, p] of ui.pos) {
    if (id === ui.selected) continue;
    const vx = p.x - from.x;
    const vy = p.y - from.y;
    const along = vx * dx + vy * dy;
    if (along <= 10) continue;
    const score = along + Math.abs(vx * dy - vy * dx) * 2.5;
    if (score < bestScore) {
      bestScore = score;
      best = id;
    }
  }
  if (!best) return;
  select(best);
  // pan only when they're near the edge of the view
  const p = ui.pos.get(best);
  const at = viewport.toView(p.x, p.y);
  if (at.x < 90 || at.x > at.width - 90 || at.y < 90 || at.y > at.height - 90) viewport.centerOn(p.x, p.y);
}

/* ---------------- actions ---------------- */

async function addRelative(kind, personId) {
  const nid = await openAdd($('#add-dialog'), kind, personId);
  if (nid) {
    ui.selected = nid;
    renderAll();
    const p = ui.pos.get(nid);
    if (p) viewport.centerOn(p.x, p.y);
    else if (ui.side) toast(`${shortName(P(nid))} isn’t on the side being shown. Click empty space (or press Esc) to see everyone.`);
  }
}

/** Undo / redo; someone who comes back (an undone removal, a redone add) is selected and shown. */
function stepHistory(fn) {
  const before = new Set(Object.keys(S.people));
  if (!fn()) return;
  const back = Object.keys(S.people).find((id) => !before.has(id));
  if (back) ui.selected = back;
  renderAll();
  const p = back && ui.pos.get(back);
  if (p) viewport.centerOn(p.x, p.y);
}
function doUndo() {
  stepHistory(undo);
}
function doRedo() {
  stepHistory(redo);
}

/* ---------------- wiring ---------------- */

$('#undo').addEventListener('click', doUndo);
$('#redo').addEventListener('click', doRedo);
$('#tamil-toggle').addEventListener('change', (e) => {
  setSetting('showTamil', e.target.checked);
  renderPanelNow();
});
$('#tree-switch').addEventListener('click', openTrees);
$('#bday-btn').addEventListener('click', openBirthdays);
document.querySelectorAll('.tab').forEach((t) =>
  t.addEventListener('click', () => {
    ui.view = t.dataset.view;
    renderAll();
    viewport.fit(ui.pos);
  }),
);
document.querySelectorAll('[data-zoom]').forEach((b) =>
  b.addEventListener('click', () => {
    const z = b.dataset.zoom;
    if (z === 'in') viewport.zoom(1.25);
    if (z === 'out') viewport.zoom(0.8);
    if (z === 'me') centerOnMe();
    if (z === 'fit') viewport.fit(ui.pos);
  }),
);

const menu = $('#menu');
const menuBtn = $('#menu-btn');
const closeMenu = () => {
  menu.hidden = true;
  menuBtn.setAttribute('aria-expanded', 'false');
};
menuBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  menu.hidden = !menu.hidden;
  menuBtn.setAttribute('aria-expanded', String(!menu.hidden));
});
document.addEventListener('click', (e) => {
  if (!menu.contains(e.target)) closeMenu();
});
menu.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    closeMenu();
    menuBtn.focus();
  }
});
menu.addEventListener('click', async (e) => {
  const size = e.target.closest('[data-size]')?.dataset.size;
  if (size !== undefined) return stepTextSize(Number(size)); // keep the menu open
  const act = e.target.closest('[data-menu]')?.dataset.menu;
  if (!act) return;
  closeMenu();
  if (act === 'trees') openTrees();
  if (act === 'export') exportBackup();
  if (act === 'share') openShare();
  if (act === 'import') pickAndImport();
  if (act === 'merge') pickAndMerge();
  if (act === 'versions') openVersions();
  if (act === 'whoami') openWhoAmI();
  if (act === 'bdays') openBirthdays();
  if (act === 'links') offerParentFixes();
  if (act === 'fit') viewport.fit(ui.pos);
  if (act === 'me') centerOnMe();
  if (act === 'help') $('#help-dialog').showModal();
  if (act === 'about') openAbout();
});

document.addEventListener('keydown', (e) => {
  const el = document.activeElement;
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(el?.tagName) || el?.isContentEditable;
  const dialogOpen = !!document.querySelector('dialog[open]');
  const shellShown = !$('#shell').hidden;
  const mod = e.ctrlKey || e.metaKey;
  const k = e.key.toLowerCase();
  if (mod && (k === '=' || k === '+')) {
    e.preventDefault();
    stepTextSize(1);
  } else if (mod && (k === '-' || k === '_')) {
    e.preventDefault();
    stepTextSize(-1);
  } else if (mod && k === '0') {
    e.preventDefault();
    stepTextSize(0);
  } else if (mod && k === 's') {
    e.preventDefault();
    flush().then(() => toast('Everything is saved — Vamsam saves as you go'));
  } else if (mod && k === 'o' && !dialogOpen) {
    e.preventDefault();
    openTrees();
  } else if (dialogOpen || !shellShown) {
    return;
  } else if (mod && k === 'f') {
    e.preventDefault();
    peopleSearch.focus();
  } else if (mod && !typing && k === 'z') {
    e.preventDefault();
    e.shiftKey ? doRedo() : doUndo();
  } else if (mod && !typing && k === 'y') {
    e.preventDefault();
    doRedo();
  } else if (!mod && !typing && !e.altKey) {
    const dir = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] }[k];
    if (dir && ui.selected) {
      e.preventDefault();
      moveSelection(...dir);
    } else if (k === 'escape' && ui.side) {
      // like a tap on empty space: the Dad's/Mum's side filter goes
      e.preventDefault();
      clearSide();
    } else if (k === 'home') {
      e.preventDefault();
      if (selfId()) select(selfId());
      centerOnMe();
    } else if (k === 'escape' && selfId() && ui.selected !== selfId()) {
      // back to you, without moving the tree
      e.preventDefault();
      select(selfId());
    } else {
      const add = { p: 'parent', c: 'child', s: 'sibling', r: 'partner' }[k];
      if (add && ui.selected) {
        e.preventDefault();
        addRelative(add, ui.selected);
      }
    }
  }
});

const statusEl = $('#save-status');
const savedText = isDesktop ? 'Saved on this computer' : 'Saved in this browser';
onStatus((s) => {
  statusEl.textContent = s === 'saving' ? 'Saving…' : s === 'error' ? 'Couldn’t save — will retry' : savedText;
  statusEl.classList.toggle('is-error', s === 'error');
  renderToolbar();
});

/** The open tree, or a fresh one when nothing is open. */
async function ensureTree(name) {
  if (tree.id) return;
  const id = await api.createTree(name);
  await openTree(id);
}

$('#welcome-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const form = e.target;
  const fd = new FormData(form);
  const family = fd.get('family').trim();
  safely(async () => {
    await ensureTree(family ? `${family} family` : 'My family');
    const id = mutate(() =>
      newPerson({
        given: fd.get('given').trim(),
        middle: (fd.get('middle') || '').trim(),
        family,
        gender: ['male', 'female'].includes(fd.get('gender')) ? fd.get('gender') : '',
        born: readDate(form, 'born'),
        livesIn: fd.get('livesIn').trim(),
      }),
    );
    setSelf(id);
    form.reset();
    $('#w-born-slot').innerHTML = dateInputs('born', '', 'Your birthday', { idPrefix: 'w', approxOption: false });
    ui.selected = id;
    renderAll();
    requestAnimationFrame(centerOnMe);
  });
});
$('#sample-btn').addEventListener('click', () =>
  safely(async () => {
    const name = 'Sample family (Raman & Hale)';
    if (tree.id && !Object.keys(S.people).length) await api.renameTree(tree.id, name);
    else await openTree(await api.createTree(name));
    tree.name = name;
    const me = loadSample();
    setSelf(me);
    ui.selected = me;
    renderAll();
    fitSoon();
  }),
);
$('#welcome-import').addEventListener('click', pickAndImport);
$('#welcome-trees').addEventListener('click', openTrees);

// The "scroll to zoom" tip goes away once someone has moved the tree, and stays away.
const hint = $('.hint-line');
svg.addEventListener('pointerdown', () => {
  if (!L.hintSeen) setSetting('hintSeen', true);
  hint.hidden = true;
}, { once: true });

let fitTimer = null;
window.addEventListener('resize', () => {
  clearTimeout(fitTimer);
  fitTimer = setTimeout(() => {
    viewport.fit(ui.pos);
    renderFinder(); // the name in the search box may fit differently now
  }, 200);
});

/* ---------------- start ---------------- */

if (/Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)) {
  document.querySelectorAll('kbd').forEach((k) => (k.textContent = k.textContent.replace(/^Ctrl/, '⌘')));
  document.querySelectorAll('[title*="Ctrl"]').forEach((el) => (el.title = el.title.replace(/Ctrl\+/g, '⌘')));
}

(async () => {
  try {
    await loadLocal();
    if (isDesktop) appVersion = await T.app.getVersion();
    setAppVersion(appVersion);
    $('#menu-ver').textContent = appVersion === 'web preview' ? '' : `v${appVersion}`;
    autoCheckSoon();
    applyTextSize();
    if (L.hintSeen) hint.hidden = true;
    statusEl.textContent = savedText;
    const startup = await api.startupFile();
    if (startup) {
      await safely(() => importFile(startup));
      if (tree.id) return; // otherwise (they cancelled) open their last tree as usual
    }
    const trees = await api.listTrees();
    const last = trees.find((t) => t.id === L.lastTree) || trees[0];
    if (last) await show(last.id);
    else renderAll();
  } catch (e) {
    console.error('Could not start', e);
    renderAll();
    toast(`Couldn’t open your family tree: ${e?.message || e}`, true);
  }
})();

// expose for debugging in the browser console
window.vamsam = { S, L, tree, flush, api, importFile };
