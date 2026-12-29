// Merging a family file someone sent you into your own tree.
//
// Every person, couple and link has a permanent id, so the same person in two copies of a tree
// is matched exactly. Names are never used to match anyone: many relatives share a name, and a
// change to one of them must reach only that one. Nothing changes until you've reviewed the list: each new person, changed
// detail and removal is a line you can keep or skip. Details are compared field by field, and
// each field's edit time (`_ft`) suggests which side is newer. Removals are told apart from
// "never had it" by each tree's list of removed ids.
//
// Files from older Vamsam versions (no edit times, no removal list) and newer ones (fields this
// version doesn't know) both merge: unknown fields are carried across as they are.

import { S, removed, changedFields, isPrivateField, fullName, removePerson, pruneUnions, FORMAT } from './model.js';
import { formatDate } from './dates.js';
import { NAKSHATRAS, RASIS, TAMIL_MONTHS } from './astro.js';

const LABELS = {
  given: 'First name',
  middle: 'Middle name',
  family: 'Family name',
  birthName: 'Birth name',
  nickname: 'Nickname',
  nativeName: 'Name in Tamil',
  gender: 'Gender',
  relStatus: 'Relationship status',
  born: 'Birthday',
  birthPlace: 'Birthplace',
  living: 'Living',
  died: 'Died',
  deathPlace: 'Place of death',
  livesIn: 'Lives in',
  placesLived: 'Places lived',
  phone: 'Phone',
  email: 'Email',
  address: 'Address',
  familyNotes: 'General notes',
  notes: 'Private notes',
  callLatin: 'What you call them',
  callTamil: 'What you call them (Tamil)',
  birthTime: 'Time of birth',
  nakshatra: 'Star',
  pada: 'Pada',
  rasi: 'Rasi',
  cusp: 'Born on a cusp',
  nakshatra2: 'Second star',
  rasi2: 'Second rasi',
  tamilMonth: 'Tamil birth month',
  birthOrder: 'Place among brothers & sisters',
  astroUnsure: 'Star needs checking',
  needsCheck: 'Needs checking',
  checkNote: 'What to check',
  occupation: 'Work',
  education: 'Education',
  nativePlace: 'Native place',
  languages: 'Languages',
  gothram: 'Gothram',
  kulaDeivam: 'Family deity',
  bloodGroup: 'Blood group',
  website: 'Website',
  restingPlace: 'Resting place',
  status: 'Relationship',
  since: 'Together since',
  type: 'Kind of parent',
  partners: 'Partners',
  union: 'Parents',
  child: 'Child',
  person: 'Person',
  caption: 'Caption',
  date: 'When',
  kind: 'Kind',
  mime: 'File type',
  added: 'Added',
  w: 'Width',
  h: 'Height',
  secs: 'Length',
  size: 'Size',
  recorded: 'Recorded in Vamsam',
};
// Shown through other lines (the photo line), never on their own.
const HIDDEN = new Set(['hasPhoto', 'mime', 'added', 'w', 'h', 'secs', 'size', 'recorded', 'kind']);

const humanize = (k) => k.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase());
export const labelOf = (k) => LABELS[k] || humanize(k);
export const knownField = (k) => k in LABELS || HIDDEN.has(k);

const empty = (v) => v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length);

/** A value as people read it. `rows` resolves names (their people, then ours). */
export function show(key, v, rows) {
  if (empty(v)) return '—';
  if (key === 'born' || key === 'died' || key === 'since') return formatDate(v) || String(v);
  if (key === 'living') return v === false ? 'Deceased' : 'Living';
  if (key === 'astroUnsure' || key === 'needsCheck') return v ? 'Yes' : 'No';
  if (key === 'nakshatra' || key === 'nakshatra2') return NAKSHATRAS[+v]?.[0] || String(v);
  if (key === 'rasi' || key === 'rasi2') return RASIS[+v]?.[0] || String(v);
  if (key === 'tamilMonth') return TAMIL_MONTHS[+v]?.[0] || String(v);
  if (key === 'partners' && Array.isArray(v)) return v.map((id) => nameIn(id, rows)).join(' & ');
  if (key === 'child') return nameIn(v, rows);
  if (key === 'union') return unionName(v, rows);
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (typeof v === 'object') return JSON.stringify(v);
  const s = String(v);
  // fixed choices ("married", "adopted") read better capitalised; typed text stays as typed
  return CHOICES.has(key) ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}
const CHOICES = new Set(['status', 'type', 'gender', 'relStatus']);

function nameIn(id, rows) {
  return fullName(rows?.people?.[id] || S.people[id]) || 'someone';
}
function unionName(uid, rows) {
  const u = rows?.unions?.[uid] || S.unions[uid];
  if (!u) return 'unknown parents';
  return (u.partners || []).map((id) => nameIn(id, rows)).join(' & ') || 'unknown parents';
}
const maxStamp = (row) => Math.max(0, ...Object.values(row?._ft || {}));

/* ---------------- working out the differences ---------------- */

/**
 * Compares the open tree with `theirs` (rows of a family file) and returns a plan:
 * { source, items, counts }. Each item has `group`, `on` (default choice) and what to show.
 */
export function planMerge(theirs) {
  const meta = theirs.meta || {};
  const info = meta.info || {};
  const shared = meta.shared || {};
  const fmt = meta.format || {};
  const theirRemoved = meta.removed || {};
  const source = {
    name: info.name || 'Family file',
    uid: info.uid || '',
    by: shared.by || '',
    at: shared.at || 0,
    app: shared.app || fmt.app || '',
    newer: +fmt.format > FORMAT,
    old: !fmt.format,
  };
  const items = [];
  // the same two people may have been connected in both copies: that is one couple, not two
  const T = withAliases({ people: theirs.people || {}, unions: theirs.unions || {}, links: theirs.links || {}, photos: theirs.photos || {}, media: theirs.media || {} }, new Map());
  const mediaTitle = (m, rows) => `${m.kind === 'audio' ? 'Recording' : 'Photo'} of ${nameIn(m.person, rows)}`;

  /* new people (with how they connect, worked out from their file) */
  const newPeople = new Set();
  for (const [id, p] of Object.entries(T.people)) {
    if (S.people[id]) continue;
    if (removed.people?.[id]) {
      items.push({
        group: 'youRemoved',
        kind: 'restore',
        table: 'people',
        id,
        title: fullName(p),
        detail: 'You removed them from your tree. Their copy still has them.',
        on: false,
      });
      continue;
    }
    newPeople.add(id);
  }
  for (const id of newPeople) {
    const p = T.people[id];
    items.push({
      group: 'new',
      kind: 'add',
      table: 'people',
      id,
      title: fullName(p),
      detail: describeNew(id, T),
      years: lifeLine(p),
      photo: p.hasPhoto ? T.photos[id] : null,
      unknown: Object.keys(p).filter((k) => !k.startsWith('_') && !knownField(k) && k !== 'id'),
      on: true,
    });
  }

  /* new couples and parent links between people you already have (or bring back) */
  for (const [id, u] of Object.entries(T.unions)) {
    if (S.unions[id] || removed.unions?.[id]) continue;
    const partners = (u.partners || []).filter(Boolean);
    if (partners.some((p) => newPeople.has(p))) continue; // follows that new person's line
    if (!partners.length) continue; // only meaningful with its children, handled by links
    items.push({
      group: 'rels',
      kind: 'add',
      table: 'unions',
      id,
      title: partners.map((p) => nameIn(p, T)).join(' & '),
      detail: partners.length > 1 ? `Added as ${show('status', u.status || 'married')}${u.since ? ` since ${show('since', u.since)}` : ''}` : 'Added as a single parent',
      on: true,
    });
  }
  for (const [id, l] of Object.entries(T.links)) {
    if (S.links[id] || removed.links?.[id]) continue;
    if (newPeople.has(l.child)) continue;
    const u = T.unions[l.union] || S.unions[l.union];
    if (u && (u.partners || []).some((p) => newPeople.has(p))) continue;
    items.push({
      group: 'rels',
      kind: 'add',
      table: 'links',
      id,
      title: nameIn(l.child, T),
      detail: `Added as ${l.type && l.type !== 'birth' ? `${l.type} ` : ''}child of ${unionName(l.union, T)}`,
      on: true,
    });
  }

  /* photos and recordings (only in "with photos & recordings" files) */
  for (const [id, m] of Object.entries(T.media)) {
    if (S.media[id] || removed.media?.[id]) continue;
    if (!S.people[m.person] && !newPeople.has(m.person)) continue; // nobody to attach it to
    items.push({
      group: 'media',
      kind: 'add',
      table: 'media',
      id,
      mediaKind: m.kind,
      title: mediaTitle(m, T),
      detail: [m.caption, m.date].filter(Boolean).join(' · ') || (m.kind === 'audio' ? 'Voice recording' : 'Photo'),
      on: true,
    });
  }

  /* changed details of people, couples, links and photos you both have */
  // Their copy can only speak for people it has. Someone in your tree they never had (or left out
  // of a one-side copy) is never dropped from a couple, moved to other parents or detached by it.
  const theyHave = (pid) => !pid || !!T.people[pid];
  const seenRow = (table, mine, their) => {
    if (table === 'unions') {
      // partners only you have stay; anyone they have keeps their version
      const keep = (mine.partners || []).filter((p) => !theyHave(p));
      if (!keep.length) return their;
      return { ...their, partners: [...new Set([...(their.partners || []), ...keep])] };
    }
    if (table === 'links' && (!theyHave(mine.child) || !theyHave(their.child))) return { ...their, child: mine.child, union: mine.union };
    if (table === 'links' && their.union !== mine.union && !T.unions[their.union] && !S.unions[their.union]) return { ...their, union: mine.union };
    if (table === 'media' && !theyHave(mine.person)) return { ...their, person: mine.person };
    return their;
  };
  for (const table of ['people', 'unions', 'links', 'media']) {
    for (const [id, mine] of Object.entries(S[table])) {
      if (!T[table][id]) continue;
      const their = seenRow(table, mine, T[table][id]);
      const fields = changedFields(mine, their)
        .filter((k) => !HIDDEN.has(k))
        // shared files leave private fields out: missing there means "not shared", not "cleared"
        .filter((k) => !(isPrivateField(k) && their[k] === undefined))
        .map((key) => {
          const tm = their._ft?.[key] || 0;
          const mm = mine._ft?.[key] || 0;
          const pickTheirs = tm || mm ? tm > mm : empty(mine[key]);
          return { key, label: labelOf(key), mine: mine[key], theirs: their[key], pick: pickTheirs ? 'theirs' : 'mine', unknown: !knownField(key) };
        });
      if (fields.length)
        items.push({
          group: 'changed',
          kind: 'change',
          table,
          id,
          title:
            table === 'people' ? fullName(mine) : table === 'unions' ? unionName(id) : table === 'media' ? mediaTitle(mine) : `${nameIn(mine.child)} · parents`,
          fields,
          on: true,
        });
    }
  }

  /* profile photos */
  for (const [id, their] of Object.entries(T.photos)) {
    const mineP = S.people[id];
    if (!mineP || !T.people[id]?.hasPhoto || S.photos[id] === their) continue;
    const tm = T.people[id]._ft?.photo || 0;
    const mm = mineP._ft?.photo || 0;
    items.push({
      group: 'changed',
      kind: 'photo',
      table: 'photos',
      id,
      title: fullName(mineP),
      mine: mineP.hasPhoto ? S.photos[id] : null,
      theirs: their,
      on: tm || mm ? tm > mm : !(mineP.hasPhoto && S.photos[id]),
    });
  }

  /* things their copy removed that you still have */
  // A copy that held only part of the family (one side) may have tidied away a branch it saw only
  // part of: brothers & sisters whose parents aren't in the tree hang from a parentless couple, and
  // with just one of them in the copy, that couple was dropped there (so was a single parent whose
  // children were all left out). Such a removal says nothing
  // about the rest of the family, so it isn't offered: it would cut the others loose.
  const unseenChild = (uid) => Object.values(S.links).some((l) => l.union === uid && S.people[l.child] && !T.people[l.child]);
  const halfSeen = (table, mine) =>
    (table === 'unions' && (mine.partners || []).length < 2 && unseenChild(mine.id)) ||
    (table === 'links' && S.unions[mine.union] && !(S.unions[mine.union].partners || []).length && unseenChild(mine.union));
  // A couple, parent link or photo is only removed when everyone it touches is in their copy:
  // otherwise it was tidied away because someone was missing there, and removing it here would cut
  // off a person they never had. (Removing a person themselves is a line of its own.)
  const everyoneSeen = (table, id, mine) => {
    if (table === 'unions')
      return (mine.partners || []).every(theyHave) && Object.values(S.links).every((l) => l.union !== id || !S.people[l.child] || theyHave(l.child));
    if (table === 'links') return theyHave(mine.child) && (S.unions[mine.union]?.partners || []).every(theyHave);
    if (table === 'media') return theyHave(mine.person);
    return true;
  };
  for (const table of ['people', 'unions', 'links', 'media']) {
    for (const [id, when] of Object.entries(theirRemoved[table] || {})) {
      const mine = S[table][id];
      if (!mine || T[table][id]) continue;
      if (halfSeen(table, { id, ...mine })) continue;
      if (!everyoneSeen(table, id, mine)) continue;
      // a plain family file has no media at all; only a media file that dropped one counts
      if (table === 'media' && !Object.keys(T.media).length) continue;
      const title =
        table === 'people'
          ? fullName(mine)
          : table === 'unions'
            ? unionName(id)
            : table === 'media'
              ? mediaTitle(mine)
              : `${nameIn(mine.child)} as child of ${unionName(mine.union)}`;
      items.push({
        group: 'theyRemoved',
        kind: 'remove',
        table,
        id,
        title,
        detail:
          table === 'people'
            ? 'Removed from their copy.'
            : table === 'unions'
              ? 'This couple was removed from their copy.'
              : table === 'media'
                ? 'Removed from their copy.'
                : 'This parent link was removed from their copy.',
        // only suggest removing it if you haven't changed it since they removed it
        on: maxStamp(mine) < +when,
      });
    }
  }

  // who each item is about, so the review can be gone through person by person
  const row = (table, id) => T[table]?.[id] || S[table]?.[id] || {};
  for (const it of items) {
    if (it.table === 'people' || it.table === 'photos') it.who = it.id;
    else if (it.table === 'unions') it.who = (row('unions', it.id).partners || []).find(Boolean) || '';
    else if (it.table === 'links') it.who = row('links', it.id).child || '';
    else if (it.table === 'media') it.who = row('media', it.id).person || '';
    it.whoName = it.who ? nameIn(it.who, T) : 'Others';
    // which one of several people with that name this is
    it.whoIs = it.who ? tellApart(it.who, S.people[it.who] ? S : T) : '';
  }

  const counts = {
    new: items.filter((i) => i.group === 'new').length,
    rels: items.filter((i) => i.group === 'rels').length,
    changed: items.filter((i) => i.group === 'changed').length,
    theyRemoved: items.filter((i) => i.group === 'theyRemoved').length,
    media: items.filter((i) => i.group === 'media').length,
    youRemoved: items.filter((i) => i.group === 'youRemoved').length,
  };
  return { source, items, counts, theirs: T, newPeople };
}

function lifeLine(p) {
  const b = formatDate(p.born);
  const d = formatDate(p.died);
  if (p.living === false) return [b && `b. ${b}`, d ? `d. ${d}` : 'deceased'].filter(Boolean).join(' · ');
  return b ? `b. ${b}` : '';
}

/** "b. 1950 · child of Raman & Lakshmi · with Meena": tells people with the same name apart. */
export function tellApart(id, rows = S) {
  const p = rows.people[id];
  if (!p) return '';
  const bits = [lifeLine(p)];
  const names = (list) => list.filter((x) => rows.people[x]).map((x) => nameIn(x, rows)).join(' & ');
  for (const l of Object.values(rows.links)) {
    const ps = l.child === id ? names(rows.unions[l.union]?.partners || []) : '';
    if (ps) bits.push(`${p.gender === 'female' ? 'daughter' : p.gender === 'male' ? 'son' : 'child'} of ${ps}`);
  }
  const withs = Object.values(rows.unions).filter((u) => (u.partners || []).includes(id)).map((u) => names(u.partners.filter((x) => x !== id))).filter(Boolean);
  if (withs.length) bits.push(`with ${withs.join(', ')}`);
  return bits.filter(Boolean).join(' · ');
}

/** "Daughter of Vijay & Anne · married to Arun" — from their file, so new people make sense. */
function describeNew(id, T) {
  const bits = [];
  const p = T.people[id];
  const childWord = p.gender === 'female' ? 'Daughter' : p.gender === 'male' ? 'Son' : 'Child';
  for (const l of Object.values(T.links))
    if (l.child === id) bits.push(`${l.type && l.type !== 'birth' ? `${childWord} (${l.type})` : childWord} of ${unionName(l.union, T)}`);
  for (const u of Object.values(T.unions))
    if ((u.partners || []).includes(id)) {
      const other = u.partners.filter((x) => x !== id);
      if (other.length) bits.push(`${show('status', u.status || 'married')} · ${other.map((o) => nameIn(o, T)).join(', ')}`);
    }
  return bits.join(' · ') || 'Not linked to anyone yet';
}

/* ---------------- the same person in both trees ---------------- */
// Two families that married into each other twice each have their own copy of the same people.
// A new person in their file can be marked as someone already in your tree: they aren't added
// again, and their marriages, parents and children join the person you have.

// Only the person reviewing can say so: nobody is suggested or matched because of their name.

/** Everyone in your tree their file doesn't already have (by id), by name: { id, name, is }. */
export function joinChoices(T) {
  return Object.values(S.people)
    .filter((p) => !T.people[p.id])
    .map((p) => ({ id: p.id, name: fullName(p), is: tellApart(p.id) }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.is.localeCompare(b.is));
}

/** Their rows with each aliased person's id swapped for yours (and couples you already have reused). */
function withAliases(T, alias) {
  const id = (x) => alias.get(x) || x;
  const out = { ...T, unions: {}, links: {}, media: {}, photos: { ...T.photos } };
  // a couple of theirs between people you already have as a couple is that couple
  const key = (ps) => [...new Set(ps)].sort().join('+');
  const mineByPartners = new Map(Object.values(S.unions).filter((u) => (u.partners || []).length).map((u) => [key(u.partners), u.id]));
  const unionAlias = new Map();
  // brothers and sisters without parents: the same family if they share one of them
  const mineByChild = new Map(Object.values(S.links).filter((l) => S.unions[l.union] && !(S.unions[l.union].partners || []).length).map((l) => [l.child, l.union]));
  for (const [uid, u] of Object.entries(T.unions)) {
    const partners = [...new Set((u.partners || []).map(id))];
    const same = partners.length
      ? mineByPartners.get(key(partners))
      : Object.values(T.links).filter((l) => l.union === uid).map((l) => mineByChild.get(id(l.child))).find(Boolean);
    if (same && !S.unions[uid]) {
      unionAlias.set(uid, same);
      // what they wrote about the couple (married since…) is compared with yours
      if (partners.length && !T.unions[same]) out.unions[same] = { ...u, id: same, partners: [...S.unions[same].partners] };
    } else out.unions[uid] = { ...u, partners };
  }
  const have = new Set(Object.values(S.links).map((l) => `${l.child}>${l.union}`));
  for (const [lid, l] of Object.entries(T.links)) {
    const m = { ...l, child: id(l.child), union: unionAlias.get(l.union) || l.union };
    if (!S.links[lid] && have.has(`${m.child}>${m.union}`)) continue; // you already have that link
    out.links[lid] = m;
  }
  for (const [mid, m] of Object.entries(T.media)) out.media[mid] = { ...m, person: id(m.person) };
  for (const [from, to] of alias) if (T.photos[from] && !S.photos[to]) out.photos[to] = T.photos[from];
  return out;
}

/* ---------------- applying the chosen changes ---------------- */

/** Applies the items that are switched on. Call inside `mutate`. Returns what happened. */
export function applyMerge(plan) {
  const on = plan.items.filter((i) => i.on);
  // new people of theirs marked as someone you already have
  const alias = new Map(on.filter((i) => i.kind === 'add' && i.table === 'people' && i.same && S.people[i.same]).map((i) => [i.id, i.same]));
  const T = alias.size ? withAliases(plan.theirs, alias) : plan.theirs;
  const done = { added: 0, changed: 0, removed: 0, joined: 0 };
  const movedLinks = new Map(); // link id -> the parents it had before
  const bringBack = new Set();

  for (const it of on) {
    if (alias.has(it.id) && it.table === 'people') {
      bringBack.add(alias.get(it.id)); // their family links come along, to your person
      done.joined++;
    } else if (it.kind === 'add' && it.table === 'people') {
      S.people[it.id] = structuredClone(T.people[it.id]);
      if (T.photos[it.id]) S.photos[it.id] = T.photos[it.id];
      done.added++;
    } else if (it.kind === 'restore') {
      S.people[it.id] = structuredClone(T.people[it.id]);
      if (T.photos[it.id]) S.photos[it.id] = T.photos[it.id];
      bringBack.add(it.id);
      done.added++;
    } else if (it.kind === 'add') {
      if (!T[it.table][it.id]) continue; // a couple or link that turned out to be one you have
      const row = T[it.table][it.id];
      if (it.table === 'links' && !S.unions[row.union]) {
        // brothers and sisters connected without parents hang from a couple with nobody in it yet
        const u = T.unions[row.union];
        const settled = Object.values(T.links).some((l) => l.union === row.union && Object.values(S.links).some((m) => m.child === l.child && m.type === 'birth'));
        if (u && !(u.partners || []).length && !settled) S.unions[row.union] = structuredClone(u);
      }
      S[it.table][it.id] = structuredClone(row);
      done.added++;
    } else if (it.kind === 'change') {
      const row = S[it.table][it.id];
      if (it.table === 'links') movedLinks.set(it.id, row.union);
      let any = false;
      for (const f of it.fields) {
        if (f.pick !== 'theirs') continue;
        if (f.theirs === undefined) delete row[f.key];
        else row[f.key] = structuredClone(f.theirs);
        const at = T[it.table]?.[it.id]?._ft?.[f.key];
        if (at) row._ft = { ...row._ft, [f.key]: at }; // when they edited it, not when it was merged
        any = true;
      }
      if (any) done.changed++;
    } else if (it.kind === 'photo') {
      S.photos[it.id] = it.theirs;
      S.people[it.id].hasPhoto = true;
      const at = T.people[it.id]?._ft?.photo;
      if (at) S.people[it.id]._ft = { ...S.people[it.id]._ft, photo: at };
      done.changed++;
    } else if (it.kind === 'remove') {
      if (it.table === 'people') removePerson(it.id);
      else if (it.table === 'unions') {
        for (const l of Object.values(S.links)) if (l.union === it.id) delete S.links[l.id];
        delete S.unions[it.id];
      } else delete S[it.table][it.id];
      done.removed++;
    }
  }

  // Couples and parent links that come with new (or brought-back) people
  const arrived = new Set([...on.filter((i) => i.table === 'people' && (i.kind === 'add' || i.kind === 'restore')).map((i) => i.id), ...bringBack]);
  if (arrived.size) {
    for (const [id, u] of Object.entries(T.unions)) {
      if (S.unions[id] || !(u.partners || []).some((p) => arrived.has(p))) continue;
      S.unions[id] = structuredClone(u);
    }
    // someone brought back returns to the couple they were taken out of, if their place is free
    for (const it of on) {
      if (it.kind !== 'restore') continue;
      for (const [id, u] of Object.entries(T.unions)) {
        const mine = S.unions[id];
        if (mine && (u.partners || []).includes(it.id) && !mine.partners.includes(it.id) && mine.partners.length < 2) mine.partners = [...mine.partners, it.id];
      }
    }
    for (const [id, l] of Object.entries(T.links)) {
      if (S.links[id]) continue;
      const u = S.unions[l.union];
      if (arrived.has(l.child) || (u && (u.partners || []).some((p) => arrived.has(p)))) S.links[id] = structuredClone(l);
    }
  }

  // A child moved to parents whose couple was skipped stays with the parents they had
  for (const [lid, was] of movedLinks) {
    const l = S.links[lid];
    if (l && !S.unions[l.union] && S.unions[was]) l.union = was;
  }
  // Leave nothing pointing at people or couples that were skipped
  for (const u of Object.values(S.unions)) {
    const ok = (u.partners || []).filter((p) => S.people[p]);
    if (ok.length !== (u.partners || []).length) u.partners = ok;
  }
  for (const l of Object.values(S.links)) if (!S.people[l.child] || !S.unions[l.union]) delete S.links[l.id];
  pruneUnions();
  for (const m of Object.values(S.media)) if (!S.people[m.person]) delete S.media[m.id];
  // photos/recordings whose bytes must be copied from the file
  done.mediaIds = on.filter((i) => i.table === 'media' && i.kind === 'add' && S.media[i.id]).map((i) => i.id);
  return done;
}
