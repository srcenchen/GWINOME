// The actual browser replaces the launcher, retaining its PID, arguments,
// standard streams, exit status and signals. No shell expansion.
use glib::variant::ToVariant;
use std::collections::HashMap;
use std::env;
use std::ffi::{CString, OsStr};
use std::fs::{self, File};
use std::io::{self, Read};
use std::os::fd::{AsRawFd, FromRawFd, OwnedFd};
use std::os::unix::{
    ffi::OsStrExt,
    fs::{DirBuilderExt, MetadataExt, OpenOptionsExt},
    process::CommandExt,
};
use std::path::{Path, PathBuf};
use std::process::{Command, ExitCode};

const MODULE: &str = "nsIGtkTaskbarProgress:4,sync";
const STATUS: &str = "status.moz_log";
const LIBS: [&str; 6] = [
    "libunity.so.9",
    "libdee-1.0.so.4",
    "libunity-protocol-private.so.0",
    "libicui18n.so.76",
    "libicuuc.so.76",
    "libicudata.so.76",
];

fn session() -> Option<gio::DBusConnection> {
    let c = gio::bus_get_sync(gio::BusType::Session, gio::Cancellable::NONE).ok()?;
    c.set_exit_on_close(false);
    let owner = |n: &str| {
        c.call_sync(
            Some("org.freedesktop.DBus"),
            "/org/freedesktop/DBus",
            "org.freedesktop.DBus",
            "GetNameOwner",
            Some(&(n,).to_variant()),
            None,
            gio::DBusCallFlags::NO_AUTO_START,
            300,
            gio::Cancellable::NONE,
        )
        .ok()?
        .get::<(String,)>()
    };
    (owner("org.gnome.Shell")? == owner("com.canonical.Unity")?).then_some(c)
}

fn special(s: &OsStr) -> bool {
    let s = s.to_string_lossy().to_ascii_lowercase();
    matches!(
        s.split('=')
            .next()
            .unwrap_or_default()
            .trim_start_matches('-'),
        "private"
            | "private-window"
            | "incognito"
            | "guest"
            | "profilemanager"
            | "p"
            | "headless"
            | "version"
            | "help"
            | "safe-mode"
    )
}

fn trusted(path: &Path) -> bool {
    let Ok(m) = path.symlink_metadata() else {
        return false;
    };
    !m.is_symlink() && m.uid() == unsafe { libc::geteuid() } && m.mode() & 0o022 == 0
}

fn chrome(cmd: &mut Command, exe: &Path) {
    let Some(base) = exe.parent() else { return };
    let lib = base.join("lib");
    if env::var_os("LD_LIBRARY_PATH").is_none()
        && !lib
            .as_os_str()
            .as_bytes()
            .iter()
            .any(|c| matches!(c, b':' | b';' | b'$'))
        && trusted(base)
        && trusted(&lib)
        && LIBS
            .iter()
            .all(|k| trusted(&lib.join(k)) && lib.join(k).is_file())
    {
        // Only this process tree. Keep GNOME available for desktop lookups.
        cmd.env("XDG_CURRENT_DESKTOP", "Unity:GNOME")
            .env("LD_LIBRARY_PATH", lib);
    }
}

fn runtime() -> Option<PathBuf> {
    let dir = PathBuf::from(env::var_os("XDG_RUNTIME_DIR")?);
    (dir.is_absolute() && trusted(&dir) && dir.metadata().ok()?.mode() & 0o777 == 0o700)
        .then_some(dir)
}

struct Stream(PathBuf);
impl Drop for Stream {
    fn drop(&mut self) {
        // No recursive deletion. Firefox also creates empty child log files.
        if let Ok(names) = self.0.read_dir() {
            for entry in names.flatten() {
                let name = entry.file_name();
                let s = name.to_string_lossy();
                if s == STATUS || (s.starts_with("status.child-") && s.ends_with(".moz_log")) {
                    let _ = fs::remove_file(entry.path());
                }
            }
        }
        let _ = fs::remove_dir(&self.0);
    }
}

fn firefox(cmd: &mut Command, exe: &Path) -> Option<Stream> {
    if [
        "MOZ_LOG",
        "MOZ_LOG_FILE",
        "NSPR_LOG_MODULES",
        "NSPR_LOG_FILE",
        "MOZ_LOG_MODULES",
        "MOZ_LOGGING",
        "MOZ_HEADLESS",
    ]
    .iter()
    .any(|s| env::var_os(s).is_some())
    {
        return None;
    }
    let key = glib::uuid_string_random();
    let dir = runtime()?.join(format!("winbar-transfer-{key}"));
    fs::DirBuilder::new().mode(0o700).create(&dir).ok()?;
    let stream = Stream(dir);
    let path = stream.0.join(STATUS);
    File::options()
        .create_new(true)
        .write(true)
        .mode(0o600)
        .open(&path)
        .ok()?;
    // Only the observer sees this numeric stream. Browser stdio stays untouched.
    Command::new(exe)
        .arg("--observe")
        .arg(key.as_str())
        .arg(std::process::id().to_string())
        .stdin(File::open(&path).ok()?)
        .spawn()
        .ok()?;
    cmd.env("MOZ_LOG", MODULE).env("MOZ_LOG_FILE", path);
    Some(stream)
}

fn percent(line: &[u8]) -> Option<u8> {
    let line = std::str::from_utf8(line).ok()?.strip_prefix("[Parent ")?;
    let (pid, number) = line.split_once(
        ": Main Thread]: D/nsIGtkTaskbarProgress GtkTaskbarProgress::SetProgressState progress: ",
    )?;
    if pid.is_empty()
        || !pid.bytes().all(|c| c.is_ascii_digit())
        || number.len() > 3
        || !number.bytes().all(|c| c.is_ascii_digit())
    {
        return None;
    }
    number.parse::<u8>().ok().filter(|p| *p <= 100)
}
fn message(value: u8) -> glib::Variant {
    let fields = HashMap::from([
        ("progress", (f64::from(value) / 100.0).to_variant()),
        ("progress-visible", (1..100).contains(&value).to_variant()),
    ]);
    ("application://firefox.desktop", fields).to_variant()
}

fn observe(key: &str, parent: u32) -> Option<()> {
    if !glib::uuid_string_is_valid(key) || parent < 2 {
        return None;
    }
    let path = runtime()?.join(format!("winbar-transfer-{key}"));
    if !trusted(&path) {
        return None;
    }
    let filename = path.join(STATUS);
    let meta = filename.symlink_metadata().ok()?;
    // This fd is opened by our launcher before exec, never read browser stdin.
    let mut input = File::open("/proc/self/fd/0").ok()?;
    let fdmeta = input.metadata().ok()?;
    if !meta.is_file() || meta.ino() != fdmeta.ino() || meta.dev() != fdmeta.dev() {
        return None;
    }
    let _cleanup = Stream(path);
    if unsafe { libc::getppid() } != parent as i32 {
        return None;
    }
    let p = unsafe { libc::syscall(libc::SYS_pidfd_open, parent, 0u32) } as i32;
    if p < 0 {
        return None;
    }
    let process = unsafe { OwnedFd::from_raw_fd(p) };
    let watch = unsafe { libc::inotify_init1(libc::IN_CLOEXEC | libc::IN_NONBLOCK) };
    if watch < 0 {
        return None;
    }
    let mut notify = unsafe { File::from_raw_fd(watch) };
    let name = CString::new(filename.as_os_str().as_bytes()).ok()?;
    if unsafe { libc::inotify_add_watch(notify.as_raw_fd(), name.as_ptr(), libc::IN_MODIFY) } < 0 {
        return None;
    }
    let bus = session()?;
    let mut fds = [&notify as &dyn AsRawFd, &process as &dyn AsRawFd].map(|f| libc::pollfd {
        fd: f.as_raw_fd(),
        events: libc::POLLIN,
        revents: 0,
    });
    let mut buf = [0; 4096];
    let mut line = Vec::with_capacity(256);
    let mut linked = true;
    // Drain before sleeping so a fast startup cannot lose its first update.
    loop {
        let mut latest = None;
        loop {
            let n = input.read(&mut buf).ok()?;
            if n == 0 {
                break;
            }
            if linked && fs::remove_file(&filename).is_ok() {
                linked = false
            }
            for &byte in &buf[..n] {
                if byte == b'\n' {
                    if let Some(x) = percent(&line) {
                        latest = Some(x)
                    }
                    line.clear();
                } else if line.len() < 256 {
                    line.push(byte)
                }
            }
        }
        if let Some(value) = latest {
            bus.emit_signal(
                None,
                "/local/winbar/Firefox",
                "com.canonical.Unity.LauncherEntry",
                "Update",
                Some(&message(value)),
            )
            .ok()?;
        }
        let result = unsafe { libc::poll(fds.as_mut_ptr(), 2, -1) };
        if result < 0 && io::Error::last_os_error().kind() == io::ErrorKind::Interrupted {
            continue;
        }
        if result < 0 || fds[1].revents != 0 || fds[0].revents != libc::POLLIN {
            break;
        }
        // Variable-sized inotify batches are wakeups only. Always consume
        // every complete line in the log, even after queue coalescing.
        match notify.read(&mut buf) {
            Ok(0) => break,
            Ok(_) => (),
            Err(e)
                if matches!(
                    e.kind(),
                    io::ErrorKind::Interrupted | io::ErrorKind::WouldBlock
                ) =>
            {
                continue;
            }
            Err(_) => break,
        }
    }
    Some(())
}

fn main() -> ExitCode {
    let mut args = env::args_os().skip(1);
    let Some(name) = args.next() else {
        return ExitCode::FAILURE;
    };
    let ff = name == "firefox";
    let mut cmd = match name.to_str() {
        Some("firefox") => Command::new("/usr/lib/firefox/firefox"),
        Some("google-chrome") => Command::new("/usr/bin/google-chrome-stable"),
        Some("--observe") => {
            if let (Some(key), Some(pid)) = (args.next(), args.next())
                && let Ok(id) = pid.to_string_lossy().parse()
            {
                observe(&key.to_string_lossy(), id);
            }
            return ExitCode::SUCCESS;
        }
        _ => return ExitCode::FAILURE,
    };
    cmd.args(args);
    let mut _guard = None;
    if env::var_os("WINBAR_NATIVE_BROWSER").is_none()
        && env::var("XDG_CURRENT_DESKTOP").as_deref() == Ok("GNOME")
        && env::var("XDG_SESSION_TYPE").as_deref() == Ok("wayland")
        && env::var_os("WAYLAND_DISPLAY").is_some()
        && !cmd.get_args().any(special)
        && let Ok(exe) = env::current_exe()
        && session().is_some()
    {
        if ff {
            _guard = firefox(&mut cmd, &exe)
        } else {
            chrome(&mut cmd, &exe)
        }
    }
    eprintln!("{}: {}", name.to_string_lossy(), cmd.exec());
    ExitCode::FAILURE
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn private_and_profile_actions_are_native() {
        for flag in [
            "--private-window",
            "-private",
            "--incognito",
            "--ProfileManager",
            "-P",
            "--guest",
            "--headless=true",
        ] {
            assert!(special(OsStr::new(flag)));
        }
        for flag in [
            "--new-window",
            "https://example.invalid/?t=--private-window",
        ] {
            assert!(!special(OsStr::new(flag)))
        }
    }
    #[test]
    fn percentage_only() {
        let p = |s: &str| {
            percent(format!("[Parent 42: Main Thread]: D/nsIGtkTaskbarProgress GtkTaskbarProgress::SetProgressState progress: {s}").as_bytes())
        };
        for x in 0..=100 {
            assert_eq!(p(&x.to_string()), Some(x))
        }
        for x in ["", "-1", "101", "+2", "78%", "42 path", "2.3", "777777"] {
            assert_eq!(p(x), None)
        }
        assert_eq!(percent(b"progress: 50"), None);
    }
    #[test]
    fn only_numeric_state_reaches_session() {
        for x in [0, 1, 50, 99, 100] {
            let m = message(x);
            assert_eq!(m.type_().as_str(), "(sa{sv})");
            let (name, fields) = m.get::<(String, HashMap<String, glib::Variant>)>().unwrap();
            assert_eq!(name, "application://firefox.desktop");
            assert_eq!(fields.len(), 2);
            assert_eq!(fields["progress"].get::<f64>(), Some(f64::from(x) / 100.));
            assert_eq!(
                fields["progress-visible"].get::<bool>(),
                Some(x != 0 && x != 100)
            );
        }
    }
}
