# Vamsam (desktop app)

A local-first family tree. Tauri 2 (Rust) shell + SQLite + a plain HTML/CSS/JS interface (no Node, no build step).

## Run it

```powershell
cd app/src-tauri
cargo tauri dev
```

The first build takes a few minutes; later ones are quick. If the project sits in a synced folder (OneDrive,
Dropbox), keep the multi-GB build output out of it with a local, untracked `src-tauri/.cargo/config.toml`:

```toml
[build]
target-dir = "C:/path/outside/the/synced/folder"
```

To preview only the interface in a browser (saves to the browser's localStorage instead of SQLite):

```powershell
python -m http.server 5178 --directory app/src
```

## Build the app

```powershell
cd app/src-tauri
cargo tauri build --no-bundle
```

Produces `vamsam.exe` in the build folder's `release/`.

## Make installers

```powershell
cd app/src-tauri
cargo tauri build
```

Makes the Windows installer `release/bundle/nsis/Vamsam_<version>_x64-setup.exe` (per-user, no admin needed,
registers `.vamsam` files). Mac installers can only be built on a Mac: push the repo to GitHub and run the
**Installers** workflow (`.github/workflows/installers.yml`), which builds both for free. Installers are
unsigned, so see [../INSTALL.md](../INSTALL.md) for the one-time warning steps to give relatives.

## Tests

- Storage (Rust): `cargo test` in `app/src-tauri`.
- Relationships, merging, layout, saving: `node app/tests/run.mjs`, or without Node run
  `python -m http.server 5179 --directory app` and open <http://localhost:5179/tests/>.

The **Installers** workflow runs both and publishes a release only if they pass.

## Releasing an update

Installed apps check `releases/latest/download/updates.json` on GitHub (before 0.15.0: `latest.json`,
which always says 0.14.1, see `tools/update_files.py`) (⋯ → About & updates, and
quietly at start-up). To ship a new version:

1. Bump `version` in `src-tauri/tauri.conf.json` and `src-tauri/Cargo.toml`, and commit.
2. `git tag v<version>` and `git push origin v<version>`. The **Installers** workflow builds Windows
   and Mac, signs the update files and publishes the release.

Updates are signed with a free key (not a paid certificate). The private key lives outside the repo
at `%USERPROFILE%/.tauri/vamsam-updater.key` and as the repo secret `TAURI_SIGNING_PRIVATE_KEY`.
**Back it up:** if it's lost, installed copies can't accept updates and everyone has to reinstall
by hand. Local signed builds need `TAURI_SIGNING_PRIVATE_KEY` set to that path.

## Where the data lives

`%APPDATA%/app.vamsam.familytree/` on Windows (`~/Library/Application Support/app.vamsam.familytree/` on Mac):

- `trees/<id>/tree.db`: one SQLite file per family tree; every change is saved automatically and logged in a `changelog` table
- `trees/<id>/versions/`: full copies: the last 10 saved by hand, 5 from before a merge, 5 from before a restore, 3 automatic (on open, at most hourly)
- `trash/`: deleted trees, moved here rather than destroyed (⋯ → Your family trees → Deleted trees brings them back)
- `damaged/`: files too damaged to open, set aside when a good version was put back
- `local.json`: this computer's settings, including **who you are** in each tree, so a shared file never carries it

A `.vamsam` family file is a compacted copy of `tree.db`. "Share with family" copies drop private notes, personal terms and history.

## Code map

| File | What it does |
|---|---|
| `src/model.js` | Data, autosave (only changed rows are written), undo/redo, family queries |
| `src/kinship.js` | English + Tamil relationship terms, path finding |
| `src/layout.js` | Generation rows, couples together, children under parents |
| `src/tree.js` | Sumi-ink drawing, pan/zoom |
| `src/panel.js` | Person panel: details, contact, private notes, family links |
| `src/add.js` | "Add a relative" dialog (siblings default to the same parents) |
| `src/main.js` | Screens, menus, trees/versions/share/who-am-I dialogs, search, keyboard |
| `src/poster.js` | The printed poster / PDF |
| `src/store.js` | Storage bridge: Rust in the app, localStorage in a browser |
| `src-tauri/src/store.rs` | Trees, versions, export/import, sharing rules (with tests) |
| `src-tauri/src/lib.rs` | Tauri commands |
| `tools/fetch_fonts.py` | Re-downloads the bundled fonts |

## Keyboard

`P` / `C` / `S` / `R` add a parent / child / sibling / partner · arrow keys move between people · `Ctrl+F` find · `Ctrl+O` your trees · `Ctrl+Z` / `Ctrl+Y` undo / redo · `Ctrl +` / `Ctrl −` text size · `Home` go to me. The full list is under ⋯ → Keyboard shortcuts.
