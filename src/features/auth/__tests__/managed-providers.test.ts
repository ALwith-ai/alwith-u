import { expect, test, vi } from "bun:test"

import { createAccountTransition, createManagedProviders } from "../managed-providers"

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

test("same-account refreshes share one request and logout invalidates its result", async () => {
  const pending = deferred<void>()
  let requests = 0
  let cleared = false
  const controller = createManagedProviders({
    validate: async () => {},
    bind: () => Promise.resolve(1),
    refresh: async () => {
      requests++
      await pending.promise
    },
    clear: () => {
      cleared = true
      return Promise.resolve()
    }
  })
  const first = controller.refresh("account-a")
  const second = controller.refresh("account-a")
  await Promise.resolve()
  await controller.clear()
  pending.resolve()
  await expect(first).rejects.toThrow(/changed/i)
  await expect(second).rejects.toThrow(/changed/i)
  expect(requests).toBeLessThanOrEqual(1)
  expect(cleared).toBe(true)
})

test("refresh after account replacement never joins the previous account request", async () => {
  const pending = deferred<void>()
  const owners: string[] = []
  let generation = 0
  const controller = createManagedProviders({
    validate: async () => {},
    bind: (owner: string) => {
      owners.push(owner)
      return Promise.resolve(++generation)
    },
    refresh: async (current: number) => {
      if (current === 1) await pending.promise
    },
    clear: async () => {}
  })
  const old = controller.refresh("account-a").catch((error: unknown) => error)
  await vi.waitFor(() => expect(owners).toEqual(["account-a"]))
  await controller.clear()
  await controller.refresh("account-b")
  pending.resolve()
  expect(await old).toBeInstanceOf(Error)
  expect(owners).toEqual(["account-a", "account-b"])
})

test("logout waits for an in-flight login and the next login runs after a failed transition", async () => {
  const transition = createAccountTransition()
  const saving = deferred<void>()
  let identity: string | null = null
  const writes: string[] = []
  const login = transition(async () => {
    await saving.promise
    identity = "a"
    writes.push("login-a")
  })
  const logout = transition(() => {
    identity = null
    writes.push("logout")
    return Promise.reject(new Error("remote logout failed"))
  })
  const failed = expect(logout).rejects.toThrow("remote logout failed")
  const next = transition(() => {
    identity = "b"
    writes.push("login-b")
    return Promise.resolve()
  })
  await Promise.resolve()
  expect(writes).toEqual([])
  saving.resolve()
  await Promise.all([login, failed, next])
  expect(writes).toEqual(["login-a", "logout", "login-b"])
  expect(identity).toBe<unknown>("b")
})

test("logout during profile validation prevents binding and requires validation again", async () => {
  const pending = deferred<void>()
  const validate = vi.fn().mockReturnValueOnce(pending.promise).mockResolvedValue(undefined)
  const bind = vi.fn().mockResolvedValue(1)
  const refresh = vi.fn().mockResolvedValue(undefined)
  const controller = createManagedProviders({ validate, bind, refresh, clear: async () => {} })
  const first = controller.refresh("account-a")
  const failed = expect(first).rejects.toThrow(/changed/i)
  await vi.waitFor(() => expect(validate).toHaveBeenCalledOnce())
  await controller.clear()
  pending.resolve()
  await failed
  expect(bind).not.toHaveBeenCalled()
  await controller.refresh("account-a")
  expect(validate).toHaveBeenCalledTimes(2)
  expect(bind).toHaveBeenCalledOnce()
  expect(refresh).toHaveBeenCalledOnce()
})
