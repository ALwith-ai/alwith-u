use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

fn resolve_directory(cwd: Option<PathBuf>) -> Result<PathBuf, String> {
    let directory = cwd.ok_or("A project directory is required; the adapter owns the default chat directory")?;
    if !directory.is_absolute() || !directory.is_dir() {
        return Err(format!("Project directory is unavailable: {}", directory.display()));
    }
    Ok(directory)
}

#[tauri::command]
pub async fn draft_directory(cwd: Option<PathBuf>) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        resolve_directory(cwd)?
            .into_os_string()
            .into_string()
            .map_err(|_| "Project directory is not valid UTF-8".to_string())
    })
    .await
    .map_err(|error| error.to_string())?
}

pub(crate) fn prepare_mobile_directory(home: &Path) -> Result<PathBuf, String> {
    let directory = home.join("Documents").join("ALwithPocket");
    std::fs::create_dir_all(&directory)
        .map_err(|error| format!("Cannot prepare the mobile chat directory: {error}"))?;
    Ok(directory)
}

#[tauri::command]
pub async fn mobile_chat_directory(app: AppHandle) -> Result<String, String> {
    let home = app.path().home_dir().map_err(|error| error.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        prepare_mobile_directory(&home)?
            .into_os_string()
            .into_string()
            .map_err(|_| "Mobile chat directory is not valid UTF-8".to_string())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn creates_and_reuses_the_literal_pocket_directory() {
        let home = tempfile::tempdir().unwrap();
        let expected = home.path().join("Documents").join("ALwithPocket");
        assert_eq!(prepare_mobile_directory(home.path()).unwrap(), expected);
        assert_eq!(prepare_mobile_directory(home.path()).unwrap(), expected);
        assert!(expected.is_dir());
    }

    #[test]
    fn a_file_at_the_pocket_path_prevents_creation() {
        let home = tempfile::tempdir().unwrap();
        std::fs::create_dir(home.path().join("Documents")).unwrap();
        std::fs::write(home.path().join("Documents").join("ALwithPocket"), b"keep").unwrap();
        assert!(prepare_mobile_directory(home.path()).is_err());
    }

    #[test]
    fn validates_explicit_projects_without_creating_directories() {
        let root = tempfile::tempdir().unwrap();
        assert!(resolve_directory(None).is_err());
        let missing = root.path().join("removed-project");
        assert!(resolve_directory(Some(missing.clone())).is_err());
        assert!(!missing.exists());
        assert_eq!(resolve_directory(Some(root.path().to_owned())).unwrap(), root.path());
    }
}
