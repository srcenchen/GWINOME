# AI 排错指南

适用于维护 GWINOME 的 AI 助手和贡献者。项目基于 WinUI 3 设计语言，在 Linux 上通过 GNOME Shell 51、GJS、Rust 和 GTK 实现。与 Microsoft Windows 无关。所有相对路径从仓库根目录起算。

## 首轮排查

先记录用户遇到的**第一个异常**，并区分它发生在构建、部署、Shell 加载、辅助进程、输入法还是具体交互。记录最近一次可用版本、安装选项、显示器数量、缩放比例和能稳定复现的最短步骤。操作现有桌面前，先确认终端属于出问题的用户和会话。

以下命令只读取信息。仅在本地查看原始输出，分享前替换用户名、主目录、私有扩展标识和应用名称。源码包可能没有 Git 信息。

```bash
grep -E '^(ID|ID_LIKE|VARIANT_ID|VERSION_ID)=' /etc/os-release
gnome-shell --version
printf '会话 %s\n' "$XDG_SESSION_TYPE"
rustc --version
cargo --version
pkg-config --modversion gtk4
./install.sh --check --with-gtk --with-desktop --with-fcitx
gnome-extensions list --enabled
gnome-extensions info taskbar-start@local
gsettings get org.gnome.shell disable-user-extensions
```

上例按 Shell 51 的 [AI 全选安装](INSTALL.md#ai-全选安装流程)检查。Shell 50 在检查、补依赖和安装时都加 `--compat-50`。SSH 终端须先按安装流程确认目标会话。手动安装部分组件时，按原安装范围调整参数。独立实验需逐项核对部署记录和对应的上游版本，脚本的 `--check` 不覆盖这些项目。`ACTIVE` 仅表示 Shell 已启用扩展，仍要确认辅助进程和实际交互。

## 发行版与系统包

- 核对 `./install.sh --print-deps --with-gtk --with-desktop --with-fcitx` 输出的包管理器和完整包名。再用相同选项执行 `--check` 确认实际缺项。识别顺序、类型库与包名映射在 [dependencies.py](../scripts/dependencies.py)。对照[安装教程](INSTALL.md)区分实测环境和理论兼容环境。
- Shell 版本不符时停止。缺包时检查当前发行版软件源和开发包拆分方式。先查 `pkg-config --modversion gtk4`、`command -v rustc` 和报错中提到的类型库。包管理器退出或复查失败后不会继续编译。
- 普通安装和 `--deps-only` 可能调用 `sudo`，不用于只读诊断。`--skip-deps` 禁止包管理器操作，Cargo 仍可联网。`--offline` 还要求 Cargo 缓存完备。升级会沿用旧清单内的组件。
- 系统包安装和用户目录部署是分开的。用户文件回退与卸载均不会移除系统包。保留 `win11Theme/install.json` 旧路径以便识别既有安装。

## 区分安装问题与运行问题

```bash
ext="${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions/taskbar-start@local"
state="${XDG_STATE_HOME:-$HOME/.local/state}/win11Theme"
test -f "$state/install.json" && echo '找到安装清单'
for bin in winbar winbar-run winbar-settings winbar-manager winbar-project
do
    test -x "$ext/$bin" || echo "缺失或不可执行 $bin"
done
test -s "$ext/express.gresource" || echo '缺少表情资源'
test -f "$ext/schemas/gschemas.compiled" || echo '缺少编译后的 schema'
gsettings --schemadir "$ext/schemas" get org.gnome.shell.extensions.winbar backdrop-source
pgrep -u "$(id -u)" -x winbar
journalctl -b _COMM=gnome-shell --since '10 minutes ago' --no-pager |
    grep -Ei 'taskbar-start@local|winbar|JS ERROR|stack overflow|Gjs-CRITICAL' | tail -50
```

日志可能受系统权限或会话日志后端限制。没有输出时先复现一次，再查看 GNOME Looking Glass 的扩展错误。不要收集全量日志、环境变量、dconf 转储、浏览器资料、剪贴板或实际截图。排查搜索和输入法问题时使用虚构文件名与空白文档。

| 症状 | 优先检查与下一步 |
| --- | --- |
| 版本看起来很旧 | 对照目标提交、构建目录和安装副本，按[安装流程](INSTALL.md#ai-全选安装流程)用 cmp 抽查文件。核对旧工作区修改和实际加载路径。磁盘已更新但 Shell 进程仍早于部署时间时，保留工作并在下次登录复验。 |
| 主题验证通过但界面不同 | 阅读输出中的参考值差异。先查字体、壁纸、缩放与旧偏好，再检查设置和 Qt 等独立组件的实际进程及入口。按[验收表](APPEARANCE.md#逐项验收)逐项记录。 |
| `--check` 失败 | 对照 [依赖表](INSTALL.md)。找不到类型库时看 GJS 报错中的命名空间。缺少 `.pc` 时核对 GTK、Fcitx 的开发包。默认要求 Shell 51。Shell 50 的实验流程需 --compat-50，其他版本保持拦截。 |
| Cargo 构建失败 | 区分下载、编译和链接错误。缓存不完整时不用 `--offline`，保留 `--locked`。内存不足可试 `CARGO_BUILD_JOBS=2`。查看日志里第一处错误。 |
| 安装提示已有文件、软链接或修改 | 查看列出的具体目标和安装清单。确认 XDG 目录、原始安装方式及用户编辑。先保留用户版本，冲突未解决前不要强制覆盖、手改摘要或删除清单。 |
| 扩展找不到 | 对比 `gnome-extensions info` 中的路径、UUID 和安装目录，检查用户扩展总开关。首次安装和更新后保存工作并重新登录，Wayland 下锁屏不能刷新模块。 |
| 显示 ACTIVE 却没有任务栏 | 检查 `winbar` 是否存活、是否自行退出。确认没有同时接管面板的扩展。查看 [extension.js](../src/extensions/taskbar/extension.js) 和 [bridge.js](../src/extensions/taskbar/bridge.js) 的子进程启动、读写和重试。图标缺失时检查 [icons.rs](../src/native/winbar/src/icons.rs) 的回退行为。 |
| 设置打不开或启动器无响应 | 检查 `winbar-settings` 同级的 `schemas/`。核对启动器的 `Exec` 是否指向当前绝对路径。任务栏设置先探测设置首页接口，未集成时启动独立 GTK 窗口。 |
| 热键冲突、Alt + Tab 行为改变 | 检查系统快捷键和[扩展 schema](../src/extensions/taskbar/schemas/)。区分默认快捷键与用户定制。逐一停用冲突项做对照，并记住原状态。 |
| 快捷面板闪烁或跨屏偏移 | 分别记录主副屏比例和触发位置。检查 [motion.js](../src/extensions/taskbar/ui/motion.js)、[material.js](../src/extensions/taskbar/ui/material.js) 与 [窗口圆角](window-corners.md)。经用户同意，可记录原材质后切到 `solid` 比较，最后恢复原值。 |
| Chrome 工具栏下偶发一条黑线 | 在空白测试页检查工具栏与网页之间是否有一整行透明像素。透明行在浅色背景上可能看不出来。记录显示与文字缩放比例，对照 [Chromium 557320979](https://issues.chromium.org/issues/557320979)。[兼容处理](../src/extensions/taskbar/windows/browserSeam.js)只在原生 Wayland 的 Chrome、Chromium 普通窗口中按缩放比例启用，跳过全屏。实心黑线或其他应用中的线条应单独排查。 |
| 截图工具无响应或无法录屏 | 先按 Esc 退出已有选区。核对 [snip.js](../src/extensions/taskbar/capture/snip.js) 与 [snip.rs](../src/native/winbar/src/snip.rs) 版本，检查原生 GNOME 录屏服务、PipeWire 和系统保存策略。 |
| 桌面图标不显示 | 核对 `ding@gwinome.local` 的状态，检查 `app/ding.js` 和 `app/winbar-desktop` 的执行权限，并核实桌面目录存在。 |
| 开始和截图按钮不响应 | 在隔离会话运行 `bash tests/snip.sh`。分别实按 Ctrl+Alt+A 和 Super+Shift+S，检查 winbar-snip 的自定义值是否覆盖默认值。核对 St.ButtonMask 数值、弹窗抓取及 org.gtk.Actions 的 capture。50 使用 ONE/TWO/THREE，51 使用 PRIMARY/MIDDLE/SECONDARY。 |
| 控制中心子页报错或毛玻璃缺失 | 50 的 PopupMenuBase 没有 51 的 open 方法。检查 quickPages.js、减少动效和资源缩放信号的版本分支。检查高对比度、backdrop-source、winbar-acrylic 类、背景层裁剪及 Shell 警告。用隔离会话中的黑白交界检查渐变，任务栏单独检查壁纸。 |
| 移开鼠标后仍有高亮或矩形残影 | 核对 material.js 使用 ACTOR 模糊独立背景层。50 应按堆叠顺序克隆窗口组的子节点。直接读正在局部重绘的画面可能把前景反馈到模糊层。用 `bash tests/snip.sh` 检查背景变化和前景隔离。缓存旧模块时可暂时切到 `desktop`，更新后重新登录并恢复原设置。 |
| Wi-Fi 子页只有一项却铺满 | 50 从设备的 _networkItems 映射取网络，51 使用 _networks 数组。检查单网卡时子页实际使用 wr-card，只有一项时保留下方空白。保留多网卡、热点和读屏模式的原生菜单。 |
| 窗口圆角消失 | 检查非最大化窗口与日志。若 50 报 ShaderEffect.new_with_snippet 不存在，核对 windowCorners.js 是否包含 Shell.GLSLEffect 分支，更新后重新登录。 |
| Qt 窗口仍使用原生标题栏 | 确认进程使用 Wayland、桌面会话加载了环境配置，按[Qt 标题栏适配](../src/experiments/qt/README.md)核验对应主版本的插件。 |
| 窗口按钮仍在左侧 | 同时检查 org.gnome.desktop.wm.preferences 的 button-layout 和 GTK 3/4 settings.ini 中的 gtk-decoration-layout。检查是否还有旧主题覆盖。 |
| 输入候选随拼音漂移 | 按[输入法验收](APPEARANCE.md#输入法验收)核对进程模块及实际扩展 UUID。如果仍在使用上游 Kimpanel，检查是否有待安装更新覆盖定制版。真实拼音测试运行 `bash tests/pinyin.sh`。 |
| 能选表情但无法直接输入 | 确认 Fcitx 5 及 winexpress 模块已加载，Kimpanel 扩展已启用。检查是否正在预编辑或已经失焦。密码框和敏感输入的保护必须保留。 |

## 隔离验证

只验证 Rust 进程时，使用一行虚构状态作为标准输入。响应应是含 `bars` 数组的 JSON，缺少图标也应正常退出。运行前确认二进制来自可信构建。

```bash
printf '%s\n' '{"type":"state","monitors":[{"id":0,"width":1600}],"pinned":["demo"],"icons":{"demo":"winbar-missing-test-icon"}}' |
    "$ext/winbar" | python3 -m json.tool
```

源码修复先运行[贡献指南](../CONTRIBUTING.md)的本地检查。安装和卸载回归使用独立账号或临时 HOME 与 XDG 目录。只改 HOME 无法隔离原来的 D-Bus 和正在运行的 Shell。测试图形行为时使用独立 Wayland 会话。

## 恢复和交付

若用户请求恢复可用桌面，可先执行 `gnome-extensions disable taskbar-start@local`，再按[卸载说明](INSTALL.md#卸载)处理本脚本安装的组件。不要强制结束 GNOME Shell、重置全部设置或删除整个扩展目录。未找到安装清单时先确认安装来源。

最终记录**复现条件、证据、根因或待验证假设、改动文件、验证结果和回退办法**。把已实测的设备与无法覆盖的场景分开列出。
