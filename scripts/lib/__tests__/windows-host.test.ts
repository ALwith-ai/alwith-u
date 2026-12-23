import { expect, test } from "bun:test"

import { builtDirectory, markNsisBundle, resourceVersion } from "../windows-host"

test("the application library is marked as installed by NSIS, in place", () => {
  const library = Buffer.from("head\0__TAURI_BUNDLE_TYPE_VAR_UNK\0tail")
  const marked = Buffer.from(markNsisBundle(library))
  expect(marked.toString()).toBe("head\0__TAURI_BUNDLE_TYPE_VAR_NSS\0tail")
  expect(marked.length).toBe(library.length)
  expect(library.toString()).toContain("VAR_UNK")
})

test("a library without exactly one bundle type is refused", () => {
  expect(() => markNsisBundle(Buffer.from("no marker"))).toThrow("does not record its bundle type")
  const twice = Buffer.from("__TAURI_BUNDLE_TYPE_VAR_UNK __TAURI_BUNDLE_TYPE_VAR_UNK")
  expect(() => markNsisBundle(twice)).toThrow("twice")
})

test("a package version becomes the four numbers of a version resource", () => {
  expect(resourceVersion("26.12.18")).toBe("26.12.18.0")
  expect(() => resourceVersion("26.12.18-beta.1")).toThrow("Windows version resource")
})

test("the build that just ran is the newer of the two places Cargo builds into", () => {
  expect(
    builtDirectory([
      { directory: "target/x86_64-pc-windows-msvc/release", builtAt: 20 },
      { directory: "target/release", builtAt: 10 }
    ])
  ).toBe("target/x86_64-pc-windows-msvc/release")
  expect(
    builtDirectory([
      { directory: "a", builtAt: undefined },
      { directory: "target/release", builtAt: 1 }
    ])
  ).toBe("target/release")
  expect(() => builtDirectory([{ directory: "a", builtAt: undefined }])).toThrow("No application build found")
})
