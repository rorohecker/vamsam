//! Tauri commands for the family tree. Storage logic lives in `store.rs`.

mod store;

use rusqlite::{params, Connection};
use serde::Deserialize;
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;
use store::{now_ms, open_db, Res, Store, TreeInfo, VersionInfo, MAX_MEDIA_BYTES, TABLES};
use tauri::{Manager, State};

struct Current {
    id: String,
    conn: Connection,
}

struct App {
    store: Store,
    cur: Mutex<Option<Current>>,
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
                .collect::<Result<Vec<_>, _>>()
                .map_err(e)?;
            out.insert(t.to_string(), rows);
        }
        Ok(out)
    })
}

#[tauri::command]
fn save_changes(app: State<App>, changes: Vec<Change>) -> Res<()> {
    let mut guard = app.cur.lock().map_err(e)?;
    let c = guard.as_mut().ok_or("No family tree is open.")?;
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

/* ---------- files ---------- */

#[tauri::command]
fn export_tree(app: State<App>, path: String, share: bool, stamp: Option<String>, media: Option<bool>) -> Res<()> {
    with_cur!(app, c => Store::export_with(&c.conn, &PathBuf::from(path), share, media.unwrap_or(false), stamp.as_deref()))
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
fn get_file_media(path: String, id: String) -> Res<tauri::ipc::Response> {
    Store::read_file_media(&PathBuf::from(path), &id).map(|(_, d)| tauri::ipc::Response::new(d))
}

/// Brings chosen photos/recordings from a family file into the open tree.
#[tauri::command]
fn copy_media(app: State<App>, path: String, ids: Vec<String>) -> Res<usize> {
    with_cur!(app, c => Store::copy_media_from(&c.conn, &PathBuf::from(path), &ids))
}

/// All rows of a family file, for the merge review. Nothing is imported.
#[tauri::command]
fn read_family_file(path: String) -> Res<HashMap<String, Vec<(String, String)>>> {
    Store::read_file(&PathBuf::from(path))
}

#[tauri::command]
fn import_tree(app: State<App>, path: String) -> Res<String> {
    app.store.import(&PathBuf::from(path))
}

/// A `.vamsam` file the app was opened with (double-clicked in Explorer/Finder).
#[tauri::command]
fn startup_file() -> Option<String> {
    std::env::args().skip(1).find(|a| a.to_lowercase().ends_with(".vamsam"))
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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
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
            app.manage(App { store, cur: Mutex::new(None) });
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
            list_versions,
            save_version,
            restore_version,
            get_local,
            set_local
        ])
        .run(tauri::generate_context!())
        .expect("error while running Vamsam");
}
