//! Let DWM round the entire surface, including Acrylic's inactive fill.
use windows::Win32::{
    Foundation::{E_INVALIDARG, HWND},
    Graphics::Dwm::{DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_ROUND, DwmSetWindowAttribute},
};

pub(super) fn round_corners(hwnd: HWND) -> Result<(), String> {
    // A window region disables DWM rounding and can expose the native caption over the webview.
    // SAFETY: the caller retains the window and DWM copies the preference synchronously.
    let preference = DWMWCP_ROUND;
    match unsafe {
        DwmSetWindowAttribute(
            hwnd,
            DWMWA_WINDOW_CORNER_PREFERENCE,
            (&raw const preference).cast(),
            size_of_val(&preference) as u32,
        )
    } {
        Ok(()) => Ok(()),
        Err(error) if error.code() == E_INVALIDARG => {
            log::warn!("This Windows version does not support DWM rounded corners: {error}");
            Ok(())
        }
        Err(error) => Err(format!("Cannot round the chat window: {error}")),
    }
}

#[cfg(test)]
#[path = "__tests__/windows.rs"]
mod tests;
