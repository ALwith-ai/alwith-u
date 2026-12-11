//! Retained main-window close behavior shared by both macOS backends.
use std::{
    cell::RefCell,
    sync::atomic::{AtomicBool, Ordering},
};

use objc2::{rc::Retained, runtime::AnyObject};
use objc2_app_kit::{
    NSWindow, NSWindowDidEnterFullScreenNotification, NSWindowDidExitFullScreenNotification,
    NSWindowWillEnterFullScreenNotification, NSWindowWillExitFullScreenNotification,
};
use objc2_foundation::{NSNotificationCenter, NSOperationQueue};
use tauri::Emitter;

static HIDE_PENDING: AtomicBool = AtomicBool::new(false);
static EXIT_PENDING: AtomicBool = AtomicBool::new(false);
static TRANSITIONING: AtomicBool = AtomicBool::new(false);

thread_local! {
    // The main window and its observers live until application exit.
    static OBSERVERS: RefCell<Vec<Retained<AnyObject>>> = const { RefCell::new(Vec::new()) };
}

pub(super) fn cancel_hide() {
    // Reopening keeps the window visible without undoing the requested fullscreen exit.
    HIDE_PENDING.store(false, Ordering::SeqCst);
}

fn complete_transition(window: &tauri::WebviewWindow) -> tauri::Result<()> {
    // Notify shared chrome only after AppKit and the runtime's delegate have
    // both finished updating their state. Geometry uses physical pixels.
    window.emit_to(window.label(), "tauri://resize", window.inner_size()?)?;
    if !TRANSITIONING.load(Ordering::SeqCst)
        && (EXIT_PENDING.swap(false, Ordering::SeqCst) || HIDE_PENDING.load(Ordering::SeqCst))
    {
        if window.is_fullscreen()? {
            window.set_fullscreen(false)?;
        } else if HIDE_PENDING.swap(false, Ordering::SeqCst) {
            super::hide_now(window)?;
        }
    }
    Ok(())
}

pub(super) fn observe(window: &tauri::WebviewWindow) -> tauri::Result<()> {
    let pointer = window.ns_window()?;
    // SAFETY: setup runs on the main thread and the retained main window is live.
    let native = unsafe { &*pointer.cast::<NSWindow>() };
    let center = NSNotificationCenter::defaultCenter();
    let notifications = unsafe {
        [
            (NSWindowWillEnterFullScreenNotification, true),
            (NSWindowWillExitFullScreenNotification, true),
            (NSWindowDidEnterFullScreenNotification, false),
            (NSWindowDidExitFullScreenNotification, false),
        ]
    };
    for (name, transitioning) in notifications {
        let window = window.clone();
        let callback =
            block2::RcBlock::new(move |_notification: std::ptr::NonNull<objc2_foundation::NSNotification>| {
                TRANSITIONING.store(transitioning, Ordering::SeqCst);
                if !transitioning {
                    let window = window.clone();
                    let complete = block2::RcBlock::new(move || {
                        if let Err(error) = complete_transition(&window) {
                            log::error!("Cannot complete main-window fullscreen transition: {error}");
                        }
                    });
                    // Never toggle fullscreen inside its completion notification: AppKit
                    // can still reject it. Queue work on the next main run-loop turn.
                    unsafe { NSOperationQueue::mainQueue().addOperationWithBlock(&complete) };
                }
            });
        // SAFETY: notifications are restricted to this live window and delivered on its UI thread.
        let observer =
            unsafe { center.addObserverForName_object_queue_usingBlock(Some(name), Some(native), None, &callback) };
        OBSERVERS.with_borrow_mut(|observers| observers.push(observer.into()));
    }
    Ok(())
}

pub(super) fn hide(window: &tauri::WebviewWindow) -> tauri::Result<()> {
    // Do not orderOut a fullscreen window: its Space remains visible as a black screen.
    // set_fullscreen is asynchronous on both backends; DidExit is the completion boundary.
    if TRANSITIONING.load(Ordering::SeqCst) {
        EXIT_PENDING.store(true, Ordering::SeqCst);
        HIDE_PENDING.store(true, Ordering::SeqCst);
        return Ok(());
    }
    if window.is_fullscreen()? {
        HIDE_PENDING.store(true, Ordering::SeqCst);
        if let Err(error) = window.set_fullscreen(false) {
            cancel_hide();
            return Err(error);
        }
        Ok(())
    } else {
        cancel_hide();
        super::hide_now(window)
    }
}
