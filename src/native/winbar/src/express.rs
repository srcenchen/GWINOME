// The worker never sees the clipboard. Only the visible symbol query, panel
// geometry, chosen category and in-memory list of recently used glyphs.
use serde_json::{Value as V, json};
use std::sync::OnceLock;
static TABLE: OnceLock<Vec<Row>> = OnceLock::new();
struct Row {
    display: V,
    page: usize,
    group: usize,
    index: String,
}
fn category(s: &str) -> usize {
    let c = s.chars().next().unwrap_or(' ');
    if "€£¥￥₩₹₽₿¢$¤﷼".contains(c) {
        return 4;
    }
    match c as u32 {
        0x2190..=0x21ff => 1,
        0x2200..=0x22ff | 0x2a00..=0x2aff => 2,
        0x25a0..=0x25ff => 3,
        0x20a0..=0x20cf => 4,
        0x370..=0x3ff => 5,
        _ if "¹²³±×÷≈µ+<=>−".contains(c) => 2,
        _ => 0,
    }
}
fn table() -> &'static [Row] {
    TABLE.get_or_init(||{
        let raw:Vec<V>=serde_json::from_str(include_str!("../../../assets/emoji/symbols.json")).unwrap();
        let mut items=Vec::new();
        for v in raw {
            let glyph=v[0].as_str().unwrap();
            let g=v[3].as_u64().unwrap() as usize;
            let (page,group)=if g==10 {(4,category(glyph))}else{(1,if g==9{1}else{g})};
            let extra=if page==4{["标点 键盘 punctuation","箭头 arrow jiantou","数学 math shuxue","几何 图形 shape","货币 currency","希腊 greek"][group]}else{""};
            items.push(Row{display:json!([v[0],v[1],v[2],v[5]]),page,group,index:format!("{} {} {}",glyph,v[4].as_str().unwrap(),extra).to_lowercase()});
        }
        let faces=[
            ("开心 笑 快乐 happy smile kaixin xiao","(●'◡'●)|(*^▽^*)|ヾ(≧▽≦*)o|(❁´◡`❁)|(。・∀・)ノ|\u{005c}(≧▽≦)/|(≧∇≦)ﾉ|(≧∀≦)ゞ|( •̀ ω •́ )✧|ヽ(✿ﾟ▽ﾟ)ノ|(＾▽＾)|o(*￣▽￣*)ブ|(￣▽￣)ノ|(๑˃̵ᴗ˂̵)و|(*￣︶￣)|ᕕ( ᐛ )ᕗ|( ͡° ͜ʖ ͡°)|:)|:-)|^_^|:D|XD|٩(ˊᗜˋ*)و|(^・ω・^ )"),
            ("喜欢 爱 心 亲亲 love kiss xihuan","(♡˙︶˙♡)|(❤ ω ❤)|(づ￣ ³￣)づ|(❁´◡`❁)♡|♥‿♥|(っ˘з(˘⌣˘ )|♡(ŐωŐ人)|(*╹▽╹*)|(* ￣3)(ε￣ *)|ヾ(•ω•`)o|(˘︶˘).｡*♡|(*ﾉωﾉ)|<3|ʕ•ᴥ•ʔ|ฅ( ̳• ◡ • ̳)ฅ|(≧◡≦) ♡|(๑• . •๑)|♡⃛"),
            ("难过 哭 伤心 sad ku nanguo","(┬┬﹏┬┬)|ಥ_ಥ|T_T|(╥﹏╥)|＞﹏＜|o(╥﹏╥)o|(；′⌒`)|〒▽〒|（；´д｀）ゞ|இ௰இ|（πーπ）|:'(|QAQ|(-_-。)|ヽ(。>д<)ｐ|╥﹏╥|;_;|Ծ‸Ծ"),
            ("惊讶 无语 疑问 摊手 surprise shrug jingya","Σ(っ °Д °;)っ|(⊙_⊙)？|Σ( ° △ °∥)︴|╮(╯▽╰)╭|¯\\_(ツ)_/¯|Σ(￣。￣ﾉ)ﾉ|o_O|（⊙ｏ⊙）|ಠ_ಠ|⊙﹏⊙∥|Σ(ﾟдﾟlll)|（；￣ェ￣）|Σ( °ω° )|￣□￣｜｜|(¬_¬ )|…(⊙_⊙;)…|(-_-;)・・・|(￣ω￣;)"),
            ("生气 愤怒 掀桌 angry shengqi","(╯°□°）╯︵ ┻━┻|┬─┬ ノ( ゜-゜ノ)|ヽ(｀Д´)ﾉ|（＞人＜；）|╰（‵□′）╯|(＃`Д´)|(-_-メ)|ᕙ(⇀‸↼‶)ᕗ|(╬▔皿▔)╯|（︶^︶）|ಠ╭╮ಠ|（￣。。￣）|ヽ(≧Д≦)ノ|(ง •_•)ง|（＃－.－）|o(￣ヘ￣o＃)|눈_눈|ᕦ(ò_óˇ)ᕤ"),
        ];
        for (group,(keys,series)) in faces.iter().enumerate(){
            for glyph in series.split('|').filter(|s|s.chars().count()>=2) {
                items.push(Row{display:json!([glyph,"",glyph,[]]),page:3,group,index:format!("{glyph} {keys}")});
            }
        }
        items
    })
}
fn geo(s: &V) -> V {
    let n = |i: usize| s[i].as_i64().unwrap_or(0).clamp(-100000, 100000);
    let (w, h) = (n(0).clamp(1, 380), n(1).clamp(1, 432));
    let (cw, ch) = ((n(0) - w).max(0), (n(1) - h).max(0));
    let (px, py) = if n(4) > 0 && n(2) >= 0 && n(2) < n(0) && n(3) >= 0 && n(3) < n(1) {
        let below = n(3) + n(4) + 8;
        let above = n(3) - 8 - h;
        (
            n(2) - 12,
            if below <= ch - 6 || (above < 6 && below - ch < -above) {
                below
            } else {
                above
            },
        )
    } else {
        (cw - 12, ch - 10)
    };
    let pad = |x: i64, b: i64| x.clamp(6.min(b / 2), b - 6.min(b / 2));
    json!([pad(px, cw), pad(py, ch), w, h])
}
fn search(s: &V) -> V {
    let page = s["page"].as_u64().unwrap_or(0) as usize;
    let group = s["group"].as_u64().unwrap_or(0) as usize;
    let q = s["q"].as_str().unwrap_or("").trim().to_lowercase();
    let mut items: Vec<(usize, &V)> = Vec::new();
    if page == 0 && q.is_empty() {
        let mut recommended = Vec::new();
        if let Some(recent) = s["recent"].as_array() {
            for v in recent.iter().take(12) {
                if let Some(g) = v.as_str() {
                    recommended.push(g)
                }
            }
        }
        recommended.extend([
            "🙃", "🎮", "🥪", "🍕", "😳", "😅", "😀", "🚫", "🤣", "😸", "🐶", "🐱",
        ]);
        for glyph in recommended {
            if items.len() == 12 {
                break;
            }
            if let Some(r) = table()
                .iter()
                .find(|r| r.display[0] == glyph && r.page == 1)
            {
                if !items.iter().any(|x| x.1[0] == glyph) {
                    items.push((0, &r.display));
                }
            }
        }
    } else if matches!(page, 0 | 1 | 3 | 4) {
        for r in table() {
            if page != 0 && r.page != page {
                continue;
            }
            if q.is_empty() {
                if r.group == group {
                    items.push((0, &r.display))
                }
            } else if q.split_whitespace().all(|token| r.index.contains(token)) {
                let priority = if r.display[0] == q || r.display[2] == q {
                    0
                } else if r.index.split_whitespace().any(|k| k == q) {
                    1
                } else if r.index.split_whitespace().any(|k| k.starts_with(&q)) {
                    2
                } else {
                    3
                };
                items.push((priority, &r.display));
            }
        }
        if !q.is_empty() {
            items.sort_by_key(|r| r.0);
        }
    }
    let len = items.len();
    let offset = (s["offset"].as_u64().unwrap_or(0) as usize).min(len);
    let result = items
        .into_iter()
        .skip(offset)
        .take(60)
        .map(|t| t.1)
        .collect::<Vec<_>>();
    json!({"token":s["token"],"total":len,"offset":offset,"rows":result,"bounds":geo(&s["area"])})
}
pub fn handle(s: &V) -> V {
    json!({"express":search(s)})
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn placement() {
        assert_eq!(
            geo(&json!([1600, 848, 300, 288, 20])),
            json!([288, 316, 380, 432])
        );
        assert_eq!(
            geo(&json!([1600, 848, 1598, 780, 16])),
            json!([1214, 340, 380, 432])
        );
        assert_eq!(geo(&json!([320, 370])), json!([0, 0, 320, 370]));
    }
    #[test]
    fn matches() {
        for term in ["zan", "点赞", "dianzan", "thumbs up"] {
            assert_eq!(search(&json!({"q":term}))["rows"][0][0], "👍");
        }
        for q in ["向日葵", "xiangrikui", "sunflower"] {
            assert_eq!(search(&json!({"q":q}))["rows"][0][0], "🌻");
        }
        assert_eq!(
            search(&json!({"q":"👍"}))["rows"][0][3]
                .as_array()
                .unwrap()
                .len(),
            5
        );
        assert_eq!(search(&json!({"q":"∞"}))["rows"][0][0], "∞");
        assert!(
            search(&json!({"page":3,"q":"开心"}))["total"]
                .as_u64()
                .unwrap()
                > 10
        );
    }
    #[test]
    fn home() {
        let v = search(&json!({"recent":["🌻","🌻","👻"]}));
        assert_eq!(v["total"], 12);
        assert_eq!(v["rows"][0][0], "🌻");
        assert_eq!(v["rows"][1][0], "👻");
        assert_eq!(search(&json!({"page":1,"offset":60}))["offset"], 60);
    }
}
