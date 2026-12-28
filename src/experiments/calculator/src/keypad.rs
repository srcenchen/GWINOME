// SPDX-License-Identifier: GPL-2.0-or-later
use super::*;
const STANDARD: &[(&str, i32)] = &[
    ("%", 118),
    ("CE", 82),
    ("C", 81),
    ("⌫", 83),
    ("¹/ₓ", 114),
    ("x²", 111),
    ("²√x", 110),
    ("÷", 91),
    ("7", 137),
    ("8", 138),
    ("9", 139),
    ("×", 92),
    ("4", 134),
    ("5", 135),
    ("6", 136),
    ("−", 94),
    ("1", 131),
    ("2", 132),
    ("3", 133),
    ("+", 93),
    ("⁺/₋", 80),
    ("0", 130),
    (".", 84),
    ("=", 121),
];
const SCIENCE: &[(&str, i32)] = &[
    ("2ⁿᵈ", 800),
    ("π", 120),
    ("e", 601),
    ("C", 81),
    ("⌫", 83),
    ("x²", 111),
    ("¹/ₓ", 114),
    ("|x|", 413),
    ("exp", 127),
    ("mod", 95),
    ("²√x", 110),
    ("(", 128),
    (")", 129),
    ("n!", 113),
    ("÷", 91),
    ("xʸ", 97),
    ("7", 137),
    ("8", 138),
    ("9", 139),
    ("×", 92),
    ("10ˣ", 117),
    ("4", 134),
    ("5", 135),
    ("6", 136),
    ("−", 94),
    ("log", 109),
    ("1", 131),
    ("2", 132),
    ("3", 133),
    ("+", 93),
    ("ln", 108),
    ("⁺/₋", 80),
    ("0", 130),
    (".", 84),
    ("=", 121),
];
const PROGRAM: &[(&str, i32)] = &[
    ("A", 140),
    ("≪", 89),
    ("≫", 90),
    ("C", 81),
    ("⌫", 83),
    ("B", 141),
    ("(", 128),
    (")", 129),
    ("mod", 95),
    ("÷", 91),
    ("C", 142),
    ("7", 137),
    ("8", 138),
    ("9", 139),
    ("×", 92),
    ("D", 143),
    ("4", 134),
    ("5", 135),
    ("6", 136),
    ("−", 94),
    ("E", 144),
    ("1", 131),
    ("2", 132),
    ("3", 133),
    ("+", 93),
    ("F", 145),
    ("⁺/₋", 80),
    ("0", 130),
    ("NOT", 101),
    ("=", 121),
];
fn tooltip(id: i32) -> &'static str {
    match id {
        118 => "百分比 (%)",
        82 => "清除条目 (Delete)",
        81 => "清除 (Esc)",
        83 => "退格",
        114 => "倒数",
        111 => "平方",
        110 => "平方根",
        80 => "正负号 (F9)",
        121 => "等于 (Enter)",
        91 => "除以",
        92 => "乘以",
        93 => "加",
        94 => "减",
        84 => "小数点",
        321 => "切换角度单位",
        119 => "浮点与科学记数法",
        317 => "切换字长",
        800 => "切换第二组函数",
        _ => "",
    }
}
pub struct Keys {
    pub pages: gtk::Stack,
    buttons: Vec<(usize, i32, Button)>,
    bases: Vec<(Button, Label)>,
    second: Cell<bool>,
    fe: Cell<bool>,
}
fn changed(id: i32) -> Option<(&'static str, i32)> {
    Some(match id {
        111 => ("x³", 112),
        110 => ("³√x", 116),
        97 => ("ʸ√x", 96),
        117 => ("2ˣ", 412),
        109 => ("logᵧx", 500),
        108 => ("eˣ", 205),
        102 => ("sin⁻¹", 202),
        103 => ("cos⁻¹", 203),
        104 => ("tan⁻¹", 204),
        _ => return None,
    })
}
impl Keys {
    fn hit(&self, u: &Ui, id: i32) {
        match id {
            800 => {
                self.second.set(!self.second.get());
                self.refresh(&u.e);
                return;
            }
            119 => self.fe.set(!self.fe.get()),
            321 => {
                u.send(321 + (u.e.angle.get() as i32 + 1) % 3, 0);
                return;
            }
            317 => {
                u.send(317 + (u.e.word.get() as i32 + 1) % 4, 0);
                return;
            }
            _ => {}
        }
        let id = if self.second.get() && u.e.mode.get() == 1 {
            changed(id).map_or(id, |a| a.1)
        } else {
            id
        };
        u.send(id, 0);
    }
    pub fn light(&self, mode: usize, id: i32) {
        if let Some((_, _, b)) = self.buttons.iter().find(|(m, n, _)| *m == mode && *n == id) {
            b.add_css_class("keyed");
            let w = b.downgrade();
            glib::timeout_add_local_once(Duration::from_millis(94), move || {
                if let Some(b) = w.upgrade() {
                    b.remove_css_class("keyed")
                }
            });
        }
    }
    pub fn new(w: &Weak<Ui>, dark: bool) -> Self {
        let pages = gtk::Stack::new();
        pages.set_transition_type(gtk::StackTransitionType::Crossfade);
        pages.set_vhomogeneous(false);
        pages.set_hhomogeneous(false);
        pages.set_vexpand(true);
        let mut buttons = vec![];
        let mut bases = vec![];
        for (mode, def) in [STANDARD, SCIENCE, PROGRAM].iter().enumerate() {
            let root = col("padbox");
            if mode == 2 {
                let list = col("radix");
                for (i, name) in RADII.iter().enumerate() {
                    let b = action(w, "", "base", move |u| u.send(313 + i as i32, 0));
                    let content = row("basis");
                    let tag = label(name, "radname");
                    tag.set_width_request(40);
                    let number = text_row("0", "radvalue");
                    number.set_xalign(0.);
                    content.append(&tag);
                    content.append(&number);
                    b.set_child(Some(&content));
                    named(&b, ["十六进制", "十进制", "八进制", "二进制"][i]);
                    list.append(&b);
                    bases.push((b, number));
                }
                root.append(&list);
            }
            if mode != 0 {
                let bar = row("extra");
                let cmd: &[(&str, i32)] = if mode == 1 {
                    &[
                        ("DEG", 321),
                        ("F-E", 119),
                        ("sin", 102),
                        ("cos", 103),
                        ("tan", 104),
                    ]
                } else {
                    &[
                        ("QWORD", 317),
                        ("AND", 86),
                        ("OR", 87),
                        ("XOR", 88),
                        ("NAND", 501),
                    ]
                };
                for &(s, k) in cmd {
                    let b = action(w, s, "aux", move |u| u.keys.hit(u, k));
                    if !tooltip(k).is_empty() {
                        named(&b, tooltip(k))
                    }
                    b.set_hexpand(true);
                    bar.append(&b);
                    buttons.push((mode, k, b));
                }
                root.append(&bar);
            }
            let grid = gtk::Grid::new();
            grid.add_css_class("numpad");
            grid.set_row_spacing(4);
            grid.set_column_spacing(4);
            grid.set_column_homogeneous(true);
            grid.set_row_homogeneous(true);
            grid.set_vexpand(true);
            for (i, &(name, id)) in def.iter().enumerate() {
                let b = action(w, name, "pad", move |u| u.keys.hit(u, id));
                if matches!(id, 130..=139 | 80 | 84) {
                    b.add_css_class("digit");
                }
                if matches!(id, 91..=94 | 121) {
                    b.add_css_class("op");
                }
                if id == 121 {
                    b.add_css_class("equals");
                }
                if id == 83 {
                    b.set_child(Some(&vector(
                        "M7 3H17Q19 3 19 5V15Q19 17 17 17H7L1 10ZM9 7L15 13M9 13L15 7",
                        19,
                        dark,
                    )))
                }
                if !tooltip(id).is_empty() {
                    named(&b, tooltip(id))
                }
                if id == 142 {
                    named(&b, "十六进制数字 C")
                }
                if mode > 0 && name.chars().count() > 2 {
                    b.add_css_class("short");
                }
                let count = if mode == 0 { 4 } else { 5 };
                grid.attach(&b, (i % count) as i32, (i / count) as i32, 1, 1);
                buttons.push((mode, id, b));
            }
            root.append(&grid);
            pages.add_named(&root, Some(MODES[mode]));
        }
        Self {
            pages,
            buttons,
            bases,
            second: Cell::new(false),
            fe: Cell::new(false),
        }
    }
    pub fn refresh(&self, e: &Engine) {
        let active = e.mode.get();
        if active == 2 {
            for (i, (b, l)) in self.bases.iter().enumerate() {
                flag(b, "on", i == e.base.get());
                let s = e.read(5, RADIX[i]);
                l.set_text(&s);
                l.set_tooltip_text(Some(&s));
            }
        }
        for (mode, id, b) in &self.buttons {
            if *mode != active {
                continue;
            }
            if active == 2 && (130..=145).contains(id) {
                b.set_sensitive(*id < 130 + e.radix() as i32)
            }
            if active == 1
                && let Some((s, _)) = changed(*id)
            {
                let text = if self.second.get() {
                    s
                } else {
                    match *id {
                        102 => "sin",
                        103 => "cos",
                        104 => "tan",
                        _ => SCIENCE.iter().find(|x| x.1 == *id).unwrap().0,
                    }
                };
                if b.label().as_deref() != Some(text) {
                    b.set_label(text);
                    b.set_tooltip_text(None);
                    b.update_property(&[gtk::accessible::Property::Label(text)]);
                }
            }
            match id {
                317 => b.set_label(["QWORD", "DWORD", "WORD", "BYTE"][e.word.get()]),
                321 => b.set_label(["DEG", "RAD", "GRAD"][e.angle.get()]),
                800 => flag(b, "on", self.second.get()),
                119 => flag(b, "on", self.fe.get()),
                _ => (),
            }
        }
    }
}
