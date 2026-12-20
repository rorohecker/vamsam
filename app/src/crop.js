// Crop & zoom: before a picture becomes someone's profile photo it is shown in the round frame
// it will be seen in. Drag to move it; zoom with the slider, the mouse wheel, a two-finger pinch
// or the + and − keys; arrow keys nudge it. The result is a square JPEG, `size` pixels across.

const VIEW = 300; // the frame, in CSS pixels
const MAX_ZOOM = 5;

/**
 * Lets the person place `blob` (an image file) in the frame. Resolves with a JPEG data URL,
 * or null if cancelled. Rejects if the image can't be read (HEIC on some systems, for example).
 */
export async function cropPhoto(blob, { title = 'Adjust the photo', size = 480 } = {}) {
  const bmp = await createImageBitmap(blob); // turns phone photos the right way up
  const d = dialog();
  d.innerHTML = `
    <form method="dialog" class="crop-form">
      <h2 id="crop-title">${title}</h2>
      <p class="hint">Drag to move it. Zoom to fit the face in the circle.</p>
      <div class="crop-view" tabindex="0" aria-label="Photo position: drag, or use the arrow keys; + and − zoom">
        <canvas></canvas><div class="crop-ring" aria-hidden="true"></div>
      </div>
      <label class="crop-zoom"><span aria-hidden="true">−</span>
        <input type="range" min="1" max="${MAX_ZOOM}" step="0.01" value="1" aria-label="Zoom">
        <span aria-hidden="true">+</span></label>
      <div class="actions">
        <button type="button" class="text-btn" data-crop="reset">Reset</button>
        <button class="btn" value="cancel">Cancel</button>
        <button class="btn primary" value="ok">Use photo</button>
      </div>
    </form>`;

  const view = d.querySelector('.crop-view');
  const canvas = d.querySelector('canvas');
  const slider = d.querySelector('input[type=range]');
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  canvas.width = canvas.height = Math.round(VIEW * dpr);
  const g = canvas.getContext('2d');

  // the picture's scale (frame pixels per image pixel) and where its top-left corner sits
  const cover = VIEW / Math.min(bmp.width, bmp.height);
  let zoom = 1;
  let x = 0;
  let y = 0;
  const scale = () => cover * zoom;
  /** Keeps the frame filled: the picture can't be dragged or zoomed out past its edges. */
  const clamp = () => {
    const s = scale();
    x = Math.min(0, Math.max(VIEW - bmp.width * s, x));
    y = Math.min(0, Math.max(VIEW - bmp.height * s, y));
  };
  const center = () => {
    zoom = 1;
    x = (VIEW - bmp.width * cover) / 2;
    y = (VIEW - bmp.height * cover) / 2;
  };
  const draw = () => {
    clamp();
    const s = scale();
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, VIEW, VIEW);
    g.imageSmoothingQuality = 'high';
    g.drawImage(bmp, x, y, bmp.width * s, bmp.height * s);
    slider.value = String(zoom);
  };
  /** Zooms to `z`, keeping the point (px, py) of the frame still. */
  const zoomTo = (z, px = VIEW / 2, py = VIEW / 2) => {
    const before = scale();
    zoom = Math.min(MAX_ZOOM, Math.max(1, z));
    const k = scale() / before;
    x = px - (px - x) * k;
    y = py - (py - y) * k;
    draw();
  };
  const local = (e) => {
    const r = view.getBoundingClientRect();
    const f = VIEW / r.width; // the frame may be drawn smaller on a narrow window
    return [(e.clientX - r.left) * f, (e.clientY - r.top) * f];
  };

  // dragging with one pointer, pinching with two
  const pointers = new Map();
  let pinch = null;
  view.addEventListener('pointerdown', (e) => {
    view.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, local(e));
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinch = { dist: Math.hypot(a[0] - b[0], a[1] - b[1]), zoom };
    }
  });
  view.addEventListener('pointermove', (e) => {
    const prev = pointers.get(e.pointerId);
    if (!prev) return;
    const now = local(e);
    pointers.set(e.pointerId, now);
    if (pinch && pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      zoomTo((pinch.zoom * Math.hypot(a[0] - b[0], a[1] - b[1])) / (pinch.dist || 1), (a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
    } else if (pointers.size === 1) {
      x += now[0] - prev[0];
      y += now[1] - prev[1];
      draw();
    }
  });
  const lift = (e) => {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = null;
  };
  view.addEventListener('pointerup', lift);
  view.addEventListener('pointercancel', lift);
  view.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      zoomTo(zoom * Math.exp(-e.deltaY * 0.002), ...local(e));
    },
    { passive: false },
  );
  view.addEventListener('keydown', (e) => {
    const step = e.shiftKey ? 30 : 8;
    const move = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[e.key];
    if (move) {
      e.preventDefault();
      x += move[0];
      y += move[1];
      draw();
    } else if (e.key === '+' || e.key === '=') {
      e.preventDefault();
      zoomTo(zoom * 1.15);
    } else if (e.key === '-' || e.key === '_') {
      e.preventDefault();
      zoomTo(zoom / 1.15);
    }
  });
  slider.addEventListener('input', () => zoomTo(+slider.value));
  d.querySelector('[data-crop="reset"]').addEventListener('click', () => {
    center();
    draw();
  });

  center();
  draw();
  d.returnValue = '';
  d.showModal();
  view.focus();
  const answer = await new Promise((res) => d.addEventListener('close', () => res(d.returnValue), { once: true }));
  if (answer !== 'ok') {
    bmp.close?.();
    return null;
  }
  // what the frame shows, from the full-size picture
  const s = scale();
  const side = VIEW / s; // in image pixels
  const outSize = Math.max(1, Math.round(Math.min(size, side)));
  const out = document.createElement('canvas');
  out.width = out.height = outSize;
  const og = out.getContext('2d');
  og.imageSmoothingQuality = 'high';
  og.drawImage(bmp, -x / s, -y / s, side, side, 0, 0, outSize, outSize);
  bmp.close?.();
  return out.toDataURL('image/jpeg', 0.85);
}

function dialog() {
  let d = document.getElementById('crop-dialog');
  if (!d) {
    d = document.createElement('dialog');
    d.id = 'crop-dialog';
    d.className = 'dlg small crop-dlg';
    d.setAttribute('aria-labelledby', 'crop-title');
    document.body.append(d);
  }
  return d;
}
