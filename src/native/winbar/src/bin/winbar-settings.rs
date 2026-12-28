// Native settings for the shell adapter. Use the same relocatable schema as
// the extension, and dconf notifications for live and cross-process updates.
use gtk::{Align, Box, Label, Orientation as O};
use gtk4::{self as gtk, gdk, gio, glib, prelude::*};

const APP: &str = "local.winbar.TaskbarSettings";
const SCHEMA: &str = "org.gnome.shell.extensions.winbar";

fn label(text: &str, class: &str) -> Label {
    let l = Label::new(Some(text));
    l.set_xalign(0.0);
    l.add_css_class(class);
    l
}
fn row(parent: &Box, icon: &str, text: &str, hint: &str) -> Box {
    let b = Box::new(O::Horizontal, 16);
    b.add_css_class("option");
    let glyph = gtk::Image::from_icon_name(icon);
    glyph.set_pixel_size(18);
    b.append(&glyph);
    let copy = Box::new(O::Vertical, 3);
    copy.set_valign(Align::Center);
    copy.set_hexpand(true);
    let title = label(text, "name");
    title.set_wrap(true);
    copy.append(&title);
    if !hint.is_empty() {
        let desc = label(hint, "detail");
        desc.set_wrap(true);
        copy.append(&desc);
    }
    b.append(&copy);
    parent.append(&b);
    b
}
fn toggle(
    s: &gio::Settings,
    parent: &Box,
    key: &str,
    icon: &str,
    text: &str,
    hint: &str,
) -> gtk::Switch {
    let b = row(parent, icon, text, hint);
    let value = label("", "state");
    let t = gtk::Switch::new();
    t.set_valign(Align::Center);
    t.update_property(&[gtk::accessible::Property::Label(text)]);
    let v = value.clone();
    t.connect_active_notify(move |t| v.set_text(if t.is_active() { "开" } else { "关" }));
    s.bind(key, &t, "active").build();
    value.set_text(if t.is_active() { "开" } else { "关" });
    b.append(&value);
    b.append(&t);
    t
}
fn alignment(s: &gio::Settings, parent: &Box) {
    let b = row(
        parent,
        "format-justify-center-symbolic",
        "任务栏对齐方式",
        "",
    );
    let select = gtk::DropDown::from_strings(&["居中", "靠左"]);
    select.set_valign(Align::Center);
    select.set_size_request(114, -1);
    select.update_property(&[gtk::accessible::Property::Label("任务栏对齐方式")]);
    s.bind("align-left", &select, "selected")
        .mapping(|v, _| Some(u32::from(v.get::<bool>()?).to_value()))
        .set_mapping(|v, _| Some((v.get::<u32>().ok()? == 1).to_variant()))
        .build();
    b.append(&select);
}
fn group(page: &Box, name: &str) -> Box {
    let l = label(name, "heading");
    page.append(&l);
    let rows = Box::new(O::Vertical, 0);
    rows.add_css_class("rows");
    page.append(&rows);
    rows
}
const SHORTCUTS: [(&str, &str, &str); 9] = [
    ("settings", "emblem-system-symbolic", "设置"),
    ("files", "folder-open-symbolic", "文件资源管理器"),
    ("documents", "folder-documents-symbolic", "文档"),
    ("downloads", "folder-download-symbolic", "下载"),
    ("music", "folder-music-symbolic", "音乐"),
    ("pictures", "folder-pictures-symbolic", "图片"),
    ("videos", "folder-videos-symbolic", "视频"),
    ("network", "network-workgroup-symbolic", "网络"),
    ("home", "user-home-symbolic", "个人文件夹"),
];

// Draw the three arrangements at the current scale. Each diagram uses the
// same row counts as the regular-height 6-column Start view.
fn layout_preview(rows: u32, recent: u32) -> gtk::DrawingArea {
    let canvas = gtk::DrawingArea::new();
    canvas.set_content_width(128);
    canvas.set_content_height(112);
    canvas.set_draw_func(move |_, cr, w, _| {
        cr.translate((f64::from(w) - 114.) / 2., 3.);
        let rect = |x: f64, y: f64, w: f64, h: f64, r: f64, c: (f64, f64, f64)| {
            cr.set_source_rgb(c.0, c.1, c.2);
            for (i, (a, b)) in [
                (x + w - r, y + r),
                (x + w - r, y + h - r),
                (x + r, y + h - r),
                (x + r, y + r),
            ]
            .iter()
            .enumerate()
            {
                let t = i as f64 * std::f64::consts::FRAC_PI_2;
                cr.arc(*a, *b, r, t - std::f64::consts::FRAC_PI_2, t);
            }
            cr.close_path();
            let _ = cr.fill();
        };
        let dark = (0.43, 0.47, 0.52);
        let pale = (0.86, 0.89, 0.93);
        let blue = (0.10, 0.47, 0.78);
        rect(0., 0., 114., 106., 5., pale);
        rect(1., 1., 112., 104., 4., (0.995, 0.995, 1.));
        rect(8., 6., 98., 5., 2.5, pale);
        rect(11., 16., 16., 2., 1., dark);
        for i in 0..rows {
            for j in 0..6 {
                let color = if (i + j) % 3 == 0 {
                    blue
                } else {
                    (0.41, 0.68, 0.89)
                };
                rect(
                    11. + j as f64 * 17.,
                    22. + i as f64 * 10.,
                    6.,
                    6.,
                    1.4,
                    color,
                );
            }
        }
        let y = 25. + rows as f64 * 10.;
        rect(11., y, 23., 2., 1., dark);
        for n in 0..recent {
            let x = 11. + 50. * (n % 2) as f64;
            let t = y + 6. + (n / 2) as f64 * 9.;
            rect(x, t, 5., 6., 1., (0.6, 0.7, 0.81));
            rect(x + 8., t + 1., 28., 1.5, 0.75, dark);
            rect(x + 8., t + 4., 20., 1.5, 0.75, pale);
        }
        rect(1., 93., 112., 1., 0.5, pale);
        rect(11., 96., 6., 6., 3., dark);
        rect(97., 97., 4., 4., 2., dark);
    });
    canvas
}
fn goto(stack: &gtk::Stack, target: &'static str, button: &gtk::Button) {
    let weak = stack.downgrade();
    button.connect_clicked(move |_| {
        if let Some(s) = weak.upgrade() {
            s.set_visible_child_name(target);
        }
    });
}
fn start_page(settings: &gio::Settings, stack: &gtk::Stack) -> gtk::ScrolledWindow {
    let page = Box::new(O::Vertical, 0);
    page.add_css_class("page");
    let header = Box::new(O::Horizontal, 12);
    let back = gtk::Button::from_icon_name("go-previous-symbolic");
    back.add_css_class("flat");
    back.set_tooltip_text(Some("返回任务栏设置"));
    goto(stack, "taskbar", &back);
    header.append(&back);
    header.append(&label("个性化", "muted-title"));
    header.append(&gtk::Image::from_icon_name("go-next-symbolic"));
    header.append(&label("开始", "section-title"));
    page.append(&header);
    page.append(&label("布局", "heading"));
    let layout = Box::new(O::Horizontal, 12);
    layout.set_homogeneous(true);
    let mut first = None;
    for (code, name, rows, files) in [
        (1, "更多固定项", 4, 2),
        (0, "默认", 3, 6),
        (2, "更多推荐", 2, 8),
    ] {
        let button = gtk::ToggleButton::new();
        button.add_css_class("start-layout");
        button.update_property(&[gtk::accessible::Property::Label(name)]);
        if let Some(ref b) = first {
            button.set_group(Some(b));
        } else {
            first = Some(button.clone());
        }
        let body = Box::new(O::Vertical, 6);
        body.append(&layout_preview(rows, files));
        let line = Box::new(O::Horizontal, 6);
        line.set_halign(Align::Center);
        let mark = gtk::Image::from_icon_name("object-select-symbolic");
        mark.add_css_class("mark");
        line.append(&mark);
        line.append(&label(name, "name"));
        body.append(&line);
        button.set_child(Some(&body));
        settings
            .bind("start-layout", &button, "active")
            .mapping(move |v, _| Some((v.get::<u32>()? == code).to_value()))
            .set_mapping(move |v, _| v.get::<bool>().ok()?.then(|| code.to_variant()))
            .build();
        layout.append(&button);
    }
    page.append(&layout);
    let section = group(&page, "选择显示在电源按钮旁的文件夹和快捷方式");
    for (id, icon, title) in SHORTCUTS {
        toggle(
            settings,
            &section,
            &format!("start-show-{id}"),
            icon,
            title,
            "",
        );
    }
    gtk::ScrolledWindow::builder()
        .hscrollbar_policy(gtk::PolicyType::Never)
        .vexpand(true)
        .child(&page)
        .build()
}

fn open(app: &gtk::Application, start: bool) {
    let target = if start { "start" } else { "taskbar" };
    if let Some(w) = app.active_window() {
        if let Some(stack) = w.child().and_downcast::<gtk::Stack>() {
            stack.set_visible_child_name(target);
        }
        w.present();
        return;
    }
    let bin = std::env::current_exe().expect("winbar-settings path");
    let dir = bin.parent().unwrap();
    let source = gio::SettingsSchemaSource::from_directory(
        dir.join("schemas"),
        gio::SettingsSchemaSource::default().as_ref(),
        false,
    )
    .expect("installed schema");
    let schema = source.lookup(SCHEMA, false).expect("taskbar preferences");
    let s = gio::Settings::new_full(&schema, None::<&gio::SettingsBackend>, None);
    let css = gtk::CssProvider::new();
    css.load_from_data(include_str!("preferences.css"));
    gtk::style_context_add_provider_for_display(
        &gdk::Display::default().unwrap(),
        &css,
        gtk::STYLE_PROVIDER_PRIORITY_APPLICATION + 5,
    );
    let w = gtk::ApplicationWindow::builder()
        .application(app)
        .title("任务栏设置")
        .default_width(802)
        .default_height(764)
        .resizable(true)
        .build();
    w.set_icon_name(Some("org.gnome.Settings"));
    w.add_css_class("bar-options");
    let titlebar = gtk::HeaderBar::new();
    let gear = gtk::Image::from_icon_name("org.gnome.Settings");
    gear.set_pixel_size(20);
    titlebar.pack_start(&gear);
    titlebar.set_title_widget(Some(&Label::new(Some(""))));
    titlebar.pack_start(&label("设置", "caption"));
    w.set_titlebar(Some(&titlebar));
    let stack = gtk::Stack::new();
    stack.set_transition_type(gtk::StackTransitionType::SlideLeftRight);
    stack.set_transition_duration(235);
    let page = Box::new(O::Vertical, 0);
    page.add_css_class("page");
    let heading = Box::new(O::Horizontal, 14);
    heading.append(&label("个性化", "muted-title"));
    heading.append(&gtk::Image::from_icon_name("go-next-symbolic"));
    heading.append(&label("任务栏", "section-title"));
    let go = gtk::Button::with_label("开始菜单   ›");
    go.set_halign(Align::End);
    go.set_valign(Align::Center);
    go.set_hexpand(true);
    go.add_css_class("start-link");
    goto(&stack, "start", &go);
    heading.append(&go);
    page.append(&heading);
    let items = group(&page, "任务栏项");
    toggle(
        &s,
        &items,
        "task-view",
        "view-grid-symbolic",
        "任务视图",
        "使用 Win + Tab 切换窗口和桌面",
    );
    let tray = group(&page, "系统托盘");
    toggle(
        &s,
        &tray,
        "show-seconds",
        "preferences-system-time-symbolic",
        "在系统托盘时钟中显示秒数",
        "显示秒数会增加耗电量",
    );
    toggle(
        &s,
        &tray,
        "always-show-bell",
        "preferences-system-notifications-symbolic",
        "始终显示通知铃铛",
        "关闭后，仅在有新通知或开启请勿打扰时显示",
    );
    let behavior = group(&page, "任务栏行为");
    alignment(&s, &behavior);
    toggle(
        &s,
        &behavior,
        "auto-hide",
        "pan-down-symbolic",
        "自动隐藏任务栏",
        "将鼠标移到屏幕底部即可显示",
    );
    toggle(
        &s,
        &behavior,
        "show-badges",
        "mail-unread-symbolic",
        "在任务栏应用上显示徽章（未读消息计数器）",
        "",
    );
    toggle(
        &s,
        &behavior,
        "show-flashing",
        "preferences-system-notifications-symbolic",
        "在任务栏应用上显示闪烁",
        "关闭后仍会保留静态提醒",
    );
    toggle(
        &s,
        &behavior,
        "hover-previews",
        "view-restore-symbolic",
        "悬停时显示窗口预览",
        "",
    );
    toggle(
        &s,
        &behavior,
        "desktop-corner",
        "video-display-symbolic",
        "选择任务栏的远角以显示桌面",
        "",
    );
    let display = group(&page, "多显示器");
    let displays = toggle(
        &s,
        &display,
        "all-displays",
        "preferences-desktop-display-symbolic",
        "在所有显示器上显示任务栏",
        "",
    );
    let windows = toggle(
        &s,
        &display,
        "all-windows",
        "view-dual-symbolic",
        "在所有任务栏上显示打开的窗口",
        "关闭时，窗口仅显示在所在屏幕的任务栏上",
    );
    displays
        .bind_property("active", &windows.parent().unwrap(), "sensitive")
        .sync_create()
        .build();
    let hardware = group(&page, "硬件提示");
    let position = row(
        &hardware,
        "display-brightness-symbolic",
        "提示位置",
        "调整音量、亮度等提示在屏幕上的位置",
    );
    let select = gtk::DropDown::from_strings(&["底部居中", "左上角", "顶部居中"]);
    select.set_valign(Align::Center);
    select.set_size_request(126, -1);
    select.update_property(&[gtk::accessible::Property::Label("硬件提示位置")]);
    s.bind("indicator-position", &select, "selected").build();
    position.append(&select);
    let scroll = gtk::ScrolledWindow::builder()
        .hscrollbar_policy(gtk::PolicyType::Never)
        .vexpand(true)
        .child(&page)
        .build();
    stack.add_named(&scroll, Some("taskbar"));
    stack.add_named(&start_page(&s, &stack), Some("start"));
    stack.set_visible_child_name(target);
    w.set_child(Some(&stack));
    w.present();
}
// The adapted Settings service registers a typed action. Older builds and
// the distro version have no such action, so retain the standalone window.
fn integrated() -> bool {
    let Ok(bus) = gio::bus_get_sync(gio::BusType::Session, gio::Cancellable::NONE) else {
        return false;
    };
    let call = |method: &str, args: glib::Variant| {
        bus.call_sync(
            Some("org.gnome.Settings"),
            "/org/gnome/Settings",
            "org.gtk.Actions",
            method,
            Some(&args),
            None,
            gio::DBusCallFlags::NONE,
            3000,
            gio::Cancellable::NONE,
        )
    };
    let action = "personal-page";
    let Ok(description) = call("Describe", (action,).to_variant()) else {
        return false;
    };
    if description.type_().as_str() != "((bgav))" {
        return false;
    }
    let info = description.child_value(0);
    if !info.child_value(0).get::<bool>().unwrap_or(false) || info.child_value(1).str() != Some("i")
    {
        return false;
    }
    let page: i32 = if std::env::args_os().nth(1).as_deref() == Some(std::ffi::OsStr::new("start"))
    {
        12
    } else {
        11
    };
    let mut data = std::collections::HashMap::new();
    for (key, env) in [
        ("activation-token", "XDG_ACTIVATION_TOKEN"),
        ("desktop-startup-id", "DESKTOP_STARTUP_ID"),
    ] {
        if let Ok(value) = std::env::var(env) {
            data.insert(key, value.to_variant());
        }
    }
    call(
        "Activate",
        (action, vec![page.to_variant()], data).to_variant(),
    )
    .is_ok()
}

fn main() -> glib::ExitCode {
    if integrated() {
        return glib::ExitCode::SUCCESS;
    }
    let app = gtk::Application::builder()
        .application_id(APP)
        .flags(gio::ApplicationFlags::HANDLES_COMMAND_LINE)
        .build();
    app.connect_activate(|a| open(a, false));
    app.connect_command_line(|app, cmd| {
        open(app, cmd.arguments().get(1).is_some_and(|a| a == "start"));
        glib::ExitCode::SUCCESS
    });
    app.run()
}
