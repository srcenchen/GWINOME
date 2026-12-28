//! Windows 11 windowed Alt+Tab. Work in logical pixels, keeping the MRU
//! order intact across changes of row, page and thumbnail size.
use serde_json::{Value, json};

fn fit(v: &Value, height: i64, room: i64) -> i64 {
    let w = v[0].as_i64().unwrap_or(4).clamp(1, 65535);
    let h = v[1].as_i64().unwrap_or(3).clamp(1, 65535);
    let aspect = (height * w + h / 2) / h;
    // Allow a readable icon, caption and dismiss button on very tall windows.
    aspect.clamp(132, 400).min(room)
}
fn rows(windows: &[Value], limit: i64, image: i64, gap: i64) -> Vec<Vec<i64>> {
    let mut out = vec![];
    let mut row = vec![];
    let mut used = 0;
    for v in windows {
        let width = fit(v, image, limit);
        if !row.is_empty() && used + gap + width > limit {
            out.push(std::mem::take(&mut row));
            used = 0;
        }
        if !row.is_empty() {
            used += gap;
        }
        row.push(width);
        used += width;
    }
    if !row.is_empty() {
        out.push(row);
    }
    // Avoid a lonely last thumbnail when moving the previous row's tail
    // reduces the ragged edge without changing order or increasing row count.
    for i in (1..out.len()).rev() {
        let (before, after) = out.split_at_mut(i);
        let (a, b) = (&mut before[i - 1], &mut after[0]);
        let (mut aa, mut bb) = (line(a, gap), line(b, gap));
        while a.len() > 1 && aa > bb {
            let w = a[a.len() - 1];
            if bb + w + gap > limit || (aa - bb - 2 * (w + gap)).abs() >= aa - bb {
                break;
            }
            a.pop();
            b.insert(0, w);
            aa -= w + gap;
            bb += w + gap;
        }
    }
    out
}
fn line(a: &[i64], gap: i64) -> i64 {
    a.iter().sum::<i64>() + a.len().saturating_sub(1) as i64 * gap
}
pub fn layout(r: &Value, w: i64, h: i64, windows: &[Value]) -> Value {
    let pad = 60.min((h - 164) / 2).min(w / 10).max(22);
    let gap = 26;
    let header = r["captionHeight"].as_i64().unwrap_or(40).clamp(40, 65);
    let edge = if w >= 800 { 44 } else { 16 };
    let limit = w - 2 * (pad + edge);
    let budget = (h - 2 * pad - 48).max(header + 60);
    let mut image = 252.min(budget - header);
    let min = image.min(96);
    let (lines, n) = loop {
        let lines = rows(windows, limit, image, gap);
        let n = ((budget + gap) / (header + image + gap)).max(1) as usize;
        if lines.len() <= n || image <= min {
            break (lines, n);
        }
        image = (image - 4).max(min);
    };
    let height = header + image;
    let pages = lines.len().div_ceil(n).max(1);
    let pw = 2 * pad + lines.iter().map(|v| line(v, gap)).max().unwrap_or(0);
    let ph = 2 * pad + (lines.len().min(n) as i64 * (height + gap) - gap).max(0);
    let mut cards = Vec::with_capacity(windows.len());
    for (i, items) in lines.iter().enumerate() {
        let page = i / n;
        let count = (lines.len() - page * n).min(n) as i64;
        let y = (ph - count * (height + gap) + gap) / 2 + (i % n) as i64 * (height + gap);
        let mut x = (pw - line(items, gap)) / 2;
        for &width in items {
            cards.push([x, y, width, height, page as i64, i as i64]);
            x += width + gap;
        }
    }
    json!({"switcher":{"serial":r["serial"],"w":pw,"h":ph,"pages":pages,"cards":cards,"caption":header,
            "ring":11,"radius":8,"pad":pad}})
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn picture_and_companion_group() {
        let v = layout(
            &Value::Null,
            1920,
            1028,
            &[
                json!([195, 252]),
                json!([398, 252]),
                json!([195, 252]),
                json!([326, 252]),
            ],
        );
        let p = &v["switcher"];
        assert_eq!(
            p["cards"],
            json!([
                [60, 60, 195, 292, 0, 0],
                [281, 60, 398, 292, 0, 0],
                [705, 60, 195, 292, 0, 0],
                [926, 60, 326, 292, 0, 0]
            ])
        );
        assert_eq!(p["w"], 1312);
        assert_eq!(p["h"], 412);
        assert_eq!(p["ring"], 11);
    }
    #[test]
    fn narrow_screen_and_large_caption() {
        for (w, h) in [
            (320, 250),
            (460, 380),
            (850, 620),
            (1920, 1028),
            (3200, 1950),
        ] {
            for k in [1, 4, 17, 85, 194] {
                let a: Vec<Value> = (0..k).map(|i| json!([i * 69 - 10, 660 - i * 6])).collect();
                let v = layout(&json!({"captionHeight":65}), w, h, &a);
                let p = &v["switcher"];
                let width = p["w"].as_i64().unwrap();
                let height = p["h"].as_i64().unwrap();
                assert!(width <= w && height <= h && p["caption"] == 65);
                let cards: Vec<[i64; 6]> = serde_json::from_value(p["cards"].clone()).unwrap();
                assert_eq!(cards.len(), a.len());
                for (i, [x, y, cw, ch, page, row]) in cards.iter().copied().enumerate() {
                    assert!(x >= 11 && y >= 11 && x + cw + 11 <= width && y + ch + 11 <= height);
                    if i > 0 {
                        let [lx, ly, lw, lh, lp, lr] = cards[i - 1];
                        assert!(
                            page > lp
                                || page == lp
                                    && (row > lr && y >= ly + lh + 26
                                        || row == lr && x == lx + lw + 26)
                        );
                    }
                }
            }
        }
    }
}
