// SPDX-License-Identifier: GPL-2.0-or-later
use crate::stats::{Key, Proc, Report};
use gtk4::{gio, glib, prelude::*};
use std::collections::{HashMap, HashSet};
pub const PAGES: [&str; 8] = [
    "进程",
    "性能",
    "应用历史记录",
    "启动应用",
    "用户",
    "详细信息",
    "服务",
    "设置",
];
pub const HEAD: [[&str; 6]; 8] = [
    ["名称", "状态", "CPU", "内存", "磁盘", "网络"],
    [""; 6],
    ["名称", "CPU 时间", "读取和写入", "进程数", "", ""],
    ["名称", "状态", "启动范围", "文件名", "", ""],
    ["用户", "进程数", "CPU", "内存", "磁盘", ""],
    ["名称", "PID", "状态", "用户名", "CPU", "内存"],
    ["名称", "状态", "说明", "", "", ""],
    [""; 6],
];
#[derive(Clone, Default)]
pub struct Row {
    pub id: String,
    pub name: String,
    pub icon: String,
    pub text: [String; 5],
    pub tip: String,
    pub weight: [f64; 5],
    pub heat: [u8; 5],
    pub group: bool,
    pub child: bool,
    pub expand: bool,
    pub task: Option<Key>,
    pub safe: bool,
    pub query: String,
}
impl Row {
    fn new(id: &str, name: &str, icon: &str) -> Self {
        Self {
            id: id.into(),
            name: name.into(),
            icon: icon.into(),
            ..Default::default()
        }
    }
    fn section(title: &str, n: usize) -> Self {
        Self {
            id: format!("group:{title}"),
            name: format!("{title} ({n})"),
            group: true,
            ..Default::default()
        }
    }
    fn matches(&self, q: &str) -> bool {
        q.is_empty()
            || self.name.to_lowercase().contains(q)
            || self.query.to_lowercase().contains(q)
            || self.text[0].to_lowercase().contains(q)
    }
}
pub fn span(v: f64) -> String {
    let n = v as u64;
    format!("{}:{:02}:{:02}", n / 3600, n / 60 % 60, n % 60)
}
fn appmap() -> HashMap<String, (String, String)> {
    let mut db = HashMap::new();
    for app in gio::AppInfo::all() {
        if !app.should_show() {
            continue;
        }
        let icon = app
            .icon()
            .and_then(|i| i.to_string())
            .map(|s| s.to_string())
            .unwrap_or_default();
        let path = app.executable();
        let key = path
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned();
        if !matches!(
            key.as_str(),
            "" | "env"
                | "bash"
                | "sh"
                | "systemctl"
                | "python"
                | "python3"
                | "flatpak"
                | "gtk-launch"
                | "gapplication"
                | "gio"
                | "gjs"
                | "java"
        ) {
            db.entry(key)
                .or_insert((app.display_name().to_string(), icon));
        }
    }
    for (id, name, icon) in [
        ("winbar-manager", "任务管理器", "local.winbar.TaskManager"),
        ("gnome-text-editor", "文本编辑器", "org.gnome.TextEditor"),
        ("gnome-control-center", "设置", "org.gnome.Settings"),
        ("firefox", "Mozilla Firefox", "firefox"),
        ("dolphin", "文件资源管理器", "org.kde.dolphin"),
        ("ptyxis", "终端", "org.gnome.Ptyxis"),
        ("chrome", "Google Chrome", "google-chrome"),
        ("winbar-settings", "任务栏设置", "org.gnome.Settings"),
        ("winbar-run", "运行", "local.winbar.Run"),
    ] {
        db.insert(id.into(), (name.into(), icon.into()));
    }
    db
}
fn autostart() -> Vec<Row> {
    let mut seen = HashSet::new();
    let mut list = Vec::new();
    for (i, base) in std::iter::once(glib::user_config_dir())
        .chain(glib::system_config_dirs())
        .enumerate()
    {
        let Ok(files) = std::fs::read_dir(base.join("autostart")) else {
            continue;
        };
        for file in files.flatten() {
            let path = file.path();
            let key = file.file_name().to_string_lossy().into_owned();
            if !key.ends_with(".desktop") || !seen.insert(key.clone()) {
                continue;
            }
            let ini = glib::KeyFile::new();
            if ini.load_from_file(&path, glib::KeyFileFlags::NONE).is_err() {
                continue;
            }
            let group = "Desktop Entry";
            let get = |k| ini.string(group, k).unwrap_or_default().to_string();
            let allowed = get("OnlyShowIn");
            let excluded = get("NotShowIn");
            if (!allowed.is_empty() && !allowed.split(';').any(|d| d == "GNOME"))
                || excluded.split(';').any(|d| d == "GNOME")
            {
                continue;
            }
            let name = ini
                .locale_string(group, "Name", None)
                .map(|s| s.to_string())
                .unwrap_or_else(|_| key.clone());
            let mut r = Row::new(&key, &name, &get("Icon"));
            r.text[0] = if ini.boolean(group, "Hidden").unwrap_or(false)
                || get("X-GNOME-Autostart-enabled") == "false"
            {
                "已禁用"
            } else {
                "已启用"
            }
            .into();
            r.text[1] = if i == 0 {
                "当前用户"
            } else {
                "所有用户"
            }
            .into();
            r.text[2] = key;
            r.tip = path.to_string_lossy().into_owned();
            r.query = r.tip.clone();
            list.push(r);
        }
    }
    list
}
fn rank(task: &Proc) -> u8 {
    if task.uid == 0 { 2 } else { 1 }
}
fn level(percent: f64) -> u8 {
    if percent > 40. {
        5
    } else if percent > 16. {
        4
    } else if percent > 5. {
        3
    } else if percent > 1. {
        2
    } else if percent > 0.05 {
        1
    } else {
        0
    }
}
fn traffic(v: Option<f64>) -> String {
    v.map(|s| format!("{s:.1} MB/s"))
        .unwrap_or_else(|| "—".into())
}
fn size(b: u64) -> String {
    format!("{:.1} MB", b as f64 / 1048576.)
}
fn state(p: &Proc) -> &'static str {
    match p.state {
        'R' => "正在运行",
        'T' | 't' => "已暂停",
        'Z' => "已退出",
        'D' => "等待 I/O",
        'I' => "空闲",
        _ => "睡眠",
    }
}
fn load(r: &mut Row, ps: &[&Proc], rep: &Report) {
    let cpu: f64 = ps.iter().map(|p| p.cpu).sum();
    let mem: u64 = ps.iter().map(|p| p.mem).sum();
    let io = ps.iter().map(|p| p.io).sum::<Option<f64>>();
    r.text[1] = format!("{cpu:.1}%");
    r.text[2] = size(mem);
    r.text[3] = traffic(io);
    r.weight[1] = cpu;
    r.weight[2] = mem as f64;
    r.weight[3] = io.unwrap_or(-1.);
    r.heat[1] = level(cpu);
    r.heat[2] = level(100. * mem as f64 / (rep.ram.max(0.01) * 1073741824.));
    r.heat[3] = level(io.unwrap_or(0.) * 10.);
}
fn user(rep: &Report, id: u32) -> String {
    rep.users
        .get(&id)
        .cloned()
        .unwrap_or_else(|| id.to_string())
}
#[derive(Default)]
struct Total {
    secs: f64,
    mb: f64,
    instances: HashSet<Key>,
}
pub struct Model {
    pub app: HashMap<String, (String, String)>,
    pub open: HashSet<Key>,
    pub windows: Option<HashSet<u32>>,
    prev: HashMap<Key, f64>,
    totals: HashMap<String, Total>,
    starts: Vec<Row>,
}
impl Model {
    pub fn new() -> Self {
        Self {
            app: appmap(),
            open: HashSet::new(),
            windows: None,
            prev: HashMap::new(),
            totals: HashMap::new(),
            starts: autostart(),
        }
    }
    pub fn note(&mut self, rep: &Report, dt: f64) {
        let mut prev = HashMap::new();
        for p in &rep.tasks {
            if p.uid != rep.uid || !self.app.contains_key(&p.exe) {
                continue;
            }
            let a = self.totals.entry(p.exe.clone()).or_default();
            if let Some(old) = self.prev.get(&p.key) {
                a.secs += (p.secs - *old).max(0.);
            }
            prev.insert(p.key, p.secs);
            a.mb += p.io.unwrap_or(0.) * dt;
            a.instances.insert(p.key);
        }
        self.open.retain(|k| rep.tasks.iter().any(|p| p.key == *k));
        self.prev = prev;
    }
    fn task(&self, p: &Proc, ps: &[&Proc], rep: &Report, detail: bool) -> Row {
        let pid = p.key.0;
        let app = self.app.get(&p.exe);
        let binary = if p.exe.is_empty() { &p.name } else { &p.exe };
        let title = app.map(|x| &x.0).unwrap_or(binary);
        let mut row = Row::new(
            &format!("{pid}-{}", p.key.1),
            if detail { binary } else { title },
            app.map(|x| x.1.as_str())
                .unwrap_or("application-x-executable"),
        );
        row.task = Some(p.key);
        row.safe = p.safe;
        let owner = user(rep, p.uid);
        row.query = format!("{title} {binary} {} {owner} {pid}", p.name);
        row.tip = format!(
            "{binary}   ·   PID {pid}   ·   {owner}\n{}   ·   {} 个线程   ·   CPU 时间 {}",
            state(p),
            p.threads,
            span(p.secs)
        );
        if detail {
            row.text = [
                pid.to_string(),
                state(p).into(),
                owner,
                format!("{:.1}%", p.cpu),
                size(p.mem),
            ];
            row.weight = [pid as f64, 0., 0., p.cpu, p.mem as f64];
            row.heat[3] = level(p.cpu);
        } else {
            row.text[0] = match p.state {
                'T' | 't' | 'Z' | 'D' => state(p),
                _ if p.nice > 0 => "低优先级",
                _ => "",
            }
            .into();
            load(&mut row, ps, rep);
            row.text[4] = "—".into();
            if ps.len() > 1 {
                row.name = format!("{title} ({})", ps.len());
                row.expand = true;
                row.query.push_str(
                    &ps.iter()
                        .map(|t| format!(" {} {}", t.name, t.key.0))
                        .collect::<String>(),
                );
                row.tip
                    .push_str("\n展开查看子进程，内存为各进程驻留集之和。");
            }
        }
        row
    }
    pub fn list(
        &mut self,
        rep: &Report,
        page: usize,
        q: &str,
        col: usize,
        rev: bool,
        reload: bool,
    ) -> Vec<Row> {
        let query = q.trim().to_lowercase();
        let q = query.as_str();
        let sorter = |a: &Row, b: &Row| {
            let order = if col == 0 {
                a.name.to_lowercase().cmp(&b.name.to_lowercase())
            } else if matches!(
                (page, col),
                (0, 2..=5) | (2, 1..=3) | (4, 1..=4) | (5, 1 | 4 | 5)
            ) {
                a.weight[col - 1].total_cmp(&b.weight[col - 1])
            } else {
                a.text[col - 1].cmp(&b.text[col - 1])
            };
            (if rev { order.reverse() } else { order }).then_with(|| a.id.cmp(&b.id))
        };
        let mut rows = Vec::new();
        match page {
            0 => {
                let mut categories: [Vec<Row>; 3] = Default::default();
                let mut roots: HashMap<u32, Vec<&Proc>> = HashMap::new();
                let lookup: HashMap<u32, &Proc> = rep.tasks.iter().map(|p| (p.key.0, p)).collect();
                for p in &rep.tasks {
                    let mut root = p;
                    for _ in 0..32 {
                        let Some(parent) = lookup.get(&root.ppid) else {
                            break;
                        };
                        if parent.exe.is_empty()
                            || parent.exe != p.exe
                            || !self.app.contains_key(&parent.exe)
                            || parent.uid != p.uid
                            || parent.key.1 > p.key.1
                        {
                            break;
                        }
                        root = parent;
                    }
                    roots.entry(root.key.0).or_default().push(p);
                }
                for (pid, group) in &roots {
                    let p = lookup[pid];
                    let mut row = self.task(p, group, rep, false);
                    let gui = self.windows.as_ref().map_or_else(
                        || self.app.contains_key(&p.exe),
                        |set| group.iter().any(|member| set.contains(&member.key.0)),
                    );
                    if gui {
                        row.expand = true;
                    }
                    if !row.matches(q) {
                        continue;
                    }
                    let category = if p.uid == rep.uid && gui { 0 } else { rank(p) };
                    categories[category as usize].push(row);
                }
                for (mut batch, label) in
                    categories.into_iter().zip(["应用", "后台进程", "系统进程"])
                {
                    rows.push(Row::section(label, batch.len()));
                    batch.sort_by(sorter);
                    for row in batch {
                        let k = row.task.unwrap();
                        let expanded = row.expand && self.open.contains(&k);
                        rows.push(row);
                        if expanded {
                            for p in &roots[&k.0] {
                                let mut child = self.task(p, &[*p], rep, false);
                                child.child = true;
                                child.id.insert_str(0, "sub");
                                child.name = format!("{}   ({})", p.name, p.key.0);
                                rows.push(child);
                            }
                        }
                    }
                }
                return rows;
            }
            2 => {
                for (exe, t) in &self.totals {
                    let Some((name, icon)) = self.app.get(exe) else {
                        continue;
                    };
                    let mut r = Row::new(exe, name, icon);
                    r.query = exe.clone();
                    r.text[0] = span(t.secs);
                    r.text[1] = format!("{:.1} MB", t.mb);
                    r.text[2] = t.instances.len().to_string();
                    r.weight = [t.secs, t.mb, t.instances.len() as f64, 0., 0.];
                    rows.push(r);
                }
            }
            3 => {
                if reload {
                    self.starts = autostart();
                }
                rows.clone_from(&self.starts);
            }
            4 => {
                let mut users: HashMap<u32, Vec<&Proc>> = HashMap::new();
                for p in &rep.tasks {
                    users.entry(p.uid).or_default().push(p)
                }
                for (uid, ps) in users {
                    let mut r =
                        Row::new(&uid.to_string(), &user(rep, uid), "avatar-default-symbolic");
                    r.text[0] = ps.len().to_string();
                    r.weight[0] = ps.len() as f64;
                    load(&mut r, &ps, rep);
                    rows.push(r);
                }
            }
            5 => {
                rows = rep
                    .tasks
                    .iter()
                    .map(|p| self.task(p, &[p], rep, true))
                    .collect()
            }
            6 => {
                for (name, desc, state) in &rep.services {
                    let mut r = Row::new(name, name, "preferences-system-symbolic");
                    r.text[0] = match state.as_str() {
                        "running" => "正在运行",
                        "exited" => "已退出",
                        "dead" => "已停止",
                        "failed" => "失败",
                        t => t,
                    }
                    .into();
                    r.text[1] = desc.clone();
                    r.query = desc.clone();
                    r.tip = desc.clone();
                    rows.push(r);
                }
            }
            _ => (),
        }
        rows.retain(|r| r.matches(q));
        rows.sort_by(sorter);
        rows
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn task(pid: u32, parent: u32, exe: &str, cpu: f64) -> Proc {
        let mut p = Proc::default();
        p.key = (pid, pid as u64 * 2);
        p.uid = 1000;
        p.ppid = parent;
        p.exe = exe.into();
        p.name = exe.into();
        p.cpu = cpu;
        p.mem = pid as u64 * 1048576;
        p
    }
    fn fixture() -> (Model, Report) {
        let rep = Report {
            uid: 1000,
            ram: 16.,
            tasks: vec![
                task(40, 0, "test", 5.),
                task(52, 40, "test", 2.),
                task(63, 0, "edit", 9.),
                task(74, 0, "test", 4.),
            ],
            ..Default::default()
        };
        let app = [
            ("test".to_owned(), ("测试".to_owned(), "".to_owned())),
            ("edit".to_owned(), ("编辑器".to_owned(), "".to_owned())),
        ]
        .into();
        (
            Model {
                app,
                open: HashSet::new(),
                windows: Some([40, 63].into()),
                prev: HashMap::new(),
                totals: HashMap::new(),
                starts: Vec::new(),
            },
            rep,
        )
    }
    #[test]
    fn group_windows_and_retain_process_identity() {
        let (mut m, rep) = fixture();
        let list = m.list(&rep, 0, "", 2, true, false);
        assert_eq!(list[0].name, "应用 (2)");
        assert_eq!(list[1].name, "编辑器");
        assert_eq!(list[2].name, "测试 (2)");
        assert_eq!(list[2].text[1], "7.0%");
        assert_eq!(list[3].name, "后台进程 (1)");
        assert_eq!(list[4].task, Some((74, 148)));
        m.open.insert((40, 80));
        let group = m.list(&rep, 0, "52", 0, false, false);
        assert_eq!(group[3].task, Some((52, 104)));
        assert!(group[3].child);
        assert_eq!(m.list(&rep, 5, "52", 0, false, false).len(), 1);
        assert_eq!(
            m.list(&rep, 5, "TEST", 1, true, false)[0].task,
            Some((74, 148))
        );
    }
    #[test]
    fn history_respects_pid_reuse() {
        let (mut m, mut rep) = fixture();
        rep.tasks[0].secs = 54.;
        m.note(&rep, 1.);
        rep.tasks[0].secs += 2.;
        m.note(&rep, 1.);
        rep.tasks[0].key.1 = 700;
        rep.tasks[0].secs = 151.;
        m.note(&rep, 1.);
        assert_eq!(
            m.list(&rep, 2, "test", 1, true, false)[0].text[0],
            "0:00:02"
        );
    }
}
