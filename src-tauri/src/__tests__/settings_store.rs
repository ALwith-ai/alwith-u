use super::*;
use serde_json::json;
fn changes(value: Value) -> BTreeMap<String, Value> {
    serde_json::from_value(value).unwrap()
}
#[test]
fn image_configuration_is_atomic_private_and_revision_checked() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = SettingsStore::load(dir.path().into()).unwrap();
    let revision = store.snapshot().unwrap().0;
    store
        .save_image_provider_for("seedream", "https://images.example/v1", Some("private-image-key"), revision, None)
        .unwrap();
    assert!(!std::fs::read_to_string(dir.path().join("settings.json")).unwrap().contains("private-image-key"));
    assert!(store.update(changes(json!({"images.seedream.apiKey":"exposed"})), None).is_err());
    assert!(
        store
            .save_image_provider_for("seedream", "https://wrong.example/v1", Some("wrong-key"), revision, None)
            .is_err()
    );
    let mut restored = SettingsStore::load(dir.path().into()).unwrap();
    assert_eq!(restored.values["images.seedream.baseUrl"], "https://images.example/v1");
    assert_eq!(restored.secret("images.seedream.apiKey").unwrap().as_deref(), Some("private-image-key"));
    let revision = restored.snapshot().unwrap().0;
    restored.save_image_provider_for("seedream", "https://images.example/v1", Some(""), revision, None).unwrap();
    assert!(SettingsStore::load(dir.path().into()).unwrap().secret("images.seedream.apiKey").unwrap().is_none());
}
#[test]
fn migrates_preferences_and_voice_once_without_resurrecting_keys() {
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(dir.path().join("preferences.json"), r#"{"language":"zh-CN","zoomLevel":1.2}"#).unwrap();
    std::fs::write(
        dir.path().join("voice-settings.json"),
        r#"{"enabled":false,"settings":{"provider":"doubao","doubaoResourceId":""}}"#,
    )
    .unwrap();
    std::fs::write(dir.path().join("voice-credentials.json"), r#"{"doubao":"test-secret"}"#).unwrap();
    let mut store = SettingsStore::load(dir.path().into()).unwrap();
    assert_eq!(store.values["general.language"], json!("zh-CN"));
    assert_eq!(store.values["voice.enabled"], false);
    assert_eq!(store.values["voice.doubao.resourceId"], "volc.seedasr.sauc.duration");
    assert_eq!(store.secret("voice.doubao.apiKey").unwrap().as_deref(), Some("test-secret"));
    store.remove_secret("voice.doubao.apiKey").unwrap();
    let restarted = SettingsStore::load(dir.path().into()).unwrap();
    assert_eq!(restarted.secret("voice.doubao.apiKey").unwrap(), None);
    assert!(!std::fs::read_to_string(dir.path().join("settings.json")).unwrap().contains("test-secret"));
}
#[test]
fn ordinary_updates_reject_secrets_unknown_keys_and_stale_forms() {
    let dir = tempfile::tempdir().unwrap();
    let mut s = SettingsStore::load(dir.path().into()).unwrap();
    assert!(s.update(changes(json!({"voice.doubao.apiKey":"secret"})), None).is_err());
    assert!(s.update(changes(json!({"unknown.option":true})), None).is_err());
    let revision = s.snapshot().unwrap().0;
    s.update(changes(json!({"voice.enabled":false})), None).unwrap();
    assert!(s.update(changes(json!({"voice.provider":"vui"})), Some(revision)).is_err());
    assert_eq!(s.values["voice.enabled"], false);
}

#[test]
fn chat_window_transparency_survives_restart_and_rejects_non_boolean_values() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = SettingsStore::load(dir.path().into()).unwrap();
    for transparent in [false, true] {
        store.update(changes(json!({"chat.windowTransparent": transparent})), None).unwrap();
        store = SettingsStore::load(dir.path().into()).unwrap();
        assert_eq!(store.snapshot().unwrap().1["chat.windowTransparent"], transparent);
    }
    let revision = store.snapshot().unwrap().0;
    assert!(store.update(changes(json!({"chat.windowTransparent": "false"})), None).is_err());
    assert_eq!(store.snapshot().unwrap().0, revision);
    assert_eq!(store.values["chat.windowTransparent"], true);
    store.update(changes(json!({"chat.windowTransparent": null})), None).unwrap();
    assert!(!SettingsStore::load(dir.path().into()).unwrap().values.contains_key("chat.windowTransparent"));
}

#[test]
fn launcher_settings_survive_restart_and_reject_malformed_usage() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = SettingsStore::load(dir.path().into()).unwrap();
    let usage = json!({"com.apple.Safari": {"anchor": 1.5e12, "openedAt": 1.4e12, "terms": ["saf"]}});
    store.update(changes(json!({"launcher.shortcut": "Alt+Shift+Space", "launcher.usage": usage})), None).unwrap();
    store = SettingsStore::load(dir.path().into()).unwrap();
    assert_eq!(store.snapshot().unwrap().1["launcher.shortcut"], "Alt+Shift+Space");
    assert_eq!(store.snapshot().unwrap().1["launcher.usage"], usage);
    for malformed in [
        json!([]),
        json!({"a": {"anchor": 1, "openedAt": 1}}),
        json!({"a": {"anchor": "1", "openedAt": 1, "terms": []}}),
        json!({"a": {"anchor": 1, "openedAt": 1, "terms": ["a", "b", "c", "d"]}}),
        json!({"a": {"anchor": 1, "openedAt": 1, "terms": [], "extra": true}}),
    ] {
        assert!(store.update(changes(json!({"launcher.usage": malformed})), None).is_err());
    }
    assert_eq!(store.values["launcher.usage"], usage);
}

#[test]
fn migrates_legacy_chat_window_transparency() {
    let dir = tempfile::tempdir().unwrap();
    write_json(&dir.path().join("preferences.json"), &json!({"chatWindowTransparent": false})).unwrap();
    let store = SettingsStore::load(dir.path().into()).unwrap();
    assert_eq!(store.snapshot().unwrap().1["chat.windowTransparent"], false);
    assert_eq!(SettingsStore::load(dir.path().into()).unwrap().values["chat.windowTransparent"], false);
}

#[test]
fn explorer_visibility_survives_restart_and_rejects_invalid_values() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = SettingsStore::load(dir.path().into()).unwrap();
    store.update(changes(json!({"explorer.showHidden":true})), None).unwrap();
    assert!(store.update(changes(json!({"explorer.showHidden":"yes"})), None).is_err());
    let restarted = SettingsStore::load(dir.path().into()).unwrap();
    assert_eq!(restarted.values["explorer.showHidden"], true);
}
#[test]
fn voice_configuration_and_secret_survive_restart_together() {
    let dir = tempfile::tempdir().unwrap();
    let mut s = SettingsStore::load(dir.path().into()).unwrap();
    s.save_voice(
        changes(json!({"voice.provider":"doubao"})),
        Some(("voice.doubao.apiKey".into(), "test-key".into())),
        s.snapshot().unwrap().0,
        || Ok(()),
    )
    .unwrap();
    let restarted = SettingsStore::load(dir.path().into()).unwrap();
    assert_eq!(restarted.values["voice.provider"], "doubao");
    assert_eq!(restarted.secret("voice.doubao.apiKey").unwrap().as_deref(), Some("test-key"));
}

#[test]
fn failed_write_keeps_active_settings_and_old_file() {
    let dir = tempfile::tempdir().unwrap();
    let mut s = SettingsStore::load(dir.path().into()).unwrap();
    s.update(changes(json!({"voice.enabled":false})), None).unwrap();
    let old = std::fs::read(dir.path().join("settings.json")).unwrap();
    s.root = dir.path().join("blocked");
    std::fs::write(&s.root, "file").unwrap();
    assert!(s.update(changes(json!({"voice.enabled":true})), None).is_err());
    assert_eq!(s.values["voice.enabled"], false);
    assert_eq!(std::fs::read(dir.path().join("settings.json")).unwrap(), old);
}
#[test]
fn durable_commit_recovers_after_interruption_without_exposing_keys() {
    let dir = tempfile::tempdir().unwrap();
    let s = SettingsStore::load(dir.path().into()).unwrap();
    let tx = Transaction {
        settings: s.document(&changes(json!({"voice.provider":"doubao"})), 1, false),
        credentials: BTreeMap::from([("voice.doubao.apiKey".into(), "pending-key".into())]),
    };
    write_json(&dir.path().join(".settings-transaction.json"), &tx).unwrap();
    let restarted = SettingsStore::load(dir.path().into()).unwrap();
    assert_eq!(restarted.secret("voice.doubao.apiKey").unwrap().as_deref(), Some("pending-key"));
    assert_eq!(restarted.values["voice.provider"], "doubao");
    assert!(!dir.path().join(".settings-transaction.json").exists());
    assert!(!serde_json::to_string(&restarted.snapshot().unwrap()).unwrap().contains("pending-key"));
}
#[test]
fn partial_commit_blocks_reads_until_recovery() {
    let dir = tempfile::tempdir().unwrap();
    let mut s = SettingsStore::load(dir.path().into()).unwrap();
    // A directory cannot be replaced by a settings file; credentials are already committed.
    std::fs::remove_file(dir.path().join("settings.json")).unwrap();
    std::fs::create_dir(dir.path().join("settings.json")).unwrap();
    assert!(
        s.save_voice(
            changes(json!({"voice.provider":"doubao"})),
            Some(("voice.doubao.apiKey".into(), "pending".into())),
            s.snapshot().unwrap().0,
            || Ok(())
        )
        .is_err()
    );
    assert!(s.snapshot().is_err());
    assert!(s.secret("voice.doubao.apiKey").is_err());
    assert!(s.update(changes(json!({"voice.enabled":false})), None).is_err());
    std::fs::remove_dir(dir.path().join("settings.json")).unwrap();
    let restarted = SettingsStore::load(dir.path().into()).unwrap();
    assert_eq!(restarted.values["voice.provider"], "doubao");
    assert_eq!(restarted.secret("voice.doubao.apiKey").unwrap().as_deref(), Some("pending"));
}
#[test]
fn browser_migration_is_one_time_and_does_not_overwrite_native_settings() {
    let dir = tempfile::tempdir().unwrap();
    let mut s = SettingsStore::load(dir.path().into()).unwrap();
    s.update(changes(json!({"appearance.theme":"dark"})), None).unwrap();
    s.import_browser(changes(json!({"appearance.theme":"light","editor.fontSize":18}))).unwrap();
    assert_eq!(s.values["appearance.theme"], "dark");
    assert_eq!(s.values["editor.fontSize"], 18);
    s.update(changes(json!({"editor.fontSize":null})), None).unwrap();
    let mut restarted = SettingsStore::load(dir.path().into()).unwrap();
    restarted.import_browser(changes(json!({"editor.fontSize":18}))).unwrap();
    assert!(!restarted.values.contains_key("editor.fontSize"));
}
#[test]
fn corrupt_settings_are_not_overwritten_and_parse_errors_do_not_echo_values() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("settings.json");
    std::fs::write(&path, "\"private-input\"").unwrap();
    let error = SettingsStore::load(dir.path().into()).err().unwrap();
    assert!(!error.contains("private-input"));
    assert_eq!(std::fs::read_to_string(path).unwrap(), "\"private-input\"");
}
#[test]
fn validates_voice_modes_and_silence_limits_at_the_native_boundary() {
    let dir = tempfile::tempdir().unwrap();
    let mut s = SettingsStore::load(dir.path().into()).unwrap();
    for mode in ["dictation", "send", "handsfree"] {
        s.update(changes(json!({"voice.inputMode":mode})), None).unwrap();
    }
    for mode in ["none", "scale", "auto"] {
        s.update(changes(json!({"chat.navigationSoundMode":mode})), None).unwrap();
    }
    for font in ["lora", "inter", "system", "opendyslexic"] {
        s.update(changes(json!({"chat.fontFamily":font})), None).unwrap();
    }
    s.update(changes(json!({"chat.fontSize":16})), None).unwrap();
    assert!(s.update(changes(json!({"chat.fontFamily":"comic"})), None).is_err());
    assert!(s.update(changes(json!({"chat.fontSize":15})), None).is_err());
    assert!(s.update(changes(json!({"voice.doubao.resourceId":"invalid resource"})), None).is_err());
    assert!(
        s.update(
            changes(
                json!({"voice.silence":{"threshold":0,"silenceMs":1400,"initialSilenceMs":10000,"maxDurationMs":60000}})
            ),
            None
        )
        .is_err()
    );
    s.update(changes(json!({"voice.silence":{"threshold":0.015,"silenceMs":1400,"initialSilenceMs":10000,"maxDurationMs":60000}})),None).unwrap();
}
#[test]
fn rejected_voice_saves_do_not_cancel_recording() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = SettingsStore::load(dir.path().into()).unwrap();
    let old = store.snapshot().unwrap().0;
    store.update(changes(json!({"voice.enabled":false})), None).unwrap();
    let mut cancelled = false;
    assert!(
        store
            .save_voice(
                changes(json!({"voice.provider":"doubao"})),
                Some(("voice.doubao.apiKey".into(), "test-key".into())),
                old,
                || {
                    cancelled = true;
                    Ok(())
                }
            )
            .is_err()
    );
    assert!(!cancelled);
    assert!(
        store
            .save_voice(changes(json!({"voice.provider":"invalid"})), None, store.snapshot().unwrap().0, || {
                cancelled = true;
                Ok(())
            })
            .is_err()
    );
    assert!(!cancelled);
    assert_eq!(store.secret("voice.doubao.apiKey").unwrap(), None);
}

#[test]
fn pane_order_survives_restart_and_rejects_malformed_orders() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = SettingsStore::load(dir.path().into()).unwrap();
    store.update(changes(json!({"appearance.paneOrder": ["browser", "chat", "preview"]})), None).unwrap();
    store = SettingsStore::load(dir.path().into()).unwrap();
    assert_eq!(store.values["appearance.paneOrder"], json!(["browser", "chat", "preview"]));
    for invalid in [json!("chat"), json!(["chat", "chat"]), json!(["Chat"]), json!(["side-pane"]), json!([1])] {
        assert!(store.update(changes(json!({"appearance.paneOrder": invalid})), None).is_err());
    }
    assert_eq!(store.values["appearance.paneOrder"], json!(["browser", "chat", "preview"]));
}

#[test]
fn computer_preference_survives_restart_and_rejects_non_boolean_values() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = SettingsStore::load(dir.path().into()).unwrap();
    assert!(!store.values.contains_key("computer.enabled"));
    for enabled in [true, false] {
        store.update(changes(json!({"computer.enabled": enabled})), None).unwrap();
        store = SettingsStore::load(dir.path().into()).unwrap();
        assert_eq!(store.values["computer.enabled"], enabled);
    }
    assert!(store.update(changes(json!({"computer.enabled": "true"})), None).is_err());
}

#[test]
fn collections_persist_references_and_reject_invalid_memberships() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = SettingsStore::load(dir.path().into()).unwrap();
    let data = json!({"collections": {
        "collection-default": {"id":"collection-default","name":"","collapsed":false,"sessionIds":["one"]},
        "work": {"id":"work","name":"Work","collapsed":true,"emoji":"📦","sessionIds":["two"]}
    }, "order":["collection-default","work"]});
    store.update(changes(json!({"collections.data":data})), None).unwrap();
    let restarted = SettingsStore::load(dir.path().into()).unwrap();
    assert_eq!(restarted.values["collections.data"], data);
    let mut duplicate = data.clone();
    duplicate["collections"]["work"]["sessionIds"] = json!(["one"]);
    assert!(store.update(changes(json!({"collections.data":duplicate})), None).is_err());
    let mut metadata = data.clone();
    metadata["sessionMeta"] = json!({"one":{"title":"Second store"}});
    assert!(store.update(changes(json!({"collections.data":metadata})), None).is_err());
    let mut order = data.clone();
    order["order"] = json!(["work", "collection-default"]);
    assert!(store.update(changes(json!({"collections.data":order})), None).is_err());
    assert_eq!(store.values["collections.data"], data);
}

#[test]
fn migrates_retired_trackpad_preference_without_overwriting_current_choice() {
    for (legacy, current, expected) in [(true, None, true), (false, None, false), (true, Some(false), false)] {
        let dir = tempfile::tempdir().unwrap();
        let store = SettingsStore::load(dir.path().into()).unwrap();
        let mut values = changes(json!({"trackpad.enabled": legacy, "appearance.theme": "dark"}));
        if let Some(current) = current {
            values.insert("appearance.threeFingerSwipe".into(), json!(current));
        }
        write_json(&dir.path().join("settings.json"), &store.document(&values, 7, true)).unwrap();
        let mut migrated = SettingsStore::load(dir.path().into()).unwrap();
        assert_eq!(migrated.values["appearance.threeFingerSwipe"], expected);
        assert_eq!(migrated.values["appearance.theme"], "dark");
        assert_eq!(migrated.snapshot().unwrap().0, 7);
        assert!(migrated.browser_migrated());
        assert!(!migrated.values.contains_key("trackpad.enabled"));
        assert!(migrated.update(changes(json!({"trackpad.enabled": true})), None).is_err());
        let persisted = read_json::<BTreeMap<String, Value>>(&dir.path().join("settings.json")).unwrap().unwrap();
        assert!(!persisted.contains_key("trackpad.enabled"));
        let restarted = SettingsStore::load(dir.path().into()).unwrap();
        assert_eq!(restarted.values, migrated.values);
    }
}

#[test]
fn recovers_transaction_with_retired_trackpad_preference() {
    let dir = tempfile::tempdir().unwrap();
    let store = SettingsStore::load(dir.path().into()).unwrap();
    let tx = Transaction {
        settings: store.document(&changes(json!({"trackpad.enabled": false})), 4, true),
        credentials: BTreeMap::from([("voice.doubao.apiKey".into(), "pending-key".into())]),
    };
    write_json(&dir.path().join(".settings-transaction.json"), &tx).unwrap();
    let recovered = SettingsStore::load(dir.path().into()).unwrap();
    assert_eq!(recovered.values["appearance.threeFingerSwipe"], false);
    assert!(!recovered.values.contains_key("trackpad.enabled"));
    assert_eq!(recovered.secret("voice.doubao.apiKey").unwrap().as_deref(), Some("pending-key"));
    assert!(!dir.path().join(".settings-transaction.json").exists());
}

#[test]
fn invalid_retired_trackpad_preference_leaves_storage_untouched() {
    let dir = tempfile::tempdir().unwrap();
    let store = SettingsStore::load(dir.path().into()).unwrap();
    let path = dir.path().join("settings.json");
    write_json(&path, &store.document(&changes(json!({"trackpad.enabled": "invalid"})), 1, true)).unwrap();
    let original = std::fs::read(&path).unwrap();
    assert!(SettingsStore::load(dir.path().into()).is_err());
    assert_eq!(std::fs::read(path).unwrap(), original);
}

#[test]
fn unrecognized_disk_fields_survive_all_writes_without_entering_snapshots() {
    let dir = tempfile::tempdir().unwrap();
    let store = SettingsStore::load(dir.path().into()).unwrap();
    let retained = changes(json!({
        "retired.option": {"nested": [1, false]},
        "future.option": null,
        "voice.retired.apiKey": "private-legacy-value"
    }));
    let mut values = retained.clone();
    values.insert("appearance.theme".into(), json!("dark"));
    write_json(&dir.path().join("settings.json"), &store.document(&values, 3, false)).unwrap();
    let mut store = SettingsStore::load(dir.path().into()).unwrap();
    assert_eq!(store.snapshot().unwrap().1, changes(json!({"appearance.theme": "dark"})));
    store.update(changes(json!({"general.language": "zh-CN"})), None).unwrap();
    store.import_browser(changes(json!({"editor.fontSize": 18, "editor.retiredOption": true}))).unwrap();
    store.set_secret("voice.doubao.apiKey", "current-key").unwrap();
    store.remove_secret("voice.doubao.apiKey").unwrap();
    let disk = read_json::<BTreeMap<String, Value>>(&dir.path().join("settings.json")).unwrap().unwrap();
    for (key, value) in retained {
        assert_eq!(disk[&key], value);
        assert!(!store.snapshot().unwrap().1.contains_key(&key));
    }
    assert!(!store.values.contains_key("editor.retiredOption"));
    let restarted = SettingsStore::load(dir.path().into()).unwrap();
    assert_eq!(restarted.values, store.values);
    assert_eq!(restarted.unrecognized, store.unrecognized);
    assert!(restarted.browser_migrated());
}

#[test]
fn transaction_recovery_preserves_unrecognized_fields_privately() {
    let dir = tempfile::tempdir().unwrap();
    let store = SettingsStore::load(dir.path().into()).unwrap();
    let tx = Transaction {
        settings: store.document(
            &changes(json!({"future.option": {"enabled": true}, "voice.enabled": false})),
            8,
            true,
        ),
        credentials: BTreeMap::new(),
    };
    write_json(&dir.path().join(".settings-transaction.json"), &tx).unwrap();
    let mut recovered = SettingsStore::load(dir.path().into()).unwrap();
    assert_eq!(recovered.snapshot().unwrap().1, changes(json!({"voice.enabled": false})));
    recovered.update(changes(json!({"appearance.theme": "dark"})), None).unwrap();
    let disk = read_json::<BTreeMap<String, Value>>(&dir.path().join("settings.json")).unwrap().unwrap();
    assert_eq!(disk["future.option"], json!({"enabled": true}));
    assert!(!dir.path().join(".settings-transaction.json").exists());
}

#[test]
fn compatibility_does_not_accept_invalid_known_values_or_future_schemas() {
    let dir = tempfile::tempdir().unwrap();
    let store = SettingsStore::load(dir.path().into()).unwrap();
    let path = dir.path().join("settings.json");
    for document in [
        store.document(&changes(json!({"appearance.theme": 42, "future.option": true})), 1, true),
        changes(json!({"$schemaVersion": 2, "$revision": 1, "$browserMigrated": true})),
    ] {
        write_json(&path, &document).unwrap();
        let original = std::fs::read(&path).unwrap();
        assert!(SettingsStore::load(dir.path().into()).is_err());
        assert_eq!(std::fs::read(&path).unwrap(), original);
    }
}

#[test]
fn trackpad_master_survives_restart_independently_of_legacy_gesture_migration() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = SettingsStore::load(dir.path().into()).unwrap();
    store
        .update(changes(json!({"appearance.trackpadEnabled": false, "appearance.threeFingerSwipe": true})), None)
        .unwrap();
    let restarted = SettingsStore::load(dir.path().into()).unwrap();
    assert_eq!(restarted.values["appearance.trackpadEnabled"], false);
    assert_eq!(restarted.values["appearance.threeFingerSwipe"], true);
    assert!(store.update(changes(json!({"appearance.trackpadEnabled": "false"})), None).is_err());
}

#[test]
fn mobile_bridge_preference_survives_restart_and_rejects_non_boolean_values() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = SettingsStore::load(dir.path().into()).unwrap();
    store.update(changes(json!({"mobile.bridgeEnabled": true})), None).unwrap();
    assert!(store.update(changes(json!({"mobile.bridgeEnabled": "true"})), None).is_err());
    let restarted = SettingsStore::load(dir.path().into()).unwrap();
    assert_eq!(restarted.values["mobile.bridgeEnabled"], true);
}

#[test]
fn retired_credentials_survive_startup_and_writes_without_becoming_accessible() {
    let dir = tempfile::tempdir().unwrap();
    let retired = "retired.images.apiKey";
    let credentials = BTreeMap::from([(retired.to_owned(), "retired-secret".to_owned())]);
    write_json(&dir.path().join("credentials.json"), &credentials).unwrap();
    let mut store = SettingsStore::load(dir.path().into()).unwrap();
    assert!(store.secret(retired).is_err());
    assert!(store.set_secret(retired, "replacement").is_err());
    assert!(store.remove_secret(retired).is_err());
    store.update(changes(json!({"appearance.theme": "dark"})), None).unwrap();
    store.set_secret("voice.doubao.apiKey", "current-secret").unwrap();
    store.remove_secret("voice.doubao.apiKey").unwrap();
    let restarted = SettingsStore::load(dir.path().into()).unwrap();
    assert_eq!(restarted.secrets.snapshot(), credentials);
    assert!(!serde_json::to_string(&restarted.snapshot().unwrap()).unwrap().contains("retired-secret"));
}

#[test]
fn transaction_recovery_preserves_retired_credentials() {
    let dir = tempfile::tempdir().unwrap();
    let store = SettingsStore::load(dir.path().into()).unwrap();
    let credentials = BTreeMap::from([("retired.images.apiKey".into(), "retired-secret".into())]);
    let tx = Transaction { settings: store.document(&BTreeMap::new(), 3, true), credentials: credentials.clone() };
    write_json(&dir.path().join(".settings-transaction.json"), &tx).unwrap();
    let recovered = SettingsStore::load(dir.path().into()).unwrap();
    assert_eq!(recovered.secrets.snapshot(), credentials);
    assert!(!dir.path().join(".settings-transaction.json").exists());
}

#[test]
fn stored_known_credentials_still_require_valid_values() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("credentials.json");
    write_json(&path, &json!({"voice.doubao.apiKey": ""})).unwrap();
    let original = std::fs::read(&path).unwrap();
    assert!(SettingsStore::load(dir.path().into()).is_err());
    assert_eq!(std::fs::read(path).unwrap(), original);
}

#[test]
fn legacy_voice_migration_preserves_retired_provider_credentials() {
    let dir = tempfile::tempdir().unwrap();
    write_json(
        &dir.path().join("voice-credentials.json"),
        &json!({"retired": "old-secret", "doubao": "current-secret"}),
    )
    .unwrap();
    let store = SettingsStore::load(dir.path().into()).unwrap();
    assert_eq!(store.secret("voice.doubao.apiKey").unwrap().as_deref(), Some("current-secret"));
    assert!(store.secret("voice.retired.apiKey").is_err());
    assert_eq!(store.secrets.snapshot()["voice.retired.apiKey"], "old-secret");
}

#[test]
fn image_provider_credentials_are_independent() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = SettingsStore::load(dir.path().into()).unwrap();
    let revision = store.snapshot().unwrap().0;
    store.save_image_provider_for("seedream", "", Some("seedream-key"), revision, None).unwrap();
    let revision = store.snapshot().unwrap().0;
    store.save_image_provider_for("minimax", "https://api.minimax.cn/v1", Some("minimax-key"), revision, None).unwrap();
    assert!(store.update(changes(json!({"images.minimax.apiKey":"exposed"})), None).is_err());
    assert!(!std::fs::read_to_string(dir.path().join("settings.json")).unwrap().contains("minimax-key"));
    let revision = store.snapshot().unwrap().0;
    store.save_image_provider_for("minimax", "", Some(""), revision, None).unwrap();
    assert!(store.secret("images.minimax.apiKey").unwrap().is_none());
    assert_eq!(store.secret("images.seedream.apiKey").unwrap().as_deref(), Some("seedream-key"));
}
