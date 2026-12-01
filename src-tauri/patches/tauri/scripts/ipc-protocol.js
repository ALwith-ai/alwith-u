// Copyright 2019-2024 Tauri Programme within The Commons Conservancy
// SPDX-License-Identifier: Apache-2.0
// SPDX-License-Identifier: MIT

;(function () {
  /**
   * A runtime generated key to ensure an IPC call comes from an initialized frame.
   *
   * This is declared outside the `window.__TAURI_INVOKE__` definition to prevent
   * the key from being leaked by `window.__TAURI_INVOKE__.toString()`.
   */
  const __TAURI_INVOKE_KEY__ = __TEMPLATE_invoke_key__

  const processIpcMessage = __RAW_process_ipc_message_fn__
  const osName = __TEMPLATE_os_name__
  const fetchChannelDataCommand = __TEMPLATE_fetch_channel_data_command__
  let customProtocolIpcFailed = false

  // on Android we never use it because Android does not have support to reading the request body
  const canUseCustomProtocol = osName !== 'android'

  function logBrowserControlFailure(status, tauriResponse, contentType, responseType, responseBytes) {
    const metadata = { status, tauriResponse, contentType, responseType, responseBytes }
    const message = `[ipc/web_automation_controls] ${JSON.stringify(metadata)}`
    // The log command is outside the diagnostic scope, even if its own IPC fails.
    void window.__TAURI_INTERNALS__.invoke('plugin:log|log', { level: 4, message, location: 'ipc-protocol' })
      .catch(() => console.warn(message))
  }

  async function readBrowserControlFailure(response, tauriResponse, contentType, mimeType) {
    let bytes
    let data
    try {
      bytes = await response.arrayBuffer()
      switch (mimeType) {
        case 'application/json':
          data = JSON.parse(new TextDecoder().decode(bytes))
          break
        case 'text/plain':
          data = new TextDecoder().decode(bytes)
          break
        default:
          data = bytes
      }
    } catch (error) {
      logBrowserControlFailure(response.status, tauriResponse, contentType, bytes ? 'decode-error' : 'read-error',
        bytes?.byteLength ?? null)
      throw error
    }
    const responseType = Object.prototype.toString.call(data).slice(8, -1)
    logBrowserControlFailure(response.status, tauriResponse, contentType, responseType, bytes.byteLength)
    return data
  }

  function sendIpcMessage(message) {
    const { cmd, callback, error, payload, options } = message

    if (
      !customProtocolIpcFailed
      && (canUseCustomProtocol || cmd === fetchChannelDataCommand)
    ) {
      const { contentType, data } = processIpcMessage(payload)

      const headers = new Headers((options && options.headers) || {})
      headers.set('Content-Type', contentType)
      headers.set('Tauri-Callback', callback)
      headers.set('Tauri-Error', error)
      headers.set('Tauri-Invoke-Key', __TAURI_INVOKE_KEY__)

      fetch(window.__TAURI_INTERNALS__.convertFileSrc(cmd, 'ipc'), {
        method: 'POST',
        body: data,
        headers
      })
        .then((response) => {
          const tauriResponse = response.headers.get('Tauri-Response')
          const callbackId = tauriResponse === 'ok' ? callback : error
          const contentType = response.headers.get('content-type')
          // we need to split here because on Android the content-type gets duplicated
          const mimeType = (contentType || '').split(',')[0]
          if (cmd === 'web_automation_controls' && callbackId === error) {
            return readBrowserControlFailure(response, tauriResponse, contentType, mimeType)
              .then((r) => [callbackId, r])
          }
          switch (mimeType) {
            case 'application/json':
              return response.json().then((r) => [callbackId, r])
            case 'text/plain':
              return response.text().then((r) => [callbackId, r])
            default:
              return response.arrayBuffer().then((r) => [callbackId, r])
          }
        })
        .then(
          ([callbackId, data]) => {
            window.__TAURI_INTERNALS__.runCallback(callbackId, data)
          },
          (e) => {
            console.warn(
              'IPC custom protocol failed, Tauri will now use the postMessage interface instead',
              e
            )
            // failed to use the custom protocol IPC (either the webview blocked a custom protocol or it was a CSP error)
            // so we need to fallback to the postMessage interface
            customProtocolIpcFailed = true
            sendIpcMessage(message)
          }
        )
    } else {
      // otherwise use the postMessage interface
      const { data } = processIpcMessage({
        cmd,
        callback,
        error,
        options: {
          ...options,
          customProtocolIpcBlocked: customProtocolIpcFailed
        },
        payload,
        __TAURI_INVOKE_KEY__
      })
      // `window.ipc.postMessage` came from `tauri-runtime-wry` > `wry` [`with_ipc_handler`](https://github.com/tauri-apps/wry/blob/a0403b9e2f1ff9d73be7dce1184f058afcaa1d82/src/lib.rs#L1130)
      window.ipc.postMessage(data)
    }
  }

  Object.defineProperty(window.__TAURI_INTERNALS__, 'postMessage', {
    value: sendIpcMessage
  })
})()
