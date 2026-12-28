use super::*;
use glib::UserDirectory as D;
fn link(browser: &B, parent: &gtk::Box, ico: &str, title: &str, dest: Location, pinned: bool) {
    let b = button(ico, "", title, 19);
    let r = row(ico, "", 19);
    let t = label(title, "");
    t.set_hexpand(true);
    t.set_max_width_chars(15);
    t.set_ellipsize(gtk::pango::EllipsizeMode::End);
    r.append(&t);
    if pinned {
        r.append(&icon("pin-nav", 13));
    }
    b.set_child(Some(&r));
    b.add_css_class("place");
    if browser.location() == dest {
        b.add_css_class("current");
    }
    let s = browser.clone();
    b.connect_clicked(move |_| s.go(dest.clone()));
    parent.append(&b);
}
fn mime(info: &gio::FileInfo) -> String {
    if info.file_type() == gio::FileType::Directory {
        return "文件夹".into();
    }
    info.content_type()
        .map(|t| match t.as_str() {
            "application/x-zerosize" if info.display_name().ends_with(".txt") => "文本文档".into(),
            "application/x-zerosize" => "空文件".into(),
            "application/x-desktop" => "应用程序快捷方式".into(),
            "application/x-7z-compressed" => "7Z 压缩文件".into(),
            "application/x-rar" | "application/vnd.rar" => "RAR 压缩文件".into(),
            "video/mp4" => "MP4 视频".into(),
            "audio/mpeg" => "MP3 音频".into(),
            "text/plain" => "文本文档".into(),
            "text/csv" => "CSV 文件".into(),
            "image/png" => "PNG 图片".into(),
            "image/jpeg" => "JPEG 图片".into(),
            "image/svg+xml" => "SVG 图像".into(),
            "image/webp" => "WebP 图片".into(),
            "application/zip" => "压缩文件夹".into(),
            "application/pdf" => "PDF 文档".into(),
            "application/json" => "JSON 文件".into(),
            "text/markdown" => "Markdown 文档".into(),
            "text/html" => "HTML 文档".into(),
            "application/x-executable" => "应用程序".into(),
            "application/octet-stream" => "文件".into(),
            _ => gio::content_type_get_description(&t).to_string(),
        })
        .unwrap_or_default()
}
fn file_icon(info: &gio::FileInfo, n: i32) -> gtk::Image {
    if info.file_type() == gio::FileType::Directory {
        return icon("folder", n);
    }
    if let Some(g) = info.icon() {
        let im = gtk::Image::from_gicon(&g);
        im.set_pixel_size(n);
        im
    } else {
        icon("file-unknown", n)
    }
}
fn cell(info: &gio::FileInfo, field: usize) -> gtk::Box {
    let isgrid = field == 4;
    let b = bx(
        if isgrid { V } else { H },
        if isgrid { 4 } else { 8 },
        if isgrid { "tile" } else { "cell" },
    );
    let text = match field {
        0 | 4 => {
            b.append(&file_icon(info, if isgrid { 64 } else { 18 }));
            info.display_name().to_string()
        }
        1 => info
            .modification_date_time()
            .and_then(|d| d.to_local().ok())
            .and_then(|d| d.format("%Y/%m/%d  %H:%M").ok())
            .map(|s| s.to_string())
            .unwrap_or_default(),
        2 => mime(info),
        3 if info.file_type() != gio::FileType::Directory => {
            format!("{} KB", (info.size() + 1023) / 1024)
        }
        _ => String::new(),
    };
    let t = label(
        &text,
        if field > 0 && field < 4 {
            "secondary"
        } else {
            "filename"
        },
    );
    t.set_ellipsize(gtk::pango::EllipsizeMode::End);
    t.set_hexpand(true);
    if isgrid {
        t.set_max_width_chars(15);
        t.set_xalign(0.5);
        t.set_wrap(true);
        t.set_wrap_mode(gtk::pango::WrapMode::Char);
        t.set_lines(2);
    }
    if field == 3 {
        t.set_xalign(1.0);
    }
    b.set_tooltip_text(Some(&info.display_name()));
    b.append(&t);
    b
}
impl Browser {
    pub fn places(self: &B) {
        clear(&self.sidebar);
        let home = glib::home_dir();
        link(
            self,
            &self.sidebar,
            "home",
            "主文件夹",
            Location::home(),
            false,
        );
        self.sidebar.append(&gtk::Separator::new(H));
        let dirs = [
            (D::Desktop, "桌面", "desktop"),
            (D::Downloads, "下载", "downloads"),
            (D::Documents, "文档", "documents"),
            (D::Pictures, "图片", "pictures"),
            (D::Music, "音乐", "music"),
            (D::Videos, "视频", "videos"),
        ];
        for (d, name, sym) in dirs {
            let path = glib::user_special_dir(d).unwrap_or_else(|| home.join(name));
            link(
                self,
                &self.sidebar,
                sym,
                name,
                Location(gio::File::for_path(path)),
                true,
            );
        }
        self.sidebar.append(&gtk::Separator::new(H));
        link(
            self,
            &self.sidebar,
            "network",
            "网络",
            Location(gio::File::for_uri("network:///")),
            false,
        );
        link(
            self,
            &self.sidebar,
            "recycle-bin-empty",
            "回收站",
            Location(gio::File::for_uri("trash:///")),
            false,
        );
    }
    fn factory(self: &B, column: usize) -> gtk::SignalListItemFactory {
        let factory = gtk::SignalListItemFactory::new();
        let weak = Rc::downgrade(self);
        factory.connect_bind(move |_, it| {
            let it = it.downcast_ref::<gtk::ListItem>().unwrap();
            let Some(info) = it.item().and_downcast::<gio::FileInfo>() else {
                return;
            };
            let b = cell(&info, column);
            let right = gtk::GestureClick::new();
            right.set_button(3);
            let weak = weak.clone();
            let pos = it.downgrade();
            right.connect_pressed(move |g, _, x, y| {
                let (Some(s), Some(item), Some(w)) = (weak.upgrade(), pos.upgrade(), g.widget())
                else {
                    return;
                };
                if !s.selection.is_selected(item.position()) {
                    s.selection.select_item(item.position(), true);
                }
                g.set_state(gtk::EventSequenceState::Claimed);
                s.popup(
                    &w,
                    &[
                        ("打开", "open"),
                        ("在新标签页中打开", "new-tab-dir"),
                        ("剪切", "cut"),
                        ("复制", "copy"),
                        ("重命名", "rename"),
                        ("复制文件位置", "share"),
                        ("移到回收站", "delete"),
                        ("属性", "detail"),
                    ],
                    Some((x as i32, y as i32)),
                );
            });
            b.add_controller(right);
            it.set_child(Some(&b));
        });
        factory
    }
    pub fn build_views(self: &B) {
        let list = gtk::ColumnView::new(Some(self.selection.clone()));
        list.set_show_column_separators(false);
        list.set_show_row_separators(false);
        for (i, (t, w)) in [
            ("名称", 315),
            ("修改日期", 182),
            ("类型", 142),
            ("大小", 104),
        ]
        .iter()
        .enumerate()
        {
            let c = gtk::ColumnViewColumn::new(Some(t), Some(self.factory(i)));
            c.set_expand(i == 0);
            c.set_resizable(true);
            c.set_fixed_width(*w);
            list.append_column(&c);
        }
        let s = self.clone();
        list.connect_activate(move |_, pos| s.activate(pos));
        let grid = gtk::GridView::new(Some(self.selection.clone()), Some(self.factory(4)));
        grid.set_min_columns(2);
        grid.set_max_columns(13);
        grid.set_enable_rubberband(true);
        let s = self.clone();
        grid.connect_activate(move |_, pos| s.activate(pos));
        self.body.add_named(&scroll(&list), Some("list"));
        self.body.add_named(&scroll(&grid), Some("grid"));
        let drag = gtk::DragSource::new();
        drag.set_actions(gdk::DragAction::COPY);
        let s = self.clone();
        drag.connect_prepare(move |_, _, _| {
            let files = s.selected();
            if files.is_empty() {
                None
            } else {
                Some(gdk::ContentProvider::for_value(
                    &gdk::FileList::from_array(&files).to_value(),
                ))
            }
        });
        self.body.add_controller(drag);
        let drop = gtk::DropTarget::new(gdk::FileList::static_type(), gdk::DragAction::COPY);
        let s = self.clone();
        drop.connect_drop(move |_, val, _, _| {
            let dest = s.file();
            let Ok(files) = val.get::<gdk::FileList>() else {
                return false;
            };
            let uris: Vec<_> = files
                .files()
                .into_iter()
                .filter(|f| f.parent() != Some(dest.clone()))
                .map(|f| f.uri().to_string())
                .collect();
            if uris.is_empty() {
                return false;
            }
            s.transfer(uris, false);
            true
        });
        self.body.add_controller(drop);
    }
    fn activate(self: &B, pos: u32) {
        let dir = self.file();
        if let Some(i) = self.model.item(pos).and_downcast::<gio::FileInfo>() {
            self.open(&dir.child(i.name()));
        }
    }
    pub fn update_status(&self) {
        let n = self.selection.selection().size();
        if self.dir.is_loading() {
            self.info.set_text("正在加载…");
        } else if let Some(e) = self.dir.error() {
            self.info.set_text(e.message());
        } else {
            let count = self.model.n_items();
            self.info.set_text(&if n == 0 {
                format!("{count} 个项目")
            } else {
                format!("{count} 个项目     已选择 {n} 个项目")
            });
        }
        if !self.detail.is_visible() {
            return;
        }
        clear(&self.detail);
        if let Some(info) = self
            .model
            .item(self.selection.selection().minimum())
            .and_downcast::<gio::FileInfo>()
        {
            self.detail.append(&file_icon(&info, 94));
            let t = label(&info.display_name(), "folder-title");
            t.set_wrap(true);
            t.set_max_width_chars(22);
            t.set_wrap_mode(gtk::pango::WrapMode::Char);
            self.detail.append(&t);
            self.detail.append(&label(&mime(&info), "secondary"));
            if info.file_type() != gio::FileType::Directory {
                self.detail
                    .append(&label(&glib::format_size(info.size().max(0) as u64), ""));
            }
            if let Some(d) = info
                .modification_date_time()
                .and_then(|d| d.to_local().ok())
                .and_then(|d| d.format("%Y/%m/%d  %H:%M").ok())
            {
                self.detail.append(&label(&d, ""));
            }
        } else {
            self.detail
                .append(&label("选择文件以查看详细信息", "secondary"));
        }
    }
}
