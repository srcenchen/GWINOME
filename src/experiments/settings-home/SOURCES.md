# 设置首页参考和图标

可选的设置首页适配基于 [GNOME 控制中心 51.2.1](https://download.gnome.org/sources/gnome-control-center/51/gnome-control-center-51.2.1.tar.xz)，构建时需单独准备对应版本的上游源码和许可。原版启动器、窗口模板及面板的内置资源都由原项目提供。新增代码使用 GPL-2.0-or-later。

- 界面参照[微软发布的 Windows 11 设置首页](https://blogs.windows.com/windows-insider/2023/10/05/announcing-windows-11-insider-preview-build-25967-canary-channel/)及其[原始截图](https://blogs.windows.com/wp-content/uploads/prod/sites/44/2023/06/settings-homepage.png)。
- 主页、网络、个性化、应用、账户、时间、辅助功能和隐私八枚 PNG 来自[微软支持的设置分类说明](https://support.microsoft.com/en-us/windows/experience/exploring-windows-settings)，其文件地址为该页的相对路径 `../media/<文件名>`。权利归 Microsoft 所有，不包括在上述代码许可内。系统与蓝牙图标为本地绘制的 SVG，其他设置项使用系统图标主题。程序运行时不联网加载图标。
- 分类按本机功能分配。保留所有原有面板和命令行参数。未接入 OneDrive、微软订阅、Windows 更新或游戏服务。容量条取自主目录分区，网络提示取自系统网络状态。常用项只随当前窗口内的访问顺序排列。切换设置分类时不写入独立的历史文件。

## 页面导航

[微软页面过渡指南](https://learn.microsoft.com/en-us/windows/apps/design/motion/page-transitions)介绍了不同层级的页面切换。参考 Microsoft UI XAML 提交 `340ddcddaa81c2b790c63a7ce3db6a4759217c81` 的[进入与返回曲线](https://github.com/microsoft/microsoft-ui-xaml/blob/340ddcddaa81c2b790c63a7ce3db6a4759217c81/dxaml/phone/lib/ThemeTransitions.cpp#L2830-L3025)、[持续时间](https://github.com/microsoft/microsoft-ui-xaml/blob/340ddcddaa81c2b790c63a7ce3db6a4759217c81/dxaml/phone/lib/ThemeTransitions.h#L326-L333)和[同级页面偏移与退出曲线](https://github.com/microsoft/microsoft-ui-xaml/blob/340ddcddaa81c2b790c63a7ce3db6a4759217c81/dxaml/phone/lib/ThemeTransitions.cpp#L3141-L3250)。[本地 Rust 实现](depth.rs)用这些参数求出帧时刻的状态，[GTK 接入](depth.inc)使用 GSK 绘制裁剪后的正文。构建和运行不依赖 Windows 组件。

## 构建与部署

默认选择 51.2.1。另有 [GNOME 控制中心 50.3](https://download.gnome.org/sources/gnome-control-center/50/gnome-control-center-50.3.tar.xz) 的兼容补丁，使用嵌套导航容器，保留该版原生的系统信息对话框。Shell 主版本和控制中心版本要分开核对。两个版本的归档摘要见 [settings-motion/patch.py](../settings-motion/patch.py)，补丁要求各替换位置唯一。

1. 在仓库根目录的 `work/rail/` 准备对应的原始 tar.xz 和同名解压目录。核验上游归档与摘要，使用干净的源码树。准备发行版的控制中心构建依赖、Rust 工具链和 personal 的 Cargo 缓存。
2. 运行 `bash src/experiments/settings-home/build.sh`。Ubuntu 26.04 的 50.3 示例为 `GWINOME_CONTROL_CENTER_VERSION=50.3 bash src/experiments/settings-home/build.sh -Dprivileged_group=sudo`。构建目录按版本分开，首次 Meson 配置可传发行版选项。两个实验共用同一次构建。
3. 检查输出 `work/setting-home/gnome-control-center` 的动态库、实际打开的窗口以及 org.gnome.Settings 的 personal-page 动作。在独立 HOME、D-Bus、Wayland 会话和 keyfile 配置后端下验证。测试 mouse、keyboard 和 background 参数、搜索、分类和返回。缺库时安装相同发行版的运行库或使用应用私有库目录，不把构建工具链写入登录环境。
4. 用户版可部署在 `~/.local/lib/gwinome-settings/`。用 `~/.local/bin/gnome-control-center` 包装入口，核对系统版本，相应版本变更时回退到 `/usr/bin/gnome-control-center`。备份本地覆盖项，复制发行版 org.gnome.Settings.desktop 和 org.gnome.Settings.service 到用户数据目录的 applications 和 dbus-1/services。desktop 的 Exec 指向包装入口，设置 DBusActivatable=false，service 的 Exec 保留 --gapplication-service。核实 Shell 的 PATH 和两个入口，避免 D-Bus 激活已运行的系统版。不要覆盖系统程序。
5. 恢复时退出用户版设置，撤销本次创建的入口、私有库和服务文件，再恢复原备份。修改后核对重新登录时的启动路径。若目标分支的面板加载器、导航、模板或资源路径不同，先按上述行为逐项移植，再加入精确版本和摘要。
