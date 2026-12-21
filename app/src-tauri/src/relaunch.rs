//! On a Mac, open Vamsam again only after this copy has exited, on the Dock icon it already has.
//! Tauri's own restart runs `open -n` while this copy is still running. `-n` asks for a second
//! instance, so the Dock grows a second Vamsam beside the one that was pinned.
//!
//! `open` without `-n` while LaunchServices still lists this copy brings that copy forward instead
//! of starting the updated one — then this copy exits and nothing is left running. So the helper
//! waits for the process to end and for LaunchServices to forget it before opening.

use std::path::Path;

/// Waits until process `$1` has exited, then (briefly) for LaunchServices to stop listing it, then
/// runs `$2` with the remaining arguments. Paths are arguments, never part of the script.
const OPEN_ONCE_EXITED: &str = r#"pid=$1; opener=$2; shift 2
while kill -0 "$pid" 2>/dev/null; do sleep 0.1; done
tries=0
while [ "$tries" -lt 50 ] && [ -x /usr/bin/lsappinfo ] && [ -n "$(/usr/bin/lsappinfo find pid="$pid" 2>/dev/null)" ]; do
  sleep 0.1; tries=$((tries + 1))
done
exec "$opener" "$@""#;

/// `…/Vamsam.app` when `exe` is `Vamsam.app/Contents/MacOS/vamsam`.
pub fn bundle_from_exe(exe: &Path) -> Option<std::path::PathBuf> {
    let macos = exe.parent()?;
    let contents = macos.parent()?;
    let app = contents.parent()?;
    if contents.file_name().is_some_and(|n| n == "Contents") && app.extension().is_some_and(|e| e == "app") {
        Some(app.to_path_buf())
    } else {
        None
    }
}

/// Starts a helper that opens `bundle` with `opener` once `pid` has exited. The helper is its own
/// process group, with none of this process's input or output, so this process exiting doesn't
/// take it with it. Never passes `-n` to `open`.
pub fn open_once_exited(pid: u32, bundle: &Path, opener: &Path) -> std::io::Result<std::process::Child> {
    let mut command = std::process::Command::new("/bin/sh");
    command
        .current_dir("/")
        .arg("-c")
        .arg(OPEN_ONCE_EXITED)
        .arg("vamsam-relaunch")
        .arg(pid.to_string())
        .arg(opener)
        .arg(bundle)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null());
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        command.process_group(0);
    }
    command.spawn()
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::path::PathBuf;
    use std::time::{Duration, Instant};

    struct Scratch(PathBuf);
    impl Scratch {
        fn new(name: &str) -> Self {
            let folder = std::env::temp_dir().join(format!("vamsam-relaunch-{name}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&folder);
            std::fs::create_dir_all(&folder).unwrap();
            Self(folder)
        }
    }
    impl Drop for Scratch {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn bundle_path_is_the_app_three_levels_up() {
        let exe = Path::new("/Applications/Vamsam.app/Contents/MacOS/vamsam");
        assert_eq!(bundle_from_exe(exe).unwrap(), PathBuf::from("/Applications/Vamsam.app"));
        assert!(bundle_from_exe(Path::new("/usr/local/bin/vamsam")).is_none());
    }

    /// The installed bundle is opened only after this process has exited, and never with `-n`.
    #[test]
    fn the_bundle_opens_only_after_this_process_exits_and_never_as_a_new_instance() {
        let dir = Scratch::new("waits");
        let bundle = dir.0.join("Vamsam.app");
        let record = dir.0.join("opened");
        let opener = dir.0.join("opener");
        std::fs::write(
            &opener,
            format!("#!/bin/sh\nprintf '%s\\n' \"$@\" > '{}'\n", record.display()),
        )
        .unwrap();
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&opener, std::fs::Permissions::from_mode(0o755)).unwrap();

        let mut running = std::process::Command::new("/bin/sleep").arg("30").spawn().unwrap();
        let mut helper = open_once_exited(running.id(), &bundle, &opener).unwrap();
        std::thread::sleep(Duration::from_millis(400));
        assert!(!record.exists(), "nothing opens while this Vamsam is still running");
        running.kill().unwrap();
        running.wait().unwrap();
        assert!(helper.wait().unwrap().success());
        let until = Instant::now() + Duration::from_secs(10);
        while !record.exists() {
            assert!(Instant::now() < until, "the opener never ran");
            std::thread::sleep(Duration::from_millis(50));
        }
        let opened = std::fs::read_to_string(&record).unwrap();
        assert_eq!(opened.trim(), bundle.display().to_string());
        assert!(!opened.contains("-n"));
    }
}
