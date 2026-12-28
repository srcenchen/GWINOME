// SPDX-License-Identifier: GPL-2.0-or-later
//! Match the SNI Id keys used during drag-and-drop in extensions/taskbar/bar/tray.js.
//! No polling. A later owner or registration change supersedes in-flight reads.
use super::*;
use std::{cell::Cell, collections::HashMap, rc::Rc};
const EXT: &str = "org.gnome.Shell.Extensions.Winbar.Tray";
const OBJECT: &str = "/org/gnome/Shell/Extensions/WinbarTray";
const WATCH: &str = "org.kde.StatusNotifierWatcher";
const PATH: &str = "/StatusNotifierWatcher";
const ITEM: &str = "org.kde.StatusNotifierItem";
const PROPERTIES: &str = "org.freedesktop.DBus.Properties";
const PINS: &str = "tray-pinned";
const ORDER: &str = "tray-hidden-order";
fn address(service: &str) -> Option<(&str, &str)> {
    let (bus, path) = service
        .find('/')
        .map_or((service, "/StatusNotifierItem"), |n| service.split_at(n));
    if gio::dbus_is_name(bus) && glib::Variant::is_object_path(path) {
        Some((bus, path))
    } else {
        None
    }
}
fn ordered(values: &[String], name: &str, add: bool) -> Vec<String> {
    let mut a: Vec<_> = values
        .iter()
        .filter(|v| v.as_str() != name)
        .cloned()
        .collect();
    if add {
        a.push(name.to_string());
    }
    a
}
fn pinned(p: &gio::Settings, id: &str) -> bool {
    p.strv(PINS).iter().any(|k| k.as_str() == id)
}
fn item_switch(
    ui: Ui,
    parent: &Box,
    id: String,
    title: &str,
    icon: &str,
    texture: Option<gtk::gdk::Texture>,
) {
    let line = row(parent, icon, title, "");
    if let Some(tex) = texture
        && let Some(pic) = line.first_child().and_downcast::<Image>()
    {
        pic.set_paintable(Some(&tex));
    }
    let s = ui.s;
    let toggle = ui.switch(&line, title, pinned(s, &id));
    toggle.set_sensitive(s.is_writable(PINS) && s.is_writable(ORDER));
    let key = id.clone();
    let w = toggle.downgrade();
    let handle = s.connect_changed(Some(PINS), move |state, _| {
        if let Some(btn) = w.upgrade() {
            btn.set_active(pinned(state, &key));
        }
    });
    let handle = Cell::new(Some(handle));
    let prefs = s.clone();
    toggle.connect_destroy(move |_| {
        if let Some(h) = handle.take() {
            prefs.disconnect(h);
        }
    });
    let s = s.clone();
    toggle.connect_active_notify(move |btn| {
        let state = btn.is_active();
        if pinned(&s, &id) == state {
            return;
        }
        // Commit both order lists together, without delaying other live controls.
        let Some(schema) = s.settings_schema() else {
            return;
        };
        let edit = gio::Settings::new_full(&schema, None::<&gio::SettingsBackend>, None);
        edit.delay();
        for (key, include) in [(PINS, state), (ORDER, !state)] {
            let before: Vec<_> = edit.strv(key).iter().map(|k| k.to_string()).collect();
            let after = ordered(&before, &id, include);
            if edit.set_strv(key, after).is_err() {
                edit.revert();
                btn.set_active(pinned(&s, &id));
                return;
            }
        }
        edit.apply();
    });
}
type Props = HashMap<String, glib::Variant>;
fn text<'a>(props: &'a Props, key: &str) -> &'a str {
    props.get(key).and_then(|v| v.str()).unwrap_or("")
}
fn pixmap(props: &Props) -> Option<gtk::gdk::Texture> {
    let pics = props.get("IconPixmap")?;
    if pics.type_().as_str() != "a(iiay)" {
        return None;
    }
    let mut best = None;
    let mut dist = i32::MAX;
    for i in 0..pics.n_children().min(64) {
        let entry = pics.child_value(i);
        let (w, h) = (
            entry.child_value(0).get::<i32>()?,
            entry.child_value(1).get::<i32>()?,
        );
        if !(1..=256).contains(&w) || !(1..=256).contains(&h) {
            continue;
        }
        let score = (w.max(h) - 36).abs();
        let data = entry.child_value(2);
        if score >= dist || data.size() != (w * h * 4) as usize {
            continue;
        }
        let bytes = data.data_as_bytes();
        best = Some(
            gtk::gdk::MemoryTexture::new(
                w,
                h,
                gtk::gdk::MemoryFormat::A8r8g8b8,
                &bytes,
                w as usize * 4,
            )
            .upcast(),
        );
        dist = score;
    }
    best
}

async fn read(
    conn: &gio::DBusConnection,
    name: &str,
    path: &str,
    method: &str,
    params: glib::Variant,
    ty: &str,
) -> Option<glib::Variant> {
    conn.call_future(
        Some(name),
        path,
        PROPERTIES,
        method,
        Some(&params),
        Some(glib::VariantTy::new(ty).ok()?),
        gio::DBusCallFlags::NO_AUTO_START,
        1200,
    )
    .await
    .ok()
}
async fn load(
    conn: gio::DBusConnection,
    container: glib::WeakRef<Box>,
    serial: Rc<Cell<u64>>,
    ticket: u64,
    prefs: gio::Settings,
    zh: bool,
) {
    let shell = conn
        .call_future(
            Some("org.gnome.Shell"),
            OBJECT,
            EXT,
            "Items",
            None,
            Some(glib::VariantTy::new("(a(ss))").unwrap()),
            gio::DBusCallFlags::NO_AUTO_START,
            1200,
        )
        .await;
    let items = if let Some(rows) = shell
        .ok()
        .and_then(|v| v.child_value(0).get::<Vec<(String, String)>>())
    {
        rows.into_iter().map(|(b, p)| b + &p).collect()
    } else {
        read(
            &conn,
            WATCH,
            PATH,
            "Get",
            (WATCH, "RegisteredStatusNotifierItems").to_variant(),
            "(v)",
        )
        .await
        .and_then(|v| v.child_value(0).as_variant()?.get::<Vec<String>>())
        .unwrap_or_default()
    };
    if serial.get() != ticket || container.upgrade().is_none() {
        return;
    }
    let mut names = std::collections::BTreeSet::new();
    let mut rendered = Vec::new();
    let mut requests = Vec::new();
    for item in items.iter().take(128) {
        if let Some((bus, path)) = address(item) {
            requests.push(conn.call_future(
                Some(bus),
                path,
                PROPERTIES,
                "GetAll",
                Some(&(ITEM,).to_variant()),
                Some(glib::VariantTy::new("(a{sv})").unwrap()),
                gio::DBusCallFlags::NO_AUTO_START,
                1200,
            ));
        }
    }
    // Spawn all requests on GTK's context so a slow application cannot block others.
    let mut jobs = Vec::new();
    for request in requests {
        jobs.push(glib::MainContext::default().spawn_local(request));
    }
    for job in jobs {
        let Ok(Ok(v)) = job.await else {
            continue;
        };
        if serial.get() != ticket || container.upgrade().is_none() {
            return;
        }
        let Some(props) = v.child_value(0).get::<Props>() else {
            continue;
        };
        let id = text(&props, "Id");
        if id.is_empty() || id.len() > 1024 || !names.insert(id.to_string()) {
            continue;
        }
        let name = text(&props, "Title").trim();
        let name = if name.is_empty() { id } else { name };
        let name = name
            .chars()
            .filter(|x| !x.is_control())
            .take(70)
            .collect::<String>();
        let icon = text(&props, "IconName");
        let theme = gtk::IconTheme::for_display(&gtk::gdk::Display::default().unwrap());
        let found = !icon.is_empty() && !icon.contains('/') && theme.has_icon(icon);
        let art = if found { None } else { pixmap(&props) };
        let alias = if found {
            icon
        } else {
            "application-x-executable-symbolic"
        };
        rendered.push((format!("sni:{id}"), name, alias.to_string(), art));
    }
    if serial.get() != ticket {
        return;
    }
    let Some(parent) = container.upgrade() else {
        return;
    };
    let ui = Ui { s: &prefs, zh };
    while let Some(child) = parent.first_child() {
        parent.remove(&child);
    }
    if std::env::var_os("WIN_SETTINGS_DEPTH_TRACE").is_some() {
        eprintln!("TRAY rows {}", rendered.len());
    }
    for (id, name, icon, pix) in rendered {
        item_switch(ui, &parent, id, &name, &icon, pix);
    }
}
pub(super) fn install(ui: Ui, parent: &Box) {
    item_switch(
        ui,
        parent,
        "input".into(),
        ui.t("输入法设置", "Input method settings"),
        "input-keyboard-symbolic",
        None,
    );
    item_switch(
        ui,
        parent,
        "extensions".into(),
        ui.t("扩展", "Extensions"),
        "application-x-addon-symbolic",
        None,
    );
    let children = Box::new(O::Vertical, 0);
    parent.append(&children);
    let parent = &children;
    let Some(bus) = gio::Application::default().and_then(|a| a.dbus_connection()) else {
        return;
    };
    let pending = Rc::new(Cell::new(0_u64));
    let host = parent.downgrade();
    let (prefs, zh) = (ui.s.clone(), ui.zh);
    let conn = bus.clone();
    let refresh = Rc::new(move || {
        let ticket = pending.get() + 1;
        pending.set(ticket);
        glib::MainContext::default().spawn_local(load(
            conn.clone(),
            host.clone(),
            pending.clone(),
            ticket,
            prefs.clone(),
            zh,
        ));
    });
    let r = refresh.clone();
    let shell = bus.subscribe_to_signal(
        Some("org.gnome.Shell"),
        Some(EXT),
        Some("Changed"),
        Some(OBJECT),
        None,
        gio::DBusSignalFlags::NONE,
        move |_| r(),
    );
    let r = refresh.clone();
    let events = bus.subscribe_to_signal(
        Some(WATCH),
        Some(WATCH),
        None,
        Some(PATH),
        None,
        gio::DBusSignalFlags::NONE,
        move |ev| {
            if matches!(
                ev.signal_name,
                "StatusNotifierItemRegistered" | "StatusNotifierItemUnregistered"
            ) {
                r();
            }
        },
    );
    let r = refresh.clone();
    let owners = bus.subscribe_to_signal(
        Some("org.freedesktop.DBus"),
        Some("org.freedesktop.DBus"),
        Some("NameOwnerChanged"),
        Some("/org/freedesktop/DBus"),
        Some(WATCH),
        gio::DBusSignalFlags::NONE,
        move |_| r(),
    );
    // RAII subscriptions disconnect with this GTK page.
    parent.connect_destroy(move |_| {
        let _ = (&events, &owners, &shell);
    });
    refresh();
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn paths() {
        assert_eq!(address(":1.92"), Some((":1.92", "/StatusNotifierItem")));
        assert_eq!(
            address("org.example.app/Item"),
            Some(("org.example.app", "/Item"))
        );
        assert_eq!(address("/StatusNotifierItem"), None);
        assert_eq!(address("bad/example"), None);
    }
    #[test]
    fn keep_other_icons() {
        let before = vec!["b".into(), "a".into(), "a".into(), "c".into()];
        assert_eq!(ordered(&before, "a", true), ["b", "c", "a"]);
        assert_eq!(ordered(&before, "a", false), ["b", "c"]);
        assert_eq!(ordered(&before, "new", false), before);
    }
}
