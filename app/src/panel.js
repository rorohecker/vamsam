// The right-hand panel: who this is, what you call them, their details and family links.

import {
  S, P, mutate, shortName, fullName, initial, yearsLabel, parentLinks, partnersOf, childrenOf, siblingsOf, oldestFirst,
  removePerson, pruneUnions, unionsOf, setSelf,
} from './model.js';
import { relate, alsoRelated } from './kinship.js';
import { esc, INK, SEAL } from './tree.js';
import { dateInputs, readDate, formatDate, ageOn } from './dates.js';
import { openTamilKeyboard } from './tamilkb.js';
import { mediaSection, bindMedia } from './media.js';
import { cropPhoto } from './crop.js';
import { knownField, labelOf, show as showValue } from './merge.js';
import { deathTithi, tithiName, nextTithiDay, amavasaiDays, NAKSHATRAS, RASIS, TAMIL_MONTHS, westernSign, fromBirth, birthTamilMonth, nextStarBirthday, rasiOfPada, rasisOfStar, padasByRasi } from './astro.js';

const BLOOD = ['A+', 'A−', 'B+', 'B−', 'AB+', 'AB−', 'O+', 'O−'];
const MORE_FIELDS = ['occupation', 'education', 'nativePlace', 'gothram', 'kulaDeivam', 'bloodGroup', 'languages', 'website', 'restingPlace'];

/** The person's Tamil birth month: what they set, else worked out from their birthday. */
export function tamilMonthOf(p) {
  return p.tamilMonth !== undefined && p.tamilMonth !== '' ? +p.tamilMonth : birthTamilMonth(p.born);
}
export function starBirthday(p) {
  if (p.living === false || !NAKSHATRAS[+p.nakshatra] || p.nakshatra === '') return null;
  return nextStarBirthday(p.nakshatra, tamilMonthOf(p));
}
/** For someone born on a cusp: the star birthday of their second star. */
export function secondStarBirthday(p) {
  if (p.living === false || !p.cusp || p.nakshatra2 === '' || !NAKSHATRAS[+p.nakshatra2]) return null;
  return nextStarBirthday(p.nakshatra2, tamilMonthOf(p));
}
const has = (v, list) => v !== undefined && v !== '' && !!list[+v];
/** "Rohini / Mirugasirisham" for a cusp, else "Rohini". */
export function starNames(p) {
  if (!has(p.nakshatra, NAKSHATRAS)) return '';
  const a = NAKSHATRAS[+p.nakshatra][0];
  return p.cusp && has(p.nakshatra2, NAKSHATRAS) && +p.nakshatra2 !== +p.nakshatra ? `${a} / ${NAKSHATRAS[+p.nakshatra2][0]}` : a;
}

/** After the star or pada changes: fill in the rasi when the star decides it. */
function settleRasi(person) {
  if (!has(person.nakshatra, NAKSHATRAS)) return;
  const options = rasisOfStar(person.nakshatra);
  if (person.pada) person.rasi = String(rasiOfPada(person.nakshatra, person.pada));
  else if (options.length === 1) person.rasi = String(options[0]);
  else if (!options.includes(+person.rasi)) person.rasi = ''; // split star: needs the pada (or a choice)
}
const when = (d) => d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' });

const LINK_TYPES = [
  ['birth', 'Birth'],
  ['adopted', 'Adopted'],
  ['step', 'Step'],
  ['foster', 'Foster'],
  ['guardian', 'Guardian'],
];
const STATUSES = [
  ['married', 'Married'],
  ['partnered', 'Partners'],
  ['engaged', 'Engaged'],
  ['separated', 'Separated'],
  ['divorced', 'Divorced'],
  ['widowed', 'Widowed'],
];
export const PERSON_STATUSES = [['single', 'Single'], ...STATUSES];
const STATUS_LABEL = Object.fromEntries(PERSON_STATUSES);

/** A person's relationship status: what they set, else worked out from their partners. */
export function personStatus(id) {
  const p = P(id);
  if (p?.relStatus) return { value: p.relStatus, label: STATUS_LABEL[p.relStatus] || nice(p.relStatus), derived: false };
  const us = partnersOf(id).map((x) => x.union);
  if (!us.length) return { value: '', label: '', derived: true };
  const order = ['married', 'partnered', 'engaged', 'separated', 'widowed', 'divorced'];
  const best = us.map((u) => u.status || 'married').sort((a, b) => order.indexOf(a) - order.indexOf(b))[0];
  return { value: best, label: STATUS_LABEL[best] || nice(best), derived: true };
}

// A value from a newer Vamsam that this version doesn't list stays selected (and unchanged).
const nice = (v) => { const s = String(v).replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase(); return s.charAt(0).toUpperCase() + s.slice(1); };
const opts = (list, cur) =>
  (cur && !list.some(([v]) => v === cur) ? `<option value="${esc(cur)}" selected>${esc(nice(cur))}</option>` : '') +
  list.map(([v, l]) => `<option value="${v}"${v === cur ? ' selected' : ''}>${l}</option>`).join('');

const LOCK = `<svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.2" aria-hidden="true"><rect x="2" y="5.5" width="8" height="5.5" rx="1"/><path d="M4 5.5V4a2 2 0 0 1 4 0v1.5"/></svg>`;

let pointerDown = false;
document.addEventListener('pointerdown', () => (pointerDown = true), true);
for (const t of ['pointerup', 'pointercancel']) document.addEventListener(t, () => (pointerDown = false), true);

function field(id, key, label, { type = 'text', placeholder = '', wide = false, list = '', tamil = false } = {}) {
  const p = P(id);
  const v = esc(p[key] ?? '');
  const inputId = `f-${key}`;
  const control =
    type === 'textarea'
      ? `<textarea id="${inputId}" data-field="${key}" rows="4" placeholder="${esc(placeholder)}">${v}</textarea>`
      : `<input id="${inputId}" data-field="${key}" type="${type}" value="${v}" placeholder="${esc(placeholder)}"${list ? ` list="${list}"` : ''}>`;
  if (tamil)
    return `<div class="fld${wide ? ' wide' : ''}"><label for="${inputId}">${label}</label>
      <div class="with-kb">${control.replace('<input ', '<input lang="ta" ')}<button type="button" class="kb-btn" data-tamilkb="${inputId}" title="Type with an on-screen Tamil keyboard"><span lang="ta">அ</span> Keyboard</button></div></div>`;
  return `<div class="fld${wide ? ' wide' : ''}"><label for="${inputId}">${label}</label>${control}</div>`;
}

function personRow(pid, extra = '') {
  const p = P(pid);
  return `<div class="link-row"><button class="link-name" data-goto="${esc(pid)}">${esc(fullName(p))}</button>${extra}</div>`;
}

/** Renders the panel for `id`. `ctx` has selfId, showTamil, and the callbacks below. */
export function renderPanel(el, id, ctx) {
  const p = P(id);
  if (!p) {
    el.innerHTML = '<p class="empty">Select someone in the tree.</p>';
    return;
  }
  const self = ctx.selfId;
  const isSelf = id === self;
  // relationships are worked out from `from`: you, unless someone else was picked in "related to"
  const from = ctx.fromId || self;
  const other = from && from !== self;
  const fromName = other ? shortName(P(from)) : '';
  let rel = relate(from, id, !other) || { en: '', detail: '', path: [] };
  if (other && id === from) rel = { en: shortName(p), ta: null, detail: 'Everyone is being compared with them', path: [] };
  const side = ctx.sides.get(id) || 'in';
  const ink = INK[side];
  const main = ctx.showTamil && rel.ta?.latin ? rel.ta.latin : rel.en;
  const second = ctx.showTamil && rel.ta?.latin ? [rel.en, rel.detail].filter(Boolean).join(' · ') : rel.detail;
  // cousins who married, or families joined twice: the other ways they are related
  const also = from ? alsoRelated(from, id) : [];
  const pathText =
    rel.path?.length > 1 ? rel.path.map((x) => shortName(P(x))).join(' → ') : isSelf && !other ? 'Every line is drawn from you.' : '';
  const place = p.livesIn || p.birthPlace || '';
  const age = p.living !== false ? ageOn(p.born) : null;
  const bornText = formatDate(p.born);
  const lifeText = p.living === false ? yearsLabel(p) : bornText ? `b. ${bornText}${age != null && age >= 0 ? ` · age ${age}` : ''}` : '';
  const status = personStatus(id);
  const sub = [lifeText, place].filter(Boolean).join(' · ');
  const photo = p.hasPhoto && S.photos[id];

  const parents = parentLinks(id);
  const partners = partnersOf(id);
  const kids = childrenOf(id);
  const sibs = [...siblingsOf(id)];

  el.innerHTML = `
  <div class="p-head">
    <button class="avatar" data-act="photo" style="--ink:${ink}" aria-label="${photo ? 'Change' : 'Add'} profile photo">
      ${photo ? `<img src="${photo}" alt="">` : `<span>${esc(initial(p))}</span>`}
    </button>
    <div class="p-title">
      <h2>${esc(fullName(p))}</h2>
      <p class="ta-name" lang="ta"${ctx.showTamil && p.nativeName ? '' : ' hidden'}>${esc(p.nativeName || '')}</p>
      ${sub ? `<p class="sub">${esc(sub)}</p>` : ''}
      ${thithiLine(p, ctx.showTamil)}
      ${chips(p, status, ctx.showTamil)}
    </div>
  </div>

  ${self ? '' : `<div class="whoami-note">
    <p>Tell Vamsam which person is you, and it will work out what you call everyone.</p>
    <button class="btn primary" data-act="whoami">Choose who I am</button>
  </div>`}
  <div class="rel"${self ? '' : ' hidden'}>
    <div class="seal-big" style="background:${SEAL}">${esc(initial(p))}</div>
    <div class="rel-body">
      ${other ? `<div class="rel-to">${id === from ? 'Compared with' : `To ${esc(fromName)}`}</div>` : ''}
      <div class="term-line"><span class="term">${esc(main)}</span>${ctx.showTamil && rel.ta?.script ? `<span class="ta" lang="ta">${esc(rel.ta.script)}</span>` : ''}</div>
      ${second ? `<div class="rel-en">${esc(second)}</div>` : ''}
      ${pathText ? `<div class="path">${esc(pathText)}</div>` : ''}
      ${also
        .map((r) => {
          const ta = ctx.showTamil && r.ta?.latin;
          return `<div class="rel-also">Also ${ta ? `<b>${esc(ta)}</b> · ` : ''}${esc([ta ? r.en : r.en.charAt(0).toLowerCase() + r.en.slice(1), r.detail].filter(Boolean).join(' · '))}</div>`;
        })
        .join('')}
    </div>
  </div>

  <section class="add">
    <h3>Add a relative to ${esc(shortName(p))}</h3>
    <div class="add-grid">
      <button class="btn" data-add="parent">Parent</button>
      <button class="btn" data-add="child">Child</button>
      <button class="btn" data-add="sibling">Sibling</button>
      <button class="btn" data-add="partner">Partner</button>
    </div>
    <button class="text-btn fold-btn" data-act="many">Add several at once (a list of names)…</button>
    ${Object.keys(S.people).length > 1 ? '<button class="text-btn fold-btn" data-act="connect">Connect to someone already in the tree…</button>' : ''}
    ${
      ctx.ancestorInfo
        ? `<label class="check-line hide-line"><input type="checkbox" data-act="ancestors"${ctx.ancestorInfo.off ? ' checked' : ''}>
        <span>Don’t show ${esc(shortName(p))}’s ancestors (${ctx.ancestorInfo.count} ${ctx.ancestorInfo.count === 1 ? 'person' : 'people'})
        <small>Only on this computer. Nobody is removed from the family tree.</small></span></label>`
        : ''
    }
    ${
      ctx.foldInfo
        ? `<button class="text-btn fold-btn" data-act="fold">${
            ctx.foldInfo.folded
              ? `Show ${esc(shortName(p))}’s branch again (${ctx.foldInfo.count} hidden)`
              : `Fold away ${esc(shortName(p))}’s branch for now (${ctx.foldInfo.count} ${ctx.foldInfo.count === 1 ? 'person' : 'people'})`
          }</button>
        <p class="fine fold-note">${
            ctx.foldInfo.folded
              ? `Folded away for now. Nobody was deleted: press this, or the +${ctx.foldInfo.count} in the tree, to bring them back.`
              : 'Temporary, to tidy a big tree. Nobody is deleted, and one click brings everyone back.'
          }</p>`
        : ''
    }
  </section>

  <details open>
    <summary>Details</summary>
    <div class="grid2">
      ${field(id, 'given', 'Given name')}
      ${field(id, 'middle', 'Middle name', { placeholder: 'Optional' })}
      ${field(id, 'family', 'Family name')}
      ${field(id, 'nativeName', 'Name in Tamil', { wide: true, tamil: true, placeholder: 'e.g. மீனா' })}
      <p class="fine wide tamil-help">Type it, paste it (${/Mac|iPhone|iPad/.test(`${navigator.platform || ''} ${navigator.userAgent || ''}`) ? '⌘' : 'Ctrl'}+V) from a message, or use the keyboard button.</p>
      <div class="fld"><label for="f-gender">Gender</label>
        <select id="f-gender" data-field="gender">${opts([['', '—'], ['male', 'Male'], ['female', 'Female'], ['other', 'Other']], p.gender || '')}</select></div>
      <div class="fld"><label for="f-relStatus">Relationship status</label>
        <select id="f-relStatus" data-field="relStatus">
          <option value="">${partners.length && status.derived ? `Auto · ${esc(status.label)}` : partners.length ? 'Auto' : 'Not set'}</option>
          ${opts(PERSON_STATUSES, p.relStatus || '')}
        </select></div>
      <div class="wide">${dateInputs('born', p.born, 'Birthday', { idPrefix: 'f' })}</div>
      ${field(id, 'birthPlace', 'Birthplace')}
      ${field(id, 'livesIn', 'Lives in')}
      <div class="fld wide check"><label><input type="checkbox" data-field="living"${p.living === false ? '' : ' checked'}> Living</label></div>
      ${p.living === false ? `<div class="wide">${dateInputs('died', p.died, 'Died', { idPrefix: 'f' })}</div>` + field(id, 'deathPlace', 'Place of death', { wide: true }) : ''}
    </div>
  </details>

  <div class="check-box${p.needsCheck ? ' is-on' : ''}">
    <label class="check-line"><input type="checkbox" data-field="needsCheck"${p.needsCheck ? ' checked' : ''}>
      <span>Needs checking <small>Not sure of a name, date or link? A ? shows by them in the tree, for the whole family.</small></span></label>
    ${p.needsCheck ? `<div class="grid2">${field(id, 'checkNote', 'What to check', { wide: true, placeholder: 'e.g. Ask Periyamma for the birth year' })}</div>` : ''}
  </div>

  ${mediaSection(id)}

  <details${p.birthName || p.nickname || p.placesLived ? ' open' : ''}>
    <summary>Other names &amp; places</summary>
    <div class="grid2">
      ${field(id, 'nickname', 'Nickname')}
      ${field(id, 'birthName', 'Birth / maiden name')}
      ${field(id, 'placesLived', 'Places lived before', { wide: true, placeholder: 'Madurai, Chennai…' })}
    </div>
  </details>

  <details${p.nakshatra || p.rasi || p.birthTime || p.cusp || p.tamilMonth ? ' open' : ''} class="astro">
    <summary>Stars &amp; signs <small>optional</small></summary>
    ${astroSection(p, ctx.showTamil)}
  </details>

  <details${MORE_FIELDS.some((k) => p[k]) || Object.keys(p).some((k) => !k.startsWith('_') && k !== 'id' && !knownField(k)) ? ' open' : ''}>
    <summary>More about them <small>optional</small></summary>
    <div class="grid2">
      ${field(id, 'occupation', 'Work / occupation')}
      ${field(id, 'education', 'Education')}
      ${field(id, 'nativePlace', 'Native place (oor)', { placeholder: 'Ancestral town or village' })}
      ${field(id, 'languages', 'Languages', { placeholder: 'Tamil, English' })}
      ${field(id, 'gothram', 'Gothram')}
      ${field(id, 'kulaDeivam', 'Family deity (kula deivam)')}
      <div class="fld"><label for="f-bloodGroup">Blood group</label>
        <select id="f-bloodGroup" data-field="bloodGroup"><option value="">—</option>${BLOOD.map((b) => `<option${p.bloodGroup === b ? ' selected' : ''}>${b}</option>`).join('')}</select></div>
      ${field(id, 'website', 'Website / social', { placeholder: 'instagram.com/…' })}
      ${p.living === false ? field(id, 'restingPlace', 'Resting place', { wide: true, placeholder: 'Cemetery, or where ashes were scattered' }) : ''}
    </div>
    ${newerFields(p)}
  </details>

  <details>
    <summary>Contact <small>shared with family</small></summary>
    <div class="grid2">
      ${field(id, 'phone', 'Phone', { type: 'tel', wide: true })}
      ${field(id, 'email', 'Email', { type: 'email', wide: true })}
      ${field(id, 'address', 'Address', { wide: true })}
    </div>
  </details>

  <details open>
    <summary>Notes</summary>
    <div class="note-box">${field(id, 'familyNotes', '<b>General notes</b> · for everyone. Goes along when you share or merge the tree', { type: 'textarea', placeholder: 'A memory, a recipe, something they always say…' })}</div>
    <div class="note-box">${field(id, 'notes', `<b>My private notes</b> · ${LOCK} never shared`, { type: 'textarea', placeholder: 'Only you see this…' })}</div>
  </details>

  ${
    isSelf
      ? ''
      : `<details>
    <summary>What you call them</summary>
    <p class="hint">Tamil terms differ between families. Write yours here and it will be used instead.</p>
    <div class="grid2">
      ${field(id, 'callLatin', 'In English letters', { placeholder: rel.ta?.latin || 'e.g. Periyamma' })}
      ${field(id, 'callTamil', 'In Tamil script', { placeholder: rel.ta?.script || 'e.g. பெரியம்மா', tamil: true, wide: true })}
    </div>
  </details>`
  }

  <details open>
    <summary>Family links</summary>
    <div class="links">
      <h4>Parents</h4>
      ${
        parents.length
          ? parents
              .map(({ link, union }) =>
                union.partners.length
                  ? union.partners
                      .map((pid) =>
                        personRow(
                          pid,
                          `<select data-linktype="${esc(link.id)}" aria-label="How ${esc(shortName(P(pid)))} is a parent">${opts(LINK_TYPES, link.type)}</select>`,
                        ),
                      )
                      .join('')
                  : '<p class="muted">Parents not in the tree yet</p>',
              )
              .join('') + parents.map(({ link }) => `<button class="text-btn" data-unlink="${esc(link.id)}">Unlink these parents</button>`).join('')
          : `<p class="muted">None yet · <button class="text-btn inline" data-add="parent">Add a parent</button></p>`
      }
      <h4>Partners</h4>
      ${
        partners.length
          ? partners
              .map(({ id: pid, union }) =>
                personRow(
                  pid,
                  `<select data-status="${esc(union.id)}" aria-label="Relationship with ${esc(shortName(P(pid)))}">${opts(STATUSES, union.status || 'married')}</select>
                   <input class="since" data-since="${esc(union.id)}" value="${esc(union.since || '')}" placeholder="since" aria-label="Together since (year or date)" title="Year, or a full date like 2023-06-14 for anniversaries">
                   <button class="text-btn" data-unpartner="${esc(union.id)}" aria-label="Unlink ${esc(shortName(P(pid)))}">Unlink</button>`,
                ),
              )
              .join('')
          : '<p class="muted">None yet</p>'
      }
      <h4>Children</h4>
      ${kids.length ? kids.map((k) => personRow(k.id, `<span class="tag">${k.type === 'birth' ? '' : esc(k.type)}</span>`)).join('') : `<p class="muted">None yet · <button class="text-btn inline" data-add="child">Add a child</button></p>`}
      <h4>Siblings</h4>
      ${sibs.length ? oldestFirst(sibs.map(([s]) => s)).map((sid) => personRow(sid, siblingsOf(id).get(sid) === 'half' ? '<span class="tag">half</span>' : '')).join('') : `<p class="muted">None yet · <button class="text-btn inline" data-add="sibling">Add a sibling</button></p>`}
      ${sibs.length ? ageOrderBox(id, sibs) : ''}
    </div>
  </details>

  <div class="p-foot">
    ${isSelf ? '' : `<button class="text-btn" data-act="setself">This is me</button>`}
    <button class="text-btn danger" data-act="delete"${isSelf && Object.keys(S.people).length > 1 ? ' disabled title="You can’t remove yourself while others are in the tree"' : ''}>Remove ${esc(shortName(p))} from the tree</button>
  </div>
  <input type="file" accept="image/*" hidden data-photo-input>
  `;

  bind(el, id, ctx);
}

/** Oldest to youngest, with arrows to set the order when birth years aren't known. */
function ageOrderBox(id, sibs) {
  const fam = oldestFirst([id, ...sibs.map(([s]) => s)]);
  const rows = fam
    .map((x, i) => {
      const n = esc(shortName(P(x)));
      return `<li${x === id ? ' class="is-me"' : ''}>
        <span class="ord-n">${i + 1}</span><span class="ord-name">${n}</span>
        <button class="ord-btn" data-order="${i}" data-dir="-1"${i === 0 ? ' disabled' : ''} aria-label="Move ${n} up (older)" title="Older">▲</button>
        <button class="ord-btn" data-order="${i}" data-dir="1"${i === fam.length - 1 ? ' disabled' : ''} aria-label="Move ${n} down (younger)" title="Younger">▼</button>
      </li>`;
    })
    .join('');
  return `<div class="age-order" data-fam="${esc(fam.join(','))}">
    <h4>Oldest to youngest</h4>
    <p class="muted small">No birth years? Use the arrows. The order sets who is drawn first and the older/younger words, like Anna / Thambi and Akka / Thangai.</p>
    <ol>${rows}</ol>
  </div>`;
}

function bind(el, id, ctx) {
  el.querySelectorAll('[data-order]').forEach((b) =>
    b.addEventListener('click', () => {
      const fam = b.closest('[data-fam]').dataset.fam.split(',');
      const i = +b.dataset.order;
      const j = i + +b.dataset.dir;
      if (j < 0 || j >= fam.length) return;
      [fam[i], fam[j]] = [fam[j], fam[i]];
      mutate((s) => fam.forEach((x, k) => s.people[x] && (s.people[x].birthOrder = k + 1)));
      ctx.onChange(true);
      // keep focus on the same arrow of the moved person, so it can be pressed again
      requestAnimationFrame(() => (document.querySelector(`.age-order [data-order="${j}"][data-dir="${b.dataset.dir}"]:not([disabled])`) || document.querySelector(`.age-order [data-order="${j}"]:not([disabled])`))?.focus({ preventScroll: true }));
    }),
  );
  // Dates and the birth time change other details too (signs, stars, thithi). Those are redrawn once
  // the field is left: doing it at every key would interrupt the typing.
  const redrawOnLeaving = (box) => {
    let changed = false;
    box.addEventListener('input', () => (changed = true));
    box.addEventListener('change', () => (changed = true));
    box.addEventListener('focusout', (e) => {
      if (!changed || box.contains(e.relatedTarget)) return;
      changed = false;
      const go = () => setTimeout(() => {
        if (box.isConnected && document.activeElement?.tagName !== 'SELECT') ctx.onChange(true);
      });
      // left by clicking something: let that click finish first
      if (pointerDown) document.addEventListener('pointerup', go, { once: true });
      else go();
    });
  };
  el.querySelectorAll('[data-date], [data-field="birthTime"]').forEach(redrawOnLeaving);
  el.querySelectorAll('[data-field]').forEach((inp) => {
    const key = inp.dataset.field;
    const evt = inp.type === 'checkbox' || inp.tagName === 'SELECT' ? 'change' : 'input';
    inp.addEventListener(evt, () => {
      const val = inp.type === 'checkbox' ? inp.checked : inp.value;
      mutate((s) => {
        const person = s.people[id];
        person[key] = val;
        if (key === 'needsCheck' && !val) (delete person.needsCheck, delete person.checkNote); // settled
        if (['nakshatra', 'rasi', 'pada', 'nakshatra2', 'rasi2'].includes(key)) delete person.astroUnsure; // chosen by hand now
        if (key === 'nakshatra') {
          // a pada belongs to its star; keep it only if the star stayed the same
          delete person.pada;
          settleRasi(person);
        }
        if (key === 'pada') settleRasi(person);
      }, { key: `${id}.${key}` });
      // structural fields need the panel redrawn; text fields only the tree
      ctx.onChange(['needsCheck', 'living', 'gender', 'relStatus', 'nakshatra', 'rasi', 'tamilMonth', 'pada', 'cusp', 'nakshatra2', 'rasi2'].includes(key));
      if (['given', 'middle', 'family', 'nickname'].includes(key)) {
        const h = el.querySelector('.p-title h2');
        if (h) h.textContent = fullName(P(id));
      }
      if (key === 'livesIn' || key === 'birthPlace') refreshSub(el, id);
      if (key === 'nativeName') {
        const t = el.querySelector('.p-title .ta-name');
        t.textContent = val;
        t.hidden = !(ctx.showTamil && val);
      }
    });
  });
  el.querySelectorAll('[data-date]').forEach((f) => {
    const key = f.dataset.date;
    const save = () => {
      const val = readDate(f.parentElement, key);
      if ((P(id)[key] || '') === val) return;
      mutate((s) => {
        s.people[id][key] = val;
      }, { key: `${id}.${key}` });
      ctx.onChange(false);
      refreshSub(el, id);
    };
    f.addEventListener('input', save);
    f.addEventListener('change', (e) => {
      save();
      // show the corrected day if it didn't fit the month (31 February → 28)
      const dd = f.querySelector('.dd');
      const day = String(P(id)[key] || '').match(/-(\d{2})$/);
      if (e.target !== dd && day && dd.value && +dd.value !== +day[1]) dd.value = +day[1];
    });
  });
  el.querySelectorAll('[data-goto]').forEach((b) => b.addEventListener('click', () => ctx.onSelect(b.dataset.goto, true)));
  el.querySelectorAll('[data-add]').forEach((b) => b.addEventListener('click', () => ctx.onAdd(b.dataset.add, id)));
  el.querySelectorAll('[data-linktype]').forEach((s) =>
    s.addEventListener('change', () => {
      mutate((st) => {
        st.links[s.dataset.linktype].type = s.value;
      });
      ctx.onChange(true);
    }),
  );
  el.querySelectorAll('[data-status]').forEach((s) =>
    s.addEventListener('change', () => {
      mutate((st) => {
        st.unions[s.dataset.status].status = s.value;
      });
      ctx.onChange(true);
    }),
  );
  el.querySelectorAll('[data-since]').forEach((s) =>
    s.addEventListener('input', () => {
      mutate((st) => {
        st.unions[s.dataset.since].since = s.value;
      }, { key: `since.${s.dataset.since}` });
    }),
  );
  el.querySelectorAll('[data-unlink]').forEach((b) =>
    b.addEventListener('click', async () => {
      if (!(await ctx.confirm(`Unlink ${shortName(P(id))} from these parents? The parents stay in the tree.`, 'Unlink'))) return;
      mutate((st) => {
        delete st.links[b.dataset.unlink];
        pruneUnions();
      });
      ctx.onChange(true);
    }),
  );
  el.querySelectorAll('[data-unpartner]').forEach((b) =>
    b.addEventListener('click', async () => {
      if (!(await ctx.confirm('Unlink this partner? Both people stay in the tree, and any children keep both parents.', 'Unlink'))) return;
      mutate((st) => {
        const u = st.unions[b.dataset.unpartner];
        // keep the couple for their children; otherwise remove it
        const hasKids = Object.values(st.links).some((l) => l.union === u.id);
        if (hasKids) u.status = 'separated';
        else delete st.unions[u.id];
      });
      ctx.onChange(true);
    }),
  );

  const fileInput = el.querySelector('[data-photo-input]');
  el.querySelector('[data-act="photo"]').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', async () => {
    const f = fileInput.files[0];
    fileInput.value = ''; // picking the same file again still opens the cropper
    if (!f) return;
    let url;
    try {
      url = await cropPhoto(f, { title: `Photo of ${esc(shortName(P(id)))}` });
    } catch {
      ctx.toast(`Couldn’t read ${f.name}. iPhone photos (HEIC) may need to be shared as JPEG first.`, true);
      return;
    }
    if (!url) return;
    mutate((st) => {
      st.photos[id] = url;
      st.people[id].hasPhoto = true;
    });
    ctx.onChange(true);
  });

  bindMedia(el, id, ctx);
  el.querySelectorAll('[data-tamilkb]').forEach((b) =>
    b.addEventListener('click', () => openTamilKeyboard(el.querySelector(`#${b.dataset.tamilkb}`))),
  );
  el.querySelector('[data-act="astro-auto"]')?.addEventListener('click', () => {
    const p = P(id);
    const r = fromBirth(p.born, p.birthTime);
    if (!r) return;
    mutate((s) => {
      const person = s.people[id];
      person.nakshatra = String(r.nakshatra);
      person.pada = String(r.pada);
      person.rasi = String(r.rasi);
      person.astroUnsure = !r.sure;
      // born near a change: offer the neighbouring star/rasi as the second value
      if (!r.sure || r.rasi2 !== undefined) {
        person.cusp = true;
        person.nakshatra2 = r.nakshatra2 !== undefined ? String(r.nakshatra2) : '';
        person.rasi2 = r.rasi2 !== undefined ? String(r.rasi2) : '';
      }
    });
    ctx.onChange(true);
  });
  el.querySelector('[data-act="whoami"]')?.addEventListener('click', () => ctx.onWhoAmI());
  el.querySelector('[data-act="connect"]')?.addEventListener('click', () => ctx.onConnect?.(id));
  el.querySelector('[data-act="many"]')?.addEventListener('click', () => ctx.onAddMany?.(id));
  el.querySelector('[data-act="ancestors"]')?.addEventListener('change', () => ctx.onAncestors?.(id));
  el.querySelector('[data-act="fold"]')?.addEventListener('click', () => ctx.onFold?.(id));
  el.querySelector('[data-act="setself"]')?.addEventListener('click', () => {
    setSelf(id);
    ctx.onChange(true);
    ctx.onSetSelf?.();
  });
  el.querySelector('[data-act="delete"]')?.addEventListener('click', async () => {
    const name = shortName(P(id));
    const others = unionsOf(id).length + parentLinks(id).length;
    if (!(await ctx.confirm(`Remove ${name} from the tree?${others ? ' Their family links will be removed too.' : ''} You can undo this with ${/Mac|iPhone|iPad/.test(`${navigator.platform || ''} ${navigator.userAgent || ''}`) ? '⌘' : 'Ctrl'}+Z.`, `Remove ${name}`))) return;
    mutate(() => removePerson(id));
    ctx.onRemoved(id);
  });
}

/** Updates the header line (birthday, age) without redrawing the panel under the cursor. */
function refreshSub(el, id) {
  const p = P(id);
  const age = p.living !== false ? ageOn(p.born) : null;
  const bornText = formatDate(p.born);
  const life = p.living === false ? yearsLabel(p) : bornText ? `b. ${bornText}${age != null && age >= 0 ? ` · age ${age}` : ''}` : '';
  const text = [life, p.livesIn || p.birthPlace || ''].filter(Boolean).join(' · ');
  let sub = el.querySelector('.p-title .sub');
  if (!sub && text) {
    sub = document.createElement('p');
    sub.className = 'sub';
    el.querySelector('.p-title h2').after(sub);
  }
  if (sub) sub.textContent = text;
}

function chips(p, status, showTamil) {
  const out = [];
  if (status.label) out.push(status.label);
  const w = westernSign(p.born);
  if (w) out.push(`${w.symbol} ${w.name}`);
  if (has(p.rasi, RASIS)) {
    const r2 = p.cusp && has(p.rasi2, RASIS) && +p.rasi2 !== +p.rasi ? ` / ${RASIS[+p.rasi2][2]} ${RASIS[+p.rasi2][0]}` : '';
    out.push(`${RASIS[+p.rasi][2]} ${RASIS[+p.rasi][0]}${r2} rasi`);
  }
  if (starNames(p)) out.push(`${starNames(p)} star${p.pada && !(p.cusp && has(p.nakshatra2, NAKSHATRAS)) ? ` · pada ${p.pada}` : ''}`);
  return out.length ? `<p class="chips">${out.map((c) => `<span class="status-chip">${esc(c)}</span>`).join('')}</p>` : '';
}

function astroSection(p, showTamil) {
  const ta = (t) => (showTamil ? ` · ${t}` : '');
  const w = westernSign(p.born);
  const autoMonth = birthTamilMonth(p.born);
  const canWork = fromBirth(p.born, p.birthTime);
  const starOpts = (cur) =>
    `<option value="">—</option>${NAKSHATRAS.map(([l, t], i) => `<option value="${i}"${String(cur) === String(i) ? ' selected' : ''}>${l}${ta(t)}</option>`).join('')}`;
  const rasiOpts = (cur, only = null) =>
    `<option value="">—</option>${RASIS.map(([l, t, s], i) =>
      only && !only.includes(i) ? '' : `<option value="${i}"${String(cur) === String(i) ? ' selected' : ''}>${s} ${l}${ta(t)}</option>`,
    ).join('')}`;
  const star = has(p.nakshatra, NAKSHATRAS) ? +p.nakshatra : null;
  const split = star != null ? rasisOfStar(star) : [];
  const byRasi = star != null ? padasByRasi(star) : null;
  const padaHint =
    star != null && split.length === 2
      ? `${NAKSHATRAS[star][0]} spans ${split.map((r) => `${RASIS[r][0]} (pada ${byRasi.get(r).join(', ')})`).join(' and ')}. The pada decides the rasi.`
      : '';
  const mismatch = star != null && has(p.rasi, RASIS) && !split.includes(+p.rasi);
  const next = starBirthday(p);
  let next2 = secondStarBirthday(p);
  const sameDay = next && next2 && +next.date === +next2.date;
  if (sameDay) next2 = null; // both stars fall on one day: say it once
  const nextLine = (n, name) => `${esc(when(n.date))}${n.days === 0 ? ' · today' : ` · in ${n.days} ${n.days === 1 ? 'day' : 'days'}`}${name ? ` <span class="muted">(${esc(name)})</span>` : ''}`;
  return `
    <p class="hint">For star birthdays and horoscopes. Everything here is optional.</p>
    <div class="grid2">
      <div class="fld"><span class="lbl">Western sign</span><span class="readout">${w ? esc(`${w.symbol} ${w.name}`) : '<span class="muted">Add a birthday</span>'}</span></div>
      <div class="fld"><label for="f-birthTime">Time of birth</label><input id="f-birthTime" type="time" data-field="birthTime" value="${esc(p.birthTime || '')}"></div>
      <div class="fld"><label for="f-nakshatra">Star (nakshatram)</label>
        <select id="f-nakshatra" data-field="nakshatra">${starOpts(p.nakshatra)}</select></div>
      <div class="fld"><label for="f-pada">Pada (quarter)</label>
        <select id="f-pada" data-field="pada"${star == null ? ' disabled' : ''}><option value="">—</option>${[1, 2, 3, 4]
          .map((k) => `<option value="${k}"${String(p.pada) === String(k) ? ' selected' : ''}>${k}${star != null && split.length === 2 ? ` · ${RASIS[rasiOfPada(star, k)][0]}` : ''}</option>`)
          .join('')}</select></div>
      <div class="fld wide"><label for="f-rasi">Moon sign (rasi)</label>
        <select id="f-rasi" data-field="rasi">${rasiOpts(p.rasi)}</select></div>
    </div>
    ${padaHint ? `<p class="hint">${esc(padaHint)}</p>` : ''}
    ${mismatch ? `<p class="hint warn">${esc(RASIS[+p.rasi][0])} doesn’t match ${esc(NAKSHATRAS[star][0])}. That star falls in ${esc(split.map((r) => RASIS[r][0]).join(' or '))}.</p>` : ''}
    <label class="check cusp"><input type="checkbox" data-field="cusp"${p.cusp ? ' checked' : ''}> Born on a cusp: they have two stars or two rasis</label>
    ${
      p.cusp
        ? `<div class="grid2 cusp-fields">
            <div class="fld"><label for="f-nakshatra2">Second star</label><select id="f-nakshatra2" data-field="nakshatra2">${starOpts(p.nakshatra2)}</select></div>
            <div class="fld"><label for="f-rasi2">Second rasi</label><select id="f-rasi2" data-field="rasi2">${rasiOpts(p.rasi2)}</select></div>
          </div>`
        : ''
    }
    <div class="grid2">
      <div class="fld wide"><label for="f-tamilMonth">Tamil birth month</label>
        <select id="f-tamilMonth" data-field="tamilMonth"><option value="">${autoMonth != null ? `Auto · ${TAMIL_MONTHS[autoMonth][0]}` : 'Not set'}</option>${TAMIL_MONTHS.map(([l, t], i) => `<option value="${i}"${String(p.tamilMonth) === String(i) ? ' selected' : ''}>${l}${ta(t)}</option>`).join('')}</select></div>
    </div>
    ${canWork ? `<button class="text-btn" data-act="astro-auto">Work out star, pada and rasi from the birthday${p.birthTime ? ' and time' : ''}</button>` : ''}
    ${p.astroUnsure ? '<p class="hint warn">The star changed close to this birth time, so both stars are shown. Check against a horoscope.</p>' : ''}
    ${
      next
        ? `<p class="star-next"><b>Next star birthday</b> ${nextLine(next, next2 ? NAKSHATRAS[+p.nakshatra][0] : sameDay ? starNames(p).replace(' / ', ' or ') : '')}${
            next2 ? `<br>${nextLine(next2, NAKSHATRAS[+p.nakshatra2][0])}` : ''
          }</p>`
        : ''
    }
    ${canWork ? '<p class="fine">Worked out for Indian time (IST). Star birthdays use sunrise where you are. Check a panchangam for important dates.</p>' : ''}`;
}

/** Details added by a newer Vamsam: shown read-only and kept as they are. */
function newerFields(p) {
  const keys = Object.keys(p).filter((k) => !k.startsWith('_') && k !== 'id' && !knownField(k) && p[k] !== '' && p[k] != null);
  if (!keys.length) return '';
  return `<div class="newer-fields"><p class="fine">From a newer version of Vamsam. Kept as they are; update to edit them.</p>
    <dl>${keys.map((k) => `<dt>${esc(labelOf(k))}</dt><dd>${esc(showValue(k, p[k]))}</dd>`).join('')}</dl></div>`;
}

/**
 * Long names in the panel's heading (and long relationship words) step down in size, a little at
 * a time, until every word fits on its line and the whole takes at most two lines, so a name is
 * never broken in the middle of a word. Call after the panel is drawn, and when it changes width.
 */
export function fitPanelText(el) {
  for (const [sel, max, min] of [['.p-title h2', 24, 15], ['.term', 28, 17]]) {
    const t = el.querySelector(sel);
    if (!t) continue;
    t.style.fontSize = '';
    if (!t.clientWidth) continue; // the panel is closed: fitted when it opens
    t.style.overflowWrap = 'normal'; // let an over-long word show as overflow while measuring
    const lh = 1.2;
    const fits = (px) => t.scrollWidth <= t.clientWidth + 1 && t.getBoundingClientRect().height <= px * lh * 2 + 2;
    let px = max;
    while (px > min && !fits(px)) {
      px -= 1;
      t.style.fontSize = px + 'px';
    }
    t.style.overflowWrap = '';
  }
}

/** For someone who has passed: the thithi and Tamil month their yearly remembrance follows. */
function thithiLine(p, showTamil) {
  if (p.living !== false) return '';
  const t = deathTithi(p.died);
  if (!t) return '';
  const [en, ta] = tithiName(t.tithi);
  const [men, mta] = TAMIL_MONTHS[t.month];
  return `<p class="sub thithi-line" title="Worked out from the date they passed, at sunrise in India.${t.sure ? '' : ' The thithi changed that day: check with a panchangam.'}">Thithi: ${esc(men)} ${esc(en)}${
    showTamil ? ` · <span lang="ta">${esc(mta)} ${esc(ta)}</span>` : ''
  }${t.sure ? '' : ' <span class="unsure">(check)</span>'}</p>${remembrance(t)}`;
}

// moon days only change with the date: worked out once a day for the panel
const moonCache = new Map();
function moonDay(key, fn) {
  const k = `${new Date().toDateString()}|${key}`;
  if (!moonCache.has(k)) {
    if (moonCache.size > 300) moonCache.clear();
    moonCache.set(k, fn());
  }
  return moonCache.get(k);
}
const dayText = (d) => d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
const inDays = (n) => (n === 0 ? 'today' : n === 1 ? 'tomorrow' : `in ${n} days`);

/** For someone who has passed: their next yearly thithi, and the next Amavasai (when tharpanam is given). */
function remembrance(t) {
  const next = moonDay(`t|${t.tithi}|${t.month}`, () => nextTithiDay(t.tithi, t.month));
  const ama = moonDay('a', () => amavasaiDays(new Date(), 40)[0]);
  const t0 = new Date(new Date().toDateString());
  const lines = [];
  if (next) lines.push(`Next thithi: ${esc(dayText(next.date))} · ${inDays(next.days)}${next.sure ? '' : ' <span class="unsure">(check)</span>'}`);
  if (ama) {
    const n = Math.round((ama.date - t0) / 86400000);
    lines.push(`Next Amavasai: ${esc(TAMIL_MONTHS[ama.month][0])}${ama.special ? ` (${esc(ama.special)})` : ''}, ${esc(dayText(ama.date))} · ${inDays(n)}`);
  }
  return lines.length ? `<p class="sub thithi-line">${lines.join('<br>')}</p>` : '';
}
