fn main() {
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        build_macos_controls();
    }
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref()==Ok("windows") {
        use std::{path::Path, fs};
        fn scan(root: &Path, path: &Path, files: &mut Vec<(String,u64)>) {
            for entry in fs::read_dir(path).unwrap() {
                let entry=entry.unwrap();
                let path=entry.path();
                if entry.file_type().unwrap().is_dir() {scan(root,&path,files);}
                else {files.push((path.strip_prefix(root).unwrap().to_string_lossy().into_owned(),entry.metadata().unwrap().len()));}
            }
        }
        let root=Path::new("DockRuntime/x64");
        println!("cargo:rerun-if-changed=DockRuntime/x64");
        let mut files=Vec::new();
        if root.is_dir() {scan(root,root,&mut files);}
        files.sort();
        if std::env::var("PROFILE").as_deref()==Ok("release") {
            assert_eq!(files.len(),258,"Prepare fixed WebView2 with prepare-dock-runtime.ps1 first");
        }
        fs::write(Path::new(&std::env::var_os("OUT_DIR").unwrap()).join("runtime_files.rs"),format!("&{files:?}")).unwrap();
    }
    tauri_build::build();
}

fn build_macos_controls() {
    use std::{env, path::PathBuf, process::Command};

    let source = "src/macos/quick_controls.m";
    println!("cargo:rerun-if-changed={source}");
    println!("cargo:rerun-if-changed=Info.plist");
    let out = PathBuf::from(env::var_os("OUT_DIR").expect("Cargo output directory"));
    let object = out.join("quick_controls.o");
    let archive = out.join("libspandock_quick_controls.a");
    let arch = match env::var("CARGO_CFG_TARGET_ARCH").as_deref() {
        Ok("aarch64") => "arm64",
        Ok("x86_64") => "x86_64",
        _ => panic!("Unsupported macOS architecture"),
    };

    let compiled = Command::new("xcrun")
        .args([
            "--sdk",
            "macosx",
            "clang",
            "-arch",
            arch,
            "-mmacosx-version-min=13.0",
            "-fobjc-arc",
            "-O2",
            "-c",
            source,
            "-o",
        ])
        .arg(&object)
        .status()
        .expect("Run Xcode clang");
    assert!(compiled.success(), "Compile macOS quick controls");
    let archived = Command::new("xcrun")
        .args(["--sdk", "macosx", "libtool", "-static", "-o"])
        .arg(&archive)
        .arg(&object)
        .status()
        .expect("Run Xcode libtool");
    assert!(archived.success(), "Archive macOS quick controls");
    println!("cargo:rustc-link-search=native={}", out.display());
    println!("cargo:rustc-link-lib=static=spandock_quick_controls");
    for framework in [
        "AppKit",
        "Carbon",
        "Foundation",
        "CoreWLAN",
        "CoreLocation",
        "CoreBluetooth",
        "CoreAudio",
        "AudioToolbox",
    ] {
        println!("cargo:rustc-link-lib=framework={framework}");
    }
}
