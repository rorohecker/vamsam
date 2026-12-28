//! On-disk layout (inside the app's data folder):
//!
//! ```text
//! trees/<tree-id>/tree.db            one SQLite file per family tree
//! trees/<tree-id>/versions/<ts>__<kind>.db   restorable full copies (see `versions_kept`)
//! trash/<tree-id>-<ts>/              deleted trees (moved, not destroyed)
//! local.json                         this computer's own settings (who you are, text size…)
//! ```
//!
//! A family file (`.vamsam`) is simply a compacted copy of `tree.db`. "Share" copies have
//! private notes, personal terms and the change history removed.

use rusqlite::{params, Connection, OpenFlags, OptionalExtension};
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

pub const TABLES: [&str; 6] = ["people", "unions", "links", "photos", "meta", "media"];
/// Photos and recordings: the bytes, kept apart from their details (table `media`) and loaded only when shown.
#[allow(dead_code)]
pub const MEDIA_DATA: &str = "media_data";
/// Largest single photo or recording accepted.
pub const MAX_MEDIA_BYTES: usize = 60 * 1024 * 1024;
/// How many versions of each kind are kept. Each kind has its own room, so the automatic ones never
/// push out a version someone saved by hand or the one taken before a merge or a restore.
pub fn versions_kept(kind: &str) -> usize {
    match kind {
        "auto" => 3,
        "manual" => 10,
        _ => 5,
    }
}
/// Fields that never leave this computer in a shared family file.
const PRIVATE_FIELDS: [&str; 3] = ["notes", "callLatin", "callTamil"];
/// Automatic versions are taken when a tree is opened, at most this often.
const AUTO_VERSION_EVERY_MS: i64 = 60 * 60 * 1000;

pub type Res<T> = Result<T, String>;
fn e<E: std::fmt::Display>(x: E) -> String {
    x.to_string()
}

pub fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

pub fn new_id() -> String {
    use std::hash::{BuildHasher, Hasher};
    // RandomState is seeded randomly, so this is unique enough for local ids
    let mut h = std::collections::hash_map::RandomState::new().build_hasher();
    h.write_i64(now_ms());
    format!("{:x}{:012x}", now_ms(), h.finish() & 0xffff_ffff_ffff)
}

pub fn open_db(path: &Path) -> rusqlite::Result<Connection> {
    let conn = Connection::open(path)?;
    conn.pragma_update(None, "journal_mode", "WAL")?;
    conn.pragma_update(None, "synchronous", "NORMAL")?;
    for t in TABLES {
        conn.execute_batch(&format!(
            "CREATE TABLE IF NOT EXISTS {t} (id TEXT PRIMARY KEY, data TEXT NOT NULL, updated_at INTEGER NOT NULL);"
        ))?;
    }
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS media_data (id TEXT PRIMARY KEY, mime TEXT NOT NULL, data BLOB NOT NULL);",
    )?;
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS changelog (
            seq INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, tbl TEXT NOT NULL,
            entity_id TEXT NOT NULL, action TEXT NOT NULL, data TEXT);",
    )?;
    Ok(conn)
}

#[derive(Serialize, Clone, Debug)]
pub struct TreeInfo {
    pub id: String,
    pub name: String,
    pub uid: String,
    pub people: i64,
    pub updated: i64,
    /// A copy of one side of another tree: { main, of, side, label }.
    pub branch: Option<serde_json::Value>,
    /// The family password this tree's files are locked with (its key id), if one is set.
    pub kid: Option<String>,
    /// This tree set its password (so it may change it); copies opened from a file may not.
    pub owner: bool,
    /// The file can't be opened at all (`check` finds smaller damage).
    pub damaged: bool,
}

/// A deleted tree that can still be brought back.
#[derive(Serialize, Clone, Debug)]
pub struct TrashInfo {
    /// Its folder in the trash.
    pub key: String,
    pub id: String,
    pub name: String,
    pub people: i64,
    pub deleted: i64,
}

/// What `check` found: `problem` is empty when the tree is fine.
#[derive(Serialize, Clone, Debug)]
pub struct Health {
    pub problem: String,
    /// Entries (people, couples…) that can't be read.
    pub unreadable: i64,
    /// The newest saved version that is undamaged, to go back to.
    pub good: Option<VersionInfo>,
}

#[derive(Serialize, Clone, Debug)]
pub struct VersionInfo {
    pub id: String,
    pub ts: i64,
    pub kind: String,
    pub people: i64,
}

fn read_info(conn: &Connection) -> (String, String) {
    let raw: Option<String> = conn
        .query_row("SELECT data FROM meta WHERE id = 'info'", [], |r| r.get(0))
        .optional()
        .ok()
        .flatten();
    let v: serde_json::Value = raw.and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default();
    (
        v.get("name").and_then(|x| x.as_str()).unwrap_or("Family tree").to_string(),
        v.get("uid").and_then(|x| x.as_str()).unwrap_or("").to_string(),
    )
}

fn write_info(conn: &Connection, name: &str, uid: &str) -> rusqlite::Result<()> {
    let data = serde_json::json!({ "id": "info", "name": name, "uid": uid }).to_string();
    conn.execute(
        "INSERT INTO meta (id, data, updated_at) VALUES ('info', ?1, ?2)
         ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at",
        params![data, now_ms()],
    )?;
    Ok(())
}

/// A meta row's JSON, if there is one.
pub fn read_meta(conn: &Connection, id: &str) -> Option<serde_json::Value> {
    let raw: Option<String> = conn
        .query_row("SELECT data FROM meta WHERE id = ?1", [id], |r| r.get(0))
        .optional()
        .ok()
        .flatten();
    raw.and_then(|s| serde_json::from_str(&s).ok())
}

pub fn write_meta(conn: &Connection, id: &str, v: &serde_json::Value) -> Res<()> {
    conn.execute(
        "INSERT INTO meta (id, data, updated_at) VALUES (?1, ?2, ?3)
         ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at",
        params![id, v.to_string(), now_ms()],
    )
    .map(|_| ())
    .map_err(e)
}

/// Keeps only the people in `ids`, with the couples, links, photos and recordings among them.
/// Nothing goes on the removed list: people simply left out of a copy are not "removed".
/// Parentless or single-parent branches left with too few people go too (see below).
pub fn keep_only(conn: &Connection, ids: &[String]) -> Res<()> {
    conn.execute_batch("DROP TABLE IF EXISTS temp.keep; CREATE TEMP TABLE keep (id TEXT PRIMARY KEY);").map_err(e)?;
    {
        let mut st = conn.prepare("INSERT OR IGNORE INTO temp.keep (id) VALUES (?1)").map_err(e)?;
        for id in ids {
            st.execute([id]).map_err(e)?;
        }
    }
    conn.execute_batch(
        "DELETE FROM people WHERE id NOT IN (SELECT id FROM temp.keep);
         DELETE FROM unions WHERE EXISTS (
             SELECT 1 FROM json_each(unions.data, '$.partners') j
             WHERE COALESCE(j.value, '') NOT IN (SELECT id FROM temp.keep));
         DELETE FROM links WHERE COALESCE(json_extract(data, '$.child'), '') NOT IN (SELECT id FROM temp.keep)
             OR COALESCE(json_extract(data, '$.union'), '') NOT IN (SELECT id FROM unions);
         -- what the copy would tidy away (and then list as removed, which a merge back would
         -- apply to the whole family) goes now: a parentless couple joining fewer than two
         -- brothers & sisters, and a single parent none of whose children came along
         DELETE FROM unions WHERE
             (COALESCE(json_array_length(data, '$.partners'), 0) = 0
              AND (SELECT COUNT(*) FROM links l WHERE json_extract(l.data, '$.union') = unions.id) < 2)
          OR (COALESCE(json_array_length(data, '$.partners'), 0) = 1
              AND NOT EXISTS (SELECT 1 FROM links l WHERE json_extract(l.data, '$.union') = unions.id));
         DELETE FROM links WHERE COALESCE(json_extract(data, '$.union'), '') NOT IN (SELECT id FROM unions);
         DELETE FROM photos WHERE id NOT IN (SELECT id FROM temp.keep);
         DELETE FROM media WHERE COALESCE(json_extract(data, '$.person'), '') NOT IN (SELECT id FROM temp.keep);
         DELETE FROM media_data WHERE id NOT IN (SELECT id FROM media);
         DROP TABLE temp.keep;",
    )
    .map_err(e)
}

fn people_count(conn: &Connection) -> i64 {
    conn.query_row("SELECT COUNT(*) FROM people", [], |r| r.get(0)).unwrap_or(0)
}

fn last_updated(conn: &Connection) -> i64 {
    TABLES
        .iter()
        .filter_map(|t| conn.query_row(&format!("SELECT MAX(updated_at) FROM {t}"), [], |r| r.get::<_, Option<i64>>(0)).ok().flatten())
        .max()
        .unwrap_or(0)
}

/// Copies a whole database (including anything still in its WAL) into a fresh, compact file.
fn vacuum_into(conn: &Connection, dest: &Path) -> Res<()> {
    if dest.exists() {
        fs::remove_file(dest).map_err(e)?;
    }
    conn.execute("VACUUM INTO ?1", params![dest.to_string_lossy()]).map_err(e)?;
    Ok(())
}

/// Reads through a tree file: the file itself, then every entry. Returns (problem, unreadable entries).
pub fn examine(path: &Path) -> (String, i64) {
    let conn = match Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY) {
        Ok(c) => c,
        Err(x) => return (x.to_string(), 0),
    };
    let mut problem = match conn.query_row("PRAGMA quick_check(1)", [], |r| r.get::<_, String>(0)) {
        Ok(s) if s == "ok" => String::new(),
        Ok(s) => s,
        Err(x) => x.to_string(),
    };
    let mut bad = 0;
    for t in TABLES {
        // older files don't have every table
        let there: i64 = conn.query_row("SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name=?1", [t], |r| r.get(0)).unwrap_or(0);
        if there == 0 {
            if t == "people" && problem.is_empty() {
                problem = "the list of people is missing".into();
            }
            continue;
        }
        let read = (|| -> rusqlite::Result<i64> {
            let mut n = 0;
            let mut st = conn.prepare(&format!("SELECT data FROM {t}"))?;
            let mut rows = st.query([])?;
            while let Some(r) = rows.next()? {
                if !readable(t, r.get::<_, String>(0).ok().as_deref()) {
                    n += 1;
                }
            }
            Ok(n)
        })();
        match read {
            Ok(n) => bad += n,
            Err(x) if problem.is_empty() => problem = x.to_string(),
            Err(_) => {}
        }
    }
    if problem.is_empty() && bad > 0 {
        problem = "some entries can’t be read".into();
    }
    (problem, bad)
}

/// Photos are plain text (a data address); everything else is a JSON object.
fn readable(table: &str, data: Option<&str>) -> bool {
    match data {
        None => false,
        Some(_) if table == "photos" => true,
        Some(d) => serde_json::from_str::<serde_json::Value>(d).map_or(false, |v| v.is_object()),
    }
}

fn remove_db_files(path: &Path) {
    for suffix in ["", "-wal", "-shm"] {
        let p = PathBuf::from(format!("{}{}", path.to_string_lossy(), suffix));
        let _ = fs::remove_file(p);
    }
}

pub struct Store {
    pub root: PathBuf,
}

impl Store {
    pub fn new(root: PathBuf) -> Res<Self> {
        fs::create_dir_all(root.join("trees")).map_err(e)?;
        let s = Store { root };
        s.migrate_legacy()?;
        Ok(s)
    }

    /// Version 0.1 kept a single `vamsam.db` in the data folder; move it into `trees/`.
    fn migrate_legacy(&self) -> Res<()> {
        let legacy = self.root.join("vamsam.db");
        if !legacy.exists() {
            return Ok(());
        }
        let conn = open_db(&legacy).map_err(e)?;
        if people_count(&conn) > 0 {
            let id = new_id();
            fs::create_dir_all(self.tree_dir(&id)).map_err(e)?;
            vacuum_into(&conn, &self.tree_db(&id))?;
            let c2 = open_db(&self.tree_db(&id)).map_err(e)?;
            write_info(&c2, "My family", &new_id()).map_err(e)?;
        }
        drop(conn);
        remove_db_files(&legacy);
        Ok(())
    }

    pub fn tree_dir(&self, id: &str) -> PathBuf {
        self.root.join("trees").join(id)
    }
    pub fn tree_db(&self, id: &str) -> PathBuf {
        self.tree_dir(id).join("tree.db")
    }
    fn versions_dir(&self, id: &str) -> PathBuf {
        self.tree_dir(id).join("versions")
    }
    fn check_id(id: &str) -> Res<()> {
        if id.is_empty() || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
            return Err("bad id".into());
        }
        Ok(())
    }

    pub fn info(&self, id: &str) -> Res<TreeInfo> {
        Self::check_id(id)?;
        let conn = Connection::open_with_flags(self.tree_db(id), OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(e)?;
        let (name, uid) = read_info(&conn);
        let lock = read_meta(&conn, "lock");
        Ok(TreeInfo {
            id: id.into(),
            name,
            uid,
            people: people_count(&conn),
            updated: last_updated(&conn),
            branch: read_meta(&conn, "branch"),
            kid: lock.as_ref().and_then(|l| l.get("kid")?.as_str().map(String::from)),
            owner: lock.as_ref().and_then(|l| l.get("owner")?.as_bool()).unwrap_or(false),
            damaged: conn.query_row("SELECT COUNT(*) FROM people", [], |r| r.get::<_, i64>(0)).is_err(),
        })
    }

    /// A tree whose file can't be opened is still listed, under the name its last version had.
    fn damaged_info(&self, id: &str) -> TreeInfo {
        let last = self.list_versions(id).ok().and_then(|v| v.into_iter().next());
        let from = last.as_ref().and_then(|v| Connection::open_with_flags(self.versions_dir(id).join(format!("{}.db", v.id)), OpenFlags::SQLITE_OPEN_READ_ONLY).ok());
        let (name, uid) = from.as_ref().map(read_info).unwrap_or_else(|| ("Family tree".into(), String::new()));
        TreeInfo {
            id: id.into(),
            name,
            uid,
            people: last.as_ref().map_or(0, |v| v.people),
            updated: last.as_ref().map_or(0, |v| v.ts),
            branch: None,
            kid: None,
            owner: false,
            damaged: true,
        }
    }

    /// Looks for damage in a tree and, if there is any, for the newest version without it.
    pub fn check(&self, id: &str) -> Res<Health> {
        Self::check_id(id)?;
        let (problem, unreadable) = examine(&self.tree_db(id));
        let good = if problem.is_empty() {
            None
        } else {
            self.list_versions(id)?.into_iter().find(|v| v.people > 0 && examine(&self.versions_dir(id).join(format!("{}.db", v.id))).0.is_empty())
        };
        Ok(Health { problem, unreadable, good })
    }

    pub fn list_trees(&self) -> Res<Vec<TreeInfo>> {
        let mut out = vec![];
        for entry in fs::read_dir(self.root.join("trees")).map_err(e)? {
            let entry = entry.map_err(e)?;
            let id = entry.file_name().to_string_lossy().to_string();
            if self.tree_db(&id).exists() {
                out.push(match self.info(&id) {
                    Ok(i) if !i.damaged => i,
                    _ => self.damaged_info(&id),
                });
            }
        }
        out.sort_by(|a, b| b.updated.cmp(&a.updated));
        Ok(out)
    }

    pub fn create_tree(&self, name: &str) -> Res<String> {
        let id = new_id();
        fs::create_dir_all(self.tree_dir(&id)).map_err(e)?;
        let conn = open_db(&self.tree_db(&id)).map_err(e)?;
        write_info(&conn, name, &new_id()).map_err(e)?;
        Ok(id)
    }

    pub fn duplicate_tree(&self, conn: &Connection, name: &str) -> Res<String> {
        let id = new_id();
        fs::create_dir_all(self.tree_dir(&id)).map_err(e)?;
        vacuum_into(conn, &self.tree_db(&id))?;
        let c2 = open_db(&self.tree_db(&id)).map_err(e)?;
        // a duplicate is a new, separate tree: not a side copy, and it sets its own password
        write_info(&c2, name, &new_id()).map_err(e)?;
        c2.execute("DELETE FROM meta WHERE id IN ('branch', 'lock')", []).map_err(e)?;
        Ok(id)
    }

    /// A copy of one side of the open tree: only the people in `ids`. It keeps the family id,
    /// so changes can be merged either way, and remembers which tree and side it came from.
    pub fn branch_tree(&self, conn: &Connection, name: &str, ids: &[String], branch: &serde_json::Value) -> Res<String> {
        let id = new_id();
        fs::create_dir_all(self.tree_dir(&id)).map_err(e)?;
        let made = (|| -> Res<()> {
            vacuum_into(conn, &self.tree_db(&id))?;
            let c2 = open_db(&self.tree_db(&id)).map_err(e)?;
            let (_, uid) = read_info(&c2);
            write_info(&c2, name, &uid).map_err(e)?;
            keep_only(&c2, ids)?;
            c2.execute("DELETE FROM changelog", []).map_err(e)?;
            write_meta(&c2, "branch", branch)?;
            c2.execute_batch("VACUUM").map_err(e)?;
            Ok(())
        })();
        if made.is_err() {
            let _ = fs::remove_dir_all(self.tree_dir(&id));
        }
        made.map(|_| id)
    }

    pub fn rename(conn: &Connection, name: &str) -> Res<()> {
        let (_, uid) = read_info(conn);
        write_info(conn, name, &uid).map_err(e)
    }

    pub fn trash_tree(&self, id: &str) -> Res<()> {
        Self::check_id(id)?;
        let dest = self.root.join("trash").join(format!("{id}-{}", now_ms()));
        fs::create_dir_all(self.root.join("trash")).map_err(e)?;
        fs::rename(self.tree_dir(id), dest).map_err(e)
    }

    pub fn list_trash(&self) -> Res<Vec<TrashInfo>> {
        let dir = self.root.join("trash");
        let mut out = vec![];
        if !dir.exists() {
            return Ok(out);
        }
        for entry in fs::read_dir(&dir).map_err(e)? {
            let entry = entry.map_err(e)?;
            let key = entry.file_name().to_string_lossy().to_string();
            let Some((id, ts)) = key.rsplit_once('-') else { continue };
            let Ok(deleted) = ts.parse::<i64>() else { continue };
            let db = entry.path().join("tree.db");
            if !db.exists() {
                continue;
            }
            let (name, people) = match Connection::open_with_flags(&db, OpenFlags::SQLITE_OPEN_READ_ONLY) {
                Ok(c) => (read_info(&c).0, people_count(&c)),
                Err(_) => ("Family tree".into(), 0),
            };
            out.push(TrashInfo { id: id.into(), name, people, deleted, key: key.clone() });
        }
        out.sort_by(|a, b| b.deleted.cmp(&a.deleted));
        Ok(out)
    }

    /// Brings a deleted tree back, with its versions. Returns its id.
    pub fn untrash_tree(&self, key: &str) -> Res<String> {
        Self::check_id(key)?;
        let src = self.root.join("trash").join(key);
        if !src.join("tree.db").exists() {
            return Err("That tree is no longer in the trash.".into());
        }
        let id = key.rsplit_once('-').map(|x| x.0.to_string()).unwrap_or_default();
        Self::check_id(&id)?;
        let id = if self.tree_dir(&id).exists() { new_id() } else { id };
        fs::rename(&src, self.tree_dir(&id)).map_err(e)?;
        Ok(id)
    }

    /// Writes a family file. `share` strips private notes, personal terms and history.
    /// `stamp` (JSON: who made the file, when, with which app version) is stored as meta 'shared'.
    #[allow(dead_code)]
    pub fn export(conn: &Connection, dest: &Path, share: bool, stamp: Option<&str>) -> Res<()> {
        Self::export_with(conn, dest, share, false, stamp)
    }

    /// `with_media`: a share copy that keeps photos and recordings (the bigger "photos & recordings" file).
    pub fn export_with(conn: &Connection, dest: &Path, share: bool, with_media: bool, stamp: Option<&str>) -> Res<()> {
        Self::export_part(conn, dest, share, with_media, stamp, None)
    }

    /// `only`: a family file with just these people (one side of the family).
    pub fn export_part(conn: &Connection, dest: &Path, share: bool, with_media: bool, stamp: Option<&str>, only: Option<&[String]>) -> Res<()> {
        vacuum_into(conn, dest)?;
        let out = Connection::open(dest).map_err(e)?;
        if let Some(st) = stamp {
            out.execute(
                "INSERT INTO meta (id, data, updated_at) VALUES ('shared', ?1, ?2)
                 ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at",
                params![st, now_ms()],
            )
            .map_err(e)?;
        }
        if share {
            let rows: Vec<(String, String)> = {
                let mut st = out.prepare("SELECT id, data FROM people").map_err(e)?;
                let r = st
                    .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
                    .map_err(e)?
                    .collect::<Result<_, _>>()
                    .map_err(e)?;
                r
            };
            for (id, data) in rows {
                let mut v: serde_json::Value = serde_json::from_str(&data).map_err(e)?;
                if let Some(o) = v.as_object_mut() {
                    for f in PRIVATE_FIELDS {
                        o.remove(f);
                    }
                    // edit times too: not even *when* a private note changed leaves this computer
                    if let Some(ft) = o.get_mut("_ft").and_then(|x| x.as_object_mut()) {
                        for f in PRIVATE_FIELDS {
                            ft.remove(f);
                        }
                    }
                }
                out.execute("UPDATE people SET data = ?1 WHERE id = ?2", params![v.to_string(), id]).map_err(e)?;
            }
            out.execute("DELETE FROM changelog", []).map_err(e)?;
            if !with_media {
                // the everyday family file stays small: albums and recordings travel separately
                out.execute("DELETE FROM media", []).map_err(e)?;
                out.execute("DELETE FROM media_data", []).map_err(e)?;
            }
            // keep what merging needs: the family id, the file format and who was removed
            out.execute("DELETE FROM meta WHERE id NOT IN ('info', 'format', 'removed', 'shared')", []).map_err(e)?;
            if let Some(ids) = only {
                keep_only(&out, ids)?;
            }
            // rewrite the file so deleted text can't be recovered from free pages
            out.execute_batch("VACUUM").map_err(e)?;
        }
        Ok(())
    }

    /// Reads every row of a family file without importing it (for reviewing a merge).
    /// Tables a file doesn't have (older or newer versions) simply come back empty.
    pub fn read_file(src: &Path) -> Res<std::collections::HashMap<String, Vec<(String, String)>>> {
        let bad = || "That file isn’t a Vamsam family file.".to_string();
        let conn = Connection::open_with_flags(src, OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(|_| bad())?;
        let has = |t: &str| -> bool {
            conn.query_row("SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name=?1", [t], |r| r.get::<_, i64>(0))
                .map(|n| n > 0)
                .unwrap_or(false)
        };
        if !has("people") {
            return Err(bad());
        }
        let mut out = std::collections::HashMap::new();
        for t in TABLES {
            let mut rows = vec![];
            if has(t) {
                let mut st = conn.prepare(&format!("SELECT id, data FROM {t}")).map_err(e)?;
                rows = st
                    .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
                    .map_err(e)?
                    .collect::<Result<Vec<_>, _>>()
                    .map_err(e)?;
            }
            out.insert(t.to_string(), rows);
        }
        Ok(out)
    }

    /// One photo or recording from a family file (for previews in the merge review).
    pub fn read_file_media(src: &Path, id: &str) -> Res<(String, Vec<u8>)> {
        let conn = Connection::open_with_flags(src, OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(e)?;
        conn.query_row("SELECT mime, data FROM media_data WHERE id = ?1", [id], |r| Ok((r.get(0)?, r.get(1)?)))
            .map_err(|_| "That photo or recording isn’t in the file.".to_string())
    }

    /// Copies the bytes of chosen photos/recordings from a family file into an open tree.
    pub fn copy_media_from(conn: &Connection, src: &Path, ids: &[String]) -> Res<usize> {
        let other = Connection::open_with_flags(src, OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(e)?;
        let mut n = 0;
        for id in ids {
            let row: Option<(String, Vec<u8>)> = other
                .query_row("SELECT mime, data FROM media_data WHERE id = ?1", [id], |r| Ok((r.get(0)?, r.get(1)?)))
                .optional()
                .unwrap_or(None);
            if let Some((mime, data)) = row {
                conn.execute(
                    "INSERT INTO media_data (id, mime, data) VALUES (?1, ?2, ?3)
                     ON CONFLICT(id) DO UPDATE SET mime = excluded.mime, data = excluded.data",
                    params![id, mime, data],
                )
                .map_err(e)?;
                n += 1;
            }
        }
        Ok(n)
    }

    /// Bytes no longer listed in `media` (removed, and past any undo) are deleted when a tree opens.
    pub fn tidy_media(conn: &Connection) -> Res<()> {
        conn.execute("DELETE FROM media_data WHERE id NOT IN (SELECT id FROM media)", []).map_err(e)?;
        Ok(())
    }

    /// Imports a family file as a new tree. Keeps its family-tree uid (for future merging).
    pub fn import(&self, src: &Path) -> Res<String> {
        let conn = Connection::open_with_flags(src, OpenFlags::SQLITE_OPEN_READ_ONLY)
            .map_err(|_| "That file isn’t a Vamsam family file.".to_string())?;
        let ok: i64 = conn
            .query_row("SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='people'", [], |r| r.get(0))
            .map_err(|_| "That file isn’t a Vamsam family file.".to_string())?;
        if ok == 0 {
            return Err("That file isn’t a Vamsam family file.".into());
        }
        let id = new_id();
        fs::create_dir_all(self.tree_dir(&id)).map_err(e)?;
        vacuum_into(&conn, &self.tree_db(&id))?;
        let c2 = open_db(&self.tree_db(&id)).map_err(e)?;
        let (name, uid) = read_info(&c2);
        let stem = src.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
        let name = if name == "Family tree" && !stem.is_empty() { stem } else { name };
        let uid = if uid.is_empty() { new_id() } else { uid };
        write_info(&c2, &name, &uid).map_err(e)?;
        Ok(id)
    }

    /* ---------- versions ---------- */

    pub fn list_versions(&self, id: &str) -> Res<Vec<VersionInfo>> {
        Self::check_id(id)?;
        let dir = self.versions_dir(id);
        let mut out = vec![];
        if !dir.exists() {
            return Ok(out);
        }
        for entry in fs::read_dir(&dir).map_err(e)? {
            let path = entry.map_err(e)?.path();
            if path.extension().and_then(|x| x.to_str()) != Some("db") {
                continue;
            }
            let stem = path.file_stem().unwrap().to_string_lossy().to_string();
            let mut parts = stem.splitn(2, "__");
            let ts = parts.next().and_then(|x| x.parse::<i64>().ok()).unwrap_or(0);
            let kind = parts.next().unwrap_or("manual").to_string();
            let people = Connection::open_with_flags(&path, OpenFlags::SQLITE_OPEN_READ_ONLY)
                .map(|c| people_count(&c))
                .unwrap_or(0);
            out.push(VersionInfo { id: stem, ts, kind, people });
        }
        out.sort_by(|a, b| b.ts.cmp(&a.ts));
        Ok(out)
    }

    pub fn save_version(&self, id: &str, conn: &Connection, kind: &str) -> Res<VersionInfo> {
        Self::check_id(id)?;
        Self::check_id(kind)?;
        let dir = self.versions_dir(id);
        fs::create_dir_all(&dir).map_err(e)?;
        let mut ts = now_ms();
        // keep ids unique even when two versions are saved in the same millisecond
        while dir.join(format!("{ts}__{kind}.db")).exists() {
            ts += 1;
        }
        let stem = format!("{ts}__{kind}");
        vacuum_into(conn, &dir.join(format!("{stem}.db")))?;
        let all = self.list_versions(id)?;
        for old in all.iter().filter(|v| v.kind == kind).skip(versions_kept(kind)) {
            let _ = fs::remove_file(dir.join(format!("{}.db", old.id)));
        }
        Ok(VersionInfo { id: stem, ts, kind: kind.into(), people: people_count(conn) })
    }

    /// Takes an automatic version if the newest one is over an hour old and the tree has changed since.
    pub fn maybe_auto_version(&self, id: &str, conn: &Connection) -> Res<()> {
        if people_count(conn) == 0 {
            return Ok(());
        }
        let latest = self.list_versions(id)?.first().map(|v| v.ts).unwrap_or(0);
        // a damaged tree is never copied over the good versions
        if now_ms() - latest > AUTO_VERSION_EVERY_MS && last_updated(conn) > latest && examine(&self.tree_db(id)).0.is_empty() {
            self.save_version(id, conn, "auto")?;
        }
        Ok(())
    }

    /// Replaces the tree with a saved version. The current state is kept as a version first.
    /// The caller must have closed every connection to the tree.
    pub fn restore_version(&self, id: &str, vid: &str) -> Res<()> {
        Self::check_id(id)?;
        Self::check_id(vid)?;
        let src = self.versions_dir(id).join(format!("{vid}.db"));
        if !src.exists() {
            return Err("That version no longer exists.".into());
        }
        let tmp = self.tree_dir(id).join("restore.tmp");
        fs::copy(&src, &tmp).map_err(e)?;
        let db = self.tree_db(id);
        let kept = open_db(&db).map_err(e).and_then(|cur| self.save_version(id, &cur, "before-restore"));
        if let Err(why) = kept {
            // Too damaged to copy as a version: its files are set aside as they are. A tree that is
            // fine but couldn't be copied (a full disk) is left alone.
            if examine(&db).0.is_empty() {
                let _ = fs::remove_file(&tmp);
                return Err(why);
            }
            let aside = self.root.join("damaged").join(format!("{id}-{}", now_ms()));
            fs::create_dir_all(&aside).map_err(e)?;
            for suffix in ["", "-wal", "-shm"] {
                let f = PathBuf::from(format!("{}{}", db.to_string_lossy(), suffix));
                if f.exists() {
                    fs::copy(&f, aside.join(format!("tree.db{suffix}"))).map_err(e)?;
                }
            }
        }
        remove_db_files(&db);
        fs::rename(&tmp, &db).map_err(e)?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// All test folders live in one place; ones left from earlier runs (over an hour old) are removed.
    fn tests_dir() -> PathBuf {
        let d = std::env::temp_dir().join("vamsam-tests");
        let _ = fs::create_dir_all(&d);
        if let Ok(rd) = fs::read_dir(&d) {
            for e in rd.flatten() {
                let old = e.metadata().and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok()).map_or(false, |a| a.as_secs() > 3600);
                if old {
                    let _ = fs::remove_dir_all(e.path());
                    let _ = fs::remove_file(e.path());
                }
            }
        }
        d
    }

    fn tmp_root(name: &str) -> PathBuf {
        let p = tests_dir().join(format!("{name}-{}", new_id()));
        let _ = fs::remove_dir_all(&p);
        p
    }
    fn put(conn: &Connection, table: &str, id: &str, data: &str) {
        conn.execute(
            &format!("INSERT INTO {table} (id, data, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT(id) DO UPDATE SET data=excluded.data, updated_at=excluded.updated_at"),
            params![id, data, now_ms()],
        )
        .unwrap();
    }

    #[test]
    fn create_list_duplicate_rename_trash() {
        let s = Store::new(tmp_root("crud")).unwrap();
        let a = s.create_tree("Raman family").unwrap();
        let ca = open_db(&s.tree_db(&a)).unwrap();
        put(&ca, "people", "p1", r#"{"id":"p1","given":"Meera"}"#);
        let b = s.duplicate_tree(&ca, "Copy").unwrap();
        let trees = s.list_trees().unwrap();
        assert_eq!(trees.len(), 2);
        let ib = s.info(&b).unwrap();
        assert_eq!(ib.name, "Copy");
        assert_eq!(ib.people, 1);
        assert_ne!(ib.uid, s.info(&a).unwrap().uid, "duplicate must be a separate tree");
        Store::rename(&ca, "Renamed").unwrap();
        assert_eq!(s.info(&a).unwrap().name, "Renamed");
        drop(ca);
        s.trash_tree(&b).unwrap();
        assert_eq!(s.list_trees().unwrap().len(), 1);
    }

    #[test]
    fn share_export_strips_private_data_and_import_keeps_uid() {
        let s = Store::new(tmp_root("share")).unwrap();
        let a = s.create_tree("Hale family").unwrap();
        let c = open_db(&s.tree_db(&a)).unwrap();
        put(&c, "people", "p1", r#"{"id":"p1","given":"Anne","notes":"SECRET-NOTE","callTamil":"x","phone":"123"}"#);
        put(&c, "meta", "settings", r#"{"id":"settings","selfId":"p1"}"#);
        c.execute("INSERT INTO changelog (ts,tbl,entity_id,action,data) VALUES (1,'people','p1','upsert','SECRET-NOTE')", []).unwrap();
        let dir = tmp_root("share-out");
        fs::create_dir_all(&dir).unwrap();
        let shared = dir.join("hale.vamsam");
        Store::export(&c, &shared, true, None).unwrap();
        let bytes = fs::read(&shared).unwrap();
        let hay = String::from_utf8_lossy(&bytes);
        assert!(!hay.contains("SECRET-NOTE"), "notes must not be anywhere in a shared file");
        assert!(hay.contains("123"), "contact info is shared");
        let full = dir.join("full.vamsam");
        Store::export(&c, &full, false, None).unwrap();
        assert!(String::from_utf8_lossy(&fs::read(&full).unwrap()).contains("SECRET-NOTE"));

        let s2 = Store::new(tmp_root("share-import")).unwrap();
        let b = s2.import(&shared).unwrap();
        let ib = s2.info(&b).unwrap();
        assert_eq!(ib.name, "Hale family");
        assert_eq!(ib.uid, s.info(&a).unwrap().uid);
        let cb = open_db(&s2.tree_db(&b)).unwrap();
        let settings: i64 = cb.query_row("SELECT COUNT(*) FROM meta WHERE id='settings'", [], |r| r.get(0)).unwrap();
        assert_eq!(settings, 0, "the sender's own settings (who they are) are not shared");
    }

    #[test]
    fn shared_file_keeps_merge_info_and_can_be_read() {
        let root = tmp_root("merge");
        let s = Store::new(root.clone()).unwrap();
        let id = s.create_tree("Kin").unwrap();
        let c = open_db(&s.tree_db(&id)).unwrap();
        put(&c, "people", "p1", r#"{"id":"p1","given":"Ravi","notes":"secret","futureField":"kept","_ft":{"notes":5,"given":6}}"#);
        put(&c, "meta", "removed", r#"{"people":{"p9":1}}"#);
        put(&c, "meta", "format", r#"{"format":2}"#);
        put(&c, "meta", "settings", r#"{"x":1}"#);
        let f = root.join("share.vamsam");
        Store::export(&c, &f, true, Some(r#"{"by":"Meera"}"#)).unwrap();
        let rows = Store::read_file(&f).unwrap();
        let meta: Vec<&str> = rows["meta"].iter().map(|(i, _)| i.as_str()).collect();
        for k in ["info", "removed", "format", "shared"] {
            assert!(meta.contains(&k), "missing meta {k}");
        }
        assert!(!meta.contains(&"settings"));
        let p = &rows["people"][0].1;
        assert!(p.contains("futureField") && !p.contains("secret"));
        assert!(!p.contains("notes") && p.contains(r#""given":6"#), "private edit times must not be shared: {p}");
        assert!(Store::read_file(&root.join("nope.vamsam")).is_err());
    }

    #[test]
    fn media_stays_out_of_family_files_unless_asked() {
        let root = tmp_root("media");
        let s = Store::new(root.clone()).unwrap();
        let id = s.create_tree("Kin").unwrap();
        let c = open_db(&s.tree_db(&id)).unwrap();
        put(&c, "media", "m1", r#"{"id":"m1","person":"p1","kind":"photo"}"#);
        c.execute("INSERT INTO media_data (id, mime, data) VALUES ('m1', 'image/jpeg', x'ffd8ff')", []).unwrap();
        c.execute("INSERT INTO media_data (id, mime, data) VALUES ('orphan', 'image/jpeg', x'00')", []).unwrap();
        let plain = root.join("plain.vamsam");
        Store::export(&c, &plain, true, None).unwrap();
        let rows = Store::read_file(&plain).unwrap();
        assert!(rows["media"].is_empty());
        assert!(Store::read_file_media(&plain, "m1").is_err());
        let rich = root.join("rich.vamsam");
        Store::export_with(&c, &rich, true, true, None).unwrap();
        assert_eq!(Store::read_file(&rich).unwrap()["media"].len(), 1);
        assert_eq!(Store::read_file_media(&rich, "m1").unwrap().1, vec![0xff, 0xd8, 0xff]);
        // copying into another tree, and tidying bytes nobody lists
        let id2 = s.create_tree("Other").unwrap();
        let c2 = open_db(&s.tree_db(&id2)).unwrap();
        assert_eq!(Store::copy_media_from(&c2, &rich, &["m1".into(), "nope".into()]).unwrap(), 1);
        Store::tidy_media(&c).unwrap();
        let left: i64 = c.query_row("SELECT COUNT(*) FROM media_data", [], |r| r.get(0)).unwrap();
        assert_eq!(left, 1);
    }

    #[test]
    fn side_copies_keep_only_their_people() {
        let root = tmp_root("branch");
        let s = Store::new(root.clone()).unwrap();
        let id = s.create_tree("Raman family").unwrap();
        let c = open_db(&s.tree_db(&id)).unwrap();
        // dad + mum (u1) with child me; mum's parents (u2); dad and his sister, whose parents aren't
        // in the tree (u3, no partners); a parentless pair who both come along (u5)
        for p in ["dad", "mum", "me", "gran", "gramps", "aunt", "sib1", "sib2"] {
            put(&c, "people", p, &format!(r#"{{"id":"{p}"}}"#));
        }
        put(&c, "unions", "u1", r#"{"id":"u1","partners":["dad","mum"]}"#);
        put(&c, "unions", "u2", r#"{"id":"u2","partners":["gran","gramps"]}"#);
        put(&c, "unions", "u3", r#"{"id":"u3","partners":[]}"#);
        put(&c, "unions", "u5", r#"{"id":"u5","partners":[]}"#);
        put(&c, "links", "l1", r#"{"id":"l1","child":"me","union":"u1"}"#);
        put(&c, "links", "l2", r#"{"id":"l2","child":"mum","union":"u2"}"#);
        put(&c, "links", "l3", r#"{"id":"l3","child":"dad","union":"u3"}"#);
        put(&c, "links", "l4", r#"{"id":"l4","child":"aunt","union":"u3"}"#);
        put(&c, "links", "l5", r#"{"id":"l5","child":"sib1","union":"u5"}"#);
        put(&c, "links", "l6", r#"{"id":"l6","child":"sib2","union":"u5"}"#);
        put(&c, "photos", "gran", "data:x");
        put(&c, "media", "m1", r#"{"id":"m1","person":"gran"}"#);
        put(&c, "media", "m2", r#"{"id":"m2","person":"dad"}"#);
        put(&c, "meta", "removed", r#"{"people":{"old":1}}"#);
        let keep: Vec<String> = ["dad", "mum", "me", "sib1", "sib2"].iter().map(|x| x.to_string()).collect();
        let b = s.branch_tree(&c, "Raman family (Dad's side)", &keep, &serde_json::json!({ "main": id, "of": "me", "side": "dad" })).unwrap();
        let info = s.info(&b).unwrap();
        assert_eq!(info.uid, s.info(&id).unwrap().uid, "a side copy is the same family");
        assert_eq!(info.people, 5);
        assert_eq!(info.branch.unwrap()["side"], "dad");
        let rows = Store::read_file(&s.tree_db(&b)).unwrap();
        let ids = |t: &str| {
            let mut v: Vec<String> = rows[t].iter().map(|r| r.0.clone()).collect();
            v.sort();
            v
        };
        // u3 would hold dad alone: the copy would tidy it away and list it as removed, which merged
        // back would cut the aunt loose. So it doesn't travel; u5 still joins both siblings.
        assert_eq!(ids("unions"), ["u1", "u5"]);
        assert_eq!(ids("links"), ["l1", "l5", "l6"]);
        assert!(ids("photos").is_empty());
        assert_eq!(ids("media"), ["m2"]);
        assert!(rows["meta"].iter().any(|r| r.0 == "removed" && r.1.contains("old")), "nobody left out is marked removed");
        // a one-side family file
        let f = root.join("dad.vamsam");
        Store::export_part(&c, &f, true, false, None, Some(&keep)).unwrap();
        let rows = Store::read_file(&f).unwrap();
        assert_eq!(rows["people"].len(), 5);
        assert!(!rows["unions"].iter().any(|r| r.0 == "u3"));
        assert!(!rows["meta"].iter().any(|r| r.0 == "branch" || r.0 == "lock"));
        // a duplicate is not a side copy
        let cb = open_db(&s.tree_db(&b)).unwrap();
        let d = s.duplicate_tree(&cb, "dup").unwrap();
        assert!(s.info(&d).unwrap().branch.is_none());
    }

    #[test]
    fn import_rejects_non_family_files() {
        let s = Store::new(tmp_root("bad")).unwrap();
        let f = tests_dir().join(format!("not-a-tree-{}.vamsam", new_id()));
        fs::write(&f, b"hello").unwrap();
        assert!(s.import(&f).is_err());
    }

    #[test]
    fn keeps_versions_of_each_kind_and_restores() {
        let s = Store::new(tmp_root("versions")).unwrap();
        let a = s.create_tree("T").unwrap();
        {
            let c = open_db(&s.tree_db(&a)).unwrap();
            put(&c, "people", "p1", r#"{"id":"p1"}"#);
            let first = s.save_version(&a, &c, "manual").unwrap();
            let merge = s.save_version(&a, &c, "before-merge").unwrap();
            for i in 2..=5 {
                put(&c, "people", &format!("p{i}"), r#"{}"#);
                s.save_version(&a, &c, "auto").unwrap();
            }
            let vs = s.list_versions(&a).unwrap();
            assert_eq!(vs.iter().filter(|v| v.kind == "auto").count(), 3, "the oldest automatic ones are dropped");
            assert!(vs.iter().any(|v| v.id == first.id), "one saved by hand is not pushed out");
            assert!(vs.iter().any(|v| v.id == merge.id), "nor is the one before a merge");
            assert_eq!(vs[0].people, 5);
        }
        let oldest = s.list_versions(&a).unwrap().into_iter().filter(|v| v.kind == "auto").last().unwrap();
        assert_eq!(oldest.people, 3);
        s.restore_version(&a, &oldest.id).unwrap();
        let c = open_db(&s.tree_db(&a)).unwrap();
        assert_eq!(people_count(&c), 3);
        let vs = s.list_versions(&a).unwrap();
        assert_eq!(vs[0].kind, "before-restore");
        assert_eq!(vs[0].people, 5, "the state before restoring is kept");
    }

    #[test]
    fn a_deleted_tree_comes_back_with_its_versions() {
        let s = Store::new(tmp_root("untrash")).unwrap();
        let a = s.create_tree("Raman family").unwrap();
        {
            let c = open_db(&s.tree_db(&a)).unwrap();
            put(&c, "people", "p1", r#"{"id":"p1"}"#);
            s.save_version(&a, &c, "manual").unwrap();
        }
        s.trash_tree(&a).unwrap();
        assert!(s.list_trees().unwrap().is_empty());
        let t = s.list_trash().unwrap();
        assert_eq!((t.len(), t[0].name.as_str(), t[0].people), (1, "Raman family", 1));
        assert!(s.untrash_tree("../trees").is_err());
        assert_eq!(s.untrash_tree(&t[0].key).unwrap(), a);
        assert_eq!(s.info(&a).unwrap().people, 1);
        assert_eq!(s.list_versions(&a).unwrap().len(), 1);
        assert!(s.list_trash().unwrap().is_empty());
        assert!(s.untrash_tree(&t[0].key).is_err());
    }

    #[test]
    fn damage_is_noticed_and_the_last_good_version_offered() {
        let s = Store::new(tmp_root("damage")).unwrap();
        let a = s.create_tree("T").unwrap();
        let good = {
            let c = open_db(&s.tree_db(&a)).unwrap();
            put(&c, "people", "p1", r#"{"id":"p1"}"#);
            put(&c, "photos", "p1", "data:image/jpeg;base64,xyz");
            assert_eq!(s.check(&a).unwrap().problem, "");
            let good = s.save_version(&a, &c, "manual").unwrap();
            // one entry is cut short
            put(&c, "people", "p2", r#"{"id":"p2","giv"#);
            s.save_version(&a, &c, "manual").unwrap(); // and this version has it too
            good
        };
        let h = s.check(&a).unwrap();
        assert_eq!(h.unreadable, 1);
        assert!(!h.problem.is_empty());
        assert_eq!(h.good.unwrap().id, good.id);
        // the whole file is ruined: still listed, and the good version still restores
        remove_db_files(&s.tree_db(&a));
        fs::write(s.tree_db(&a), vec![7u8; 9000]).unwrap();
        let l = s.list_trees().unwrap();
        assert_eq!((l.len(), l[0].damaged, l[0].name.as_str()), (1, true, "T"));
        let h = s.check(&a).unwrap();
        assert_eq!(h.good.unwrap().id, good.id);
        s.restore_version(&a, &good.id).unwrap();
        assert_eq!(s.check(&a).unwrap().problem, "");
        assert_eq!(s.info(&a).unwrap().people, 1);
        assert_eq!(fs::read_dir(s.root.join("damaged")).unwrap().count(), 1, "the damaged file is set aside, not destroyed");
    }

    #[test]
    fn migrates_single_file_from_0_1() {
        let root = tmp_root("legacy");
        fs::create_dir_all(&root).unwrap();
        {
            let c = open_db(&root.join("vamsam.db")).unwrap();
            put(&c, "people", "p1", r#"{"id":"p1"}"#);
        }
        let s = Store::new(root.clone()).unwrap();
        let trees = s.list_trees().unwrap();
        assert_eq!(trees.len(), 1);
        assert_eq!(trees[0].name, "My family");
        assert!(!root.join("vamsam.db").exists());
    }
}
