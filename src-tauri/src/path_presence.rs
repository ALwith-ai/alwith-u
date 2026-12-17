use std::io::{Error, ErrorKind};
use std::path::Path;

/// Only a missing entry is a negative existence result.
pub(crate) fn missing_or_error(path: &Path, error: Error) -> Result<bool, String> {
    if error.kind() != ErrorKind::NotFound {
        return Err(error.to_string());
    }
    // Windows reports ERROR_PATH_NOT_FOUND for both a missing ancestor and a file used as a directory.
    if cfg!(windows) {
        for parent in path.ancestors().skip(1) {
            match parent.metadata() {
                Ok(metadata) if metadata.is_dir() => break,
                Ok(_) => return Err(ErrorKind::NotADirectory.to_string()),
                Err(error) if error.kind() == ErrorKind::NotFound => continue,
                Err(error) => return Err(error.to_string()),
            }
        }
    }
    Ok(false)
}
