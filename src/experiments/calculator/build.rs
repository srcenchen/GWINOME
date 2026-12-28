use std::env;
use std::path::PathBuf;
fn main() {
    let root = PathBuf::from(env::var("CARGO_MANIFEST_DIR").unwrap())
        .join("../../../work/calculator/build")
        .canonicalize()
        .unwrap();
    println!("cargo:rustc-link-search=native={}", root.display());
    println!("cargo:rustc-link-lib=static=winengine");
    println!("cargo:rustc-link-lib=dylib=stdc++");
    println!("cargo:rerun-if-changed={}/libwinengine.a", root.display());
}
