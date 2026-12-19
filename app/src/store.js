// Storage bridge. In the desktop app every call goes to Rust (SQLite files, one per tree).
// In a plain browser (UI preview, and a start on the future web/mobile version) the same
// API is backed by localStorage.

const T = window.__TAURI__;
export const isDesktop = !!(T && T.core && T.core.invoke);

const ROW_TABLES = ['people', 'unions', 'links', 'photos', 'meta', 'media'];
const FILTERS = [{ name: 'Vamsam family file', extensions: ['vamsam'] }];
const PRIVATE_FIELDS = ['notes', 'callLatin', 'callTamil'];

/* ---------------- desktop ---------------- */

const inv = (cmd, args, options) => T.core.invoke(cmd, args, options);

const desktop = {
  listTrees: () => inv('list_trees'),
  createTree: (name) => inv('create_tree', { name }),
  openTree: (id) => inv('open_tree', { id }),
  duplicateTree: (id, name) => inv('duplicate_tree', { id, name }),
  renameTree: (id, name) => inv('rename_tree', { id, name }),
  trashTree: (id) => inv('trash_tree', { id }),
  async loadAll() {
    const raw = await inv('load_all');
    const out = Object.fromEntries(ROW_TABLES.map((t) => [t, {}]));
    for (const t of ROW_TABLES)
      for (const [id, data] of raw[t] || []) out[t][id] = t === 'photos' ? data : JSON.parse(data);
    return out;
  },
  saveChanges: (changes) => (changes.length ? inv('save_changes', { changes }) : Promise.resolve()),
  async exportTree(share, suggested, stamp = null, media = false) {
    let path = await T.dialog.save({ defaultPath: `${suggested}.vamsam`, filters: FILTERS });
    if (!path) return null;
    if (!path.toLowerCase().endsWith('.vamsam')) path += '.vamsam';
    await inv('export_tree', { path, share, stamp: stamp && JSON.stringify(stamp), media });
    return path;
  },
  /** Photos & recordings: bytes go straight to the tree file, not through JSON. */
  putMedia: (id, mime, bytes) => inv('put_media', bytes, { headers: { 'x-id': id, 'x-mime': mime } }),
  getMedia: (id) => inv('get_media', { id }),
  getFileMedia: (path, id) => inv('get_file_media', { path, id }),
  copyMedia: (path, ids) => inv('copy_media', { path, ids }),
  /** Every row of a family file, parsed, without importing it. */
  async readFile(path) {
    const raw = await inv('read_family_file', { path });
    const out = Object.fromEntries(ROW_TABLES.map((t) => [t, {}]));
    for (const t of ROW_TABLES)
      for (const [id, data] of raw[t] || []) {
        try {
          out[t][id] = t === 'photos' ? data : JSON.parse(data);
        } catch {
          /* a damaged row: leave it out rather than refuse the whole file */
        }
      }
    return out;
  },
  async pickFile() {
    const path = await T.dialog.open({ multiple: false, directory: false, filters: FILTERS });
    return path || null;
  },
  importPath: (path) => inv('import_tree', { path }),
  startupFile: () => inv('startup_file'),
  listVersions: () => inv('list_versions'),
  saveVersion: (kind) => inv('save_version', { kind: kind || null }),
  restoreVersion: (version) => inv('restore_version', { version }),
  async getLocal() {
    try {
      return JSON.parse(await inv('get_local'));
    } catch {
      return {};
    }
  },
  setLocal: (obj) => inv('set_local', { json: JSON.stringify(obj) }),
};

/* ---------------- browser ---------------- */

const KEY = 'vamsam-web-v2';
const now = () => Date.now();
const rid = () => now().toString(16) + Math.random().toString(16).slice(2, 10);
const readAll = () => {
  try {
    return JSON.parse(localStorage.getItem(KEY)) || { trees: {}, local: {} };
  } catch {
    return { trees: {}, local: {} };
  }
};
const writeAll = (w) => localStorage.setItem(KEY, JSON.stringify(w));
const emptyRows = () => Object.fromEntries(ROW_TABLES.map((t) => [t, {}]));
let webCur = null;

const info = (id, t) => ({
  id,
  name: t.name,
  uid: t.uid,
  people: Object.keys(t.rows.people).length,
  updated: t.updated || 0,
});

const parsed = new WeakMap();
async function webParse(file) {
  if (parsed.has(file)) return parsed.get(file);
  let data;
  try {
    data = JSON.parse(await file.text());
  } catch {
    throw new Error('That file isn’t a Vamsam family file.');
  }
  if (!data?.rows?.people) throw new Error('That file isn’t a Vamsam family file.');
  parsed.set(file, data);
  return data;
}
const dataUrlToBytes = async (u) => new Uint8Array(await (await fetch(u)).arrayBuffer());
const bytesToDataUrl = (bytes, mime) =>
  new Promise((res) => {
    const r = new FileReader();
    r.onload = () => res(r.result);
    r.readAsDataURL(new Blob([bytes], { type: mime }));
  });

const web = {
  async listTrees() {
    const w = readAll();
    return Object.entries(w.trees)
      .map(([id, t]) => info(id, t))
      .sort((a, b) => b.updated - a.updated);
  },
  async createTree(name) {
    const w = readAll();
    const id = rid();
    w.trees[id] = { name, uid: rid(), rows: emptyRows(), versions: [], updated: now() };
    writeAll(w);
    return id;
  },
  async openTree(id) {
    const w = readAll();
    const t = w.trees[id];
    if (!t) throw new Error('That tree no longer exists.');
    webCur = id;
    const latest = t.versions[0]?.ts || 0;
    if (Object.keys(t.rows.people).length && now() - latest > 3600e3 && t.updated > latest) {
      t.versions.unshift({ id: `${now()}__auto`, ts: now(), kind: 'auto', rows: structuredClone(t.rows) });
      t.versions = t.versions.slice(0, 3);
      writeAll(w);
    }
    return info(id, t);
  },
  async duplicateTree(id, name) {
    const w = readAll();
    const nid = rid();
    w.trees[nid] = { name, uid: rid(), rows: structuredClone(w.trees[id].rows), versions: [], updated: now() };
    writeAll(w);
    return nid;
  },
  async renameTree(id, name) {
    const w = readAll();
    w.trees[id].name = name;
    writeAll(w);
  },
  async trashTree(id) {
    const w = readAll();
    delete w.trees[id];
    if (webCur === id) webCur = null;
    writeAll(w);
  },
  async loadAll() {
    return structuredClone(readAll().trees[webCur].rows);
  },
  async saveChanges(changes) {
    if (!changes.length) return;
    const w = readAll();
    const t = w.trees[webCur];
    for (const c of changes) {
      if (c.data == null) delete t.rows[c.table]?.[c.id];
      else (t.rows[c.table] ||= {})[c.id] = c.table === 'photos' ? c.data : JSON.parse(c.data);
    }
    t.updated = now();
    writeAll(w);
  },
  async exportTree(share, suggested, stamp = null, media = false) {
    const t = structuredClone(readAll().trees[webCur]);
    if (share && !media) {
      t.rows.media = {};
      t.mediaData = {};
    }
    const keep = ['format', 'removed'];
    if (share) {
      for (const p of Object.values(t.rows.people)) PRIVATE_FIELDS.forEach((f) => (delete p[f], p._ft && delete p._ft[f]));
      t.rows.meta = Object.fromEntries(Object.entries(t.rows.meta || {}).filter(([k]) => keep.includes(k)));
    }
    t.rows.meta = { ...(t.rows.meta || {}), info: { name: t.name, uid: t.uid } };
    if (stamp) t.rows.meta.shared = stamp;
    const blob = new Blob([JSON.stringify({ vamsam: 2, name: t.name, uid: t.uid, rows: t.rows, mediaData: t.mediaData || {} })], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${suggested}.vamsam`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    return a.download;
  },
  pickFile() {
    return new Promise((resolve) => {
      const inp = document.createElement('input');
      inp.type = 'file';
      inp.accept = '.vamsam';
      inp.onchange = () => resolve(inp.files[0] || null);
      inp.click();
    });
  },
  async readFile(file) {
    const data = await webParse(file);
    const rows = { ...emptyRows(), ...data.rows };
    rows.meta = { ...rows.meta, info: { name: data.name, uid: data.uid } };
    return rows;
  },
  async importPath(file) {
    const data = await webParse(file);
    const w = readAll();
    const id = rid();
    w.trees[id] = { name: data.name || 'Family tree', uid: data.uid || rid(), rows: { ...emptyRows(), ...data.rows }, mediaData: data.mediaData || {}, versions: [], updated: now() };
    writeAll(w);
    return id;
  },
  async startupFile() {
    return null;
  },
  // in the browser preview, media lives in localStorage as data URLs (fine for small tests)
  async putMedia(id, mime, bytes) {
    const w = readAll();
    const t = w.trees[webCur];
    (t.mediaData ||= {})[id] = await bytesToDataUrl(bytes, mime);
    writeAll(w);
  },
  async getMedia(id) {
    const u = readAll().trees[webCur].mediaData?.[id];
    if (!u) throw new Error('That photo or recording is missing.');
    return (await dataUrlToBytes(u)).buffer;
  },
  async getFileMedia(file, id) {
    const u = (await webParse(file)).mediaData?.[id];
    if (!u) throw new Error('That photo or recording isn’t in the file.');
    return (await dataUrlToBytes(u)).buffer;
  },
  async copyMedia(file, ids) {
    const src = (await webParse(file)).mediaData || {};
    const w = readAll();
    const t = w.trees[webCur];
    t.mediaData ||= {};
    let n = 0;
    for (const id of ids) if (src[id]) (t.mediaData[id] = src[id]), n++;
    writeAll(w);
    return n;
  },
  async listVersions() {
    return readAll().trees[webCur].versions.map(({ id, ts, kind, rows }) => ({ id, ts, kind, people: Object.keys(rows.people).length }));
  },
  async saveVersion(kind) {
    const w = readAll();
    const t = w.trees[webCur];
    kind = kind === 'before-merge' ? kind : 'manual';
    const v = { id: `${now()}__${kind}`, ts: now(), kind, rows: structuredClone(t.rows) };
    t.versions = [v, ...t.versions].slice(0, 3);
    writeAll(w);
    return { id: v.id, ts: v.ts, kind: v.kind, people: Object.keys(v.rows.people).length };
  },
  async restoreVersion(vid) {
    const w = readAll();
    const t = w.trees[webCur];
    const v = t.versions.find((x) => x.id === vid);
    if (!v) throw new Error('That version no longer exists.');
    const before = { id: `${now()}__before-restore`, ts: now(), kind: 'before-restore', rows: structuredClone(t.rows) };
    t.rows = structuredClone(v.rows);
    t.versions = [before, ...t.versions].slice(0, 3);
    t.updated = now();
    writeAll(w);
  },
  async getLocal() {
    return readAll().local || {};
  },
  async setLocal(obj) {
    const w = readAll();
    w.local = obj;
    writeAll(w);
  },
};

export const api = isDesktop ? desktop : web;
