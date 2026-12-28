#[derive(Default)]
struct Status {
    shared_error: bool,
    gfxredir: Option<bool>,
}

impl Status {
    fn warn(&self) -> bool {
        self.shared_error && self.gfxredir == Some(false)
    }
}

fn inspect(wslg: bool, log: Option<&str>) -> Status {
    let mut status = Status::default();
    if wslg {
        for line in log.unwrap_or_default().lines() {
            if line.contains("Command line: /usr/bin/weston") {
                status = Status::default();
            }
            if line.contains("rdp_allocate_shared_memory: Failed") {
                status.shared_error = true;
            }
            if let Some((_, value)) = line.split_once("RDP backend: use_gfxredir = ") {
                status.gfxredir = match value.trim() {
                    "0" => Some(false),
                    "1" => Some(true),
                    _ => None,
                };
            }
        }
    }
    status
}

const LOG: &str = "/mnt/wslg/weston.log";
const HELP: &str = "⚠ WSLg 共享内存异常，图形重定向已关闭。GhostPen 窗口可能不可见。\n运行 ghostpen --diagnose 查看状态。请先保存所有 WSL 工作，再在 Windows PowerShell 手动执行 wsl --shutdown（会停止所有发行版），重新打开 Ubuntu 后重试 ghostpen。";

pub fn check(diagnose: bool) -> bool {
    use std::{env, fs};
    let kernel = fs::read_to_string("/proc/sys/kernel/osrelease").unwrap_or_default();
    let versions = fs::read_to_string("/mnt/wslg/versions.txt").unwrap_or_default();
    let wslg = kernel.to_ascii_lowercase().contains("microsoft") && !versions.is_empty();
    let log = wslg.then(|| fs::read(LOG).map(|b| String::from_utf8_lossy(&b).into_owned()));
    let status = inspect(wslg, log.as_ref().and_then(|l| l.as_deref().ok()));
    if diagnose {
        println!(
            "GhostPen {} · Linux {}",
            env!("CARGO_PKG_VERSION"),
            kernel.trim()
        );
        for key in [
            "DISPLAY",
            "WAYLAND_DISPLAY",
            "GDK_BACKEND",
            "LIBGL_ALWAYS_SOFTWARE",
        ] {
            println!(
                "{key}={}",
                env::var(key).unwrap_or_else(|_| "(未设置)".into())
            );
        }
        if wslg {
            println!("{}", versions.lines().next().unwrap_or_default());
            println!("日志 {LOG}");
            if let Some(Err(err)) = log {
                println!("日志不可读，无法判断显示状态 ({err})");
            } else {
                let mode = match status.gfxredir {
                    Some(true) => "1",
                    Some(false) => "0",
                    None => "未知",
                };
                println!(
                    "use_gfxredir={mode} · rdp_allocate_shared_memory: {}",
                    if status.shared_error {
                        "分配失败"
                    } else {
                        "未发现失败记录"
                    }
                );
            }
        } else {
            println!("未检测到 WSLg。");
        }
    }
    if status.warn() {
        eprintln!("{HELP}");
    }
    wslg
}

#[cfg(test)]
mod tests {
    use super::*;
    const BAD: &str = "[12:01] rdp_allocate_shared_memory: Failed to open \"/mnt/shared_memory/{id}\" with error: Input/output error\n[12:01] RDP backend: use_gfxredir = 0";

    #[test]
    fn warns_on_shared_memory_failure_and_disabled_redirection() {
        assert!(inspect(true, Some(BAD)).warn());
    }

    #[test]
    fn only_the_latest_session_counts() {
        let log = format!("{BAD}\nCommand line: /usr/bin/weston\nRDP backend: use_gfxredir = 0");
        assert!(!inspect(true, Some(&log)).warn());
        let restored = format!("{BAD}\nRDP backend: use_gfxredir = 1");
        assert_eq!(inspect(true, Some(&restored)).gfxredir, Some(true));
        assert!(!inspect(true, Some(&restored)).warn());
    }

    #[test]
    fn unknown_or_non_wsl_is_not_a_failure() {
        assert!(!inspect(true, None).warn());
        assert!(!inspect(false, Some(BAD)).warn());
        assert!(!inspect(true, Some("RDP backend: use_gfxredir = 1")).warn());
        assert!(!inspect(true, Some("rdp_allocate_shared_memory: Failed")).warn());
    }
}
