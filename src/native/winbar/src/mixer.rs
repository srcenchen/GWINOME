// Group all streams belonging to one application. Don't send tags (song,
// document or website titles) to the panel. Real Gvc objects stay in Shell.
use serde_json::{Value as V, json};
use std::{collections::HashMap, os::unix::process::CommandExt, process::Command};

pub fn layout(s: &V) -> V {
    let width = s["width"].as_i64().unwrap_or(0);
    let height = s["height"].as_i64().unwrap_or(0);
    let w = 360.min(width - 20);
    // Keep the first full slider visible when a headset and speakers coexist.
    let extra = s["outputs"].as_i64().unwrap_or(1).clamp(1, 3) - 1;
    let compact = s["outputs"].as_i64() == Some(0);
    let h = if compact { 190 } else { 404 + 42 * extra }.min(height - 22);
    let mut groups: Vec<Vec<u64>> = vec![];
    let mut index = HashMap::new();
    for entry in s["streams"].as_array().into_iter().flatten() {
        let Some(id) = entry[0].as_u64() else {
            continue;
        };
        let key = entry[1]
            .as_str()
            .filter(|k| !k.is_empty())
            .map(str::to_lowercase)
            .unwrap_or_else(|| format!("#stream-{id}"));
        let n = *index.entry(key).or_insert_with(|| {
            groups.push(vec![]);
            groups.len() - 1
        });
        if !groups[n].contains(&id) {
            groups[n].push(id)
        }
    }
    let card = if w >= 228 && h >= 175 {
        json!({"w":w,"h":h,"x":width-w-12,"y":height-h-12,
            "head":46,"foot":48,"device":42,"slider":44,"title":36})
    } else {
        V::Null
    };
    json!({"mixer":{"serial":s["serial"],"groups":groups,"card":card}})
}

fn profile(target: &str) -> Option<String> {
    if target.is_empty()
        || target.len() > 256
        || target.starts_with("winbar.")
        || !target
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"_.:-".contains(&b))
    {
        return None;
    }
    Some(include_str!("headphones.conf").replace("@TARGET@", target))
}

// Use only the system's local PipeWire plugin and SOFA data. Never install
// a persistent filter, and keep the child owned by the controlling session.
pub fn headphones(target: &str) -> ! {
    let Some(graph) = profile(target) else {
        std::process::exit(2)
    };
    let _ = Command::new("/usr/bin/pw-cli")
        .args([
            "-m",
            "load-module",
            "libpipewire-module-filter-chain",
            &graph,
        ])
        .exec();
    std::process::exit(1)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn mixer_groups_audio_by_app_without_merging_unknown_clients() {
        let s = layout(
            &json!({"width":1600,"height":848,"serial":42,"streams":[[1,"app"],[2,""],[3,"APP"],[4,null],[5,"firefox"],[1,"app"]]}),
        );
        assert_eq!(s["mixer"]["groups"], json!([[1, 3], [2], [4], [5]]));
        assert_eq!(s["mixer"]["serial"], 42);
        assert_eq!(s["mixer"]["card"]["x"], 1228);
        assert_eq!(s["mixer"]["card"]["y"], 432)
    }
    #[test]
    fn mixer_handles_no_outputs_and_reduced_work_areas() {
        assert_eq!(
            layout(&json!({"width":1600,"height":848,"outputs":2}))["mixer"]["card"]["h"],
            446
        );
        assert_eq!(
            layout(&json!({"width":320,"height":280}))["mixer"]["card"]["w"],
            300
        );
        let empty = layout(&json!({"width":1600,"height":848,"outputs":0}));
        assert_eq!(empty["mixer"]["card"]["h"], 190);
        assert_eq!(empty["mixer"]["card"]["y"], 646);
        assert!(layout(&V::Null)["mixer"]["card"].is_null());
        assert_eq!(layout(&json!({}))["mixer"]["groups"], json!([]))
    }
    #[test]
    fn headphone_targets_are_literal_pipewire_node_names() {
        for bad in [
            "",
            "winbar.headphones",
            "x\narg",
            "x;foo",
            "x\" other",
            "x/{a}",
        ] {
            assert!(profile(bad).is_none())
        }
        let conf = profile("alsa_output.pci-0000_00_1f.3.analog-stereo").unwrap();
        assert!(!conf.contains("@TARGET@"));
        assert_eq!(conf.matches("label = spatializer").count(), 2);
        assert!(conf.contains("node.dont-fallback = true"))
    }
}
