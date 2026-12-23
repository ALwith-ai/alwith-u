// Install a Windows installer the way a user's machine does and check that the application it
// starts runs its child processes in Chromium's sandbox.
//
// Usage: bun scripts/verify-windows-sandbox.ts <directory holding the NSIS installer>
//
// The check is the processes themselves: with a sandbox broker CEF starts renderers without
// `--no-sandbox`, and without one it adds the switch to every child. It also reads the installed
// executable's version resource, which is what Task Manager and the Start menu show.
import { mkdtempSync, readdirSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"

import configuration from "../src-tauri/tauri.conf.json"

if (process.platform !== "win32") throw new Error("The Windows sandbox is verified on Windows")
const [argument] = process.argv.slice(2)
if (!argument) throw new Error("Usage: bun scripts/verify-windows-sandbox.ts <directory holding the NSIS installer>")
const installers = readdirSync(resolve(argument)).filter((file) => file.endsWith("-setup.exe"))
if (installers.length !== 1) throw new Error(`Expected one installer in ${argument}, found ${installers.length}`)
const name = `${configuration.mainBinaryName}.exe`
const installation = mkdtempSync(join(tmpdir(), "alwith-u-sandbox-"))

async function powershell(script: string): Promise<string> {
  const child = Bun.spawn(["powershell", "-NoProfile", "-NonInteractive", "-Command", script], {
    stdout: "pipe",
    stderr: "inherit"
  })
  const output = await new Response(child.stdout).text()
  if (await child.exited) throw new Error(`PowerShell failed: ${script}`)
  return output.trim()
}
type Process = { ProcessId: number; CommandLine: string | null }
async function processes(): Promise<Process[]> {
  // An array of one serializes as an object, and of none as nothing.
  const json = await powershell(
    `@(Get-CimInstance Win32_Process -Filter "Name='${name}'" | Select-Object ProcessId,CommandLine) | ConvertTo-Json -Compress`
  )
  if (!json) return []
  const parsed = JSON.parse(json) as Process | Process[]
  return Array.isArray(parsed) ? parsed : [parsed]
}

// `/D` has to come last and takes the rest of the line unquoted.
const install = Bun.spawn([join(resolve(argument), installers[0]), "/S", `/D=${installation}`], {
  stdout: "inherit",
  stderr: "inherit"
})
if (await install.exited) throw new Error("The installer failed")
const executable = join(installation, name)
const description = await powershell(`(Get-Item '${executable}').VersionInfo.FileDescription`)
if (description !== configuration.productName) {
  throw new Error(`${name} describes itself as "${description}", not "${configuration.productName}"`)
}

const application = Bun.spawn([executable], { stdout: "inherit", stderr: "inherit" })
try {
  const deadline = Date.now() + 120_000
  let renderers: Process[] = []
  while (renderers.length === 0) {
    if (application.exitCode !== null) throw new Error(`The application exited with ${application.exitCode}`)
    if (Date.now() > deadline) throw new Error("The application started no renderer process within two minutes")
    await Bun.sleep(2000)
    renderers = (await processes()).filter((process) => process.CommandLine?.includes("--type=renderer"))
  }
  const children = (await processes()).filter((process) => process.CommandLine?.includes("--type="))
  const unsandboxed = children.filter((process) => process.CommandLine?.includes("--no-sandbox"))
  if (unsandboxed.length > 0) {
    throw new Error(`${unsandboxed.length} of ${children.length} child processes run with --no-sandbox`)
  }
  console.log(`${renderers.length} renderer processes of ${children.length} children run in Chromium's sandbox`)
} finally {
  // The application keeps running in the tray when its window closes, so it is stopped outright.
  await powershell(
    `Get-Process -Name '${configuration.mainBinaryName}' -ErrorAction SilentlyContinue | Stop-Process -Force`
  )
}
