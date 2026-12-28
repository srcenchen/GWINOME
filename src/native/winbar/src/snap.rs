//! Each tile is a slice of the work area, represented in twelfths. Round
//! shared boundaries only once, even on monitors with a negative origin.
use serde_json::{Value, json};
type Zone = [i64; 4];
const LAYOUTS: &[&[Zone]] = &[
    &[[0, 0, 6, 12], [6, 0, 6, 12]],
    &[[0, 0, 8, 12], [8, 0, 4, 12]],
    &[[0, 0, 4, 12], [4, 0, 4, 12], [8, 0, 4, 12]],
    &[[0, 0, 6, 12], [6, 0, 6, 6], [6, 6, 6, 6]],
    &[[0, 0, 6, 6], [6, 0, 6, 6], [0, 6, 6, 6], [6, 6, 6, 6]],
    &[[0, 0, 3, 12], [3, 0, 6, 12], [9, 0, 3, 12]],
];
fn rect([x, y, w, h]: Zone, &[l, t, a, b]: &Zone) -> Zone {
    [
        x + l * w / 12,
        y + t * h / 12,
        (l + a) * w / 12 - l * w / 12,
        (t + b) * h / 12 - t * h / 12,
    ]
}

pub fn picker(request: &Value) -> Value {
    let a = &request["area"];
    let bounds = [
        a[0].as_i64().unwrap_or(0).clamp(-131072, 131072),
        a[1].as_i64().unwrap_or(0).clamp(-131072, 131072),
        a[2].as_i64().unwrap_or(1024).clamp(1, 131072),
        a[3].as_i64().unwrap_or(768).clamp(1, 131072),
    ];
    let width = (bounds[2] / request["scale"].as_i64().unwrap_or(1).clamp(1, 8)).max(320);
    let bar = request["bar"] == true;
    let columns = if bar && width >= 724 { 6 } else { 3 };
    let pad = if bar { 14 } else { 16 };
    let gutter = if bar { 14 } else { 12 };
    let w = if bar {
        ((width - 2 * pad - 36 + gutter) / columns - gutter).clamp(64, 106)
    } else {
        94
    };
    let h = if bar { w * 2 / 3 } else { 64 };
    let size = [
        2 * pad + columns * (w + gutter) - gutter,
        2 * pad + 6 / columns * (h + gutter) - gutter,
    ];
    let mut zones = vec![];
    let mut layouts = vec![];
    for (idx, layout) in LAYOUTS.iter().enumerate() {
        let i = idx as i64;
        let icon = [
            pad + (i % columns) * (w + gutter),
            pad + (i / columns) * (h + gutter),
            w,
            h,
        ];
        layouts.push(icon);
        for (n, z) in layout.iter().enumerate() {
            let mut box_rect = rect(icon, z);
            let x_gap = if z[0] > 0 { 2 } else { 0 };
            let y_gap = if z[1] > 0 { 2 } else { 0 };
            box_rect[0] += x_gap;
            box_rect[1] += y_gap;
            box_rect[2] -= x_gap + if z[0] + z[2] < 12 { 2 } else { 0 };
            box_rect[3] -= y_gap + if z[1] + z[3] < 12 { 2 } else { 0 };
            zones.push(json!([box_rect, rect(bounds, z), idx, n]));
        }
    }
    json!({"snap":zones,"layouts":layouts,"size":size,"area":bounds,
     "window":request["window"],"monitor":request["monitor"],"serial":request["serial"]})
}

// Thumbnails live entirely inside the slot awaiting a window. Narrow slots
// can use a single column and additional candidates appear on later pages.
pub fn assist(r: &Value) -> Value {
    let n = r["count"].as_i64().unwrap_or(0).clamp(0, 8192);
    let w = r["width"].as_i64().unwrap_or(800).clamp(120, 32768);
    let h = r["height"].as_i64().unwrap_or(800).clamp(100, 32768);
    let gap = 12;
    let cols = ((w - 26) / (206 + gap)).clamp(1, 4).min(n.max(1));
    let rows = ((h - 48) / (148 + gap))
        .clamp(1, 4)
        .min(((n + cols - 1) / cols).max(1));
    let per_page = cols * rows;
    let pages = (n + per_page - 1) / per_page;
    let footer = if pages > 1 { 28 } else { 0 };
    let cw = ((w - 36 + gap) / cols - gap).min(340);
    let ch = ((h - 32 - footer + gap) / rows - gap)
        .min(248)
        .min(cw * 3 / 4 + 28);
    let mut slots = Vec::new();
    for i in 0..n {
        let page = i / per_page;
        let count = (n - page * per_page).min(per_page);
        let row = (i % per_page) / cols;
        let used_rows = (count + cols - 1) / cols;
        let used_cols = (count - row * cols).min(cols);
        let x = (w - used_cols * (cw + gap) + gap) / 2 + (i % cols) * (cw + gap);
        let y = (h - footer - used_rows * (ch + gap) + gap) / 2 + row * (ch + gap);
        slots.push([x, y, cw, ch, page, row]);
    }
    json!({"assist":{"serial":r["serial"],"cards":slots,"pages":pages,"columns":cols,
        "list":ch<90,"footer":footer}})
}

#[cfg(test)]
mod tests {
    use super::*;
    fn inside([x, y, w, h]: Zone, [a, b, c, d]: Zone) -> bool {
        w > 0 && h > 0 && x >= a && y >= b && x + w <= a + c && y + h <= b + d
    }
    fn distinct(a: Zone, b: Zone) -> bool {
        a[0] + a[2] <= b[0] || a[1] + a[3] <= b[1] || b[0] + b[2] <= a[0] || b[1] + b[3] <= a[1]
    }
    #[test]
    fn covers_all_pixels() {
        for bounds in [
            [-1919, 0, 1919, 1027],
            [2560, 1, 1920, 1027],
            [0, 0, 2560, 1388],
            [2, -905, 1315, 899],
        ] {
            for l in LAYOUTS {
                let mut placed = vec![];
                let mut pixels = 0;
                for z in *l {
                    let r = rect(bounds, z);
                    assert!(inside(r, bounds));
                    assert!(placed.iter().all(|&p| distinct(p, r)));
                    pixels += r[2] * r[3];
                    placed.push(r);
                }
                assert_eq!(pixels, bounds[2] * bounds[3]);
            }
        }
    }
    #[test]
    fn bar_and_flyout_share_targets() {
        for width in [640, 768, 1366, 1537, 2560] {
            let mut r = json!({"area":[-13,5,width,911],"scale":1,"serial":2});
            let a = picker(&r);
            r["bar"] = json!(true);
            let b = picker(&r);
            assert_eq!(a["snap"].as_array().unwrap().len(), 17);
            for i in 0..17 {
                assert_eq!(a["snap"][i][1], b["snap"][i][1]);
                let z: Zone = serde_json::from_value(b["snap"][i][0].clone()).unwrap();
                assert!(inside(
                    z,
                    [
                        0,
                        0,
                        b["size"][0].as_i64().unwrap(),
                        b["size"][1].as_i64().unwrap()
                    ]
                ));
            }
            assert!(b["size"][0].as_i64().unwrap() <= width);
        }
    }
    #[test]
    fn assist_centres_each_row_and_paginates() {
        for (w, h) in [(320, 220), (420, 397), (777, 848), (1280, 1388)] {
            for n in [1, 2, 3, 7, 19, 49] {
                let a = assist(&json!({"width":w,"height":h,"count":n}));
                let cards: Vec<[i64; 6]> =
                    serde_json::from_value(a["assist"]["cards"].clone()).unwrap();
                assert_eq!(cards.len(), n);
                for (i, &[x, y, cw, ch, p, _]) in cards.iter().enumerate() {
                    assert!(inside([x, y, cw, ch], [0, 0, w, h]));
                    assert!(cards[..i].iter().all(
                        |&[u, v, a, b, q, _]| p != q || distinct([x, y, cw, ch], [u, v, a, b])
                    ));
                }
            }
        }
    }
}
