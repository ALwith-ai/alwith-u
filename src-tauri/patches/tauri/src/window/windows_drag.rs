use crate::{Manager, Runtime, Window};
use tauri_runtime::ResizeDirection;
use windows::Win32::{
  Foundation::{HWND, LPARAM, POINT, WPARAM},
  UI::{
    Input::KeyboardAndMouse::{GetAsyncKeyState, GetCapture, ReleaseCapture, VK_LBUTTON, VK_RBUTTON},
    WindowsAndMessaging::{
      GetCursorPos, GetSystemMetrics, HTBOTTOM, HTBOTTOMLEFT, HTBOTTOMRIGHT, HTCAPTION, HTLEFT,
      HTRIGHT, HTTOP, HTTOPLEFT, HTTOPRIGHT, IsChild, PostMessageW, SM_SWAPBUTTON, WM_NCLBUTTONDOWN,
    },
  },
};

pub(super) fn start<R: Runtime>(
  window: &Window<R>,
  direction: Option<ResizeDirection>,
) -> crate::Result<()> {
  let target = window.clone();
  window.run_on_main_thread_blocking(move || {
    let hwnd = target.hwnd()?;
    let primary = if unsafe { GetSystemMetrics(SM_SWAPBUTTON) } != 0 {
      VK_RBUTTON
    } else {
      VK_LBUTTON
    };
    let pressed = unsafe { GetAsyncKeyState(primary.0.into()) } < 0;
    handoff(hwnd, direction, pressed).map_err(std::io::Error::from)?;
    Ok(())
  })?
}

fn handoff(
  hwnd: HWND,
  direction: Option<ResizeDirection>,
  pressed: bool,
) -> windows::core::Result<()> {
  if !pressed {
    return Ok(());
  }
  let hit = match direction {
    None => HTCAPTION,
    Some(ResizeDirection::East) => HTRIGHT,
    Some(ResizeDirection::North) => HTTOP,
    Some(ResizeDirection::NorthEast) => HTTOPRIGHT,
    Some(ResizeDirection::NorthWest) => HTTOPLEFT,
    Some(ResizeDirection::South) => HTBOTTOM,
    Some(ResizeDirection::SouthEast) => HTBOTTOMRIGHT,
    Some(ResizeDirection::SouthWest) => HTBOTTOMLEFT,
    Some(ResizeDirection::West) => HTLEFT,
  };
  unsafe {
    let capture = GetCapture();
    if !capture.is_invalid() && capture != hwnd && !IsChild(hwnd, capture).as_bool() {
      return Ok(());
    }
    let mut point = POINT::default();
    GetCursorPos(&mut point)?;
    if !capture.is_invalid() {
      ReleaseCapture()?;
    }
    PostMessageW(Some(hwnd), WM_NCLBUTTONDOWN, WPARAM(hit as usize), screen_point(point))
  }
}

fn screen_point(point: POINT) -> LPARAM {
  LPARAM(((point.x as u16 as u32) | ((point.y as u16 as u32) << 16)) as isize)
}

#[cfg(test)]
#[path = "__tests__/windows_drag.rs"]
mod tests;
