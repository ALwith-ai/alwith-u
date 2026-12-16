#[test]
fn resize_forwards_signed_screen_coordinates() {
  let (window, child) = ResizeWindow::new(-400, -300, true);
  let point = LPARAM(((-275i16 as u16 as u32) | ((-298i16 as u16 as u32) << 16)) as isize);
  let mut message = MSG::default();
  unsafe {
    SendMessageW(child, WM_NCLBUTTONDOWN, Some(WPARAM(HTTOP as usize)), Some(point));
    assert!(PeekMessageW(
      &mut message,
      Some(window.0),
      WM_NCLBUTTONDOWN,
      WM_NCLBUTTONDOWN,
      PM_REMOVE,
    ).as_bool());
  }
  assert_eq!(message.wParam.0, HTTOP as usize);
  assert_eq!(message.lParam.0, point.0);
}
