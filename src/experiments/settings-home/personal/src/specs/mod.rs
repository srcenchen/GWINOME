// SPDX-License-Identifier: GPL-2.0-or-later
//! Windows-style device information within the original GNOME About page.
use super::{Align, Box, Label, O, gio, glib, gtk, image, label, reduced};
use gtk::{
    glib::translate::{Borrowed, from_glib_borrow},
    prelude::*,
};
use std::{
    cell::Cell,
    ffi::{CStr, c_char},
    rc::Rc,
    time::Duration,
};
mod glyph;
mod info;
mod strip;
use info::{gb, size};
#[repr(C)]
pub struct Machine {
    ram: u64,
    usable: u64,
    speed: u64,
    chinese: i32,
    host: *const c_char,
    os: *const c_char,
    build: *const c_char,
    firmware: *const c_char,
}
#[derive(Clone, Copy)]
struct Lang(bool);
impl Lang {
    fn t(self, cn: &'static str, en: &'static str) -> &'static str {
        if self.0 { cn } else { en }
    }
}
fn enabled(w: &impl IsA<gtk::Widget>) -> bool {
    let s = w.settings();
    s.is_gtk_enable_animations()
        && !reduced(&s)
        && !w.root().is_some_and(|r| r.has_css_class("p-contrast"))
}
fn line(s: &str, class: &str, lines: i32) -> Label {
    let v = label(s, class);
    v.set_ellipsize(gtk::pango::EllipsizeMode::End);
    if lines == 1 {
        v.set_wrap(false);
        v.set_single_line_mode(true);
    } else {
        v.set_lines(lines);
    }
    v.set_width_chars(1);
    v.set_max_width_chars(1);
    v.set_hexpand(true);
    v.set_tooltip_text(Some(s));
    v
}
struct Tile(&'static str, &'static str, String, String);
fn cards(body: &Box, items: [Tile; 4]) {
    let grid: strip::Strip = glib::Object::new();
    grid.add_css_class("pc-tiles");
    for Tile(icon, key, main, note) in items {
        let tile = Box::new(O::Vertical, 0);
        tile.add_css_class("pc-tile");
        let head = Box::new(O::Horizontal, 8);
        head.add_css_class("pc-heading");
        head.append(&glyph::draw(icon, 16));
        head.append(&line(key, "pc-key", 1));
        tile.append(&head);
        let primary = line(&main, "pc-top", 3);
        primary.set_valign(Align::Start);
        tile.append(&primary);
        let foot = line(&note, "pc-foot", 2);
        foot.set_vexpand(true);
        foot.set_valign(Align::End);
        tile.append(&foot);
        tile.update_property(&[gtk::accessible::Property::Label(&format!(
            "{key}　{main}　{note}"
        ))]);
        tile.set_parent(&grid);
    }
    body.append(&grid);
}
type Rows = Vec<(&'static str, String)>;
fn copier(lang: Lang, heading: &str, source: Rc<std::cell::RefCell<Rows>>) -> gtk::Button {
    let b = gtk::Button::new();
    let text = lang.t("复制", "Copy");
    let done = lang.t("已复制", "Copied");
    b.add_css_class("pc-copy");
    b.set_valign(Align::Center);
    b.update_property(&[gtk::accessible::Property::Label(&format!(
        "{text}{heading}"
    ))]);
    let switch = gtk::Stack::new();
    switch.set_transition_type(gtk::StackTransitionType::Crossfade);
    switch.add_named(&Label::new(Some(text)), Some("idle"));
    let mark = Box::new(O::Horizontal, 4);
    mark.append(&image("object-select-symbolic", 13));
    mark.append(&Label::new(Some(done)));
    switch.add_named(&mark, Some("ok"));
    b.set_child(Some(&switch));
    let generation = Rc::new(Cell::new(0u64));
    b.connect_clicked(move |b| {
        b.clipboard().set_text(&report(&source.borrow()));
        let id = generation.get().wrapping_add(1);
        generation.set(id);
        switch.set_transition_duration(if enabled(b) { 130 } else { 0 });
        switch.set_visible_child_name("ok");
        b.add_css_class("done");
        b.update_property(&[gtk::accessible::Property::Description(done)]);
        let weak = b.downgrade();
        let tick = generation.clone();
        glib::timeout_add_local_once(Duration::from_millis(1640), move || {
            if let Some(b) = weak.upgrade()
                && tick.get() == id
            {
                b.remove_css_class("done");
                b.reset_property(gtk::AccessibleProperty::Description);
                if let Some(sw) = b.child().and_downcast::<gtk::Stack>() {
                    sw.set_visible_child_name("idle")
                }
            }
        });
    });
    b
}
fn report(rows: &Rows) -> String {
    rows.iter()
        .filter(|(_, v)| !v.is_empty())
        .map(|(k, v)| format!("{k}\t{v}"))
        .collect::<Vec<_>>()
        .join("\n")
}
fn section(
    lang: Lang,
    body: &Box,
    icon: &'static str,
    heading: &'static str,
    fields: Rows,
    version: Option<&gtk::Widget>,
) {
    let card = Box::new(O::Vertical, 0);
    card.add_css_class("pc-block");
    let bar = Box::new(O::Horizontal, 10);
    bar.add_css_class("pc-bar");
    let head = gtk::ToggleButton::new();
    head.add_css_class("pc-fold");
    head.set_hexpand(true);
    let name = Box::new(O::Horizontal, 16);
    name.append(&glyph::draw(icon, 20));
    name.set_hexpand(true);
    name.append(&line(heading, "pc-label", 2));
    head.set_child(Some(&name));
    head.set_active(true);
    head.update_property(&[gtk::accessible::Property::Label(heading)]);
    head.update_state(&[gtk::accessible::State::Expanded(Some(true))]);
    let current = Rc::new(std::cell::RefCell::new(fields.clone()));
    bar.append(&head);
    bar.append(&copier(lang, heading, current.clone()));
    let arrow = gtk::Button::new();
    let down = image("pan-down-symbolic", 12);
    down.add_css_class("pc-caret");
    arrow.add_css_class("pc-drop");
    arrow.set_child(Some(&down));
    arrow.set_valign(Align::Center);
    arrow.set_focusable(false);
    arrow.update_property(&[gtk::accessible::Property::Label(heading)]);
    let h = head.downgrade();
    arrow.connect_clicked(move |_| {
        if let Some(h) = h.upgrade() {
            h.set_active(!h.is_active())
        }
    });
    bar.append(&arrow);
    card.append(&bar);
    let fold = gtk::Revealer::new();
    fold.set_transition_type(gtk::RevealerTransitionType::SlideDown);
    fold.set_transition_duration(0);
    let table = gtk::Grid::new();
    table.set_column_spacing(18);
    table.set_row_spacing(10);
    table.add_css_class("pc-list");
    let mut links = vec![];
    for (idx, (key, val)) in fields.into_iter().filter(|v| !v.1.is_empty()).enumerate() {
        let k = label(key, "pc-name");
        k.set_valign(Align::Start);
        let value = label(&val, "pc-value");
        value.set_selectable(true);
        value.set_hexpand(true);
        value.set_valign(Align::Start);
        value.set_width_chars(1);
        k.set_width_chars(15);
        table.attach(&k, 0, idx as i32, 1, 1);
        table.attach(&value, 1, idx as i32, 1, 1);
        let desktop = key == lang.t("桌面环境", "Desktop");
        let property = if desktop { "subtitle" } else { "label" };
        if (desktop || key == lang.t("设备名称", "Device name"))
            && let Some(version) = version
        {
            let read = current.clone();
            let weak = value.downgrade();
            let update = move |w: &gtk::Widget| {
                let Some(l) = weak.upgrade() else { return };
                if let Some(number) = w
                    .property::<Option<String>>(property)
                    .filter(|v| !v.is_empty())
                {
                    let text = if desktop {
                        format!("GNOME {number}")
                    } else {
                        number
                    };
                    l.set_label(&text);
                    if let Some(row) = read.borrow_mut().iter_mut().find(|r| r.0 == key) {
                        row.1 = text;
                    }
                }
            };
            update(version);
            version.connect_notify_local(Some(property), move |w, _| update(w));
        }
        links.push((k.downgrade(), value.downgrade()));
    }
    fold.set_child(Some(&table));
    fold.set_reveal_child(true);
    card.append(&fold);
    body.append(&card);
    let active = Rc::new(Cell::new(false));
    let change = active.clone();
    let weak = table.downgrade();
    if let Some(sc) = body
        .ancestor(gtk::ScrolledWindow::static_type())
        .and_downcast::<gtk::ScrolledWindow>()
    {
        sc.hadjustment().connect_page_size_notify(move |a| {
            let Some(t) = weak.upgrade() else { return };
            let stacked =
                a.page_size() < 526. * (t.settings().gtk_xft_dpi() as f64 / 98304.).max(1.);
            if change.replace(stacked) == stacked {
                return;
            }
            let pairs = links.clone();
            glib::idle_add_local_once(move || {
                t.set_row_spacing(if stacked { 5 } else { 10 });
                for (i, (k, v)) in pairs.iter().enumerate() {
                    if let (Some(k), Some(v)) = (k.upgrade(), v.upgrade()) {
                        let j = i as i32;
                        let y = if stacked { 2 * j } else { j };
                        let layout = t.layout_manager().unwrap();
                        if let Ok(a) = layout.layout_child(&k).downcast::<gtk::GridLayoutChild>() {
                            a.set_row(y);
                        }
                        if let Ok(a) = layout.layout_child(&v).downcast::<gtk::GridLayoutChild>() {
                            a.set_column(if stacked { 0 } else { 1 });
                            a.set_row(if stacked { y + 1 } else { y });
                        }
                        v.set_margin_bottom(if stacked { 8 } else { 0 });
                    }
                }
            });
        });
    }
    head.connect_toggled(move |h| {
        let open = h.is_active();
        let dur = if !enabled(h) {
            0
        } else if open {
            250
        } else {
            167
        };
        if !open
            && fold
                .root()
                .and_then(|r| r.focus())
                .is_some_and(|w| w.is_ancestor(&fold))
        {
            h.grab_focus();
        }
        fold.set_transition_duration(dur);
        fold.set_reveal_child(open);
        if open {
            down.remove_css_class("folded")
        } else {
            down.add_css_class("folded")
        }
        for b in [h.upcast_ref::<gtk::Button>(), &arrow] {
            b.update_state(&[gtk::accessible::State::Expanded(Some(open))]);
        }
        if std::env::var_os("WIN_SETTINGS_DEPTH_TRACE").is_some() {
            eprintln!("SPECS fold {heading} {open} {dur}");
        }
    });
}
/// Called during CcAboutPage init on the GTK thread. C keeps both buttons
/// and the viewport alive through this call. All string fields are copied.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn win_pc_page(
    view: *mut gtk::ffi::GtkScrolledWindow,
    rename: *mut gtk::ffi::GtkButton,
    more: *mut gtk::ffi::GtkButton,
    ver: *mut gtk::ffi::GtkWidget,
    mirror: *mut gtk::ffi::GtkLabel,
    pc: *const Machine,
) {
    unsafe { gtk::set_initialized() };
    let sc: Borrowed<gtk::ScrolledWindow> = unsafe { from_glib_borrow(view) };
    let rename: Borrowed<gtk::Button> = unsafe { from_glib_borrow(rename) };
    let more: Borrowed<gtk::Button> = unsafe { from_glib_borrow(more) };
    let version: Borrowed<gtk::Widget> = unsafe { from_glib_borrow(ver) };
    let mirror: Borrowed<Label> = unsafe { from_glib_borrow(mirror) };
    let m = unsafe { &*pc };
    let lang = Lang(m.chinese != 0);
    let t = |zh, en| lang.t(zh, en);
    let get = |s: *const c_char| {
        if s.is_null() {
            String::new()
        } else {
            info::clean(&unsafe { CStr::from_ptr(s) }.to_string_lossy())
        }
    };
    let trace = std::env::var_os("WIN_SETTINGS_DEPTH_TRACE").is_some();
    let body = Box::new(O::Vertical, 5);
    body.add_css_class("pc");
    body.set_valign(Align::Start);
    sc.set_policy(gtk::PolicyType::External, gtk::PolicyType::Automatic);
    sc.set_child(Some(&body));
    let host = get(m.host);
    let board = info::board();
    let sys = get(m.os);
    let cpu = info::cpu();
    let graphics = info::adapters();
    let disk = gio::File::for_path("/")
        .query_filesystem_info("filesystem::size,filesystem::free", gio::Cancellable::NONE)
        .ok()
        .and_then(|i| {
            let total = i.attribute_uint64("filesystem::size");
            let free = i.attribute_uint64("filesystem::free");
            (i.has_attribute("filesystem::free") && total > 0 && free <= total)
                .then(|| (total, total - free))
        });
    let (cap, usage) = if let Some((total, used)) = disk {
        (
            size(total),
            format!("{} {}", t("系统卷已用", "System volume used"), gb(used)),
        )
    } else {
        ("—".into(), t("系统卷", "System volume").into())
    };
    let (vram, gpu) = if let Some(a) = graphics.first() {
        (
            if a.dedicated > 0 {
                size(a.dedicated)
            } else {
                t("未报告", "Not reported").to_owned()
            },
            a.name.clone(),
        )
    } else {
        ("—".into(), t("暂无读数", "Not reported").to_owned())
    };
    let mem = if m.ram > 0 { gb(m.ram) } else { gb(m.usable) };
    let speed = if m.speed > 0 {
        format!("{} {} MT/s", t("速度", "Speed"), m.speed)
    } else {
        format!("{} {}", t("可用总量", "Usable"), gb(m.usable))
    };
    let freq = info::frequency().unwrap_or_else(|| std::env::consts::ARCH.to_owned());
    let memkey = if m.ram > 0 {
        t("已安装的 RAM", "Installed RAM")
    } else {
        t("可用总内存", "Usable RAM")
    };
    cards(
        &body,
        [
            Tile(
                "drive-harddisk-symbolic",
                t("存储", "Storage"),
                cap.clone(),
                usage.clone(),
            ),
            Tile(
                "video-display-symbolic",
                t("显卡", "Graphics Card"),
                vram,
                gpu,
            ),
            Tile("memory-symbolic", memkey, mem.clone(), speed),
            Tile(
                "processor-symbolic",
                t("处理器", "Processor"),
                if cpu.is_empty() {
                    std::env::consts::ARCH.into()
                } else {
                    cpu.clone()
                },
                freq,
            ),
        ],
    );
    let namebar = Box::new(O::Horizontal, 12);
    namebar.add_css_class("pc-identity");
    let name = Box::new(O::Vertical, 0);
    name.set_hexpand(true);
    name.set_valign(Align::Center);
    let id = line(&host, "pc-label", 1);
    mirror
        .bind_property("label", &id, "label")
        .sync_create()
        .build();
    mirror
        .bind_property("label", &id, "tooltip-text")
        .sync_create()
        .build();
    name.append(&id);
    name.append(&line(
        if board.is_empty() { &sys } else { &board },
        "pc-hint",
        1,
    ));
    namebar.append(&name);
    rename.add_css_class("pc-action");
    rename.set_valign(Align::Center);
    namebar.append(&*rename);
    body.append(&namebar);
    let mut fields = vec![
        (t("设备名称", "Device name"), host),
        (t("处理器", "Processor"), cpu),
        (
            memkey,
            if m.ram > 0 && m.usable > 0 && m.usable < m.ram {
                format!("{} ({} {})", mem, gb(m.usable), t("可用", "usable"))
            } else {
                mem
            },
        ),
        (
            t("系统类型", "System type"),
            format!(
                "{} {} · {}",
                usize::BITS,
                t("位操作系统", "bit operating system"),
                std::env::consts::ARCH
            ),
        ),
        (t("硬件型号", "Hardware model"), board),
    ];
    for gpu in &graphics {
        let s = if gpu.dedicated > 0 {
            format!("{} ({})", gpu.name, size(gpu.dedicated))
        } else {
            gpu.name.clone()
        };
        fields.push((t("显卡", "Graphics"), s));
    }
    fields.push((t("存储", "Storage"), format!("{cap} · {usage}")));
    section(
        lang,
        &body,
        "dialog-information-symbolic",
        t("设备规格", "Device specifications"),
        fields,
        Some(mirror.upcast_ref()),
    );
    let details = Box::new(O::Vertical, 0);
    body.append(&details);
    let os_fields = vec![
        (t("版本", "Edition"), sys),
        (t("系统内部版本", "OS build"), get(m.build)),
        (t("内核版本", "Kernel"), info::version()),
        (t("固件版本", "Firmware"), get(m.firmware)),
        (t("桌面环境", "Desktop"), "GNOME".into()),
        (
            t("窗口系统", "Window system"),
            std::env::var("XDG_SESSION_TYPE")
                .ok()
                .filter(|s| s == "wayland" || s == "x11")
                .unwrap_or_default(),
        ),
    ];
    section(
        lang,
        &details,
        "computer-symbolic",
        t("系统规格", "System specifications"),
        os_fields,
        Some(&version),
    );
    more.set_halign(Align::Fill);
    more.add_css_class("pc-more");
    body.append(&*more);
    if trace {
        eprintln!(
            "SPECS mounted ram={} usable={} speed={} gpu={} storage={}",
            m.ram,
            m.usable,
            m.speed,
            graphics.len(),
            disk.is_some()
        );
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn copy_what_is_displayed() {
        let fields = vec![
            ("设备名称", "demo".into()),
            ("处理器", "".into()),
            ("显卡", "Intel".into()),
            ("显卡", "AMD".into()),
        ];
        assert_eq!(report(&fields), "设备名称\tdemo\n显卡\tIntel\n显卡\tAMD");
    }
}
