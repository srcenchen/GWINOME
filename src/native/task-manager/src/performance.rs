// SPDX-License-Identifier: GPL-2.0-or-later
use crate::{
    hardware::{Device, Kind},
    plot::chart,
    *,
};
struct Card {
    id: String,
    button: Button,
    name: Label,
    subtitle: Label,
    value: Label,
    graph: gtk::DrawingArea,
}
struct Panel {
    pane: Box,
    key: Label,
    limit: Label,
    graph: gtk::DrawingArea,
}
#[derive(Clone, Copy, PartialEq, Eq)]
enum Mode {
    Normal,
    Devices,
    Graph,
}

pub struct Performance {
    mode: Cell<Mode>,
    restore_size: Cell<(i32, i32, bool)>,
    rail: gtk::ScrolledWindow,
    page: gtk::ScrolledWindow,
    footer: Box,
    pub panel: Box,
    devices: Box,
    cards: RefCell<Vec<Card>>,
    selected: RefCell<String>,
    pub index: Cell<usize>,
    pub logical: Cell<bool>,
    pub lag: Rc<Cell<f64>>,
    generation: Rc<Cell<u32>>,
    pub dark: bool,
    pub contrast: Cell<bool>,
    main: Box,
    title: Label,
    model: Label,
    views: Vec<Panel>,
    facts: Vec<(Label, Label)>,
    details: Vec<(Label, Label)>,
    time: Label,
    split: Box,
    composition: gtk::DrawingArea,
    empty: Label,
    weak: Weak<Ui>,
}
fn clip(text: &str, cl: &str) -> Label {
    let w = label(text, cl);
    w.set_ellipsize(gtk::pango::EllipsizeMode::End);
    w.set_single_line_mode(true);
    w.set_hexpand(true);
    w.set_width_chars(1);
    w
}
fn scroll(child: &Box) -> gtk::ScrolledWindow {
    let sc = gtk::ScrolledWindow::new();
    sc.set_policy(gtk::PolicyType::Never, gtk::PolicyType::Automatic);
    sc.set_child(Some(child));
    sc.set_vexpand(true);
    sc
}
fn fields(holder: &Box, large: bool, count: i32) -> Vec<(Label, Label)> {
    let grid = gtk::Grid::new();
    grid.set_column_spacing(if large { 16 } else { 14 });
    grid.set_row_spacing(if large { 0 } else { 1 });
    grid.set_valign(Align::Start);
    grid.set_hexpand(!large);
    grid.add_css_class(if large { "numbers" } else { "specs" });
    holder.append(&grid);
    (0..count)
        .map(|i| {
            let key = clip("", "minor");
            let val = clip("", if large { "big" } else { "detail" });
            if large {
                grid.attach(&key, i % 2, 2 * (i / 2), 1, 1);
                grid.attach(&val, i % 2, 2 * (i / 2) + 1, 1, 1);
            } else {
                key.set_hexpand(false);
                key.set_width_chars(15);
                grid.attach(&key, 0, i, 1, 1);
                grid.attach(&val, 1, i, 1, 1);
            }
            (key, val)
        })
        .collect()
}
fn populate(widgets: &[(Label, Label)], entries: &[(&str, String)]) {
    for (i, (key, val)) in widgets.iter().enumerate() {
        let visible = i < entries.len();
        key.set_visible(visible);
        val.set_visible(visible);
        if let Some((k, v)) = entries.get(i) {
            set(key, k);
            if val.text() != v.as_str() {
                set(val, v);
                val.set_tooltip_text(Some(&format!("{k}　{v}")));
            }
        }
    }
}
impl Performance {
    pub fn new(weak: Weak<Ui>, dark: bool) -> Self {
        let panel = h(0, "perf");
        let devices = v(0, "metrics");
        let rail = scroll(&devices);
        rail.add_css_class("metric-scroll");
        rail.set_width_request(220);
        rail.set_hexpand(false);
        panel.append(&rail);
        let main = v(0, "chart");
        let page = scroll(&main);
        page.set_hexpand(true);
        panel.append(&page);
        let headline = h(10, "chart-top");
        let title = label("CPU", "chart-title");
        let model = clip("", "model");
        model.set_xalign(1.);
        headline.append(&title);
        headline.append(&model);
        main.append(&headline);
        let empty = label("设备驱动未提供当前读数", "minor");
        empty.set_vexpand(true);
        empty.set_visible(false);
        main.append(&empty);
        let mut views = Vec::new();
        for i in 0..3 {
            let pane = v(1, "plot");
            if i == 0 {
                pane.set_vexpand(true);
            }
            let info = h(6, "axis");
            let key = clip("", "minor");
            let limit = label("", "minor");
            info.append(&key);
            info.append(&limit);
            pane.append(&info);
            let graph = chart(weak.clone(), None, i);
            graph.set_height_request(if i == 0 { 112 } else { 62 });
            graph.set_vexpand(i == 0);
            pane.append(&graph);
            main.append(&pane);
            views.push(Panel {
                pane,
                key,
                limit,
                graph,
            });
        }
        let scale = h(0, "timescale");
        let time = label("60 秒", "minor");
        time.set_hexpand(true);
        scale.append(&time);
        scale.append(&label("0", "minor"));
        main.append(&scale);
        let split = v(2, "segments");
        split.append(&label("内存组成", "minor"));
        let composition = chart(weak.clone(), None, 3);
        composition.set_height_request(54);
        split.append(&composition);
        main.append(&split);
        let footer = h(22, "facts");
        // At the minimum width there is no room for two groups of
        // columns. Move the specs below the live values, including at
        // fractional scale. Avoid changing layout inside allocation.
        let narrow = Rc::new(Cell::new(false));
        let group = footer.downgrade();
        page.hadjustment().connect_page_size_notify(move |a| {
            let compact = a.page_size() < 510.;
            if a.page_size() > 0. && narrow.replace(compact) != compact {
                let group = group.clone();
                glib::idle_add_local_once(move || {
                    if let Some(row) = group.upgrade() {
                        row.set_orientation(if compact { O::Vertical } else { O::Horizontal });
                        row.set_spacing(if compact { 10 } else { 22 });
                    }
                });
            }
        });
        let facts = fields(&footer, true, 6);
        let details = fields(&footer, false, 8);
        main.append(&footer);
        for (target, mode) in [(&main, Mode::Graph), (&devices, Mode::Devices)] {
            let context = gtk::GestureClick::new();
            context.set_button(3);
            let w = weak.clone();
            context.connect_pressed(move |_, _, x, y| {
                if let Some(ui) = w.upgrade() {
                    if mode == Mode::Devices {
                        let index = ui.perf.cards.borrow().iter().position(|c| {
                            c.button.compute_bounds(&ui.perf.devices).is_some_and(|r| {
                                r.contains_point(&gtk::graphene::Point::new(x as f32, y as f32))
                            })
                        });
                        if let Some(i) = index {
                            ui.perf.select(&ui, i);
                        }
                    }
                    ui.perf.menu(mode, x, y)
                }
            });
            target.add_controller(context);
            let click = gtk::GestureClick::new();
            click.set_button(1);
            click.set_propagation_phase(gtk::PropagationPhase::Capture);
            let w = weak.clone();
            click.connect_pressed(move |g, n, _, _| {
                if n == 2
                    && let Some(u) = w.upgrade()
                {
                    g.set_state(gtk::EventSequenceState::Claimed);
                    u.perf.toggle_mode(&u, mode);
                }
            });
            target.add_controller(click);
        }
        // Keep a titlebar-free summary movable with a normal pointer drag.
        let drag = gtk::GestureDrag::new();
        drag.set_propagation_phase(gtk::PropagationPhase::Capture);
        let w = weak.clone();
        drag.connect_drag_update(move |g, dx, dy| {
            let Some(u) = w.upgrade() else { return };
            if u.perf.mode.get() == Mode::Normal || dx.hypot(dy) < 7. {
                return;
            }
            let Some(event) = g.current_event() else {
                return;
            };
            if let (Some(surface), Some(device), Some((x, y))) =
                (event.surface(), event.device(), event.position())
                && let Ok(top) = surface.dynamic_cast::<gdk::Toplevel>()
            {
                g.set_state(gtk::EventSequenceState::Claimed);
                top.begin_move(&device, 1, x, y, event.time());
                g.reset();
            }
        });
        panel.add_controller(drag);
        Self {
            mode: Cell::new(Mode::Normal),
            restore_size: Cell::new((960, 650, false)),
            rail,
            page,
            footer,
            panel,
            devices,
            cards: RefCell::new(Vec::new()),
            selected: RefCell::new("cpu".into()),
            index: Cell::new(0),
            logical: Cell::new(false),
            lag: Rc::new(Cell::new(0.)),
            generation: Rc::new(Cell::new(0)),
            main,
            title,
            model,
            views,
            facts,
            details,
            time,
            split,
            composition,
            empty,
            weak,
            dark,
            contrast: Cell::new(false),
        }
    }
    fn make_card(&self, index: usize, dev: &Device) -> Card {
        let row = h(11, "metric-row");
        let graph = chart(self.weak.clone(), Some(index), 0);
        graph.set_size_request(62, if index < 2 { 41 } else { 47 });
        graph.set_valign(Align::Center);
        row.append(&graph);
        let body = v(0, "metric-text");
        body.set_valign(Align::Start);
        let name = clip("", "metric-name");
        let subtitle = clip("", "metric-value");
        let value = clip("", "metric-value");
        body.append(&name);
        body.append(&subtitle);
        body.append(&value);
        row.append(&body);
        let button = Button::new();
        button.set_child(Some(&row));
        button.add_css_class("metric");
        button.set_height_request(if index < 2 { 63 } else { 69 });
        callback(&self.weak, &button, move |ui| ui.perf.select(ui, index));
        self.devices.append(&button);
        Card {
            id: dev.id.clone(),
            button,
            name,
            subtitle,
            value,
            graph,
        }
    }
    fn select(&self, ui: &Ui, i: usize) {
        if i == self.index.get() {
            return;
        }
        let Some(id) = self.cards.borrow().get(i).map(|c| c.id.clone()) else {
            return;
        };
        self.selected.replace(id);
        self.page.vadjustment().set_value(0.);
        self.update(ui);
        self.animate();
    }
    fn animate(&self) {
        let a = self.main.has_css_class("reveal-a");
        self.main.remove_css_class("reveal-a");
        self.main.remove_css_class("reveal-b");
        if !reduced() {
            self.main
                .add_css_class(if a { "reveal-b" } else { "reveal-a" });
        }
    }
    fn switch_cpu(&self, ui: &Ui) {
        self.logical.set(!self.logical.get());
        self.update(ui);
        self.animate();
    }
    fn copy(&self, ui: &Ui) {
        let report = ui.report.borrow();
        let Some(dev) = report.devices.get(self.index.get()) else {
            return;
        };
        let mut s = format!("{}\n{}\n", dev.name, dev.model);
        for (key, v) in dev.facts.iter().chain(&dev.details) {
            s.push_str(&format!("\n{key}\t{v}"));
        }
        self.main.clipboard().set_text(&s);
    }
    pub fn restore(&self, ui: &Ui) {
        if self.mode.get() != Mode::Normal {
            self.toggle_mode(ui, Mode::Normal);
        }
    }
    fn toggle_mode(&self, ui: &Ui, requested: Mode) {
        let Some(win) = ui.win.upgrade() else { return };
        let entering = self.mode.get() == Mode::Normal;
        let mode = if entering { requested } else { Mode::Normal };
        if entering {
            let maximized = win.is_maximized();
            let (width, height) = if maximized {
                win.default_size()
            } else {
                (win.width(), win.height())
            };
            self.restore_size.set((width, height, maximized));
            if maximized {
                win.unmaximize()
            }
        }
        self.mode.set(mode);
        ui.navigation.set_visible(!entering);
        ui.toolbar.set_visible(!entering);
        if let Some(cap) = win.titlebar() {
            cap.set_visible(!entering);
        }
        self.footer.set_visible(!entering);
        self.rail.set_visible(mode != Mode::Graph);
        self.page.set_visible(mode != Mode::Devices);
        self.rail.set_hexpand(mode == Mode::Devices);
        flag(&self.panel, "summary", entering);
        let (width, height, maximized) = match mode {
            Mode::Devices => (228, 510, false),
            Mode::Graph => (480, 365, false),
            Mode::Normal => self.restore_size.get(),
        };
        win.set_default_size(width, height);
        if maximized {
            win.maximize();
        }
        self.page.vadjustment().set_value(0.);
        if mode != Mode::Graph
            && let Some(c) = self.cards.borrow().get(self.index.get())
        {
            c.button.grab_focus();
        }
        if mode != Mode::Devices {
            self.animate();
        }
    }
    fn menu(&self, mode: Mode, x: f64, y: f64) {
        let pop = gtk::Popover::new();
        pop.set_parent(if mode == Mode::Devices {
            &self.devices
        } else {
            &self.main
        });
        pop.set_has_arrow(false);
        pop.set_halign(Align::Start);
        pop.set_pointing_to(Some(&gdk::Rectangle::new(x as i32, y as i32, 1, 1)));
        let list = v(0, "context");
        pop.set_child(Some(&list));
        let command = |text: &str, icon: &str, call: fn(&Ui)| {
            let b = tool(text, icon);
            let p = pop.downgrade();
            callback(&self.weak, &b, move |u| {
                if let Some(p) = p.upgrade() {
                    p.popdown();
                }
                call(u);
            });
            list.append(&b);
        };
        let normal = self.mode.get() == Mode::Normal;
        if mode == Mode::Devices {
            command(
                if normal {
                    "摘要视图"
                } else {
                    "返回完整视图"
                },
                "view-list-symbolic",
                |u| u.perf.toggle_mode(u, Mode::Devices),
            );
        } else {
            command(
                if normal {
                    "图形摘要视图"
                } else {
                    "返回完整视图"
                },
                "view-fullscreen-symbolic",
                |u| u.perf.toggle_mode(u, Mode::Graph),
            );
        }
        if self.index.get() == 0 && mode == Mode::Graph {
            command(
                if self.logical.get() {
                    "显示总利用率"
                } else {
                    "显示逻辑处理器"
                },
                "view-grid-symbolic",
                |u| u.perf.switch_cpu(u),
            );
        }
        command("复制", "edit-copy-symbolic", |u| u.perf.copy(u));
        command("刷新", "view-refresh-symbolic", |u| u.refresh.set(true));
        pop.connect_closed(|p| p.unparent());
        pop.popup();
    }
    pub fn key(&self, ui: &Ui, k: gdk::Key, mods: gdk::ModifierType) -> bool {
        let focus = ui
            .win
            .upgrade()
            .and_then(|w| gtk::prelude::GtkWindowExt::focus(&w));
        if focus
            .as_ref()
            .and_then(|w| w.ancestor(gtk::Popover::static_type()))
            .is_some()
        {
            return false;
        }
        if k == gdk::Key::Escape && self.mode.get() != Mode::Normal {
            self.restore(ui);
            return true;
        }
        let in_cards =
            self.mode.get() != Mode::Normal || focus.is_some_and(|w| w.is_ancestor(&self.devices));
        let ctrl = mods.contains(gdk::ModifierType::CONTROL_MASK);
        if ctrl && k == gdk::Key::c {
            self.copy(ui);
            return true;
        }
        if ctrl && k == gdk::Key::l && self.index.get() == 0 {
            self.switch_cpu(ui);
            return true;
        }
        if !in_cards || ctrl || mods.contains(gdk::ModifierType::ALT_MASK) {
            return false;
        }
        let count = self.cards.borrow().len();
        if count == 0 {
            return false;
        }
        if k == gdk::Key::Menu || k == gdk::Key::F10 && mods.contains(gdk::ModifierType::SHIFT_MASK)
        {
            if self.mode.get() == Mode::Devices {
                self.menu(Mode::Devices, 35., self.rail.vadjustment().value() + 50.);
            } else {
                self.menu(Mode::Graph, 45., 70.);
            }
            return true;
        }
        let i = self.index.get();
        let next = match k {
            gdk::Key::Down => (i + 1).min(count - 1),
            gdk::Key::Up => i.saturating_sub(1),
            gdk::Key::Home => 0,
            gdk::Key::End => count - 1,
            _ => return false,
        };
        self.select(ui, next);
        if self.mode.get() != Mode::Graph {
            self.cards.borrow()[next].button.grab_focus();
        }
        true
    }
    pub fn advance(&self) {
        let ticket = self.generation.get().wrapping_add(1);
        self.generation.set(ticket);
        self.lag.set(0.);
        if reduced() {
            return;
        }
        let Some(ui) = self.weak.upgrade() else {
            return;
        };
        let r = ui.report.borrow();
        let Some(d) = r.devices.get(self.index.get()) else {
            return;
        };
        let mut iter = d.history.iter().rev();
        let (Some(last), Some(prev)) = (iter.next(), iter.next()) else {
            return;
        };
        let jump = last.at.duration_since(prev.at).as_secs_f64();
        if jump > 5. {
            return;
        }
        self.lag.set(jump);
        let id = self.generation.clone();
        let lag = self.lag.clone();
        let targets = self
            .views
            .iter()
            .map(|p| p.graph.downgrade())
            .collect::<Vec<_>>();
        let t = glib::monotonic_time();
        self.panel.add_tick_callback(move |_, clock| {
            if id.get() != ticket {
                return glib::ControlFlow::Break;
            }
            let frac = ((clock.frame_time() - t) as f64 / 215000.).clamp(0., 1.);
            lag.set(jump * (1. - frac).powi(3));
            for item in &targets {
                if let Some(w) = item.upgrade() {
                    w.queue_draw();
                }
            }
            if frac < 1. {
                glib::ControlFlow::Continue
            } else {
                glib::ControlFlow::Break
            }
        });
    }
    pub fn update(&self, ui: &Ui) {
        let r = ui.report.borrow();
        let devices = &r.devices;
        if devices.is_empty() {
            return;
        }
        let index = devices
            .iter()
            .position(|d| d.id == *self.selected.borrow())
            .unwrap_or(0);
        self.index.set(index);
        let current = &devices[index];
        self.selected.replace(current.id.clone());
        self.contrast
            .set(gio::Settings::new("org.gnome.desktop.a11y.interface").boolean("high-contrast"));
        let mut cards = self.cards.borrow_mut();
        if cards.len() != devices.len() || cards.iter().zip(devices).any(|(c, d)| c.id != d.id) {
            let focused = cards.iter().any(|c| c.button.has_focus());
            for c in cards.drain(..) {
                self.devices.remove(&c.button);
            }
            cards.extend(
                devices
                    .iter()
                    .enumerate()
                    .map(|(i, d)| self.make_card(i, d)),
            );
            if focused {
                cards[index].button.grab_focus();
            }
        }
        for (i, (c, d)) in cards.iter().zip(devices).enumerate() {
            flag(&c.name, "long", d.name.chars().count() > 11);
            set(&c.name, &d.name);
            set(&c.subtitle, &d.subtitle);
            c.subtitle.set_visible(!d.subtitle.is_empty());
            set(&c.value, &d.summary);
            c.graph.queue_draw();
            flag(&c.button, "current", i == index);
            c.button
                .update_state(&[gtk::accessible::State::Pressed(if i == index {
                    gtk::AccessibleTristate::True
                } else {
                    gtk::AccessibleTristate::False
                })]);
            named(
                &c.button,
                &format!("{} {} {}", d.name, d.subtitle, d.summary),
            );
            if !d.subtitle.is_empty()
                && c.button.tooltip_text().as_deref() != Some(d.model.as_str())
            {
                c.button.set_tooltip_text(Some(&d.model))
            }
        }
        set(&self.title, &current.name);
        set(&self.model, &current.model);
        self.model.set_tooltip_text(Some(&current.model));
        for (n, p) in self.views.iter().enumerate() {
            p.pane.set_visible(n < current.graphs.len());
            if let Some(spec) = current.graphs.get(n) {
                let key = if current.kind == Kind::Cpu && self.logical.get() {
                    "每个逻辑处理器的利用率"
                } else {
                    spec.caption
                };
                let caption = match (current.kind, n) {
                    (Kind::Disk, 1) => "磁盘传输速率　实线读取 · 虚线写入",
                    (Kind::Wifi | Kind::Wired, 0) => "吞吐量　实线接收 · 虚线发送",
                    _ => key,
                };
                set(&p.key, caption);
                p.key.set_tooltip_text(Some(caption));
                set(&p.limit, &spec.limit);
                named(&p.graph, key);
                p.graph.queue_draw();
            }
        }
        self.empty.set_visible(current.graphs.is_empty());
        self.time
            .parent()
            .unwrap()
            .set_visible(!current.graphs.is_empty());
        self.split.set_visible(current.split.is_some());
        if current.split.is_some() {
            self.composition.set_tooltip_text(Some(&format!(
                "使用中  {:.1} GB\n可用  {:.1} GB\n右侧空白区域为空闲内存",
                r.ram - r.available,
                r.available
            )));
            self.composition.queue_draw();
        }
        populate(&self.facts, &current.facts);
        populate(&self.details, &current.details);
    }
}
