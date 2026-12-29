import {
  S, L, tree, P, openTree, closeTree, loadLocal, setSetting, selfId, setSelf, onStatus, mutate,
  undo, redo, canUndo, canRedo, flush, fullName, yearsLabel, computeSides, auntsUnclesOf, ancestorsOf, descendantsOf,
  partnersOf, newPerson, setAppVersion, parentsOf, childrenOf, siblingsOf, coChildren, shortName,
  loneParentFixes, applyParentFixes, familySide, sideView, lookup, fatherMother, withRows, ancestorsHiddenBy, linksOfUnion, lineTo, cutFamilies, openedBy,
} from './model.js';
import { planMerge, applyMerge, joinChoices, tellApart, show as showValue } from './merge.js';
import { api, isDesktop, filterRows } from './store.js';
import { computeLayout } from './layout.js';
import { drawTree, makeViewport, esc, REL, resetNameWidths, INK, SEAL, GEN_NAMES } from './tree.js';
import { renderPanel } from './panel.js';
import { relate } from './kinship.js';
import { openAdd } from './add.js';
import { openAddMany } from './addmany.js';
import { openConnect } from './connect.js';
import { loadSample } from './sample.js';
import { dateInputs, readDate, daysUntil, ageOn, dayMonth, isApprox } from './dates.js';
import { personStatus, starBirthday, starNames, fitPanelText } from './panel.js';
import { NAKSHATRAS, TAMIL_MONTHS, amavasaiDays, deathTithi, nextTithiDay, tithiName } from './astro.js';
import { openTamilKeyboard, closeTamilKeyboard, tamilKeyboardTarget } from './tamilkb.js';
import { formatBytes, totalMediaBytes, mediaUrl } from './media.js';
import { openTutorial } from './tutorial.js';
import { openPoster } from './poster.js';

const $ = (s) => document.querySelector(s);
// from: who everyone is compared with (null = you). side: '' | 'dad' | 'mum', a filter on one person's family.
// sideOf: whose family the side filter shows. Picking someone moves it to them; adding people leaves it
// where it is, and a tap on empty space (or "Both sides") lets it go.
// opened: families brought in through an open lotus, [{ union, dir }], until the filter is turned off or changed.
const ui = { selected: null, view: 'everyone', pos: new Map(), from: null, side: '', sideOf: null, opened: [] };
/** Who relationships are worked out from: the person picked in "related to", else you. */
const fromId = () => (ui.from && P(ui.from) ? ui.from : selfId());
const T = window.__TAURI__;
// platform alone is enough on a real Mac; userAgent covers WebViews and tests that only spoof UA
const IS_MAC = /Mac|iPhone|iPad/.test(`${navigator.platform || ''} ${navigator.userAgent || ''}`);
const MOD = IS_MAC ? '⌘' : 'Ctrl';

const svg = $('#tree');
const world = $('#world');
const viewport = makeViewport(svg, world, {
  onTap: (id) => openDetails(id),
  onDoubleTap: (id) => openDetails(id, true),
  onAddFamily: (kind, id) => addRelative(kind, id),
  onEmptyTap: () => clearSide(),
  onUnfold: (id) => toggleFold(id),
  onBud: (union) => openBud(union),
  onBloom: (union, dir) => openBloom(union, dir),
  onView: () => drawMinimap(),
  bounds: () => treeBounds(),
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

// Enter in a dialog's text box means OK. Without this the form's first button (Cancel) is its
// default, so Enter in "Rename tree" or a password box quietly cancelled.
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || e.defaultPrevented || e.isComposing || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return;
  const el = e.target;
  if (el instanceof HTMLInputElement && el.type === 'checkbox' && el.closest('dialog form')) return e.preventDefault(); // ticking is Space; Enter must not cancel
  if (!(el instanceof HTMLInputElement) || !['radio', 'text', 'password', 'search', 'email', 'tel', 'number', 'url'].includes(el.type)) return;
  if (el.getAttribute('aria-expanded') === 'true') return; // a suggestion list handles its own Enter
  const ok = el.closest('dialog form')?.querySelector('button.primary:not([type=button])');
  if (!ok || ok.disabled) return;
  e.preventDefault();
  ok.click();
});

// A tree has the name saved in it, which goes along in every shared file, and it can have your own
// name for it, kept in this computer's settings: files never carry it, and never change it.
const nameOf = (t) => (L.nameByTree || {})[t.id] || t.name || 'Family tree';
function setOwnName(id, name) {
  const all = { ...(L.nameByTree || {}) };
  if (name) all[id] = name;
  else delete all[id];
  setSetting('nameByTree', all);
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
    const { people } = sideView(b, ui.side);
    out = new Set([...out].filter((id) => people.has(id)));
  }
  // however it is filtered, the line from there to you stays, without everyone else along it
  const about = ui.side && b ? b : sel;
  const filtered = !!ui.side || ui.view !== 'everyone';
  if (about && selfId() && filtered) for (const id of lineTo(selfId(), out, about)) out.add(id);
  if (!filtered) ui.opened = [];
  // again until no more come in: one opened family can hang from another opened after it
  for (let n = -1; n !== out.size; ) {
    n = out.size;
    for (const { union, dir } of ui.opened) for (const id of openedBy(out, union, dir)) out.add(id);
  }
  ui.blooms = filtered ? cutFamilies(out) : null;
  hideAncestors(out);
  // folded branches: their people stay out of the drawing, counted on a "+N" under who holds them
  ui.foldCounts = new Map();
  for (const f of foldsHere()) {
    if (!out.has(f)) continue;
    let n = 0;
    for (const id of hiddenBy(f)) if (out.delete(id)) n++;
    if (n) ui.foldCounts.set(f, n);
    if (!out.has(ui.selected) && hiddenBy(f).has(ui.selected)) ui.selected = f; // picked, then folded away
  }
  return out;
}

/* ---------------- folding a branch away ---------------- */
// For big trees: someone's children, grandchildren and their husbands and wives can be folded
// away under them, and shown again with a click. Remembered per tree on this computer.

const foldsHere = () => new Set(((L.foldByTree || {})[tree.id] || []).filter((id) => P(id)));
/** Who folding `id` hides: their descendants, and partners who only belong through them. */
function hiddenBy(id) {
  const desc = descendantsOf([id]);
  desc.delete(id);
  const out = new Set(desc);
  for (const d of desc)
    for (const { id: q } of partnersOf(d)) {
      if (q === id || desc.has(q) || parentsOf(q).length) continue; // has a family of their own here
      if (partnersOf(q).some((x) => x.id !== id && !desc.has(x.id))) continue;
      out.add(q);
    }
  return out;
}
function setFolds(set) {
  setSetting('foldByTree', { ...(L.foldByTree || {}), [tree.id]: [...set] });
}
function toggleFold(id) {
  const f = foldsHere();
  if (f.has(id)) f.delete(id);
  else {
    if (!hiddenBy(id).size) return;
    f.add(id);
    if (hiddenBy(id).has(ui.selected)) ui.selected = id;
    toast(`${shortName(P(id))}’s branch is folded away for now. Nobody is deleted: click the + number under them to bring it back.`);
  }
  setFolds(f);
  renderAll();
}
/** Someone picked who is inside a folded branch: that branch opens. */
function revealPerson(id) {
  const f = foldsHere();
  let changed = false;
  for (const x of [...f]) if (hiddenBy(x).has(id)) f.delete(x), (changed = true);
  if (changed) setFolds(f);
  return changed;
}

/* ---------------- not showing someone's ancestors ---------------- */
// Someone's parents, grandparents and so on can be put away; a lotus bud stands where they were and
// brings them back. A choice of whoever uses this computer: kept in its settings, never in the
// tree, so it isn't shared, merged, or seen by relatives.

const budsHere = () => ((L.noAncestorsByTree || {})[tree.id] || []).filter((id) => P(id));
const everyone = () => new Set(Object.keys(S.people));
function setBuds(list) {
  setSetting('noAncestorsByTree', { ...(L.noAncestorsByTree || {}), [tree.id]: [...new Set(list)] });
}
/** Takes the hidden ancestors out of `out`, noting which couples get a lotus bud in their place. */
function hideAncestors(out) {
  ui.buds = new Map();
  const list = budsHere();
  if (!list.length) return;
  const all = new Set(out);
  const { hidden, owners } = ancestorsHiddenBy(list, all, selfId());
  if (!hidden.size) return;
  for (const id of hidden) out.delete(id);
  if (hidden.has(ui.selected)) ui.selected = owners.find((id) => out.has(id)) || selfId(); // picked, then put away
  const up = new Map(owners.map((id) => [id, ancestorsOf(id)]));
  for (const l of Object.values(S.links)) {
    const u = S.unions[l.union];
    if (!u || !out.has(l.child) || ui.buds.has(u.id)) continue;
    if (!u.partners.some((p) => hidden.has(p)) || u.partners.some((p) => out.has(p))) continue;
    const by = owners.filter((id) => u.partners.some((p) => p !== id && up.get(id).has(p)));
    if (!by.length) continue;
    const names = by.map((id) => `${shortName(P(id))}’s`).join(' and ');
    ui.buds.set(u.id, { by, names, count: ancestorsHiddenBy(by, all, selfId()).hidden.size });
  }
}
function toggleAncestors(id) {
  const list = budsHere();
  if (list.includes(id)) {
    setBuds(list.filter((x) => x !== id));
    toast(`${shortName(P(id))}’s ancestors are showing again.`);
  } else {
    if (!ancestorsHiddenBy([id], everyone(), selfId()).hidden.size) return;
    setBuds([...list, id]);
    toast(`${shortName(P(id))}’s ancestors are hidden, only on this computer. Untick the box or click the lotus bud to show them.`);
  }
  renderAll();
  $('#panel [data-act="ancestors"]')?.focus({ preventScroll: true }); // the panel was redrawn: stay on the box
}
/** A lotus bud was clicked: the ancestors it stands for come back. */
function openBud(union) {
  const { by, names } = ui.buds?.get(union) || {};
  if (!by) return;
  setBuds(budsHere().filter((id) => !by.includes(id)));
  toast(`${names} ancestors are showing again.`);
  renderAll();
}
/** An open lotus was clicked: the parents or children the filter left out there show, for now. */
function openBloom(union, dir) {
  const left = ui.blooms?.get(union)?.[dir];
  if (!left?.length) return;
  for (const id of left) revealPerson(id), revealAncestor(id); // also when folded or put away
  ui.opened.push({ union, dir });
  // whoever the lotus belonged to stays where they were on screen
  const near = dir === 'up' ? linksOfUnion(union).map((l) => l.child) : S.unions[union].partners;
  ui.hold = near.find((id) => ui.pos.has(id));
  renderAll();
  ui.hold = null;
}
/** Someone picked who is hidden behind a lotus bud: that bud opens. */
function revealAncestor(id) {
  let list = budsHere();
  const hides = (l) => lookup(() => ancestorsHiddenBy(l, everyone(), selfId()).hidden.has(id));
  if (!list.length || !hides(list)) return false;
  list = list.filter((x) => !hides([x]));
  setBuds(hides(list) ? [] : list);
  return true;
}

/**
 * Whose Dad's/Mum's side the filter shows: while it is on, whoever was picked last; otherwise
 * whoever is selected (you, if no one is).
 */
const sideBase = () =>
  ui.side && P(ui.sideOf) ? ui.sideOf : ui.selected && P(ui.selected) ? ui.selected : selfId();

/** Turns the side filter off (a tap on empty space). */
function clearSide() {
  if (!ui.side) return;
  const who = sideBase();
  ui.side = '';
  ui.opened = [];
  ui.sideOf = null;
  renderAll();
  stayWith(who);
}
/** A filter was turned off: everyone is back, and the view stays on whoever it was about. */
function stayWith(id) {
  const p = ui.pos.get(id);
  if (p) viewport.centerOn(p.x, p.y);
  else fitSoon();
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
  for (const p of Object.values(S.people)) parts.push(p.gender || ''); // sides go by it, also through people not shown
  for (const u of Object.values(S.unions)) parts.push(u.id, u.partners.join('+'), u.status || '');
  for (const l of Object.values(S.links)) parts.push(l.child, l.union, l.type);
  return parts.join('|');
}
function renderTree() {
  return lookup(drawNow);
}
function drawNow() {
  searchCache.clear(); // names, links or details may have changed
  const self = selfId();
  const vis = visibleSet();
  const root = self && vis.has(self) ? self : ui.selected;
  const key = layoutKey(vis, root);
  const before = ui.pos;
  if (key !== layoutMemo.key || !layoutMemo.pos) layoutMemo = { key, pos: computeLayout(vis, root) };
  ui.pos = layoutMemo.pos;
  if (before !== ui.pos && before.size) {
    // the tree was re-arranged (someone picked, a filter, an edit): whoever is being looked at
    // stays on the same spot on screen at the same size, instead of the view jumping
    const a = [ui.hold, ui.selected, ui.anchor, self, ...ui.pos.keys()].find((id) => id && before.has(id) && ui.pos.has(id));
    if (a) {
      const o = before.get(a);
      const n = ui.pos.get(a);
      if (o.x !== n.x || o.y !== n.y) viewport.shift(o.x - n.x, o.y - n.y);
    }
  }
  ui.anchor = ui.selected;
  const sides = computeSides(self);
  ui.sides = sides;
  const from = fromId();
  const rel = from && ui.selected ? relate(from, ui.selected, from === self) : null;
  const close = closeFamily(ui.selected);
  drawTree(world, { easy: !!L.easySee, folded: ui.foldCounts, buds: ui.buds, blooms: ui.blooms, pos: ui.pos, selfId: self, selectedId: ui.selected, fromId: from !== self ? from : null, path: rel?.path || [], sides, rel: close });
  renderRelKey(close, (rel?.path || []).length > 1);
  drawMinimap();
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
  const wasOn = samePerson && $('#panel').contains(document.activeElement) ? document.activeElement.id : '';
  lookup(() => renderPanel($('#panel'), ui.selected, {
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
    onSetSelf: guideAfterThisIsMe,
    onFold: toggleFold,
    onAddMany: addSeveral,
    onConnect: connectPeople,
    onAncestors: toggleAncestors,
    ancestorInfo: (() => {
      const id = ui.selected;
      if (!id || !P(id)) return null;
      const { hidden } = ancestorsHiddenBy([id], everyone(), selfId());
      if (budsHere().includes(id)) return hidden.size ? { off: true, count: hidden.size } : null;
      const count = [...hidden].filter((x) => ui.pos.has(x)).length;
      return count ? { off: false, count } : null;
    })(),
    foldInfo: (() => {
      const id = ui.selected;
      if (!id || !P(id)) return null;
      const folded = foldsHere().has(id);
      // same count the tree’s "+N" uses: people actually hidden from (or removable from) this view
      const count = folded
        ? ui.foldCounts?.get(id) || 0
        : [...hiddenBy(id)].filter((x) => ui.pos.has(x)).length;
      return count ? { folded, count } : null;
    })(),
    confirm: confirmBox,
    toast,
  }));
  fitPanelText($('#panel'));
  if (!samePerson) $('#panel').scrollTop = 0; // someone new: start at their name
  // someone going through the boxes with the keyboard stays on the one they were on
  if (wasOn && !$('#panel').contains(document.activeElement)) document.getElementById(wasOn)?.focus({ preventScroll: true });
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
    inp.title = sp ? `${fullName(sp)} — find someone (${MOD}+F)` : `Find someone (${MOD}+F)`;
    // a long name gets a slightly smaller font rather than being cut off
    inp.style.fontSize = '';
    const over = () => inp.scrollWidth > inp.clientWidth + 1;
    if (over()) inp.style.fontSize = '12.5px';
    // still too long (narrow window): keep the family name, shorten the given name to its initial
    if (over() && sp.given && sp.family) inp.value = `${sp.given[0]}. ${sp.family}`;
    // still too long: just the given name, then a smaller size (the full name is on hover)
    if (over() && sp.given) inp.value = sp.given;
    if (over()) inp.style.fontSize = '11.5px';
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
  // whose sides these are, in its own label that can shorten, so a long name can't push the buttons off
  let whoEl = $('#side-whose');
  if (!whoEl) {
    whoEl = document.createElement('span');
    whoEl.id = 'side-whose';
    whoEl.className = 'side-whose';
    $('#side-pills').prepend(whoEl);
  }
  whoEl.hidden = !whose;
  whoEl.textContent = whose ? `${shortName(P(base))}’s` : '';
  whoEl.title = whose ? `The sides of ${fullName(P(base))}’s family` : '';
  $('#side-pills').querySelectorAll('[data-side]').forEach((b) => {
    const s = b.dataset.side;
    const missing = (s === 'dad' && !father) || (s === 'mum' && !mother);
    b.setAttribute('aria-pressed', String(s === ui.side));
    b.classList.toggle('is-missing', missing);
    b.title = missing
      ? `${mine ? 'Your' : whose} ${s === 'dad' ? 'father' : 'mother'} isn’t in the tree yet`
      : s && s === ui.side
        ? 'Click someone to see this side of their family. Click empty space (or press Esc) to see everyone.'
        : '';
    b.textContent = s ? `${s === 'dad' ? 'Dad’s' : 'Mum’s'} side` : 'Both sides';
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
  $('#tree-name').textContent = nameOf(tree);
  document.title = tree.name ? `${nameOf(tree)} — Vamsam` : 'Vamsam';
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
  document.title = tree.name ? `${nameOf(tree)} — Vamsam` : 'Vamsam';
  $('#tree-name').textContent = nameOf(tree);
  $('#welcome-lede').textContent = tree.id
    ? `Start “${nameOf(tree)}” by adding yourself. Then add parents, siblings, partners and children.`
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

/** Someone was clicked: their details show, also when the panel had been closed. */
function openDetails(id, center = false) {
  if (L.panelClosed) setPanelClosed(false);
  select(id, center);
}

function select(id, center = false) {
  if (!P(id)) return;
  if (revealPerson(id)) center = true; // they were inside a folded branch
  if (revealAncestor(id)) center = true; // or behind a lotus bud
  ui.selected = id;
  // with Dad's / Mum's side on, picking someone shows that side of *their* family
  const moved = ui.side && ui.sideOf !== id;
  if (moved) ui.sideOf = id;
  renderAll();
  if (moved) sideMissing();
  const p = ui.pos.get(id);
  if (!p) return;
  if (center) viewport.centerOn(p.x, p.y);
  else keepClear(id);
}

/** Says why so few people are left when that parent isn't in the tree. */
function sideMissing() {
  if (!ui.side) return;
  const f = sideBase();
  const { parent } = familySide(f, ui.side);
  if (!parent) toast(`${f === selfId() ? 'Your' : `${shortName(P(f))}’s`} ${ui.side === 'dad' ? 'father' : 'mother'} isn’t in the tree yet, so only ${f === selfId() ? 'you, your brothers & sisters' : 'they, their brothers & sisters'} and children are shown.`);
}

/** Someone picked under the buttons, the map or the bars over the tree is brought into the open. */
function keepClear(id) {
  const p = ui.pos.get(id);
  const at = p && viewport.toView(p.x, p.y);
  if (!at) return;
  const box = svg.getBoundingClientRect();
  const z = box.width / (svg.clientWidth || box.width) || 1;
  const k = viewport.view().k;
  const r = 44 * k; // the circle and its wash
  const me = { l: box.left + (at.x - r) * z, r: box.left + (at.x + r) * z, t: box.top + (at.y - r) * z, b: box.top + (at.y + r) * z };
  const covers = [...document.querySelectorAll('.stage .zoom, .stage .minimap, .stage .legend-box, .stage-top > *, .panel-open')]
    .filter((e) => !e.hidden && e.offsetParent)
    .map((e) => e.getBoundingClientRect())
    .some((c) => c.left < me.r && c.right > me.l && c.top < me.b && c.bottom > me.t);
  const off = me.l < box.left || me.r > box.right || me.t < box.top || me.b > box.bottom;
  if (covers || off) viewport.centerOn(p.x, p.y);
}

/* ---------------- overview map ---------------- */
// A small map of the whole family in the corner, with a frame showing the part on screen. It
// appears only when some of the family is out of view. Click or drag on it to move there.
const mini = $('#minimap');
const miniC = $('#minimap-c');
let miniFrame = null;
// The lands, roads and towns are slow to draw and don't change while the tree only moves, so they
// are kept as pictures, wider than the map, and slid along under the frame.
let miniLayers = null;
let miniScale = 0; // the scale the map was last drawn at
const PARCH = '#f3ecdc';

/** The overview map's lands, and its roads and towns, as two pictures (see `miniLayers`). */
function miniPictures({ pos, sides, s, ox, oy, R, W, H, IN, dpr, big, follow }) {
  const key = [s, oy, R, W, H, dpr].join();
  const m = miniLayers;
  const left = m ? ox - m.ox : 0; // where the kept pictures would start on the map
  if (m && m.pos === pos && m.sides === sides && m.key === key && left <= IN.l && left + m.wide >= IN.r) return m;
  // room to slide each way, except while zooming, when the pictures only last one step
  const spare = follow && miniScale === s ? W : 0;
  miniScale = s;
  const wide = W + spare * 2;
  const picture = () => {
    const el = document.createElement('canvas');
    el.width = Math.round(wide * dpr);
    el.height = Math.round(H * dpr);
    const x = el.getContext('2d');
    x.setTransform(dpr, 0, 0, dpr, 0, 0);
    return [el, x];
  };
  const startX = ox + Math.round(spare * dpr) / dpr;
  const X = (x) => x * s + startX;
  const Y = (y) => y * s + oy;
  const kidsOf = new Map(); // union → its children on the map
  for (const l of Object.values(S.links)) if (pos.has(l.child)) (kidsOf.get(l.union) || kidsOf.set(l.union, []).get(l.union)).push(l.child);
  const [lands, landsC] = picture();
  const [roads, roadsC] = picture();
  let c = landsC;
  const groups = new Map();
  for (const [id, p] of pos) {
    const k = sides.get(id) || 'in';
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push([id, p]);
  }
  const ties = [];
  for (const u of Object.values(S.unions)) {
    const ps = u.partners.filter((p) => pos.has(p));
    if (ps.length === 2) ties.push([ps[0], ps[1]]);
    for (const child of kidsOf.get(u.id) || []) for (const p of ps) ties.push([p, child]);
  }
  const land = document.createElement('canvas');
  land.width = lands.width;
  land.height = lands.height;
  const lc = land.getContext('2d');
  lc.setTransform(dpr, 0, 0, dpr, 0, 0);
  const blob = (k, list, r, color) => {
    lc.fillStyle = color;
    lc.strokeStyle = color;
    lc.lineCap = 'round';
    lc.lineWidth = r * 1.5;
    lc.beginPath();
    for (const [a, b2] of ties) {
      if ((sides.get(a) || 'in') !== k || (sides.get(b2) || 'in') !== k) continue;
      const pa = pos.get(a), pb = pos.get(b2);
      lc.moveTo(X(pa.x), Y(pa.y));
      lc.lineTo(X(pb.x), Y(pb.y));
    }
    lc.stroke();
    lc.beginPath();
    for (const [, p] of list) lc.moveTo(X(p.x) + r, Y(p.y)), lc.arc(X(p.x), Y(p.y), r, 0, 7);
    lc.fill();
  };
  const LAND = { p: '#6f6432', m: '#2f5f86', c: '#9a4f2a', in: '#8C867B' };
  for (const k of ['in', 'm', 'p', 'c']) {
    const list = groups.get(k);
    if (!list) continue;
    // one soft fill, then a thin coast ring — enough to read as land without heavy contouring
    lc.clearRect(0, 0, wide, H);
    blob(k, list, R, LAND[k]);
    c.globalAlpha = 0.2;
    c.drawImage(land, 0, 0, land.width / dpr, land.height / dpr);
    lc.clearRect(0, 0, wide, H);
    blob(k, list, R + 1.2, LAND[k]);
    lc.globalCompositeOperation = 'destination-out';
    blob(k, list, R - 0.6, '#000');
    lc.globalCompositeOperation = 'source-over';
    c.globalAlpha = 0.42;
    c.drawImage(land, 0, 0, land.width / dpr, land.height / dpr);
    c.globalAlpha = 1;
  }

  c = roadsC;
  // roads: partner ties and a quiet curve down to each child — clearer than the old faint stroke
  c.lineWidth = big ? 1.1 : 0.95;
  c.lineCap = 'round';
  c.lineJoin = 'round';
  c.strokeStyle = 'rgba(60,45,25,0.5)';
  c.beginPath();
  for (const u of Object.values(S.unions)) {
    const ps = u.partners.filter((p) => pos.has(p)).map((p) => pos.get(p));
    const kids = (kidsOf.get(u.id) || []).map((id) => pos.get(id));
    if (ps.length === 2) c.moveTo(X(ps[0].x), Y(ps[0].y)), c.lineTo(X(ps[1].x), Y(ps[1].y));
    if (!kids.length || !ps.length) continue;
    const sx = ps.reduce((a, p) => a + p.x, 0) / ps.length;
    const sy = ps[0].y;
    for (const k of kids) {
      const midY = (Y(sy) + Y(k.y)) / 2;
      c.moveTo(X(sx), Y(sy));
      c.bezierCurveTo(X(sx), midY, X(k.x), midY, X(k.x), Y(k.y));
    }
  }
  c.stroke();

  // towns: everyone is a small dot in their side's ink
  for (const [id, p] of pos) {
    c.beginPath();
    c.arc(X(p.x), Y(p.y), big ? 2.2 : 1.8, 0, 7);
    c.fillStyle = INK[sides.get(id) || 'in'];
    c.fill();
    c.strokeStyle = 'rgba(243,236,220,0.7)';
    c.lineWidth = 0.7;
    c.stroke();
  }

  return (miniLayers = { pos, sides, key, ox: startX, wide, lands, roads });
}

/** Draws the overview map: like a map in a game, the family's sides are lands, generations are rows. */
function drawMinimap() {
  if (!mini || $('#shell').hidden) return;
  const pos = ui.pos;
  const v = viewport.view();
  if (!pos.size || !v.width) return (mini.hidden = true);
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const p of pos.values()) (x0 = Math.min(x0, p.x)), (x1 = Math.max(x1, p.x)), (y0 = Math.min(y0, p.y)), (y1 = Math.max(y1, p.y));
  x0 -= 90, x1 += 90, y0 -= 110, y1 += 130;
  const vx0 = -v.tx / v.k, vy0 = -v.ty / v.k, vx1 = (v.width - v.tx) / v.k, vy1 = (v.height - v.ty) / v.k;
  const allIn = x0 + 20 >= vx0 && x1 - 20 <= vx1 && y0 + 20 >= vy0 && y1 - 20 <= vy1;
  mini.hidden = allIn || pos.size < 8 || v.width < 640;
  if (mini.hidden) return;
  const big = !!L.bigMap && v.width > 720;
  mini.classList.toggle('big', big);
  const W = big ? 420 : 290;
  const innerW = W - 24;
  // a family much wider than the screen: the map follows you, showing about two and a half screens
  // around the view in detail, with a bar along the bottom for where that is in the whole family
  const fitS = innerW / (x1 - x0);
  const followS = innerW / ((v.width / v.k) * 2.5);
  const follow = fitS < followS * 0.85;
  let s = follow ? followS : fitS;
  const maxH = big ? 320 : 200;
  const strip = follow ? 12 : 0;
  // tall enough for the whole family's height at this scale, within limits
  const want = (y1 - y0) * s + 34 + strip;
  const H = Math.round(Math.max(big ? 130 : 96, Math.min(maxH, want)));
  if (want > maxH) s = Math.min(s, (maxH - 34 - strip) / (y1 - y0));
  if (miniC.style.height !== `${H}px` || miniC.style.width !== `${W}px`) (miniC.style.width = `${W}px`), (miniC.style.height = `${H}px`);
  const dpr = window.devicePixelRatio || 1;
  if (miniC.width !== Math.round(W * dpr) || miniC.height !== Math.round(H * dpr)) (miniC.width = Math.round(W * dpr)), (miniC.height = Math.round(H * dpr));
  // the land sits inside a border, with a strip at the top for the title
  const IN = { l: 12, r: W - 12, t: 24, b: H - 10 - strip };
  let ox = (IN.l + IN.r) / 2 - ((follow ? (vx0 + vx1) / 2 : (x0 + x1) / 2)) * s;
  if (follow) ox = Math.min(IN.l - x0 * s, Math.max(IN.r - x1 * s, ox)); // no empty sea past the family's ends
  ox = Math.round(ox * dpr) / dpr; // whole pixels, so the kept pictures stay sharp
  const oy = (IN.t + IN.b) / 2 - ((y0 + y1) / 2) * s;
  miniFrame = { s, ox, oy, strip: follow ? { y: IN.b + 4, x0, x1, l: IN.l, r: IN.r } : null };
  const X = (x) => x * s + ox;
  const Y = (y) => y * s + oy;
  const c = miniC.getContext('2d');
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.clearRect(0, 0, W, H);
  const serif = getComputedStyle(document.body).getPropertyValue('--mincho') || 'Georgia, serif';
  // small writing on the map is in the plain face: it stays readable at map sizes
  const sans = getComputedStyle(document.body).getPropertyValue('--gothic') || 'Segoe UI, sans-serif';

  // parchment, darker towards the edges, with faint lines of longitude and latitude
  c.fillStyle = PARCH;
  c.fillRect(0, 0, W, H);
  const g = c.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.3, W / 2, H / 2, Math.max(W, H) * 0.75);
  g.addColorStop(0, 'rgba(120,90,50,0)');
  g.addColorStop(1, 'rgba(120,90,50,0.16)');
  c.fillStyle = g;
  c.fillRect(0, 0, W, H);
  c.strokeStyle = 'rgba(110,80,40,0.07)';
  c.lineWidth = 0.6;
  c.beginPath();
  for (let gx = IN.l + 18; gx < IN.r; gx += 24) c.moveTo(gx, IN.t), c.lineTo(gx, IN.b);
  for (let gy = IN.t + 18; gy < IN.b; gy += 24) c.moveTo(IN.l, gy), c.lineTo(IN.r, gy);
  c.stroke();

  c.save();
  c.beginPath();
  c.rect(IN.l, IN.t - 2, IN.r - IN.l, IN.b - IN.t + 2);
  c.clip();
  // lands: each side of the family is a soft territory. Each person is a patch of land, and
  // ties inside a side (partners, parents and children) are joined, so a branch reads as one
  // country. Side colours stay; the Key already names them — no "Dad’s side" labels on the map.
  const sides = ui.sides || new Map();
  const rowsY = [...new Set([...pos.values()].map((p) => Math.round(p.y)))].sort((a, b) => a - b);
  const rowGap = rowsY.length > 1 ? (rowsY[1] - rowsY[0]) * s : 60;
  const R = Math.max(5, Math.min(18, rowGap * 0.42, 95 * s));
  const layers = miniPictures({ pos, sides, s, ox, oy, R, W, H, IN, dpr, big, follow });
  const lay = (pic) => c.drawImage(pic, ox - layers.ox, 0, pic.width / dpr, pic.height / dpr);
  lay(layers.lands);

  const taken = []; // places already written on, so later names go elsewhere
  // generations: dotted rows, named from where you stand
  const self = selfId();
  const rows = rowsY;
  const selfRow = pos.has(self) ? rows.indexOf(Math.round(pos.get(self).y)) : -1;
  const gap = rows.length > 1 ? (Y(rows[1]) - Y(rows[0])) : 99;
  c.setLineDash([1.5, 3]);
  c.strokeStyle = 'rgba(80,60,30,0.22)';
  c.lineWidth = 0.7;
  c.font = `500 ${big ? 11 : 10}px ${sans}`;
  c.textBaseline = 'bottom';
  rows.forEach((ry, i) => {
    const yy = Y(ry) - R - 2;
    c.beginPath();
    c.moveTo(IN.l + 2, yy);
    c.lineTo(IN.r - 2, yy);
    c.stroke();
    if (gap >= 16 && selfRow >= 0 && yy - 10 > IN.t) {
      const name = GEN_NAMES[i - selfRow];
      if (name) {
        c.lineWidth = 3.5;
        c.strokeStyle = PARCH;
        c.strokeText(name, IN.l + 3, yy - 0.5);
        c.fillStyle = 'rgba(60,45,25,0.85)';
        c.fillText(name, IN.l + 3, yy - 0.5);
        taken.push({ x: IN.l + 2, y: yy - 13, w: c.measureText(name).width + 4, h: 13 });
      }
    }
  });
  c.setLineDash([]);

  lay(layers.roads);

  // pins only: you and whoever is picked. Side names stay off the map (the Key covers them).
  const halo = (text, x, y) => {
    c.lineWidth = 4;
    c.strokeStyle = PARCH;
    c.lineJoin = 'round';
    c.strokeText(text, x, y);
    c.fillText(text, x, y);
  };
  const pin = (id, text) => {
    const p = pos.get(id);
    if (!p) return;
    const px = X(p.x), py = Y(p.y);
    c.fillStyle = SEAL;
    c.beginPath();
    c.moveTo(px, py - 1);
    c.arc(px, py - 7, 3.6, Math.PI * 0.8, Math.PI * 2.2);
    c.closePath();
    c.fill();
    c.fillStyle = PARCH;
    c.beginPath();
    c.arc(px, py - 7, 1.3, 0, 7);
    c.fill();
    c.font = `700 ${big ? 12.5 : 11.5}px ${sans}`;
    c.textAlign = 'left';
    c.textBaseline = 'middle';
    const w = c.measureText(text).width;
    const tx = px + 6 + w < IN.r ? px + 6 : px - 6 - w;
    c.fillStyle = SEAL;
    halo(text, tx, py - 8);
    taken.push({ x: Math.min(px - 5, tx) - 1, y: py - 16, w: w + 12, h: 16 });
  };
  if (ui.selected && ui.selected !== self) pin(ui.selected, shortName(P(ui.selected)));
  if (self) pin(self, 'You');

  // the part on screen: mist outside it, red corner brackets around it
  const fx = Math.max(IN.l, X(vx0)), fy = Math.max(IN.t, Y(vy0)), fx1 = Math.min(IN.r, X(vx1)), fy1 = Math.min(IN.b, Y(vy1));
  c.fillStyle = 'rgba(60,45,25,0.10)';
  c.beginPath();
  c.rect(IN.l, IN.t, IN.r - IN.l, IN.b - IN.t);
  if (fx1 > fx && fy1 > fy) c.rect(fx1, fy, fx - fx1, fy1 - fy); // a hole, wound the other way
  c.fill('evenodd');
  if (fx1 > fx && fy1 > fy) {
    const L2 = Math.min(9, (fx1 - fx) / 3, (fy1 - fy) / 3);
    c.strokeStyle = SEAL;
    c.lineWidth = 1.6;
    c.beginPath();
    for (const [ax, ay, dx, dy] of [[fx, fy, 1, 1], [fx1, fy, -1, 1], [fx, fy1, 1, -1], [fx1, fy1, -1, -1]]) {
      c.moveTo(ax + dx * L2, ay);
      c.lineTo(ax, ay);
      c.lineTo(ax, ay + dy * L2);
    }
    c.stroke();
    c.strokeStyle = 'rgba(184,50,30,0.35)';
    c.lineWidth = 0.7;
    c.strokeRect(fx, fy, fx1 - fx, fy1 - fy);
  }

  c.restore();

  // where this part sits in the whole family: a bar, with the map's stretch and the screen marked
  if (follow) {
    const sy = IN.b + 5;
    const bx = (x) => IN.l + ((x - x0) / (x1 - x0)) * (IN.r - IN.l);
    c.fillStyle = 'rgba(60,45,25,0.12)';
    c.fillRect(IN.l, sy, IN.r - IN.l, 5);
    // little ticks where there are people, so the bar shows where the family is thick or thin
    c.fillStyle = 'rgba(60,45,25,0.35)';
    for (const p of pos.values()) c.fillRect(bx(p.x), sy + 1, 0.8, 3);
    const mx0 = (IN.l - ox) / s, mx1 = (IN.r - ox) / s;
    c.strokeStyle = 'rgba(60,45,25,0.7)';
    c.lineWidth = 0.8;
    c.strokeRect(bx(mx0), sy - 0.5, bx(mx1) - bx(mx0), 6);
    c.fillStyle = SEAL;
    c.fillRect(bx(Math.max(x0, vx0)), sy, Math.max(2, bx(Math.min(x1, vx1)) - bx(Math.max(x0, vx0))), 5);
  }

  // compass: elders to the north
  const cx = IN.r - 12, cy = IN.t + 13;
  c.fillStyle = 'rgba(60,45,25,0.55)';
  c.beginPath();
  c.moveTo(cx, cy - 9); c.lineTo(cx + 2.4, cy); c.lineTo(cx, cy + 9); c.lineTo(cx - 2.4, cy); c.closePath();
  c.moveTo(cx - 9, cy); c.lineTo(cx, cy - 2); c.lineTo(cx + 9, cy); c.lineTo(cx, cy + 2); c.closePath();
  c.fill();
  c.fillStyle = SEAL;
  c.beginPath();
  c.moveTo(cx, cy - 9); c.lineTo(cx + 2.4, cy); c.lineTo(cx - 2.4, cy); c.closePath();
  c.fill();
  c.beginPath();
  c.arc(cx, cy, 6, 0, 7);
  c.strokeStyle = 'rgba(60,45,25,0.35)';
  c.lineWidth = 0.6;
  c.stroke();

  // title cartouche and a double border, like an old map
  c.textAlign = 'left';
  c.textBaseline = 'middle';
  c.font = `600 ${big ? 11 : 9.5}px ${serif}`;
  c.fillStyle = '#1E1B17';
  const title = (($('#tree-name').textContent || 'Family') + ' · map').toUpperCase();
  c.save();
  c.letterSpacing = '1.5px';
  c.fillText(title, IN.l + 2, 12);
  c.restore();
  c.strokeStyle = 'rgba(60,45,25,0.6)';
  c.lineWidth = 1;
  c.strokeRect(3.5, 3.5, W - 7, H - 7);
  c.lineWidth = 0.5;
  c.strokeRect(6.5, 6.5, W - 13, H - 13);
  c.fillStyle = 'rgba(60,45,25,0.6)';
  for (const [qx, qy] of [[5, 5], [W - 5, 5], [5, H - 5], [W - 5, H - 5]]) {
    c.beginPath();
    c.moveTo(qx, qy - 2.5); c.lineTo(qx + 2.5, qy); c.lineTo(qx, qy + 2.5); c.lineTo(qx - 2.5, qy); c.closePath();
    c.fill();
  }
}
if (mini) {
  const go = (e, instant) => {
    if (!miniFrame) return;
    const r = miniC.getBoundingClientRect();
    const z = r.width / (miniC.clientWidth || r.width) || 1;
    const mx = (e.clientX - r.left) / z, my = (e.clientY - r.top) / z;
    const st = miniFrame.strip;
    if (st && my >= st.y - 4) {
      // the bar: along the whole family, keeping the height you're at
      const v2 = viewport.view();
      const x = st.x0 + Math.max(0, Math.min(1, (mx - st.l) / (st.r - st.l))) * (st.x1 - st.x0);
      return viewport.centerOn(x, (v2.height / 2 - v2.ty) / v2.k, v2.k, instant);
    }
    const x = (mx - miniFrame.ox) / miniFrame.s;
    const y = (my - miniFrame.oy) / miniFrame.s;
    viewport.centerOn(x, y, viewport.view().k, instant);
  };
  let dragging = false;
  miniC.addEventListener('pointerdown', (e) => {
    dragging = true;
    miniC.setPointerCapture(e.pointerId);
    go(e, false);
  });
  miniC.addEventListener('pointermove', (e) => dragging && go(e, true));
  const stopMini = () => (dragging = false);
  miniC.addEventListener('pointerup', stopMini);
  miniC.addEventListener('pointercancel', stopMini);
  $('#minimap-size').addEventListener('click', () => {
    setSetting('bigMap', !L.bigMap);
    $('#minimap-size').title = L.bigMap ? 'Smaller map' : 'Bigger map';
    drawMinimap();
  });
}

function centerOnMe() {
  const id = selfId() || ui.selected;
  if (!id) return;
  if (!ui.pos.has(id) && [revealPerson(id), revealAncestor(id)].some(Boolean)) renderAll();
  const p = ui.pos.get(id);
  if (p) viewport.centerOn(p.x, p.y, Math.max(viewport.k, 0.8));
  else toast('You aren’t related to the people showing now. Choose Everyone and Both sides to see yourself.');
}

/** Waits for the layout to settle, then frames the tree (or `who`, when it is too big to read). */
function fitSoon(who = selfId()) {
  setTimeout(() => viewport.fit(ui.pos, ui.pos.get(who) || ui.pos.get(ui.selected)), 60);
}

/* ---------------- opening trees ---------------- */

/**
 * Looks for damage before a tree is opened (a disk fault, or a sync program that cut the file
 * short). Resolves true when it can be opened: it's fine, was put back from a good version, or
 * they chose to open what can be read.
 */
async function soundTree(id) {
  const h = await api.checkTree(id);
  if (!h.problem) return true;
  const info = (await api.listTrees()).find((t) => t.id === id);
  const { closed } = htmlDialog(`
    <h2>This tree is damaged</h2>
    <p class="side-warn" role="alert"><b>${esc(nameOf(info || { id, name: 'Family tree' }))}</b> ${h.unreadable ? `${plural(h.unreadable, 'entry', 'entries')} can’t be read.` : 'The file can’t be read properly.'}</p>
    <p class="hint">${
      h.good
        ? `The last undamaged copy is from ${esc(when(h.good.ts))}, with ${plural(h.good.people, 'person', 'people')}. Changes made after that would need to be added again. The damaged tree is kept too.`
        : 'There is no undamaged copy among its saved versions. If you have a backup file, open that instead.'
    }</p>
    <div class="actions"><button class="btn" value="cancel">Cancel</button>
      ${info?.damaged ? '' : `<button class="btn${h.good ? '' : ' primary'}" value="open">Open what can be read</button>`}
      ${h.good ? '<button class="btn primary" value="good">Use the undamaged copy</button>' : ''}</div>`);
  const choice = await closed;
  if (choice === 'good') {
    if (tree.id === id) closeTree();
    await api.recoverTree(id, h.good.id);
    toast('Put back the undamaged copy');
    return true;
  }
  return choice === 'open';
}

async function show(id, { ask = true } = {}) {
  if (!(await soundTree(id))) {
    if (!tree.id) renderAll();
    return;
  }
  $('#shell').inert = true; // nothing typed while it opens could be kept
  try {
    await openTree(id);
  } finally {
    $('#shell').inert = false;
  }
  ui.selected = selfId();
  ui.view = 'everyone';
  ui.opened = [];
  ui.from = null; // a person from the last tree means nothing here
  ui.side = '';
  ui.sideOf = null;
  renderAll();
  fitSoon();
  checkLinked().catch((e) => console.error('linked trees', e));
  setTimeout(() => autoBackup().catch((e) => console.error('backup', e)), 4000);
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
      <p class="fine">Untick any that aren’t right, for example a stepchild. You can undo this with ${MOD}+Z, and find it again in ⋯ → Check family links.</p>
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
      toast(`Linked ${plural(picked.reduce((n, f) => n + f.kids.length, 0), 'child', 'children')} to both parents. ${MOD}+Z undoes it.`);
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
  if (!(await unlockFile(path))) return;
  const rows = await api.readFile(path);
  const uid = rows.meta?.info?.uid;
  const match = uid && (await api.listTrees()).find((t) => t.uid === uid);
  if (match) {
    const choice = await chooseForFile(rows, match);
    if (choice === 'merge') {
      if (tree.id !== match.id) await show(match.id, { ask: false });
      if (tree.id !== match.id) return; // it stayed closed (damaged): never merge into another tree
      return reviewMerge(rows, path);
    }
    if (choice !== 'copy') return;
  }
  const id = await api.importPath(path);
  if (match) setOwnName(id, `${nameOf(match)} (from file, ${new Date().toLocaleDateString()})`); // to tell the two apart here
  await show(id);
  if (tree.id !== id) return;
  if (!tree.newer) toast(`Opened “${nameOf(tree)}” · ${plural(Object.keys(S.people).length, 'person', 'people')}`);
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
      <h2 id="file-title">${esc(f.by)} copy of “${esc(nameOf(match))}”</h2>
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
    if (!(await unlockFile(file))) return;
    const rows = await api.readFile(file);
    const uid = rows.meta?.info?.uid;
    if (uid !== tree.uid) {
      const other = (await api.listTrees()).find((t) => t.uid === uid);
      if (other && other.id !== tree.id) {
        const ok = await confirmBox(`That file is a copy of “${nameOf(other)}”, not “${nameOf(tree)}”. Switch to “${nameOf(other)}” and review it there?`, 'Switch and review', false);
        if (!ok) return;
        await show(other.id, { ask: false });
        if (tree.id !== other.id) return;
      } else if (!(await differentFamily(rows))) return;
    }
    await reviewMerge(rows, file);
  });
}

/**
 * A file that started as another family tree: shown first, in red, with both trees side by side,
 * so nobody merges the wrong family by mistake. Resolves true to review it anyway.
 */
async function differentFamily(rows) {
  const theirName = rows.meta?.info?.name || 'Family tree';
  const f = fileFrom(rows);
  const ours = new Set(Object.values(S.people).map((p) => fullName(p).toLowerCase()));
  const same = Object.values(rows.people || {}).filter((p) => ours.has(fullName(p).toLowerCase())).length;
  const { closed } = htmlDialog(`
    <h2>A different family tree</h2>
    <p class="side-warn" role="alert"><b>Not a copy of this tree.</b> This file started as its own tree, “${esc(theirName)}”, not as a copy of “${esc(nameOf(tree))}”.</p>
    <div class="share-cols">
      <div><h4>The file</h4><ul><li>“${esc(theirName)}”</li><li>${plural(f.people, 'person', 'people')}</li>${f.by !== 'This' ? `<li>From ${esc(f.by.replace(/’s$/, ''))}</li>` : ''}</ul></div>
      <div><h4>Open now</h4><ul><li>“${esc(nameOf(tree))}”</li><li>${plural(Object.keys(S.people).length, 'person', 'people')}</li></ul></div>
    </div>
    <p class="hint">${
      same
        ? `${plural(same, 'name is', 'names are')} in both. Vamsam can’t tell they are the same people, so everyone will show as new; you can mark someone as “already in your tree” in the review.`
        : 'No one in it has the same name as anyone in your tree. It is probably another family’s file.'
    }</p>
    <div class="actions"><button class="btn" value="cancel">Cancel</button><button class="btn primary" value="ok">Review it anyway</button></div>`);
  return (await closed) === 'ok';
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

async function reviewMerge(rows, source, opts = {}) {
  if (!(await flush())) throw new Error('Your own changes couldn’t be saved yet, so nothing was merged.');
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
        <div class="m-head">${tag}<b>${esc(it.title)}</b>${byPerson || !it.whoIs ? '' : `<small class="m-is">${esc(it.whoIs)}</small>`}</div>
        <table class="m-fields">
          <thead><tr><th></th><th>Yours</th><th>${esc(opts.theirs || (f.by === 'This' ? 'In the file' : `${f.by.replace(/’s$/, '')}’s`))}</th></tr></thead>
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
    const newPerson = it.kind === 'add' && it.table === 'people';
    return `<li class="m-item"><label class="m-row"><input type="checkbox" data-on="${i}"${it.on ? ' checked' : ''}>
      ${newPerson ? thumb(it.photo, '') : ''}
      <span class="m-text">${tag}<b>${esc(it.title)}</b>${it.years ? `<span>${esc(it.years)}</span>` : ''}<span>${esc(it.detail || '')}</span>
      ${it.same && P(it.same) ? `<span class="m-joins">Joins ${esc(fullName(P(it.same)))}${tellApart(it.same) ? ` (${esc(tellApart(it.same))})` : ''} in your tree: not added twice</span>` : ''}</span></label>
      ${newPerson ? sameHtml(it, i) : ''}</li>`;
  };

  /**
   * "Already in your tree?": for two families who married into each other more than once, each
   * with their own copy of the same people. Always their choice: nobody is suggested by name,
   * and each choice says who they are, because relatives often share a name.
   */
  const sameHtml = (it, i) => {
    const list = (plan.choices ||= joinChoices(plan.theirs));
    return `<details class="m-same"${it.same ? ' open' : ''}><summary>Already in your tree?</summary>
      <label>Same person as <select data-same="${i}">
        <option value="">No, someone new</option>
        ${list.map((c) => `<option value="${esc(c.id)}"${c.id === it.same ? ' selected' : ''}>${esc(c.name)}${c.is ? ` · ${esc(c.is)}` : ''}</option>`).join('')}
      </select></label>
      <p class="fine">Their marriages, parents and children join that person instead of a second copy of them.</p></details>`;
  };

  /** Everyone the file has something about, by name; the rest ("Others") last. */
  const people = () => {
    const byWho = new Map();
    plan.items.forEach((it, i) => {
      const k = it.who || '';
      if (!byWho.has(k)) byWho.set(k, { key: k, name: it.who ? it.whoName : 'Others', is: it.whoIs, list: [] });
      byWho.get(k).list.push([it, i]);
    });
    return [...byWho.values()].sort((a, b) => (!a.key) - (!b.key) || a.name.localeCompare(b.name));
  };
  const personHtml = (g) => `<section class="m-group m-person">
      <h3><label class="m-who"><input type="checkbox" data-who="${esc(g.key)}"><span class="m-who-name">${esc(g.name)}${g.is ? `<small class="m-is">${esc(g.is)}</small>` : ''}</span></label><span>${g.list.length}</span></h3>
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
        <h2 id="merge-title">${esc(opts.title || `Review ${f.by === 'This' ? 'this file' : `${f.by} file`}`)}</h2>
        <p class="hint">${esc(src.name)}${esc(f.at)} · ${esc(summary.join(' · '))}. Nothing changes until you press Merge.</p>
        ${src.newer ? `<p class="m-note">Made with a newer Vamsam${src.app ? ` (${esc(src.app)})` : ''}. Details this version doesn’t know are still kept.</p>` : ''}
        ${rows.damaged ? `<p class="m-note">${plural(rows.damaged, 'entry', 'entries')} in this file can’t be read and ${rows.damaged === 1 ? 'is' : 'are'} left out. Ask for the file again if someone is missing.</p>` : ''}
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
    const gone = plan.items.filter((it) => it.on && it.kind === 'remove' && it.table === 'people').length;
    d.querySelector('.m-count').innerHTML = n
      ? `${plural(n, 'change')} will be made${gone ? ` · <span class="m-gone">${plural(gone, 'person', 'people')} will be removed</span>` : ''}`
      : 'Nothing selected';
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
    if (t.dataset.same !== undefined) {
      const it = plan.items[+t.dataset.same];
      it.same = t.value;
      if (t.value) it.on = true; // joining them means taking their links
      draw();
      return;
    }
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
  // removing people is the one step that is easy to miss in a long list: name them first
  const leaving = plan.items.filter((it) => it.on && it.kind === 'remove' && it.table === 'people').map((it) => it.title);
  if (
    leaving.length &&
    !(await confirmBox(
      `This merge removes ${plural(leaving.length, 'person', 'people')} from your tree: ${leaving.slice(0, 8).join(', ')}${leaving.length > 8 ? ` and ${leaving.length - 8} more` : ''}. They were removed in the other copy. ${MOD}+Z brings them back.`,
      `Merge and remove ${leaving.length === 1 ? 'them' : 'them all'}`,
    ))
  )
    return;
  await safely(async () => {
    if (!(await flush())) throw new Error('Your own changes couldn’t be saved yet, so nothing was merged.');
    await api.saveVersion('before-merge'); // a whole-tree copy to go back to
    // the photos and recordings themselves first: if that fails, nothing was merged
    const media = plan.items.filter((i) => i.on && i.table === 'media' && i.kind === 'add').map((i) => i.id);
    if (media.length) await api.copyMedia(source, media);
    const done = mutate(() => applyMerge(plan));
    await flush();
    if (!opts.local) await api.adoptFileLock(source).catch(() => {}); // a newer family password travels with the file
    renderAll();
    fitSoon();
    const parts = [done.added && `${done.added} added`, done.joined && `${plural(done.joined, 'person', 'people')} joined to who you had`, done.changed && `${done.changed} updated`, done.removed && `${done.removed} removed`].filter(Boolean);
    if (opts.local) toast(`Brought in: ${parts.join(', ') || 'no changes'}. ${MOD}+Z undoes it.`);
    else toast(`Merged: ${parts.join(', ') || 'no changes'}. ${MOD}+Z undoes it.`, false, { label: 'Share back', run: openShare });
    checkLinked();
  });
}

/* ---------------- trees dialog ---------------- */

/** "· follows Raman family · own password" for a side copy in the trees list. */
function followsText(t, trees) {
  const main = t.branch && trees.find((x) => x.id === t.branch.main && x.uid === t.uid);
  if (!main) return '';
  const pw = !t.kid ? '' : t.kid === main.kid ? ' · uses the same password' : ' · own password';
  return ` · follows ${esc(nameOf(main))}${pw}`;
}

async function openTrees() {
  const d = $('#trees-dialog');
  let trashOpen = false;
  const draw = async () => {
    const trees = await api.listTrees();
    const trash = await api.listTrash();
    d.innerHTML = `
      <h2 id="trees-title">Your family trees</h2>
      <p class="hint">Each tree is saved separately on this computer.</p>
      <ul class="tree-list">
        ${
          trees
            .map(
              (t) => `<li class="${t.id === tree.id ? 'is-current' : ''}" data-id="${esc(t.id)}">
            <button class="tree-open" data-t="open">
              <b>${esc(nameOf(t))}${t.kid ? ' <span title="Family files are locked with a password">🔒</span>' : ''}${t.branch?.side ? `<span class="branch-tag">${sideWord(t.branch.side)}</span>` : ''}</b>
              <span>${plural(t.people, 'person', 'people')} · changed ${ago(t.updated)}${followsText(t, trees)}${nameOf(t) !== t.name ? ` · shared as “${esc(t.name)}”` : ''}${t.id === tree.id ? ' · <em>open now</em>' : ''}${t.damaged ? ' · <em>damaged: open it to repair</em>' : ''}</span>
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
      ${
        trash.length
          ? `<details class="trash"${trashOpen ? ' open' : ''}><summary>Deleted trees (${trash.length})</summary>
        <ul class="tree-list">${trash
          .map(
            (t) => `<li data-key="${esc(t.key)}"><div class="tree-open"><b>${esc(nameOf(t))}</b><span>${plural(t.people, 'person', 'people')} · deleted ${ago(t.deleted)}</span></div>
            <div class="tree-acts"><button class="text-btn" data-t="untrash">Bring back</button></div></li>`,
          )
          .join('')}</ul></details>`
          : ''
      }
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
    if (act === 'untrash') {
      await safely(async () => {
        const back = await api.untrashTree(btn.closest('li').dataset.key);
        const t = (await api.listTrees()).find((x) => x.id === back);
        trashOpen = true;
        await draw();
        toast(`“${nameOf(t)}” is back`);
      });
    }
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
      const own = nameOf(info) !== info.name;
      const res = await formDialog(
        `<h2>Rename tree</h2>
         <div class="fld"><label for="own-name">Name on this computer</label><input id="own-name" name="name" value="${esc(nameOf(info))}" autocomplete="off"></div>
         <p class="hint">Only you see this name. Files you share keep the original name, “${esc(info.name)}”, and opening or merging a file never changes yours.${own ? ' To go back to the original name, clear the box.' : ''}</p>
         <p class="form-err" role="alert" hidden></p>
         <div class="actions"><button class="btn" value="cancel" formnovalidate>Cancel</button><button class="btn primary" value="ok">Rename</button></div>`,
        async (form) => {
          const name = form.elements.name.value.trim();
          setOwnName(id, name === info.name ? '' : name);
          return true;
        },
      );
      if (!res) return;
      renderToolbar();
      await draw();
    }
    if (act === 'dup') {
      await safely(async () => {
        if (id === tree.id) await flush();
        const nid = await api.duplicateTree(id, `${nameOf(info)} (copy)`);
        // you are the same person in the copy
        if (L.selfByTree[id]) {
          L.selfByTree[nid] = L.selfByTree[id];
          setSetting('selfByTree', L.selfByTree);
        }
        await draw();
        toast(`Made a copy: “${nameOf(info)} (copy)”`);
      });
    }
    if (act === 'del') {
      const ok = await confirmBox(
        `Delete “${nameOf(info)}” (${plural(info.people, 'person', 'people')})? You can bring it back from “Deleted trees” in this list.`,
        'Delete tree',
      );
      if (!ok) return;
      await safely(async () => {
        const current = id === tree.id;
        if (current) closeTree(); // first, so no save can land in the deleted tree
        await api.trashTree(id);
        // its name here and who you are in it stay on file, in case it's brought back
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
  const people = Object.values(S.people).sort((a, b) => unnamed(a) - unnamed(b) || fullName(a).localeCompare(fullName(b)));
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
          guideAfterThisIsMe();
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
      <p class="hint">Full copies of this tree, separate from undo. Vamsam keeps the last 10 you save yourself, the last 5 from before a merge and before a restore, and the last 3 automatic ones, made when you open the tree (at most once an hour). Restoring keeps your current tree as a version, so you can switch back.</p>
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
        if (!(await flush())) throw new Error('Your last changes couldn’t be saved yet.');
        await api.saveVersion();
        await draw();
        toast('Version saved');
      });
    if (vid) {
      const ok = await confirmBox('Replace the tree with this version? Your current tree is kept as a version first.', 'Restore', false);
      if (!ok) return;
      await safely(async () => {
        if (!(await flush())) throw new Error('Your last changes couldn’t be saved yet.');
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
  // yearly remembrance (thithi) of those who have passed, by the Tamil lunar day
  for (const p of Object.values(S.people)) {
    if (p.living !== false) continue;
    const t = deathTithi(p.died);
    const n = t && cachedDay(`t|${t.tithi}|${t.month}`, () => nextTithiDay(t.tithi, t.month));
    if (n && n.days <= ahead)
      out.push({ kind: 'thithi', ids: [p.id], days: n.days, date: shortDay(n.date), tithi: t, sure: n.sure && t.sure });
  }
  // Amavasai (new moon): a day to remember the family's departed
  if (L.showAmavasai !== false)
    for (const a of cachedDay(`a|${ahead}`, () => amavasaiDays(new Date(), ahead))) {
      const days = Math.round((a.date - new Date(new Date().toDateString())) / 86400000);
      if (days >= 0 && days <= ahead) out.push({ kind: 'amavasai', ids: [], days, date: shortDay(a.date), month: a.month, special: a.special, sure: a.sure });
    }
  const t0 = new Date();
  for (const b of out) {
    // one key per occasion (who, what, which day), so "seen" is remembered until the next one
    const on = new Date(t0.getFullYear(), t0.getMonth(), t0.getDate() + b.days);
    b.key = `${b.kind}:${b.ids.join('+')}:${on.getFullYear()}-${on.getMonth() + 1}-${on.getDate()}`;
  }
  return out.sort((a, b) => a.days - b.days);
}

// moon days only change with the date: worked out once a day, not on every click
const dayCache = new Map();
function cachedDay(key, fn) {
  const k = `${new Date().toDateString()}|${key}`;
  if (!dayCache.has(k)) {
    if (dayCache.size > 500) dayCache.clear();
    dayCache.set(k, fn());
  }
  return dayCache.get(k);
}
const shortDay = (d) => dayMonth(`--${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`);
/** "Aadi Amavasai" (and Tamil), with the special ones named. */
function amavasaiName(b, tamil = L.showTamil !== false) {
  const [m, mt] = TAMIL_MONTHS[b.month];
  const en = b.special === 'Mahalaya' ? 'Mahalaya Amavasai' : `${m} Amavasai`;
  const ta = b.special === 'Mahalaya' ? 'மகாளய அமாவாசை' : `${mt} அமாவாசை`;
  return tamil ? `${en} · ${ta}` : en;
}
/** The departed among your ancestors (parents, grandparents and further), nearest first. */
function departedAncestors() {
  const self = selfId();
  if (!self) return [];
  const gen = new Map([[self, 0]]);
  const q = [self];
  while (q.length) {
    const c = q.shift();
    for (const x of parentsOf(c)) if (x.type !== 'step' && !gen.has(x.id)) gen.set(x.id, gen.get(c) + 1), q.push(x.id);
  }
  return [...gen.keys()].filter((id) => id !== self && P(id)?.living === false).sort((a, b) => gen.get(a) - gen.get(b));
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
    ? `${plural(soon.length, 'day', 'days')} to remember in the next two weeks${today ? ` (${today} today)` : ''}`
    : 'Coming up: birthdays, anniversaries, Amavasai';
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
  if (!$('dialog[open]')) setTimeout(nudgeBackup, 6000);
  const today = upcoming(0).filter((b) => b.days === 0);
  const stamp = new Date().toDateString();
  if (!today.length || (L.bdayGreeted || {})[tree.id] === stamp) return;
  setSetting('bdayGreeted', { ...(L.bdayGreeted || {}), [tree.id]: stamp });
  const b = today.find((x) => x.kind !== 'amavasai') || today[0];
  const more = today.length > 1 ? ` (+${today.length - 1} more)` : '';
  if (b.kind === 'amavasai') {
    const dep = departedAncestors().map((id) => shortName(P(id)));
    toast(`Today is ${amavasaiName(b, false)}${dep.length ? `, a day to remember ${dep.slice(0, 4).join(', ')}${dep.length > 4 ? ' and others' : ''}` : ''}.${more}`, false, { label: 'See', run: openBirthdays });
    return;
  }
  const who = b.ids.map((id) => shortName(P(id))).join(' & ');
  if (b.kind === 'thithi') return toast(`Today: ${who}’s thithi, the yearly day of remembrance.${more}`, false, { label: 'See', run: openBirthdays });
  const what = b.kind === 'anniversary' ? 'wedding anniversary' : b.kind === 'star' ? 'star birthday' : 'birthday';
  toast(`Today: ${who}’s ${what}${more}`, false, { label: 'See', run: openBirthdays });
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
  const rels = lookup(() => new Map(self ? list.filter((b) => b.ids?.length && b.kind !== 'anniversary').map((b) => [b.ids[0], relate(self, b.ids[0])]) : []));
  const dayText = (n) => (n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : `In ${n} days`);
  const missing = Object.values(S.people).filter((p) => p.living !== false && daysUntil(p.born) === null).length;
  d.innerHTML = `
    <form method="dialog">
      <h2 id="bday-title">Coming up</h2>
      <p class="hint">Birthdays, star birthdays, wedding anniversaries, thithis of those who have passed, and Amavasai, in the next three months.</p>
      <ul class="bday-list">
        ${
          list
            .map((b) => {
              if (b.kind === 'amavasai') {
                const dep = departedAncestors();
                const who = dep.length
                  ? `Remembering ${dep.slice(0, 5).map((id) => fullName(P(id))).join(', ')}${dep.length > 5 ? ` and ${dep.length - 5} more` : ''}`
                  : 'A day to remember the family’s departed';
                return `<li class="amavasai${b.days === 0 ? ' is-today' : ''}"><div class="bday-row">
                  <span class="bday-when"><b>${dayText(b.days)}</b><small>${esc(b.date)}</small></span>
                  <span class="bday-who"><b>${esc(amavasaiName(b))}${b.special ? ' <span class="special">special</span>' : ''}</b><small>${esc(who)}${b.sure ? '' : ' · check the day with a panchangam'}</small></span>
                </div></li>`;
              }
              const names = b.ids.map((id) => esc(fullName(P(id)))).join(' &amp; ');
              const rel = b.kind !== 'anniversary' ? rels.get(b.ids[0]) : null;
              const term = b.ids[0] === self ? 'You' : rel ? (L.showTamil !== false && rel.ta?.latin ? rel.ta.latin : rel.en) : '';
              const what =
                b.kind === 'thithi'
                  ? `Thithi · ${TAMIL_MONTHS[b.tithi.month][0]} ${tithiName(b.tithi.tithi)[0]}${b.sure ? '' : ' (check with a panchangam)'}`
                  : b.kind === 'star'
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
      <p class="fine">${missing ? `${plural(missing, 'living person has', 'living people have')} no exact birthday yet: add the day and month in their Details. ` : ''}Amavasai and thithi days are worked out for sunrise on this computer’s clock; a local panchangam has the final word.</p>
      <div class="actions spread">
        <label class="check-line"><input type="checkbox" id="show-amavasai"${L.showAmavasai !== false ? ' checked' : ''}> Show Amavasai</label>
        <button class="btn primary" value="ok">Done</button>
      </div>
    </form>`;
  d.querySelectorAll('[data-goto]').forEach((b) =>
    b.addEventListener('click', () => {
      d.close();
      select(b.dataset.goto, true);
    }),
  );
  d.querySelector('#show-amavasai').addEventListener('change', (e) => {
    setSetting('showAmavasai', e.target.checked);
    d.close();
    openBirthdays();
    renderBirthdayBadge();
  });
  if (!d.open) d.showModal();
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

async function installUpdate(statusEl, quiet = false) {
  const u = pendingUpdate;
  if (!u) return;
  let total = 0;
  let got = 0;
  await u.download((ev) => {
    if (ev.event === 'Started') total = ev.data.contentLength || 0;
    if (ev.event === 'Progress') got += ev.data.chunkLength;
    if (statusEl)
      statusEl.textContent =
        ev.event === 'Finished' ? 'Installing… Vamsam will restart.' : total ? `Downloading… ${Math.round((got / total) * 100)}%` : 'Downloading…';
  });
  // Installing closes Vamsam, so it only goes ahead once everything typed until now is saved
  // (also during the download), and never under an open dialog when it started by itself.
  if (quiet) while (document.querySelector('dialog[open]')) await new Promise((r) => setTimeout(r, 1000));
  if (!(await flush())) throw new Error('your last changes couldn’t be saved, so the update waits');
  await u.install(); // on Windows this closes Vamsam, and the installer starts the new one
  // On a Mac, Tauri's own relaunch uses `open -n` while this copy is still running, and the
  // Dock then shows a second Vamsam. Our restart waits until this one has exited. Do not fall
  // through to process.relaunch on a Mac: a rejected invoke often just means the process is
  // already quitting, and a second restart can leave nothing running.
  if (IS_MAC && T.core?.invoke) {
    try {
      await T.core.invoke('relaunch_app');
    } catch (e) {
      console.warn('relaunch', e);
    }
    return;
  }
  await T.process.relaunch();
}

function openAbout() {
  const d = $('#about-dialog');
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
            <p class="fine">Vamsam updates itself when it opens, so everyone in the family has the same version.</p>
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
      status.textContent = /fallback platforms|were found in the response/i.test(msg)
        ? 'The new version is not ready for this computer yet. Try again in a few minutes.'
        : /release JSON|404/i.test(msg)
          ? `No update has been published yet. You have version ${appVersion}.`
          : `Couldn’t ${pendingUpdate ? 'install the update' : 'check for updates'}. Are you online? (${msg})`;
    } finally {
      btn.disabled = false;
    }
  });
  if (!d.open) d.showModal();
}

/** Quietly looks for an update a few seconds after start, and offers it if there is one. */
/**
 * Every start: if a newer Vamsam is out, it is downloaded and installed straight away and the app
 * restarts on it, so everyone in the family stays on the same version (files then always match).
 * The tree is saved first. Offline, or if anything fails, the app simply carries on.
 */
function autoCheckSoon() {
  if (!canUpdate()) return;
  setTimeout(async () => {
    try {
      const u = await checkForUpdate();
      if (!u) return;
      // Tried already and still not on it: don't restart over and over, only say it's there.
      const tried = L.updateTried;
      if (tried?.v === u.version && Date.now() - tried.at < 24 * 3600e3) throw new Error('the last try didn’t take');
      // never in the middle of something (a file being reviewed, a password being typed):
      // wait until no dialog is open
      while (document.querySelector('dialog[open]')) await new Promise((r) => setTimeout(r, 3000));
      const note = $('#toast');
      toast(`Updating Vamsam to ${u.version}… It will restart by itself in a moment.`);
      clearTimeout(toastTimer); // stays up until the restart
      L.updateTried = { v: u.version, at: Date.now() };
      await saveLocal(true);
      await installUpdate(note, true);
    } catch (e) {
      console.warn('update failed', e); // offline is normal; say nothing
      if (pendingUpdate) toast(`Vamsam ${pendingUpdate.version} is available.`, false, { label: 'See update', run: openAbout });
    }
  }, 1500);
}

/* ---------------- save / share ---------------- */

/** Written into every file: who made it and with which version, for the person who opens it. */
const stamp = () => ({ by: selfId() ? fullName(P(selfId())) : '', at: Date.now(), app: appVersion });

/** Before anything that copies the tree: a copy without the last changes must not pass for a good one. */
async function saveFirst() {
  if (!(await flush())) throw new Error('your last changes couldn’t be saved yet, so no copy was made');
}

async function exportBackup() {
  await safely(async () => {
    await saveFirst();
    const path = await api.exportTree(false, tree.name, stamp());
    if (path) toast('Backup file saved, including your private notes');
  });
}

/* ---------------- the family password ---------------- */
// Every family file is locked with the family password. The tree that set it (the owner's) can
// change it; copies opened from a file use it. This computer keeps it, so it's typed only once.

const lockMsg = (x) => {
  const m = String(x?.message || x || '');
  if (m.includes('WRONG_PASSWORD')) return 'That isn’t the password. Spaces and capitals count.';
  if (m.includes('NEED_PASSWORD')) return 'The family password isn’t known on this computer.';
  return m || 'Something went wrong.';
};

/** A dialog made for one question; resolves with its return value and removes itself. */
function htmlDialog(html, { cls = 'small', setup } = {}) {
  const d = document.createElement('dialog');
  d.className = `dlg ${cls}`;
  d.innerHTML = `<form method="dialog">${html}</form>`;
  document.body.append(d);
  for (const b of d.querySelectorAll('[data-show]'))
    b.addEventListener('click', (e) => {
      e.preventDefault();
      const inputs = [...d.querySelectorAll('input[data-pw]')];
      const hidden = inputs[0]?.type === 'password';
      inputs.forEach((i) => (i.type = hidden ? 'text' : 'password'));
      d.querySelectorAll('[data-show]').forEach((x) => (x.textContent = hidden ? 'Hide' : 'Show'));
    });
  setup?.(d.querySelector('form'), d);
  d.returnValue = '';
  d.showModal();
  return { d, closed: new Promise((res) => d.addEventListener('close', () => (res(d.returnValue), d.remove()), { once: true })) };
}

/** A form dialog: `onSubmit(form)` may throw to show a message and keep the dialog open. */
async function formDialog(html, onSubmit, opts = {}) {
  let result = null;
  const { d, closed } = htmlDialog(html, opts);
  const form = d.querySelector('form');
  const err = form.querySelector('.form-err');
  const ok = form.querySelector('button[value="ok"]');
  form.addEventListener('submit', async (e) => {
    if (e.submitter?.value !== 'ok') return; // Cancel closes as usual
    e.preventDefault();
    if (err) err.hidden = true;
    const label = ok.textContent;
    ok.disabled = true;
    ok.textContent = opts.busy || label;
    try {
      result = await onSubmit(form);
      d.close('ok');
    } catch (x) {
      if (err) {
        err.textContent = lockMsg(x);
        err.hidden = false;
      }
    } finally {
      ok.disabled = false;
      ok.textContent = label;
    }
  });
  return (await closed) === 'ok' ? result : null;
}

const pwField = (label, name, value = '') =>
  `<div class="pw"><div class="fld"><label for="pw-${name}">${esc(label)}</label><input id="pw-${name}" name="${name}" type="password" data-pw autocomplete="off" spellcheck="false" value="${esc(value)}"></div><button class="text-btn" type="button" data-show>Show</button></div>`;

function pwStrength(pw) {
  const words = pw.trim().split(/\s+/).filter(Boolean).length;
  const score = pw.length + (words >= 3 ? 6 : 0) + (/[0-9]/.test(pw) ? 2 : 0) + (/[^a-zA-Z0-9\s]/.test(pw) ? 2 : 0);
  if (pw.length < 8) return { pct: Math.min(30, pw.length * 4), word: pw ? 'Too short' : '' };
  if (score < 12) return { pct: 45, word: 'Fair' };
  if (score < 20) return { pct: 70, word: 'Good' };
  return { pct: 100, word: 'Strong' };
}

/** Asks for a new family password (typed twice). `save(pw)` stores it; its result is returned. */
function choosePassword({ title = 'Family password', intro, save, ok = 'Save password' }) {
  return formDialog(
    `<h2>${esc(title)}</h2>
     <p class="hint">${intro}</p>
     ${pwField('Password', 'pw')}
     <div class="pw-strength"><i></i></div><p class="fine pw-word"></p>
     ${pwField('Type it again', 'again')}
     <p class="fine pw-note">Send it to relatives separately from the file: by message or in person.</p>
     <p class="hint warn form-err" hidden></p>
     <div class="actions"><button class="btn" value="cancel" formnovalidate>Cancel</button><button class="btn primary" value="ok">${esc(ok)}</button></div>`,
    async (form) => {
      const pw = form.pw.value;
      if (pw.length < 8) throw new Error('Use at least 8 letters or numbers. A few words you can say out loud work well.');
      if (pw !== form.again.value) throw new Error('The two passwords don’t match.');
      return (await save(pw)) ?? pw;
    },
    {
      busy: 'Saving…',
      setup: (form) => {
        const bar = form.querySelector('.pw-strength i');
        const word = form.querySelector('.pw-word');
        const upd = () => {
          const s = pwStrength(form.pw.value);
          bar.style.width = `${s.pct}%`;
          word.textContent = s.word;
        };
        form.pw.addEventListener('input', upd);
        upd();
        setTimeout(() => form.pw.focus());
      },
    },
  );
}

/** A copy opened from a file whose password this computer didn't keep: type it once more. */
function enterTreePassword() {
  return formDialog(
    `<h2>Enter the family password</h2>
     <p class="hint">Family files from “${esc(nameOf(tree))}” are locked with the password you were sent. Type it once to share from this computer.</p>
     ${pwField('Family password', 'pw')}
     <label class="check-line"><input type="checkbox" name="remember" checked> Remember on this computer</label>
     <p class="hint warn form-err" hidden></p>
     <div class="actions"><button class="btn" value="cancel" formnovalidate>Cancel</button><button class="btn primary" value="ok">OK</button></div>`,
    (form) => api.enterFamilyPassword(form.pw.value, form.remember.checked),
    { busy: 'Checking…', setup: (form) => setTimeout(() => form.pw.focus()) },
  );
}

/** Opening a locked family file: the password once, then this computer remembers it. */
async function unlockFile(path) {
  const st = await api.fileLock(path);
  if (!st.locked) return true;
  // locked with another password than the open tree's: say so, rather than a puzzling "wrong password"
  const mine = tree.id && (await api.listTrees()).find((t) => t.id === tree.id);
  const otherPw = !st.known && st.kid && mine?.kid && st.kid !== mine.kid;
  if (st.known) {
    try {
      await api.unlockFile(path, null, false);
      return true;
    } catch (x) {
      if (!/WRONG_PASSWORD|NEED_PASSWORD/.test(String(x?.message || x))) throw x;
    }
  }
  const done = await formDialog(
    `<h2>This family file is locked</h2>
     ${
       otherPw
         ? `<p class="side-warn" role="note"><b>Different password.</b> This file isn’t locked with the family password of “${esc(nameOf(tree))}”. It may be from another family’s tree, or the password was changed since. Ask whoever sent it for the password that goes with this file.</p>`
         : ''
     }
     <p class="hint">Enter the family password that was sent to you, by message or in person.</p>
     ${pwField('Family password', 'pw')}
     <label class="check-line"><input type="checkbox" name="remember" checked> Remember on this computer</label>
     <p class="hint warn form-err" hidden></p>
     <div class="actions"><button class="btn" value="cancel" formnovalidate>Cancel</button><button class="btn primary" value="ok">Open</button></div>`,
    async (form) => {
      await api.unlockFile(path, form.pw.value, form.remember.checked);
      return true;
    },
    { busy: 'Opening…', setup: (form) => setTimeout(() => form.pw.focus()) },
  );
  return !!done;
}

/** Before sharing: a password is set and known here (asking for one if not). */
async function ensureShareLock() {
  const lock = await api.treeLock();
  if (lock.set && lock.known) return true;
  if (lock.set) return !!(await enterTreePassword());
  return !!(await choosePassword({
    title: 'Choose a family password',
    intro: 'Family files are always locked. Everyone you send one to needs this password once. Pick something you can say out loud: four or more words work well.',
    save: (pw) => api.setFamilyPassword(pw),
    ok: 'Save and continue',
  }));
}

/** Menu: see, set or change the family password. */
async function openFamilyPassword() {
  if (!tree.id) return;
  const lock = await api.treeLock();
  const setNew = (title, intro) =>
    choosePassword({ title, intro, save: (pw) => api.setFamilyPassword(pw) }).then((r) => r && toast('Family password saved. Send it to relatives separately from the file.'));
  if (!lock.set)
    return setNew(
      'Family password',
      'Family files you share from this tree are locked with it. Everyone you send one to needs it once. Pick something you can say out loud: four or more words work well.',
    );
  const pw = lock.known ? await api.showFamilyPassword().catch(() => null) : null;
  const when = lock.changed ? ` Last changed ${new Date(lock.changed).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}.` : '';
  const { d, closed } = htmlDialog(`
    <h2>Family password</h2>
    ${pw ? `<div class="reveal"><span>${esc(pw)}</span><button class="text-btn" type="button" data-copy>Copy</button></div>` : '<p class="hint">This computer doesn’t remember it.</p>'}
    <p class="hint">${
      lock.owner
        ? `Used for every family file from “${esc(nameOf(tree))}”.${when}`
        : `Set by whoever first shared “${esc(nameOf(tree))}” with you. ${pw ? 'You can pass it on to other relatives who have the file: by message or in person, not with the file.' : 'Enter it here once and you can see it and pass it on to other relatives.'} Only they can change it.`
    }</p>
    <div class="actions spread">
      ${lock.owner ? '<button class="btn" value="change">Change password…</button>' : !pw ? '<button class="btn" value="enter">Enter it…</button>' : '<span></span>'}
      <button class="btn primary" value="done">Done</button>
    </div>`);
  d.querySelector('[data-copy]')?.addEventListener('click', async (e) => {
    try {
      const cm = window.__TAURI__?.clipboardManager;
      await (cm ? cm.writeText(pw) : navigator.clipboard.writeText(pw));
      e.target.textContent = 'Copied';
    } catch {
      e.target.textContent = 'Couldn’t copy';
    }
  });
  const act = await closed;
  if (act === 'change')
    await safely(() =>
      setNew(
        'Change the family password',
        'Relatives are asked for the new one the next time they open a file from you. Files you sent before still open with the old one.',
      ),
    );
  if (act === 'enter' && (await safely(enterTreePassword))) await safely(openFamilyPassword); // now it can be shown
}

/* ---------------- sharing ---------------- */

const sideWord = (w) => (w === 'dad' ? 'Dad’s side' : 'Mum’s side');
/** "Your dad’s side", "Arun’s mum’s side". */
const sideLabel = (base, w) => `${base === selfId() ? 'Your' : `${shortName(P(base))}’s`} ${w === 'dad' ? 'dad’s' : 'mum’s'} side`;
/** A small red label when a side is someone else's, not yours: easy to pick by mistake. */
const notYoursWarn = (base) =>
  base && base !== selfId()
    ? `<p class="side-warn" role="note"><b>Not your side.</b> This is ${esc(fullName(P(base)))}’s family${selfId() ? '' : ' (Vamsam doesn’t know who you are yet)'}, worked out from them, not from you. Pick yourself in the tree first if you meant your own.</p>`
    : '';

/** The sides that can be shared or copied: of whoever the side filter is on (you by default). */
function sideChoices() {
  const base = sideBase();
  if (!base || !P(base)) return [];
  return ['dad', 'mum']
    .map((w) => ({ w, base, ...familySide(base, w) }))
    .filter((x) => x.parent);
}

async function openShare() {
  const d = $('#share-dialog');
  const items = Object.values(S.media);
  const nPhotos = items.filter((x) => x.kind === 'photo').length;
  const nAudio = items.filter((x) => x.kind === 'audio').length;
  const what = [nPhotos && plural(nPhotos, 'photo'), nAudio && plural(nAudio, 'recording')].filter(Boolean).join(' and ');
  const lock = await api.treeLock().catch(() => ({ set: false }));
  const sides = sideChoices();
  const total = Object.keys(S.people).length;
  let part = ui.side && sides.some((x) => x.w === ui.side) ? ui.side : 'all';
  const chosen = () => sides.find((x) => x.w === part);
  d.innerHTML = `
    <form method="dialog">
      <h2 id="share-title">Share with family</h2>
      <p class="hint">Makes a family file you can send by email, WhatsApp or a USB stick. Relatives open it with Vamsam.</p>
      ${
        sides.length
          ? `<p class="seg-lbl">Which part</p>
             <div class="gender-pick share-part">
               <label><input type="radio" name="part" value="all"> Whole tree</label>
               ${sides.map((x) => `<label><input type="radio" name="part" value="${x.w}"> ${esc(sideLabel(x.base, x.w).replace(/^Your /, '').replace(/^./, (c) => c.toUpperCase()))}</label>`).join('')}
             </div>
             <p class="hint part-count"></p>
             <div class="part-warn"></div>`
          : ''
      }
      <div class="share-cols">
        <div><h4>Included</h4><ul><li>Names, dates and places</li><li>Family links</li><li>Contact info</li><li>Each person’s profile photo</li><li>Your name, so they know who sent it</li></ul></div>
        <div><h4>Left out</h4><ul class="left-out"></ul></div>
      </div>
      ${
        items.length
          ? `<div class="share-media">
              <div><b>Photos &amp; recordings</b><span class="media-size"></span></div>
              <button class="btn" value="media">Share with photos &amp; recordings…</button>
            </div>`
          : ''
      }
      <div class="lock-row">
        <div><b>🔒 ${lock.set ? 'Locked with the family password' : 'Locked with a family password'}</b><span>${
          lock.set ? 'Send the password separately, by message or in person, not with the file.' : 'You’ll choose the password next. Send it separately from the file, by message or in person.'
        }</span></div>
        ${lock.set ? '<button class="btn small" type="button" data-act="pw">Show password</button>' : ''}
      </div>
      <p class="fine">When they send their copy back, open it in Vamsam and you can review their changes before anything is merged. It works even if you have different versions of Vamsam.</p>
      <div class="actions">
        <button class="btn" value="cancel">Cancel</button>
        <button class="btn primary" value="ok">Save family file…</button>
      </div>
    </form>`;
  const sync = () => {
    const x = chosen();
    const r = d.querySelector(`input[name=part][value="${part}"]`);
    if (r) r.checked = true;
    const cnt = d.querySelector('.part-count');
    if (cnt) cnt.textContent = x ? `${sideLabel(x.base, x.w)} · ${x.people.size} of ${plural(total, 'person', 'people')}, with nephews, nieces and in-laws` : `Everyone · ${plural(total, 'person', 'people')}`;
    const pw = d.querySelector('.part-warn');
    if (pw) pw.innerHTML = x ? notYoursWarn(x.base) : '';
    const other = x && sides.length > 1 ? `<li>${esc(sideLabel(x.base, x.w === 'dad' ? 'mum' : 'dad'))}</li>` : x ? '<li>Everyone not on this side</li>' : '';
    d.querySelector('.left-out').innerHTML = `${other}<li>Your private notes</li><li>What <em>you</em> call people</li><li>Your settings on this computer</li><li>Undo and version history</li><li>Photo albums and recordings</li>`;
    const ms = d.querySelector('.media-size');
    if (ms) ms.textContent = `${what} · about ${formatBytes(totalMediaBytes())}. Too big for WhatsApp? Use Google Drive, email links or a USB stick.`;
  };
  d.onchange = (e) => {
    if (e.target.name === 'part') (part = e.target.value), sync();
  };
  d.onclick = (e) => {
    if (e.target.closest('[data-act="pw"]')) safely(openFamilyPassword);
  };
  sync();
  d.returnValue = '';
  d.showModal();
  d.addEventListener(
    'close',
    async () => {
      if (d.returnValue !== 'ok' && d.returnValue !== 'media') return;
      const media = d.returnValue === 'media';
      const x = chosen();
      await safely(async () => {
        if (!(await ensureShareLock())) return;
        await saveFirst();
        const name = `${tree.name}${x ? ` - ${sideWord(x.w)}` : ''} - ${media ? 'with photos' : 'for family'}`;
        const path = await api.exportTree(true, name, stamp(), media, x ? x.people : null);
        if (path) toast(media ? 'Family file with photos & recordings saved, locked with the family password.' : 'Family file saved, locked with the family password. Send the password separately.');
      });
    },
    { once: true },
  );
}

/* ---------------- side copies ---------------- */

/** Menu, with the side filter on: a new tree with just that side, linked to this one. */
async function openBranch() {
  const x = sideChoices().find((c) => c.w === ui.side);
  if (!x) return toast('Turn on Dad’s side or Mum’s side first.');
  const label = sideLabel(x.base, x.w);
  const lock = await api.treeLock().catch(() => ({ set: false }));
  const res = await formDialog(
    `<h2>Copy ${sideWord(x.w)}</h2>
     <div class="who-box"><b>${esc(label)}</b><span>${plural(x.people.size, 'person', 'people')}, with nephews, nieces and in-laws, from “${esc(nameOf(tree))}”</span></div>
     ${notYoursWarn(x.base)}
     <div class="fld"><label for="branch-name">Name of the new tree</label><input id="branch-name" name="name" value="${esc(`${tree.name} (${sideWord(x.w)})`)}"></div>
     <ul class="branch-notes">
       <li>Changes made in either tree can be brought across, and you review each one first.</li>
       <li>When you open the copy, it tells you if “${esc(nameOf(tree))}” has new changes for this side.</li>
       <li>The other side isn’t copied, and bringing the copy’s changes back never removes anyone from it.</li>
     </ul>
     <label class="check-line"><input type="checkbox" name="own" checked> Give this copy its own family password</label>
     <p class="fine">${lock.set ? 'Without one, it uses the same password as “' + esc(nameOf(tree)) + '”.' : 'Without one, you’ll be asked for a password the first time you share it.'}</p>
     <p class="hint warn form-err" hidden></p>
     <div class="actions"><button class="btn" value="cancel" formnovalidate>Cancel</button><button class="btn primary" value="ok">Make the copy</button></div>`,
    async (form) => {
      const name = form.name.value.trim();
      if (!name) throw new Error('Give the new tree a name.');
      return { name, own: form.own.checked };
    },
    { cls: '' },
  );
  if (!res) return;
  let password = null;
  if (res.own) {
    password = await choosePassword({
      title: `Password for ${sideWord(x.w)}`,
      intro: 'Only people you give this password to can open family files from this copy. Use a different one from the main tree’s, so each side opens only its own files.',
      save: async (pw) => pw,
      ok: 'Make the copy',
    });
    if (!password) return;
  }
  await safely(async () => {
    await saveFirst();
    const branch = { main: tree.id, of: x.base, side: x.w, label };
    const nid = await api.branchTree(res.name, x.people, branch, password);
    if (L.selfByTree[tree.id]) {
      L.selfByTree[nid] = L.selfByTree[tree.id];
      setSetting('selfByTree', L.selfByTree);
    }
    await show(nid, { ask: false });
    toast(`Made “${res.name}” · ${plural(x.people.size, 'person', 'people')}`);
  });
}

/**
 * Side copies and the tree they came from, both on this computer: when one has changes the other
 * hasn't taken, a bar offers to review them (the usual merge review). A copy is offered only the
 * people on its side, including anyone added there since.
 */
const linkBarSkip = new Set();
let linkCheck = 0;
async function checkLinked() {
  const bar = $('#link-bar');
  const run = ++linkCheck;
  bar.hidden = true;
  if (!tree.id) return;
  const at = tree.id;
  const trees = await api.listTrees();
  const me = trees.find((t) => t.id === at);
  if (!me) return;
  const main = me.branch && trees.find((t) => t.id === me.branch.main && t.uid === me.uid);
  const cands = [];
  if (main) cands.push({ other: main, toBranch: true });
  for (const t of trees) if (t.id !== at && t.branch?.main === at && t.uid === me.uid) cands.push({ other: t, toBranch: false });
  for (const c of cands) {
    const key = `${at}>${c.other.id}`;
    if (linkBarSkip.has(key)) continue;
    let rows = await api.readTree(c.other.id);
    if (c.toBranch) {
      const b = me.branch;
      if (!rows.people[b.of]) continue;
      rows = filterRows(rows, withRows(rows, () => familySide(b.of, b.side).people));
    }
    if (run !== linkCheck || tree.id !== at) return; // another tree was opened meanwhile
    await flush();
    const plan = planMerge(rows);
    let n = 0;
    for (const it of plan.items) n += it.kind === 'change' ? (it.fields.some((f) => f.pick === 'theirs') ? 1 : 0) : it.on ? 1 : 0;
    if (!n) continue;
    const side = c.toBranch ? sideWord(me.branch.side) : '';
    bar.innerHTML = `<span>${
      c.toBranch ? `“${esc(c.other.name)}” has ${plural(n, 'update')} for ${side}.` : `Your copy “${esc(c.other.name)}” has ${plural(n, 'change')} to bring in.`
    }</span><button class="toast-btn" data-act="review">Review</button><button class="link-x" data-act="later" aria-label="Not now" title="Not now">✕</button>`;
    bar.hidden = false;
    bar.onclick = async (e) => {
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (!act) return;
      bar.hidden = true;
      if (act === 'later') return linkBarSkip.add(key);
      await safely(async () =>
        reviewMerge(rows, await api.treePath(c.other.id), {
          local: key,
          title: c.toBranch ? `Updates from “${c.other.name}”` : `Changes from “${c.other.name}”`,
          theirs: c.toBranch ? 'In the main tree' : 'In the copy',
        }),
      );
    };
    return;
  }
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

/* ---------------- people without a name ---------------- */
// "?" stands in for someone whose name isn't known yet. They go last in lists, and one place
// gathers them so the names can be asked about and filled in.
const unnamed = (p) => !/[\p{L}\p{N}]/u.test(`${p.given || ''}${p.family || ''}${p.nickname || ''}${p.nativeName || ''}`);
/** "Daughter of Vijay & Anne", "Married to Arun", "Mother of Meera": how to find someone with no name. */
function howToFind(id) {
  const p = P(id);
  const bits = [];
  const ps = parentsOf(id).map((x) => fullName(P(x.id)));
  if (ps.length) bits.push(`${p.gender === 'female' ? 'Daughter' : p.gender === 'male' ? 'Son' : 'Child'} of ${ps.join(' & ')}`);
  const pt = partnersOf(id).map((x) => fullName(P(x.id)));
  if (pt.length) bits.push(`Married to ${pt.join(', ')}`);
  const kids = childrenOf(id).map((x) => fullName(P(x.id)));
  if (kids.length) bits.push(`${p.gender === 'female' ? 'Mother' : p.gender === 'male' ? 'Father' : 'Parent'} of ${kids.slice(0, 3).join(', ')}${kids.length > 3 ? '…' : ''}`);
  const self = selfId();
  const rel = self && self !== id ? relate(self, id) : null;
  if (rel?.en) bits.unshift(`Your ${rel.en.toLowerCase()}`);
  return bits.join(' · ') || 'Not linked to anyone';
}
function openUnnamed() {
  const list = Object.values(S.people).filter(unnamed);
  if (!list.length) return toast('Everyone in the tree has a name.');
  const how = lookup(() => new Map(list.map((p) => [p.id, howToFind(p.id)]))); // slow one by one in a big tree
  const { d } = htmlDialog(
    `<h2>People without a name</h2>
     <p class="hint">Ask the family who these are. Pick someone to see them in the tree and type their name.</p>
     <ul class="bday-list">${list
       .map(
         (p) => `<li><button type="button" data-goto="${esc(p.id)}"><span class="bday-who"><b>${esc(fullName(p))}${p.living === false ? ' <small>(passed away)</small>' : ''}</b><small>${esc(how.get(p.id))}</small></span></button></li>`,
       )
       .join('')}</ul>
     <div class="actions"><button class="btn primary" value="ok">Done</button></div>`,
    { cls: '' },
  );
  d.querySelectorAll('[data-goto]').forEach((b) =>
    b.addEventListener('click', () => {
      d.close();
      if (L.panelClosed) setPanelClosed(false);
      select(b.dataset.goto, true);
      setTimeout(() => $('#panel [data-field="given"]')?.focus(), 450);
    }),
  );
}

/** Everyone marked "Needs checking" (anyone can tick it; it travels with the family file). */
const toCheck = () => Object.values(S.people).filter((p) => p.needsCheck);
function openToCheck() {
  const list = toCheck().sort((a, b) => fullName(a).localeCompare(fullName(b)));
  if (!list.length) return toast('Nobody is marked as needing a check.');
  const how = lookup(() => new Map(list.map((p) => [p.id, howToFind(p.id)])));
  const { d } = htmlDialog(
    `<h2>Needs checking</h2>
     <p class="hint">People someone wasn’t sure about. Pick one to see them; untick “Needs checking” in their details once it’s settled.</p>
     <ul class="bday-list">${list
       .map(
         (p) => `<li><button type="button" data-goto="${esc(p.id)}"><span class="bday-who"><b>${esc(fullName(p))}</b>${p.checkNote ? `<span class="check-what">${esc(p.checkNote)}</span>` : ''}<small>${esc(how.get(p.id))}</small></span></button></li>`,
       )
       .join('')}</ul>
     <div class="actions"><button class="btn primary" value="ok">Done</button></div>`,
    { cls: '' },
  );
  d.querySelectorAll('[data-goto]').forEach((b) =>
    b.addEventListener('click', () => {
      d.close();
      openDetails(b.dataset.goto, true);
    }),
  );
}

/** What the poster can show, and how to draw it (poster.js does the rest). */
function printTree() {
  const sel = P(ui.selected) ? ui.selected : null;
  const branch = sel ? new Set(descendantsOf([sel])) : new Set();
  for (const x of [...branch]) for (const p of partnersOf(x)) branch.add(p.id);
  openPoster({
    dialog: htmlDialog,
    toast,
    title: nameOf(tree),
    easy: !!L.easySee,
    selfId: selfId(),
    sides: ui.sides || new Map(),
    shown: { pos: ui.pos, buds: ui.buds, folded: ui.foldCounts },
    selected: sel,
    branch,
  });
}

/* ---------------- automatic backups ---------------- */
// Everything lives on this computer. A full backup (private notes, photos and recordings too) is
// saved into a folder you choose, such as a Google Drive or OneDrive folder or a USB drive: once a
// day for each tree you open, keeping the last ten. It opens in Vamsam like any family file.

const localDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
function lastBackupText() {
  const at = (L.backup?.at || {})[tree.id];
  return at ? `last ${ago(at)}` : 'not yet for this tree';
}
let backingUp = false;
/** Backs up the open tree if it's due (or `now`). Quiet unless it fails. */
async function autoBackup(now = false) {
  const b = L.backup;
  if (!tree.id || !b?.dir || backingUp || !Object.keys(S.people).length) return null;
  const last = (b.at || {})[tree.id] || 0;
  if (!now && Date.now() - last < 20 * 3600e3) return null;
  backingUp = true;
  try {
    await saveFirst();
    const path = await api.backupToFolder(b.dir, tree.name || 'Family tree', localDay(), 10);
    setSetting('backup', { ...b, at: { ...(b.at || {}), [tree.id]: Date.now() }, failed: null });
    return path;
  } catch (e) {
    setSetting('backup', { ...b, failed: String(e?.message || e) });
    if (now) throw e;
    toast(`Backup couldn’t be saved: ${String(e?.message || e)}`, true, { label: 'Backups', run: openBackups });
    return null;
  } finally {
    backingUp = false;
  }
}
setInterval(() => autoBackup().catch(() => {}), 3600e3);

async function openBackups() {
  const b = L.backup || {};
  const { d, closed } = htmlDialog(
    `<h2>Automatic backups</h2>
     <p class="hint">Your family tree is kept on this computer only. If the computer is lost or breaks, a backup brings it all back. Pick a folder that is copied somewhere else: a Google Drive, OneDrive or Dropbox folder, or a USB drive.</p>
     <div class="who-box"><b>${b.dir ? esc(b.dir) : 'No backup folder yet'}</b><span>${
       b.dir ? `Once a day for each tree you open · the last 10 kept · ${esc(lastBackupText())}` : 'Backups are off'
     }</span></div>
     ${b.failed ? `<p class="side-warn" role="alert"><b>Last backup failed.</b> ${esc(b.failed)}</p>` : ''}
     <p class="fine">Backups include your private notes, photos and recordings, and are not locked with the family password: keep the folder private. To restore one, open it with ⋯ → Open a family file.</p>
     <div class="actions spread">
       ${b.dir ? '<button class="text-btn danger" value="off">Turn off</button>' : '<span></span>'}
       <div class="left">
         <button class="btn" value="pick">${b.dir ? 'Change folder…' : 'Choose a folder…'}</button>
         ${b.dir ? '<button class="btn primary" value="now">Back up now</button>' : ''}
         <button class="btn" value="cancel">Close</button>
       </div>
     </div>`,
    { cls: '' },
  );
  const act = await closed;
  if (act === 'off') {
    setSetting('backup', { ...b, dir: null });
    return toast('Automatic backups are off.');
  }
  if (act === 'pick') {
    const dir = await api.pickFolder('Choose a folder for Vamsam backups');
    if (!dir) return;
    setSetting('backup', { ...b, dir, failed: null });
    await safely(async () => {
      const path = await autoBackup(true);
      if (path) toast(`Backups are on. First backup saved in ${dir}.`);
    });
    return;
  }
  if (act === 'now')
    await safely(async () => {
      const path = await autoBackup(true);
      if (path) toast('Backup saved.');
    });
}
/** Once a month, for a tree with a fair number of people and no backups: a gentle reminder. */
function nudgeBackup() {
  if (L.backup?.dir || Object.keys(S.people).length < 10) return;
  if (Date.now() - (L.backupNudge || 0) < 30 * 86400e3) return;
  setSetting('backupNudge', Date.now());
  toast('Your tree is only on this computer. Turn on automatic backups to keep a copy safe.', false, { label: 'Set up', run: openBackups });
}

/* ---------------- easier to see ---------------- */
// For older eyes: darker grey text, bigger names in the tree, and nobody faded out when someone is
// picked (the colours still show the close family). Kept on this computer.
function setEasySee(on) {
  setSetting('easySee', on);
  applyEasySee();
  if (Object.keys(S.people).length) renderAll();
  toast(on ? 'Easier to see: on. Bigger names, darker text, nothing faded.' : 'Easier to see: off.');
}
function applyEasySee() {
  document.body.classList.toggle('easy-see', !!L.easySee);
  resetNameWidths();
  const b = $('#menu-easy');
  if (b) b.setAttribute('aria-checked', String(!!L.easySee));
}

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

// Tamil vowel signs are combining marks (\p{M}): they must survive, or Tamil names can't be found.
const norm = (s) =>
  String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N} ]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * The same name spelt the usual other ways in English letters: Lakshmi/Laxmi, Senthil/Sendhil,
 * Murugan/Murukan, Geetha/Gita, Sri/Shree, Vijay/Wijay. Used only for a weaker match.
 */
const loose = (w) =>
  w
    .replace(/x/g, 'ks')
    .replace(/ph/g, 'f')
    .replace(/w/g, 'v')
    .replace(/([bcdgkpstz])h/g, '$1')
    .replace(/ee/g, 'i')
    .replace(/oo/g, 'u')
    .replace(/d/g, 't')
    .replace(/g/g, 'k')
    .replace(/z/g, 's')
    .replace(/y$/, 'i')
    .replace(/(.)\1+/g, '$1');

/** Small edit distance: enough for "Mohammed"/"Muhammad", "Lakshmi"/"Laxmi". */
function near(a, b) {
  if (Math.abs(a.length - b.length) > 2) return false;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length] <= (a.length >= 5 ? 2 : 1);
}

/** Everyday words for relationships, so "grandma", "mum" or "cousin" find the right people. */
const EVERYDAY = [
  [/grandmother/i, 'grandma granny nana nani gran'],
  [/grandfather/i, 'grandpa granddad grandad nana gramps'],
  [/^mother$/i, 'mum mom mummy mommy ma'],
  [/^father$/i, 'dad daddy papa pa'],
  [/brother/i, 'bro'],
  [/sister/i, 'sis'],
  [/husband|wife|partner/i, 'spouse'],
  [/cousin/i, 'cousin'],
  [/aunt|uncle|cousin|niece|nephew/i, 'relative'],
];
const everyday = (en) => (en ? EVERYDAY.filter(([re]) => re.test(en)).map(([, w]) => w).join(' ') : '');

/**
 * What search looks through, worked out once per person and reused for every key pressed
 * (relationships are the slow part). Dropped whenever the tree is redrawn after a change.
 */
const searchCache = new Map(); // whose terms -> rows
function searchIndex(from) {
  const key = from || '';
  if (searchCache.has(key)) return searchCache.get(key);
  const rows = lookup(() => searchRows(from));
  searchCache.set(key, rows);
  return rows;
}
function searchRows(from) {
  const self = selfId();
  const rows = Object.values(S.people).map((p) => {
    const rel = from ? relate(from, p.id, from === self) : null;
    const name = fullName(p);
    const nameWords = norm([p.given, p.middle, p.family].join(' ')).split(' ').filter(Boolean);
    // labelled fields, so a match that isn't on the name can say why it was found
    const fields = [
      ['Known as', p.nickname],
      ['Birth name', p.birthName],
      ['Tamil name', p.nativeName],
      ['', [rel?.en, everyday(rel?.en), rel?.ta?.latin, rel?.ta?.script, p.callLatin, p.callTamil].filter(Boolean).join(' ')],
      ['', personStatus(p.id).label],
      ['Lives in', p.livesIn],
      ['Born in', p.birthPlace],
      ['Native place', p.nativePlace],
      ['Lived in', Array.isArray(p.placesLived) ? p.placesLived.join(', ') : p.placesLived],
      ['Work', p.occupation],
      ['Gothram', p.gothram],
    ]
      .filter(([, v]) => v)
      .map(([label, v]) => ({ label, raw: String(v), n: norm(v) }));
    const words = [...new Set([...nameWords, ...fields.flatMap((f) => f.n.split(' '))])].filter(Boolean);
    return {
      p,
      rel,
      name,
      nameN: norm(name),
      nickN: norm(p.nickname),
      nameWords,
      initials: nameWords.map((w) => w[0]).join(''),
      fields,
      hay: [norm(name), ...fields.map((f) => f.n)].join(' '),
      words,
      looseWords: words.map(loose),
    };
  });
  rows.sort((a, b) => a.name.localeCompare(b.name));
  return rows;
}

/**
 * Best first: the name starts with what was typed; then every word typed begins one of their names
 * (any order) or the initials match ("kr" or "k r" for Kavitha Raman); then a place, relationship
 * or other detail; then other spellings and small typos.
 */
function searchPeople(q, from = fromId()) {
  const rows = searchIndex(from);
  const n = norm(q);
  if (!n) return rows.map((r) => ({ ...r, why: '' }));
  const words = n.split(' ');
  const flat = n.replace(/ /g, '');
  const whyOf = (r) => {
    const f = r.fields.find((x) => x.label && words.some((w) => x.n.split(' ').some((h) => h.startsWith(w))));
    return f ? `${f.label}: ${f.raw}` : '';
  };
  const score = (r) => {
    if (r.nameN.startsWith(n) || (r.nickN && r.nickN.startsWith(n))) return [6, ''];
    if (words.every((w) => r.nameWords.some((h) => h.startsWith(w)))) return [5, ''];
    if (flat.length >= 2 && flat.length <= 4 && /^\p{L}+$/u.test(flat) && r.initials.startsWith(flat) && (words.length > 1 || flat.length === r.initials.length)) return [4, ''];
    if ((' ' + r.hay).includes(' ' + n)) return [3, whyOf(r)]; // from the start of a word: "dad" isn't in "granddad"
    if (words.every((w) => r.words.some((h) => h.startsWith(w)))) return [2, whyOf(r)];
    if (
      words.every((w) => {
        const lw = loose(w);
        return r.words.some((h, i) => (w.length >= 3 && r.looseWords[i].startsWith(lw)) || (w.length >= 4 && near(w, h)));
      })
    )
      return [1, whyOf(r)];
    return [0, ''];
  };
  const out = [];
  for (const r of rows) {
    const [s, why] = score(r);
    if (s) out.push({ ...r, s, why });
  }
  return out.sort((a, b) => b.s - a.s || a.name.localeCompare(b.name));
}

/**
 * A name box with a drop-down of matching people. `relTo()`: whose relationship terms to show
 * beside each name. `skip`: someone to leave out. `onPick(id)`. `onEmpty()`: the box was cleared and left.
 */
function makeCombo(input, listEl, { relTo, current, onPick, onEmpty, after, skip }) {
  let hits = [];
  let active = 0;
  const find = (q) => searchPeople(q, relTo()).filter((h) => h.p.id !== skip);
  const key = input.id;
  const draw = () => {
    listEl.innerHTML = hits.length
      ? hits
          .slice(0, 12)
          .map((h, i) => {
            const term = h.rel ? (L.showTamil !== false && h.rel.ta?.latin ? h.rel.ta.latin : h.rel.en) : '';
            return `<li role="option" id="${key}-hit-${i}" data-id="${esc(h.p.id)}" aria-selected="${i === active}">
              <b>${esc(h.name)}</b><span>${esc([term, yearsLabel(h.p), h.why].filter(Boolean).join(' · '))}</span></li>`;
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
  let leaving = 0;
  input.addEventListener('focus', () => {
    input.select();
    if (leaving) {
      // clicked back in straight away: the tidying up must not empty or close it
      clearTimeout(leaving);
      leaving = 0;
      return draw();
    }
    hits = find('');
    active = Math.max(0, hits.findIndex((h) => h.p.id === current()));
    draw();
  });
  input.addEventListener('input', () => {
    hits = find(input.value);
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
      e.stopPropagation(); // only this list closes; the filter and who is picked stay
      close();
      input.blur();
    }
  });
  input.addEventListener('blur', () => {
    clearTimeout(leaving);
    leaving = setTimeout(() => {
      leaving = 0;
      close();
      if (!input.value.trim() && onEmpty) onEmpty();
      after?.();
    }, 150);
  });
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
  if (b.dataset.side === ui.side) return;
  if (!b.dataset.side) return clearSide();
  // pin the filter to whoever it is for now (kept if it was already on)
  ui.sideOf = b.dataset.side ? sideBase() : null;
  ui.side = b.dataset.side;
  ui.opened = [];
  renderAll();
  // frame whoever remains so elders aren't tucked under the filter buttons
  fitSoon(sideBase());
  sideMissing();
});

/** The edges of the family as drawn, in tree units (null when nothing is). */
function treeBounds() {
  if (!ui.pos.size) return null;
  const b = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity };
  for (const { x, y } of ui.pos.values()) {
    b.x0 = Math.min(b.x0, x);
    b.x1 = Math.max(b.x1, x);
    b.y0 = Math.min(b.y0, y);
    b.y1 = Math.max(b.y1, y);
  }
  return b;
}

/* Arrow keys glide the tree for as long as they are held. */
const ARROWS = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] };
const held = new Set();
function steer() {
  let x = 0;
  let y = 0;
  for (const k of held) (x += ARROWS[k][0]), (y += ARROWS[k][1]);
  viewport.pan(x, y);
}
function letGo() {
  if (!held.size) return;
  held.clear();
  steer();
}
document.addEventListener('keyup', (e) => {
  const k = e.key.toLowerCase();
  if (k === 'meta') letGo(); // a Mac doesn't report keys let go while ⌘ is down
  else if (held.delete(k)) steer();
});
window.addEventListener('blur', letGo);

/** Shift + arrow keys: jump to the nearest person in that direction. */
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
  if (nid === 'existing') return connectPeople(personId, kind);
  if (nid) {
    revealPerson(nid);
    revealAncestor(nid);
    ui.selected = nid;
    renderAll();
    const p = ui.pos.get(nid);
    if (p) viewport.centerOn(p.x, p.y);
    else if (ui.side) toast(`${shortName(P(nid))} isn’t on the side being shown. Click empty space (or press Esc) to see everyone.`);
  }
}

/** A link between two people who are both in the tree already. */
async function connectPeople(personId, kind) {
  const other = await openConnect($('#add-dialog'), personId, {
    kind,
    combo: (input, listEl, opts) => makeCombo(input, listEl, { relTo: () => personId, ...opts }),
  });
  if (!other) return;
  revealPerson(other);
  revealAncestor(other);
  ui.selected = personId;
  renderAll();
  keepClear(personId);
  toast(`${shortName(P(personId))} and ${shortName(P(other))} are connected.`, false, { label: 'Undo', run: doUndo });
}

/** A list of brothers & sisters or children, added in one go. */
async function addSeveral(personId) {
  const added = await openAddMany($('#add-dialog'), personId);
  if (!added.length) return;
  revealPerson(added[0]);
  revealAncestor(added[0]);
  ui.selected = personId;
  renderAll();
  keepClear(personId);
  toast(`Added ${plural(added.length, 'person', 'people')}.`, false, { label: 'Undo', run: doUndo });
}

/** Undo / redo; someone who comes back (an undone removal, a redone add) is selected and shown. */
function stepHistory(fn) {
  const before = new Set(Object.keys(S.people));
  if (!fn()) return;
  const back = Object.keys(S.people).find((id) => !before.has(id));
  if (back) {
    revealPerson(back);
    revealAncestor(back);
    ui.selected = back;
  }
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

/* ---------------- the guide ---------------- */

/** "How to use Vamsam". "Show me where" closes it, points at the real button, and offers a way back. */
function showGuide(start = 0, { must = false } = {}) {
  setSetting('tutorialSeen', true);
  openTutorial({
    start,
    must,
    onFinish: () => {
      setSetting('tutorialDone', true);
      setSetting('tutorialDue', false);
    },
    canShow: () => !$('#shell').hidden,
    onShow: (sel, page) => {
      if (sel.startsWith('#panel') && L.panelClosed) setPanelClosed(false);
      const el = document.querySelector(sel);
      if (el) {
        el.scrollIntoView({ block: 'nearest' });
        el.classList.remove('tut-pulse');
        void el.offsetWidth; // restart the animation
        el.classList.add('tut-pulse');
        setTimeout(() => el.classList.remove('tut-pulse'), 6200);
      }
      toast('It’s the part flashing red.', false, { label: 'Back to the guide', run: () => showGuide(page) });
    },
  });
}

/** Someone just said who they are: the guide opens and stays until its last page, once per computer. */
function guideAfterThisIsMe() {
  if (L.tutorialDone) return;
  setSetting('tutorialDue', true); // closing Vamsam halfway brings it back next time
  setTimeout(() => {
    if (!document.querySelector('dialog.tut')) showGuide(0, { must: true });
  }, 500);
}

/* ---------------- wiring ---------------- */

$('#undo').addEventListener('click', doUndo);
$('#redo').addEventListener('click', doRedo);
$('#tamil-toggle').addEventListener('change', (e) => {
  setSetting('showTamil', e.target.checked);
  renderPanelNow();
});
$('#tree-switch').addEventListener('click', openTrees);
// the ✕ on the details panel: the tree takes the whole window; "‹ Details" brings the panel back
function setPanelClosed(closed) {
  $('#shell').classList.toggle('panel-closed', closed);
  $('#panel-open').hidden = !closed;
  $('#panel-x').hidden = closed;
  if (!!L.panelClosed !== closed) setSetting('panelClosed', closed);
  if (!closed) fitPanelText($('#panel'));
}
$('#panel-x').addEventListener('click', () => setPanelClosed(true));
$('#panel-open').addEventListener('click', () => setPanelClosed(false));
$('#bday-btn').addEventListener('click', openBirthdays);
document.querySelectorAll('.tab').forEach((t) =>
  t.addEventListener('click', () => {
    if (ui.view !== t.dataset.view) ui.opened = [];
    ui.view = t.dataset.view;
    renderAll();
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
  // "Make a copy of Dad's side…" only while a side is shown
  const b = $('#menu-branch');
  const x = ui.side && sideChoices().find((c) => c.w === ui.side);
  b.hidden = !x;
  if (x) b.innerHTML = `Make a copy of ${sideWord(x.w)}…<small>${esc(sideLabel(x.base, x.w))} · ${plural(x.people.size, 'person', 'people')}</small>`;
  const nn = Object.values(S.people).filter(unnamed).length;
  $('#menu-unnamed').hidden = !nn;
  $('#menu-unnamed').innerHTML = `People without a name…<small class="menu-sub">${plural(nn, 'person', 'people')} to fill in</small>`;
  const nc = toCheck().length;
  $('#menu-tocheck').hidden = !nc;
  $('#menu-tocheck').innerHTML = `Needs checking…<small class="menu-sub">${plural(nc, 'person', 'people')}</small>`;
  $('#menu-backup small').textContent = L.backup?.dir ? `on · ${lastBackupText()}` : 'off · keep a copy safe';
  menu.hidden = !menu.hidden;
  menuBtn.setAttribute('aria-expanded', String(!menu.hidden));
});
document.addEventListener('click', (e) => {
  if (!menu.contains(e.target)) closeMenu();
});
menu.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    e.stopPropagation();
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
  if (act === 'branch') openBranch();
  if (act === 'password') safely(openFamilyPassword);
  if (act === 'import') pickAndImport();
  if (act === 'merge') pickAndMerge();
  if (act === 'versions') openVersions();
  if (act === 'whoami') openWhoAmI();
  if (act === 'bdays') openBirthdays();
  if (act === 'links') offerParentFixes();
  if (act === 'easy') setEasySee(!L.easySee);
  if (act === 'unnamed') openUnnamed();
  if (act === 'backup') openBackups();
  if (act === 'tocheck') openToCheck();
  if (act === 'poster') printTree();
  if (act === 'fit') viewport.fit(ui.pos);
  if (act === 'me') centerOnMe();
  if (act === 'help') $('#help-dialog').showModal();
  if (act === 'guide') showGuide();
  if (act === 'about') openAbout();
});

document.addEventListener('keydown', (e) => {
  const el = document.activeElement;
  // a ticked box isn't typing: the keys still work the tree after it
  const typing = (/^(INPUT|TEXTAREA|SELECT)$/.test(el?.tagName) && el.type !== 'checkbox') || el?.isContentEditable;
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
    flush().then((ok) => (ok ? toast('Everything is saved — Vamsam saves as you go') : toast('Couldn’t save yet. Vamsam keeps trying.', true)));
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
    const dir = ARROWS[k];
    if (dir) {
      // someone going through the details with the keyboard scrolls those, not the tree
      if (!menu.hidden || el?.matches?.('#panel :focus-visible')) return;
      e.preventDefault();
      if (e.shiftKey) {
        letGo();
        if (ui.selected) moveSelection(...dir);
      } else {
        held.add(k);
        steer();
      }
    } else if (k === 'escape' && !menu.hidden) {
      closeMenu();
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
    if (!L.tutorialSeen) setTimeout(() => showGuide(), 500);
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
    if (!L.tutorialSeen) setTimeout(() => showGuide(), 800);
  }),
);
$('#welcome-import').addEventListener('click', pickAndImport);
$('#welcome-trees').addEventListener('click', openTrees);
$('#welcome-guide').addEventListener('click', () => showGuide());

// The "scroll to zoom" tip goes away once someone has moved the tree, and stays away.
const hint = $('.hint-line');
svg.addEventListener('pointerdown', () => {
  if (!L.hintSeen) setSetting('hintSeen', true);
  hint.hidden = true;
}, { once: true });

// names in the panel are measured to fit: again once the fonts have arrived
document.fonts?.addEventListener?.('loadingdone', () => fitPanelText($('#panel')));

let fitTimer = null;
window.addEventListener('resize', () => {
  clearTimeout(fitTimer);
  fitTimer = setTimeout(() => {
    renderFinder(); // the name in the search box may fit differently now
    fitPanelText($('#panel'));
  }, 200);
});

/* ---------------- start ---------------- */

if (IS_MAC) {
  document.querySelectorAll('kbd').forEach((k) => (k.textContent = k.textContent.replace(/^Ctrl/, '⌘')));
  document.querySelectorAll('[title*="Ctrl"]').forEach((el) => (el.title = el.title.replace(/Ctrl\+/g, '⌘')));
  const tip = $('.hint-line');
  if (tip?.dataset.hintMac) tip.textContent = tip.dataset.hintMac;
}

(async () => {
  try {
    await loadLocal();
    if (isDesktop) appVersion = await T.app.getVersion();
    setAppVersion(appVersion);
    $('#menu-ver').textContent = appVersion === 'web preview' ? '' : `v${appVersion}`;
    autoCheckSoon();
    applyTextSize();
    applyEasySee();
    if (L.hintSeen) hint.hidden = true;
    if (L.panelClosed) setPanelClosed(true);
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
    if (last && L.tutorialDue && selfId()) guideAfterThisIsMe();
    else if (last && !L.tutorialSeen && !L.tutorialOffered) {
      setSetting('tutorialOffered', true);
      setTimeout(() => toast('New: a step-by-step guide to Vamsam, also in ⋯ → How to use Vamsam.', false, { label: 'Open the guide', run: () => showGuide() }), 2500);
    }
  } catch (e) {
    console.error('Could not start', e);
    renderAll();
    toast(`Couldn’t open your family tree: ${e?.message || e}`, true);
  }
})();

// a family file double-clicked while Vamsam is already open (or while it was starting)
async function openHandedFile() {
  const f = await api.takeOpenedFile().catch(() => null);
  if (!f) return;
  document.querySelectorAll('dialog[open]').forEach((d) => d.close());
  await safely(() => importFile(f));
}
Promise.resolve(api.onFileOpened(openHandedFile)).then(() => setTimeout(openHandedFile, 1500)).catch(console.error);

// expose for debugging in the browser console
window.vamsam = { S, L, tree, flush, api, importFile, reviewMerge };
