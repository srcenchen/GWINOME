# 快速设置的起点与分段按钮

## 动画起点

弹窗从触发按钮所在的任务栏上沿滑出。菜单和背景一起裁剪，以免覆盖任务栏。

[动效实现](../src/extensions/taskbar/ui/motion.js)保留 GNOME 的 [BoxPointer 定位与输入管理](https://github.com/GNOME/gnome-shell/blob/51.2/js/ui/boxpointer.js)。先让原生菜单完成当前显示器的布局，在 [prepare-frame](https://gnome.pages.gitlab.gnome.org/mutter/clutter/signal.Stage.prepare-frame.html) 读取触发按钮所在任务栏的上沿，只移动菜单内容。窗口与[模糊背景](../src/extensions/taskbar/ui/material.js)使用同一裁剪范围。背景位置在分配尺寸后补算，避免上一帧的矩形留在新位置。

进入和退出沿用[项目核准的时长和曲线](fluent-motion.md)，分别为 250 和 167 毫秒。首次显示可能需要等待图标和合成资源。若第一个非零采样已经跨过一个刷新周期，按触发屏幕刷新率用 [Clutter 时间线](https://gnome.pages.gitlab.gnome.org/mutter/clutter/method.Timeline.advance.html) 将首次进度限制在一个周期内，之后立即断开回调。等待资源仍会占用实际时间。重复点击沿当前位置反向播放。跨屏切换从新屏的任务栏重新进入。减少动效时直接定位到最终位置。

## 切换显示器或缩放

[GNOME 的 addChrome](https://github.com/GNOME/gnome-shell/blob/51.2/js/ui/layout.js) 先映射控件，再将其移到弹窗层下方。现在[任务栏](../src/extensions/taskbar/bridge.js)在这两步都完成后才插入背景。切换缩放或显示器后，应确认图标仍位于背景的上层。

## 按钮轮廓

原有的选中悬停规则同时命中了方形外层和圆角内层。现在原生按钮保留点击、焦点和无障碍信息，背景透明。[内层样式](../src/extensions/taskbar/stylesheet.css)按左右两半分别绘制，外侧半径 5 个逻辑像素，中间留直线分隔。[按下](../src/extensions/taskbar/panels/flyouts.js)只缩放图标，底色和分隔线保持原尺寸。交互分工参考 [WinUI 分段按钮](https://learn.microsoft.com/en-us/windows/apps/develop/ui/controls/buttons)。尺寸与曲线是本项目的适配选值。
