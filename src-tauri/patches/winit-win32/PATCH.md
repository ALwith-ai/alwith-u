# Window focus on Windows

Based on the published `winit-win32` 0.31.0-beta.5 crate, SHA-256
`7c8924ba3b0511fd806238a77b92f01e634f35639f0a60d2077eb3cf588996da`.

`WM_KILLFOCUS` names the next keyboard target. When that target is a child
of the host, the webview still belongs to the active window. Keep the host's
focus state and let `WM_NCACTIVATE` report activation changes while the child
has keyboard focus. Both `has_focus()` and `WindowEvent::Focused` use this state.

Run the regression on Windows from the application root.

```sh
cargo test --manifest-path src-tauri/patches/winit-win32/Cargo.toml --lib
```

Remove the override once upstream passes
`child_focus_preserves_window_focus_until_deactivation`.
