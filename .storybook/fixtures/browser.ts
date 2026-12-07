import { downloadStore } from "../../src/features/browser/downloads"
import { libraryStore } from "../../src/features/browser/library"
import { saveTabs } from "../../src/features/browser/tab-store"
import { handleNativeRequest, mockHost } from "./native"

export function prepareBrowser(scenario: "empty" | "library" | "downloads") {
  saveTabs([], 0)
  const library = scenario === "library"
  libraryStore.setState({
    search: "google",
    bookmarks: library ? [{ url: "https://example.test/project", title: "项目资料" }] : [],
    history: library ? [{ url: "https://example.test/guide", title: "使用指南", visits: 4, last: Date.now() }] : []
  })
  downloadStore.setState(
    scenario === "downloads"
      ? [{ url: "https://example.test/report.pdf", path: "/Downloads/report.pdf", state: "finished", at: Date.now() }]
      : [],
    true
  )
  mockHost((command, args) => {
    switch (command) {
      case "cef_open_guest": {
        const label = crypto.randomUUID()
        return { label, token: label }
      }
      case "cef_take_tab_requests":
      case "cef_guest_extension_actions":
      case "cef_logins":
        return []
      case "cef_guest_metadata":
      case "cef_guest_page_state":
      case "cef_close_guest":
      case "cef_guest_tab_state":
      case "cef_guest_window_focus":
      case "cef_guest_extension_activate":
      case "cef_browser_tabs_ready":
      case "cef_set_guest_zoom":
        return null
      case "cef_navigate_guest":
        throw new Error("Website navigation requires the desktop CEF runtime.")
      default:
        return handleNativeRequest(command, args)
    }
  })
  return () => mockHost()
}
