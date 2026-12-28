# 计算器实验

Rust 和 GTK 4 前端通过 [C++ 适配器](adapter.cpp) 调用 Microsoft Calculator 的跨平台 CalcManager。该实验使用 GNOME 计算器的应用 ID，建议在独立账号测试。主安装脚本不安装它。

## 准备与编译

从[固定版本的上游源码](https://codeload.github.com/microsoft/calculator/tar.gz/e6b8a4e94b5a3e8c29d82372366b72fbf4bfdb5c)获取归档，在仓库根目录将其保存为 `work/calculator/upstream.tar.gz`。准备 G++、ar、Python 3、Rust 和 GTK 4 开发文件。先核对摘要，再解压到空目录。

```bash
(
    set -eu
    echo "0ecf9723f9b1f249752515702f5f8ccfe14a0df75f779e40ab4ca9fd8ce7b224  work/calculator/upstream.tar.gz" | sha256sum -c -
    mkdir -p work/calculator/upstream
    tar -xzf work/calculator/upstream.tar.gz -C work/calculator/upstream --strip-components=1
    python3 src/experiments/calculator/engine.py
    cargo test --locked --manifest-path src/experiments/calculator/Cargo.toml
    cargo build --release --locked --manifest-path src/experiments/calculator/Cargo.toml
)
```

[引擎构建器](engine.py)核对源码、字符串和授权文件后生成静态库。历史回载使用按键操作序列。标签标记与设置侧栏共用[指示条曲线](../../native/shared/indicator.rs)。

前端和适配器使用 GPL-2.0-or-later。上游引擎适用 [MIT 许可](LICENSE)与[第三方声明](NOTICE.txt)。
