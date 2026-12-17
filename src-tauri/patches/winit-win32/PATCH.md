# Runtime theme changes on Windows

Based on the published `winit-win32` 0.31.0-beta.5 crate, SHA-256
`7c8924ba3b0511fd806238a77b92f01e634f35639f0a60d2077eb3cf588996da`.

`Window::set_theme` updates the theme preference before applying the native
theme. The Win32 handler reads this preference on `WM_SETTINGCHANGE`. Keeping
the creation-time value lets a system notification replace a subsequently
pinned dark theme, or prevents a window from following the system again.
The preference must be updated even when the requested color scheme already
matches the current one.

Run the regression on Windows from the application root.

```sh
cargo test --manifest-path src-tauri/patches/winit-win32/Cargo.toml --lib
```

Remove the override once upstream preserves runtime theme preferences and
passes `setting_change_honors_runtime_theme_and_release`.
