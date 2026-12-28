//! Geometry for the Win+Tab window menu. The compositor sends only sizes,
//! relative pointer coordinates and the destination count, never desktop names.
use serde_json::{Value, json};

pub fn menu(r: &Value) -> Value {
    let dim =
        |k: &str, default: i64, lo: i64, hi: i64| r[k].as_i64().unwrap_or(default).clamp(lo, hi);
    let aw = dim("width", 1600, 160, 131072);
    let ah = dim("height", 848, 152, 131072);
    let count = dim("items", 1, 1, 4096);
    let px = dim("x", 0, 0, aw);
    let py = dim("y", 0, 0, ah);
    let margin = 6;
    // Two pixels each side vertically; 28px selection on a 32px pitch.
    let row = (dim("fontHeight", 18, 1, 128) + 10)
        .clamp(32, 72)
        .min((ah - 2 * margin - 4) / 6);
    let h = 6 * row + 4;
    let w = (dim("caption", 0, 0, 4096) + 83)
        .max(358)
        .min(aw - 2 * margin);
    let x = if px + w <= aw - margin { px } else { px - w };
    let y = if py + h <= ah - margin { py } else { py - h };
    let x = x.clamp(margin, aw - margin - w);
    let y = y.clamp(margin, ah - margin - h);
    let visible = count.min(((ah - margin * 2 - 4) / row).max(1));
    let sh = visible * row + 4;
    let sw = (dim("destination", 0, 0, 8192) + 77)
        .clamp(140, 385)
        .min(aw - 2 * margin);
    let right = x + w - 3;
    let left = x - sw + 3;
    let opens_left = right + sw > aw - margin && (left >= margin || x > aw - x - w);
    let sx = (if opens_left { left } else { right }).clamp(margin, aw - sw - margin);
    let sy = (y + 2 * row + 3).clamp(margin, ah - margin - sh);
    // On very narrow screens push a separate page over the parent so the
    // destination list stays legible without a small strip of active rows.
    let stacked = sx < x + w - 8 && sx + sw > x + 8;
    let sub = if stacked {
        [x, y.min(ah - margin - sh), w, sh]
    } else {
        [sx, sy, sw, sh]
    };
    json!({"switcher":{"serial":r["serial"],"viewMenu":{
        "box":[x,y,w,h],"sub":sub,"row":row,"visible":visible,
        "left":opens_left,"up":y<py,"stacked":stacked
    }}})
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn task_view_menu_matches_reference() {
        let v = menu(&json!({"x":466,"y":339,"width":1520,"height":848,"items":3}));
        let g = &v["switcher"]["viewMenu"];
        assert_eq!(g["box"], json!([466, 339, 358, 196]));
        assert_eq!(g["sub"], json!([821, 406, 140, 100]));
        assert_eq!(g["row"], 32);
        assert_eq!(g["left"], false);
    }
    #[test]
    fn menu_is_inside_work_area_at_every_edge() {
        for (w, h) in [
            (160, 152),
            (320, 250),
            (505, 350),
            (836, 503),
            (1600, 848),
            (2560, 1388),
        ] {
            for x in [-10, w / 2, w - 1, w + 90] {
                for y in [-1, 150, h / 2, h + 15] {
                    for n in [1, 3, 12, 188] {
                        for size in [18, 29, 66] {
                            let v = menu(
                                &json!({"x":x,"y":y,"width":w,"height":h,"items":n,"fontHeight":size,"caption":size*10,"destination":size*12}),
                            );
                            let g = &v["switcher"]["viewMenu"];
                            for k in ["box", "sub"] {
                                let field = |i: usize| g[k][i].as_i64().unwrap();
                                assert!(
                                    field(0) >= 6 && field(1) >= 6 && field(2) > 0 && field(3) > 0
                                );
                                assert!(
                                    field(0) + field(2) <= w - 6 && field(1) + field(3) <= h - 6
                                );
                            }
                            assert!((1..=n).contains(&g["visible"].as_i64().unwrap()));
                        }
                    }
                }
            }
        }
    }
    #[test]
    fn opens_left_and_up_or_uses_compact_page() {
        let v = menu(&json!({"x":1450,"y":831,"width":1500,"height":848,"items":4}));
        let g = &v["switcher"]["viewMenu"];
        assert_eq!(g["left"], true);
        assert_eq!(g["up"], true);
        assert_eq!(g["stacked"], false);
        let v = menu(&json!({"x":40,"y":88,"width":370,"height":500,"items":48}));
        assert_eq!(v["switcher"]["viewMenu"]["stacked"], true);
    }
}
