#![cfg(windows)]

// Build only this contract, independent of the upstream Tauri test fixtures.
use tauri::{Manager, Result, Runtime, Window};

#[path = "../windows_drag.rs"]
mod windows_drag;
