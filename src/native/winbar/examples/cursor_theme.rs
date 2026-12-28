//! Package a private local Xcursor theme for St. The SVG references the same
//! frames inline so a theme remains usable without out-of-tree paths.
use gdk_pixbuf::{Colorspace, Pixbuf, glib};
use serde_json::json;
use std::{env, fs, io, os::unix::fs::symlink, path::Path};
fn package(file: &Path, out: &Path) -> Result<usize, Box<dyn std::error::Error>> {
    let b = fs::read(file)?;
    let u = |i: usize| -> io::Result<usize> {
        let word = b
            .get(i..i + 4)
            .ok_or_else(|| io::Error::from(io::ErrorKind::UnexpectedEof))?;
        Ok(u32::from_le_bytes(word.try_into().unwrap()) as usize)
    };
    if u(0)? != 0x72756358 {
        return Err("invalid Xcursor magic".into());
    }
    let mut meta = vec![];
    fs::create_dir(out)?;
    for i in 0..u(12)? {
        let t = u(4)? + i * 12;
        // Four times the nominal 24-px desktop cursor, including all frames.
        if u(t)? != 0xfffd0002 || u(t + 4)? != 96 {
            continue;
        }
        let p = u(t + 8)?;
        let (w, h, x, y, delay) = (u(p + 16)?, u(p + 20)?, u(p + 24)?, u(p + 28)?, u(p + 32)?);
        if x >= w || y >= h || w > 4096 || h > 4096 {
            return Err("invalid Xcursor geometry".into());
        }
        let off = p + u(p)?;
        let mut pixels = b
            .get(off..off + 4 * w * h)
            .ok_or_else(|| io::Error::from(io::ErrorKind::UnexpectedEof))?
            .to_vec();
        for c in pixels.chunks_exact_mut(4) {
            let a = c[3] as u32;
            c.swap(0, 2);
            if a > 0 && a < 255 {
                for v in &mut c[0..3] {
                    *v = ((*v as u32 * 255 + a / 2) / a).min(255) as u8;
                }
            }
        }
        let pix = Pixbuf::from_mut_slice(
            pixels,
            Colorspace::Rgb,
            true,
            8,
            w as i32,
            h as i32,
            4 * w as i32,
        );
        let img = glib::base64_encode(&pix.save_to_bufferv("png", &[])?);
        let name = format!("{}.svg", meta.len());
        fs::write(
            out.join(&name),
            format!(
                r#"<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="{w}" height="{h}" viewBox="0 0 {w} {h}"><image width="{w}" height="{h}" xlink:href="data:image/png;base64,{img}"/></svg>"#
            ),
        )?;
        // St truncates the scaled hotspot. Offset by half a logical pixel
        // for correct nearest-pixel targeting at the configured size.
        meta.push(json!({"filename":name,"nominal_size":96,"hotspot_x":x+2,"hotspot_y":y+2,"delay":delay}));
    }
    if meta.is_empty() {
        return Err("missing 96px image".into());
    }
    fs::write(out.join("metadata.json"), serde_json::to_vec_pretty(&meta)?)?;
    Ok(meta.len())
}
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let input = env::args_os().nth(1).ok_or("expected theme folder")?;
    let base = Path::new(&input).join("cursors").canonicalize()?;
    let out = Path::new(&input).join("cursors_scalable");
    fs::create_dir(&out)?;
    let (mut n, mut frames) = (0, 0);
    for entry in fs::read_dir(&base)? {
        let e = entry?;
        let dest = out.join(e.file_name());
        if e.file_type()?.is_symlink() {
            let target = e.path().canonicalize()?;
            if target.parent() != Some(&base) {
                return Err("external alias".into());
            }
            symlink(target.file_name().unwrap(), dest)?;
        } else {
            frames += package(&e.path(), &dest)?;
        }
        n += 1;
    }
    println!("{n} cursor names, {frames} unique frames");
    Ok(())
}
