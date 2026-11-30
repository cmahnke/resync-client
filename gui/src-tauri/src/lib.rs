use tauri::Manager;
use tauri_plugin_fs::FsExt;

#[tauri::command]
fn grant_destination_scope(app: tauri::AppHandle, path: String) -> Result<(), String> {
    app.fs_scope()
        .allow_directory(path, true)
        .map_err(|error| error.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run(startup_url: Option<String>) {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_shell::init())
        .invoke_handler(tauri::generate_handler![grant_destination_scope])
        .setup(move |app| {
            if let Some(url) = startup_url {
                let serialized = serde_json::to_string(&url)?;
                let script = format!("window.__RESYNC_URL__ = {serialized};");
                if let Some(window) = app.get_webview_window("main") {
                    window.eval(&script)?;
                }
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running ResourceSync client");
}
