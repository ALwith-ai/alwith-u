//! The machines this computer runs agents on besides itself: a desktop that lets other devices in, or a
//! sandbox. Each is known by the one line it showed, and has a window of its own whose agent is that
//! machine's. What is asked of such an agent is that machine's to configure, so nothing of this computer's
//! providers or organization applies to it.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tauri::{AppHandle, Manager, WebviewWindow};

/// The name of a machine's agent in the Runtime, before the machine's own name.
const AGENT: &str = "machine:";
/// The label of a machine's window, before the machine's own name.
const WINDOW: &str = "machine-";

/// One machine, as its line named it. The token is as secret as a password: the list lives apart from
/// ordinary settings and only the machine's own window is told it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Machine {
    /// What its agent and its window are named after: the start of its fingerprint.
    id: String,
    name: String,
    url: String,
    token: String,
    fingerprint: String,
    relay: Option<String>,
}

/// Reads a value as the part of an address after `#` wrote it.
fn decoded(value: &str) -> Result<String, String> {
    let mut bytes = Vec::with_capacity(value.len());
    let mut rest = value.bytes();
    while let Some(byte) = rest.next() {
        if byte != b'%' {
            bytes.push(byte);
            continue;
        }
        let pair = [
            rest.next().ok_or("The line ends inside an escape")?,
            rest.next().ok_or("The line ends inside an escape")?,
        ];
        let pair = std::str::from_utf8(&pair).map_err(|_| "The line has an escape that is not one")?;
        bytes.push(u8::from_str_radix(pair, 16).map_err(|_| "The line has an escape that is not one")?);
    }
    String::from_utf8(bytes).map_err(|_| "The line is not text".into())
}

/// The machine a line names: `wss://address/acp#token=…&fingerprint=…&name=…&relay=…`.
fn parse(line: &str) -> Result<Machine, String> {
    let (url, said) = line.trim().split_once('#').ok_or("The line names no token")?;
    let address = url.strip_prefix("wss://").ok_or("The line does not start with wss://")?;
    let mut machine = Machine {
        id: String::new(),
        name: address.split('/').next().unwrap_or(address).to_string(),
        url: url.to_string(),
        token: String::new(),
        fingerprint: String::new(),
        relay: None,
    };
    for pair in said.split('&') {
        let (key, value) = pair.split_once('=').ok_or("The line has a part that says nothing")?;
        let value = decoded(value)?;
        match key {
            "token" => machine.token = value,
            "fingerprint" => machine.fingerprint = value,
            "name" => machine.name = value,
            "relay" => machine.relay = Some(value),
            // A line of a later version may say more.
            _ => {}
        }
    }
    if machine.token.is_empty() {
        return Err("The line names no token".into());
    }
    if machine.fingerprint.len() != 64
        || !machine.fingerprint.bytes().all(|byte| matches!(byte, b'0'..=b'9' | b'a'..=b'f'))
    {
        return Err("The line names no fingerprint".into());
    }
    machine.id = machine.fingerprint[..32].to_string();
    Ok(machine)
}

/// Whether a request is for the agent of another machine. Such an agent is asked only by that machine's
/// window, and that window asks no other agent.
pub fn admit(window: &str, params: Option<&Value>) -> Result<bool, String> {
    let agent = params.and_then(|params| params["agentId"].as_str());
    match (agent.and_then(|agent| agent.strip_prefix(AGENT)), window.strip_prefix(WINDOW)) {
        (Some(machine), Some(own)) if machine == own => Ok(true),
        (Some(_), _) => Err("This window does not hold that machine".into()),
        (None, Some(_)) if agent.is_some() => Err("A machine's window holds only that machine's agent".into()),
        (None, _) => Ok(false),
    }
}

fn path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_data_dir().map_err(|error| error.to_string())?.join("machines.json"))
}

fn read(path: &Path) -> Result<Vec<Machine>, String> {
    match std::fs::read(path) {
        // Parser diagnostics can quote input; never include the file's contents.
        Ok(bytes) => serde_json::from_slice(&bytes)
            .map_err(|error| format!("Invalid machines at line {}, column {}", error.line(), error.column())),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(Vec::new()),
        Err(error) => Err(error.to_string()),
    }
}

/// What the settings page shows of the machines: nothing that lets anyone in.
fn shown(machines: &[Machine]) -> Value {
    machines.iter().map(|machine| json!({"id": machine.id, "name": machine.name, "address": machine.url})).collect()
}

fn settings_window(window: &WebviewWindow) -> Result<(), String> {
    if window.label() == "settings" { Ok(()) } else { Err("Machines access denied".into()) }
}

#[tauri::command]
pub fn machines_list(app: AppHandle, window: WebviewWindow) -> Result<Value, String> {
    settings_window(&window)?;
    Ok(shown(&read(&path(&app)?)?))
}

/// Adds the machine a line names. One that is known already is known anew, by what the line says now.
#[tauri::command]
pub fn machines_add(app: AppHandle, window: WebviewWindow, line: String) -> Result<Value, String> {
    settings_window(&window)?;
    let machine = parse(&line)?;
    let path = path(&app)?;
    let mut machines = read(&path)?;
    machines.retain(|known| known.id != machine.id);
    machines.push(machine);
    crate::secret_store::write_json(&path, &machines)?;
    Ok(shown(&machines))
}

#[tauri::command]
pub fn machines_remove(app: AppHandle, window: WebviewWindow, id: String) -> Result<Value, String> {
    settings_window(&window)?;
    let path = path(&app)?;
    let mut machines = read(&path)?;
    machines.retain(|known| known.id != id);
    crate::secret_store::write_json(&path, &machines)?;
    Ok(shown(&machines))
}

/// What a machine's own window holds its agent with.
#[tauri::command]
pub fn machine_launch(app: AppHandle, window: WebviewWindow) -> Result<Value, String> {
    let id = window.label().strip_prefix(WINDOW).ok_or("This window is not a machine's")?;
    let machine =
        read(&path(&app)?)?.into_iter().find(|known| known.id == id).ok_or("This machine is no longer known")?;
    Ok(json!({
        "name": machine.name,
        "agentId": format!("{AGENT}{}", machine.id),
        "launch": {
            "engine": "codex",
            "remote": {
                "url": machine.url,
                "token": machine.token,
                "fingerprint": machine.fingerprint,
                "relay": machine.relay,
            },
        },
    }))
}

#[cfg(test)]
#[path = "__tests__/machines.rs"]
mod tests;
