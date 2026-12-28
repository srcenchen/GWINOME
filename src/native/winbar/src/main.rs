//! Event-driven taskbar. The GNOME adapter owns only shell actors/handles.
//! Messages are private JSON lines over an inherited pipe, never a network socket.
mod activity;
mod bell;
mod calendar;
mod find;
mod folders;
mod icons;
mod indicators;
mod tips;
mod status;
mod media;
mod ime_tools;
mod input;
mod mixer;
mod snip;
mod express;
mod reveal;
mod snap;
mod switcher;
use serde_json::{Value as V, json};
use std::collections::{BTreeMap, HashMap};
use std::io::{self, BufRead, Write};

const H: i64 = 52;
const CELL: i64 = 48;
const FACE: i64 = 42;
const GROUPS: &[(&str, &[&str])] = &[
    (
        "网络与通信",
        &["Network", "WebBrowser", "Chat", "Email", "InstantMessaging"],
    ),
    (
        "办公与阅读",
        &[
            "Office",
            "WordProcessor",
            "Viewer",
            "Spreadsheet",
            "Presentation",
            "Dictionary",
        ],
    ),
    (
        "开发工具",
        &["Development", "IDE", "Debugger", "GUIDesigner"],
    ),
    (
        "图像与设计",
        &[
            "Graphics",
            "Photography",
            "RasterGraphics",
            "VectorGraphics",
        ],
    ),
    (
        "影音娱乐",
        &["AudioVideo", "Audio", "Video", "Music", "Player"],
    ),
    ("游戏", &["Game"]),
    ("教育与科学", &["Education", "Science"]),
    (
        "设置与个性化",
        &["Settings", "DesktopSettings", "HardwareSettings"],
    ),
    (
        "系统工具",
        &[
            "System",
            "Monitor",
            "TerminalEmulator",
            "FileManager",
            "Filesystem",
        ],
    ),
    (
        "实用工具",
        &[
            "Utility",
            "Accessories",
            "Archiving",
            "TextEditor",
            "Calculator",
        ],
    ),
    ("其他", &[]),
];
fn group(id: &str, category: &str) -> usize {
    match id.trim_end_matches(".desktop") {
        "chatgpt" | "firefox" => return 0,
        "org.gnome.Papers" => return 1,
        "org.gnome.Loupe" | "org.gnome.Snapshot" => return 3,
        "org.gnome.Settings" | "org.gnome.Shell.Extensions" | "fcitx5-configtool" => return 7,
        "org.kde.dolphin" | "org.gnome.Ptyxis" | "org.gnome.Nautilus" | "org.gnome.DiskUtility" => {
            return 8;
        }
        _ => {}
    }
    GROUPS
        .iter()
        .position(|(_, names)| category.split(';').any(|c| names.contains(&c)))
        .unwrap_or(GROUPS.len() - 1)
}
fn groups(list: &V) -> V {
    let mut sections = BTreeMap::<usize, Vec<&str>>::new();
    for a in list.as_array().into_iter().flatten() {
        if let (Some(id), Some(c)) = (a[0].as_str(), a[1].as_str()) {
            sections.entry(group(id, c)).or_default().push(id);
        }
    }
    V::Array(
        sections
            .into_iter()
            .map(|(g, ids)| json!([GROUPS[g].0, ids]))
            .collect(),
    )
}
#[derive(Default, Debug)]
struct Task {
    id: String,
    // most recently used first
    windows: Vec<u64>,
    active: Option<u64>,
    urgent: bool,
    pinned: bool,
}
#[derive(Default)]
struct Monitor {
    tasks: Vec<Task>,
    offset: usize,
    visible: usize,
    reveal: Option<usize>,
}
impl Monitor {
    fn update(&mut self, s: &V, index: u64) {
        let mut ids: Vec<String> = Vec::new();
        let mut tasks = HashMap::<String, Task>::new();
        for id in s["pinned"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(V::as_str)
        {
            if !tasks.contains_key(id) {
                ids.push(id.to_owned());
                tasks.insert(
                    id.to_owned(),
                    Task {
                        id: id.to_owned(),
                        pinned: true,
                        ..Task::default()
                    },
                );
            }
        }
        for win in s["windows"].as_array().into_iter().flatten() {
            if s["allWindows"] != true && win[2].as_u64() != Some(index) {
                continue;
            }
            let (Some(id), Some(window)) = (win[0].as_str(), win[1].as_u64()) else {
                continue;
            };
            let task = tasks.entry(id.to_owned()).or_insert_with(|| Task {
                id: id.to_owned(),
                ..Task::default()
            });
            task.windows.push(window);
            if win[3] == true {
                task.active = Some(window);
            }
            task.urgent |= win[4] == true;
        }
        // Running applications keep their place as focus moves.
        for prev in &self.tasks {
            if tasks.get(&prev.id).is_some_and(|t| !t.pinned) {
                ids.push(prev.id.clone());
            }
        }
        let mut rest: Vec<_> = tasks.values().filter(|t| !ids.contains(&t.id)).collect();
        rest.sort_by_key(|t| t.windows.iter().min().copied());
        ids.extend(rest.into_iter().map(|t| t.id.clone()));
        // User ordering includes temporary running tasks. Closing an unpinned
        // application never adds it to the persistent favorites list.
        if let Some(order) = s["order"].as_array() {
            let ranks: HashMap<_, _> = order
                .iter()
                .enumerate()
                .filter_map(|(i, id)| Some((id.as_str()?, i)))
                .collect();
            ids.sort_by_key(|id| ranks.get(id.as_str()).copied().unwrap_or(usize::MAX));
        }
        self.tasks = ids.into_iter().filter_map(|id| tasks.remove(&id)).collect();
    }
    fn layout(&mut self, s: &V, m: &V) -> V {
        let width = m["width"].as_i64().unwrap_or(1280);
        let index = m["id"].as_u64().unwrap_or(0);
        let scale = m["scale"].as_i64().unwrap_or(1).max(1);
        let mut items = Vec::new();
        let mut end = width;
        let mut right = |kind: &str, w: i64, h: i64, label: &str| {
            end -= w;
            items.push(json!({"kind":kind,"x":end,"y":(H-h)/2,"w":w,"h":h,"label":label}));
        };
        let corner = s["desktopCorner"] != false;
        if corner {
            right("desktop", 11, H, "显示桌面");
        }
        let indicator = bell::plan(&s["bell"]);
        right("clock", indicator.width, 42, s["clock"].as_str().unwrap_or(""));
        right(
            "system",
            m["statusWidth"].as_i64().unwrap_or(72).clamp(58, 280),
            42,
            "快捷设置",
        );
        right("language", 34, 42, s["lang"].as_str().unwrap_or("中"));
        // Give each pinned notification icon its own slot. Keep room for
        // the start button and running applications on narrow displays.
        // Support the already loaded shell adapter until its next login.
        let pitch = m["trayPitch"].as_i64().unwrap_or(28).clamp(28, 40);
        let recording = if m["recording"] == true { 76 } else { 0 };
        let show_tray = m["showTray"] != false;
        let requested = if show_tray { m["trayCount"].as_i64().unwrap_or(0) } else { 0 };
        let slots = requested.clamp(
            0,
            ((width
                - if corner { 11 } else { 0 }
                - indicator.width
                - m["statusWidth"].as_i64().unwrap_or(72).clamp(58, 280)
                - 34
                - if show_tray { 34 } else { 0 }
                - recording - 252)
                / pitch)
                .max(0),
        );
        if slots > 0 {
            right("indicators", slots * pitch, 42, "通知区域");
        }
        if show_tray {
            right("tray", 34, 42, "显示隐藏的图标");
        }
        if recording != 0 {
            right("recording", recording, 34, "停止录屏");
        }
        let space = end - 8;
        let view = s["taskView"] != false && space >= 244;
        let fixed = CELL + if view { CELL } else { 0 };
        let capacity = ((space - fixed) / CELL).max(1) as usize;
        let has_more = self.tasks.len() > capacity;
        let count = if has_more {
            capacity.saturating_sub(1).max(1)
        } else {
            self.tasks.len()
        };
        self.visible = count;
        let limit = self.tasks.len().saturating_sub(count);
        if let Some(pos) = self.reveal.take() {
            self.offset = self.offset.clamp((pos + 1).saturating_sub(count), pos);
        }
        self.offset = self.offset.min(limit);
        let length = fixed + (count as i64 + i64::from(has_more)) * CELL;
        let desired = if s["alignLeft"] == true {
            8
        } else {
            (width - length) / 2
        };
        let mut x = desired.min(space - length).max(0);
        let mut add = |kind: &str, label: &str, w: i64, h: i64, advance: i64| {
            items.push(
                json!({"kind":kind,"label":label,"x":x+(advance-w)/2,"y":(H-h)/2,"w":w,"h":h}),
            );
            x += advance;
        };
        add("start", "开始", FACE, FACE, CELL);
        if view {
            add("view", "任务视图", FACE, FACE, CELL);
        }
        for task in self.tasks.iter().skip(self.offset).take(count) {
            let mut button = activity::paint(task, &s["activity"]);
            button.as_object_mut().unwrap().extend(json!({"kind":"task","id":task.id,"x":x+3,"y":5,"w":FACE,"h":FACE,
                "size":26,"pinned":task.pinned,"windows":task.windows}).as_object().unwrap().clone());
            items.push(button);
            x += CELL;
        }
        if has_more {
            items.push(json!({"kind":"more","x":x+3,"y":5,"w":FACE,"h":FACE,"label":format!("{}–{} / {}",self.offset+1,self.offset+count,self.tasks.len())}));
        }
        json!({"id":index,"w":width,"h":H,"scale":scale,"media":media::layouts(),"bell":indicator.view,"traySlots":slots,"items":items,"offset":self.offset,"limit":limit,"order":self.tasks.iter().map(|t|&t.id).collect::<Vec<_>>()})
    }
    fn action(&self, input: &V) -> V {
        let id = input["id"].as_str().unwrap_or("");
        let btn = input["button"].as_u64().unwrap_or(1);
        let Some(t) = self.tasks.iter().find(|t| t.id == id) else {
            return V::Null;
        };
        if btn == 3 {
            return json!([
                if input["shift"] == true && !t.windows.is_empty() {
                    "windowMenu"
                } else {
                    "context"
                },
                id,
                t.windows,
                t.pinned
            ]);
        }
        if btn == 2 || t.windows.is_empty() {
            return json!(["launch", id]);
        }
        if input["last"] == true {
            return json!(["activate", t.windows[0]]);
        }
        if input["cycle"] == true {
            // Focus moves the previous window to the front of the MRU list.
            // Use the stable compositor sequence for repeatable traversal.
            let next = t
                .active
                .and_then(|current| {
                    t.windows
                        .iter()
                        .filter(|w| **w > current)
                        .min()
                        .or_else(|| t.windows.iter().min())
                })
                .unwrap_or(&t.windows[0]);
            return json!(["activate", next]);
        }
        if t.windows.len() > 1 {
            return json!(["previews", id, t.windows, t.pinned]);
        }
        if let Some(current) = t.active {
            if t.windows.len() == 1 {
                return json!(["minimize", current]);
            }
            if let Some(other) = t.windows.iter().find(|&&w| w != current) {
                return json!(["activate", other]);
            }
        }
        json!(["activate", t.windows[0]])
    }
}
#[derive(Default)]
struct Bar {
    state: V,
    groups: V,
    metrics: icons::Metrics,
    monitors: HashMap<u64, Monitor>,
    last_focus: Option<u64>,
}
impl Bar {
    fn frame(&mut self) -> V {
        self.metrics.begin(self.state["revision"].as_u64().unwrap_or(0));
        let theme = self.state["iconTheme"].as_str().unwrap_or("Adwaita");
        let mut bars = Vec::new();
        for m in self.state["monitors"].as_array().into_iter().flatten() {
            let Some(index) = m["id"].as_u64() else {
                continue;
            };
            let mut view = self
                .monitors
                .entry(index)
                .or_default()
                .layout(&self.state, m);
            self.metrics.normalize(&mut view, &self.state["icons"], theme);
            bars.push(view);
        }
        json!({"bars":bars,"snip":snip::layouts(&self.state["displays"]),"indicators":indicators::frames(&self.state["displays"]),"groups":self.groups,"revision":self.state["revision"],
            "motion":{"toast":[250,167,0],"calendar":[250,167,52],"quick":[250,167,48],"menu":[167,115,15]},
            "tips":tips::policy(),"tray":{"icon":18,"gap":8,"time":12,"font":16}
        })
    }
    fn handle(&mut self, s: V) -> V {
        let index = s["monitor"].as_u64().unwrap_or(0);
        match s["type"].as_str() {
            Some("organize") => folders::run(&s),
            // Progress updates bypass catalog, icon and window enumeration.
            Some("activity") => {
                if !self.state.is_object() { return V::Null; }
                self.state["activity"] = s["data"].clone();
                let mut updates=json!({});
                for (i,m) in &self.monitors {
                    let mut visible=json!({});
                    for t in m.tasks.iter().skip(m.offset).take(m.visible) {
                        visible[&t.id]=activity::paint(t,&s["data"]);
                    }
                    updates[i.to_string()]=visible;
                }
                json!({"updates":updates})
            }
            Some("state") => {
                if s["apps"].is_array() {
                    self.groups = groups(&s["apps"]);
                }
                let focus = s["windows"]
                    .as_array()
                    .and_then(|w| w.iter().find(|w| w[3] == true))
                    .and_then(|w| w[1].as_u64());
                for m in s["monitors"].as_array().into_iter().flatten() {
                    let Some(index) = m["id"].as_u64() else {
                        continue;
                    };
                    let mon = self.monitors.entry(index).or_default();
                    mon.update(&s, index);
                    if focus != self.last_focus
                        && let Some(pos) = mon.tasks.iter().position(|t| t.active.is_some())
                    {
                        mon.reveal = Some(pos);
                    }
                    if let Some(id) = s["reveal"].as_str() {
                        mon.reveal = mon.tasks.iter().position(|t| t.id == id);
                    }
                }
                self.last_focus = focus;
                self.state = s;
                self.frame()
            }
            Some("indicator") => {
                let metadata = s["source"]
                    .as_str()
                    .and_then(|name| icons::indicator(name, self.state["iconTheme"].as_str().unwrap_or("Adwaita")))
                    .unwrap_or(json!([1.0, 0, 0]));
                json!({"indicator": metadata,"token":s["token"]})
            }
            Some("reveal") => reveal::plan(&s),
            Some("express") => express::handle(&s),
            Some("mixer") => mixer::layout(&s),
            Some("status") => status::resolve(&s),
            Some("tip") => tips::layout(&s),
            Some("layouts") if s["tools"] == true => ime_tools::plan(&s),
            Some("layouts") => input::chooser(&s),
            Some("calendar") => calendar::calendar(&s),
            Some("desktops") => json!({"desktops":switcher::desktops(&s)}),
            Some("switcher") => switcher::layout(&s),
            Some("thumbnails") => switcher::thumbnails(&s),
            Some("assist") => snap::assist(&s),
            Some("snap") => snap::picker(&s),
            Some("scroll") => {
                if let Some(mon) = self.monitors.get_mut(&index) {
                    let delta = s["delta"].as_i64().unwrap_or(0).clamp(-32, 32);
                    mon.offset = mon.offset.saturating_add_signed(delta as isize);
                }
                self.frame()
            }
            Some("number") => {
                let Some(n) = s["slot"].as_u64().filter(|n| *n < 10) else {
                    return V::Null;
                };
                let Some(m) = self.monitors.get_mut(&index) else {
                    return V::Null;
                };
                let Some(t) = m.tasks.get(n as usize) else {
                    return V::Null;
                };
                let action=m.action(&json!({"id":t.id,"button":match s["mode"].as_str(){Some("list")=>3,Some("new")=>2,_=>1},
                    "last":s["mode"]=="last","cycle":true}));
                let action=if s["preview"]==true && s["mode"]=="switch" && t.windows.len()>1 {
                    json!(["numberPreview", t.id, action[1], n])
                }else{action};
                m.reveal = Some(n as usize);
                let mut msg = self.frame();
                msg["monitor"] = json!(index);
                msg["action"] = action;
                msg
            }
            Some("click") => {
                let kind = s["kind"].as_str().unwrap_or("");
                if kind == "more" {
                    if let Some(mon) = self.monitors.get_mut(&index) {
                        mon.offset = if mon.offset + mon.visible >= mon.tasks.len() {
                            0
                        } else {
                            mon.offset + mon.visible
                        };
                    }
                    return self.frame();
                }
                let action = match kind {
                    "start" if s["button"] == 3 => json!(["tools"]),
                    "task" => self
                        .monitors
                        .get(&index)
                        .map(|m| m.action(&s))
                        .unwrap_or(V::Null),
                    "start" | "view" | "desktop" | "tray" | "language" | "clock" | "system" => {
                        json!([kind])
                    }
                    _ => V::Null,
                };
                json!({"monitor":index,"action":action})
            }
            _ => V::Null,
        }
    }
}
fn main() {
    if std::env::args().nth(1).as_deref() == Some("--snip") {
        if snip::worker().is_err() {
            std::process::exit(1);
        }
        return;
    }
    if std::env::args().nth(1).as_deref()==Some("--headphones") {
        mixer::headphones(&std::env::args().nth(2).unwrap_or_default());
    }
    if std::env::args().nth(1).as_deref() == Some("--find") {
        if let Ok(event) = serde_json::from_reader::<_, V>(io::stdin().lock()) {
            println!("{}", find::run(&event));
        }
        return;
    }
    let mut bar = Bar::default();
    let mut out = io::stdout().lock();
    for line in io::stdin().lock().lines().map_while(Result::ok) {
        let Ok(event) = serde_json::from_str(&line) else {
            continue;
        };
        let response = bar.handle(event);
        if writeln!(out, "{response}")
            .and_then(|_| out.flush())
            .is_err()
        {
            break;
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reference() {
        let mut bar = Bar::default();
        let frame=bar.handle(json!({"type":"state","pinned":["files","store","web","settings"],"windows":[["settings",7,0,true,false]],"monitors":[{"id":0,"width":1600}]}));
        let v = &frame["bars"][0];
        assert_eq!(v["h"], 52);
        let a = v["items"].as_array().unwrap();
        assert!(a.iter().all(|v| v["kind"] != "search"));
        assert_eq!(a[7]["y"], 5);
        assert_eq!(a[10]["line"], 17);
        assert_eq!(
            a[10]["x"].as_i64().unwrap() - a[7]["x"].as_i64().unwrap(),
            144
        );
        assert_eq!(
            bar.handle(json!({"type":"click","kind":"task","id":"settings"}))["action"],
            json!(["minimize", 7])
        );
    }
    #[test]
    fn options_change_layout_without_touching_pins() {
        let mut bar = Bar::default();
        let mut state = json!({"type":"state", "pinned":["files","editor"], "monitors":[{"id":0,"width":1600}],
          "taskView":false, "alignLeft":true, "desktopCorner":false});
        let left = bar.handle(state.clone());
        let items = left["bars"][0]["items"].as_array().unwrap();
        assert!(
            items
                .iter()
                .all(|i| i["kind"] != "view" && i["kind"] != "desktop")
        );
        for (kind, x) in [("start", 11), ("clock", 1514), ("task", 59)] {
            assert_eq!(items.iter().find(|i| i["kind"] == kind).unwrap()["x"], x);
        }
        state["taskView"] = json!(true);
        state["alignLeft"] = json!(false);
        state["desktopCorner"] = json!(true);
        let center = bar.handle(state);
        assert_eq!(left["bars"][0]["order"], center["bars"][0]["order"]);
        let items = center["bars"][0]["items"].as_array().unwrap();
        assert_eq!(
            items.iter().find(|i| i["kind"] == "start").unwrap()["x"],
            707
        );
        assert!(items.iter().any(|i| i["kind"] == "desktop"));
    }
    #[test]
    fn show_all_windows_across_displays() {
        let mut bar = Bar::default();
        let mut state = json!({"type":"state","windows":[["a",1,0,false,false],["a",2,1,true,false]],
            "monitors":[{"id":0,"width":1200},{"id":1,"width":1440}],"allWindows":true});
        bar.handle(state.clone());
        for m in bar.monitors.values() {
            assert_eq!(m.tasks[0].windows, vec![1, 2]);
        }
        state["allWindows"] = json!(false);
        bar.handle(state);
        assert_eq!(bar.monitors[&0].tasks[0].windows, vec![1]);
        assert_eq!(bar.monitors[&1].tasks[0].windows, vec![2]);
    }
    #[test]
    fn groups_and_multimonitor() {
        let mut b = Bar::default();
        let f=b.handle(json!({"type":"state","pinned":["a"],"windows":[["a",9,1,true,false],["b",8,0,false,false]],"monitors":[{"id":0,"width":1024},{"id":1,"width":2560}],"apps":[["x","Network;"],["y",""]] }));
        assert_eq!(f["groups"].as_array().unwrap().len(), 2);
        assert_eq!(b.monitors[&0].tasks.len(), 2);
        assert!(b.monitors[&0].tasks[0].windows.is_empty());
        assert_eq!(b.monitors[&1].tasks[0].active, Some(9));
    }
    #[test]
    fn clicking_a_group_opens_its_local_previews() {
        let mut b = Bar::default();
        b.handle(json!({"type":"state","windows":[["a",7,0,true,false],["a",11,0,false,false],["a",3,1,false,false]],"monitors":[{"id":0,"width":1600},{"id":1,"width":1440}]}));
        let mut click = json!({"type":"click","kind":"task","id":"a","monitor":0});
        assert_eq!(
            b.handle(click.clone())["action"],
            json!(["previews", "a", [7, 11], false])
        );
        click["cycle"] = json!(true);
        assert_eq!(b.handle(click.clone())["action"], json!(["activate", 11]));
        click["monitor"] = json!(1);
        assert_eq!(b.handle(click)["action"], json!(["activate", 3]));
    }
    #[test]
    fn only_the_monitor_owning_the_tray_reserves_its_button() {
        let mut bar = Bar::default();
        let f = bar.handle(json!({"type":"state","monitors":[
            {"id":0,"width":1200,"showTray":false,"trayCount":4},
            {"id":1,"width":1200,"showTray":true}
        ]}));
        for row in f["bars"].as_array().unwrap() {
            let items = row["items"].as_array().unwrap();
            assert_eq!(items.iter().any(|t| t["kind"] == "tray"), row["id"] == 1);
            assert!(items.iter().any(|t| t["kind"] == "language"));
            assert_eq!(row["traySlots"], 0);
        }
    }

    #[test]
    fn notification_icons_fit_and_return_to_overflow() {
        let mut bar = Bar::default();
        for (width, request, count) in [(1600, 3, 3), (800, 35, 9), (640, 0, 0), (640, 3, 3)] {
            let f = bar.handle(json!({"type":"state","pinned":["a","b","c","d","e","f"],
                "monitors":[{"id":0,"width":width,"trayPitch":34,"trayCount":request},{"id":1,"width":1600}]}));
            let primary = &f["bars"][0];
            assert_eq!(primary["traySlots"], count);
            assert_eq!(f["bars"][1]["traySlots"], 0);
            let items = primary["items"].as_array().unwrap();
            let x = |kind: &str| {
                items.iter().find(|v| v["kind"] == kind).unwrap()["x"]
                    .as_i64()
                    .unwrap()
            };
            assert_eq!(x("language") - x("tray"), 34 + count * 34);
            for item in items
                .iter()
                .filter(|t| t["kind"] == "task" || t["kind"] == "more")
            {
                assert!(item["x"].as_i64().unwrap() + FACE <= x("tray"));
            }
        }
    }
    #[test]
    fn scroll_is_local_and_reveals_only_new_focus() {
        let mut b = Bar::default();
        let mut state = json!({"type":"state","pinned":(0..25).map(|i|i.to_string()).collect::<Vec<_>>(),
          "windows":[["0",1,0,true,false]],"monitors":[{"id":0,"width":800},{"id":1,"width":800}]});
        b.handle(state.clone());
        let f = b.handle(json!({"type":"scroll","monitor":0,"delta":1}));
        assert_eq!(f["bars"][0]["offset"], 1);
        assert_eq!(f["bars"][1]["offset"], 0);
        assert_eq!(b.handle(state.clone())["bars"][0]["offset"], 1);
        let f = b.handle(json!({"type":"scroll","monitor":0,"delta":32}));
        assert_eq!(f["bars"][0]["offset"], f["bars"][0]["limit"]);
        assert_eq!(
            b.handle(json!({"type":"click","kind":"more"}))["bars"][0]["offset"],
            0
        );
        state["windows"] = json!([["24", 2, 0, true, false]]);
        let f = b.handle(state.clone());
        assert_eq!(f["bars"][0]["offset"], f["bars"][0]["limit"]);
        state["pinned"] = json!(["one", "two"]);
        state["order"] = json!(["two", "24", "one"]);
        let f = b.handle(state);
        assert_eq!(f["bars"][0]["offset"], 0);
        assert_eq!(f["bars"][0]["order"], json!(["two", "24", "one"]));
        assert!(!b.monitors[&0].tasks[1].pinned);
    }
    #[test]
    fn narrow() {
        let mut b = Bar::default();
        let f=b.handle(json!({"type":"state","pinned":(0..25).map(|i|i.to_string()).collect::<Vec<_>>(),"monitors":[{"id":0,"width":800}]}));
        let nodes = f["bars"][0]["items"].as_array().unwrap();
        let last = nodes.last().unwrap();
        assert_eq!(last["kind"], "more");
        assert!(last["x"].as_i64().unwrap() + FACE < nodes[4]["x"].as_i64().unwrap());
    }
}

#[cfg(test)]
mod slot_tests {
    use super::*;
    #[test]
    fn three_mru() {
        let mut bar = Bar::default();
        for (windows, expected) in [([21, 29, 25], 25), ([25, 21, 29], 29), ([29, 25, 21], 21)] {
            let items = windows.map(|n| json!(["app", n, 0, n == windows[0], false]));
            bar.handle(json!({"type":"state","monitors":[{"id":0,"width":1150}],"windows":items}));
            assert_eq!(
                bar.handle(
                    json!({"type":"click","kind":"task","id":"app","button":1,"cycle":true})
                )["action"],
                json!(["activate", expected])
            );
            assert_eq!(
                bar.handle(json!({"type":"number","slot":0,"mode":"switch"}))["action"],
                json!(["activate", expected])
            );
            assert_eq!(
                bar.handle(json!({"type":"number","slot":0,"mode":"last"}))["action"],
                json!(["activate", windows[0]])
            );
        }
    }
    #[test]
    fn number_preview_is_opt_in(){
        let mut bar=Bar::default();
        for (windows,want) in [
            (json!([["app",5,0,false,false],["app",7,0,false,false]]),json!(["numberPreview","app",5,0])),
            (json!([["app",5,0,true,false],["app",7,0,false,false]]),json!(["numberPreview","app",7,0])),
            (json!([["app",5,0,true,false]]),json!(["activate",5]))
        ]{
            bar.handle(json!({"type":"state","monitors":[{"id":0,"width":1600}],"windows":windows}));
            assert_eq!(bar.handle(json!({"type":"number","mode":"switch","slot":0,"preview":true}))["action"],want);
        }
    }
    #[test]
    fn numbered() {
        let mut bar = Bar::default();
        let apps: Vec<_> = (0..13).map(|i| format!("a{i}")).collect();
        bar.handle(json!({"type":"state","pinned":apps,"monitors":[{"id":1,"width":640}],"windows":[["a2",5,1,false,false]]}));
        let click = |slot, mode| json!({"type":"number","monitor":1,"slot":slot,"mode":mode});
        let m = bar.handle(click(9, "list"));
        assert_eq!(m["action"], json!(["context", "a9", [], true]));
        assert!(
            m["bars"][0]["items"]
                .as_array()
                .unwrap()
                .iter()
                .any(|t| t["id"] == "a9")
        );
        assert_eq!(
            bar.handle(click(2, "new"))["action"],
            json!(["launch", "a2"])
        );
        assert_eq!(
            bar.handle(click(2, "switch"))["action"],
            json!(["activate", 5])
        );
        assert_eq!(bar.handle(click(10, "list")), V::Null);
        assert_eq!(
            bar.handle(
                json!({"type":"click","kind":"task","id":"a2","monitor":1,"button":3,"shift":true})
            )["action"][0],
            "windowMenu"
        );
    }
}
