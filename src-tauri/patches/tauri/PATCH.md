# macOS coordinated relaunch

The asynchronous restart request can be deferred by the host. Only an accepted
restart arms the relaunch, so a cancelled save prompt cannot turn a later quit
into a restart. The synchronous restart API retains its non-cancellable behavior.

For an application bundle, a detached helper waits for the original PID to exit
before opening the cached installation path through LaunchServices. Opening a
second instance while the pinned Dock tile is still in use leaves two icons.
Keep the wait and normal launch together when rebasing this patch.

# macOS mixed-scale window moves

Two displays can cover the same physical desktop point when their backing
scales differ. For a physical move within the current display, resolve the
point using that display's scale before dispatch to Wry or CEF. Otherwise
the first matching display can take the window partway through a move.
Explicit logical positions and moves outside the current display keep their
existing destination semantics. Remove this patch when both runtimes use
the current display to break ties.

# Windows move and resize handoff

On Windows `Window::start_dragging` and `Window::start_resize_dragging` share a
stateless handoff on the HWND owner thread. Both winit-win32 0.31.0-beta.5 and
tao 0.38.0 latch a per-window flag before posting `WM_NCLBUTTONDOWN`. If the
button has already been released, Windows can send `SC_MOVE` without ever
entering a move loop, so there is no `WM_EXITSIZEMOVE` to clear that flag.
Check the physical primary button on the UI thread, leave unrelated capture
alone and post signed screen coordinates by value. A successful post is not
evidence that the window moved. No later request depends on its completion.
Drop this override when both backends handle aborted moves and resizes and
pack the message coordinates correctly.

# Primary webview identity patch

Base: the published `tauri` 3.0.0-alpha.7 crate, SHA-256
`a4104989823da7b2b452b7f12d5e0d538c21290c44696b534423fd1ecc3a9b51`.
The compiled sources, manifest, build script, permissions, mobile sources, README
and license notices are retained. Registry metadata and the upstream development
lockfile are omitted; the application owns dependency resolution.

Change: `Manager::get_webview_window`, `Manager::webview_windows` and the
`WebviewWindow` command argument (`src/lib.rs`, `src/webview/webview_window.rs`)
take a window's own webview to be the one whose label is the window's, where
upstream requires the window to hold no other webview. A window that embeds
further webviews, as the browser's tabs are, keeps its `WebviewWindow`.

Change: the `specta` feature no longer implements `specta::function::FunctionArg`
for `State`, `AppHandle`, `Window`, `Webview` and `WebviewWindow` (`src/lib.rs`).
specta 2.0.0-rc.29 deprecates that trait and nothing reads it: `tauri3-specta`
recognises injected command arguments itself.

Removal: when upstream takes the same change on its `v3` line and publishes it,
drop this directory and its `[patch.crates-io]` entry.

## Rebase onto 3.0.0-alpha.7 — 2026-12-14

The snapshot moved from 3.0.0-alpha.6 by a three-way merge of each locally changed
file, with no conflicts. Upstream rewrote the `std::sync` import in `src/app.rs`;
the `atomic` module the close-request change needs was added back by hand.

Verified: `cargo check --features dev-backends` and `cargo test --features dev-backends`
(318 passed, 1 ignored) from `src-tauri`. The application was not launched.

## Windows drag contract tests

Run from the repository root on Windows x64. The dedicated target avoids the
unpublished fixtures required by Tauri's full unit suite.

```sh
cargo test --manifest-path src-tauri/patches/tauri/Cargo.toml --test windows_drag
cargo test --manifest-path src-tauri/patches/tauri-runtime-wry/Cargo.toml --lib resize_forwards_signed_screen_coordinates
```
