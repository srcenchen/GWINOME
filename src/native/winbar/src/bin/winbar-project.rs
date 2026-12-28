//! Win+P. Plan modes, scales and coordinates without any D-Bus connection.
//! Input contains only output indices, mode tuples, and logical geometry.
//! The shell owns the serial, applies changes, and leaves rollback to Mutter.
use serde_json::{Value as V, json};
use std::io::{self, Read};

#[derive(Clone, Debug)]
struct Mode {
    id: String,
    w: i64,
    h: i64,
    rate: f64,
    preferred: f64,
    scales: Vec<f64>,
    current: bool,
    best: bool,
    interlaced: bool,
}
impl Mode {
    fn read(m: &V) -> Option<Self> {
        let scales = m[5]
            .as_array()?
            .iter()
            .filter_map(V::as_f64)
            .filter(|s| (0.5..=8.).contains(s))
            .collect::<Vec<_>>();
        let (w, h) = (m[1].as_i64()?, m[2].as_i64()?);
        if w <= 0 || h <= 0 || w > 65536 || h > 65536 || scales.is_empty() {
            return None;
        }
        Some(Self {
            id: m[0].as_str()?.to_owned(),
            w,
            h,
            rate: m[3].as_f64()?,
            preferred: m[4].as_f64()?,
            scales,
            current: m[6] == true,
            best: m[7] == true,
            interlaced: m[8] == true,
        })
    }
    fn accepts(&self, f: f64) -> bool {
        self.scales.iter().any(|s| (s - f).abs() < 1e-5)
    }
    fn nearest(&self, f: f64) -> f64 {
        *self
            .scales
            .iter()
            .min_by(|a, b| (*a - f).abs().total_cmp(&(*b - f).abs()))
            .unwrap()
    }
    fn key(&self) -> (bool, bool, bool, i64, i64) {
        (
            !self.interlaced,
            self.current,
            self.best,
            self.w * self.h,
            (self.rate * 1000.).round() as i64,
        )
    }
}
struct Port {
    id: usize,
    modes: Vec<Mode>,
    scale: Option<f64>,
    rotate: i64,
}
impl Port {
    fn usual(&self, from_clone: bool) -> &Mode {
        self.modes
            .iter()
            .max_by_key(|m| {
                (
                    !m.interlaced,
                    if from_clone { m.best } else { m.current },
                    m.key(),
                )
            })
            .unwrap()
    }
    fn target(&self, from_clone: bool) -> (&Mode, f64) {
        let m = self.usual(from_clone);
        (m, m.nearest(self.scale.unwrap_or(m.preferred)))
    }
}
fn single(p: &Port, mirrored: bool) -> V {
    let (m, s) = p.target(mirrored);
    json!([[0, 0, s, p.rotate, true, [[p.id, m.id]]]])
}
fn shared(modes: &[&Mode], want: f64) -> Option<f64> {
    modes
        .first()?
        .scales
        .iter()
        .copied()
        .filter(|s| modes.iter().all(|m| m.accepts(*s)))
        .min_by(|a, b| (a - want).abs().total_cmp(&(b - want).abs()))
}
fn clone_all(ports: &[Port]) -> Option<V> {
    let first = &ports[0];
    let mut sizes = first
        .modes
        .iter()
        .map(|m| (m.w * m.h, m.w, m.h))
        .collect::<Vec<_>>();
    sizes.sort_unstable();
    sizes.dedup();
    for (_, w, h) in sizes.into_iter().rev() {
        let compatible = |m: &&Mode| m.w == w && m.h == h && !m.interlaced;
        // Match exact frame rates first, then permit a 59.94/60 pair.
        // Different refresh rates are still valid on independent CRTCs.
        let candidates = first.modes.iter().filter(compatible).map(|candidate| {
            let modes = ports
                .iter()
                .filter_map(|p| {
                    p.modes.iter().filter(compatible).max_by_key(|m| {
                        (
                            -((candidate.rate - m.rate).abs() * 1000.).round() as i64,
                            m.key(),
                        )
                    })
                })
                .collect::<Vec<_>>();
            let drift = modes
                .iter()
                .map(|m| ((candidate.rate - m.rate).abs() * 1000.).round() as i64)
                .max()
                .unwrap_or(i64::MAX);
            let score = (
                drift == 0,
                drift < 100,
                modes.iter().filter(|m| m.current).count(),
                -drift,
                candidate.key(),
            );
            (score, modes)
        });
        let Some((_, modes)) = candidates.max_by_key(|entry| entry.0) else {
            continue;
        };
        if modes.len() != ports.len() {
            continue;
        }
        let (existing, s) = first.target(false);
        let want = if existing.w == w && existing.h == h {
            s
        } else {
            modes[0].preferred
        };
        let Some(s) = shared(&modes, want) else {
            continue;
        };
        let pairs = ports
            .iter()
            .zip(modes)
            .map(|(p, m)| json!([p.id, m.id]))
            .collect::<Vec<_>>();
        return Some(json!([[0, 0, s, first.rotate, true, pairs]]));
    }
    None
}
fn extend(ports: &[Port], physical: bool, global: bool, mirrored: bool) -> Option<V> {
    let targets = ports.iter().map(|p| p.target(mirrored)).collect::<Vec<_>>();
    let same = if global {
        Some(shared(
            &targets.iter().map(|t| t.0).collect::<Vec<_>>(),
            targets[0].1,
        )?)
    } else {
        None
    };
    let mut x = 0;
    let mut rows = Vec::new();
    for (p, (m, s)) in ports.iter().zip(targets) {
        let s = same.unwrap_or(s);
        rows.push(json!([x, 0, s, p.rotate, rows.is_empty(), [[p.id, m.id]]]));
        let w = if p.rotate % 2 == 1 { m.h } else { m.w };
        x += if physical {
            w
        } else {
            (w as f64 / s).round() as i64
        };
    }
    Some(V::Array(rows))
}
// If an extended layout was already in use, preserve the exact topology,
// fractional scaling, refresh rates and rotation when returning to Extend.
fn remembered(v: &V, ports: &[Port]) -> Option<V> {
    let rows = v.as_array()?;
    if rows.len() != ports.len() {
        return None;
    }
    for p in ports {
        let row = rows.iter().find(|r| r[5][0][0] == p.id)?;
        if row[5].as_array()?.len() != 1
            || !p
                .modes
                .iter()
                .any(|m| row[5][0][1] == m.id && m.accepts(row[2].as_f64().unwrap_or_default()))
        {
            return None;
        }
    }
    if rows.iter().filter(|r| r[4] == true).count() != 1 {
        return None;
    }
    Some(v.clone())
}
fn plan(v: &V) -> Option<V> {
    let outputs = v["outputs"].as_array()?;
    let live = v["live"].as_array()?;
    if outputs.is_empty() || outputs.len() > 32 || live.is_empty() {
        return None;
    }
    let mut ports = Vec::new();
    for (id, m) in outputs.iter().enumerate() {
        let modes = m
            .as_array()?
            .iter()
            .filter_map(Mode::read)
            .collect::<Vec<_>>();
        if modes.is_empty() {
            return None;
        }
        let row = live
            .iter()
            .find(|l| l[5].as_array().is_some_and(|a| a.iter().any(|n| n == id)));
        ports.push(Port {
            id,
            modes,
            scale: row.and_then(|r| r[2].as_f64()),
            rotate: row.and_then(|r| r[3].as_i64()).unwrap_or_default(),
        });
    }
    if let Some(idx) = v["primary"].as_u64().filter(|i| *i < (ports.len() as u64)) {
        ports.rotate_left(idx as usize);
    }
    let dup = live.len() == 1 && live[0][5].as_array()?.len() > 1;
    let active = if dup {
        1
    } else if live.len() > 1 {
        2
    } else if live[0][5][0] == ports[0].id {
        0
    } else {
        3
    };
    let multi = ports.len() > 1;
    let memory = remembered(&v["saved"], &ports);
    let mut options = [None, None, None, None];
    if multi && v["allowed"] == true {
        options[0] = Some(single(&ports[0], dup));
        options[1] = if v["mirror"] == false {
            None
        } else {
            clone_all(&ports)
        };
        options[2] =
            memory.or_else(|| extend(&ports, v["physical"] == true, v["global"] == true, dup));
        options[3] = Some(single(&ports[1], dup));
        // Recover each screen's own refresh rate/rotation after cloning.
        if let Some(rows) = remembered(&v["saved"], &ports) {
            for (button, port) in [(0, 0), (3, 1)] {
                let r = rows
                    .as_array()?
                    .iter()
                    .find(|r| r[5][0][0] == ports[port].id)?;
                options[button] = Some(json!([[0, 0, r[2], r[3], true, r[5]]]));
            }
        }
    }
    options[active] = None;
    Some(json!({"selected":active,"plans":options,"multi":multi}))
}
fn main() {
    let mut input = String::new();
    if io::stdin()
        .take(2_097_152)
        .read_to_string(&mut input)
        .is_err()
    {
        return;
    }
    let result = serde_json::from_str(&input).ok().and_then(|v| plan(&v));
    println!("{}", result.unwrap_or(V::Null));
}
#[cfg(test)]
mod tests {
    use super::*;
    fn example() -> V {
        json!({"outputs":[
        [["4k",3840,2160,60,1.5,[1,1.5,2],true,true,false],["hd-a",1920,1080,60,1,[1,1.5],false,false,false]],
        [["hd-b",1920,1080,60,1,[1],true,true,false]]],
        "live":[[0,0,1.5,0,true,[0]],[2560,0,1,0,false,[1]]],"allowed":true,"primary":0})
    }
    #[test]
    fn dual() {
        let result = plan(&example()).unwrap();
        assert_eq!(result["selected"], 2);
        let a = &result["plans"];
        assert!(a[2].is_null());
        assert_eq!(a[0], json!([[0, 0, 1.5, 0, true, [[0, "4k"]]]]));
        assert_eq!(
            a[1],
            json!([[0, 0, 1.0, 0, true, [[0, "hd-a"], [1, "hd-b"]]]])
        );
        assert_eq!(a[3], json!([[0, 0, 1.0, 0, true, [[1, "hd-b"]]]]));
    }
    #[test]
    fn single_screen() {
        let mut v = example();
        v["outputs"].as_array_mut().unwrap().pop();
        v["live"].as_array_mut().unwrap().pop();
        let result = plan(&v).unwrap();
        assert_eq!(result["selected"], 0);
        assert_eq!(result["plans"], json!([null, null, null, null]));
    }
    #[test]
    fn independent_scaling() {
        let mut v = example();
        v["live"] = json!([[0, 0, 1.5, 0, true, [0]]]);
        assert_eq!(plan(&v).unwrap()["plans"][2][1][0], 2560);
        v["physical"] = json!(true);
        assert_eq!(plan(&v).unwrap()["plans"][2][1][0], 3840);
        v["physical"] = json!(false);
        v["global"] = json!(true);
        assert_eq!(plan(&v).unwrap()["plans"][2][1][0], 3840);
        v["global"] = json!(false);
        v["live"][0][3] = json!(1);
        assert_eq!(plan(&v).unwrap()["plans"][2][1][0], 1440);
    }
    #[test]
    fn mirror_returns_to_custom_placement() {
        let mut v = example();
        v["live"] = json!([[0, 0, 1, 0, true, [0, 1]]]);
        v["saved"] = json!([
            [0, 1080, 1.5, 0, true, [[0, "4k"]]],
            [0, 0, 1, 0, false, [[1, "hd-b"]]]
        ]);
        let result = plan(&v).unwrap();
        assert_eq!(result["selected"], 1);
        assert_eq!(result["plans"][2], v["saved"]);
        assert_eq!(result["plans"][0][0][2], 1.5);
        v["saved"][0][5][0][1] = json!("gone");
        assert_ne!(plan(&v).unwrap()["plans"][2], v["saved"]);
    }
    #[test]
    fn unsupported_clone() {
        let mut v = example();
        v["outputs"][0].as_array_mut().unwrap().pop();
        assert!(plan(&v).unwrap()["plans"][1].is_null());
        v = example();
        v["outputs"][0][1][8] = json!(true);
        assert!(plan(&v).unwrap()["plans"][1].is_null());
        v = example();
        v["outputs"][1][0][5] = json!([2]);
        assert!(plan(&v).unwrap()["plans"][1].is_null());
    }
    #[test]
    fn second_only_and_alternative_primary() {
        let mut v = example();
        v["live"] = json!([[0, 0, 1, 0, true, [1]]]);
        assert_eq!(plan(&v).unwrap()["selected"], 3);
        v["primary"] = json!(1);
        assert_eq!(plan(&v).unwrap()["selected"], 0);
        assert_eq!(plan(&v).unwrap()["plans"][3][0][5][0][0], 0);
    }
    #[test]
    fn disabled_or_empty() {
        let mut v = example();
        v["allowed"] = json!(false);
        assert_eq!(plan(&v).unwrap()["plans"], json!([null, null, null, null]));
        v["outputs"][0] = json!([]);
        assert!(plan(&v).is_none());
        assert!(plan(&json!({})).is_none());
    }

    #[test]
    fn common_rate_before_fastest() {
        let mut v = example();
        v["outputs"][0].as_array_mut().unwrap().push(json!([
            "fast",
            1920,
            1080,
            144,
            1,
            [1],
            false,
            false,
            false
        ]));
        assert_eq!(plan(&v).unwrap()["plans"][1][0][5][0][1], "hd-a");
    }
}
