import { expect, test } from "bun:test"

import nativePermissions from "../../../../src-tauri/capabilities/default.json"

// The catalog's own routes are granted by the capability the stage script writes from the chat module.
test("the application's HTTP permission grants nothing on ChatGPT", () => {
  const urls = nativePermissions.permissions.flatMap((entry) =>
    typeof entry === "object" && entry.identifier === "http:default" && "allow" in entry
      ? entry.allow.flatMap((rule) => ("url" in rule ? [rule.url] : []))
      : []
  )
  expect(urls.length).toBeGreaterThan(0)
  expect(urls.filter((url) => url.includes("chatgpt.com"))).toEqual([])
})
