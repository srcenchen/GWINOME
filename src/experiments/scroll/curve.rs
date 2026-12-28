// A single physical wheel step. Trackpad deltas do not enter this curve.
#[repr(C)]
#[derive(Clone, Copy, Debug, Default)]
pub struct Curve {
    pub origin: f64,
    pub goal: f64,
    slope: f64,
    start: i64,
}
const SPAN: f64 = 174000.;
impl Curve {
    fn phase(self, us: i64) -> f64 {
        (us.saturating_sub(self.start) as f64 / SPAN).clamp(0., 1.)
    }
}
#[unsafe(no_mangle)]
pub extern "C" fn wheel_step(
    old: Curve,
    now: i64,
    position: f64,
    delta: f64,
    lower: f64,
    upper: f64,
) -> Curve {
    let t = old.phase(now);
    let continuing =
        t < 1. && (old.goal - position) * delta > 0. && (old.goal - old.origin) * delta > 0.;
    let base = if continuing { old.goal } else { position };
    let goal = (base + delta).max(lower).min(upper.max(lower));
    let speed = if continuing {
        (old.goal - old.origin) * (1. - t) * (6. * t + old.slope * (1. - 3. * t))
    } else {
        0.
    };
    let slope = if goal == position {
        0.
    } else {
        ((speed + 1.15 * (goal - base)) / (goal - position)).clamp(0.75, 2.7)
    };
    Curve {
        origin: position,
        goal,
        slope,
        start: now,
    }
}
#[unsafe(no_mangle)]
pub extern "C" fn wheel_at(c: Curve, now: i64) -> f64 {
    let t = c.phase(now);
    if t >= 1. {
        return c.goal;
    }
    let ease = t * t * (3. - 2. * t) + c.slope * t * (1. - t) * (1. - t);
    c.origin + (c.goal - c.origin) * ease
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exact_and_monotone() {
        for delta in [1., -1., 30., -50., 1000., -1000.] {
            let c = wheel_step(Curve::default(), 0, 110., delta, 0., 640.);
            let mut prev = 110.;
            for n in 0..=200 {
                let p = wheel_at(c, n * 1000);
                assert!((p - prev) * delta >= -1e-8 && p >= 0. && p <= 640.);
                prev = p;
            }
            assert_eq!(prev, c.goal);
        }
    }
    #[test]
    fn burst_and_reverse() {
        let mut c = Curve::default();
        for i in 0..10 {
            let position = wheel_at(c, i * 45000);
            c = wheel_step(c, i * 45000, position, 60., 0., 1000.);
            assert_eq!(c.goal, 60. * (i + 1) as f64);
            assert_eq!(wheel_at(c, i * 45000), position);
        }
        let position = wheel_at(c, 450000);
        let turn = wheel_step(c, 450000, position, -60., 0., 1000.);
        assert!(wheel_at(turn, 460000) < position);
        assert_eq!(turn.goal, position - 60.);
    }
}
