// SPDX-License-Identifier: GPL-2.0-or-later
//! Live mouse controls in the native Settings navigation view.
use super::{Align, Box, O, Ui, fold, image, label};
use gtk4::{
    self as gtk, gio,
    glib::translate::{Borrowed, from_glib_borrow},
    prelude::*,
};
use std::{cell::RefCell, f64::consts::PI, rc::Rc};

unsafe extern "C" {
    fn win_point_choices(drop: *mut gtk::ffi::GtkDropDown);
}
fn glyph(id: u8) -> gtk::DrawingArea {
    let w = gtk::DrawingArea::new();
    w.set_content_width(22);
    w.set_content_height(20);
    w.set_valign(Align::Center);
    w.set_halign(Align::Center);
    w.set_draw_func(move |w, c, _, _| {
        let col = w.style_context().color();
        c.set_source_rgb(col.red().into(), col.green().into(), col.blue().into());
        c.set_line_width(1.18);
        c.set_line_cap(gtk::cairo::LineCap::Round);
        c.set_line_join(gtk::cairo::LineJoin::Round);
        let line = |x, y, a, b| {
            c.move_to(x, y);
            c.line_to(a, b);
        };
        let pointer = |x: f64, y: f64| {
            c.move_to(x, y);
            for (dx, dy) in [
                (0., 11.4),
                (2.6, 8.8),
                (4.9, 13.2),
                (7., 12.2),
                (4.8, 8.),
                (8.9, 8.),
            ] {
                c.line_to(x + dx, y + dy);
            }
            c.close_path();
        };
        match id {
            0 => {
                c.move_to(5., 13.3);
                c.line_to(5., 4.8);
                c.arc(8.7, 4.8, 3.7, PI, PI * 1.5);
                c.line_to(13.3, 1.1);
                c.arc(13.3, 4.8, 3.7, -PI / 2., 0.);
                c.line_to(17., 13.3);
                c.arc(11., 13.3, 6., 0., PI);
                line(11., 1.3, 11., 7.);
            }
            1 => {
                pointer(2.4, 3.6);
                line(11., 6.5, 18.5, 6.5);
                line(13.5, 10., 21., 10.);
                line(12., 13.5, 16.5, 13.5);
            }
            _ => {
                pointer(9.5, 6.);
                c.new_sub_path();
                c.arc(9.5, 6., 3.8, 2.02, 5.83);
                line(9.5, 0.5, 9.5, 2.);
                line(3.4, 6., 5.4, 6.);
            }
        };
        let _ = c.stroke();
    });
    w
}

fn card(body: &Box, id: Option<u8>, title: &str) -> Box {
    let row = Box::new(O::Horizontal, 20);
    row.add_css_class("pt-line");
    row.add_css_class("p-card");
    let h = Box::new(O::Horizontal, 20);
    if let Some(id) = id {
        h.append(&glyph(id));
    }
    let title = label(title, "name");
    title.set_hexpand(true);
    h.append(&title);
    h.set_hexpand(true);
    row.append(&h);
    body.append(&row);
    row
}
fn choice(s: &gio::Settings, key: &str, name: &str, values: [&str; 2], w: i32) -> gtk::DropDown {
    let d = gtk::DropDown::from_strings(&values);
    d.update_property(&[gtk::accessible::Property::Label(name)]);
    d.set_size_request(w, -1);
    d.set_valign(Align::Center);
    d.add_css_class("pt-choice");
    unsafe { win_point_choices(d.as_ptr()) };
    s.bind(key, &d, "selected")
        .mapping(|v, _| Some(u32::from(v.get::<bool>()?).to_value()))
        .set_mapping(|v, _| match v.get::<u32>().ok()? {
            0 => Some(false.to_variant()),
            1 => Some(true.to_variant()),
            _ => None,
        })
        .build();
    d
}
fn link(body: &Box, button: &gtk::Button, title: &str, note: &str) {
    button.add_css_class("p-link");
    let group = Box::new(O::Horizontal, 12);
    group.append(&super::content(title, note));
    group.append(&image("go-next-symbolic", 14));
    button.set_child(Some(&group));
    button.update_property(&[
        gtk::accessible::Property::Label(title),
        gtk::accessible::Property::Description(note),
    ]);
    body.append(button);
}
fn adaptive(
    view: &gtk::ScrolledWindow,
    row: &Box,
    w: &impl IsA<gtk::Widget>,
    width: i32,
    threshold: f64,
) {
    let row = row.downgrade();
    let w = w.as_ref().downgrade();
    let previous = std::cell::Cell::new(false);
    view.hadjustment().connect_page_size_notify(move |adj| {
        let (Some(r), Some(w)) = (row.upgrade(), w.upgrade()) else {
            return;
        };
        let compact =
            adj.page_size() < threshold * (w.settings().gtk_xft_dpi() as f64 / 98304.).max(1.);
        // The notification runs *inside* GtkViewport::size_allocate.
        // Reflow after it returns so the compositor never snapshots a row
        // whose allocation we just invalidated. Keep the same GTK controls.
        if previous.replace(compact) == compact {
            return;
        }
        gtk::glib::idle_add_local_once(move || {
            r.set_orientation(if compact { O::Vertical } else { O::Horizontal });
            r.set_spacing(if compact { 5 } else { 20 });
            w.set_width_request(if compact { -1 } else { width });
            if compact {
                r.add_css_class("compact");
            } else {
                r.remove_css_class("compact");
            }
        });
    });
}
// Windows uses 10 for a neutral pointer on its 1..20 scale. Leave
// externally written fractions untouched until the user moves the thumb.
fn speed_unit(v: f64) -> f64 {
    10. + v.clamp(-1., 1.) * if v < 0. { 9. } else { 10. }
}
fn pointer_speed(unit: f64) -> f64 {
    (unit.clamp(1., 20.) - 10.) / if unit < 10. { 9. } else { 10. }
}

fn precise(s: &gio::Settings, switch: &gtk::Switch) {
    // "adaptive" and per-device custom curves must survive an off/on cycle.
    // A newly opened page with a flat profile uses the driver's default.
    let saved = Rc::new(RefCell::new(String::from("default")));
    let remember = saved.clone();
    s.bind("accel-profile", switch, "active")
        .mapping(move |v, _| {
            let name = v.str()?;
            if name != "flat" {
                remember.replace(name.to_string());
            }
            Some((name != "flat").to_value())
        })
        .set_mapping(move |v, _| {
            Some(if v.get::<bool>().ok()? {
                saved.borrow().to_variant()
            } else {
                "flat".to_variant()
            })
        })
        .build();
}

// The bundled cursor contains these physical Xcursor sizes. An arbitrary
// external value is displayed verbatim and never quantized on page entry.
const SIZES: [i32; 14] = [16, 20, 24, 28, 32, 36, 40, 44, 48, 56, 64, 72, 80, 96];
fn size_selector(settings: &gio::Settings, title: &str) -> gtk::DropDown {
    let names: Vec<_> = SIZES.iter().map(|s| format!("{s} px")).collect();
    let list = gtk::StringList::new(&names.iter().map(String::as_str).collect::<Vec<_>>());
    let d = gtk::DropDown::new(Some(list.clone()), None::<gtk::Expression>);
    d.set_size_request(130, -1);
    d.set_valign(Align::Center);
    d.add_css_class("pt-choice");
    unsafe { win_point_choices(d.as_ptr()) };
    d.update_property(&[gtk::accessible::Property::Label(title)]);
    let extra = Rc::new(std::cell::Cell::new(None::<i32>));
    let special = extra.clone();
    settings
        .bind("cursor-size", &d, "selected")
        .mapping(move |v, _| {
            let value = v.get::<i32>()?;
            if let Some(i) = SIZES.iter().position(|s| *s == value) {
                return Some((i as u32).to_value());
            }
            let n = SIZES.len() as u32;
            special.set(Some(value));
            list.splice(n, list.n_items() - n, &[&format!("{value} px")]);
            Some(n.to_value())
        })
        .set_mapping(move |v, _| {
            let i = v.get::<u32>().ok()? as usize;
            let px = if i == SIZES.len() {
                extra.get()?
            } else {
                *SIZES.get(i)?
            };
            Some(px.to_variant())
        })
        .build();
    d
}

/// Called on GTK's main thread by pt_setup with live template objects.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn win_mouse_page(
    view: *mut gtk::ffi::GtkScrolledWindow,
    advanced: *mut gtk::ffi::GtkButton,
    test: *mut gtk::ffi::GtkButton,
    settings: *mut gio::ffi::GSettings,
    chinese: i32,
) {
    unsafe { gtk::set_initialized() };
    let view: Borrowed<gtk::ScrolledWindow> = unsafe { from_glib_borrow(view) };
    let advanced: Borrowed<gtk::Button> = unsafe { from_glib_borrow(advanced) };
    let test: Borrowed<gtk::Button> = unsafe { from_glib_borrow(test) };
    let s: Borrowed<gio::Settings> = unsafe { from_glib_borrow(settings) };
    let ui = Ui {
        s: &s,
        zh: chinese != 0,
    };
    let t = |zh, en| ui.t(zh, en);
    let body = Box::new(O::Vertical, 3);
    body.add_css_class("personal");
    body.add_css_class("point");
    body.set_valign(Align::Start);
    view.set_policy(gtk::PolicyType::External, gtk::PolicyType::Automatic);
    view.set_child(Some(&body));

    let name = t("主鼠标按钮", "Primary mouse button");
    let primary = choice(
        &s,
        "left-handed",
        name,
        [t("左", "Left"), t("右", "Right")],
        130,
    );
    let line = card(&body, Some(0), name);
    line.append(&primary);
    adaptive(&view, &line, &primary, 130, 305.);

    let name = t("鼠标指针速度", "Mouse pointer speed");
    let line = card(&body, Some(1), name);
    let adj = gtk::Adjustment::new(10., 1., 20., 1., 2., 0.);
    let scale = gtk::Scale::new(O::Horizontal, Some(&adj));
    scale.add_css_class("pt-speed");
    scale.set_size_request(268, -1);
    scale.set_valign(Align::Center);
    scale.set_draw_value(false);
    scale.update_property(&[gtk::accessible::Property::Label(name)]);
    scale.set_round_digits(0);
    s.bind("speed", &adj, "value")
        .mapping(|v, _| Some(speed_unit(v.get::<f64>()?).to_value()))
        .set_mapping(|v, _| Some(pointer_speed(v.get::<f64>().ok()?).to_variant()))
        .build();
    s.bind_writable("speed", &scale, "sensitive", false);
    let update = |w: &gtk::Scale| {
        let v = w.value().round().to_string();
        w.set_tooltip_text(Some(&v));
        w.update_property(&[gtk::accessible::Property::ValueText(&v)]);
    };
    update(&scale);
    scale.connect_value_changed(update);
    line.append(&scale);
    adaptive(&view, &line, &scale, 268, 537.);

    let name = t("提高指针精确度", "Enhance pointer precision");
    let line = card(&body, Some(2), name);
    line.set_spacing(12);
    let toggle = ui.switch(&line, name, s.string("accel-profile") != "flat");
    toggle.set_tooltip_text(Some(t(
        "移动得越快，指针加速越明显",
        "Accelerate the pointer when you move faster",
    )));
    precise(&s, &toggle);

    body.append(&label(t("滚动", "Scrolling"), "pt-section"));
    let name = t("滚动方向", "Scrolling direction");
    let line = card(&body, None, name);
    let direction = choice(
        &s,
        "natural-scroll",
        name,
        [
            t("向下滚动时向下移动", "Down motion scrolls down"),
            t("向下滚动时向上移动", "Down motion scrolls up"),
        ],
        215,
    );
    line.append(&direction);
    adaptive(&view, &line, &direction, 215, 442.);

    body.append(&label(t("相关设置", "Related settings"), "pt-section"));
    let related = fold(&body, t("鼠标指针", "Mouse pointer"), "", false);
    let other = gio::Settings::new("org.gnome.desktop.interface");
    let name = t("大小", "Size");
    let size = super::row(&related, "", name, "");
    let sizes = size_selector(&other, name);
    size.append(&sizes);
    adaptive(&view, &size, &sizes, 130, 409.);
    let name = t(
        "按 Ctrl 键时显示指针的位置",
        "Show location of pointer when I press the Ctrl key",
    );
    let locate = super::row(&related, "", name, "");
    let control = ui.switch(&locate, name, other.boolean("locate-pointer"));
    other.bind("locate-pointer", &control, "active").build();
    link(
        &body,
        &advanced,
        t("其他鼠标设置", "Additional mouse settings"),
        t("鼠标、触摸板和指点杆", "Mouse, touchpad and pointing stick"),
    );
    link(&body, &test, t("测试鼠标设置", "Test mouse settings"), "");
    if std::env::var_os("WIN_SETTINGS_DEPTH_TRACE").is_some() {
        eprintln!("POINT mounted");
        primary.connect_selected_notify(|w| eprintln!("POINT primary {}", w.selected()));
        direction.connect_selected_notify(|w| eprintln!("POINT direction {}", w.selected()));
        scale.connect_value_changed(|w| eprintln!("POINT speed {:.5}", w.value()));
        toggle.connect_active_notify(|w| eprintln!("POINT acceleration {}", w.is_active()));
        sizes.connect_selected_notify(|w| eprintln!("POINT size {}", w.selected()));
        control.connect_active_notify(|w| eprintln!("POINT locate {}", w.is_active()));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn preserve_speed() {
        for i in -1000..=1000 {
            let v = i as f64 / 1000.;
            assert!((pointer_speed(speed_unit(v)) - v).abs() < 1e-10);
        }
    }
    #[test]
    fn endpoints() {
        assert_eq!(speed_unit(-1.), 1.);
        assert_eq!(speed_unit(0.), 10.);
        assert_eq!(speed_unit(1.), 20.);
        for i in 1..=20 {
            assert!((speed_unit(pointer_speed(i as f64)) - i as f64).abs() < 1e-10);
        }
        assert!(SIZES.windows(2).all(|pair| pair[0] < pair[1]));
    }
}
