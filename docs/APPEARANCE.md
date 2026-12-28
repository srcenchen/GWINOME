# 复现参考桌面

目标是让同一分辨率、缩放、字体和应用版本下的界面尽可能逐像素一致。AI 安装时先读[安装教程](INSTALL.md)，按本页逐项检查和适配。仅有程序启动成功或扩展显示 ACTIVE，仍需验证交互和实际渲染。

## 脚本负责的范围

在目标桌面账号中运行。全选等同于同时指定 `--with-gtk --with-desktop --with-fcitx`，会自动加入主题。默认要求 Shell 51，Shell 50 需在检查和安装命令中都显式追加 `--compat-50`。先备份同名文件和已启用扩展列表。

```bash
./install.sh --check --all
./install.sh --all
./install.sh --verify-appearance
```

重新登录并启用扩展后再验证一次。验证命令只读，核对已装资源摘要、GNOME 外观键、任务栏偏好、背景模式、截图快捷键和实际字体匹配。字体或任务栏参考值不同会标出差异。桌面偏好冲突、文件缺失或被覆盖会返回失败。离线安装可用 `--offline`，需事先准备构建依赖和 Cargo 缓存。

| 区域 | 参考值与适配方向 |
| --- | --- |
| 图标与光标 | Win11，含重绘的文件夹图标。Mac-Static，大小 24，含静态等待动画替代、缩放资源和热点。分别用 GTK 3 和 GTK 4 核对 folder、user-home、folder-documents 的实际路径，并检查指针尖端和点击位置。 |
| GTK 和标题栏 | adw-gtk3 浅色、蓝色强调色，GTK 3/4 加载仓库 CSS。按钮顺序为 `:minimize,maximize,close`。脚本解除两份 settings.ini 的 gtk-decoration-layout 覆盖，卸载时按键恢复。若个别应用仍在左侧，检查自绘标题栏、沙盒、GTK_THEME 和进程启动时的环境。 |
| 任务栏 | 居中、开始布局 1、显示铃铛、日历折叠。通过扩展本地 schema 设置默认值，已有偏好优先。背景源参考值为 scene。检查任务栏壁纸模糊和弹层场景模糊，保留用户主动选择的高对比度、纯色和减少动态效果。 |
| 字体 | 界面 Microsoft YaHei 10、文档 Microsoft YaHei 12、等宽 Maple Mono 11，文字缩放 1.0、灰度抗锯齿、slight 微调。AI 先用 fc-match 核对真实字体，再在目标账号适配。缺少字体时优先使用已安装的 Noto Sans CJK SC，保留合适的等宽字体并记录差异。保留无障碍字号。 |
| 输出设备 | 参考机使用 4K 150% 和 1080p 100%。按本机原生模式和用户缩放校准，不导入 monitors.xml。分数缩放下同时比较逻辑尺寸和物理像素，逐屏测试菜单、任务栏和截图选区的边缘。 |

脚本不复制账号、收藏、固定应用、历史记录、输入法词库、浏览器资料、壁纸或 Windows 字体。需要相同壁纸和字体时使用用户已经提供或有权使用的素材。主题维护者可用 `python3 scripts/pack-themes.py 图标目录 光标目录 GTK目录` 重新打包，审核差异与授权后同步更新 `scripts/themes.py` 的摘要。

## 输入法验收

- 全选安装 Fcitx 5 拼音、Kimpanel、winexpress、pinyinanchor 和 Fluent 明暗备用皮肤。新用户创建美式键盘和拼音组。已有组及词库保留，AI 核对 `fcitx5-remote -n` 和当前组，需拼音时确认组里已有 pinyin，再用 `fcitx5-remote -s pinyin` 切换。检查登录后只有一个输入法守护进程负责目标窗口。
- 预编辑开启，每页 7 个横排候选，候选字体 Microsoft YaHei 12。Ctrl+空格或左右 Shift 切换，减号及 Page Up 向前翻页，等号及 Page Down 向后翻页，Shift+Tab、上箭头和 Tab、下箭头选择前后候选。详细键位见 [keys.conf](../src/native/fcitx5/keys.conf) 和 [逐键预设](../scripts/input_profile.py)。
- 保留预编辑光标在文字末端。模块在拼音或 Rime 的客户端预编辑开始时记住输入点，按输入法事件更新，无逐帧轮询。上屏、取消、切换输入法和失焦后释放坐标。不同输入法的预编辑模式可能不同，必须分别实测。
- 检查 `~/.config/environment.d/99-gwinome-fcitx5.conf` 和自启动项的 FCITX_ADDON_DIRS，确保同时包含系统插件和用户目录。若发行版没有自动启动 Fcitx，在该发行版支持的输入法设置中选择 Fcitx 5。用 `grep -E 'lib(pinyinanchor|winexpress)\.so' /proc/$(pgrep -u "$USER" -x fcitx5)/maps` 核对实际加载。请勿记录用户键入的内容。
- 在空白 GTK 窗口、开始搜索和截图文字框输入虚构样本 `zhongwenshurufa`。显示候选后逐字核对左上角坐标，上屏后换行、移窗、切屏、重新输入，检查候选框能重新定位。用 `bash tests/pinyin.sh` 验证隔离会话中的真实拼音和截图输入。

## 独立组件由 AI 逐项适配

按[组件清单](COMPONENTS.md#独立实验)检查本机版本与 ABI。每项先记录原入口、版本和备份，使用独立目录构建、测试，再部署到用户目录。不能直接使用现有补丁时，比对目标版本的对应实现，按以下方向移植并补回归测试。遇到缺失的接口要实现等价行为，不能靠删除版本检查、吞掉异常或单纯修改扩展元数据通过。

应用列表、桌面快捷方式、扩展和所有语言的 Name 字段使用原应用名或功能名，不加 GWINOME 标志。检查重复入口和收藏项指向，保留原有应用 ID、图标、文件关联和作者信息。

1. **系统设置**。对照 `/usr/bin/gnome-control-center --version`，安装匹配的开发包，按[构建说明](../src/experiments/settings-home/SOURCES.md)将主页和导航合并构建。检查开始菜单、任务栏设置、D-Bus 激活和面板深链接指向同一用户版。确认主页、个性化、鼠标、返回及搜索正常。发行版专用面板保留原版入口。
2. **应用与动效**。计算器按其 README 核验 CalcManager 源码。对 GTK 3 的 libwinbook、GTK 4 应用、文本编辑器和终端逐个匹配标签页、滚轮与页面过渡接口。优先为对应应用创建用户启动器，验证高分屏、减少动态效果、键盘焦点及反复切换，避免向所有应用注入未经验证的模块。
3. **Qt**。按目标 Qt 版本重新构建 Wayland 装饰和输入法设置样式，核对插件查找路径、缩放、窗口按钮和输入候选位置。按[Qt 标题栏适配](../src/experiments/qt/README.md)先在单个进程里核验，再部署到登录会话。保留系统主题回退。
4. **浏览器与状态区**。核对浏览器包类型、启动器及进度接口，使用隔离资料验证下载进度、窗口边缘和托盘恢复。对照目标 AppIndicator 版本移植图标和点击处理。保留原浏览器配置及系统扩展。用户明确要求覆盖现有 Firefox 样式时，从 profiles.ini 核实默认配置目录，备份原 chrome 目录或链接及相关偏好，使用 [userChrome.css](../src/assets/styles/userChrome.css) 替换该配置的外观。若是共享链接，单独替换链接，保留共享目标。核实 toolkit.legacyUserProfileCustomizations.stylesheets 已开启，沿用系统启动器并撤下重复预览入口。不要覆盖书签、密码、扩展或会话数据。
5. **Explorer 原型不可用，不可安装**。保留系统文件管理器，禁止创建该原型的入口或注册默认关联。

## 交付和回退

用相同测试文件、主题、缩放和窗口尺寸采集隔离测试画面。逐区比较文字基线、图标、按钮、阴影、透明效果和边缘。先排除字体替换、显示缩放、渲染后端和不同壁纸造成的差异。实际点击开始按钮和控制中心子页，分别测试 Ctrl+Alt+A、Super+Shift+S 与应用入口。不要用真实聊天、通知、网络名或输入内容做对比图。

AI 应列出每项的目标版本、部署路径、验证证据、仍有的差异和恢复方式。独立实验按记录撤销用户启动器和运行库，恢复原入口。脚本组件按[卸载步骤](INSTALL.md#卸载)回退。安装清单只存在于目标账号，含恢复必要的旧值，请勿提交。
