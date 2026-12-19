// Draws the family in sumi ink: brush circles for people, brushed lines for family ties,
// a red seal on whoever is selected. Also handles pan and zoom.

import { S, P, shortName, initial, linksOfUnion } from './model.js';

export const INK = { p: '#1E1B17', m: '#2B4A6F', c: '#6B4A2B', in: '#8C867B' };
export const SEAL = '#B8321E';
const R = 33;

export const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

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

/**
 * ctx: { pos: Map, selfId, selectedId, path: [ids], sides: Map }
 * Returns nothing; writes into the layer groups inside `world`.
 */
export function drawTree(world, ctx) {
  const { pos, selfId, selectedId, sides } = ctx;
  const onPath = new Set(ctx.path || []);
  const focus = onPath.size > 1;
  const side = (id) => sides.get(id) || 'in';

  const edges = [];
  const ties = [];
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
      const on = onPath.has(ia) && onPath.has(ib);
      const color = on ? '#1E1B17' : INK[side(ia) === 'in' ? side(ib) : side(ia)];
      const dash = u.status === 'divorced' || u.status === 'separated' ? '8 6' : u.status === 'engaged' ? '2 5' : 'none';
      const op = focus && !on ? 0.25 : 0.85;
      const w = on ? 2.2 : 1.4;
      const span = b.x - a.x;
      if (Math.abs(a.y - b.y) < 1 && span <= 140) {
        for (const dy of [-3, 3])
          edges.push(`<path d="M${a.x + R} ${a.y + dy}H${b.x - R}" stroke="${color}" stroke-width="${w}" stroke-dasharray="${dash}" opacity="${op}" stroke-linecap="round"/>`);
      } else {
        // partners not side by side: a low arc beneath the row
        for (const dy of [0, 5])
          edges.push(`<path d="M${a.x} ${a.y + R + dy}Q${(a.x + b.x) / 2} ${a.y + R + 46 + dy} ${b.x} ${b.y + R + dy}" fill="none" stroke="${color}" stroke-width="${w}" stroke-dasharray="${dash}" opacity="${op}"/>`);
      }
    }
    if (!kids.length) continue;
    // where children's lines start
    let sx;
    let sy;
    if (ps.length === 2) {
      const [a, b] = ps.map((p) => pos.get(p));
      const adjacent = Math.abs(a.y - b.y) < 1 && Math.abs(a.x - b.x) <= 140;
      sx = (a.x + b.x) / 2;
      sy = adjacent ? a.y + 4 : a.y + R + 30;
    } else if (ps.length === 1) {
      const a = pos.get(ps[0]);
      sx = a.x;
      sy = a.y + R;
    } else {
      // no parents recorded: a small tie above the siblings
      const xs = kids.map((l) => pos.get(l.child).x);
      const y = pos.get(kids[0].child).y - R - 16;
      if (kids.length > 1)
        ties.push(`<path d="M${Math.min(...xs)} ${y}H${Math.max(...xs)}" stroke="#8C867B" stroke-width="1.4" stroke-dasharray="3 5"/>`);
      for (const x of xs) ties.push(`<path d="M${x} ${y}V${y + 10}" stroke="#8C867B" stroke-width="1.4"/>`);
      continue;
    }
    for (const l of kids) {
      const c = pos.get(l.child);
      const ty = c.y - R;
      const on = onPath.has(l.child) && ps.some((p) => onPath.has(p));
      const color = on ? '#1E1B17' : INK[side(l.child)];
      const dash = l.type === 'adopted' ? '9 7' : l.type === 'step' || l.type === 'foster' || l.type === 'guardian' ? '2 6' : 'none';
      const op = focus && !on ? 0.25 : on ? 1 : 0.6;
      const w = on ? 4.2 : 1.7;
      const h = Math.max(40, (ty - sy) * 0.55);
      const d = `M${sx} ${sy}C${sx} ${sy + h} ${c.x} ${ty - h} ${c.x} ${ty}`;
      const d2 = `M${sx + 2} ${sy + 8}C${sx + 6} ${sy + h} ${c.x + 3} ${ty - h + 10} ${c.x + 1} ${ty - 6}`;
      edges.push(`<path d="${d}" fill="none" stroke="${color}" stroke-width="${w}" stroke-linecap="round" stroke-dasharray="${dash}" opacity="${op}"/>`);
      edges.push(`<path d="${d2}" fill="none" stroke="${color}" stroke-width="${on ? 1.6 : 0.7}" stroke-linecap="round" opacity="${focus && !on ? 0.12 : 0.5}"/>`);
    }
  }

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
    const dim = focus && !onPath.has(id);
    const op = dim ? 0.38 : 1;
    const dec = p.living === false;
    const a0 = hash(id) % 360;
    washes.push(`<circle cx="${x}" cy="${y}" r="29" fill="${ink}" opacity="${(dec ? 0.05 : 0.1) * op}"/>`);
    if (p.hasPhoto && S.photos[id]) {
      photos.push(
        `<clipPath id="clip${i}"><circle cx="${x}" cy="${y}" r="27"/></clipPath>` +
          `<image href="${S.photos[id]}" x="${x - 27}" y="${y - 27}" width="54" height="54" clip-path="url(#clip${i})" preserveAspectRatio="xMidYMid slice" opacity="${op * (dec ? 0.6 : 1)}"/>`,
      );
    } else {
      labels.push(`<text class="t-init" x="${x}" y="${y + 9}" fill="${ink}" opacity="${op}">${esc(initial(p))}</text>`);
    }
    const stroke = self ? SEAL : ink;
    const ew = self || sel ? 5.5 : 4;
    ensos.push(
      `<path d="${arc(x, y, 31, a0, 328)}" fill="none" stroke="${stroke}" stroke-width="${ew}" stroke-linecap="round" stroke-dasharray="${dec ? '14 7' : 'none'}" opacity="${op}"/>` +
        `<path d="${arc(x, y, 27, a0 + 40, 200)}" fill="none" stroke="${stroke}" stroke-width="1.6" stroke-linecap="round" opacity="${0.6 * op}"/>`,
    );
    labels.push(`<text class="t-name" x="${x}" y="${y + 56}" opacity="${op}">${esc(shortName(p))}</text>`);
    if (sel && !self) {
      seals.push(
        `<g transform="rotate(-6 ${x + 30} ${y - 34})"><rect x="${x + 20}" y="${y - 44}" width="20" height="20" rx="2" fill="${SEAL}"/>` +
          `<text class="t-seal" x="${x + 30}" y="${y - 30}">${esc(initial(p))}</text></g>`,
      );
    }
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
  world.querySelector('#l-seals').innerHTML = seals.join('');
  world.querySelector('#l-hits').innerHTML = hits.join('');
}

/* ---------------- pan & zoom ---------------- */

export function makeViewport(svg, world, { onTap, onDoubleTap }) {
  const v = { tx: 0, ty: 0, k: 1 };
  const apply = () => world.setAttribute('transform', `translate(${v.tx} ${v.ty}) scale(${v.k})`);
  // Sizes in the SVG's own CSS pixels. With page zoom (text size in the browser version) these
  // differ from screen pixels by `z`, so pointer positions are divided by it.
  const size = () => ({ width: svg.clientWidth, height: svg.clientHeight });
  const screen = () => {
    const r = svg.getBoundingClientRect();
    return { r, z: r.width / (svg.clientWidth || r.width) || 1 };
  };
  let anim = null;

  const animateTo = (tx, ty, k) => {
    cancelAnimationFrame(anim);
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      Object.assign(v, { tx, ty, k });
      apply();
      return;
    }
    const from = { ...v };
    const t0 = performance.now();
    const step = (now) => {
      const t = Math.min(1, (now - t0) / 380);
      const e = 1 - Math.pow(1 - t, 3);
      v.tx = from.tx + (tx - from.tx) * e;
      v.ty = from.ty + (ty - from.ty) * e;
      v.k = from.k + (k - from.k) * e;
      apply();
      if (t < 1) anim = requestAnimationFrame(step);
    };
    anim = requestAnimationFrame(step);
  };

  const zoomAt = (factor, cx, cy) => {
    const k = Math.min(2.5, Math.max(0.25, v.k * factor));
    const f = k / v.k;
    v.tx = cx - (cx - v.tx) * f;
    v.ty = cy - (cy - v.ty) * f;
    v.k = k;
    apply();
  };

  svg.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const { r, z } = screen();
      if (e.ctrlKey || Math.abs(e.deltaY) >= Math.abs(e.deltaX)) zoomAt(Math.exp(-e.deltaY * 0.0015), (e.clientX - r.left) / z, (e.clientY - r.top) / z);
      else {
        v.tx -= e.deltaX / z;
        apply();
      }
    },
    { passive: false },
  );

  let drag = null;
  svg.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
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
  svg.addEventListener('pointerup', () => {
    if (drag && !drag.moved) {
      const hit = drag.target.closest?.('.hit');
      if (hit) onTap(hit.dataset.id);
    }
    drag = null;
    svg.classList.remove('is-dragging');
  });
  svg.addEventListener('dblclick', (e) => {
    const hit = e.target.closest?.('.hit');
    if (hit) onDoubleTap(hit.dataset.id);
  });
  svg.addEventListener('keydown', (e) => {
    const hit = e.target.closest?.('.hit');
    if (hit && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      onTap(hit.dataset.id);
    }
  });

  return {
    centerOn(x, y, k = v.k, instant = false) {
      const r = size();
      const tx = r.width / 2 - x * k;
      const ty = r.height / 2 - y * k;
      if (instant) {
        Object.assign(v, { tx, ty, k });
        apply();
      } else animateTo(tx, ty, k);
    },
    fit(pos) {
      if (!pos.size) return;
      const xs = [...pos.values()].map((p) => p.x);
      const ys = [...pos.values()].map((p) => p.y);
      const r = size();
      const w = Math.max(...xs) - Math.min(...xs) + 200;
      const h = Math.max(...ys) - Math.min(...ys) + 160;
      const usable = r.height - 70; // keep clear of the Key button at the bottom
      const k = Math.min(1.2, Math.max(0.25, Math.min(r.width / w, usable / h)));
      const cx = (Math.max(...xs) + Math.min(...xs)) / 2;
      const cy = (Math.max(...ys) + Math.min(...ys)) / 2;
      // centre in the area above the legend
      const tx = r.width / 2 - cx * k;
      const ty = usable / 2 + 20 - cy * k;
      animateTo(tx, ty, k);
    },
    zoom(f) {
      const r = size();
      zoomAt(f, r.width / 2, r.height / 2);
    },
    get k() {
      return v.k;
    },
    /** Where a tree point currently sits, in the SVG's own pixels. */
    toView(x, y) {
      return { x: v.tx + x * v.k, y: v.ty + y * v.k, ...size() };
    },
  };
}
