# rfd 0.18 for Tauri 3.0.0-alpha.7

Base: the published `tauri-plugin-dialog` 3.0.0-alpha.4 crate. Sources, permissions, mobile
sources, README and license notices are retained. Registry metadata and the upstream
development lockfile are omitted; the application owns dependency resolution.

Change: `rfd` 0.16 becomes 0.18 in `Cargo.toml` and `Cargo.toml.orig`, and the `xdg-portal` feature no
longer enables `rfd/tokio`, which rfd 0.18 removed. Nothing else differs.

rfd 0.16 and the gtk 0.19 that Tauri 3.0.0-alpha.7 uses both declare `links = "gtk-3"`, so Cargo
cannot resolve the published plugin beside that Tauri on any platform. rfd 0.18 uses gtk 0.19.

Removal: [tauri-apps/plugins-workspace#3863](https://github.com/tauri-apps/plugins-workspace/pull/3863)
makes the same change. When a release contains it, drop this directory and its
`[patch.crates-io]` entry.
