// SPDX-License-Identifier: GPL-2.0-or-later
//! One main-thread CalcManager per application process. The UI passes
//! commands by enum value, never expressions to a shell or interpreter.
use std::{cell::Cell, ffi::c_void, ptr::NonNull};
unsafe extern "C" {
    fn calc_create() -> *mut c_void;
    fn calc_free(p: *mut c_void);
    fn calc_count(p: *mut c_void, kind: i32) -> i32;
    fn calc_send(p: *mut c_void, id: i32, n: u32) -> i32;
    fn calc_read(p: *mut c_void, kind: i32, n: u32, len: *mut usize) -> *const u32;
}
pub const MODES: [&str; 3] = ["标准", "科学", "程序员"];
pub const RADIX: [u32; 4] = [16, 10, 8, 2];
pub struct Engine {
    raw: NonNull<c_void>,
    pub mode: Cell<usize>,
    pub base: Cell<usize>,
    pub angle: Cell<usize>,
    pub word: Cell<usize>,
}
impl Drop for Engine {
    fn drop(&mut self) {
        unsafe { calc_free(self.raw.as_ptr()) }
    }
}
impl Engine {
    pub fn new() -> Option<Self> {
        Some(Self {
            raw: NonNull::new(unsafe { calc_create() })?,
            mode: Cell::new(0),
            base: Cell::new(1),
            angle: Cell::new(0),
            word: Cell::new(0),
        })
    }
    pub fn count(&self, kind: i32) -> u32 {
        unsafe { calc_count(self.raw.as_ptr(), kind).max(0) as u32 }
    }
    pub fn read(&self, kind: i32, n: u32) -> String {
        // Linux wchar_t is UTF-32. Copy before any further call into the engine.
        let mut len = 0;
        unsafe {
            let p = calc_read(self.raw.as_ptr(), kind, n, &mut len);
            std::slice::from_raw_parts(p, len)
                .iter()
                .filter_map(|&c| char::from_u32(c))
                .collect()
        }
    }
    pub fn number(&self) -> String {
        self.read(0, 0)
    }
    pub fn history(&self, n: u32) -> (String, String) {
        (
            self.read(3, n)
                .split_whitespace()
                .collect::<Vec<_>>()
                .join(" "),
            self.read(4, n),
        )
    }
    pub fn radix(&self) -> u32 {
        if self.mode.get() == 2 {
            RADIX[self.base.get()]
        } else {
            10
        }
    }
    pub fn apply(&self, id: i32, n: u32) -> bool {
        if (130..=145).contains(&id) && id >= 130 + self.radix() as i32 {
            return false;
        }
        if self.mode.get() == 2 && matches!(id, 84 | 127 | 110 | 111 | 114 | 118) {
            return false;
        }
        match id {
            313..=316 if self.mode.get() == 2 => self.base.set((id - 313) as usize),
            317..=320 if self.mode.get() == 2 => self.word.set((id - 317) as usize),
            321..=323 if self.mode.get() == 1 => self.angle.set((id - 321) as usize),
            313..=323 => return false,
            200 | 201 | 209 => {
                let m = if id == 209 { 2 } else { (id - 200) as usize };
                if self.mode.get() == m {
                    return true;
                }
                self.mode.set(m);
                self.base.set(1);
            }
            _ => {}
        }
        let ok = unsafe { calc_send(self.raw.as_ptr(), id, n) };
        if id == 209 {
            self.apply(314, 0);
            self.apply(317 + self.word.get() as i32, 0);
        }
        if id == 201 {
            self.apply(321 + self.angle.get() as i32, 0);
        }
        if ok < 0 {
            unsafe {
                calc_send(self.raw.as_ptr(), 81, 0);
            }
        }
        ok == 0
    }
    pub fn input(&self, c: char) -> Option<i32> {
        if let Some(n) = c.to_digit(self.radix()) {
            return Some(n as i32 + 130);
        }
        Some(match c {
            '+' | '＋' => 93,
            '-' | '−' | '－' => 94,
            '*' | '×' | '＊' => 92,
            '/' | '÷' | '／' => 91,
            '=' | '＝' => 121,
            '.' | '。' if self.mode.get() != 2 => 84,
            '%' => {
                if self.mode.get() == 2 {
                    95
                } else {
                    118
                }
            }
            '(' | '（' if self.mode.get() != 0 => 128,
            ')' | '）' if self.mode.get() != 0 => 129,
            '@' if self.mode.get() != 2 => 110,
            '^' if self.mode.get() == 1 => 97,
            '!' if self.mode.get() == 1 => 113,
            'p' | 'P' if self.mode.get() == 1 => 120,
            'e' | 'E' if self.mode.get() == 1 => 127,
            '＆' | '&' if self.mode.get() == 2 => 86,
            '|' if self.mode.get() == 2 => 87,
            _ => return None,
        })
    }
    pub fn paste(&self, text: &str, replace: bool) -> bool {
        let Some(commands) = parse(text, self) else {
            return false;
        };
        if replace {
            self.apply(81, 0);
        } else {
            self.apply(82, 0);
        }
        for k in commands {
            if !self.apply(k, 0) || self.count(0) != 0 {
                return false;
            }
        }
        true
    }
}
fn parse(text: &str, engine: &Engine) -> Option<Vec<i32>> {
    if text.len() > 512 {
        return None;
    }
    let mut seq = vec![];
    let (mut digits, mut dot, mut neg, mut exponent, mut sign, mut depth) =
        (0, false, false, false, false, 0);
    let mut group = None;
    let mut start = true;
    for c in text.trim().chars() {
        if c.is_whitespace() {
            continue;
        }
        let c = if ('０'..='９').contains(&c) {
            char::from_u32(c as u32 - 0xfee0)?
        } else {
            c
        };
        if c == ',' {
            if engine.radix() != 10
                || dot
                || exponent
                || digits == 0
                || group.is_some_and(|n| digits - n != 3)
                || group.is_none() && digits > 3
            {
                return None;
            }
            group = Some(digits);
            continue;
        }
        let key = engine.input(c)?;
        if seq.last() == Some(&121) {
            return None;
        }
        if matches!(key, 130..=145) {
            if seq.last() == Some(&129) {
                return None;
            }
            digits += 1;
            if digits > [16, 32, 64][engine.mode.get()] {
                return None;
            }
            if sign {
                seq.push(80);
                sign = false;
            }
            seq.push(key);
            start = false;
            continue;
        }
        if group.take().is_some_and(|n| digits - n != 3) {
            return None;
        }
        if exponent && digits == 0 && matches!(key, 93 | 94) {
            if sign {
                return None;
            };
            sign = key == 94;
            continue;
        }
        if key == 84 && !dot && !exponent {
            dot = true;
            seq.push(84);
            continue;
        }
        if start && key == 94 && !neg {
            neg = true;
            continue;
        }
        if key == 128 && start && !neg && depth < 16 {
            seq.push(key);
            depth += 1;
            continue;
        }
        if start || digits == 0 {
            return None;
        }
        if key == 127 && !exponent {
            digits = 0;
            exponent = true;
            seq.push(key);
            continue;
        }
        if neg {
            seq.push(80);
            neg = false;
        }
        if key == 129 && depth > 0 {
            seq.push(key);
            depth -= 1;
            continue;
        }
        if matches!(key, 118 | 113) {
            seq.push(key);
            continue;
        }
        if !matches!(key, 91..=95 | 97 | 121 | 86 | 87) {
            return None;
        }
        seq.push(key);
        digits = 0;
        dot = false;
        exponent = false;
        start = true;
    }
    if depth != 0
        || group.is_some_and(|n| digits - n != 3)
        || digits == 0 && seq.last() != Some(&121)
    {
        return None;
    }
    if neg {
        seq.push(80);
    }
    Some(seq)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn operations() {
        let e = Engine::new().unwrap();
        let k = |id| assert!(e.apply(id, 0));
        for (s, target) in [
            ("0.1+0.2=", "0.3"),
            ("200+10%=", "220"),
            ("2+3*4=", "20"),
            ("１２÷３=", "4"),
            ("1,234.5+5.5=", "1,240"),
            ("-3+9=", "6"),
        ] {
            assert!(e.paste(s, true), "{s}");
            assert_eq!(e.number(), target, "{s}");
        }
        k(121);
        assert_eq!(e.number(), "15");
        k(330);
        k(332);
        assert_eq!(e.read(2, 0), "30");
        k(81);
        k(331);
        assert_eq!(e.number(), "30");
        k(330);
        k(335);
        assert_eq!(e.count(1), 1);
        k(334);
        assert_eq!(e.count(1), 0);
        assert!(!e.paste("1/0=", true));
        assert_eq!(e.number(), "除数不能为零");
        k(81);
        for s in [
            "",
            "2 bad",
            "1,2",
            "2/",
            "4.2.1",
            "1,0,00",
            "2+--4",
            "12345678901234567",
            "1=3",
            "'x'",
        ] {
            assert!(!e.paste(s, true), "{s}");
        }
        assert_eq!(e.number(), "0");
        for s in ["7+8=", "-6*2=", "1/3=", "200+10%=", "1234567890123456*100="] {
            assert!(e.paste(s, true));
            let num = e.number();
            let h = e.count(2);
            k(81);
            assert!(
                e.apply(342, h - 1),
                "{s}: {} {} {:?}",
                num,
                e.number(),
                e.history(h - 1)
            );
            assert_eq!(e.number(), num);
            assert_eq!(e.count(2), h);
        }
        k(201);
        assert!(e.paste("2+3*4=", true));
        assert_eq!(e.number(), "14");
        assert!(e.paste("(2+3)*4=", true));
        assert_eq!(e.number(), "20");
        let len = e.count(2);
        k(81);
        assert!(e.apply(342, len - 1));
        assert_eq!(e.number(), "20");
        assert_eq!(e.count(2), len);
        e.paste("30", true);
        k(102);
        assert_eq!(e.number(), "0.5");
        e.paste("9", true);
        k(110);
        assert_eq!(e.number(), "3");
        k(209);
        k(313);
        k(145);
        k(145);
        k(314);
        assert_eq!(e.number(), "255");
        k(316);
        assert!(!e.apply(132, 0));
        assert_eq!(e.read(5, 10), "255");
        k(200);
        assert!(e.count(2) >= 6);
        k(340);
        assert_eq!(e.count(2), 0);
    }
}
