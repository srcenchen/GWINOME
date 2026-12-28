// SPDX-License-Identifier: GPL-2.0-or-later
//! Per-device data for Task Manager. Runs on the existing sampling thread.
//! No elevated permissions, serial numbers, network addresses or external probes.
use crate::stats::Report;
use std::{
    collections::{BTreeMap, HashMap, HashSet, VecDeque},
    fs,
    path::Path,
    sync::Arc,
    time::Instant,
};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    Cpu,
    Memory,
    Disk,
    Wired,
    Wifi,
    Graphics,
}
#[derive(Clone)]
pub struct Reading {
    pub at: Instant,
    pub values: Arc<[f64]>,
}
#[derive(Clone)]
pub struct Device {
    pub id: String,
    pub kind: Kind,
    pub name: String,
    pub model: String,
    pub subtitle: String,
    pub summary: String,
    pub history: VecDeque<Reading>,
    pub graphs: Vec<Axis>,
    pub facts: Vec<(&'static str, String)>,
    pub details: Vec<(&'static str, String)>,
    pub split: Option<[f64; 2]>,
}
#[derive(Clone)]
pub struct Axis {
    pub caption: &'static str,
    pub maximum: f64,
    pub limit: String,
    pub columns: Vec<usize>,
}
impl Axis {
    fn new(caption: &'static str, maximum: f64, limit: String, columns: &[usize]) -> Self {
        Self {
            caption,
            maximum: maximum.max(0.0001),
            limit,
            columns: columns.to_vec(),
        }
    }
    fn pct(caption: &'static str, index: usize) -> Self {
        Self::new(caption, 100., "100%".into(), &[index])
    }
}
fn number(path: impl AsRef<Path>) -> Option<u64> {
    fs::read_to_string(path).ok()?.trim().parse().ok()
}
fn text(path: impl AsRef<Path>) -> String {
    fs::read_to_string(path)
        .unwrap_or_default()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}
fn first(path: &Path) -> String {
    path.file_name()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default()
}
fn gib(n: u64) -> f64 {
    n as f64 / 1073741824.
}
fn pair(a: f64, b: f64) -> String {
    format!("{a:.1}/{b:.1} GB")
}
fn diff(a: u64, b: u64) -> f64 {
    a.checked_sub(b).map_or(f64::NAN, |v| v as f64)
}
pub fn rate(v: f64, network: bool) -> String {
    let u = if network {
        ["Kbps", "Mbps", "Gbps"]
    } else {
        ["KB/s", "MB/s", "GB/s"]
    };
    if !v.is_finite() {
        return "—".into();
    }
    let (n, s) = if v >= 1000. {
        (v / 1000., u[2])
    } else if v < 1. {
        (v * 1000., u[0])
    } else {
        (v, u[1])
    };
    if n == 0. {
        format!("0 {s}")
    } else if n < 100. {
        format!("{n:.1} {s}")
    } else {
        format!("{n:.0} {s}")
    }
}
fn network_summary(tx: f64, rx: f64) -> String {
    if !tx.is_finite() || !rx.is_finite() {
        return "—".into();
    }
    let factor = tx.max(rx);
    let (scale, unit) = if factor >= 1000. {
        (0.001, "Gbps")
    } else if factor >= 1. {
        (1., "Mbps")
    } else {
        (1000., "Kbps")
    };
    let brief = |v: f64| {
        if v == 0. || v * scale >= 10. {
            format!("{:.0}", v * scale)
        } else {
            format!("{:.1}", v * scale)
        }
    };
    format!("↑ {}  ↓ {} {unit}", brief(tx), brief(rx))
}
fn percent(v: f64) -> String {
    if v.is_finite() {
        format!("{v:.0}%")
    } else {
        "—".into()
    }
}
fn peak(history: &VecDeque<Reading>, cols: &[usize], network: bool) -> f64 {
    let x = history
        .iter()
        .flat_map(|p| cols.iter().filter_map(|i| p.values.get(*i)))
        .copied()
        .fold(if network { 0.1 } else { 1. }, f64::max);
    let unit = 10f64.powf(x.log10().floor());
    [1., 2., 5., 10.]
        .into_iter()
        .map(|k| k * unit)
        .find(|&n| n >= x)
        .unwrap_or(x)
}
#[derive(Default)]
pub struct Raw {
    pub disks: BTreeMap<String, [u64; 7]>,
    pub networks: BTreeMap<String, [u64; 2]>,
    pub cpu: Vec<(String, u64, u64)>,
}
impl Raw {
    pub fn cpu(&mut self, stat: &str) {
        for line in stat
            .lines()
            .skip(1)
            .take_while(|line| line.starts_with("cpu"))
        {
            let mut words = line.split_whitespace();
            let Some(id) = words.next() else { continue };
            let all: Vec<_> = words
                .take(8)
                .filter_map(|x| x.parse::<u64>().ok())
                .collect();
            if all.len() >= 5 {
                self.cpu
                    .push((id.into(), all.iter().sum(), all[3] + all[4]));
            }
        }
    }
}
#[derive(Default)]
pub struct Monitor {
    histories: HashMap<String, VecDeque<Reading>>,
    old: Raw,
    cpu_details: Vec<(&'static str, String)>,
    gpu_names: HashMap<String, String>,
    sleep: HashMap<String, u64>,
}
fn gpu_model(vendor: &str, device: &str) -> String {
    let brand = match vendor {
        "0x1002" => "AMD",
        "0x8086" => "Intel",
        "0x10de" => "NVIDIA",
        _ => "GPU",
    };
    let data = fs::read_to_string("/usr/share/hwdata/pci.ids").unwrap_or_default();
    let mut matching = false;
    for l in data.lines() {
        if l.is_empty() || l.starts_with('#') || l.starts_with("\t\t") {
            continue;
        }
        if !l.starts_with('\t') {
            if matching {
                break;
            }
            matching = l.split_whitespace().next() == Some(vendor.trim_start_matches("0x"));
        } else if matching && l.split_whitespace().next() == Some(device.trim_start_matches("0x")) {
            let product = l.get(5..).unwrap_or("").trim();
            let name = product
                .rsplit_once('[')
                .and_then(|(_, x)| x.split_once(']'))
                .map(|v| v.0)
                .unwrap_or(product);
            return format!("{brand} {name}");
        }
    }
    format!("{brand} {device}")
}
fn cpu_info(count: usize) -> Vec<(&'static str, String)> {
    let root = Path::new("/sys/devices/system/cpu");
    let mut sockets = HashSet::new();
    let mut cores = HashSet::new();
    let mut cache = [0; 3];
    if let Ok(items) = fs::read_dir(root) {
        for ent in items.flatten() {
            let cpu = ent.path();
            if first(&cpu)
                .strip_prefix("cpu")
                .and_then(|id| id.parse::<u32>().ok())
                .is_none()
                || number(cpu.join("online")) == Some(0)
            {
                continue;
            }
            if let Some(pkg) = number(cpu.join("topology/physical_package_id")) {
                sockets.insert(pkg);
                if let Some(core) = number(cpu.join("topology/core_id")) {
                    cores.insert((pkg, core));
                }
            }
            if let Ok(items) = fs::read_dir(cpu.join("cache")) {
                for entry in items.flatten() {
                    let dir = entry.path();
                    if let Some(lev @ 1..=3) = number(dir.join("level")) {
                        let key = text(dir.join("shared_cpu_list"));
                        if key.split([',', '-']).next() != first(&cpu).strip_prefix("cpu") {
                            continue;
                        }
                        let size = text(dir.join("size"));
                        if let Some(kb) = size.strip_suffix('K').and_then(|n| n.parse::<u64>().ok())
                        {
                            cache[(lev - 1) as usize] += kb;
                        }
                    }
                }
            }
        }
    }
    let mut out = Vec::new();
    if let Some(freq) = number(root.join("cpu0/cpufreq/base_frequency")) {
        out.push(("基准速度", format!("{:.2} GHz", freq as f64 / 1e6)))
    }
    for (name, n) in [
        ("插槽", sockets.len()),
        ("内核", cores.len()),
        ("逻辑处理器", count),
    ] {
        if n > 0 {
            out.push((name, n.to_string()))
        }
    }
    for (key, n) in ["L1 缓存", "L2 缓存", "L3 缓存"].into_iter().zip(cache) {
        if n > 0 {
            out.push((
                key,
                if n >= 1024 {
                    format!("{:.1} MB", n as f64 / 1024.)
                } else {
                    format!("{n} KB")
                },
            ))
        }
    }
    out
}
impl Monitor {
    fn add(&mut self, at: Instant, id: &str, kind: Kind, name: &str, values: Vec<f64>) -> Device {
        let history = self.histories.entry(id.to_owned()).or_default();
        if history
            .back()
            .is_some_and(|x| x.values.len() != values.len())
        {
            history.clear()
        }
        history.push_back(Reading {
            at,
            values: values.into(),
        });
        // Use elapsed seconds rather than a fixed number of refreshes.
        while history.len() > 2
            && (at.duration_since(history[1].at).as_secs_f64() > 60. || history.len() > 256)
        {
            history.pop_front();
        }
        Device {
            id: id.into(),
            kind,
            name: name.into(),
            model: String::new(),
            subtitle: String::new(),
            summary: String::new(),
            history: history.clone(),
            graphs: vec![],
            facts: vec![],
            details: vec![],
            split: None,
        }
    }
    pub fn collect(
        &mut self,
        at: Instant,
        dt: f64,
        raw: Raw,
        r: &Report,
        mem: impl Fn(&str) -> f64,
    ) -> Vec<Device> {
        let mut out = vec![];
        let mut samples = vec![r.used];
        if raw.cpu.len() != self.old.cpu.len() || self.cpu_details.is_empty() {
            self.cpu_details = cpu_info(r.cores)
        }
        for (i, (id, total, idle)) in raw.cpu.iter().enumerate() {
            let v =
                self.old
                    .cpu
                    .get(i)
                    .filter(|(k, _, _)| k == id)
                    .map_or(f64::NAN, |(_, t, j)| {
                        let all = diff(*total, *t);
                        if all > 0. {
                            (100. * (1. - diff(*idle, *j) / all)).clamp(0., 100.)
                        } else {
                            f64::NAN
                        }
                    });
            samples.push(v);
        }
        let mut cpu = self.add(at, "cpu", Kind::Cpu, "CPU", samples);
        cpu.model = r.cpu.clone();
        let speed = if r.speed > 0. {
            format!("{:.2} GHz", r.speed)
        } else {
            "—".into()
        };
        cpu.summary = format!("{}  {speed}", percent(r.used));
        cpu.graphs.push(Axis::pct("利用率", 0));
        cpu.details = self.cpu_details.clone();
        let t = r.uptime;
        cpu.facts = vec![
            ("利用率", percent(r.used)),
            ("速度", speed),
            ("进程", r.tasks.len().to_string()),
            (
                "线程",
                r.tasks.iter().map(|v| v.threads).sum::<u64>().to_string(),
            ),
            (
                "正常运行时间",
                format!(
                    "{}:{:02}:{:02}:{:02}",
                    t / 86400,
                    t / 3600 % 24,
                    t / 60 % 60,
                    t % 60
                ),
            ),
        ];
        out.push(cpu);
        let used = (r.ram - r.available).max(0.);
        let mut ram = self.add(at, "memory", Kind::Memory, "内存", vec![used]);
        ram.model = format!("{:.1} GB", r.ram);
        ram.summary = format!("{used:.1}/{:.1} GB ({})", r.ram, percent(r.active));
        ram.graphs
            .push(Axis::new("内存使用量", r.ram, ram.model.clone(), &[0]));
        let gb = |name| format!("{:.1} GB", mem(name));
        ram.split = Some([
            used / r.ram.max(0.01),
            1. - mem("MemFree:") / r.ram.max(0.01),
        ]);
        ram.facts = vec![
            ("使用中", format!("{used:.1} GB")),
            ("可用", gb("MemAvailable:")),
            ("已提交", pair(mem("Committed_AS:"), mem("CommitLimit:"))),
            ("已缓存", gb("Cached:")),
            (
                "交换空间",
                pair(mem("SwapTotal:") - mem("SwapFree:"), mem("SwapTotal:")),
            ),
            ("共享", gb("Shmem:")),
        ];
        ram.details = vec![
            ("空闲", gb("MemFree:")),
            ("缓冲区", gb("Buffers:")),
            ("可回收内核缓存", gb("SReclaimable:")),
            (
                "页大小",
                format!("{} KB", unsafe { libc::sysconf(libc::_SC_PAGESIZE) } / 1024),
            ),
        ];
        out.push(ram);
        for (i, (id, now)) in raw.disks.iter().enumerate() {
            let dir = Path::new("/sys/block").join(id);
            let old = self.old.disks.get(id);
            let delta = |n: usize| old.map_or(f64::NAN, |prev| diff(now[n], prev[n]));
            let read = delta(0) * 512. / dt / 1e6;
            let write = delta(1) * 512. / dt / 1e6;
            let busy = (delta(2) / (dt * 10.)).clamp(0., 100.);
            let count = delta(3) + delta(4);
            let wait_ms = delta(5) + delta(6);
            let wait = if count > 0. && wait_ms.is_finite() {
                format!("{:.1} 毫秒", wait_ms / count)
            } else {
                "—".into()
            };
            let mut d = self.add(
                at,
                &format!("disk:{id}"),
                Kind::Disk,
                &format!("磁盘 {i} ({id})"),
                vec![busy, read, write],
            );
            d.model = text(dir.join("device/model"));
            if d.model.is_empty() {
                d.model = id.clone()
            }
            let kind = match number(dir.join("queue/rotational")) {
                Some(0) => "SSD",
                Some(1) => "HDD",
                _ => "磁盘",
            };
            let usb = dir
                .canonicalize()
                .ok()
                .is_some_and(|p| p.to_string_lossy().contains("/usb"));
            d.subtitle = if id.starts_with("nvme") {
                format!("{kind} (NVMe)")
            } else if usb && number(dir.join("removable")) == Some(1) {
                "可移动磁盘 (USB)".into()
            } else if usb {
                format!("{kind} (USB)")
            } else {
                kind.into()
            };
            d.summary = percent(busy);
            let max = peak(&d.history, &[1, 2], false);
            d.graphs = vec![
                Axis::pct("活动时间", 0),
                Axis::new("磁盘传输速率", max, rate(max, false), &[1, 2]),
            ];
            d.facts = vec![
                ("活动时间", d.summary.clone()),
                ("平均响应时间", wait),
                ("读取速度", rate(read, false)),
                ("写入速度", rate(write, false)),
            ];
            d.details = vec![
                (
                    "容量",
                    number(dir.join("size"))
                        .map(|s| format!("{:.1} GB", gib(s.saturating_mul(512))))
                        .unwrap_or_else(|| "—".into()),
                ),
                ("类型", d.subtitle.clone()),
                ("设备", format!("/dev/{id}")),
                (
                    "每秒读写次数",
                    if count.is_finite() {
                        format!("{:.0}", count / dt)
                    } else {
                        "—".into()
                    },
                ),
            ];
            out.push(d);
        }
        for (id, now) in &raw.networks {
            let dir = Path::new("/sys/class/net").join(id);
            let wifi = dir.join("wireless").exists() || dir.join("phy80211").exists();
            let delta = |i: usize| {
                self.old
                    .networks
                    .get(id)
                    .map_or(f64::NAN, |prev| diff(now[i], prev[i]) * 8. / dt / 1e6)
            };
            let (rx, tx) = (delta(0), delta(1));
            let mut n = self.add(
                at,
                &format!("net:{id}"),
                if wifi { Kind::Wifi } else { Kind::Wired },
                if wifi { "Wi-Fi" } else { "以太网" },
                vec![rx, tx],
            );
            n.model = id.clone();
            n.subtitle = id.clone();
            let status = match text(dir.join("operstate")).as_str() {
                "up" => "已连接",
                "down" | "lowerlayerdown" => "未连接",
                _ => "未知",
            };
            n.summary = if status == "未连接" {
                status.into()
            } else {
                network_summary(tx, rx)
            };
            let scale = peak(&n.history, &[0, 1], true);
            n.graphs = vec![Axis::new("吞吐量", scale, rate(scale, true), &[0, 1])];
            n.facts = vec![("发送", rate(tx, true)), ("接收", rate(rx, true))];
            n.details = vec![
                ("适配器名称", id.clone()),
                ("连接类型", n.name.clone()),
                ("状态", status.into()),
            ];
            if let Some(speed) =
                number(dir.join("speed")).filter(|s| *s > 0 && *s < u32::MAX as u64)
            {
                n.details.push(("链路速度", rate(speed as f64, true)))
            }
            out.push(n);
        }
        self.gpus(at, dt, &mut out);
        self.old = raw;
        self.histories
            .retain(|id, _| out.iter().any(|d| &d.id == id));
        out
    }
    fn gpus(&mut self, at: Instant, dt: f64, out: &mut Vec<Device>) {
        let Ok(entries) = fs::read_dir("/sys/class/drm") else {
            return;
        };
        let mut cards: Vec<_> = entries
            .flatten()
            .filter_map(|entry| {
                let n = first(&entry.path())
                    .strip_prefix("card")?
                    .parse::<usize>()
                    .ok()?;
                let dev = entry.path().join("device");
                Some((n, entry.path(), dev.canonicalize().ok()?))
            })
            .collect();
        cards.sort_by_key(|(n, _, _)| *n);
        let mut next = HashMap::new();
        for (i, (_, card, dev)) in cards.into_iter().enumerate() {
            let vendor = text(dev.join("vendor"));
            let code = text(dev.join("device"));
            let id = format!("gpu:{}:{vendor}:{code}", first(&dev));
            let name = self
                .gpu_names
                .entry(id.clone())
                .or_insert_with(|| gpu_model(&vendor, &code))
                .clone();
            let driver = dev
                .join("driver")
                .canonicalize()
                .map(|x| first(&x))
                .unwrap_or_default();
            let gt = card.join("gt/gt0");
            let sleeping = text(dev.join("power/runtime_status")) == "suspended";
            let read = |prefix: &Path, key: &str| {
                if sleeping {
                    None
                } else {
                    number(prefix.join(key))
                }
            };
            let busy = read(&dev, "gpu_busy_percent").map(|u| u.min(100) as f64);
            let mem = read(&dev, "mem_info_vram_total").map(gib);
            let ram = read(&dev, "mem_info_vram_used").map(gib);
            let gtt = read(&dev, "mem_info_gtt_total").map(gib);
            let shared = read(&dev, "mem_info_gtt_used").map(gib);
            let temp = fs::read_dir(dev.join("hwmon"))
                .ok()
                .and_then(|list| list.flatten().find_map(|e| read(&e.path(), "temp1_input")))
                .map(|mc| format!("{:.0} °C", mc as f64 / 1000.));
            let speed = read(&gt, "rps_act_freq_mhz");
            let max = read(&gt, "rps_max_freq_mhz");
            let rc6 = read(&gt, "rc6_residency_ms").and_then(|current| {
                next.insert(id.clone(), current);
                self.sleep
                    .get(&id)
                    .map(|&t| (diff(current, t) / (10. * dt)).clamp(0., 100.))
            });
            let mut fields = vec![];
            let mut axes = vec![];
            let mut series = vec![];
            if let Some(p) = busy {
                axes.push(Axis::pct("GPU 利用率", 0));
                fields.push(("利用率", percent(p)));
                series.push(p);
            } else if let Some(freq) = speed {
                let limit = max.unwrap_or(1000).max(freq);
                axes.push(Axis::new(
                    "图形核心频率",
                    limit as f64,
                    format!("{limit} MHz"),
                    &[0],
                ));
                fields.push(("核心频率", format!("{freq} MHz")));
                series.push(freq as f64);
                if let Some(sleep) = rc6 {
                    axes.push(Axis::pct("RC6 休眠时间占比", 1));
                    fields.push(("RC6 休眠", percent(sleep)));
                    series.push(sleep)
                }
                if let Some(v) = max {
                    fields.push(("最高频率", format!("{v} MHz")))
                }
                if let Some(v) = read(&gt, "rps_min_freq_mhz") {
                    fields.push(("最低频率", format!("{v} MHz")))
                }
            }
            for (key, caption, val, total) in [
                ("专用 GPU 内存", "专用 GPU 内存使用量", ram, mem),
                ("GTT 内存", "GTT 内存使用量", shared, gtt),
            ] {
                if let (Some(v), Some(cap)) = (val, total)
                    && cap > 0.
                {
                    axes.push(Axis::new(
                        caption,
                        cap,
                        format!("{cap:.1} GB"),
                        &[series.len()],
                    ));
                    fields.push((key, pair(v, cap)));
                    series.push(v);
                }
            }
            let mut status = fields.first().map(|x| x.1.clone()).unwrap_or_else(|| {
                if sleeping {
                    "休眠中"
                } else {
                    "暂无可用读数"
                }
                .into()
            });
            if let Some(temp) = temp {
                status.push_str(&format!("  ({temp})"));
                fields.push(("GPU 温度", temp))
            }
            let mut gpu = self.add(at, &id, Kind::Graphics, &format!("GPU {i}"), series);
            gpu.summary = status;
            gpu.model = name.clone();
            gpu.subtitle = name;
            gpu.details = vec![
                ("驱动程序", driver),
                ("总线位置", first(&dev)),
                ("设备", first(&card)),
            ];
            gpu.facts = fields;
            gpu.graphs = axes;
            out.push(gpu);
        }
        self.sleep = next;
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;
    fn report() -> Report {
        Report {
            cores: 2,
            ram: 8.,
            available: 3.,
            ..Default::default()
        }
    }
    #[test]
    fn reset_is_not_a_peak() {
        assert!(diff(1, 9).is_nan());
        assert_eq!(rate(f64::NAN, true), "—");
        assert_eq!(rate(0.001, true), "1.0 Kbps");
        assert_eq!(rate(17., false), "17.0 MB/s");
    }
    #[test]
    fn sixty_seconds_independent_of_rate() {
        let mut m = Monitor::default();
        let t = Instant::now();
        for n in 0..=150 {
            m.add(
                t + Duration::from_millis(n * 500),
                "cpu",
                Kind::Cpu,
                "",
                vec![n as f64],
            );
        }
        let data = &m.histories["cpu"];
        assert_eq!(data.len(), 122);
        assert_eq!(data[1].values[0], 30.);
        let dev = m.add(
            t + Duration::from_secs(76),
            "cpu",
            Kind::Cpu,
            "",
            vec![0., 22.],
        );
        assert_eq!(dev.history.len(), 1);
    }
    #[test]
    fn individual_device_rates_and_hotplug() {
        let mut m = Monitor::default();
        let make = |v: u64| {
            let mut raw = Raw::default();
            raw.networks
                .insert("demo".into(), [2000000 * v, 500000 * v]);
            raw.disks.insert(
                "disk".into(),
                [1000 * v, 500 * v, 800 * v, 30 * v, 10 * v, 60 * v, 40 * v],
            );
            raw.cpu(&format!(
                "cpu 100 0 0 0 0\ncpu0 {} 0 0 {} 0\ncpu1 0 0 0 {} 0\nintr 0",
                3 * v,
                v,
                v
            ));
            raw
        };
        let t = Instant::now();
        for i in 1..=2 {
            let data = m.collect(
                t + Duration::from_secs(i * 2),
                2.,
                make(i),
                &report(),
                |_| 0.,
            );
            if i == 2 {
                let val = |j: usize| data[j].history.back().unwrap().values.to_vec();
                assert_eq!(val(0), [0., 75., 0.]);
                assert_eq!(val(2), [40., 0.256, 0.128]);
                assert_eq!(val(3), [8., 2.]);
            } else {
                assert!(data[2].history[0].values[0].is_nan())
            }
        }
        m.collect(
            t + Duration::from_secs(6),
            2.,
            Raw::default(),
            &report(),
            |_| 0.,
        );
        assert!(!m.histories.contains_key("disk:disk") && !m.histories.contains_key("net:demo"));
    }
}
