use super::*;

#[test]
fn the_invitation_carries_the_address_and_what_the_other_device_must_know() {
    let line = invitation("192.168.1.20".parse().unwrap(), 47317, "word", "ab12", "Studio.local");
    assert_eq!(
        line,
        "wss://192.168.1.20:47317/acp#token=word&fingerprint=ab12&name=Studio&relay=wss%3A%2F%2Frelay.alwith.ai%2Fv1%2Fws"
    );
    // A name is written so that it stays one value of the line, whatever is in it, and so is the relay.
    let line = invitation("fe80::1".parse().unwrap(), 47317, "word", "ab12", "N&Y café");
    assert_eq!(
        line,
        "wss://[fe80::1]:47317/acp#token=word&fingerprint=ab12&name=N%26Y%20caf%C3%A9&relay=wss%3A%2F%2Frelay.alwith.ai%2Fv1%2Fws"
    );
}

#[test]
fn tokens_are_long_and_never_repeat() {
    let (first, second) = (new_token(), new_token());
    assert_eq!(first.len(), 64);
    assert!(first.bytes().all(|byte| byte.is_ascii_hexdigit()));
    assert_ne!(first, second);
}

#[test]
fn credentials_survive_a_restart_and_a_missing_file_means_none_yet() {
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path().join("hosting.json");
    assert_eq!(read_credentials(&path).unwrap(), None);
    let kept = Credentials { token: new_token(), identity: Some(json!({"certificate": "c", "key": "k"})) };
    crate::secret_store::write_json(&path, &kept).unwrap();
    assert_eq!(read_credentials(&path).unwrap(), Some(kept));
}

#[test]
fn unreadable_credentials_are_reported_without_their_contents() {
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path().join("hosting.json");
    std::fs::write(&path, "{\"token\": secret-value").unwrap();
    let error = read_credentials(&path).unwrap_err();
    assert!(error.starts_with("Invalid hosting credentials"));
    assert!(!error.contains("secret-value"));
}
