use crate::{library, storage};
use std::path::PathBuf;
use tauri::ipc::Response;

#[tauri::command]
fn read_drawing(path: PathBuf) -> Result<Response, String> {
    storage::read(&path).map(Response::new)
}

#[tauri::command]
fn write_drawing(request: tauri::ipc::Request<'_>) -> Result<(), String> {
    let path = request
        .headers()
        .get("x-ghostpen-path")
        .and_then(|header| header.to_str().ok())
        .ok_or("缺少图稿路径。")?;
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("缺少图稿内容。".into());
    };
    let path = PathBuf::from(decode_path(path)?);
    let header = |key: &str| request.headers().get(key).and_then(|v| v.to_str().ok());
    storage::save_gui(
        &path,
        bytes,
        header("x-ghostpen-revision"),
        header("x-ghostpen-save-as") == Some("1"),
    )
}

fn decode_path(encoded: &str) -> Result<String, String> {
    let mut bytes = Vec::with_capacity(encoded.len());
    let mut parts = encoded.as_bytes().iter().copied();
    while let Some(byte) = parts.next() {
        if byte == b'%' {
            let high = parts.next().and_then(|c| (c as char).to_digit(16));
            let low = parts.next().and_then(|c| (c as char).to_digit(16));
            let (Some(high), Some(low)) = (high, low) else {
                return Err("图稿路径无效。".into());
            };
            bytes.push((high * 16 + low) as u8);
        } else {
            bytes.push(byte);
        }
    }
    String::from_utf8(bytes).map_err(|error| error.to_string())
}

#[cfg(target_os = "linux")]
fn configure_wslg(desktop_name: &str) {
    // WSLg looks up the window icon by the case-sensitive .desktop filename.
    // GTK otherwise derives the app ID from the lowercase executable name.
    glib::set_prgname(Some(desktop_name));

    if std::env::var_os("LIBGL_ALWAYS_SOFTWARE").is_none() {
        // Set this before GTK starts so WebKit avoids the failing Mesa hardware path on WSLg.
        std::env::set_var("LIBGL_ALWAYS_SOFTWARE", "1");
    }
}

pub fn launch() {
    #[cfg(target_os = "linux")]
    let wslg = crate::wslg::check(false);
    let context = tauri::generate_context!();
    #[cfg(target_os = "linux")]
    if wslg {
        configure_wslg(&context.package_info().name);
    }

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            read_drawing,
            write_drawing,
            library::search_templates,
            library::get_template
        ])
        .run(context)
        .expect("GhostPen 启动失败");
}
