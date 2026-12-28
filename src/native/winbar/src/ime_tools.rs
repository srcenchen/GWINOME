// Layout in logical pixels. Only the work area, menu anchor and saved toolbar
// position cross the pipe. No text, key events or input context identifiers.
use serde_json::{Value, json};

pub fn plan(req: &Value) -> Value {
    let width = req["width"].as_i64().unwrap_or_default().clamp(160, 65536);
    let height = req["height"].as_i64().unwrap_or_default().clamp(144, 65536);
    let bounded = |v: &Value, max: i64| v.as_i64().unwrap_or_default().clamp(0, max);
    let place = |v: &Value, span: i64| {
        (v.as_f64().unwrap_or(1.0).clamp(0., 1.) * span as f64).round() as i64
    };
    let gap = 10;
    let icons = ["mode", "width", "punct", "script", "emoji", "options"];
    // Reserve the handle and right inset independently of the six hit targets.
    let lead = 24;
    let inset = 2;
    let count = icons.len() as i64;
    let pitch = 32.min((width - 2 * gap - lead - inset) / count);
    let w = lead + pitch * count + inset;
    let h = 36;
    let sx = width - w - 2 * gap;
    let sy = height - h - 2 * gap;
    let x = gap + place(&req["position"][0], sx);
    let y = gap + place(&req["position"][1], sy);
    let buttons: Vec<_> = icons
        .iter()
        .enumerate()
        .map(|(i, name)| json!([name, lead + pitch / 2 + pitch * (i as i64), h / 2]))
        .collect();
    let tools = json!({"x":x,"y":y,"w":w,"h":h,"dx":sx,"dy":sy,"gap":gap,"lead":lead,"pitch":pitch,"buttons":buttons});
    let w = 302.min(width - gap * 2);
    let choices = [
        ("mode", "中英文切换", "Shift"),
        ("width", "全角／半角", "Shift + 空格"),
        ("punct", "中英文标点", "Ctrl + ."),
        ("script", "简体／繁体", "Ctrl + Shift + F"),
        ("emoji", "表情符号和符号", "Win + ."),
        ("toolbar", "输入法工具栏", ""),
        ("settings", "设置", ""),
    ];
    let margin = 5;
    let extra = 2 * margin + 18;
    let row = 36.min((height - gap * 2 - extra) / 7);
    let h = 7 * row + extra;
    let mut pos = margin;
    let mut rows = vec![];
    let mut separators = vec![];
    for (i, (id, label, hint)) in choices.iter().enumerate() {
        if i == 4 || i == 5 {
            separators.push(pos + 4);
            pos += 9;
        }
        rows.push(json!({"id":id,"text":label,"hint":hint,"y":pos}));
        pos += row;
    }
    let ax = bounded(&req["anchor"][0], width);
    let ay = bounded(&req["anchor"][1], height);
    let bottom = bounded(&req["anchor"][2], height).max(ay);
    let x = (ax - w / 2).clamp(gap, width - w - gap);
    let y = if ay - h - gap >= gap || height - bottom < ay {
        ay - h - gap
    } else {
        bottom + gap
    };
    let y = y.clamp(gap, height - h - gap);
    let menu = json!({"x":x,"y":y,"w":w,"h":h,"row":row,"rows":rows,"separators":separators});
    json!({"layouts":{"token":req["token"],"tools":tools,"menu":menu}})
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn compact_toolbar_keeps_menu_geometry() {
        let r = plan(&json!({"width":1600,"height":848,"anchor":[1420,848,885],"position":[1,1]}));
        let p = &r["layouts"]["tools"];
        assert_eq!((p["w"].as_i64(), p["h"].as_i64()), (Some(218), Some(36)));
        for (i, b) in p["buttons"].as_array().unwrap().iter().enumerate() {
            assert_eq!(b[1], 40 + i * 32);
            assert_eq!(b[2], 18);
        }
        assert_eq!(p["x"], 1372);
        assert_eq!(p["y"], 802);
        let m = &r["layouts"]["menu"];
        assert_eq!(m["rows"].as_array().unwrap().len(), 7);
        assert_eq!(m["y"], 558);
    }
    #[test]
    fn popup_and_tool_inside_each_work_area() {
        for w in [160, 240, 320, 800, 1707, 2560] {
            for h in [144, 330, 768, 1440] {
                for ratio in [-2., 0., 0.38, 1., 12.] {
                    let x = (w as f64 * ratio) as i64;
                    let y = (h as f64 * ratio) as i64;
                    let r = plan(
                        &json!({"width":w,"height":h,"anchor":[x,y,y+46],"position":[ratio,1.-ratio]}),
                    );
                    for s in ["tools", "menu"] {
                        let p = |k: &str| r["layouts"][s][k].as_i64().unwrap();
                        assert!(p("x") >= 10 && p("x") + p("w") <= w - 10);
                        assert!(p("y") >= 10 && p("y") + p("h") <= h - 10);
                    }
                    let t = &r["layouts"]["tools"];
                    let pitch = t["pitch"].as_i64().unwrap();
                    let mut end = t["lead"].as_i64().unwrap();
                    for button in t["buttons"].as_array().unwrap() {
                        assert_eq!(button[1], end + pitch / 2);
                        end += pitch;
                    }
                    assert_eq!(t["w"], end + 2);
                    let m = &r["layouts"]["menu"];
                    assert_eq!(
                        m["rows"][6]["y"].as_i64().unwrap() + m["row"].as_i64().unwrap() + 5,
                        m["h"]
                    );
                }
            }
        }
    }
    #[test]
    fn menu_flips_when_tool_is_near_top() {
        let r = plan(&json!({"width":1920,"height":1000,"anchor":[720,14,60]}));
        assert_eq!(r["layouts"]["menu"]["y"], 70);
        assert_eq!(r["layouts"]["menu"]["x"], 569);
    }
}
