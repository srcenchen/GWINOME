// SPDX-License-Identifier: GPL-2.0-or-later
//! Measure the four device cards at the width of this frame. Never detach
//! children when the window crosses a breakpoint (focus and a11y stay intact).
use super::info;
use gtk4::{self as gtk, glib, prelude::*, subclass::prelude::*};
const GAP: i32 = 12;
struct Layout {
    cols: i32,
    total: i32,
    row_height: i32,
}
impl Layout {
    fn span(&self, i: i32) -> (i32, i32) {
        let j = i % self.cols;
        let start = (self.total + GAP) * j / self.cols;
        let end = (self.total + GAP) * (j + 1) / self.cols - GAP;
        (start, (end - start).max(1))
    }
}
mod imp {
    use super::*;
    #[derive(Default)]
    pub struct Strip;
    #[glib::object_subclass]
    impl ObjectSubclass for Strip {
        const NAME: &'static str = "WinPcStrip";
        type Type = super::Strip;
        type ParentType = gtk::Widget;
    }
    impl ObjectImpl for Strip {
        fn dispose(&self) {
            while let Some(c) = self.obj().first_child() {
                c.unparent();
            }
        }
    }
    impl Strip {
        fn plan(&self, w: i32) -> Layout {
            let obj = self.obj();
            let scale = obj.settings().gtk_xft_dpi() as f64 / 98304.;
            let (cols, total) = info::width(if w < 0 { 836 } else { w }, scale);
            let mut plan = Layout {
                cols,
                total,
                row_height: 160,
            };
            let mut child = obj.first_child();
            for i in 0..4 {
                let Some(c) = child else { break };
                let (_, cw) = plan.span(i);
                let (_, natural, _, _) = c.measure(gtk::Orientation::Vertical, cw);
                plan.row_height = plan.row_height.max(natural);
                child = c.next_sibling();
            }
            plan
        }
    }
    impl WidgetImpl for Strip {
        fn request_mode(&self) -> gtk::SizeRequestMode {
            gtk::SizeRequestMode::HeightForWidth
        }
        fn measure(&self, dir: gtk::Orientation, for_size: i32) -> (i32, i32, i32, i32) {
            if dir == gtk::Orientation::Horizontal {
                return (1, 836, -1, -1);
            }
            let p = self.plan(for_size);
            let height = (p.row_height + GAP) * (4 / p.cols) - GAP;
            (height, height, -1, -1)
        }
        fn size_allocate(&self, width: i32, _height: i32, _baseline: i32) {
            let obj = self.obj();
            let rtl = obj.direction() == gtk::TextDirection::Rtl;
            let p = self.plan(width);
            let mut child = obj.first_child();
            for i in 0..4 {
                let Some(c) = child else { break };
                let (start, cw) = p.span(i);
                let x = if rtl { width - start - cw } else { start };
                let y = (i / p.cols) * (p.row_height + GAP);
                c.size_allocate(&gtk::Allocation::new(x, y, cw, p.row_height), -1);
                child = c.next_sibling();
            }
        }
    }
}
glib::wrapper! {pub struct Strip(ObjectSubclass<imp::Strip>) @extends gtk::Widget, @implements gtk::Accessible, gtk::Buildable,gtk::ConstraintTarget;}
