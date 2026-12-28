// SPDX-License-Identifier: GPL-2.0-or-later
//! Information displayed by Settings. Never load serial numbers, device
//! identifiers, network addresses, mount paths or machine-id into the report.
use std::{fs, path::Path};
pub fn clean(s: &str) -> String {
    s.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .replace('\0', "")
}
fn text(path: impl AsRef<Path>) -> String {
    fs::read_to_string(path)
        .ok()
        .map(|s| clean(&s))
        .unwrap_or_default()
}
fn num(path: impl AsRef<Path>) -> u64 {
    text(path).parse().unwrap_or_default()
}
pub fn read_cpu(s: &str) -> String {
    let mut generic = "";
    for (k, v) in s.lines().filter_map(|line| line.split_once(':')) {
        match k.trim() {
            "model name" | "Hardware" => return clean(v),
            "Processor" => generic = v,
            _ => {}
        }
    }
    clean(generic)
}
pub fn cpu() -> String {
    read_cpu(&fs::read_to_string("/proc/cpuinfo").unwrap_or_default())
}
pub fn frequency() -> Option<String> {
    let n = num("/sys/devices/system/cpu/cpu0/cpufreq/base_frequency");
    (n > 0).then(|| format!("{:.2} GHz", n as f64 / 1e6))
}
pub fn version() -> String {
    text("/proc/sys/kernel/osrelease")
}
pub fn board() -> String {
    for key in ["product_name", "board_name"] {
        let v = text(Path::new("/sys/class/dmi/id").join(key));
        if !matches!(
            v.to_lowercase().as_str(),
            "" | "default string"
                | "system product name"
                | "unknown"
                | "none"
                | "to be filled by o.e.m."
        ) {
            return v;
        }
    }
    String::new()
}
fn name(db: &str, vendor: &str, id: &str) -> String {
    let maker = match vendor {
        "8086" => "Intel",
        "1002" => "AMD",
        "10de" => "NVIDIA",
        _ => "GPU",
    };
    let mut active = false;
    for line in db.lines() {
        if line.starts_with('#') || line.starts_with("\t\t") || line.is_empty() {
            continue;
        }
        if !line.starts_with('\t') {
            if active {
                break;
            }
            active = line.split_whitespace().next() == Some(vendor);
        } else if active && line.split_whitespace().next() == Some(id) {
            let detail = line.get(5..).unwrap_or("").trim();
            let model = detail
                .rsplit_once('[')
                .and_then(|(_, s)| s.split_once(']'))
                .map(|(n, _)| n)
                .unwrap_or(detail);
            return format!("{maker} {model}");
        }
    }
    maker.to_owned()
}
#[derive(Debug, PartialEq)]
pub struct Adapter {
    pub name: String,
    pub dedicated: u64,
}
pub fn adapters() -> Vec<Adapter> {
    let mut cards = vec![];
    let db = fs::read_to_string("/usr/share/hwdata/pci.ids").unwrap_or_default();
    for d in fs::read_dir("/sys/class/drm")
        .into_iter()
        .flatten()
        .flatten()
    {
        if d.file_name()
            .to_str()
            .and_then(|k| k.strip_prefix("card"))
            .and_then(|k| k.parse::<u32>().ok())
            .is_none()
        {
            continue;
        }
        let p = d.path().join("device");
        let vendor = text(p.join("vendor"));
        let device = text(p.join("device"));
        if vendor.is_empty() || device.is_empty() {
            continue;
        }
        let awake = text(p.join("power/runtime_status")) != "suspended";
        let value = if awake {
            num(p.join("mem_info_vram_total"))
        } else {
            0
        };
        cards.push(Adapter {
            name: name(
                &db,
                vendor.trim_start_matches("0x"),
                device.trim_start_matches("0x"),
            ),
            dedicated: value,
        });
    }
    cards.sort_by(|a, b| b.dedicated.cmp(&a.dedicated).then(a.name.cmp(&b.name)));
    cards
}
pub fn gb(n: u64) -> String {
    format!("{:.1} GB", n as f64 / 1073741824.)
}
pub fn size(n: u64) -> String {
    if n >= 1 << 40 {
        format!("{:.2} TB", n as f64 / 1099511627776.)
    } else if n >= 1 << 30 {
        format!("{:.0} GB", n as f64 / 1073741824.)
    } else {
        format!("{:.0} MB", n as f64 / 1048576.)
    }
}
pub fn width(w: i32, scale: f64) -> (i32, i32) {
    let threshold = (156. * scale.clamp(1., 1.7)).round() as i32;
    let count = if w >= threshold * 4 + 36 {
        4
    } else if w >= threshold * 2 + 12 {
        2
    } else {
        1
    };
    (
        count,
        if count == 4 {
            w.clamp(1, 836)
        } else {
            w.max(1)
        },
    )
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn cpu_sanitized() {
        assert_eq!(
            read_cpu("processor: 0\nmodel name :   i7  6700K   CPU @ 4.00GHz\nserial : 1222"),
            "i7 6700K CPU @ 4.00GHz"
        );
        assert_eq!(read_cpu("Serial: abcd"), "");
    }
    #[test]
    fn graphics() {
        let db = "1002  vendor\n\t1234  Hawaii [Radeon R9]\n\t\t8086  ignore\n8086  next\n\t1234  Skylake [HD 530]";
        assert_eq!(name(db, "1002", "1234"), "AMD Radeon R9");
        assert_eq!(name(db, "8086", "1234"), "Intel HD 530");
        assert_eq!(name(db, "8086", "abcd"), "Intel");
    }
    #[test]
    fn responsive() {
        assert_eq!(width(1000, 1.), (4, 836));
        assert_eq!(width(713, 1.), (4, 713));
        assert_eq!(width(713, 1.4), (2, 713));
        assert_eq!(width(279, 1.), (1, 279));
    }
    #[test]
    fn memory_units() {
        assert_eq!(gb(48 << 30), "48.0 GB");
        assert_eq!(size(8 << 30), "8 GB");
        assert_eq!(size(3 << 40), "3.00 TB");
    }
}
