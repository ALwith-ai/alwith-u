use super::*;
use windows::{
  Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DestroyWindow, HWND_MESSAGE, MSG, PM_REMOVE, PeekMessageW,
  },
  core::w,
};

#[test]
fn packs_signed_screen_coordinates_by_value() {
  for (left, top) in [(-1920, 44), (1024, -900), (-1, -1), (32767, -32768), (0, 0)] {
    let packed = screen_point(POINT { x: left, y: top }).0;
    assert_eq!(packed as i16 as i32, left);
    assert_eq!((packed >> 16) as i16 as i32, top);
    assert_eq!(packed >> 32, 0);
  }
}

#[test]
fn aborted_move_does_not_block_another_move_or_resize() -> windows::core::Result<()> {
  let hwnd = unsafe {
    CreateWindowExW(
      Default::default(), w!("STATIC"), w!(""), Default::default(), 0, 0, 0, 0,
      Some(HWND_MESSAGE), None, None, None,
    )?
  };
  let next_hit = || {
    let mut message = MSG::default();
    unsafe {
      PeekMessageW(&mut message, Some(hwnd), WM_NCLBUTTONDOWN, WM_NCLBUTTONDOWN, PM_REMOVE)
        .as_bool()
        .then_some(message.wParam.0 as u32)
    }
  };
  handoff(hwnd, None, false)?;
  assert_eq!(next_hit(), None);
  for _ in 0..100 {
    handoff(hwnd, None, true)?;
    assert_eq!(next_hit(), Some(HTCAPTION));
    assert_eq!(next_hit(), None);
  }
  for (direction, expected) in [
    (Some(ResizeDirection::East), HTRIGHT),
    (Some(ResizeDirection::North), HTTOP),
    (Some(ResizeDirection::NorthEast), HTTOPRIGHT),
    (Some(ResizeDirection::NorthWest), HTTOPLEFT),
    (Some(ResizeDirection::South), HTBOTTOM),
    (Some(ResizeDirection::SouthEast), HTBOTTOMRIGHT),
    (Some(ResizeDirection::SouthWest), HTBOTTOMLEFT),
    (Some(ResizeDirection::West), HTLEFT),
    (None, HTCAPTION),
  ] {
    handoff(hwnd, direction, true)?;
    assert_eq!(next_hit(), Some(expected));
    assert_eq!(next_hit(), None);
  }
  unsafe { DestroyWindow(hwnd)? };
  assert!(handoff(hwnd, None, true).is_err());
  Ok(())
}
