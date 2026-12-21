// Photos and voice recordings for each person.
//
// Their details (caption, date, who) live in the `media` rows like any other data, so they save,
// undo and merge normally. The bytes are stored apart and only fetched when shown. Photos are
// resized to at most 2000 px. Recordings can be any audio file, or recorded here.
// None of this goes into the everyday family file; "Share with photos & recordings" makes a
// bigger file that includes it.

import { S, P, mutate, uid, fullName, shortName } from './model.js';
import { api } from './store.js';
import { esc } from './tree.js';
import { cropPhoto } from './crop.js';

const MAX_SIDE = 2000;
const MAX_BYTES = 60 * 1024 * 1024;
const AUDIO_TYPES = { mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', ogg: 'audio/ogg', opus: 'audio/ogg', oga: 'audio/ogg', webm: 'audio/webm', amr: 'audio/amr', flac: 'audio/flac' };

const urls = new Map(); // media id → object URL (cached while the app is open)

/** An object URL for a stored photo or recording. */
export async function mediaUrl(id) {
  if (urls.has(id)) return urls.get(id);
  const buf = await api.getMedia(id);
  const url = URL.createObjectURL(new Blob([buf], { type: S.media[id]?.mime || '' }));
  urls.set(id, url);
  return url;
}

export const mediaOf = (personId, kind) =>
  Object.values(S.media)
    .filter((m) => m.person === personId && (!kind || m.kind === kind))
    .sort((a, b) => (a.added || 0) - (b.added || 0));

export function formatBytes(n) {
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  return `${(n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}
const formatSecs = (s) => (s ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}` : '');
export const totalMediaBytes = () => Object.values(S.media).reduce((n, m) => n + (m.size || 0), 0);

/* ---------------- the panel section ---------------- */

export function mediaSection(personId) {
  const photos = mediaOf(personId, 'photo');
  const audio = mediaOf(personId, 'audio');
  const counts = [photos.length && `${photos.length} photo${photos.length === 1 ? '' : 's'}`, audio.length && `${audio.length} recording${audio.length === 1 ? '' : 's'}`]
    .filter(Boolean)
    .join(' · ');
  return `
  <details class="media-sec"${photos.length || audio.length ? ' open' : ''}>
    <summary>Photos &amp; recordings ${counts ? `<small>${counts}</small>` : '<small>none yet</small>'}</summary>
    <div class="media-grid">
      ${photos
        .map(
          (m) => `<button type="button" class="m-tile" data-view="${esc(m.id)}" title="${esc(m.caption || 'Photo')}">
            <img data-media="${esc(m.id)}" alt="${esc(m.caption || `Photo of ${shortName(P(personId))}`)}">
            ${m.caption || m.date ? `<span>${esc([m.caption, m.date].filter(Boolean).join(' · '))}</span>` : ''}
          </button>`,
        )
        .join('')}
      <button type="button" class="m-add" data-act="add-photos"><b>+</b> Add photos</button>
    </div>
    <ul class="rec-list">
      ${audio
        .map(
          (m) => `<li data-rec="${esc(m.id)}">
            <button type="button" class="rec-play" data-play="${esc(m.id)}" aria-label="Play ${esc(m.caption || 'recording')}">▶</button>
            <div class="rec-main">
              <input class="rec-title" data-caption="${esc(m.id)}" value="${esc(m.caption || '')}" placeholder="What is it about?" aria-label="Recording title">
              <span class="rec-meta">${esc([m.date, formatSecs(m.secs), m.recorded ? 'recorded here' : ''].filter(Boolean).join(' · '))}</span>
              <div class="rec-player" hidden></div>
            </div>
            <button type="button" class="text-btn danger" data-remove-media="${esc(m.id)}" aria-label="Remove recording">Remove</button>
          </li>`,
        )
        .join('')}
    </ul>
    <div class="rec-actions">
      <button type="button" class="btn small" data-act="record"><span class="rec-dot" aria-hidden="true"></span> Record a voice note</button>
      <button type="button" class="btn small" data-act="add-audio">Add a voice file…</button>
    </div>
    <p class="fine">Kept on this computer and in full backups. Shared only with “Share with photos &amp; recordings”.</p>
    <input type="file" accept="image/*" multiple hidden data-photos-input>
    <input type="file" accept="audio/*,.mp3,.m4a,.aac,.wav,.ogg,.opus,.oga,.webm,.amr,.flac" multiple hidden data-audio-input>
  </details>`;
}

/** Wires up the section. `ctx.onChange(structural)` redraws; `ctx.toast(msg, isError)`. */
export function bindMedia(el, personId, ctx) {
  const sec = el.querySelector('.media-sec');
  if (!sec) return;
  // thumbnails load after the panel is shown
  sec.querySelectorAll('img[data-media]').forEach(async (img) => {
    try {
      img.src = await mediaUrl(img.dataset.media);
    } catch {
      img.closest('.m-tile')?.classList.add('missing');
    }
  });
  const photosIn = sec.querySelector('[data-photos-input]');
  const audioIn = sec.querySelector('[data-audio-input]');
  sec.querySelector('[data-act="add-photos"]').addEventListener('click', () => photosIn.click());
  sec.querySelector('[data-act="add-audio"]').addEventListener('click', () => audioIn.click());
  photosIn.addEventListener('change', async () => {
    const files = [...photosIn.files];
    photosIn.value = '';
    if (files.length) await addPhotos(personId, files, ctx);
  });
  audioIn.addEventListener('change', async () => {
    const files = [...audioIn.files];
    audioIn.value = '';
    if (files.length) await addAudioFiles(personId, files, ctx);
  });
  sec.querySelector('[data-act="record"]').addEventListener('click', () => openRecorder(personId, ctx));
  sec.querySelectorAll('[data-view]').forEach((b) => b.addEventListener('click', () => openViewer(personId, b.dataset.view, ctx)));
  sec.querySelectorAll('[data-play]').forEach((b) =>
    b.addEventListener('click', async () => {
      const li = b.closest('li');
      const box = li.querySelector('.rec-player');
      b.disabled = true;
      try {
        const a = document.createElement('audio');
        a.controls = true;
        a.src = await mediaUrl(b.dataset.play);
        box.replaceChildren(a);
        box.hidden = false;
        b.hidden = true;
        await a.play().catch(() => {});
      } catch (e) {
        ctx.toast(`Couldn’t play it: ${e?.message || e}`, true);
        b.disabled = false;
      }
    }),
  );
  sec.querySelectorAll('[data-caption]').forEach((inp) =>
    inp.addEventListener('input', () => {
      const id = inp.dataset.caption;
      mutate((s) => (s.media[id].caption = inp.value), { key: `${id}.caption` });
      ctx.onChange(false);
    }),
  );
  sec.querySelectorAll('[data-remove-media]').forEach((b) =>
    b.addEventListener('click', async () => {
      const m = S.media[b.dataset.removeMedia];
      if (!(await ctx.confirm(`Remove the recording “${m.caption || 'untitled'}”? You can undo this with ${/Mac|iPhone|iPad/.test(`${navigator.platform || ''} ${navigator.userAgent || ''}`) ? '⌘' : 'Ctrl'}+Z.`, 'Remove'))) return;
      mutate((s) => delete s.media[m.id]);
      ctx.onChange(true);
    }),
  );
}

/* ---------------- adding ---------------- */

/** Decodes and resizes a picked image. Returns { blob, w, h } or throws (e.g. HEIC on Windows). */
async function preparePhoto(file) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k);
  c.height = Math.round(bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close?.();
  const blob = await new Promise((res) => c.toBlob(res, 'image/jpeg', 0.86));
  return { blob, w: c.width, h: c.height };
}

async function addPhotos(personId, files, ctx) {
  const added = [];
  const failed = [];
  ctx.toast(`Adding ${files.length} photo${files.length === 1 ? '' : 's'}…`);
  for (const f of files) {
    try {
      const { blob, w, h } = await preparePhoto(f);
      const id = uid();
      await api.putMedia(id, 'image/jpeg', new Uint8Array(await blob.arrayBuffer()));
      added.push({ id, person: personId, kind: 'photo', mime: 'image/jpeg', caption: '', date: '', added: Date.now() + added.length, w, h, size: blob.size });
    } catch {
      failed.push(f.name);
    }
  }
  if (added.length) {
    let profile = null;
    mutate((s) => {
      for (const m of added) {
        s.media[m.id] = m;
      }
    });
    // no profile photo yet: use the first one
    if (!P(personId).hasPhoto) profile = added[0].id;
    if (profile) await makeProfile(personId, profile);
    ctx.onChange(true);
  }
  if (failed.length)
    ctx.toast(
      `Couldn’t read ${failed.join(', ')}. iPhone photos (HEIC) may need to be shared as JPEG first (Photos → Share → Options → Most Compatible).`,
      true,
    );
  else ctx.toast(`Added ${added.length} photo${added.length === 1 ? '' : 's'}`);
}

/** How long a recording is, read by the browser (0 if it can't tell). */
function audioSeconds(blob) {
  return new Promise((res) => {
    const a = new Audio();
    const u = URL.createObjectURL(blob);
    const done = (v) => {
      URL.revokeObjectURL(u);
      res(Number.isFinite(v) ? Math.round(v) : 0);
    };
    a.onloadedmetadata = () => done(a.duration);
    a.onerror = () => done(0);
    setTimeout(() => done(0), 4000);
    a.preload = 'metadata';
    a.src = u;
  });
}

async function addAudioFiles(personId, files, ctx) {
  const added = [];
  const failed = [];
  for (const f of files) {
    if (f.size > MAX_BYTES) {
      failed.push(`${f.name} (over 60 MB)`);
      continue;
    }
    try {
      const ext = (f.name.split('.').pop() || '').toLowerCase();
      const mime = f.type || AUDIO_TYPES[ext] || 'audio/mpeg';
      const id = uid();
      await api.putMedia(id, mime, new Uint8Array(await f.arrayBuffer()));
      added.push({
        id,
        person: personId,
        kind: 'audio',
        mime,
        caption: f.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' '),
        date: f.lastModified ? new Date(f.lastModified).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '',
        added: Date.now() + added.length,
        size: f.size,
        secs: await audioSeconds(f),
      });
    } catch (e) {
      failed.push(f.name);
    }
  }
  if (added.length) {
    mutate((s) => added.forEach((m) => (s.media[m.id] = m)));
    ctx.onChange(true);
    ctx.toast(`Added ${added.length} recording${added.length === 1 ? '' : 's'}`);
  }
  if (failed.length) ctx.toast(`Couldn’t add ${failed.join(', ')}`, true);
}

/**
 * Uses a stored photo as the person's profile photo (a small copy, which family files carry).
 * `crop`: let them place it in the round frame first; resolves false if they cancel.
 */
async function makeProfile(personId, mediaId, crop = false) {
  const blob = new Blob([await api.getMedia(mediaId)], { type: 'image/jpeg' });
  if (crop) {
    const url = await cropPhoto(blob, { title: `Photo of ${esc(shortName(P(personId)))}` });
    if (!url) return false;
    mutate((s) => {
      s.photos[personId] = url;
      s.people[personId].hasPhoto = true;
    });
    return true;
  }
  const bmp = await createImageBitmap(blob);
  const k = Math.min(1, 480 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k);
  c.height = Math.round(bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  const url = c.toDataURL('image/jpeg', 0.85);
  mutate((s) => {
    s.photos[personId] = url;
    s.people[personId].hasPhoto = true;
  });
  return true;
}

/* ---------------- photo viewer ---------------- */

function openViewer(personId, startId, ctx) {
  const d = document.querySelector('#viewer-dialog');
  let list = mediaOf(personId, 'photo');
  let i = Math.max(0, list.findIndex((m) => m.id === startId));
  const draw = async () => {
    list = mediaOf(personId, 'photo');
    if (!list.length) return d.close();
    i = Math.min(i, list.length - 1);
    const m = list[i];
    d.innerHTML = `
      <div class="viewer">
        <div class="v-top">
          <b>${esc(fullName(P(personId)))}</b><span>${i + 1} of ${list.length}</span>
          <button type="button" class="icon-btn v-close" data-v="close" aria-label="Close">✕</button>
        </div>
        <div class="v-stage">
          <button type="button" class="v-nav" data-v="prev" aria-label="Previous photo"${list.length < 2 ? ' hidden' : ''}>‹</button>
          <img class="v-img" alt="${esc(m.caption || 'Photo')}">
          <button type="button" class="v-nav" data-v="next" aria-label="Next photo"${list.length < 2 ? ' hidden' : ''}>›</button>
        </div>
        <div class="v-info">
          <div class="fld"><label for="v-cap">Caption</label><input id="v-cap" value="${esc(m.caption || '')}" placeholder="Who, where, what happened"></div>
          <div class="fld"><label for="v-date">When</label><input id="v-date" value="${esc(m.date || '')}" placeholder="e.g. 1968, or Pongal 1975"></div>
          <div class="v-actions">
            <button type="button" class="btn small" data-v="profile">Use as profile photo</button>
            <button type="button" class="text-btn danger" data-v="remove">Remove photo</button>
          </div>
        </div>
      </div>`;
    try {
      d.querySelector('.v-img').src = await mediaUrl(m.id);
    } catch {
      d.querySelector('.v-img').alt = 'This photo is missing';
    }
    const save = (field, input) =>
      input.addEventListener('input', () => {
        mutate((s) => (s.media[m.id][field] = input.value), { key: `${m.id}.${field}` });
        ctx.onChange(false);
      });
    save('caption', d.querySelector('#v-cap'));
    save('date', d.querySelector('#v-date'));
  };
  d.onclick = async (e) => {
    const act = e.target.closest('[data-v]')?.dataset.v;
    if (e.target === d || act === 'close') return d.close();
    if (act === 'prev') (i = (i - 1 + list.length) % list.length), draw();
    if (act === 'next') (i = (i + 1) % list.length), draw();
    if (act === 'profile') {
      if (await makeProfile(personId, list[i].id, true)) {
        ctx.toast('Profile photo changed');
        ctx.onChange(true);
      }
    }
    if (act === 'remove') {
      const m = list[i];
      mutate((s) => delete s.media[m.id]);
      ctx.toast(`Photo removed. ${/Mac|iPhone|iPad/.test(`${navigator.platform || ''} ${navigator.userAgent || ''}`) ? '⌘' : 'Ctrl'}+Z brings it back.`);
      draw();
    }
  };
  d.onkeydown = (e) => {
    if (e.target.tagName === 'INPUT') return;
    if (e.key === 'ArrowLeft') (i = (i - 1 + list.length) % list.length), draw();
    if (e.key === 'ArrowRight') (i = (i + 1) % list.length), draw();
  };
  d.addEventListener('close', () => ctx.onChange(true), { once: true });
  draw();
  d.showModal();
}

/* ---------------- recording ---------------- */

function openRecorder(personId, ctx) {
  const d = document.querySelector('#record-dialog');
  let rec = null;
  let stream = null;
  let chunks = [];
  let blob = null;
  let started = 0;
  let timer = null;
  let secs = 0;
  const mime = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm'].find((t) => window.MediaRecorder?.isTypeSupported?.(t)) || '';
  d.innerHTML = `
    <form method="dialog" class="recorder">
      <h2 id="record-title">Record a voice note <span>for ${esc(shortName(P(personId)))}</span></h2>
      <p class="hint">A story, a song, how they say your name. Hold the computer close to whoever is speaking.</p>
      <div class="r-stage">
        <button type="button" class="r-btn" data-r="toggle" aria-label="Start recording"><span></span></button>
        <div class="r-time" aria-live="polite">0:00</div>
        <div class="r-status">Press the red button to start</div>
      </div>
      <div class="r-review" hidden>
        <audio controls></audio>
        <div class="fld"><label for="r-title">Title</label><input id="r-title" placeholder="e.g. Paati’s story about the village"></div>
      </div>
      <div class="actions">
        <button class="btn" value="cancel">Cancel</button>
        <button class="btn primary" value="save" data-r="save" disabled>Save recording</button>
      </div>
    </form>`;
  const $ = (s) => d.querySelector(s);
  const stop = () => {
    clearInterval(timer);
    if (rec?.state === 'recording') rec.stop();
    stream?.getTracks().forEach((t) => t.stop());
  };
  $('[data-r="toggle"]').addEventListener('click', async () => {
    if (rec?.state === 'recording') {
      stop();
      return;
    }
    if (!window.MediaRecorder) return ctx.toast('Recording isn’t available here. Use “Add a voice file” instead.', true);
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      $('.r-status').textContent = 'No microphone, or permission was refused. Check the computer’s microphone settings, then try again.';
      return;
    }
    chunks = [];
    rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    rec.onstop = () => {
      secs = Math.max(1, Math.round((Date.now() - started) / 1000));
      blob = new Blob(chunks, { type: (rec.mimeType || mime || 'audio/webm').split(';')[0] });
      $('.r-review').hidden = false;
      $('.r-review audio').src = URL.createObjectURL(blob);
      $('[data-r="save"]').disabled = false;
      $('.r-status').textContent = 'Listen back, give it a title, then save. Or press the button to record again.';
      d.querySelector('.r-btn').classList.remove('on');
      d.querySelector('.r-btn').setAttribute('aria-label', 'Record again');
      $('#r-title').focus();
    };
    rec.start(1000);
    started = Date.now();
    blob = null;
    $('[data-r="save"]').disabled = true;
    $('.r-review').hidden = true;
    d.querySelector('.r-btn').classList.add('on');
    d.querySelector('.r-btn').setAttribute('aria-label', 'Stop recording');
    $('.r-status').textContent = 'Recording… press again to stop';
    timer = setInterval(() => ($('.r-time').textContent = formatSecs(Math.max(1, (Date.now() - started) / 1000)) || '0:00'), 250);
  });
  d.addEventListener(
    'close',
    async () => {
      stop();
      if (d.returnValue !== 'save' || !blob) return;
      try {
        const id = uid();
        const type = blob.type || 'audio/webm';
        await api.putMedia(id, type, new Uint8Array(await blob.arrayBuffer()));
        const m = {
          id,
          person: personId,
          kind: 'audio',
          mime: type,
          caption: $('#r-title').value.trim() || 'Voice note',
          date: new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }),
          added: Date.now(),
          size: blob.size,
          secs,
          recorded: true,
        };
        mutate((s) => (s.media[id] = m));
        ctx.onChange(true);
        ctx.toast('Recording saved');
      } catch (e) {
        ctx.toast(`Couldn’t save the recording: ${e?.message || e}`, true);
      }
    },
    { once: true },
  );
  d.returnValue = '';
  d.showModal();
}
