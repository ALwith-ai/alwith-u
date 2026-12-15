import type { ClientOptions } from "@alwith/module-chat/client"
import { isTauri } from "@tauri-apps/api/core"

import { deviceSessionContext } from "@/features/device/session-context"
import { driveSessionContext } from "@/features/drive/session-context"
import { browserSessionContext } from "@/features/web-automation/session-context"

export const hostSessionContext: NonNullable<ClientOptions["sessionContext"]> = async (cwd) => {
  const drive = await driveSessionContext(cwd)
  if (!isTauri()) return drive
  const device = await deviceSessionContext()
  const browser = await browserSessionContext()
  const appendSystemPrompt = [
    "The desktop application is ALwith U. For questions about this app's features, setup or troubleshooting, use ALwith Docs when available and base answers on documentation for the installed ALwith U version.",
    drive.appendSystemPrompt,
    [
      "Use the computer_* application tools only when the task requires interacting with the local desktop. Enabling access grants permission across conversations. Do not enumerate apps or windows, check availability, or capture the screen during ordinary tasks.",
      "Use computer_get_app_state where available. Otherwise start with computer_list_windows and computer_get_window_state. For reading accessible text and operating named controls, prefer the accessibility tree and pass include_screenshot: false explicitly when the observation tool supports it. Use a screenshot when the tree lacks the information you need or when the task depends on visual appearance, canvas content or coordinates. For a known visual-only surface, request the screenshot directly and pass include_text: false when supported.",
      "Use the current target identity and its element indices, window tokens or screenshot coordinates. Coordinate input requires a fresh screenshot for the current target. Prefer background input and computer_set_value when supported. Use verify_value: true when supported if you need to confirm the field value. A match confirms the field value only. Observe separately when you need to confirm navigation or saving.",
      "Perform actions sequentially. Reuse the current observation while the target and layout stay stable. Refresh after navigation, layout changes, dialogs or a tool error. Report access or permission refusals and gestures that require foreground input. The application restores its driver after a transport failure. Obtain fresh state before continuing and never repeat an action whose outcome is unknown.",
      "In Code Mode, keep the full MCP result. Action content may be empty. Check isError, structuredContent.dispatch.verified and structuredContent.state_refresh_required when present. After a verified field update, refresh when requested and verify the target before continuing. For clicks, dispatch.effect=unverifiable means observe without repeating the click.",
      "When Code Mode is available, group predictable desktop actions in one exec. Await each call and continue only while targets remain valid. Stop on errors, unexpected changes or uncertain dispatch. In the same exec, observe the outcome after the last action with computer_get_app_state or the available window observation tool. If still loading, reobserve in a bounded loop. Return the latest observation from structuredContent.elements, content text or the required screenshot. Report pending if loading continues."
    ].join(" "),
    device.appendSystemPrompt,
    browser.appendSystemPrompt
  ]
    .filter(Boolean)
    .join("\n\n")
  return {
    bind: browser.bind,
    mcpServers: [...drive.mcpServers, ...device.mcpServers, ...browser.mcpServers],
    appendSystemPrompt
  }
}
