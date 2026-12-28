// Quick Settings media surface. Pixels in the Windows light and dark references
// are 125% and 150%, respectively. The shell applies its output scale once.
// Keep the transport centred even when the title or player count changes.
use super::{V, json};

fn card(short: bool) -> V {
    let (height, y, art, art_y) = if short {
        (112, 88, 38, 30)
    } else {
        (178, 136, 58, 46)
    };
    let width = 360;
    let inset = 24;
    let right = width - inset;
    let detail = if short { 47 } else { 76 };
    let label_width = right - art - 14 - inset;
    let hit = if short { 38 } else { 44 };
    let header_y = if short { 16 } else { 25 };
    let source_hit = if short { 26 } else { 32 };
    let sources = [258, 302].map(|x| [x, header_y - source_hit / 2, 36, source_hit]);
    let keys = [-1, 0, 1].map(|offset| [width / 2 + offset * 66 - hit / 2, y - hit / 2, hit, hit]);
    json!({
        "size": [width, height], "gap": 12,
        "header": [inset, header_y],
        "sources": sources,
        "info": [inset, detail, label_width], "cover": [right-art, art_y, art, art],
        "transport":keys
    })
}

pub fn layouts() -> V {
    json!([card(false), card(true)])
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn measurements() {
        let c = card(false);
        let coords = |p: &V| {
            p.as_array()
                .unwrap()
                .iter()
                .map(|v| v.as_i64().unwrap())
                .collect::<Vec<_>>()
        };
        for (i, button) in c["transport"].as_array().unwrap().iter().enumerate() {
            let v = coords(button);
            let cx = (v[0] + v[2] / 2) as f64;
            let cy = (v[1] + v[3] / 2) as f64;
            // Measured at 125%, relative to the left and top card edges.
            assert!((cx * 1.25 - [142., 225., 307.][i]).abs() <= 1.);
            assert!((cy * 1.25 - 171.).abs() <= 1.);
        }
        assert_eq!(c["size"], json!([360, 178]));
        assert_eq!(c["cover"], json!([278, 46, 58, 58]));
    }
    #[test]
    fn targets_never_collide() {
        for c in layouts().as_array().unwrap() {
            let h = c["size"][1].as_i64().unwrap();
            for button in c["sources"].as_array().unwrap() {
                let top = button[1].as_i64().unwrap();
                assert!(
                    top >= 0 && top + button[3].as_i64().unwrap() < c["cover"][1].as_i64().unwrap()
                );
            }
            let mut right = 0;
            for b in c["transport"].as_array().unwrap() {
                let (x, y, w, l) = (
                    b[0].as_i64().unwrap(),
                    b[1].as_i64().unwrap(),
                    b[2].as_i64().unwrap(),
                    b[3].as_i64().unwrap(),
                );
                assert!(x > right && w >= 38 && l >= 38 && x + w <= 360 && y + l <= h);
                assert!(y >= c["cover"][1].as_i64().unwrap() + c["cover"][3].as_i64().unwrap());
                right = x + w;
            }
            assert_eq!(
                c["info"][0].as_i64().unwrap() + c["info"][2].as_i64().unwrap() + 14,
                c["cover"][0].as_i64().unwrap()
            );
        }
    }
}
