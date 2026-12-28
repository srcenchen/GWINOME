mod launcher;
use gtk4::{self as gtk, Box, Button, Label, Orientation as O, gdk, gio, glib, prelude::*};
use launcher::history;
use std::{
    cell::{Cell, RefCell},
    rc::Rc,
};

const HELP: &str =
    "Windows 将根据你所输入的名称，为你打开相应的程序、\n文件夹、文档或 Internet 资源。";
fn image(n: i32) -> gtk::Image {
    let icon = gio::BytesIcon::new(&glib::Bytes::from_static(include_bytes!(
        "../../../../extensions/taskbar/icons/run.svg"
    )));
    let img = gtk::Image::from_gicon(&icon);
    img.set_pixel_size(n);
    img
}
fn row(class: &str, spacing: i32) -> Box {
    let b = Box::new(O::Horizontal, spacing);
    b.add_css_class(class);
    b
}
fn fill(entry: &gtk::Entry, text: &str) {
    entry.set_text(text);
    entry.grab_focus();
    entry.select_region(0, -1);
}
fn browse(button: &Button, window: &gtk::ApplicationWindow, entry: &gtk::Entry) {
    let win = window.downgrade();
    let edit = entry.downgrade();
    let active = Rc::new(RefCell::new(None::<gtk::FileChooserNative>));
    button.connect_clicked(move |_| {
        let Some(w) = win.upgrade() else { return };
        if active.borrow().is_some() {
            return;
        }
        let picker = gtk::FileChooserNative::new(
            Some("浏览"),
            Some(&w),
            gtk::FileChooserAction::Open,
            Some("打开"),
            Some("取消"),
        );
        picker.set_modal(true);
        let _ = picker.set_current_folder(Some(&gio::File::for_path(glib::home_dir())));
        let held = Rc::downgrade(&active);
        let field = edit.clone();
        picker.connect_response(move |dialog, resp| {
            if let Some(e) = field.upgrade() {
                if resp == gtk::ResponseType::Accept
                    && let Some(f) = dialog.file()
                {
                    let path = f
                        .path()
                        .map(|p| p.to_string_lossy().into_owned())
                        .unwrap_or_else(|| f.uri().into());
                    fill(&e, &path);
                } else {
                    e.grab_focus();
                }
            }
            if let Some(slot) = held.upgrade() {
                slot.borrow_mut().take();
            }
        });
        active.replace(Some(picker.clone()));
        picker.show();
    });
}

fn open(app: &gtk::Application) {
    if gio::Settings::new("org.gnome.desktop.lockdown").boolean("disable-command-line") {
        return;
    }
    if let Some(w) = app.active_window() {
        w.present();
        return;
    }
    let window = gtk::ApplicationWindow::builder()
        .application(app)
        .title("运行")
        .default_width(392)
        .resizable(false)
        .build();
    window.add_css_class("winrun");
    let bar = gtk::WindowHandle::new();
    let cap = row("caption", 4);
    cap.append(&image(16));
    let title = Label::new(Some("运行"));
    title.set_hexpand(true);
    title.set_xalign(0.);
    cap.append(&title);
    let close = Button::new();
    close.add_css_class("exit");
    let cross = gtk::Image::from_icon_name("window-close-symbolic");
    cross.set_pixel_size(12);
    close.set_child(Some(&cross));
    close.set_tooltip_text(Some("关闭"));
    close.set_focusable(false);
    cap.append(&close);
    bar.set_child(Some(&cap));
    window.set_titlebar(Some(&bar));
    let body = Box::new(O::Vertical, 0);
    window.set_child(Some(&body));
    let intro = row("intro", 18);
    intro.append(&image(32));
    let help = Label::new(Some(HELP));
    help.set_xalign(0.);
    help.set_justify(gtk::Justification::Left);
    let description = gtk::Stack::builder()
        .transition_type(gtk::StackTransitionType::Crossfade)
        .transition_duration(145)
        .build();
    let warning = Label::new(None);
    warning.set_xalign(0.);
    warning.add_css_class("warning");
    description.add_named(&help, Some("help"));
    description.add_named(&warning, Some("warning"));
    intro.append(&description);
    body.append(&intro);

    let fields = row("fields", 0);
    let caption = Label::with_mnemonic("打开(_O):");
    caption.set_width_request(50);
    caption.set_xalign(0.);
    fields.append(&caption);
    let input = row("input", 0);
    input.set_hexpand(true);
    let entry = gtk::Entry::new();
    entry.set_hexpand(true);
    entry.set_has_frame(false);
    entry.set_max_length(4096);
    entry.set_input_hints(gtk::InputHints::NO_SPELLCHECK | gtk::InputHints::PRIVATE);
    caption.set_mnemonic_widget(Some(&entry));
    input.append(&entry);
    let drop = gtk::MenuButton::builder()
        .icon_name("pan-down-symbolic")
        .tooltip_text("运行历史记录")
        .build();
    drop.add_css_class("arrow");
    input.append(&drop);
    fields.append(&input);
    body.append(&fields);

    let footer = row("footer", 8);
    let ok = Button::with_label("确定");
    ok.add_css_class("confirm");
    ok.set_sensitive(false);
    let cancel = Button::with_label("取消");
    let choose = Button::with_mnemonic("浏览(_B)...");
    let spacer = Box::new(O::Horizontal, 0);
    spacer.set_hexpand(true);
    footer.append(&spacer);
    for button in [&ok, &cancel, &choose] {
        footer.append(button)
    }
    body.append(&footer);
    browse(&choose, &window, &entry);
    for button in [close, cancel] {
        let weak = window.downgrade();
        button.connect_clicked(move |_| {
            if let Some(w) = weak.upgrade() {
                w.close()
            }
        });
    }
    let submit = ok.downgrade();
    let deck = description.clone();
    entry.connect_changed(move |e| {
        if let Some(button) = submit.upgrade() {
            button.set_sensitive(!e.text().trim().is_empty())
        }
        deck.set_visible_child_name("help");
    });
    let weak = window.downgrade();
    let edit = entry.clone();
    ok.connect_clicked(move |_| {
        let Some(w) = weak.upgrade() else { return };
        let cmd = edit.text();
        let text = cmd.trim();
        if text.is_empty() {
            return;
        }
        match launcher::launch(text) {
            Ok(()) => {
                history::update(Some(text));
                w.close();
            }
            Err(msg) => {
                warning.set_text(msg);
                description.set_visible_child_name("warning");
                edit.grab_focus();
                edit.select_region(0, -1);
            }
        }
    });
    let submit = ok.downgrade();
    entry.connect_activate(move |_| {
        if let Some(b) = submit.upgrade().filter(|b| b.is_sensitive()) {
            b.emit_clicked()
        }
    });
    let records = Rc::new(RefCell::new(history::update(None)));
    let pop = gtk::Popover::builder()
        .has_arrow(false)
        .halign(gtk::Align::End)
        .position(gtk::PositionType::Bottom)
        .build();
    pop.add_css_class("runlist");
    let list = Box::new(O::Vertical, 0);
    let scroller = gtk::ScrolledWindow::builder()
        .propagate_natural_height(true)
        .max_content_height(192)
        .width_request(312)
        .hscrollbar_policy(gtk::PolicyType::Never)
        .child(&list)
        .build();
    pop.set_child(Some(&scroller));
    drop.set_popover(Some(&pop));
    let refocus = entry.downgrade();
    pop.connect_closed(move |_| {
        let edit = refocus.clone();
        glib::idle_add_local_once(move || {
            if let Some(e) = edit.upgrade() {
                e.grab_focus_without_selecting();
            }
        });
    });
    let cursor = Rc::new(Cell::new(None::<usize>));
    let at = cursor.clone();
    let lines = records.clone();
    let edit = entry.downgrade();
    pop.connect_show(move |p| {
        p.set_position(if lines.borrow().len() > 2 {
            gtk::PositionType::Top
        } else {
            gtk::PositionType::Bottom
        });
        while let Some(c) = list.first_child() {
            list.remove(&c)
        }
        if lines.borrow().is_empty() {
            let empty = Label::new(Some("暂无运行记录"));
            empty.set_margin_top(10);
            empty.set_margin_bottom(10);
            list.append(&empty);
            return;
        }
        for (i, s) in lines.borrow().iter().enumerate() {
            let label = Label::new(Some(s));
            label.set_xalign(0.);
            label.set_ellipsize(gtk::pango::EllipsizeMode::End);
            let b = Button::builder().child(&label).build();
            let (e, pop, idx, text) = (edit.clone(), p.downgrade(), at.clone(), s.clone());
            b.connect_clicked(move |_| {
                if let Some(p) = pop.upgrade() {
                    p.popdown()
                }
                if let Some(e) = e.upgrade() {
                    fill(&e, &text);
                    idx.set(Some(i))
                }
            });
            list.append(&b);
        }
        let reset = Button::with_label("清除运行记录");
        reset.add_css_class("clear");
        let (e, pop, idx, items) = (edit.clone(), p.downgrade(), at.clone(), lines.clone());
        reset.connect_clicked(move |_| {
            history::clear();
            items.borrow_mut().clear();
            idx.set(None);
            if let Some(p) = pop.upgrade() {
                p.popdown()
            }
            if let Some(e) = e.upgrade() {
                fill(&e, "")
            }
        });
        list.append(&reset);
    });
    let index = cursor.clone();
    entry.connect_changed(move |_| index.set(None));
    let keys = gtk::EventControllerKey::new();
    let field = entry.downgrade();
    let menu = drop.downgrade();
    let (initial, first) = (records.clone(), cursor.clone());
    keys.connect_key_pressed(move |_, key, _, mods| {
        use gdk::Key;
        if key == Key::F4 || key == Key::Down && mods.contains(gdk::ModifierType::ALT_MASK) {
            if let Some(m) = menu.upgrade() {
                m.popup()
            }
            return glib::Propagation::Stop;
        }
        if matches!(key, Key::Up | Key::Down) && !records.borrow().is_empty() {
            let entries = records.borrow();
            let i = if let Some(i) = cursor.get() {
                if key == Key::Up {
                    i.saturating_sub(1)
                } else {
                    (i + 1).min(entries.len() - 1)
                }
            } else {
                0
            };
            if let Some(e) = field.upgrade() {
                fill(&e, &entries[i]);
                cursor.set(Some(i))
            }
            return glib::Propagation::Stop;
        }
        glib::Propagation::Proceed
    });
    entry.add_controller(keys);
    let escape = gtk::EventControllerKey::new();
    let weak = window.downgrade();
    escape.connect_key_pressed(move |_, key, _, _| {
        if key == gdk::Key::Escape {
            if let Some(w) = weak.upgrade() {
                w.close()
            }
            return glib::Propagation::Stop;
        }
        glib::Propagation::Proceed
    });
    window.add_controller(escape);
    window.present();
    fill(
        &entry,
        initial.borrow().first().map(String::as_str).unwrap_or(""),
    );
    if !initial.borrow().is_empty() {
        first.set(Some(0))
    }
}
fn main() -> glib::ExitCode {
    let app = gtk::Application::builder()
        .application_id("local.winbar.Run")
        .build();
    app.connect_startup(|_| {
        let css = gtk::CssProvider::new();
        css.load_from_data(include_str!("launcher/style.css"));
        gtk::style_context_add_provider_for_display(
            &gdk::Display::default().unwrap(),
            &css,
            gtk::STYLE_PROVIDER_PRIORITY_USER + 10,
        );
    });
    app.connect_activate(open);
    app.run()
}
