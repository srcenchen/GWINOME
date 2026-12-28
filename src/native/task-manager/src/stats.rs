// SPDX-License-Identifier: GPL-2.0-or-later
//! Linux counters. Keep the sampling path independent of the UI. Never read
//! command lines, environment variables, window titles or process memory.
use std::{
    collections::{HashMap, HashSet},
    fs,
    os::unix::fs::MetadataExt,
    path::Path,
    time::Instant,
};

pub type Key = (u32, u64);
#[derive(Clone, Default, Debug)]
pub struct Proc {
    pub key: Key,
    pub ppid: u32,
    pub uid: u32,
    pub name: String,
    pub exe: String,
    pub state: char,
    pub threads: u64,
    pub mem: u64,
    pub cpu: f64,
    pub io: Option<f64>,
    pub secs: f64,
    pub safe: bool,
    pub nice: i32,
    ticks: u64,
    bytes: Option<u64>,
}
#[derive(Clone, Default)]
pub struct Report {
    pub tasks: Vec<Proc>,
    pub devices: Vec<crate::hardware::Device>,
    pub cores: usize,
    pub cpu: String,
    pub ram: f64,
    pub available: f64,
    pub rx: f64,
    pub tx: f64,
    pub uptime: u64,
    pub used: f64,
    pub busy: f64,
    pub active: f64,
    pub speed: f64,
    pub uid: u32,
    pub users: HashMap<u32, String>,
    pub services: Vec<(String, String, String)>,
}
fn text(path: impl AsRef<Path>) -> String {
    fs::read_to_string(path).unwrap_or_default()
}
fn num(s: &str) -> u64 {
    s.parse().unwrap_or_default()
}
fn parse(pid: u32, line: &str, page: u64) -> Option<Proc> {
    let start = line.find('(')? + 1;
    let end = line.rfind(')')?;
    let name = line.get(start..end)?.replace(['\n', '\t', '\r'], " ");
    let col: Vec<_> = line
        .get(end + 1..)?
        .split_ascii_whitespace()
        .take(22)
        .collect();
    if col.len() != 22 {
        return None;
    }
    Some(Proc {
        key: (pid, col[19].parse().ok()?),
        name,
        state: col[0].chars().next()?,
        ppid: col[1].parse().ok()?,
        ticks: num(col[11]) + num(col[12]),
        nice: col[16].parse().ok()?,
        threads: num(col[17]),
        mem: num(col[21]).saturating_mul(page),
        ..Default::default()
    })
}
fn process(pid: u32, page: u64, uid: u32) -> Option<Proc> {
    let root = format!("/proc/{pid}");
    let mut p = parse(pid, &text(format!("{root}/stat")), page)?;
    p.uid = fs::metadata(&root).ok()?.uid();
    if p.uid == uid {
        p.exe = fs::read_link(format!("{root}/exe"))
            .ok()
            .and_then(|v| v.file_name().map(|s| s.to_string_lossy().into_owned()))
            .unwrap_or_default();
        let io = text(format!("{root}/io"));
        let pick = |tag: &str| {
            io.lines()
                .find_map(|s| s.strip_prefix(tag))
                .and_then(|v| v.trim().parse::<u64>().ok())
        };
        p.bytes = pick("read_bytes:")
            .zip(pick("write_bytes:"))
            .map(|(a, b)| a + b);
    }
    Some(p)
}
#[derive(Default)]
struct Counts {
    raw: crate::hardware::Raw,
    time: Option<Instant>,
    total: u64,
    idle: u64,
    rx: u64,
    tx: u64,
    rd: u64,
    wr: u64,
    busy: HashMap<String, u64>,
    tasks: HashMap<Key, (u64, Option<u64>)>,
}
fn rates(old: &Counts, c: &Counts, dt: f64) -> [f64; 6] {
    let dt = dt.max(0.001);
    if old.time.is_none() {
        return [0.; 6];
    }
    let total = c.total.saturating_sub(old.total);
    let cpu = if total > 0 {
        100. * total.saturating_sub(c.idle.saturating_sub(old.idle)) as f64 / total as f64
    } else {
        0.
    };
    let ms = c
        .busy
        .iter()
        .filter_map(|(id, now)| old.busy.get(id).map(|prev| now.saturating_sub(*prev)))
        .max()
        .unwrap_or(0);
    let mb = |v: u64| v as f64 / dt / 1e6;
    [
        cpu,
        (ms as f64 / (10. * dt)).min(100.),
        mb(c.rx.saturating_sub(old.rx)) * 8.,
        mb(c.tx.saturating_sub(old.tx)) * 8.,
        mb(c.rd.saturating_sub(old.rd)) * 512.,
        mb(c.wr.saturating_sub(old.wr)) * 512.,
    ]
}
fn device(id: &str) -> bool {
    !id.starts_with("loop")
        && !id.starts_with("ram")
        && !id.starts_with("zram")
        && Path::new("/sys/block").join(id).join("device").exists()
}
fn counters() -> Counts {
    let mut c = Counts {
        time: Some(Instant::now()),
        ..Default::default()
    };
    let load = text("/proc/stat");
    c.raw.cpu(&load);
    let values: Vec<_> = load
        .lines()
        .next()
        .unwrap_or("")
        .split_whitespace()
        .skip(1)
        .take(8)
        .map(num)
        .collect();
    if values.len() >= 5 {
        c.total = values.iter().sum();
        c.idle = values[3] + values[4]
    }
    for line in text("/proc/net/dev").lines() {
        let Some((nic, stats)) = line.split_once(':') else {
            continue;
        };
        let n = nic.trim();
        if n == "lo" || !Path::new("/sys/class/net").join(n).join("device").exists() {
            continue;
        }
        let mut it = stats.split_whitespace();
        let rx = num(it.next().unwrap_or(""));
        let tx = num(it.nth(7).unwrap_or(""));
        c.raw.networks.insert(n.into(), [rx, tx]);
        c.rx += rx;
        c.tx += tx;
    }
    for line in text("/proc/diskstats").lines() {
        let x: Vec<_> = line.split_whitespace().collect();
        if x.len() >= 13 && device(x[2]) {
            c.rd += num(x[5]);
            c.wr += num(x[9]);
            c.busy.insert(x[2].to_owned(), num(x[12]));
            c.raw
                .disks
                .insert(x[2].into(), [5, 9, 12, 3, 7, 6, 10].map(|i| num(x[i])));
        }
    }
    c
}
fn protected(p: &Proc, uid: u32) -> bool {
    p.uid != uid
        || uid == 0
        || p.key.0 <= 1
        || p.key.0 == std::process::id()
        || p.exe.is_empty()
        || matches!(p.state, 'Z' | 'X')
        || matches!(
            p.exe.as_str(),
            "gnome-shell"
                | "gnome-session"
                | "gnome-session-binary"
                | "systemd"
                | "fcitx5"
                | "dbus-daemon"
                | "dbus-broker"
                | "pipewire"
                | "pipewire-pulse"
                | "wireplumber"
                | "winbar"
                | "winbar-manager"
                | "gnome-keyring-daemon"
                | "gdm-wayland-session"
                | "Xwayland"
                | "gnome-shell-calendar-server"
        )
        || p.exe.starts_with("gsd-")
        || p.exe.starts_with("xdg-desktop-portal")
}
pub fn terminate(key: Key) -> Result<(), String> {
    // Pin the selected task before validating the start time. No fallback to
    // signalling a raw PID that the kernel may already have reassigned.
    use std::os::fd::{AsRawFd, FromRawFd, OwnedFd};
    let fd = unsafe { libc::syscall(libc::SYS_pidfd_open, key.0, 0u32) };
    if fd < 0 {
        return Err("无法访问该进程，进程可能已退出。".into());
    }
    let handle = unsafe { OwnedFd::from_raw_fd(fd as i32) };
    let uid = unsafe { libc::geteuid() };
    let p = process(key.0, 1, uid).ok_or("进程已退出。")?;
    if p.key != key || protected(&p, uid) {
        return Err("任务已改变或受保护，未发送结束请求。".into());
    }
    if unsafe {
        libc::syscall(
            libc::SYS_pidfd_send_signal,
            handle.as_raw_fd(),
            libc::SIGTERM,
            std::ptr::null::<libc::siginfo_t>(),
            0u32,
        )
    } != 0
    {
        return Err(std::io::Error::last_os_error().to_string());
    }
    Ok(())
}
fn services() -> Vec<(String, String, String)> {
    use gtk4::gio;
    let mut rows = Vec::new();
    let Ok(conn) = gio::bus_get_sync(gio::BusType::System, gio::Cancellable::NONE) else {
        return rows;
    };
    let Ok(reply) = conn.call_sync(
        Some("org.freedesktop.systemd1"),
        "/org/freedesktop/systemd1",
        "org.freedesktop.systemd1.Manager",
        "ListUnits",
        None,
        None,
        gio::DBusCallFlags::NONE,
        1500,
        gio::Cancellable::NONE,
    ) else {
        return rows;
    };
    for record in reply.child_value(0).iter() {
        let get = |i| record.child_value(i).get::<String>().unwrap_or_default();
        if let Some(name) = get(0).strip_suffix(".service")
            && get(2) == "loaded"
        {
            rows.push((name.to_owned(), get(1), get(4)))
        }
    }
    rows.sort();
    rows
}
#[derive(Default)]
pub struct Monitor {
    old: Counts,
    hardware: crate::hardware::Monitor,
    list: Vec<(String, String, String)>,
    checked: Option<Instant>,
}
impl Monitor {
    pub fn sample(&mut self, read_services: bool) -> Report {
        let mut c = counters();
        let dt = self
            .old
            .time
            .map(|t| t.elapsed().as_secs_f64())
            .unwrap_or(1.)
            .max(0.001);
        let [used, busy, rx, tx, _, _] = rates(&self.old, &c, dt);
        let uid = unsafe { libc::geteuid() };
        let page = unsafe { libc::sysconf(libc::_SC_PAGESIZE) }.max(1) as u64;
        let freq = unsafe { libc::sysconf(libc::_SC_CLK_TCK) }.max(1) as f64;
        let cores = unsafe { libc::sysconf(libc::_SC_NPROCESSORS_ONLN) }.max(1) as usize;
        let uptime = text("/proc/uptime").split('.').next().map(num).unwrap_or(0);
        let model = text("/proc/cpuinfo");
        let cpu = model
            .lines()
            .find(|s| s.starts_with("model name"))
            .and_then(|s| s.split_once(':'))
            .map(|(_, v)| v.trim().to_owned())
            .unwrap_or_else(|| std::env::consts::ARCH.to_owned());
        let mhz: f64 = model
            .lines()
            .filter(|s| s.starts_with("cpu MHz"))
            .filter_map(|s| s.split_once(':')?.1.trim().parse::<f64>().ok())
            .sum();
        let memory = text("/proc/meminfo");
        let mem = |tag: &str| {
            memory
                .lines()
                .find_map(|l| l.strip_prefix(tag))
                .and_then(|v| v.split_whitespace().next())
                .map(num)
                .unwrap_or(0) as f64
                / 1048576.
        };
        let ram = mem("MemTotal:");
        let available = mem("MemAvailable:");
        let active = 100. * (ram - available) / ram.max(0.01);
        let mut tasks = Vec::new();
        let mut owners = HashMap::new();
        if let Ok(entries) = fs::read_dir("/proc") {
            for ent in entries.flatten() {
                let Ok(pid) = ent.file_name().to_string_lossy().parse::<u32>() else {
                    continue;
                };
                let Some(mut p) = process(pid, page, uid) else {
                    continue;
                };
                p.secs = p.ticks as f64 / freq;
                if let Some((ticks, io)) = self.old.tasks.get(&p.key) {
                    p.cpu =
                        (100. * p.ticks.saturating_sub(*ticks) as f64 / freq / cores as f64 / dt)
                            .min(100.);
                    p.io = p
                        .bytes
                        .zip(*io)
                        .map(|(x, y)| x.saturating_sub(y) as f64 / dt / 1e6);
                }
                c.tasks.insert(p.key, (p.ticks, p.bytes));
                owners.insert(pid, p.ppid);
                tasks.push(p);
            }
        }
        let mut ancestors = HashSet::new();
        let mut me = std::process::id();
        while ancestors.insert(me) {
            if let Some(parent) = owners.get(&me) {
                me = *parent
            } else {
                break;
            }
        }
        for p in &mut tasks {
            p.safe = !protected(p, uid) && !ancestors.contains(&p.key.0);
        }
        tasks.sort_unstable_by_key(|p| p.key.0);
        let users = text("/etc/passwd")
            .lines()
            .filter_map(|s| {
                let mut fields = s.split(':');
                let name = fields.next()?.to_owned();
                Some((fields.nth(1)?.parse::<u32>().ok()?, name))
            })
            .collect();
        if read_services && self.checked.is_none_or(|t| t.elapsed().as_secs() > 3) {
            self.list = services();
            self.checked = Some(Instant::now());
        }
        let mut report = Report {
            tasks,
            devices: vec![],
            cores,
            cpu,
            ram,
            available,
            rx,
            tx,
            uptime,
            used,
            busy,
            active,
            speed: mhz / cores as f64 / 1000.,
            uid,
            users,
            services: self.list.clone(),
        };
        report.devices = self.hardware.collect(
            c.time.unwrap(),
            dt,
            std::mem::take(&mut c.raw),
            &report,
            mem,
        );
        self.old = c;
        report
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn tricky_comm() {
        let p = parse(
            21,
            "21 (a ) b) S 7 3 4 0 0 0 7 8 9 10 100 140 13 14 15 8 4 18 21213 32 77",
            4096,
        )
        .unwrap();
        assert_eq!(p.key, (21, 21213));
        assert_eq!((p.ticks, p.mem, p.threads), (240, 77 * 4096, 4));
        assert_eq!(p.name, "a ) b");
        assert!(parse(1, "", 1).is_none());
    }
    #[test]
    fn deltas() {
        let old = Counts {
            time: Some(Instant::now()),
            total: 1512,
            idle: 742,
            rx: 5,
            tx: 700,
            rd: 2,
            wr: 0,
            busy: [("a".to_owned(), 5)].into(),
            ..Default::default()
        };
        let new = Counts {
            total: 1712,
            idle: 892,
            rx: 1000005,
            tx: 1,
            rd: 2,
            wr: 0,
            busy: [("a".to_owned(), 205)].into(),
            ..Default::default()
        };
        assert_eq!(rates(&old, &new, 2.), [25., 10., 4., 0., 0., 0.]);
        assert_eq!(rates(&Counts::default(), &new, 1.), [0.; 6]);
    }
    #[test]
    fn own_child_only() {
        let mut child = std::process::Command::new("/usr/bin/sleep")
            .arg("3")
            .spawn()
            .unwrap();
        let p = process(child.id(), 1, unsafe { libc::geteuid() }).unwrap();
        assert!(terminate((child.id(), p.key.1 + 123)).is_err());
        assert!(child.try_wait().unwrap().is_none());
        if unsafe { libc::geteuid() } != 0 {
            terminate(p.key).unwrap();
            assert!(!child.wait().unwrap().success());
        } else {
            child.wait().unwrap();
        }
        assert!(terminate(p.key).is_err());
        let me = process(std::process::id(), 1, unsafe { libc::geteuid() }).unwrap();
        assert!(terminate(me.key).is_err());
    }
}
