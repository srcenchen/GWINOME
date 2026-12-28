// SPDX-License-Identifier: GPL-2.0-or-later
use crate::{
    hardware::{Device, Kind, Reading},
    *,
};
use gtk::cairo::Context;
type Color = (f64, f64, f64);
fn tint(kind: Kind, dark: bool, hc: bool) -> Color {
    if hc {
        return if dark { (1., 1., 1.) } else { (0., 0., 0.) };
    }
    let (r, g, b) = match kind {
        Kind::Cpu => (17, 125, 187),
        Kind::Memory => (150, 55, 190),
        Kind::Disk => (77, 166, 12),
        Kind::Wired => (178, 83, 18),
        Kind::Wifi => (196, 57, 101),
        Kind::Graphics => (119, 63, 198),
    };
    let c = |v: f64| {
        if dark {
            v / 255. * 0.64 + 0.36
        } else {
            v / 255.
        }
    };
    (c(r as f64), c(g as f64), c(b as f64))
}
fn tiles(count: usize) -> (usize, usize) {
    let cols = (count as f64).sqrt().ceil() as usize;
    let cols = (cols..=count.max(1))
        .find(|&c| c > 0 && count.is_multiple_of(c) && c <= cols + 1)
        .unwrap_or(cols.max(1));
    (cols, count.div_ceil(cols).max(1))
}
// The time at the pointer must agree with the actual graph (including
// rounded allocations, partial last rows and the 4 px gutter).
fn tile_bounds(i: usize, n: usize, w: f64, h: f64) -> Option<(f64, f64, f64, f64)> {
    let (nx, ny) = tiles(n);
    let dw = (w + 4.) / nx as f64;
    let dh = (h + 4.) / ny as f64;
    if dw <= 8. || dh <= 8. || i >= n {
        return None;
    }
    let x = (i % nx) as f64 * dw;
    let y = (i / nx) as f64 * dh;
    Some((
        x.round(),
        y.round(),
        (x + dw).round() - x.round() - 4.,
        (y + dh).round() - y.round() - 4.,
    ))
}
fn hit_core(n: usize, w: f64, h: f64, x: f64, y: f64) -> Option<(usize, f64)> {
    let (nx, ny) = tiles(n);
    let idx = (x * nx as f64 / (w + 4.)) as usize + (y * ny as f64 / (h + 4.)) as usize * nx;
    // A rounded origin can be at most half a pixel before its exact position.
    for i in [idx, idx + 1, idx + nx, idx + nx + 1] {
        if let Some((a, b, c, d)) = tile_bounds(i, n, w, h)
            && x >= a
            && x < a + c
            && y >= b
            && y < b + d
        {
            return Some((i, ((x - a) / (c - 1.)).min(1.)));
        }
    }
    None
}

struct Plot<'a> {
    cr: &'a Context,
    dev: &'a Device,
    color: Color,
    dark: bool,
    high: bool,
    small: bool,
    lag: f64,
}
impl Plot<'_> {
    fn line(&self, w: f64, h: f64, col: usize, limit: f64, dashed: bool) {
        let Some(end) = self.dev.history.back() else {
            return;
        };
        let (r, g, b) = self.color;
        let cr = self.cr;
        let mut prev = None;
        let mut x0 = 0.;
        let mut x1 = 0.;
        let paint = |a: f64, bx: f64| {
            cr.set_source_rgb(r, g, b);
            cr.set_line_width(if self.high {
                2.
            } else if self.small {
                1.
            } else {
                1.25
            });
            if dashed {
                cr.set_dash(&[4., 3.], 0.);
            }
            let _ = cr.stroke_preserve();
            cr.set_dash(&[], 0.);
            cr.line_to(bx, h);
            cr.line_to(a, h);
            cr.close_path();
            cr.set_source_rgba(
                r,
                g,
                b,
                if dashed {
                    0.035
                } else if self.dark {
                    0.18
                } else {
                    0.09
                },
            );
            let _ = cr.fill();
        };
        for Reading { at, values } in &self.dev.history {
            let age = end.at.duration_since(*at).as_secs_f64();
            let val = values.get(col).copied().unwrap_or(f64::NAN);
            let x = w * (1. - (age - self.lag) / 60.);
            let y = h * (1. - (val / limit).clamp(0., 1.));
            if prev.is_some_and(|last: f64| last - age > 5. || !val.is_finite()) {
                paint(x0, x1);
                prev = None;
            }
            if !val.is_finite() {
                continue;
            }
            if prev.is_none() {
                x0 = x;
                cr.move_to(x, y);
            } else {
                cr.line_to(x, y)
            }
            x1 = x;
            prev = Some(age);
        }
        if prev.is_some() {
            paint(x0, x1)
        }
    }
    fn frame(&self, w: f64, h: f64, cols: &[usize], limit: f64) {
        let (r, g, b) = self.color;
        let cr = self.cr;
        if w < 2. || h < 2. {
            return;
        }
        let _ = cr.save();
        cr.translate(0.5, 0.5);
        let (w, h) = (w - 1., h - 1.);
        cr.rectangle(0., 0., w, h);
        cr.clip();
        if !self.small {
            let neutral = if self.dark { 1. } else { 0. };
            cr.set_source_rgba(
                neutral,
                neutral,
                neutral,
                if self.high {
                    0.35
                } else if self.dark {
                    0.10
                } else {
                    0.067
                },
            );
            cr.set_line_width(1.);
            let step = if h > 255. {
                36.
            } else if h > 90. {
                24.
            } else {
                17.
            };
            // The reference has an inset of a third of a cell on each
            // edge. Distribute whole cells between the two insets so the
            // outer grid lines don't jump when resizing the window.
            let inset = step / 3.;
            let nx = ((w - 2. * inset) / step).round().max(0.) as usize;
            let left = if nx > 0 { inset } else { w / 2. };
            let spacing = (w - 2. * left) / nx.max(1) as f64;
            let ny = (h / step).round().max(1.) as usize;
            for j in 1..ny {
                let y = (h * j as f64 / ny as f64).round();
                cr.move_to(0., y);
                cr.line_to(w, y);
            }
            for j in 0..=nx {
                let x = (left + spacing * j as f64).round();
                cr.move_to(x, 0.);
                cr.line_to(x, h);
            }
            let _ = cr.stroke();
        }
        cr.set_line_join(gtk::cairo::LineJoin::Round);
        for (i, &col) in cols.iter().enumerate() {
            self.line(w, h, col, limit, i > 0)
        }
        let _ = cr.restore();
        cr.rectangle(0.5, 0.5, w, h);
        if self.high || self.dark {
            cr.set_source_rgba(r, g, b, if self.high { 1. } else { 0.72 });
        } else {
            cr.set_source_rgb(238. / 255., 238. / 255., 238. / 255.);
        }
        cr.set_line_width(1.);
        let _ = cr.stroke();
    }
}
pub fn chart(weak: Weak<Ui>, card: Option<usize>, axis: usize) -> gtk::DrawingArea {
    let area = gtk::DrawingArea::new();
    if card.is_none() && axis < 3 {
        // Values refer to the actual time and core under the pointer.
        area.set_has_tooltip(true);
        let w = weak.clone();
        area.connect_query_tooltip(move |area, x, y, keyboard, t| {
            let Some(ui) = w.upgrade() else { return false };
            let report = ui.report.borrow();
            let Some(dev) = report.devices.get(ui.perf.index.get()) else {
                return false;
            };
            let Some(spec) = dev.graphs.get(axis) else {
                return false;
            };
            let Some(last) = dev.history.back() else {
                return false;
            };
            let (width, height) = (area.width() as f64, area.height() as f64);
            let mut f = if keyboard {
                1.
            } else {
                x as f64 / (width - 1.).max(1.)
            };
            let mut core = None;
            if dev.kind == Kind::Cpu && ui.perf.logical.get() {
                let n = last.values.len().saturating_sub(1);
                if n > 0 && keyboard {
                    core = Some(0);
                } else if tile_bounds(0, n, width, height).is_some() {
                    let Some((idx, frac)) = hit_core(n, width, height, x as f64, y as f64) else {
                        return false;
                    };
                    core = Some(idx);
                    f = frac;
                }
            }
            let age = (1. - f) * 60. + ui.perf.lag.get();
            let distance = |p: &Reading| (last.at.duration_since(p.at).as_secs_f64() - age).abs();
            let Some(point) = dev
                .history
                .iter()
                .min_by(|a, b| distance(a).total_cmp(&distance(b)))
            else {
                return false;
            };
            let secs = last.at.duration_since(point.at).as_secs_f64();
            let prefix = core
                .map(|i| format!("CPU {i}"))
                .unwrap_or_else(|| spec.caption.into());
            if distance(point) > 2.5 {
                t.set_text(Some(&format!("{prefix} · 暂无采样")));
                return true;
            }
            let mut result = format!("{prefix} · {secs:.0} 秒前");
            for (i, &col) in spec.columns.iter().enumerate() {
                let Some(&v) = point
                    .values
                    .get(core.map_or(col, |c| c + 1))
                    .filter(|v| v.is_finite())
                else {
                    continue;
                };
                let val = match dev.kind {
                    Kind::Wired | Kind::Wifi => {
                        format!("{}  {}", ["接收", "发送"][i], hardware::rate(v, true))
                    }
                    Kind::Disk if axis == 1 => {
                        format!("{}  {}", ["读取", "写入"][i], hardware::rate(v, false))
                    }
                    _ if spec.limit.ends_with("MHz") => format!("{v:.0} MHz"),
                    _ if spec.limit.ends_with("GB") => format!("{v:.2} GB"),
                    _ => format!("{v:.1}%"),
                };
                result.push('\n');
                result.push_str(&val);
            }
            t.set_text(Some(&result));
            true
        });
    }
    area.set_draw_func(move |_, cr, w, h| {
        let Some(ui) = weak.upgrade() else { return };
        let p = &ui.perf;
        let report = ui.report.borrow();
        let Some(dev) = report.devices.get(card.unwrap_or(p.index.get())) else {
            return;
        };
        let (w, h) = (w as f64, h as f64);
        let (r, g, b) = tint(dev.kind, p.dark, p.contrast.get());
        if axis == 3 {
            if let Some([used, reserved]) = dev.split {
                cr.set_source_rgba(r, g, b, if p.dark { 0.33 } else { 0.14 });
                cr.rectangle(0., 0., w * used, h);
                let _ = cr.fill();
                cr.set_source_rgba(r, g, b, 0.75);
                cr.set_line_width(1.);
                for x in [used, reserved.max(used)] {
                    let x = (x * w).floor() + 0.5;
                    cr.move_to(x, 0.);
                    cr.line_to(x, h);
                }
                cr.rectangle(0.5, 0.5, w - 1., h - 1.);
                let _ = cr.stroke();
            }
            return;
        }
        let Some(spec) = dev.graphs.get(axis) else {
            return;
        };
        let small = card.is_some();
        let plot = Plot {
            cr,
            dev,
            color: (r, g, b),
            small,
            dark: p.dark,
            high: p.contrast.get(),
            lag: if small { 0. } else { p.lag.get() },
        };
        if !small && dev.kind == Kind::Cpu && p.logical.get() {
            let total = dev
                .history
                .back()
                .map_or(0, |x| x.values.len().saturating_sub(1));
            if tile_bounds(0, total, w, h).is_some() {
                for j in 0..total {
                    let Some((x, y, cw, ch)) = tile_bounds(j, total, w, h) else {
                        break;
                    };
                    let _ = cr.save();
                    cr.translate(x, y);
                    plot.frame(cw, ch, &[j + 1], 100.);
                    let _ = cr.restore();
                }
                return;
            }
        }
        plot.frame(w, h, &spec.columns, spec.maximum);
    });
    area
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn gutters_are_not_readings() {
        for n in [1, 2, 5, 8, 12, 16, 32, 64] {
            for i in 0..n {
                let (x, y, w, h) = tile_bounds(i, n, 639., 213.).unwrap();
                let hit = |a, b| hit_core(n, 639., 213., a, b);
                assert_eq!(hit(x, y), Some((i, 0.)));
                assert_eq!(hit(x + w - 1., y + h - 1.), Some((i, 1.)));
                assert_eq!(hit(x + w, y), None);
                assert_eq!(hit(x, y + h), None);
            }
        }
    }
    #[test]
    fn tile_counts() {
        for (n, shape) in [
            (1, (1, 1)),
            (2, (2, 1)),
            (4, (2, 2)),
            (8, (4, 2)),
            (12, (4, 3)),
            (16, (4, 4)),
            (24, (6, 4)),
        ] {
            let (x, y) = tiles(n);
            assert!(x * y >= n);
            assert_eq!((x, y), shape);
        }
    }
}
