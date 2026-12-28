// SPDX-License-Identifier: GPL-2.0-or-later
//! Track the two edges of a single indicator, in notebook (logical) pixels.
//! Reuse the desktop settings motion curve, including its reversal behavior.
#[path = "../../native/shared/indicator.rs"]
mod motion;
use motion::{Span, win_nav_sample};

#[repr(C)]
#[derive(Debug, Clone, Copy)]
pub struct Line {
    left: f64,
    right: f64,
}
#[unsafe(no_mangle)]
pub extern "C" fn win_book_line(start: Line, x: f64, elapsed: i64) -> Line {
    // Convert 18 px horizontal markers to the 16 px navigation geometry.
    let scale = 8. / 9.;
    let edge = win_nav_sample(
        Span {
            top: start.left * scale,
            bottom: start.right * scale,
        },
        x * scale,
        elapsed,
    );
    Line {
        left: edge.top / scale,
        right: edge.bottom / scale,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn check(r: Line, left: f64, right: f64) {
        assert!((r.left - left).abs() < 0.000001 && (r.right - right).abs() < 0.000001);
    }
    #[test]
    fn physical_order() {
        for (a, b) in [(185., 915.), (915., 185.), (184.5, 367.5), (44., 44.)] {
            let r = Line {
                left: a - 9.,
                right: a + 9.,
            };
            check(win_book_line(r, b, 0), a - 9., a + 9.);
            check(win_book_line(r, b, 200000), a.min(b) - 9., a.max(b) + 9.);
            check(win_book_line(r, b, 600000), b - 9., b + 9.);
        }
    }
    #[test]
    fn reverse_during_either_phase() {
        for delay in (0..600000).step_by(5000) {
            let start = Line {
                left: 81.,
                right: 99.,
            };
            let mid = win_book_line(start, 1314., delay);
            for x in [90., 498., 1735.] {
                check(win_book_line(mid, x, 0), mid.left, mid.right);
                for dt in (0..600001).step_by(15000) {
                    let p = win_book_line(mid, x, dt);
                    assert!(
                        p.right - p.left >= 17.99999 && p.left >= 80.999 && p.right <= 1744.001
                    );
                }
                check(win_book_line(mid, x, 600000), x - 9., x + 9.);
            }
        }
    }
}

#[path = "../scroll/curve.rs"]
mod wheel;
