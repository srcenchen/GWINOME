// SPDX-License-Identifier: GPL-3.0-only
//! Create one named desktop item without ever replacing a file or following a name collision.
use std::{
    env, fs,
    io::{self, Write},
    path::Path,
    process::ExitCode,
};

const ZIP: &[u8] = b"PK\x05\x06\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0";
const WHITE_BMP: &[u8] = &[
    66, 77, 58, 0, 0, 0, 0, 0, 0, 0, 54, 0, 0, 0, 40, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 24, 0,
    0, 0, 0, 0, 4, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 255, 255, 255, 0,
];

fn create(dir: &Path, kind: &str) -> io::Result<String> {
    let (label, suffix, contents): (_, _, Option<&[u8]>) = match kind {
        "folder" => ("新建文件夹", "", None),
        "text" => ("新建文本文档", ".txt", Some(&[])),
        "zip" => ("新建压缩文件", ".zip", Some(ZIP)),
        "bmp" => ("新建位图图像", ".bmp", Some(WHITE_BMP)),
        _ => return Err(io::Error::other("未知文档类型")),
    };
    for i in 1..=10000 {
        let name = if i == 1 {
            format!("{label}{suffix}")
        } else {
            format!("{label} ({i}){suffix}")
        };
        let path = dir.join(&name);
        let result = match contents {
            None => fs::create_dir(path),
            Some(data) => fs::File::create_new(&path).and_then(|mut f| f.write_all(data)),
        };
        match result {
            Ok(()) => return Ok(name),
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(e),
        }
    }
    Err(io::Error::other("同名项目过多"))
}

fn main() -> ExitCode {
    let args: Vec<_> = env::args_os().collect();
    if args.len() != 3 || !Path::new(&args[1]).is_absolute() {
        eprintln!("需要桌面绝对路径和文件类型");
        return ExitCode::FAILURE;
    }
    match create(Path::new(&args[1]), args[2].to_str().unwrap_or("")) {
        Ok(name) => {
            println!("{name}");
            ExitCode::SUCCESS
        }
        Err(e) => {
            eprintln!("{e}");
            ExitCode::FAILURE
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn create_without_replacement() -> io::Result<()> {
        let dir = env::temp_dir().join(format!(
            "winbar-test-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir(&dir)?;
        let name = create(&dir, "text")?;
        fs::write(dir.join(&name), "原内容")?;
        std::os::unix::fs::symlink("不存在", dir.join("新建文本文档 (2).txt"))?;
        assert_eq!(create(&dir, "text")?, "新建文本文档 (3).txt");
        assert_eq!(fs::read_to_string(dir.join(name))?, "原内容");
        assert!(!dir.join("不存在").exists());
        assert!(create(&dir, "../escape").is_err());
        assert!(dir.join(create(&dir, "folder")?).is_dir());
        assert_eq!(create(&dir, "folder")?, "新建文件夹 (2)");
        assert_eq!(fs::metadata(dir.join(create(&dir, "zip")?))?.len(), 22);
        assert_eq!(fs::metadata(dir.join(create(&dir, "bmp")?))?.len(), 58);
        fs::remove_dir_all(dir)
    }
}
