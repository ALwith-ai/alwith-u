import { beforeEach, expect, test, vi } from "bun:test"

import type { EventCallback } from "@tauri-apps/api/event"

const host = vi.hoisted(() => ({
  values: new Map<string, unknown>(),
  listeners: new Map<string, Set<EventCallback<unknown>>>(),
  request: vi.fn(),
  identifier: vi.fn(),
  platform: vi.fn(),
  bind: vi.fn(),
  refresh: vi.fn(),
  clear: vi.fn(),
  errors: vi.fn(),
  enterpriseBind: vi.fn(),
  enterpriseRefresh: vi.fn(),
  enterpriseClear: vi.fn(),
  enterpriseStatus: vi.fn(),
  enterpriseUpdateAccount: vi.fn()
}))
await vi.mock("@/lib/app-env", () => ({
  appEnv: { apiBaseUrl: "https://api.example.test/service", environment: "production" }
}))
await vi.mock("@/lib/store", () => ({
  openStore: () => ({
    get: (key: string) => Promise.resolve(host.values.get(key)),
    set: (key: string, value: unknown) => {
      host.values.set(key, value)
      return Promise.resolve()
    },
    delete: (key: string) => {
      host.values.delete(key)
      return Promise.resolve()
    }
  })
}))
await vi.mock("@alwith/module-auth/transport", () => ({
  createAuthTransport: () => ({
    request: host.request,
    authenticated: async (action: (token: string) => Promise<void>) => action("test-access"),
    invalidate: async () => {}
  })
}))
await vi.mock("@alwith/module-auth/tauri", () => ({ createTauriAuthRefresh: () => vi.fn() }))
await vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }))
await vi.mock("@tauri-apps/api/app", () => ({ getIdentifier: host.identifier }))
await vi.mock("@tauri-apps/plugin-http", () => ({ fetch: vi.fn() }))
await vi.mock("@tauri-apps/plugin-os", () => ({ arch: () => "aarch64", platform: host.platform }))
await vi.mock("@tauri-apps/api/webviewWindow", () => ({ getCurrentWebviewWindow: () => ({ label: "main" }) }))
await vi.mock("@tauri-apps/api/event", () => {
  const emit = (name: string, payload: unknown) => {
    for (const handler of host.listeners.get(name) ?? []) handler({ event: name, id: 0, payload })
    return Promise.resolve()
  }
  return {
    emit,
    emitTo: async (_target: unknown, name: string, payload: unknown) => emit(name, payload),
    listen: (name: string, handler: EventCallback<unknown>) => {
      const handlers = host.listeners.get(name) ?? new Set()
      handlers.add(handler)
      host.listeners.set(name, handlers)
      return Promise.resolve(() => {
        handlers.delete(handler)
      })
    }
  }
})
await vi.mock("@alwith/module-chat/settings", async (original) => ({
  ...(await original<object>()),
  createManagedProvidersPort: () => ({ bind: host.bind, refresh: host.refresh, clear: host.clear })
}))
await vi.mock("@/bindings", () => ({
  commands: {
    enterpriseBind: host.enterpriseBind,
    enterpriseRefresh: host.enterpriseRefresh,
    enterpriseClear: host.enterpriseClear,
    enterpriseStatus: host.enterpriseStatus,
    enterpriseUpdateAccount: host.enterpriseUpdateAccount
  }
}))
await vi.mock("sonner", () => ({ toast: { error: host.errors } }))
await vi.mock("@/lib/i18n", () => ({ default: { t: (key: string) => key } }))

const cached = { user_uuid: "account-a", nickname: "Account A", login_email: "a@example.test" }
const profile = { uuid: cached.user_uuid, nickname: cached.nickname, login_email: cached.login_email }

beforeEach(() => {
  vi.resetModules()
  vi.clearAllMocks()
  host.values.clear()
  host.listeners.clear()
  host.values.set("access_token", "test-access")
  host.values.set("refresh_token", "test-refresh")
  host.values.set("user", cached)
  host.values.set("device_id", "existing-device")
  host.identifier.mockReset().mockResolvedValue("ai.alwith.u.dev")
  host.platform.mockReset().mockReturnValue("macos")
  host.request.mockReset().mockImplementation((path: string) =>
    Promise.resolve(
      path === "/api/v1/providers/finture-enterprise"
        ? {
            provider_id: "finture-enterprise",
            models: [{ api_id: "deepseek-V4.1-flash", label: "Configured enterprise" }]
          }
        : profile
    )
  )
  host.bind.mockReset().mockResolvedValue(1)
  host.refresh.mockReset().mockResolvedValue(undefined)
  host.clear.mockReset().mockResolvedValue(undefined)
  host.enterpriseBind.mockReset().mockResolvedValue(8)
  host.enterpriseRefresh.mockReset().mockResolvedValue(null)
  host.enterpriseClear.mockReset().mockResolvedValue(undefined)
  host.enterpriseStatus.mockReset().mockResolvedValue({ generation: 8 })
  host.enterpriseUpdateAccount.mockReset().mockResolvedValue(undefined)
})

test.each([
  ["macos", "ai.alwith.u"],
  ["macos", "ai.alwith.u.dev"],
  ["windows", "ai.alwith.u"],
  ["linux", "ai.alwith.u"]
])(
  "registration sends the %s native application identity %s and retains the existing device id",
  async (channel, bundleId) => {
    host.platform.mockReturnValue(channel)
    host.identifier.mockResolvedValue(bundleId)
    const { authClient } = await import("../store")
    expect(host.identifier).not.toHaveBeenCalled()
    await authClient.register("a@example.test", "123456", "password")
    expect(host.request).toHaveBeenCalledWith(
      "/api/v1/auth/register",
      "POST",
      {
        email: "a@example.test",
        code: "123456",
        password: "password",
        channel,
        bundle_id: bundleId,
        client_type: "DESKTOP",
        client_name: `Tauri-${channel}-aarch64`,
        device_id: "existing-device"
      },
      false
    )
  }
)

test("registration rejects unsupported native platforms without sending a request", async () => {
  host.platform.mockReturnValue("freebsd")
  const { authClient } = await import("../store")
  await expect(authClient.register("a@example.test", "123456", "password")).rejects.toThrow(
    "Unsupported desktop registration platform: freebsd"
  )
  expect(host.request).not.toHaveBeenCalled()
  expect(host.identifier).not.toHaveBeenCalled()
})

test("registration does not send a request when native identity fails and can retry", async () => {
  const { authClient } = await import("../store")
  host.identifier.mockRejectedValueOnce(new Error("native identity unavailable"))
  await expect(authClient.register("a@example.test", "123456", "password")).rejects.toThrow(
    "native identity unavailable"
  )
  expect(host.request).not.toHaveBeenCalled()
  await authClient.register("a@example.test", "123456", "password")
  expect(host.identifier).toHaveBeenCalledTimes(2)
  expect(host.request).toHaveBeenCalledOnce()
})

test("code login sends the installed bundle with the verification code", async () => {
  host.identifier.mockResolvedValue("ai.alwith.u")
  const { authClient } = await import("../store")
  await authClient.loginWithCode("a@example.test", "123456")
  expect(host.request).toHaveBeenCalledWith(
    "/api/v1/auth/login",
    "POST",
    {
      email: "a@example.test",
      code: "123456",
      login_type: "EMAIL",
      channel: "macos",
      bundle_id: "ai.alwith.u",
      client_type: "DESKTOP",
      client_name: "Tauri-macos-aarch64",
      device_id: "existing-device"
    },
    false
  )
})

test("OAuth binds the native bundle to session creation and preserves the ticket exchange", async () => {
  const { authClient } = await import("../store")
  await authClient.createOAuthSession("GOOGLE", "challenge", 1420)
  await authClient.exchangeOAuthTicket("ticket", "verifier")
  expect(host.request).toHaveBeenNthCalledWith(
    1,
    "/api/v1/auth/oauth/sessions",
    "POST",
    {
      provider: "GOOGLE",
      platform: "MACOS",
      return_target: "APP_LOGIN",
      client_type: "DESKTOP",
      client_name: "Tauri-macos-aarch64",
      device_id: "existing-device",
      client_code_challenge: "challenge",
      loopback_port: 1420,
      channel: "macos",
      bundle_id: "ai.alwith.u.dev"
    },
    false
  )
  expect(host.request).toHaveBeenNthCalledWith(
    2,
    "/api/v1/auth/oauth/tickets/exchange",
    "POST",
    {
      ticket: "ticket",
      client_code_verifier: "verifier"
    },
    false
  )
})

async function restore() {
  const auth = await import("../store")
  await auth.initPlatformAuth()
  await vi.waitFor(() => expect(auth.usePlatformAuth.getState().isLoading).toBe(false))
  expect(auth.usePlatformAuth.getState().user?.user_uuid).toBe(cached.user_uuid)
  return auth
}

test("model refresh retries profile validation after cached login survives a startup failure", async () => {
  host.request.mockRejectedValueOnce(new Error("startup offline"))
  const auth = await restore()
  expect(host.bind).not.toHaveBeenCalled()
  await expect(auth.requestAccountProviderRefresh()).resolves.toBeUndefined()
  expect(host.request).toHaveBeenCalledTimes(2)
  expect(host.bind).toHaveBeenCalledWith({
    apiBaseUrl: "https://api.example.test/service",
    userUuid: cached.user_uuid
  })
  expect(host.refresh).toHaveBeenCalledWith(1, "test-access")
  expect(host.enterpriseBind).not.toHaveBeenCalled()
  expect(host.enterpriseRefresh).not.toHaveBeenCalled()
})

test("ALwith retry succeeds without touching an expired enterprise authorization", async () => {
  host.request.mockRejectedValueOnce(new Error("startup offline"))
  host.enterpriseBind.mockRejectedValueOnce(new Error("enterprise unavailable"))
  host.enterpriseRefresh.mockRejectedValueOnce(new Error("enterprise_authorization_required"))
  const auth = await restore()
  await expect(auth.requestAccountProviderRefresh()).resolves.toBeUndefined()
  expect(host.refresh).toHaveBeenCalledWith(1, "test-access")
  expect(host.enterpriseBind).not.toHaveBeenCalled()
  expect(host.enterpriseRefresh).not.toHaveBeenCalled()
})

test("startup enterprise failure does not affect later ALwith refreshes", async () => {
  host.enterpriseRefresh.mockRejectedValue(new Error("enterprise_authorization_required"))
  const auth = await restore()
  await vi.waitFor(() =>
    expect(host.errors).toHaveBeenCalledWith("enterprise.failure.service", { id: "enterprise-error" })
  )
  const enterpriseCalls = host.enterpriseRefresh.mock.calls.length
  await expect(auth.requestAccountProviderRefresh()).resolves.toBeUndefined()
  expect(host.refresh).toHaveBeenCalledTimes(2)
  expect(host.enterpriseRefresh).toHaveBeenCalledTimes(enterpriseCalls)
})

test("startup ALwith failure does not prevent enterprise refresh", async () => {
  host.refresh.mockRejectedValueOnce(new Error("ALwith catalog unavailable"))
  await restore()
  await vi.waitFor(() =>
    expect(host.errors).toHaveBeenCalledWith("ALwith catalog unavailable", { id: "account-providers-error" })
  )
  expect(host.enterpriseRefresh).toHaveBeenCalledWith(
    { environment: "production", email: cached.login_email, userUuid: cached.user_uuid },
    8,
    { "deepseek-V4.1-flash": "Configured enterprise" }
  )
})

test("enterprise refresh does not depend on or refresh ALwith models", async () => {
  host.request.mockRejectedValueOnce(new Error("startup offline"))
  host.bind.mockRejectedValue(new Error("ALwith unavailable"))
  const auth = await restore()
  await expect(auth.requestEnterpriseProviderRefresh()).resolves.toBeUndefined()
  expect(host.bind).not.toHaveBeenCalled()
  expect(host.refresh).not.toHaveBeenCalled()
  expect(host.enterpriseRefresh).toHaveBeenCalledWith(
    { environment: "production", email: cached.login_email, userUuid: cached.user_uuid },
    8,
    { "deepseek-V4.1-flash": "Configured enterprise" }
  )
})

test("ALwith refresh errors reach the caller and retry fetches again", async () => {
  host.request.mockRejectedValueOnce(new Error("startup offline"))
  host.refresh.mockRejectedValueOnce(new Error("ALwith catalog unavailable"))
  const auth = await restore()
  await expect(auth.requestAccountProviderRefresh()).rejects.toThrow("ALwith catalog unavailable")
  await expect(auth.requestAccountProviderRefresh()).resolves.toBeUndefined()
  expect(host.refresh).toHaveBeenCalledTimes(2)
  expect(host.enterpriseBind).not.toHaveBeenCalled()
})

test("logout clears both providers even when one cleanup fails", async () => {
  const auth = await restore()
  await vi.waitFor(() => expect(host.enterpriseRefresh).toHaveBeenCalledOnce())
  host.clear.mockRejectedValueOnce(new Error("cleanup unavailable"))
  await auth.logoutPlatform()
  expect(host.clear).toHaveBeenCalledOnce()
  expect(host.enterpriseClear).toHaveBeenCalledOnce()
  expect(host.errors).toHaveBeenCalledWith("ALwith model cleanup failed: Error: cleanup unavailable")
  expect(auth.usePlatformAuth.getState().user).toBeNull()
  await expect(auth.requestAccountProviderRefresh()).rejects.toThrow("Sign in")
  await expect(auth.requestEnterpriseProviderRefresh()).rejects.toThrow("Sign in")
})

test("ALwith refresh completes while an enterprise request is still pending", async () => {
  host.request.mockRejectedValueOnce(new Error("startup offline"))
  let finish!: () => void
  host.enterpriseRefresh.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve
      })
  )
  const auth = await restore()
  const enterprise = auth.requestEnterpriseProviderRefresh()
  await vi.waitFor(() => expect(host.enterpriseRefresh).toHaveBeenCalledOnce())
  try {
    await expect(auth.requestAccountProviderRefresh()).resolves.toBeUndefined()
    expect(host.refresh).toHaveBeenCalledOnce()
  } finally {
    finish()
    await enterprise
  }
})

test("logout rejects a late ALwith refresh result and keeps enterprise access cleared", async () => {
  host.request.mockRejectedValueOnce(new Error("startup offline"))
  let finish!: () => void
  host.refresh.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve
      })
  )
  const auth = await restore()
  const refresh = auth.requestAccountProviderRefresh()
  await vi.waitFor(() => expect(host.refresh).toHaveBeenCalledOnce())
  await auth.logoutPlatform()
  finish()
  await expect(refresh).rejects.toThrow("account changed")
  expect(host.enterpriseClear).toHaveBeenCalledOnce()
  expect(host.enterpriseRefresh).not.toHaveBeenCalled()
  expect(auth.usePlatformAuth.getState().user).toBeNull()
})

test("a failed validation reports its actual error and a later refresh retries it", async () => {
  host.request
    .mockRejectedValueOnce(new Error("startup offline"))
    .mockRejectedValueOnce(new Error("profile unavailable"))
  const auth = await restore()
  await expect(auth.requestAccountProviderRefresh()).rejects.toThrow("profile unavailable")
  expect(host.bind).not.toHaveBeenCalled()
  await expect(auth.requestAccountProviderRefresh()).resolves.toBeUndefined()
  expect(host.request).toHaveBeenCalledTimes(3)
  expect(host.refresh).toHaveBeenCalledOnce()
})

test("a successfully restored profile does not need another validation before model refresh", async () => {
  const auth = await restore()
  await vi.waitFor(() => expect(host.refresh).toHaveBeenCalledOnce())
  await auth.requestAccountProviderRefresh()
  expect(host.request.mock.calls.filter(([path]) => path === "/api/v1/me/profile")).toHaveLength(1)
  expect(host.refresh).toHaveBeenCalledTimes(2)
})

test("validation cannot bind a profile belonging to a different cached account", async () => {
  host.request
    .mockRejectedValueOnce(new Error("startup offline"))
    .mockResolvedValueOnce({ ...profile, uuid: "other-account" })
  const auth = await restore()
  await expect(auth.requestAccountProviderRefresh()).rejects.toThrow("account changed")
  expect(host.bind).not.toHaveBeenCalled()
  expect(auth.usePlatformAuth.getState().user?.user_uuid).toBe(cached.user_uuid)
  await auth.requestAccountProviderRefresh()
  expect(host.bind).toHaveBeenCalledOnce()
})

test("legacy enterprise account renewal events do not request platform credentials", async () => {
  await restore()
  await vi.waitFor(() => expect(host.enterpriseRefresh).toHaveBeenCalledOnce())
  host.request.mockClear()
  const payload = {
    type: "enterpriseAccountRefreshRequested",
    accountId: cached.user_uuid,
    generation: 8,
    requestId: "renewal-1"
  }
  for (const listener of host.listeners.get("enterprise:event") ?? [])
    listener({ event: "enterprise:event", id: 0, payload })
  await Promise.resolve()
  expect(host.request).not.toHaveBeenCalled()
  expect(host.enterpriseUpdateAccount).not.toHaveBeenCalled()
})

test("enterprise events cannot renew credentials from a stale generation", async () => {
  await restore()
  await vi.waitFor(() => expect(host.enterpriseRefresh).toHaveBeenCalledOnce())
  const payload = {
    type: "enterpriseAccountRefreshRequested",
    accountId: cached.user_uuid,
    generation: 7,
    requestId: "old-renewal"
  }
  for (const listener of host.listeners.get("enterprise:event") ?? [])
    listener({ event: "enterprise:event", id: 0, payload })
  await Promise.resolve()
  expect(host.enterpriseStatus).not.toHaveBeenCalled()
  expect(host.enterpriseUpdateAccount).not.toHaveBeenCalled()
})

test("restoring a session reports the native bundle without blocking gacha on that report", async () => {
  let finish!: () => void
  host.request.mockImplementation(async (path: string) => {
    if (path === "/api/v1/me/client-usage")
      await new Promise<void>((resolve) => {
        finish = resolve
      })
    return profile
  })
  const auth = await restore()
  await vi.waitFor(() =>
    expect(host.request).toHaveBeenCalledWith("/api/v1/me/client-usage", "POST", {
      bundle_id: "ai.alwith.u.dev"
    })
  )
  const balance = auth.platformApiRequest("/api/v1/gacha/first-draw", "GET")
  await balance
  expect(host.request).toHaveBeenCalledWith("/api/v1/gacha/first-draw", "GET")
  finish()
  expect(host.request.mock.calls.filter(([path]) => path === "/api/v1/me/client-usage")).toHaveLength(1)
})

test("a successful login reports the installed bundle for the authenticated account", async () => {
  host.identifier.mockResolvedValue("ai.alwith.u")
  const auth = await import("../store")
  await auth.loginPlatform({ ...cached, access_token: "test-access", refresh_token: "test-refresh", status: "ACTIVE" })
  await vi.waitFor(() =>
    expect(host.request).toHaveBeenCalledWith("/api/v1/me/client-usage", "POST", {
      bundle_id: "ai.alwith.u"
    })
  )
})
