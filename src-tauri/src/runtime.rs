//! Application-owned Runtime connection. The shared SDK owns framing, request correlation,
//! journal refill and process shutdown; each webview receives only its own request replies.
use alwith_api::{ClientEvent, ResponseError, RuntimeClient, process::HideConsoleExt};
use alwith_mobile::MobileExt;
use serde::Deserialize;
use serde_json::{Value, json};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{
    Arc, Mutex,
    atomic::{AtomicBool, Ordering},
};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, State, WebviewWindow};
use tauri_specta::Event;

const READY_TIMEOUT: Duration = Duration::from_secs(20);
const REPLACEMENT_GRACE: Duration = Duration::from_secs(3);
const EXIT_WATCHDOG_TIMEOUT: Duration = Duration::from_secs(10);

#[derive(Default)]
pub struct RuntimeState {
    connections: Mutex<HashMap<String, String>>,
    pub mobile_actions: Mutex<crate::mobile::RuntimeActions>,
    pub admission: tokio::sync::Mutex<()>,
    client: Mutex<Option<RuntimeConnection>>,
    closing_client: Mutex<Option<RuntimeConnection>>,
    starting: tokio::sync::Mutex<()>,
    initializations: Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>,
    closing: AtomicBool,
    shutdown_complete: AtomicBool,
    exit_ready: AtomicBool,
    close_signal: tokio::sync::Notify,
}

#[derive(Clone)]
struct RuntimeConnection {
    client: Arc<RuntimeClient>,
    identity: String,
}

impl RuntimeConnection {
    fn new(client: Arc<RuntimeClient>) -> Self {
        Self { client, identity: uuid::Uuid::new_v4().to_string() }
    }
}

impl RuntimeState {
    /// Webview reloads can overlap while the first ACP handshake is still in flight.
    /// Only serialize admission: Runtime retains the initialization result and owns the process.
    async fn initialize_guard(&self, request: &Request) -> Option<tokio::sync::OwnedMutexGuard<()>> {
        let agent_id = initialization_agent(request)?;
        let lock = self.initializations.lock().unwrap().entry(agent_id.into()).or_default().clone();
        Some(lock.lock_owned().await)
    }

    pub fn is_closing(&self) -> bool {
        self.closing.load(Ordering::Acquire)
    }

    pub fn current(&self) -> Result<Arc<RuntimeClient>, String> {
        if self.is_closing() {
            return Err("Application is closing".into());
        }
        let client = self
            .client
            .lock()
            .unwrap()
            .as_ref()
            .map(|connection| Arc::clone(&connection.client))
            .ok_or("alwith-runtime is not running")?;
        if let Some(reason) = client.closed() {
            return Err(reason);
        }
        Ok(client)
    }

    fn owns(&self, client: &Arc<RuntimeClient>) -> bool {
        self.client.lock().unwrap().as_ref().is_some_and(|current| Arc::ptr_eq(&current.client, client))
    }

    pub fn identity(&self, client: &Arc<RuntimeClient>) -> Result<String, String> {
        self.client
            .lock()
            .unwrap()
            .as_ref()
            .filter(|connection| Arc::ptr_eq(&connection.client, client))
            .map(|connection| connection.identity.clone())
            .ok_or_else(|| {
                if self.is_closing() { "Application is closing" } else { "Runtime instance replaced" }.into()
            })
    }

    fn begin_shutdown(&self) -> bool {
        if self.closing.swap(true, Ordering::AcqRel) {
            return false;
        }
        self.close_signal.notify_waiters();
        crate::diagnostics::runtime_lifecycle("shutdown_requested", None);
        true
    }

    async fn shutdown(&self, deadline: Instant) {
        let _starting = self.starting.lock().await;
        let connection = {
            let mut active = self.client.lock().unwrap();
            let mut closing = self.closing_client.lock().unwrap();
            let connection = active.take();
            *closing = connection.clone();
            connection
        };
        if let Some(connection) = connection {
            crate::diagnostics::runtime_lifecycle("shutdown_requested", Some(&connection.identity));
            // The SDK accepts a relative grace period. Startup may have consumed part of it.
            connection.client.close(deadline.saturating_duration_since(Instant::now())).await;
            self.closing_client.lock().unwrap().take();
        }
        self.shutdown_complete.store(true, Ordering::Release);
        log::info!("Runtime shutdown complete");
        crate::diagnostics::runtime_lifecycle("shutdown_complete", None);
    }

    /// Take each handle once, including an in-flight graceful close.
    fn kill_remaining(&self, kill: impl Fn(&RuntimeClient)) {
        let (active, closing) = {
            let mut active = self.client.lock().unwrap();
            let mut closing = self.closing_client.lock().unwrap();
            (active.take(), closing.take())
        };
        for client in active.into_iter().chain(closing) {
            kill(&client.client);
            crate::diagnostics::runtime_lifecycle("native_exit", Some(&client.identity));
            log::warn!("Native termination bypassed graceful Runtime shutdown");
        }
    }

    fn finish_exit(&self, graceful: bool, kill: impl Fn(&RuntimeClient), exit: impl FnOnce()) {
        if !graceful {
            log::error!("Application shutdown failed or timed out; forcing exit");
            if !self.shutdown_complete.load(Ordering::Acquire) {
                self.kill_remaining(kill);
            }
        }
        self.exit_ready.store(true, Ordering::Release);
        exit();
    }
}

/// The chat plugin reaches the Runtime and orders provider changes with U's session admission.
pub struct ChatRuntime;
impl alwith_chat::RuntimeAccess for ChatRuntime {
    fn current(&self, app: &AppHandle) -> Result<Arc<RuntimeClient>, String> {
        app.state::<RuntimeState>().current()
    }
    fn admission<'a>(&'a self, app: &'a AppHandle) -> &'a tokio::sync::Mutex<()> {
        &app.state::<RuntimeState>().inner().admission
    }
}

/// Keep the native event loop alive while IPC replies and Runtime shutdown drain.
/// Blocking this thread can strand a Tokio worker waiting for a WebKit response.
pub fn prevent_exit(app: &AppHandle, code: Option<i32>) -> bool {
    let state = app.state::<RuntimeState>();
    if state.exit_ready.load(Ordering::Acquire) {
        return false;
    }
    if state.begin_shutdown() {
        let deadline = Instant::now() + EXIT_WATCHDOG_TIMEOUT;
        let handle = app.clone();
        let completion = exit_watchdog(deadline, move |graceful| {
            let state = handle.state::<RuntimeState>();
            state.finish_exit(graceful, RuntimeClient::kill, || handle.exit(code.unwrap_or(0)));
        });
        crate::drive::begin_shutdown(app);
        let runtime = app.clone();
        let drive = app.clone();
        let modules = app.clone();
        tauri::async_runtime::spawn(coordinate_shutdown(
            async move { runtime.state::<RuntimeState>().shutdown(deadline).await },
            async move { crate::drive::shutdown(&drive).await },
            async move { shutdown_modules(&modules).await },
            completion,
        ));
    }
    true
}

/// Native termination can bypass ExitRequested. Never re-enter a stalled cleanup.
pub fn native_exit(app: &AppHandle) {
    let state = app.state::<RuntimeState>();
    state.kill_remaining(RuntimeClient::kill);
    if !state.is_closing() {
        let app = app.clone();
        bounded_native_exit(EXIT_WATCHDOG_TIMEOUT, move || {
            if let Err(error) = app.state::<alwith_computer::Computer>().kill_on_exit() {
                log::error!("Computer driver kill failed: {error}");
            }
            crate::power::sync(&app, false);
        });
    }
}

fn bounded_native_exit(timeout: Duration, cleanup: impl FnOnce() + Send + 'static) {
    let (done, wait) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        cleanup();
        let _ = done.send(());
    });
    if let Err(error) = wait.recv_timeout(timeout) {
        log::warn!("Native exit cleanup did not complete: {error}");
    }
}

/// Only this thread dispatches exit. It remains runnable if a native call blocks Tokio.
/// Losing the sender (including a panicking cleanup task) also triggers the fallback.
fn exit_watchdog(deadline: Instant, dispatch: impl FnOnce(bool) + Send + 'static) -> std::sync::mpsc::Sender<()> {
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let graceful = rx.recv_timeout(deadline.saturating_duration_since(Instant::now())).is_ok();
        drop(rx);
        dispatch(graceful);
    });
    tx
}

/// Runtime admission and Drive requests are already closed. Mobile cancels outstanding
/// host requests on transport stop. Enterprise closes its local handle without logging out.
/// Spawn independent tasks so a failing module cannot cancel the Runtime shutdown handshake.
async fn coordinate_shutdown(
    runtime: impl Future<Output = ()> + Send + 'static, drive: impl Future<Output = ()> + Send + 'static,
    modules: impl Future<Output = ()> + Send + 'static, completion: std::sync::mpsc::Sender<()>,
) {
    let (runtime, drive, modules) = tokio::join!(
        tokio::spawn(shutdown_stage("Runtime", runtime)),
        tokio::spawn(shutdown_stage("Drive", drive)),
        tokio::spawn(modules),
    );
    let mut completed = true;
    for (name, result) in [("Runtime", runtime), ("Drive", drive), ("Application modules", modules)] {
        if let Err(error) = result {
            log::error!("{name} shutdown task failed: {error}");
            completed = false;
        }
    }
    if completed {
        let _ = completion.send(());
    }
}

async fn shutdown_stage(name: &str, stop: impl Future<Output = ()>) {
    let started = Instant::now();
    log::info!("Stopping {name} before exit");
    stop.await;
    log::info!("{name} shutdown completed in {:?}", started.elapsed());
}

async fn shutdown_modules(app: &AppHandle) {
    tokio::join!(
        blocking_stage("Computer", app, |app| {
            // Gateway revocation enters synchronous native code before the first await.
            let computer = app.state::<alwith_computer::Computer>();
            if let Err(error) = tauri::async_runtime::block_on(computer.shutdown()) {
                log::error!("Computer shutdown failed: {error}");
            }
            computer.kill_on_exit()
        }),
        blocking_stage("Voice", app, alwith_voice::shutdown),
        blocking_stage("Gamepad", app, alwith_gamepad::shutdown),
        blocking_stage("Device", app, alwith_device::shutdown_host),
        blocking_cleanup("Power", {
            let app = app.clone();
            move || crate::power::sync(&app, false)
        }),
        shutdown_stage("Mobile", async {
            if let Err(error) = app.mobile().shutdown().await {
                log::error!("Mobile shutdown failed: {error}");
            }
        }),
        shutdown_stage("Enterprise", async {
            if let Err(error) = app.state::<crate::enterprise::Enterprise>().close().await {
                log::error!("Enterprise shutdown failed: {error}");
            }
        }),
    );
}

async fn blocking_stage<E: std::fmt::Display>(
    name: &'static str, app: &AppHandle, stop: impl FnOnce(&AppHandle) -> Result<(), E> + Send + 'static,
) {
    let app = app.clone();
    blocking_cleanup(name, move || {
        if let Err(error) = stop(&app) {
            log::error!("{name} shutdown failed: {error}");
        }
    })
    .await;
}

async fn blocking_cleanup(name: &str, cleanup: impl FnOnce() + Send + 'static) {
    shutdown_stage(name, async {
        if let Err(error) = tauri::async_runtime::spawn_blocking(cleanup).await {
            log::error!("{name} shutdown task failed: {error}");
        }
    })
    .await;
}

pub(crate) fn sidecar_path(name: &str) -> Result<PathBuf, String> {
    let exe = std::env::current_exe().map_err(|error| error.to_string())?;
    let directory = exe.parent().ok_or("executable has no parent directory")?;
    let file = if cfg!(windows) { format!("{name}.exe") } else { name.to_string() };
    let path = directory.join(file);
    if !path.is_file() {
        return Err(format!("sidecar {name} missing at {}", path.display()));
    }
    Ok(path)
}

/// Read the same bundled executable used by the Runtime, not the ACP adapter's package version.
#[tauri::command]
pub async fn codex_version() -> Result<String, String> {
    let mut command = tokio::process::Command::new(sidecar_path("codex")?);
    command.arg("--version").kill_on_drop(true).hide_console();
    let output = tokio::time::timeout(Duration::from_secs(5), command.output())
        .await
        .map_err(|_| "Codex version check timed out")?
        .map_err(|error| error.to_string())?;
    if !output.status.success() {
        return Err(format!("Codex version check failed: {}", output.status));
    }
    let stdout = String::from_utf8(output.stdout).map_err(|error| error.to_string())?;
    stdout
        .trim()
        .strip_prefix("codex-cli ")
        .filter(|version| !version.is_empty())
        .map(str::to_owned)
        .ok_or_else(|| "Unexpected Codex version output".into())
}

fn engines_table(app: &AppHandle, native_network_endpoint: Option<&str>) -> Result<String, String> {
    #[cfg(debug_assertions)]
    let resources = {
        let _ = app;
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources")
    };
    #[cfg(not(debug_assertions))]
    let resources = app.path().resource_dir().map_err(|error| error.to_string())?;
    // The chat engine was staged with its own manifest: how the Runtime starts it belongs to the engine.
    let adapter = resources.join("adapter");
    let engine = alwith_api::engine_from_manifest(
        &adapter.join("engine.json"),
        &[
            ("bun", &sidecar_path("bun")?),
            ("adapter", &adapter.join("codex-acp-v2.mjs")),
            ("codex", &sidecar_path("codex")?),
        ],
    )
    .map_err(|error| error.to_string())?;
    let mut engines = json!({ "codex": engine });
    let history = adapter.join("mobile-history.mjs");
    // Validate this optional engine on first use; its failure must not prevent chat startup.
    engines["u-mobile-history"] = json!({
        "command": sidecar_path("bun")?,
        "args": ["--no-install", history],
        "env": {"ALWITH_HISTORY_CODEX": sidecar_path("codex")?}
    });
    if let Some(endpoint) = native_network_endpoint {
        engines["codex"]["env"]["CODEX_ACP_NATIVE_NETWORK_ENDPOINT"] = json!(endpoint);
    }
    // Development seam: `ALWITH_U_DSH_AGENT` names a dsh-agent entry (`.../dsh-agent/src/main.ts`) run with
    // bundled Bun (`ALWITH_U_BUN` explicitly overrides it). Never discover Desktop's Bun through PATH.
    if let Ok(entry) = std::env::var("ALWITH_U_DSH_AGENT") {
        if !PathBuf::from(&entry).is_file() {
            return Err(format!("ALWITH_U_DSH_AGENT is not a file: {entry}"));
        }
        let bun = match std::env::var_os("ALWITH_U_BUN") {
            Some(path) => {
                let path = PathBuf::from(path);
                if !path.is_absolute() || !path.is_file() {
                    return Err("ALWITH_U_BUN must be an absolute path to a file".into());
                }
                path
            }
            None => sidecar_path("bun")?,
        };
        engines["dsh"] = json!({"command": bun, "args": [entry]});
    }
    Ok(engines.to_string())
}

/// Where the Runtime finds modules (`alwith-module.json` packages): `ALWITH_MODULES_DIR` when set, else this
/// checkout's `node_modules` in development builds. Release builds without the variable load no modules.
fn modules_dir() -> Option<PathBuf> {
    if let Some(dir) = std::env::var_os("ALWITH_MODULES_DIR") {
        return Some(PathBuf::from(dir));
    }
    if cfg!(debug_assertions) {
        return Some(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../node_modules"));
    }
    None
}

#[tauri::command]
pub async fn runtime_start(
    app: AppHandle, window: WebviewWindow, state: State<'_, RuntimeState>, connection_id: String,
) -> Result<(), String> {
    // Native shell smoke tests must never start an agent against the user's home.
    #[cfg(all(feature = "hasgard-testing", debug_assertions))]
    if std::env::var_os("ALWITH_U_CEF_SHELL_TEST").is_some() {
        return Err("Runtime is disabled for the CEF shell smoke test".into());
    }
    if connection_id.is_empty() {
        return Err("Missing connection identity".into());
    }
    state.connections.lock().unwrap().insert(window.label().into(), connection_id);
    let _starting = state.starting.lock().await;
    let closing = state.close_signal.notified();
    tokio::pin!(closing);
    closing.as_mut().enable();
    if state.closing.load(Ordering::Acquire) {
        return Err("Application is closing".into());
    }
    if state.current().is_ok() {
        return Ok(());
    }
    let stale = state.client.lock().unwrap().take();
    if let Some(stale) = stale {
        crate::diagnostics::runtime_lifecycle("replacing", Some(&stale.identity));
        stale.client.close(REPLACEMENT_GRACE).await;
        crate::power::sync(&app, false);
    }
    let cache = app.path().app_cache_dir().map_err(|error| error.to_string())?;
    let data = app.path().app_data_dir().map_err(|error| error.to_string())?;
    #[cfg(windows)]
    let native_network = alwith_chat::native_network::NativeNetwork::start()
        .await
        .map_err(|error| format!("Cannot start native network transport: {error}"))?;
    #[cfg(windows)]
    let native_network_endpoint = Some(native_network.endpoint());
    #[cfg(not(windows))]
    let native_network_endpoint = None;
    let mut command = tokio::process::Command::new(sidecar_path("alwith-runtime")?);
    let codex_home = crate::codex_home::resolve(&app).map_err(|error| error.to_string())?;
    std::fs::create_dir_all(&codex_home).map_err(|error| error.to_string())?;
    configure_runtime_storage(&mut command, &cache, &data);
    command
        .args(["--listen", "stdio://"])
        .env("CODEX_HOME", codex_home)
        .env("ALWITH_RUNTIME_ENGINES", engines_table(&app, native_network_endpoint)?)
        .env("ALWITH_RUNTIME_PARENT_PID", std::process::id().to_string())
        .env("RUST_LOG", "info")
        .hide_console();
    if let Some(dir) = modules_dir() {
        command.env("ALWITH_MODULES_DIR", dir);
    }
    crate::diagnostics::runtime_lifecycle("starting", None);
    let client = tokio::select! {
        result = tokio::time::timeout(READY_TIMEOUT, RuntimeClient::spawn(command)) => {
            Arc::new(result.map_err(|_| "alwith-runtime did not report ready in time")?.map_err(|error| error.to_string())?)
        }
        _ = closing => return Err("Application closed during Runtime startup".into())
    };
    let mut events = client.events();
    let mobile_actions = state.mobile_actions.lock().unwrap().bind(&client);
    let connection = RuntimeConnection::new(Arc::clone(&client));
    let runtime_identity = connection.identity.clone();
    *state.client.lock().unwrap() = Some(connection);
    crate::diagnostics::runtime_lifecycle("ready", Some(&runtime_identity));
    app.state::<alwith_chat::Providers>().reset().await;
    crate::enterprise::reset(&app);
    // A Runtime serves other devices only once told to; this one has just started.
    let hosting = app.clone();
    tauri::async_runtime::spawn(async move {
        crate::hosting::apply(&hosting, crate::hosting::Moment::RuntimeStarted).await;
    });
    let identity = Arc::downgrade(&client);
    tauri::async_runtime::spawn(async move {
        #[cfg(windows)]
        let _native_network = native_network;
        // Every emit is one script evaluation on the app's main thread. A session replay
        // arrives as thousands of frames within milliseconds; forwarding them one event
        // each stalls the whole app, so a burst is drained here and delivered as one
        // `LINES_EVENT` payload, in order, which the webview folds in a single task.
        'events: while let Some(first) = events.recv().await {
            let mut burst = vec![first];
            while let Ok(event) = events.try_recv() {
                burst.push(event);
            }
            let Some(client) = identity.upgrade() else {
                break;
            };
            let state = app.state::<RuntimeState>();
            if !state.owns(&client) {
                break;
            }
            let mut lines = Vec::with_capacity(burst.len());
            for event in burst {
                if state.is_closing() {
                    break 'events;
                }
                match event {
                    ClientEvent::Closed { reason } => {
                        mobile_actions.lock().unwrap().close(&app);
                        crate::diagnostics::runtime_closed(&reason, &runtime_identity);
                        crate::power::sync(&app, false);
                        #[cfg(feature = "runtime-cef")]
                        if let Some(browser) = app.try_state::<crate::browser_ai::BrowserAi>() {
                            browser.executor.release_all(&app).await;
                        }
                        if let Err(error) = app.state::<alwith_computer::Computer>().release().await {
                            log::error!("Computer cleanup after Runtime exit failed: {error}");
                        }
                        if !lines.is_empty()
                            && let Err(error) = RuntimeLines(std::mem::take(&mut lines)).emit(&app)
                        {
                            log::error!("Cannot emit event: {error}");
                        }
                        log::info!("alwith-runtime exited: {reason}");
                        state.client.lock().unwrap().take();
                        if let Err(error) = (RuntimeExit { code: None, signal: None }).emit(&app) {
                            log::error!("Cannot emit event: {error}");
                        }
                        break 'events;
                    }
                    // Wire diagnostics belong to the native host. Private configuration frames
                    // never enter a webview, including when using an older distributed Runtime.
                    ClientEvent::Runtime(ref event) if crate::mobile::history_event(event) => {}
                    ClientEvent::Runtime(alwith_api::RuntimeEvent::Wire { .. }) => {}
                    ClientEvent::Runtime(alwith_api::RuntimeEvent::Outbound { ref line, .. })
                        if private_request(line) => {}
                    ClientEvent::Runtime(event) => {
                        crate::diagnostics::runtime_event(&event, &runtime_identity);
                        alwith_chat::observe_event(&app, &event);
                        crate::enterprise::observe_event(&app, &event);
                        crate::mobile::publish(&app, &event, &mobile_actions);
                        if matches!(&event, alwith_api::RuntimeEvent::Exit { agent_id } if agent_id == "codex") {
                            #[cfg(feature = "runtime-cef")]
                            if let Some(browser) = app.try_state::<crate::browser_ai::BrowserAi>() {
                                browser.executor.release_all(&app).await;
                            }
                            if let Err(error) = app.state::<alwith_computer::Computer>().release().await {
                                log::error!("Computer cleanup after Codex exit failed: {error}");
                            }
                        }
                        if let alwith_api::RuntimeEvent::RunStates { sessions } = &event {
                            crate::power::sync(
                                &app,
                                crate::power::has_active_tasks(sessions.iter().map(|session| &session.state)),
                            );
                            let running = sessions
                                .iter()
                                .filter(|s| {
                                    matches!(
                                        s.state,
                                        alwith_api::RunState::Running | alwith_api::RunState::RequiresAction
                                    )
                                })
                                .map(|s| s.session_id.clone())
                                .collect();
                            if let Err(error) = app.state::<alwith_computer::Computer>().sync_running(&running) {
                                log::error!("Computer lease update failed: {error}");
                            }
                            #[cfg(feature = "runtime-cef")]
                            if let Some(browser) = app.try_state::<crate::browser_ai::BrowserAi>() {
                                browser.executor.sync_states(&app, sessions).await;
                            }
                        }
                        let retry = matches!(&event, alwith_api::RuntimeEvent::RunStates { .. });
                        if resets_provider_catalog(&event) {
                            app.state::<alwith_chat::Providers>().reset().await;
                        }
                        if retry {
                            alwith_chat::schedule_apply(&app);
                        }
                        let value = serde_json::to_value(event).expect("serialize Runtime event");
                        lines.push(value.to_string());
                    }
                    // The webview SDK performs its own sequence check and reports unrecoverable
                    // gaps to its consumers. Prompt it to reconcile its journal cursor now.
                    ClientEvent::Gap { .. } => {
                        crate::diagnostics::runtime_lifecycle("journal_gap", Some(&runtime_identity));
                        match client.run_states().await {
                            Ok(states) => {
                                crate::power::sync(
                                    &app,
                                    crate::power::has_active_tasks(states.iter().map(|session| &session.state)),
                                );
                                #[cfg(feature = "runtime-cef")]
                                if let Some(browser) = app.try_state::<crate::browser_ai::BrowserAi>() {
                                    browser.executor.sync_states(&app, &states).await;
                                }
                            }
                            Err(error) => log::error!("Cannot reconcile sleep inhibition after Runtime gap: {error}"),
                        }
                        lines.push(json!({"type":"lagged"}).to_string());
                    }
                    ClientEvent::Other(value) => lines.push(value.to_string()),
                }
            }
            if !lines.is_empty()
                && let Err(error) = RuntimeLines(lines).emit(&app)
            {
                crate::diagnostics::runtime_delivery_failed(&error.to_string(), &runtime_identity);
                log::error!("Cannot emit event: {error}");
            }
        }
        if let Some(client) = identity.upgrade()
            && app.state::<RuntimeState>().owns(&client)
        {
            crate::power::sync(&app, false);
        }
    });
    Ok(())
}

/// Independent host processes must not overwrite each other's attention snapshots or process leases.
fn configure_runtime_storage(command: &mut tokio::process::Command, cache: &Path, data: &Path) {
    command
        .env("ALWITH_RUNTIME_JOURNAL", cache.join("runtime/sessions"))
        .env("ALWITH_RUNTIME_ATTENTION", data.join("runtime/attention"));
}

#[derive(Deserialize)]
struct Request {
    id: u64,
    method: String,
    params: Option<Value>,
}

#[tauri::command]
pub async fn runtime_send(
    window: WebviewWindow, state: State<'_, RuntimeState>, line: String, connection_id: String,
) -> Result<(), String> {
    let request: Request = serde_json::from_str(&line).map_err(|error| error.to_string())?;
    let mut diagnostic = crate::diagnostics::RequestTrace::begin(
        &request.method,
        request.params.as_ref(),
        &format!("{connection_id}:{}", request.id),
    );
    diagnostic.connection(&connection_id);
    let result = async {
        let current_connection = || state.connections.lock().unwrap().get(window.label()) == Some(&connection_id);
        if !current_connection() {
            return Err("Window connection replaced".into());
        }
        diagnostic.stage("initialization");
        let _initialization = state.initialize_guard(&request).await;
        if !current_connection() {
            return Err("Window connection replaced".into());
        }
        let client = state.current()?;
        diagnostic.bind(window.label(), state.identity(&client).ok().as_deref());
        // The agent of another machine is that machine's to configure: nothing of this computer's
        // providers or organization applies to what is asked of it.
        if crate::machines::admit(window.label(), request.params.as_ref())? {
            diagnostic.stage("dispatch");
            let outcome = client.request(&request.method, request.params).await;
            diagnostic.finish(&outcome);
            if !current_connection() {
                diagnostic.delivery_failed("Window connection replaced");
                return Err("Window connection replaced".into());
            }
            let response = match outcome {
                Ok(result) => json!({"connectionId":connection_id,"id":request.id,"result":result,"error":null}),
                Err(error) => json!({"connectionId":connection_id,"id":request.id,"error":error}),
            };
            return match RuntimeLines(vec![response.to_string()]).emit(&window) {
                Ok(()) => {
                    diagnostic.stage("delivery");
                    Ok(())
                }
                Err(error) => {
                    diagnostic.delivery_failed(&error.to_string());
                    Err(error.to_string())
                }
            };
        }
        let lifecycle = is_admission(&request)
            || alwith_chat::requires_admission(window.app_handle(), &request.method, request.params.as_ref())
                .map_err(|error| error.message)?
            || matches!(request.method.as_str(), "sessionNew")
            || (request.method == "acpRequest"
                && matches!(
                    request.params.as_ref().and_then(|p| p["method"].as_str()),
                    Some("session/new" | "session/set_config_option")
                ));
        diagnostic.stage("admission");
        let _admission = if lifecycle { Some(state.admission.lock().await) } else { None };
        if state.is_closing() {
            return Err("Application is closing".into());
        }
        let temporary_gamepad = match gamepad_admission_target(window.label(), &request) {
            Some(agent_id) => {
                client.agents().await.map_err(request_error)?.iter().any(|agent| agent["agentId"] == agent_id)
            }
            None => false,
        };
        let active_prompt = if let Some(session_id) = prompt_session_id(&request) {
            let states = client.run_states().await.map_err(request_error)?;
            is_active_prompt_target(
                session_id,
                states.iter().map(|session| (session.session_id.as_str(), &session.state)),
            )
        } else {
            false
        };
        // Reconciliation failures remain visible in settings. Admission is scoped to the
        // adapter-confirmed session model, so another provider cannot block this turn.
        if requires_provider_application(&request) && !temporary_gamepad && !active_prompt {
            diagnostic.stage("providers");
            let _ = alwith_chat::apply_locked(window.app_handle(), &client).await;
            alwith_chat::providers::check_application(window.app_handle(), &request.method, request.params.as_ref())
                .await?;
        }
        if !current_connection() {
            return Err("Window connection replaced".into());
        }
        let generation = alwith_chat::check(window.app_handle(), &request.method, request.params.as_ref())
            .map_err(|error| error.message)?;
        crate::enterprise::check(window.app_handle(), &request.method, request.params.as_ref())?;
        let uses_enterprise =
            crate::enterprise::uses_enterprise(window.app_handle(), &request.method, request.params.as_ref());
        if uses_enterprise {
            diagnostic.stage("enterprise");
            let agent = request.params.as_ref().and_then(|params| params["agentId"].as_str()).unwrap_or("codex");
            crate::enterprise::apply(window.app_handle(), &client, agent).await?;
        }
        let enterprise_admission =
            crate::enterprise::admit(window.app_handle(), &request.method, request.params.as_ref())?;
        let initialized_agent = initialization_agent(&request).map(str::to_owned);
        let original = request.params.clone();
        if state.is_closing() {
            return Err("Application is closing".into());
        }
        diagnostic.stage("dispatch");
        let mut outcome = client.request(&request.method, request.params).await;
        diagnostic.finish(&outcome);
        if let (Some(agent), Ok(_)) = (initialized_agent.as_deref(), &outcome) {
            crate::enterprise::ready(window.app_handle(), agent);
            let _configuration = state.admission.lock().await;
            if let Err(reason) = crate::enterprise::apply(window.app_handle(), &client, agent).await {
                log::warn!("Enterprise route initialization deferred: {reason}");
            }
        }
        if let (Some(params), Ok(value)) = (&original, &mut outcome) {
            if let Err(error) = alwith_chat::observe_realtime(window.app_handle(), &request.method, params) {
                log::error!("Cannot record realtime stream: {error}");
            }
            crate::enterprise::observe_realtime(window.app_handle(), &request.method, params);
            let body = if request.method == "acpRequest" { &params["params"] } else { params };
            if let Some(session) = value["sessionId"].as_str().or_else(|| body["sessionId"].as_str()) {
                let agent = params["agentId"].as_str().unwrap_or("codex");
                let confirmed = match alwith_chat::confirms_model(window.app_handle(), &request.method, params) {
                    Ok(confirms) => confirms.then_some(generation),
                    Err(error) => {
                        log::error!("Cannot classify the session model request: {error}");
                        None
                    }
                };
                let session = session.to_owned();
                if alwith_enterprise::gate::confirms_model(&request.method, params) {
                    crate::enterprise::confirm(
                        window.app_handle(),
                        agent,
                        &session,
                        value,
                        enterprise_admission,
                        uses_enterprise,
                    )?;
                }
                alwith_chat::observe(window.app_handle(), agent, &session, value, confirmed);
            }
        }
        if !state.owns(&client) {
            let reason = if state.is_closing() { "Application is closing" } else { "Runtime instance replaced" };
            diagnostic.delivery_failed(reason);
            return Err(reason.into());
        }
        if !current_connection() {
            diagnostic.delivery_failed("Window connection replaced");
            return Err("Window connection replaced".into());
        }
        drop(_admission);
        if lifecycle && !temporary_gamepad {
            alwith_chat::schedule_apply(window.app_handle());
        }
        let response = match outcome {
            Ok(result) => json!({"connectionId":connection_id,"id":request.id,"result":result,"error":null}),
            Err(error) => json!({"connectionId":connection_id,"id":request.id,"error":error}),
        };
        match RuntimeLines(vec![response.to_string()]).emit(&window) {
            Ok(()) => {
                diagnostic.stage("delivery");
                Ok(())
            }
            Err(error) => {
                diagnostic.delivery_failed(&error.to_string());
                Err(error.to_string())
            }
        }
    }
    .await;
    if let Err(reason) = &result {
        diagnostic.local_failed(reason);
    }
    result
}

/// Auxiliary agents own separate catalogs and cannot invalidate the main Codex catalog.
fn resets_provider_catalog(event: &alwith_api::RuntimeEvent) -> bool {
    matches!(event, alwith_api::RuntimeEvent::Exit { agent_id } if agent_id == "codex")
}

pub fn request_error(error: ResponseError) -> String {
    let details = error.data.filter(|data| !data.is_null()).map_or_default(|data| format!("; data: {data}"));
    format!("Runtime request failed ({}): {}{details}", error.code, error.message)
}

fn initialization_agent(request: &Request) -> Option<&str> {
    let params = request.params.as_ref()?;
    match request.method.as_str() {
        "initialize" => params.get("agentId")?.as_str(),
        "acpRequest" if params.get("method")?.as_str()? == "initialize" => params.get("agentId")?.as_str(),
        _ => None,
    }
}

fn is_admission(request: &Request) -> bool {
    match request.method.as_str() {
        "sessionNew" => !is_draft_session_new(request.params.as_ref()),
        "sessionResume" | "sessionLoad" | "sessionFork" | "prompt" => true,
        "acpRequest" => match request.params.as_ref().and_then(|p| p.get("method")).and_then(Value::as_str) {
            Some("session/new") => !is_draft_session_new(request.params.as_ref().and_then(|p| p.get("params"))),
            Some("session/resume" | "session/load" | "session/fork" | "session/prompt") => true,
            _ => false,
        },
        _ => false,
    }
}

fn is_active_prompt_target<'a>(
    session_id: &str, states: impl IntoIterator<Item = (&'a str, &'a alwith_api::RunState)>,
) -> bool {
    states.into_iter().any(|(id, state)| {
        id == session_id && matches!(state, alwith_api::RunState::Running | alwith_api::RunState::RequiresAction)
    })
}

/// Replies and steering use the active turn's catalog, even when a new revision is pending.
fn prompt_session_id(request: &Request) -> Option<&str> {
    let params = request.params.as_ref()?;
    let prompt = match request.method.as_str() {
        "prompt" => params,
        "acpRequest" if params.get("method")?.as_str()? == "session/prompt" => params.get("params")?,
        _ => return None,
    };
    prompt.get("sessionId")?.as_str()
}

/// Restoring history keeps the applied catalog and still serializes with provider updates.
/// A pending revision must not prevent the user from opening an existing conversation.
fn requires_provider_application(request: &Request) -> bool {
    let restoring = match request.method.as_str() {
        "sessionResume" | "sessionLoad" => true,
        "acpRequest" => matches!(
            request.params.as_ref().and_then(|params| params.get("method")).and_then(Value::as_str),
            Some("session/resume" | "session/load")
        ),
        _ => false,
    };
    is_admission(request) && !restoring
}

/// Empty draft sessions may be created on the currently applied provider. The first prompt
/// retries saved changes while busy providers retain their previously applied routing.
fn is_draft_session_new(params: Option<&Value>) -> bool {
    let Some(params) = params else { return false };
    let meta = params.get("_meta").or_else(|| params.get("meta"));
    meta.and_then(|value| value.get("alwith").or_else(|| value.get("_meta").and_then(|nested| nested.get("alwith"))))
        .and_then(|value| value.get("draft"))
        .and_then(Value::as_bool)
        == Some(true)
}

/// The dedicated Gamepad agent receives its own catalog from gamepad_ai_prepare.
/// Keep admission serialization, without applying pending settings to the main agent.
fn gamepad_admission_target<'a>(window_label: &str, request: &'a Request) -> Option<&'a str> {
    if window_label != "gamepad" || request.method != "acpRequest" {
        return None;
    }
    let params = request.params.as_ref()?;
    if !matches!(params.get("method").and_then(Value::as_str), Some("session/new" | "session/prompt")) {
        return None;
    }
    let id = params.get("agentId")?.as_str()?;
    let suffix = id.strip_prefix("gamepad-config-")?;
    if suffix.len() != 36
        || !suffix.bytes().enumerate().all(|(index, byte)| {
            if matches!(index, 8 | 13 | 18 | 23) { byte == b'-' } else { byte.is_ascii_hexdigit() }
        })
    {
        return None;
    }
    Some(id)
}

fn private_request(line: &str) -> bool {
    serde_json::from_str::<Value>(line).ok().is_some_and(|frame| {
        matches!(frame.get("method").and_then(Value::as_str), Some("providers/set" | "auth/login"))
    })
}

#[derive(Clone, serde::Serialize, specta::Type, tauri_specta::Event)]
#[serde(transparent)]
#[tauri_specta(event_name = "runtime:lines")]
pub struct RuntimeLines(pub Vec<String>);

#[derive(Clone, serde::Serialize, specta::Type, tauri_specta::Event)]
#[tauri_specta(event_name = "runtime:exit")]
pub struct RuntimeExit {
    pub code: Option<i32>,
    pub signal: Option<i32>,
}

#[cfg(test)]
#[path = "__tests__/runtime.rs"]
mod tests;

#[cfg(test)]
mod binding_tests {
    use super::*;

    #[test]
    fn runtime_events_preserve_the_shared_sdk_wire_contract() {
        assert_eq!(RuntimeLines::NAME, "runtime:lines");
        assert_eq!(RuntimeExit::NAME, "runtime:exit");
        assert_eq!(serde_json::to_value(RuntimeLines(vec!["frame".into()])).unwrap(), json!(["frame"]));
        assert_eq!(
            serde_json::to_value(RuntimeExit { code: None, signal: None }).unwrap(),
            json!({"code": null, "signal": null})
        );
    }
}

/// Inspect the exact bundled CLI selected by Runtime without starting a session.
#[tauri::command]
pub async fn codex_status() -> Result<serde_json::Value, String> {
    let status = alwith_desktop_shell::bundled_cli_status("codex").await?;
    serde_json::to_value(status).map_err(|error| error.to_string())
}
