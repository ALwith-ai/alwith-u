use super::*;

const FINGERPRINT: &str = "e5b308e185c4789b59a509eb4219afeeeb70f4c22c46a33b885e109b5bb5d56b";

#[test]
fn a_line_names_a_machine() {
    let machine = parse(&format!(
        " wss://192.168.1.20:47317/acp#token=word&fingerprint={FINGERPRINT}&name=N%26Y%20caf%C3%A9&relay=wss%3A%2F%2Frelay.alwith.ai%2Fv1%2Fws&later=more\n"
    ))
    .unwrap();
    assert_eq!(
        machine,
        Machine {
            id: FINGERPRINT[..32].into(),
            name: "N&Y café".into(),
            url: "wss://192.168.1.20:47317/acp".into(),
            token: "word".into(),
            fingerprint: FINGERPRINT.into(),
            relay: Some("wss://relay.alwith.ai/v1/ws".into()),
        }
    );
    // A machine that says no name is called by its address, and one that names no relay is met at none.
    let plain = parse(&format!("wss://[fe80::1]:47317/acp#token=word&fingerprint={FINGERPRINT}")).unwrap();
    assert_eq!((plain.name.as_str(), plain.relay), ("[fe80::1]:47317", None));
}

#[test]
fn a_line_that_lets_nobody_in_names_no_machine() {
    for line in [
        "wss://host/acp",
        &format!("ws://host/acp#token=word&fingerprint={FINGERPRINT}"),
        &format!("wss://host/acp#fingerprint={FINGERPRINT}"),
        "wss://host/acp#token=word",
        "wss://host/acp#token=word&fingerprint=ab12",
        &format!("wss://host/acp#token=word&fingerprint={FINGERPRINT}&name=%4"),
        &format!("wss://host/acp#token=word&fingerprint={FINGERPRINT}&name=%zz"),
    ] {
        assert!(parse(line).is_err(), "{line}");
    }
}

#[test]
fn a_machines_agent_is_asked_only_by_its_own_window() {
    let of = |agent: &str| json!({"agentId": agent});
    assert_eq!(admit("machine-ab12", Some(&of("machine:ab12"))), Ok(true));
    assert!(admit("machine-ab12", Some(&of("machine:cd34"))).is_err());
    assert!(admit("main", Some(&of("machine:ab12"))).is_err());
    // A machine's window asks this computer's agent nothing, and what names no agent is asked as ever.
    assert!(admit("machine-ab12", Some(&of("codex"))).is_err());
    assert_eq!(admit("machine-ab12", Some(&json!({}))), Ok(false));
    assert_eq!(admit("machine-ab12", None), Ok(false));
    assert_eq!(admit("main", Some(&of("codex"))), Ok(false));
}

#[test]
fn what_the_settings_show_of_a_machine_lets_nobody_in() {
    let machine = parse(&format!("wss://host:1/acp#token=word&fingerprint={FINGERPRINT}&name=Studio")).unwrap();
    let shown = shown(&[machine]).to_string();
    assert!(shown.contains("Studio") && !shown.contains("word") && !shown.contains(&FINGERPRINT[32..]));
}
