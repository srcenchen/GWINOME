// SPDX-License-Identifier: GPL-2.0-or-later
mod core;
#[path = "../../../native/shared/indicator.rs"]
mod indicator;
mod keypad;
mod motion;
use crate::core::{Engine, MODES, RADIX};
use gtk4::{
    self as gtk, Align, ApplicationWindow as Window, Box, Button, Label, Orientation as O, gdk,
    gio, glib, prelude::*,
};
use indicator::Span;
use std::{
    cell::{Cell, RefCell},
    rc::{Rc, Weak},
    time::Duration,
};
const ID: &str = "org.gnome.Calculator";
const RADII: [&str; 4] = ["HEX", "DEC", "OCT", "BIN"];
const PAGES: [&str; 2] = ["历史记录", "内存"];
fn row(class: &str) -> Box {
    let b = Box::new(O::Horizontal, 0);
    b.add_css_class(class);
    b
}
fn col(class: &str) -> Box {
    let b = Box::new(O::Vertical, 0);
    b.add_css_class(class);
    b
}
fn label(s: &str, class: &str) -> Label {
    let l = Label::new(Some(s));
    l.add_css_class(class);
    l.set_xalign(0.);
    l
}
fn flag(w: &impl IsA<gtk::Widget>, class: &str, on: bool) {
    if on {
        w.add_css_class(class)
    } else {
        w.remove_css_class(class)
    }
}
thread_local! {
    static DESKTOP:gio::Settings=gio::Settings::new("org.gnome.desktop.interface");
    static A11Y:gio::Settings=gio::Settings::new("org.gnome.desktop.a11y.interface");
}
fn quiet() -> bool {
    !gtk::Settings::default().is_some_and(|s| s.is_gtk_enable_animations())
        || DESKTOP.with(|s| !s.boolean("enable-animations"))
        || A11Y.with(|s| s.string("reduced-motion") == "reduce")
}
fn action<F: Fn(&Ui) + 'static>(w: &Weak<Ui>, text: &str, class: &str, f: F) -> Button {
    let b = Button::with_label(text);
    b.add_css_class("flatkey");
    b.add_css_class(class);
    b.set_focus_on_click(false);
    let weak = w.clone();
    b.connect_clicked(move |_| {
        if let Some(u) = weak.upgrade() {
            f(&u)
        }
    });
    b
}
fn named(b: &Button, name: &str) {
    b.set_tooltip_text(Some(name));
    b.update_property(&[gtk::accessible::Property::Label(name)]);
}
fn icon(w: &Weak<Ui>, name: &str, path: &str, dark: bool, f: impl Fn(&Ui) + 'static) -> Button {
    let b = action(w, "", "glyph", f);
    b.set_child(Some(&vector(path, 18, dark)));
    named(&b, name);
    b
}
fn vector(path: &str, size: i32, dark: bool) -> gtk::Image {
    let make = |ink: &str| {
        let s = format!(
            r#"<svg xmlns="http://www.w3.org/2000/svg" width="60" height="60" viewBox="0 0 20 20"><path d="{path}" fill="none" stroke="{ink}" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.35"/></svg>"#
        );
        gio::BytesIcon::new(&glib::Bytes::from_owned(s.into_bytes()))
    };
    let pair = [make("#191919"), make("#f4f4f4")];
    let i = gtk::Image::from_gicon(&pair[dark as usize]);
    let weak = i.downgrade();
    DESKTOP.with(|prefs| {
        let id = prefs.connect_changed(Some("color-scheme"), move |settings, _| {
            if let Some(i) = weak.upgrade() {
                i.set_from_gicon(
                    &pair[(settings.string("color-scheme") == "prefer-dark") as usize],
                );
            }
        });
        let id = Cell::new(Some(id));
        let settings = prefs.clone();
        i.connect_destroy(move |_| {
            if let Some(id) = id.take() {
                settings.disconnect(id)
            }
        });
    });
    i.set_pixel_size(size);
    i
}
const BURGER: &str = "M2 4.5H18M2 10H18M2 15.5H18";
const CLOCK: &str = "M2 2V7H7 M2.6 6.5A8.3 8.3 0 1 1 2 12 M10 5.5V10L13.5 12";
const PIN: &str = "M6 3H3Q2 3 2 4V16Q2 17 3 17H16Q17 17 17 16V13M10 2.5H17.5V10M17.4 2.6L9 11";
const BACK: &str = "M4 17V10M4 17H11M4 17L13 8M9 3H17V11";
const TRASH: &str =
    "M2 5H18M7 5V3Q7 2 8 2H12Q13 2 13 3V5M4 5L5 17Q5 18 6 18H14Q15 18 15 17L16 5M8 8V15M12 8V15";
fn header(win: &Window) {
    let handle = gtk::WindowHandle::new();
    let h = row("chrome");
    let logo = gtk::Image::from_icon_name(ID);
    logo.set_pixel_size(16);
    logo.set_margin_start(16);
    h.append(&logo);
    let name = label("计算器", "window-name");
    name.set_margin_start(13);
    name.set_hexpand(true);
    h.append(&name);
    h.append(&gtk::WindowControls::new(gtk::PackType::End));
    handle.set_child(Some(&h));
    win.set_titlebar(Some(&handle));
}
fn slide(child: &impl IsA<gtk::Widget>, kind: gtk::RevealerTransitionType) -> gtk::Revealer {
    let r = gtk::Revealer::new();
    r.set_transition_type(kind);
    r.set_child(Some(child));
    r
}
fn text_row(s: &str, class: &str) -> Label {
    let l = label(s, class);
    l.set_xalign(1.);
    l.set_hexpand(true);
    l.set_single_line_mode(true);
    l.set_ellipsize(gtk::pango::EllipsizeMode::Start);
    l.set_width_chars(1);
    l.set_max_width_chars(1);
    l
}
fn switch(r: &gtk::Revealer, on: bool) {
    r.set_transition_duration(if quiet() {
        0
    } else if on {
        228
    } else {
        145
    });
    r.set_reveal_child(on)
}
fn toast(u: &Ui, msg: &str) {
    u.toast.set_text(msg);
    switch(&u.tip, true);
    let tip = u.tip.downgrade();
    if let Some(old) = u.timer.take() {
        old.remove()
    }
    let w = u.weak.clone();
    u.timer.set(Some(glib::timeout_add_local_once(
        Duration::from_millis(1550),
        move || {
            if let Some(ui) = w.upgrade() {
                ui.timer.take();
            }
            if let Some(t) = tip.upgrade() {
                switch(&t, false);
            }
        },
    )));
}
fn flash(w: &impl IsA<gtk::Widget>) {
    if quiet() {
        return;
    }
    w.set_opacity(0.66);
    let start = glib::monotonic_time();
    w.add_tick_callback(move |item, clock| {
        let t = ((clock.frame_time() - start) as f64 / 158000.).clamp(0., 1.);
        item.set_opacity(1.0 - 0.34 * (1.0 - t).powi(3));
        if t < 1. {
            glib::ControlFlow::Continue
        } else {
            glib::ControlFlow::Break
        }
    });
}
struct Ui {
    win: glib::WeakRef<Window>,
    weak: Weak<Self>,
    e: Engine,
    value: Label,
    formula: Label,
    heading: Label,
    keys: keypad::Keys,
    surface: motion::Surface,
    top: Box,
    memory: Box,
    mem: Vec<Button>,
    tabs: Vec<Button>,
    marker: gtk::DrawingArea,
    pivot: gtk::Stack,
    histories: Box,
    memories: Box,
    clear: Button,
    mode_buttons: Vec<Button>,
    menu: gtk::Revealer,
    shade: gtk::Revealer,
    sheet: gtk::Revealer,
    dock: Box,
    side: Box,
    history: Button,
    pin: Button,
    unpin: Button,
    compact: gio::SimpleAction,
    font_size: Cell<i32>,
    prev: Cell<(i32, i32)>,
    page: Cell<usize>,
    wide: Cell<bool>,
    span: Cell<Span>,
    flight: Cell<Option<(i64, Span)>>,
    tip: gtk::Revealer,
    toast: Label,
    timer: Cell<Option<glib::SourceId>>,
    states: RefCell<(Vec<(String, String)>, Vec<String>)>,
}
impl Ui {
    fn root(&self) -> Window {
        self.win.upgrade().unwrap()
    }
    fn popup(&self) -> bool {
        self.menu.reveals_child() || self.sheet.reveals_child()
    }
    fn close(&self) {
        switch(&self.menu, false);
        switch(&self.sheet, false);
        switch(&self.shade, false);
        self.shade.set_can_target(false);
        gtk::prelude::GtkWindowExt::set_focus(&self.root(), gtk::Widget::NONE);
    }
    fn overlay(&self, nav: bool) {
        self.shade.set_can_target(true);
        switch(&self.shade, true);
        switch(&self.menu, nav);
        switch(&self.sheet, !nav);
    }
    fn open_nav(&self) {
        if self.is_small() {
            self.compact();
        }
        if self.menu.reveals_child() {
            self.close();
            return;
        }
        self.overlay(true);
        self.mode_buttons[self.e.mode.get()].grab_focus();
    }
    fn page(&self, n: usize) {
        if self.is_small() {
            self.compact();
        }
        if n == 0 && self.e.mode.get() == 2 {
            return;
        }
        let before = self.page.replace(n);
        if !self.wide.get() {
            self.overlay(false);
            self.tabs[n].grab_focus();
        } else if self.popup() {
            self.close();
        }
        self.pivot
            .set_transition_duration(if quiet() { 0 } else { 220 });
        self.pivot.set_visible_child_name(PAGES[n]);
        for (i, b) in self.tabs.iter().enumerate() {
            flag(b, "on", i == n);
        }
        self.clear
            .set_sensitive(self.e.count(if n == 0 { 2 } else { 1 }) > 0);
        if n != before && self.marker.is_mapped() && !quiet() {
            let prev = self
                .flight
                .replace(Some((glib::monotonic_time(), self.span.get())));
            if prev.is_none() {
                let weak = self.weak.clone();
                self.marker.add_tick_callback(move |a, clock| {
                    let Some(u) = weak.upgrade() else {
                        return glib::ControlFlow::Break;
                    };
                    let Some((t, s)) = u.flight.get() else {
                        return glib::ControlFlow::Break;
                    };
                    let dt = clock.frame_time() - t;
                    u.span.set(indicator::win_nav_sample(s, u.center(), dt));
                    a.queue_draw();
                    if dt >= 600000 {
                        u.flight.set(None);
                        glib::ControlFlow::Break
                    } else {
                        glib::ControlFlow::Continue
                    }
                });
            }
        } else if quiet() || !self.marker.is_mapped() {
            self.flight.set(None);
        }
        self.marker.queue_draw();
    }
    fn center(&self) -> f64 {
        let b = &self.tabs[self.page.get()];
        b.compute_point(
            &self.marker,
            &gtk::graphene::Point::new(b.width() as f32 / 2., 0.),
        )
        .map_or(0., |p| p.x() as f64)
    }
    fn change(&self, m: usize) {
        self.close();
        if m == self.e.mode.get() {
            return;
        }
        if self.is_small() {
            self.compact();
        }
        self.e.apply([200, 201, 209][m], 0);
        flag(&self.root(), "advanced", m != 0);
        flag(&self.root(), "program", m == 2);
        self.root().set_size_request(320, [394, 450, 500][m]);
        self.heading.set_text(MODES[m]);
        self.pin.set_visible(m == 0);
        let program = m == 2;
        self.tabs[0].set_visible(!program);
        self.history.set_visible(!program && !self.wide.get());
        if program {
            self.page.set(1);
        } else {
            self.page.set(0);
        }
        for (i, b) in self.tabs.iter().enumerate() {
            flag(b, "on", i == self.page.get())
        }
        self.pivot.set_visible_child_name(PAGES[self.page.get()]);
        self.flight.set(None);
        self.marker.queue_draw();
        for (i, b) in self.mode_buttons.iter().enumerate() {
            flag(b, "selected", i == m);
        }
        self.keys
            .pages
            .set_transition_duration(if quiet() { 0 } else { 190 });
        self.keys.pages.set_visible_child_name(MODES[m]);
        self.surface.enter();
        self.keys.refresh(&self.e);
        self.render();
        flash(&self.heading);
    }
    fn motion_pref(&self) {
        let stop = quiet();
        flag(&self.root(), "quiet", stop);
        if stop {
            self.flight.set(None);
            self.marker.queue_draw();
            self.surface.finish();
            self.pivot.set_transition_duration(0);
            self.keys.pages.set_transition_duration(0);
            for r in [&self.menu, &self.sheet, &self.shade, &self.tip] {
                r.set_transition_duration(0);
            }
        }
    }
    fn is_small(&self) -> bool {
        self.compact
            .state()
            .and_then(|v| v.get::<bool>())
            .unwrap_or(false)
    }
    fn compact(&self) {
        if self.e.mode.get() != 0 {
            return;
        }
        self.close();
        let on = !self.is_small();
        let win = self.root();
        if on {
            self.prev.set((win.width(), win.height()));
            if win.is_maximized() {
                win.unmaximize()
            }
        }
        self.compact.set_state(&on.to_variant());
        self.top.set_visible(!on);
        self.memory.set_visible(!on);
        self.unpin.set_visible(on);
        self.formula.set_visible(!on);
        flag(&win, "compact", on);
        let (w, h) = if on { (254, 323) } else { self.prev.get() };
        win.set_size_request(if on { 232 } else { 320 }, if on { 288 } else { 394 });
        win.set_default_size(w, h);
        self.adapt(w);
    }
    fn adapt(&self, width: i32) {
        let wide = width >= 560 && !self.is_small();
        if self.wide.replace(wide) != wide {
            self.close();
            self.history.set_visible(!wide && self.e.mode.get() != 2);
            self.mem[5].set_visible(!wide);
            if wide {
                self.sheet.set_child(gtk::Widget::NONE);
                self.dock.append(&self.side);
            } else {
                self.dock.remove(&self.side);
                self.side.set_size_request(-1, -1);
                self.sheet.set_child(Some(&self.side));
            }
            self.dock.set_visible(wide);
        }
        if wide {
            self.dock.set_width_request((width * 3 / 7).min(320));
        }
        let height = self.root().height();
        if let Some(side) = self.sheet.child() {
            side.set_height_request((height * 64 / 100).max(220));
        }
        if wide {
            self.side.set_height_request(-1);
        }
        self.font();
    }
    fn font(&self) {
        let text = self.value.text();
        let room = (self.value.width() - 4).max(166);
        let max = if self.is_small() {
            32
        } else if self.root().height() > 720 {
            54
        } else {
            42
        };
        let layout = self.value.create_pango_layout(Some(&text));
        let attrs = |size| {
            let attr = gtk::pango::AttrList::new();
            attr.insert(gtk::pango::AttrSize::new_size_absolute(
                size * gtk::pango::SCALE,
            ));
            attr
        };
        let measure = |size| {
            layout.set_attributes(Some(&attrs(size)));
            layout.pixel_size().0.max(1)
        };
        let mut size = ((max * room) / measure(max)).clamp(10, max);
        while size > 10 && measure(size) > room {
            size -= 1;
        }
        if self.font_size.replace(size) != size {
            self.value.set_attributes(Some(&attrs(size)));
        }
    }
    fn send(&self, id: i32, n: u32) {
        if id == 340 || id == 341 {
            self.e.apply(id, n);
        } else if !self.e.apply(id, n) {
            toast(self, "已达到输入限制");
        }
        self.render();
        if id == 121 {
            flash(&self.value)
        }
        if id == 331 {
            self.close();
        }
    }
    fn render(&self) {
        let value = self.e.number();
        self.value.set_text(&value);
        self.value.set_tooltip_text(Some(&value));
        self.font();
        let line = self.e.read(1, 0).replace('=', " =");
        self.formula.set_text(&line);
        self.formula.set_tooltip_text(Some(&line));
        let n = self.e.count(1);
        for (i, b) in self.mem.iter().enumerate() {
            b.set_sensitive(match i {
                0 | 5 => n > 0,
                1 => n > 0 && self.e.count(0) == 0,
                _ => self.e.count(0) == 0,
            });
        }
        self.clear
            .set_sensitive(self.e.count(if self.page.get() == 0 { 2 } else { 1 }) > 0);
        self.keys.refresh(&self.e);
        let hist = (0..self.e.count(2))
            .rev()
            .map(|i| self.e.history(i))
            .collect::<Vec<_>>();
        let mem = (0..n).map(|i| self.e.read(2, i)).collect::<Vec<_>>();
        let mut last = self.states.borrow_mut();
        if hist != last.0 || self.histories.first_child().is_none() {
            self.list(&self.histories, &hist, false);
            last.0 = hist;
        }
        if mem != last.1 || self.memories.first_child().is_none() {
            self.list(
                &self.memories,
                &mem.iter()
                    .map(|s| (String::new(), s.clone()))
                    .collect::<Vec<_>>(),
                true,
            );
            last.1 = mem;
        }
    }
    fn list(&self, b: &Box, entries: &[(String, String)], mem: bool) {
        while let Some(c) = b.first_child() {
            b.remove(&c);
        }
        if entries.is_empty() {
            let lbl = label(
                if mem {
                    "内存中无内容"
                } else {
                    "尚无历史记录"
                },
                "empty",
            );
            b.append(&lbl);
            return;
        }
        for (i, (line, value)) in entries.iter().enumerate() {
            let n = if mem { i } else { entries.len() - i - 1 } as u32;
            let val = value.clone();
            let btn = action(&self.weak, "", "answer", move |u| {
                if mem {
                    u.send(331, n);
                } else if u.e.apply(342, n) || u.e.paste(&val, true) {
                    u.render();
                    u.close();
                    flash(&u.value);
                } else {
                    toast(u, "无法载入该结果");
                }
            });
            let block = col("record");
            if !mem {
                block.append(&text_row(line, "operation"));
            }
            block.append(&text_row(value, "sum"));
            btn.set_child(Some(&block));
            named(&btn, &format!("{line} {value}"));
            b.append(&btn);
            let tools = row("tools");
            tools.set_halign(Align::End);
            if mem {
                for (name, id) in [("MC", 335), ("M+", 332), ("M−", 333)] {
                    tools.append(&action(&self.weak, name, "small", move |u| u.send(id, n)));
                }
            } else {
                let t = value.clone();
                tools.append(&action(&self.weak, "复制", "small", move |u| u.copy(&t)));
                tools.append(&action(&self.weak, "删除", "small", move |u| {
                    u.send(341, n)
                }));
            }
            b.append(&tools);
        }
    }
    fn copy(&self, s: &str) {
        self.root().clipboard().set_text(&s.replace(',', ""));
        toast(self, "已复制");
    }
    fn paste(&self) {
        let weak = self.weak.clone();
        self.root()
            .clipboard()
            .read_text_async(gio::Cancellable::NONE, move |r| {
                if let Some(u) = weak.upgrade() {
                    if let Ok(Some(s)) = r
                        && u.e.paste(&s, false)
                    {
                        u.render();
                    } else {
                        u.render();
                        toast(&u, "无法粘贴此内容");
                    }
                }
            });
    }
}

fn setup(win: &Window, w: &Weak<Ui>, dark: bool) -> Ui {
    header(win);
    let container = gtk::Overlay::new();
    let main = row("baseframe");
    let lhs = col("lhs");
    lhs.set_hexpand(true);
    main.append(&lhs);
    let size = gtk::DrawingArea::new();
    size.set_can_target(false);
    container.set_child(Some(&size));
    container.add_overlay(&main);
    // Measure the keypad, not the optional dock. A wide window must still
    // shrink directly to 320 while text scaling must grow the last row.
    for mode in [gtk::SizeGroupMode::Vertical, gtk::SizeGroupMode::Horizontal] {
        let floor = gtk::SizeGroup::new(mode);
        floor.add_widget(&size);
        floor.add_widget(&lhs);
    }
    win.set_child(Some(&container));
    let dock = col("dock");
    dock.set_hexpand(false);
    dock.set_visible(false);
    main.append(&dock);
    let top = row("modebar");
    lhs.append(&top);
    let menu_btn = icon(w, "打开导航 (Alt+M)", BURGER, dark, Ui::open_nav);
    top.append(&menu_btn);
    let heading = label("标准", "mode");
    top.append(&heading);
    let pin = icon(w, "精简模式 (Alt+↑)", PIN, dark, Ui::compact);
    top.append(&pin);
    let spacer = row("gap");
    spacer.set_hexpand(true);
    top.append(&spacer);
    let history = icon(w, "历史记录 (Ctrl+H)", CLOCK, dark, |u| u.page(0));
    top.append(&history);
    let formula = text_row("", "formula");
    lhs.append(&formula);
    let display = row("output");
    lhs.append(&display);
    let unpin = icon(w, "退出精简模式 (Alt+↓)", BACK, dark, Ui::compact);
    unpin.set_visible(false);
    display.append(&unpin);
    let value = text_row("0", "result");
    value.set_valign(Align::Center);
    value.set_accessible_role(gtk::AccessibleRole::Status);
    let copy = gtk::GestureClick::new();
    copy.set_button(3);
    let weak = w.clone();
    copy.connect_pressed(move |_, _, _, _| {
        if let Some(u) = weak.upgrade() {
            u.copy(&u.e.number())
        }
    });
    value.add_controller(copy);
    display.append(&value);
    let memory = row("memory");
    memory.set_homogeneous(true);
    lhs.append(&memory);
    let mut mem = vec![];
    for (i, (name, id, tip)) in [
        ("MC", 334, "清除所有内存 (Ctrl+L)"),
        ("MR", 331, "读取内存 (Ctrl+R)"),
        ("M+", 332, "内存加 (Ctrl+P)"),
        ("M−", 333, "内存减 (Ctrl+Q)"),
        ("MS", 330, "存储 (Ctrl+M)"),
        ("M⌄", 0, "内存 (Ctrl+Shift+M)"),
    ]
    .into_iter()
    .enumerate()
    {
        let b = action(w, name, "mem", move |u| {
            if i == 5 { u.page(1) } else { u.send(id, 0) }
        });
        named(&b, tip);
        memory.append(&b);
        mem.push(b);
    }
    let keys = keypad::Keys::new(w, dark);
    let surface = motion::Surface::wrap(&keys.pages);
    lhs.append(&surface);
    let shadebutton = action(w, "", "shade", Ui::close);
    shadebutton.set_focusable(false);
    let shade = slide(&shadebutton, gtk::RevealerTransitionType::Crossfade);
    shade.set_can_target(false);
    container.add_overlay(&shade);
    let side = col("side");
    let tabrow = gtk::Overlay::new();
    let strip = row("tabstrip");
    tabrow.set_child(Some(&strip));
    side.append(&tabrow);
    let mut tabs = vec![];
    for (i, s) in PAGES.iter().enumerate() {
        let b = action(w, s, "tab", move |u| u.page(i));
        flag(&b, "on", i == 0);
        strip.append(&b);
        tabs.push(b);
    }
    let marker = gtk::DrawingArea::new();
    marker.set_can_target(false);
    tabrow.add_overlay(&marker);
    let weak = w.clone();
    marker.set_draw_func(move |_, cr, _, height| {
        if let Some(u) = weak.upgrade() {
            if u.flight.get().is_none() {
                let x = u.center();
                u.span.set(Span {
                    top: x - 8.,
                    bottom: x + 8.,
                });
            }
            let s = u.span.get();
            if u.root().has_css_class("dim") {
                cr.set_source_rgb(0.38, 0.8, 1.)
            } else {
                cr.set_source_rgb(0., 0.404, 0.753)
            }
            cr.set_line_width(3.);
            cr.set_line_cap(gtk::cairo::LineCap::Round);
            cr.move_to(s.top + 1., height as f64 - 4.5);
            cr.line_to(s.bottom - 1., height as f64 - 4.5);
            let _ = cr.stroke();
        }
    });
    let pivot = gtk::Stack::new();
    pivot.set_vexpand(true);
    pivot.set_transition_type(gtk::StackTransitionType::SlideLeftRight);
    let histories = col("history");
    let memories = col("history");
    for (i, b) in [&histories, &memories].into_iter().enumerate() {
        let sc = gtk::ScrolledWindow::builder()
            .hscrollbar_policy(gtk::PolicyType::Never)
            .child(b)
            .vexpand(true)
            .build();
        pivot.add_named(&sc, Some(PAGES[i]));
    }
    side.append(&pivot);
    let clear = icon(w, "清除当前列表", TRASH, dark, |u| {
        u.send(if u.page.get() == 0 { 340 } else { 334 }, 0)
    });
    clear.set_halign(Align::End);
    side.append(&clear);
    let sheet = slide(&side, gtk::RevealerTransitionType::SlideUp);
    sheet.set_valign(Align::End);
    sheet.add_css_class("sheet");
    container.add_overlay(&sheet);
    let drawer = col("drawer");
    drawer.set_width_request(252);
    let bar = row("drawerTop");
    bar.append(&icon(w, "收起导航", BURGER, dark, Ui::close));
    drawer.append(&bar);
    let title = label("计算器", "group");
    drawer.append(&title);
    let mut mode_buttons = vec![];
    for(i,g)in ["M5 2H15Q17 2 17 4V16Q17 18 15 18H5Q3 18 3 16V4Q3 2 5 2ZM6 5H14V8H6ZM6 12H7M10 12H11M14 12V15M6 15H7M10 15H11",
        "M7 2H13M8 2V8L3 16Q2 18 5 18H15Q18 18 17 16L12 8V2M6.5 11H13.5M9 14H10",
        "M2 6V3H5M15 3H18V6M2 14V17H5M15 17H18V14M6 7V13M10 7H14V13H10Z"].into_iter().enumerate(){
        let b=action(w,"","nav",move|u|u.change(i));
        let line=row("navrow");line.append(&vector(g,18,dark));
        let l=label(MODES[i],"navtitle");l.set_hexpand(true);line.append(&l);
        line.append(&label(&format!("Alt+{}",i+1),"hint"));b.set_child(Some(&line));
        named(&b,MODES[i]);flag(&b,"selected",i==0);drawer.append(&b);mode_buttons.push(b);
    }
    let space = col("gap");
    space.set_vexpand(true);
    drawer.append(&space);
    drawer.append(&gtk::Separator::new(O::Horizontal));
    let more = action(w, "", "nav", |u| {
        u.close();
        match std::process::Command::new("/usr/bin/gnome-calculator").spawn() {
            Ok(mut process) => {
                std::thread::spawn(move || {
                    let _ = process.wait();
                });
            }
            Err(_) => toast(u, "无法打开系统计算器"),
        }
    });
    let line = row("navrow");
    line.append(&vector(
        "M9 4H4Q2 4 2 6V16Q2 18 4 18H14Q16 18 16 16V11M12 2H18V8M18 2L9 11",
        16,
        dark,
    ));
    line.append(&label("打开 GNOME 计算器", "navtitle"));
    more.set_child(Some(&line));
    named(&more, "金融、单位换算及其他原有功能");
    drawer.append(&more);
    let menu = slide(&drawer, gtk::RevealerTransitionType::SlideRight);
    menu.set_halign(Align::Start);
    container.add_overlay(&menu);
    let toast = label("", "toast");
    let tip = slide(&toast, gtk::RevealerTransitionType::Crossfade);
    tip.set_halign(Align::Center);
    tip.set_valign(Align::Start);
    tip.set_margin_top(42);
    tip.set_can_target(false);
    container.add_overlay(&tip);

    let weak = w.clone();
    let last = Cell::new((0, 0, 0));
    size.connect_resize(move |_, width, height| {
        let Some(u) = weak.upgrade() else {
            return;
        };
        let dims = (width, height, u.value.width());
        if last.replace(dims) == dims {
            return;
        }
        let w = weak.clone();
        glib::idle_add_local_once(move || {
            if let Some(u) = w.upgrade() {
                u.adapt(width)
            }
        });
    });
    let compact = gio::SimpleAction::new_stateful("compact", None, &false.to_variant());
    let weak = w.clone();
    compact.connect_activate(move |_, _| {
        if let Some(u) = weak.upgrade() {
            u.compact()
        }
    });
    win.add_action(&compact);
    Ui {
        win: win.downgrade(),
        weak: w.clone(),
        e: Engine::new().expect("CalcManager"),
        value,
        formula,
        heading,
        keys,
        surface,
        top,
        memory,
        mem,
        tabs,
        marker,
        pivot,
        histories,
        memories,
        clear,
        mode_buttons,
        menu,
        shade,
        sheet,
        dock,
        side,
        history,
        pin,
        unpin,
        compact,
        font_size: Cell::new(0),
        prev: Cell::new((320, 500)),
        page: Cell::new(0),
        wide: Cell::new(false),
        span: Cell::new(Span {
            top: 0.,
            bottom: 0.,
        }),
        flight: Cell::new(None),
        tip,
        toast,
        timer: Cell::new(None),
        states: RefCell::new((vec![], vec![])),
    }
}
fn key(u: &Ui, k: gdk::Key, mods: gdk::ModifierType) -> bool {
    use gdk::Key as K;
    let ctrl = mods.contains(gdk::ModifierType::CONTROL_MASK);
    let alt = mods.contains(gdk::ModifierType::ALT_MASK);
    let shift = mods.contains(gdk::ModifierType::SHIFT_MASK);
    if alt {
        match k {
            K::_1 | K::_2 | K::_3 => u.change(k.to_unicode().unwrap() as usize - 49),
            K::Up if !u.is_small() => u.compact(),
            K::Down if u.is_small() => u.compact(),
            K::m | K::M => u.open_nav(),
            _ => return false,
        }
        return true;
    }
    if ctrl {
        match k.to_lower() {
            K::c => u.copy(&u.e.number()),
            K::v => u.paste(),
            K::h if u.e.mode.get() != 2 => u.page(0),
            K::m if shift => u.page(1),
            K::m => u.send(330, 0),
            K::l => u.send(334, 0),
            K::r => u.send(331, 0),
            K::p => u.send(332, 0),
            K::q => u.send(333, 0),
            K::Tab | K::ISO_Left_Tab
                if (u.wide.get() || u.sheet.reveals_child()) && u.e.mode.get() != 2 =>
            {
                u.page(1 - u.page.get())
            }
            _ => return false,
        }
        return true;
    }
    if u.popup() {
        if k == K::Escape {
            u.close();
            return true;
        }
        if u.sheet.reveals_child() && matches!(k, K::Left | K::Right) && u.e.mode.get() != 2 {
            u.page(1 - u.page.get());
            return true;
        }
        if u.menu.reveals_child() && matches!(k, K::Down | K::Up) {
            let old = u
                .mode_buttons
                .iter()
                .position(|b| b.has_focus())
                .unwrap_or(u.e.mode.get());
            u.mode_buttons[(old + if k == K::Down { 1 } else { 2 }) % 3].grab_focus();
            return true;
        }
        return false;
    }
    let id = match k {
        K::Escape => 81,
        K::Delete | K::KP_Delete => 82,
        K::BackSpace => 83,
        K::F9 => 80,
        K::Return | K::KP_Enter
            if gtk::prelude::GtkWindowExt::focus(&u.root())
                .is_none_or(|a| !a.has_visible_focus()) =>
        {
            121
        }
        K::KP_Decimal | K::comma => 84,
        K::r if u.e.mode.get() == 0 => 114,
        K::squareroot => 110,
        _ => {
            let Some(n) = k.to_unicode().and_then(|c| u.e.input(c)) else {
                return false;
            };
            n
        }
    };
    u.keys.light(u.e.mode.get(), id);
    u.send(id, 0);
    true
}
fn main() -> glib::ExitCode {
    let a = gtk::Application::builder()
        .application_id(ID)
        .flags(gio::ApplicationFlags::NON_UNIQUE)
        .build();
    a.connect_startup(|_| {
        let css = gtk::CssProvider::new();
        css.load_from_string(include_str!("style.css"));
        gtk::style_context_add_provider_for_display(
            &gdk::Display::default().unwrap(),
            &css,
            gtk::STYLE_PROVIDER_PRIORITY_USER + 4,
        );
    });
    a.connect_activate(|a| {
        let win = Window::builder()
            .application(a)
            .default_width(320)
            .default_height(500)
            .title("计算器")
            .build();
        win.set_icon_name(Some(ID));
        win.set_size_request(320, 394);
        win.add_css_class("calc");
        let dark = DESKTOP.with(|s| s.string("color-scheme") == "prefer-dark");
        flag(&win, "dim", dark);
        let ui = Rc::new_cyclic(|w| setup(&win, w, dark));
        ui.motion_pref();
        for (prefs, k) in [
            (A11Y.with(Clone::clone), "reduced-motion"),
            (DESKTOP.with(Clone::clone), "enable-animations"),
            (DESKTOP.with(Clone::clone), "color-scheme"),
        ] {
            let weak = ui.weak.clone();
            let id = prefs.connect_changed(Some(k), move |prefs, key| {
                if let Some(u) = weak.upgrade() {
                    if key == "color-scheme" {
                        flag(&u.root(), "dim", prefs.string(key) == "prefer-dark");
                        u.marker.queue_draw();
                    } else {
                        u.motion_pref()
                    }
                }
            });
            let handle = Cell::new(Some(id));
            win.connect_destroy(move |_| {
                if let Some(id) = handle.take() {
                    prefs.disconnect(id)
                }
            });
        }
        if let Some(s) = gtk::Settings::default() {
            let weak = ui.weak.clone();
            let id = s.connect_gtk_enable_animations_notify(move |_| {
                if let Some(ui) = weak.upgrade() {
                    ui.motion_pref()
                }
            });
            let handle = Cell::new(Some(id));
            win.connect_destroy(move |_| {
                if let Some(id) = handle.take() {
                    s.disconnect(id)
                }
            });
        }
        ui.render();
        let controller = gtk::EventControllerKey::new();
        controller.set_propagation_phase(gtk::PropagationPhase::Capture);
        controller.connect_key_pressed(move |_, k, _, mods| key(&ui, k, mods).into());
        win.add_controller(controller);
        win.present();
        gtk::prelude::GtkWindowExt::set_focus(&win, gtk::Widget::NONE);
    });
    a.run()
}
