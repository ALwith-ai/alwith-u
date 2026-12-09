import { open as openDialog } from "@tauri-apps/plugin-dialog"

/** The system's folder dialog, opened at `defaultPath`; null when the user cancels. */
export async function chooseFolder(defaultPath: string | null): Promise<string | null> {
  const picked = await openDialog({ directory: true, multiple: false, defaultPath: defaultPath ?? undefined })
  return typeof picked === "string" ? picked : null
}
