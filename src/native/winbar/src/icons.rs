//! Normalize the visible extent, not the outer SVG viewport. Transparent icon
//! margins vary even between applications in the same icon theme.
use gdk_pixbuf::{
    Pixbuf,
    gio::{File, prelude::FileExt},
    glib::{gobject_ffi::g_object_unref, translate::from_glib_full},
};
use gtk4_sys as gtk;
use serde_json::{Value, json};
use std::{collections::HashMap, ffi::CString, path::PathBuf, ptr};

const SAMPLE: i32 = 104;
#[derive(Default)]
pub struct Metrics {
    revision: u64,
    cache: HashMap<String, Artwork>,
}
fn resolve(name: &str, theme_name: &str) -> Option<PathBuf> {
    if name.starts_with('/') {
        return Some(PathBuf::from(name));
    }
    let name = CString::new(name).ok()?;
    let theme_name = CString::new(theme_name).ok()?;
    // SAFETY: GTK builds a private display-independent theme on this one thread.
    // Lookup returns full references. The GFile wrapper takes ownership of the file.
    unsafe {
        let theme = gtk::gtk_icon_theme_new();
        if theme.is_null() {
            return None;
        }
        gtk::gtk_icon_theme_set_theme_name(theme, theme_name.as_ptr());
        // In this display-less worker GTK cannot always resolve its own
        // missing-image fallback. Let Shell render unknown icons instead.
        if gtk::gtk_icon_theme_has_icon(theme, name.as_ptr()) == 0 {
            g_object_unref(theme.cast());
            return None;
        }
        let paint = gtk::gtk_icon_theme_lookup_icon(
            theme,
            name.as_ptr(),
            ptr::null_mut(),
            26,
            1,
            gtk::GTK_TEXT_DIR_NONE,
            0,
        );
        g_object_unref(theme.cast());
        if paint.is_null() {
            return None;
        }
        let file: Option<File> = from_glib_full(gtk::gtk_icon_paintable_get_file(paint));
        g_object_unref(paint.cast());
        file?.path()
    }
}
#[derive(Clone, Copy, Debug, PartialEq)]
struct Bounds {
    x0: i32,
    y0: i32,
    x1: i32,
    y1: i32,
}
impl Bounds {
    fn side(self) -> i32 {
        (self.x1 - self.x0).max(self.y1 - self.y0)
    }
}
fn ink(pix: &Pixbuf) -> Option<Bounds> {
    let data = pix.read_pixel_bytes();
    let bytes = data.as_ref();
    let stride = pix.rowstride() as usize;
    let channels = pix.n_channels() as usize;
    let (w, h) = (pix.width(), pix.height());
    let mut b = Bounds {
        x0: w,
        y0: h,
        x1: 0,
        y1: 0,
    };
    for y in 0..h {
        for x in 0..w {
            let at = y as usize * stride + x as usize * channels;
            if pix.has_alpha() && *bytes.get(at + 3)? < 112 {
                continue;
            }
            b.x0 = b.x0.min(x);
            b.y0 = b.y0.min(y);
            b.x1 = b.x1.max(x + 1);
            b.y1 = b.y1.max(y + 1);
        }
    }
    (b.side() > 0).then_some(b)
}
fn load(name: &str, limit: i32, theme: &str) -> Option<(Pixbuf, Bounds)> {
    let file = resolve(name, theme)?;
    let info = file.metadata().ok()?;
    if !info.is_file() || info.len() > 8_388_608 {
        return None;
    }
    let pix = Pixbuf::from_file_at_scale(file, limit, limit, true).ok()?;
    let bounds = ink(&pix)?;
    Some((pix, bounds))
}
fn extent(name: &str, theme: &str) -> Option<(i32, i32, i32)> {
    let (pix, b) = load(name, SAMPLE, theme)?;
    Some((
        b.side(),
        pix.width() - b.x0 - b.x1,
        pix.height() - b.y0 - b.y1,
    ))
}
// The artwork of SNI icons often occupies just 60% of a transparent
// Chromium or Electron texture. Do not replace it or its live badges.
pub fn indicator(name: &str, theme: &str) -> Option<Value> {
    let (visible, dx, dy) = extent(name, theme)?;
    let size = (17.0 * SAMPLE as f64 / visible as f64).clamp(16., 26.);
    let shift = |v: i32| {
        (v as f64 * size / (2. * SAMPLE as f64))
            .clamp(-2., 2.)
            .round()
    };
    Some(json!([size / 20., shift(dx), shift(dy)]))
}
// Render the ink of a file icon into a small, bounded texture. Enlarging
// its outer viewport can bleed into the next button or distort the hit area.
// Keep 4 logical pixels around the visible shape for soft edges and shadows.
const TILE: i32 = 34;
const DENSITY: i32 = 3;
fn center_ink(src: &Pixbuf, b: Bounds, goal: i32) -> Option<Pixbuf> {
    use gdk_pixbuf::{Colorspace, InterpType};
    let side = TILE * DENSITY;
    let dst = Pixbuf::new(Colorspace::Rgb, true, 8, side, side)?;
    dst.fill(0);
    let z = f64::from(goal * DENSITY) / f64::from(b.side());
    let axis = |sum: i32, len: i32| {
        let offset = (f64::from(side) - f64::from(sum) * z) / 2.;
        let left = (offset.round() as i32).clamp(0, side);
        let right = ((offset + f64::from(len) * z).round() as i32).clamp(0, side);
        (offset, left, right - left)
    };
    let (ox, x, w) = axis(b.x0 + b.x1, src.width());
    let (oy, y, h) = axis(b.y0 + b.y1, src.height());
    if w < 1 || h < 1 {
        return None;
    }
    let filter = if z > 6. {
        InterpType::Nearest
    } else {
        InterpType::Bilinear
    };
    src.scale(&dst, x, y, w, h, ox, oy, z, z, filter);
    // GdkPixbuf rounds its destination offset before sampling. Take out
    // the remaining whole texture pixel without resampling the image.
    let u = ink(&dst)?;
    let (dx, dy) = ((side - u.x0 - u.x1) / 2, (side - u.y0 - u.y1) / 2);
    if dx == 0 && dy == 0 {
        return Some(dst);
    }
    let aligned = Pixbuf::new(Colorspace::Rgb, true, 8, side, side)?;
    aligned.fill(0);
    dst.copy_area(
        (-dx).max(0),
        (-dy).max(0),
        side - dx.abs(),
        side - dy.abs(),
        &aligned,
        dx.max(0),
        dy.max(0),
    );
    Some(aligned)
}
struct Artwork {
    geometry: [i32; 3],
    bitmap: bool,
    // Each texture crosses the taskbar pipe just once per catalog version.
    payload: Option<String>,
}
fn measure(name: &str, theme: &str) -> Option<Artwork> {
    let file = name.starts_with('/');
    let (pix, b) = load(name, if file { SAMPLE * 3 } else { SAMPLE }, theme)?;
    let goal = match name {
        "org.gnome.Nautilus" | "firefox" => 27,
        _ => 26,
    };
    let len = pix.width().max(pix.height());
    let size = (goal * len + b.side() / 2) / b.side();
    let center =
        |d: i32| ((42 - size) as f32 * 0.5 + (d * size) as f32 / (len * 2) as f32).round() as i32;
    let x = center(pix.width() - b.x0 - b.x1);
    let y = center(pix.height() - b.y0 - b.y1);
    if file || size > 36 || x.min(y) < 0 || x.max(y) + size > 42 {
        let pic = center_ink(&pix, b, goal)?;
        let bytes = pic.save_to_bufferv("png", &[]).ok()?;
        let data = gdk_pixbuf::glib::base64_encode(&bytes);
        return Some(Artwork {
            geometry: [TILE, 4, 4],
            bitmap: true,
            payload: Some(data.to_string()),
        });
    }
    Some(Artwork {
        geometry: [size, x, y],
        bitmap: false,
        payload: None,
    })
}
impl Metrics {
    pub fn begin(&mut self, revision: u64) {
        if revision != self.revision {
            self.cache.clear();
            self.revision = revision;
        }
    }
    pub fn normalize(&mut self, frame: &mut Value, icons: &Value, theme: &str) {
        for task in frame["items"].as_array_mut().into_iter().flatten() {
            if task["kind"] != "task" {
                continue;
            }
            let Some(id) = task["id"].as_str() else {
                continue;
            };
            let Some(name) = icons[id].as_str() else {
                continue;
            };
            let art = self.cache.entry(name.to_owned()).or_insert_with(|| {
                measure(name, theme).unwrap_or(Artwork {
                    geometry: [26, 8, 8],
                    bitmap: false,
                    payload: None,
                })
            });
            let [size, x, y] = art.geometry;
            task["size"] = json!(size);
            task["dx"] = json!(x);
            task["dy"] = json!(y);
            if art.bitmap {
                task["texture"] = json!(name);
                if let Some(data) = art.payload.take() {
                    task["png"] = Value::String(data);
                }
            }
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn padded_icons() {
        if let Some(v) = measure("org.gnome.Nautilus", "Adwaita") {
            assert!((26..=32).contains(&v.geometry[0]));
        }
        assert!(measure("bad\0name", "Adwaita").is_none());
    }

    #[test]
    fn missing_theme_and_icon_use_default_geometry() {
        let mut metrics = Metrics::default();
        let mut frame = json!({"items":[{"kind":"task","id":"app"}]});
        let icons = json!({"app":"winbar-missing-test-icon"});
        metrics.normalize(&mut frame, &icons, "winbar-missing-test-theme");
        assert_eq!(frame["items"][0]["size"], 26);
        assert_eq!(frame["items"][0]["dx"], 8);
    }
    #[test]
    fn visible_center_and_size() {
        for (w, h, x, y, a, c) in [
            (64, 64, 6, 15, 20, 20),
            (64, 64, 17, 7, 42, 22),
            (80, 56, 0, 0, 80, 56),
            (16, 81, 11, 43, 4, 19),
            (40, 40, 37, 37, 3, 3),
        ] {
            let p = Pixbuf::new(gdk_pixbuf::Colorspace::Rgb, true, 8, w, h).unwrap();
            p.fill(0);
            assert_eq!(ink(&p), None);
            p.new_subpixbuf(x, y, a, c).fill(0x123456ff);
            let target = center_ink(&p, ink(&p).unwrap(), 26).unwrap();
            let u = ink(&target).unwrap();
            assert!((u.side() - 78).abs() <= 1, "{u:?}");
            assert!(
                (u.x0 + u.x1 - 102).abs() <= 1 && (u.y0 + u.y1 - 102).abs() <= 1,
                "{u:?}"
            );
        }
    }
    #[test]
    fn single_transfer() {
        let mut metrics = Metrics::default();
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../extensions/taskbar/icons/view.svg");
        let icons = json!({"a":path,"b":path});
        for epoch in [2, 4] {
            metrics.begin(epoch);
            for monitor in 0..2 {
                let mut frame =
                    json!({"items":[{"kind":"task","id":"a"},{"kind":"task","id":"b"}]});
                metrics.normalize(&mut frame, &icons, "Adwaita");
                assert_eq!(frame["items"][0]["png"].is_string(), monitor == 0);
                assert!(frame["items"][1]["png"].is_null());
                assert_eq!(frame["items"][1]["texture"], icons["b"]);
            }
        }
    }
}
