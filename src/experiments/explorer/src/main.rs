// SPDX-License-Identifier: GPL-2.0-or-later
use gtk::{
    Orientation::{Horizontal as H, Vertical as V},
    gdk, gio, glib,
    prelude::*,
};
use std::{
    cell::{Cell, RefCell},
    collections::HashMap,
    path::PathBuf,
    rc::Rc,
};
mod operations;
mod views;
const ID: &str = "local.winbar.Explorer";
type B = Rc<Browser>;
fn bx(o: gtk::Orientation, gap: i32, style: &str) -> gtk::Box {
    let w = gtk::Box::new(o, gap);
    if !style.is_empty() {
        for name in style.split_whitespace() {
            w.add_css_class(name);
        }
    }
    w
}
fn label(t: &str, style: &str) -> gtk::Label {
    let w = gtk::Label::new(Some(t));
    if !style.is_empty() {
        for name in style.split_whitespace() {
            w.add_css_class(name);
        }
    }
    w.set_xalign(0.0);
    w
}
fn icon(name: &str, size: i32) -> gtk::Image {
    let dir = std::env::var_os("WINBAR_ICONS")
        .map(PathBuf::from)
        .unwrap_or_else(|| glib::user_data_dir().join("winbar/explorer/icons"));
    let path = dir.join(format!("{name}.svg"));
    let w = if path.exists() {
        gtk::Image::from_file(path)
    } else {
        gtk::Image::from_icon_name(name)
    };
    w.set_pixel_size(size);
    w
}
fn row(name: &str, text: &str, size: i32) -> gtk::Box {
    let r = bx(H, 8, "");
    if !name.is_empty() {
        r.append(&icon(name, size));
    }
    if !text.is_empty() {
        r.append(&label(text, ""));
    }
    r
}
fn button(name: &str, text: &str, tip: &str, size: i32) -> gtk::Button {
    let b = gtk::Button::builder()
        .child(&row(name, text, size))
        .tooltip_text(tip)
        .build();
    b.add_css_class("flat");
    b.add_css_class("action");
    b
}
fn sep() -> gtk::Separator {
    let s = gtk::Separator::new(V);
    s.add_css_class("rule");
    s
}
fn clear(b: &gtk::Box) {
    while let Some(w) = b.first_child() {
        b.remove(&w);
    }
}
fn scroll(w: &impl IsA<gtk::Widget>) -> gtk::ScrolledWindow {
    gtk::ScrolledWindow::builder()
        .child(w)
        .vexpand(true)
        .hexpand(true)
        .min_content_height(40)
        .hscrollbar_policy(gtk::PolicyType::Automatic)
        .build()
}
#[derive(Clone, Debug)]
struct Location(gio::File);
impl PartialEq for Location {
    fn eq(&self, other: &Self) -> bool {
        self.0.equal(&other.0)
    }
}
impl Location {
    fn home() -> Self {
        Self(gio::File::for_path(glib::home_dir()))
    }
    fn name(&self) -> String {
        match self.0.uri().as_str() {
            "trash:///" => "回收站".into(),
            "network:///" => "网络".into(),
            "file:///" => "/".into(),
            _ => self
                .0
                .basename()
                .map(|p| p.to_string_lossy().into_owned())
                .unwrap_or_else(|| self.0.parse_name().to_string()),
        }
    }
    fn icon(&self) -> &str {
        if *self == Self::home() {
            return "home";
        }
        match self.0.uri().as_str() {
            "trash:///" => "recycle-bin-full",
            "network:///" => "network",
            _ => "folder",
        }
    }
}
#[derive(Clone)]
struct Tab {
    location: Location,
    back: Vec<Location>,
    forward: Vec<Location>,
}
impl Tab {
    fn new(location: Location) -> Self {
        Self {
            location,
            back: vec![],
            forward: vec![],
        }
    }
}
#[derive(Default)]
struct Options {
    hidden: Cell<bool>,
    query: RefCell<String>,
    order: Cell<i32>,
    reverse: Cell<bool>,
}
struct Browser {
    window: gtk::ApplicationWindow,
    tabs: RefCell<Vec<Tab>>,
    index: Cell<usize>,
    tab_strip: gtk::Box,
    address: gtk::Stack,
    crumbs: gtk::Box,
    path: gtk::Entry,
    search: gtk::Entry,
    sidebar: gtk::Box,
    body: gtk::Stack,
    info: gtk::Label,
    detail: gtk::Box,
    dir: gtk::DirectoryList,
    model: gtk::SortListModel,
    selection: gtk::MultiSelection,
    filter: gtk::CustomFilter,
    sorter: gtk::CustomSorter,
    options: Rc<Options>,
    grid: Cell<bool>,
    cut: RefCell<Vec<String>>,
    nav: Vec<gtk::Button>,
    status: gtk::Label,
}
impl Browser {
    fn location(&self) -> Location {
        self.tabs.borrow()[self.index.get()].location.clone()
    }
    fn file(&self) -> gio::File {
        self.location().0
    }
    fn selected(&self) -> Vec<gio::File> {
        let mut result = vec![];
        let selected = self.selection.selection();
        let dir = self.file();
        for j in 0..selected.size() {
            if let Some(i) = self
                .model
                .item(selected.nth(j as u32))
                .and_downcast::<gio::FileInfo>()
            {
                result.push(dir.child(i.name()));
            }
        }
        result
    }
    fn start(app: &gtk::Application, where_: Location) -> B {
        let window = gtk::ApplicationWindow::builder()
            .application(app)
            .default_width(1112)
            .default_height(703)
            .title("文件资源管理器")
            .build();
        window.add_css_class("explorer");
        let dir = gtk::DirectoryList::new(
            Some(
                "standard::name,standard::display-name,standard::is-hidden,standard::icon,standard::content-type,standard::type,standard::size,time::modified",
            ),
            None::<&gio::File>,
        );
        dir.set_monitored(true);
        let options = Rc::new(Options::default());
        let o = options.clone();
        let filter = gtk::CustomFilter::new(move |a| {
            let Some(f) = a.downcast_ref::<gio::FileInfo>() else {
                return false;
            };
            (!f.is_hidden() || o.hidden.get())
                && (o.query.borrow().is_empty()
                    || f.display_name().to_lowercase().contains(&*o.query.borrow()))
        });
        let list = gtk::FilterListModel::new(Some(dir.clone()), Some(filter.clone()));
        let o = options.clone();
        let sorter = gtk::CustomSorter::new(move |a, b| {
            let a = a.downcast_ref::<gio::FileInfo>().unwrap();
            let b = b.downcast_ref::<gio::FileInfo>().unwrap();
            let is_folder = |i: &gio::FileInfo| i.file_type() == gio::FileType::Directory;
            let names = || {
                glib::FilenameCollationKey::from(a.display_name().as_str())
                    .cmp(&glib::FilenameCollationKey::from(b.display_name().as_str()))
            };
            let cmp = match o.order.get() {
                1 => a
                    .attribute_uint64("time::modified")
                    .cmp(&b.attribute_uint64("time::modified")),
                2 => a.size().cmp(&b.size()),
                3 => a.content_type().cmp(&b.content_type()),
                _ => names(),
            };
            let cmp = cmp.then_with(names);
            is_folder(b)
                .cmp(&is_folder(a))
                .then(if o.reverse.get() { cmp.reverse() } else { cmp })
                .into()
        });
        let model = gtk::SortListModel::new(Some(list), Some(sorter.clone()));
        let selection = gtk::MultiSelection::new(Some(model.clone()));
        let nav = [
            ("back", "后退"),
            ("forward", "前进"),
            ("up", "向上"),
            ("refresh", "刷新"),
        ]
        .iter()
        .map(|(n, s)| button(n, "", s, 16))
        .collect();
        let ui = Rc::new(Self {
            window,
            dir,
            options,
            filter,
            sorter,
            model,
            selection,
            nav,
            tabs: RefCell::new(vec![Tab::new(where_)]),
            index: Cell::new(0),
            tab_strip: bx(H, 3, "tabs"),
            address: gtk::Stack::new(),
            crumbs: bx(H, 0, "crumbs"),
            path: gtk::Entry::new(),
            search: gtk::Entry::new(),
            sidebar: bx(V, 1, "sidebar"),
            info: label("", "status-text"),
            body: gtk::Stack::new(),
            detail: bx(V, 10, "detail"),
            grid: Cell::new(false),
            cut: RefCell::new(vec![]),
            status: label("", "status-text"),
        });
        ui.build();
        ui.refresh();
        ui.window.present();
        ui
    }
    fn action(
        self: &B,
        parent: &gtk::Box,
        sym: &str,
        text: &str,
        tip: &str,
        action: &'static str,
    ) -> gtk::Button {
        let b = button(sym, text, tip, 16);
        let s = self.clone();
        b.connect_clicked(move |target| s.command(action, target));
        parent.append(&b);
        b
    }
    fn build(self: &B) {
        let top = bx(H, 0, "titlebar11");
        let handle = gtk::WindowHandle::new();
        let tabs = bx(H, 4, "strip");
        self.tab_strip.set_hexpand(false);
        self.tab_strip.set_halign(gtk::Align::Start);
        tabs.append(&self.tab_strip);
        self.action(&tabs, "tab-new", "", "新建标签页 (Ctrl+T)", "tab");
        handle.set_child(Some(&tabs));
        handle.set_hexpand(true);
        top.append(&handle);
        let controls = gtk::WindowControls::new(gtk::PackType::End);
        controls.set_valign(gtk::Align::Start);
        top.append(&controls);
        self.window.set_titlebar(Some(&top));
        let root = bx(V, 0, "body11");
        self.window.set_child(Some(&root));
        let loc = bx(H, 5, "navigation");
        for (i, b) in self.nav.iter().enumerate() {
            loc.append(b);
            let s = self.clone();
            b.connect_clicked(move |w| s.command(["back", "forward", "up", "refresh"][i], w));
        }
        self.address.add_named(&self.crumbs, Some("breadcrumbs"));
        self.address.add_named(&self.path, Some("edit"));
        self.address.set_hexpand(true);
        self.address.add_css_class("address");
        loc.append(&self.address);
        self.search.set_icon_from_icon_name(
            gtk::EntryIconPosition::Secondary,
            Some("system-search-symbolic"),
        );
        self.search.set_width_chars(23);
        self.search.set_max_width_chars(28);
        loc.append(&self.search);
        root.append(&loc);
        let s = self.clone();
        self.path.connect_activate(move |e| {
            let p = e.text().to_string();
            let f = if p == "~" {
                gio::File::for_path(glib::home_dir())
            } else if let Some(rest) = p.strip_prefix("~/") {
                gio::File::for_path(glib::home_dir().join(rest))
            } else if p.contains("://") || p.starts_with('/') {
                gio::File::for_commandline_arg(&p)
            } else {
                s.file().resolve_relative_path(&p)
            };
            s.open(&f);
        });
        let focus = gtk::EventControllerFocus::new();
        let s = self.clone();
        focus.connect_leave(move |_| s.address.set_visible_child_name("breadcrumbs"));
        self.path.add_controller(focus);
        let s = self.clone();
        self.search.connect_changed(move |e| {
            let q = e.text().to_lowercase();
            s.options.query.replace(q);
            s.filter.changed(gtk::FilterChange::Different);
            s.update_status();
        });
        let bar = bx(H, 5, "commandbar");
        root.append(&bar);
        for (sym, text, tip, cmd) in [
            ("new", "新建", "新建", "new"),
            ("", "", "", "sep"),
            ("cut", "", "剪切 (Ctrl+X)", "cut"),
            ("copy", "", "复制 (Ctrl+C)", "copy"),
            ("paste", "", "粘贴 (Ctrl+V)", "paste"),
            ("rename", "", "重命名 (F2)", "rename"),
            ("share", "", "复制文件位置", "share"),
            ("delete", "", "移到回收站 (Delete)", "delete"),
            ("", "", "", "sep"),
            ("sort", "排序", "排序", "sort"),
            ("view", "查看", "查看", "view"),
            ("", "", "", "sep"),
            ("more", "", "更多", "more"),
        ] {
            if cmd == "sep" {
                bar.append(&sep());
                continue;
            }
            let b = self.action(&bar, sym, text, tip, cmd);
            if !text.is_empty() {
                let r = row(sym, text, 16);
                r.append(&icon("chevron-down", 10));
                b.set_child(Some(&r));
            }
        }
        let fill = gtk::Box::new(H, 0);
        fill.set_hexpand(true);
        bar.append(&fill);
        self.action(&bar, "panel-details", "详细信息", "详细信息窗格", "detail");
        let main = bx(H, 0, "content");
        main.set_vexpand(true);
        root.append(&main);
        let side = scroll(&self.sidebar);
        side.set_hexpand(false);
        side.set_width_request(206);
        side.set_policy(gtk::PolicyType::Never, gtk::PolicyType::Automatic);
        main.append(&side);
        self.body.set_hexpand(true);
        self.body.set_vexpand(true);
        self.body.set_transition_duration(135);
        self.body
            .set_transition_type(gtk::StackTransitionType::Crossfade);
        self.build_views();
        main.append(&self.body);
        self.detail.set_size_request(222, -1);
        self.detail.set_visible(false);
        main.append(&self.detail);
        let status = bx(H, 5, "statusbar");
        self.info.set_hexpand(true);
        status.append(&self.info);
        status.append(&self.status);
        self.action(&status, "view-details", "", "详细信息", "list");
        self.action(&status, "view-large-icons", "", "大图标", "grid");
        root.append(&status);
        let s = self.clone();
        self.model
            .connect_items_changed(move |_, _, _, _| s.update_status());
        let s = self.clone();
        self.dir.connect_loading_notify(move |_| s.update_status());
        let s = self.clone();
        self.selection
            .connect_selection_changed(move |_, _, _| s.update_status());
        self.keys();
    }
    fn edit_path(&self) {
        let t = self.file().parse_name();
        self.address.set_visible_child_name("edit");
        self.path.set_text(&t);
        self.path.grab_focus();
        self.path.select_region(0, -1);
    }
    fn go(self: &B, loc: Location) {
        {
            let mut tabs = self.tabs.borrow_mut();
            let tab = &mut tabs[self.index.get()];
            if tab.location == loc {
                return;
            }
            tab.back.push(tab.location.clone());
            tab.forward.clear();
            tab.location = loc;
        }
        self.refresh();
    }
    fn history(self: &B, forward: bool) {
        {
            let mut tabs = self.tabs.borrow_mut();
            let tab = &mut tabs[self.index.get()];
            let next = if forward {
                tab.forward.pop()
            } else {
                tab.back.pop()
            };
            if let Some(loc) = next {
                if forward {
                    tab.back.push(tab.location.clone());
                } else {
                    tab.forward.push(tab.location.clone());
                }
                tab.location = loc;
            }
        }
        self.refresh();
    }
    fn new_tab(self: &B, loc: Location) {
        self.tabs.borrow_mut().push(Tab::new(loc));
        self.index.set(self.tabs.borrow().len() - 1);
        self.refresh();
    }
    fn close_tab(self: &B, i: usize) {
        if self.tabs.borrow().len() == 1 {
            self.window.close();
            return;
        }
        self.tabs.borrow_mut().remove(i);
        if i < self.index.get() {
            self.index.set(self.index.get() - 1);
        }
        self.index
            .set(self.index.get().min(self.tabs.borrow().len() - 1));
        self.refresh();
    }
    fn refresh(self: &B) {
        clear(&self.tab_strip);
        let loc = self.location();
        self.window
            .set_title(Some(&format!("{} - 文件资源管理器", loc.name())));
        for (i, tab) in self.tabs.borrow().iter().enumerate() {
            let t = bx(
                H,
                0,
                if self.index.get() == i {
                    "tab selected"
                } else {
                    "tab"
                },
            );
            let open = gtk::Button::new();
            open.add_css_class("flat");
            let c = row(tab.location.icon(), "", 17);
            let title = label(&tab.location.name(), "tab-title");
            title.set_ellipsize(gtk::pango::EllipsizeMode::End);
            title.set_max_width_chars(19);
            title.set_hexpand(true);
            c.append(&title);
            open.set_child(Some(&c));
            open.set_hexpand(true);
            let s = self.clone();
            open.connect_clicked(move |_| {
                s.index.set(i);
                s.refresh();
            });
            t.append(&open);
            let close = button("tab-close", "", "关闭标签页", 12);
            let s = self.clone();
            close.connect_clicked(move |_| s.close_tab(i));
            t.append(&close);
            t.set_hexpand(false);
            t.set_size_request((770 / self.tabs.borrow().len() as i32).clamp(65, 237), -1);
            self.tab_strip.append(&t);
        }
        self.nav[0].set_sensitive(!self.tabs.borrow()[self.index.get()].back.is_empty());
        self.nav[1].set_sensitive(!self.tabs.borrow()[self.index.get()].forward.is_empty());
        self.nav[2].set_sensitive(self.file().parent().is_some());
        self.search.set_text("");
        if gtk::prelude::GtkWindowExt::focus(&self.window).is_some_and(|w| w.is::<gtk::Text>()) {
            gtk::prelude::GtkWindowExt::set_focus(&self.window, None::<&gtk::Widget>);
        }
        self.search
            .set_placeholder_text(Some(&format!("在 {} 中搜索", loc.name())));
        self.address.set_visible_child_name("breadcrumbs");
        clear(&self.crumbs);
        let home = Location::home();
        let at_home = loc == home || loc.0.has_prefix(&home.0);
        let mut ancestors = vec![loc.clone()];
        while ancestors.len() < 4 {
            let dir = ancestors.last().unwrap();
            if dir == &home {
                break;
            }
            let Some(parent) = dir.0.parent() else {
                break;
            };
            ancestors.push(Location(parent));
        }
        ancestors.reverse();
        self.crumbs
            .append(&icon(if at_home { "home" } else { loc.icon() }, 17));
        for dest in ancestors {
            self.crumbs.append(&icon("chevron-right", 10));
            let b = button("", &dest.name(), &dest.name(), 16);
            if let Some(l) = b
                .child()
                .and_then(|c| c.first_child())
                .and_downcast::<gtk::Label>()
            {
                l.set_max_width_chars(17);
                l.set_ellipsize(gtk::pango::EllipsizeMode::Middle);
            }
            let s = self.clone();
            b.connect_clicked(move |_| s.go(dest.clone()));
            self.crumbs.append(&b);
        }
        let edit = button("", "", "编辑地址 (Ctrl+L)", 16);
        edit.set_hexpand(true);
        let s = self.clone();
        edit.connect_clicked(move |_| s.edit_path());
        self.crumbs.append(&edit);
        self.selection.unselect_all();
        self.dir.set_file(Some(&loc.0));
        self.places();
        self.set_view(self.grid.get());
        self.update_status();
    }
    fn set_view(&self, grid: bool) {
        self.grid.set(grid);
        let mode = if grid { "grid" } else { "list" };
        self.body.set_visible_child_name(mode);
    }
}
fn main() -> glib::ExitCode {
    let app = gtk::Application::builder()
        .application_id(ID)
        .flags(gio::ApplicationFlags::HANDLES_OPEN | gio::ApplicationFlags::NON_UNIQUE)
        .build();
    app.connect_startup(|_| {
        let provider = gtk::CssProvider::new();
        provider.load_from_string(include_str!("style.css"));
        if let Some(d) = gdk::Display::default() {
            gtk::style_context_add_provider_for_display(
                &d,
                &provider,
                gtk::STYLE_PROVIDER_PRIORITY_USER + 1,
            );
        }
    });
    app.connect_activate(|a| {
        Browser::start(a, Location::home());
    });
    app.connect_open(|a, files, _| {
        if let Some(f) = files.first() {
            let b = Browser::start(a, Location(f.clone()));
            for f in &files[1..] {
                b.new_tab(Location(f.clone()));
            }
        }
    });
    app.run()
}
