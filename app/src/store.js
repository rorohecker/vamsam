// Storage bridge. In the desktop app every call goes to Rust (SQLite files, one per tree).
// In a plain browser (UI preview, and a start on the future web/mobile version) the same
// API is backed by localStorage.

const T = window.__TAURI__;
export const isDesktop = !!(T && T.core && T.core.invoke);

const ROW_TABLES = ['people', 'unions', 'links', 'photos', 'meta', 'media'];
const FILTERS = [{ name: 'Vamsam family file', extensions: ['vamsam'] }];
const PRIVATE_FIELDS = ['notes', 'callLatin', 'callTamil'];

/**
 * Only the people in `keep` (a Set of ids), with the couples, links, photos and recordings among
 * them: one side of the family. The same rule as the backend's `keep_only`. Meta (the removed
 * list) is kept as it is: people left out are not "removed".
 */
export function filterRows(rows, keep) {
  const out = { ...rows, people: {}, unions: {}, links: {}, photos: {}, media: {} };
  for (const [id, p] of Object.entries(rows.people || {})) if (keep.has(id)) out.people[id] = p;
  for (const [id, u] of Object.entries(rows.unions || {})) {
    const ps = Array.isArray(u.partners) ? u.partners : [u.partners].filter(Boolean);
    if (ps.every((x) => keep.has(x))) out.unions[id] = u;
  }
  for (const [id, l] of Object.entries(rows.links || {})) if (keep.has(l.child) && out.unions[l.union]) out.links[id] = l;
  // what the copy would tidy away (and then report as removed) goes now: a parentless couple
  // ("parents not in the tree") joining fewer than two brothers & sisters, a single parent with no children
  const kids = {};
  for (const l of Object.values(out.links)) kids[l.union] = (kids[l.union] || 0) + 1;
  for (const [id, u] of Object.entries(out.unions)) {
    const n = (u.partners || []).length;
    if (n >= 2 || (n === 1 && kids[id]) || (n === 0 && (kids[id] || 0) >= 2)) continue;
    delete out.unions[id];
    for (const [lid, l] of Object.entries(out.links)) if (l.union === id) delete out.links[lid];
  }
  for (const [id, x] of Object.entries(rows.photos || {})) if (keep.has(id)) out.photos[id] = x;
  for (const [id, m] of Object.entries(rows.media || {})) if (keep.has(m.person)) out.media[id] = m;
  return out;
}

/* ---------------- desktop ---------------- */

const inv = (cmd, args, options) => T.core.invoke(cmd, args, options);

/** The backend's [id, text] rows as objects. A damaged entry is left out and counted (`damaged`). */
export function parseRows(raw) {
  const out = Object.fromEntries(ROW_TABLES.map((t) => [t, {}]));
  let damaged = 0;
  for (const t of ROW_TABLES)
    for (const [id, data] of raw[t] || []) {
      try {
        const v = t === 'photos' ? data : JSON.parse(data);
        if (!v || (t !== 'photos' && typeof v !== 'object')) throw new Error('not an entry');
        out[t][id] = v;
      } catch {
        damaged++;
      }
    }
  Object.defineProperty(out, 'damaged', { value: damaged, enumerable: false });
  return out;
}

const desktop = {
  listTrees: () => inv('list_trees'),
  createTree: (name) => inv('create_tree', { name }),
  openTree: (id) => inv('open_tree', { id }),
  duplicateTree: (id, name) => inv('duplicate_tree', { id, name }),
  renameTree: (id, name) => inv('rename_tree', { id, name }),
  trashTree: (id) => inv('trash_tree', { id }),
  /** Deleted trees that can be brought back: { key, id, name, people, deleted }. */
  listTrash: () => inv('list_trash'),
  untrashTree: (key) => inv('untrash_tree', { key }),
  /** { problem: '' when fine, unreadable, good: newest undamaged version or null } */
  checkTree: (id) => inv('check_tree', { id }),
  recoverTree: (id, version) => inv('recover_tree', { id, version }),
  /** The system's print window, which can also save a PDF. */
  print: () => inv('print_page'),
  async loadAll() {
    return parseRows(await inv('load_all'));
  },
  /** `treeId`: the tree they belong to; refused if another one is open by now. */
  saveChanges: (changes, treeId = null) => (changes.length ? inv('save_changes', { changes, tree: treeId }) : Promise.resolve()),
  /** `only`: ids of the people to include (one side of the family). Family files are locked. */
  async exportTree(share, suggested, stamp = null, media = false, only = null) {
    let path = await T.dialog.save({ defaultPath: `${suggested}.vamsam`, filters: FILTERS });
    if (!path) return null;
    if (!path.toLowerCase().endsWith('.vamsam')) path += '.vamsam';
    await inv('export_tree', { path, share, stamp: stamp && JSON.stringify(stamp), media, only: only && [...only] });
    return path;
  },
  /* the family password: errors come back as WRONG_PASSWORD / NEED_PASSWORD / LOCKED */
  treeLock: () => inv('tree_lock'),
  setFamilyPassword: (password) => inv('set_family_password', { password }),
  showFamilyPassword: () => inv('show_family_password'),
  enterFamilyPassword: (password, remember) => inv('enter_family_password', { password, remember }),
  fileLock: (path) => inv('file_lock', { path }),
  unlockFile: (path, password = null, remember = true) => inv('unlock_file', { path, password, remember }),
  adoptFileLock: (path) => inv('adopt_file_lock', { path }),
  /* side copies */
  branchTree: (name, ids, branch, password = null) => inv('branch_tree', { name, ids: [...ids], branch, password }),
  async readTree(id) {
    return parseRows(await inv('read_tree', { id }));
  },
  treePath: (id) => inv('tree_path', { id }),
  /** Photos & recordings: bytes go straight to the tree file, not through JSON. */
  putMedia: (id, mime, bytes) => inv('put_media', bytes, { headers: { 'x-id': id, 'x-mime': mime } }),
  getMedia: (id) => inv('get_media', { id }),
  getFileMedia: (path, id) => inv('get_file_media', { path, id }),
  copyMedia: (path, ids) => inv('copy_media', { path, ids }),
  /** Every row of a family file, parsed, without importing it. */
  async readFile(path) {
    return parseRows(await inv('read_family_file', { path }));
  },
  async pickFile() {
    const path = await T.dialog.open({ multiple: false, directory: false, filters: FILTERS });
    return path || null;
  },
  async pickFolder(title) {
    const path = await T.dialog.open({ multiple: false, directory: true, title });
    return path || null;
  },
  /** A full backup of the open tree into `dir`, keeping that tree's newest `keep` there. */
  backupToFolder: (dir, name, day, keep = 10) => inv('backup_to_folder', { dir, name, day, keep }),
  importPath: (path) => inv('import_tree', { path }),
  startupFile: () => inv('startup_file'),
  takeOpenedFile: () => inv('take_opened_file'),
  /** `fn()` runs when a family file is double-clicked while Vamsam is open. */
  onFileOpened: (fn) => T.event.listen('open-file', () => fn()),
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
/** Room for each kind of version, as in the backend (store.rs versions_kept). */
const KEPT = { auto: 3, manual: 10 };
const trimVersions = (vs) => {
  const n = {};
  return vs.filter((v) => (n[v.kind] = (n[v.kind] || 0) + 1) <= (KEPT[v.kind] || 5));
};
const badRows = (rows) => ROW_TABLES.filter((t) => t !== 'photos').reduce((n, t) => n + Object.values(rows[t] || {}).filter((v) => !v || typeof v !== 'object').length, 0);
const emptyRows = () => Object.fromEntries(ROW_TABLES.map((t) => [t, {}]));
let webCur = null;

const info = (id, t) => ({
  id,
  name: t.name,
  uid: t.uid,
  people: Object.keys(t.rows.people).length,
  updated: t.updated || 0,
  branch: t.branch || null,
  kid: t.lock?.kid || null,
  owner: !!t.lock?.owner,
});
const webLock = (t) => ({ set: !!t.lock, owner: !!t.lock?.owner, known: !!t.lock, changed: t.lock?.changed || null });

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
      t.versions = trimVersions(t.versions);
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
    (w.trash ||= {})[`${id}-${now()}`] = w.trees[id];
    delete w.trees[id];
    if (webCur === id) webCur = null;
    writeAll(w);
  },
  async listTrash() {
    return Object.entries(readAll().trash || {})
      .map(([key, t]) => ({ key, id: key.split('-')[0], name: t.name, people: Object.keys(t.rows.people).length, deleted: +key.split('-')[1] }))
      .sort((a, b) => b.deleted - a.deleted);
  },
  async untrashTree(key) {
    const w = readAll();
    if (!w.trash?.[key]) throw new Error('That tree is no longer in the trash.');
    const id = key.split('-')[0];
    w.trees[id] = w.trash[key];
    delete w.trash[key];
    writeAll(w);
    return id;
  },
  async checkTree(id) {
    const t = readAll().trees[id];
    const unreadable = t ? badRows(t.rows) : 0;
    const good = unreadable ? t.versions.find((v) => !badRows(v.rows) && Object.keys(v.rows.people).length) : null;
    return { problem: unreadable ? 'some entries can’t be read' : '', unreadable, good: good ? { id: good.id, ts: good.ts, kind: good.kind, people: Object.keys(good.rows.people).length } : null };
  },
  async recoverTree(id, version) {
    webCur = id;
    await web.restoreVersion(version);
  },
  async print() {
    window.print();
  },
  async loadAll() {
    const rows = structuredClone(readAll().trees[webCur].rows);
    for (const t of ROW_TABLES) for (const [id, v] of Object.entries(rows[t] || {})) if (!v || (t !== 'photos' && typeof v !== 'object')) delete rows[t][id];
    return rows;
  },
  async saveChanges(changes, treeId = null) {
    if (!changes.length) return;
    if (treeId && treeId !== webCur) throw new Error('Another family tree is open.');
    const w = readAll();
    const t = w.trees[webCur];
    for (const c of changes) {
      if (c.data == null) delete t.rows[c.table]?.[c.id];
      else (t.rows[c.table] ||= {})[c.id] = c.table === 'photos' ? c.data : JSON.parse(c.data);
    }
    t.updated = now();
    writeAll(w);
  },
  async exportTree(share, suggested, stamp = null, media = false, only = null) {
    const t = structuredClone(readAll().trees[webCur]);
    // the browser preview can't lock files, but it asks for the password the same way
    if (share && !t.lock) throw new Error('NEED_PASSWORD');
    if (share && only) t.rows = filterRows(t.rows, new Set(only));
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
  // the browser preview can't write to folders: a pretend folder, so the dialog can be tried
  async pickFolder() {
    return 'Browser preview folder';
  },
  async backupToFolder(dir, name, day) {
    return `${dir}/${name} - backup ${day}.vamsam`;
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
  takeOpenedFile: async () => null,
  onFileOpened: async () => {},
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
  async treeLock() {
    return webLock(readAll().trees[webCur]);
  },
  async setFamilyPassword(password) {
    const w = readAll();
    const t = w.trees[webCur];
    if (t.lock && !t.lock.owner) throw new Error('Only the person who set this family password can change it.');
    if (password.length < 8) throw new Error('Use at least 8 letters or numbers.');
    t.lock = { kid: rid(), owner: true, pw: password, changed: now() };
    writeAll(w);
    return webLock(t);
  },
  async showFamilyPassword() {
    const t = readAll().trees[webCur];
    if (!t.lock) throw new Error('NEED_PASSWORD');
    return t.lock.pw;
  },
  async enterFamilyPassword(password) {
    const t = readAll().trees[webCur];
    if (t.lock?.pw !== password) throw new Error('WRONG_PASSWORD');
    return webLock(t);
  },
  fileLock: async () => ({ locked: false, known: true }),
  unlockFile: async () => {},
  adoptFileLock: async () => {},
  async branchTree(name, ids, branch, password = null) {
    const w = readAll();
    const src = w.trees[webCur];
    const id = rid();
    const rows = filterRows(structuredClone(src.rows), new Set(ids));
    const lock = password ? { kid: rid(), owner: true, pw: password, changed: now() } : src.lock;
    w.trees[id] = { name, uid: src.uid, rows, mediaData: structuredClone(src.mediaData || {}), versions: [], updated: now(), branch, lock };
    writeAll(w);
    return id;
  },
  async readTree(id) {
    const t = readAll().trees[id];
    return { ...structuredClone(t.rows), meta: { ...(t.rows.meta || {}), info: { name: t.name, uid: t.uid } } };
  },
  treePath: async (id) => `tree:${id}`,
  async getFileMedia(file, id) {
    if (typeof file === 'string' && file.startsWith('tree:')) {
      const u = readAll().trees[file.slice(5)]?.mediaData?.[id];
      if (!u) throw new Error('That photo or recording is missing.');
      return (await dataUrlToBytes(u)).buffer;
    }
    const u = (await webParse(file)).mediaData?.[id];
    if (!u) throw new Error('That photo or recording isn’t in the file.');
    return (await dataUrlToBytes(u)).buffer;
  },
  async copyMedia(file, ids) {
    const src =
      typeof file === 'string' && file.startsWith('tree:')
        ? readAll().trees[file.slice(5)]?.mediaData || {}
        : (await webParse(file)).mediaData || {};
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
    t.versions = trimVersions([v, ...t.versions]);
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
    t.versions = trimVersions([before, ...t.versions]);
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
