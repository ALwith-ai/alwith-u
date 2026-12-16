use super::{ActiveEventLoop, Event, EventLoopRunner, WindowEvent};
use crate::Window;
use std::{ptr, rc::Rc};
use windows_sys::Win32::System::Threading::GetCurrentThreadId;
use windows_sys::Win32::UI::WindowsAndMessaging::{CreateWindowExW, WS_CHILD};
use winit_core::window::{Window as _, WindowAttributes};

#[test]
fn child_focus_preserves_window_focus_until_deactivation() {
    // A synchronous message sequence needs no pump or second process-wide event loop.
    let runner = Rc::new(EventLoopRunner::new(unsafe { GetCurrentThreadId() }, ptr::null_mut()));
    let target = ActiveEventLoop::from_ref(&runner);
    let create =
        || Window::new(target, WindowAttributes::default().with_visible(false)).expect("create hidden Win32 window");
    let host = create();
    let other = create();
    // SAFETY: The host owns this child, and both live on the test thread.
    let child = unsafe {
        CreateWindowExW(
            0,
            windows_sys::core::w!("STATIC"),
            ptr::null(),
            WS_CHILD,
            0,
            0,
            1,
            1,
            host.hwnd(),
            ptr::null_mut(),
            ptr::null_mut(),
            ptr::null(),
        )
    };
    assert!(!child.is_null());
    let focus = |handle| {
        use windows_sys::Win32::UI::Input::KeyboardAndMouse::{GetFocus, SetFocus};
        // SAFETY: All handles belong to the test thread and remain live until the test ends.
        unsafe {
            SetFocus(handle);
            assert_eq!(GetFocus(), handle);
        }
    };
    // Hidden test windows do not get non-client activation from the desktop.
    let activate = |active: bool| {
        use windows_sys::Win32::UI::WindowsAndMessaging::{SendMessageW, WM_NCACTIVATE};
        // SAFETY: The host is live and both arguments are scalar values.
        unsafe { SendMessageW(host.hwnd(), WM_NCACTIVATE, active as usize, 0) };
    };
    focus(host.hwnd());
    activate(true);
    assert!(host.has_focus());
    focus(child);
    assert!(host.has_focus(), "keyboard focus entered the embedded webview");
    activate(false);
    assert!(!host.has_focus());
    activate(true);
    assert!(host.has_focus());
    focus(host.hwnd());
    focus(other.hwnd());
    assert!(!host.has_focus());

    let changes: Vec<_> = runner
        .event_buffer
        .borrow()
        .iter()
        .filter_map(|event| match event {
            Event::Window { window_id, event: WindowEvent::Focused(value) }
                if window_id.into_raw() == host.hwnd() as usize =>
            {
                Some(*value)
            }
            _ => None,
        })
        .collect();
    assert_eq!(changes, [true, false, true, false]);
}
