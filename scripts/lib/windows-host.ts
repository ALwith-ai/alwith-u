/** The pieces of `scripts/windows-sandbox-host.ts` that need no Windows machine to check. */

const UNKNOWN = "__TAURI_BUNDLE_TYPE_VAR_UNK"
const NSIS = "__TAURI_BUNDLE_TYPE_VAR_NSS"

/**
 * Record that the application was installed by NSIS, which is how the updater picks its installer.
 * Tauri's bundler writes this into the main executable; here that is CEF's bootstrap executable, and
 * the application is the library beside it.
 */
export function markNsisBundle(library: Uint8Array): Uint8Array {
  const bytes = Buffer.from(library)
  const first = bytes.indexOf(UNKNOWN)
  if (first === -1) throw new Error("The application library does not record its bundle type")
  if (bytes.indexOf(UNKNOWN, first + 1) !== -1) throw new Error("The application library records its bundle type twice")
  bytes.write(NSIS, first, "latin1")
  return bytes
}

/** A package version as the four numbers a Windows version resource holds. */
export function resourceVersion(version: string): string {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`Cannot write ${version} into a Windows version resource`)
  return `${version}.0`
}

/**
 * The directory Cargo built into. `tauri build --target <triple>` builds under the triple and a plain
 * `tauri build` beside it; both may exist, and the executable the build just linked is the newer one.
 */
export function builtDirectory(candidates: { directory: string; builtAt: number | undefined }[]): string {
  const built = candidates.filter((candidate) => candidate.builtAt !== undefined)
  if (built.length === 0) throw new Error("No application build found; run it through `tauri build`")
  return built.reduce((latest, candidate) => (candidate.builtAt! > latest.builtAt! ? candidate : latest)).directory
}
