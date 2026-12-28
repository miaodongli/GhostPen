#![cfg_attr(
    all(feature = "desktop-app", not(debug_assertions)),
    windows_subsystem = "windows"
)]

mod cli;
#[cfg(feature = "desktop-app")]
mod desktop;
#[cfg(feature = "desktop-app")]
mod library;
mod render;
mod storage;
mod worker;
#[cfg(all(feature = "desktop-app", target_os = "linux"))]
mod wslg;

fn main() {
    let command = std::env::args_os().nth(1);
    if command.as_deref() == Some(std::ffi::OsStr::new("--diagnose")) {
        #[cfg(all(feature = "desktop-app", target_os = "linux"))]
        wslg::check(true);
        #[cfg(not(all(feature = "desktop-app", target_os = "linux")))]
        println!(
            "GhostPen {} · {} {} · 离线命令行",
            env!("CARGO_PKG_VERSION"),
            std::env::consts::OS,
            std::env::consts::ARCH
        );
        return;
    }
    #[cfg(feature = "desktop-app")]
    if command.is_none() {
        return desktop::launch();
    }
    cli::run();
}
