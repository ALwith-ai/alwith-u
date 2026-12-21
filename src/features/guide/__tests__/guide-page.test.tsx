import { afterEach, expect, test, vi } from "bun:test"

import { act, cleanup, fireEvent, render } from "@testing-library/react"

import { guideLocationKey } from "../guide-location"
import { GuidePage } from "../guide-page"

await vi.mock("@/components/theme-provider", () => ({ useTheme: () => ({ resolvedTheme: "light" }) }))
await vi.mock("@alwith/module-chat/markdown", () => ({
  CodexMarkdownRenderer: ({ text }: { text: string }) => <div>{text}</div>
}))
afterEach(() => {
  cleanup()
  localStorage.clear()
  vi.restoreAllMocks()
})

test("chapter citations select a chapter on startup and in an already-open guide", () => {
  localStorage.setItem(guideLocationKey, JSON.stringify({ id: "models" }))
  const view = render(<GuidePage />)
  expect(view.getByRole("main", { name: "Choose a model" })).toBeVisible()
  act(() => {
    localStorage.setItem(guideLocationKey, JSON.stringify({ id: "plugins" }))
    window.dispatchEvent(new StorageEvent("storage", { key: guideLocationKey }))
  })
  expect(view.getByRole("main", { name: "Plugins and extensions" })).toBeVisible()
})

test("home cards and the interface map open chapters and return to the guide home", () => {
  const view = render(<GuidePage />)
  fireEvent.click(view.getByRole("button", { name: "Open files" }))
  expect(view.getByRole("main", { name: "Work with project files" })).toBeTruthy()
  fireEvent.click(view.getByRole("button", { name: "Guide home" }))
  fireEvent.click(view.getByRole("button", { name: /^Choose a model / }))
  expect(view.getByRole("main", { name: "Choose a model" })).toBeTruthy()
  fireEvent.click(view.getByRole("button", { name: "Next Generate and edit images" }))
  expect(view.getByRole("main", { name: "Generate and edit images" })).toBeTruthy()
})

test("the bundled English guide starts at welcome and navigates to complete chapters", () => {
  const view = render(<GuidePage />)
  expect(view.getByRole("main", { name: "Welcome" }).textContent).toContain("independent desktop client")
  for (const chapter of [
    "Start here",
    "Find your way around",
    "Chat and review work",
    "Choose a model",
    "Work with project files",
    "Plugins and extensions",
    "Manage conversations",
    "Generate and edit images",
    "Use voice",
    "Use your computer",
    "Connect a phone",
    "Import existing work",
    "Cloud files",
    "Manage Vibémon",
    "Settings and shortcuts",
    "Troubleshooting"
  ]) {
    const button = view.getByRole("button", { name: chapter })
    fireEvent.click(button)
    expect(button).toHaveAttribute("aria-current", "page")
    expect(view.getByRole("main", { name: chapter }).textContent?.length).toBeGreaterThan(200)
    expect(view.queryByRole("main", { name: "Welcome" })).toBeNull()
  }
})

test.each(["Win32", "MacIntel"] as const)("%s uses the appropriate guide title bar", (platform) => {
  vi.spyOn(navigator, "platform", "get").mockReturnValue(platform)
  const view = render(<GuidePage />)
  const header = view.container.querySelector(".guide-window > div > [data-tauri-drag-region]")
  if (platform === "Win32") expect(header).toBeNull()
  else expect(header).toHaveTextContent("ALwith U Guide")
  expect(view.getByRole("navigation", { name: "Guide chapters" })).toBeVisible()
  expect(view.getByRole("main", { name: "Welcome" })).toBeVisible()
})

test("expanded home topics and historical cloud citations keep their intended destinations", () => {
  const view = render(<GuidePage />)
  for (const title of ["Generate and edit images", "Use voice", "Use your computer", "Troubleshooting"]) {
    fireEvent.click(view.getByRole("button", { name: new RegExp(`^${title} `) }))
    expect(view.getByRole("main", { name: title })).toBeVisible()
    fireEvent.click(view.getByRole("button", { name: "Guide home" }))
  }
  act(() => {
    localStorage.setItem(guideLocationKey, JSON.stringify({ id: "cloud-vibemon" }))
    window.dispatchEvent(new StorageEvent("storage", { key: guideLocationKey }))
  })
  expect(view.getByRole("main", { name: "Cloud files" })).toBeVisible()
})
