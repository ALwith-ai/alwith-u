import type { PreviewResource } from "@alwith/module-editor/previews"
import { containsPath, dirname, type FileSystem, normalizePath, rebasePath } from "@alwith/module-fs"

const mimeTypes: Record<string, string> = {
  css: "text/css",
  js: "text/javascript",
  mjs: "text/javascript",
  json: "application/json",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  svg: "image/svg+xml",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  bmp: "image/bmp",
  ico: "image/x-icon",
  woff: "font/woff",
  woff2: "font/woff2",
  ttf: "font/ttf",
  otf: "font/otf",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  mp4: "video/mp4",
  webm: "video/webm",
  ogg: "audio/ogg"
}
/** Use the native spelling of a separately opened document directory, including Windows extended paths. */
export function previewDocumentPath(root: string, path: string, openedDirectory?: string): string {
  return openedDirectory && dirname(path) === openedDirectory ? rebasePath(path, openedDirectory, root) : path
}

/** Native FS remains the authority for canonical and symlink boundaries. */
export async function resolvePreviewResource(
  fs: FileSystem,
  root: string,
  documentPath: string,
  reference: string,
  openedDirectory?: string
): Promise<PreviewResource> {
  documentPath = previewDocumentPath(root, documentPath, openedDirectory)
  const decoded = decodeURIComponent(reference.split(/[?#]/, 1)[0]).replaceAll("\\", "/")
  const drivePath = /^[a-z]:\//i.test(decoded)
  if (decoded.startsWith("//") || (!drivePath && /^[a-z][a-z\d+.-]*:/i.test(decoded)))
    throw new Error("Preview resource must be a local project file")
  const absolute = drivePath || decoded.startsWith("/")
  let path = normalizePath(absolute ? decoded : `${dirname(documentPath)}/${decoded}`)
  if (absolute && openedDirectory) path = rebasePath(path, openedDirectory, root)
  if (!containsPath(root, documentPath) || !containsPath(root, path))
    throw new Error("Preview resource is outside the project")
  const bytes = await fs.readFile(path)
  const extension = path.split(".").at(-1)?.toLowerCase() ?? ""
  return { bytes, path, mimeType: mimeTypes[extension] ?? "application/octet-stream" }
}
