//! Compile scalable and legacy cursors together. The SVG and Xcursor bitmaps
//! share a single set of logical hotspots, including fractional-scale aliases.
use gdk_pixbuf::Pixbuf;
use serde_json::{Value, json};
use std::{
    fs,
    io::{self, Write},
    os::unix::fs::symlink,
    path::Path,
};
const IMAGE: u32 = 0xfffd0002;
fn words(bytes: &mut Vec<u8>, values: &[u32]) {
    for word in values {
        bytes.extend(word.to_le_bytes())
    }
}
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let manifest: Value = serde_json::from_reader(io::stdin())?;
    let dest = Path::new("work/cursor-out/Win-Aero-Light");
    let st = dest.join("cursors_scalable");
    let legacy = dest.join("cursors");
    fs::create_dir_all(&st)?;
    fs::create_dir_all(&legacy)?;
    fs::write(
        dest.join("index.theme"),
        "[Icon Theme]\nName=Win Aero Light\nComment=White Windows pointers, GNOME and Xcursor\nInherits=Adwaita\n",
    )?;
    fs::write(
        dest.join("AUTHORS"),
        "Artwork from https://github.com/rushiiMachine/wincursors (ec0c132), by rushii, based on Windows and We10XOS. Private local installation.\n",
    )?;
    for (name, shape) in manifest.as_object().unwrap() {
        let valid = |n: &str| {
            !n.is_empty()
                && n.chars()
                    .all(|c| c.is_ascii_alphanumeric() || "_-.".contains(c))
                && n != "."
                && n != ".."
        };
        assert!(valid(name));
        let dir = st.join(name);
        fs::create_dir_all(&dir)?;
        let mut meta = vec![];
        let x = shape["x"].as_f64().unwrap();
        let y = shape["y"].as_f64().unwrap();
        let delay = shape["delay"].as_u64().unwrap() as u32;
        let mut frames = vec![];
        for (i, svg) in shape["frames"].as_array().unwrap().iter().enumerate() {
            let file = format!("{i}.svg");
            fs::write(dir.join(&file), svg.as_str().unwrap())?;
            frames.push(dir.join(&file));
            meta.push(json!({"filename":file,"nominal_size":32,"hotspot_x":x,"hotspot_y":y,"delay":delay}));
        }
        fs::write(dir.join("metadata.json"), serde_json::to_vec_pretty(&meta)?)?;
        let sizes = [16, 20, 24, 28, 32, 36, 40, 44, 48, 56, 64, 72, 80, 96];
        let n = (frames.len() * sizes.len()) as u32;
        let mut out = vec![];
        words(&mut out, &[0x72756358, 16, 0x10000, n]);
        let mut position = 16 + 12 * n;
        for s in sizes {
            for _ in &frames {
                words(&mut out, &[IMAGE, s, position]);
                position += 36 + s * s * 4;
            }
        }
        for s in sizes {
            let hot = |v: f64| ((v * s as f64 / 32.).floor() as u32).min(s - 1);
            for frame in &frames {
                let pix = Pixbuf::from_file_at_scale(frame, s as i32, s as i32, false)?;
                assert!(pix.has_alpha() && pix.width() == s as i32 && pix.height() == s as i32);
                words(&mut out, &[36, IMAGE, s, 1, s, s, hot(x), hot(y), delay]);
                let data = pix.read_pixel_bytes();
                for yy in 0..s as usize {
                    let row = yy * pix.rowstride() as usize;
                    for chunk in data[row..row + 4 * s as usize].chunks_exact(4) {
                        let a = chunk[3] as u32;
                        let c = |v: u8| ((v as u32 * a + 127) / 255) as u8;
                        out.extend([c(chunk[2]), c(chunk[1]), c(chunk[0]), chunk[3]]);
                    }
                }
            }
        }
        assert_eq!(out.len(), position as usize);
        fs::File::create(legacy.join(name))?.write_all(&out)?;
        for a in shape["aliases"].as_array().unwrap() {
            let a = a.as_str().unwrap();
            assert!(valid(a) && manifest.get(a).is_none());
            for root in [&legacy, &st] {
                let link = root.join(a);
                if link.is_symlink() {
                    fs::remove_file(&link)?;
                }
                symlink(name, link)?;
            }
        }
    }
    Ok(())
}
