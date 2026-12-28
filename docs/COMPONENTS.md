# GWINOME 源码导览

## 目录分工

| 源码位置 | 放在这里的内容 |
| --- | --- |
| [src/extensions/](../src/extensions/) | GNOME Shell 扩展。主扩展、DING、Kimpanel 各自保有入口、元数据和 schema。`indicator/` 是单独的上游适配 |
| [src/native/](../src/native/) | Rust 程序、共享的 `shared/indicator.rs` 和 Fcitx 5 原生模块。每个 Cargo 包独立锁定依赖 |
| [src/assets/](../src/assets/) | 启动器模板、GTK 样式、表情索引及生成器。运行时必须按相对路径加载的资源跟随所属扩展 |
| [src/experiments/](../src/experiments/) | 独立程序原型、上游补丁及各自的构建脚本。主安装流程不从这里复制文件 |
| [scripts/](../scripts/) | 跨组件维护工具。发行版映射和检查在 [dependencies.py](../scripts/dependencies.py)，打包、清单及回退在 [install.py](../scripts/install.py) |

### 任务栏内部

[taskbar/](../src/extensions/taskbar/) 根目录保留 Shell 入口、进程通信、元数据、主样式和运行资源。新增功能尽量放到对应子目录，使用相对路径导入。安装程序会保留扩展内部的目录结构。

| 子目录 | 负责的功能 |
| --- | --- |
| `bar/`、`start/` | 任务按钮、托盘、缩略图与跳转列表，开始菜单、搜索和固定项 |
| `windows/`、`project/` | 窗口策略、切换、贴靠、圆角与投影 |
| `panels/`、`devices/`、`radio/` | 快捷设置、通知中心、音量、蓝牙和网络 |
| `input/`、`capture/` | 输入法、剪贴板、表情与截图标注 |
| `ui/`、`look/`、`icons/` | 共享动效、材质、配色和图标 |

## 从一次点击开始

1. [extension.js](../src/extensions/taskbar/extension.js) 注册 GNOME Shell 扩展、快捷键和开始菜单。[bridge.js](../src/extensions/taskbar/bridge.js) 收集显示器、窗口与固定应用状态。
2. [winbar](../src/native/winbar/src/main.rs) 通过标准输入和输出接收、返回逐行 JSON。Rust 计算布局、分组与点击动作。GJS 按返回值更新界面，调用 Shell 处理实际窗口操作。
3. [本地 schema](../src/extensions/taskbar/schemas/org.gnome.shell.extensions.winbar.gschema.xml) 定义偏好。[winbar-settings](../src/native/winbar/src/bin/winbar-settings.rs) 读取同目录下的编译版 schema。启用后无须再运行安装脚本。
4. [安装程序](../scripts/install.py) 在临时目录构建安装布局，校验现有文件后部署。目录和组件由程序中的固定映射决定。清单只用于对照路径、选项和文件摘要。

## 安装组件

| 目录 | 功能 | 安装方式 |
| --- | --- | --- |
| [taskbar](../src/extensions/taskbar/) | 任务栏、搜索、快捷设置、通知、任务视图、截图交互、贴靠与窗口效果 | 默认 |
| [winbar](../src/native/winbar/) | 主进程、运行窗口、设置、投影布局、桌面新建文件和图形生成工具 | 默认安装前四项，桌面助手按选项安装 |
| [task-manager](../src/native/task-manager/) | GTK 4 任务管理器，使用 Linux 进程和设备统计 | 默认 |
| [emoji](../src/assets/emoji/) | 表情检索索引和资源生成器 | 索引编入主进程，图形由任务栏载入 |
| [styles](../src/assets/styles/) | GTK 样式、图标与独立的 Firefox 样式 | `--with-gtk` 只安装 GTK 样式与图标 |
| [launchers](../src/assets/launchers/) | 运行、任务栏设置、任务管理器、截图工具的应用入口 | 默认 |
| [ding](../src/extensions/ding/) | 修改版 Desktop Icons NG | `--with-desktop` |
| [主题资源](../src/assets/themes/) 与 [外观配置](../scripts/themes.py) | 离线图标、光标、GTK 主题及校验回退 | `--with-themes` 或全选 |
| [kimpanel](../src/extensions/kimpanel/) 与 [Fcitx 模块](../src/native/fcitx5/) | 候选框、拼音定位、预设和表情提交 | `--with-fcitx` |

### 隐私和数据

搜索与最近项目会读取本机目录和桌面历史。运行窗口按隐私设置保存有限的短命令名，文件为 `$XDG_STATE_HOME/winbar/run-history.json`，默认在 `~/.local/state/` 下。任务管理器读取 `/proc` 等系统信息。

剪贴板历史默认关闭。主动开启后只在会话内存中保留新内容，锁屏或停用扩展会清空。应用未标明敏感性的内容仍可能被记录，请在处理密码等信息前关闭历史。截图和录屏沿用 GNOME 保存流程。贡献者排查问题时请使用虚构数据。

## 生成资源

- [动效清单](motion.json)来自 FluentDE。编辑清单后运行 `python3 scripts/sync-motion.py`，再加 `--check` 检查输出。构建和运行都不要求相邻的 FluentDE 仓库。
- [GTK 样式生成器](../src/assets/styles/build.py)由窗口按钮、控件和表面样式生成 GTK 与 Firefox CSS。运行 `python3 src/assets/styles/build.py` 后检查差异。
- [表情索引生成器](../src/assets/emoji/index.py)输出 `symbols.json` 和 `express.gresource`。资源包包含可读取的 SVG 和预渲染像素数据，属于运行资源。普通安装无需重新生成。
- 重新生成表情资源需要 [Iconify 数据包 1.2.6](https://www.npmjs.com/package/@iconify-json/fluent-emoji-flat/v/1.2.6) 的 `icons.json`、IBus 中英文字典、Python GI、Cairo、librsvg、GDK 4、ICU 的 `uconv` 和 `glib-compile-resources`。执行 `python3 src/assets/emoji/index.py /path/to/icons.json` 与 `python3 src/assets/emoji/glyphs.py`，重新编译主进程并同步部署资源。字典版本会影响输出。

## 独立实验

**[Explorer 原型](../src/experiments/explorer/)不可用，禁止安装。** 仅保留源码和图标供查阅，所有安装流程都跳过它，保留系统默认文件管理器。

以下目录保留研究成果，安装脚本不会替换对应系统程序。上游源码、已经编译好的第三方应用和私人配置不随项目提供。

| 目录 | 范围和前置条件 |
| --- | --- |
| [settings-home](../src/experiments/settings-home/) 与 [settings-motion](../src/experiments/settings-motion/) | 针对 GNOME 控制中心 51.2.1 和 50.3 的主页与导航补丁。需单独准备上游归档、源码树和构建依赖，参阅[图标和源码说明](../src/experiments/settings-home/SOURCES.md) |
| [calculator](../src/experiments/calculator/README.md) | Rust 和 GTK 4 计算器前端，构建时另备 CalcManager 源码 |
| [tabs-live](../src/experiments/tabs-live/)、[gtk3-live](../src/experiments/gtk3-live/)、[gtk4-live](../src/experiments/gtk4-live/) 和 [scroll](../src/experiments/scroll/) | 标签页、滚轮与控件动效，依赖各应用的匹配版本 |
| [Qt 5/6 标题栏适配](../src/experiments/qt/README.md) 与 [qt-pages](../src/experiments/qt-pages/) | Qt Wayland 窗口装饰和输入法设置窗口样式，涉及 Qt 私有接口 |
| [browser-progress](../src/experiments/browser-progress/) 和 [indicator](../src/extensions/indicator/) | 浏览器下载进度、AppIndicator 图标适配。需要另外集成启动器或上游扩展 |

AI 按[每项适配方向](APPEARANCE.md#独立组件由-ai-逐项适配)自行解决上游版本、用户入口和回退问题。修改应用前核对上游版本与授权，保留原始设置。
