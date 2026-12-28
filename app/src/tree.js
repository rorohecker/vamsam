// Draws the family in sumi ink: brush circles for people, brushed lines for family ties,
// a red seal on whoever is selected. Also handles pan and zoom.

import { S, P, shortName, initial, linksOfUnion, marriedIn } from './model.js';

export const INK = { p: '#1E1B17', m: '#2B4A6F', c: '#6B4A2B', in: '#8C867B' };
export const SEAL = '#B8321E';
const R = 33;

export const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** WebKit (the Mac app) will not paint a stroked path that says stroke-dasharray="none". Leave it off. */
const dashAttr = (dash) => (dash && dash !== 'none' ? ` stroke-dasharray="${dash}"` : '');
/** Safari's engine: the ink-brush filter (turbulence + displacement) paints nothing for thin strokes. */
const WEBKIT = /AppleWebKit/.test(navigator.userAgent) && !/Chrome|Chromium|Edg\//.test(navigator.userAgent);

function hash(s) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}
function arc(x, y, r, a0, sweep) {
  const t = (a) => (a * Math.PI) / 180;
  const x0 = x + r * Math.cos(t(a0));
  const y0 = y + r * Math.sin(t(a0));
  const x1 = x + r * Math.cos(t(a0 + sweep));
  const y1 = y + r * Math.sin(t(a0 + sweep));
  return `M${x0.toFixed(1)} ${y0.toFixed(1)}A${r} ${r} 0 ${sweep > 180 ? 1 : 0} 1 ${x1.toFixed(1)} ${y1.toFixed(1)}`;
}

/** Colours for the selected person's close family, and for the path from them to you. */
export const REL = { parents: '#3F7A4C', siblings: '#C2841A', children: '#7B4A8E', aunts: '#1E7F86', path: SEAL };

/**
 * ctx: { pos: Map, selfId, selectedId, path: [ids], sides: Map,
 *        rel: { parents: Set, siblings: Set, children: Set, partners: Set } }
 * Returns nothing; writes into the layer groups inside `world`.
 */
/** Measured name widths, by name (fonts finishing loading change them). */
const nameWidth = new Map();
/** Names change size (the "Easier to see" setting): measure them again. */
export const resetNameWidths = () => nameWidth.clear();
document.fonts?.addEventListener?.('loadingdone', () => nameWidth.clear());
const NAME_GAP = 6; // room kept between two names
const NAME_STEP = 16; // how far a name moves down to clear its neighbour
const NAME_LEVELS = 3; // its own line and two lower ones

/**
 * Long names under circles that stand close together would run into each other. Within each row,
 * left to right, a name stays on its line if it clears the name before it there, else it drops
 * to the first lower line where it fits (at most two lines down). If none has room, it takes the
 * line whose last name ends soonest, which clashes least.
 */
function spreadNames(layer) {
  const rows = new Map();
  for (const el of layer.querySelectorAll('text.t-name')) {
    const t = el.textContent;
    let w = nameWidth.get(t);
    if (w == null) {
      w = el.getComputedTextLength(); // 0 while the tree is hidden: not kept
      if (w > 0) nameWidth.set(t, w);
    }
    const x = +el.getAttribute('x');
    const y = +el.getAttribute('y');
    if (!rows.has(y)) rows.set(y, []);
    rows.get(y).push({ el, y, a: x - w / 2 - NAME_GAP / 2, b: x + w / 2 + NAME_GAP / 2 });
  }
  for (const list of rows.values()) {
    if (list.length < 2) continue;
    list.sort((p, q) => p.a - q.a);
    const end = Array(NAME_LEVELS).fill(-Infinity); // where the last name on each line ends
    for (const it of list) {
      let lv = end.findIndex((e) => e <= it.a);
      if (lv < 0) lv = end.indexOf(Math.min(...end));
      end[lv] = it.b;
      if (lv) it.el.setAttribute('y', it.y + lv * (document.body.classList.contains('easy-see') ? 22 : NAME_STEP));
    }
  }
}

/** A closed, pale lotus: family that isn't in the tree yet. `kind`: 'parent' or 'child' of `id`. */
function lotusToAdd(kind, id, x, y, op, tab = false) {
  const label = kind === 'child' ? 'No children added yet. Click to add one' : 'Parents not added yet. Click to add them';
  return (
    `<g class="add-family" data-id="${esc(id)}" data-kind="${kind}" role="button" tabindex="${tab ? 0 : -1}" aria-label="${kind === 'child' ? 'Add a child' : 'Add their parents'}" opacity="${op}"><title>${label}</title>` +
    `<circle class="lotus-hit" cx="${x}" cy="${y - 12}" r="18"/><g transform="translate(${x} ${y}) scale(.8)">` +
    `<path class="petal" d="M0 0C-9 -6 -14 -16 -9 -28C-3 -22 0 -12 0 0Z"/><path class="petal" d="M0 0C9 -6 14 -16 9 -28C3 -22 0 -12 0 0Z"/>` +
    `<path class="petal front" d="M0 0C-9 -9 -9 -23 0 -34C9 -23 9 -9 0 0Z"/><path class="sepal" d="M-9 -2Q0 5 9 -2Q0 1 -9 -2Z"/></g></g>`
  );
}

export function drawTree(world, ctx) {
  const { pos, selfId, selectedId, sides } = ctx;
  const rel = { parents: new Set(), siblings: new Set(), children: new Set(), partners: new Set(), aunts: new Set(), ...ctx.rel };
  const onPath = new Set(ctx.path || []);
  // neighbours on the path: a brother-or-sister step lights both their lines from the family bar
  const adj = new Set();
  for (let i = 1; i < (ctx.path || []).length; i++) adj.add(`${ctx.path[i - 1]}|${ctx.path[i]}`).add(`${ctx.path[i]}|${ctx.path[i - 1]}`);
  const pathOn = onPath.size > 1;
  // anyone selected: their close family and the path to you stay bright, the rest fades
  // (when it's you, nothing fades: the tree opens on you and should read as a whole)
  const focus = !!selectedId && selectedId !== selfId && pos.has(selectedId);
  const near = new Set([selectedId, selfId, ...onPath, ...rel.parents, ...rel.siblings, ...rel.children, ...rel.partners, ...rel.aunts]);
  const side = (id) => sides.get(id) || 'in';
  const relColor = (id) => (rel.parents.has(id) ? REL.parents : rel.siblings.has(id) ? REL.siblings : rel.children.has(id) ? REL.children : rel.aunts.has(id) ? REL.aunts : null);
  const FADE = ctx.easy ? 0.8 : 0.3;

  const edges = [];
  const hot = []; // highlighted lines, drawn on top
  const ties = [];
  const wires = []; // child lines, drawn after every family is known so crossings can hop
  const marks = []; // "add their parents" marks over brothers & sisters whose parents aren't in the tree
  for (const u of Object.values(S.unions)) {
    const ps = u.partners.filter((p) => pos.has(p));
    const kids = linksOfUnion(u.id).filter((l) => pos.has(l.child));
    // partner line
    if (ps.length === 2) {
      let [a, b] = ps.map((p) => pos.get(p));
      let [ia, ib] = ps;
      if (a.x > b.x) {
        [a, b] = [b, a];
        [ia, ib] = [ib, ia];
      }
      const path = pathOn && onPath.has(ia) && onPath.has(ib);
      const parents = rel.parents.has(ia) && rel.parents.has(ib);
      const mine = (ia === selectedId || ib === selectedId);
      const color = path ? REL.path : parents ? REL.parents : INK[side(ia) === 'in' ? side(ib) : side(ia)];
      const dash = u.status === 'divorced' || u.status === 'separated' ? '8 6' : u.status === 'engaged' ? '2 5' : 'none';
      const lit = path || parents || mine;
      const op = focus && !lit ? FADE : 0.9;
      const w = path ? 2.4 : lit ? 1.9 : 1.4;
      const span = b.x - a.x;
      const out = lit ? hot : edges;
      if (Math.abs(a.y - b.y) < 1 && span <= 140) {
        for (const dy of [-3, 3])
          out.push(`<path d="M${a.x + R} ${a.y + dy}H${b.x - R}" fill="none" stroke="${color}" stroke-width="${w}"${dashAttr(dash)} opacity="${op}" stroke-linecap="round"/>`);
      } else {
        // partners not side by side: a low arc beneath the row
        for (const dy of [0, 5])
          out.push(`<path d="M${a.x} ${a.y + R + dy}Q${(a.x + b.x) / 2} ${a.y + R + 46 + dy} ${b.x} ${b.y + R + dy}" fill="none" stroke="${color}" stroke-width="${w}"${dashAttr(dash)} opacity="${op}"/>`);
      }
    }
    // a couple with no children in the tree: a lotus hangs where they would be
    if (ps.length === 2 && !linksOfUnion(u.id).length && u.status !== 'divorced' && u.status !== 'separated') {
      const [a, b] = ps.map((p) => pos.get(p));
      const beside = Math.abs(a.y - b.y) < 1 && Math.abs(a.x - b.x) <= 140;
      const x = (a.x + b.x) / 2;
      const y = beside ? a.y + 44 : Math.max(a.y, b.y) + R + 58;
      const op = focus && !ps.includes(selectedId) ? FADE : 0.85;
      const own = ps.find((p) => !Object.values(S.unions).some((o) => o !== u && o.partners.includes(p))) || ps[0];
      ties.push(`<path d="M${x} ${beside ? a.y + 6 : y - 40}V${y - 27}" stroke="#8C867B" stroke-width="1.2" stroke-dasharray="2 3" opacity="${op}"/>` + lotusToAdd('child', own, x, y, op));
    }
    if (!kids.length) continue;
    // where children's lines start: the middle of the couple
    let sx;
    let sy;
    if (ps.length === 2) {
      const [a, b] = ps.map((p) => pos.get(p));
      const adjacent = Math.abs(a.y - b.y) < 1 && Math.abs(a.x - b.x) <= 140;
      sx = (a.x + b.x) / 2;
      sy = adjacent ? a.y + 4 : Math.max(a.y, b.y) + R + 30;
    } else if (ps.length === 1) {
      const a = pos.get(ps[0]);
      sx = a.x;
      sy = a.y + R;
    } else {
      // parents not in the tree yet: the brothers and sisters still hang from one solid branch,
      // which starts at a small "add their parents" mark where the parents would be
      const xs = kids.map((l) => pos.get(l.child).x);
      sx = (Math.min(...xs) + Math.max(...xs)) / 2;
      sy = pos.get(kids[0].child).y - R - 66;
      // the "add their parents" mark is drawn once the lines are placed: it may slide sideways
      // to keep clear of another family's line
      // their parents are in the tree, only hidden by the Dad's / Mum's side filter: no "add" mark
      // (they aren't missing), and a lone child gets no line to nowhere
      const hidden = u.partners.some((p) => S.people[p]);
      const bud = ctx.buds?.get(u.id); // their ancestors were put away: a lotus bud stands for them
      if (hidden && !bud && kids.length < 2) continue;
      // right over whoever it was chosen for, not between them and their brothers and sisters
      const over = bud && kids.find((l) => bud.by.includes(l.child));
      if (over) sx = pos.get(over.child).x;
      // brothers and sisters who all belong to an in-law's family: no lotus, just the bar that joins them
      const inLaws = !bud && !hidden && kids.every((l) => marriedIn(l.child, sides, selfId));
      if (inLaws) sy = pos.get(kids[0].child).y - R - 34;
      else if (!hidden || bud) marks.push({ bud, uid: u.id, sx, sy, lo: Math.min(...xs), hi: Math.max(...xs), child: kids[0].child, op: focus && !kids.some((l) => l.child === selectedId) ? FADE : 0.8 });
    }
    // Each child hangs from one branch: down from the couple, along a bar over the siblings,
    // then down to the child. Brothers and sisters share the bar, so each family reads as a group.
    const growsUp = kids.some((l) => l.child === selectedId); // the selected person's own family of birth
    const raised = ps.includes(selectedId); // the selected person's children
    for (const l of kids) {
      const c = pos.get(l.child);
      const ty = c.y - R;
      const jy = ty - 34;
      const path =
        pathOn && onPath.has(l.child) && (ps.some((p) => adj.has(`${p}|${l.child}`)) || kids.some((k) => k.child !== l.child && adj.has(`${k.child}|${l.child}`)));
      let color = INK[side(l.child)];
      let lit = false;
      if (path) (color = REL.path), (lit = true);
      else if (growsUp) (color = l.child === selectedId ? REL.parents : REL.siblings), (lit = true);
      else if (raised) (color = REL.children), (lit = true);
      const dash = l.type === 'adopted' ? '9 7' : l.type === 'step' || l.type === 'foster' || l.type === 'guardian' ? '2 6' : 'none';
      const op = focus && !lit ? FADE : lit ? 1 : 0.65;
      const w = path ? 4 : lit ? 2.8 : 1.7;
      wires.push({ uid: u.id, sx, sy, cx: c.x, ty, jy, color, lit, dash, op, w });
    }
  }

  // Families in the same row whose branches overlap get their own level, so two unrelated
  // branches never run along the same line; where an unrelated line still crosses a branch,
  // the branch hops over it, like a wire on a circuit diagram.
  const HOP = 6;
  const rows = new Map(); // ty -> uid -> span
  for (const wv of wires) {
    const row = rows.get(wv.ty) || rows.set(wv.ty, new Map()).get(wv.ty);
    const sp = row.get(wv.uid) || { a: wv.sx, b: wv.sx };
    sp.a = Math.min(sp.a, wv.cx);
    sp.b = Math.max(sp.b, wv.cx);
    row.set(wv.uid, sp);
  }
  const lane = new Map(); // `${ty}|${uid}` -> level
  for (const [ty, row] of rows) {
    const ends = []; // right end of what each level already holds
    for (const [uid, sp] of [...row].sort((p, q) => p[1].a - q[1].a || p[1].b - q[1].b)) {
      let k = ends.findIndex((e) => e + 16 < sp.a);
      if (k < 0) k = Math.min(ends.length, 3);
      ends[k] = Math.max(ends[k] ?? -Infinity, sp.b);
      lane.set(`${ty}|${uid}`, k);
    }
  }
  for (const wv of wires) wv.jy -= 10 * (lane.get(`${wv.ty}|${wv.uid}`) || 0);

  // Brothers & sisters whose parents aren't in the tree can hang from anywhere over them: if
  // another family's line runs down right beside their drop (too close to hop or to tell apart),
  // the drop and its mark slide along until they're clear.
  const CLEAR = 2 * HOP + 8;
  for (const mk of marks) {
    const own = wires.filter((wv) => wv.uid === mk.uid);
    const top = mk.sy - 24;
    const bottom = Math.max(...own.map((wv) => wv.jy)) + 2;
    const others = [];
    for (const wv of wires) {
      if (wv.uid === mk.uid) continue;
      const segs = Math.abs(wv.cx - wv.sx) < 2 ? [[wv.sx, wv.sy, wv.ty]] : [[wv.sx, wv.sy, wv.jy], [wv.cx, wv.jy, wv.ty]];
      for (const [x, y1, y2] of segs) if (y1 < bottom && y2 > top) others.push(x);
    }
    const clear = (x) => others.every((o) => Math.abs(o - x) >= CLEAR);
    if (clear(mk.sx)) continue;
    let best = null;
    for (let d = 4; d <= mk.hi - mk.lo; d += 4) {
      for (const x of [mk.sx - d, mk.sx + d]) if (best == null && x > mk.lo + 20 && x < mk.hi - 20 && clear(x)) best = x;
      if (best != null) break;
    }
    if (best == null) continue;
    mk.sx = best;
    for (const wv of own) wv.sx = best;
  }
  for (const { sx, sy, child, op, bud, uid } of marks) {
    if (bud) {
      const who = esc(bud.names);
      ties.push(
        `<g class="bud" data-union="${esc(uid)}" role="button" tabindex="0" aria-label="Show ${who} ancestors again (${bud.count} hidden)" opacity="${op}">` +
          `<title>${bud.count} hidden: ${who} ancestors. Click the lotus to show them</title>` +
          `<circle class="bud-hit" cx="${sx}" cy="${sy - 15}" r="22"/><g transform="translate(${sx} ${sy})">` +
          `<path class="petal back" d="M0 0C-9 -3 -19 -9 -18 -21C-9 -19 -2 -10 0 0Z"/><path class="petal back" d="M0 0C9 -3 19 -9 18 -21C9 -19 2 -10 0 0Z"/>` +
          `<path class="petal" d="M0 0C-9 -6 -14 -16 -9 -28C-3 -22 0 -12 0 0Z"/><path class="petal" d="M0 0C9 -6 14 -16 9 -28C3 -22 0 -12 0 0Z"/>` +
          `<path class="petal front" d="M0 0C-9 -9 -9 -23 0 -34C9 -23 9 -9 0 0Z"/><path class="sepal" d="M-9 -2Q0 5 9 -2Q0 1 -9 -2Z"/></g></g>`,
      );
      continue;
    }
    ties.push(lotusToAdd('parent', child, sx, sy, op, true));
  }

  const verticals = [];
  for (const wv of wires) {
    if (Math.abs(wv.cx - wv.sx) < 2) verticals.push({ uid: wv.uid, x: wv.sx, y1: wv.sy, y2: wv.ty });
    else verticals.push({ uid: wv.uid, x: wv.sx, y1: wv.sy, y2: wv.jy }, { uid: wv.uid, x: wv.cx, y1: wv.jy, y2: wv.ty });
  }
  const bar = (x1, x2, y, uid) => {
    const dir = Math.sign(x2 - x1);
    const xs = [...new Set(verticals
      .filter((v) => v.uid !== uid && v.y1 < y - 2 && v.y2 > y + 2 && (v.x - x1) * dir > HOP + 1 && (x2 - v.x) * dir > HOP + 1)
      .map((v) => Math.round(v.x)))].sort((p, q) => (p - q) * dir);
    let d = '';
    let last = -Infinity;
    for (const x of xs) {
      if (Math.abs(x - last) < 2 * HOP + 2) continue; // too close to the last hop
      d += `H${x - dir * HOP}A${HOP} ${HOP} 0 0 ${dir > 0 ? 1 : 0} ${x + dir * HOP} ${y}`;
      last = x;
    }
    return d + `H${x2}`;
  };
  for (const { uid, sx, sy, cx, ty, jy, color, lit, dash, op, w } of wires) {
    const dx = cx - sx;
    let r = Math.min(14, Math.abs(dx) / 2, Math.max(0, (jy - sy) / 2));
    const sg = Math.sign(dx);
    // another family's line crossing right by a bend: tighten the bend so there's room to hop it
    const tight = verticals.some(
      (v) =>
        v.uid !== uid && v.y1 < jy - 2 && v.y2 > jy + 2 &&
        (((v.x - sx) * sg > 1 && (v.x - sx) * sg <= r + HOP + 1) || ((cx - v.x) * sg > 1 && (cx - v.x) * sg <= r + HOP + 1)),
    );
    if (tight) r = Math.min(r, 2);
    const d =
      Math.abs(dx) < 2
        ? `M${sx} ${sy}V${ty}`
        : `M${sx} ${sy}V${jy - r}Q${sx} ${jy} ${sx + sg * r} ${jy}${bar(sx + sg * r, cx - sg * r, jy, uid)}Q${cx} ${jy} ${cx} ${jy + r}V${ty}`;
    const out = lit ? hot : edges;
    out.push(`<path data-u="${uid}" d="${d}" fill="none" stroke="${color}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"${dashAttr(dash)} opacity="${op}"/>`);
    // a fainter second stroke, offset a little, for the brush feel
    out.push(`<path d="${d}" transform="translate(1.6 1.2)" fill="none" stroke="${color}" stroke-width="${lit ? 1.2 : 0.7}" stroke-linecap="round" opacity="${focus && !lit ? 0.1 : 0.45}"/>`);
  }
  edges.push(...hot);

  const hasParents = new Set(Object.values(S.links).filter((l) => S.unions[l.union]).map((l) => l.child));
  const washes = [];
  const photos = [];
  const ensos = [];
  const labels = [];
  const seals = [];
  const hits = [];
  let i = 0;
  for (const [id, { x, y }] of pos) {
    const p = P(id);
    const s = side(id);
    const ink = INK[s];
    const self = id === selfId;
    const sel = id === selectedId;
    const dim = focus && !near.has(id);
    const op = dim ? (ctx.easy ? 0.9 : 0.5) : 1;
    const rc = relColor(id);
    const dec = p.living === false;
    const a0 = hash(id) % 360;
    if (rc) washes.push(`<circle cx="${x}" cy="${y}" r="44" fill="${rc}" opacity="0.13"/>`);
    washes.push(`<circle cx="${x}" cy="${y}" r="29" fill="${ink}" opacity="${(dec ? 0.05 : 0.1) * op}"/>`);
    if (p.hasPhoto && S.photos[id]) {
      photos.push(
        `<clipPath id="clip${i}"><circle cx="${x}" cy="${y}" r="27"/></clipPath>` +
          `<image href="${S.photos[id]}" x="${x - 27}" y="${y - 27}" width="54" height="54" clip-path="url(#clip${i})" preserveAspectRatio="xMidYMid slice" opacity="${op * (dec ? 0.6 : 1)}"/>`,
      );
    } else {
      labels.push(`<text class="t-init" x="${x}" y="${y + 9}" fill="${ink}" opacity="${op}">${esc(initial(p))}</text>`);
    }
    const stroke = self ? SEAL : rc || ink;
    const ew = self || sel || rc ? 5.5 : 4;
    ensos.push(
      `<path d="${arc(x, y, 31, a0, 328)}" fill="none" stroke="${stroke}" stroke-width="${ew}" stroke-linecap="round"${dec ? ' stroke-dasharray="14 7"' : ''} opacity="${op}"/>` +
        `<path d="${arc(x, y, 27, a0 + 40, 200)}" fill="none" stroke="${stroke}" stroke-width="1.6" stroke-linecap="round" opacity="${0.6 * op}"/>`,
    );
    labels.push(`<text class="t-name" x="${x}" y="${y + (ctx.easy ? 60 : 56)}" opacity="${op}">${esc(shortName(p))}</text>`);
    if (id === ctx.fromId) {
      // whoever everyone is being compared with (when it isn't you)
      seals.push(`<circle cx="${x}" cy="${y}" r="39" fill="none" stroke="${SEAL}" stroke-width="2" stroke-dasharray="5 5"/>`);
    }
    if (sel && !self) {
      seals.push(
        `<g transform="rotate(-6 ${x + 30} ${y - 34})"><rect x="${x + 20}" y="${y - 44}" width="20" height="20" rx="2" fill="${SEAL}"/>` +
          `<text class="t-seal" x="${x + 30}" y="${y - 30}">${esc(initial(p))}</text></g>`,
      );
    }
    if (p.needsCheck)
      labels.push(
        `<g class="to-check" opacity="${op}"><circle cx="${x - 27}" cy="${y - 27}" r="10" fill="#F4EFE4" stroke="#B4791A" stroke-width="1.6"/><text class="t-check" x="${x - 27}" y="${y - 22}">?</text></g>`,
      );
    // nobody above them yet: a lotus where their parents would be (not over people who married in)
    if (!hasParents.has(id) && !marriedIn(id, sides, selfId)) ties.push(lotusToAdd('parent', id, x, y - R - 6, op < 1 ? FADE : 0.85));
    const folded = ctx.folded?.get(id);
    if (folded)
      ties.push(
        `<g class="unfold" data-id="${esc(id)}" role="button" tabindex="0" aria-label="Show ${esc(shortName(p))}’s branch again (${folded} hidden)">` +
          `<title>${folded} hidden under ${esc(shortName(p))}. Click to show them</title>` +
          `<rect x="${x - 22}" y="${y + R + 34}" width="44" height="20" rx="10" fill="#F4EFE4" stroke="${ink}" stroke-width="1.4"/>` +
          `<text class="t-fold" x="${x}" y="${y + R + 48}" fill="${ink}">+${folded}</text></g>`,
      );
    hits.push(
      `<circle class="hit" data-id="${esc(id)}" cx="${x}" cy="${y}" r="40" tabindex="0" role="button" aria-label="${esc(shortName(p))}"><title>${esc(shortName(p))}</title></circle>`,
    );
    i++;
  }

  const sp = selfId && pos.get(selfId);
  world.querySelector('#l-deco').innerHTML = sp
    ? `<circle cx="${sp.x}" cy="${sp.y}" r="250" fill="none" stroke="#1E1B17" stroke-width="34" stroke-dasharray="1400 170" transform="rotate(-70 ${sp.x} ${sp.y})" opacity="0.05"/>`
    : '';
  world.querySelector('#l-edges').innerHTML = edges.join('');
  world.querySelector('#l-ties').innerHTML = ties.join('');
  world.querySelector('#l-wash').innerHTML = washes.join('');
  world.querySelector('#l-photos').innerHTML = photos.join('');
  world.querySelector('#l-enso').innerHTML = ensos.join('');
  world.querySelector('#l-labels').innerHTML = labels.join('');
  spreadNames(world.querySelector('#l-labels'));
  world.querySelector('#l-seals').innerHTML = seals.join('');
  world.querySelector('#l-hits').innerHTML = hits.join('');
}

/* ---------------- pan & zoom ---------------- */

export function makeViewport(svg, world, { onTap, onDoubleTap, onAddFamily, onEmptyTap, onUnfold, onBud, onView, bounds }) {
  const v = { tx: 0, ty: 0, k: 1 };
  // While the tree moves, the ink-brush filters are paused (they are by far the slowest thing to
  // draw, and redrawing them at every step made zooming judder); they come back once it rests.
  // Pause by removing the SVG filter attribute — a CSS `filter: none` override makes the filtered
  // groups vanish on Safari/WebKit (the Mac app) while Chromium still draws them.
  // On WebKit the brush filter never paints thin strokes (family lines and the person rings),
  // even at rest — so those layers stay unfiltered there. Wash fills still take the wash filter.
  // Windows keeps the brush on lines and rings.
  if (WEBKIT) {
    for (const sel of ['#l-edges', '#l-enso']) world.querySelector(sel)?.removeAttribute('filter');
  }
  const FILTERED = WEBKIT ? ['#l-deco', '#l-wash'] : ['#l-deco', '#l-edges', '#l-wash', '#l-enso'];
  let restTimer = 0;
  const pauseFilters = () => {
    for (const sel of FILTERED) {
      const el = world.querySelector(sel);
      if (!el || el.dataset.filterPaused != null) continue;
      el.dataset.filterPaused = el.getAttribute('filter') || '';
      el.removeAttribute('filter');
    }
  };
  const resumeFilters = () => {
    for (const sel of FILTERED) {
      const el = world.querySelector(sel);
      if (!el || el.dataset.filterPaused == null) continue;
      const f = el.dataset.filterPaused;
      delete el.dataset.filterPaused;
      if (f) el.setAttribute('filter', f);
    }
  };
  const moving = () => {
    if (!svg.classList.contains('is-moving')) {
      svg.classList.add('is-moving');
      pauseFilters();
    }
    clearTimeout(restTimer);
    restTimer = setTimeout(() => {
      svg.classList.remove('is-moving');
      resumeFilters();
    }, 200);
  };
  /** Draws the current view now (inside an animation frame). */
  const write = () => {
    moving();
    world.setAttribute('transform', `translate(${v.tx} ${v.ty}) scale(${v.k})`);
    onView?.();
  };
  /** Draws the current view at the next frame: many mouse events in one frame draw once. */
  let queued = 0;
  const apply = () => {
    if (!queued)
      queued = requestAnimationFrame(() => {
        queued = 0;
        write();
      });
  };
  // Sizes in the SVG's own CSS pixels. With page zoom (text size in the browser version) these
  // differ from screen pixels by `z`, so pointer positions are divided by it.
  const size = () => ({ width: svg.clientWidth, height: svg.clientHeight });
  const screen = () => {
    const r = svg.getBoundingClientRect();
    return { r, z: r.width / (svg.clientWidth || r.width) || 1 };
  };
  let anim = null;
  let heading = null; // where a running animation ends
  /** Something else moves the tree now: a running animation ends where it is. */
  const stopAnim = () => {
    cancelAnimationFrame(anim);
    heading = null;
  };

  const animateTo = (tx, ty, k) => {
    stopAnim();
    stopPan();
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      Object.assign(v, { tx, ty, k });
      apply();
      return;
    }
    heading = { tx, ty, k };
    stopZoom();
    const from = { ...v };
    const t0 = performance.now();
    const step = (now) => {
      const t = Math.min(1, (now - t0) / 380);
      const e = 1 - Math.pow(1 - t, 3);
      v.tx = from.tx + (tx - from.tx) * e;
      v.ty = from.ty + (ty - from.ty) * e;
      v.k = from.k + (k - from.k) * e;
      write();
      if (t < 1) anim = requestAnimationFrame(step);
      else heading = null;
    };
    anim = requestAnimationFrame(step);
  };

  const clampK = (k) => Math.min(2.5, Math.max(0.25, k));
  const zoomAt = (factor, cx, cy, now = false) => {
    const k = clampK(v.k * factor);
    const f = k / v.k;
    v.tx = cx - (cx - v.tx) * f;
    v.ty = cy - (cy - v.ty) * f;
    v.k = k;
    now ? write() : apply();
  };

  // Mouse-wheel notches and the + / − buttons glide to the new size over a few frames (each
  // notch adds to where it's heading) instead of jumping a whole step at once.
  let goal = null; // { k, x, y }: the size heading for, and the point that stays put
  let glide = 0;
  let glideAt = 0; // when the last glide frame was drawn
  const stopZoom = () => {
    cancelAnimationFrame(glide);
    glide = 0;
    glideAt = 0;
    goal = null;
  };
  const glideStep = (now) => {
    glide = 0;
    if (!goal) return;
    // the same speed however fast frames come: about 70% of the way every 50 ms
    const dt = Math.min(250, Math.max(1, now - (glideAt || now - 16.7)));
    glideAt = now;
    const f = goal.k / v.k;
    const done = Math.abs(f - 1) < 0.003;
    zoomAt(done ? f : Math.pow(f, 1 - Math.pow(0.3, dt / 50)), goal.x, goal.y, true);
    if (done) (goal = null), (glideAt = 0);
    else glide = requestAnimationFrame(glideStep);
  };
  const smoothZoom = (factor, cx, cy) => {
    stopAnim();
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return zoomAt(factor, cx, cy);
    goal = { k: clampK((goal ? goal.k : v.k) * factor), x: cx, y: cy };
    if (!glide) glide = requestAnimationFrame(glideStep);
  };

  // Arrow keys: the tree glides while a key is held, picking up speed and slowing to a stop, and
  // two keys together go diagonally. The middle of the screen never leaves the family.
  const PAN_SPEED = 950; // pixels a second
  const pan = { x: 0, y: 0, vx: 0, vy: 0, frame: 0, at: 0 };
  const stopPan = () => {
    cancelAnimationFrame(pan.frame);
    Object.assign(pan, { x: 0, y: 0, vx: 0, vy: 0, frame: 0, at: 0 });
  };
  const panStep = (now) => {
    const dt = Math.min(50, Math.max(1, now - (pan.at || now - 16.7)));
    pan.at = now;
    const ease = matchMedia('(prefers-reduced-motion: reduce)').matches ? 1 : 1 - Math.exp(-dt / 80);
    const both = pan.x && pan.y ? Math.SQRT1_2 : 1;
    pan.vx += (pan.x * both * PAN_SPEED - pan.vx) * ease;
    pan.vy += (pan.y * both * PAN_SPEED - pan.vy) * ease;
    const { width, height } = size();
    const b = bounds?.();
    // the tree point in the middle, moved along one direction but not past the family's edge
    const go = (mid, step, lo, hi) => (step > 0 ? Math.min(mid + step, Math.max(mid, hi)) : Math.max(mid + step, Math.min(mid, lo)));
    const cx = (width / 2 - v.tx) / v.k;
    const cy = (height / 2 - v.ty) / v.k;
    const sx = ((pan.vx / v.k) * dt) / 1000;
    const sy = ((pan.vy / v.k) * dt) / 1000;
    v.tx = width / 2 - (b ? go(cx, sx, b.x0, b.x1) : cx + sx) * v.k;
    v.ty = height / 2 - (b ? go(cy, sy, b.y0, b.y1) : cy + sy) * v.k;
    write();
    if (pan.x || pan.y || Math.hypot(pan.vx, pan.vy) > 8) pan.frame = requestAnimationFrame(panStep);
    else stopPan();
  };

  const MAC = /Mac|iPhone|iPad/.test(`${navigator.platform || ''} ${navigator.userAgent || ''}`);
  svg.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const { r, z } = screen();
      // pinching a trackpad arrives as a wheel with Ctrl held. On a Mac a two-finger slide moves the
      // tree, as in Maps; elsewhere the mouse wheel zooms and a sideways scroll moves it
      const x = (e.clientX - r.left) / z;
      const y = (e.clientY - r.top) / z;
      // lines or pages (some mice) are turned into pixels
      const dy = e.deltaY * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1);
      if (e.ctrlKey) {
        // a trackpad pinch as a wheel with Ctrl. On Safari/WebKit the same pinch also fires
        // gesture events — while those own the pinch, ignore the wheel so it isn't applied twice
        if (MAC && gesturing) return;
        stopZoom();
        stopAnim();
        zoomAt(Math.exp(-dy * (MAC ? 0.01 : 0.006)), x, y);
      } else if (!MAC && Math.abs(dy) >= Math.abs(e.deltaX)) smoothZoom(Math.exp(-Math.max(-300, Math.min(300, dy)) * 0.0015), x, y);
      else {
        stopZoom();
        stopAnim();
        v.tx -= e.deltaX / z;
        if (MAC) v.ty -= e.deltaY / z;
        apply();
      }
    },
    { passive: false },
  );
  // the Mac app runs on Safari's engine, which reports a trackpad pinch as gesture events
  let pinch = 1;
  let gesturing = false;
  let gestureClear = 0;
  svg.addEventListener('gesturestart', (e) => {
    e.preventDefault();
    pinch = 1;
    gesturing = true;
    clearTimeout(gestureClear);
  });
  svg.addEventListener('gesturechange', (e) => {
    e.preventDefault();
    gesturing = true;
    stopZoom();
    stopAnim();
    const { r, z } = screen();
    zoomAt(e.scale / pinch, (e.clientX - r.left) / z, (e.clientY - r.top) / z);
    pinch = e.scale;
  });
  svg.addEventListener('gestureend', (e) => {
    e.preventDefault();
    // trailing ctrl+wheel events from the same pinch arrive just after gestureend
    clearTimeout(gestureClear);
    gestureClear = setTimeout(() => (gesturing = false), 120);
  });

  let drag = null;
  svg.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    stopZoom();
    stopPan();
    stopAnim();
    drag = { x: e.clientX, y: e.clientY, tx: v.tx, ty: v.ty, z: screen().z, moved: false, target: e.target };
    svg.setPointerCapture(e.pointerId);
  });
  svg.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    if (Math.abs(dx) + Math.abs(dy) > 4) drag.moved = true;
    if (drag.moved) {
      svg.classList.add('is-dragging');
      v.tx = drag.tx + dx / drag.z;
      v.ty = drag.ty + dy / drag.z;
      apply();
    }
  });
  const endDrag = (e) => {
    if (drag && !drag.moved && e?.type !== 'pointercancel') {
      const add = drag.target.closest?.('.add-family');
      if (add) onAddFamily?.(add.dataset.kind, add.dataset.id);
      const unfold = drag.target.closest?.('.unfold');
      if (unfold) onUnfold?.(unfold.dataset.id);
      const bud = drag.target.closest?.('.bud');
      if (bud) onBud?.(bud.dataset.union);
      const hit = drag.target.closest?.('.hit');
      if (hit) onTap(hit.dataset.id);
      // a click on a family line is not empty space: don’t clear Dad’s / Mum’s side
      const onLine = drag.target.closest?.('#l-edges');
      if (!add && !hit && !unfold && !bud && !onLine) onEmptyTap?.();
    }
    drag = null;
    svg.classList.remove('is-dragging');
  };
  svg.addEventListener('pointerup', endDrag);
  svg.addEventListener('pointercancel', endDrag);
  svg.addEventListener('dblclick', (e) => {
    const hit = e.target.closest?.('.hit');
    if (hit) onDoubleTap(hit.dataset.id);
  });
  svg.addEventListener('keydown', (e) => {
    const add = e.target.closest?.('.add-family');
    if (add && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      onAddFamily?.(add.dataset.kind, add.dataset.id);
    }
    const unfold = e.target.closest?.('.unfold');
    if (unfold && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      onUnfold?.(unfold.dataset.id);
    }
    const bud = e.target.closest?.('.bud');
    if (bud && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      onBud?.(bud.dataset.union);
    }
    const hit = e.target.closest?.('.hit');
    if (hit && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      onTap(hit.dataset.id);
    }
  });

  // When the tree's area changes size (window resized, details panel opened or closed), the spot
  // that was in the middle stays in the middle, at the same size: nothing jumps or zooms out.
  let lastSize = null;
  let fitAt = -1e9;
  let fitPos = null;
  const moveBy = (px, py) => {
    if (heading) {
      cancelAnimationFrame(anim);
      Object.assign(v, heading);
      heading = null;
    }
    v.tx += px;
    v.ty += py;
    apply();
  };
  if (window.ResizeObserver)
    new ResizeObserver(() => {
      const s = size();
      if (!s.width || !s.height) return; // hidden (the welcome page): keep the last size
      // right after the tree was framed (opening it, as the window is still settling) it is framed again
      if (lastSize && fitPos && performance.now() - fitAt < 1500) api.fit(fitPos);
      else if (lastSize) moveBy((s.width - lastSize.width) / 2, (s.height - lastSize.height) / 2);
      lastSize = s;
    }).observe(svg);

  const api = {
    centerOn(x, y, k = v.k, instant = false) {
      const r = size();
      const tx = r.width / 2 - x * k;
      const ty = r.height / 2 - y * k;
      if (instant) {
        stopZoom();
        stopPan();
        stopAnim();
        Object.assign(v, { tx, ty, k });
        apply();
      } else animateTo(tx, ty, k);
    },
    /** Frames everyone. `focus` ({x, y}): when everyone would only fit too small to read,
     *  that person is shown in the middle at a readable size instead. */
    fit(pos, focus = null) {
      if (!pos.size) return;
      fitAt = performance.now();
      fitPos = pos;
      const xs = [...pos.values()].map((p) => p.x);
      const ys = [...pos.values()].map((p) => p.y);
      const r = size();
      const w = Math.max(...xs) - Math.min(...xs) + 200;
      const h = Math.max(...ys) - Math.min(...ys) + 160;
      // keep clear of the filter buttons and colour key at the top, and the Key button at the bottom
      const { r: box, z } = screen();
      const bars = [...document.querySelectorAll('.stage-top > *')].filter((e) => !e.hidden && e.offsetParent);
      const top = Math.max(0, ...bars.map((e) => (e.getBoundingClientRect().bottom - box.top) / z)) + 6;
      const usable = r.height - 70 - top;
      // the zoom buttons and overview map stand at the right: keep the family left of them
      const rightChrome = [...document.querySelectorAll('.stage .zoom, .stage .minimap')].filter((e) => !e.hidden && e.offsetParent);
      const right = rightChrome.length
        ? Math.max(...rightChrome.map((e) => (box.right - e.getBoundingClientRect().left) / z)) + 8
        : 0;
      const wide = right && r.width - right > r.width * 0.75 ? r.width - right : r.width;
      const k = Math.min(1.2, Math.max(0.25, Math.min(wide / w, usable / h)));
      if (focus && k < 0.45) return api.centerOn(focus.x, focus.y, 0.7);
      const cx = (Math.max(...xs) + Math.min(...xs)) / 2;
      const cy = (Math.max(...ys) + Math.min(...ys)) / 2;
      const tx = wide / 2 - cx * k;
      const ty = top + usable / 2 + 20 - cy * k;
      animateTo(tx, ty, k);
    },
    /** Moves the tree by (dx, dy) tree units at once, keeping the size: used when the layout
     *  changes, so the person someone is looking at stays where they were on screen. */
    shift(dx, dy) {
      moveBy(dx * (heading ? heading.k : v.k), dy * (heading ? heading.k : v.k));
    },
    /** Glides the view while (x, y) isn't (0, 0): -1, 0 or 1 each way. (0, 0) slows to a stop. */
    pan(x, y) {
      if (pan.x === x && pan.y === y) return;
      if (x || y) stopAnim();
      pan.x = x;
      pan.y = y;
      if (!pan.frame) pan.frame = requestAnimationFrame(panStep);
    },
    zoom(f) {
      const r = size();
      smoothZoom(f, r.width / 2, r.height / 2);
    },
    get k() {
      return v.k;
    },
    /** Where a tree point currently sits, in the SVG's own pixels. */
    /** The current view: { tx, ty, k, width, height } (where an animation is heading, if one runs). */
    view() {
      return { ...(heading || v), ...size() };
    },
    toView(x, y) {
      return { x: v.tx + x * v.k, y: v.ty + y * v.k, ...size() };
    },
  };
  return api;
}
