// Make the Windows build output the pair Chromium's sandbox needs, before the installer is built.
//
// Chromium's Windows sandbox is brokered by the executable, and only one built with Chromium's own
// toolchain can do it, so CEF ships `bootstrap.exe`: it loads the library named after itself and runs
// the application from there. This builds the application as that library (`src-tauri/host`), and
// replaces the executable Cargo built with a copy of the bootstrap executable that carries the
// application's icon and version. The installer then takes `alwith-u.exe` as it always did and
// `alwith-u.dll` with the CEF files beside it.
//
// Tauri runs this as `beforeBundleCommand` on Windows. In development the application starts from
// the executable Cargo built, where it has no sandbox broker and says so in its log.
import { copyFile, mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises"
import { join, resolve } from "node:path"

import manifest from "../package.json"
import configuration from "../src-tauri/tauri.conf.json"
import { builtDirectory, markNsisBundle, resourceVersion } from "./lib/windows-host"

if (process.platform !== "win32") throw new Error("The Windows sandbox host is assembled on Windows")
const triple = process.env.TAURI_ENV_TARGET_TRIPLE
if (!triple) throw new Error("Run this through `tauri build`, which names the target")
// A development package holds both backends under a development identity and is started for
// debugging, so it keeps its own executable.
if (process.env.TAURI_ENV_DEBUG === "true") {
  console.log("Development package: the application keeps its own executable and runs without Chromium's sandbox")
  process.exit(0)
}
const tauri = resolve(import.meta.dirname, "../src-tauri")
const name = configuration.mainBinaryName

async function run(args: string[]): Promise<string> {
  const child = Bun.spawn(args, { cwd: tauri, stdout: "pipe", stderr: "inherit" })
  const output = await new Response(child.stdout).text()
  if (await child.exited) throw new Error(`Command failed: ${args.join(" ")}`)
  return output
}
async function modified(path: string): Promise<number | undefined> {
  try {
    return (await stat(path)).mtimeMs
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined
    throw error
  }
}

const metadata = JSON.parse(await run(["cargo", "metadata", "--no-deps", "--format-version", "1"])) as {
  target_directory: string
}
const underTriple = join(metadata.target_directory, triple, "release")
const beside = join(metadata.target_directory, "release")
const directory = builtDirectory([
  { directory: underTriple, builtAt: await modified(join(underTriple, `${name}.exe`)) },
  { directory: beside, builtAt: await modified(join(beside, `${name}.exe`)) }
])

// The same features and target as the release build that just ran, so only the library is linked.
await run([
  "cargo",
  "build",
  "--package",
  "alwith-u-host",
  "--release",
  ...(directory === underTriple ? ["--target", triple] : [])
])
const library = markNsisBundle(await readFile(join(directory, "alwith_u_host.dll")))

// Edit a copy and move it into place, so an interrupted run leaves no half-written executable.
const staged = join(directory, `${name}.host.exe`)
await copyFile(join(tauri, "resources/cef-host/bootstrap.exe"), staged)
const version = resourceVersion(manifest.version)
const strings = {
  CompanyName: configuration.bundle.publisher,
  FileDescription: configuration.productName,
  InternalName: name,
  OriginalFilename: `${name}.exe`,
  ProductName: configuration.productName
}
// The `rcedit` package's executable; its JavaScript wrapper only assembles these arguments.
await run([
  resolve(import.meta.dirname, "../node_modules/rcedit/bin/rcedit-x64.exe"),
  staged,
  "--set-icon",
  join(tauri, "icons/icon.ico"),
  "--set-file-version",
  version,
  "--set-product-version",
  version,
  ...Object.entries(strings).flatMap(([key, value]) => ["--set-version-string", key, value])
])
await rm(join(directory, `${name}.exe`), { force: true })
await rename(staged, join(directory, `${name}.exe`))
// Beside the executable for a run from the build directory, and with the CEF files for the installer.
await writeFile(join(directory, `${name}.dll`), library)
await mkdir(join(tauri, "resources/cef"), { recursive: true })
await writeFile(join(tauri, "resources/cef", `${name}.dll`), library)
console.log(`${name}.exe is CEF's bootstrap executable and ${name}.dll the application, in ${directory}`)
