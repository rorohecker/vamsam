// Works out what to call someone, relative to you, in English and Tamil.
// Tamil terms vary by region and family; anyone can override them per person
// ("What you call them"), and the override always wins.

import { S, P, parentsOf, parentLinks, childrenOf, partnersOf, unionsOf, siblingsOf, coChildren, birthYear, ageCompare, pathBetween, shortName } from './model.js';

const g = (id) => P(id)?.gender || '';
const pick = (id, m, f, o) => (g(id) === 'male' ? m : g(id) === 'female' ? f : o);

/** -1 if a is older than b, 1 if younger, 0 if unknown/same year. */
function age(a, b) {
  return Math.sign(ageCompare(a, b));
}

/** Map of ancestor -> { d, prev } walking up blood/adoptive links. */
function upMap(id) {
  const m = new Map([[id, { d: 0, prev: null, adopted: false }]]);
  const q = [id];
  while (q.length) {
    const c = q.shift();
    const cur = m.get(c);
    for (const { link, union } of parentLinks(c)) {
      if (link.type === 'step') continue;
      const adopted = cur.adopted || link.type === 'adopted';
      // the couple itself counts as a shared ancestor, so brothers and sisters linked
      // without their parents in the tree are still family by blood
      const u = 'u:' + union.id;
      if (!m.has(u)) m.set(u, { d: cur.d + 1, prev: c, adopted });
      for (const p of union.partners) {
        if (!S.people[p] || m.has(p)) continue;
        m.set(p, { d: cur.d + 1, prev: c, adopted });
        q.push(p);
      }
    }
  }
  return m;
}
/** Chain from the ancestor down to the start person. */
function chainDown(m, top) {
  const out = [];
  for (let c = top; c; c = m.get(c).prev) out.push(c);
  return out;
}

function blood(a, b) {
  const ma = upMap(a);
  const mb = upMap(b);
  let best = null;
  for (const [id, x] of ma) {
    const y = mb.get(id);
    if (!y) continue;
    const t = x.d + y.d;
    if (!best || t < best.t) best = { id, t, up: x.d, down: y.d };
  }
  if (!best) return null;
  return {
    up: best.up,
    down: best.down,
    selfLine: chainDown(ma, best.id), // [lca, ..., self]
    tLine: chainDown(mb, best.id), // [lca, ..., target]
    adopted: ma.get(best.id).adopted || mb.get(best.id).adopted,
  };
}

const ORD = ['', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth'];
const REM = ['', 'once removed', 'twice removed', 'three times removed', 'four times removed'];
const greats = (n) => 'great-'.repeat(Math.max(0, n));
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

function englishBlood(r, t, self) {
  const { up: a, down: b } = r;
  if (b === 0) {
    const base = pick(t, 'father', 'mother', 'parent');
    if (a === 1) return base;
    return greats(a - 2) + 'grand' + base;
  }
  if (a === 0) {
    const base = pick(t, 'son', 'daughter', 'child');
    if (b === 1) return base;
    return greats(b - 2) + 'grand' + (b >= 2 ? base.replace(/^child$/, 'child') : base);
  }
  if (a === 1 && b === 1) {
    const half = siblingsOf(self).get(t) === 'half' ? 'half-' : '';
    return half + pick(t, 'brother', 'sister', 'sibling');
  }
  if (b === 1) return greats(a - 2) + pick(t, 'uncle', 'aunt', "parent's sibling");
  if (a === 1) return greats(b - 2) + pick(t, 'nephew', 'niece', "sibling's child");
  const k = Math.min(a, b) - 1;
  const rem = Math.abs(a - b);
  return `${ORD[k] || k + 'th'} cousin${rem ? ' ' + (REM[rem] || rem + ' times removed') : ''}`;
}

/** "Father's sister's daughter" style description. */
function describe(r, t) {
  const word = (id, kind) =>
    kind === 'up'
      ? pick(id, 'father', 'mother', 'parent')
      : kind === 'sib'
        ? pick(id, 'brother', 'sister', 'sibling')
        : pick(id, 'son', 'daughter', 'child');
  const parts = [];
  const { selfLine, tLine, up: a, down: b } = r;
  if (b === 0) {
    for (let i = selfLine.length - 2; i >= 0; i--) parts.push(word(selfLine[i], 'up'));
  } else if (a === 0) {
    for (let i = 1; i < tLine.length; i++) parts.push(word(tLine[i], 'down'));
  } else {
    for (let i = selfLine.length - 2; i >= 1; i--) parts.push(word(selfLine[i], 'up'));
    parts.push(word(tLine[1], 'sib'));
    for (let i = 2; i < tLine.length; i++) parts.push(word(tLine[i], 'down'));
  }
  return cap(parts.join('’s '));
}

const T = (latin, script) => ({ latin, script });

function sibTa(t, self) {
  const o = age(t, self);
  if (o < 0) return pick(t, T('Anna', 'அண்ணா'), T('Akka', 'அக்கா'), null);
  if (o > 0) return pick(t, T('Thambi', 'தம்பி'), T('Thangai', 'தங்கை'), null);
  return pick(t, T('Sagodharan', 'சகோதரன்'), T('Sagodhari', 'சகோதரி'), null);
}

function tamilBlood(r, t, self) {
  const { up: a, down: b, selfLine, tLine } = r;
  if (b === 0) {
    if (a === 1) return pick(t, T('Appa', 'அப்பா'), T('Amma', 'அம்மா'), null);
    if (a === 2) return pick(t, T('Thatha', 'தாத்தா'), T('Paati', 'பாட்டி'), null);
    if (a === 3) return pick(t, T('Kollu thatha', 'கொள்ளுத் தாத்தா'), T('Kollu paati', 'கொள்ளுப் பாட்டி'), null);
    return null;
  }
  if (a === 0) {
    if (b === 1) return pick(t, T('Magan', 'மகன்'), T('Magal', 'மகள்'), null);
    if (b === 2) return pick(t, T('Peran', 'பேரன்'), T('Peththi', 'பேத்தி'), null);
    if (b === 3) return pick(t, T('Kollu peran', 'கொள்ளுப் பேரன்'), T('Kollu peththi', 'கொள்ளுப் பேத்தி'), null);
    return null;
  }
  if (a === 1 && b === 1) return sibTa(t, self);
  if (a === 2 && b === 1) {
    const parent = selfLine[1];
    const o = age(t, parent);
    if (g(parent) === 'male') {
      if (g(t) === 'female') return T('Athai', 'அத்தை');
      if (g(t) === 'male')
        return o < 0 ? T('Periyappa', 'பெரியப்பா') : o > 0 ? T('Chithappa', 'சித்தப்பா') : T('Periyappa / Chithappa', 'பெரியப்பா / சித்தப்பா');
    }
    if (g(parent) === 'female') {
      if (g(t) === 'male') return T('Mama', 'மாமா');
      if (g(t) === 'female')
        return o < 0 ? T('Periyamma', 'பெரியம்மா') : o > 0 ? T('Chithi', 'சித்தி') : T('Periyamma / Chithi', 'பெரியம்மா / சித்தி');
    }
    return null;
  }
  if (a === 2 && b === 2) {
    const parent = selfLine[1];
    const auntUncle = tLine[1];
    if (!g(parent) || !g(auntUncle)) return null;
    if (g(parent) === g(auntUncle)) return sibTa(t, self); // parallel cousins are called like siblings
    const via = g(auntUncle) === 'female' ? ['Athai', 'அத்தை'] : ['Mama', 'மாமா'];
    return pick(t, T(`${via[0]} magan`, `${via[1]} மகன்`), T(`${via[0]} magal`, `${via[1]} மகள்`), null);
  }
  if (a === 1 && b === 2) {
    const sib = tLine[1];
    if (!g(sib) || !g(self)) return null;
    if (g(sib) === g(self)) return pick(t, T('Magan', 'மகன்'), T('Magal', 'மகள்'), null);
    return pick(t, T('Marumagan', 'மருமகன்'), T('Marumagal', 'மருமகள்'), null);
  }
  return null;
}

function spouseTerm(t, union) {
  const s = union.status || 'married';
  const en =
    s === 'divorced'
      ? 'former ' + pick(t, 'husband', 'wife', 'partner')
      : s === 'partnered'
        ? 'partner'
        : s === 'engaged'
          ? pick(t, 'fiancé', 'fiancée', 'fiancé(e)')
          : pick(t, 'husband', 'wife', 'spouse');
  const ta = s === 'divorced' || s === 'partnered' || s === 'engaged' ? null : pick(t, T('Kanavar', 'கணவர்'), T('Manaivi', 'மனைவி'), null);
  const detail = s === 'separated' ? 'Separated' : s === 'widowed' ? 'Widowed' : s === 'divorced' ? 'Divorced' : '';
  return { en: cap(en), ta, detail };
}

/** Partner of a blood relative R. rr = blood(self, R). */
function inLaw(self, t, R, rr) {
  const { up: a, down: b, selfLine } = rr;
  const Rshort = shortName(P(R));
  if (a === 0 && b === 1)
    return { en: pick(t, 'Son-in-law', 'Daughter-in-law', 'Child-in-law'), ta: pick(t, T('Marumagan', 'மருமகன்'), T('Marumagal', 'மருமகள்'), null) };
  if (a === 1 && b === 1) {
    let ta = null;
    if (g(R) === 'male' && g(t) === 'female' && age(R, self) < 0) ta = T('Anni', 'அண்ணி');
    if (g(R) === 'female' && g(t) === 'male' && g(self) === 'male') ta = T('Machan', 'மச்சான்');
    return { en: pick(t, 'Brother-in-law', 'Sister-in-law', 'Sibling-in-law'), ta, detail: `${Rshort}’s ${pick(t, 'husband', 'wife', 'partner')}` };
  }
  if (a === 2 && b === 1) {
    const parent = selfLine[1];
    let ta = null;
    const o = age(R, parent);
    if (g(parent) === 'male' && g(R) === 'male' && g(t) === 'female')
      ta = o < 0 ? T('Periyamma', 'பெரியம்மா') : o > 0 ? T('Chithi', 'சித்தி') : T('Periyamma / Chithi', 'பெரியம்மா / சித்தி');
    if (g(parent) === 'male' && g(R) === 'female' && g(t) === 'male') ta = T('Mama', 'மாமா');
    if (g(parent) === 'female' && g(R) === 'female' && g(t) === 'male')
      ta = o < 0 ? T('Periyappa', 'பெரியப்பா') : o > 0 ? T('Chithappa', 'சித்தப்பா') : T('Periyappa / Chithappa', 'பெரியப்பா / சித்தப்பா');
    if (g(parent) === 'female' && g(R) === 'male' && g(t) === 'female') ta = T('Mami', 'மாமி');
    return { en: pick(t, 'Uncle', 'Aunt', 'Aunt/uncle') + ' by marriage', ta, detail: `${describe(rr, R)}’s ${pick(t, 'husband', 'wife', 'partner')}` };
  }
  const rel = englishBlood(rr, R, self);
  return { en: `${cap(rel)}’s ${pick(t, 'husband', 'wife', 'partner')}`, ta: null, detail: `${Rshort}’s ${pick(t, 'husband', 'wife', 'partner')}` };
}

/** Blood relative of your partner Sp. */
function partnersKin(self, t, Sp, rr) {
  const { up: a, down: b } = rr;
  if (a === 1 && b === 0)
    return { en: pick(t, 'Father-in-law', 'Mother-in-law', 'Parent-in-law'), ta: pick(t, T('Maamanaar', 'மாமனார்'), T('Maamiyaar', 'மாமியார்'), null) };
  if (a === 1 && b === 1) {
    let ta = null;
    if (g(self) === 'male' && g(t) === 'male') ta = T('Machan', 'மச்சான்');
    return { en: pick(t, 'Brother-in-law', 'Sister-in-law', 'Sibling-in-law'), ta, detail: `${shortName(P(Sp))}’s ${pick(t, 'brother', 'sister', 'sibling')}` };
  }
  if (a === 0 && b === 1)
    return { en: pick(t, 'Stepson', 'Stepdaughter', 'Stepchild'), ta: null, detail: `${shortName(P(Sp))}’s ${pick(t, 'son', 'daughter', 'child')}` };
  return { en: `${shortName(P(Sp))}’s ${englishBlood(rr, t, Sp)}`, ta: null };
}

/** "Father's sister's husband": the chain from self to t, read off the shortest path. */
function chainWords(path) {
  const steps = [];
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1];
    const b = path[i];
    const kind = parentsOf(a).some((x) => x.id === b)
      ? 'up'
      : childrenOf(a).some((x) => x.id === b)
        ? 'down'
        : partnersOf(a).some((x) => x.id === b)
          ? 'partner'
          : 'sib';
    steps.push([kind, b]);
  }
  const words = [];
  for (let i = 0; i < steps.length; i++) {
    const [k, id] = steps[i];
    if (k === 'up' && steps[i + 1]?.[0] === 'down') {
      words.push(pick(steps[i + 1][1], 'brother', 'sister', 'sibling'));
      i++;
    } else
      words.push(
        k === 'up' ? pick(id, 'father', 'mother', 'parent') : k === 'down' ? pick(id, 'son', 'daughter', 'child') : k === 'partner' ? pick(id, 'husband', 'wife', 'partner') : pick(id, 'brother', 'sister', 'sibling'),
      );
  }
  return cap(words.join('’s '));
}

/**
 * What `t` is to `self`.
 * Returns { en, ta: {latin, script} | null, detail, path: [ids] }.
 */
/** How `t` is related to `self`. `own`: `self` is you, so your own words for people apply. */
export function relate(self, t, own = true) {
  const p = P(t);
  if (!self || !p || !P(self)) return null;
  const path = pathBetween(self, t);
  let out;
  if (self === t) out = { en: 'You', ta: T('Naan', 'நான்'), detail: 'This is you' };
  else {
    // a husband or wife who is also a cousin is your husband or wife first
    const wed = unionsOf(self).find((u) => u.partners.includes(t) && u.status !== 'divorced');
    if (wed) out = spouseTerm(t, wed);
    const r = out ? null : blood(self, t);
    if (r) {
      out = { en: cap(englishBlood(r, t, self)), ta: tamilBlood(r, t, self), detail: r.up + r.down > 1 && !(r.up === 1 && r.down === 1) ? describe(r, t) : '' };
      if (r.adopted) out.detail = (out.detail ? out.detail + ' · ' : '') + 'by adoption';
    }
    if (!out) {
      const u = unionsOf(self).find((u) => u.partners.includes(t));
      if (u) out = spouseTerm(t, u);
    }
    if (!out) {
      for (const par of parentsOf(self)) {
        if (par.type === 'step') continue;
        if (partnersOf(par.id).some((x) => x.id === t)) {
          out = { en: pick(t, 'Stepfather', 'Stepmother', 'Step-parent'), ta: pick(t, T('Chithappa', 'சித்தப்பா'), T('Chithi', 'சித்தி'), null), detail: `${shortName(P(par.id))}’s ${pick(t, 'husband', 'wife', 'partner')}` };
          break;
        }
      }
    }
    if (!out) {
      // a parent's partner's child (not your parent's child): stepbrother / stepsister
      for (const par of parentsOf(self)) {
        if (par.type === 'step') continue;
        if (partnersOf(par.id).some((x) => parentsOf(t).some((y) => y.id === x.id && y.type !== 'step'))) {
          out = { en: pick(t, 'Stepbrother', 'Stepsister', 'Stepsibling'), ta: null, detail: chainWords(path) };
          break;
        }
      }
    }
    if (!out) {
      for (const sp of partnersOf(t)) {
        const rr = blood(self, sp.id);
        if (rr && sp.id !== self) {
          out = inLaw(self, t, sp.id, rr);
          if (sp.union.status === 'divorced') {
            out.en = 'Former ' + out.en.charAt(0).toLowerCase() + out.en.slice(1);
            out.detail = [out.detail, 'divorced'].filter(Boolean).join(' · ');
          }
          break;
        }
      }
    }
    if (!out) {
      for (const sp of partnersOf(self)) {
        const rr = blood(sp.id, t);
        if (rr) {
          out = partnersKin(self, t, sp.id, rr);
          break;
        }
      }
    }
    if (!out) {
      // linked as a stepchild or step-parent, without a marriage in the tree that explains it
      if (parentsOf(self).some((x) => x.id === t && x.type === 'step')) out = { en: pick(t, 'Stepfather', 'Stepmother', 'Step-parent'), ta: null, detail: '' };
      else if (childrenOf(self).some((x) => x.id === t && x.type === 'step')) out = { en: pick(t, 'Stepson', 'Stepdaughter', 'Stepchild'), ta: null, detail: '' };
    }
    if (!out) out = { en: path.length ? 'Related by marriage' : 'Not connected yet', ta: null, detail: path.length > 1 ? chainWords(path) : '' };
  }
  if (own && (p.callLatin || p.callTamil)) out.ta = T(p.callLatin || out.ta?.latin || '', p.callTamil || '');
  out.path = path;
  return out;
}

/** Every line up from `id` through parents (not step-parents): [id, ..., ancestor], nearest first. */
function linesUp(id) {
  const out = [[id]];
  for (let i = 0; i < out.length && out.length < 3000; i++) {
    const c = out[i][out[i].length - 1];
    if (c.startsWith('u:')) continue;
    for (const { link, union } of parentLinks(c)) {
      if (link.type === 'step') continue;
      const ps = union.partners.filter((p) => S.people[p] && !out[i].includes(p));
      // brothers and sisters without parents in the tree meet at the empty couple
      for (const p of ps.length ? ps : ['u:' + union.id]) out.push([...out[i], p]);
    }
  }
  return out;
}

/**
 * The other ways `t` is related to `self`, beyond what relate() says: when cousins marry, or two
 * families are joined by more than one marriage. [{ en, ta, detail }], nearest first, at most 3.
 */
export function alsoRelated(self, t) {
  if (!P(self) || !P(t) || self === t) return [];
  const main = relate(self, t, false);
  const found = [];
  // by blood: each pair of lines that meets only at the top
  const mine = new Map();
  for (const l of linesUp(self)) {
    const top = l[l.length - 1];
    (mine.get(top) || mine.set(top, []).get(top)).push(l);
  }
  const theirs = linesUp(t);
  const seen = new Set();
  const byBlood = [];
  for (const b of theirs)
    for (const a of mine.get(b[b.length - 1]) || []) {
      if (a.slice(0, -1).some((x) => b.includes(x)) || b.slice(0, -1).some((x) => a.includes(x))) continue;
      // both grandparents of one couple are one way of being related, not two
      const key = a.length === 1 || b.length === 1 ? `${a}|${b}` : `${a.slice(0, -1)}|${b.slice(0, -1)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      byBlood.push({ up: a.length - 1, down: b.length - 1, selfLine: [...a].reverse(), tLine: [...b].reverse() });
    }
  byBlood.sort((x, y) => x.up + x.down - y.up - y.down);
  for (const r of byBlood) found.push({ en: cap(englishBlood(r, t, self)), ta: tamilBlood(r, t, self), detail: r.up + r.down > 1 && !(r.up === 1 && r.down === 1) ? describe(r, t) : '' });
  // by marriage; a father's wife who is your mother, or a wife's son who is yours, is nothing new
  const above = (x, of) => (of === self ? mine.has(x) : theirs.some((l) => l[l.length - 1] === x));
  for (const sp of partnersOf(t)) {
    if (sp.id === self || sp.union.status === 'divorced' || (above(t, self) && above(sp.id, self))) continue;
    const rr = blood(self, sp.id);
    if (rr) found.push(inLaw(self, t, sp.id, rr));
  }
  for (const sp of partnersOf(self)) {
    if (sp.id === t || sp.union.status === 'divorced' || (above(self, t) && above(sp.id, t))) continue;
    const rr = blood(sp.id, t);
    if (rr) found.push(partnersKin(self, t, sp.id, rr));
  }
  const said = new Set([`${main.en}|${(main.detail || '').replace(/(^| · )by adoption$/, '')}`]);
  return found
    .filter((x) => {
      const s = `${x.en}|${x.detail || ''}`;
      return !said.has(s) && said.add(s);
    })
    .slice(0, 3);
}
