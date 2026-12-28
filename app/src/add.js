// "Add a relative" dialog. Siblings default to the same parents; every default can be changed.

import { S, L, P, mutate, shortName, fullName, parentLinks, unionsOf, linksOfUnion, newPerson, newUnion, newLink, pruneUnions, selfId, withRows } from './model.js';
import { relate } from './kinship.js';
import { esc } from './tree.js';
import { dateInputs, readDate } from './dates.js';
import { NAKSHATRAS, RASIS, rasisOfStar } from './astro.js';

const GENDER_WORDS = {
  parent: ['Father', 'Mother', 'Parent'],
  child: ['Son', 'Daughter', 'Child'],
  sibling: ['Brother', 'Sister', 'Sibling'],
  partner: ['Husband', 'Wife', 'Partner'],
};
const TITLES = { parent: 'Add a parent', child: 'Add a child', sibling: 'Add a sibling', partner: 'Add a partner' };

/**
 * The family name a new brother or sister most likely has: their shared parents' (the father's when
 * both are shared), not the person's own, which may be a married name. `shares` is the picked
 * "Shares which parents" value. With no parents in the tree, the person's own family name.
 */
export function siblingFamily(p, shares) {
  const ids = shares?.startsWith('u:') ? S.unions[shares.slice(2)]?.partners || [] : shares?.startsWith('p:') ? [shares.slice(2)] : [];
  const ps = ids.map(P).filter((x) => x && x.family);
  return (ps.find((x) => x.gender === 'male') || ps[0])?.family || p.family || '';
}

/**
 * What you would call the new person, worked out on a throwaway copy of the tree with them added
 * as the form now stands (man or woman, birthday for elder/younger, which parents): "Periyappa",
 * "Akka"... With Tamil hidden, the English word when it is one you'd call someone by ("Uncle").
 */
function callName(kind, personId, form) {
  const self = selfId();
  if (!self || !P(self)) return '';
  const fd = new FormData(form);
  const copy = { people: structuredClone(S.people), unions: structuredClone(S.unions), links: structuredClone(S.links) };
  try {
    return withRows(copy, () => {
      const nid = build(kind, personId, fd, readDate(form, 'born'), '');
      const r = relate(self, nid);
      if (!r || r.en === 'You') return '';
      if (L.showTamil !== false && r.ta?.latin) return r.ta.latin;
      return /^(Father|Mother|Grandfather|Grandmother|Uncle|Aunt|Brother|Sister|Son|Daughter|Husband|Wife)$/.test(r.en) ? r.en : '';
    });
  } catch (e) {
    console.warn('call name', e);
    return '';
  }
}

/** Opens the dialog; resolves with the new person's id, null if cancelled, or 'existing' to connect someone already here. */
export function openAdd(dialog, kind, personId) {
  const p = P(personId);
  const name = esc(shortName(p));
  const [m, f, o] = GENDER_WORDS[kind];
  const famDefault = kind === 'child' ? p.family || '' : '';
  // a parent of someone who has died has very likely died too (the box can be unticked)
  const deadAbove = kind === 'parent' && p.living === false;

  let extra = '';
  if (kind === 'parent') {
    const parents = parentLinks(personId).filter((x) => x.link.type !== 'step');
    const existing = parents.flatMap((x) => x.union.partners).map((id) => esc(shortName(P(id))));
    const full = parents.filter((x) => x.link.type === 'birth').flatMap((x) => x.union.partners).length >= 2; // already two birth parents
    extra = `
      <div class="fld wide"><label for="a-type">How are they ${name}’s parent?</label>
        <select id="a-type" name="type">
          <option value="birth"${full ? ' disabled' : ''}>Birth parent${full ? ` (${name} already has two)` : ''}</option>
          <option value="adopted">Adoptive parent</option>
          <option value="step"${full ? ' selected' : ''}>Step-parent (married to a parent)</option>
          <option value="foster">Foster parent</option>
          <option value="guardian">Guardian</option>
        </select></div>
      <div class="fld wide" data-show-for="step"><label for="a-stepof">Married to</label>
        <select id="a-stepof" name="stepOf">${parents.flatMap((x) => x.union.partners).map((id) => `<option value="${esc(id)}">${esc(fullName(P(id)))}</option>`).join('') || '<option value="">(add a birth parent first)</option>'}</select></div>
      ${full ? `<p class="hint">${name} already has ${existing.join(' and ')} as birth parents, so a new parent can be a step-parent, adoptive parent, foster parent or guardian.</p>` : ''}
      ${existing.length && !full ? `<p class="hint" data-show-for="birth">${name} already has ${existing.join(' and ')} as ${existing.length > 1 ? 'parents' : 'a parent'}. ${existing.length === 1 ? 'The new parent will be paired with them.' : ''}</p>` : ''}`;
  }
  if (kind === 'child') {
    const unions = unionsOf(personId).filter((u) => u.partners.length === 2);
    const single = unionsOf(personId).find((u) => u.partners.length === 1);
    const preferred = unions.find((u) => u.status !== 'divorced') || unions[0];
    extra = `
      <div class="fld wide"><label for="a-with">Other parent</label>
        <select id="a-with" name="with">
          ${unions.map((u) => `<option value="${esc(u.id)}"${u === preferred ? ' selected' : ''}>${esc(fullName(P(u.partners.find((x) => x !== personId))))}</option>`).join('')}
          <option value="${single ? esc(single.id) : 'none'}">Not in the tree / unknown</option>
        </select></div>
      <div class="fld wide"><label for="a-type">Relationship</label>
        <select id="a-type" name="type"><option value="birth">Birth child</option><option value="adopted">Adopted</option><option value="step">Stepchild</option><option value="foster">Foster child</option></select></div>`;
  }
  if (kind === 'sibling') {
    const opts = [];
    for (const { union } of parentLinks(personId).filter((x) => x.link.type !== 'step')) {
      const ps = union.partners;
      if (ps.length === 2) {
        opts.push([`u:${union.id}`, `Both parents — ${esc(shortName(P(ps[0])))} & ${esc(shortName(P(ps[1])))} (full sibling)`]);
        for (const pid of ps) opts.push([`p:${pid}`, `Only ${esc(shortName(P(pid)))} (half-sibling)`]);
      } else if (ps.length === 1) {
        opts.push([`u:${union.id}`, `${esc(shortName(P(ps[0])))} (same parent)`]);
      } else {
        opts.push([`u:${union.id}`, 'Same parents (not in the tree yet)']);
      }
    }
    if (!opts.length) opts.push(['none', 'Same parents (not in the tree yet)']);
    extra = `
      <fieldset class="fld wide"><legend>Shares which parents with ${name}?</legend>
        ${opts.map(([v, l], i) => `<label class="radio"><input type="radio" name="shares" value="${v}"${i === 0 ? ' checked' : ''}> ${l}</label>`).join('')}
      </fieldset>
      <div class="fld wide check"><label><input type="checkbox" name="adopted"> Adopted</label></div>`;
  }
  if (kind === 'partner') {
    extra = `
      <div class="fld"><label for="a-status">Relationship</label>
        <select id="a-status" name="status"><option value="married">Married</option><option value="partnered">Partners</option><option value="engaged">Engaged</option><option value="separated">Separated</option><option value="divorced">Divorced</option><option value="widowed">Widowed</option></select></div>
      <div class="fld"><label for="a-since">Since (year)</label><input id="a-since" name="since" placeholder="e.g. 2023"></div>`;
    // children recorded with only this person as parent: usually the new partner's too
    const lone = unionsOf(personId)
      .filter((u) => u.partners.length === 1)
      .flatMap((u) => linksOfUnion(u.id).filter((l) => P(l.child) && l.type !== 'step'));
    if (lone.length) {
      const first = !unionsOf(personId).some((u) => u.partners.length === 2);
      extra += `
      <fieldset class="fld wide"><legend>Also the parent of</legend>
        ${lone
          .map((l) => `<label class="radio"><input type="checkbox" name="kid" value="${esc(l.id)}"${first ? ' checked' : ''}> ${esc(fullName(P(l.child)))}</label>`)
          .join('')}
        <p class="fine">Untick a child who isn’t theirs, such as a stepchild.</p>
      </fieldset>`;
    }
  }

  dialog.innerHTML = `
    <form method="dialog" class="add-form">
      <h2>${TITLES[kind]} <span>for ${name}</span></h2>
      ${Object.keys(S.people).length > 1 ? '<button type="button" class="text-btn already" data-existing>They’re already in the tree</button>' : ''}
      <fieldset class="gender-pick"><legend class="sr-only">Who</legend>
        <label><input type="radio" name="gender" value="male"> ${m}</label>
        <label><input type="radio" name="gender" value="female"> ${f}</label>
        <label><input type="radio" name="gender" value="" checked> ${o}</label>
      </fieldset>
      <div class="grid2">
        <div class="fld"><label for="a-given">Given name</label><input id="a-given" name="given" required autocomplete="off"></div>
        <div class="fld"><label for="a-middle">Middle name</label><input id="a-middle" name="middle" placeholder="Optional" autocomplete="off"></div>
        <div class="fld"><label for="a-family">Family name</label><input id="a-family" name="family" value="${esc(famDefault)}" autocomplete="off"></div>
        <div class="fld"><label for="a-nick">Known as</label><input id="a-nick" name="nickname" placeholder="Everyday name, e.g. Ravi" autocomplete="off" title="Starts as what you call them; type over it to change it"></div>
        <div class="fld"><label for="a-bplace">Birthplace</label><input id="a-bplace" name="birthPlace" placeholder="Town or city" autocomplete="off"></div>
        <div class="fld"><label for="a-lives">Lives in</label><input id="a-lives" name="livesIn" placeholder="Where they live now" autocomplete="off"></div>
        <div class="wide">${dateInputs('born', '', 'Birthday', { idPrefix: 'a' })}</div>
        <div class="fld"><label for="a-star">Star (nakshatram)</label>
          <select id="a-star" name="nakshatra"><option value="">—</option>${NAKSHATRAS.map(([l], i) => `<option value="${i}">${l}</option>`).join('')}</select></div>
        <div class="fld"><label for="a-rasi">Moon sign (rasi)</label>
          <select id="a-rasi" name="rasi"><option value="">—</option>${RASIS.map(([l, , sym], i) => `<option value="${i}">${sym} ${l}</option>`).join('')}</select></div>
        <div class="fld wide check"><label><input type="checkbox" name="deceased"${deadAbove ? ' checked' : ''}> No longer living</label>
          ${deadAbove ? `<p class="fine">Ticked because ${name} is no longer living. Untick if they are.</p>` : ''}</div>
        <div class="wide" data-died${deadAbove ? '' : ' hidden'}>${dateInputs('died', '', 'Date of death', { idPrefix: 'a' })}</div>
        ${extra}
      </div>
      <div class="actions">
        <button type="button" class="btn" value="cancel" data-cancel>Cancel</button>
        <button type="submit" class="btn primary" value="ok">Add to the tree</button>
      </div>
    </form>`;

  const form = dialog.querySelector('form');
  const died = form.querySelector('[data-died]');
  form.deceased.addEventListener('change', () => (died.hidden = !form.deceased.checked));
  // a star that falls wholly in one rasi fills the rasi in
  form.nakshatra.addEventListener('change', () => {
    const opts = form.nakshatra.value === '' ? [] : rasisOfStar(+form.nakshatra.value);
    if (opts.length === 1) form.rasi.value = String(opts[0]);
    else if (opts.length && !opts.includes(+form.rasi.value)) form.rasi.value = '';
  });
  const typeSel = form.querySelector('#a-type');
  const syncType = () =>
    form.querySelectorAll('[data-show-for]').forEach((el) => {
      el.hidden = typeSel && el.dataset.showFor !== typeSel.value;
    });
  if (typeSel && kind === 'parent') {
    typeSel.addEventListener('change', syncType);
    syncType();
  }
  // a sibling takes the family name of the parents they share; it follows the parents picked
  // until the box is typed in
  if (kind === 'sibling') {
    let typed = false;
    const fam = form.family;
    const fill = () => {
      if (!typed) fam.value = siblingFamily(p, form.querySelector('[name=shares]:checked')?.value);
    };
    fam.addEventListener('input', () => (typed = true));
    form.querySelectorAll('[name=shares]').forEach((r) => r.addEventListener('change', fill));
    fill();
  }

  // "Known as" starts as what you'd call them, and follows the form until it is typed in
  {
    let typed = false;
    const nick = form.nickname;
    const fill = () => {
      if (typed) return;
      const term = callName(kind, personId, form);
      // "Periyappa / Chithappa" (age unknown) is a hint, not a name: it waits for the birthday
      const unsure = term.includes('/');
      nick.value = unsure ? '' : term;
      nick.placeholder = unsure ? term.replace(/\s*\/\s*/g, ' or ') + '?' : 'Everyday name, e.g. Ravi';
    };
    nick.addEventListener('input', () => (typed = nick.value.trim() !== ''));
    form.addEventListener('change', (e) => {
      if (e.target !== nick) fill();
    });
    fill();
  }

  return new Promise((resolve) => {
    form.querySelector('[data-cancel]').addEventListener('click', () => dialog.close('cancel'));
    form.querySelector('[data-existing]')?.addEventListener('click', () => dialog.close('existing'));
    form.addEventListener('submit', (e) => {
      if (!form.given.value.trim()) {
        e.preventDefault();
        form.given.focus();
      }
    });
    dialog.addEventListener(
      'close',
      () => {
        if (dialog.returnValue === 'existing') return resolve('existing');
        if (dialog.returnValue !== 'ok') return resolve(null);
        const fd = new FormData(form);
        resolve(apply(kind, personId, fd, readDate(form, 'born'), fd.get('deceased') ? readDate(form, 'died') : ''));
      },
      { once: true },
    );
    dialog.returnValue = '';
    dialog.showModal();
    form.given.focus();
  });
}

function apply(kind, personId, fd, born, diedOn) {
  return mutate(() => build(kind, personId, fd, born, diedOn));
}

/** Adds the person and their family links to the tree in `S` (the real one, or a copy). */
function build(kind, personId, fd, born, diedOn) {
  {
    const nid = newPerson({
      given: fd.get('given').trim(),
      middle: (fd.get('middle') || '').trim(),
      family: (fd.get('family') || '').trim(),
      gender: fd.get('gender') || '',
      born,
      living: !fd.get('deceased'),
      ...Object.fromEntries(
        [
          ['nickname', (fd.get('nickname') || '').trim()],
          ['birthPlace', (fd.get('birthPlace') || '').trim()],
          ['livesIn', (fd.get('livesIn') || '').trim()],
          ['died', diedOn],
          ['nakshatra', fd.get('nakshatra') || ''],
          ['rasi', fd.get('rasi') || ''],
        ].filter(([, v]) => v),
      ),
    });
    if (kind === 'partner') {
      const u = newUnion([personId, nid], { status: fd.get('status'), since: (fd.get('since') || '').trim() });
      // children ticked as theirs too now hang from the couple
      for (const lid of fd.getAll('kid')) if (S.links[lid]) S.links[lid].union = u;
      pruneUnions();
    }
    if (kind === 'child') {
      let uid = fd.get('with');
      if (!uid || uid === 'none') uid = newUnion([personId]);
      newLink(nid, uid, fd.get('type') || 'birth');
    }
    if (kind === 'sibling') {
      const shares = fd.get('shares') || 'none';
      const type = fd.get('adopted') ? 'adopted' : 'birth';
      let uid;
      if (shares.startsWith('u:')) uid = shares.slice(2);
      else if (shares.startsWith('p:')) {
        const pid = shares.slice(2);
        uid = unionsOf(pid).find((u) => u.partners.length === 1)?.id || newUnion([pid]);
      } else {
        // no parents recorded: both children share an empty "parents unknown" union
        uid = newUnion([]);
        newLink(personId, uid, 'birth');
      }
      newLink(nid, uid, type);
    }
    if (kind === 'parent') {
      const type = fd.get('type') || 'birth';
      if (type === 'step') {
        const of = fd.get('stepOf');
        if (of) newUnion([of, nid], { status: 'married' });
        else newLink(personId, newUnion([nid]), 'step');
      } else {
        const same = parentLinks(personId).find((x) => x.link.type === type);
        if (same && same.union.partners.length < 2) {
          same.union.partners.push(nid);
          if (same.union.partners.length === 2 && !same.union.status) same.union.status = 'married';
        } else {
          newLink(personId, newUnion([nid]), type);
        }
      }
    }
    return nid;
  }
}
