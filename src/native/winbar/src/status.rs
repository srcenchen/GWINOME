//! Resolve GNOME component states to taskbar ink layers. The shell owns device
//! proxies. No interface names, SSIDs or media titles belong in this protocol.
use serde_json::{Value as V, json};

fn network(name: &str) -> V {
    let n = name.strip_suffix("-symbolic").unwrap_or(name);
    if n == "airplane-mode" || n == "airplane-mode-on" {
        return json!(["plane"]);
    }
    if !n.starts_with("network-") {
        return V::Null;
    }
    if [
        "-offline",
        "-no-route",
        "-disconnected",
        "-disabled",
        "-limited",
        "-none-connected",
        "-no-internet",
        "-error",
    ]
    .iter()
    .any(|tail| n.ends_with(tail))
    {
        return json!(["offline"]);
    }
    if n.starts_with("network-wired") || n.starts_with("network-transmit") {
        return json!(["wired", n.ends_with("-acquiring")]);
    }
    if n == "network-wireless-hotspot" {
        return json!(["hotspot"]);
    }
    let family = if n.starts_with("network-wireless") {
        "wifi"
    } else if n.starts_with("network-cellular") || n.starts_with("network-mobile") {
        "cell"
    } else {
        return V::Null;
    };
    // A filled point plus three radiating arcs. An unrecognized icon is
    // always left to the originating device instead of claiming full signal.
    let strength = match n.rsplit('-').next().unwrap_or("") {
        "excellent" => 4,
        "good" => 3,
        "ok" | "medium" => 2,
        "weak" | "poor" => 1,
        "none" | "unknown" => 0,
        "acquiring" | "connecting" => -1,
        _ => return V::Null,
    };
    json!([family, strength])
}
fn audio(name: &str) -> V {
    let Some(v) = name.strip_prefix("audio-volume-") else {
        return V::Null;
    };
    let count = match v.split('-').next().unwrap_or("") {
        "muted" | "off" => 0,
        "low" => 1,
        "medium" => 2,
        "high" | "overamplified" => 3,
        _ => return V::Null,
    };
    json!(["speaker", count])
}
fn battery(b: &V) -> V {
    let Some(level) = b["level"].as_f64() else {
        return V::Null;
    };
    let level = level.clamp(0., 100.);
    let state = b["state"].as_u64().unwrap_or(0);
    let warning = b["warning"].as_u64().unwrap_or(0);
    // UPower: 1=charging, 4=fully charged, 5=pending charge. Pending
    // charge also covers paused charging at a configured threshold.
    let (color, badge) = match state {
        1 | 4 => ("#107c10", "bolt"),
        5 => ("#191919", "plug"),
        _ if warning >= 4 || level <= 5. || state == 3 => ("#c42b1c", "critical"),
        _ if warning == 3 || level <= 20. || b["saver"] == true => ("#eaa300", ""),
        _ => ("#191919", ""),
    };
    // End contacts and the outer stroke do not count toward the 16 dp cell.
    let width = if level == 0. {
        0.
    } else {
        (level * 0.16).max(1.)
    };
    json!(["battery", width, color, badge])
}
pub fn resolve(s: &V) -> V {
    json!({"status":{"token":s["token"],
        "network":network(s["net"].as_str().unwrap_or_default()),
        "sound":audio(s["audio"].as_str().unwrap_or_default()),
        "power":battery(&s["power"]), "in":167,"out":100}})
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn levels_and_unknowns() {
        for (i, s) in ["none", "weak", "ok", "good", "excellent"]
            .iter()
            .enumerate()
        {
            assert_eq!(
                network(&format!("network-wireless-signal-{s}-symbolic")),
                json!(["wifi", i])
            );
            assert_eq!(
                network(&format!("network-cellular-signal-{s}-symbolic")),
                json!(["cell", i])
            );
        }
        assert_eq!(
            network("network-wireless-acquiring-symbolic"),
            json!(["wifi", -1])
        );
        assert_eq!(
            network("network-wired-no-route-symbolic"),
            json!(["offline"])
        );
        assert_eq!(network("network-wired-symbolic"), json!(["wired", false]));
        assert_eq!(network("network-offline-symbolic"), json!(["offline"]));
        for s in [
            "",
            "network-vpn-symbolic",
            "network-wireless-encrypted-symbolic",
            "unexpected",
        ] {
            assert!(network(s).is_null())
        }
    }
    #[test]
    fn no_fake_sound() {
        for (i, v) in ["muted", "low", "medium", "high", "overamplified"]
            .iter()
            .enumerate()
        {
            assert_eq!(
                audio(&format!("audio-volume-{v}-symbolic")),
                json!(["speaker", i.min(3)])
            )
        }
        assert!(audio("audio-headphones-symbolic").is_null());
        assert!(audio("audio-volume-symbolic").is_null());
    }
    #[test]
    fn device_warning_and_charge() {
        for (level, state, warning, ink, mark) in [
            (86, 2, 1, "#191919", ""),
            (20, 2, 1, "#eaa300", ""),
            (21, 2, 1, "#191919", ""),
            (30, 2, 3, "#eaa300", ""),
            (32, 2, 4, "#c42b1c", "critical"),
            (5, 2, 1, "#c42b1c", "critical"),
            (3, 1, 4, "#107c10", "bolt"),
            (100, 4, 1, "#107c10", "bolt"),
            (80, 5, 1, "#191919", "plug"),
        ] {
            let p = battery(&json!({"level":level,"warning":warning,"state":state}));
            assert_eq!(p[2], ink);
            assert_eq!(p[3], mark);
        }
        assert_eq!(
            battery(&json!({"level":86,"state":2,"saver":true}))[2],
            "#eaa300"
        );
    }
    #[test]
    fn empty_absent_and_out_of_range() {
        assert_eq!(battery(&json!({"level":0}))[1], 0.);
        assert_eq!(battery(&json!({"level":1}))[1], 1.);
        assert_eq!(battery(&json!({"level":500}))[1], 16.);
        let r = resolve(&json!({"token":192,"power":null}));
        assert!(r["status"]["power"].is_null());
        assert_eq!(r["status"]["token"], 192);
        assert!(r["status"]["network"].is_null() && r["status"]["sound"].is_null());
    }
}
