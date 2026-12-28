// SPDX-License-Identifier: GPL-2.0-or-later
use super::*;
// A monitor, six columns of pins and two columns of recommendations.
// Draw at the current scale so no diagrams are pixel-stretched.
fn diagram(lines: u32, files: u32) -> gtk::DrawingArea {
    let canvas = gtk::DrawingArea::new();
    canvas.set_content_height(100);
    canvas.set_draw_func(move |_, cr, w, h| {
        let scale = (w as f64 / 154.).min(h as f64 / 100.);
        cr.translate(0., (h as f64 - 100. * scale) * 0.5);
        cr.scale(scale, scale);
        let rect = |x: f64, y: f64, w: f64, h: f64, r: f64, c: u32| {
            cr.set_source_rgb(
                f64::from((c >> 16) & 255) / 255.,
                f64::from((c >> 8) & 255) / 255.,
                f64::from(c & 255) / 255.,
            );
            for (i, (a, b)) in [
                (x + w - r, y + r),
                (x + w - r, y + h - r),
                (x + r, y + h - r),
                (x + r, y + r),
            ]
            .into_iter()
            .enumerate()
            {
                let t = i as f64 * std::f64::consts::FRAC_PI_2;
                cr.arc(a, b, r, t - std::f64::consts::FRAC_PI_2, t);
            }
            cr.close_path();
            let _ = cr.fill();
        };
        rect(0., 0., 154., 100., 5., 0x262629);
        rect(5., 5., 144., 90., 1., 0x91d0ec);
        rect(5., 89., 144., 6., 1., 0xdff4ff);
        rect(40., 12., 74., 76., 3., 0x7ebbd7);
        rect(41., 11., 72., 75., 3., 0xe0f4ff);
        let blue = 0x0067c0;
        let gray = 0x96a4ab;
        let top = if lines == 4 { blue } else { gray };
        let bottom = if lines == 2 { blue } else { gray };
        for i in 0..lines {
            for j in 0..6 {
                rect(
                    48. + j as f64 * 10.7,
                    18. + i as f64 * 9.,
                    4.6,
                    4.6,
                    0.7,
                    top,
                );
            }
        }
        for i in 0..files {
            let x = 48. + (i % 2) as f64 * 31.;
            let y = 20. + lines as f64 * 9. + (i / 2) as f64 * 6.5;
            rect(x, y, 4., 4., 0.5, bottom);
            rect(x + 6., y, 15., 1., 0., bottom);
            rect(x + 6., y + 2., 8., 1., 0., bottom);
        }
    });
    canvas
}
pub(super) fn start(ui: Ui, parent: &Box) {
    let t = |cn, en| ui.t(cn, en);
    parent.append(&label(t("布局", "Layout"), "p-caption"));
    let layout = Box::new(O::Horizontal, 12);
    layout.set_homogeneous(true);
    layout.set_margin_bottom(13);
    let mut group = None;
    for (id, name, rows, files) in [
        (1u32, t("更多固定项", "More pins"), 4, 2),
        (0, t("默认", "Default"), 3, 6),
        (2, t("更多推荐", "More recommendations"), 2, 8),
    ] {
        let option = Box::new(O::Vertical, 7);
        let radio = gtk::CheckButton::new();
        radio.set_margin_start(6);
        radio.set_property("child", label(name, "name"));
        if let Some(ref first) = group {
            radio.set_group(Some(first));
        } else {
            group = Some(radio.clone());
        }
        radio.update_property(&[gtk::accessible::Property::Label(name)]);
        ui.s.bind("start-layout", &radio, "active")
            .mapping(move |v, _| Some((v.get::<u32>()? == id).to_value()))
            .set_mapping(move |v, _| v.get::<bool>().ok()?.then(|| id.to_variant()))
            .build();
        let preview = gtk::Button::new();
        preview.add_css_class("p-layout");
        preview.set_focusable(false);
        preview.set_child(Some(&diagram(rows, files)));
        preview.update_property(&[gtk::accessible::Property::Label(name)]);
        let r = radio.clone();
        preview.connect_clicked(move |_| r.set_active(true));
        option.append(&preview);
        option.append(&radio);
        layout.append(&option);
    }
    parent.append(&layout);
    let prefs = gio::Settings::new("org.gnome.desktop.privacy");
    let usage = Ui {
        s: &prefs,
        zh: ui.zh,
    };
    for (key, icon, title, description) in [
        (
            "remember-app-usage",
            "starred-symbolic",
            t("显示最常用的应用", "Show most used apps"),
            t(
                "同时控制系统的应用使用记录",
                "Also controls system app usage history",
            ),
        ),
        (
            "remember-recent-files",
            "document-open-recent-symbolic",
            t(
                "在开始菜单和跳转列表中显示最近打开的项目",
                "Show recently opened items in Start and Jump Lists",
            ),
            t(
                "同时控制系统的最近文件记录",
                "Also controls system recent file history",
            ),
        ),
    ] {
        let card = card(parent);
        usage.toggle(&card, key, icon, title, description);
    }
    link(
        parent,
        "folder-symbolic",
        t("文件夹", "Folders"),
        t(
            "选择在开始菜单电源按钮旁边显示的文件夹",
            "These folders appear on Start next to the Power button",
        ),
        13,
    );
    parent.append(&label(t("相关设置", "Related settings"), "p-caption"));
    link(
        parent,
        "view-more-horizontal-symbolic",
        t("任务栏", "Taskbar"),
        t(
            "任务栏项、系统托盘图标和任务栏行为",
            "Taskbar items, system tray icons and behaviors",
        ),
        11,
    );
}
fn card(parent: &Box) -> Box {
    let b = Box::new(O::Vertical, 0);
    b.add_css_class("p-list");
    b.add_css_class("p-card");
    parent.append(&b);
    b
}
pub(super) fn folders(ui: Ui, parent: &Box) {
    let t = |cn, en| ui.t(cn, en);
    parent.append(&label(
        t(
            "选择在开始菜单电源按钮旁边显示的文件夹。",
            "Choose which folders appear on Start next to the Power button.",
        ),
        "p-note",
    ));
    for (key, icon, title) in [
        ("settings", "emblem-system-symbolic", t("设置", "Settings")),
        (
            "files",
            "folder-open-symbolic",
            t("文件资源管理器", "File Explorer"),
        ),
        (
            "documents",
            "folder-documents-symbolic",
            t("文档", "Documents"),
        ),
        (
            "downloads",
            "folder-download-symbolic",
            t("下载", "Downloads"),
        ),
        ("music", "folder-music-symbolic", t("音乐", "Music")),
        (
            "pictures",
            "folder-pictures-symbolic",
            t("图片", "Pictures"),
        ),
        ("videos", "folder-videos-symbolic", t("视频", "Videos")),
        (
            "network",
            "network-workgroup-symbolic",
            t("网络", "Network"),
        ),
        (
            "home",
            "user-home-symbolic",
            t("个人文件夹", "Personal folder"),
        ),
    ] {
        ui.toggle(&card(parent), &format!("start-show-{key}"), icon, title, "");
    }
}
