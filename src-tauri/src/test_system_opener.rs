//! The system opener of the isolated test application. A contract run must not open applications,
//! file manager windows or browser tabs on the machine it runs on, so what the application hands to
//! the system is recorded on the page that asked instead of being opened.

use tauri::{
    Runtime, Webview,
    plugin::{Builder, TauriPlugin},
};

fn record<R: Runtime>(webview: &Webview<R>, target: &str) -> Result<(), String> {
    let target = serde_json::to_string(target).map_err(|error| error.to_string())?;
    webview.eval(format!("document.documentElement.dataset.systemOpened = {target}")).map_err(|error| error.to_string())
}

/// The system refuses a path that does not exist.
fn existing(path: &str) -> Result<&str, String> {
    if std::path::Path::new(path).exists() { Ok(path) } else { Err(format!("Path does not exist: {path}")) }
}

#[tauri::command]
fn open_url<R: Runtime>(webview: Webview<R>, url: String) -> Result<(), String> {
    record(&webview, &url)
}

#[tauri::command]
fn open_path<R: Runtime>(webview: Webview<R>, path: String) -> Result<(), String> {
    record(&webview, existing(&path)?)
}

#[tauri::command]
fn reveal_items_in_dir<R: Runtime>(webview: Webview<R>, paths: Vec<String>) -> Result<(), String> {
    paths.iter().try_for_each(|path| record(&webview, existing(path)?))
}

/// Registered under the name of the opener plugin it stands in for, so the frontend is unchanged.
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("opener").invoke_handler(tauri::generate_handler![open_url, open_path, reveal_items_in_dir]).build()
}
