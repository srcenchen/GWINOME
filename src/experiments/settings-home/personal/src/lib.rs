// SPDX-License-Identifier: GPL-2.0-or-later
//! Native settings panels for the existing user build of GNOME Settings.
use gtk4::{
    self as gtk, Align, Box, Image, Label, Orientation as O, gio, glib,
    glib::translate::{Borrowed, from_glib_borrow},
    prelude::*,
};
mod layout;
mod tray;
mod specs;
mod point;
#[derive(Clone, Copy)]
struct Ui<'a> {
    s: &'a gio::Settings,
    zh: bool,
}

fn label(name: &str, class: &str) -> Label {
    let x = Label::new(Some(name));
    x.set_xalign(0.);
    x.set_wrap(true);
    x.set_wrap_mode(gtk::pango::WrapMode::WordChar);
    x.add_css_class(class);
    x
}
fn image(name: &str, px: i32) -> Image {
    let pic = Image::from_icon_name(name);
    pic.set_pixel_size(px);
    pic
}
fn content(name: &str, sub: &str) -> Box {
    let column = Box::new(O::Vertical, 2);
    column.set_hexpand(true);
    column.set_valign(Align::Center);
    column.append(&label(name, "name"));
    if !sub.is_empty() {
        column.append(&label(sub, "hint"));
    }
    column
}
fn row(parent: &Box, icon: &str, title: &str, note: &str) -> Box {
    let b = Box::new(O::Horizontal, 12);
    b.add_css_class("p-row");
    if !icon.is_empty() {
        b.append(&glyph(icon));
    }
    b.append(&content(title, note));
    parent.append(&b);
    b
}
fn fold(parent: &Box, name: &str, hint: &str, expanded: bool) -> Box {
    let card = Box::new(O::Vertical, 0);
    card.add_css_class("p-card");
    let top = gtk::ToggleButton::new();
    top.add_css_class("p-fold");
    let head = Box::new(O::Horizontal, 12);
    head.append(&content(name, hint));
    let arrow = glyph("p-caret");
    arrow.add_css_class("p-arrow");
    head.append(&arrow);
    top.set_child(Some(&head));
    top.update_property(&[
        gtk::accessible::Property::Label(name),
        gtk::accessible::Property::Description(hint),
    ]);
    card.append(&top);
    let area = gtk::Revealer::new();
    area.set_transition_type(gtk::RevealerTransitionType::SlideDown);
    area.set_transition_duration(0);
    let rows = Box::new(O::Vertical, 0);
    rows.add_css_class("p-inner");
    area.set_child(Some(&rows));
    card.append(&area);
    area.set_reveal_child(expanded);
    top.set_active(expanded);
    top.update_state(&[gtk::accessible::State::Expanded(Some(expanded))]);
    let trace = std::env::var_os("WIN_SETTINGS_DEPTH_TRACE").is_some();
    top.connect_toggled(move |button| {
        let open = button.is_active();
        let settings = button.settings();
        let enabled = settings.is_gtk_enable_animations()
            && !button.root().is_some_and(|r| r.has_css_class("p-contrast"))
            && !reduced(&settings);
        area.set_transition_duration(if !enabled {
            0
        } else if open {
            250
        } else {
            167
        });
        button.update_state(&[gtk::accessible::State::Expanded(Some(open))]);
        if !open
            && area
                .root()
                .and_then(|r| r.focus())
                .is_some_and(|f| f.is_ancestor(&area))
        {
            button.grab_focus();
        }
        area.set_reveal_child(open);
        if trace {
            let first = glib::monotonic_time();
            eprintln!("FOLD change {} {} {}", open, enabled, area.height());
            area.add_tick_callback(move |w, _| {
                let t = glib::monotonic_time() - first;
                if w.reveals_child() != open {
                    return glib::ControlFlow::Break;
                }
                eprintln!("FOLD frame {} {} {}", open, t, w.height());
                if t >= 345000 {
                    glib::ControlFlow::Break
                } else {
                    glib::ControlFlow::Continue
                }
            });
        }
    });
    parent.append(&card);
    rows
}
fn reduced(s: &gtk::Settings) -> bool {
    // GtkInterfaceReducedMotion is an enum added after our gtk-rs ABI.
    s.find_property("gtk-interface-reduced-motion")
        .is_some_and(|_| {
            let value = s.property_value("gtk-interface-reduced-motion");
            glib::EnumValue::from_value(&value).is_some_and(|(_, v)| v.nick() == "reduce")
        })
}
fn link(parent: &Box, icon: &str, title: &str, note: &str, page: i32) {
    let b = gtk::Button::new();
    b.add_css_class("p-link");
    let head = Box::new(O::Horizontal, 16);
    head.append(&image(icon, 20));
    head.append(&content(title, note));
    head.append(&image("go-next-symbolic", 14));
    b.set_child(Some(&head));
    b.set_action_target_value(Some(&page.to_variant()));
    b.set_action_name(Some("app.personal-page"));
    b.update_property(&[gtk::accessible::Property::Label(title)]);
    parent.append(&b);
}
impl Ui<'_> {
    fn t(self, cn: &'static str, en: &'static str) -> &'static str {
        if self.zh { cn } else { en }
    }
    fn switch(self, line: &Box, name: &str, initial: bool) -> gtk::Switch {
        let text = |on: bool| {
            if on {
                self.t("开", "On")
            } else {
                self.t("关", "Off")
            }
        };
        let (on, off) = (text(true), text(false));
        let status = label(text(initial), "p-state");
        status.set_wrap(false);
        let button = gtk::Switch::new();
        button.set_valign(Align::Center);
        button.update_property(&[gtk::accessible::Property::Label(name)]);
        line.append(&status);
        line.append(&button);
        button.set_active(initial);
        button
            .connect_active_notify(move |b| status.set_text(if b.is_active() { on } else { off }));
        button
    }
    fn toggle(self, box_: &Box, key: &str, icon: &str, title: &str, detail: &str) {
        let control = self.switch(&row(box_, icon, title, detail), title, self.s.boolean(key));
        self.s.bind(key, &control, "active").build();
    }
    fn check(self, box_: &Box, key: &str, title: &str) -> gtk::CheckButton {
        let check = gtk::CheckButton::new();
        check.set_property("child", label(title, "name"));
        check.add_css_class("p-check");
        check.update_property(&[gtk::accessible::Property::Label(title)]);
        self.s.bind(key, &check, "active").build();
        box_.append(&check);
        check
    }
    fn select(self, box_: &Box, key: &str, title: &str, choices: &[&str]) {
        let r = row(box_, "", title, "");
        let down = gtk::DropDown::from_strings(choices);
        down.set_size_request(110, -1);
        down.set_valign(Align::Center);
        down.update_property(&[gtk::accessible::Property::Label(title)]);
        if key == "align-left" {
            self.s
                .bind(key, &down, "selected")
                .mapping(|v, _| Some(u32::from(v.get::<bool>()?).to_value()))
                .set_mapping(|v, _| Some((v.get::<u32>().ok()? == 1).to_variant()))
                .build();
        } else {
            self.s.bind(key, &down, "selected").build();
        }
        r.append(&down);
    }
    fn bar(self, parent: &Box) {
        let t = |cn, en| self.t(cn, en);
        let items = fold(
            parent,
            t("任务栏项", "Taskbar items"),
            t(
                "显示或隐藏任务栏上的按钮",
                "Show or hide buttons that appear on the taskbar",
            ),
            true,
        );
        self.toggle(
            &items,
            "task-view",
            "view-restore-symbolic",
            t("任务视图", "Task view"),
            "",
        );
        let system = fold(
            parent,
            t("系统托盘图标", "System tray icons"),
            t(
                "选择系统托盘中显示的图标",
                "Choose which icons appear in the system tray",
            ),
            true,
        );
        self.toggle(
            &system,
            "always-show-bell",
            "preferences-system-notifications-symbolic",
            t("始终显示通知铃铛", "Always show the notification bell"),
            "",
        );
        self.toggle(
            &system,
            "ime-toolbar-enabled",
            "input-keyboard-symbolic",
            t("拼音工具栏", "Pinyin toolbar"),
            t(
                "切换到拼音时显示浮动工具栏",
                "Show the floating toolbar while using Pinyin",
            ),
        );
        let others = fold(
            parent,
            t("其他系统托盘图标", "Other system tray icons"),
            t(
                "显示或隐藏其他系统托盘图标",
                "Show or hide additional system tray icons",
            ),
            false,
        );
        tray::install(self, &others);
        let behavior = fold(
            parent,
            t("任务栏行为", "Taskbar behaviors"),
            t(
                "任务栏对齐方式、标记、自动隐藏和多显示器",
                "Taskbar alignment, badging, automatically hide, and multiple displays",
            ),
            false,
        );
        self.select(
            &behavior,
            "align-left",
            t("任务栏对齐方式", "Taskbar alignment"),
            &[t("居中", "Center"), t("靠左", "Left")],
        );
        let options = Box::new(O::Vertical, 0);
        options.add_css_class("p-checks");
        behavior.append(&options);
        self.check(
            &options,
            "auto-hide",
            t("自动隐藏任务栏", "Automatically hide the taskbar"),
        );
        self.check(
            &options,
            "show-badges",
            t(
                "在任务栏应用上显示徽章（未读消息计数器）",
                "Show badges (unread messages counter) on taskbar apps",
            ),
        );
        self.check(
            &options,
            "show-flashing",
            t("在任务栏应用上显示闪烁", "Show flashing on taskbar apps"),
        );
        self.check(
            &options,
            "hover-previews",
            t("悬停时显示窗口预览", "Show window previews on hover"),
        );
        let multi = self.check(
            &options,
            "all-displays",
            t(
                "在所有显示器上显示任务栏",
                "Show my taskbar on all displays",
            ),
        );
        let all = self.check(
            &options,
            "all-windows",
            t(
                "在所有任务栏上显示打开的窗口",
                "Show open windows on all taskbars",
            ),
        );
        all.set_margin_start(30);
        multi
            .bind_property("active", &all, "sensitive")
            .sync_create()
            .build();
        self.check(
            &options,
            "desktop-corner",
            t(
                "选择任务栏的远角以显示桌面",
                "Select the far corner of the taskbar to show the desktop",
            ),
        );
        self.check(
            &options,
            "show-seconds",
            t(
                "在系统托盘时钟中显示秒数（耗电量增加）",
                "Show seconds in system tray clock (uses more power)",
            ),
        );
        self.select(
            &behavior,
            "indicator-position",
            t(
                "音量和亮度提示位置",
                "Volume and brightness indicator position",
            ),
            &[
                t("底部居中", "Bottom center"),
                t("左上角", "Top left"),
                t("顶部居中", "Top center"),
            ],
        );
        parent.append(&label(t("相关设置", "Related settings"), "p-caption"));
        link(
            parent,
            "view-grid-symbolic",
            t("开始", "Start"),
            t("布局、文件夹和快捷方式", "Layout, folders and shortcuts"),
            12,
        );
    }
}

/// Called after GTK initialization, on the owner of the GTK main context.
/// # Safety
/// The two arguments must be valid GTK and GSettings objects borrowed from CcWindow for this call only.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn win_preferences(
    host: *mut gtk::ffi::GtkBox,
    settings: *mut gio::ffi::GSettings,
    page: i32,
    chinese: i32,
) {
    unsafe { gtk::set_initialized() };
    let parent: Borrowed<Box> = unsafe { from_glib_borrow(host) };
    let settings: Borrowed<gio::Settings> = unsafe { from_glib_borrow(settings) };
    let ui = Ui {
        s: &settings,
        zh: chinese != 0,
    };
    match page {
        11 => ui.bar(&parent),
        12 => layout::start(ui, &parent),
        13 => layout::folders(ui, &parent),
        _ => (),
    }
}

fn glyph(name: &str) -> gtk::Widget {
    if !matches!(
        name,
        "p-caret"
            | "view-restore-symbolic"
            | "input-keyboard-symbolic"
            | "preferences-system-notifications-symbolic"
    ) {
        return image(name, 18).upcast();
    }
    let symbol = name.to_string();
    let canvas = gtk::DrawingArea::new();
    canvas.set_valign(Align::Center);
    let size = if name == "p-caret" { 14 } else { 18 };
    canvas.set_content_height(size);
    canvas.set_content_width(size);
    canvas.set_draw_func(move |a, cr, w, h| {
        cr.scale(w as f64 / 18., h as f64 / 18.);
        let fg = a.style_context().color();
        cr.set_source_rgb(fg.red() as f64, fg.green() as f64, fg.blue() as f64);
        cr.set_line_width(1.15);
        cr.set_line_cap(gtk::cairo::LineCap::Round);
        cr.set_line_join(gtk::cairo::LineJoin::Round);
        match symbol.as_str() {
            "p-caret" => {
                cr.set_line_width(1.4);
                cr.move_to(3., 6.);
                cr.line_to(9., 12.);
                cr.line_to(15., 6.);
                let _ = cr.stroke();
            }
            "view-restore-symbolic" => {
                let gradient = gtk::cairo::LinearGradient::new(0., 6., 0., 16.);
                gradient.add_color_stop_rgb(0., 0.42, 0.42, 0.42);
                gradient.add_color_stop_rgb(1., 0.12, 0.12, 0.12);
                let _ = cr.set_source(&gradient);
                cr.rectangle(1., 5., 12., 11.);
                let _ = cr.fill();
                let gradient = gtk::cairo::LinearGradient::new(6., 1., 17., 12.);
                gradient.add_color_stop_rgb(0., 0.98, 0.98, 0.98);
                gradient.add_color_stop_rgb(1., 0.76, 0.76, 0.76);
                let _ = cr.set_source(&gradient);
                cr.rectangle(6., 1., 11., 11.);
                let _ = cr.fill();
            }
            "input-keyboard-symbolic" => {
                cr.rectangle(1., 4., 16., 10.);
                let _ = cr.stroke();
                for y in [6.5, 9.] {
                    for x in [3.5, 6.25, 9., 11.75, 14.5] {
                        cr.rectangle(x - 0.65, y - 0.6, 1.3, 1.2);
                    }
                }
                let _ = cr.fill();
                cr.move_to(6., 11.6);
                cr.line_to(12., 11.6);
                let _ = cr.stroke();
            }
            _ => {
                cr.move_to(4., 6.6);
                cr.curve_to(4., 0., 14., 0., 14., 6.6);
                cr.curve_to(14., 11., 16.5, 11.6, 15.5, 13.);
                cr.line_to(2.5, 13.);
                cr.curve_to(1.5, 11.6, 4., 11., 4., 6.6);
                let _ = cr.stroke();
                cr.move_to(7., 15.);
                cr.curve_to(8., 16.9, 10., 16.9, 11., 15.);
                let _ = cr.stroke();
            }
        }
    });
    canvas.upcast()
}
