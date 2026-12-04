use super::*;

const PROVIDER: &str = "custom_alwith_enterprise_test";

fn connection(model: &str, revision: u64) -> codex::Connection {
    codex::Connection {
        provider: codex::Provider {
            id: PROVIDER.into(),
            name: "Enterprise".into(),
            base_url: "https://gateway.example.test".into(),
            models: vec![codex::PublicModel {
                api_id: model.into(),
                label: model.into(),
                context_window: None,
                description: None,
            }],
        },
        params: json!({"revision":revision}),
        models: BTreeSet::from([codex::model_id(PROVIDER, model)]),
    }
}

fn ready() -> (Enterprise, u64, String) {
    let state = Enterprise::default();
    let generation = state.gate.lock().unwrap().bind("account".into()).unwrap();
    state.commit_refresh(generation, Ok(Some(connection("issued/model", 1)))).unwrap();
    let model = codex::model_id(PROVIDER, "issued/model");
    state.gate.lock().unwrap().observe("session", "codex", &model, Some(generation));
    state.applied.lock().unwrap().insert("codex".into(), json!({"revision":1}));
    (state, generation, model)
}

fn assert_admitted(state: &Enterprise, model: &str) {
    let gate = state.gate.lock().unwrap();
    for method in [
        "prompt",
        "session/prompt",
        "sessionResume",
        "session/resume",
        "sessionLoad",
        "session/load",
        "sessionFork",
        "session/fork",
        "_codex/session_retry",
        "_session/steering",
        "_codex/realtime/start",
    ] {
        gate.check_request(method, &json!({"sessionId":"session"})).expect(method);
    }
    // No invalid route means no managed-revoked notification or cleanup candidate.
    assert!(gate.routes.keys().all(|id| gate.check(None, Some(id)).is_ok()));
    assert!(gate.check(Some(model), None).is_ok());
}

#[test]
fn failed_discovery_preserves_the_relay_and_admission_for_prompt_resume_and_fork() {
    let (state, generation, model) = ready();
    for failure in [
        json!({"kind":"network","message":"enterprise_gateway_unreachable"}),
        json!({"kind":"timeout","message":"Request timed out"}),
        error("Invalid ALwith provider response"),
        error("Enterprise catalog gateway does not match the configured gateway"),
    ] {
        assert_eq!(state.commit_refresh(generation, Err(failure.clone())), Err(failure));
        assert_admitted(&state, &model);
        assert_eq!(state.connection.lock().unwrap().as_ref().unwrap().params, json!({"revision":1}));
        assert_eq!(state.applied.lock().unwrap()["codex"], json!({"revision":1}));
    }
    // Reproduce the diagnostic timeline: failure, successful refresh, then resume/fork.
    state.commit_refresh(generation, Ok(Some(connection("issued/model", 2)))).unwrap();
    assert_admitted(&state, &model);
    assert_eq!(state.connection.lock().unwrap().as_ref().unwrap().params, json!({"revision":2}));
}

#[test]
fn an_initial_discovery_failure_does_not_invent_a_catalog_or_revoke_an_account() {
    let state = Enterprise::default();
    let generation = state.gate.lock().unwrap().bind("account".into()).unwrap();
    assert!(state.commit_refresh(generation, Err(error("Network unavailable"))).is_err());
    assert!(state.connection.lock().unwrap().is_none());
    let gate = state.gate.lock().unwrap();
    assert_eq!(gate.account.as_deref(), Some("account"));
    assert_eq!(gate.generation, generation);
    assert!(gate.models.is_empty());
    assert!(gate.routes.is_empty());
    assert!(gate.check(Some(&codex::model_id(PROVIDER, "issued/model")), None).is_err());
}

#[test]
fn confirmed_authorization_loss_still_revokes_sessions() {
    let (state, generation, model) = ready();
    state.commit_refresh(generation, Ok(None)).unwrap();
    assert!(state.connection.lock().unwrap().is_none());
    assert!(state.gate.lock().unwrap().check(None, Some("session")).is_err());
    state.commit_refresh(generation, Ok(Some(connection("issued/model", 2)))).unwrap();
    let mut gate = state.gate.lock().unwrap();
    assert!(gate.check(None, Some("session")).is_err());
    // A confirmed revocation still requires explicit model selection.
    gate.observe("session", "codex", &model, Some(generation));
    assert!(gate.check(None, Some("session")).is_ok());
}

#[test]
fn a_successful_catalog_removal_still_revokes_only_the_removed_model() {
    let (state, generation, _) = ready();
    let retained = codex::model_id(PROVIDER, "retained/model");
    state.gate.lock().unwrap().observe("retained", "codex", &retained, Some(generation));
    state.commit_refresh(generation, Ok(Some(connection("retained/model", 2)))).unwrap();
    let gate = state.gate.lock().unwrap();
    assert!(gate.check(None, Some("session")).is_err());
    assert!(gate.check(None, Some("retained")).is_ok());
}

#[test]
fn a_late_refresh_cannot_restore_an_account_after_logout() {
    let (state, generation, _) = ready();
    state.gate.lock().unwrap().invalidate().unwrap();
    *state.connection.lock().unwrap() = None;
    assert!(state.commit_refresh(generation, Ok(Some(connection("issued/model", 2)))).is_err());
    assert!(state.connection.lock().unwrap().is_none());
    assert!(state.gate.lock().unwrap().check(None, Some("session")).is_err());
}

#[test]
fn a_late_refresh_cannot_overwrite_another_accounts_connection() {
    let (state, old_generation, _) = ready();
    let generation = state.gate.lock().unwrap().bind("another-account".into()).unwrap();
    state.commit_refresh(generation, Ok(Some(connection("new/model", 2)))).unwrap();
    assert!(state.commit_refresh(old_generation, Ok(Some(connection("issued/model", 3)))).is_err());
    assert_eq!(state.connection.lock().unwrap().as_ref().unwrap().params, json!({"revision":2}));
    let gate = state.gate.lock().unwrap();
    assert!(gate.check(None, Some("session")).is_err());
    assert!(gate.check(Some(&codex::model_id(PROVIDER, "new/model")), None).is_ok());
}

fn recovery(session: &str, model: &str) -> Value {
    json!({"agentId":"codex","method":"session/resume","params":{
        "sessionId":session,"configOptions":[{"configId":"model","type":"id","value":model}]
    }})
}

#[test]
fn acp_v2_recovery_survives_account_and_catalog_revocation() {
    for cause in ["account", "relogin", "authorization", "model"] {
        let (state, generation, model) = ready();
        let next = match cause {
            "account" => state.gate.lock().unwrap().bind("another-account".into()).unwrap(),
            "relogin" => {
                state.gate.lock().unwrap().invalidate().unwrap();
                state.gate.lock().unwrap().bind("account".into()).unwrap()
            }
            "model" => {
                state.commit_refresh(generation, Ok(Some(connection("replacement/model", 2)))).unwrap();
                generation
            }
            "authorization" => {
                state.commit_refresh(generation, Ok(None)).unwrap();
                generation
            }
            _ => unreachable!(),
        };
        state.commit_refresh(next, Ok(Some(connection("issued/model", 2)))).unwrap();
        let mut gate = state.gate.lock().unwrap();
        assert!(gate.check_request("prompt", &json!({"sessionId":"session"})).is_err());
        let request = recovery("session", &model);
        assert!(gate::confirms_model("acpRequest", &request));
        let admitted = gate.check_request("acpRequest", &request).unwrap();
        // Admission and replay notifications are not successful model confirmation.
        gate.observe("session", "codex", &model, None);
        assert!(gate.check(None, Some("session")).is_err());
        gate.observe("session", "codex", &model, Some(admitted));
        assert!(gate.check_request("_codex/session_retry", &json!({"sessionId":"session"})).is_ok());
    }
}

#[test]
fn acp_v2_recovery_validates_new_models_and_can_leave_enterprise() {
    let (state, _, _) = ready();
    let next = state.gate.lock().unwrap().bind("new-account".into()).unwrap();
    state.commit_refresh(next, Ok(Some(connection("new/model", 2)))).unwrap();
    let mut gate = state.gate.lock().unwrap();
    assert!(gate.check_request("acpRequest", &recovery("session", &codex::model_id(PROVIDER, "removed"))).is_err());
    let request = recovery("session", "gpt-6");
    let admitted = gate.check_request("acpRequest", &request).unwrap();
    assert!(gate.check(None, Some("session")).is_err());
    gate.observe("session", "codex", "gpt-6", Some(admitted));
    assert!(!gate.routes.contains_key("session"));
    assert!(gate.check(None, Some("session")).is_ok());
}

#[test]
fn late_account_response_cannot_replace_a_recovered_selection() {
    let (state, old, model) = ready();
    let next = state.gate.lock().unwrap().bind("new-account".into()).unwrap();
    state.commit_refresh(next, Ok(Some(connection("new/model", 2)))).unwrap();
    let mut gate = state.gate.lock().unwrap();
    gate.observe("session", "codex", &model, Some(old));
    assert!(gate.check(None, Some("session")).is_err());
    let new_model = codex::model_id(PROVIDER, "new/model");
    let admitted = gate.check_request("acpRequest", &recovery("session", &new_model)).unwrap();
    gate.observe("session", "codex", &new_model, Some(admitted));
    gate.observe("session", "codex", &model, Some(old));
    gate.observe("session", "codex", "gpt-6", Some(old));
    assert_eq!(gate.routes["session"].model, new_model);
    assert!(gate.check(None, Some("session")).is_ok());
}

#[test]
fn acp_v2_creation_applies_enterprise_and_execution_cannot_reauthorize() {
    let (state, _, model) = ready();
    let mut gate = state.gate.lock().unwrap();
    let config = json!([{"configId":"model","type":"id","value":model}]);
    let create = json!({"method":"session/new","params":{"configOptions":config}});
    assert!(gate.uses("acpRequest", &create));
    assert!(gate::confirms_model("acpRequest", &create));
    gate.invalidate().unwrap();
    assert!(gate.check_request("acpRequest", &create).is_err());
    for method in ["session/prompt", "_codex/session_retry", "_session/steering"] {
        let request = json!({"method":method,"params":{"sessionId":"session","configOptions":config}});
        assert!(!gate::confirms_model("acpRequest", &request));
        assert!(gate.check_request("acpRequest", &request).is_err());
    }
    let legacy = json!({"sessionId":"session","_meta":{"alwith":{"model":"gpt-6","accountModelSelection":true}}});
    // Legacy callers retain explicit recovery alongside ACP v2 model options.
    assert!(gate.check_request("sessionResume", &legacy).is_ok());
}

#[test]
fn admission_errors_distinguish_account_changes_from_catalog_loss() {
    let (state, generation, _) = ready();
    state.commit_refresh(generation, Ok(None)).unwrap();
    let reason = state.gate.lock().unwrap().check(None, Some("session")).unwrap_err();
    assert!(reason.contains("authorization or its model catalog is unavailable"));
    assert!(!reason.contains("account changed"));
    state.commit_refresh(generation, Ok(Some(connection("replacement/model", 2)))).unwrap();
    let reason = state.gate.lock().unwrap().check(None, Some("session")).unwrap_err();
    assert!(reason.contains("removed from the enterprise catalog"));
    state.gate.lock().unwrap().invalidate().unwrap();
    let reason = state.gate.lock().unwrap().check(None, Some("session")).unwrap_err();
    assert!(reason.contains("account changed"));
}

#[test]
fn runtime_and_raw_acp_lifecycle_requests_share_model_admission() {
    let (state, _, model) = ready();
    let gate = state.gate.lock().unwrap();
    for method in [
        "sessionNew",
        "session/new",
        "sessionResume",
        "session/resume",
        "sessionLoad",
        "session/load",
        "sessionFork",
        "session/fork",
    ] {
        for body in [
            json!({"sessionId":"session","configOptions":[{"configId":"model","type":"id","value":model}]}),
            json!({"sessionId":"session","_meta":{"alwith":{"model":model,"accountModelSelection":true}}}),
            json!({"sessionId":"session","meta":{"alwith":{"model":model,"accountModelSelection":true}}}),
        ] {
            let raw = json!({"agentId":"codex","method":method,"params":body});
            assert!(gate.check_request(method, &body).is_ok());
            assert!(gate.check_request("acpRequest", &raw).is_ok());
            assert!(gate.uses(method, &body));
            assert!(gate.uses("acpRequest", &raw));
            assert!(gate::confirms_model(method, &body));
            assert!(gate::confirms_model("acpRequest", &raw));
        }
    }
}
