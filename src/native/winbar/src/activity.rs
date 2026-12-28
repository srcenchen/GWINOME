//! Merge launcher counts, native notifications and window hints. Only numbers
//! and application IDs cross the pipe. Window titles and message text stay out.
use super::{Task, V, json};

pub fn paint(task: &Task, data: &V) -> V {
    let info = &data["apps"][&task.id];
    let active = task.active.is_some();
    let quiet = data["quiet"] == true;
    // An explicit zero or a hidden launcher badge supersedes the notification
    // count. A client reporting progress alone doesn't own its message count.
    let count = if quiet || data["badges"] == false {
        0
    } else {
        info["count"]
            .as_u64()
            .or_else(|| info["notifications"].as_u64())
            .unwrap_or(0)
    };
    let (badge, diameter) = match count {
        0 => (String::new(), 0),
        1..=9 => (count.to_string(), 16),
        10..=99 => (count.to_string(), 18),
        _ => ("99+".to_string(), 22),
    };
    let urgent = !active && !quiet && (task.urgent || info["urgent"] == true);
    let progress = info["progress"]
        .as_f64()
        .filter(|v| v.is_finite() && (0.0..=1.0).contains(v));
    let (line, color) = if progress.is_some() {
        (32, "#b5c1ca")
    } else if urgent {
        (7, "#c42b1c")
    } else if active {
        (17, "#0b74bd")
    } else if task.windows.is_empty() {
        (0, "transparent")
    } else {
        (6, "#65717e")
    };
    json!({"line":line,"thickness":if urgent && progress.is_none(){3}else{4},"color":color,"urgent":urgent,"active":active,"stack":task.windows.len()>1,
        "flash":urgent && data["flash"]!=false,
        "badge":badge,"bubble":[42-diameter,0,diameter,diameter.min(18)],
        "fill":progress.map(|v|v*line as f64),
        "percent":progress.map(|v|(v*100.0).round() as u64)})
}

#[cfg(test)]
mod tests {
    use super::*;
    fn sample(app: V, other: V) -> V {
        let mut data = other;
        data["apps"] = json!({"app":app});
        paint(
            &Task {
                id: "app".into(),
                windows: vec![2],
                ..Default::default()
            },
            &data,
        )
    }
    #[test]
    fn counts_and_clear() {
        for (n, label) in [
            (0, ""),
            (1, "1"),
            (9, "9"),
            (10, "10"),
            (99, "99"),
            (100, "99+"),
            (99000, "99+"),
        ] {
            let v = sample(json!({"count":n,"notifications":4}), json!({}));
            assert_eq!(v["badge"], label);
            let t = &v["bubble"];
            assert_eq!(t[0].as_i64().unwrap() + t[2].as_i64().unwrap(), 42);
            assert!(t[3].as_i64().unwrap() <= 18);
        }
        assert_eq!(sample(json!({"notifications":4}), json!({}))["badge"], "4");
    }
    #[test]
    fn quiet_keeps_progress() {
        let app = json!({"count":2,"progress":0.625,"urgent":true});
        let q = sample(app.clone(), json!({"quiet":true}));
        assert_eq!(q["badge"], "");
        assert_eq!(q["urgent"], false);
        assert_eq!(q["fill"], 20.0);
        let f = sample(app, json!({"badges":false,"flash":false}));
        assert_eq!(f["flash"], false);
        assert_eq!(f["urgent"], true);
        assert_eq!(f["badge"], "");
    }
    #[test]
    fn progress_safety() {
        for n in [json!(-0.01), json!(1.1), V::Null, json!(".5")] {
            let v = sample(json!({"progress":n}), json!({}));
            assert_eq!(v["line"], 6);
            assert_eq!(v["fill"], V::Null);
        }
        for n in 0..=100 {
            let v = sample(json!({"progress":n as f64/100.}), json!({}));
            assert_eq!(v["percent"], n);
            assert_eq!(v["line"], 32);
        }
    }
    #[test]
    fn interrupt_inline_without_reordering() {
        let mut b = crate::Bar::default();
        b.handle(json!({"type":"state","pinned":["app"],"windows":[["app",1,0,true,true],["app",2,1,false,true]],"monitors":[{"id":0,"width":1600},{"id":1,"width":1920}]}));
        let a = b.handle(json!({"type":"activity","data":{"apps":{"app":{"count":5}}}}));
        assert_eq!(a["updates"]["0"]["app"]["badge"], "5");
        assert_eq!(a["updates"]["0"]["app"]["urgent"], false);
        assert_eq!(a["updates"]["1"]["app"]["urgent"], true);
        assert_eq!(a["updates"]["1"]["app"]["color"], "#c42b1c");
        let next = b.handle(json!({"type":"scroll","monitor":0,"delta":1}));
        assert_eq!(
            next["bars"][0]["items"]
                .as_array()
                .unwrap()
                .iter()
                .find(|v| v["id"] == "app")
                .unwrap()["badge"],
            "5"
        );
        let cleared = b.handle(json!({"type":"activity","data":{}}));
        assert_eq!(cleared["updates"]["1"]["app"]["badge"], "");
    }
}
