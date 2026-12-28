// Precompute all positions in compositor coordinates with the taskbar frame.
// Volume keys should never have to wait for a round trip through the pipe.
use super::{H, V, json};

fn plan(display: &V) -> Option<V> {
    let id = display["id"].as_u64()?;
    let x = display["x"].as_i64()?;
    let y = display["y"].as_i64()?;
    let width = display["width"].as_i64()?;
    let height = display["height"].as_i64()?;
    let f = display["scale"].as_i64()?.clamp(1, 8);
    let w = 192 * f;
    let h = 48 * f;
    if width < w || height < h {
        return None;
    }
    let center = x + (width - w) / 2;
    let top = y + (16 * f).min(height - h);
    let left = x + (16 * f).min(width - w);
    // The bottom position stays put while the bar is hidden or an app goes fullscreen.
    let bottom = y + (height - (H + 14) * f - h).max(0);
    Some(json!({
        "id":id, "bounds":[x,y,width,height], "scale":f, "size":[w,h],
        "positions":[[center,bottom],[left,top],[center,top]],
        "icon":[12*f,16*f,16*f], "track":[42*f,22*f,110*f,4*f],
        "readout":[154*f,36*f],
    }))
}

pub fn frames(displays: &V) -> Vec<V> {
    displays
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(plan)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    fn sample(x: i64, y: i64, width: i64, height: i64, scale: i64) -> V {
        json!({"id":0,"x":x,"y":y,"width":width,"height":height,"scale":scale})
    }
    #[test]
    fn osd_reference_proportions_and_taskbar_clearance() {
        let v = plan(&sample(0, 0, 1600, 900, 1)).unwrap();
        assert_eq!(v["size"], json!([192, 48]));
        assert_eq!(v["positions"], json!([[704, 786], [16, 16], [704, 16]]));
        assert_eq!(v["track"], json!([42, 22, 110, 4]));
    }
    #[test]
    fn osd_keeps_position_across_scales_and_negative_origins() {
        for f in 1..=4 {
            let v = plan(&sample(-1920 * f, -37, 1920 * f, 1080 * f, f)).unwrap();
            assert_eq!(
                v["positions"],
                json!([
                    [-1056 * f, 966 * f - 37],
                    [-1904 * f, 16 * f - 37],
                    [-1056 * f, 16 * f - 37]
                ])
            );
            assert_eq!(v["readout"], json!([154 * f, 36 * f]));
        }
        let both = frames(&json!([
            sample(0, 0, 2560, 1440, 1),
            sample(2560, 0, 1920, 1080, 1)
        ]));
        assert_eq!(both[0]["positions"][0], json!([1184, 1326]));
        assert_eq!(both[1]["positions"][0], json!([3424, 966]));
    }
    #[test]
    fn osd_bounds_and_missing_frames() {
        assert!(frames(&V::Null).is_empty());
        assert!(plan(&sample(0, 0, 120, 440, 1)).is_none());
        let v = plan(&sample(150, -180, 193, 49, 1)).unwrap();
        assert_eq!(
            v["positions"],
            json!([[150, -180], [151, -179], [150, -179]])
        )
    }
}
