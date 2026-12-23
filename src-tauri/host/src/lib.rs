//! ALwith U as a library, for Chromium's sandbox on Windows.
//!
//! Chromium's Windows sandbox is brokered by the executable, and since Chromium 138 only an
//! executable built with Chromium's own toolchain can create the broker. CEF ships that
//! executable as `bootstrap.exe`: it loads the library named after itself and calls the
//! `RunWinMain` exported here, passing the sandbox information the runtime hands to CEF.
//!
//! A Windows installation is therefore `alwith-u.exe`, a copy of `bootstrap.exe` carrying the
//! application's icon and version, beside this library as `alwith-u.dll`.
//! `scripts/windows-sandbox-host.ts` assembles the pair before the installer is built. The
//! application's own executable still exists for development; started from it, the application
//! has no broker and runs unsandboxed.
tauri_runtime_cef::windows_bootstrap_entry!(alwith_u_lib::run);
