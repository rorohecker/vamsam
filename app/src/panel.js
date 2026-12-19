// The right-hand panel: who this is, what you call them, their details and family links.

import {
  S, P, mutate, shortName, fullName, initial, yearsLabel, parentLinks, partnersOf, childrenOf, siblingsOf,
  removePerson, pruneUnions, unionsOf, setSelf,
} from './model.js';
import { relate } from './kinship.js';
import { esc, INK, SEAL } from './tree.js';
import { dateInputs, readDate, formatDate, ageOn } from './dates.js';
import { knownField, labelOf, show as showValue } from './merge.js';
import { NAKSHATRAS, RASIS, TAMIL_MONTHS, westernSign, fromBirth, birthTamilMonth, nextStarBirthday } from './astro.js';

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

function field(id, key, label, { type = 'text', placeholder = '', wide = false, list = '' } = {}) {
  const p = P(id);
  const v = esc(p[key] ?? '');
  const inputId = `f-${key}`;
  const control =
    type === 'textarea'
      ? `<textarea id="${inputId}" data-field="${key}" rows="4" placeholder="${esc(placeholder)}">${v}</textarea>`
      : `<input id="${inputId}" data-field="${key}" type="${type}" value="${v}" placeholder="${esc(placeholder)}"${list ? ` list="${list}"` : ''}>`;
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
  const rel = relate(self, id) || { en: '', detail: '', path: [] };
  const side = ctx.sides.get(id) || 'in';
  const ink = INK[side];
  const main = ctx.showTamil && rel.ta?.latin ? rel.ta.latin : rel.en;
  const second = ctx.showTamil && rel.ta?.latin ? [rel.en, rel.detail].filter(Boolean).join(' · ') : rel.detail;
  const pathText = rel.path?.length > 1 ? rel.path.map((x) => shortName(P(x))).join(' → ') : isSelf ? 'Every line is drawn from you.' : '';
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
      ${sub ? `<p class="sub">${esc(sub)}</p>` : ''}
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
      <div class="term-line"><span class="term">${esc(main)}</span>${ctx.showTamil && rel.ta?.script ? `<span class="ta" lang="ta">${esc(rel.ta.script)}</span>` : ''}</div>
      ${second ? `<div class="rel-en">${esc(second)}</div>` : ''}
      ${pathText ? `<div class="path">${esc(pathText)}</div>` : ''}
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
  </section>

  <details open>
    <summary>Details</summary>
    <div class="grid2">
      ${field(id, 'given', 'Given name')}
      ${field(id, 'middle', 'Middle name', { placeholder: 'Optional' })}
      ${field(id, 'family', 'Family name')}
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

  <details${p.birthName || p.nickname || p.nativeName || p.placesLived ? ' open' : ''}>
    <summary>Other names &amp; places</summary>
    <div class="grid2">
      ${field(id, 'nickname', 'Nickname')}
      ${field(id, 'birthName', 'Birth / maiden name')}
      ${field(id, 'nativeName', 'Name in Tamil / native script', { wide: true })}
      ${field(id, 'placesLived', 'Places lived before', { wide: true, placeholder: 'Madurai, Chennai…' })}
    </div>
  </details>

  <details${p.nakshatra || p.rasi || p.birthTime ? ' open' : ''} class="astro">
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
    <summary>Notes <small>${LOCK} private · never shared</small></summary>
    ${field(id, 'notes', '<span class="sr-only">Notes</span>', { type: 'textarea', placeholder: 'A memory, a recipe, something they always say…' })}
  </details>

  ${
    isSelf
      ? ''
      : `<details>
    <summary>What you call them</summary>
    <p class="hint">Tamil terms differ between families. Write yours here and it will be used instead.</p>
    <div class="grid2">
      ${field(id, 'callLatin', 'In English letters', { placeholder: rel.ta?.latin || 'e.g. Periyamma' })}
      ${field(id, 'callTamil', 'In Tamil script', { placeholder: rel.ta?.script || 'e.g. பெரியம்மா' })}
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
      ${sibs.length ? sibs.map(([sid, kind]) => personRow(sid, kind === 'half' ? '<span class="tag">half</span>' : '')).join('') : `<p class="muted">None yet · <button class="text-btn inline" data-add="sibling">Add a sibling</button></p>`}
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

function bind(el, id, ctx) {
  el.querySelectorAll('[data-field]').forEach((inp) => {
    const key = inp.dataset.field;
    const evt = inp.type === 'checkbox' || inp.tagName === 'SELECT' ? 'change' : 'input';
    inp.addEventListener(evt, () => {
      const val = inp.type === 'checkbox' ? inp.checked : inp.value;
      mutate((s) => {
        s.people[id][key] = val;
        if (key === 'nakshatra' || key === 'rasi') delete s.people[id].astroUnsure; // chosen by hand now
      }, { key: `${id}.${key}` });
      // structural fields need the panel redrawn; text fields only the tree
      ctx.onChange(['living', 'gender', 'relStatus', 'nakshatra', 'rasi', 'tamilMonth', 'birthTime'].includes(key));
      if (['given', 'middle', 'family', 'nickname'].includes(key)) {
        const h = el.querySelector('.p-title h2');
        if (h) h.textContent = fullName(P(id));
      }
      if (key === 'livesIn' || key === 'birthPlace') refreshSub(el, id);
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
    if (!f) return;
    const url = await shrinkImage(f, 480);
    mutate((st) => {
      st.photos[id] = url;
      st.people[id].hasPhoto = true;
    });
    ctx.onChange(true);
  });

  el.querySelector('[data-act="astro-auto"]')?.addEventListener('click', () => {
    const p = P(id);
    const r = fromBirth(p.born, p.birthTime);
    if (!r) return;
    mutate((s) => {
      s.people[id].nakshatra = String(r.nakshatra);
      s.people[id].rasi = String(r.rasi);
      s.people[id].astroUnsure = !r.sure;
    });
    ctx.onChange(true);
  });
  el.querySelector('[data-act="whoami"]')?.addEventListener('click', () => ctx.onWhoAmI());
  el.querySelector('[data-act="setself"]')?.addEventListener('click', () => {
    setSelf(id);
    ctx.onChange(true);
  });
  el.querySelector('[data-act="delete"]')?.addEventListener('click', async () => {
    const name = shortName(P(id));
    const others = unionsOf(id).length + parentLinks(id).length;
    if (!(await ctx.confirm(`Remove ${name} from the tree?${others ? ' Their family links will be removed too.' : ''} You can undo this with Ctrl+Z.`, `Remove ${name}`))) return;
    mutate(() => removePerson(id));
    ctx.onRemoved(id);
  });
}

/** Resizes a picked image to a square-ish JPEG so family files stay small. */
function shrinkImage(file, max) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * k);
      c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(img.src);
      resolve(c.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = reject;
    img.src = URL.createObjectURL(file);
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
  if (p.rasi !== '' && RASIS[+p.rasi]) out.push(`${RASIS[+p.rasi][2]} ${RASIS[+p.rasi][0]} rasi`);
  if (p.nakshatra !== '' && NAKSHATRAS[+p.nakshatra]) out.push(`${NAKSHATRAS[+p.nakshatra][0]} star`);
  return out.length ? `<p class="chips">${out.map((c) => `<span class="status-chip">${esc(c)}</span>`).join('')}</p>` : '';
}

function astroSection(p, showTamil) {
  const ta = (t) => (showTamil ? ` · ${t}` : '');
  const w = westernSign(p.born);
  const autoMonth = birthTamilMonth(p.born);
  const canWork = fromBirth(p.born, p.birthTime);
  const next = starBirthday(p);
  return `
    <p class="hint">For star birthdays and horoscopes. Everything here is optional.</p>
    <div class="grid2">
      <div class="fld"><span class="lbl">Western sign</span><span class="readout">${w ? esc(`${w.symbol} ${w.name}`) : '<span class="muted">Add a birthday</span>'}</span></div>
      <div class="fld"><label for="f-birthTime">Time of birth</label><input id="f-birthTime" type="time" data-field="birthTime" value="${esc(p.birthTime || '')}"></div>
      <div class="fld"><label for="f-nakshatra">Star (nakshatram)</label>
        <select id="f-nakshatra" data-field="nakshatra"><option value="">—</option>${NAKSHATRAS.map(([l, t], i) => `<option value="${i}"${String(p.nakshatra) === String(i) ? ' selected' : ''}>${l}${ta(t)}</option>`).join('')}</select></div>
      <div class="fld"><label for="f-rasi">Moon sign (rasi)</label>
        <select id="f-rasi" data-field="rasi"><option value="">—</option>${RASIS.map(([l, t, s], i) => `<option value="${i}"${String(p.rasi) === String(i) ? ' selected' : ''}>${s} ${l}${ta(t)}</option>`).join('')}</select></div>
      <div class="fld wide"><label for="f-tamilMonth">Tamil birth month</label>
        <select id="f-tamilMonth" data-field="tamilMonth"><option value="">${autoMonth != null ? `Auto · ${TAMIL_MONTHS[autoMonth][0]}` : 'Not set'}</option>${TAMIL_MONTHS.map(([l, t], i) => `<option value="${i}"${String(p.tamilMonth) === String(i) ? ' selected' : ''}>${l}${ta(t)}</option>`).join('')}</select></div>
    </div>
    ${canWork ? `<button class="text-btn" data-act="astro-auto">Work out star and rasi from the birthday${p.birthTime ? ' and time' : ''}</button>` : ''}
    ${p.astroUnsure ? '<p class="hint warn">The star changed close to this birth time, so check it against a horoscope.</p>' : ''}
    ${next ? `<p class="star-next"><b>Next star birthday</b> ${esc(when(next.date))}${next.days === 0 ? ' · today' : ` · in ${next.days} days`}</p>` : ''}
    ${canWork ? '<p class="fine">Worked out for Indian time (IST). Star birthdays use sunrise where you are. Check a panchangam for important dates.</p>' : ''}`;
}

/** Details added by a newer Vamsam: shown read-only and kept as they are. */
function newerFields(p) {
  const keys = Object.keys(p).filter((k) => !k.startsWith('_') && k !== 'id' && !knownField(k) && p[k] !== '' && p[k] != null);
  if (!keys.length) return '';
  return `<div class="newer-fields"><p class="fine">From a newer version of Vamsam. Kept as they are; update to edit them.</p>
    <dl>${keys.map((k) => `<dt>${esc(labelOf(k))}</dt><dd>${esc(showValue(k, p[k]))}</dd>`).join('')}</dl></div>`;
}
