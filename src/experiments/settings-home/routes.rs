// SPDX-License-Identifier: GPL-2.0-or-later
//! Navigation, MRU and adaptive layout for the local Settings home.
//! 0..=10 are categories. 11..=13 are Personalization pages. Each actual installed GNOME panel has an ID >= 100.
#[repr(C)]
#[derive(Default)]
pub struct Routes {
    pub page: i32,
    count: i32,
    before: [i32; 32],
    recent: [i32; 3],
}
#[unsafe(no_mangle)]
pub extern "C" fn hub_push(state: &mut Routes, next: i32) -> bool {
    if next == state.page || !(0..=13).contains(&next) && !(100..=199).contains(&next) {
        return false;
    }
    if state.count >= 32 {
        state.before.rotate_left(1);
        state.count = 31;
    }
    if let Some(slot) = state.before.get_mut(state.count as usize) {
        *slot = state.page;
        state.count += 1;
    }
    state.page = next;
    if next >= 100 {
        let until = state.recent.iter().position(|&p| p == next).unwrap_or(2);
        if until > 1 {state.recent[2]=state.recent[1];}
        if until > 0 {state.recent[1]=state.recent[0];}
        state.recent[0]=next;
    }
    true
}
#[unsafe(no_mangle)]
pub extern "C" fn hub_back(state: &mut Routes) -> i32 {
    if state.count > 0 {
        state.count -= 1;
        state.page = state.before.get(state.count as usize).copied().unwrap_or_default();
    }
    state.page
}
#[unsafe(no_mangle)]
pub extern "C" fn hub_two_columns(width: i32, font: f64) -> bool {
    let scale = font.clamp(1.,2.);
    (width as f64) >= 594. * scale
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn clicks_and_back() {
        let mut h=Routes::default();
        for route in [1,103,105,105,6,110,103] {hub_push(&mut h,route);}
        assert_eq!(h.recent,[103,110,105]);
        for route in [110,6,105,103,1,0,0] {assert_eq!(hub_back(&mut h),route);}
        assert!(!hub_push(&mut h,99));
        assert!(!hub_push(&mut h,-1));
    }
    #[test]
    fn personal_history() {
        let mut h = Routes::default();
        for page in [4,11,12,13] {assert!(hub_push(&mut h, page));}
        assert!(!hub_push(&mut h,13));
        assert_eq!(h.recent,[0;3]);
        for page in [12,11,4,0] {assert_eq!(hub_back(&mut h),page);}
        assert!(!hub_push(&mut h,14));
    }
    #[test]
    fn bounded() {
        let mut h=Routes::default();
        for i in 100..200 {assert!(hub_push(&mut h,i));}
        for i in (167..199).rev() {assert_eq!(hub_back(&mut h),i);}
        assert_eq!(h.count,0);
    }
    #[test]
    fn narrow() {
        assert!(!hub_two_columns(510,1.));
        assert!(hub_two_columns(670,1.));
        assert!(!hub_two_columns(670,1.4));
    }
}

// These strings are aliases, never shell commands. Matching happens in memory.
fn terms(id: &[u8]) -> &'static str {
    match id {
        b"winbar-taskbar" => "taskbar renwulan rwl tray tuopan alignment 任务栏 系统托盘 自动隐藏 对齐方式",
        b"winbar-start" => "start kaishi kaishicaidan layout 推荐 开始菜单 固定项",
        b"winbar-folders" => "folders startfolders wenjianjia kaishicaidanwenjianjia 快捷方式 文件夹",
        b"display" => "display monitor resolution scale xianshi xianshiqi fenbianlv suofang 屏幕 分辨率 缩放 xsq",
        b"sound" => "sound audio volume speaker microphone shengyin yinliang maikefeng 扬声器 麦克风 音量 sy",
        b"power" => "power battery dianliang dianyuan dianchi 电池 节能",
        b"background" => "background wallpaper theme personalization bizhi beijing waiguan gexinghua 主题 壁纸 个性化",
        b"mouse" => "mouse touchpad pointer cursor shubiao chumoban guangbiao 触控板 指针 光标 sb 自然滚动 滚动方向 指针速度 鼠标加速 滚轮 精确度 gundong sudu jiasu scroll wheel sensitivity precision",
        b"keyboard" => "keyboard typing shortcuts jianpan kuaijiejian shurufa 快捷键 输入法 jp",
        b"bluetooth" => "bluetooth lanya bt 蓝牙",
        b"wifi" => "wifi wlan wireless wuxian 无线网络",
        b"network" => "network internet ethernet wangluo 以太网 代理",
        b"system" => "system xitong",
        b"about" => "about pc specs gpu cpu ram guanyu benji xitongxinxi neicun xianka chuliqi shebeiguige shebeixinxi 设备信息 本机 系统信息 设备规格 处理器 内存 显卡",
        b"notifications" => "notifications alerts tongzhi 消息",
        b"region" => "region language yuyan diqu 语言 地区",
        b"users" => "users accounts yonghu zhanghu local 本地账户 用户",
        b"online-accounts" => "online zaixian 在线账户",
        b"datetime" => "time date timezone shijian riqi shiqu 时区 日期",
        b"universal-access" => "accessibility wuzhangai fuzhugongneng 辅助功能",
        b"applications" => "applications apps programs yingyong chengxu 默认应用",
        b"privacy" => "privacy security yinsi anquan 安全性 隐私",
        b"search" => "search sousuo",
        b"color" => "color yanse 色彩管理",
        b"printers" => "printers dayinji 打印",
        b"multitasking" => "multitasking duorenwu 工作区 虚拟桌面",
        b"sharing" => "sharing gongxiang",
        b"wellbeing" => "wellbeing jiankang 屏幕时间",
        b"wacom" => "wacom tablet shuweiban",
        b"wwan" => "wwan cellular broadband 移动网络",
        _ => "",
    }
}
fn rank(id: &[u8], search: &[u8]) -> i32 {
    if search.is_empty() {return 0;}
    let mut best=0;
    for (i,word) in terms(id).split_ascii_whitespace().enumerate() {
        if word.as_bytes().starts_with(search) {
            let weight=if word.len()==search.len(){4}else{1};
            best=best.max(weight+if i==0 {2}else{0});
        }
    }
    best
}
/// Both pointers come from GtkListBox row data. Neither outlives the call.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn hub_rank(id: *const i8, search: *const i8) -> i32 {
    if id.is_null()||search.is_null() {return 0;}
    unsafe {rank(std::ffi::CStr::from_ptr(id).to_bytes(),std::ffi::CStr::from_ptr(search).to_bytes())}
}
#[test]
fn priority() {
    for q in ["系统信息","设备规格","neicun","xianka","xitongxinxi","cpu","gpu","ram"] {
        assert!(rank(b"about",q.as_bytes())>0);
    }
    assert!(rank(b"mouse",b"mo")>rank(b"display",b"mo"));
    assert!(rank(b"mouse",b"shubiao")>0);
    assert!(rank(b"mouse",b"gundong")>0);
    assert!(rank(b"mouse","自然滚动".as_bytes())>0);
    assert!(rank(b"keyboard","输入法".as_bytes())>0);
    assert_eq!(rank(b"keyboard",b"mouse"),0);
    assert_eq!(rank(b"mouse",b""),0);
}
