//! Aspect-aware packing for the transient Alt+Tab switcher and Task View.
//! The adapter retains the actual window handles and previews. Rust only
//! receives logical sizes in the window manager's MRU order.
use serde_json::{Value, json};
#[path = "view_actions.rs"]
mod actions;
#[path = "alt_switch.rs"]
mod cycle;

#[derive(Debug)]
struct Row {
    widths: Vec<i64>,
    width: i64,
}
fn pack(windows: &[Value], limit: i64, height: i64, gap: i64) -> Vec<Row> {
    let mut rows: Vec<Row> = Vec::new();
    for win in windows {
        let w = win[0].as_i64().unwrap_or(4).clamp(1, 65535);
        let h = win[1].as_i64().unwrap_or(3).clamp(1, 65535);
        let ideal = (height * w + h / 2) / h + 4;
        let max_width = height * 21 / 10 + 20;
        let width = ideal.clamp(132, max_width).min(limit);
        if rows.last().is_none_or(|r| r.width + gap + width > limit) {
            rows.push(Row {
                widths: Vec::new(),
                width: 0,
            });
        }
        let row = rows.last_mut().unwrap();
        row.width += if row.width == 0 { width } else { gap + width };
        row.widths.push(width);
    }
    rows
}
/// The desktop strip uses the same proportions in Task View and when the
/// pointer rests on the taskbar. Dimensions are in logical monitor pixels.
/// Leave a half-row of breathing room for window paging above the strip.
pub fn desktops(req: &Value) -> Value {
    let w = req["width"].as_i64().unwrap_or(1600).clamp(320, 32768);
    let h = req["height"].as_i64().unwrap_or(848).clamp(216, 32768);
    let anchor = req["anchor"].as_i64().unwrap_or(w / 2).clamp(0, w);
    let count = req["desks"].as_i64().unwrap_or(1).clamp(1, 4096) + 1;
    let full = req["overview"] == true;
    let screen_h = req["screenH"].as_i64().unwrap_or(h + 52).clamp(216, 32768);
    let gap = 8;
    let available = w - gap * 2;
    let ph = (h / 4).clamp(48, 124);
    let pw = ((ph * w + screen_h / 2) / screen_h).clamp(108, 252);
    let step = pw + 28;
    let overflow = step * count + 6 > available;
    let gutter = if overflow { 30 } else { 3 };
    let visible = ((available - 2 * gutter) / step).clamp(1, count);
    let step = step.min((available - 2 * gutter) / visible);
    let pw = step - 28;
    let width = if full {
        available
    } else {
        visible * step + 2 * gutter
    };
    let height = ph + 50;
    let x = (anchor - width / 2).clamp(gap, w - width - gap);
    let y = h - height - gap;
    json!({"serial":req["serial"],"x":x,"y":y,"w":width,"h":height,
           "pw":pw,"ph":ph,"step":step,"visible":visible,
           "offset":(width-visible*step)/2,"reserve":height+gap+12})
}

pub fn layout(request: &Value) -> Value {
    if request["viewMenu"] == true {
        return actions::menu(request);
    }
    let width = request["width"].as_i64().unwrap_or(1600).clamp(320, 32768);
    let height = request["height"].as_i64().unwrap_or(900).clamp(250, 32768);
    let windows = request["windows"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default();
    if request["overview"] != true {
        return cycle::layout(request, width, height, windows);
    }
    let pad = 8;
    let gap = 26;
    let limit = width * 92 / 100 - pad * 2;
    let strip = desktops(request);
    let room = height - strip["reserve"].as_i64().unwrap() - 24;
    let available = (room - 2 * pad).max(116);
    let header = 41;
    let mut image_height = (height * 31 / 100).clamp(140, 344).min(available - header);
    let minimum = 130;
    let (rows, per_page) = loop {
        let rows = pack(windows, limit, image_height, gap);
        let per_page = ((available + gap) / (image_height + header + gap)).max(1) as usize;
        if rows.len() <= per_page || image_height <= minimum {
            break (rows, per_page);
        }
        image_height = (image_height - 6).max(minimum);
    };
    let pages = rows.len().div_ceil(per_page).max(1);
    let cols_width = rows.iter().map(|row| row.width).max().unwrap_or(0);
    let w = cols_width + 2 * pad;
    let cell_h = image_height + header;
    let used = rows.len().min(per_page) as i64;
    let panel_h = (used * (cell_h + gap) - gap + 2 * pad).max(1);
    let mut cards = Vec::with_capacity(windows.len());
    for (i, row) in rows.iter().enumerate() {
        let page = i / per_page;
        let count = (rows.len() - page * per_page).min(per_page) as i64;
        let mut x = (w - row.width) / 2;
        let y =
            pad + ((i % per_page) as i64) * (cell_h + gap) + (used - count) * (cell_h + gap) / 2;
        for &width in &row.widths {
            cards.push(json!([x, y, width, cell_h, page, i]));
            x += width + gap;
        }
    }
    json!({"switcher":{"serial":request["serial"],"w":w,"h":panel_h,"pages":pages,"cards":cards,"strip":strip}})
}

/// Hover previews are constrained to the task icon's own display. If the
/// thumbnails cannot fit in a single row, switch to a list of window titles.
pub fn thumbnails(request: &Value) -> Value {
    let w = request["width"].as_i64().unwrap_or(1600).clamp(320, 32768);
    let h = request["height"].as_i64().unwrap_or(848).clamp(200, 32768);
    let anchor = request["anchor"].as_i64().unwrap_or(w / 2).clamp(0, w);
    let n = request["count"].as_i64().unwrap_or(1).clamp(1, 8192);
    // Live frame dimensions, in logical pixels. Never send the worker a
    // window title or texture. At 2x the reference has a 400x254 picture,
    // 16px inset, 64px header and 12px clearance above the taskbar.
    if let Some(frames) = request["frames"]
        .as_array()
        .filter(|v| v.len() == n as usize)
    {
        let mut total = 10;
        let mut tallest = 84;
        let mut widths = Vec::with_capacity(frames.len());
        for frame in frames {
            let (a, b) = (
                frame[0].as_f64().unwrap_or(800.0).clamp(1.0, 65536.0),
                frame[1].as_f64().unwrap_or(508.0).clamp(1.0, 65536.0),
            );
            let scale = (200.0 / a).min(150.0 / b).min(1.0);
            let card = (a * scale).round().max(116.0) as i64 + 6;
            tallest = tallest.max((b * scale).round() as i64);
            total += card;
            widths.push(card);
        }
        total += (n - 1) * 4;
        if total <= w - 16 {
            let height = tallest + 40;
            let left = (anchor - total / 2).clamp(8, w - total - 8);
            let mut x = 5;
            let cards: Vec<_> = widths
                .iter()
                .enumerate()
                .map(|(i, cw)| {
                    let card = json!([x, 5, cw, height - 10, 0, i]);
                    x += cw + 4;
                    card
                })
                .collect();
            return json!({"thumbnails":{"serial":request["serial"],"x":left,"y":h-height-6,
                "w":total,"h":height,"cards":cards,"list":false,"pages":1,"scaled":true}});
        }
    }
    let list = n * 232 + 10 > w - 16;
    let (cw, ch, gap) = if list { (292, 36, 0) } else { (228, 166, 4) };
    let capacity = if list { ((h - 50) / ch).max(1) } else { n };
    let pages = (n + capacity - 1) / capacity;
    // Keep the popup stationary while scrolling. Spread spare rows across
    // pages so even a very small final group leaves at most one empty slot.
    let short = n / pages;
    let longer = n % pages;
    let slots = short + i64::from(longer != 0);
    let width = if list {
        cw + 10
    } else {
        n * (cw + gap) - gap + 10
    };
    let height = if list {
        ch * slots + 10 + if pages > 1 { 24 } else { 0 }
    } else {
        ch + 10
    };
    let left = (anchor - width / 2).clamp(8, w - width - 8);
    let top = h - height - 10;
    let cards: Vec<_> = (0..n)
        .map(|i| {
            let x = if list { 5 } else { 5 + i * (cw + gap) };
            let (page, row) = if i < longer * slots {
                (i / slots, i % slots)
            } else {
                let rest = i - longer * slots;
                (longer + rest / short, rest % short)
            };
            let y = if list { 5 + row * ch } else { 5 };
            json!([x, y, cw, ch, page, i])
        })
        .collect();
    json!({"thumbnails":{"serial":request["serial"],"x":left,"y":top,"w":width,"h":height,"cards":cards,"list":list,"pages":pages}})
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn desktop_strip_matches_monitor_and_keeps_new_button_reachable() {
        for (w, h) in [
            (320, 250),
            (640, 428),
            (960, 548),
            (1600, 848),
            (2560, 1388),
            (3440, 1388),
        ] {
            for n in [1, 2, 6, 17, 128] {
                for anchor in [0, w / 2, w] {
                    for full in [true, false] {
                        let req = json!({"width":w,"height":h,"anchor":anchor,"overview":full,"desks":n,"screenH":h+52});
                        let strip = desktops(&req);
                        let get = |k: &str| strip[k].as_i64().unwrap();
                        assert!(get("x") >= 8 && get("x") + get("w") + 8 <= w);
                        assert_eq!(get("y") + get("h") + 8, h);
                        assert!(get("visible") > 0 && get("visible") <= n + 1);
                        assert!(get("step") * get("visible") + 2 * get("offset") <= get("w"));
                        assert_eq!(get("pw") + 28, get("step"));
                        if full {
                            assert_eq!(get("w"), w - 16);
                        }
                        if w == 1600 {
                            assert_eq!((get("ph"), get("pw"), get("h")), (124, 220, 174));
                        }
                    }
                }
            }
        }
    }
    #[test]
    fn overview_cards_and_desktops_do_not_overlap() {
        for (w, h) in [(360, 384), (800, 540), (1600, 848), (2560, 1388)] {
            for n in [1, 5, 45] {
                let windows = vec![[800, 600]; n];
                let v = layout(
                    &json!({"width":w,"height":h,"overview":true,"desks":3,"windows":windows}),
                );
                let r = &v["switcher"];
                let bottom = r["strip"]["y"].as_i64().unwrap();
                assert!(r["h"].as_i64().unwrap() + 12 <= bottom);
            }
        }
    }

    #[test]
    fn switcher_adapts_to_many_windows_and_scale_factors() {
        for (w, h) in [
            (360, 384),
            (800, 540),
            (1600, 848),
            (1920, 1028),
            (2560, 1388),
            (3440, 1440),
        ] {
            for overview in [true, false] {
                for n in [0, 1, 3, 7, 15, 49, 115] {
                    let windows = (0..n)
                        .map(|i| [[180, 600], [1440, 850], [450, 420], [3840, 120]][i % 4])
                        .collect::<Vec<_>>();
                    let result = layout(
                        &json!({"width":w,"height":h,"windows":windows,"overview":overview}),
                    );
                    let obj = &result["switcher"];
                    let (pw, ph) = (obj["w"].as_i64().unwrap(), obj["h"].as_i64().unwrap());
                    assert!(pw > 0 && ph > 0 && pw <= w && ph <= h);
                    let cards: Vec<[i64; 6]> =
                        serde_json::from_value(obj["cards"].clone()).unwrap();
                    assert_eq!(cards.len(), n);
                    for (idx, &[x, y, a, b, p, _]) in cards.iter().enumerate() {
                        assert!(x >= 0 && y >= 0 && x + a <= pw && y + b <= ph);
                        for &[x2, y2, a2, b2, p2, _] in &cards[..idx] {
                            assert!(
                                p != p2
                                    || x >= x2 + a2
                                    || y >= y2 + b2
                                    || y + b <= y2
                                    || x + a <= x2
                            );
                        }
                    }
                }
            }
        }
    }
    #[test]
    fn taskbar_sample_and_frames() {
        let req = |w, h, frames: Vec<[i64; 2]>| {
            thumbnails(&json!({"frames":frames,"width":w,"height":h,
            "anchor":w/2,"serial":4,"count":frames.len()}))["thumbnails"]
                .clone()
        };
        let s = req(1600, 848, vec![[1600, 1016]]);
        assert_eq!(s["cards"], json!([[5, 5, 206, 157, 0, 0]]));
        assert_eq!(
            (s["w"].as_i64(), s["h"].as_i64(), s["y"].as_i64()),
            (Some(216), Some(167), Some(675))
        );
        let mixed = req(1600, 848, vec![[600, 1000], [850, 800], [1280, 720]]);
        let c = &mixed["cards"];
        assert!(c[0][2].as_i64() < c[1][2].as_i64() && c[1][2].as_i64() < c[2][2].as_i64());
        for w in [320, 500, 1280, 1600, 2500] {
            for n in [1, 2, 4, 7, 12, 25, 65] {
                let r = req(w, 600, vec![[1600, 900]; n]);
                assert_eq!(r["cards"].as_array().unwrap().len(), n);
                assert!(r["w"].as_i64().unwrap() <= w - 16);
                assert_eq!(r["list"], n * 210 + 6 > (w - 16) as usize);
                assert!(r["y"].as_i64().unwrap() >= 0);
            }
        }
    }
    #[test]
    fn thumbnails_remain_on_their_monitor() {
        for w in [320, 480, 1024, 1600, 2560] {
            for anchor in [0, w / 2, w] {
                for n in [1, 2, 5, 9, 80] {
                    let v = thumbnails(&json!({"anchor":anchor,"width":w,"height":848,"count":n}));
                    let r = &v["thumbnails"];
                    let left = r["x"].as_i64().unwrap();
                    let top = r["y"].as_i64().unwrap();
                    let width = r["w"].as_i64().unwrap();
                    let height = r["h"].as_i64().unwrap();
                    assert!(left >= 8 && left + width <= w - 8 && top >= 0 && top + height == 838);
                    let cards: Vec<[i64; 6]> = serde_json::from_value(r["cards"].clone()).unwrap();
                    assert_eq!(cards.len(), n);
                    for [x, y, a, b, page, _] in cards {
                        assert!(x >= 5 && y >= 5 && x + a <= width - 5 && y + b <= height - 5);
                        assert!(page < r["pages"].as_i64().unwrap());
                    }
                }
            }
        }
    }
    #[test]
    fn balanced_preview_pages_keep_their_order_and_size() {
        for h in [200, 500, 848, 1388] {
            for n in [7, 21, 22, 23, 25, 43, 44, 45, 89, 234, 8192] {
                let layout = thumbnails(&json!({"width":1600,"height":h,"count":n}));
                let r = &layout["thumbnails"];
                let pages = r["pages"].as_u64().unwrap() as usize;
                let cards: Vec<[i64; 6]> = serde_json::from_value(r["cards"].clone()).unwrap();
                let mut rows = vec![0_i64; pages];
                let mut last = 0;
                assert_eq!(cards.len(), n);
                for (i, [_, y, _, height, p, id]) in cards.into_iter().enumerate() {
                    assert_eq!(id, i as i64);
                    assert!(p >= last && p <= last + 1);
                    last = p;
                    let row = &mut rows[p as usize];
                    assert_eq!(y, 5 + *row * height);
                    *row += 1;
                }
                assert!(rows.iter().all(|&r| r > 0));
                assert!(rows.iter().max().unwrap() - rows.iter().min().unwrap() <= 1);
                assert!(r["y"].as_i64().unwrap() >= 0);
                if n == 25 && h == 848 {
                    assert_eq!(rows, [13, 12]);
                    assert_eq!(r["h"], 502);
                }
            }
        }
    }
    #[test]
    fn centered_and_aspect_aware() {
        let res = layout(
            &json!({"serial":7,"windows":[[200,600],[1600,900],[600,500]],"width":1600,"height":900}),
        );
        let panel = &res["switcher"];
        assert_eq!(panel["serial"], 7);
        let cards: Vec<[i64; 6]> = serde_json::from_value(panel["cards"].clone()).unwrap();
        assert!(cards[1][2] > cards[2][2] && cards[2][2] > cards[0][2]);
        assert_eq!(
            cards[0][0],
            panel["w"].as_i64().unwrap() - cards[2][0] - cards[2][2]
        );
    }
}
