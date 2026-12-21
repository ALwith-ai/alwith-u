import { expect, test } from "bun:test"

import { createFileSystem } from "@alwith/module-fs"
import { createMemoryAdapter } from "@alwith/module-fs/testing"

import { resolvePreviewResource } from "../preview-resources"

function setup() {
  return createFileSystem({
    adapter: createMemoryAdapter({
      "/repo/doc.html": "<html/>",
      "/repo/assets/a b.css": "body{}",
      "/else/secret.txt": "secret"
    }),
    reportError: (error) => {
      throw error
    }
  })
}
test("relative preview resources resolve within the project with correct MIME types", async () => {
  const resource = await resolvePreviewResource(setup(), "/repo", "/repo/doc.html", "./assets/a%20b.css?v=2#x")
  expect(resource.path).toBe("/repo/assets/a b.css")
  expect(resource.mimeType).toBe("text/css")
  expect(new TextDecoder().decode(resource.bytes)).toBe("body{}")
})
test("Markdown absolute paths are filesystem paths within the authorized directory", async () => {
  const fs = setup()
  const resolve = (reference: string) => resolvePreviewResource(fs, "/repo", "/repo/doc.md", reference)
  await expect(resolve("/repo/assets/a%20b.css")).resolves.toMatchObject({
    path: "/repo/assets/a b.css"
  })
  await expect(resolve("/assets/a%20b.css")).rejects.toThrow("outside")
  await expect(resolve("/repo/%2e%2e/else/secret.txt")).rejects.toThrow("outside")
})
test.each([
  "../else/secret.txt",
  "%2e%2e/else/secret.txt",
  "file:///else/secret.txt",
  "https://example.com/a.js",
  "//example.com/a.js"
])("preview resource rejects external access: %s", async (reference) => {
  await expect(resolvePreviewResource(setup(), "/repo", "/repo/doc.html", reference)).rejects.toThrow()
})

test("an external report resolves images under its canonical Windows directory", async () => {
  const directory = "C:/Users/ALWITH/AppData/Local/Temp/report"
  const root = "//?/C:/Users/ALWITH/AppData/Local/Temp/report"
  const path = `${root}/160/screen shot.png`
  const fs = createFileSystem({
    adapter: createMemoryAdapter({ [path]: "png" }),
    reportError: (error) => {
      throw error
    }
  })
  const report = `${directory}/REPORT.md`
  await expect(
    resolvePreviewResource(fs, root, report, `${directory}\\160\\screen shot.png`, directory)
  ).resolves.toMatchObject({ path })
  await expect(resolvePreviewResource(fs, root, report, "D:/other.png", directory)).rejects.toThrow("outside")
  await expect(resolvePreviewResource(fs, root, report, "./160/screen%20shot.png", directory)).resolves.toMatchObject({
    path,
    mimeType: "image/png"
  })
  await expect(resolvePreviewResource(fs, root, report, "../other.png", directory)).rejects.toThrow("outside")
  await expect(resolvePreviewResource(fs, root, report, "image.png")).rejects.toThrow("outside")
})
