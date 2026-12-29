// Tests for relationships, merging, layout and saving. No packages needed:
//   node app/tests/run.mjs
// or, without Node, serve the `app` folder and open /tests/ in a browser.

const inNode = typeof window === 'undefined';
if (inNode) {
  globalThis.window = { addEventListener() {} };
  globalThis.document = {}; // tree.js looks for document.fonts when it loads
  const kept = new Map();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, String(v)) } });
}

const m = await import('../src/model.js');
const { relate, alsoRelated } = await import('../src/kinship.js');
const { planMerge, applyMerge, joinChoices } = await import('../src/merge.js');
const { computeLayout, lanes } = await import('../src/layout.js');
const { api, parseRows, filterRows } = await import('../src/store.js');
const { extent, fitPaper } = inNode ? {} : await import('../src/poster.js');
const { S, tree, removed, newPerson, newUnion, newLink } = m;

const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const show = (v) => JSON.stringify(v);
function eq(got, want, what = '') {
  if (show(got) !== show(want)) throw new Error(`${what ? `${what}: ` : ''}got ${show(got)}, expected ${show(want)}`);
}
const ok = (v, what) => eq(!!v, true, what);

function clear() {
  for (const t of ['people', 'unions', 'links', 'photos', 'media']) S[t] = {};
  for (const t of Object.keys(removed)) delete removed[t];
}
const copy = () => structuredClone({ people: S.people, unions: S.unions, links: S.links, photos: S.photos, media: S.media, meta: { format: { format: 2 }, removed: {} } });
const man = (given, born = '', x = {}) => newPerson({ given, family: 'Raman', gender: 'male', born, ...x });
const woman = (given, born = '', x = {}) => newPerson({ given, family: 'Raman', gender: 'female', born, ...x });
const couple = (a, b, kids = []) => {
  const u = newUnion([a, b]);
  kids.forEach((k) => newLink(k, u));
  return u;
};

/** Three generations on both sides, with cousins, aunts, uncles and their husbands and wives. */
function family() {
  clear();
  const f = {
    me: man('Me', '1990'), wife: woman('Wife', '1992'), sis: woman('Sis', '1994'), bro: man('Bro', '1987'),
    son: man('Son', '2015'), daughter: woman('Daughter', '2018'), sisSon: man('SisSon', '2016'),
    dad: man('Dad', '1960'), mum: woman('Mum', '1963'),
    dadOlder: man('DadOlder', '1955'), dadYounger: man('DadYounger', '1965'), dadSis: woman('DadSis', '1962'),
    mumOlder: woman('MumOlder', '1958'), mumYounger: woman('MumYounger', '1968'), mumBro: man('MumBro', '1961'),
    dadOlderWife: woman('DadOlderWife'), dadSisHusband: man('DadSisHusband'), mumBroWife: woman('MumBroWife'),
    cousin: man('Cousin', '1985'), dadSisSon: man('DadSisSon', '1988'), mumBroGirl: woman('MumBroGirl', '1995'),
    ddad: man('DadsDad', '1930'), dmum: woman('DadsMum', '1935'), mdad: man('MumsDad', '1932'), mmum: woman('MumsMum', '1938'),
  };
  couple(f.ddad, f.dmum, [f.dadOlder, f.dad, f.dadSis, f.dadYounger]);
  couple(f.mdad, f.mmum, [f.mumOlder, f.mumBro, f.mum, f.mumYounger]);
  couple(f.dad, f.mum, [f.bro, f.me, f.sis]);
  couple(f.me, f.wife, [f.son, f.daughter]);
  couple(f.dadOlder, f.dadOlderWife, [f.cousin]);
  couple(f.dadSis, f.dadSisHusband, [f.dadSisSon]);
  couple(f.mumBro, f.mumBroWife, [f.mumBroGirl]);
  newLink(f.sisSon, newUnion([f.sis]));
  return f;
}

/* ---------------- relationships ---------------- */

test('Tamil and English words for the close family', () => {
  const f = family();
  const want = {
    dad: ['Appa', 'father'], mum: ['Amma', 'mother'], bro: ['Anna', 'brother'], sis: ['Thangai', 'sister'],
    son: ['Magan', 'son'], daughter: ['Magal', 'daughter'],
    ddad: ['Thatha', 'grandfather'], mmum: ['Paati', 'grandmother'],
    dadOlder: ['Periyappa', 'uncle'], dadYounger: ['Chithappa', 'uncle'], dadSis: ['Athai', 'aunt'],
    mumOlder: ['Periyamma', 'aunt'], mumYounger: ['Chithi', 'aunt'], mumBro: ['Mama', 'uncle'],
    dadOlderWife: ['Periyamma', null], dadSisHusband: ['Mama', null], mumBroWife: ['Mami', null],
    cousin: [null, 'first cousin'],
  };
  const got = {};
  for (const [k, [ta, en]] of Object.entries(want)) {
    const r = relate(f.me, f[k]);
    got[k] = [ta && r.ta?.latin, en && (r.en || '').toLowerCase()];
  }
  eq(got, want);
});

test('Older and younger follow the hand-set order when birth years are missing', () => {
  clear();
  const [a, b, d, e] = [man('A'), man('B'), man('D'), woman('E')];
  couple(d, e, [a, b]);
  S.people[a].birthOrder = 2;
  S.people[b].birthOrder = 1;
  eq(relate(a, b).ta?.latin, 'Anna');
  eq(relate(b, a).ta?.latin, 'Thambi');
});

test('A wife who is also a cousin is wife first, cousin second', () => {
  const f = family();
  couple(f.bro, f.mumBroGirl);
  eq(relate(f.bro, f.mumBroGirl).en.toLowerCase(), 'wife');
  ok(alsoRelated(f.bro, f.mumBroGirl).some((r) => /cousin/i.test(r.en)), 'cousin is listed too');
});

/* ---------------- who gets a lotus ---------------- */

test('People who married in are told apart from the family itself', () => {
  const f = family();
  const wDad = man('WifesDad');
  const wSis = woman('WifesSis');
  couple(wDad, null, [f.wife, wSis]);
  const loose = man('NotLinkedYet');
  const sides = m.computeSides(f.me);
  const inLaw = (id) => m.marriedIn(id, sides, f.me);
  for (const k of ['wife', 'dadOlderWife', 'dadSisHusband', 'mumBroWife']) ok(inLaw(f[k]), k);
  ok(inLaw(wDad) && inLaw(wSis), 'the wife’s own family');
  for (const k of ['me', 'dad', 'mum', 'ddad', 'dmum', 'mdad', 'mmum', 'dadSis', 'cousin', 'son', 'sisSon']) ok(!inLaw(f[k]), k);
  ok(!inLaw(loose), 'someone not linked to anyone');
  // nobody chosen as "me": the one without parents, next to a husband or wife who has them
  const none = new Map();
  ok(m.marriedIn(f.dadOlderWife, none, null));
  ok(!m.marriedIn(f.dadOlder, none, null));
  ok(!m.marriedIn(f.ddad, none, null));
});

/* ---------------- merging ---------------- */

const stamp = (row, k, ms) => (row._ft = { ...(row._ft || {}), [k]: ms });

test('With many people of the same name, a change reaches only the one it was made to', () => {
  clear();
  const same = Array.from({ length: 8 }, () => man('Subbaraman', '1950'));
  const theirs = copy();
  theirs.people[same[3]].livesIn = 'Madurai';
  stamp(theirs.people[same[3]], 'livesIn', 2000);
  const plan = planMerge(theirs);
  eq(plan.items.map((i) => [i.kind, i.id]), [['change', same[3]]]);
  const before = structuredClone(S.people);
  applyMerge(plan);
  for (const id of same) eq(S.people[id].livesIn, id === same[3] ? 'Madurai' : undefined);
  for (const id of same) if (id !== same[3]) eq(S.people[id], before[id], 'left alone');
});

test('A renamed person is still the same person', () => {
  clear();
  const a = man('Subbaraman');
  const b = man('Subbaraman');
  const theirs = copy();
  theirs.people[a].given = 'Mani';
  stamp(theirs.people[a], 'given', 2000);
  applyMerge(planMerge(theirs));
  eq([S.people[a].given, S.people[b].given, Object.keys(S.people).length], ['Mani', 'Subbaraman', 2]);
});

test('Someone new with a name you already have is added, never joined by name', () => {
  clear();
  const mine = man('Subbaraman', '1950', { livesIn: 'Chennai' });
  const theirs = copy();
  theirs.people.x = { id: 'x', given: 'Subbaraman', family: 'Raman', gender: 'male', born: '1950', livesIn: 'Trichy' };
  const plan = planMerge(theirs);
  eq(plan.items.map((i) => [i.kind, i.id, i.same]), [['add', 'x', undefined]]);
  applyMerge(plan);
  eq([S.people[mine].livesIn, S.people.x.livesIn], ['Chennai', 'Trichy']);
});

test('A person is joined to one of yours only when the reviewer picks who', () => {
  clear();
  const one = man('Subbaraman', '1950');
  const two = man('Subbaraman', '1950');
  const theirs = { ...copy(), people: { x: { id: 'x', given: 'Subbaraman', gender: 'male' }, k: { id: 'k', given: 'Kid' } } };
  theirs.unions = { u: { id: 'u', partners: ['x'] } };
  theirs.links = { l: { id: 'l', child: 'k', union: 'u', type: 'birth' } };
  const plan = planMerge(theirs);
  eq(joinChoices(plan.theirs).map((c) => c.id).sort(), [one, two].sort());
  plan.items.find((i) => i.id === 'x').same = two;
  applyMerge(plan);
  eq(m.childrenOf(two).map((c) => c.id), ['k']);
  eq(m.childrenOf(one), []);
  eq(S.people.x, undefined);
});

test('The newer edit is suggested; private notes never show as cleared', () => {
  clear();
  const a = man('A', '', { livesIn: 'Chennai', phone: '1', notes: 'mine' });
  const theirs = copy();
  stamp(S.people[a], 'livesIn', 3000);
  stamp(S.people[a], 'phone', 1000);
  Object.assign(theirs.people[a], { livesIn: 'Trichy', phone: '2' });
  delete theirs.people[a].notes;
  stamp(theirs.people[a], 'livesIn', 2000);
  stamp(theirs.people[a], 'phone', 2000);
  const it = planMerge(theirs).items;
  eq(it.length, 1);
  eq(Object.fromEntries(it[0].fields.map((f) => [f.key, f.pick])), { livesIn: 'mine', phone: 'theirs' });
});

test('A one-side copy never removes people it didn’t have', () => {
  const f = family();
  const rows = copy();
  const side = m.familySide(f.me, 'mum').people;
  ok(!side.has(f.dadSis));
  const part = filterRows(rows, side);
  part.people[f.mum].livesIn = 'Salem';
  stamp(part.people[f.mum], 'livesIn', 2000);
  const n = Object.keys(S.people).length;
  const links = Object.keys(S.links).length;
  applyMerge(planMerge(part));
  eq([Object.keys(S.people).length, Object.keys(S.links).length, S.people[f.mum].livesIn], [n, links, 'Salem']);
});

test('Merging the same file twice changes nothing the second time', () => {
  const f = family();
  const theirs = copy();
  theirs.people.n = { id: 'n', given: 'New', gender: 'female' };
  theirs.unions.nu = { id: 'nu', partners: [f.bro, 'n'], status: 'married' };
  applyMerge(planMerge(theirs));
  eq(m.partnersOf(f.bro).map((p) => p.id), ['n']);
  eq(planMerge(theirs).items, []);
});

test('A removal in their copy is offered for that person only', () => {
  clear();
  const a = man('Subbaraman');
  const b = man('Subbaraman');
  const theirs = copy();
  delete theirs.people[a];
  theirs.meta.removed = { people: { [a]: 5000 } };
  const plan = planMerge(theirs);
  eq(plan.items.map((i) => [i.kind, i.id]), [['remove', a]]);
  applyMerge(plan);
  eq(Object.keys(S.people), [b]);
});

test('Only people whose own family line starts with them get a lotus for parents', () => {
  const f = family();
  const wants = (id) => m.wantsParents(id, m.computeSides(f.me), f.me);
  ok(wants(f.ddad) && wants(f.dmum), 'the oldest couple');
  ok(!wants(f.dad) && !wants(f.dadOlderWife) && !wants(f.wife), 'has parents, or married in');
  // a grandfather's parents are added: his wife is the one who married in now
  couple(man('GG'), woman('GGw'), [f.ddad]);
  ok(!wants(f.dmum) && !wants(f.ddad), 'a grandmother who married in');
  clear();
  const me = man('Me');
  couple(me, woman('W'));
  ok(m.wantsParents(me, m.computeSides(me), me), 'you, always');
});

test('Filters keep the line to you, without the others along it', () => {
  const f = family();
  const line = (shown, base) => m.lineTo(f.me, new Set(shown), base).sort();
  const viaDad = (x) => [f.me, f.dad, x].sort();
  // an uncle's descendants: up through one grandparent, no aunts, wives or brothers
  const up = line([f.dadOlder, f.dadOlderWife, f.cousin], f.dadOlder);
  eq(up.length, 4);
  ok([f.me, f.dad, f.dadOlder].every((x) => up.includes(x)) && (up.includes(f.ddad) || up.includes(f.dmum)));
  eq(line([f.ddad], f.ddad), viaDad(f.ddad), 'a grandfather alone');
  eq(line([f.me, f.dad, f.ddad], f.ddad), [], 'already joined');
  eq(line([f.ddad, f.me], f.ddad), viaDad(f.ddad), 'both shown, but nothing between them');
  eq(line([man('Stranger')], Object.keys(S.people).at(-1)), [], 'not related');
});

test('A filter knows whose parents and children it left out', () => {
  const f = family();
  const of = (id) => Object.values(S.unions).find((u) => u.partners.includes(id)).id;
  const cut = m.cutFamilies(new Set([f.me, f.dad, f.ddad]));
  const got = (id, dir) => (cut.get(of(id))?.[dir] || []).slice().sort();
  eq(got(f.dad, 'up'), [f.mum]);
  eq(got(f.dad, 'down'), [f.bro, f.sis].sort());
  eq(got(f.ddad, 'down'), [f.dadOlder, f.dadSis, f.dadYounger].sort());
  eq(got(f.me, 'down'), [f.son, f.daughter].sort());
  ok(!cut.has(of(f.mumBro)), 'nobody there is shown');
  eq(m.cutFamilies(new Set(Object.keys(S.people))).size, 0, 'everyone shown');
  const open = (shown, id, dir) => m.openedBy(new Set(shown), of(id), dir).sort();
  eq(open([f.me, f.dad], f.dad, 'down'), [f.bro, f.me, f.wife, f.sis].sort(), 'that generation, with wives and husbands');
  eq(open([f.ddad, f.dad], f.ddad, 'down'), [f.dadOlder, f.dadOlderWife, f.dad, f.mum, f.dadSis, f.dadSisHusband, f.dadYounger].sort());
  eq(open([f.me], f.dad, 'up'), [f.dad, f.mum].sort());
  eq(open([f.dad, f.bro, f.me, f.sis], f.dad, 'down'), [f.bro, f.me, f.wife, f.sis].sort(), 'their wives and husbands stay');
  eq(open([f.mumBro], f.dad, 'down'), [], 'nobody there is shown');
});

/* ---------------- layout ---------------- */

test('Nobody overlaps, and children are below their parents', () => {
  const f = family();
  // and a bigger tree: every cousin with four children, twice over
  let row = [f.cousin, f.dadSisSon, f.mumBroGirl, f.sisSon];
  for (let g = 0; g < 2; g++) {
    const next = [];
    for (const p of row) {
      const kids = Array.from({ length: 4 }, (_, i) => man(`K${g}${i}`));
      couple(p, woman('W'), kids);
      next.push(...kids);
    }
    row = next;
  }
  const t0 = Date.now();
  const pos = m.lookup(() => computeLayout(new Set(Object.keys(S.people)), f.me));
  eq(pos.size, Object.keys(S.people).length, 'everyone is drawn');
  const all = [...pos.values()];
  for (const p of all) ok(Number.isFinite(p.x) && Number.isFinite(p.y));
  for (let i = 0; i < all.length; i++)
    for (let j = i + 1; j < all.length; j++) if (Math.abs(all[i].y - all[j].y) < 60 && Math.abs(all[i].x - all[j].x) < 66) throw new Error('two circles overlap');
  for (const l of Object.values(S.links)) for (const p of S.unions[l.union].partners) ok(pos.get(l.child).y > pos.get(p).y, 'child below parent');
  ok(Date.now() - t0 < 10000, 'in good time');
});

test('Families whose lines could cross are put in the order where they don’t', () => {
  clear();
  // three couples whose children marry one another in turn, added in an unhelpful order
  const kids = ['A', 'B', 'C'].map((n) => {
    const [x, y] = [man(`${n}1`), woman(`${n}2`)];
    couple(man(n), woman(n), [x, y]);
    return [x, y];
  });
  couple(kids[2][0], kids[0][1], [man('P')]);
  couple(kids[0][0], kids[1][1], [man('Q')]);
  const pos = m.lookup(() => computeLayout(new Set(Object.keys(S.people)), kids[0][0]));
  const lines = Object.values(S.links).map((l) => [S.unions[l.union].partners.reduce((n, p) => n + pos.get(p).x / 2, 0), pos.get(l.child).x, pos.get(l.child).y]);
  for (const a of lines) for (const b of lines) ok(a[2] !== b[2] || (a[0] - b[0]) * (a[1] - b[1]) > -1, 'no lines cross');
});

test('Branches that overlap in a row run on different levels', () => {
  const at = lanes([{ id: 'a', sx: 0, kids: [-100, 300] }, { id: 'b', sx: 200, kids: [100, 400] }, { id: 'c', sx: 900, kids: [800, 1000] }]);
  ok(at.get('a') !== at.get('b'));
  eq(at.get('c'), 0, 'one on its own stays nearest the children');
});

test('Two grandparents’ families that married into each other still draw', () => {
  clear();
  const [me, dad, mum, a, b, x, y] = [man('Me'), man('Dad'), woman('Mum'), man('A'), man('B'), woman('X'), woman('Y')];
  couple(dad, mum, [me]);
  newLink(dad, newUnion([a]));
  newLink(mum, newUnion([b]));
  couple(a, x);
  couple(b, y);
  for (const pair of [[x, b], [y, a]]) {
    const u = newUnion([]);
    pair.forEach((k) => newLink(k, u));
  }
  const pos = m.lookup(() => computeLayout(new Set(Object.keys(S.people)), me));
  eq(pos.size, 7);
});

test('A couple that can’t share a row doesn’t part the others', () => {
  clear();
  const [gp, uncle, sis, niece] = [man('G'), man('U'), woman('S'), woman('N')];
  couple(gp, woman('GW'), [uncle, sis]);
  couple(sis, man('SH'), [niece]);
  couple(uncle, niece);
  const [old, son, wife, girl] = [man('O'), man('Son'), woman('W'), woman('Girl')];
  couple(old, woman('OW'), [son]);
  couple(son, wife);
  newLink(girl, newUnion([wife]));
  couple(old, girl);
  const pos = m.lookup(() => computeLayout(new Set(Object.keys(S.people)), uncle));
  eq(pos.get(uncle).y, pos.get(niece).y);
});

test('Merged details keep the time they were edited; undo keeps the times of others', async () => {
  clear();
  await m.openTree(await api.createTree('Times'));
  let p;
  m.mutate(() => (p = man('A')));
  await m.flush();
  const theirs = copy();
  const at = Date.now() + 1;
  await new Promise((r) => setTimeout(r, 20));
  theirs.people[p].phone = 'new';
  theirs.people[p]._ft.phone = at;
  m.mutate(() => applyMerge(planMerge(theirs)));
  await m.flush();
  eq([S.people[p].phone, S.people[p]._ft.phone], ['new', at]);
  m.mutate((s) => (s.people[p].email = 'x'));
  m.mutate((s) => (s.people[p].livesIn = 'y'));
  await m.flush();
  m.undo();
  await m.flush();
  ok(S.people[p]._ft.email, 'the other detail keeps its time');
  m.closeTree();
});

test('Changes made while another tree opens never land in it', async () => {
  clear();
  const [one, two] = [await api.createTree('One'), await api.createTree('Two')];
  await m.openTree(one);
  let p;
  m.mutate(() => (p = man('Kept')));
  const real = api.openTree;
  api.openTree = async (id) => (await new Promise((r) => setTimeout(r, 30)), real(id));
  let refused = false;
  try {
    const opening = m.openTree(two);
    await new Promise((r) => setTimeout(r, 15));
    try {
      m.mutate((s) => (s.people[p].phone = '1'));
    } catch {
      refused = true;
    }
    await opening;
  } finally {
    api.openTree = real;
  }
  ok(refused);
  eq(Object.keys(S.people).length, 0, 'the new tree is untouched');
  m.closeTree();
});

test('A step link on its own is a stepchild and a step-parent', () => {
  clear();
  const [a, b] = [man('A'), man('B')];
  newLink(b, newUnion([a]), 'step');
  eq([relate(a, b).en, relate(b, a).en], ['Stepson', 'Stepfather']);
});

/* ---------------- saving ---------------- */

test('A failed save says so, and nothing may close the tree until it works', async () => {
  clear();
  const real = api.saveChanges;
  const id = await api.createTree('Test');
  await m.openTree(id);
  let full = true;
  api.saveChanges = async (c) => {
    if (full) throw new Error('disk full');
    return real(c);
  };
  const log = console.error;
  console.error = () => {};
  try {
    m.mutate(() => man('Kept'));
    eq(await m.flush(), false, 'while the disk is full');
    let stayed = false;
    await m.openTree(id).catch(() => (stayed = true));
    ok(stayed, 'the tree stays open');
    eq(Object.keys(S.people).length, 1);
    full = false;
    eq(await m.flush(), true, 'once there is room');
    eq(Object.keys((await api.loadAll()).people).length, 1);
  } finally {
    api.saveChanges = real;
    console.error = log;
    m.closeTree();
    await api.trashTree(id);
  }
});

test('Damaged entries are left out and counted', () => {
  const rows = parseRows({ people: [['a', '{"id":"a"}'], ['b', '{"id":"b","gi'], ['c', 'null']], photos: [['a', 'data:image/png;base64,x']] });
  eq([Object.keys(rows.people), rows.damaged, rows.photos.a], [['a'], 2, 'data:image/png;base64,x']);
  eq(Object.keys(rows).includes('damaged'), false);
});

if (!inNode)
  test('A poster turns to suit the tree, and bigger paper prints bigger names', () => {
    const wide = extent(new Map([['a', { x: 0, y: 0 }], ['b', { x: 3000, y: 300 }]]));
    ok(fitPaper(wide, 'A4').wide);
    ok(!fitPaper({ w: 300, h: 2000 }, 'A4').wide);
    ok(fitPaper(wide, 'A2').pt > fitPaper(wide, 'A4').pt * 1.8);
  });

const lines = [];
let failed = 0;
for (const [name, fn] of tests) {
  try {
    await fn();
    lines.push(`ok      ${name}`);
  } catch (e) {
    failed++;
    lines.push(`FAILED  ${name}\n        ${e?.stack || e}`);
  }
}
lines.push(`${tests.length - failed} passed, ${failed} failed`);
const text = lines.join('\n');
if (inNode) {
  console.log(text);
  process.exit(failed ? 1 : 0);
} else {
  document.querySelector('pre').textContent = text;
}
