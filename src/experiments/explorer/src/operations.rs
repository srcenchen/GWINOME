use super::*;
fn platform() -> HashMap<String, glib::Variant> {
    HashMap::new()
}
impl Browser {
    fn message(&self, text: &str) {
        let d = gtk::MessageDialog::builder()
            .transient_for(&self.window)
            .modal(true)
            .text(text)
            .buttons(gtk::ButtonsType::Ok)
            .build();
        d.connect_response(|d, _| d.close());
        d.present();
    }
    fn op(self: &B, name: &'static str, data: glib::Variant) {
        let s = self.clone();
        glib::spawn_future_local(async move {
            let result = async {
                let bus = gio::bus_get_future(gio::BusType::Session).await?;
                bus.call_future(
                    Some("org.gnome.Nautilus"),
                    "/org/gnome/Nautilus/FileOperations2",
                    "org.gnome.Nautilus.FileOperations2",
                    name,
                    Some(&data),
                    None,
                    gio::DBusCallFlags::NONE,
                    -1,
                )
                .await
            }
            .await;
            if let Err(e) = result {
                s.message(e.message());
            }
        });
    }
    pub fn open(self: &B, f: &gio::File) {
        let s = self.clone();
        let file = f.clone();
        f.query_info_async(
            "standard::type",
            gio::FileQueryInfoFlags::NONE,
            glib::Priority::DEFAULT,
            None::<&gio::Cancellable>,
            move |r| match r {
                Ok(info) if info.file_type() == gio::FileType::Directory => s.go(Location(file)),
                Ok(_) => gio::AppInfo::launch_default_for_uri_async(
                    &file.uri(),
                    None::<&gio::AppLaunchContext>,
                    None::<&gio::Cancellable>,
                    move |result| {
                        if let Err(e) = result {
                            s.message(e.message());
                        }
                    },
                ),
                Err(e) => s.message(e.message()),
            },
        );
    }
    fn name_dialog(self: &B, rename: bool) {
        let parent = self.file();
        let file = if rename {
            let files = self.selected();
            if files.len() != 1 {
                return;
            }
            Some(files[0].clone())
        } else {
            None
        };
        let caption = if rename {
            "重命名"
        } else {
            "新建文件夹"
        };
        let d = gtk::Dialog::builder()
            .transient_for(&self.window)
            .modal(true)
            .title(caption)
            .build();
        d.add_button("取消", gtk::ResponseType::Cancel);
        d.add_button("确定", gtk::ResponseType::Ok);
        d.set_default_response(gtk::ResponseType::Ok);
        let e = gtk::Entry::builder()
            .width_chars(38)
            .activates_default(true)
            .margin_top(16)
            .margin_bottom(16)
            .margin_start(16)
            .margin_end(16)
            .build();
        e.set_text(
            &file
                .as_ref()
                .and_then(gio::File::basename)
                .unwrap_or_else(|| "新建文件夹".into())
                .to_string_lossy(),
        );
        d.content_area().append(&e);
        let s = self.clone();
        let entry = e.clone();
        d.connect_response(move |d, r| {
            if r == gtk::ResponseType::Ok {
                let name = entry.text();
                if name.is_empty() || name.contains('/') || matches!(name.as_str(), "." | "..") {
                    s.message("请输入有效的文件名");
                    return;
                }
                if let Some(f) = &file {
                    s.op(
                        "RenameURI",
                        (f.uri().to_string(), name.to_string(), platform()).to_variant(),
                    );
                } else {
                    s.op(
                        "CreateFolder",
                        (parent.uri().to_string(), name.to_string(), platform()).to_variant(),
                    );
                }
            }
            d.close();
        });
        d.present();
        e.grab_focus();
        e.select_region(0, -1);
    }
    fn copy(&self, cut: bool) {
        let files = self.selected();
        if files.is_empty() {
            return;
        }
        let uris: Vec<_> = files.iter().map(|f| f.uri().to_string()).collect();
        self.cut.replace(if cut { uris.clone() } else { vec![] });
        let raw = format!("{}\n{}", if cut { "cut" } else { "copy" }, uris.join("\n"));
        let native = gdk::ContentProvider::for_value(&gdk::FileList::from_array(&files).to_value());
        let special = gdk::ContentProvider::for_bytes(
            "x-special/gnome-copied-files",
            &glib::Bytes::from(raw.as_bytes()),
        );
        let _ = self
            .window
            .clipboard()
            .set_content(Some(&gdk::ContentProvider::new_union(&[special, native])));
    }
    pub fn transfer(self: &B, uris: Vec<String>, cut: bool) {
        let dest = self.file();
        if uris.is_empty() {
            return;
        }
        let method = if cut { "MoveURIs" } else { "CopyURIs" };
        self.op(
            method,
            (uris, dest.uri().to_string(), platform()).to_variant(),
        );
    }
    fn paste(self: &B) {
        let cb = self.window.clipboard();
        let s = self.clone();
        glib::spawn_future_local(async move {
            if let Ok(v) = cb
                .read_value_future(gdk::FileList::static_type(), glib::Priority::DEFAULT)
                .await
                && let Ok(files) = v.get::<gdk::FileList>()
            {
                let uris: Vec<_> = files.files().iter().map(|f| f.uri().to_string()).collect();
                let cut = cb.is_local() && *s.cut.borrow() == uris;
                if cut {
                    s.cut.borrow_mut().clear();
                }
                s.transfer(uris, cut);
            }
        });
    }
    pub fn popup(
        self: &B,
        w: &impl IsA<gtk::Widget>,
        actions: &[(&str, &'static str)],
        where_: Option<(i32, i32)>,
    ) {
        let menu = gtk::Popover::new();
        menu.set_parent(w);
        menu.set_has_arrow(false);
        if let Some((x, y)) = where_ {
            menu.set_pointing_to(Some(&gdk::Rectangle::new(x, y, 1, 1)));
        }
        let items = bx(V, 1, "menu11");
        for (text, cmd) in actions.iter().copied() {
            let b = button("", text, text, 15);
            let s = self.clone();
            let pop = menu.downgrade();
            b.connect_clicked(move |b| {
                if let Some(p) = pop.upgrade() {
                    p.popdown();
                }
                s.command(cmd, b);
            });
            items.append(&b);
        }
        menu.set_child(Some(&items));
        menu.connect_closed(|p| p.unparent());
        menu.popup();
    }
    pub fn command(self: &B, cmd: &str, from: &impl IsA<gtk::Widget>) {
        match cmd {
            "back" => self.history(false),
            "forward" => self.history(true),
            "up" => {
                if let Some(parent) = self.file().parent() {
                    self.go(Location(parent));
                }
            }
            "home" => self.go(Location::home()),
            "refresh" => {
                self.dir.set_file(None::<&gio::File>);
                self.refresh();
            }
            "new" => self.popup(
                from,
                &[
                    ("文件夹     Ctrl+Shift+N", "mkdir"),
                    ("新建标签页     Ctrl+T", "tab"),
                    ("新建窗口     Ctrl+N", "window"),
                ],
                None,
            ),
            "window" => {
                if let Some(a) = self.window.application() {
                    Browser::start(&a, self.location());
                }
            }
            "tab" => self.new_tab(Location::home()),
            "close" => self.close_tab(self.index.get()),
            "next" | "previous" => {
                let n = self.tabs.borrow().len();
                let step = if cmd == "previous" { n - 1 } else { 1 };
                self.index.set((self.index.get() + step) % n);
                self.refresh();
            }
            "new-tab-dir" => {
                if let Some(f) = self.selected().first()
                    && f.query_file_type(gio::FileQueryInfoFlags::NONE, None::<&gio::Cancellable>)
                        == gio::FileType::Directory
                {
                    self.new_tab(Location(f.clone()));
                }
            }
            "open" => {
                if let Some(f) = self.selected().first() {
                    self.open(f);
                }
            }
            "mkdir" => self.name_dialog(false),
            "rename" => self.name_dialog(true),
            "copy" => self.copy(false),
            "cut" => self.copy(true),
            "paste" => self.paste(),
            "share" => {
                let paths: Vec<_> = self
                    .selected()
                    .iter()
                    .map(|f| f.parse_name().to_string())
                    .collect();
                if !paths.is_empty() {
                    self.window.clipboard().set_text(&paths.join("\n"));
                }
            }
            "delete" => {
                let uris: Vec<_> = self
                    .selected()
                    .iter()
                    .map(|f| f.uri().to_string())
                    .filter(|u| !u.starts_with("trash:"))
                    .collect();
                if !uris.is_empty() {
                    self.op("TrashURIs", (uris, platform()).to_variant());
                }
            }
            "undo" => self.op("Undo", (platform(),).to_variant()),
            "redo" => self.op("Redo", (platform(),).to_variant()),
            "sort" => self.popup(
                from,
                &[
                    ("名称", "name"),
                    ("修改日期", "date"),
                    ("类型", "type"),
                    ("大小", "size"),
                    ("反转顺序", "reverse"),
                ],
                None,
            ),
            "name" | "date" | "type" | "size" | "reverse" => {
                if cmd == "reverse" {
                    self.options.reverse.set(!self.options.reverse.get());
                } else {
                    self.options.order.set(match cmd {
                        "date" => 1,
                        "size" => 2,
                        "type" => 3,
                        _ => 0,
                    });
                    self.options.reverse.set(matches!(cmd, "date" | "size"));
                }
                self.sorter.changed(gtk::SorterChange::Different);
            }
            "view" => self.popup(
                from,
                &[
                    ("大图标", "grid"),
                    ("详细信息", "list"),
                    ("隐藏的项目     Ctrl+H", "hidden"),
                    ("详细信息窗格", "detail"),
                ],
                None,
            ),
            "list" => self.set_view(false),
            "grid" => self.set_view(true),
            "hidden" => {
                self.options.hidden.set(!self.options.hidden.get());
                self.filter.changed(gtk::FilterChange::Different);
            }
            "detail" => {
                self.detail.set_visible(!self.detail.is_visible());
                self.update_status();
            }
            "more" => self.popup(
                from,
                &[
                    ("全选     Ctrl+A", "all"),
                    ("取消选择", "none"),
                    ("在终端中打开", "terminal"),
                    ("使用系统文件管理器打开", "nautilus"),
                ],
                None,
            ),
            "all" => {
                self.selection.select_all();
            }
            "none" => {
                self.selection.unselect_all();
            }
            "path" => self.edit_path(),
            "search" => {
                self.search.grab_focus();
                self.search.select_region(0, -1);
            }
            "nautilus" => {
                let _ = std::process::Command::new("nautilus")
                    .arg("--new-window")
                    .arg(self.file().uri())
                    .spawn();
            }
            "terminal" => {
                let dir = self.file().path().unwrap_or_else(glib::home_dir);
                let _ = std::process::Command::new("ptyxis")
                    .arg("--new-window")
                    .arg("--working-directory")
                    .arg(dir)
                    .spawn();
            }
            _ => {}
        }
    }
    pub fn keys(self: &B) {
        let key = gtk::EventControllerKey::new();
        key.set_propagation_phase(gtk::PropagationPhase::Capture);
        let s = self.clone();
        key.connect_key_pressed(move |_, k, _, mods| {
            use gdk::{Key as K, ModifierType as M};
            let ctrl = mods.contains(M::CONTROL_MASK);
            let alt = mods.contains(M::ALT_MASK);
            let shift = mods.contains(M::SHIFT_MASK);
            let editing = s.path.has_focus()
                || s.search.has_focus()
                || gtk::prelude::GtkWindowExt::focus(&s.window)
                    .is_some_and(|w| w.is::<gtk::Text>() || w.is::<gtk::Entry>());
            if k == K::Escape {
                s.address.set_visible_child_name("breadcrumbs");
                s.search.set_text("");
                s.selection.unselect_all();
                gtk::prelude::GtkWindowExt::set_focus(&s.window, None::<&gtk::Widget>);
                return glib::Propagation::Stop;
            }
            let cmd = if alt {
                match k {
                    K::Left => "back",
                    K::Right => "forward",
                    K::Up => "up",
                    K::Home => "home",
                    K::d => "path",
                    _ => "",
                }
            } else if ctrl {
                match k.to_lower() {
                    K::l => "path",
                    K::t => "tab",
                    K::w => "close",
                    K::ISO_Left_Tab => "previous",
                    K::Tab if shift => "previous",
                    K::Tab => "next",
                    K::n if shift => "mkdir",
                    K::n => "window",
                    K::f => "search",
                    K::h => "hidden",
                    K::r => "refresh",
                    _ if editing => "",
                    K::a => "all",
                    K::c => "copy",
                    K::x => "cut",
                    K::v => "paste",
                    K::z if shift => "redo",
                    K::z => "undo",
                    K::y => "redo",
                    _ => "",
                }
            } else if !editing {
                match k {
                    K::BackSpace => "back",
                    K::F2 => "rename",
                    K::F3 => "search",
                    K::Delete => "delete",
                    K::F5 => "refresh",
                    _ => "",
                }
            } else {
                ""
            };
            if cmd.is_empty() {
                return glib::Propagation::Proceed;
            }
            s.command(cmd, &s.body);
            glib::Propagation::Stop
        });
        self.window.add_controller(key);
    }
}
