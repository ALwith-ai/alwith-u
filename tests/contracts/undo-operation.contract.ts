import { access, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterAll, expect, test } from "vitest"

import { ipc } from "./lib/app"

const roots: string[] = []
async function directory() {
  const root = await mkdtemp(join(tmpdir(), "u-patch-contract-"))
  roots.push(root)
  return root
}
const exists = (path: string) =>
  access(path).then(
    () => true,
    () => false
  )
const modify = (root: string, old: string, next: string) => ({
  oldPath: join(root, "modify.txt"),
  newPath: join(root, "modify.txt"),
  patch: `--- a\n+++ a\n@@ -1 +1 @@\n-${old}\n+${next}\n`
})
const create = (root: string) => ({
  oldPath: null,
  newPath: join(root, "added.txt"),
  patch: "--- /dev/null\n+++ a\n@@ -0,0 +1 @@\n+created\n"
})
const command = "plugin:alwith-fs|workspace_patch_operation"
/** What the operation answers: which patches are undone, and what this request changed, if anything. */
interface PatchOutcome {
  undone: boolean[]
  result: { applied: number[]; failed: { index: number } } | null
}

afterAll(async () => {
  for (const root of roots) await rm(root, { recursive: true, force: true })
})

test.each([false, true])(
  "actual file operations roundtrip, preserve receipts and reject duplicate requests (git=%s)",
  async (git) => {
    const root = await directory()
    if (git) {
      const result = Bun.spawnSync(["git", "init", "-q", root])
      expect(result.exitCode).toBe(0)
    }
    await writeFile(join(root, "modify.txt"), "after\n")
    await writeFile(join(root, "added.txt"), "created\n")
    await writeFile(join(root, "renamed.txt"), "move\n")
    const patches = [
      modify(root, "before", "after"),
      {
        oldPath: join(root, "deleted.txt"),
        newPath: null,
        patch: "--- a\n+++ /dev/null\n@@ -1 +0,0 @@\n-keep\n"
      },
      create(root),
      {
        oldPath: join(root, "original.txt"),
        newPath: join(root, "renamed.txt"),
        patch: "rename from original.txt\nrename to renamed.txt\n"
      }
    ]
    const args = { root, patches, operationId: crypto.randomUUID() }
    expect((await ipc<PatchOutcome>(command, { ...args, reverse: null })).undone).toEqual([false, false, false, false])
    const undone = await ipc<PatchOutcome>(command, { ...args, reverse: true })
    expect(undone.undone).toEqual([true, true, true, true])
    expect(undone.result!.applied).toEqual([3, 2, 1, 0])
    expect(await readFile(join(root, "modify.txt"), "utf8")).toBe("before\n")
    expect(await readFile(join(root, "deleted.txt"), "utf8")).toBe("keep\n")
    expect(await exists(join(root, "added.txt"))).toBe(false)
    expect(await readFile(join(root, "original.txt"), "utf8")).toBe("move\n")
    expect((await ipc<PatchOutcome>(command, { ...args, reverse: null })).undone).toEqual(undone.undone)
    expect((await ipc<PatchOutcome>(command, { ...args, reverse: true })).result).toBeNull()
    expect((await ipc<PatchOutcome>(command, { ...args, reverse: false })).undone).toEqual([false, false, false, false])
    expect(await readFile(join(root, "modify.txt"), "utf8")).toBe("after\n")
    expect(await readFile(join(root, "added.txt"), "utf8")).toBe("created\n")
    expect(await exists(join(root, "deleted.txt"))).toBe(false)
    expect(await readFile(join(root, "renamed.txt"), "utf8")).toBe("move\n")
    expect(await exists(join(root, ".git"))).toBe(git)
  }
)

test("partial failure survives a fresh read and reapply touches only the confirmed subset", async () => {
  const root = await directory()
  await writeFile(join(root, "modify.txt"), "manual\n")
  await writeFile(join(root, "added.txt"), "created\n")
  const args = { root, operationId: crypto.randomUUID(), patches: [modify(root, "before", "after"), create(root)] }
  const result = await ipc<PatchOutcome>(command, { ...args, reverse: true })
  expect(result.result!.applied).toEqual([1])
  expect(result.result!.failed.index).toBe(0)
  expect((await ipc<PatchOutcome>(command, { ...args, reverse: null })).undone).toEqual([false, true])
  expect(await readFile(join(root, "modify.txt"), "utf8")).toBe("manual\n")
  expect((await ipc<PatchOutcome>(command, { ...args, reverse: false })).result!.applied).toEqual([1])
  expect(await readFile(join(root, "added.txt"), "utf8")).toBe("created\n")
  expect(await readFile(join(root, "modify.txt"), "utf8")).toBe("manual\n")
  await writeFile(join(root, "modify.txt"), "after\n")
  expect((await ipc<PatchOutcome>(command, { ...args, reverse: true })).undone).toEqual([true, true])
})

test("sequential edits of the same file reverse in order and duplicate requests are idempotent", async () => {
  const root = await directory()
  await writeFile(join(root, "modify.txt"), "three\n")
  const args = {
    root,
    operationId: crypto.randomUUID(),
    patches: [modify(root, "one", "two"), modify(root, "two", "three")]
  }
  const first = await ipc<PatchOutcome>(command, { ...args, reverse: true })
  const duplicate = await ipc<PatchOutcome>(command, { ...args, reverse: true })
  expect(first.result!.applied).toEqual([1, 0])
  expect(duplicate.result).toBeNull()
  expect(await readFile(join(root, "modify.txt"), "utf8")).toBe("one\n")
  await ipc<PatchOutcome>(command, { ...args, reverse: false })
  expect(await readFile(join(root, "modify.txt"), "utf8")).toBe("three\n")
})
