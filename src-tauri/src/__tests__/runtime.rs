use super::*;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

#[test]
fn host_storage_namespaces_both_attention_and_journal_paths() {
    let environments = ["u", "u-dev"].map(|host| {
        let mut command = tokio::process::Command::new("unused-runtime-test-command");
        let cache = PathBuf::from("cache").join(host);
        let data = PathBuf::from("data").join(host);
        configure_runtime_storage(&mut command, &cache, &data);
        let environment: HashMap<_, _> =
            command.as_std().get_envs().map(|(key, value)| (key.to_owned(), value.unwrap().to_owned())).collect();
        assert_eq!(environment[std::ffi::OsStr::new("ALWITH_RUNTIME_JOURNAL")], cache.join("runtime/sessions"));
        assert_eq!(environment[std::ffi::OsStr::new("ALWITH_RUNTIME_ATTENTION")], data.join("runtime/attention"));
        environment
    });
    assert_ne!(
        environments[0][std::ffi::OsStr::new("ALWITH_RUNTIME_ATTENTION")],
        environments[1][std::ffi::OsStr::new("ALWITH_RUNTIME_ATTENTION")]
    );
}

#[test]
fn initialize_admission_survives_webview_replacement_without_blocking_other_agents() {
    tauri::async_runtime::block_on(async {
        let state = RuntimeState::default();
        let first = gamepad_request("initialize", "codex");
        let direct: Request = serde_json::from_value(json!({
            "id": 2, "method": "initialize", "params": {"agentId": "codex"}
        }))
        .unwrap();
        let held = state.initialize_guard(&first).await.unwrap();
        let mut waiting = Box::pin(state.initialize_guard(&direct));
        assert!(tokio::time::timeout(Duration::from_millis(10), &mut waiting).await.is_err());
        let other = gamepad_request("initialize", "independent");
        let other = tokio::time::timeout(Duration::from_secs(1), state.initialize_guard(&other)).await.unwrap();
        assert!(other.is_some(), "independent agents must keep initializing");
        let normal = gamepad_request("_codex/session_history", "codex");
        assert!(state.initialize_guard(&normal).await.is_none(), "history must not wait for initialization admission");
        drop(held);
        assert!(tokio::time::timeout(Duration::from_secs(1), waiting).await.unwrap().is_some());
    });
}

#[test]
fn runtime_errors_preserve_nested_acp_diagnostics() {
    let error: ResponseError = serde_json::from_value(json!({
        "code": -32600, "message": "Invalid request", "data": "ACP v2 initialize may only be requested once per connection"
    })).unwrap();
    assert!(request_error(error).contains("initialize may only be requested once"));
}

fn gamepad_request(method: &str, agent_id: &str) -> Request {
    serde_json::from_value(
        json!({ "id": 1, "method": "acpRequest", "params": { "agentId": agent_id, "method": method, "params": {} } }),
    )
    .unwrap()
}

#[test]
fn only_dedicated_gamepad_creation_and_prompt_skip_main_catalog_admission() {
    let id = "gamepad-config-12345678-1234-1234-1234-123456789abc";
    for method in ["session/new", "session/prompt"] {
        let request = gamepad_request(method, id);
        assert!(is_admission(&request), "the admission lock must remain held");
        assert_eq!(gamepad_admission_target("gamepad", &request), Some(id));
        for sender in ["main", "settings", "chat", "untrusted"] {
            assert_eq!(gamepad_admission_target(sender, &request), None);
        }
        assert_eq!(gamepad_admission_target("gamepad", &gamepad_request(method, "codex")), None);
        assert_eq!(gamepad_admission_target("gamepad", &gamepad_request(method, "gamepad-config-invalid")), None);
        assert_eq!(
            gamepad_admission_target(
                "gamepad",
                &gamepad_request(method, "gamepad-config-------------------------------------")
            ),
            None
        );
    }
    for method in ["session/resume", "session/fork", "session/load", "providers/set"] {
        assert_eq!(gamepad_admission_target("gamepad", &gamepad_request(method, id)), None);
    }
    let start: Request =
        serde_json::from_value(json!({"id": 1, "method": "start", "params": {"agentId": id}})).unwrap();
    assert!(!is_admission(&start));
    assert_eq!(gamepad_admission_target("gamepad", &start), None);
}

#[test]
fn restoring_sessions_keeps_serialization_without_requiring_provider_application() {
    for (direct, acp) in [("sessionResume", "session/resume"), ("sessionLoad", "session/load")] {
        let direct: Request = serde_json::from_value(json!({
            "id": 1, "method": direct, "params": { "agentId": "codex", "sessionId": "existing" }
        }))
        .unwrap();
        for request in [direct, gamepad_request(acp, "codex")] {
            assert!(is_admission(&request), "restores must serialize with provider updates");
            assert!(!requires_provider_application(&request), "pending settings must not block history");
        }
    }
    for (direct, acp) in [("sessionNew", "session/new"), ("sessionFork", "session/fork"), ("prompt", "session/prompt")]
    {
        let direct: Request = serde_json::from_value(json!({
            "id": 1, "method": direct, "params": { "agentId": "codex" }
        }))
        .unwrap();
        for request in [direct, gamepad_request(acp, "codex")] {
            assert!(is_admission(&request));
            assert!(requires_provider_application(&request), "new work must still apply pending settings");
        }
    }
}

#[test]
fn draft_session_creation_does_not_wait_for_pending_provider_settings() {
    let request: Request = serde_json::from_value(json!({
        "id": 1,
        "method": "acpRequest",
        "params": {
            "agentId": "codex",
            "method": "session/new",
            "params": { "_meta": { "alwith": { "draft": true } } }
        }
    }))
    .unwrap();
    assert!(!is_admission(&request));
    assert!(!requires_provider_application(&request));

    let direct: Request = serde_json::from_value(json!({
        "id": 2,
        "method": "sessionNew",
        "params": {
            "agentId": "codex",
            "cwd": "/tmp",
            "meta": { "_meta": { "alwith": { "draft": true } } }
        }
    }))
    .unwrap();
    assert!(!is_admission(&direct));
    assert!(!requires_provider_application(&direct));
}

#[test]
fn shutdown_keeps_the_executor_available_until_the_peer_closes() {
    tauri::async_runtime::block_on(async {
        let state = RuntimeState::default();
        let (reader, mut peer_writer) = tokio::io::duplex(1024);
        let (peer_reader, writer) = tokio::io::duplex(1024);
        *state.client.lock().unwrap() = Some(RuntimeConnection::new(Arc::new(RuntimeClient::over(reader, writer))));
        assert!(state.begin_shutdown());
        assert!(!state.begin_shutdown(), "repeated quit must not start a second shutdown");
        assert_eq!(state.current().err().as_deref(), Some("Application is closing"));

        // This peer runs on the same executor as shutdown, representing work that the
        // native event loop must remain available to service during a quit request.
        let peer = async {
            let mut lines = BufReader::new(peer_reader).lines();
            let request: Value = serde_json::from_str(&lines.next_line().await.unwrap().unwrap()).unwrap();
            assert_eq!(request["method"], "shutdown");
            assert!(!state.shutdown_complete.load(Ordering::Acquire));
            let reply = json!({"id": request["id"], "result": null, "error": null});
            peer_writer.write_all(format!("{reply}\n").as_bytes()).await.unwrap();
            peer_writer.shutdown().await.unwrap();
        };
        tokio::time::timeout(Duration::from_secs(1), async {
            tokio::join!(state.shutdown(Instant::now() + Duration::from_secs(1)), peer);
        })
        .await
        .expect("shutdown must let the peer progress");
        assert!(state.shutdown_complete.load(Ordering::Acquire));
        assert!(state.client.lock().unwrap().is_none());
    });
}

#[test]
fn runtime_diagnostic_identity_changes_even_when_a_client_is_reinstalled() {
    tauri::async_runtime::block_on(async {
        let state = RuntimeState::default();
        let (reader, _peer_writer) = tokio::io::duplex(1024);
        let (_peer_reader, writer) = tokio::io::duplex(1024);
        let client = Arc::new(RuntimeClient::over(reader, writer));
        *state.client.lock().unwrap() = Some(RuntimeConnection::new(Arc::clone(&client)));
        let first = state.identity(&client).unwrap();
        *state.client.lock().unwrap() = Some(RuntimeConnection::new(Arc::clone(&client)));
        assert_ne!(first, state.identity(&client).unwrap());
        state.client.lock().unwrap().take();
        assert!(state.identity(&client).is_err());
    });
}

#[test]
fn shutdown_cancels_startup_and_waits_for_its_lock() {
    tauri::async_runtime::block_on(async {
        let state = RuntimeState::default();
        let starting = state.starting.lock().await;
        let notified = state.close_signal.notified();
        tokio::pin!(notified);
        notified.as_mut().enable();
        assert!(state.begin_shutdown());
        tokio::time::timeout(Duration::from_secs(1), notified).await.expect("startup must be notified");
        let shutdown = state.shutdown(Instant::now() + Duration::from_secs(1));
        tokio::pin!(shutdown);
        assert!(tokio::time::timeout(Duration::from_millis(10), &mut shutdown).await.is_err());
        assert!(!state.shutdown_complete.load(Ordering::Acquire));
        drop(starting);
        tokio::time::timeout(Duration::from_secs(1), shutdown).await.expect("startup has released its lock");
        assert!(state.shutdown_complete.load(Ordering::Acquire));
    });
}

#[test]
fn an_unresponsive_peer_cannot_prevent_shutdown_completion() {
    tauri::async_runtime::block_on(async {
        let state = RuntimeState::default();
        let (reader, _peer_writer) = tokio::io::duplex(1024);
        let (_peer_reader, writer) = tokio::io::duplex(1024);
        *state.client.lock().unwrap() = Some(RuntimeConnection::new(Arc::new(RuntimeClient::over(reader, writer))));
        assert!(state.begin_shutdown());
        tokio::time::timeout(Duration::from_secs(1), state.shutdown(Instant::now() + Duration::from_millis(30)))
            .await
            .expect("an unresponsive peer must be bounded by the grace period");
        assert!(state.shutdown_complete.load(Ordering::Acquire));
        assert!(state.client.lock().unwrap().is_none());
    });
}

#[test]
fn runtime_sends_shutdown_while_drive_and_the_driver_are_still_blocked() {
    tauri::async_runtime::block_on(async {
        let state = RuntimeState::default();
        let (reader, mut peer_writer) = tokio::io::duplex(1024);
        let (peer_reader, writer) = tokio::io::duplex(1024);
        *state.client.lock().unwrap() = Some(RuntimeConnection::new(Arc::new(RuntimeClient::over(reader, writer))));
        assert!(state.begin_shutdown());
        let (release_drive, drive) = tokio::sync::oneshot::channel();
        let (release_driver, driver) = std::sync::mpsc::channel();
        let (started, driver_started) = tokio::sync::oneshot::channel();
        let (finished, runtime_finished) = tokio::sync::oneshot::channel();
        let (exit, mut exits) = tokio::sync::mpsc::unbounded_channel();
        let deadline = Instant::now() + Duration::from_secs(3);
        let completion = exit_watchdog(deadline, move |graceful| exit.send(graceful).unwrap());
        let coordinator = tokio::spawn(coordinate_shutdown(
            async move {
                state.shutdown(deadline).await;
                finished.send(()).unwrap();
            },
            async move { drive.await.unwrap() },
            blocking_cleanup("Computer driver", move || {
                started.send(()).unwrap();
                let _ = driver.recv_timeout(Duration::from_secs(5));
            }),
            completion,
        ));
        tokio::time::timeout(Duration::from_secs(1), async {
            driver_started.await.unwrap();
            let mut lines = BufReader::new(peer_reader).lines();
            let request: Value = serde_json::from_str(&lines.next_line().await.unwrap().unwrap()).unwrap();
            assert_eq!(request["method"], "shutdown");
            peer_writer.shutdown().await.unwrap();
            runtime_finished.await.unwrap();
        })
        .await
        .expect("neither Drive nor the driver may delay Runtime shutdown");
        assert!(!coordinator.is_finished());
        assert!(exits.try_recv().is_err());
        release_drive.send(()).unwrap();
        release_driver.send(()).unwrap();
        coordinator.await.unwrap();
        assert_eq!(exits.recv().await, Some(true));
        assert_eq!(exits.recv().await, None);
    });
}

#[test]
fn shutdown_starts_every_branch_before_waiting_for_any_one_of_them() {
    tauri::async_runtime::block_on(async {
        let barrier = Arc::new(tokio::sync::Barrier::new(3));
        let branch = || {
            let barrier = barrier.clone();
            async move {
                barrier.wait().await;
            }
        };
        let (done, result) = std::sync::mpsc::channel();
        tokio::time::timeout(Duration::from_secs(1), coordinate_shutdown(branch(), branch(), branch(), done))
            .await
            .expect("a serialized branch cannot pass the barrier");
        result.try_recv().unwrap();
    });
}

#[test]
fn native_exit_does_not_wait_indefinitely_for_the_driver() {
    let (release, blocked) = std::sync::mpsc::channel();
    bounded_native_exit(Duration::from_millis(20), move || {
        let _ = blocked.recv_timeout(Duration::from_secs(2));
    });
    release.send(()).expect("the event loop must return while the driver is still blocked");
}

#[test]
fn stalled_module_uses_the_global_deadline_without_killing_an_already_closed_runtime() {
    tauri::async_runtime::block_on(async {
        let state = Arc::new(RuntimeState::default());
        assert!(state.begin_shutdown());
        let (release, stalled) = tokio::sync::oneshot::channel();
        let (exit, mut exits) = tokio::sync::mpsc::unbounded_channel();
        let (finished, runtime_done) = tokio::sync::oneshot::channel();
        let deadline = Instant::now() + Duration::from_millis(150);
        let fallback = state.clone();
        let completion = exit_watchdog(deadline, move |graceful| {
            assert!(!graceful);
            fallback.finish_exit(graceful, |_| panic!("Runtime was already closed"), || exit.send(()).unwrap());
        });
        let coordinator = tokio::spawn(coordinate_shutdown(
            async move {
                state.shutdown(deadline).await;
                finished.send(()).unwrap();
            },
            async {},
            async move { stalled.await.unwrap() },
            completion,
        ));
        runtime_done.await.unwrap();
        assert!(exits.try_recv().is_err());
        assert_eq!(tokio::time::timeout(Duration::from_secs(1), exits.recv()).await.unwrap(), Some(()));
        release.send(()).unwrap();
        coordinator.await.unwrap();
        assert_eq!(exits.recv().await, None);
    });
}

#[test]
fn a_panicking_drive_does_not_cancel_runtime_cleanup() {
    tauri::async_runtime::block_on(async {
        let (done, result) = std::sync::mpsc::channel();
        let (finished, runtime_done) = tokio::sync::oneshot::channel();
        coordinate_shutdown(
            async move {
                tokio::task::yield_now().await;
                finished.send(()).unwrap();
            },
            async { panic!("drive failed") },
            async {},
            done,
        )
        .await;
        runtime_done.await.unwrap();
        assert!(result.recv().is_err(), "a failed shutdown must trigger the fallback");
    });
}

#[test]
fn watchdog_dispatches_once_even_when_completion_arrives_at_the_deadline() {
    for delay in [0, 10, 30] {
        let (exit, exits) = std::sync::mpsc::channel();
        let deadline = Instant::now() + Duration::from_millis(10);
        let completion = exit_watchdog(deadline, move |graceful| exit.send(graceful).unwrap());
        std::thread::sleep(Duration::from_millis(delay));
        let _ = completion.send(());
        exits.recv_timeout(Duration::from_secs(1)).unwrap();
        assert!(exits.recv().is_err());
    }
}

#[test]
fn watchdog_does_not_wait_for_a_stuck_executor() {
    let (exit, exits) = std::sync::mpsc::channel();
    let completion = exit_watchdog(Instant::now() + Duration::from_millis(10), move |graceful| {
        exit.send(graceful).unwrap();
    });
    assert!(!exits.recv_timeout(Duration::from_secs(1)).unwrap());
    assert!(completion.send(()).is_err());
    assert!(exits.recv().is_err());
}

#[test]
fn runtime_timeout_invokes_kill_once_for_the_closing_connection_before_exit() {
    tauri::async_runtime::block_on(async {
        let state = Arc::new(RuntimeState::default());
        let (reader, _peer_writer) = tokio::io::duplex(1024);
        let (_peer_reader, writer) = tokio::io::duplex(1024);
        let client = Arc::new(RuntimeClient::over(reader, writer));
        *state.client.lock().unwrap() = Some(RuntimeConnection::new(client.clone()));
        assert!(state.begin_shutdown());
        let (exit, exits) = std::sync::mpsc::channel();
        // Stop polling after close has taken the client, simulating a stalled executor.
        let mut shutdown = Box::pin(state.shutdown(Instant::now() + Duration::from_secs(1)));
        assert!(std::future::poll_fn(|cx| std::task::Poll::Ready(shutdown.as_mut().poll(cx))).await.is_pending());
        assert!(state.closing_client.lock().unwrap().is_some());
        let fallback = state.clone();
        let completion = exit_watchdog(Instant::now() + Duration::from_millis(20), move |graceful| {
            assert!(!graceful);
            fallback.finish_exit(
                graceful,
                |target| {
                    assert!(std::ptr::eq(target, client.as_ref()));
                    exit.send("kill").unwrap();
                },
                || {
                    assert!(fallback.exit_ready.load(Ordering::Acquire));
                    exit.send("exit").unwrap();
                },
            );
        });
        assert_eq!(exits.recv_timeout(Duration::from_secs(1)).unwrap(), "kill");
        assert_eq!(exits.recv_timeout(Duration::from_secs(1)).unwrap(), "exit");
        assert!(exits.recv().is_err());
        assert!(completion.send(()).is_err());
        state.kill_remaining(|_| panic!("duplicate kill"));
        assert!(state.current().is_err());
    });
}

#[test]
fn active_prompt_admission_uses_the_explicit_target_session() {
    for (method, params) in [
        ("prompt", json!({"sessionId": "active"})),
        ("acpRequest", json!({"method": "session/prompt", "params": {"sessionId": "active"}})),
    ] {
        let request = Request { id: 1, method: method.into(), params: Some(params) };
        assert_eq!(prompt_session_id(&request), Some("active"));
        assert!(is_admission(&request));
    }
    for method in ["session/new", "session/fork", "session/resume"] {
        assert_eq!(prompt_session_id(&gamepad_request(method, "codex")), None);
    }
}

#[test]
fn only_the_active_target_bypasses_pending_catalog_application() {
    use alwith_api::RunState;
    for state in [RunState::Running, RunState::RequiresAction] {
        assert!(is_active_prompt_target("target", [("target", &state)]));
        assert!(!is_active_prompt_target("other", [("target", &state)]));
    }
    assert!(!is_active_prompt_target("target", [("target", &RunState::Done)]));
    assert!(!is_active_prompt_target("target", []));
}

#[test]
fn auxiliary_agent_exit_preserves_main_provider_catalog() {
    assert!(!resets_provider_catalog(&alwith_api::RuntimeEvent::Exit { agent_id: "gamepad-config-test".into() }));
    assert!(resets_provider_catalog(&alwith_api::RuntimeEvent::Exit { agent_id: "codex".into() }));
}

#[cfg(target_os = "macos")]
#[path = "../../patches/tauri/src/macos_relaunch.rs"]
mod macos_relaunch;

#[cfg(target_os = "macos")]
#[test]
fn update_restart_is_deferred_until_the_coordinator_reissues_it() {
    use std::sync::mpsc;
    let state = RuntimeState::default();
    let attempt = || {
        let (native, decision) = mpsc::channel();
        let accepted = macos_relaunch::accepted(native, |tx| {
            if !state.exit_ready.load(Ordering::Acquire) {
                tx.send("prevent").unwrap();
            }
        });
        (accepted, decision.try_recv().ok())
    };
    assert!(state.begin_shutdown());
    assert_eq!(attempt(), (false, Some("prevent")));
    assert!(!state.begin_shutdown());
    assert_eq!(attempt(), (false, Some("prevent")));
    state.finish_exit(true, |_| panic!("unexpected kill"), || assert_eq!(attempt(), (true, None)));
}

#[cfg(target_os = "macos")]
#[test]
fn bundled_restart_waits_for_the_old_pid_and_preserves_literal_arguments() {
    use std::ffi::{OsStr, OsString};
    let executable = Path::new("/Applications/ALwith U.app/Contents/MacOS/alwith-u");
    let args = [OsString::from("alwith-u"), "--path".into(), "a b;$HOME".into()];
    let command = macos_relaunch::command(executable, &args).unwrap();
    assert_eq!(command.get_program(), "/bin/sh");
    let argv: Vec<_> = command.get_args().collect();
    let script = argv[1].to_str().unwrap();
    assert!(script.starts_with(r#"while kill -0 "$1""#));
    assert!(script.ends_with(r#"exec /usr/bin/open -g "$@""#));
    assert!(!script.contains(" -n"));
    assert_eq!(argv[3], OsStr::new(&std::process::id().to_string()));
    assert_eq!(argv[4..], ["/Applications/ALwith U.app", "--args", "--path", "a b;$HOME"]);
    assert!(macos_relaunch::command(Path::new("/tmp/debug/alwith-u"), &args).is_none());
}
