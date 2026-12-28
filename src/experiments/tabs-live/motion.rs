// SPDX-License-Identifier: GPL-3.0-or-later
//! Unscaled tab measurements and interruptible transitions.
fn progress(elapsed: i64, duration: i64) -> f64 {
    if elapsed <= 0 {
        return 0.0;
    }
    if elapsed >= duration {
        return 1.0;
    }
    let x = elapsed as f64 / duration as f64;
    // Fluent deceleration cubic-bezier(0,0,0,1).
    let t = x.cbrt();
    t * t * (3.0 - 2.0 * t)
}
#[unsafe(no_mangle)]
pub extern "C" fn win_tab_opacity(elapsed: i64, from: f64) -> f64 {
    let start = from.clamp(0.74, 1.);
    start + (1. - start) * progress(elapsed, 185000)
}
#[unsafe(no_mangle)]
pub extern "C" fn win_tab_width(count: i32, pinned: i32) -> i32 {
    let n = count.clamp(0, 256);
    let fixed = pinned.clamp(0, n);
    (n - fixed) * 240 + fixed * 44
}
#[unsafe(no_mangle)]
pub extern "C" fn win_tab_extent(elapsed: i64, from: i32, to: i32) -> i32 {
    (from as f64 + (to as f64 - from as f64) * progress(elapsed, 204000)).round() as i32
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn counts() {
        assert_eq!(win_tab_width(3, 0), 720);
        assert_eq!(win_tab_width(3, 1), 524);
        assert_eq!(win_tab_width(3, 900), 132);
        assert_eq!(win_tab_width(-1, 2), 0);
        assert!(win_tab_width(i32::MAX, -1) < 65536);
    }
    #[test]
    fn interrupted() {
        let mid = win_tab_extent(42000, 480, 720);
        assert!(mid > 530 && mid < 720);
        assert_eq!(win_tab_extent(0, mid, 480), mid);
        assert_eq!(win_tab_extent(204000, mid, 480), 480);
        let start = win_tab_opacity(45000, 0.74);
        assert_eq!(win_tab_opacity(-10, start), start);
        assert_eq!(win_tab_opacity(185000, start), 1.0);
        for i in (0..204000).step_by(1000) {
            assert!(win_tab_opacity(i, start) <= win_tab_opacity(i + 1000, start));
            assert!(win_tab_extent(i, mid, 480) >= win_tab_extent(i + 1000, mid, 480));
        }
    }
}
