//! Plan a desktop change from a bottom-to-top stack of stable Mutter IDs.
//! GNOME owns the workspace object and supplies that workspace's last batches.
//! There are no window titles, user data, or cached OS handles in this worker.
use serde_json::{Value as V, json};
use std::collections::HashSet;

fn ids(v: &V) -> impl Iterator<Item = u64> + '_ {
    v.as_array().into_iter().flatten().filter_map(V::as_u64)
}

pub fn plan(req: &V) -> V {
    let mut live = HashSet::new();
    let mut minimized = HashSet::new();
    let mut movable = vec![];
    for w in req["windows"].as_array().into_iter().flatten() {
        let Some(id) = w[0].as_u64() else {
            continue;
        };
        if !live.insert(id) {
            continue;
        }
        if w[1] == true {
            minimized.insert(id);
        } else {
            if w[2] == true {
                movable.push(id);
            }
        }
    }
    let focus = req["focus"]
        .as_u64()
        .filter(|i| live.contains(i) && !minimized.contains(i));
    let mut next = json!({});
    for name in ["desktop", "solo", "minimize"] {
        let prior = &req["prior"][name];
        let kept: Vec<_> = ids(&prior["ids"])
            .filter(|i| minimized.contains(i))
            .collect();
        if !kept.is_empty() {
            next[name] = json!({"ids":kept,"focus":prior["focus"]});
        }
    }
    let cmd = req["op"].as_str().unwrap_or("");
    let slot = if cmd == "undo" { "minimize" } else { cmd };
    let mut lower = vec![];
    let mut restore = vec![];
    let mut target = None;
    if cmd == "solo" {
        movable.retain(|i| Some(*i) != focus);
    }
    let undo = match cmd {
        "desktop" => movable.is_empty(),
        "solo" => focus.is_some() && movable.is_empty() && next[slot]["focus"].as_u64() == focus,
        "undo" => true,
        _ => false,
    };
    if undo {
        restore.extend(ids(&next[slot]["ids"]));
        if !restore.is_empty() {
            target = next[slot]["focus"]
                .as_u64()
                .filter(|i| restore.contains(i) || Some(*i) == focus)
                .or_else(|| restore.last().copied());
            next.as_object_mut().unwrap().remove(slot);
        }
    } else if !movable.is_empty()
        && (matches!(cmd, "desktop" | "minimize") || (cmd == "solo" && focus.is_some()))
    {
        // Never resurrect a manually minimized window. A second press of M
        // with nothing left to hide leaves the first undo record intact.
        next[slot] = json!({"ids":movable,"focus":focus});
        if cmd == "solo" {
            target = focus;
        }
        lower = movable;
    }
    json!({"reveal":{"token":req["token"],"history":next,"lower":lower,"restore":restore,"focus":target}})
}

#[cfg(test)]
mod tests {
    use super::*;
    fn step(op: &str, focus: u64, order: &[u64], hidden: &[u64], previous: &V) -> V {
        let mut w: Vec<_> = order
            .iter()
            .map(|id| json!([id, hidden.contains(id), true]))
            .collect();
        w.push(json!([111, false, false]));
        plan(&json!({"op":op,"windows":w,"focus":focus,"prior":previous["history"]}))["reveal"]
            .clone()
    }
    #[test]
    fn preserve_focus_order_and_manual_minimization() {
        let a = step("desktop", 29, &[37, 2, 60, 29], &[60], &V::Null);
        assert_eq!(a["lower"], json!([37, 2, 29]));
        let b = step("desktop", 0, &[29, 60, 2, 37], &[29, 60, 2, 37], &a);
        assert_eq!(b["restore"], json!([37, 2, 29]));
        assert_eq!(b["focus"], 29);
        assert_eq!(b["history"], json!({}));
    }
    #[test]
    fn solo_returns_to_front_and_ignores_closed_windows() {
        let a = step("solo", 15, &[9, 3, 15], &[], &V::Null);
        assert_eq!(a["lower"], json!([9, 3]));
        let b = step("solo", 15, &[15, 3], &[3], &a);
        assert_eq!(b["restore"], json!([3]));
        assert_eq!(b["focus"], 15);
        assert_eq!(step("solo", 0, &[3, 15], &[], &a)["lower"], json!([]));
    }
    #[test]
    fn repeated_minimize_never_overwrites_undo() {
        let a = step("minimize", 77, &[5, 12, 77], &[12], &V::Null);
        let b = step("minimize", 0, &[5, 12, 77], &[5, 12, 77], &a);
        let c = step("undo", 0, &[5, 12], &[5, 12], &b);
        assert_eq!(c["restore"], json!([5]));
        assert_eq!(c["focus"], 5);
        assert_eq!(step("undo", 5, &[5, 12], &[12], &c)["restore"], json!([]));
    }
    #[test]
    fn nested_desktop_and_solo_are_independent() {
        let a = step("solo", 6, &[9, 8, 6], &[], &V::Null);
        let b = step("desktop", 6, &[9, 8, 6], &[9, 8], &a);
        let c = step("desktop", 0, &[9, 8, 6], &[6, 9, 8], &b);
        assert_eq!(c["restore"], json!([6]));
        let d = step("solo", 6, &[8, 9, 6], &[9, 8], &c);
        assert_eq!(d["restore"], json!([9, 8]));
        assert_eq!(d["focus"], 6);
    }
    #[test]
    fn new_window_after_desktop_starts_a_new_batch() {
        let a = step("desktop", 6, &[9, 8, 6], &[], &V::Null);
        let b = step("desktop", 3, &[9, 8, 6, 3], &[9, 8, 6], &a);
        let c = step("desktop", 0, &[9, 8, 6, 3], &[9, 8, 6, 3], &b);
        assert_eq!(c["restore"], json!([3]));
        assert_eq!(c["focus"], 3);
    }
}
