//! Relaunch a bundled app only after its old process has exited.
use std::sync::mpsc::{self, Sender};

/// Deliver a restart request synchronously, forwarding a veto to the native event loop.
/// Only an accepted request may arm the subsequent Exit event.
pub fn accepted<T>(native: Sender<T>, deliver: impl FnOnce(Sender<T>)) -> bool {
    let (tx, rx) = mpsc::channel();
    deliver(tx);
    if let Ok(veto) = rx.try_recv() {
        let _ = native.send(veto);
        return false;
    }
    true
}

// The shell is a separate process group. Pass all user input through argv.
// Recheck liveness on every wakeup, including when the parent exited before exec.
const WAIT_AND_OPEN: &str = r#"while kill -0 "$1" 2>/dev/null; do /bin/sleep 0.05; done
shift
exec /usr/bin/open -g "$@""#;

pub fn command(executable: &std::path::Path, args: &[std::ffi::OsString]) -> Option<std::process::Command> {
    use std::os::unix::process::CommandExt;
    use std::process::{Command, Stdio};

    let macos = executable.parent()?;
    let contents = macos.parent()?;
    let bundle = contents.parent()?;
    if !macos.ends_with("MacOS") || !contents.ends_with("Contents") || bundle.extension()? != "app" {
        return None;
    }
    let mut command = Command::new("/bin/sh");
    command
        .arg("-c")
        .arg(WAIT_AND_OPEN)
        .arg("app-relaunch")
        .arg(std::process::id().to_string())
        .arg(bundle)
        .arg("--args")
        .args(args.iter().skip(1))
        .current_dir("/")
        .process_group(0)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    Some(command)
}
