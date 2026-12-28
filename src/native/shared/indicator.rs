// SPDX-License-Identifier: GPL-2.0-or-later
//! Native GNOME Settings navigation motion. Time in microseconds, bounds
//! in unscaled GtkWidget coordinates. No global state or frame allocation.
#[repr(C)]
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Span {
    pub top: f64,
    pub bottom: f64,
}

fn cubic(t: f64, first: f64, last: f64) -> f64 {
    let u = 1.0 - t;
    3.0 * t * u * (u * first + t * last) + t * t * t
}

fn extend(time: f64) -> f64 {
    if time <= 0.0 {
        return 0.0;
    }
    if time >= 1.0 {
        return 1.0;
    }
    let (mut a, mut b) = (0., 1.);
    for _ in 0..22 {
        let t = (a + b) * 0.5;
        if cubic(t, 0.9, 1.0) < time {
            a = t
        } else {
            b = t
        }
    }
    cubic((a + b) * 0.5, 0.1, 0.2)
}

/// The leading edge reaches the destination before the trailing edge
/// catches up. A reversal can begin from a partially extended span.
#[unsafe(no_mangle)]
pub extern "C" fn win_nav_sample(start: Span, center: f64, elapsed: i64) -> Span {
    let goal = Span {
        top: center - 8.,
        bottom: center + 8.,
    };
    if elapsed <= 0 {
        return start;
    }
    if elapsed >= 600_000 {
        return goal;
    }
    let t = elapsed as f64;
    let out = extend(t / 200_000.);
    let back = 1. - extend((600_000. - t) / 400_000.);
    // A new destination inside the active range needs no extension phase.
    let inside = goal.top >= start.top && goal.bottom <= start.bottom;
    let release = if inside {
        1. - extend((400_000. - t) / 400_000.)
    } else {
        back
    };
    Span {
        top: start.top + (goal.top - start.top) * if goal.top < start.top { out } else { release },
        bottom: start.bottom
            + (goal.bottom - start.bottom)
                * if goal.bottom > start.bottom {
                    out
                } else {
                    release
                },
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn stretch_and_arrive() {
        let start = Span {
            top: 515.,
            bottom: 531.,
        };
        for target in [315., 483., 523., 563., 651.] {
            let end = Span {
                top: target - 8.,
                bottom: target + 8.,
            };
            assert_eq!(win_nav_sample(start, target, 0), start);
            assert_eq!(
                win_nav_sample(start, target, 200000),
                Span {
                    top: start.top.min(end.top),
                    bottom: start.bottom.max(end.bottom)
                }
            );
            assert_eq!(win_nav_sample(start, target, 600000), end);
            let mut last = start;
            for t in (0..610000).step_by(1000) {
                let r = win_nav_sample(start, target, t);
                assert!(r.bottom - r.top >= 16. - 1e-8);
                assert!((r.top - last.top) * (target - 523.) >= 0.);
                assert!((r.bottom - last.bottom) * (target - 523.) >= 0.);
                last = r;
            }
        }
    }
    #[test]
    fn interruption() {
        let start = Span {
            top: 475.,
            bottom: 491.,
        };
        for elapsed in (0..600000).step_by(3700) {
            let r = win_nav_sample(start, 651., elapsed);
            for target in [315., 483., 523., 651., 835.] {
                assert_eq!(win_nav_sample(r, target, 0), r);
                for t in (0..605000).step_by(8000) {
                    let p = win_nav_sample(r, target, t);
                    assert!(p.top >= r.top.min(target - 8.) - 1e-8);
                    assert!(p.bottom <= r.bottom.max(target + 8.) + 1e-8);
                    assert!(p.bottom >= p.top + 16. - 1e-8);
                }
            }
        }
    }
}
