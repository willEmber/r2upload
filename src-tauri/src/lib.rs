use std::fs;
use std::path::PathBuf;
use tauri::Manager;

#[tauri::command]
fn get_runtime_platform() -> &'static str {
    #[cfg(target_os = "android")]
    {
        "android"
    }
    #[cfg(target_os = "ios")]
    {
        "ios"
    }
    #[cfg(target_os = "windows")]
    {
        "windows"
    }
    #[cfg(target_os = "macos")]
    {
        "macos"
    }
    #[cfg(target_os = "linux")]
    {
        "linux"
    }
    #[cfg(not(any(
        target_os = "android",
        target_os = "ios",
        target_os = "windows",
        target_os = "macos",
        target_os = "linux"
    )))]
    {
        "unknown"
    }
}

#[tauri::command]
fn save_config_export(
    app: tauri::AppHandle,
    filename: String,
    content: String,
) -> Result<String, String> {
    let raw_name = filename
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or("r2upload-config.json");
    let safe_name: String = raw_name
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
        .collect();
    let final_name = if safe_name.is_empty() || safe_name.starts_with('.') {
        "r2upload-config.json".to_string()
    } else {
        safe_name
    };

    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(dir) = app.path().download_dir() {
        candidates.push(dir);
    }
    if let Ok(dir) = app.path().document_dir() {
        candidates.push(dir);
    }
    if let Ok(dir) = app.path().app_data_dir() {
        candidates.push(dir);
    }
    if let Ok(dir) = app.path().app_cache_dir() {
        candidates.push(dir);
    }

    let mut last_err = String::from("No writable export directory available");
    for dir in candidates {
        if let Err(err) = fs::create_dir_all(&dir) {
            last_err = err.to_string();
            continue;
        }
        let target = dir.join(&final_name);
        match fs::write(&target, content.as_bytes()) {
            Ok(()) => return Ok(target.to_string_lossy().into_owned()),
            Err(err) => {
                last_err = err.to_string();
            }
        }
    }

    Err(format!("Failed to write export file: {last_err}"))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            get_runtime_platform,
            save_config_export
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
