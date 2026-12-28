// SPDX-License-Identifier: GPL-2.0-or-later
//! Timelines for the Settings content pane. The GTK adapter supplies frame
//! clock time in microseconds. No layout, titles or page data cross this ABI.
#[repr(C)]
#[derive(Clone, Copy, Debug)]
pub struct Frame {
    old_scale: f64,
    new_scale: f64,
    old_alpha: f64,
    new_alpha: f64,
    old_y: f64,
    new_y: f64,
}
const FINAL: Frame = Frame {
    old_scale: 1.,
    new_scale: 1.,
    old_alpha: 0.,
    new_alpha: 1.,
    old_y: 0.,
    new_y: 0.,
};
fn bez(t: f64, a: f64, b: f64) -> f64 {
    let u = 1. - t;
    3. * u * t * (a * u + b * t) + t * t * t
}
fn spline(t: f64, c: [f64; 4]) -> f64 {
    if t <= 0. {
        return 0.;
    }
    if t >= 1. {
        return 1.;
    }
    let (mut lo, mut hi) = (0., 1.);
    for _ in 0..25 {
        let p = 0.5 * (lo + hi);
        if bez(p, c[0], c[2]) < t {
            lo = p;
        } else {
            hi = p;
        }
    }
    bez(0.5 * (lo + hi), c[1], c[3])
}
const FAST: [f64; 4] = [0.1, 0.9, 0.2, 1.0];
const FADE: [f64; 4] = [0.17, 0.17, 0., 1.];
const BACK: [f64; 4] = [0.12, 0., 0., 1.];
const EXIT: [f64; 4] = [0.7, 0., 1., 0.5];
#[unsafe(no_mangle)]
pub extern "C" fn hub_time_span(effect: u32) -> i64 {
    match effect {
        1 | 4 => 450_000,
        2 => 783_000,
        3 => 333_000,
        _ => 0,
    }
}
#[unsafe(no_mangle)]
pub extern "C" fn hub_depth_at(effect: u32, elapsed: i64) -> Frame {
    let t = elapsed.max(0) as f64 / 1000.;
    if elapsed >= hub_time_span(effect) {
        return FINAL;
    }
    match effect {
        2 | 3 => {
            let reverse = effect == 3;
            let a = spline(t / 100., FAST);
            let b = if reverse {
                spline(t / 333., BACK)
            } else {
                spline(t / 783., FAST)
            };
            Frame {
                old_scale: 1. + if reverse { -0.04 } else { 0.04 } * a,
                new_scale: 1. + if reverse { 0.06 } else { -0.06 } * (1. - b),
                old_alpha: 1. - spline(t / 100., FADE),
                new_alpha: spline(t / 333., FADE),
                ..FINAL
            }
        }
        1 => Frame {
            old_alpha: 1. - spline(t / 150., EXIT),
            new_alpha: if t >= 150. { 1. } else { 0. },
            new_y: 140. * (1. - spline((t - 150.) / 300., FAST)),
            ..FINAL
        },
        4 => Frame {
            old_y: 140. * spline(t / 150., EXIT),
            old_alpha: if t >= 150. { 0. } else { 1. },
            new_alpha: spline((t - 150.) / 300., FAST),
            ..FINAL
        },
        _ => FINAL,
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn step_in_and_out() {
        for (id, start, exit, duration) in [(2, 0.94, 1.04, 783), (3, 1.06, 0.96, 333)] {
            let first = hub_depth_at(id, 0);
            assert_eq!(first.new_scale, start);
            assert_eq!(first.new_alpha, 0.);
            assert_eq!(hub_time_span(id), duration * 1000);
            assert_eq!(hub_depth_at(id, 100_000).old_scale, exit);
            assert_eq!(hub_depth_at(id, 100_000).old_alpha, 0.);
            assert_eq!(hub_depth_at(id, 333_000).new_alpha, 1.);
            assert_eq!(hub_depth_at(id, duration * 1000).new_scale, 1.);
        }
    }
    #[test]
    fn refresh() {
        assert_eq!(hub_depth_at(1, 0).new_y, 140.);
        assert_eq!(hub_depth_at(1, 149_999).new_alpha, 0.);
        assert_eq!(hub_depth_at(1, 150_000).new_alpha, 1.);
        assert_eq!(hub_depth_at(4, 149_999).old_alpha, 1.);
        assert_eq!(hub_depth_at(4, 150_000).old_alpha, 0.);
        assert_eq!(hub_depth_at(1, 450_000).new_y, 0.);
    }
    #[test]
    fn interrupted_and_delayed_frames() {
        for id in 1..=4 {
            let mut prev = hub_depth_at(id, -1);
            for t in (0..900_000).step_by(997) {
                let f = hub_depth_at(id, t);
                assert!(f.old_alpha <= prev.old_alpha && f.old_alpha >= 0.);
                assert!(f.new_alpha >= prev.new_alpha && f.new_alpha <= 1.);
                assert!((f.new_scale - 1.).abs() <= (prev.new_scale - 1.).abs());
                assert!(f.new_y <= prev.new_y);
                prev = f;
            }
        }
    }
    #[test]
    fn curve_x_is_time() {
        for [x, y, z, w] in [FAST, BACK, FADE, EXIT] {
            for j in 0..100 {
                let t = j as f64 / 100.;
                assert!((spline(bez(t, x, z), [x, y, z, w]) - bez(t, y, w)).abs() < 0.000001);
            }
        }
    }
}
