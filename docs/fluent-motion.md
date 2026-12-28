# GNOME 51 桌面动效与固定布局

## 实现与依据

- [微软 Windows 动效指南](https://learn.microsoft.com/en-us/windows/apps/design/signature-experiences/motion) 和[来自 FluentDE 的本地动效参数](motion.json) 是时长和曲线的依据。[生成器](../scripts/sync-motion.py) 复制 23 条定义到 [fluentMotion.js](../src/extensions/taskbar/ui/fluentMotion.js)。运行时无需启动 FluentDE。
- [WinUI 3 的 FromRight 实现](https://github.com/microsoft/microsoft-ui-xaml/blob/340ddcddaa81c2b790c63a7ce3db6a4759217c81/dxaml/phone/lib/ThemeTransitions.cpp#L1543-L1596) 和 [页面过渡说明](https://learn.microsoft.com/en-us/windows/apps/develop/motion/page-transitions) 用于开始菜单与快捷设置的两段横向翻页。外框、标题锚点和阴影保持原位。离场阶段先移动当前正文，换页后再移动下一页。反向切换读取当前偏移，清除旧回调。不可见的控件不能触发配对和网络操作。
- [GNOME Quick Settings](https://github.com/GNOME/gnome-shell/blob/51.2/js/ui/quickSettings.js) 提供原生设备、滑块与状态。固定容器 [quickFrame.js](../src/extensions/taskbar/panels/quickFrame.js) 把网格和二级页放在同一裁剪区域，解除叠加层的占位约束，长列表独立滚动。退出扩展时恢复原绑定。
- [ShellBlurEffect](https://github.com/GNOME/gnome-shell/blob/51.2/src/shell-blur-effect.c) 与 [Clutter.Clone](https://mutter.gnome.org/clutter/class.Clone.html) 用于[材质层](../src/extensions/taskbar/ui/material.js)。旧版在设置了背景模糊的容器上直接更新悬停状态，录屏出现脏矩形。在菜单下方单独绘制窗口组的副本，按面板位置裁剪，用 ACTOR 模式只模糊背景。Shell 51 克隆整个窗口组。Shell 50 可能裁掉整组副本，因此按堆叠顺序分别克隆背景和窗口，复用已有副本，关闭弹层时释放。对大桌面限制采样分辨率，原始内容缩放后再模糊，避免只取左上角。常驻任务栏只取壁纸。进入概览、锁屏或高对比度模式时停用。没有定期截图或常驻重绘定时器。
- [GNOME 的动画实现](https://github.com/GNOME/gnome-shell/blob/51.2/js/ui/environment.js) 将结束回调绑定到首个过渡。[motion.js](../src/extensions/taskbar/ui/motion.js) 在启动几何动画之前单独安排透明度，并保留 [Mutter 窗口生命周期的完成回调](https://github.com/GNOME/gnome-shell/blob/51.2/js/ui/windowManager.js)。[通知](https://github.com/GNOME/gnome-shell/blob/51.2/js/ui/messageTray.js) 由原生队列管理，扩展独立指定水平与垂直靠末端，关闭扩展时复原。
- [Kimpanel](https://github.com/wengxt/gnome-shell-extension-kimpanel/blob/master/panel.js) 候选区按 FluentDE 的 `crates/compositor/src/ime.rs` 设置 10 DIP 位移。仅移动显示层，保留 Fcitx5 定位、词库与服务配置。[GTK 3](https://docs.gtk.org/gtk3/css-properties.html) 和 [GTK 4](https://docs.gtk.org/gtk4/css-properties.html) 的输入框底线在背景层中心展开，光标和排版保持原位。

| 对象 | 时长与轨迹 |
| --- | --- |
| 窗口、面板进入 | 250 ms，控制点 (0, 0, 0, 1) |
| 最小化、还原、贴靠、任务栏重排 | 250 ms，控制点 (0.55, 0.55, 0, 1) |
| 面板退场、窗口关闭 | 167 ms，控制点 (1, 0, 1, 1)，窗口在末段 83 ms 线性淡出 |
| Alt+Tab | 固定中心，94% 与 100% 之间切换，无上下位移 |
| 图标按下、释放、状态指示条 | 167 ms，按压缩至 88% 并下移 1.3 DIP，悬停高亮 83 ms |
| 二级页与所有应用 | 150 ms 退 150 DIP，控制点 (0.7, 0, 1, 0.5)，300 ms 进 200 DIP，控制点 (0.1, 0.9, 0.2, 1)，返回时互换位移 |
| GTK 输入框聚焦与失焦 | 各 167 ms，底线固定为 2 DIP |

以上为两个项目的交互映射。GNOME 系统控件、第三方应用自绘内容和原生滚动仍受各自实现影响。减少动效时自研面板跳到目标状态。保留此前的滚轮适配和应用标签页设置。

## 材质

默认的 `scene` 采样弹窗下的窗口，`desktop` 只取壁纸，`solid` 使用纯色。跨屏或低性能设备上出现背景异常时，可在终端读取原值，再切到纯色对照。对照结束后将最后一条命令中的 `solid` 换回原值。

```bash
schema="${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions/taskbar-start@local/schemas"
gsettings --schemadir "$schema" get org.gnome.shell.extensions.winbar backdrop-source
gsettings --schemadir "$schema" set org.gnome.shell.extensions.winbar backdrop-source solid
```

相关设计见[快速设置](quick-edge.md)、[重绘策略](frame-time.md)、[窗口圆角](window-corners.md)和[截图与贴靠](snip-tools.md)。
