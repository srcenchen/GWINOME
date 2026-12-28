// SPDX-License-Identifier: GPL-3.0-or-later
//! Navigation, tab content and hover animations. Work in logical pixels.

mod curve;
#[path = "../tabs-live/motion.rs"]
mod page;

#[unsafe(no_mangle)]
pub extern "C" fn win_input_hover(elapsed_ms: i32, start: f64, hovered: bool) -> f64 {
    let t = (elapsed_ms as f64 / if hovered { 137.0 } else { 167.0 }).clamp(0., 1.);
    let target = if hovered { 1.0 } else { 0.0 };
    target + (start.clamp(0., 1.) - target) * (1.0 - t).powi(3)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn switch_mid_hover() {
        let v = win_input_hover(37, 0., true);
        assert!(v > 0.4 && v < 1.0);
        assert_eq!(win_input_hover(0, v, false), v);
        assert_eq!(win_input_hover(167, v, false), 0.);
        assert_eq!(win_input_hover(137, 0., true), 1.);
        assert!(win_input_hover(48, v, false) < v);
    }
}
