//! Tauri commands for the family tree. Storage logic lives in `store.rs`.

mod crypt;
mod relaunch;
mod store;

use rusqlite::{params, Connection};
use serde::Deserialize;
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;
use serde::Serialize;
use std::path::Path;
use store::{new_id, now_ms, open_db, read_meta, write_meta, Health, Res, Store, TrashInfo, TreeInfo, VersionInfo, MAX_MEDIA_BYTES, TABLES};
use tauri::{Manager, State};

struct Current {
    id: String,
    conn: Connection,
}

struct App {
    store: Store,
    cur: Mutex<Option<Current>>,
    /// Family passwords known this session, by key id (also kept in the computer's safe store when remembered).
    keys: Mutex<HashMap<String, String>>,
    /// Locked family files opened this session: the file's path -> (its unlocked copy, key id).
    unlocked: Mutex<HashMap<String, (PathBuf, String)>>,
    /// Use the computer's password store (off in tests, which stand in for several computers).
    vault: bool,
}

#[derive(Deserialize)]
struct Change {
    table: String,
    id: String,
    /// `None` deletes the row.
    data: Option<String>,
}

fn e<E: std::fmt::Display>(x: E) -> String {
    x.to_string()
}

macro_rules! with_cur {
    ($app:expr, $c:ident => $body:expr) => {{
        let guard = $app.cur.lock().map_err(e)?;
        let $c = guard.as_ref().ok_or("No family tree is open.")?;
        $body
    }};
}

/* ---------- trees ---------- */

#[tauri::command]
fn list_trees(app: State<App>) -> Res<Vec<TreeInfo>> {
    app.store.list_trees()
}

#[tauri::command]
fn create_tree(app: State<App>, name: String) -> Res<String> {
    app.store.create_tree(name.trim())
}

/// Opens a tree for editing (taking an automatic version if one is due).
#[tauri::command]
fn open_tree(app: State<App>, id: String) -> Res<TreeInfo> {
    let info = app.store.info(&id)?;
    let conn = open_db(&app.store.tree_db(&id)).map_err(e)?;
    app.store.maybe_auto_version(&id, &conn)?;
    let _ = Store::tidy_media(&conn);
    *app.cur.lock().map_err(e)? = Some(Current { id, conn });
    Ok(info)
}

#[tauri::command]
fn duplicate_tree(app: State<App>, id: String, name: String) -> Res<String> {
    let conn = open_db(&app.store.tree_db(&id)).map_err(e)?;
    app.store.duplicate_tree(&conn, name.trim())
}

#[tauri::command]
fn rename_tree(app: State<App>, id: String, name: String) -> Res<()> {
    let guard = app.cur.lock().map_err(e)?;
    match guard.as_ref() {
        Some(c) if c.id == id => Store::rename(&c.conn, name.trim()),
        _ => Store::rename(&open_db(&app.store.tree_db(&id)).map_err(e)?, name.trim()),
    }
}

/// Moves a tree to the trash folder (recoverable by hand; never destroyed).
#[tauri::command]
fn trash_tree(app: State<App>, id: String) -> Res<()> {
    let mut guard = app.cur.lock().map_err(e)?;
    if guard.as_ref().map(|c| c.id == id).unwrap_or(false) {
        *guard = None;
    }
    app.store.trash_tree(&id)
}

#[tauri::command]
fn list_trash(app: State<App>) -> Res<Vec<TrashInfo>> {
    app.store.list_trash()
}

#[tauri::command]
fn untrash_tree(app: State<App>, key: String) -> Res<String> {
    app.store.untrash_tree(&key)
}

/// Looks for damage before a tree is opened. Async: a tree with many photos takes a moment to read.
#[tauri::command(async)]
fn check_tree(app: State<App>, id: String) -> Res<Health> {
    app.store.check(&id)
}

/// Puts a saved version in place of a damaged tree, which needn't be open (or able to open).
#[tauri::command]
fn recover_tree(app: State<App>, id: String, version: String) -> Res<()> {
    let mut guard = app.cur.lock().map_err(e)?;
    if guard.as_ref().map_or(false, |c| c.id == id) {
        *guard = None; // close the connection before swapping files
    }
    app.store.restore_version(&id, &version)
}

/// Opens the system's print window (also "save as PDF"). window.print() does nothing on a Mac.
#[tauri::command]
fn print_page(window: tauri::WebviewWindow) -> Res<()> {
    window.print().map_err(e)
}

/* ---------- rows ---------- */

#[tauri::command]
fn load_all(app: State<App>) -> Res<HashMap<String, Vec<(String, String)>>> {
    with_cur!(app, c => {
        let mut out = HashMap::new();
        for t in TABLES {
            let mut stmt = c.conn.prepare(&format!("SELECT id, data FROM {t}")).map_err(e)?;
            let rows = stmt
                .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
                .map_err(e)?
                .filter_map(|r| r.ok()) // an entry that can't be read was reported by `check_tree`
                .collect::<Vec<_>>();
            out.insert(t.to_string(), rows);
        }
        Ok(out)
    })
}

#[tauri::command]
fn save_changes(app: State<App>, changes: Vec<Change>, tree: Option<String>) -> Res<()> {
    let mut guard = app.cur.lock().map_err(e)?;
    let c = guard.as_mut().ok_or("No family tree is open.")?;
    if tree.is_some_and(|t| t != c.id) {
        return Err("Another family tree is open.".into());
    }
    let tx = c.conn.transaction().map_err(e)?;
    let ts = now_ms();
    for ch in &changes {
        if !TABLES.contains(&ch.table.as_str()) {
            return Err(format!("unknown table {}", ch.table));
        }
        let t = &ch.table;
        match &ch.data {
            Some(data) => tx
                .execute(
                    &format!(
                        "INSERT INTO {t} (id, data, updated_at) VALUES (?1, ?2, ?3)
                         ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at"
                    ),
                    params![ch.id, data, ts],
                )
                .map_err(e)?,
            None => tx.execute(&format!("DELETE FROM {t} WHERE id = ?1"), params![ch.id]).map_err(e)?,
        };
        // Photos are large: log that they changed, not their bytes.
        let logged = if t == "photos" { None } else { ch.data.clone() };
        let action = if ch.data.is_some() { "upsert" } else { "delete" };
        tx.execute(
            "INSERT INTO changelog (ts, tbl, entity_id, action, data) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![ts, t, ch.id, action, logged],
        )
        .map_err(e)?;
    }
    tx.commit().map_err(e)
}

/* ---------- the family password ---------- */

const VAULT: &str = "Vamsam family password";
const NEED_PASSWORD: &str = "NEED_PASSWORD";
const MIN_PASSWORD: usize = 8;

#[cfg(desktop)]
fn vault_get(kid: &str) -> Option<String> {
    keyring::Entry::new(VAULT, kid).ok()?.get_password().ok()
}
#[cfg(desktop)]
fn vault_set(kid: &str, password: &str) -> Res<()> {
    keyring::Entry::new(VAULT, kid).and_then(|en| en.set_password(password)).map_err(e)
}
#[cfg(not(desktop))]
fn vault_get(_kid: &str) -> Option<String> {
    None
}
#[cfg(not(desktop))]
fn vault_set(_kid: &str, _password: &str) -> Res<()> {
    Ok(())
}

impl App {
    fn password_for(&self, kid: &str) -> Option<String> {
        if let Some(pw) = self.keys.lock().ok()?.get(kid) {
            return Some(pw.clone());
        }
        let pw = if self.vault { vault_get(kid)? } else { return None };
        self.keys.lock().ok()?.insert(kid.into(), pw.clone());
        Some(pw)
    }
    /// Keeps a password for this session, and on this computer when `remember`.
    fn keep_password(&self, kid: &str, password: &str, remember: bool) -> Res<()> {
        self.keys.lock().map_err(e)?.insert(kid.into(), password.into());
        if remember && self.vault {
            vault_set(kid, password)?;
        }
        Ok(())
    }
    fn unlock_dir(&self) -> PathBuf {
        self.store.root.join("unlocked")
    }
    /// The readable copy of a family file: the file itself, or its unlocked copy.
    fn resolve(&self, path: &str) -> Res<PathBuf> {
        if let Some((p, _)) = self.unlocked.lock().map_err(e)?.get(path) {
            return Ok(p.clone());
        }
        if crypt::header_of(Path::new(path))?.is_some() {
            return Err("LOCKED".into());
        }
        Ok(PathBuf::from(path))
    }
}

#[derive(Serialize, Debug)]
struct LockState {
    /// a family password is set for this tree
    set: bool,
    /// this tree chose it, so it may change it
    owner: bool,
    /// the password is known on this computer (can lock files without asking)
    known: bool,
    changed: Option<i64>,
}

fn lock_state(app: &App, conn: &Connection) -> LockState {
    let lock = read_meta(conn, "lock");
    let kid = lock.as_ref().and_then(|l| l.get("kid")?.as_str().map(String::from));
    LockState {
        set: kid.is_some(),
        owner: lock.as_ref().and_then(|l| l.get("owner")?.as_bool()).unwrap_or(false),
        known: kid.as_deref().map(|k| app.password_for(k).is_some()).unwrap_or(false),
        changed: lock.as_ref().and_then(|l| l.get("changed")?.as_i64()),
    }
}

/// Sets (or changes) the family password, as the tree that owns it. A new key id each time,
/// so relatives who remembered the old one are asked once for the new one.
fn set_lock(app: &App, conn: &Connection, password: &str) -> Res<()> {
    if password.chars().count() < MIN_PASSWORD {
        return Err(format!("Use at least {MIN_PASSWORD} letters or numbers."));
    }
    let kid = new_id();
    let check = crypt::make_check(&kid, password)?;
    // kept on this computer before the tree depends on it, so the owner can always look it up
    app.keep_password(&kid, password, true)
        .map_err(|x| format!("Couldn’t keep the password safe on this computer ({x})."))?;
    write_meta(conn, "lock", &serde_json::json!({ "kid": kid, "owner": true, "check": check, "changed": now_ms() }))
}

fn tree_lock_in(app: &App) -> Res<LockState> {
    with_cur!(app, c => Ok(lock_state(&app, &c.conn)))
}

fn set_family_password_in(app: &App, password: String) -> Res<LockState> {
    with_cur!(app, c => {
        let now = lock_state(&app, &c.conn);
        if now.set && !now.owner {
            return Err("Only the person who set this family password can change it.".into());
        }
        set_lock(&app, &c.conn, &password)?;
        Ok(lock_state(&app, &c.conn))
    })
}

fn show_family_password_in(app: &App) -> Res<String> {
    with_cur!(app, c => {
        let kid = read_meta(&c.conn, "lock").and_then(|l| l.get("kid")?.as_str().map(String::from)).ok_or(NEED_PASSWORD)?;
        app.password_for(&kid).ok_or_else(|| NEED_PASSWORD.to_string())
    })
}

/// A copy opened from a file whose password wasn't remembered: type it again to share.
fn enter_family_password_in(app: &App, password: String, remember: bool) -> Res<LockState> {
    with_cur!(app, c => {
        let lock = read_meta(&c.conn, "lock").ok_or(NEED_PASSWORD)?;
        let kid = lock.get("kid").and_then(|x| x.as_str()).ok_or(NEED_PASSWORD)?;
        let check = lock.get("check").and_then(|x| x.as_str()).unwrap_or("");
        if !crypt::check_password(kid, check, &password) {
            return Err(crypt::WRONG_PASSWORD.into());
        }
        app.keep_password(kid, &password, remember)?;
        Ok(lock_state(&app, &c.conn))
    })
}

#[derive(Serialize, Debug)]
struct FileLock {
    locked: bool,
    /// the password is known here (or the file is already unlocked)
    known: bool,
    /// which family password locks it (compared with a tree's, to say "a different password")
    kid: Option<String>,
}

fn file_lock_in(app: &App, path: String) -> Res<FileLock> {
    if let Some((_, kid)) = app.unlocked.lock().map_err(e)?.get(&path) {
        return Ok(FileLock { locked: true, known: true, kid: Some(kid.clone()) });
    }
    Ok(match crypt::header_of(Path::new(&path))? {
        None => FileLock { locked: false, known: true, kid: None },
        Some(h) => FileLock { locked: true, known: app.password_for(&h.kid).is_some(), kid: Some(h.kid) },
    })
}

/// Unlocks a family file for this session (into the app's own folder) with the password given,
/// or the one already known for it. Fails with WRONG_PASSWORD or NEED_PASSWORD.
fn unlock_file_in(app: &App, path: String, password: Option<String>, remember: bool) -> Res<()> {
    let header = crypt::header_of(Path::new(&path))?.ok_or("That file isn’t locked.")?;
    let given = password.is_some();
    let pw = match password {
        Some(p) => p,
        None => app.password_for(&header.kid).ok_or(NEED_PASSWORD)?,
    };
    let dir = app.unlock_dir();
    fs::create_dir_all(&dir).map_err(e)?;
    let dest = dir.join(format!("{}.db", new_id()));
    crypt::decrypt_file(Path::new(&path), &dest, &pw)?;
    app.keep_password(&header.kid, &pw, given && remember)?;
    // opened again (perhaps a newer file saved over it): the earlier unlocked copy goes
    if let Some((old, _)) = app.unlocked.lock().map_err(e)?.insert(path, (dest, header.kid)) {
        let _ = fs::remove_file(old);
    }
    Ok(())
}

/// After merging a file locked with a newer family password, the tree's copies use that one.
fn adopt_file_lock_in(app: &App, path: String) -> Res<()> {
    let Some((_, kid)) = app.unlocked.lock().map_err(e)?.get(&path).cloned() else { return Ok(()) };
    let Some(pw) = app.password_for(&kid) else { return Ok(()) };
    with_cur!(app, c => {
        let lock = read_meta(&c.conn, "lock");
        let owner = lock.as_ref().and_then(|l| l.get("owner")?.as_bool()).unwrap_or(false);
        let same = lock.as_ref().and_then(|l| l.get("kid")?.as_str()) == Some(kid.as_str());
        if owner || same {
            return Ok(());
        }
        let check = crypt::make_check(&kid, &pw)?;
        write_meta(&c.conn, "lock", &serde_json::json!({ "kid": kid, "owner": false, "check": check }))
    })
}

/* ---------- files ---------- */

/// Backups (`share` false) are plain copies for this computer. Family files are always locked
/// with the family password; `only` keeps just those people (one side of the family).
fn export_tree_in(app: &App, path: String, share: bool, stamp: Option<String>, media: Option<bool>, only: Option<Vec<String>>) -> Res<()> {
    let media = media.unwrap_or(false);
    with_cur!(app, c => {
        if !share {
            return Store::export_with(&c.conn, &PathBuf::from(path), false, media, stamp.as_deref());
        }
        let kid = read_meta(&c.conn, "lock").and_then(|l| l.get("kid")?.as_str().map(String::from)).ok_or(NEED_PASSWORD)?;
        let pw = app.password_for(&kid).ok_or(NEED_PASSWORD)?;
        let dir = app.unlock_dir();
        fs::create_dir_all(&dir).map_err(e)?;
        let plain = dir.join(format!("{}.db", new_id()));
        let done = Store::export_part(&c.conn, &plain, true, media, stamp.as_deref(), only.as_deref())
            .and_then(|_| crypt::encrypt_file(&plain, Path::new(&path), &kid, &pw));
        let _ = fs::remove_file(&plain);
        done
    })
}

/* ---------- automatic backups ---------- */

/// A name safe for a file on Windows and Mac: no path or reserved characters.
fn safe_file_name(name: &str) -> String {
    let s: String = name
        .chars()
        .map(|c| if c.is_control() || r#"<>:"/\|?*"#.contains(c) { ' ' } else { c })
        .collect();
    let s = s.trim().trim_end_matches('.').trim().to_string();
    if s.is_empty() { "Family tree".into() } else { s.chars().take(80).collect() }
}

/// Saves a full backup of the open tree (private notes, photos and recordings included) into
/// `dir` as "<tree name> - backup <day>.vamsam", replacing today's, then keeps only the newest
/// `keep` of that tree's backups there. Only files with exactly that name pattern are ever removed.
fn backup_to_folder_in(app: &App, dir: String, name: String, day: String, keep: usize) -> Res<String> {
    let dir = PathBuf::from(dir);
    if !dir.is_dir() {
        return Err("The backup folder can’t be found. Is the drive or Google Drive connected?".into());
    }
    if !day.chars().all(|c| c.is_ascii_digit() || c == '-') || day.len() > 10 {
        return Err("Bad date".into());
    }
    // the tree's own key is in the name: two trees can have the same name, and one must never
    // overwrite the other's backup or count as one of its old ones
    let key = with_cur!(app, c => Res::Ok(c.id[c.id.len().saturating_sub(6)..].to_string()))?;
    let base = format!("{} ({key}) - backup ", safe_file_name(&name));
    let dest = dir.join(format!("{base}{day}.vamsam"));
    let tmp = dir.join(format!(".{base}{day}.vamsam.part"));
    with_cur!(app, c => Store::export_with(&c.conn, &tmp, false, true, None))?;
    fs::rename(&tmp, &dest).map_err(e)?; // replaces today's earlier one in a single step
    // the oldest of this tree's backups go, beyond `keep`
    let mut mine: Vec<(String, PathBuf)> = fs::read_dir(&dir)
        .map_err(e)?
        .filter_map(|x| x.ok())
        .filter_map(|x| {
            let n = x.file_name().to_string_lossy().to_string();
            let d = n.strip_prefix(&base)?.strip_suffix(".vamsam")?.to_string();
            (d.len() == 10 && d.chars().all(|c| c.is_ascii_digit() || c == '-')).then(|| (d, x.path()))
        })
        .collect();
    mine.sort();
    let extra = mine.len().saturating_sub(keep.max(1));
    for (_, p) in mine.into_iter().take(extra) {
        let _ = fs::remove_file(p);
    }
    Ok(dest.to_string_lossy().to_string())
}

#[tauri::command]
fn backup_to_folder(app: State<App>, dir: String, name: String, day: String, keep: usize) -> Res<String> {
    backup_to_folder_in(&app, dir, name, day, keep)
}

/* ---------- side copies ---------- */

/// A copy of one side of the open tree (`ids`: who is on it). `password`: its own family password;
/// without one it keeps the tree's.
fn branch_tree_in(app: &App, name: String, ids: Vec<String>, branch: serde_json::Value, password: Option<String>) -> Res<String> {
    let id = with_cur!(app, c => app.store.branch_tree(&c.conn, name.trim(), &ids, &branch))?;
    if let Some(pw) = password {
        let conn = open_db(&app.store.tree_db(&id)).map_err(e)?;
        if let Err(err) = set_lock(&app, &conn, &pw) {
            drop(conn);
            let _ = app.store.trash_tree(&id);
            return Err(err);
        }
    }
    Ok(id)
}

/// Every row of another tree on this computer (to offer its changes to a side copy, or back).
#[tauri::command]
fn read_tree(app: State<App>, id: String) -> Res<HashMap<String, Vec<(String, String)>>> {
    app.store.info(&id)?;
    Store::read_file(&app.store.tree_db(&id))
}

/// Where another tree is kept, so the merge review can show and copy its photos.
#[tauri::command]
fn tree_path(app: State<App>, id: String) -> Res<String> {
    app.store.info(&id)?;
    Ok(app.store.tree_db(&id).to_string_lossy().to_string())
}

/* ---------- commands (thin wrappers, so tests can call the same code) ---------- */

#[tauri::command]
fn tree_lock(app: State<App>) -> Res<LockState> {
    tree_lock_in(&app)
}

#[tauri::command]
fn set_family_password(app: State<App>, password: String) -> Res<LockState> {
    set_family_password_in(&app, password)
}

#[tauri::command]
fn show_family_password(app: State<App>) -> Res<String> {
    show_family_password_in(&app)
}

#[tauri::command]
fn enter_family_password(app: State<App>, password: String, remember: bool) -> Res<LockState> {
    enter_family_password_in(&app, password, remember)
}

#[tauri::command]
fn file_lock(app: State<App>, path: String) -> Res<FileLock> {
    file_lock_in(&app, path)
}

#[tauri::command]
fn unlock_file(app: State<App>, path: String, password: Option<String>, remember: bool) -> Res<()> {
    unlock_file_in(&app, path, password, remember)
}

#[tauri::command]
fn adopt_file_lock(app: State<App>, path: String) -> Res<()> {
    adopt_file_lock_in(&app, path)
}

#[tauri::command]
fn export_tree(app: State<App>, path: String, share: bool, stamp: Option<String>, media: Option<bool>, only: Option<Vec<String>>) -> Res<()> {
    export_tree_in(&app, path, share, stamp, media, only)
}

#[tauri::command]
fn branch_tree(app: State<App>, name: String, ids: Vec<String>, branch: serde_json::Value, password: Option<String>) -> Res<String> {
    branch_tree_in(&app, name, ids, branch, password)
}

#[tauri::command]
fn import_tree(app: State<App>, path: String) -> Res<String> {
    import_tree_in(&app, path)
}

/* ---------- photos & recordings ---------- */

/// Stores the bytes of a photo or recording (sent raw; id and type in headers).
#[tauri::command]
fn put_media(app: State<App>, request: tauri::ipc::Request) -> Res<()> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("expected file bytes".into());
    };
    if bytes.len() > MAX_MEDIA_BYTES {
        return Err("That file is too big (over 60 MB).".into());
    }
    let header = |k: &str| request.headers().get(k).and_then(|v| v.to_str().ok()).map(str::to_string);
    let id = header("x-id").ok_or("missing id")?;
    let mime = header("x-mime").unwrap_or_else(|| "application/octet-stream".into());
    with_cur!(app, c => c.conn.execute(
        "INSERT INTO media_data (id, mime, data) VALUES (?1, ?2, ?3)
         ON CONFLICT(id) DO UPDATE SET mime = excluded.mime, data = excluded.data",
        params![id, mime, bytes],
    ).map(|_| ()).map_err(e))
}

/// The bytes of one photo or recording in the open tree.
#[tauri::command]
fn get_media(app: State<App>, id: String) -> Res<tauri::ipc::Response> {
    with_cur!(app, c => {
        let data: Vec<u8> = c.conn
            .query_row("SELECT data FROM media_data WHERE id = ?1", [&id], |r| r.get(0))
            .map_err(|_| "That photo or recording is missing.".to_string())?;
        Ok(tauri::ipc::Response::new(data))
    })
}

/// One photo or recording inside a family file (merge previews).
#[tauri::command]
fn get_file_media(app: State<App>, path: String, id: String) -> Res<tauri::ipc::Response> {
    Store::read_file_media(&app.resolve(&path)?, &id).map(|(_, d)| tauri::ipc::Response::new(d))
}

/// Brings chosen photos/recordings from a family file into the open tree.
#[tauri::command]
fn copy_media(app: State<App>, path: String, ids: Vec<String>) -> Res<usize> {
    let src = app.resolve(&path)?;
    with_cur!(app, c => Store::copy_media_from(&c.conn, &src, &ids))
}

/// All rows of a family file, for the merge review. Nothing is imported.
#[tauri::command]
fn read_family_file(app: State<App>, path: String) -> Res<HashMap<String, Vec<(String, String)>>> {
    Store::read_file(&app.resolve(&path)?)
}

/// Opens a family file as a new tree. A locked file's tree keeps its family password, as a copy
/// (it can lock files to send back, but not change the password).
fn import_tree_in(app: &App, path: String) -> Res<String> {
    let id = app.store.import(&app.resolve(&path)?)?;
    let conn = open_db(&app.store.tree_db(&id)).map_err(e)?;
    conn.execute("DELETE FROM meta WHERE id IN ('branch', 'lock')", []).map_err(e)?;
    let kid = app.unlocked.lock().map_err(e)?.get(&path).map(|(_, k)| k.clone());
    if let Some(kid) = kid {
        if let Some(pw) = app.password_for(&kid) {
            let check = crypt::make_check(&kid, &pw)?;
            write_meta(&conn, "lock", &serde_json::json!({ "kid": kid, "owner": false, "check": check }))?;
        }
    }
    Ok(id)
}

/// `.vamsam` files handed to the app before the page was ready to open them: the Mac sends a
/// double-clicked file as an "opened" event, not on the command line.
#[derive(Default)]
struct OpenedFiles(Mutex<Vec<String>>);

fn family_file_in(args: impl IntoIterator<Item = String>) -> Option<String> {
    args.into_iter().find(|a| a.to_lowercase().ends_with(".vamsam"))
}

/// A `.vamsam` file the app was opened with (double-clicked in Explorer/Finder).
#[tauri::command]
fn startup_file(opened: State<OpenedFiles>) -> Option<String> {
    take_opened_file(opened).or_else(|| family_file_in(std::env::args().skip(1)))
}

/// The latest family file handed over while Vamsam was open (see `hand_over_file`), once.
#[tauri::command]
fn take_opened_file(opened: State<OpenedFiles>) -> Option<String> {
    let mut list = opened.0.lock().ok()?;
    let last = list.pop();
    list.clear();
    last
}

/// A family file double-clicked while Vamsam is already open: kept for the page if it is still
/// starting, and sent to it straight away otherwise; the window comes to the front.
#[cfg(desktop)]
fn hand_over_file(handle: &tauri::AppHandle, path: String) {
    use tauri::Emitter;
    if let Some(o) = handle.try_state::<OpenedFiles>() {
        if let Ok(mut list) = o.0.lock() {
            list.push(path.clone());
        }
    }
    let _ = handle.emit("open-file", ());
    if let Some(w) = handle.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

/* ---------- versions ---------- */

#[tauri::command]
fn list_versions(app: State<App>) -> Res<Vec<VersionInfo>> {
    with_cur!(app, c => app.store.list_versions(&c.id))
}

#[tauri::command]
fn save_version(app: State<App>, kind: Option<String>) -> Res<VersionInfo> {
    let kind = match kind.as_deref() {
        Some("before-merge") => "before-merge",
        _ => "manual",
    };
    with_cur!(app, c => app.store.save_version(&c.id, &c.conn, kind))
}

#[tauri::command]
fn restore_version(app: State<App>, version: String) -> Res<()> {
    let mut guard = app.cur.lock().map_err(e)?;
    let id = guard.as_ref().ok_or("No family tree is open.")?.id.clone();
    *guard = None; // close the connection before swapping files
    let result = app.store.restore_version(&id, &version);
    let conn = open_db(&app.store.tree_db(&id)).map_err(e)?;
    *guard = Some(Current { id, conn });
    result
}

/* ---------- this computer's settings ---------- */

#[tauri::command]
fn get_local(app: State<App>) -> String {
    fs::read_to_string(app.store.root.join("local.json")).unwrap_or_else(|_| "{}".into())
}

#[tauri::command]
fn set_local(app: State<App>, json: String) -> Res<()> {
    serde_json::from_str::<serde_json::Value>(&json).map_err(e)?;
    let path = app.store.root.join("local.json");
    let tmp = app.store.root.join("local.json.tmp");
    fs::write(&tmp, json).map_err(e)?;
    fs::rename(tmp, path).map_err(e)
}

/// Makes sure the whole window is on screen: no bigger than the screen's free area (minus the
/// taskbar or dock) and not hanging off an edge. Laptops with 125–150 % display scaling have
/// much less room than the window's default 1400 × 880.
#[cfg(desktop)]
fn fit_window(w: &tauri::WebviewWindow) {
    use tauri::{PhysicalPosition, PhysicalSize};
    if w.is_maximized().unwrap_or(false) || w.is_fullscreen().unwrap_or(false) {
        return;
    }
    let monitor = w
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| w.primary_monitor().ok().flatten());
    let Some(m) = monitor else { return };
    let area = m.work_area();
    let (ax, ay) = (area.position.x, area.position.y);
    let (aw, ah) = (area.size.width as i32, area.size.height as i32);
    let (Ok(outer), Ok(inner), Ok(pos)) = (w.outer_size(), w.inner_size(), w.outer_position()) else { return };
    // the title bar and borders
    let (fw, fh) = (outer.width as i32 - inner.width as i32, outer.height as i32 - inner.height as i32);
    let max_w = (aw as f64 * 0.96) as i32;
    let max_h = (ah as f64 * 0.96) as i32;
    let (mut ow, mut oh) = (outer.width as i32, outer.height as i32);
    let too_big = ow > max_w || oh > max_h;
    if too_big {
        ow = ow.min(max_w);
        oh = oh.min(max_h);
        let _ = w.set_size(PhysicalSize::new((ow - fw).max(400) as u32, (oh - fh).max(300) as u32));
    }
    let off_screen = pos.x < ax || pos.y < ay || pos.x + ow > ax + aw || pos.y + oh > ay + ah;
    if too_big || off_screen {
        let _ = w.set_position(PhysicalPosition::new(ax + (aw - ow) / 2, ay + (ah - oh) / 2));
    }
}

/// Starts Vamsam again after an update. On a Mac this waits until this copy has exited (and
/// LaunchServices has forgotten it), then opens the installed app the ordinary way, so the Dock
/// keeps the icon it already has instead of growing a second one. If that helper cannot start,
/// falls back to the usual restart. Elsewhere it is the usual restart.
#[tauri::command]
fn relaunch_app(app: tauri::AppHandle) {
    #[cfg(target_os = "macos")]
    if let Ok(exe) = std::env::current_exe() {
        if let Some(bundle) = relaunch::bundle_from_exe(&exe) {
            if relaunch::open_once_exited(std::process::id(), &bundle, Path::new("/usr/bin/open")).is_ok() {
                app.exit(0);
                return;
            }
        }
    }
    app.restart();
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default().manage(OpenedFiles::default());
    // one Vamsam at a time: a family file double-clicked while it is open goes to the open window
    // (two copies writing the same trees could lose changes). Must be the first plugin.
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|handle, argv, _cwd| {
        match family_file_in(argv.into_iter().skip(1)) {
            Some(path) => hand_over_file(handle, path),
            None => {
                if let Some(w) = handle.get_webview_window("main") {
                    let _ = w.unminimize();
                    let _ = w.set_focus();
                }
            }
        }
    }));
    // remembers the window's size, place and whether it was maximised
    #[cfg(desktop)]
    let builder = builder.plugin(
        tauri_plugin_window_state::Builder::default()
            .with_state_flags(
                tauri_plugin_window_state::StateFlags::SIZE
                    | tauri_plugin_window_state::StateFlags::POSITION
                    | tauri_plugin_window_state::StateFlags::MAXIMIZED,
            )
            .build(),
    );
    builder
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            #[cfg(desktop)]
            {
                app.handle().plugin(tauri_plugin_updater::Builder::new().build())?;
                app.handle().plugin(tauri_plugin_process::init())?;
                app.handle().plugin(tauri_plugin_clipboard_manager::init())?;
            }
            #[cfg(desktop)]
            if let Some(w) = app.get_webview_window("main") {
                use tauri_plugin_window_state::{StateFlags, WindowExt};
                let _ = w.restore_state(StateFlags::SIZE | StateFlags::POSITION | StateFlags::MAXIMIZED);
                // Windows: no system title bar; the app's own top bar has the window buttons
                // and drags the window (like a browser)
                #[cfg(target_os = "windows")]
                {
                    let _ = w.set_decorations(false);
                    let _ = w.set_shadow(true);
                }
                // opens maximised (taskbar still shown) the first time; after that the size and
                // place it was left at are kept
                if let Ok(dir) = app.path().app_data_dir() {
                    let flag = dir.join(".opened-maximised");
                    if !flag.exists() {
                        let _ = w.maximize();
                        let _ = fs::create_dir_all(&dir);
                        let _ = fs::write(&flag, b"1");
                    }
                }
                fit_window(&w);
                let _ = w.show();
                let _ = w.set_focus();
            }
            let root = app.path().app_data_dir()?;
            let store = Store::new(root)?;
            // unlocked copies of family files last one session only
            let _ = fs::remove_dir_all(store.root.join("unlocked"));
            app.manage(App { store, cur: Mutex::new(None), keys: Mutex::new(HashMap::new()), unlocked: Mutex::new(HashMap::new()), vault: true });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            list_trees,
            create_tree,
            open_tree,
            duplicate_tree,
            rename_tree,
            trash_tree,
            load_all,
            save_changes,
            export_tree,
            import_tree,
            read_family_file,
            put_media,
            get_media,
            get_file_media,
            copy_media,
            startup_file,
            take_opened_file,
            list_versions,
            save_version,
            restore_version,
            get_local,
            set_local,
            tree_lock,
            set_family_password,
            show_family_password,
            enter_family_password,
            file_lock,
            unlock_file,
            adopt_file_lock,
            branch_tree,
            read_tree,
            tree_path,
            backup_to_folder,
            relaunch_app,
            list_trash,
            untrash_tree,
            check_tree,
            recover_tree,
            print_page
        ])
        .build(tauri::generate_context!())
        .expect("error while starting Vamsam")
        .run(|handle, event| {
            // Mac: a family file double-clicked in Finder (also the one Vamsam was started with)
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = &event {
                for u in urls {
                    if let Ok(p) = u.to_file_path() {
                        let p = p.to_string_lossy().to_string();
                        if p.to_lowercase().ends_with(".vamsam") {
                            hand_over_file(handle, p);
                        }
                    }
                }
            }
            // unlocked copies of family files don't outlive the session
            if let tauri::RunEvent::Exit = event {
                if let Some(app) = handle.try_state::<App>() {
                    let _ = fs::remove_dir_all(app.unlock_dir());
                }
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Writes to the computer's real password store, so it only runs when asked: `cargo test -- --ignored`.
    #[test]
    #[ignore]
    fn the_family_password_is_kept_by_the_computer() {
        let kid = format!("vamsam-test-{}", new_id());
        vault_set(&kid, "mango tree on the terrace").unwrap();
        assert_eq!(vault_get(&kid).as_deref(), Some("mango tree on the terrace"));
        keyring::Entry::new(VAULT, &kid).unwrap().delete_credential().unwrap();
        assert_eq!(vault_get(&kid), None);
    }

    /// One computer: its own data folder, and passwords kept only in memory.
    fn computer(name: &str) -> App {
        let root = std::env::temp_dir().join("vamsam-tests").join(format!("{name}-{}", new_id()));
        App { store: Store::new(root).unwrap(), cur: Mutex::new(None), keys: Mutex::new(HashMap::new()), unlocked: Mutex::new(HashMap::new()), vault: false }
    }
    fn restart(app: App) -> App {
        App { store: Store::new(app.store.root.clone()).unwrap(), cur: Mutex::new(None), keys: Mutex::new(HashMap::new()), unlocked: Mutex::new(HashMap::new()), vault: false }
    }
    fn open(app: &App, id: &str) {
        *app.cur.lock().unwrap() = Some(Current { id: id.into(), conn: open_db(&app.store.tree_db(id)).unwrap() });
    }
    fn put(app: &App, table: &str, id: &str, data: &str) {
        let guard = app.cur.lock().unwrap();
        guard.as_ref().unwrap().conn.execute(
            &format!("INSERT INTO {table} (id, data, updated_at) VALUES (?1, ?2, 1) ON CONFLICT(id) DO UPDATE SET data = excluded.data"),
            params![id, data],
        ).unwrap();
    }
    fn file(app: &App, name: &str) -> String {
        app.store.root.join(name).to_string_lossy().to_string()
    }
    #[test]
    fn backups_go_to_the_folder_and_only_the_newest_are_kept() {
        let app = computer("backup");
        let id = app.store.create_tree("Narayan: family/tree?").unwrap();
        open(&app, &id);
        put(&app, "people", "p1", r#"{"id":"p1","given":"Rohun","notes":"private"}"#);
        let dir = app.store.root.join("backups");
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("Holiday photos.vamsam"), b"not ours").unwrap();
        for day in ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-03"] {
            backup_to_folder_in(&app, dir.to_string_lossy().into(), "Narayan: family/tree?".into(), day.into(), 2).unwrap();
        }
        let mut names: Vec<String> = fs::read_dir(&dir).unwrap().map(|x| x.unwrap().file_name().to_string_lossy().to_string()).collect();
        names.sort();
        let key = &id[id.len() - 6..];
        let named = |day: &str| format!("Narayan  family tree ({key}) - backup {day}.vamsam");
        assert_eq!(names, ["Holiday photos.vamsam".to_string(), named("2026-12-02"), named("2026-12-03")]);
        // another tree with the same name keeps its own backups and leaves these alone
        let twin = app.store.create_tree("Narayan: family/tree?").unwrap();
        open(&app, &twin);
        put(&app, "people", "p9", r#"{"id":"p9","given":"Someone else"}"#);
        backup_to_folder_in(&app, dir.to_string_lossy().into(), "Narayan: family/tree?".into(), "2026-12-03".into(), 1).unwrap();
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 4);
        open(&app, &id);
        // a backup is a whole tree, private notes included, that opens like any file
        let p = dir.join(named("2026-12-03")).to_string_lossy().to_string();
        assert!(people(&app, &p)[0].contains("private"));
        assert!(backup_to_folder_in(&app, dir.join("missing").to_string_lossy().into(), "x".into(), "2026-12-04".into(), 2).is_err());
        assert!(backup_to_folder_in(&app, dir.to_string_lossy().into(), "x".into(), "../../evil".into(), 2).is_err());
    }

    fn people(app: &App, path: &str) -> Vec<String> {
        let mut v: Vec<String> = Store::read_file(&app.resolve(path).unwrap()).unwrap()["people"].iter().map(|r| r.1.clone()).collect();
        v.sort();
        v
    }

    /// Makes a locked family file for trying the app by hand:
    /// `VAMSAM_SAMPLE=<path> cargo test locked_sample -- --ignored` (password: mango tree on the terrace).
    #[test]
    #[ignore]
    fn locked_sample() {
        let out = std::env::var("VAMSAM_SAMPLE").expect("set VAMSAM_SAMPLE to the file to write");
        let owner = computer("sample");
        let id = owner.store.create_tree("Sample locked family").unwrap();
        open(&owner, &id);
        for (p, name) in [("dad", "Krishnan"), ("mum", "Lakshmi"), ("me", "Arun")] {
            put(&owner, "people", p, &format!(r#"{{"id":"{p}","given":"{name}","family":"Raman"}}"#));
        }
        put(&owner, "unions", "u1", r#"{"id":"u1","partners":["dad","mum"]}"#);
        put(&owner, "links", "l1", r#"{"id":"l1","child":"me","union":"u1"}"#);
        set_family_password_in(&owner, "mango tree on the terrace".into()).unwrap();
        export_tree_in(&owner, out, true, None, None, None).unwrap();
    }

    #[test]
    fn family_files_travel_locked_between_computers() {
        let owner = computer("owner");
        let id = owner.store.create_tree("Raman family").unwrap();
        open(&owner, &id);
        for (p, name) in [("dad", "Krishnan"), ("mum", "Lakshmi"), ("me", "Arun")] {
            put(&owner, "people", p, &format!(r#"{{"id":"{p}","given":"{name}"}}"#));
        }
        put(&owner, "unions", "u1", r#"{"id":"u1","partners":["dad","mum"]}"#);
        put(&owner, "links", "l1", r#"{"id":"l1","child":"me","union":"u1"}"#);

        // no password yet: sharing asks for one first; backups stay plain
        let f = file(&owner, "family.vamsam");
        assert_eq!(export_tree_in(&owner, f.clone(), true, None, None, None).unwrap_err(), NEED_PASSWORD);
        let backup = file(&owner, "backup.vamsam");
        export_tree_in(&owner, backup.clone(), false, None, None, None).unwrap();
        assert!(!file_lock_in(&owner, backup).unwrap().locked);
        assert!(set_family_password_in(&owner, "short".into()).is_err());
        let st = set_family_password_in(&owner, "mango tree on the terrace".into()).unwrap();
        assert!(st.set && st.owner && st.known);
        export_tree_in(&owner, f.clone(), true, None, None, None).unwrap();
        let raw = fs::read(&f).unwrap();
        assert!(raw.starts_with(crypt::MAGIC));
        assert!(!raw.windows(8).any(|w| w == b"Krishnan"), "names must not be readable");

        // a relative's computer: asked once, wrong password refused
        let rel = computer("relative");
        let fl = file_lock_in(&rel, f.clone()).unwrap();
        assert!(fl.locked && !fl.known);
        assert_eq!(rel.resolve(&f).unwrap_err(), "LOCKED");
        assert_eq!(unlock_file_in(&rel, f.clone(), None, true).unwrap_err(), NEED_PASSWORD);
        assert_eq!(unlock_file_in(&rel, f.clone(), Some("mango tree".into()), true).unwrap_err(), crypt::WRONG_PASSWORD);
        unlock_file_in(&rel, f.clone(), Some("mango tree on the terrace".into()), false).unwrap();
        assert_eq!(people(&rel, &f).len(), 3);
        let rid = import_tree_in(&rel, f.clone()).unwrap();
        let info = rel.store.info(&rid).unwrap();
        assert_eq!(info.uid, owner.store.info(&id).unwrap().uid);
        assert!(info.kid.is_some() && !info.owner);
        open(&rel, &rid);
        assert!(set_family_password_in(&rel, "my own password".into()).is_err(), "only the owner changes it");
        assert!(show_family_password_in(&rel).is_ok());

        // their changes come back locked with the same password; the owner isn't asked
        put(&rel, "people", "me", r#"{"id":"me","given":"Arun","livesIn":"Chennai"}"#);
        let back = file(&rel, "back.vamsam");
        export_tree_in(&rel, back.clone(), true, None, None, None).unwrap();
        let back_at_owner = file(&owner, "back.vamsam");
        fs::copy(&back, &back_at_owner).unwrap();
        assert!(file_lock_in(&owner, back_at_owner.clone()).unwrap().known);
        unlock_file_in(&owner, back_at_owner.clone(), None, false).unwrap();
        assert!(people(&owner, &back_at_owner).iter().any(|p| p.contains("Chennai")));

        // the owner changes the password: new files need the new one, once
        set_family_password_in(&owner, "banyan by the river".into()).unwrap();
        assert_eq!(show_family_password_in(&owner).unwrap(), "banyan by the river");
        let f2 = file(&owner, "family2.vamsam");
        export_tree_in(&owner, f2.clone(), true, None, None, None).unwrap();
        assert!(!file_lock_in(&rel, f2.clone()).unwrap().known);
        unlock_file_in(&rel, f2.clone(), Some("banyan by the river".into()), true).unwrap();
        adopt_file_lock_in(&rel, f2.clone()).unwrap();
        assert_eq!(rel.store.info(&rid).unwrap().kid, owner.store.info(&id).unwrap().kid, "the copy moves to the new password");
        let old_back = file(&owner, "old.vamsam");
        fs::copy(&back, &old_back).unwrap();
        assert!(file_lock_in(&owner, old_back).unwrap().known, "files with the old password still open");

        // one side only, with its own password
        let only = Some(vec!["dad".to_string(), "me".to_string()]);
        let part = file(&owner, "dad.vamsam");
        export_tree_in(&owner, part.clone(), true, None, None, only.clone()).unwrap();
        unlock_file_in(&owner, part.clone(), None, false).unwrap();
        assert_eq!(people(&owner, &part).len(), 2);
        let bid = branch_tree_in(&owner, "Dad's side".into(), only.unwrap(), serde_json::json!({ "main": id, "of": "me", "side": "dad" }), Some("peacock feather blue".into())).unwrap();
        let b = owner.store.info(&bid).unwrap();
        assert!(b.owner && b.kid.is_some() && b.kid != owner.store.info(&id).unwrap().kid);
        assert_eq!(b.people, 2);
        assert!(branch_tree_in(&owner, "x".into(), vec![], serde_json::json!({}), Some("short".into())).is_err());
        assert_eq!(owner.store.list_trees().unwrap().len(), 2, "a refused copy leaves nothing behind");

        // after a restart without "remember", the relative types it once more to share
        let rel = restart(rel);
        open(&rel, &rid);
        assert!(!tree_lock_in(&rel).unwrap().known);
        assert_eq!(export_tree_in(&rel, file(&rel, "x.vamsam"), true, None, None, None).unwrap_err(), NEED_PASSWORD);
        assert_eq!(enter_family_password_in(&rel, "mango tree on the terrace".into(), false).unwrap_err(), crypt::WRONG_PASSWORD);
        assert!(enter_family_password_in(&rel, "banyan by the river".into(), false).unwrap().known);
        export_tree_in(&rel, file(&rel, "x.vamsam"), true, None, None, None).unwrap();
    }
}
