// Run the same jq filters offline on machines without a jq executable. The workflow
// supplies flags followed by a single filter and reads JSON from standard input.
if (import.meta.main) {
  const { raw } = await import("jq-wasm")
  const flags = process.argv.slice(2)
  const filter = flags.pop()
  if (!filter) throw new Error("Missing jq filter")
  const result = await raw(await Bun.stdin.text(), filter, flags)
  if (result.stdout) console.log(result.stdout)
  if (result.stderr) console.error(result.stderr)
  process.exitCode = result.exitCode
}

export function runReleaseStep(script: string, env: Record<string, string>): { code: number; error: string } {
  let setup = ""
  if (!Bun.which("jq")) {
    setup = 'jq() { "$TEST_BUN" "$TEST_JQ" "$@"; }\n'
  } else if (process.platform === "win32") {
    // Native jq otherwise leaves a carriage return in release IDs and filenames.
    setup = 'jq() { command jq -b "$@"; }\n'
  }
  // Passing the script as a Windows command-line argument loses backslashes in jq regexes.
  const result = Bun.spawnSync(["bash", "-e", "-o", "pipefail", "-s"], {
    stdin: Buffer.from(setup + script),
    env: { ...process.env, ...env, TEST_BUN: process.execPath, TEST_JQ: import.meta.path }
  })
  if (result.exitCode === null) throw new Error(`Release step was terminated by ${result.signalCode}`)
  return { code: result.exitCode, error: result.stderr.toString() }
}
