import { expect, test } from "bun:test"

import manifest from "../../../package.json"
import { assertVersion, toolchainVersions } from "../toolchain"

const lock = `
    "@oven/bun-darwin-aarch64": ["@oven/bun-darwin-aarch64@1.4.5", "", {}, ""],
    "@oven/bun-windows-x64-baseline": ["@oven/bun-windows-x64-baseline@1.4.5", "", {}, ""],
`

test("the lockfile fixes the bundled Bun", () => {
  expect(toolchainVersions(manifest, lock)).toEqual({ bun: "1.4.5" })
})

test("rejects bundled platforms that disagree", () => {
  const bunMismatch = structuredClone(manifest)
  bunMismatch.optionalDependencies["@oven/bun-windows-x64-baseline"] = "0.0.0"
  expect(() => toolchainVersions(bunMismatch, lock)).toThrow("@oven/bun-windows-x64-baseline: expected")
  const lockMismatch = lock.replace("bun-windows-x64-baseline@1.4.5", "bun-windows-x64-baseline@1.4.4")
  expect(() => toolchainVersions(manifest, lockMismatch)).toThrow(
    "locked @oven/bun-windows-x64-baseline: expected 1.4.5"
  )
  expect(() => toolchainVersions(manifest, "")).toThrow("is not in bun.lock")
})

test("Codex is never declared by the application", () => {
  const declared = { ...manifest, devDependencies: { ...manifest.devDependencies, "@openai/codex": "latest" } }
  expect(() => toolchainVersions(declared, lock)).toThrow("Codex comes with @alwith/module-chat")
  const platform = {
    ...manifest,
    optionalDependencies: { ...manifest.optionalDependencies, "@openai/codex-darwin-arm64": "0.170.0" }
  }
  expect(() => toolchainVersions(platform, lock)).toThrow("Codex comes with @alwith/module-chat")
})

test("rejects missing or stale installed artifacts", () => {
  expect(() => assertVersion("Bun artifact", undefined, "1.4.0")).toThrow("got missing")
  expect(() => assertVersion("Codex artifact", "0.153.0", "0.154.0")).toThrow("got 0.153.0")
  expect(() => assertVersion("Bun artifact", "1.4.0", "1.4.0")).not.toThrow()
})
