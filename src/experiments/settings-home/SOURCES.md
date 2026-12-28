# 设置首页参考和图标

可选的设置首页适配基于 [GNOME 控制中心 51.2.1](https://download.gnome.org/sources/gnome-control-center/51/gnome-control-center-51.2.1.tar.xz)，构建时需单独准备对应版本的上游源码和许可。原版启动器、窗口模板及面板的内置资源都由原项目提供。新增代码使用 GPL-2.0-or-later。

- 界面参照[微软发布的 Windows 11 设置首页](https://blogs.windows.com/windows-insider/2023/10/05/announcing-windows-11-insider-preview-build-25967-canary-channel/)及其[原始截图](https://blogs.windows.com/wp-content/uploads/prod/sites/44/2023/06/settings-homepage.png)。
- 主页、网络、个性化、应用、账户、时间、辅助功能和隐私八枚 PNG 来自[微软支持的设置分类说明](https://support.microsoft.com/en-us/windows/experience/exploring-windows-settings)，其文件地址为该页的相对路径 `../media/<文件名>`。权利归 Microsoft 所有，不包括在上述代码许可内。系统与蓝牙图标为本地绘制的 SVG，其他设置项使用系统图标主题。程序运行时不联网加载图标。
- 分类按本机功能分配。保留所有原有面板和命令行参数。未接入 OneDrive、微软订阅、Windows 更新或游戏服务。容量条取自主目录分区，网络提示取自系统网络状态。常用项只随当前窗口内的访问顺序排列。切换设置分类时不写入独立的历史文件。

## 页面导航

[微软页面过渡指南](https://learn.microsoft.com/en-us/windows/apps/design/motion/page-transitions)介绍了不同层级的页面切换。参考 Microsoft UI XAML 提交 `340ddcddaa81c2b790c63a7ce3db6a4759217c81` 的[进入与返回曲线](https://github.com/microsoft/microsoft-ui-xaml/blob/340ddcddaa81c2b790c63a7ce3db6a4759217c81/dxaml/phone/lib/ThemeTransitions.cpp#L2830-L3025)、[持续时间](https://github.com/microsoft/microsoft-ui-xaml/blob/340ddcddaa81c2b790c63a7ce3db6a4759217c81/dxaml/phone/lib/ThemeTransitions.h#L326-L333)和[同级页面偏移与退出曲线](https://github.com/microsoft/microsoft-ui-xaml/blob/340ddcddaa81c2b790c63a7ce3db6a4759217c81/dxaml/phone/lib/ThemeTransitions.cpp#L3141-L3250)。[本地 Rust 实现](depth.rs)用这些参数求出帧时刻的状态，[GTK 接入](depth.inc)使用 GSK 绘制裁剪后的正文。构建和运行不依赖 Windows 组件。
