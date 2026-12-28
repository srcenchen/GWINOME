// Keep short names only. Never persist argv, URLs, arbitrary paths or terminal history.
use gtk4::{gio, glib, prelude::*};
use std::{
    fs,
    io::{self, Write},
    os::unix::fs::OpenOptionsExt,
    path::{Path, PathBuf},
};

fn path() -> PathBuf {
    std::env::var_os("XDG_STATE_HOME")
        .map(PathBuf::from)
        .filter(|p| p.is_absolute())
        .unwrap_or_else(|| glib::home_dir().join(".local/state"))
        .join("winbar/run-history.json")
}

fn safe(text: &str) -> bool {
    if text.len() > 96 || text.is_empty() {
        return false;
    }
    let lower = text.to_ascii_lowercase();
    let name = lower
        .strip_prefix("ms-settings:")
        .or_else(|| lower.strip_prefix("shell:"))
        .unwrap_or(&lower);
    name.chars()
        .all(|c| c.is_ascii_alphanumeric() || "_.-".contains(c))
        || text == "~"
}

fn tidy(records: &mut Vec<(String, i64)>, now: i64, days: i32) {
    records.retain(|(s, t)| {
        safe(s) && *t <= now && (days < 0 || now.saturating_sub(*t) < days as i64 * 86400)
    });
    let mut seen = std::collections::BTreeSet::new();
    records.retain(|(s, _)| seen.insert(s.clone()));
    records.truncate(26);
}

fn write(path: &Path, contents: &[u8]) -> io::Result<()> {
    fs::create_dir_all(path.parent().unwrap())?;
    let tmp = path.with_extension(format!("tmp-{}", glib::uuid_string_random()));
    let mut out = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(&tmp)?;
    let r = out.write_all(contents).and_then(|_| fs::rename(&tmp, path));
    if r.is_err() {
        let _ = fs::remove_file(tmp);
    }
    r
}

pub fn update(add: Option<&str>) -> Vec<String> {
    let settings = gio::Settings::new("org.gnome.desktop.privacy");
    let days = settings.int("recent-files-max-age");
    let p = path();
    if !settings.boolean("remember-recent-files") || days == 0 {
        clear();
        return vec![];
    }
    let now = glib::real_time() / 1_000_000;
    let mut entries: Vec<(String, i64)> = fs::read(&p)
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default();
    let len = entries.len();
    let add = add.filter(|s| safe(s));
    if let Some(s) = add {
        entries.insert(0, (s.into(), now))
    }
    tidy(&mut entries, now, days);
    if entries.is_empty() {
        clear()
    } else if add.is_some() || len != entries.len() {
        let _ = write(&p, &serde_json::to_vec(&entries).unwrap());
    }
    entries.into_iter().map(|(s, _)| s).collect()
}
pub fn clear() {
    let _ = fs::remove_file(path());
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn private() {
        for s in [
            "cmd /c",
            "notepad x.txt",
            "https://example.test",
            "token=123",
            "foo:bar",
            "~/私人",
            "/usr/bin/true",
        ] {
            assert!(!safe(s))
        }
        for s in [
            "calc",
            "shell:downloads",
            "ms-settings:display",
            "~",
            "gnome-text-editor",
        ] {
            assert!(safe(s))
        }
    }
    #[test]
    fn limit() {
        let mut v = vec![
            ("calc".into(), 86405),
            ("calc".into(), 86401),
            ("explorer".into(), 5),
            ("cmd".into(), 86406),
        ];
        tidy(&mut v, 86405, 1);
        assert_eq!(v, vec![("calc".into(), 86405)]);
        v.extend((1..100).map(|i| (i.to_string(), i)));
        tidy(&mut v, 86405, -1);
        assert_eq!(v.len(), 26);
        tidy(&mut v, 86405, 0);
        assert_eq!(v.len(), 0);
    }
    #[test]
    fn mode() {
        use std::os::unix::fs::PermissionsExt;
        let p = std::env::temp_dir().join(format!("winbar-test-{}", glib::uuid_string_random()));
        write(&p, b"[]").unwrap();
        assert_eq!(
            fs::metadata(&p).unwrap().permissions().mode() & 0o777,
            0o600
        );
        fs::remove_file(p).unwrap();
    }
}
