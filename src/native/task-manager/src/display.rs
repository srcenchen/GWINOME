// SPDX-License-Identifier: GPL-2.0-or-later
use crate::{
    model::{HEAD, Row},
    *,
};
use gtk::gdk_pixbuf::PixbufLoader;
pub const WIDTHS: [[i32; 6]; 8] = [
    [233, 120, 73, 72, 73, 73],
    [0; 6],
    [234, 124, 140, 110, 0, 0],
    [234, 115, 115, 227, 0, 0],
    [234, 120, 90, 110, 93, 0],
    [234, 72, 100, 108, 78, 97],
    [192, 100, 422, 0, 0, 0],
    [0; 6],
];
const PATHS: [&str; 8] = [
    "M4 2.8H16Q18 2.8 18 4.8V9Q18 11 16 11H2V4.8Q2 2.8 4 2.8ZM10 3V17H4Q2 17 2 15V11",
    "M5 2H15Q18 2 18 5V15Q18 18 15 18H5Q2 18 2 15V5Q2 2 5 2ZM2 10H6L8 6L11 14L13 10H15",
    "M2 2V7H7M2.6 6.4A8.4 8.4 0 1 1 2 12M10 5V10L13 12",
    "M1.5 11A8.5 8.5 0 0 1 18.5 11M3 6L5 7M10 2.5V5M16.5 6L15 7M9 10L15 6L11.4 12Q9 14 8.3 12.1Q7.9 11 9 10",
    "M10 2A3.3 3.3 0 1 0 10.01 2M6 10H14Q15 10 15 12V13.4Q15 17 10 17Q5 17 5 13.4V12Q5 10 6 10M3 10H1V13Q1 15 3 15M17 10H19V13Q19 15 17 15M4 4A2 2 0 1 0 4 8M16 4A2 2 0 1 1 16 8",
    "M6 5H18M6 10H18M6 15H18M2 5H2.4M2 10H2.4M2 15H2.4",
    "M8 2H12L13 4L16 4L18 7L17 10L18 13L16 16H13L12 18H8L7 16H4L2 13L3 10L2 7L4 4H7ZM10 6A4 4 0 1 0 10.1 6",
    "M8 2L12 2L13 4L15 5L17 5L19 9L17 11L17 13L15 16L13 16L12 18H8L7 16L5 16L3 13L3 11L1 9L3 5L5 5L7 4ZM10 7A3 3 0 1 0 10.01 7",
];
pub fn vector(path: &str, size: i32, dark: bool) -> gtk::Image {
    let color = if dark { "#f2f2f2" } else { "#202124" };
    let icon = format!(
        r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" height="60" width="60"><path d="{path}" fill="none" stroke="{color}" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round"/></svg>"#
    );
    let loader = PixbufLoader::with_type("svg").unwrap();
    loader.write(icon.as_bytes()).unwrap();
    loader.close().unwrap();
    let pix = gdk::Texture::for_pixbuf(&loader.pixbuf().unwrap());
    let img = gtk::Image::from_paintable(Some(&pix));
    img.set_pixel_size(size);
    img
}
pub fn icon(i: usize, dark: bool) -> gtk::Image {
    vector(PATHS[i], 16, dark)
}
pub fn numeric(page: usize, i: usize) -> bool {
    matches!(
        (page, i),
        (0, 2..=5) | (2, 1..=3) | (4, 1..=4) | (5, 1 | 4 | 5)
    )
}
thread_local! {
    static PROCESS_ICON: gdk::Texture = {
        let svg=PixbufLoader::with_type("svg").unwrap();
        svg.write(include_bytes!("../process.svg")).unwrap();
        svg.close().unwrap();
        gdk::Texture::for_pixbuf(&svg.pixbuf().unwrap())
    };
}
pub struct Cells {
    root: Box,
    first: Box,
    fold: gtk::Image,
    icon: gtk::Image,
    name: Label,
    cells: Vec<Label>,
    key: RefCell<String>,
    sig: Cell<u64>,
}
impl Cells {
    pub fn new(item: &gtk::ListItem, ui: Weak<Ui>) -> Self {
        let root = h(0, "taskrow");
        let first = h(0, "task-name");
        first.set_hexpand(false);
        let fold = gtk::Image::new();
        fold.set_pixel_size(10);
        fold.add_css_class("fold");
        let icon = gtk::Image::new();
        icon.set_pixel_size(16);
        icon.add_css_class("process-icon");
        let name = label("", "task-name-text");
        name.set_ellipsize(gtk::pango::EllipsizeMode::End);
        name.set_max_width_chars(1);
        name.set_hexpand(true);
        first.append(&fold);
        first.append(&icon);
        first.append(&name);
        root.append(&first);
        let cells = (0..5)
            .map(|_| {
                let l = label("", "data");
                l.set_ellipsize(gtk::pango::EllipsizeMode::End);
                l.set_max_width_chars(1);
                root.append(&l);
                l
            })
            .collect();
        item.set_child(Some(&root));
        let secondary = gtk::GestureClick::new();
        secondary.set_button(3);
        secondary.set_propagation_phase(gtk::PropagationPhase::Capture);
        let weak = item.downgrade();
        let target = ui.clone();
        secondary.connect_pressed(move |g, _, x, y| {
            if let (Some(u), Some(i), Some(w)) = (target.upgrade(), weak.upgrade(), g.widget())
                && let Some(loc) =
                    w.compute_point(&u.body, &gtk::graphene::Point::new(x as f32, y as f32))
            {
                g.set_state(gtk::EventSequenceState::Claimed);
                u.popup(i.position(), loc.x(), loc.y());
            }
        });
        root.add_controller(secondary);
        let button = gtk::GestureClick::new();
        button.set_button(1);
        let weak = item.downgrade();
        button.connect_released(move |_, _, x, _| {
            if x < 31.
                && let (Some(u), Some(i)) = (ui.upgrade(), weak.upgrade())
            {
                u.expand(i.position());
            }
        });
        first.add_controller(button);
        Self {
            root,
            first,
            fold,
            icon,
            name,
            cells,
            key: RefCell::new(String::new()),
            sig: Cell::new(u64::MAX),
        }
    }
    pub fn render(&self, item: &gtk::ListItem, row: &Row, page: usize, expanded: bool) {
        let sig = (page as u64) * 16
            + u64::from(row.group)
            + 2 * u64::from(row.child)
            + 4 * u64::from(row.expand)
            + 8 * u64::from(expanded);
        if self.sig.replace(sig) != sig {
            item.set_selectable(!row.group);
            item.set_activatable(!row.group);
            flag(&self.root, "section", row.group);
            flag(&self.root, "nested", row.child);
            self.first
                .set_size_request(WIDTHS[page][0], if row.group { 39 } else { 28 });
            self.fold.set_visible(!row.group && page == 0);
            self.icon.set_visible(!row.group);
            self.fold.set_icon_name(if !row.expand {
                None
            } else if expanded {
                Some("pan-down-symbolic")
            } else {
                Some("go-next-symbolic")
            });
            for (j, l) in self.cells.iter().enumerate() {
                let i = j + 1;
                let visible = !row.group && !HEAD[page][i].is_empty();
                l.set_visible(visible);
                if visible {
                    l.set_size_request(WIDTHS[page][i], -1);
                    l.set_xalign(if numeric(page, i) { 1. } else { 0. });
                    l.set_hexpand((page == 6 && i == 2) || (page == 3 && i == 3));
                }
            }
        }
        if *self.key.borrow() != row.icon
            || (!row.group && self.icon.storage_type() == gtk::ImageType::Empty)
        {
            *self.key.borrow_mut() = row.icon.clone();
            if !row.icon.is_empty()
                && row.icon != "application-x-executable"
                && let Ok(g) = gio::Icon::for_string(&row.icon)
            {
                self.icon.set_from_gicon(&g)
            } else {
                PROCESS_ICON.with(|icon| self.icon.set_paintable(Some(icon)))
            }
        }
        set(&self.name, &row.name);
        if !row.group {
            self.root.set_tooltip_text(Some(&row.tip));
        } else {
            self.root.set_tooltip_text(None)
        }
        for (j, l) in self.cells.iter().enumerate() {
            if !l.is_visible() {
                continue;
            }
            set(l, &row.text[j]);
            let heat = (page == 0 && j >= 1) || (page == 4 && j >= 1) || (page == 5 && j >= 3);
            let tone = ["cold", "cool", "blue", "mid", "hot", "peak"][row.heat[j] as usize];
            let actual = if heat { tone } else { "plain" };
            if !l.has_css_class(actual) {
                l.set_css_classes(&["data", actual]);
            }
        }
    }
}
