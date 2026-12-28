// "Connect to someone already in the tree": a marriage, parent, child, brother or sister between two
// people who are both here already. Nobody is added twice, and every link they had stays, so someone
// can belong in more than one way: cousins who marry, or two families joined by several marriages.

import { S, P, mutate, shortName, fullName, parentLinks, parentsOf, unionsOf, linksOfUnion, siblingsOf, coChildren, ancestorsOf, birthYear, newUnion, newLink, pruneUnions } from './model.js';
import { relate } from './kinship.js';
import { esc } from './tree.js';

const n = (id) => shortName(P(id));
const birthLink = (id) => parentLinks(id).find((x) => x.link.type === 'birth') || null;
const list = (ids) => ids.map(n).join(' and ');

/** Brothers and sisters recorded beside `id` under a couple that is missing someone, who can move along. */
function alongside(id, parents) {
  const b = birthLink(id);
  if (!b || b.union.partners.length > 1) return [];
  return linksOfUnion(b.union.id)
    .filter((l) => l.child !== id && l.type === 'birth' && P(l.child))
    .map((l) => l.child)
    .filter((c) => !parents.some((p) => ancestorsOf(p).has(c))); // nobody becomes their own ancestor
}

/** What connecting `parent` as a parent of `child` can look like: { error } or the choices to offer. */
function parentChoices(child, parent) {
  if (parentsOf(child).some((x) => x.id === parent)) return { error: `${n(parent)} is already ${n(child)}’s parent.` };
  if (ancestorsOf(parent).has(child)) return { error: `${n(parent)} is a descendant of ${n(child)}, so can’t also be their parent.` };
  const births = parentLinks(child).filter((x) => x.link.type === 'birth').flatMap((x) => x.union.partners).filter(P);
  // a parent's husband or wife who descends from the child can't be the other parent
  const couples = unionsOf(parent).filter((u) => u.partners.length === 2 && u.partners.every((p) => P(p) && !ancestorsOf(p).has(child)));
  return { births, full: births.length >= 2, couples, along: alongside(child, [parent, ...births]) };
}

/** Who moves, and to which family, when `a` and `b` become brothers and sisters. */
function siblingChoices(a, b) {
  if (siblingsOf(a).has(b) || coChildren(a).includes(b)) return { error: `${n(a)} and ${n(b)} are already brothers and sisters.` };
  if (ancestorsOf(a).has(b) || ancestorsOf(b).has(a)) return { error: `One of them is descended from the other, so they can’t be brothers and sisters.` };
  const has = (id) => (birthLink(id)?.union.partners || []).filter(P);
  if (has(a).length && has(b).length)
    return { error: `${n(a)} and ${n(b)} each have their own parents in the tree already. If they share a parent, choose Parent or Child to connect that parent instead.` };
  // whoever has parents here, or else brothers and sisters, stays put
  const [stay, move] = has(b).length || (!has(a).length && !birthLink(a) && birthLink(b)) ? [b, a] : [a, b];
  const parents = has(stay);
  if (parents.some((p) => ancestorsOf(p).has(move))) return { error: `${n(move)} is an ancestor of ${list(parents)}, so can’t be their child.` };
  return { stay, move, parents, along: alongside(move, parents).filter((c) => c !== stay) };
}

function partnerChoices(a, b) {
  const u = unionsOf(a).find((x) => x.partners.includes(b));
  if (u) return { error: `${n(a)} and ${n(b)} are already a couple. To change it to married, divorced and so on, use Family links in ${n(a)}’s details.` };
  if (ancestorsOf(a).has(b) || ancestorsOf(b).has(a)) return { error: `One of them is descended from the other, so they can’t be connected as a couple.` };
  // children recorded with only one of them as a parent may be from this marriage
  const lone = [[a, b], [b, a]].flatMap(([p, other]) =>
    unionsOf(p)
      .filter((x) => x.partners.length === 1)
      .flatMap((x) => linksOfUnion(x.id).filter((l) => l.type !== 'step' && P(l.child) && !ancestorsOf(other).has(l.child))),
  );
  return { lone };
}

/** The choices for `other` being `kind` ('partner' | 'parent' | 'child' | 'sibling') of `id`. */
export function choices(kind, id, other) {
  if (!P(id) || !P(other)) return { error: '' };
  if (id === other) return { error: 'That is the same person. Pick someone else.' };
  if (kind === 'partner') return partnerChoices(id, other);
  if (kind === 'sibling') return siblingChoices(id, other);
  return kind === 'parent' ? parentChoices(id, other) : parentChoices(other, id);
}

/**
 * Makes the connection. Call inside mutate. `opts`: { status, since, kids: [link ids] } for a couple;
 * { type, family: a couple's id or 'solo', along: [person ids] } for a parent or child; { along } for
 * a brother or sister.
 */
export function connect(kind, id, other, opts = {}) {
  const c = choices(kind, id, other);
  if (c.error != null) return false;
  const along = (opts.along || []).filter((x) => c.along?.includes(x));
  /** Hangs `child`, and those coming along, from `target` instead of the family missing someone. */
  const rehang = (child, target) => {
    const from = birthLink(child)?.link;
    if (!from) return newLink(child, target, 'birth');
    const old = from.union;
    for (const l of linksOfUnion(old)) if (l.type === 'birth' && (l.child === child || along.includes(l.child))) l.union = target;
  };
  if (kind === 'partner') {
    const u = newUnion([id, other], { status: opts.status || 'married', since: opts.since || '' });
    const ok = new Set(c.lone.map((l) => l.id));
    for (const lid of opts.kids || []) if (ok.has(lid)) S.links[lid].union = u;
  } else if (kind === 'sibling') {
    const target = birthLink(c.stay)?.union.id || newUnion([]);
    if (!birthLink(c.stay)) newLink(c.stay, target, 'birth');
    rehang(c.move, target);
  } else {
    const [child, parent] = kind === 'parent' ? [id, other] : [other, id];
    const type = opts.type || (c.full ? 'adopted' : 'birth');
    if (type === 'birth' && c.full) return false;
    const solo = () => unionsOf(parent).find((u) => u.partners.length === 1)?.id || newUnion([parent]);
    if (type === 'birth' && c.births.length) {
      // the parent already here and this one are the couple (which may exist already)
      const a = c.births[0];
      rehang(child, unionsOf(a).find((u) => u.partners.includes(parent))?.id || newUnion([a, parent]));
    } else {
      const target = c.couples.some((u) => u.id === opts.family) ? opts.family : solo();
      type === 'birth' ? rehang(child, target) : newLink(child, target, type);
    }
  }
  pruneUnions();
  return true;
}

const KINDS = [
  ['partner', 'Husband, wife or partner'],
  ['parent', 'Parent'],
  ['child', 'Child'],
  ['sibling', 'Brother or sister'],
];

/**
 * Opens the dialog for `id`. `combo(input, list, options)` turns a box into the people search.
 * Resolves with the other person's id once connected, or null.
 */
export function openConnect(dialog, id, { kind = 'partner', combo }) {
  const name = esc(n(id));
  let other = null;
  dialog.innerHTML = `
    <form method="dialog" class="add-form connect-form">
      <h2>Connect to someone in the tree <span>for ${name}</span></h2>
      <p class="hint">Both people are already here. This adds a link between them, and keeps the links they have.</p>
      <div class="fld"><label for="c-who">Who?</label>
        <input id="c-who" autocomplete="off" placeholder="Type a name" role="combobox" aria-expanded="false" aria-controls="c-who-list" aria-autocomplete="list">
        <ul id="c-who-list" class="finder-list" role="listbox" hidden></ul></div>
      <fieldset class="fld kinds"><legend>They are ${name}’s</legend>
        ${KINDS.map(([v, l]) => `<label class="radio"><input type="radio" name="kind" value="${v}"${v === kind ? ' checked' : ''}> ${l}</label>`).join('')}
      </fieldset>
      <div data-more></div>
      <p class="hint connect-note" data-note aria-live="polite" hidden></p>
      <div class="actions sticky">
        <button type="button" class="btn" data-cancel>Cancel</button>
        <button type="submit" class="btn primary" value="ok" disabled>Connect</button>
      </div>
    </form>`;
  const form = dialog.querySelector('form');
  const who = form.querySelector('#c-who');
  const more = form.querySelector('[data-more]');
  const note = form.querySelector('[data-note]');
  const ok = form.querySelector('[type=submit]');
  const kindNow = () => form.querySelector('[name=kind]:checked').value;

  const ticks = (legend, key, rows, on, hint = '') =>
    rows.length
      ? `<fieldset class="fld"><legend>${legend}</legend>${rows.map(([v, l]) => `<label class="radio"><input type="checkbox" name="${key}" value="${esc(v)}"${on ? ' checked' : ''}> ${esc(l)}</label>`).join('')}${hint ? `<p class="fine">${hint}</p>` : ''}</fieldset>`
      : '';
  const say = (text, bad = false) => {
    note.hidden = !text;
    note.textContent = text;
    note.classList.toggle('is-bad', bad);
  };
  const draw = () => {
    const k = kindNow();
    more.innerHTML = '';
    ok.disabled = true;
    if (!other) return say('');
    const c = choices(k, id, other);
    if (c.error != null) return say(c.error, true);
    ok.disabled = false;
    const notes = [];
    if (k === 'partner') {
      more.innerHTML = `<div class="grid2">
        <div class="fld"><label for="c-status">Relationship</label>
          <select id="c-status" name="status"><option value="married">Married</option><option value="partnered">Partners</option><option value="engaged">Engaged</option><option value="separated">Separated</option><option value="divorced">Divorced</option><option value="widowed">Widowed</option></select></div>
        <div class="fld"><label for="c-since">Since (year)</label><input id="c-since" name="since" placeholder="e.g. 2023" autocomplete="off"></div></div>
        ${ticks('Their children together', 'kid', c.lone.map((l) => [l.id, fullName(P(l.child))]), false, 'Only one parent is recorded for them. Tick those who are children of both.')}`;
      const r = relate(id, other, false);
      if (r?.path.length) notes.push(`${n(other)} is already related to ${n(id)}: ${r.en.toLowerCase()}${r.detail ? ` (${r.detail})` : ''}. Vamsam keeps both and shows both.`);
    } else if (k === 'sibling') {
      more.innerHTML = ticks(`Also connect ${esc(n(c.move))}’s brothers & sisters`, 'along', c.along.map((x) => [x, fullName(P(x))]), true);
      notes.push(c.parents.length ? `${n(c.move)} becomes a child of ${list(c.parents)}.` : 'Their parents aren’t in the tree yet. You can add them later for both at once.');
    } else {
      const [child, parent] = k === 'parent' ? [id, other] : [other, id];
      const fam = [...c.couples.map((u) => [u.id, `${n(parent)} & ${n(u.partners.find((x) => x !== parent))}`]), ['solo', `Only ${n(parent)}, other parent unknown`]];
      more.innerHTML = `
        <div class="fld"><label for="c-type">${esc(n(child))} is their</label>
          <select id="c-type" name="type"><option value="birth"${c.full ? ' disabled' : ''}>Birth child</option><option value="adopted"${c.full ? ' selected' : ''}>Adopted child</option><option value="foster">Foster child</option><option value="guardian">Ward (guardian)</option></select></div>
        <div class="fld" data-family><label for="c-family">Child of</label>
          <select id="c-family" name="family">${fam.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join('')}</select></div>
        <div data-along>${ticks(`Also for ${esc(n(child))}’s brothers & sisters`, 'along', c.along.map((x) => [x, fullName(P(x))]), true)}</div>`;
      const sync = () => {
        const birth = form.type.value === 'birth';
        more.querySelector('[data-family]').hidden = birth && c.births.length > 0;
        more.querySelector('[data-along]').hidden = !birth;
      };
      more.querySelector('#c-type').addEventListener('change', sync);
      sync();
      if (c.full) notes.push(`${n(child)} already has ${list(c.births)} as birth parents. If that is wrong, unlink them first under Family links.`);
      else if (c.births.length) notes.push(`${n(parent)} is paired with ${n(c.births[0])}, ${n(child)}’s other parent.`);
      const yp = birthYear(P(parent));
      const yc = birthYear(P(child));
      if (yp && yc && yc - yp < 12) notes.push(`Check the birth years: ${n(parent)} ${yp}, ${n(child)} ${yc}.`);
    }
    say(notes.join(' '));
  };
  combo(who, form.querySelector('#c-who-list'), {
    current: () => other,
    skip: id,
    onPick: (x) => ((other = x), (who.value = fullName(P(x))), draw()),
    after: () => (who.value = other ? fullName(P(other)) : ''),
  });
  form.querySelectorAll('[name=kind]').forEach((r) => r.addEventListener('change', draw));
  form.querySelector('[data-cancel]').addEventListener('click', () => dialog.close('cancel'));

  return new Promise((resolve) => {
    dialog.addEventListener(
      'close',
      () => {
        if (dialog.returnValue !== 'ok' || !other) return resolve(null);
        const fd = new FormData(form);
        const k = kindNow();
        const c = choices(k, id, other);
        if (c.error != null) return resolve(null);
        const opts = { status: fd.get('status'), since: (fd.get('since') || '').trim(), kids: fd.getAll('kid'), type: fd.get('type'), family: fd.get('family'), along: fd.getAll('along') };
        resolve(mutate(() => connect(k, id, other, opts)) ? other : null);
      },
      { once: true },
    );
    dialog.returnValue = '';
    dialog.showModal();
    who.focus();
  });
}
