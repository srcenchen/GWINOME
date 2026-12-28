// Geometry is ready before the hotkey arrives. The one-shot pixel worker
// receives only the chosen bounding rectangle over a private pipe. It never
// reads the display or writes a temporary file.
use super::{V, json};
use gdk_pixbuf::{PixbufLoader, prelude::*};
use gtk4::cairo::{Context, FillRule, Format, ImageSurface, LineCap, LineJoin, Operator};
use pangocairo::{functions as text, pango};
use std::io::{self, Read, Write};
// All dimensions here are logical units. Clutter positions the finished
// strip relative to the live selection, without a round trip on pointer motion.
fn editor(width: i64) -> V {
    let groups: &[&[&str]] = &[
        &["move"],
        &[
            "rectangle",
            "ellipse",
            "line",
            "arrow",
            "pen",
            "marker",
            "mosaic",
        ],
        &["text", "red", "blue"],
        &["undo", "redo"],
        &["cancel", "confirm"],
    ];
    let mut items = Vec::new();
    let mut dividers = Vec::new();
    let mut x = 6;
    let mut y = 8;
    let mut right = 0;
    for (i, group) in groups.iter().enumerate() {
        if i == 2 && width < 590 {
            x = 6;
            y += 38;
        } else if i > 0 {
            dividers.push([x + 3, y + 4]);
            x += 8;
        }
        for name in *group {
            let w = if *name == "confirm" { 58 } else { 32 };
            items.push(json!([name, x, y, w]));
            x += w + 2;
        }
        right = right.max(x + 4);
    }
    json!({"width":right,"height":y+40,"items":items,"dividers":dividers})
}

pub fn layouts(displays: &V) -> Vec<V> {
    displays
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|d| {
            let id = d["id"].as_u64()?;
            let x = d["x"].as_i64()?;
            let y = d["y"].as_i64()?;
            let w = d["width"].as_i64()?;
            let h = d["height"].as_i64()?;
            let f = d["scale"].as_i64()?.clamp(1, 8);
            if w < 304 * f || h < 236 * f {
                return None;
            }
            let left = x + (w - 268 * f) / 2;
            Some(json!({"id":id,"scale":f,"bounds":[x,y,w,h],
            "bar":[left,y+12*f,268*f,52*f],
            "menu":[left+96*f,y+70*f,124*f,162*f],
            "tabs":[10*f,52*f,104*f,226*f],
            "editor":editor(w/f),
            "edit":[x+(w-280*f)/2,y+12*f,280*f,48*f]}))
        })
        .collect()
}
type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;
// Generate one small RGBA texture for the live editor. Export uses the
// same cells and phase, including partial blocks along the right/bottom.
struct Grid {
    pixels: Vec<u8>,
    cols: usize,
    block: usize,
}
impl Grid {
    fn from_image(
        src: &[u8],
        stride: usize,
        bpp: usize,
        w: usize,
        h: usize,
        block: usize,
    ) -> Result<Self> {
        if !(4..=384).contains(&block)
            || !(3..=4).contains(&bpp)
            || w == 0
            || h == 0
            || stride < w * bpp
            || src.len() < (h - 1) * stride + w * bpp
        {
            return Err("mosaic geometry".into());
        }
        let cols = w.div_ceil(block);
        let mut pixels = Vec::with_capacity(cols * h.div_ceil(block) * 4);
        for y in (0..h).step_by(block) {
            for x in (0..w).step_by(block) {
                let end = (x + block).min(w);
                let mut totals = [0u64; 3];
                let mut count = 0;
                for v in y..(y + block).min(h) {
                    for p in src[v * stride + x * bpp..v * stride + end * bpp].chunks_exact(bpp) {
                        let a = u64::from(p.get(3).copied().unwrap_or(255));
                        for i in 0..3 {
                            totals[i] += u64::from(p[i]) * a;
                        }
                        count += a;
                    }
                }
                if count == 0 {
                    pixels.extend_from_slice(&[0; 4]);
                } else {
                    pixels.extend(totals.map(|n| ((n + count / 2) / count) as u8));
                    pixels.push(255);
                }
            }
        }
        Ok(Self {
            pixels,
            cols,
            block,
        })
    }

    fn apply(&self, buf: &mut [u8], w: usize, h: usize, regions: &[V], scale: f64) -> Result<()> {
        // Merge overlapping masks by scanline so the cost of painting large
        // overlapping rectangles stays bounded by the output dimensions.
        let mut boxes = Vec::new();
        if regions.len() > 160 {
            return Err("too many masks".into());
        }
        for rect in regions {
            let coord = |i: usize| {
                rect[i]
                    .as_f64()
                    .filter(|n| n.abs() < 65536.)
                    .map(|n| n * scale)
                    .ok_or("mask coordinate")
            };
            let l = coord(0)?.floor().clamp(0., w as f64) as usize;
            let t = coord(1)?.floor().clamp(0., h as f64) as usize;
            let r = coord(2)?.ceil().clamp(0., w as f64) as usize;
            let b = coord(3)?.ceil().clamp(0., h as f64) as usize;
            if r > l && b > t {
                boxes.push((l, t, r, b));
            }
        }
        boxes.sort_unstable();
        for y in 0..h {
            let mut until = 0;
            for &(l, t, r, b) in &boxes {
                if y < t || y >= b || r <= until {
                    continue;
                }
                let mut x = l.max(until);
                while x < r {
                    let pos = ((y / self.block) * self.cols + x / self.block) * 4;
                    let p = &self.pixels[pos..pos + 4];
                    let argb = u32::from_be_bytes([p[3], p[0], p[1], p[2]]).to_ne_bytes();
                    let end = ((x / self.block + 1) * self.block).min(r);
                    for pixel in buf[(y * w + x) * 4..(y * w + end) * 4].chunks_exact_mut(4) {
                        pixel.copy_from_slice(&argb);
                    }
                    x = end;
                }
                until = r;
            }
        }
        Ok(())
    }
}

fn paint(src: &[u8], stride: usize, bpp: usize, w: usize, h: usize, info: &V) -> Result<Vec<u8>> {
    if w == 0
        || h == 0
        || w > 16384
        || h > 16384
        || w * h > 48_000_000
        || !(3..=4).contains(&bpp)
        || stride < w * bpp
        || src.len() < stride * (h - 1) + w * bpp
    {
        return Err("size".into());
    }
    let scale = info["scale"]
        .as_f64()
        .filter(|x| (0.5..=8.).contains(x))
        .ok_or("scale")?;
    let unit = info
        .get("unit")
        .map_or(Some(1.), V::as_f64)
        .filter(|x| (1.0..=8.).contains(x))
        .ok_or("unit")?;
    let masks = info["masks"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default();
    let grid_only = info["gridOnly"] == true;
    let grid = if grid_only || !masks.is_empty() {
        let block = info["block"].as_u64().ok_or("block")? as usize;
        let grid = Grid::from_image(src, stride, bpp, w, h, block)?;
        if grid_only {
            return Ok(grid.pixels);
        }
        Some(grid)
    } else {
        None
    };
    let mut buf = vec![0u8; 4 * w * h];
    for (i, p) in buf.chunks_exact_mut(4).enumerate() {
        let o = (i / w) * stride + (i % w) * bpp;
        let a = if bpp == 4 { src[o + 3] } else { 255 };
        let premul = |v: u8| (u32::from(v) * u32::from(a) + 127) / 255;
        let c = (u32::from(a) << 24)
            | (premul(src[o]) << 16)
            | (premul(src[o + 1]) << 8)
            | premul(src[o + 2]);
        p.copy_from_slice(&c.to_ne_bytes());
    }
    if let Some(grid) = grid {
        grid.apply(&mut buf, w, h, masks, scale)?;
    }
    let mut surface =
        ImageSurface::create_for_data(buf, Format::ARgb32, w as i32, h as i32, (4 * w) as i32)?;
    {
        let ctx = Context::new(&surface)?;
        ctx.scale(scale, scale);
        ctx.set_line_cap(LineCap::Round);
        ctx.set_line_join(LineJoin::Round);
        let mut count = 0;
        let coordinate = |v: &V| v.as_f64().filter(|a| a.abs() < 65536.).ok_or("coordinate");
        let mut path = |v: &V| -> Result<usize> {
            let pts = v.as_array().ok_or("path")?;
            count += pts.len();
            if count > 65536 || pts.is_empty() {
                return Err("length".into());
            }
            ctx.new_path();
            for (i, pt) in pts.iter().enumerate() {
                let (x, y) = (coordinate(&pt[0])?, coordinate(&pt[1])?);
                if i == 0 {
                    ctx.move_to(x, y);
                } else {
                    ctx.line_to(x, y);
                }
                if pts.len() == 1 {
                    ctx.line_to(x + 0.01, y);
                }
            }
            Ok(pts.len())
        };
        if let Some(strokes) = info["strokes"].as_array() {
            if strokes.len() > 160 {
                return Err("too many annotations".into());
            }
            for s in strokes {
                match s["pen"].as_str() {
                    Some("red") => {
                        ctx.set_source_rgb(0.82, 0.12, 0.18);
                        ctx.set_line_width(3. * unit);
                    }
                    Some("blue") => {
                        ctx.set_source_rgb(0., 0.40, 0.78);
                        ctx.set_line_width(3. * unit);
                    }
                    Some("marker") => {
                        ctx.set_source_rgba(1., 0.85, 0., 0.46);
                        ctx.set_line_width(14. * unit);
                    }
                    _ => return Err("tool".into()),
                }
                if let Some(value) = s.get("text") {
                    let label = value.as_str().ok_or("text")?;
                    let points = s["points"].as_array().ok_or("text anchor")?;
                    if points.len() != 1
                        || s["pen"] == "marker"
                        || label.trim().is_empty()
                        || label.chars().count() > 256
                        || label.contains(['\0', '\r', '\n'])
                    {
                        return Err("invalid text annotation".into());
                    }
                    let anchor = &points[0];
                    ctx.move_to(coordinate(&anchor[0])?, coordinate(&anchor[1])?);
                    let layout = text::create_layout(&ctx);
                    let mut font = pango::FontDescription::from_string("Sans Bold");
                    font.set_absolute_size(20. * unit * f64::from(pango::SCALE));
                    layout.set_font_description(Some(&font));
                    layout.set_single_paragraph_mode(true);
                    layout.set_text(label);
                    text::show_layout(&ctx, &layout);
                } else {
                    path(&s["points"])?;
                    ctx.stroke()?;
                }
            }
        }
        if !info["outline"].is_null() {
            if path(&info["outline"])? < 3 {
                return Err("polygon".into());
            }
            ctx.close_path();
            ctx.rectangle(-1., -1., w as f64 / scale + 2., h as f64 / scale + 2.);
            ctx.set_fill_rule(FillRule::EvenOdd);
            ctx.set_operator(Operator::Clear);
            ctx.fill()?;
        }
    }
    let mut buf = surface.data()?;
    let mut any = false;
    // Unpremultiply for Cogl's RGBA_8888. Transparent cells must be
    // literally zero even for consumers that ignore the alpha channel.
    for p in buf.chunks_exact_mut(4) {
        let raw = u32::from_ne_bytes(p.try_into()?);
        let a = raw >> 24;
        if a == 0 {
            p.fill(0);
            continue;
        }
        any = true;
        for (out, shift) in p.iter_mut().zip([16, 8, 0]) {
            *out = ((((raw >> shift) & 255) * 255 + a / 2) / a).min(255) as u8;
        }
        p[3] = a as u8;
    }
    if !any {
        return Err("empty".into());
    }
    Ok(buf.to_vec())
}
fn output_size(info: &V, w: usize, h: usize) -> Result<(usize, usize)> {
    let x = info["outWidth"].as_u64().unwrap_or(w as u64) as usize;
    let y = info["outHeight"].as_u64().unwrap_or(h as u64) as usize;
    if x == 0 || y == 0 || x > w || y > h {
        return Err("output size".into());
    }
    Ok((x, y))
}
pub fn worker() -> Result<()> {
    let mut reader = io::stdin().lock();
    let mut len = [0; 4];
    reader.read_exact(&mut len)?;
    let n = u32::from_le_bytes(len) as usize;
    if n > 2_000_000 {
        return Err("header".into());
    }
    let mut header = vec![0; n];
    reader.read_exact(&mut header)?;
    let info: V = serde_json::from_slice(&header)?;
    let mut png = [0; 24];
    reader.read_exact(&mut png)?;
    let w = u32::from_be_bytes(png[16..20].try_into()?) as usize;
    let h = u32::from_be_bytes(png[20..24].try_into()?) as usize;
    if png[..8] != *b"\x89PNG\r\n\x1a\n"
        || w == 0
        || h == 0
        || w > 16384
        || h > 16384
        || w * h > 48_000_000
        || info["width"] != w
        || info["height"] != h
    {
        return Err("header mismatch".into());
    }
    let loader = PixbufLoader::with_type("png")?;
    loader.write(&png)?;
    let mut chunk = vec![0; 65536];
    loop {
        let n = reader.read(&mut chunk)?;
        if n == 0 {
            break;
        }
        loader.write(&chunk[..n])?;
    }
    loader.close()?;
    let p = loader.pixbuf().ok_or("pixbuf")?;
    if (p.width() as usize, p.height() as usize) != (w, h) {
        return Err("dimensions".into());
    }
    // Shell provides a single texture at the largest monitor scale.
    // Bring a crop entirely on a smaller monitor back to native pixels
    // before painting. This also keeps alpha clean on polygon edges.
    let (w, h) = output_size(&info, w, h)?;
    let p = if (w, h) != (p.width() as usize, p.height() as usize) {
        p.scale_simple(w as i32, h as i32, gdk_pixbuf::InterpType::Bilinear)
            .ok_or("scale")?
    } else {
        p
    };
    let out = paint(
        p.read_pixel_bytes().as_ref(),
        p.rowstride() as usize,
        p.n_channels() as usize,
        w,
        h,
        &info,
    )?;
    io::stdout().lock().write_all(&out)?;
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn editor_fits_small_screens() {
        for width in 304..=800 {
            let e = editor(width);
            let w = e["width"].as_i64().unwrap();
            let h = e["height"].as_i64().unwrap();
            assert!(w + 12 <= width && h <= 86);
            let items = e["items"].as_array().unwrap();
            assert_eq!(items.len(), 15);
            assert!(items.iter().any(|item| item[0] == "text"));
            for item in items {
                assert!(item[1].as_i64().unwrap() + item[3].as_i64().unwrap() <= w - 6);
                assert!(item[2].as_i64().unwrap() + 32 <= h - 8);
            }
        }
    }
    #[test]
    fn mosaic_grid_and_export_match_at_edges() {
        for scale in [1., 1.5, 2.] {
            let (w, h) = (35, 19);
            let src: Vec<u8> = (0..w * h)
                .flat_map(|i| [(i % w * 7) as u8, (i / w * 10) as u8, 13])
                .collect();
            let b = (12.0_f64 * scale).round() as usize;
            let grid = paint(
                &src,
                w * 3,
                3,
                w,
                h,
                &json!({"scale":scale,"gridOnly":true,"block":b}),
            )
            .unwrap();
            assert_eq!(grid.len(), w.div_ceil(b) * h.div_ceil(b) * 4);
            assert_eq!(grid[0], (7 * (b - 1)).div_ceil(2) as u8);
            let out = paint(
                &src,
                w * 3,
                3,
                w,
                h,
                &json!({"scale":scale,"block":b,
                "masks":[[1,1,12,33],[10,1,60,52],[-10,-30,-1,-2]]}),
            )
            .unwrap();
            for y in 0..h {
                for x in 0..w {
                    let i = y * w + x;
                    let px = &out[i * 4..i * 4 + 4];
                    if x < scale.floor() as usize || y < scale.floor() as usize {
                        assert_eq!(&px[..3], &src[i * 3..i * 3 + 3]);
                    } else {
                        let j = 4 * (y / b * w.div_ceil(b) + x / b);
                        assert_eq!(px, &grid[j..j + 4]);
                    }
                }
            }
        }
    }
    #[test]
    fn bad_mosaic_never_exports_unedited_pixels() {
        for info in [
            json!({"scale":1,"gridOnly":true,"block":0}),
            json!({"scale":1,"masks":[[2,3,5,8]]}),
            json!({"scale":1,"block":12,"masks":[[1,null,4,8]]}),
        ] {
            assert!(paint(&[255; 300], 30, 3, 10, 10, &info).is_err());
        }
    }
    #[test]
    fn mixed_output() {
        assert_eq!(
            output_size(&json!({"outWidth":530,"outHeight":293}), 795, 440).unwrap(),
            (530, 293)
        );
        assert!(output_size(&json!({"outWidth":0}), 795, 440).is_err());
        assert!(output_size(&json!({"outHeight":441}), 795, 440).is_err());
    }
    #[test]
    fn layout() {
        let p = layouts(
            &json!([{"id":0,"x":0,"y":0,"width":1600,"height":900,"scale":1},{"id":1,"x":2560,"y":256,"width":1920,"height":1080,"scale":2}]),
        );
        assert_eq!(p[0]["bar"], json!([666, 12, 268, 52]));
        assert_eq!(p[1]["menu"], json!([3444, 396, 248, 324]));
    }
    #[test]
    fn triangle() {
        for s in 1..=2 {
            let n = 32 * s;
            let out = paint(
                &vec![127; n * n * 3],
                n * 3,
                3,
                n,
                n,
                &json!({"scale":s,"outline":[[0,0],[32,0],[0,32]]}),
            )
            .unwrap();
            assert_eq!(&out[..4], &[127, 127, 127, 255]);
            assert_eq!(&out[out.len() - 4..], &[0; 4]);
            assert!(out[(n - 1) * 4 + 3] < 255 && out[(n - 1) * 4 + 3] > 0);
        }
    }
    #[test]
    fn text_is_scaled_colored_and_clipped_to_the_selection() {
        for scale in [1., 1.5, 2.] {
            let w = (200. * scale) as usize;
            let h = (70. * scale) as usize;
            let src = vec![255; 4 * w * h];
            let info = json!({"scale":scale,"strokes":[
                {"text":"截图 A","pen":"red","points":[[12,8]]},
                {"text":"B","pen":"blue","points":[[98,10]]}
            ],"outline":[[0,0],[120,0],[120,70],[0,70]]});
            let result = paint(&src, w * 4, 4, w, h, &info).unwrap();
            let mut red = 0;
            let mut blue = 0;
            for (i, p) in result.chunks_exact(4).enumerate() {
                let x = (i % w) as f64 / scale;
                let y = (i / w) as f64 / scale;
                if x >= 120. {
                    assert_eq!(p, [0; 4]);
                } else if x < 10. || y < 6. || y > 54. {
                    assert_eq!(p, [255; 4]);
                } else if p[0] > p[2] {
                    red += 1;
                } else if p[2] > p[0] {
                    blue += 1;
                }
            }
            assert!(red > 30 && blue > 30);
        }
    }

    #[test]
    fn bad_text_is_rejected_before_rendering() {
        for label in [
            json!(""),
            json!("a\nb"),
            json!("a\0b"),
            json!("字".repeat(257)),
            json!(42),
        ] {
            let info = json!({"scale":1,"strokes":[{"pen":"red","text":label,"points":[[2,4]]}]});
            assert!(paint(&[255; 400], 40, 4, 10, 10, &info).is_err());
        }
    }

    #[test]
    fn marks() {
        let out = paint(
            &[255; 400],
            40,
            4,
            10,
            10,
            &json!({"scale":1,"strokes":[{"pen":"red","points":[[0,4],[10,4]]}]}),
        )
        .unwrap();
        assert!(out[160] > 200 && out[161] < 40 && out[163] == 255);
        assert_eq!(&out[..4], &[255; 4]);
    }
    #[test]
    fn invalid_polygon() {
        for outline in [
            json!([[0, 0], [8, 8]]),
            json!([[1, 1], [6, 6], [7, 7]]),
            json!([[1, 1], [4, 4], [0, "X"]]),
        ] {
            assert!(
                paint(
                    &[255; 400],
                    40,
                    4,
                    10,
                    10,
                    &json!({"scale":1,"outline":outline})
                )
                .is_err()
            );
        }
    }
    #[test]
    fn row_padding() {
        let out = paint(&[255, 0, 0, 0, 0, 255, 0], 4, 3, 1, 2, &json!({"scale":1})).unwrap();
        assert_eq!(out, [255, 0, 0, 255, 0, 255, 0, 255]);
    }
}
