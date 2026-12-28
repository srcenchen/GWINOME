//! Civil dates only. Epoch timestamps would introduce DST discontinuities.
use serde_json::{Value, json};

fn days(y: i32, m: i32) -> i32 {
    match m {
        4 | 6 | 9 | 11 => 30,
        2 if y % 4 == 0 && (y % 100 != 0 || y % 400 == 0) => 29,
        2 => 28,
        _ => 31,
    }
}

fn grid(year: i32, month: i32) -> Vec<[i32; 3]> {
    let past = year - 1;
    let first = (past * 365 + past / 4 - past / 100
        + past / 400
        + (1..month).map(|m| days(year, m)).sum::<i32>())
        % 7;
    let (mut y, mut m, mut d) = (year, month, 1 - first);
    if d < 1 {
        if m == 1 {
            y -= 1;
            m = 12;
        } else {
            m -= 1;
        }
        d += days(y, m);
    }
    (0..42)
        .map(|_| {
            let cell = [y, m, d];
            d += 1;
            if d > days(y, m) {
                d = 1;
                m += 1;
                if m == 13 {
                    m = 1;
                    y += 1;
                }
            }
            cell
        })
        .collect()
}

pub fn calendar(event: &Value) -> Value {
    let (Some(y), Some(m)) = (event["year"].as_i64(), event["month"].as_i64()) else {
        return Value::Null;
    };
    if !(1601..=9999).contains(&y) || !(1..=12).contains(&m) {
        return Value::Null;
    }
    json!({"calendar":{"token":event["token"],"year":y,"month":m,"dates":grid(y as i32,m as i32)}})
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn year_edges_and_leap_days() {
        assert_eq!(grid(2026, 12)[0], [2026, 11, 30]);
        assert_eq!(grid(2026, 12)[26], [2026, 12, 26]);
        assert_eq!(grid(2026, 12)[41], [2027, 1, 10]);
        assert_eq!(grid(2024, 1)[0], [2024, 1, 1]);
        assert_eq!(grid(2023, 1)[0], [2022, 12, 26]);
        assert!(grid(2000, 2).contains(&[2000, 2, 29]));
        assert!(!grid(2100, 2).contains(&[2100, 2, 29]));
    }
    #[test]
    fn full_gregorian_cycle() {
        let mut weekday = 0; // 2001-01-01 was a Monday.
        for y in 2001..2401 {
            for m in 1..=12 {
                let v = grid(y, m);
                assert_eq!(v.len(), 42);
                assert_eq!(v[weekday], [y, m, 1]);
                let len = days(y, m) as usize;
                assert_eq!(v.iter().filter(|d| d[1] == m).count(), len);
                assert_eq!(v[weekday + len - 1], [y, m, len as i32]);
                weekday = (weekday + len) % 7;
            }
        }
        assert_eq!(weekday, 0);
    }
    #[test]
    fn rejects_bad_requests() {
        assert_eq!(calendar(&json!({"year":2024,"month":0})), Value::Null);
        assert_eq!(calendar(&json!({"year":2024,"month":13})), Value::Null);
        assert_eq!(calendar(&json!({"year":-1,"month":9})), Value::Null);
        assert_eq!(
            calendar(&json!({"year":2024,"month":2,"token":11}))["calendar"]["token"],
            11
        );
    }
}
