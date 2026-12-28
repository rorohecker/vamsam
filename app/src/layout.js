// Places people in rows by generation: couples side by side, children under their parents.
// Ordering uses a few barycenter passes; spacing is then relaxed so nothing overlaps.

import { S, P, parentsOf, parentLinks, childrenOf, partnersOf, linksOfUnion, unionsOf, birthYear, computeSides, ancestorsOf, siblingsOf, oldestFirst, descendantsOf, coChildren as siblingsLinked } from './model.js';

export const NODE_GAP = 128; // between partners
export const BLOCK_GAP = 150; // between couples/singles
export const GEN_GAP = 210; // between generations
export const FAMILY_GAP = 70; // extra space between brothers & sisters of different families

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
 *  Two candidates are built, one ordered by closeness to the root (you) and one purely to keep lines
 *  from crossing. The one that keeps your aunts, uncles and cousins together beside your parents and
 *  you wins; when both do equally well, the one with fewer crossing lines. */
export function computeLayout(visible, rootId) {
  const a = build(visible, rootId, true);
  if (!a.cross) return a.pos;
  const b = build(visible, rootId, false);
  const sa = strangersBetween(a.pos, rootId);
  const sb = strangersBetween(b.pos, rootId);
  return sb < sa || (sb === sa && b.cross < a.cross) ? b.pos : a.pos;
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
  if (!list.length) return { pos, cross: 0 };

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
  const settle = (withCouples) => {
    for (let pass = 0; pass <= list.length + 1; pass++) {
      let moved = false;
      const down = (id, g0) => gen.get(id) < g0 && (gen.set(id, g0), (moved = true));
      for (const [p, c] of kidLinks) down(c, gen.get(p) + 1);
      if (withCouples) for (const [a, b] of couples) down(a, gen.get(b)), down(b, gen.get(a));
      if (!moved) return true;
    }
    return false;
  };
  const found = new Map(gen);
  if (!settle(true)) {
    // couples that can't share a row whatever is done: only children below parents, then
    for (const [id, g0] of found) gen.set(id, g0);
    settle(false);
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
  const gapBetween = (a, b) => {
    const fa = famOf(a.members[a.members.length - 1]);
    const fb = famOf(b.members[0]);
    return BLOCK_GAP + (fa && fb && fa !== fb ? FAMILY_GAP : fa !== fb ? FAMILY_GAP / 2 : 0);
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
  const root = byCloseness && visible.has(rootId) ? rootId : null;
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
    row.sort((p, q) => avg(q.members.map(lean)) - avg(p.members.map(lean))); // dad's side (lean 1) first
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
  const downKey = (b) => {
    // brothers & sisters of someone on your line, whose parents aren't shown: right beside them,
    // on the side away from their partner's family, so the line's two families don't mix
    for (const m of b.members) {
      if (line.has(m) || visParents(m).length) continue;
      const u = birthUnion(m);
      const kids = u && kidsOfUnion.get(u.id);
      const lk = kids?.find((id) => line.has(id));
      if (!lk || blockOf.get(lk) === b) continue;
      const kb = blockOf.get(lk);
      const base = downKey(kb);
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

  // Clean-up: swap neighbouring blocks wherever that removes crossing lines (the closeness order
  // only gives way when it would make lines cross).
  const edgesByGen = new Map(); // child generation -> [[parentIds, childId]]
  for (const id of list) {
    const ps = visParents(id);
    if (!ps.length) continue;
    const g0 = gen.get(id);
    if (!edgesByGen.has(g0)) edgesByGen.set(g0, []);
    edgesByGen.get(g0).push([ps, id]);
  }
  const crossingsBelow = (cg) => {
    const es = (edgesByGen.get(cg) || []).map(([ps, c]) => [avg(ps.map(xOf)), xOf(c)]);
    let n = 0;
    for (let i = 0; i < es.length; i++)
      for (let j = i + 1; j < es.length; j++) if ((es[i][0] - es[j][0]) * (es[i][1] - es[j][1]) < -1e-6) n++;
    return n;
  };
  // brothers & sisters whose parents aren't shown hang from one bar: anyone else standing
  // between them means that bar crosses lines, so it counts like a crossing
  const coGroups = new Map(); // gen -> [ids of one parentless family]
  for (const [uid, kids] of kidsOfUnion) {
    const u = kids.length > 1 && birthUnion(kids[0]);
    if (!u || u.partners.some((p) => visible.has(p))) continue;
    const g0 = gen.get(kids[0]);
    const same = kids.filter((k) => gen.get(k) === g0);
    if (same.length > 1) (coGroups.get(g0) || coGroups.set(g0, []).get(g0)).push(same);
  }
  const byGen = new Map();
  for (const id of list) (byGen.get(gen.get(id)) || byGen.set(gen.get(id), []).get(gen.get(id))).push(id);
  const spreadAt = (g0) => {
    let n = 0;
    for (const grp of coGroups.get(g0) || []) {
      const xs = grp.map(xOf);
      const lo = Math.min(...xs);
      const hi = Math.max(...xs);
      const inGroup = new Set(grp.flatMap((id) => blockOf.get(id).members)); // their partners stand beside them
      for (const id of byGen.get(g0)) {
        if (inGroup.has(id)) continue;
        const x = xOf(id);
        if (x > lo && x < hi) n++;
      }
    }
    return n;
  };
  const crossingsAt = (g0) => crossingsBelow(g0) + crossingsBelow(g0 + 1) + spreadAt(g0); // lines into and out of a row
  for (let pass = 0; pass < 6; pass++) {
    let better = false;
    for (const g0 of gens) {
      const row = rows.get(g0);
      for (let i = 0; i + 1 < row.length; i++) {
        const before = crossingsAt(g0);
        if (!before) break;
        if (byCloseness && bucket(row[i]) !== bucket(row[i + 1])) continue; // never across the sides
        if (byCloseness && bucket(row[i]) && tierOf(row[i]) !== tierOf(row[i + 1])) continue; // nor a branch closer to you outward
        [row[i], row[i + 1]] = [row[i + 1], row[i]];
        pack(row);
        if (crossingsAt(g0) < before) better = true;
        else {
          [row[i], row[i + 1]] = [row[i + 1], row[i]];
          pack(row);
        }
      }
    }
    if (!better) break;
  }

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
  orientCouples();

  // 4. spacing: pull toward parents/children, then push apart
  const resolve = (row) => {
    for (let pass = 0; pass < 40; pass++) {
      let moved = false;
      for (let i = 1; i < row.length; i++) {
        const need = row[i - 1].x + row[i - 1].w / 2 + gapBetween(row[i - 1], row[i]) + row[i].w / 2;
        const ov = need - row[i].x;
        if (ov > 0.5) {
          row[i - 1].x -= ov / 2;
          row[i].x += ov / 2;
          moved = true;
        }
      }
      if (!moved) break;
    }
    // A crowded row may still overlap after those nudges. Pushing everyone right from the left
    // end, and everyone left from the right end, each give a row with no overlaps; halfway
    // between the two has none either and stays where the nudges put things, on average.
    const need = (i) => row[i - 1].w / 2 + gapBetween(row[i - 1], row[i]) + row[i].w / 2;
    let tight = false;
    for (let i = 1; i < row.length; i++) if (row[i].x - row[i - 1].x < need(i) - 0.5) tight = true;
    if (!tight) return;
    const fwd = row.map((b) => b.x);
    for (let i = 1; i < row.length; i++) fwd[i] = Math.max(fwd[i], fwd[i - 1] + need(i));
    const back = row.map((b) => b.x);
    for (let i = row.length - 2; i >= 0; i--) back[i] = Math.min(back[i], back[i + 1] - need(i + 1));
    row.forEach((b, i) => (b.x = (fwd[i] + back[i]) / 2));
  };
  for (let it = 0; it < 10; it++) {
    const down = it % 2 === 0;
    for (const g0 of down ? gens : [...gens].reverse()) {
      const row = rows.get(g0);
      for (const b of row) {
        const w = want(b, down);
        if (w != null) b.x = b.x * 0.3 + w * 0.7;
      }
      resolve(row);
    }
  }

  orientCouples(); // again, now that everyone has settled
  for (const id of list) pos.set(id, { x: xOf(id), y: gen.get(id) * GEN_GAP, gen: gen.get(id) });
  let cross = 0;
  for (const cg of edgesByGen.keys()) cross += crossingsBelow(cg);
  for (const g0 of coGroups.keys()) cross += spreadAt(g0);
  return { pos, cross };
}
