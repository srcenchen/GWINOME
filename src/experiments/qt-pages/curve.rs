// SPDX-License-Identifier: GPL-3.0-or-later
//! Horizontal navigation. Increase the span first, then contract the other end.
//! Control points from WinUI NavigationView, revision 340ddcddaa81.
//! Interruptions continue from the two current edges, including a reversal.
#[repr(C)]
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Span {
    pub left: f64,
    pub right: f64,
}

fn cubic(t: f64, a: f64, b: f64) -> f64 {
    let u = 1. - t;
    t * (t * t + 3. * u * (a * u + b * t))
}
fn ease(x: f64, expand: bool) -> f64 {
    if x <= 0. {
        return 0.;
    }
    if x >= 1. {
        return 1.;
    }
    let (x1, y1, x2, y2) = if expand {
        (0.9, 0.1, 1.0, 0.2)
    } else {
        (0.1, 0.9, 0.2, 1.0)
    };
    let (mut a, mut b) = (0., 1.);
    for _ in 0..28 {
        let t = (a + b) * 0.5;
        if cubic(t, x1, x2) < x {
            a = t;
        } else {
            b = t;
        }
    }
    cubic((a + b) * 0.5, y1, y2)
}
pub fn sample(span: Span, center: f64, half: f64, micros: i64) -> Span {
    let dest = Span {
        left: center - half,
        right: center + half,
    };
    if micros <= 0 {
        return span;
    }
    if micros >= 600_000 {
        return dest;
    }
    let t = micros as f64;
    let extend = ease(t / 200_000., true);
    let inside = dest.left >= span.left && dest.right <= span.right;
    let shrink = ease((t - if inside { 0. } else { 200_000. }) / 400_000., false);
    Span {
        left: span.left
            + (dest.left - span.left)
                * if dest.left < span.left {
                    extend
                } else {
                    shrink
                },
        right: span.right
            + (dest.right - span.right)
                * if dest.right > span.right {
                    extend
                } else {
                    shrink
                },
    }
}
#[unsafe(no_mangle)]
pub extern "C" fn win_input_line(span: Span, center: f64, micros: i64) -> Span {
    sample(span, center, 9., micros)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reference_spline_points() {
        // Evaluating the parametric cubic at u=.5 gives these exact (x,y) pairs.
        assert!((ease(0.8375, true) - 0.2375).abs() < 1e-7);
        assert!((ease(0.2375, false) - 0.8375).abs() < 1e-7);
    }
    #[test]
    fn switch_or_reverse() {
        let original = Span {
            left: 51.,
            right: 69.,
        };
        for dest in [-40., 60., 236.] {
            let stretched = win_input_line(original, dest, 200000);
            assert_eq!(stretched.left, original.left.min(dest - 9.));
            assert_eq!(stretched.right, original.right.max(dest + 9.));
            for delay in (0..=600000).step_by(25000) {
                let here = win_input_line(original, dest, delay);
                for next in [-90., 60., 95., 236.] {
                    assert_eq!(win_input_line(here, next, 0), here);
                    for dt in (0..=600000).step_by(16000) {
                        let p = win_input_line(here, next, dt);
                        assert!(p.right - p.left >= 17.9999);
                        assert!(
                            p.left >= here.left.min(next - 9.) - 0.00001
                                && p.right <= here.right.max(next + 9.) + 0.00001
                        );
                    }
                    assert_eq!(
                        win_input_line(here, next, 600000),
                        Span {
                            left: next - 9.,
                            right: next + 9.
                        }
                    );
                }
            }
        }
    }
}
