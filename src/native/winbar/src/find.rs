//! A short-lived process reads metadata, ranks results and drops the query.
//! It never visits the network, opens file contents or blocks the bar's pipe.
use gtk4::glib::{self, UserDirectory as Dir, ffi};
use serde_json::{Value as V, json};
use std::{
    collections::{HashSet, VecDeque},
    ffi::{CStr, CString},
    fs,
    os::unix::fs::MetadataExt,
    path::{Component, Path, PathBuf},
    ptr,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

fn clean(p: &Path, home: &Path) -> bool {
    p.strip_prefix(home).is_ok_and(|tail| tail.components().all(|c|
        matches!(c,Component::Normal(t) if t.to_str().is_some_and(|s|!s.starts_with('.')&&!s.chars().any(char::is_control)))))
}
fn classify(p: &Path, dir: bool) -> &'static str {
    if dir {
        return "folder";
    }
    match p
        .extension()
        .and_then(|x| x.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
        .as_str()
    {
        "jpg" | "jpeg" | "png" | "webp" | "gif" | "avif" | "bmp" | "heic" | "svg" | "tif"
        | "tiff" => "photo",
        "mp3" | "wav" | "m4a" | "flac" | "aac" | "ogg" | "opus" => "music",
        "mp4" | "mkv" | "mov" | "webm" | "avi" | "m4v" => "video",
        "txt" | "pdf" | "doc" | "docx" | "md" | "odt" | "rtf" | "csv" | "xlsx" | "xls" | "xlsm"
        | "ods" | "odp" | "ppt" | "pptx" | "epub" | "tex" | "pages" | "html" | "xps" | "djvu" => {
            "doc"
        }
        "desktop" | "appimage" | "exe" | "lnk" | "url" | "sh" | "bat" | "run" | "cmd" => "skip",
        _ => "file",
    }
}

// GLib decodes XBEL and its private and timestamp attributes. No parsing
// of titles, application commands, remote URIs or document contents.
fn recent_paths(
    file: &Path,
    age: i64,
    now: i64,
    home: &Path,
    apps: Option<&HashSet<String>>,
) -> Vec<(i64, PathBuf)> {
    let mut out = Vec::new();
    if age == 0
        || !fs::symlink_metadata(file).is_ok_and(|m| m.is_file() && m.len() <= 8 * 1024 * 1024)
    {
        return out;
    }
    let Ok(name) = CString::new(file.as_os_str().as_encoded_bytes()) else {
        return out;
    };
    // Each returned URI is borrowed until g_strfreev, the bookmark lives
    // through all metadata lookups. Match each allocation with its GLib free.
    unsafe {
        let book = ffi::g_bookmark_file_new();
        if ffi::g_bookmark_file_load_from_file(book, name.as_ptr(), ptr::null_mut()) != 0 {
            let mut length = 0;
            let entries = ffi::g_bookmark_file_get_uris(book, &mut length);
            for i in 0..length {
                let uri = *entries.add(i);
                let Ok(s) = CStr::from_ptr(uri).to_str() else {
                    continue;
                };
                if !s.starts_with("file:///")
                    || ffi::g_bookmark_file_get_is_private(book, uri, ptr::null_mut()) != 0
                {
                    continue;
                }
                let at = ffi::g_bookmark_file_get_modified(book, uri, ptr::null_mut()) as i64;
                if at <= 0 || at > now + 120 || (age > 0 && now - at > age.saturating_mul(86400)) {
                    continue;
                }
                if let Some(names) = apps {
                    // Ignore saved command lines. Only use the desktop IDs
                    // and names the client registered for this exact URI.
                    let mut count = 0;
                    let a = ffi::g_bookmark_file_get_applications(
                        book,
                        uri,
                        &mut count,
                        ptr::null_mut(),
                    );
                    let belongs = (0..count).any(|j| {
                        CStr::from_ptr(*a.add(j)).to_str().is_ok_and(|n| {
                            names.contains(&n.trim_end_matches(".desktop").to_lowercase())
                        })
                    });
                    ffi::g_strfreev(a);
                    if !belongs {
                        continue;
                    }
                }
                if let Ok((path, None)) = glib::filename_from_uri(s) {
                    if clean(&path, home) {
                        out.push((at, path));
                    }
                }
            }
            ffi::g_strfreev(entries);
        }
        ffi::g_bookmark_file_free(book);
    }
    out.sort_unstable_by(|a, b| b.0.cmp(&a.0));
    out.truncate(256);
    out
}

fn fold(s: &str) -> String {
    s.chars()
        .flat_map(char::to_lowercase)
        .filter(|c| !c.is_whitespace() && !matches!(c, '-' | '_' | '·'))
        .collect()
}
fn score(q: &str, name: &str, alias: &str, words: &str) -> i32 {
    if q.is_empty() {
        return 1;
    }
    let n = fold(name);
    if n == q {
        return 1000;
    }
    if n.starts_with(q) {
        return 870;
    }
    if n.contains(q) {
        return 740;
    }
    let mut best = 0;
    for tag in alias.split_whitespace() {
        let t = fold(tag);
        best = best.max(if t == q {
            940
        } else if t.starts_with(q) {
            810
        } else if t.contains(q) {
            620
        } else {
            0
        });
    }
    if best > 0 {
        return best;
    }
    if !words.is_empty() && fold(words).contains(q) {
        return 430;
    }
    0
}
struct Query<'a> {
    q: String,
    category: &'a str,
    rows: Vec<(i64, V)>,
    seen: HashSet<PathBuf>,
    home: PathBuf,
}
impl Query<'_> {
    fn accept(&self, k: &str) -> bool {
        self.category == "all" || self.category == k
    }
    fn file(&mut self, p: PathBuf, at: i64, dir: bool) {
        if self.seen.contains(&p) || !clean(&p, &self.home) {
            return;
        }
        let k = classify(&p, dir);
        if !self.accept(k) || k == "skip" {
            return;
        }
        let Some(name) = p.file_name().and_then(|s| s.to_str()) else {
            return;
        };
        let mut rank = score(&self.q, name, "", "");
        if !dir
            && !self.q.is_empty()
            && p.file_stem()
                .and_then(|s| s.to_str())
                .is_some_and(|n| fold(n) == self.q)
        {
            rank = 960
        }
        if rank == 0 {
            return;
        }
        let Ok(m) = p.symlink_metadata() else { return };
        if (dir && !m.is_dir()) || (!dir && (!m.is_file() || m.mode() & 0o111 != 0)) {
            return;
        }
        if at > 0 && !p.canonicalize().is_ok_and(|v| v == p) {
            return;
        }
        self.seen.insert(p.clone());
        let priority = if at > 0 {
            35
        } else if dir {
            16
        } else {
            0
        };
        self.rows.push((
            (rank as i64 + priority) * 10_000_000_000
                + (if at > 0 { at } else { m.mtime() }).clamp(0, 9_999_999_999),
            json!({"kind":k,"name":name,"path":p,"time":if at>0{at}else{m.mtime()},"recent":at>0}),
        ));
    }
    fn scan(&mut self, roots: Vec<PathBuf>) -> bool {
        let mut queue = VecDeque::new();
        let mut dirs = HashSet::new();
        for root in roots {
            if root == self.home
                || !clean(&root, &self.home)
                || !root.canonicalize().is_ok_and(|r| r == root)
            {
                continue;
            }
            if root.is_dir() && dirs.insert(root.clone()) {
                self.file(root.clone(), 0, true);
                queue.push_back((root, 0));
            }
        }
        if self.q.is_empty() {
            return false;
        }
        // Only search the home root itself and visible XDG user directories.
        // Never walk symlinks, hidden folders, workspaces outside these roots
        // or the full home tree. Limit both work and wall time per keystroke.
        queue.push_back((self.home.clone(), 8));
        let now = Instant::now();
        let mut n = 0;
        while let Some((dir, d)) = queue.pop_front() {
            let Ok(items) = dir.read_dir() else { continue };
            for e in items.flatten() {
                n += 1;
                if n > 24000 || now.elapsed() > Duration::from_millis(175) {
                    return true;
                }
                let p = e.path();
                if !clean(&p, &self.home) {
                    continue;
                }
                let Ok(t) = e.file_type() else { continue };
                if t.is_dir() {
                    if d < 8 && dirs.insert(p.clone()) {
                        queue.push_back((p.clone(), d + 1))
                    }
                } else if !t.is_file() {
                    continue;
                }
                self.file(p, 0, t.is_dir());
            }
        }
        false
    }
}

// A pinned shortcut is an explicit user choice, independent of the
// recent-files switch. Never change the shared history when hiding a row.
fn jump(r: &V, mut s: Query) -> V {
    let mut chosen = HashSet::new();
    let folders = r["folders"] == true;
    let mut pinned = vec![];
    let mut destinations = vec![];
    for path in r["pins"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(V::as_str)
        .take(32)
    {
        let p = PathBuf::from(path);
        if !clean(&p, &s.home) || p == s.home || !chosen.insert(p.clone()) {
            continue;
        }
        let Some(name) = p.file_name().and_then(|v| v.to_str()) else {
            continue;
        };
        let ok = p.canonicalize().is_ok_and(|v| v == p)
            && p.metadata().is_ok_and(|m| {
                if folders {
                    m.is_dir()
                } else {
                    m.is_file() && m.mode() & 0o111 == 0
                }
            });
        let k = classify(&p, folders);
        if k != "skip" {
            pinned.push(json!({"name":name,"path":p,"kind":k,"pinned":true,"missing":!ok}));
        }
    }
    let names: HashSet<_> = r["names"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(V::as_str)
        .filter(|n| !n.trim().is_empty())
        .map(|n| n.trim_end_matches(".desktop").to_lowercase())
        .collect();
    let days = r["age"].as_i64().unwrap_or(0);
    if days != 0 && (folders || !names.is_empty()) {
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs() as i64;
        for (at, p) in recent_paths(
            &glib::user_data_dir().join("recently-used.xbel"),
            days,
            now,
            &s.home,
            if folders { None } else { Some(&names) },
        ) {
            let n = s.rows.len();
            s.file(p.clone(), at, false);
            if s.rows.len() == n {
                continue;
            }
            if folders {
                let Some(d) = p
                    .parent()
                    .filter(|d| *d != s.home && chosen.insert(d.to_path_buf()))
                else {
                    continue;
                };
                destinations.push(json!({"name":d.file_name().and_then(|n|n.to_str()),"path":d,"kind":"folder","time":at}));
            } else if chosen.insert(p) {
                destinations.push(s.rows.last().unwrap().1.clone());
            }
            if destinations.len() >= 40 {
                break;
            }
        }
    }
    let mut places = vec![];
    if folders {
        for key in [
            Dir::Desktop,
            Dir::Downloads,
            Dir::Documents,
            Dir::Pictures,
            Dir::Music,
            Dir::Videos,
        ] {
            let Some(p) = glib::user_special_dir(key) else {
                continue;
            };
            if p != s.home
                && clean(&p, &s.home)
                && p.is_dir()
                && p.canonicalize().is_ok_and(|d| d == p)
                && chosen.insert(p.clone())
            {
                places.push(json!({"name":p.file_name().and_then(|n|n.to_str()),"path":p,"kind":"folder","place":true}));
            }
        }
    }
    json!({"pinned":pinned,"recent":destinations,"places":places})
}
pub fn run(r: &V) -> V {
    let home = glib::home_dir();
    let q = fold(r["q"].as_str().unwrap_or(""));
    let category = r["kind"].as_str().unwrap_or("all");
    let home_page = r["home"] == true;
    let mut s = Query {
        q,
        category,
        home: home.clone(),
        rows: vec![],
        seen: HashSet::new(),
    };
    if r["jump"] == true {
        return jump(r, s);
    }
    let mut limited = false;
    if !home_page {
        for v in r["apps"].as_array().into_iter().flatten() {
            let (Some(kind), Some(id), Some(name)) = (v[0].as_str(), v[1].as_str(), v[2].as_str())
            else {
                continue;
            };
            if !s.accept(kind) {
                continue;
            }
            let rank = score(
                &s.q,
                name,
                v[3].as_str().unwrap_or_default(),
                v[4].as_str().unwrap_or_default(),
            );
            if rank > 0 {
                let bonus =
                    v[5].as_i64().unwrap_or(0).clamp(0, 28) + if kind == "app" { 42 } else { 22 };
                s.rows.push((
                    (rank as i64 + bonus) * 10_000_000_000,
                    json!({"kind":kind,"id":id,"name":name}),
                ));
            }
        }
    }
    if !matches!(category, "app" | "setting") {
        let age = r["age"].as_i64().unwrap_or(0);
        if age != 0 {
            let now = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_secs() as i64;
            for (at, p) in recent_paths(
                &glib::user_data_dir().join("recently-used.xbel"),
                age,
                now,
                &home,
                None,
            ) {
                s.file(p, at, false);
                if home_page && s.rows.len() >= 36 {
                    break;
                }
            }
        }
        if !home_page {
            let roots = [
                Dir::Desktop,
                Dir::Documents,
                Dir::Downloads,
                Dir::Pictures,
                Dir::Videos,
                Dir::Music,
                Dir::PublicShare,
                Dir::Templates,
            ]
            .into_iter()
            .filter_map(glib::user_special_dir)
            .collect();
            limited = s.scan(roots);
        }
    }
    s.rows.sort_by(|a, b| b.0.cmp(&a.0));
    let count = s.rows.len();
    let rows = s
        .rows
        .into_iter()
        .take(48)
        .map(|(_, v)| v)
        .collect::<Vec<_>>();
    json!({"rows":rows,"count":count,"limited":limited})
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exact_and_keywords() {
        assert!(score("设置", "设置", "", "") > score("设置", "任务栏设置", "", ""));
        assert!(
            score("firefox", "浏览器", "firefox", "") > score("firefox", "FireFox Browser", "", "")
        );
        assert_eq!(fold("Wi-Fi 设_置"), "wifi设置");
        assert_eq!(score("鼠标", "键盘", "", ""), 0);
    }
    #[test]
    fn filters() {
        assert_eq!(classify(Path::new("photo.JPEG"), false), "photo");
        assert_eq!(classify(Path::new("x.desktop"), false), "skip");
        assert_eq!(classify(Path::new("x.md"), true), "folder");
        let home = Path::new("/home/test");
        for s in [
            "/home/tester/x",
            "/home/test/.cache/x",
            "/home/test/x/../y",
            "/home/test/桌面/.z",
        ] {
            assert!(!clean(Path::new(s), home))
        }
    }
    #[test]
    fn apps() {
        let r = run(
            &json!({"q":"计算","kind":"app","apps":[["setting","3","计算"],["app","2","计算器"],["app","1","计算"]]}),
        );
        assert_eq!(r["count"], 2);
        assert_eq!(r["rows"][0]["id"], "1");
    }
}
