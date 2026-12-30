//! Other devices run agents on this computer: while the setting is on, the Runtime serves ACP to them.
//! The Runtime does the serving; this decides when, keeps the certificate and each device's token across
//! restarts, and words the address each device is given. Devices are let in one by one, so that one is taken
//! back without the others noticing.
use crate::runtime::RuntimeState;
use alwith_api::RuntimeClient;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::net::{IpAddr, SocketAddr, UdpSocket};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{AppHandle, Manager, WebviewWindow};

const SETTING: &str = "hosting.enabled";
/// One port, so the address another device was given stays good across restarts.
const PORT: u16 = 47317;

#[derive(Default)]
pub struct Hosting {
    applying: tokio::sync::Mutex<()>,
    failure: Mutex<Option<String>>,
}

/// When the setting is applied. A Runtime that has just started serves nothing yet, so with the setting off it is
/// asked nothing at all.
#[derive(Clone, Copy, PartialEq)]
pub enum Moment {
    RuntimeStarted,
    SettingChanged,
}

/// The certificate the Runtime presents and the devices it lets in. They live apart from ordinary settings
/// and never enter a snapshot or an event.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
struct Credentials {
    /// What `acpServe` answered the first time; handed back so the fingerprint stays the same.
    identity: Option<Value>,
    #[serde(default)]
    devices: Vec<Device>,
}

/// One device let in: what it is called here, the token that is its alone, and the folder it is confined
/// to when it is not shown the whole computer.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
struct Device {
    name: String,
    token: String,
    folder: Option<PathBuf>,
}

impl Device {
    /// The device as the Runtime is told of it.
    fn allowed(&self) -> Value {
        json!({"name": self.name, "token": self.token, "roots": self.folder.as_ref().map(|folder| vec![folder])})
    }
}

fn credentials_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_data_dir().map_err(|error| error.to_string())?.join("hosting.json"))
}

fn read_credentials(path: &Path) -> Result<Option<Credentials>, String> {
    match std::fs::read(path) {
        // Parser diagnostics can quote input; never include the file's contents.
        Ok(bytes) => serde_json::from_slice(&bytes).map(Some).map_err(|error| {
            format!("Invalid hosting credentials at line {}, column {}", error.line(), error.column())
        }),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.to_string()),
    }
}

fn new_token() -> String {
    format!("{}{}", uuid::Uuid::new_v4().simple(), uuid::Uuid::new_v4().simple())
}

fn enabled(app: &AppHandle) -> Result<bool, String> {
    let settings = app.state::<crate::settings::SharedSettings>();
    let store = settings.0.lock().map_err(|_| "Settings lock poisoned")?;
    Ok(store.values.get(SETTING).and_then(Value::as_bool) == Some(true))
}

/// Where a device that does not reach this computer's address meets it: the relay ALwith's devices meet at.
/// What passes through is the connection the two would have had directly, which the relay cannot read.
const RELAY: &str = "wss://relay.alwith.ai/v1/ws";

/// The address of this computer on the network it reaches others through. No packet is sent.
fn network_address() -> Result<IpAddr, String> {
    let socket = UdpSocket::bind("0.0.0.0:0").map_err(|error| error.to_string())?;
    socket.connect("192.0.2.1:9").map_err(|error| format!("This computer is not on a network: {error}"))?;
    Ok(socket.local_addr().map_err(|error| error.to_string())?.ip())
}

/// Writes a value as the part of an address after `#` takes it.
fn encoded(value: &str) -> String {
    value
        .bytes()
        .map(|byte| match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' => char::from(byte).to_string(),
            other => format!("%{other:02X}"),
        })
        .collect()
}

/// Everything another device needs, as one line to copy: where, and after `#` what it must know, what to
/// call this computer among the machines it is paired with, and where to meet it away from its network.
fn invitation(address: IpAddr, port: u16, token: &str, fingerprint: &str, name: &str) -> String {
    format!(
        "wss://{}/acp#token={token}&fingerprint={fingerprint}&name={}&relay={}",
        SocketAddr::new(address, port),
        encoded(name.strip_suffix(".local").unwrap_or(name)),
        encoded(RELAY)
    )
}

async fn serving(client: &RuntimeClient) -> Result<Value, String> {
    client.request("acpServing", None).await.map_err(crate::runtime::request_error)
}

/// Brings the Runtime in line with the setting. A Runtime that is not running has nothing to bring in
/// line: its next start applies the setting.
async fn reconcile(app: &AppHandle, moment: Moment) -> Result<(), String> {
    let Ok(client) = app.state::<RuntimeState>().current() else { return Ok(()) };
    if !enabled(app)? {
        if moment == Moment::SettingChanged {
            // Taking back what is not served is nothing: no need to ask first.
            client.request("acpStop", None).await.map_err(crate::runtime::request_error)?;
        }
        return Ok(());
    }
    if moment == Moment::SettingChanged && !serving(&client).await?.is_null() {
        return Ok(());
    }
    let path = credentials_path(app)?;
    let credentials = read_credentials(&path)?.unwrap_or_default();
    // A phone knows no directory of this computer: its sessions open where this computer keeps them.
    let home = app.path().home_dir().map_err(|error| error.to_string())?;
    let directory = crate::draft_directory::prepare_mobile_directory(&home)?;
    let served = client
        .request(
            "acpServe",
            Some(json!({
                "address": SocketAddr::from(([0, 0, 0, 0], PORT)),
                "devices": credentials.devices.iter().map(Device::allowed).collect::<Vec<_>>(),
                "launch": {"engine": "codex"},
                "directory": directory,
                "identity": credentials.identity,
                "relay": RELAY,
            })),
        )
        .await
        .map_err(crate::runtime::request_error)?;
    let kept = Credentials { identity: Some(served["identity"].clone()), devices: credentials.devices.clone() };
    if kept != credentials {
        crate::secret_store::write_json(&path, &kept)?;
    }
    Ok(())
}

/// Applies the setting and keeps why it could not be applied, for the settings page to show.
pub async fn apply(app: &AppHandle, moment: Moment) {
    let state = app.state::<Hosting>();
    let _applying = state.applying.lock().await;
    let outcome = reconcile(app, moment).await;
    if let Err(error) = &outcome {
        log::error!("Hosting could not be applied: {error}");
    }
    *state.failure.lock().unwrap() = outcome.err();
}

async fn status(app: &AppHandle) -> Result<Value, String> {
    let failure = app.state::<Hosting>().failure.lock().unwrap().clone();
    let current = match app.state::<RuntimeState>().current() {
        Ok(client) if enabled(app)? => serving(&client).await?,
        _ => Value::Null,
    };
    if current.is_null() {
        return Ok(json!({"serving": false, "devices": [], "error": failure}));
    }
    let credentials = read_credentials(&credentials_path(app)?)?.ok_or("Hosting credentials are missing")?;
    let fingerprint = current["fingerprint"].as_str().ok_or("Runtime reported no fingerprint")?;
    let (address, name) = (network_address()?, tauri_plugin_os::hostname());
    let served = current["devices"].as_array().ok_or("Runtime reported no devices")?;
    let devices: Vec<Value> = credentials
        .devices
        .iter()
        .map(|device| {
            json!({
                "name": device.name,
                "folder": device.folder,
                "connected": connected(served, &device.name),
                "invitation": invitation(address, PORT, &device.token, fingerprint, &name),
            })
        })
        .collect();
    Ok(json!({"serving": true, "devices": devices, "error": failure}))
}

/// Whether the device of this name has a connection right now, by what the Runtime says of its devices.
fn connected(served: &[Value], name: &str) -> bool {
    served.iter().filter(|device| device["name"] == name).any(|device| {
        device["links"].as_array().is_some_and(|links| links.iter().any(|link| link["connected"] == true))
    })
}

/// Lets one more device in under a token of its own. The name is what tells the devices apart here.
async fn add_device(app: &AppHandle, name: String, folder: Option<PathBuf>) -> Result<(), String> {
    let name = name.trim().to_string();
    if name.is_empty() {
        return Err("A device needs a name".into());
    }
    let path = credentials_path(app)?;
    let mut credentials = read_credentials(&path)?.unwrap_or_default();
    if credentials.devices.iter().any(|device| device.name == name) {
        return Err(format!("A device is already called {name}"));
    }
    let device = Device { name, token: new_token(), folder };
    credentials.devices.push(device.clone());
    crate::secret_store::write_json(&path, &credentials)?;
    let client = app.state::<RuntimeState>().current()?;
    // A Runtime that serves nothing yet is told of the device when it starts serving.
    if !serving(&client).await?.is_null() {
        client.request("acpAllow", Some(device.allowed())).await.map_err(crate::runtime::request_error)?;
    }
    Ok(())
}

/// Takes a device back: its token lets nobody in any more and what it holds ends. The others go on.
async fn remove_device(app: &AppHandle, name: &str) -> Result<(), String> {
    let path = credentials_path(app)?;
    let mut credentials = read_credentials(&path)?.unwrap_or_default();
    credentials.devices.retain(|device| device.name != name);
    crate::secret_store::write_json(&path, &credentials)?;
    let client = app.state::<RuntimeState>().current()?;
    if !serving(&client).await?.is_null() {
        client.request("acpRevoke", Some(json!({"name": name}))).await.map_err(crate::runtime::request_error)?;
    }
    Ok(())
}

fn settings_window(window: &WebviewWindow) -> Result<(), String> {
    if window.label() == "settings" { Ok(()) } else { Err("Hosting access denied".into()) }
}

/// The settings page asks after it changed the setting: apply now, and say what is served.
#[tauri::command]
pub async fn hosting_apply(app: AppHandle, window: WebviewWindow) -> Result<Value, String> {
    settings_window(&window)?;
    apply(&app, Moment::SettingChanged).await;
    status(&app).await
}

#[tauri::command]
pub async fn hosting_status(app: AppHandle, window: WebviewWindow) -> Result<Value, String> {
    settings_window(&window)?;
    status(&app).await
}

#[tauri::command]
pub async fn hosting_add_device(
    app: AppHandle, window: WebviewWindow, name: String, folder: Option<PathBuf>,
) -> Result<Value, String> {
    settings_window(&window)?;
    add_device(&app, name, folder).await?;
    status(&app).await
}

#[tauri::command]
pub async fn hosting_remove_device(app: AppHandle, window: WebviewWindow, name: String) -> Result<Value, String> {
    settings_window(&window)?;
    remove_device(&app, &name).await?;
    status(&app).await
}

#[cfg(test)]
#[path = "__tests__/hosting.rs"]
mod tests;
