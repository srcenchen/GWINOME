//! One-level pinned folders. Never replace an application ID in the stored
//! pin list: older releases and the search index still see the same apps.
use serde_json::{Value as V, json};
use std::collections::{BTreeMap, HashSet};

#[derive(Debug, Clone)]
struct Tile {
    id: String,
    name: String,
    apps: Vec<String>,
}
impl Tile {
    fn one(app: String) -> Self {
        Self {
            id: app.clone(),
            name: String::new(),
            apps: vec![app],
        }
    }
    fn group(&self) -> bool {
        self.apps.len() > 1
    }
}
fn decode(data: &V) -> Option<Vec<Tile>> {
    let mut seen = HashSet::new();
    let mut tiles = Vec::new();
    for item in data.as_array()? {
        let id = item["id"].as_str()?.to_owned();
        let mut apps = vec![];
        for app in item["apps"].as_array()? {
            let app = app.as_str()?.to_owned();
            if app.is_empty() || app.starts_with("folder:") || !seen.insert(app.clone()) {
                return None;
            }
            apps.push(app);
        }
        match apps.len() {
            0 => return None,
            1 if id != apps[0] => return None,
            1 => {}
            _ if !id.starts_with("folder:") || !seen.insert(id.clone()) => return None,
            _ => {}
        }
        tiles.push(Tile {
            id,
            name: item["name"].as_str().unwrap_or("").to_owned(),
            apps,
        });
    }
    Some(tiles)
}
fn take(tiles: &mut Vec<Tile>, id: &str) -> Option<Tile> {
    if let Some(i) = tiles.iter().position(|t| t.id == id) {
        return Some(tiles.remove(i));
    }
    let t = tiles.iter_mut().find(|t| t.apps.iter().any(|a| a == id))?;
    let app = t.apps.remove(t.apps.iter().position(|a| a == id)?);
    if t.apps.len() == 1 {
        *t = Tile::one(t.apps[0].clone());
    }
    Some(Tile::one(app))
}
fn edit(mut tiles: Vec<Tile>, op: &V) -> Option<V> {
    let id = op["id"].as_str()?;
    let before = op["before"].as_str();
    let mut focus = id.to_owned();
    match op["kind"].as_str()? {
        "name" => {
            let t = tiles.iter_mut().find(|t| t.group() && t.id == id)?;
            t.name = op["name"]
                .as_str()?
                .chars()
                .filter(|c| !c.is_control())
                .take(64)
                .collect::<String>()
                .trim()
                .to_owned();
        }
        "join" => {
            let target = op["target"].as_str()?;
            if target == id
                || tiles
                    .iter()
                    .any(|t| t.id == target && t.apps.iter().any(|a| a == id))
            {
                return None;
            }
            let src = take(&mut tiles, id)?;
            if src.group() {
                return None;
            }
            let t = tiles.iter_mut().find(|t| t.id == target)?;
            if !t.group() {
                let key = op["key"].as_str()?;
                if !key.starts_with("folder:") {
                    return None;
                }
                t.id = key.to_owned();
            }
            t.apps.extend(src.apps);
            focus = t.id.clone();
        }
        "inside" => {
            let t = tiles
                .iter_mut()
                .find(|t| t.group() && t.apps.iter().any(|a| a == id))?;
            let from = t.apps.iter().position(|a| a == id)?;
            let app = t.apps.remove(from);
            let idx = match before {
                Some(key) => t.apps.iter().position(|a| a == key)?,
                None => t.apps.len(),
            };
            t.apps.insert(idx, app);
        }
        "separate" => {
            let at = tiles.iter().position(|t| t.id == id && t.group())?;
            let group = tiles.remove(at);
            focus = group.apps.first()?.clone();
            tiles.splice(at..at, group.apps.into_iter().map(Tile::one));
        }
        "unpin" => {
            if take(&mut tiles, id)?.group() {
                return None;
            }
            focus.clear();
        }
        "move" => {
            // Resolve the slot before removing the source. Extracting one
            // of two apps changes the destination folder back into a tile.
            let slot = match before {
                Some(k) => Some(tiles.iter().position(|t| t.id == k)?),
                None => None,
            };
            let from = tiles.iter().position(|t| t.id == id);
            let src = take(&mut tiles, id)?;
            let at = slot.map_or(tiles.len(), |i| {
                i - usize::from(from.is_some_and(|f| f < i))
            });
            tiles.insert(at, src);
        }
        _ => return None,
    }
    let mut pins = vec![];
    let mut groups = BTreeMap::new();
    for t in tiles {
        pins.extend(t.apps.iter().cloned());
        if t.group() && groups.insert(t.id, (t.name, t.apps)).is_some() {
            return None;
        }
    }
    Some(json!({"pins":pins,"folders":groups,"focus":focus}))
}
pub fn run(s: &V) -> V {
    let result = decode(&s["tiles"]).and_then(|tiles| edit(tiles, &s["op"]));
    json!({"organized":{"seq":s["seq"],"result":result}})
}
#[cfg(test)]
mod tests {
    use super::*;
    fn seed() -> Vec<Tile> {
        decode(&json!([{"id":"a","apps":["a"]},{"id":"folder:g","apps":["b","c","d"],"name":"开发"},{"id":"e","apps":["e"]},{"id":"folder:k","apps":["f","g"]}])).unwrap()
    }
    #[test]
    fn join_and_split() {
        let v = edit(
            seed(),
            &json!({"kind":"join","id":"a","target":"e","key":"folder:j"}),
        )
        .unwrap();
        assert_eq!(v["pins"], json!(["b", "c", "d", "e", "a", "f", "g"]));
        assert_eq!(v["folders"]["folder:j"], json!(["", ["e", "a"]]));
        let v = edit(seed(), &json!({"kind":"join","id":"f","target":"folder:g"})).unwrap();
        assert_eq!(v["pins"], json!(["a", "b", "c", "d", "f", "e", "g"]));
        assert_eq!(v["folders"], json!({"folder:g":["开发",["b","c","d","f"]]}));
        assert!(
            edit(
                seed(),
                &json!({"kind":"join","id":"folder:g","target":"folder:k"})
            )
            .is_none()
        );
        assert!(edit(seed(), &json!({"kind":"join","id":"b","target":"folder:g"})).is_none());
    }
    #[test]
    fn stable_order() {
        for (op, want) in [
            (
                json!({"kind":"move","id":"f","before":"folder:k"}),
                "abcdefg",
            ),
            (
                json!({"kind":"move","id":"folder:g","before":"folder:k"}),
                "aebcdfg",
            ),
            (json!({"kind":"move","id":"g","before":"e"}), "abcdgef"),
            (json!({"kind":"inside","id":"d","before":"b"}), "adbcefg"),
            (json!({"kind":"inside","id":"b"}), "acdbefg"),
            (json!({"kind":"unpin","id":"c"}), "abdefg"),
            (json!({"kind":"separate","id":"folder:g"}), "abcdefg"),
        ] {
            let v = edit(seed(), &op).unwrap();
            assert_eq!(
                v["pins"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|a| a.as_str().unwrap())
                    .collect::<String>(),
                want
            );
        }
    }
    #[test]
    fn no_data_loss() {
        assert!(
            decode(&json!([{"id":"a","apps":["a"]},{"id":"folder:m","apps":["a","b"]}])).is_none()
        );
        for op in [
            json!({"kind":"unpin","id":"folder:g"}),
            json!({"kind":"move","id":"e","before":"missing"}),
            json!({"kind":"inside","id":"e","before":"e"}),
            json!({"kind":"join","id":"a","target":"e","key":"folder:g"}),
        ] {
            assert!(edit(seed(), &op).is_none());
        }
        let v = edit(
            seed(),
            &json!({"kind":"name","id":"folder:g","name":"  编程\n工具 🐧  "}),
        )
        .unwrap();
        assert_eq!(v["folders"]["folder:g"][0], "编程工具 🐧");
    }
}
