import path from "node:path"

import { desktopShellPages } from "@alwith/module-desktop-shell/vite"
import { shadcn } from "@nyssance/shadcn/vite"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig, type UserConfig } from "vite"

import { loadAppEnv } from "./scripts/lib/app-env.ts"
import { dependencyPatchReload } from "./scripts/lib/dependency-patches.ts"
import { moduleIdentityGuard } from "./scripts/lib/module-identity.ts"
import { productionJsxGuard } from "./scripts/lib/production-jsx.ts"

const host = process.env.TAURI_DEV_HOST
const debug = process.env.TAURI_ENV_DEBUG === "true"
const port = Number(process.env.ALWITH_DEV_PORT ?? 1401)

export const config = (mode = "development"): UserConfig => ({
  define: {
    __ALWITH_APP_ENV__: JSON.stringify(loadAppEnv(mode))
  },
  // `@/x` is the app's own src/x when it exists, else the shadcn/ui registry package (style base-vega).
  plugins: [
    shadcn({ style: "vega" }),
    react(),
    tailwindcss(),
    desktopShellPages(),
    dependencyPatchReload(),
    productionJsxGuard(),
    moduleIdentityGuard()
  ],
  resolve: {
    dedupe: ["react", "react-dom", "@base-ui/react"]
  },
  // Local tarballs change during module development. Serve these ESM packages
  // directly so dependency optimization cannot retain an older JS implementation.
  optimizeDeps: {
    exclude: [
      "@alwith/module-chat",
      "@alwith/module-desktop-shell",
      "@alwith/module-device",
      "@alwith/module-gamepad",
      "@alwith/module-fs",
      "@alwith/module-file-tree",
      "@alwith/module-editor",
      "@alwith/module-tabs",
      "@alwith/module-drive",
      "@alwith/module-auth",
      // Published as TypeScript source.
      "@nyssance/metro"
    ],
    // Prebundle CommonJS dependencies of the excluded modules, including
    // the diff enum subpath and Milkdown's lazily loaded dependency graph.
    include: [
      // Excluded shared modules and prebundled shadcn controls must share menu contexts.
      "@base-ui/react/context-menu",
      "@base-ui/react/menu",
      "@base-ui/react/preview-card",
      // The unbundled session list imports both date-fns barrels, including every locale.
      "date-fns",
      "date-fns/locale",
      "@alwith/module-chat > ldrs/react",
      // module-chat's diff view imports the default export of this CommonJS package.
      "@alwith/module-chat > @pierre/diffs > lru_map",
      // Atlas imports the DOM animation entry separately from motion/react.
      "motion",
      "diff2html",
      "jszip",
      "diff2html/lib/types",
      "use-sync-external-store/shim",
      "use-sync-external-store/shim/with-selector",
      "@milkdown/core",
      "remark-math",
      "@milkdown/plugin-history",
      "@milkdown/prose/state",
      "@milkdown/preset-commonmark",
      // module-chat loads Mermaid only when a conversation shows a diagram.
      "mermaid",
      "@milkdown/preset-gfm",
      "@milkdown/utils"
    ]
  },
  clearScreen: false,
  server: {
    // Transform the settings entry before the first request without creating a webview.
    warmup: {
      clientFiles: ["./settings.html", "./src/settings-main.tsx", "./src/features/settings/settings-page.tsx"]
    },
    // WebKit stack frames can omit URLs, which crashes Vite's console-forwarding parser.
    forwardConsole: false,
    port,
    strictPort: true,
    host: host ?? "127.0.0.1",
    hmr: host ? { protocol: "ws", host, port } : undefined,
    watch: {
      ignored: ["**/src-tauri/**", "**/target/cef-h264-aac/**"]
    }
  },
  envPrefix: ["VITE_", "TAURI_ENV_*"],
  build: {
    license: { fileName: "THIRD_PARTY_LICENSES.txt" },
    target: "esnext",
    rolldownOptions: {
      input: {
        ...(process.env.ALWITH_NATIVE_TEST === "1"
          ? {
              browserFixture: path.resolve(import.meta.dirname, "browser-fixture.html"),
              vibemonPermissionFixture: path.resolve(import.meta.dirname, "vibemon-permission-fixture.html")
            }
          : {}),
        main: path.resolve(import.meta.dirname, "index.html"),
        capture: path.resolve(import.meta.dirname, "capture.html"),
        device: path.resolve(import.meta.dirname, "device.html"),
        chat: path.resolve(import.meta.dirname, "chat.html"),
        launcher: path.resolve(import.meta.dirname, "launcher.html"),
        vibemon: path.resolve(import.meta.dirname, "vibemon.html"),
        vibemonBubble: path.resolve(import.meta.dirname, "vibemon-bubble.html"),
        gamepad: path.resolve(import.meta.dirname, "gamepad.html"),
        settings: path.resolve(import.meta.dirname, "settings.html"),
        guide: path.resolve(import.meta.dirname, "guide.html"),
        machine: path.resolve(import.meta.dirname, "machine.html")
      }
    },
    minify: !debug,
    sourcemap: debug
  }
})

export default defineConfig(({ mode }) => config(mode))
