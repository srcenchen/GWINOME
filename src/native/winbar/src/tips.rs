//! Tooltip policy & placement in stage coordinates. Never accepts application
//! names, battery state or network identity from the compositor.
use serde_json::{Value as V, json};
const MAX_WIDTH: i64 = 320;

pub fn policy() -> V {
    json!({"wait":400,"between":200,"display":5000,"in":167,"out":83,
           "max":MAX_WIDTH,"padding":[6,9,8,9],"size":12,"edge":1,"radius":4})
}
fn rect(v: &V) -> Option<[i64; 4]> {
    let mut a = [0; 4];
    for (i, n) in a.iter_mut().enumerate() {
        *n = v[i].as_i64()?.clamp(-1_000_000, 1_000_000);
    }
    (a[2] > 0 && a[3] > 0).then_some(a)
}
fn place(v: &V) -> Option<[i64; 4]> {
    let [mx, my, mw, mh] = rect(&v["monitorRect"])?;
    let [x, y, w, h] = rect(&v["anchor"])?;
    if x >= mx + mw || y >= my + mh || x + w <= mx || y + h <= my {
        return None;
    }
    let s = v["scale"].as_i64()?.clamp(1, 8);
    let pad = 4 * s;
    let gap = 6 * s;
    let tw = v["size"][0].as_i64()?.min(MAX_WIDTH * s).min(mw - 2 * pad);
    let th = v["size"][1].as_i64()?.min(mh - 2 * pad);
    if tw < 1 || th < 1 {
        return None;
    }
    let l = (x + (w - tw).div_euclid(2)).clamp(mx + pad, mx + mw - pad - tw);
    let top = y - gap - th;
    let below = y + h + gap;
    let t = if top >= my + pad {
        top
    } else if below + th <= my + mh - pad {
        below
    } else {
        return None;
    };
    Some([l, t, tw, th])
}
pub fn layout(v: &V) -> V {
    json!({"tip":{"serial":v["serial"],"box":place(v)}})
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn centered_and_at_clock() {
        let mut v =
            json!({"monitorRect":[0,0,1600,900],"anchor":[779,848,42,52],"scale":1,"size":[64,32]});
        assert_eq!(place(&v), Some([768, 810, 64, 32]));
        v["anchor"] = json!([1589, 848, 11, 52]);
        v["size"] = json!([116, 32]);
        assert_eq!(place(&v), Some([1480, 810, 116, 32]));
    }
    #[test]
    fn negative_origin_overflow_and_scale() {
        let v = json!({"monitorRect":[-2880,-100,2880,1620],"anchor":[-98,1370,84,84],"scale":2,"size":[174,64]});
        assert_eq!(place(&v), Some([-182, 1294, 174, 64]));
        assert!(layout(&v)["tip"]["box"].is_array());
    }
    #[test]
    fn fallback_and_validation() {
        let mut v = json!({"monitorRect":[0,-20,300,400],"anchor":[95,-10,40,60],"scale":1,"size":[500,40]});
        assert_eq!(place(&v), Some([4, 56, 292, 40]));
        v["size"] = json!([50, 0]);
        assert!(place(&v).is_none());
        v["size"] = json!([80, 40]);
        v["anchor"] = json!([444, 15, 30, 30]);
        assert!(place(&v).is_none());
        assert!(place(&V::Null).is_none());
    }
    #[test]
    fn no_offscreen_or_overlap() {
        for s in 1..=4 {
            for width in [250, 320, 800, 3440] {
                for x in (-20..width).step_by(11) {
                    let v = json!({"monitorRect":[-width*s,0,width*s,900*s],
                        "anchor":[(x-width)*s,848*s,42*s,52*s],"scale":s,"size":[281*s,36*s]});
                    let [a, b, w, h] = place(&v).unwrap();
                    assert!(a >= (4 - width) * s && a + w <= -4 * s);
                    assert_eq!(b + h, 842 * s);
                }
            }
        }
    }
}
