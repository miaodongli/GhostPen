use rquickjs::{module::WriteOptions, CatchResultExt, Context, Module, Runtime};
use std::{env, fs, path::PathBuf};

fn compile(name: &str) {
    let out = PathBuf::from(env::var_os("OUT_DIR").unwrap());
    let source = fs::read(out.join(format!("{name}.js"))).unwrap();
    // Translation and bytecode generation are expensive on a cold build.
    // Reuse only artifacts from this Cargo OUT_DIR and these exact sources.
    use sha2::{Digest, Sha256};
    let digest = Sha256::new()
        .chain_update(&source)
        .chain_update(include_bytes!("build.rs"))
        .chain_update(include_bytes!("Cargo.lock"))
        .finalize()
        .to_vec();
    let stamp = out.join(format!("{name}.stamp"));
    let target = out.join(format!("{name}.qbc"));
    if target.is_file() && fs::read(&stamp).is_ok_and(|old| old == digest) {
        return;
    }
    let rt = Runtime::new().unwrap();
    rt.set_max_stack_size(12 << 20);
    let ctx = Context::full(&rt).unwrap();
    let bytes = ctx.with(|ctx| {
        let module = Module::declare(ctx.clone(), name, source)
            .catch(&ctx)
            .unwrap();
        module
            .write(WriteOptions {
                strip_source: true,
                strip_debug: true,
                ..Default::default()
            })
            .unwrap()
    });
    fs::write(
        target,
        miniz_oxide::deflate::compress_to_vec_zlib(&bytes, 7),
    )
    .unwrap();
    fs::write(stamp, digest).unwrap();
}

fn main() {
    for path in [
        "src",
        "templates",
        "public/fonts",
        "scripts/build-cli-reference.ts",
        "scripts/build-worker.mjs",
        "scripts/build-indigo.mjs",
        "package.json",
        "package-lock.json",
    ] {
        println!("cargo:rerun-if-changed=../{path}");
    }
    for args in [
        &["--import", "tsx", "scripts/build-cli-reference.ts"][..],
        &["scripts/build-worker.mjs"][..],
    ] {
        let status = std::process::Command::new("node")
            .current_dir("..")
            .args(args)
            .status()
            .expect("Building GhostPen requires Node 24 and npm ci");
        assert!(
            status.success(),
            "Failed to build the GhostPen CLI ({args:?})"
        );
    }
    std::thread::Builder::new()
        .stack_size(16 << 20)
        .spawn(|| {
            compile("file-worker");
            compile("indigo");
        })
        .unwrap()
        .join()
        .unwrap();
    #[cfg(feature = "desktop-app")]
    tauri_build::build();
}
