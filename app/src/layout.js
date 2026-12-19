// Places people in rows by generation: couples side by side, children under their parents.
// Ordering uses a few barycenter passes; spacing is then relaxed so nothing overlaps.

import { P, parentsOf, childrenOf, partnersOf, coChildren, birthYear } from './model.js';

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

/** visible: Set of ids. Returns Map id -> {x, y, gen}. */
export function computeLayout(visible, rootId) {
  const pos = new Map();
  const list = [...visible];
  if (!list.length) return pos;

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
  const visParents = (id) => parentsOf(id).filter((x) => visible.has(x.id)).map((x) => x.id);
  const visKids = (id) => childrenOf(id).filter((x) => visible.has(x.id)).map((x) => x.id);
  const avg = (a) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : null);
  // which family someone grew up in (their parents' couple), so different families can be set apart
  const famOf = (id) =>
    parentsOf(id)
      .filter((x) => visible.has(x.id) && x.type !== 'step')
      .map((x) => x.union)
      .sort()[0] || null;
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
  // want: where this block's centre should be, given its parents (down) or children (up)
  const want = (b, down) => {
    const vals = [];
    for (const m of b.members) {
      const rel = down ? visParents(m) : visKids(m);
      const a = avg(rel.map(xOf));
      if (a != null) vals.push(a - off(m));
    }
    return avg(vals);
  };

  for (const g0 of gens) pack(rows.get(g0));

  // 3. ordering: barycenter sweeps
  // Going down, blocks sort by where their parents are; siblings (same parents) by age, eldest left.
  const downKey = (b) => {
    const vals = [];
    let yr = null;
    for (const m of b.members) {
      const a = avg(visParents(m).map(xOf));
      if (a != null) {
        vals.push(a);
        const y = birthYear(P(m));
        if (y) yr = y;
      }
    }
    const k = avg(vals);
    return k == null ? null : k + (yr ? (yr - 1800) * 0.001 : 0.5);
  };
  const sortRow = (row, down) => {
    const keyed = row.map((b) => ({ b, k: (down ? downKey(b) : want(b, false)) ?? b.x }));
    keyed.sort((p, q) => p.k - q.k);
    row.splice(0, row.length, ...keyed.map((x) => x.b));
    pack(row);
  };
  for (let it = 0; it < 4; it++) {
    for (const g0 of gens.slice(1)) sortRow(rows.get(g0), true);
    for (const g0 of [...gens].reverse().slice(1)) sortRow(rows.get(g0), false);
  }
  for (const g0 of gens.slice(1)) sortRow(rows.get(g0), true);

  // Couples: the partner who has parents here sits on the side nearer those parents,
  // so married-in partners end up on the outside and siblings stay together.
  for (const g0 of gens) {
    for (const b of rows.get(g0)) {
      if (b.members.length !== 2) continue;
      const [l0, r0] = b.members;
      const pl = avg(visParents(l0).map(xOf));
      const pr = avg(visParents(r0).map(xOf));
      if (pl != null && pr == null && pl > b.x) b.members.reverse();
      else if (pr != null && pl == null && pr < b.x) b.members.reverse();
    }
  }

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

  for (const id of list) pos.set(id, { x: xOf(id), y: gen.get(id) * GEN_GAP, gen: gen.get(id) });
  return pos;
}
