// SPDX-License-Identifier: GPL-2.0-or-later
mod display;
mod hardware;
#[path = "../../shared/indicator.rs"]
mod indicator;
mod model;
mod performance;
mod plot;
mod stats;
use display::{Cells, WIDTHS, numeric};
use gtk4::{self as gtk, Align, Box, Button, Label, Orientation as O, gdk, gio, glib, prelude::*};
use model::{HEAD, Model, PAGES, Row};
use stats::Report;
use std::{
    cell::{Cell, RefCell},
    collections::HashMap,
    rc::{Rc, Weak},
    time::{Duration, Instant},
};
const ID: &str = "local.winbar.TaskManager";
fn box_for(o: O, gap: i32, class: &str) -> Box {
    let b = Box::new(o, gap);
    if !class.is_empty() {
        b.add_css_class(class)
    }
    b
}
fn h(gap: i32, class: &str) -> Box {
    box_for(O::Horizontal, gap, class)
}
fn v(gap: i32, class: &str) -> Box {
    box_for(O::Vertical, gap, class)
}
fn label(text: &str, class: &str) -> Label {
    let l = Label::new(Some(text));
    l.set_xalign(0.);
    if !class.is_empty() {
        l.add_css_class(class)
    }
    l
}
fn flag(w: &impl IsA<gtk::Widget>, class: &str, yes: bool) {
    if yes {
        w.add_css_class(class)
    } else {
        w.remove_css_class(class)
    }
}
fn set(l: &Label, text: &str) {
    if l.text() != text {
        l.set_text(text)
    }
}
fn named(w: &impl IsA<gtk::Widget>, title: &str) {
    w.as_ref()
        .update_property(&[gtk::accessible::Property::Label(title)]);
}
fn tool(title: &str, symbol: &str) -> Button {
    let b = Button::new();
    b.add_css_class("tool");
    let group = h(7, "");
    let glyph = gtk::Image::from_icon_name(symbol);
    glyph.set_pixel_size(16);
    group.append(&glyph);
    group.append(&label(title, ""));
    named(&b, title);
    b.set_child(Some(&group));
    b
}
fn message(win: &gtk::ApplicationWindow, title: &str, detail: &str) {
    gtk::AlertDialog::builder()
        .message(title)
        .detail(detail)
        .modal(true)
        .build()
        .show(Some(win));
}
fn launch(win: &gtk::ApplicationWindow, id: &str) {
    let result = gio::DesktopAppInfo::new(&format!("{id}.desktop")).is_some_and(|app| {
        app.launch(
            &[],
            Some(&gtk::prelude::WidgetExt::display(win).app_launch_context()),
        )
        .is_ok()
    });
    if !result {
        message(win, "无法打开应用", "请检查桌面启动项是否可用。")
    }
}
fn reduced() -> bool {
    !gio::Settings::new("org.gnome.desktop.interface").boolean("enable-animations")
        || !gtk::Settings::default().is_some_and(|s| s.is_gtk_enable_animations())
        || gio::Settings::new("org.gnome.desktop.a11y.interface").string("reduced-motion")
            == "reduce"
        || gio::Settings::new("org.gnome.desktop.a11y.interface").boolean("high-contrast")
}
struct Ui {
    weak: Weak<Ui>,
    win: glib::WeakRef<gtk::ApplicationWindow>,
    heading: Label,
    navigation: gtk::Overlay,
    toolbar: Box,
    search: gtk::Entry,
    end: Button,
    details: Button,
    run: Button,
    view: gtk::MenuButton,
    columns: Vec<(Button, Label, Label)>,
    header: Box,
    table: gtk::ListView,
    model: gtk::StringList,
    selection: gtk::SingleSelection,
    rows: RefCell<Vec<Row>>,
    bound: RefCell<HashMap<usize, (glib::WeakRef<gtk::ListItem>, Cells)>>,
    nav: Vec<Button>,
    marker: gtk::DrawingArea,
    span: Cell<indicator::Span>,
    start: Cell<Option<(i64, indicator::Span)>>,
    top: Cell<f64>,
    stack: gtk::Stack,
    body: Box,
    blank: Label,
    note: Label,
    perf: performance::Performance,
    page: Cell<usize>,
    sort: Cell<usize>,
    reverse: Cell<bool>,
    busy: Cell<bool>,
    data: RefCell<Model>,
    report: RefCell<Report>,
    when: Cell<Instant>,
    refresh: Cell<bool>,
    period: Cell<u32>,
    choice: gtk::DropDown,
    status: Label,
}
impl Ui {
    fn get(&self, position: u32) -> Option<Row> {
        self.rows
            .borrow()
            .get(position as usize)
            .filter(|r| !r.group)
            .cloned()
    }
    fn selected(&self) -> Option<Row> {
        self.get(self.selection.selected())
    }
    fn sensitivity(&self) {
        let picked = self.selected();
        self.end
            .set_sensitive(picked.as_ref().is_some_and(|r| r.safe));
        self.details.set_sensitive(picked.is_some());
    }
    fn popup(&self, n: u32, x: f32, y: f32) {
        let Some(row) = self.get(n) else { return };
        let Some(key) = row.task else { return };
        self.selection.set_selected(n);
        let popup = gtk::Popover::new();
        popup.set_parent(&self.body);
        popup.set_has_arrow(false);
        popup.set_halign(Align::Start);
        popup.set_pointing_to(Some(&gdk::Rectangle::new(x as i32, y as i32, 1, 1)));
        let group = v(0, "context");
        popup.set_child(Some(&group));
        let action = |name: &str, icon: &str, call: fn(&Ui)| {
            let b = tool(name, icon);
            let menu = popup.downgrade();
            let target = row.id.clone();
            callback(&self.weak, &b, move |u| {
                if let Some(p) = menu.upgrade() {
                    p.popdown()
                }
                if u.selected()
                    .is_some_and(|r| r.id == target && r.task == Some(key))
                {
                    call(u)
                }
            });
            group.append(&b);
            b
        };
        if row.expand {
            let open = self.data.borrow().open.contains(&key);
            action(
                if open { "折叠" } else { "展开" },
                if open {
                    "pan-down-symbolic"
                } else {
                    "go-next-symbolic"
                },
                |u| u.expand(u.selection.selected()),
            );
        }
        let end = action("结束任务", "action-unavailable-symbolic", Ui::stop);
        end.set_sensitive(row.safe);
        group.append(&gtk::Separator::new(O::Horizontal));
        if self.page.get() == 0 {
            action("转到详细信息", "view-list-symbolic", Ui::show_details);
        }
        action("复制 PID", "edit-copy-symbolic", |u| {
            if let Some(k) = u.selected().and_then(|r| r.task) {
                u.table.clipboard().set_text(&k.0.to_string());
            }
        });
        popup.connect_closed(|p| p.unparent());
        popup.popup();
    }
    fn stop(&self) {
        let Some(r) = self.selected().filter(|r| r.safe) else {
            return;
        };
        let Some(key) = r.task else { return };
        let Some(w) = self.win.upgrade() else { return };
        let info = format!(
            "将向进程 {} 发送退出请求。未保存的更改可能会丢失。其他进程不会收到请求。",
            key.0
        );
        let d = gtk::AlertDialog::builder()
            .message(format!("要结束“{}”吗？", r.name))
            .detail(info)
            .modal(true)
            .cancel_button(0)
            .default_button(0)
            .build();
        d.set_buttons(&["取消", "结束任务"]);
        let parent = w.downgrade();
        d.choose(Some(&w), gio::Cancellable::NONE, move |reply| {
            if let (Ok(1), Some(win)) = (reply, parent.upgrade())
                && let Err(e) = stats::terminate(key)
            {
                message(&win, "未能结束任务", &e)
            }
        });
    }
    fn expand(&self, n: u32) {
        let Some(r) = self.get(n).filter(|r| r.expand) else {
            return;
        };
        if let Some(k) = r.task {
            {
                let mut m = self.data.borrow_mut();
                if !m.open.remove(&k) {
                    m.open.insert(k);
                }
            }
            self.selection.set_selected(n);
            self.draw(false);
        }
    }
    fn show_details(&self) {
        let Some(row) = self.selected() else { return };
        let Some(pid) = row.task else { return };
        self.go(5);
        let position = self
            .rows
            .borrow()
            .iter()
            .position(|item| item.task == Some(pid));
        if let Some(p) = position {
            self.selection.set_selected(p as u32);
            self.table
                .scroll_to(p as u32, gtk::ListScrollFlags::FOCUS, None);
        }
    }
    fn render(&self, it: &gtk::ListItem) {
        let Some(r) = self.row_at(it.position()) else {
            return;
        };
        let expanded = r.task.is_some_and(|k| self.data.borrow().open.contains(&k));
        if let Some((_, cell)) = self.bound.borrow().get(&(it.as_ptr() as usize)) {
            cell.render(it, &r, self.page.get(), expanded)
        }
    }
    fn row_at(&self, n: u32) -> Option<Row> {
        self.rows.borrow().get(n as usize).cloned()
    }
    fn draw(&self, reset: bool) {
        let page = self.page.get();
        if page == 1 {
            self.perf.update(self);
            return;
        }
        if page == 7 {
            return;
        }
        let last = if reset {
            None
        } else {
            self.selected().map(|r| r.id)
        };
        let rep = self.report.borrow();
        let q = self.search.text();
        let next =
            self.data
                .borrow_mut()
                .list(&rep, page, &q, self.sort.get(), self.reverse.get(), reset);
        let empty = !next.iter().any(|x| !x.group);
        self.blank.set_visible(empty);
        if empty {
            set(
                &self.blank,
                if !q.is_empty() {
                    "未找到匹配的结果。"
                } else if page == 6 {
                    "尚未取得系统服务列表。"
                } else {
                    "正在获取数据…"
                },
            );
        }
        let totals = [
            String::new(),
            String::new(),
            format!("{:.0}%", rep.used),
            format!("{:.0}%", rep.active),
            format!("{:.0}%", rep.busy),
            format!("{:.1} Mbps", rep.rx + rep.tx),
        ];
        for (i, (b, upper, low)) in self.columns.iter().enumerate() {
            let name = HEAD[page][i];
            b.set_visible(!name.is_empty());
            if name.is_empty() {
                continue;
            }
            let number = numeric(page, i);
            let align = if number { 1. } else { 0. };
            upper.set_xalign(if page == 0 && i < 2 { 0.5 } else { align });
            low.set_xalign(align);
            let sorted = i == self.sort.get();
            upper.set_visible(page == 0 || sorted);
            let indicator = if self.reverse.get() { "﹀" } else { "︿" };
            let total = if page == 0 && i >= 2 {
                totals[i].as_str()
            } else if sorted {
                indicator
            } else {
                ""
            };
            set(upper, total);
            if i == 5 && page == 0 {
                upper.add_css_class("net-total");
                b.set_tooltip_text(Some(
                    "物理网卡的总收发速率。当前系统不提供每个进程的可靠网速。",
                ));
            } else {
                upper.remove_css_class("net-total");
                b.set_tooltip_text(None);
            }
            flag(upper, "arrow", i < 2 || page != 0);
            flag(b, "sorted", sorted);
            if sorted && i >= 2 && page == 0 {
                set(
                    low,
                    &format!("{} {name}", if self.reverse.get() { "↓" } else { "↑" }),
                );
            } else {
                set(low, name)
            }
            b.set_width_request(WIDTHS[page][i]);
            b.set_hexpand(page == 6 && i == 2 || page == 3 && i == 3);
        }
        self.header
            .set_height_request(if page == 0 { 52 } else { 42 });
        let (from, remove, add) = {
            let old = self.rows.borrow();
            let prefix = old
                .iter()
                .zip(&next)
                .take_while(|(a, b)| a.id == b.id)
                .count();
            let end = old[prefix..]
                .iter()
                .rev()
                .zip(next[prefix..].iter().rev())
                .take_while(|(a, b)| a.id == b.id)
                .count();
            (
                prefix,
                old.len() - prefix - end,
                next[prefix..next.len() - end]
                    .iter()
                    .map(|r| r.id.clone())
                    .collect::<Vec<_>>(),
            )
        };
        let selected = last
            .and_then(|id| next.iter().position(|r| r.id == id))
            .map(|p| p as u32)
            .unwrap_or(gtk::INVALID_LIST_POSITION);
        self.busy.set(true);
        self.rows.replace(next);
        if remove != 0 || !add.is_empty() {
            self.model.splice(
                from as u32,
                remove as u32,
                &add.iter().map(String::as_str).collect::<Vec<_>>(),
            );
        }
        if selected != self.selection.selected() {
            self.selection.set_selected(selected);
        }
        let bound: Vec<_> = self
            .bound
            .borrow()
            .values()
            .filter_map(|(w, _)| w.upgrade())
            .collect();
        for item in bound {
            self.render(&item)
        }
        self.busy.set(false);
        self.sensitivity();
    }
    fn animate(&self) {
        if reduced() {
            return;
        }
        self.body.remove_css_class("arrive");
        self.body.add_tick_callback(|w, _| {
            w.add_css_class("arrive");
            glib::ControlFlow::Break
        });
    }
    fn go(&self, page: usize) {
        if page != 1 {
            self.perf.restore(self);
        }
        let first = self.page.get() > 7;
        if page >= 8 || self.page.replace(page) == page {
            return;
        }
        set(&self.heading, PAGES[page]);
        for (n, b) in self.nav.iter().enumerate() {
            flag(b, "chosen", n == page)
        }
        let center = self.nav[page]
            .compute_point(&self.marker, &gtk::graphene::Point::new(0., 18.))
            .map_or(20. + 40. * page as f64, |p| p.y() as f64);
        let previous = self.span.get();
        self.top.set(center);
        if first || reduced() {
            self.start.set(None);
            self.span.set(indicator::Span {
                top: center - 8.,
                bottom: center + 8.,
            });
            self.marker.queue_draw()
        } else {
            let running = self
                .start
                .replace(Some((glib::monotonic_time(), previous)))
                .is_some();
            if !running {
                let weak = self.weak.clone();
                self.marker.add_tick_callback(move |area, time| {
                    let Some(ui) = weak.upgrade() else {
                        return glib::ControlFlow::Break;
                    };
                    let Some((begin, from)) = ui.start.get() else {
                        return glib::ControlFlow::Break;
                    };
                    let dt = time.frame_time() - begin;
                    ui.span
                        .set(indicator::win_nav_sample(from, ui.top.get(), dt));
                    area.queue_draw();
                    if dt >= 600000 {
                        ui.start.set(None);
                        glib::ControlFlow::Break
                    } else {
                        glib::ControlFlow::Continue
                    }
                });
            }
        }
        self.sort.set(0);
        self.reverse.set(false);
        self.search.set_sensitive(!matches!(page, 1 | 7));
        self.end.set_visible(matches!(page, 0 | 5));
        self.details.set_visible(page == 0);
        self.run.set_visible(page != 7);
        self.view.set_visible(page != 7);
        self.note.set_visible(matches!(page, 2 | 3));
        set(
            &self.note,
            if page == 2 {
                "仅统计本次打开任务管理器以来的应用用量，关闭后清空。"
            } else {
                "来自 XDG 自动启动目录。按 F5 可重新读取启动项。"
            },
        );
        self.stack.set_visible_child_name(match page {
            1 => "graph",
            7 => "prefs",
            _ => "list",
        });
        self.refresh.set(true);
        self.draw(true);
        self.scroll_top();
        if !first {
            self.animate()
        }
    }
    fn scroll_top(&self) {
        if let Some(sc) = self
            .table
            .ancestor(gtk::ScrolledWindow::static_type())
            .and_downcast::<gtk::ScrolledWindow>()
        {
            sc.vadjustment().set_value(0.)
        }
    }
    fn shortcuts(&self, key: gdk::Key, mods: gdk::ModifierType) -> bool {
        if self.page.get() == 1 && self.perf.key(self, key, mods) {
            return true;
        }
        let alt = mods.contains(gdk::ModifierType::ALT_MASK);
        let ctrl = mods.contains(gdk::ModifierType::CONTROL_MASK);
        let list_focus = self
            .win
            .upgrade()
            .and_then(|w| gtk::prelude::GtkWindowExt::focus(&w))
            .is_some_and(|f| f == self.table || f.is_ancestor(&self.table));
        if list_focus
            && ((key == gdk::Key::F10 && mods.contains(gdk::ModifierType::SHIFT_MASK))
                || key == gdk::Key::Menu)
        {
            let n = self.selection.selected();
            let point = self.bound.borrow().values().find_map(|(it, _)| {
                it.upgrade()
                    .filter(|v| v.position() == n)?
                    .child()?
                    .compute_point(&self.body, &gtk::graphene::Point::new(95., 18.))
            });
            if let Some(pos) = point {
                self.popup(n, pos.x(), pos.y())
            }
        } else if (alt || ctrl) && key == gdk::Key::f && self.search.is_sensitive() {
            self.search.grab_focus();
            self.search.select_region(0, -1);
        } else if key == gdk::Key::Escape && !self.search.text().is_empty() {
            self.search.set_text("");
            self.table.grab_focus();
        } else if key == gdk::Key::F5 {
            self.refresh.set(true);
            self.draw(self.page.get() == 3)
        } else if key == gdk::Key::Delete && list_focus {
            self.stop()
        } else if ctrl && (key == gdk::Key::Page_Down || key == gdk::Key::Page_Up) {
            self.go((self.page.get() + if key == gdk::Key::Page_Down { 1 } else { 7 }) % 8);
        } else if alt && key == gdk::Key::n {
            self.run.emit_clicked()
        } else {
            return false;
        }
        true
    }
}
fn callback(u: &Weak<Ui>, b: &Button, action: impl Fn(&Ui) + 'static) {
    let weak = u.clone();
    b.connect_clicked(move |_| {
        if let Some(ui) = weak.upgrade() {
            action(&ui)
        }
    });
}
type TaskTable = (
    gtk::ListView,
    gtk::StringList,
    gtk::SingleSelection,
    Box,
    Vec<(Button, Label, Label)>,
    Label,
    Label,
);
fn table(weak: Weak<Ui>, stack: &gtk::Stack) -> TaskTable {
    let section = v(0, "listing");
    let note = label("", "annotation");
    section.append(&note);
    let header = h(0, "header");
    let mut columns = Vec::new();
    for i in 0..6 {
        let b = Button::new();
        b.add_css_class("col");
        let pair = v(2, "column-text");
        let a = label("", "total");
        a.set_ellipsize(gtk::pango::EllipsizeMode::End);
        let name = label("", "field");
        name.set_ellipsize(gtk::pango::EllipsizeMode::End);
        pair.append(&a);
        pair.append(&name);
        pair.set_valign(Align::End);
        b.set_child(Some(&pair));
        header.append(&b);
        callback(&weak, &b, move |u| {
            let was = u.sort.replace(i);
            u.reverse.set(if was == i {
                !u.reverse.get()
            } else {
                numeric(u.page.get(), i)
            });
            u.draw(false);
            u.scroll_top();
        });
        columns.push((b, a, name));
    }
    let source = gtk::StringList::new(&[]);
    let sel = gtk::SingleSelection::new(Some(source.clone()));
    sel.set_autoselect(false);
    sel.set_can_unselect(true);
    let f = gtk::SignalListItemFactory::new();
    let w = weak.clone();
    f.connect_setup(move |_, obj| {
        let it = obj.downcast_ref::<gtk::ListItem>().unwrap();
        if let Some(u) = w.upgrade() {
            let c = Cells::new(it, w.clone());
            u.bound
                .borrow_mut()
                .insert(it.as_ptr() as usize, (it.downgrade(), c));
        }
    });
    let w = weak.clone();
    f.connect_bind(move |_, o| {
        if let Some(u) = w.upgrade() {
            u.render(o.downcast_ref().unwrap());
        }
    });
    let w = weak.clone();
    f.connect_teardown(move |_, it| {
        if let Some(u) = w.upgrade() {
            u.bound.borrow_mut().remove(&(it.as_ptr() as usize));
        }
    });
    let w = weak.clone();
    sel.connect_selected_notify(move |_| {
        if let Some(u) = w.upgrade()
            && !u.busy.get()
        {
            u.sensitivity()
        }
    });
    let list = gtk::ListView::new(Some(sel.clone()), Some(f));
    list.add_css_class("tasks");
    let w = weak.clone();
    list.connect_activate(move |_, n| {
        if let Some(u) = w.upgrade() {
            u.expand(n)
        }
    });
    let blank = label("", "empty");
    blank.set_halign(Align::Center);
    let sc = gtk::ScrolledWindow::builder()
        .child(&list)
        .hscrollbar_policy(gtk::PolicyType::Never)
        .vexpand(true)
        .build();
    let content = v(0, "");
    content.append(&header);
    content.append(&blank);
    content.append(&sc);
    let plane = gtk::ScrolledWindow::builder()
        .vscrollbar_policy(gtk::PolicyType::Never)
        .child(&content)
        .vexpand(true)
        .build();
    section.append(&plane);
    stack.add_named(&section, Some("list"));
    (list, source, sel, header, columns, blank, note)
}
fn menu(ui: &Weak<Ui>, bar: &Box, stack: &gtk::Stack) -> (gtk::MenuButton, gtk::DropDown, Label) {
    let b = gtk::MenuButton::new();
    b.set_label("查看");
    b.add_css_class("view");
    let popup = gtk::Popover::new();
    popup.set_has_arrow(false);
    popup.set_halign(Align::End);
    let items = v(3, "popup");
    popup.set_child(Some(&items));
    b.set_popover(Some(&popup));
    bar.append(&b);
    let action = |name: &str, cmd: fn(&Ui)| {
        let button = Button::with_label(name);
        button.add_css_class("flat");
        let p = popup.downgrade();
        callback(ui, &button, move |u| {
            if let Some(v) = p.upgrade() {
                v.popdown()
            }
            cmd(u)
        });
        items.append(&button);
    };
    action("立即刷新       F5", |u| {
        u.refresh.set(true);
        u.draw(u.page.get() == 3)
    });
    action("暂停或继续更新", |u| {
        u.choice
            .set_selected(if u.period.get() == 0 { 1 } else { 3 })
    });
    action("设置更新速度", |u| u.go(7));
    items.append(&gtk::Separator::new(O::Horizontal));
    action("打开资源监视器", |u| {
        if let Some(w) = u.win.upgrade() {
            launch(&w, "org.gnome.Resources")
        }
    });
    let prefs = v(12, "prefs");
    prefs.append(&label("常规", "subheading"));
    let line = h(12, "pref-line");
    let meta = v(4, "");
    let title = label("实时更新速度", "metric-name");
    meta.append(&title);
    meta.append(&label("更改采样频率，按 F5 可手动刷新。", "minor"));
    meta.set_hexpand(true);
    line.append(&meta);
    let choice =
        gtk::DropDown::from_strings(&["高（0.5 秒）", "正常（1 秒）", "低（4 秒）", "已暂停"]);
    choice.set_selected(1);
    choice.set_valign(Align::Center);
    line.append(&choice);
    prefs.append(&line);
    let status = label("已暂停", "status");
    bar.prepend(&status);
    status.set_visible(false);
    let w = ui.clone();
    choice.connect_selected_notify(move |c| {
        if let Some(u) = w.upgrade() {
            let value = [500, 1000, 4000, 0][c.selected() as usize];
            u.period.set(value);
            u.status.set_visible(value == 0);
            u.refresh.set(value > 0);
        }
    });
    prefs.append(&label("关于此任务管理器", "subheading"));
    let desc = label(
        "进程的内存为驻留集，共享内存可能重复计算。磁盘显示实际读写，网络显示物理网卡的总速率。\n\n本机使用 Linux 进程和系统服务。不可读取的用量显示为横线。结束任务会先请求确认，受保护的会话进程不可结束。\n\nAlt + F 查找    Alt + N 运行新任务    Ctrl + Page Up / Page Down 切换页面",
        "pref-line",
    );
    desc.set_wrap(true);
    prefs.append(&desc);
    let sc = gtk::ScrolledWindow::builder()
        .child(&prefs)
        .hscrollbar_policy(gtk::PolicyType::Never)
        .build();
    stack.add_named(&sc, Some("prefs"));
    (b, choice, status)
}
fn layout(weak: &Weak<Ui>, win: &gtk::ApplicationWindow, dark: bool) -> Ui {
    let cap = gtk::WindowHandle::new();
    let center = gtk::CenterBox::new();
    center.add_css_class("cap");
    cap.set_child(Some(&center));
    win.set_titlebar(Some(&cap));
    let left = h(0, "brand");
    let burger = Button::new();
    burger.add_css_class("hamburger");
    burger.set_child(Some(&display::vector("M2 5H18M2 10H18M2 15H18", 17, dark)));
    named(&burger, "展开导航");
    left.append(&burger);
    let logo = gtk::Image::from_icon_name(ID);
    logo.set_pixel_size(16);
    left.append(&logo);
    left.append(&label("任务管理器", "brand-name"));
    center.set_start_widget(Some(&left));
    let ctrl = gtk::WindowControls::new(gtk::PackType::End);
    ctrl.set_valign(Align::Start);
    center.set_end_widget(Some(&ctrl));
    let search = gtk::Entry::new();
    search.add_css_class("query");
    search.set_placeholder_text(Some("键入名称或 PID 以搜索"));
    search.set_width_request(362);
    search.set_valign(Align::Center);
    search.set_icon_from_icon_name(
        gtk::EntryIconPosition::Secondary,
        Some("system-search-symbolic"),
    );
    let w = weak.clone();
    search.connect_changed(move |s| {
        let empty = s.text().is_empty();
        s.set_icon_from_icon_name(
            gtk::EntryIconPosition::Secondary,
            Some(if empty {
                "system-search-symbolic"
            } else {
                "edit-clear-symbolic"
            }),
        );
        if let Some(u) = w.upgrade()
            && u.page.get() < 8
        {
            u.draw(true);
            u.scroll_top()
        }
    });
    search.connect_icon_press(|s, _| {
        if !s.text().is_empty() {
            s.set_text("")
        } else {
            s.grab_focus();
        }
    });
    let w = weak.clone();
    search.connect_activate(move |_| {
        if let Some(u) = w.upgrade() {
            let idx = u.rows.borrow().iter().position(|r| !r.group);
            if let Some(i) = idx {
                u.selection.set_selected(i as u32);
                u.table.grab_focus();
            }
        }
    });
    center.set_center_widget(Some(&search));
    let root = h(0, "main-area");
    win.set_child(Some(&root));
    let overlay = gtk::Overlay::new();
    let side = v(4, "navigation");
    overlay.set_child(Some(&side));
    root.append(&overlay);
    let marker = gtk::DrawingArea::new();
    marker.set_can_target(false);
    overlay.add_overlay(&marker);
    let w = weak.clone();
    marker.set_draw_func(move |_, cr, _, _| {
        if let Some(ui) = w.upgrade() {
            let page = ui.page.get();
            if page >= ui.nav.len() {
                return;
            }
            if ui.start.get().is_none() {
                let target = &ui.nav[page];
                if let Some(pt) = target.compute_point(
                    &ui.marker,
                    &gtk::graphene::Point::new(0., target.height() as f32 * 0.5),
                ) {
                    ui.span.set(indicator::Span {
                        top: pt.y() as f64 - 8.,
                        bottom: pt.y() as f64 + 8.,
                    });
                }
            }
            let s = ui.span.get();
            if dark {
                cr.set_source_rgb(0.38, 0.80, 1.)
            } else {
                cr.set_source_rgb(0., 0.404, 0.753)
            }
            cr.set_line_width(3.);
            cr.set_line_cap(gtk::cairo::LineCap::Round);
            cr.move_to(6.5, s.top + 1.5);
            cr.line_to(6.5, s.bottom - 1.5);
            let _ = cr.stroke();
        }
    });
    let mut nav = Vec::new();
    let mut expanders = Vec::new();
    for (i, name) in PAGES.iter().enumerate() {
        if i == 7 {
            let space = v(0, "");
            space.set_vexpand(true);
            side.append(&space)
        }
        let b = Button::new();
        b.add_css_class("nav");
        let cells = h(0, "");
        let icon = display::icon(i, dark);
        icon.add_css_class("navicon");
        cells.append(&icon);
        let r = gtk::Revealer::new();
        r.set_transition_type(gtk::RevealerTransitionType::SlideRight);
        let l = label(name, "navtext");
        r.set_child(Some(&l));
        cells.append(&r);
        expanders.push(r);
        b.set_child(Some(&cells));
        b.set_tooltip_text(Some(name));
        named(&b, name);
        callback(weak, &b, move |u| u.go(i));
        side.append(&b);
        nav.push(b);
    }
    burger.connect_clicked(move |_| {
        let open = !expanders[0].reveals_child();
        let duration = if reduced() { 0 } else { 225 };
        for r in &expanders {
            r.set_transition_duration(duration);
            r.set_reveal_child(open);
        }
    });
    let shell = v(0, "content");
    shell.set_hexpand(true);
    shell.set_vexpand(true);
    root.append(&shell);
    let bar = h(4, "toolbar");
    shell.append(&bar);
    let heading = label("进程", "heading");
    heading.set_hexpand(true);
    bar.append(&heading);
    let run = tool("运行新任务", "window-new-symbolic");
    run.set_sensitive(
        !gio::Settings::new("org.gnome.desktop.lockdown").boolean("disable-command-line"),
    );
    callback(weak, &run, |u| {
        if let Some(w) = u.win.upgrade() {
            launch(&w, "local.winbar.Run")
        }
    });
    bar.append(&run);
    let sep = gtk::Separator::new(O::Vertical);
    bar.append(&sep);
    run.bind_property("visible", &sep, "visible")
        .sync_create()
        .build();
    let end = tool("结束任务", "action-unavailable-symbolic");
    callback(weak, &end, Ui::stop);
    bar.append(&end);
    let details = tool("转到详细信息", "view-list-symbolic");
    callback(weak, &details, Ui::show_details);
    bar.append(&details);
    let body = v(0, "body");
    body.set_vexpand(true);
    shell.append(&body);
    let stack = gtk::Stack::new();
    stack.set_hhomogeneous(false);
    stack.set_vhomogeneous(false);
    stack.set_vexpand(true);
    body.append(&stack);
    let (view, choice, status) = menu(weak, &bar, &stack);
    let (table, model, selection, header, columns, blank, note) = table(weak.clone(), &stack);
    let perf = performance::Performance::new(weak.clone(), dark);
    stack.add_named(&perf.panel, Some("graph"));
    let keyboard = gtk::EventControllerKey::new();
    keyboard.set_propagation_phase(gtk::PropagationPhase::Capture);
    let w = weak.clone();
    keyboard.connect_key_pressed(move |_, key, _, modifiers| {
        if w.upgrade().is_some_and(|u| u.shortcuts(key, modifiers)) {
            glib::Propagation::Stop
        } else {
            glib::Propagation::Proceed
        }
    });
    win.add_controller(keyboard);
    Ui {
        weak: weak.clone(),
        win: win.downgrade(),
        page: Cell::new(8),
        sort: Cell::new(0),
        reverse: Cell::new(false),
        busy: Cell::new(false),
        period: Cell::new(1000),
        refresh: Cell::new(true),
        choice,
        status,
        heading,
        navigation: overlay,
        toolbar: bar,
        search,
        end,
        details,
        run,
        view,
        columns,
        header,
        table,
        model,
        selection,
        rows: Default::default(),
        bound: Default::default(),
        nav,
        marker,
        span: Cell::new(indicator::Span {
            top: 12.,
            bottom: 28.,
        }),
        start: Cell::new(None),
        top: Cell::new(20.),
        stack,
        body,
        blank,
        note,
        perf,
        data: RefCell::new(Model::new()),
        report: Default::default(),
        when: Cell::new(Instant::now()),
    }
}
fn monitor(ui: Weak<Ui>) {
    use std::sync::mpsc;
    let (tx, rx) = mpsc::sync_channel::<bool>(1);
    let (report, recv) = mpsc::sync_channel(1);
    std::thread::spawn(move || {
        let mut sensor = stats::Monitor::default();
        while let Ok(with_services) = rx.recv() {
            let sample = sensor.sample(with_services);
            if report.send(sample).is_err() {
                break;
            }
        }
    });
    let mut busy = false;
    glib::timeout_add_local(Duration::from_millis(60), move || {
        let Some(u) = ui.upgrade() else {
            return glib::ControlFlow::Break;
        };
        if let Ok(sample) = recv.try_recv() {
            busy = false;
            let dt = u.when.replace(Instant::now()).elapsed().as_secs_f64();
            u.data.borrow_mut().note(&sample, dt);
            u.report.replace(sample);
            u.draw(false);
            if u.page.get() == 1 {
                u.perf.advance();
            }
        }
        let rate = u.period.get();
        if !busy
            && (u.refresh.replace(false)
                || (rate > 0 && u.when.get().elapsed().as_millis() >= rate as u128))
        {
            busy = tx.try_send(u.page.get() == 6).is_ok();
        }
        glib::ControlFlow::Continue
    });
}
fn main() -> glib::ExitCode {
    let app = gtk::Application::builder().application_id(ID).build();
    app.connect_startup(|_| {
        let css = gtk::CssProvider::new();
        css.load_from_string(include_str!("style.css"));
        gtk::style_context_add_provider_for_display(
            &gdk::Display::default().unwrap(),
            &css,
            gtk::STYLE_PROVIDER_PRIORITY_USER + 3,
        );
    });
    app.connect_activate(|a| {
        if let Some(w) = a.active_window() {
            w.present();
            return;
        }
        let win = gtk::ApplicationWindow::builder()
            .application(a)
            .title("任务管理器")
            .default_width(960)
            .default_height(650)
            .build();
        win.set_icon_name(Some(ID));
        win.add_css_class("manager");
        let dark = gio::Settings::new("org.gnome.desktop.interface").string("color-scheme")
            == "prefer-dark";
        flag(&win, "dark", dark);
        let ui = Rc::new_cyclic(|u| layout(u, &win, dark));
        let sync = gio::SimpleAction::new("window-pids", Some(&Vec::<u32>::static_variant_type()));
        let weak = Rc::downgrade(&ui);
        sync.connect_activate(move |_, v| {
            if let Some(u) = weak.upgrade()
                && let Some(ids) = v.and_then(|p| p.get::<Vec<u32>>())
                && ids.len() < 8192
            {
                u.data.borrow_mut().windows = Some(ids.into_iter().collect());
                if u.page.get() == 0 {
                    u.draw(false);
                }
            }
        });
        a.add_action(&sync);
        win.present();
        ui.go(0);
        ui.search.set_text("");
        ui.nav[0].grab_focus();
        monitor(Rc::downgrade(&ui));
        win.connect_destroy(move |_| {
            ui.refresh.set(false);
        });
    });
    app.run()
}
