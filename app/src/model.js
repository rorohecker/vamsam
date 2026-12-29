// The family data, every change to it, autosave and undo.
//
// person: { id, given, middle, family, birthName, nickname, nativeName, gender, born, birthPlace,
//           living, died, deathPlace, livesIn, placesLived, phone, email, address,
//           familyNotes (shared), notes (private), callLatin, callTamil (what you call them), hasPhoto }
// media:  { id, person, kind: photo | audio, mime, caption, date, added, w, h, secs }
//          (the bytes are stored apart and fetched when shown: see media.js)
// union:  { id, partners: [personId, personId?], status, since }   (a couple, or a single parent)
// link:   { id, child, union, type }   type: birth | adopted | step | foster | guardian
// Siblings are never stored: they are worked out from shared unions/parents.
//
// Every row also carries `_ft`: { field: last-edited ms }. Merging uses it to tell which side
// changed a detail more recently. Fields this version doesn't know (from a newer Vamsam) are
// kept untouched, so files can travel between old and new copies of the app without loss.

import { api } from './store.js';

// Rows this side writes. The tree's 'meta' rows (name, family id) are managed by the backend.
const TABLES = ['people', 'unions', 'links', 'photos', 'media'];

export const S = {
  people: {},
  unions: {},
  links: {},
  photos: {},
  media: {},
};

/** The open tree: { id, name, uid, people, updated, newer: app version that wrote a newer format } */
export const tree = { id: null, name: '' };

/** Bumped only when older apps would misread a file. Unknown fields alone never need a bump. */
export const FORMAT = 2;
let appVersion = '';
export const setAppVersion = (v) => (appVersion = v);

/** People, couples and links removed from this tree: { table: { id: ms } }. Lets a merge tell
 *  "removed here" apart from "never had it". */
export let removed = {};
let savedRemoved = '{}';
let formatOk = false;
const PRIVATE = new Set(['notes', 'callLatin', 'callTamil']);
const SKIP_STAMP = new Set(['_ft', '_t', 'id']);

export const uid = () =>
  crypto.randomUUID ? crypto.randomUUID() : 'id-' + Math.random().toString(36).slice(2) + Date.now().toString(36);

/* ---------------- this computer's settings ---------------- */
// Never stored in a tree, so sharing a family file never shares who *you* are.

export const L = { lastTree: null, selfByTree: {}, showTamil: true };
let localTimer = null;

export async function loadLocal() {
  Object.assign(L, await api.getLocal());
  L.selfByTree = L.selfByTree || {};
}
export function saveLocal(now = false) {
  clearTimeout(localTimer);
  const go = () => api.setLocal({ ...L }).catch((e) => console.error('settings', e));
  if (now) return go();
  localTimer = setTimeout(go, 200);
}
export function setSetting(k, v) {
  L[k] = v;
  saveLocal();
}
export const selfId = () => {
  const id = L.selfByTree[tree.id];
  return id && S.people[id] ? id : null;
};
export function setSelf(id) {
  if (id) L.selfByTree[tree.id] = id;
  else delete L.selfByTree[tree.id];
  saveLocal();
}

/* ---------------- persistence ---------------- */

let saved = Object.fromEntries(TABLES.map((t) => [t, {}]));
let saveTimer = null;
let opening = false; // another tree is being opened
let saving = Promise.resolve();
const statusListeners = new Set();

export function onStatus(fn) {
  statusListeners.add(fn);
}
function setStatus(s, err) {
  statusListeners.forEach((fn) => fn(s, err));
}

const ser = (t, v) => (t === 'photos' ? v : JSON.stringify(v));

/** Opens a tree: saves the current one first, then loads everything and clears undo. */
export async function openTree(id) {
  if (!(await flush())) throw new Error('the last changes to this tree couldn’t be saved yet, so it stays open. Is the disk full?');
  // nothing may change or be saved until the new tree is all here: it would land in the wrong one
  const from = tree.id;
  let info;
  let db;
  opening = true;
  try {
    info = await api.openTree(id);
    db = await api.loadAll();
  } catch (e) {
    if (from) await api.openTree(from).catch((x) => console.error('reopen', x)); // the old one stays open
    throw e;
  } finally {
    opening = false;
  }
  Object.assign(tree, info);
  S.people = db.people;
  S.unions = db.unions;
  S.links = db.links;
  S.photos = db.photos;
  S.media = db.media || {};
  normalize();
  saved = Object.fromEntries(TABLES.map((t) => [t, {}]));
  for (const t of TABLES) for (const [rid, v] of Object.entries(S[t])) saved[t][rid] = ser(t, v);
  removed = db.meta?.removed && typeof db.meta.removed === 'object' ? structuredClone(db.meta.removed) : {};
  savedRemoved = JSON.stringify(removed);
  const fmt = db.meta?.format;
  tree.newer = fmt && +fmt.format > FORMAT ? fmt.app || 'a newer version' : null;
  // stamp the file with this app's format once, unless a newer app wrote it (keep its stamp)
  formatOk = !!fmt && (+fmt.format > FORMAT || (+fmt.format === FORMAT && fmt.app === appVersion));
  // version 0.1 kept "who you are" inside the tree; move it to this computer's settings
  const legacySelf = db.meta?.settings?.selfId;
  if (legacySelf && !L.selfByTree[id] && S.people[legacySelf]) L.selfByTree[id] = legacySelf;
  L.lastTree = id;
  saveLocal();
  undoStack.length = 0;
  redoStack.length = 0;
  lastKey = null;
  return info;
}

/** Makes rows from older or newer files safe to use, without dropping anything. */
function normalize() {
  for (const u of Object.values(S.unions)) if (!Array.isArray(u.partners)) u.partners = [u.partners].filter(Boolean);
  for (const l of Object.values(S.links)) if (!l.type) l.type = 'birth';
  for (const [id, p] of Object.entries(S.people)) if (!p.id) p.id = id;
}

/** Field-by-field differences between two rows, ignoring bookkeeping. */
export function changedFields(a = {}, b = {}) {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].filter((k) => !SKIP_STAMP.has(k) && JSON.stringify(a[k]) !== JSON.stringify(b[k]));
}
export const isPrivateField = (k) => PRIVATE.has(k);

export function closeTree() {
  clearTimeout(saveTimer); // a save still waiting must not land in the next (or a deleted) tree
  saveTimer = null;
  tree.id = null;
  tree.name = '';
  S.people = {};
  S.unions = {};
  S.links = {};
  S.photos = {};
  S.media = {};
  saved = Object.fromEntries(TABLES.map((t) => [t, {}]));
  removed = {};
  savedRemoved = '{}';
  undoStack.length = 0;
  redoStack.length = 0;
}

function scheduleSave() {
  setStatus('saving');
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, 350);
}

/**
 * Writes only the rows that differ from what is on disk. Resolves true once everything is saved,
 * false if it couldn't be: nothing that replaces or closes the tree may go ahead then.
 */
export function flush() {
  clearTimeout(saveTimer);
  saving = saving.then(async () => {
    if (!tree.id || opening) return true;
    const changes = [];
    const next = {};
    const ts = Date.now();
    // a new profile photo counts as an edit to that person (so merging can pick the newer photo)
    const photoChanged = new Set(
      [...Object.keys(S.photos), ...Object.keys(saved.photos)].filter((id) => saved.photos[id] !== ser('photos', S.photos[id])),
    );
    for (const t of TABLES) {
      next[t] = {};
      for (const [rid, v] of Object.entries(S[t])) {
        let s = ser(t, v);
        const photo = t === 'people' && photoChanged.has(rid);
        if (saved[t][rid] !== s || photo) {
          if (t !== 'photos' && v && typeof v === 'object') {
            // note which details changed, and when
            const before = saved[t][rid] ? JSON.parse(saved[t][rid]) : {};
            const fields = changedFields(before, v);
            if (photo) fields.push('photo');
            const was = before._ft || {};
            const has = v._ft || {};
            // Details that came from a merge keep the time they were really edited, so an old one
            // doesn't look new to the next relative; undo never loses the times of other details.
            const kept = (f) => has[f] && (saved[t][rid] ? has[f] > (was[f] || 0) : !removed[t]?.[rid]);
            if (fields.length || Object.keys(was).some((f) => has[f] !== was[f])) {
              v._ft = { ...was, ...has };
              for (const f of Object.keys(was)) v._ft[f] = Math.max(was[f], has[f] || 0);
              for (const f of fields) v._ft[f] = kept(f) ? Math.min(has[f], ts) : ts;
              s = ser(t, v);
            }
          }
          changes.push({ table: t, id: rid, data: s });
          if (removed[t]?.[rid]) delete removed[t][rid]; // brought back (undo, or a merge)
        }
        next[t][rid] = s;
      }
      for (const rid of Object.keys(saved[t]))
        if (!(rid in S[t])) {
          changes.push({ table: t, id: rid, data: null });
          (removed[t] ||= {})[rid] = ts;
        }
    }
    const rem = JSON.stringify(removed);
    if (rem !== savedRemoved) changes.push({ table: 'meta', id: 'removed', data: rem });
    if (!formatOk && (changes.length || Object.keys(S.people).length))
      changes.push({ table: 'meta', id: 'format', data: JSON.stringify({ format: FORMAT, app: appVersion }) });
    try {
      await api.saveChanges(changes, tree.id);
      saved = next;
      savedRemoved = rem;
      formatOk = true;
      setStatus('saved');
      return true;
    } catch (e) {
      console.error(e);
      setStatus('error', e);
      clearTimeout(saveTimer);
      saveTimer = setTimeout(flush, 5000); // try again by itself
      return false;
    }
  });
  return saving;
}
window.addEventListener('beforeunload', () => {
  flush();
  saveLocal(true);
});

/* ---------------- changes + undo ---------------- */

const undoStack = [];
const redoStack = [];
let lastKey = null;
let lastTime = 0;

function snapshot() {
  return {
    people: structuredClone(S.people),
    unions: structuredClone(S.unions),
    links: structuredClone(S.links),
    photos: { ...S.photos },
    media: structuredClone(S.media),
  };
}
function restore(s) {
  S.people = s.people;
  S.unions = s.unions;
  S.links = s.links;
  S.photos = s.photos;
  S.media = s.media;
}

/**
 * Every change goes through here. Changes sharing a `key` within 2 s (typing in one field)
 * become one undo step.
 */
export function mutate(fn, { key = null } = {}) {
  if (opening) throw new Error('another family tree is just being opened');
  const now = Date.now();
  if (!(key && key === lastKey && now - lastTime < 2000)) {
    undoStack.push(snapshot());
    if (undoStack.length > 300) undoStack.shift();
    redoStack.length = 0;
  }
  lastKey = key;
  lastTime = now;
  index = null;
  const r = fn(S);
  scheduleSave();
  return r;
}

export const canUndo = () => undoStack.length > 0;
export const canRedo = () => redoStack.length > 0;
export function undo() {
  if (opening || !undoStack.length) return false;
  redoStack.push(snapshot());
  restore(undoStack.pop());
  lastKey = null;
  scheduleSave();
  return true;
}
export function redo() {
  if (opening || !redoStack.length) return false;
  undoStack.push(snapshot());
  restore(redoStack.pop());
  lastKey = null;
  scheduleSave();
  return true;
}

/* ---------------- queries ---------------- */

export const P = (id) => S.people[id];
export const ids = () => Object.keys(S.people);

export function shortName(p) {
  if (!p) return '';
  return p.given || p.nickname || p.family || 'Unnamed';
}
export function fullName(p) {
  if (!p) return '';
  const n = [p.given, p.middle, p.family].filter(Boolean).join(' ');
  return n || p.nickname || 'Unnamed';
}
export function initial(p) {
  return (shortName(p).trim()[0] || '?').toUpperCase();
}
export function birthYear(p) {
  const m = String(p?.born || '').match(/(\d{4})/);
  return m ? +m[1] : null;
}
/**
 * Negative when a is older than b, positive when younger, 0 when unknown.
 * An order chosen by hand (birthOrder, 1 = eldest) wins over birth years.
 */
export function ageCompare(a, b) {
  const pa = P(a);
  const pb = P(b);
  const oa = +pa?.birthOrder || 0;
  const ob = +pb?.birthOrder || 0;
  if (oa && ob && oa !== ob) return oa - ob;
  const da = String(pa?.born || '').match(/\d{4}(-\d{1,2}(-\d{1,2})?)?/)?.[0];
  const db = String(pb?.born || '').match(/\d{4}(-\d{1,2}(-\d{1,2})?)?/)?.[0];
  if (!da || !db) return 0;
  const key = (d) => d.split('-').map((n, i) => (i ? n.padStart(2, '0') : n)).join('-');
  const ya = da.slice(0, 4), yb = db.slice(0, 4);
  if (ya !== yb) return +ya - +yb;
  // same year: only full dates on both sides can tell them apart
  return da.length > 4 && db.length > 4 ? (key(da) < key(db) ? -1 : key(da) > key(db) ? 1 : 0) : 0;
}
export function oldestFirst(ids) {
  return [...ids].sort(ageCompare);
}
export function yearsLabel(p) {
  if (!p) return '';
  const b = birthYear(p);
  const dm = String(p.died || '').match(/(\d{4})/);
  if (p.living === false) {
    if (b && dm) return `${b} – ${dm[1]}`;
    if (dm) return `d. ${dm[1]}`;
    return b ? `${b} – ` : 'Deceased';
  }
  return b ? `b. ${b}` : '';
}

// Working something out for everyone (search, drawing) asks who is linked to whom many thousands of
// times. Inside `lookup` the links are sorted by person once, instead of read through every time.
let index = null;
const live = () => (index && index.unions === S.unions && index.links === S.links && index.people === S.people ? index : null);
/** Runs `fn` with fast lookups. `fn` must only read the tree, and not wait for anything. */
export function lookup(fn) {
  if (live()) return fn();
  const add = (map, k, v) => (map.get(k) || map.set(k, []).get(k)).push(v);
  const x = { people: S.people, unions: S.unions, links: S.links, unionsOf: new Map(), ofUnion: new Map(), ofChild: new Map(), at: new Map(), paths: new Map() };
  for (const u of Object.values(S.unions)) for (const p of new Set(u.partners)) add(x.unionsOf, p, u);
  Object.values(S.links).forEach((l, i) => (x.at.set(l, i), add(x.ofUnion, l.union, l), add(x.ofChild, l.child, l)));
  const before = index;
  index = x;
  try {
    return fn();
  } finally {
    index = before;
  }
}

export function unionsOf(id) {
  const x = live();
  return x ? [...(x.unionsOf.get(id) || [])] : Object.values(S.unions).filter((u) => u.partners.includes(id));
}
export function linksOfUnion(unionId) {
  const x = live();
  return x ? [...(x.ofUnion.get(unionId) || [])] : Object.values(S.links).filter((l) => l.union === unionId);
}
/** The unions this person is a child of, with the link type. */
export function parentLinks(id) {
  return (live()?.ofChild.get(id) || (live() ? [] : Object.values(S.links)))
    .filter((l) => l.child === id && S.unions[l.union])
    .map((l) => ({ link: l, union: S.unions[l.union] }));
}
/** [{ id, type, union }] */
export function parentsOf(id) {
  const out = [];
  for (const { link, union } of parentLinks(id))
    for (const p of union.partners) if (S.people[p]) out.push({ id: p, type: link.type, union: union.id });
  return out;
}
/** [{ id, type, union }] */
export function childrenOf(id) {
  const out = [];
  for (const u of unionsOf(id))
    for (const l of linksOfUnion(u.id)) if (S.people[l.child]) out.push({ id: l.child, type: l.type, union: u.id });
  return out;
}
/** [{ id, union }] */
export function partnersOf(id) {
  return unionsOf(id).flatMap((u) => u.partners.filter((p) => p !== id && S.people[p]).map((p) => ({ id: p, union: u })));
}
/** Children of the same union when that union has no recorded parents. */
export function coChildren(id) {
  const out = [];
  for (const { union } of parentLinks(id))
    if (union.partners.length === 0)
      for (const l of linksOfUnion(union.id)) if (l.child !== id && S.people[l.child]) out.push(l.child);
  return out;
}
/** Map siblingId -> 'full' | 'half'. Step relations are left out. */
export function siblingsOf(id) {
  const mine = parentLinks(id).filter((x) => x.link.type !== 'step');
  const myUnions = new Set(mine.map((x) => x.union.id));
  const myParents = new Set(mine.flatMap((x) => x.union.partners));
  const res = new Map();
  const x = live();
  let links;
  if (x) {
    // only the families this could come from, in the same order as reading them all
    const unions = new Set([...myUnions, ...[...myParents].flatMap((p) => (x.unionsOf.get(p) || []).map((u) => u.id))]);
    links = [...unions].flatMap((u) => x.ofUnion.get(u) || []).sort((a, b) => x.at.get(a) - x.at.get(b));
  } else links = Object.values(S.links);
  for (const l of links) {
    if (l.child === id || l.type === 'step' || !S.people[l.child]) continue;
    const u = S.unions[l.union];
    if (!u) continue;
    if (myUnions.has(u.id)) res.set(l.child, 'full');
    else if (u.partners.some((p) => myParents.has(p)) && !res.has(l.child)) res.set(l.child, 'half');
  }
  return res;
}
export function neighbors(id) {
  // brothers and sisters (same parents) are one step apart, so an aunt is reached through your
  // mother, not up through your grandmother and back down
  const full = [...siblingsOf(id)].filter(([, k]) => k === 'full').map(([x]) => x);
  return [
    ...parentsOf(id).map((x) => x.id),
    ...full,
    ...coChildren(id),
    ...childrenOf(id).map((x) => x.id),
    ...partnersOf(id).map((x) => x.id),
  ];
}

/** Shortest chain of people from a to b, or [] if unconnected. */
export function pathBetween(a, b) {
  if (!a || !b || !S.people[a] || !S.people[b]) return [];
  if (a === b) return [a];
  const x = live();
  let prev = x?.paths.get(a);
  if (!prev) {
    prev = new Map([[a, null]]);
    const q = [a];
    while (q.length) {
      const c = q.shift();
      if (c === b && !x) break; // with fast lookups the whole way round is kept for the next person
      for (const n of neighbors(c))
        if (!prev.has(n)) {
          prev.set(n, c);
          q.push(n);
        }
    }
    x?.paths.set(a, prev);
  }
  if (!prev.has(b)) return [];
  const chain = [];
  for (let c = b; c; c = prev.get(c)) chain.unshift(c);
  return chain;
}

function walk(starts, step) {
  const seen = new Set(starts);
  const q = [...starts];
  while (q.length) {
    const c = q.shift();
    for (const n of step(c)) if (!seen.has(n)) {
      seen.add(n);
      q.push(n);
    }
  }
  return seen;
}
export const ancestorsOf = (id) =>
  walk([id], (c) => parentsOf(c).filter((x) => x.type !== 'step').map((x) => x.id));
export const descendantsOf = (roots) =>
  walk(roots, (c) => childrenOf(c).filter((x) => x.type !== 'step').map((x) => x.id));

/** Which side of the family each person is on, relative to you: p (father's), m (mother's), c (you & siblings), in (married in). */
/** Everyone on one parent's side: their ancestors, each ancestor's brothers and sisters (also when
 *  those siblings are linked without parents), and all of their descendants. */
export function sideOf(par) {
  if (!par || !S.people[par]) return new Set();
  const roots = new Set();
  for (const a of ancestorsOf(par)) {
    roots.add(a);
    for (const s of siblingsOf(a).keys()) roots.add(s);
    for (const s of coChildren(a)) roots.add(s);
  }
  return descendantsOf([...roots]);
}
/** The parents' brothers and sisters (aunts and uncles by blood). */
export function auntsUnclesOf(id) {
  const out = new Set();
  for (const p of parentsOf(id).filter((x) => x.type !== 'step'))
    for (const s of [...siblingsOf(p.id).keys(), ...coChildren(p.id)]) out.add(s);
  return out;
}

/**
 * Someone who married into the family (or belongs to a husband's or wife's own family): not related
 * to you by blood, but tied to people in the tree. Without a "you", whoever has no parents here
 * while their husband or wife does. `sides` is what computeSides(selfId) gave.
 */
export function marriedIn(id, sides, selfId) {
  if (id === selfId) return false;
  if (selfId && S.people[selfId]) return (sides.get(id) || 'in') === 'in' && (unionsOf(id).length > 0 || parentLinks(id).length > 0);
  return !parentLinks(id).length && partnersOf(id).some((p) => parentLinks(p.id).length > 0);
}

/**
 * Whether to offer adding someone's parents over their head: not when they are already here, and not
 * for people who married in, which includes your own ancestors' husbands and wives (a grandmother
 * whose husband's parents are in the tree). Their parents can still be added from their details.
 */
export function wantsParents(id, sides, selfId) {
  if (parentLinks(id).length) return false;
  if (id === selfId) return true;
  return !marriedIn(id, sides, selfId) && !partnersOf(id).some((p) => parentLinks(p.id).length > 0);
}

export function computeSides(selfId) {
  const side = new Map();
  if (!selfId || !S.people[selfId]) return side;
  const ps = parentsOf(selfId).filter((x) => x.type !== 'step').map((x) => x.id);
  let father = ps.find((id) => P(id)?.gender === 'male');
  let mother = ps.find((id) => P(id)?.gender === 'female');
  if (!father) father = ps.find((id) => id !== mother);
  if (!mother) mother = ps.find((id) => id !== father);
  const core = descendantsOf([selfId, ...siblingsOf(selfId).keys(), ...coChildren(selfId)]);
  const pat = sideOf(father);
  const mat = sideOf(mother);
  for (const id of ids()) {
    side.set(id, core.has(id) ? 'c' : pat.has(id) ? 'p' : mat.has(id) ? 'm' : 'in');
  }
  return side;
}

/* ---------------- edits ---------------- */

export function newPerson(fields = {}) {
  const id = uid();
  S.people[id] = { id, given: '', family: '', gender: '', living: true, ...fields };
  return id;
}
export function newUnion(partners, fields = {}) {
  const id = uid();
  S.unions[id] = { id, partners: partners.filter(Boolean), status: partners.filter(Boolean).length > 1 ? 'married' : '', ...fields };
  return id;
}
export function newLink(child, union, type = 'birth') {
  const id = uid();
  S.links[id] = { id, child, union, type };
  return id;
}

/** Removes a person and tidies up empty unions. */
export function removePerson(id) {
  delete S.people[id];
  delete S.photos[id];
  for (const x of Object.values(S.media)) if (x.person === id) delete S.media[x.id];
  for (const l of Object.values(S.links)) if (l.child === id) delete S.links[l.id];
  for (const u of Object.values(S.unions)) {
    if (u.partners.includes(id)) u.partners = u.partners.filter((p) => p !== id);
  }
  pruneUnions();
}
export function pruneUnions() {
  for (const u of Object.values(S.unions)) {
    const kids = linksOfUnion(u.id).length;
    if (u.partners.length === 0 && kids < 2) {
      for (const l of linksOfUnion(u.id)) delete S.links[l.id];
      delete S.unions[u.id];
    } else if (u.partners.length === 1 && kids === 0) {
      delete S.unions[u.id];
    }
  }
}

/**
 * Children recorded with only one parent, when that parent has exactly one partner in the tree.
 * This happens when a parent is added first and their husband or wife later. Each suggestion:
 * { key, parent, other, couple, links: [link ids], kids: [child ids] }.
 */
export function loneParentFixes() {
  const out = [];
  for (const solo of Object.values(S.unions)) {
    if (solo.partners.length !== 1) continue;
    const parent = solo.partners[0];
    if (!S.people[parent]) continue;
    const links = linksOfUnion(solo.id).filter((l) => S.people[l.child] && l.type !== 'step');
    if (!links.length) continue;
    const couples = unionsOf(parent).filter((u) => u.partners.length === 2 && u.partners.every((p) => S.people[p]));
    if (couples.length !== 1) continue; // several partners: can't tell which one
    const couple = couples[0];
    const other = couple.partners.find((p) => p !== parent);
    // skip a child who is already linked to the couple too
    const already = new Set(linksOfUnion(couple.id).map((l) => l.child));
    const ok = links.filter((l) => !already.has(l.child));
    if (!ok.length) continue;
    out.push({ key: solo.id, parent, other, couple: couple.id, links: ok.map((l) => l.id), kids: ok.map((l) => l.child) });
  }
  return out;
}
/** Moves the children of the chosen suggestions to the couple. Call inside mutate. */
export function applyParentFixes(fixes) {
  for (const f of fixes) for (const id of f.links) if (S.links[id] && S.unions[f.couple]) S.links[id].union = f.couple;
  pruneUnions();
}

/**
 * Who disappears when the ancestors of `ids` aren't shown, among the people in `within`: their
 * parents, grandparents and so on, plus everyone who only belongs through those ancestors (great-
 * uncles, cousins...). The person, their brothers and sisters, and you with everyone still tied to
 * you, stay. Someone whose ancestors include you is skipped: that would hide you.
 * Returns { hidden: Set, owners: [the ids that apply here] }.
 */
export function ancestorsHiddenBy(ids, within, self = null) {
  const up = new Map(ids.filter((id) => S.people[id]).map((id) => [id, ancestorsOf(id)]));
  const owners = [...up.keys()].filter((id) => within.has(id) && (id === self || !up.get(id).has(self)));
  const gone = new Set();
  for (const id of owners) for (const a of up.get(id)) if (a !== id && within.has(a)) gone.add(a);
  if (!gone.size) return { hidden: gone, owners };
  // who is tied to whom: couples, parents and children, and brothers and sisters (also half ones),
  // who stay tied to each other when their parents aren't shown
  const near = new Map();
  const tie = (list) => {
    for (const a of list) {
      if (!near.has(a)) near.set(a, new Set());
      for (const b of list) if (a !== b) near.get(a).add(b);
    }
  };
  const kidsOf = new Map(); // parent -> all their children
  const kidsIn = new Map(); // couple -> children
  for (const l of Object.values(S.links)) {
    const u = S.unions[l.union];
    if (!u || !within.has(l.child)) continue;
    (kidsIn.get(u.id) || kidsIn.set(u.id, []).get(u.id)).push(l.child);
    if (l.type !== 'step') for (const p of u.partners) (kidsOf.get(p) || kidsOf.set(p, []).get(p)).push(l.child);
  }
  for (const u of Object.values(S.unions)) tie([...u.partners.filter((p) => within.has(p)), ...(kidsIn.get(u.id) || [])]);
  for (const kids of kidsOf.values()) tie(kids);
  const starts = [...owners, self].filter((id) => id && within.has(id) && !gone.has(id));
  const before = walk(starts, (c) => near.get(c) || []);
  const after = walk(starts, (c) => [...(near.get(c) || [])].filter((x) => !gone.has(x)));
  const hidden = new Set(gone);
  for (const id of before) if (!after.has(id)) hidden.add(id);
  return { hidden, owners };
}

/** Someone's father and mother (birth or adoptive), guessing by gender when it isn't set. */
export function fatherMother(id) {
  const ps = parentsOf(id).filter((x) => x.type !== 'step').map((x) => x.id);
  let father = ps.find((p) => P(p)?.gender === 'male');
  let mother = ps.find((p) => P(p)?.gender === 'female');
  if (!father) father = ps.find((p) => p !== mother);
  if (!mother) mother = ps.find((p) => p !== father);
  return { father, mother };
}
/**
 * One side of a person's family: `which` is 'dad' or 'mum'. That parent's ancestors and all their
 * descendants (aunts, uncles, cousins…), the person, their brothers and sisters and their own
 * descendants, plus everyone's husbands and wives.
 */
export function familySide(id, which) {
  const { father, mother } = fatherMother(id);
  const par = which === 'dad' ? father : mother;
  const out = new Set(descendantsOf([id, ...siblingsOf(id).keys(), ...coChildren(id)]));
  for (const x of sideOf(par)) out.add(x); // great-uncles, aunts, cousins…
  for (const x of [...out]) for (const p of partnersOf(x)) out.add(p.id);
  return { people: out, parent: par || null };
}
/**
 * Who the Dad's / Mum's side filter draws: that parent's side with its husbands and wives, but of the
 * person's own generation down only themself, their partner, brothers and sisters, and their children.
 * No nephews or nieces, no brothers- or sisters-in-law, no grandchildren. (familySide, used for
 * sharing one side, keeps them.)
 */
export function sideView(id, which) {
  const { father, mother } = fatherMother(id);
  const par = which === 'dad' ? father : mother;
  const own = new Set([id, ...siblingsOf(id).keys(), ...coChildren(id)]);
  const line = par ? ancestorsOf(par) : new Set();
  const roots = [...line].flatMap((a) => [a, ...siblingsOf(a).keys(), ...coChildren(a)]);
  const kids = (c) =>
    own.has(c) ? [] : childrenOf(c).filter((x) => x.type !== 'step' && (own.has(x.id) || !parentsOf(x.id).some((p) => own.has(p.id)))).map((x) => x.id);
  const out = walk(roots, kids);
  for (const x of [...out]) if (!own.has(x)) for (const p of partnersOf(x)) out.add(p.id);
  for (const x of own) out.add(x);
  for (const p of partnersOf(id)) out.add(p.id);
  for (const c of childrenOf(id)) out.add(c.id);
  return { people: out, parent: par || null };
}

/**
 * The people who join `me` to the ones being shown, when a filter would leave a gap: only those on
 * the line itself, up through parents and down through children. Their brothers, sisters, husbands
 * and wives stay out unless the line runs through them. `base`: whoever the filter is about.
 */
export function lineTo(me, shown, base) {
  if (!S.people[me] || !S.people[base]) return [];
  // steps that are drawn as a line (brothers and sisters only when they hang from one bar)
  const next = (id) => [...parentsOf(id).map((x) => x.id), ...childrenOf(id).map((x) => x.id), ...coChildren(id), ...partnersOf(id).map((x) => x.id)];
  const group = walk([base], (id) => next(id).filter((x) => shown.has(x)));
  if (group.has(me)) return [];
  const from = new Map([[me, null]]);
  const q = [me];
  while (q.length) {
    const c = q.shift();
    if (group.has(c)) {
      const line = [];
      for (let x = c; x; x = from.get(x)) line.push(x);
      return line;
    }
    for (const n of next(c)) if (!from.has(n)) from.set(n, c), q.push(n);
  }
  return []; // not related
}

/**
 * Families a filter cuts through. For each couple with someone in `shown`: `up`, their children are
 * shown but not all the parents; `down`, a parent is shown but not all the children.
 * Returns Map union id -> { up: [hidden parents], down: [hidden children] }.
 */
export function cutFamilies(shown) {
  const out = new Map();
  for (const u of Object.values(S.unions)) {
    const parents = u.partners.filter((p) => S.people[p]);
    const kids = linksOfUnion(u.id).map((l) => l.child).filter((c) => S.people[c]);
    const up = kids.some((c) => shown.has(c)) ? parents.filter((p) => !shown.has(p)) : [];
    const down = parents.some((p) => shown.has(p)) ? kids.filter((c) => !shown.has(c)) : [];
    if (up.length || down.length) out.set(u.id, { up, down });
  }
  return out;
}

/**
 * Who an open lotus brings in: that family's parents ('up') or children ('down'), all of them with
 * their husbands and wives, also of those who were showing already. Nobody when no one shown
 * belongs to that family.
 */
export function openedBy(shown, union, dir) {
  if (!S.unions[union]) return [];
  const [parents, kids] = [S.unions[union].partners, linksOfUnion(union).map((l) => l.child)];
  if (!(dir === 'up' ? kids : parents).some((id) => shown.has(id))) return [];
  const row = dir === 'up' ? parents : kids;
  return [...new Set(row.filter((id) => S.people[id]).flatMap((id) => [id, ...partnersOf(id).map((p) => p.id)]))];
}

/**
 * Runs `fn` with another tree's rows standing in for the open tree's (for working out who is on
 * one side of a family in a tree that isn't open). Synchronous, so nothing else sees the swap.
 */
export function withRows(rows, fn) {
  const keep = { people: S.people, unions: S.unions, links: S.links };
  S.people = rows.people || {};
  S.unions = rows.unions || {};
  S.links = rows.links || {};
  try {
    return fn();
  } finally {
    Object.assign(S, keep);
  }
}
