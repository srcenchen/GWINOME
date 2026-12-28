// SPDX-License-Identifier: GPL-2.0-or-later
//! WinUI Calculator.xaml: NumpadPanel, RenderTransformOrigin=(.5,.5).
//! Animate only the live snapshot. Allocation and key hit areas stay stable.
use super::*;
use gtk::subclass::prelude::*;
fn size(t: i64) -> f64 {
    let t = (t as f64 / 367000.).clamp(0., 1.);
    1. - 0.08 * (5. * (1. - t)).exp_m1() / 5.0_f64.exp_m1()
}
mod imp {
    use super::*;
    #[derive(Default)]
    pub struct Surface {
        pub started: Cell<Option<i64>>,
        pub factor: Cell<f64>,
    }
    #[glib::object_subclass]
    impl ObjectSubclass for Surface {
        const NAME: &'static str = "WinCalculatorSurface";
        type Type = super::Surface;
        type ParentType = gtk::Box;
    }
    impl ObjectImpl for Surface {}
    impl BoxImpl for Surface {}
    impl WidgetImpl for Surface {
        fn snapshot(&self, s: &gtk::Snapshot) {
            let a = self.obj();
            let z = self.factor.get() as f32;
            if z <= 0. || z >= 1. {
                self.parent_snapshot(s);
                return;
            }
            let x = a.width() as f32 * 0.5;
            let y = a.height() as f32 * 0.5;
            s.save();
            s.translate(&gtk::graphene::Point::new(x, y));
            s.scale(z, z);
            s.translate(&gtk::graphene::Point::new(-x, -y));
            self.parent_snapshot(s);
            s.restore();
        }
    }
}
glib::wrapper! {
    pub struct Surface(ObjectSubclass<imp::Surface>) @extends gtk::Widget,gtk::Box,
        @implements gtk::Accessible,gtk::Buildable,gtk::ConstraintTarget,gtk::Orientable;
}
impl Surface {
    pub fn wrap(pages: &gtk::Stack) -> Self {
        let a: Self = glib::Object::new();
        a.set_orientation(O::Vertical);
        a.set_vexpand(true);
        a.append(pages);
        a
    }
    pub fn finish(&self) {
        let s = self.imp();
        s.started.set(None);
        s.factor.set(1.);
        self.queue_draw();
    }
    pub fn enter(&self) {
        let s = self.imp();
        if quiet() {
            s.started.set(None);
            s.factor.set(1.);
            self.queue_draw();
            return;
        }
        let prev = s.started.replace(Some(glib::monotonic_time()));
        s.factor.set(size(0));
        self.queue_draw();
        if prev.is_some() {
            return;
        }
        self.add_tick_callback(|a, c| {
            let s = a.imp();
            let Some(start) = s.started.get() else {
                return glib::ControlFlow::Break;
            };
            let dt = c.frame_time() - start;
            let value = size(dt);
            s.factor.set(value);
            a.queue_draw();
            if dt >= 367000 {
                s.started.set(None);
                glib::ControlFlow::Break
            } else {
                glib::ControlFlow::Continue
            }
        });
    }
}
#[test]
fn keyframe_limits() {
    assert!((size(0) - 0.92).abs() < 1e-6);
    assert_eq!(size(367000), 1.);
    assert!(size(100000) > 0.978);
    for i in 0..367 {
        assert!(size(i * 1000) < size(i * 1000 + 1000))
    }
}
