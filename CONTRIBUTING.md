# 参与 GWINOME

欢迎提交可复现的问题、兼容性修复、无障碍改进和文档更正。本项目基于 WinUI 3 设计语言学习 GNOME 桌面美化，与 Microsoft Windows 无关。界面改动应说明在 GNOME 上改善了什么操作。

## 反馈问题

先查阅[安装教程](docs/INSTALL.md)和[排错指南](docs/AI_TROUBLESHOOTING.md)。提交 Issue 时尽量提供下列信息。

- 发行版、GNOME Shell 完整版本、Wayland 会话、屏幕数量和缩放比例。
- 源码版本或提交号、安装选项、同时启用的面板类扩展。
- 从正常状态开始的最短复现步骤、预期结果、实际结果和出现频率。
- 最早一条相关报错及前后少量上下文。请打码用户名、家目录、网络名、设备地址和通知正文。涉及隐私或安全的问题请通过仓库私密报告渠道联系维护者，避免公开敏感数据。

## 开发和验证

从最新主分支创建主题明确的分支。先读[源码导览](docs/COMPONENTS.md)，一次改动聚焦一个问题。在仓库根目录进行基础检查。

```bash
./install.sh --check
python3 scripts/sync-motion.py --check
python3 -B -m unittest discover -s tests
gjs -m tests/tray.js
export CARGO_TARGET_DIR="$PWD/target"
cargo test --locked --manifest-path src/native/winbar/Cargo.toml
cargo test --locked --manifest-path src/native/task-manager/Cargo.toml
```

修改可选扩展时加上对应安装选项进行检查。首次运行 Cargo 可能需要联网。改动影响启动时，使用独立 GNOME 51 Wayland 会话验证，避免在日常桌面上反复加载实验代码。

修改浏览器工具栏接缝处理时，在有 GNOME Shell 51 的环境运行 `bash tests/browserSeam.sh`。脚本在临时用户目录和独立 D-Bus 会话中启动无头 Shell，用合成像素检查透明行、正常边框和阴影，无需启动浏览器。

修改截图工具或面板模糊时运行 `bash tests/snip.sh`。它在隔离的无头 Shell 中用合成黑白边界验证开始菜单、任务栏和控制中心的模糊效果，随后验证 Ctrl+Alt+A、应用入口、图标分辨率、文字输入、反复编辑和移动、撤销重做、取消与导出。测试结束后自动清理临时目录。

全选组件或外观变更请运行 `bash tests/appearance.sh`。输入法改动请运行 `bash tests/pinyin.sh`，使用隔离的 Fcitx 和虚拟键盘验证候选定位及提交。两项测试需预先缓存 Cargo 依赖。

| 改动区域 | 至少验证 |
| --- | --- |
| 任务栏、窗口和菜单 | 启用、停用、重新启用，检查 Super、Esc、键盘焦点、应用启动及面板恢复 |
| 布局、动效和样式 | 浅色与深色、减少动效、连续反向操作。能使用多屏时补测不同缩放比例 |
| Rust 与 GJS 消息 | 同步检查发送方和接收方，为缺失字段、空列表、异常输入补回归测试 |
| 安装程序 | 发行版识别、包名、只读和离线模式、空目录安装、重复安装、已存在文件、软链接、用户编辑和卸载。检查清单外文件保持不变 |
| 输入、剪贴板和截图 | 使用虚构样本验证取消与失焦，避免记录真实内容 |

要把某一发行版标为“已实测”，请记录具体版本、GNOME Shell 版本、会话类型、包管理器和已测选项。至少验证构建、安装、登录后启停主扩展及卸载，明确哪些组件没有测试。仅验证命令生成、容器内编译或查到包名时保留“理论兼容”。变更验证状态时同步更新 README 和安装教程。

## 提交 Pull Request

1. 说明改动原因、用户可见影响、复现方法、验证环境和未覆盖场景。故障修复请附回归验证。
2. 按现有文件风格编写代码。生成文件和生成器同步更新。只在依赖有意变化时更新对应的 `Cargo.lock`。
3. 核对 `git diff --check` 和 `git status --short`。保留可复用的自动化测试，排除录屏、临时截图、日志、浏览器配置、用户备份、构建缓存和个人路径。
4. 新素材附来源、作者、许可证和改动记录。请勿提交无法确认再分发权利的图片、字体、系统资源或二进制文件。界面展示优先使用脱敏的 Issue 或 PR 附件。
5. 提交者须有权按相应组件的许可证贡献变更。默认原创贡献按 [GPL-3.0-only](LICENSE) 授权。独立组件保留已有许可，详见[第三方声明](THIRD_PARTY_NOTICES.md)。
