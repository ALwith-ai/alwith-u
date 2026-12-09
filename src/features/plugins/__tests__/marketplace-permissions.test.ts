import { expect, test } from "vitest"

import nativePermissions from "../../../../src-tauri/capabilities/default.json"

test("native HTTP permissions cover directory reads on both host forms without a blanket ChatGPT grant", () => {
  const urls = nativePermissions.permissions.flatMap((entry) =>
    typeof entry === "object" && entry.identifier === "http:default" && "allow" in entry
      ? entry.allow.flatMap((rule) => ("url" in rule && rule.url.includes("chatgpt.com") ? [rule.url] : []))
      : []
  )
  expect(urls.toSorted()).toEqual(
    ["chatgpt.com", "*.chatgpt.com"]
      .flatMap((host) =>
        ["plugins/list", "plugins/search", "plugins/home", "plugin-categories/*/plugins"].map(
          (path) => `https://${host}/backend-api/ps/${path}`
        )
      )
      .toSorted()
  )
})
