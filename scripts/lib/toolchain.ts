/** Official npm artifacts; x64 baseline avoids requiring AVX2 on users' machines. */
export const BUN_PACKAGES: Record<string, string> = {
  "aarch64-apple-darwin": "@oven/bun-darwin-aarch64",
  "x86_64-pc-windows-msvc": "@oven/bun-windows-x64-baseline"
}

export type Manifest = {
  devDependencies: Record<string, string>
  optionalDependencies: Record<string, string>
}

/**
 * The `@oven/bun-*` platform packages are the Bun bundled with the app and shipped to users: the manifest
 * gives their range and `bun.lock` fixes the version, the same for every platform. The Bun that builds the
 * app is whichever one is installed and is not pinned.
 */
export function toolchainVersions(manifest: Manifest, lock: string): { bun: string } {
  const range = manifest.optionalDependencies[BUN_PACKAGES["aarch64-apple-darwin"]]
  if (!range) throw new Error("the bundled Bun platform packages are not declared")
  const bun = lockedVersion(lock, BUN_PACKAGES["aarch64-apple-darwin"])
  // The chat engine brings the Codex build its adapter was generated against.
  for (const dependencies of [manifest.devDependencies, manifest.optionalDependencies])
    if (Object.keys(dependencies).some((name) => name.startsWith("@openai/codex")))
      throw new Error("Codex comes with @alwith/module-chat; the application must not declare it")
  for (const name of Object.values(BUN_PACKAGES)) {
    assertVersion(name, manifest.optionalDependencies[name], range)
    assertVersion(`locked ${name}`, lockedVersion(lock, name), bun)
  }
  return { bun }
}

function lockedVersion(lock: string, name: string): string {
  const match = new RegExp(`"${name}": \\["${name}@(\\d+\\.\\d+\\.\\d+)"`).exec(lock)
  if (!match) throw new Error(`${name} is not in bun.lock; run bun install`)
  return match[1]
}

export function assertVersion(name: string, actual: string | undefined, expected: string): void {
  if (actual !== expected) throw new Error(`${name}: expected ${expected}, got ${actual ?? "missing"}`)
}
