use super::{ActiveEventLoop, EventLoop, PlatformSpecificEventLoopAttributes};
use crate::Window;
use windows_sys::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_USE_IMMERSIVE_DARK_MODE};
use windows_sys::Win32::UI::WindowsAndMessaging::{SendMessageW, WM_SETTINGCHANGE};
use winit_core::window::{Theme, Window as _, WindowAttributes};

fn assert_theme(window: &Window, expected: Theme) {
    assert_eq!(window.theme(), Some(expected));
    if crate::util::WIN10_BUILD_VERSION.is_some_and(|build| build >= 22000) {
        let mut dark = 0i32;
        // SAFETY: This is our live HWND and the output buffer holds a Win32 BOOL.
        let result = unsafe {
            DwmGetWindowAttribute(
                window.hwnd(),
                DWMWA_USE_IMMERSIVE_DARK_MODE as u32,
                (&mut dark as *mut i32).cast(),
                std::mem::size_of_val(&dark) as u32,
            )
        };
        assert_eq!(result, 0, "failed to query DWM dark mode");
        assert_eq!(dark != 0, expected == Theme::Dark);
    }
}

#[test]
fn setting_change_honors_runtime_theme_and_release() {
    let mut attributes = PlatformSpecificEventLoopAttributes { any_thread: true, ..Default::default() };
    let event_loop = EventLoop::new(&mut attributes).expect("create Win32 event loop");
    let target = ActiveEventLoop::from_ref(&event_loop.runner);
    let create = |theme| {
        Window::new(target, WindowAttributes::default().with_visible(false).with_theme(theme))
            .expect("create hidden Win32 window")
    };
    let following = create(None);
    let system = following.theme().expect("system theme");
    let pinned = if system == Theme::Light { Theme::Dark } else { Theme::Light };
    let notify = |window: &Window| {
        // SAFETY: The HWND belongs to this test thread and the string lives through SendMessageW.
        unsafe {
            SendMessageW(
                window.hwnd(),
                WM_SETTINGCHANGE,
                0,
                windows_sys::core::w!("ImmersiveColorSet") as isize,
            );
        }
    };

    for initial in [None, Some(pinned)] {
        let window = create(initial);
        window.set_theme(Some(pinned));
        assert_theme(&window, pinned);
        notify(&window);
        assert_theme(&window, pinned);
        assert_eq!(following.theme(), Some(system));
        window.set_theme(None);
        notify(&window);
        assert_theme(&window, system);
    }
}
