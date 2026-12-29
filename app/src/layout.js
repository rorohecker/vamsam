// Places people in rows by generation: couples side by side, children under their parents.
// The order along each row weighs several things at once (see `pairCost`): lines that cross, brothers
// and sisters kept together, age, closeness to you, and short lines. Then every row is spaced exactly
// (see `place`): each person as near as can be to their parents and children without overlapping.

import { S, P, parentsOf, parentLinks, childrenOf, partnersOf, linksOfUnion, unionsOf, birthYear, computeSides, ancestorsOf, siblingsOf, oldestFirst, descendantsOf, coChildren as siblingsLinked } from './model.js';

export const NODE_GAP = 128; // between partners
export const BLOCK_GAP = 140; // between brothers and sisters (and their couples)
export const GEN_GAP = 210; // between generations, at least
export const COUSIN_GAP = 36; // extra space between cousins' families
export const FAMILY_GAP = 76; // extra space between families that aren't related
export const LANE = 17; // between the levels that branches over one row run on
const LANES_FREE = 3; // levels that fit in GEN_GAP; more push the generations apart
export const MAX_LANES = 10;

/**
 * Which level each family's branch over a row of children runs on, 0 nearest the children. Branches
 * that overlap never share one, and of two that do, the one that needs fewer jumps goes on top.
 * spans: [{ id, sx: where the parents' line comes down, kids: [x] }]. Returns Map id -> level.
 */
export function lanes(spans) {
  const list = spans.map((s) => ({ ...s, a: Math.min(s.sx, ...s.kids), b: Math.max(s.sx, ...s.kids) })).sort((p, q) => p.a - q.a || p.b - q.b);
  const level = new Map();
  const inside = (x, s) => x > s.a + 2 && x < s.b - 2;
  // lines crossed when p runs above q: p's children's lines through q's branch, q's parents' through p's
  const jumps = (p, q) => p.kids.filter((x) => inside(x, q)).length + (inside(q.sx, p) ? 1 : 0);
  const meet = (p, q) => p.a < q.b + 16 && q.a < p.b + 16;
  for (let i = 0; i < list.length; ) {
    // a stretch of branches that overlap one another
    let end = list[i].b;
    let j = i + 1;
    while (j < list.length && list[j].a < end + 16) end = Math.max(end, list[j++].b);
    const part = list.slice(i, j); // lowest first
    for (let pass = 0; pass < 6; pass++) {
      let better = false;
      for (let k = 0; k + 1 < part.length; k++) {
        const [p, q] = [part[k], part[k + 1]];
        if (meet(p, q) && jumps(p, q) < jumps(q, p)) (part[k] = q), (part[k + 1] = p), (better = true);
      }
      if (!better) break;
    }
    part.forEach((p, k) => {
      let n = 0;
      for (let m = 0; m < k; m++) if (meet(p, part[m])) n = Math.max(n, level.get(part[m].id) + 1);
      level.set(p.id, Math.min(n, MAX_LANES - 1));
    });
    i = j;
  }
  return level;
}

function arrange(comp, order) {
  if (comp.length === 1) return comp;
  if (comp.length === 2) {
    const [a, b] = comp;
    const ga = P(a)?.gender;
    const gb = P(b)?.gender;
    if (ga === 'male' && gb !== 'male') return [a, b];
    if (gb === 'male' && ga !== 'male') return [b, a];
    return order.get(a) <= order.get(b) ? [a, b] : [b, a];
  }
  // Someone with several partners sits in the middle: earlier/ended unions on the left.
  const inComp = new Set(comp);
  const degree = (id) => partnersOf(id).filter((x) => inComp.has(x.id)).length;
  // a chain (someone's wife who also married someone else, and so on): walked from one end to the other
  if (comp.length > 3 && comp.every((id) => degree(id) <= 2) && comp.some((id) => degree(id) === 1)) {
    const chain = [comp.filter((id) => degree(id) === 1).sort((a, b) => order.get(a) - order.get(b))[0]];
    for (let next = chain[0]; next; ) {
      next = partnersOf(next).map((x) => x.id).find((id) => inComp.has(id) && !chain.includes(id));
      if (next) chain.push(next);
    }
    if (chain.length === comp.length) return chain;
  }
  const center = [...comp].sort((a, b) => degree(b) - degree(a))[0];
  const others = partnersOf(center)
    .filter((x) => inComp.has(x.id))
    .sort((x, y) => (x.union.status === 'divorced' ? -1 : 0) - (y.union.status === 'divorced' ? -1 : 0))
    .map((x) => x.id);
  const rest = comp.filter((id) => id !== center && !others.includes(id));
  const left = others.slice(0, Math.ceil(others.length / 2));
  const right = others.slice(Math.ceil(others.length / 2));
  return [...rest, ...left, center, ...right];
}

/** visible: Set of ids. Returns Map id -> {x, y, gen}.
 *  Two arrangements are built, one ordered by closeness to the root (you) and one only by what makes
 *  the clearest drawing, and the better one overall wins. What counts most is that your aunts, uncles
 *  and cousins stand together beside your parents and you; then crossing lines, long lines and width. */
export function computeLayout(visible, rootId) {
  const a = build(visible, rootId, true);
  const sa = strangersBetween(a.pos, rootId);
  if (!a.cross && !sa) return a.pos;
  const b = build(visible, rootId, false);
  const cost = (r, strangers) => 5 * strangers + r.cross + r.length / 1500 + r.width / 3000;
  return cost(b, strangersBetween(b.pos, rootId)) < cost(a, sa) ? b.pos : a.pos;
}

/** How many other people stand between your parents and their brothers & sisters, and you and your cousins. */
function strangersBetween(pos, me) {
  if (!pos.has(me)) return 0;
  const shown = (xs) => [...new Set(xs)].filter((x) => pos.has(x));
  const parents = shown(parentsOf(me).filter((p) => p.type !== 'step').map((p) => p.id));
  const besides = (id) => [...siblingsOf(id).keys(), ...siblingsLinked(id)];
  const aunts = shown(parents.flatMap(besides));
  const cousins = shown(aunts.flatMap((a) => childrenOf(a).map((c) => c.id)));
  const close = new Set([me, ...besides(me), ...parents, ...aunts, ...cousins]);
  for (const id of [...close]) for (const p of partnersOf(id)) close.add(p.id);
  const others = new Map(); // row -> where everyone else stands
  for (const [id, q] of pos) if (!close.has(id)) (others.get(q.gen) || others.set(q.gen, []).get(q.gen)).push(q.x);
  let n = 0;
  const count = (from, ids) => {
    // each side of the row once: up to the farthest of them
    const a = pos.get(from);
    const xs = ids.map((id) => pos.get(id)).filter((q) => q.gen === a.gen).map((q) => q.x);
    const lo = Math.min(a.x, ...xs);
    const hi = Math.max(a.x, ...xs);
    for (const x of others.get(a.gen) || []) if (x > lo && x < hi) n++;
  };
  for (const p of parents) count(p, shown(besides(p)));
  count(me, cousins);
  return n;
}

/** Which branch each blood relative is on: 0 your own (you and your descendants), 1 your parents'
 *  (brothers, sisters, nephews), 2 your grandparents' (aunts, uncles, cousins), 3 great-uncles'… */
function branches(id) {
  const out = new Map();
  const take = (roots, n) => {
    for (const x of descendantsOf(roots)) if (!out.has(x)) out.set(x, n);
  };
  take([id], 0);
  const seen = new Set([id]);
  for (let level = [id], n = 1; level.length; n++) {
    const next = [];
    // brothers and sisters, also when linked without their parents in the tree
    const besides = level.flatMap((c) => [...siblingsOf(c).keys(), ...siblingsLinked(c)]);
    for (const c of level) for (const p of parentsOf(c)) if (p.type !== 'step' && !seen.has(p.id)) seen.add(p.id), next.push(p.id);
    take([...next, ...besides], n);
    level = next;
  }
  return out;
}

export function build(visible, rootId, byCloseness) {
  const pos = new Map();
  const list = [...visible];
  if (!list.length) return { pos, cross: 0, length: 0, width: 0 };

  // brothers and sisters whose parents aren't drawn: not in the tree, or hidden (a side filter, a
  // lotus bud). They belong in one row, side by side
  const coMemo = new Map();
  const coChildren = (id) => {
    if (!coMemo.has(id)) {
      const kids = parentLinks(id)
        .filter((x) => !x.union.partners.some((p) => visible.has(p)))
        .flatMap((x) => linksOfUnion(x.union.id).map((l) => l.child));
      coMemo.set(id, [...new Set(kids)].filter((c) => c !== id && P(c)));
    }
    return coMemo.get(id);
  };
  // half brothers and sisters through a hidden parent
  const halves = (id) =>
    parentLinks(id)
      .filter((x) => x.link.type !== 'step')
      .flatMap((x) => x.union.partners.filter((p) => !visible.has(p)))
      .flatMap((p) => unionsOf(p).flatMap((u) => linksOfUnion(u.id)))
      .filter((l) => l.type !== 'step' && l.child !== id)
      .map((l) => l.child);

  // 1. generations, by walking out from the root
  const gen = new Map();
  const order = new Map();
  let k = 0;
  const bfs = (s) => {
    gen.set(s, 0);
    order.set(s, k++);
    const q = [s];
    while (q.length) {
      const c = q.shift();
      const g0 = gen.get(c);
      const nb = [
        ...parentsOf(c).map((x) => [x.id, g0 - 1]),
        ...partnersOf(c).map((x) => [x.id, g0]),
        ...coChildren(c).map((x) => [x, g0]),
        ...halves(c).map((x) => [x, g0]),
        ...childrenOf(c).map((x) => [x.id, g0 + 1]),
      ];
      for (const [n, ng] of nb) {
        if (!visible.has(n) || gen.has(n)) continue;
        gen.set(n, ng);
        order.set(n, k++);
        q.push(n);
      }
    }
  };
  bfs(visible.has(rootId) ? rootId : list[0]);
  for (const id of list) if (!gen.has(id)) bfs(id);

  // Someone who belongs in two ways (an uncle who married his niece, families joined by several
  // marriages) can be reached at two different rows. Children always go below both parents, and a
  // couple shares the lower partner's row.
  const kidLinks = Object.values(S.links).flatMap((l) => (visible.has(l.child) ? (S.unions[l.union]?.partners || []).filter((p) => visible.has(p)).map((p) => [p, l.child]) : []));
  const couples = Object.values(S.unions).map((u) => u.partners.filter((p) => visible.has(p))).filter((ps) => ps.length === 2);
  const settle = (pairs) => {
    for (let pass = 0; pass <= list.length + 1; pass++) {
      let moved = false;
      const down = (id, g0) => gen.get(id) < g0 && (gen.set(id, g0), (moved = true));
      for (const [p, c] of kidLinks) down(c, gen.get(p) + 1);
      for (const [a, b] of pairs) down(a, gen.get(b)), down(b, gen.get(a));
      if (!moved) return true;
    }
    return false;
  };
  const found = new Map(gen);
  if (!settle(couples)) {
    // Some couples can't share a row whatever is done (a man married to someone below himself, by
    // way of others). Only those are let go; everyone else still stands beside their partner.
    const to = new Map(list.map((id) => [id, []])); // id -> [who, 1 if a generation down]
    for (const [p, c] of kidLinks) to.get(p).push([c, 1]);
    for (const [a, b] of couples) to.get(a).push([b, 0]), to.get(b).push([a, 0]);
    const below = (a, b) => {
      const seen = [new Set([a]), new Set()]; // reached on the same row, reached further down
      const q = [[a, 0]];
      while (q.length) {
        const [x, d] = q.pop();
        for (const [y, step] of to.get(x)) {
          const e = d || step;
          if (seen[e].has(y)) continue;
          if (e && y === b) return true;
          seen[e].add(y);
          q.push([y, e]);
        }
      }
      return false;
    };
    const fair = couples.filter(([a, b]) => !below(a, b) && !below(b, a));
    for (const [id, g0] of found) gen.set(id, g0);
    if (!settle(fair)) {
      for (const [id, g0] of found) gen.set(id, g0);
      settle([]);
    }
  }
  const g00 = gen.get(visible.has(rootId) ? rootId : list[0]);
  if (g00) for (const id of list) gen.set(id, gen.get(id) - g00); // you stay on row 0

  // 2. blocks: partners in the same generation stay together
  const blockOf = new Map();
  const rows = new Map();
  const sorted = [...list].sort((a, b) => order.get(a) - order.get(b));
  for (const id of sorted) {
    if (blockOf.has(id)) continue;
    const g0 = gen.get(id);
    const comp = [];
    const st = [id];
    blockOf.set(id, null);
    while (st.length) {
      const c = st.pop();
      comp.push(c);
      for (const p of partnersOf(c))
        if (visible.has(p.id) && gen.get(p.id) === g0 && !blockOf.has(p.id)) {
          blockOf.set(p.id, null);
          st.push(p.id);
        }
    }
    const b = { g: g0, members: arrange(comp, order), x: 0 };
    b.w = (b.members.length - 1) * NODE_GAP;
    for (const m of b.members) blockOf.set(m, b);
    if (!rows.has(g0)) rows.set(g0, []);
    rows.get(g0).push(b);
  }
  const gens = [...rows.keys()].sort((a, b) => a - b);

  const off = (id) => {
    const b = blockOf.get(id);
    return (b.members.indexOf(id) - (b.members.length - 1) / 2) * NODE_GAP;
  };
  const xOf = (id) => blockOf.get(id).x + off(id);
  // looked up once: these scan every link, and the ordering asks for them thousands of times
  const memo = (fn) => {
    const c = new Map();
    return (id) => {
      if (!c.has(id)) c.set(id, fn(id));
      return c.get(id);
    };
  };
  const visParents = memo((id) => parentsOf(id).filter((x) => visible.has(x.id)).map((x) => x.id));
  const visKids = memo((id) => childrenOf(id).filter((x) => visible.has(x.id)).map((x) => x.id));
  const avg = (a) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : null);
  // which family someone grew up in (their parents' couple), so different families can be set apart
  const famOf = memo((id) =>
    parentsOf(id)
      .filter((x) => visible.has(x.id) && x.type !== 'step')
      .map((x) => x.union)
      .sort()[0] ||
    parentLinks(id).find((x) => x.link.type !== 'step' && !x.union.partners.some((p) => visible.has(p)) && coChildren(id).some((c) => visible.has(c)))?.union.id ||
    null);
  // people whose parents are brothers and sisters: their families stand nearer than strangers'
  const grandOf = memo((id) => new Set(visParents(id).map(famOf).filter(Boolean)));
  const gapBetween = (a, b) => {
    const [p, q] = [a.members[a.members.length - 1], b.members[0]];
    const [fa, fb] = [famOf(p), famOf(q)];
    if (fa === fb) return BLOCK_GAP;
    if (!fa || !fb) return BLOCK_GAP + FAMILY_GAP / 2; // someone who married in, at the edge
    const kin = [...grandOf(p)].some((g) => grandOf(q).has(g));
    return BLOCK_GAP + (kin ? COUSIN_GAP : FAMILY_GAP);
  };

  const pack = (row) => {
    let cursor = 0;
    row.forEach((b, i) => {
      if (i) cursor += gapBetween(row[i - 1], b);
      b.x = cursor + b.w / 2;
      cursor = b.x + b.w / 2;
    });
    const shift = cursor / 2;
    for (const b of row) b.x -= shift;
  };
  const root = visible.has(rootId) ? rootId : null;
  const kin = root ? branches(root) : new Map(); // married-in people have none
  const kinOf = (id) => kin.get(id) ?? Infinity;
  // A couple belongs with the family of whoever is closer to you, or an aunt would be drawn over
  // among her husband's relatives. found: [[id, value]] -> the values that count.
  const closest = (found) => {
    const k = Math.min(...found.map(([id]) => kinOf(id)));
    return found.filter(([id]) => kinOf(id) === k).map(([, v]) => v);
  };
  // want: where this block's centre should be, given its parents (down) or children (up)
  const want = (b, down) => {
    const vals = [];
    for (const m of b.members) {
      const rel = down ? visParents(m) : visKids(m);
      let a = avg(rel.map(xOf));
      if (a == null && down) a = avg(coChildren(m).filter((c) => visible.has(c)).map(xOf)); // their parents aren't shown
      if (a != null) vals.push([m, a - off(m)]);
    }
    return avg(down ? closest(vals) : vals.map(([, v]) => v));
  };

  const sides = root ? computeSides(root) : new Map();
  const line = root ? new Set([root, ...ancestorsOf(root)]) : new Set();
  const lean0 = (id) => (sides.get(id) === 'p' ? 1 : sides.get(id) === 'm' ? -1 : 0); // which way is "the middle"
  // Husbands, wives and their families go with the relative they came in through, just outside
  // your own aunts, uncles and cousins. Your partner's family has no side of its own: it goes on
  // whichever side has fewer people, never in the middle between you and your aunts.
  const near = new Map(); // id -> { lean, tier }
  if (root) {
    const q = list.filter((id) => kin.has(id)).sort((a, b) => kin.get(a) - kin.get(b));
    let more = 0;
    for (const id of q) {
      near.set(id, { lean: lean0(id), tier: kin.get(id) });
      more += lean0(id);
    }
    while (q.length) {
      const c = q.shift();
      const { lean: l, tier } = near.get(c);
      const reach = (x, at) => {
        if (!visible.has(x.id) || near.has(x.id)) return;
        near.set(x.id, at);
        q.push(x.id);
      };
      const beside = { lean: l, tier: tier <= 2 ? Math.floor(tier) + 0.5 : tier };
      for (const x of [...partnersOf(c), ...childrenOf(c)]) reach(x, beside);
      for (const x of parentsOf(c)) reach(x, tier < 2 ? { lean: l || (more > 0 ? -1 : 1), tier: 2.75 } : beside);
    }
  }
  const lean = (id) => near.get(id)?.lean ?? 0;
  const tierOf = (b) => Math.min(...b.members.map((id) => near.get(id)?.tier ?? 99));
  for (const g0 of gens) {
    const row = rows.get(g0);
    if (byCloseness) row.sort((p, q) => avg(q.members.map(lean)) - avg(p.members.map(lean))); // dad's side (lean 1) first
    pack(row);
  }

  // 3. ordering, built outward from the root (you): your dad's side to the left, your mum's to the
  // right, and in every family the brother or sister on your own line sits nearest the middle, so
  // parents and siblings are closest, then aunts and uncles, then cousins, then everyone else.
  // the family someone grew up in: their parents' couple, also when the parents aren't in the tree
  const birthUnion = memo((id) => parentLinks(id).find((x) => x.link.type !== 'step')?.union || null);
  const hasVisCo = memo((id) => coChildren(id).some((x) => visible.has(x)));
  const kidsOfUnion = new Map();
  for (const id of list) {
    const u = birthUnion(id);
    if (!u) continue;
    if (!kidsOfUnion.has(u.id)) kidsOfUnion.set(u.id, []);
    kidsOfUnion.get(u.id).push(id);
  }
  const anchorOf = new Map(); // union id -> x, for brothers & sisters whose parents aren't shown
  const groupAnchor = (u) => {
    if (anchorOf.has(u.id)) return anchorOf.get(u.id);
    const kids = kidsOfUnion.get(u.id) || [];
    const lineKid = kids.find((id) => line.has(id));
    const wants = kids.map((id) => avg(visKids(id).map(xOf))).filter((v) => v != null);
    const a = lineKid ? xOf(lineKid) : wants.length ? avg(wants) : avg(kids.map(xOf));
    anchorOf.set(u.id, a);
    return a;
  };
  // where someone belongs among their brothers and sisters: -1 (left) … 1 (right)
  const placeInFamily = (id) => {
    if (line.has(id) && id !== root) return lean(id); // your own line: nearest the middle
    if (P(id)?.birthOrder) {
      // an order chosen by hand: spread the family evenly, eldest on the left
      const fam = oldestFirst([id, ...siblingsOf(id).keys()]);
      return fam.length > 1 ? -0.9 + (1.8 * fam.indexOf(id)) / (fam.length - 1) : 0;
    }
    const y = birthYear(P(id));
    return y ? Math.max(-0.9, Math.min(0.9, (y - 1950) / 120)) : 0; // otherwise eldest on the left
  };
  // Going down, blocks sort by their parents' place; brothers and sisters by placeInFamily.
  const downKey = (b, seen = new Set()) => {
    seen.add(b); // two families can each hang from the other
    // brothers & sisters of someone on your line, whose parents aren't shown: right beside them,
    // on the side away from their partner's family, so the line's two families don't mix
    for (const m of b.members) {
      if (line.has(m) || visParents(m).length) continue;
      const u = birthUnion(m);
      const kids = u && kidsOfUnion.get(u.id);
      const lk = kids?.find((id) => line.has(id));
      if (!lk || seen.has(blockOf.get(lk))) continue;
      const kb = blockOf.get(lk);
      const base = downKey(kb, seen);
      if (base == null) continue;
      const inLaws = avg(kb.members.filter((x) => x !== lk).flatMap((x) => visParents(x)).map(xOf));
      const dir = inLaws != null ? Math.sign(xOf(lk) - inLaws) || -1 : lean(lk) || -1;
      const order = oldestFirst(kids.filter((id) => id !== lk));
      // eldest farthest out on the left, nearest on the right, so ages still read left to right
      const k = dir < 0 ? order.length - order.indexOf(m) : order.indexOf(m) + 1;
      return base + dir * 0.001 * k;
    }
    const found = []; // [id, where their family stands]
    // a partner whose parents are shown decides where the couple goes; brothers & sisters
    // without parents shown only count when no one in the couple has parents here
    const withParents = b.members.some((m) => visParents(m).length);
    for (const m of b.members) {
      let a = avg(visParents(m).map(xOf));
      if (a == null && (!withParents || b.members.every((x) => x === m || kinOf(m) < kinOf(x)))) {
        const u = birthUnion(m);
        if (u && hasVisCo(m)) a = groupAnchor(u);
      }
      if (a != null) found.push([m, a]);
    }
    if (!found.length) return null;
    const lead = found.find(([m]) => line.has(m)) || found.reduce((p, q) => (kinOf(q[0]) < kinOf(p[0]) ? q : p));
    return avg(closest(found)) + placeInFamily(lead[0]) * 0.5;
  };
  // Going up, blocks sort by their children; a block with no children here keeps to its side.
  const upKey = (b) => {
    const w = want(b, false);
    if (w != null) return w;
    return null;
  };
  // a couple is on the side of whoever is closer to you
  const bucket = (b) => Math.sign(avg(b.members.filter((id) => near.get(id)?.tier === tierOf(b)).map(lean)) || 0);
  const sortRow = (row, down) => {
    anchorOf.clear();
    const keyed = row.map((b) => ({ b, k: (down ? downKey(b) : upKey(b)) ?? b.x }));
    // built around you: dad's side always left of your parents, mum's side right
    // and on each side the branches closest to you nearest the middle
    keyed.sort((p, q) => (byCloseness ? bucket(q.b) - bucket(p.b) || bucket(p.b) * (tierOf(q.b) - tierOf(p.b)) : 0) || p.k - q.k);
    row.splice(0, row.length, ...keyed.map((x) => x.b));
    pack(row);
  };
  // the top row has no parents drawn, but brothers and sisters there still sort by age
  for (let it = 0; it < 4; it++) {
    for (const g0 of gens) sortRow(rows.get(g0), true);
    for (const g0 of [...gens].reverse().slice(1)) sortRow(rows.get(g0), false);
  }
  for (const g0 of gens) sortRow(rows.get(g0), true);

  // 4. order, refined. Every family drawn: its parents and children here, and where its line starts
  const fams = [];
  for (const b of blockOf.values()) (b.up = []), (b.down = []);
  for (const u of Object.values(S.unions)) {
    const kids = [...new Set(linksOfUnion(u.id).map((l) => l.child))].filter((c) => visible.has(c));
    const ps = u.partners.filter((p) => visible.has(p));
    if (!kids.length || (!ps.length && kids.length < 2)) continue;
    const f = { id: u.id, ps, kids, own: kids.some((c) => line.has(c)), kg: Math.min(...kids.map((c) => gen.get(c))) };
    fams.push(f);
    for (const c of kids) blockOf.get(c).up.push({ f, m: c });
    for (const b of new Set(ps.map((p) => blockOf.get(p)))) b.down.push(f);
  }
  const startOf = (f) => avg((f.ps.length ? f.ps : f.kids).map(xOf));
  // How strongly each child and its parents pull on one another. The same both ways, or the tree
  // would creep sideways; your own line pulls hardest, so it runs straightest.
  for (const f of fams) f.pull = f.kids.map((c) => (line.has(c) ? 4 : 1) / Math.sqrt(f.kids.length));

  /** Where a block would like to stand, and how strongly: under its parents, over its children. */
  const wish = (b) => {
    let sum = 0;
    let w = 0;
    const add = (x, k) => {
      sum += x * k;
      w += k;
    };
    for (const { f, m } of b.up) {
      if (f.ps.length) add(startOf(f) - off(m), f.pull[f.kids.indexOf(m)]);
      else add(avg(f.kids.filter((c) => c !== m).map(xOf)) - off(m), 0.3);
    }
    for (const f of b.down) {
      const mine = f.ps.filter((p) => blockOf.get(p) === b);
      const at = avg(mine.map(off));
      const share = mine.length / f.ps.length;
      f.kids.forEach((c, i) => add(xOf(c) - at, f.pull[i] * share));
    }
    return w ? [sum / w, w] : [b.x, 0.01];
  };
  /** Spaces a row, in its order: as near to everyone's wishes as can be (least squares) with no
   *  overlaps. Blocks that would run into each other are pooled and share the difference. */
  const place = (row) => {
    let room = 0;
    const pools = []; // { x, w, n }: n blocks standing shoulder to shoulder
    const at = row.map((b, i) => {
      if (i) room += row[i - 1].w / 2 + gapBetween(row[i - 1], b) + b.w / 2;
      const [x, w] = wish(b);
      let p = { x: x - room, w, n: 1 };
      while (pools.length && pools[pools.length - 1].x > p.x) {
        const q = pools.pop();
        p = { x: (q.x * q.w + p.x * p.w) / (q.w + p.w), w: q.w + p.w, n: q.n + p.n };
      }
      pools.push(p);
      return room;
    });
    let i = 0;
    for (const p of pools) for (let k = 0; k < p.n; k++, i++) row[i].x = p.x + at[i];
  };
  const upward = [...gens].reverse();
  const settleX = (rounds) => {
    for (let it = 0; it < rounds; it++) for (const g0 of it % 2 ? upward : gens) place(rows.get(g0));
  };

  for (const b of blockOf.values()) (b.side = bucket(b)), (b.tier = tierOf(b));
  /** What it costs to stand `a` left of `b` against the family's shape around you: dad's side goes
   *  left and mum's right, closest family nearest the middle. It matters most for close family. */
  const outOfPlace = (a, b) => {
    const close = Math.min(a.tier, b.tier) <= 2;
    if (a.side !== b.side) return a.side < b.side ? (close ? 0.5 : 0.15) : 0;
    return a.side && a.side * (b.tier - a.tier) > 0 ? (close ? 0.5 : 0.08) : 0;
  };
  /** What it costs to have `a` left of `b`. dir: 1 weighs only lines up to parents, -1 only lines
   *  down to children, 0 both. */
  const pairCost = (a, b, dir) => {
    let n = outOfPlace(a, b);
    // lines up to parents that cross; brothers and sisters out of their order
    for (const p of a.up)
      for (const q of b.up)
        if (p.f === q.f) n += p.rank > q.rank + 1e-9 ? 0.4 : 0;
        else if (dir >= 0 && p.f.ps.length && q.f.ps.length && p.f.start > q.f.start + 0.5) n += 1;
    // lines down to children that cross
    if (dir <= 0) for (const f of a.down) for (const g of b.down) if (f !== g && f.kg === g.kg) for (const x of f.xs) for (const y of g.xs) if (x > y + 0.5) n += 1;
    // otherwise whoever's family is further left goes left, which keeps lines short
    if (a.want > b.want + 1) n += 0.02 + Math.min(0.1, (a.want - b.want) / 20000);
    return n;
  };
  const inFamily = (b, f) => b.up.some((q) => q.f === f);
  /** Neighbours `a`, `b`: does having them this way round put someone between brothers and sisters? */
  const splits = (a, b) => {
    let n = 0;
    const [lo, hi] = [Math.min(a.i, b.i), Math.max(a.i, b.i)];
    const beyond = (x, f, right) => f.blocks.some((k) => k !== x && k.g === x.g && (right ? k.i > hi : k.i < lo));
    for (const { f } of a.up) if (!inFamily(b, f) && beyond(a, f, true)) n += f.ps.length ? 0.6 : 1;
    for (const { f } of b.up) if (!inFamily(a, f) && beyond(b, f, false)) n += f.ps.length ? 0.6 : 1;
    return n;
  };
  for (const f of fams) f.blocks = [...new Set(f.kids.map((c) => blockOf.get(c)))];
  for (const b of blockOf.values()) for (const u of b.up) u.rank = placeInFamily(u.m);
  const look = (row) => {
    // where the lines go: these depend on the other rows only
    for (const b of row) {
      for (const { f } of b.up) f.start = startOf(f);
      for (const f of b.down) f.xs = f.kids.map(xOf);
      b.want = wish(b)[0];
    }
  };
  const refine = (g0, dir) => {
    const row = rows.get(g0);
    if (row.length < 2) return false;
    let changed = false;
    look(row);
    // whole families first: brothers and sisters standing together move as one to their best place
    const runs = [];
    for (const b of row) {
      const key = b.up[0]?.f || b;
      if (runs.length && runs[runs.length - 1].key === key) runs[runs.length - 1].bs.push(b);
      else runs.push({ key, bs: [b], n: runs.length });
    }
    const memo2 = new Float64Array(runs.length * runs.length).fill(NaN);
    /** How much better off things are with `q` left of `p` than the other way round. */
    const gain = (p, q) => {
      const at = p.n * runs.length + q.n;
      if (Number.isNaN(memo2[at])) {
        let n = 0;
        for (const a of p.bs) for (const b of q.bs) n += pairCost(a, b, dir) - pairCost(b, a, dir);
        memo2[at] = n;
        memo2[q.n * runs.length + p.n] = -n;
      }
      return memo2[at];
    };
    const now = [...runs];
    for (let pass = 0; pass < 3; pass++) {
      let moved = false;
      for (const r of runs) {
        const i = now.indexOf(r);
        let best = 1e-6;
        let to = i;
        for (let k = i - 1, sum = 0; k >= 0; k--) if ((sum += gain(now[k], r)) > best) (best = sum), (to = k);
        for (let k = i + 1, sum = 0; k < now.length; k++) if ((sum += gain(r, now[k])) > best) (best = sum), (to = k);
        if (to === i) continue;
        now.splice(i, 1);
        now.splice(to, 0, r);
        moved = changed = true;
      }
      if (!moved) break;
    }
    row.splice(0, row.length, ...now.flatMap((r) => r.bs));
    // then one by one
    row.forEach((b, i) => (b.i = i));
    for (let pass = 0; pass < 6; pass++) {
      let moved = false;
      for (let i = 0; i + 1 < row.length; i++) {
        const [a, b] = [row[i], row[i + 1]];
        if (pairCost(b, a, dir) + splits(b, a) >= pairCost(a, b, dir) + splits(a, b) - 1e-6) continue;
        (row[i] = b), (row[i + 1] = a);
        (b.i = i), (a.i = i + 1);
        moved = changed = true;
      }
      if (!moved) break;
    }
    return changed;
  };
  /** How good the order is as a whole. */
  const total = () => {
    let n = 0;
    for (const g0 of gens) {
      const row = rows.get(g0);
      look(row);
      row.forEach((b, i) => (b.i = i));
      for (let i = 0; i < row.length; i++) for (let j = i + 1; j < row.length; j++) n += pairCost(row[i], row[j], 1);
    }
    for (const f of fams) {
      const at = f.blocks.filter((b) => b.g === f.kg).map((b) => b.i);
      n += (Math.max(...at) - Math.min(...at) + 1 - at.length) * (f.ps.length ? 0.6 : 1);
    }
    return n;
  };

  // Couples: each partner sits on the side nearer their own family, so married-in partners end up
  // on the outside and brothers & sisters stay together. Someone's family is where their parents
  // are, or, when their parents aren't in the tree, where their brothers & sisters stand.
  const familyX = (id) => {
    const px = avg(visParents(id).map(xOf));
    if (px != null) return px;
    return avg(coChildren(id).filter((c) => visible.has(c) && gen.get(c) === gen.get(id) && blockOf.get(c) !== blockOf.get(id)).map(xOf));
  };
  const orientCouples = () => {
    for (const g0 of gens) {
      for (const b of rows.get(g0)) {
        if (b.members.length !== 2) continue;
        const [l0, r0] = b.members;
        const pl = familyX(l0);
        const pr = familyX(r0);
        if (pl != null && pr != null) {
          if (pl > pr) b.members.reverse();
        } else if (pl != null && pl > b.x) b.members.reverse();
        else if (pr != null && pr < b.x) b.members.reverse();
      }
    }
  };

  // Sweeps down the generations and back up, each row following the one before, reach arrangements
  // that improving one row at a time can't; after each, every row is improved with both its
  // neighbours in view. The best arrangement met on the way is kept.
  settleX(4);
  let best = null;
  const keep = () => {
    const n = total();
    if (best && n >= best.n - 1e-6) return false;
    best = { n, rows: gens.map((g0) => [...rows.get(g0)]), x: gens.map((g0) => rows.get(g0).map((b) => b.x)) };
    return true;
  };
  // a row is only gone over again once it, or a row next to it, was put in another order
  const turns = new Map(gens.map((g0) => [g0, 0]));
  const seen = new Map();
  const around = (g0) => [g0 - 1, g0, g0 + 1].reduce((n, g1) => n + (turns.get(g1) || 0), 0);
  const reorder = (g0, dir) => {
    const changed = refine(g0, dir);
    if (changed) turns.set(g0, turns.get(g0) + 1);
    return changed;
  };
  const polish = () => {
    for (let round = 0; round < 6; round++) {
      let changed = false;
      for (const g0 of round % 2 ? upward : gens) {
        if (seen.get(g0) !== around(g0)) {
          if (reorder(g0, 0)) changed = true;
          seen.set(g0, around(g0));
        }
        place(rows.get(g0));
      }
      if (!changed) break;
    }
    return keep();
  };
  polish();
  for (let round = 0, dull = 0; round < 8 && dull < 2; round++) {
    for (const g0 of round % 2 ? gens : upward) reorder(g0, round % 2 ? 1 : -1), place(rows.get(g0));
    if (round % 4 === 3) orientCouples();
    dull = polish() ? 0 : dull + 1;
  }
  gens.forEach((g0, i) => {
    const row = rows.get(g0);
    row.splice(0, row.length, ...best.rows[i]);
    row.forEach((b, k) => (b.x = best.x[i][k]));
  });
  orientCouples();
  settleX(12);
  orientCouples(); // again, now that everyone has settled
  settleX(16);

  // 5. how it turned out, and how far apart the generations stand: rows whose branches need many
  // levels get more room above them
  let cross = 0;
  let length = 0;
  const extra = new Map();
  for (const g0 of gens) {
    const here = fams.filter((f) => f.kg === g0);
    const lines = here.filter((f) => f.ps.length).flatMap((f) => f.kids.map((c) => [startOf(f), xOf(c)]));
    for (let i = 0; i < lines.length; i++) {
      length += Math.abs(lines[i][0] - lines[i][1]);
      for (let j = i + 1; j < lines.length; j++) if ((lines[i][0] - lines[j][0]) * (lines[i][1] - lines[j][1]) < -1e-6) cross++;
    }
    for (const f of here) {
      if (f.ps.length) continue; // hangs from one bar: anyone else between them is crossed by it
      const xs = f.kids.map(xOf);
      const beside = new Set(f.kids.map((c) => blockOf.get(c)));
      for (const b of rows.get(g0)) if (!beside.has(b) && b.x > Math.min(...xs) && b.x < Math.max(...xs)) cross += b.members.length;
    }
    // brothers and sisters can be on different rows: each row has its own part of the branch
    const spans = fams.map((f) => ({ id: f.id, f, kids: f.kids.filter((c) => gen.get(c) === g0).map(xOf) })).filter((s) => s.kids.length);
    const levels = Math.max(0, ...lanes(spans.map((s) => ({ ...s, sx: startOf(s.f) }))).values()) + 1;
    extra.set(g0, Math.max(0, levels - LANES_FREE) * LANE);
  }
  const yOf = new Map();
  let y = 0;
  for (const g0 of gens) {
    if (g0 !== gens[0]) y += GEN_GAP * (g0 - gens[gens.indexOf(g0) - 1]) + extra.get(g0);
    yOf.set(g0, y);
  }
  const y0 = yOf.get(0) ?? 0; // your row is 0
  for (const id of list) pos.set(id, { x: xOf(id), y: yOf.get(gen.get(id)) - y0, gen: gen.get(id) });
  const xs = [...pos.values()].map((p) => p.x);
  return { pos, cross, length, width: xs.reduce((a, b) => Math.max(a, b)) - xs.reduce((a, b) => Math.min(a, b)) };
}
