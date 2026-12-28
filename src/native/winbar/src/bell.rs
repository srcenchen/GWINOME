// Keep notification text, identity, actions and timestamps inside the shell.
// The worker needs only the presentation flags, never a list of messages.
use serde_json::{Value as V, json};

pub const CLOCK: i64 = 86;
const SLOT: i64 = 20;

pub struct Indicator {
    pub width: i64,
    pub view: V,
}

pub fn plan(input: &V) -> Indicator {
    let fresh = input["fresh"] == true;
    let quiet = input["dnd"] == true;
    let show = fresh || quiet || input["always"] == true || input["held"] == true;
    let slot = if show { SLOT } else { 0 };
    let hint = match (quiet, fresh) {
        (true, true) => "请勿打扰已开启，收到新通知",
        (true, false) => "请勿打扰已开启",
        (false, true) => "有新通知",
        (false, false) => "没有新通知",
    };
    Indicator {
        width: CLOCK + slot,
        view: json!({
            "span": slot, "size": SLOT, "fresh":fresh, "dnd":quiet,
            "hint":hint, "change":167, "travel":220
        }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn empty_matches_reference_clock() {
        for input in [
            V::Null,
            json!({}),
            json!({"always":0,"fresh":1,"held":"true"}),
        ] {
            let p = plan(&input);
            assert_eq!(p.width, 86);
            assert_eq!(p.view["span"], 0);
        }
    }
    #[test]
    fn independent_states_and_no_text() {
        for mode in 0..16 {
            let p = plan(&json!({"always":mode & 1 != 0,"held":mode & 2 != 0,
                "fresh":mode & 4 != 0,"dnd":mode & 8 != 0,"body":"private-token"}));
            assert_eq!(p.width, if mode == 0 { 86 } else { 106 });
            assert_eq!(p.view["fresh"], mode & 4 != 0);
            assert_eq!(p.view["dnd"], mode & 8 != 0);
            assert!(!p.view.to_string().contains("private-token"));
        }
    }
}
