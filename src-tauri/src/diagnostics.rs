//! Bounded metadata recording and diagnostic exports with native log snapshots.
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::{HashMap, VecDeque},
    fs::{self, OpenOptions},
    io::{self, Read, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
    sync::{Mutex, OnceLock},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tauri::Manager;
use tauri_plugin_dialog::DialogExt;

#[path = "diagnostic_logs.rs"]
mod native_logs;

pub(crate) fn redact_log(text: &str) -> String {
    native_logs::redact(text)
}

const FILE_BYTES: u64 = 1024 * 1024;
const FILE_COUNT: usize = 5;
const MEMORY_EVENTS: usize = 128;
const RETENTION_DAYS: i64 = 7;
const RETENTION_MS: i64 = RETENTION_DAYS * 24 * 60 * 60 * 1000;
const CLEANUP_INTERVAL: Duration = Duration::from_secs(3600);
const FUTURE_TOLERANCE_MS: i64 = 5 * 60 * 1000;
static COLLECTOR: OnceLock<Collector> = OnceLock::new();

fn now() -> i64 {
    match SystemTime::now().duration_since(UNIX_EPOCH) {
        Ok(elapsed) => elapsed.as_millis() as i64,
        Err(error) => -(error.duration().as_millis() as i64),
    }
}

fn retained(event: &Event, at: i64) -> bool {
    event.valid()
        && event.timestamp_ms >= at.saturating_sub(RETENTION_MS)
        && event.timestamp_ms <= at.saturating_add(FUTURE_TOLERANCE_MS)
}

fn reference(value: &str) -> String {
    hex::encode(Sha256::digest(value.as_bytes()))[..24].into()
}

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Context {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    stage: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    origin: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    runtime_ref: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    turn_ref: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    stop_reason: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    agent_ref: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    request_kind: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    occurred_at_ms: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    tool_ref: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    tool_status: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    connection_ref: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    error_summary: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    execution_ref: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    attention_version: Option<u64>,
    operation: Option<String>,
    request_ref: Option<String>,
    session_ref: Option<String>,
    model_ref: Option<String>,
    provider: Option<String>,
    config: Option<String>,
    state: Option<String>,
    elapsed_ms: Option<u64>,
    rpc_code: Option<i64>,
    error: Option<ErrorSignature>,
    proxy: Option<ModelProxyDiagnostic>,
    network: Option<NativeNetworkDiagnostic>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ProxyRequestBody {
    declared_bytes: Option<u64>,
    read_bytes: u64,
    decoded_bytes: Option<u64>,
    encoding: String,
    complete: bool,
    aborted: bool,
}

impl ProxyRequestBody {
    fn valid(&self) -> bool {
        const MAX_SAFE_INTEGER: u64 = 9_007_199_254_740_991;
        self.declared_bytes.is_none_or(|bytes| bytes <= MAX_SAFE_INTEGER)
            && self.read_bytes <= MAX_SAFE_INTEGER
            && self.decoded_bytes.is_none_or(|bytes| bytes <= MAX_SAFE_INTEGER)
            && matches!(self.encoding.as_str(), "identity" | "zstd" | "gzip" | "deflate" | "br" | "other")
    }
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ModelProxyDiagnostic {
    version: u8,
    request_id: String,
    transport: String,
    destination: String,
    runtime: String,
    stage: String,
    phase: String,
    target_host: Option<String>,
    target_port: Option<u16>,
    endpoint: String,
    status: Option<u16>,
    forwarded_status: Option<u16>,
    close_code: Option<u16>,
    upstream_request_id: Option<String>,
    request_body: Option<ProxyRequestBody>,
    sent_bytes: u64,
    received_bytes: u64,
    first_byte_ms: Option<u64>,
    reused_socket: Option<bool>,
    proxy_env: Vec<String>,
    no_proxy_set: bool,
    elapsed_ms: u64,
    errors: Vec<String>,
    #[serde(default)]
    error_names: Vec<String>,
}

impl ModelProxyDiagnostic {
    fn valid(&self) -> bool {
        self.version == 2
            && self.request_body.as_ref().is_none_or(ProxyRequestBody::valid)
            && self.request_id.len() == 24
            && self.request_id.bytes().all(|c| c.is_ascii_hexdigit())
            && matches!(self.transport.as_str(), "http" | "websocket")
            && matches!(self.destination.as_str(), "native" | "external")
            && matches!(self.runtime.as_str(), "bun-fetch" | "node-http" | "node-websocket" | "rust-native")
            && matches!(
                self.stage.as_str(),
                "resolve_target"
                    | "read_request"
                    | "prepare_request"
                    | "connect_native"
                    | "connect_upstream"
                    | "read_response"
            )
            && matches!(self.phase.as_str(), "started" | "headers" | "completed" | "cancelled" | "failed")
            && matches!(
                self.endpoint.as_str(),
                "responses"
                    | "responses/compact"
                    | "images/generations"
                    | "images/edits"
                    | "alpha/search"
                    | "realtime/calls"
                    | "realtime/voices"
                    | "live"
                    | "realtime"
                    | "other"
            )
            && self.target_host.as_deref().is_none_or(|host| {
                host.len() <= 253
                    && reqwest::Url::parse(&format!("https://{host}")).is_ok_and(|url| {
                        url.host_str() == Some(host)
                            && url.path() == "/"
                            && url.port().is_none()
                            && url.username().is_empty()
                            && url.password().is_none()
                            && url.query().is_none()
                            && url.fragment().is_none()
                    })
            })
            && self.status.is_none_or(|status| (100..=599).contains(&status))
            && self.forwarded_status.is_none_or(|status| (100..=599).contains(&status))
            && self.close_code.is_none_or(|code| (1000..=4999).contains(&code))
            && self.upstream_request_id.as_deref().is_none_or(|id| {
                !id.is_empty()
                    && id.len() <= 128
                    && id.bytes().all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-'))
            })
            && self.proxy_env.len() <= 6
            && self.proxy_env.iter().all(|name| {
                matches!(
                    name.as_str(),
                    "HTTPS_PROXY" | "https_proxy" | "HTTP_PROXY" | "http_proxy" | "ALL_PROXY" | "all_proxy"
                )
            })
            && self.error_names.len() <= 4
            && self.error_names.iter().all(|name| {
                matches!(
                    name.as_str(),
                    "Error" | "TypeError" | "RangeError" | "AbortError" | "TimeoutError" | "AggregateError" | "Other"
                )
            })
            && self.errors.len() <= 4
            && self.errors.iter().all(|code| {
                matches!(
                    code.as_str(),
                    "UNKNOWN"
                        | "ERR_INVALID_ARG_TYPE"
                        | "ERR_HTTP_REQUEST_BODY_TOO_LARGE"
                        | "REQUEST_BODY_READ_FAILED"
                        | "REQUEST_BODY_DECOMPRESS_FAILED"
                        | "REQUEST_BODY_PARSE_FAILED"
                        | "REQUEST_BODY_REWRITE_FAILED"
                        | "WS_ERR_UNSUPPORTED_MESSAGE_LENGTH"
                        | "NATIVE_NETWORK_CONNECT_FAILED"
                        | "NATIVE_PROXY_RESOLUTION_FAILED"
                        | "NATIVE_NETWORK_AUTH_FAILED"
                        | "NATIVE_NETWORK_PROTOCOL_ERROR"
                        | "NATIVE_NETWORK_CANCELLED"
                        | "NATIVE_NETWORK_BUSY"
                        | "ECONNRESET"
                        | "ECONNREFUSED"
                        | "ETIMEDOUT"
                        | "ENOTFOUND"
                        | "EAI_AGAIN"
                        | "EPIPE"
                        | "ECONNABORTED"
                        | "ABORT_ERR"
                        | "ERR_STREAM_PREMATURE_CLOSE"
                        | "CERT_HAS_EXPIRED"
                        | "UNABLE_TO_VERIFY_LEAF_SIGNATURE"
                        | "DEPTH_ZERO_SELF_SIGNED_CERT"
                        | "SELF_SIGNED_CERT_IN_CHAIN"
                        | "ERR_TLS_CERT_ALTNAME_INVALID"
                )
            })
    }
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct NativeNetworkErrorCause {
    message: String,
    debug: String,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct NativeProxyStep {
    source: String,
    outcome: String,
    winhttp_error: Option<u32>,
    elapsed_ms: u64,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct NativeProxyConfig {
    auto_detect: bool,
    pac_configured: bool,
    manual_configured: bool,
    bypass_configured: bool,
    environment_proxy_present: bool,
}
fn native_proxy_source(source: &str) -> bool {
    matches!(
        source,
        "environment"
            | "windows-user"
            | "windows-machine"
            | "windows-pac"
            | "windows-auto"
            | "windows-manual"
            | "windows-direct"
    )
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct NativeNetworkDiagnostic {
    version: u8,
    request_id: String,
    transport: String,
    transport_backend: Option<String>,
    tls_backend: String,
    target_host: String,
    target_port: u16,
    phase: String,
    stage: String,
    route: String,
    proxy_host: Option<String>,
    proxy_port: Option<u16>,
    proxy_scheme: Option<String>,
    proxy_source: Option<String>,
    winhttp_error: Option<u32>,
    elapsed_ms: u64,
    proxy_resolve_ms: Option<u64>,
    first_byte_ms: Option<u64>,
    status: Option<u16>,
    close_code: Option<u16>,
    sent_bytes: u64,
    received_bytes: u64,
    error_code: Option<String>,
    error_kind: Option<String>,
    os_error: Option<i32>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    error_chain: Vec<NativeNetworkErrorCause>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    proxy_steps: Vec<NativeProxyStep>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    proxy_config: Option<NativeProxyConfig>,
    active_requests: Option<u32>,
    request_limit: Option<u32>,
}
impl NativeNetworkDiagnostic {
    fn valid(&self) -> bool {
        let host = |value: &str| {
            !value.is_empty()
                && value.len() <= 253
                && value.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b':' | b'[' | b']'))
        };
        self.version == 1
            && self.request_id.len() == 24
            && self.request_id.bytes().all(|b| b.is_ascii_hexdigit())
            && matches!(self.transport.as_str(), "http" | "websocket")
            && self.transport_backend.as_deref().is_none_or(|backend| matches!(backend, "winhttp" | "reqwest"))
            && matches!(self.tls_backend.as_str(), "schannel" | "native-tls" | "none")
            && host(&self.target_host)
            && self.target_port > 0
            && matches!(
                self.phase.as_str(),
                "started" | "proxy_resolved" | "headers" | "completed" | "cancelled" | "failed"
            )
            && matches!(
                self.stage.as_str(),
                "admit_request" | "read_request" | "resolve_proxy" | "connect_upstream" | "read_response"
            )
            && matches!(self.route.as_str(), "unresolved" | "direct" | "proxy")
            && self.proxy_host.as_deref().is_none_or(host)
            && self.proxy_port.is_none_or(|port| port > 0)
            && self
                .proxy_scheme
                .as_deref()
                .is_none_or(|scheme| matches!(scheme, "http" | "https" | "socks5" | "socks5h"))
            && self.proxy_source.as_deref().is_none_or(native_proxy_source)
            && self.error_chain.len() <= 8
            && self.error_chain.iter().all(|cause| {
                [&cause.message, &cause.debug]
                    .into_iter()
                    .all(|text| text.chars().count() <= 256 && !text.chars().any(char::is_control))
            })
            && self.proxy_steps.len() <= 16
            && self.proxy_steps.iter().all(|step| {
                native_proxy_source(&step.source)
                    && matches!(
                        step.outcome.as_str(),
                        "started"
                            | "read"
                            | "ignored"
                            | "proxy"
                            | "direct"
                            | "failed"
                            | "not_discovered"
                            | "disabled"
                            | "bypassed"
                            | "not_configured"
                            | "invalid"
                    )
            })
            && self.status.is_none_or(|status| (100..=599).contains(&status))
            && self.close_code.is_none_or(|code| (1000..=4999).contains(&code))
            && self.error_kind.as_deref().is_none_or(|kind| {
                matches!(
                    kind,
                    "capacity"
                        | "tls"
                        | "timeout"
                        | "dns"
                        | "connect"
                        | "body"
                        | "request"
                        | "websocket"
                        | "http_protocol"
                        | "task_panic"
                        | "task_cancelled"
                )
            })
            && match (self.active_requests, self.request_limit) {
                (None, None) => true,
                (Some(active), Some(limit)) => limit > 0 && limit <= 65536 && active <= limit,
                _ => false,
            }
            && self.error_code.as_deref().is_none_or(|code| {
                matches!(
                    code,
                    "NATIVE_NETWORK_CONNECT_FAILED"
                        | "NATIVE_PROXY_RESOLUTION_FAILED"
                        | "NATIVE_NETWORK_AUTH_FAILED"
                        | "NATIVE_NETWORK_PROTOCOL_ERROR"
                        | "NATIVE_NETWORK_CANCELLED"
                        | "NATIVE_NETWORK_STREAM_FAILED"
                        | "NATIVE_NETWORK_BUSY"
                        | "ETIMEDOUT"
                )
            })
    }
}
fn native_network_context(line: &str) -> Option<Context> {
    let payload = line.strip_prefix("[alwith-native-network] ")?;
    if payload.len() > 65536 {
        return None;
    }
    let mut network: NativeNetworkDiagnostic = serde_json::from_str(payload).ok()?;
    if !network.valid() {
        return None;
    }
    // Defense at the ingestion boundary also covers older or alternate producers.
    for cause in &mut network.error_chain {
        cause.message = native_logs::redact(&cause.message).chars().take(256).collect();
        cause.debug = native_logs::redact(&cause.debug).chars().take(256).collect();
    }
    Some(Context {
        request_ref: Some(network.request_id.clone()),
        elapsed_ms: Some(network.elapsed_ms),
        network: Some(network),
        ..Context::default()
    })
}

fn model_proxy_context(line: &str) -> Option<Context> {
    const PREFIX: &str = "[alwith-model-proxy] ";
    let json = line.strip_prefix(PREFIX)?;
    if json.len() > 8192 {
        return None;
    }
    let proxy: ModelProxyDiagnostic = serde_json::from_str(json).ok()?;
    if !proxy.valid() {
        return None;
    }
    Some(Context {
        request_ref: Some(proxy.request_id.clone()),
        elapsed_ms: Some(proxy.elapsed_ms),
        proxy: Some(proxy),
        ..Context::default()
    })
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ErrorSignature {
    kind: String,
    fingerprint: String,
    transport_code: Option<String>,
    http_status: Option<u16>,
    loopback_port: Option<u16>,
}

fn signature(message: &str) -> ErrorSignature {
    let lower = message.to_ascii_lowercase();
    let transport_code = [
        "REQUEST_BODY_READ_FAILED",
        "REQUEST_BODY_DECOMPRESS_FAILED",
        "REQUEST_BODY_PARSE_FAILED",
        "REQUEST_BODY_REWRITE_FAILED",
        "WS_ERR_UNSUPPORTED_MESSAGE_LENGTH",
        "NATIVE_NETWORK_CONNECT_FAILED",
        "NATIVE_PROXY_RESOLUTION_FAILED",
        "NATIVE_NETWORK_AUTH_FAILED",
        "NATIVE_NETWORK_PROTOCOL_ERROR",
        "NATIVE_NETWORK_CANCELLED",
        "NATIVE_NETWORK_BUSY",
        "ECONNRESET",
        "ECONNREFUSED",
        "ETIMEDOUT",
        "ENOTFOUND",
        "EAI_AGAIN",
        "CERT_HAS_EXPIRED",
        "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
    ]
    .into_iter()
    .find(|code| message.contains(code))
    .map(str::to_owned);
    let kind = if lower.contains("session") && lower.contains("not found") {
        "session_not_found"
    } else if lower.contains("responses compatibility proxy") {
        "model_proxy_transport"
    } else if lower.contains("terminal_http") {
        "upstream_rejected"
    } else if transport_code.is_some() {
        "network_transport"
    } else if lower.contains("timeout") || lower.contains("timed out") {
        "timeout"
    } else if lower.contains("certificate") || lower.contains("tls") {
        "tls"
    } else if lower.contains("the selected provider connection or model is unavailable")
        || lower.contains("the selected alwith account model is unavailable")
        || lower.contains("the alwith account changed")
    {
        "model_unavailable"
    } else if lower.contains("unauthorized") || lower.contains("api key") {
        "authentication"
    } else if lower.contains("connection") || lower.contains("exited") {
        "connection_lost"
    } else {
        "unclassified"
    };
    let words = lower.split_whitespace().collect::<Vec<_>>();
    let http_status = words.windows(2).find_map(|pair| {
        (matches!(pair[0].trim_end_matches(':'), "status" | "http")
            && ["400", "401", "403", "404", "408", "413", "429", "500", "502", "503", "504"].contains(&pair[1]))
        .then(|| pair[1].parse().expect("known HTTP status"))
    });
    let loopback_port = message.split_whitespace().find_map(|part| {
        let url = reqwest::Url::parse(part.trim_matches(|c| matches!(c, ',' | ')' | '"' | '\''))).ok()?;
        matches!(url.host_str(), Some("127.0.0.1" | "localhost" | "[::1]")).then(|| url.port()).flatten()
    });
    ErrorSignature { kind: kind.into(), fingerprint: reference(message), transport_code, http_status, loopback_port }
}

fn rpc_signature(message: &str, data: Option<&Value>) -> ErrorSignature {
    // ACP may put actionable details in data rather than the generic JSON-RPC message.
    let details = data.and_then(|value| value.as_str().or_else(|| value["details"].as_str()));
    signature(details.unwrap_or(message))
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Event {
    timestamp_ms: i64,
    launch_id: String,
    sequence: u64,
    source: String,
    phase: String,
    context: Context,
}

impl Event {
    fn valid(&self) -> bool {
        let hash = |value: &str| value.len() == 24 && value.bytes().all(|byte| byte.is_ascii_hexdigit());
        let context = &self.context;
        uuid::Uuid::parse_str(&self.launch_id).is_ok()
            && matches!(
                self.source.as_str(),
                "app"
                    | "runtime"
                    | "application_log"
                    | "request"
                    | "agent"
                    | "agent_stderr"
                    | "session"
                    | "native_network"
                    | "computer"
            )
            && matches!(
                self.phase.as_str(),
                "started"
                    | "succeeded"
                    | "failed"
                    | "interrupted"
                    | "state"
                    | "error"
                    | "warning"
                    | "closed"
                    | "exited"
                    | "recovered"
            )
            && [
                &context.request_ref,
                &context.session_ref,
                &context.model_ref,
                &context.runtime_ref,
                &context.turn_ref,
                &context.agent_ref,
                &context.tool_ref,
                &context.connection_ref,
                &context.execution_ref,
            ]
            .into_iter()
            .all(|value| value.as_deref().is_none_or(hash))
            && context.operation.as_deref().is_none_or(|value| operation(value) == Some(value))
            && context.stage.as_deref().is_none_or(valid_stage)
            && context.origin.as_deref().is_none_or(valid_origin)
            && context.stop_reason.as_deref().is_none_or(valid_stop_reason)
            && context.tool_status.as_deref().is_none_or(valid_tool_status)
            && context.request_kind.as_deref().is_none_or(|kind| matches!(kind, "request" | "notification"))
            && context.occurred_at_ms.is_none_or(|at| at <= 9_007_199_254_740_991)
            && context
                .error_summary
                .as_deref()
                .is_none_or(|summary| summary.chars().count() <= 512 && native_logs::redact(summary) == summary)
            && context.provider.as_deref().is_none_or(|value| value == "custom" || REPORTED_PROVIDERS.contains(&value))
            && context
                .config
                .as_deref()
                .is_none_or(|value| matches!(value, "model" | "effort" | "mode" | "service_tier" | "other"))
            && context
                .state
                .as_deref()
                .is_none_or(|value| matches!(value, "running" | "requires_action" | "done" | "idle" | "unknown"))
            && context.proxy.as_ref().is_none_or(ModelProxyDiagnostic::valid)
            && context.network.as_ref().is_none_or(NativeNetworkDiagnostic::valid)
            && context.error.as_ref().is_none_or(|error| {
                hash(&error.fingerprint)
                    && matches!(
                        error.kind.as_str(),
                        "session_not_found"
                            | "model_unavailable"
                            | "model_proxy_transport"
                            | "upstream_rejected"
                            | "network_transport"
                            | "timeout"
                            | "tls"
                            | "connection_lost"
                            | "authentication"
                            | "unclassified"
                    )
                    && error.transport_code.as_deref().is_none_or(|code| {
                        matches!(
                            code,
                            "NATIVE_NETWORK_CONNECT_FAILED"
                                | "NATIVE_PROXY_RESOLUTION_FAILED"
                                | "NATIVE_NETWORK_AUTH_FAILED"
                                | "NATIVE_NETWORK_PROTOCOL_ERROR"
                                | "NATIVE_NETWORK_CANCELLED"
                                | "NATIVE_NETWORK_BUSY"
                                | "ECONNRESET"
                                | "ECONNREFUSED"
                                | "ETIMEDOUT"
                                | "ENOTFOUND"
                                | "EAI_AGAIN"
                                | "CERT_HAS_EXPIRED"
                                | "UNABLE_TO_VERIFY_LEAF_SIGNATURE"
                        )
                    })
            })
    }
}

struct Inner {
    sequence: u64,
    memory: VecDeque<Event>,
    states: HashMap<String, String>,
    turns: HashMap<String, String>,
    tools: HashMap<String, String>,
    write_failed: bool,
    write_error_kind: Option<String>,
    cleanup_failed: bool,
    last_cleanup: Option<Instant>,
    discarded_records: u64,
}

struct Collector {
    directory: PathBuf,
    launch_id: String,
    inner: Mutex<Inner>,
}

impl Collector {
    fn new(directory: PathBuf) -> Self {
        Self {
            directory,
            launch_id: uuid::Uuid::new_v4().to_string(),
            inner: Mutex::new(Inner {
                sequence: 0,
                memory: VecDeque::new(),
                states: HashMap::new(),
                turns: HashMap::new(),
                tools: HashMap::new(),
                write_failed: false,
                write_error_kind: None,
                cleanup_failed: false,
                last_cleanup: None,
                discarded_records: 0,
            }),
        }
    }

    fn file(&self, index: usize) -> PathBuf {
        self.directory.join(format!("events-{index}.jsonl"))
    }

    fn read(&self, index: usize) -> io::Result<Vec<u8>> {
        let file = fs::File::open(self.file(index))?;
        let mut bytes = Vec::new();
        file.take(FILE_BYTES + 1).read_to_end(&mut bytes)?;
        Ok(bytes)
    }

    fn cleanup(&self, at: i64, inner: &mut Inner) {
        inner.memory.retain(|event| retained(event, at));
        let mut failed = false;
        for index in 0..FILE_COUNT {
            let bytes = match self.read(index) {
                Ok(bytes) => bytes,
                Err(error) if error.kind() == io::ErrorKind::NotFound => continue,
                Err(_) => {
                    failed = true;
                    continue;
                }
            };
            let mut kept = Vec::new();
            let mut discarded = 0;
            if bytes.len() as u64 <= FILE_BYTES {
                for line in bytes.split(|byte| *byte == b'\n').filter(|line| !line.is_empty()) {
                    match serde_json::from_slice::<Event>(line) {
                        Ok(event) if retained(&event, at) => {
                            // Re-serialize the projection; unknown fields from a damaged file are not copied.
                            serde_json::to_writer(&mut kept, &event).expect("diagnostic metadata serializes");
                            kept.push(b'\n');
                        }
                        _ => discarded += 1,
                    }
                }
            } else {
                discarded += 1;
            }
            if discarded == 0 {
                continue;
            }
            let path = self.file(index);
            let result = if kept.is_empty() {
                fs::remove_file(path)
            } else {
                let staging = self.directory.join(format!("events-{index}.cleanup"));
                (|| -> io::Result<()> {
                    let mut file = OpenOptions::new().create(true).truncate(true).write(true).open(&staging)?;
                    file.write_all(&kept)?;
                    file.sync_all()?;
                    drop(file);
                    fs::rename(&staging, path)
                })()
            };
            if result.is_err() {
                failed = true;
            } else {
                inner.discarded_records += discarded;
            }
        }
        // A process interruption can leave a staging file. Only our exact staging names are removed.
        for index in 0..FILE_COUNT {
            match fs::remove_file(self.directory.join(format!("events-{index}.cleanup"))) {
                Ok(()) => {}
                Err(error) if error.kind() == io::ErrorKind::NotFound => {}
                Err(_) => failed = true,
            }
        }
        inner.cleanup_failed = failed;
        inner.last_cleanup = Some(Instant::now());
    }

    fn maintain(&self) {
        let mut inner = self.inner.lock().expect("diagnostic lock poisoned");
        self.cleanup(now(), &mut inner);
    }

    fn append(&self, event: &Event) -> io::Result<()> {
        fs::create_dir_all(&self.directory)?;
        let bytes = serde_json::to_vec(event)?;
        let current_bytes = match fs::metadata(self.file(0)) {
            Ok(metadata) => metadata.len(),
            Err(error) if error.kind() == io::ErrorKind::NotFound => 0,
            Err(error) => return Err(error),
        };
        if current_bytes + bytes.len() as u64 + 2 > FILE_BYTES {
            for index in (1..FILE_COUNT).rev() {
                let destination = self.file(index);
                if destination.exists() {
                    fs::remove_file(&destination)?;
                }
                let source = self.file(index - 1);
                if source.exists() {
                    fs::rename(source, destination)?;
                }
            }
        }
        let mut file = OpenOptions::new().create(true).read(true).append(true).open(self.file(0))?;
        if file.metadata()?.len() > 0 {
            file.seek(SeekFrom::End(-1))?;
            let mut last = [0];
            file.read_exact(&mut last)?;
            if last[0] != b'\n' {
                file.write_all(b"\n")?;
            }
        }
        file.write_all(&bytes)?;
        file.write_all(b"\n")
    }

    fn record(&self, source: &str, phase: &str, context: Context) {
        let mut inner = self.inner.lock().expect("diagnostic lock poisoned");
        if inner.last_cleanup.is_none_or(|last| last.elapsed() >= CLEANUP_INTERVAL) {
            self.cleanup(now(), &mut inner);
        }
        inner.sequence += 1;
        let event = Event {
            timestamp_ms: now(),
            launch_id: self.launch_id.clone(),
            sequence: inner.sequence,
            source: source.into(),
            phase: phase.into(),
            context,
        };
        if inner.memory.len() == MEMORY_EVENTS {
            inner.memory.pop_front();
        }
        inner.memory.push_back(event.clone());
        // I/O errors are reported in the export; logging here would recurse through the logger.
        if let Err(error) = self.append(&event) {
            inner.write_failed = true;
            inner.write_error_kind = Some(format!("{:?}", error.kind()));
        }
    }

    fn state(&self, session: &str, state: &str, runtime: Option<&str>, detail: Option<&alwith_api::SessionRunState>) {
        let session_ref = reference(session);
        let key = format!("{}:{}", runtime.map(reference).unwrap_or_default(), session_ref);
        let interruption = detail.and_then(|value| value.interruption.as_deref());
        let version = detail.map(|value| value.version);
        let execution = detail.and_then(|value| value.execution_id.as_deref()).map(reference);
        let signature = format!(
            "{state}:{}:{}:{}",
            version.unwrap_or_default(),
            interruption.map(reference).unwrap_or_default(),
            execution.as_deref().unwrap_or_default()
        );
        let mut inner = self.inner.lock().expect("diagnostic lock poisoned");
        if inner.states.get(&key).is_some_and(|previous| previous == &signature) {
            return;
        }
        if inner.states.len() >= 1024 {
            inner.states.clear();
        }
        inner.states.insert(key, signature);
        drop(inner);
        self.record(
            "runtime",
            "state",
            Context {
                session_ref: Some(session_ref),
                runtime_ref: runtime.map(reference),
                state: Some(state.into()),
                attention_version: version,
                execution_ref: execution,
                error: interruption.map(self::signature),
                error_summary: interruption.map(error_summary),
                ..Context::default()
            },
        );
    }

    fn observe_tool(&self, params: &Value, agent: &str, runtime: &str) {
        let update = &params["update"];
        if update["sessionUpdate"] != "tool_call_update" {
            return;
        }
        let (Some(session), Some(tool), Some(value)) =
            (params["sessionId"].as_str(), update["toolCallId"].as_str(), update.get("status"))
        else {
            return;
        };
        let status = match value {
            Value::Null => "cleared",
            Value::String(status) if valid_tool_status(status) => status,
            _ => return,
        };
        let session = reference(session);
        let tool = reference(tool);
        let key = format!("{}:{session}:{tool}", reference(runtime));
        let mut inner = self.inner.lock().expect("diagnostic lock poisoned");
        if inner.tools.get(&key).is_some_and(|previous| previous == status) {
            return;
        }
        if inner.tools.len() >= 2048 {
            inner.tools.clear();
        }
        inner.tools.insert(key, status.into());
        drop(inner);
        self.record(
            "session",
            "state",
            Context {
                stage: Some("tool_status".into()),
                session_ref: Some(session),
                tool_ref: Some(tool),
                tool_status: Some(status.into()),
                runtime_ref: Some(reference(runtime)),
                agent_ref: Some(reference(agent)),
                turn_ref: update.pointer("/_meta/codex/turnId").and_then(Value::as_str).map(reference),
                ..Context::default()
            },
        );
    }

    fn observe_turn(&self, params: &Value, agent: &str, runtime: Option<&str>) {
        let Some(session) = params["sessionId"].as_str() else {
            return;
        };
        let Some(turn) = params.pointer("/update/_meta/codex/turnId").and_then(Value::as_str) else {
            return;
        };
        let session = reference(session);
        let turn = reference(turn);
        let key = format!("{}:{}", runtime.map(reference).unwrap_or_default(), session);
        let mut inner = self.inner.lock().expect("diagnostic lock poisoned");
        if inner.turns.get(&key) == Some(&turn) {
            return;
        }
        if inner.turns.len() >= 1024 {
            inner.turns.clear();
        }
        inner.turns.insert(key, turn.clone());
        drop(inner);
        self.record(
            "session",
            "state",
            Context {
                stage: Some("turn_link".into()),
                runtime_ref: runtime.map(reference),
                session_ref: Some(session),
                turn_ref: Some(turn),
                agent_ref: Some(reference(agent)),
                ..Context::default()
            },
        );
    }

    fn report(&self) -> Value {
        let mut inner = self.inner.lock().expect("diagnostic lock poisoned");
        let at = now();
        self.cleanup(at, &mut inner);
        let mut events = Vec::<Event>::new();
        let mut incomplete_files = 0;
        for index in (0..FILE_COUNT).rev() {
            match self.read(index) {
                Ok(bytes) if bytes.len() as u64 <= FILE_BYTES => {
                    for line in bytes.split(|byte| *byte == b'\n').filter(|line| !line.is_empty()) {
                        match serde_json::from_slice(line) {
                            Ok(event) if retained(&event, at) => events.push(event),
                            Ok(_) => {}
                            Err(_) => incomplete_files += 1,
                        }
                    }
                }
                Err(error) if error.kind() == io::ErrorKind::NotFound => {}
                _ => incomplete_files += 1,
            }
        }
        for event in &inner.memory {
            if !events
                .iter()
                .any(|existing| existing.launch_id == event.launch_id && existing.sequence == event.sequence)
            {
                events.push(event.clone());
            }
        }
        let mut launches = HashMap::new();
        for event in &events {
            let position = launches.len();
            launches.entry(event.launch_id.clone()).or_insert(position);
        }
        // Preserve causal order within a launch even when the system clock moves backwards.
        events.sort_by_key(|event| (launches[&event.launch_id], event.sequence));
        json!({
            "schema": "alwith-u-diagnostics-v1", "exportedAtMs": now(),
            "app": {"version":env!("CARGO_PKG_VERSION"),"os":std::env::consts::OS,"arch":std::env::consts::ARCH},
            "recording": {"retentionDays":RETENTION_DAYS,"cleanupIntervalSeconds":CLEANUP_INTERVAL.as_secs(),
                "maxDiskBytes":FILE_BYTES * FILE_COUNT as u64,"writeFailed":inner.write_failed,"writeErrorKind":inner.write_error_kind,
                "cleanupFailed":inner.cleanup_failed,"discardedRecords":inner.discarded_records,"incompleteRecords":incomplete_files},
            "evidence": {"version":2,"requestSuccessMeans":"accepted-or-replied-not-turn-completed",
                "turnIdentity":"observed-protocol-metadata-only","runtimeDoneMeans":"attention-state-not-task-success",
                "actionOrigins":true,"requestStages":true,"terminalStopReasons":true},
            "privacy": "Transport and lifecycle metadata with bounded, redacted error summaries. Request bodies, tool output and raw protocol frames are not recorded. Error summaries may contain application data.",
            "events": events,
        })
    }
}

fn record(source: &str, phase: &str, context: Context) {
    if let Some(collector) = COLLECTOR.get() {
        collector.record(source, phase, context);
    }
}

pub fn install(app: &tauri::AppHandle) -> Result<(), String> {
    let directory = app.path().app_log_dir().map_err(|error| error.to_string())?.join("diagnostics");
    COLLECTOR.set(Collector::new(directory)).map_err(|_| "Diagnostics already initialized")?;
    record("app", "started", Context::default());
    tauri::async_runtime::spawn(async {
        loop {
            tokio::time::sleep(CLEANUP_INTERVAL).await;
            let _ = tokio::task::spawn_blocking(|| {
                COLLECTOR.get().expect("diagnostics initialized before maintenance").maintain();
            })
            .await;
        }
    });
    Ok(())
}

pub fn native_log(level: log::Level, message: &str) {
    if let Some((phase, context)) = action_context(message) {
        record("request", &phase, context);
        return;
    }
    if let Some(context) = native_network_context(message) {
        let phase = match context.network.as_ref().expect("validated native event").phase.as_str() {
            "started" => "started",
            "proxy_resolved" | "headers" => "state",
            "completed" => "succeeded",
            "cancelled" => "interrupted",
            "failed" => "failed",
            _ => unreachable!("validated native phase"),
        };
        record("native_network", phase, context);
        return;
    }
    if level <= log::Level::Warn {
        record(
            "application_log",
            if level == log::Level::Error { "error" } else { "warning" },
            Context { error: Some(signature(message)), ..Context::default() },
        );
    }
}

fn operation(method: &str) -> Option<&str> {
    match method {
        "initialize"
        | "session/new"
        | "session/resume"
        | "session/load"
        | "session/fork"
        | "session/close"
        | "session/delete"
        | "session/prompt"
        | "session/cancel"
        | "request/cancel"
        | "session/set_config_option"
        | "_codex/realtime/start"
        | "_codex/realtime/stop"
        | "providers/set"
        | "providers/disable"
        | "auth/login"
        | "computer/start"
        | "computer/stop"
        | "computer/reconnect"
        | "computer/ready"
        | "computer/bind"
        | "start" => Some(method),
        "sessionNew" => Some("session/new"),
        "sessionResume" => Some("session/resume"),
        "sessionLoad" => Some("session/load"),
        "sessionFork" => Some("session/fork"),
        "prompt" => Some("session/prompt"),
        "cancel" => Some("session/cancel"),
        _ => None,
    }
}

fn valid_stage(value: &str) -> bool {
    matches!(
        value,
        "agent_dispatch"
            | "journal_gap"
            | "tool_status"
            | "turn_link"
            | "intent"
            | "initialization"
            | "admission"
            | "providers"
            | "enterprise"
            | "dispatch"
            | "response"
            | "delivery"
            | "shutdown_requested"
            | "shutdown_complete"
            | "native_exit"
            | "starting"
            | "ready"
            | "replacing"
    )
}

fn valid_origin(value: &str) -> bool {
    matches!(
        value,
        "chat-client"
            | "floating-chat"
            | "mobile"
            | "vibemon"
            | "gamepad"
            | "activity-list"
            | "enterprise"
            | "main"
            | "chat"
            | "other"
    )
}

fn valid_tool_status(value: &str) -> bool {
    matches!(value, "pending" | "in_progress" | "completed" | "failed" | "cancelled" | "cleared")
}

fn error_summary(message: &str) -> String {
    native_logs::redact(message).chars().take(512).collect()
}

fn valid_stop_reason(value: &str) -> bool {
    matches!(value, "end_turn" | "cancelled" | "error" | "max_tokens" | "max_turn_requests" | "refusal" | "other")
}

// Only bounded identifiers and enumerated labels enter the structured export.
fn action_context(message: &str) -> Option<(String, Context)> {
    let (_, payload) = message.split_once("[alwith-action] ")?;
    if payload.len() > 2048 {
        return None;
    }
    let value: Value = serde_json::from_str(payload).ok()?;
    let phase = value["phase"].as_str()?;
    let origin = value["origin"].as_str()?;
    let action = value["operation"].as_str()?;
    if !matches!(phase, "started" | "succeeded" | "failed")
        || !valid_origin(origin)
        || !matches!(action, "session/cancel" | "session/close")
    {
        return None;
    }
    Some((
        phase.into(),
        Context {
            stage: Some("intent".into()),
            origin: Some(origin.into()),
            operation: Some(action.into()),
            session_ref: Some(reference(value["sessionId"].as_str()?)),
            request_ref: Some(reference(value["actionId"].as_str()?)),
            occurred_at_ms: value["occurredAtMs"].as_u64().filter(|at| *at <= 9_007_199_254_740_991),
            elapsed_ms: value["elapsedMs"].as_u64().filter(|elapsed| *elapsed <= 9_007_199_254_740_991),
            ..Context::default()
        },
    ))
}

pub fn runtime_lifecycle(stage: &str, identity: Option<&str>) {
    assert!(valid_stage(stage));
    record(
        "runtime",
        "state",
        Context { stage: Some(stage.into()), runtime_ref: identity.map(reference), ..Context::default() },
    );
}

/// Records every computer host transition; registered as the computer plugin's observer.
pub fn computer_observer() -> alwith_computer::Observer {
    std::sync::Arc::new(|operation, session, error| {
        record(
            "computer",
            if error.is_none() { "succeeded" } else { "failed" },
            Context {
                operation: Some(operation.name().into()),
                session_ref: session.map(reference),
                error: error.map(|error| signature(&error.message)),
                ..Context::default()
            },
        );
    })
}

/// The providers a report names; a provider the user defined is reported as `custom`.
const REPORTED_PROVIDERS: [&str; 10] =
    ["openai", "litellm", "deepseek", "doubao", "doubao-coding", "kimi", "minimax", "qwen", "xai", "zhipu"];

fn model_context(model: &str, context: &mut Context) {
    context.model_ref = Some(reference(model));
    let provider = model.strip_prefix("gateway:").and_then(|value| value.split(':').next()).unwrap_or("openai");
    context.provider = Some(if REPORTED_PROVIDERS.contains(&provider) { provider } else { "custom" }.into());
}

pub struct RequestTrace {
    context: Option<Context>,
    started: Instant,
    finished: bool,
}

impl RequestTrace {
    pub fn begin(method: &str, params: Option<&Value>, request_id: &str) -> Self {
        let empty = Value::Null;
        let params = params.unwrap_or(&empty);
        let request_kind = if method == "acpNotify" || method == "cancel" { "notification" } else { "request" };
        let agent_ref = params["agentId"].as_str().map(reference);
        let (method, body) = if matches!(method, "acpRequest" | "acpNotify") {
            (params["method"].as_str().unwrap_or(""), &params["params"])
        } else {
            (method, params)
        };
        let context = operation(method).map(|method| {
            let mut context = Context {
                request_kind: Some(request_kind.into()),
                agent_ref,
                operation: Some(method.into()),
                request_ref: Some(reference(request_id)),
                session_ref: body["sessionId"].as_str().map(reference),
                ..Context::default()
            };
            if let Some(config) = body["configId"].as_str() {
                context.config = Some(
                    match config {
                        "model" | "effort" | "mode" | "service_tier" => config,
                        _ => "other",
                    }
                    .into(),
                );
                if config == "model"
                    && let Some(model) = body["value"].as_str()
                {
                    model_context(model, &mut context);
                }
            }
            if let Some(model) =
                body.pointer("/_meta/alwith/model").and_then(Value::as_str).or_else(|| body["model"].as_str())
            {
                model_context(model, &mut context);
            }
            record("request", "started", context.clone());
            context
        });
        Self { context, started: Instant::now(), finished: false }
    }

    pub fn bind(&mut self, origin: &str, identity: Option<&str>) {
        if let Some(context) = &mut self.context {
            context.origin = Some(if valid_origin(origin) { origin } else { "other" }.into());
            context.runtime_ref = identity.map(reference);
        }
    }

    pub fn connection(&mut self, identity: &str) {
        if let Some(context) = &mut self.context {
            context.connection_ref = Some(reference(identity));
        }
    }

    pub fn stage(&mut self, stage: &str) {
        assert!(valid_stage(stage));
        if let Some(context) = &mut self.context {
            context.stage = Some(stage.into());
            context.elapsed_ms = Some(self.started.elapsed().as_millis() as u64);
            record("request", "state", context.clone());
        }
    }

    pub fn delivery_failed(&mut self, message: &str) {
        if let Some(mut context) = self.context.clone() {
            context.stage = Some("delivery".into());
            context.error = Some(signature(message));
            context.error_summary = Some(error_summary(message));
            context.elapsed_ms = Some(self.started.elapsed().as_millis() as u64);
            record("request", "failed", context);
        }
    }

    pub fn local_failed(&mut self, message: &str) {
        if self.finished {
            return;
        }
        self.finished = true;
        if let Some(mut context) = self.context.clone() {
            context.error = Some(signature(message));
            context.error_summary = Some(error_summary(message));
            context.elapsed_ms = Some(self.started.elapsed().as_millis() as u64);
            record("request", "failed", context);
        }
    }

    pub fn finish(&mut self, result: &Result<Value, alwith_api::ResponseError>) {
        self.finished = true;
        let Some(mut context) = self.context.clone() else {
            return;
        };
        context.elapsed_ms = Some(self.started.elapsed().as_millis() as u64);
        context.stage = Some("response".into());
        let phase = match result {
            Ok(value) => {
                if let Some(id) = value["sessionId"].as_str() {
                    context.session_ref = Some(reference(id));
                }
                if let Some(options) = value["configOptions"].as_array()
                    && let Some(model) = options
                        .iter()
                        .find(|option| option["category"] == "model")
                        .and_then(|option| option["currentValue"].as_str())
                {
                    model_context(model, &mut context);
                }
                "succeeded"
            }
            Err(error) => {
                context.rpc_code = Some(error.code);
                context.error = Some(rpc_signature(&error.message, error.data.as_ref()));
                context.error_summary = Some(error_summary(&error.message));
                "failed"
            }
        };
        self.context = Some(context.clone());
        record("request", phase, context);
    }
}

impl Drop for RequestTrace {
    fn drop(&mut self) {
        if !self.finished
            && let Some(mut context) = self.context.take()
        {
            context.elapsed_ms = Some(self.started.elapsed().as_millis() as u64);
            record("request", "interrupted", context);
        }
    }
}

pub fn runtime_event(event: &alwith_api::RuntimeEvent, identity: &str) {
    use alwith_api::RuntimeEvent;
    let emit = |source: &str, phase: &str, mut context: Context| {
        context.runtime_ref = Some(reference(identity));
        record(source, phase, context);
    };
    match event {
        RuntimeEvent::Outbound { agent_id, line, session_id, .. } => {
            if let Some(mut context) = control_dispatch_context(line) {
                context.agent_ref = Some(reference(agent_id));
                if let Some(session) = session_id {
                    context.session_ref = Some(reference(session));
                }
                emit("agent", "started", context);
            }
        }
        RuntimeEvent::Exit { agent_id } => {
            emit("agent", "exited", Context { agent_ref: Some(reference(agent_id)), ..Context::default() })
        }
        RuntimeEvent::Stderr { line, agent_id } => {
            if let Some(mut context) = model_proxy_context(line) {
                context.agent_ref = Some(reference(agent_id));
                let phase = match context.proxy.as_ref().expect("validated proxy event").phase.as_str() {
                    "started" => "started",
                    "headers" => "state",
                    "completed" => "succeeded",
                    "cancelled" => "interrupted",
                    "failed" => "failed",
                    _ => unreachable!("validated proxy phase"),
                };
                emit("agent_stderr", phase, context);
                return;
            }
            let error = signature(line);
            if error.kind != "unclassified" {
                emit(
                    "agent_stderr",
                    "error",
                    Context { agent_ref: Some(reference(agent_id)), error: Some(error), ..Context::default() },
                );
            }
        }
        RuntimeEvent::RunStates { sessions } => {
            if let Some(collector) = COLLECTOR.get() {
                for session in sessions {
                    let state = match session.state {
                        alwith_api::RunState::Running => "running",
                        alwith_api::RunState::RequiresAction => "requires_action",
                        alwith_api::RunState::Done => "done",
                        alwith_api::RunState::Idle => "idle",
                    };
                    collector.state(&session.session_id, state, Some(identity), Some(session));
                }
            }
        }
        RuntimeEvent::AcpNotification { method, params, agent_id, .. } if method == "session/update" => {
            let update = &params["update"];
            if let Some(collector) = COLLECTOR.get() {
                collector.observe_turn(params, agent_id, Some(identity));
                collector.observe_tool(params, agent_id, identity);
            }
            if let Some(mut context) = session_state_context(params) {
                context.agent_ref = Some(reference(agent_id));
                emit("session", "state", context);
            }
            let error = update["error"]["message"].as_str();
            if let Some(message) = error {
                emit(
                    "session",
                    "error",
                    Context {
                        session_ref: params["sessionId"].as_str().map(reference),
                        error: Some(rpc_signature(message, update["error"].get("data"))),
                        ..Context::default()
                    },
                );
            }
        }
        _ => {}
    }
}

fn control_dispatch_context(line: &str) -> Option<Context> {
    let frame: Value = serde_json::from_str(line).ok()?;
    let method = match frame["method"].as_str()? {
        "session/cancel" => "session/cancel",
        "session/close" => "session/close",
        "$/cancel_request" => "request/cancel",
        _ => return None,
    };
    Some(Context {
        stage: Some("agent_dispatch".into()),
        operation: Some(method.into()),
        session_ref: frame["params"]["sessionId"].as_str().map(reference),
        request_kind: Some(if frame.get("id").is_some() { "request" } else { "notification" }.into()),
        ..Context::default()
    })
}

fn session_state_context(params: &Value) -> Option<Context> {
    let update = &params["update"];
    if update["sessionUpdate"] != "state_update" {
        return None;
    }
    let state = update["state"].as_str()?;
    if !matches!(state, "idle" | "running" | "requires_action" | "unknown") {
        return None;
    }
    Some(Context {
        session_ref: Some(reference(params["sessionId"].as_str()?)),
        turn_ref: update.pointer("/_meta/codex/turnId").and_then(Value::as_str).map(reference),
        state: Some(state.into()),
        stop_reason: update["stopReason"]
            .as_str()
            .map(|reason| if valid_stop_reason(reason) { reason } else { "other" }.into()),
        error: update["error"]["message"].as_str().map(|message| rpc_signature(message, update["error"].get("data"))),
        error_summary: update["error"]["message"].as_str().map(error_summary),
        ..Context::default()
    })
}

pub fn runtime_closed(reason: &str, identity: &str) {
    record(
        "runtime",
        "closed",
        Context {
            runtime_ref: Some(reference(identity)),
            error: Some(signature(reason)),
            error_summary: Some(error_summary(reason)),
            ..Context::default()
        },
    );
}

pub fn runtime_delivery_failed(reason: &str, identity: &str) {
    record(
        "runtime",
        "failed",
        Context {
            stage: Some("delivery".into()),
            runtime_ref: Some(reference(identity)),
            error: Some(signature(reason)),
            error_summary: Some(error_summary(reason)),
            ..Context::default()
        },
    );
}

struct ExportReport {
    metadata: Value,
    logs: native_logs::NativeLogs,
}

fn write_report(path: &Path, report: &ExportReport) -> io::Result<()> {
    let parent =
        path.parent().ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "Export needs a parent directory"))?;
    let mut temporary = tempfile::NamedTempFile::new_in(parent)?;
    {
        let mut archive = zip::ZipWriter::new(temporary.as_file_mut());
        let options = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
        archive.start_file("diagnostics.json", options)?;
        serde_json::to_writer_pretty(&mut archive, &report.metadata)?;
        report.logs.write_archive(&mut archive)?;
        archive.finish()?;
    }
    temporary.as_file_mut().sync_all()?;
    temporary.persist(path).map_err(|error| error.error)?;
    Ok(())
}

fn export_report(collector: &Collector, directory: &Path, application_name: &str) -> ExportReport {
    let mut report = collector.report();
    let logs = native_logs::collect(directory, application_name);
    report["nativeLogs"] = json!(logs);
    report["privacy"] = json!(
        "Events include transport metadata and bounded error chains, with common credential formats redacted. Native log tails include error details and stack traces, with common credential formats redacted. Native logs may contain file paths and application data."
    );
    ExportReport { metadata: report, logs }
}

fn add_computer_logs(report: &mut ExportReport, snapshot: Result<String, String>) {
    report.logs.add_computer(snapshot);
    report.metadata["nativeLogs"] = json!(report.logs);
}

fn add_drive_knowledge_logs(report: &mut ExportReport, directory: &Path) {
    report.logs.add_drive_knowledge(directory);
    report.metadata["nativeLogs"] = json!(report.logs);
}

fn add_drive_state(report: &mut ExportReport, drive: Value) {
    fn redacted(value: Value) -> Value {
        match value {
            Value::String(text) => Value::String(native_logs::redact(&text)),
            Value::Array(values) => Value::Array(values.into_iter().map(redacted).collect()),
            Value::Object(values) => {
                Value::Object(values.into_iter().map(|(key, value)| (key, redacted(value))).collect())
            }
            value => value,
        }
    }
    report.metadata["drive"] = redacted(drive);
}

#[tauri3_specta::command]
pub async fn diagnostics_export(
    window: tauri::WebviewWindow, computer_diagnostics: Option<String>,
) -> Result<bool, String> {
    if !matches!(window.label(), "main" | "settings" | "chat") {
        return Err("Diagnostics export is unavailable in this window".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let selected = window
            .dialog()
            .file()
            .set_parent(&window)
            .set_file_name(format!("alwith-u-diagnostics-{}.zip", now()))
            .add_filter("Diagnostic archive", &["zip"])
            .blocking_save_file();
        let Some(selected) = selected else {
            return Ok(false);
        };
        log::logger().flush();
        let directory = window.path().app_log_dir().map_err(|error| error.to_string())?;
        let mut report = export_report(
            COLLECTOR.get().ok_or("Diagnostics are not initialized")?,
            &directory,
            &window.app_handle().package_info().name,
        );
        add_computer_logs(
            &mut report,
            computer_diagnostics.ok_or_else(|| "Computer diagnostics were not supplied".into()),
        );
        match crate::drive::data_directory(window.app_handle()) {
            Ok(directory) => add_drive_knowledge_logs(&mut report, &directory),
            Err(error) => report.metadata["driveKnowledgeLogError"] = json!(native_logs::redact(&error.to_string())),
        }
        let drive = window.state::<alwith_drive::Drive>();
        let drive = match drive.service().and_then(|service| service.snapshot()) {
            Ok(snapshot) => crate::drive::diagnostic_snapshot(&snapshot),
            Err(error) => json!({"available": false, "error": error.message}),
        };
        add_drive_state(&mut report, drive);
        let path = selected.into_path().map_err(|error| error.to_string())?;
        write_report(&path, &report).map_err(|error| error.to_string())?;
        Ok(true)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(test)]
#[path = "__tests__/diagnostics.rs"]
mod tests;
