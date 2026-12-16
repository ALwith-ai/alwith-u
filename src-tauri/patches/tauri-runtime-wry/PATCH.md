# Windows resize coordinates

Forward the resize child's original `WM_NCLBUTTONDOWN` screen coordinates to
the parent by value. Remove this change once upstream preserves the packed
coordinates in `resize_forwards_signed_screen_coordinates`.

# Mixed-DPI desktop position compatibility

Base: crates.io `tauri-runtime-wry` 3.0.0-alpha.7, SHA-256
`c2b5fc2b353eb6a21f1a4776d4a94a2c0d2c615e50ec7e522bde3a8dc1e29b99`, moved from 3.0.0-alpha.6 on 2026-12-14 by a three-way merge of `src/lib.rs` with no conflicts. Preserve upstream licenses.

On macOS, convert requested physical desktop positions using the destination monitor before passing logical coordinates to Tao. Otherwise restoring a 1x-display position from a 2x display halves the position. This matches the CEF adapter contract.

Regression: `scripts/test-runtime-window-geometry.ts` in the application, run against a Wry candidate with two different-DPI displays. Remove this snapshot when the corresponding upstream release passes the same test.
