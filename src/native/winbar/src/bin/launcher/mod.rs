// Translate the small set of supported Windows shortcuts. All other program
// launches use a literal argv. No command string is evaluated by a shell.
use gtk4::{gio, glib, prelude::*};
use std::{
    fs,
    os::unix::fs::PermissionsExt,
    path::{Path, PathBuf},
    process::Command,
};

pub mod history;

#[derive(Debug, PartialEq)]
enum Target {
    Open(String),
    Program(String, Vec<String>),
}
use Target::*;

fn special(key: &str, home: &Path) -> Option<PathBuf> {
    use glib::UserDirectory::*;
    let dir = match key {
        "shell:profile" | "." | "~" | "%userprofile%" => return Some(home.to_owned()),
        "shell:downloads" => Downloads,
        "shell:desktop" => Desktop,
        "shell:personal" => Documents,
        "shell:my pictures" => Pictures,
        "shell:my music" => Music,
        "shell:my video" => Videos,
        _ => return None,
    };
    glib::user_special_dir(dir)
}

fn absolute(input: &str, home: &Path) -> PathBuf {
    if input == "~" {
        return home.to_owned();
    }
    if let Some(suffix) = input.strip_prefix("~/") {
        return home.join(suffix);
    }
    if let Some(suffix) = input.strip_prefix("~\\") {
        return home.join(suffix.replace('\\', "/"));
    }
    home.join(input)
}

fn uri(path: &Path) -> Target {
    Open(gio::File::for_path(path).uri().into())
}

fn parse(raw: &str, home: &Path) -> Result<Target, &'static str> {
    let text = raw.trim();
    if text.is_empty() || text.chars().any(char::is_control) {
        return Err("请输入单行命令或文件路径。");
    }
    let lower = text.to_ascii_lowercase();
    let key = lower.as_str();
    if let Some(path) = special(key, home) {
        return Ok(uri(&path));
    }
    if let Some(page) = key.strip_prefix("ms-settings:") {
        let panel = match page {
            "" => "",
            "display" | "nightlight" => "display",
            "bluetooth" => "bluetooth",
            "network" | "network-status" => "network",
            "network-wifi" => "wifi",
            "sound" => "sound",
            "powersleep" | "batterysaver" => "power",
            "mouse" | "devices-touchpad" => "mouse",
            "keyboard" => "keyboard",
            "personalization" | "personalization-background" | "colors" | "themes" => "background",
            "dateandtime" => "system datetime",
            "regionlanguage" => "system region",
            "about" => "system about",
            "notifications" => "notifications",
            "easeofaccess" => "universal-access",
            "appsfeatures" | "defaultapps" => "applications",
            "printers" => "printers",
            _ => return Err("本机没有对应的设置页面。"),
        };
        return Ok(Program(
            "gnome-control-center".into(),
            panel.split_whitespace().map(String::from).collect(),
        ));
    }
    if ["https://", "http://", "file://"]
        .iter()
        .any(|s| key.starts_with(s))
    {
        if key.starts_with("file://") {
            let f = gio::File::for_uri(text);
            if f.path().is_none_or(|p| !p.exists()) {
                return Err("找不到这个文件或文件夹。");
            }
        }
        return Ok(Open(text.into()));
    }
    // Allow existing filenames containing spaces, quotes or apostrophes verbatim.
    let file = absolute(text, home);
    if file.exists() && (text.contains('/') || file.is_dir() || text.contains(' ')) {
        if file.is_file()
            && file
                .metadata()
                .is_ok_and(|m| m.permissions().mode() & 0o111 != 0)
            && text.contains('/')
        {
            return Ok(Program(file.to_string_lossy().into_owned(), vec![]));
        }
        return Ok(uri(&file));
    }
    let mut parts = glib::shell_parse_argv(text)
        .map_err(|_| "请检查名称和引号是否完整。")?
        .into_iter()
        .map(|s| s.to_string_lossy().into_owned());
    let exe = parts
        .next()
        .filter(|s| !s.is_empty())
        .ok_or("请输入程序名。")?;
    let args: Vec<String> = parts
        .map(|s| {
            if s.starts_with("~/") || s == "~" {
                absolute(&s, home).to_string_lossy().into_owned()
            } else {
                s
            }
        })
        .collect();
    let path = absolute(&exe, home);
    if exe.contains('/')
        || (args.is_empty() && path.is_file() && glib::find_program_in_path(&exe).is_none())
    {
        let meta = fs::metadata(&path).map_err(|_| "找不到这个文件或文件夹。")?;
        if meta.is_file() && meta.permissions().mode() & 0o111 != 0 && exe.contains('/') {
            return Ok(Program(path.to_string_lossy().into_owned(), args));
        }
        return if args.is_empty() {
            Ok(uri(&path))
        } else {
            Err("这个文件不能作为程序运行。")
        };
    }
    let name = exe.to_ascii_lowercase();
    let alias = name.strip_suffix(".exe").unwrap_or(&name);
    let program = match alias {
        "calc" if args.is_empty() => {
            return Ok(Program(
                "/usr/bin/gtk-launch".into(),
                vec!["org.gnome.Calculator".into()],
            ));
        }
        "calc" => "gnome-calculator",
        "notepad" => "gnome-text-editor",
        "explorer" => {
            if args.is_empty() {
                return Ok(uri(home));
            }
            if args.len() == 1 && absolute(&args[0], home).is_dir() {
                return Ok(uri(&absolute(&args[0], home)));
            }
            "nautilus"
        }
        "taskmgr" if args.is_empty() => {
            return Ok(Program(
                "/usr/bin/gtk-launch".into(),
                vec!["local.winbar.TaskManager".into()],
            ));
        }
        "taskmgr" => return Err("任务管理器不支持这些启动参数。"),
        "diskmgmt.msc" => "gnome-disks",
        "control" => "gnome-control-center",
        "cmd" | "wt" => "ptyxis",
        _ => &exe,
    };
    Ok(Program(program.to_owned(), args))
}

pub fn launch(text: &str) -> Result<(), &'static str> {
    if gio::Settings::new("org.gnome.desktop.lockdown").boolean("disable-command-line") {
        return Err("此账户已禁用运行命令。");
    }
    let home = glib::home_dir();
    match parse(text, &home)? {
        Open(uri) => {
            let ctx = gtk4::gdk::Display::default().map(|d| d.app_launch_context());
            gio::AppInfo::launch_default_for_uri(&uri, ctx.as_ref())
                .map_err(|_| "无法打开，请检查地址或默认应用。")?;
        }
        Program(cmd, args) => {
            Command::new(cmd)
                .args(args)
                .current_dir(home)
                .spawn()
                .map_err(|_| "找不到或无法运行该程序，请检查名称。")?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn resolve(s: &str) -> Target {
        parse(s, Path::new("/tmp")).unwrap()
    }
    #[test]
    fn aliases() {
        assert_eq!(
            resolve("TASKMGR.EXE"),
            Program(
                "/usr/bin/gtk-launch".into(),
                vec!["local.winbar.TaskManager".into()]
            )
        );
        assert!(parse("taskmgr extra", Path::new("/tmp")).is_err());
        assert_eq!(
            resolve("cALc.EXE"),
            Program(
                "/usr/bin/gtk-launch".into(),
                vec!["org.gnome.Calculator".into()]
            )
        );
        assert_eq!(
            resolve("calc --version"),
            Program("gnome-calculator".into(), vec!["--version".into()])
        );
        assert_eq!(
            resolve("explorer --new-window"),
            Program("nautilus".into(), vec!["--new-window".into()])
        );
        assert_eq!(resolve("explorer /tmp"), Open("file:///tmp".into()));
        for (name, binary) in [
            ("notepad", "gnome-text-editor"),
            ("wt", "ptyxis"),
            ("control", "gnome-control-center"),
        ] {
            assert_eq!(resolve(name), Program(binary.into(), vec![]));
        }
    }
    #[test]
    fn home() {
        for name in [".", "~", "explorer.exe", "%UserProfile%", "shell:profile"] {
            assert_eq!(resolve(name), Open("file:///tmp".into()))
        }
        assert_eq!(
            absolute("~\\目录\\测试", Path::new("/tmp")),
            PathBuf::from("/tmp/目录/测试")
        )
    }
    #[test]
    fn settings() {
        assert_eq!(
            resolve("ms-settings:display"),
            Program("gnome-control-center".into(), vec!["display".into()])
        );
        assert!(parse("ms-settings:unknown", Path::new("/tmp")).is_err())
    }
    #[test]
    fn literal() {
        assert_eq!(
            resolve("notepad 'a b.txt' ';' $(date) $VAR"),
            Program(
                "gnome-text-editor".into(),
                vec![
                    "a b.txt".into(),
                    ";".into(),
                    "$(date)".into(),
                    "$VAR".into()
                ]
            )
        );
        assert_eq!(
            resolve("https://example.com/p?a=1&b=2"),
            Open("https://example.com/p?a=1&b=2".into())
        );
    }
    #[test]
    fn paths() {
        assert_eq!(resolve("\"/etc/hosts\""), Open("file:///etc/hosts".into()));
        assert_eq!(
            resolve("/usr/bin/true"),
            Program("/usr/bin/true".into(), vec![])
        );
        for bad in [
            "",
            "\"unfinished",
            "foo\nbar",
            "/etc/hosts arg",
            "file:///dev/null/nonexistent",
        ] {
            assert!(parse(bad, Path::new("/tmp")).is_err())
        }
    }
}
