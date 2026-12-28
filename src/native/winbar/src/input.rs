// Keyboard layout chooser. Only method descriptors are sent across the pipe.
// Input, application state, focus and commitment stay with Fcitx and Mutter.
use serde_json::{Value, json};
use std::collections::HashSet;

fn names(id: &str, name: &str, label: &str, lang: &str) -> [String; 3] {
    let known = match id {
        "pinyin" => Some(["中", "中文（简体，中国）", "拼音"]),
        "shuangpin" => Some(["中", "中文（简体，中国）", "双拼"]),
        "keyboard-us" => Some(["ENG", "英语（美国）", "美式键盘"]),
        "keyboard-gb" => Some(["ENG", "英语（英国）", "英式键盘"]),
        _ => None,
    };
    if let Some(parts) = known {
        return parts.map(String::from);
    }
    let initial = if label.is_empty() { lang } else { label };
    let badge = initial
        .split(['-', '_'])
        .next()
        .unwrap_or("")
        .chars()
        .take(3)
        .collect::<String>()
        .to_uppercase();
    let title = name.strip_prefix("键盘 - ").unwrap_or(name);
    [
        if badge.is_empty() {
            "文".into()
        } else {
            badge
        },
        if title.is_empty() {
            id.into()
        } else {
            title.into()
        },
        if id.starts_with("keyboard-") {
            "键盘".into()
        } else {
            "输入法".into()
        },
    ]
}

pub fn chooser(req: &Value) -> Value {
    let width = req["width"].as_i64().unwrap_or(1600).clamp(240, 32768);
    let height = req["height"].as_i64().unwrap_or(848).clamp(184, 32768);
    let mut seen = HashSet::new();
    let mut rows = vec![];
    for method in req["methods"].as_array().into_iter().flatten() {
        let id = method[0].as_str().unwrap_or("");
        if id.is_empty() || !seen.insert(id) {
            continue;
        }
        let desc = names(
            id,
            method[1].as_str().unwrap_or(""),
            method[2].as_str().unwrap_or(""),
            method[3].as_str().unwrap_or(""),
        );
        rows.push(json!({"id":id,"badge":desc[0],"title":desc[1],"detail":desc[2]}));
    }
    let n = rows.len() as i64;
    for (i, row) in rows.iter_mut().enumerate() {
        let i = i as i64;
        row["next"] = json!((i + 1) % n);
        row["prev"] = json!((i + n - 1) % n);
    }
    let gap = 10;
    let w = 336.min(width - 2 * gap);
    let head = 50;
    let foot = 48;
    let row = 60;
    let visible = n.min(((height - 2 * gap - head - foot) / row).clamp(1, 7));
    let h = visible * row + head + foot;
    json!({"layouts":{"token":req["token"],"rows":rows,"w":w,"h":h,
        "x":width-gap-w,"y":height-gap-h,"visible":visible,
        "head":head,"foot":foot,"row":row}})
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn group_order_identity_and_wrap() {
        let result = chooser(
            &json!({"methods":[["keyboard-us"],["pinyin"],["pinyin"],["shuangpin"],[""],["test","日语","あ","ja"]]}),
        );
        let rows = result["layouts"]["rows"].as_array().unwrap();
        assert_eq!(rows.len(), 4);
        assert_eq!(rows[0]["badge"], "ENG");
        assert_eq!(rows[1]["detail"], "拼音");
        assert_eq!(rows[2]["detail"], "双拼");
        assert_eq!(rows[3]["title"], "日语");
        assert_eq!(rows[0]["prev"], 3);
        assert_eq!(rows[3]["next"], 0);
        for (i, row) in rows.iter().enumerate() {
            assert_eq!(rows[row["next"].as_u64().unwrap() as usize]["prev"], i);
        }
    }
    #[test]
    fn layout_above_bar_and_inside_work_area() {
        for (width, height) in [(240, 184), (720, 430), (1600, 848), (2560, 1388)] {
            for n in [0, 1, 2, 7, 8, 98] {
                let methods: Vec<_> = (0..n).map(|i| [format!("im{i}")]).collect();
                let result =
                    chooser(&json!({"methods":methods,"width":width,"height":height,"token":24}));
                let panel = &result["layouts"];
                assert_eq!(panel["token"], 24);
                for (pos, size, max) in [("x", "w", width), ("y", "h", height)] {
                    let p = panel[pos].as_i64().unwrap();
                    assert!(p >= 10);
                    assert_eq!(p + panel[size].as_i64().unwrap() + 10, max);
                }
                if n == 2 && width == 1600 {
                    assert_eq!(panel["h"], 218);
                }
            }
        }
    }
}
