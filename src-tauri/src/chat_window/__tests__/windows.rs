use super::*;
use std::ptr::{null, null_mut};
use windows::Win32::Graphics::Dwm::{DWMWCP_DEFAULT, DwmGetWindowAttribute};
use windows_sys::Win32::{
    Graphics::Gdi::{CreateRectRgn, DeleteObject, GetWindowRgn},
    UI::WindowsAndMessaging::{CreateWindowExW, DestroyWindow, WS_CAPTION, WS_SYSMENU, WS_THICKFRAME},
};
use windows_sys::core::w;

#[test]
fn rounded_chat_keeps_dwm_composition_without_a_window_region() {
    // Winit keeps the caption and resize styles even for an undecorated window.
    // SAFETY: this test owns the hidden HWND and scratch region on this thread.
    unsafe {
        let hwnd = CreateWindowExW(
            0,
            w!("STATIC"),
            null(),
            WS_CAPTION | WS_SYSMENU | WS_THICKFRAME,
            0,
            0,
            560,
            640,
            null_mut(),
            null_mut(),
            null_mut(),
            null(),
        );
        assert!(!hwnd.is_null());
        let region = CreateRectRgn(0, 0, 0, 0);
        assert!(!region.is_null());
        round_corners(HWND(hwnd)).unwrap();
        assert_eq!(GetWindowRgn(hwnd, region), 0);
        let mut actual = DWMWCP_DEFAULT;
        let result = DwmGetWindowAttribute(
            HWND(hwnd),
            DWMWA_WINDOW_CORNER_PREFERENCE,
            (&raw mut actual).cast(),
            size_of_val(&actual) as u32,
        );
        assert_ne!(DeleteObject(region), 0);
        assert_ne!(DestroyWindow(hwnd), 0);
        match result {
            Ok(()) => assert_eq!(actual, DWMWCP_ROUND),
            Err(error) => assert_eq!(error.code(), E_INVALIDARG),
        }
    }
}
