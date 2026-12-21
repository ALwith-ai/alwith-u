import { createReadStream } from "node:fs"
import { mkdtemp, open, rm, stat } from "node:fs/promises"
import { tmpdir } from "node:os"
import { isAbsolute, join } from "node:path"

import { expect } from "playwright/test"

import { tools } from "./definitions.mjs"
import { createObservations, verify } from "./observation.mjs"
import { MAX_TIMEOUT_MS } from "./script-runner.mjs"

/**
 * Runs in the page, on the editor a document is written in or a part of it. The document is its
 * blocks: each paragraph, heading, list item and table cell, whatever element the editor makes
 * it of. Text is looked for within one block, never across two.
 *
 * `blocks` answers the text of every block. `select` selects one occurrence of `find` and answers
 * where it is; `collapse` leaves only the place before or after it.
 */
function documentText(element, { mode, find, occurrence, collapse }) {
  const root =
    element.closest('[contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]') ??
    element.querySelector('[contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]')
  if (!root?.isContentEditable) throw Error("Nothing here can be edited; open the document for editing first")
  // A block is told by how the page lays it out, not by its tag: editors build paragraphs from
  // whatever elements they like. Text belongs to the nearest element around it that is not inline.
  const laidInline = new Map()
  const inline = (candidate) => {
    let known = laidInline.get(candidate)
    if (known === undefined) {
      const display = getComputedStyle(candidate).display
      known = display.startsWith("inline") || display === "contents" || display.startsWith("ruby")
      laidInline.set(candidate, known)
    }
    return known
  }
  const groups = new Map()
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    let block = node.parentElement
    if (!block?.isContentEditable) continue
    while (block !== root && inline(block)) block = block.parentElement
    const group = groups.get(block) ?? { block, nodes: [], text: "" }
    group.nodes.push({ node, start: group.text.length })
    group.text += node.data
    groups.set(block, group)
  }
  // Space between two blocks in the page's source is no block of its own.
  const blocks = [...groups.values()].filter((group) => group.text.replaceAll(/[\s​-‍⁠﻿]/g, "") !== "")
  if (mode === "blocks") return { texts: blocks.map((group) => group.text) }
  // Only the blocks inside the part that was named are looked in.
  const within = blocks.filter(({ block }) => element.contains(block) || block.contains(element))
  const matches = []
  for (const group of within)
    for (let at = group.text.indexOf(find); at !== -1; at = group.text.indexOf(find, at + find.length))
      matches.push({ ...group, at })
  if (mode === "count") return { count: matches.length }
  if (matches.length === 0) throw Error("The text is not in the document as written; read the document again")
  if (occurrence === undefined && matches.length > 1) {
    const around = matches
      .slice(0, 20)
      .map(({ text, at }, index) => `${index + 1}: …${text.slice(Math.max(0, at - 30), at + find.length + 30)}…`)
    throw Error(`The text occurs ${matches.length} times; pass occurrence, or all.\n${around.join("\n")}`)
  }
  const match = matches[(occurrence ?? 1) - 1]
  if (!match) throw Error(`The text occurs only ${matches.length} times`)
  const place = (offset, end) => {
    // The end of a selection belongs to the node it ends in, its start to the node it starts in.
    const holder = match.nodes.findLast((entry) => (end ? entry.start < offset : entry.start <= offset))
    return [holder.node, offset - holder.start]
  }
  const range = document.createRange()
  range.setStart(...place(match.at, false))
  range.setEnd(...place(match.at + find.length, true))
  match.block.scrollIntoView({ block: "nearest" })
  root.focus({ preventScroll: true })
  const selection = document.getSelection()
  selection.removeAllRanges()
  selection.addRange(range)
  if (selection.toString() !== find) throw Error("The text could not be selected")
  // Text within one run of the same formatting is replaced in place and keeps that formatting.
  const oneRun = range.startContainer === range.endContainer
  if (collapse === "start") selection.collapseToStart()
  if (collapse === "end") selection.collapseToEnd()
  return {
    index: blocks.findIndex(({ block }) => block === match.block),
    block: match.text,
    start: match.at,
    end: match.at + find.length,
    oneRun,
    cell: match.block.closest("td, th, [role=cell], [role=gridcell]") !== null
  }
}

/** The text of a document's blocks as a person reads it: without the characters of no width editors keep. */
const shownBlocks = (texts) => texts.map((text) => text.replaceAll(/[​-‍⁠﻿]/g, ""))

/** What a tab is told when it shows a document the browser displays itself, whose text is not in any page. */
const DOCUMENT_NOTE =
  "This tab shows a PDF, displayed by the browser itself: its text is not in the page. Save it with browser_download, without a selector, and read the saved file."
const showsDocument = (page) => page.evaluate(() => document.contentType === "application/pdf")

/** How long one expression may run in a page. */
const EVALUATION_LIMIT_MS = 30000
const EXPIRED = Symbol("expired")

export function createBrowserTools(call, attach, { nativeDownloads = false, nativeDialogs = false, runScript } = {}) {
  const connections = new Map()
  let disposed = false
  async function pageFor(target) {
    if (disposed) throw Error("Browser tools are closed")
    if (!attach) throw Error("Playwright connection is unavailable")
    if (!connections.has(target)) {
      const promise = attach(target)
        .then(async (browser) => {
          if (disposed) {
            await browser.close()
            throw Error("Browser tools are closed")
          }
          const pages = browser.contexts().flatMap((context) => context.pages())
          if (pages.length !== 1) {
            await browser.close()
            throw Error("Expected exactly one authorized guest")
          }
          const page = pages[0]
          page.setDefaultTimeout(10000)
          page.setDefaultNavigationTimeout(20000)
          const messages = []
          const interaction = {
            dialog: null,
            nextDialog: 0,
            operation: null,
            listeners: new Set()
          }
          page.on("dialog", (dialog) => {
            interaction.dialog = { dialog, id: ++interaction.nextDialog }
            for (const notify of interaction.listeners) notify()
          })
          const frames = new Map()
          let nextFrame = 0
          const frameIds = new WeakMap()
          const listFrames = () => {
            frames.clear()
            return page.frames().map((current) => {
              const id = (value) => {
                if (!frameIds.has(value)) frameIds.set(value, `frame-${++nextFrame}`)
                return frameIds.get(value)
              }
              const key = id(current)
              frames.set(key, current)
              return {
                id: key,
                url: current.url(),
                name: current.name(),
                parent: current.parentFrame() ? id(current.parentFrame()) : null
              }
            })
          }
          const record = (value) => {
            messages.push(value)
            if (messages.length > 100) messages.shift()
          }
          page.on("console", (message) =>
            record({
              type: message.type(),
              text: message.text().slice(0, 4000)
            })
          )
          page.on("pageerror", (error) =>
            record({
              type: "pageerror",
              text: error.message.slice(0, 4000),
              stack: error.stack?.slice(0, 12000)
            })
          )
          page.on("requestfailed", (request) =>
            record({
              type: "requestfailed",
              url: request.url(),
              error: request.failure()?.errorText
            })
          )
          page.on("response", (response) => {
            if (response.status() >= 400)
              record({
                type: "http",
                url: response.url(),
                status: response.status()
              })
          })
          browser.on("disconnected", () => {
            if (connections.get(target) === promise) connections.delete(target)
          })
          // The page the tab is on its way to, from the request for it until it arrives or fails.
          const arrival = { request: null }
          page.on("request", (request) => {
            if (request.isNavigationRequest() && request.frame() === page.mainFrame()) arrival.request = request
          })
          page.on("requestfailed", (request) => {
            if (arrival.request === request) arrival.request = null
          })
          page.on("framenavigated", (frame) => {
            if (frame === page.mainFrame()) arrival.request = null
          })
          return {
            browser,
            page,
            messages,
            frames,
            listFrames,
            interaction,
            arrival,
            observations: createObservations(page)
          }
        })
        .catch((error) => {
          connections.delete(target)
          throw error
        })
      connections.set(target, promise)
    }
    return connections.get(target)
  }
  const pendingDialog = (interaction) => {
    const { dialog, id } = interaction.dialog
    return {
      id,
      type: dialog.type(),
      message: dialog.message(),
      defaultValue: dialog.defaultValue()
    }
  }
  async function waitForInteraction(state, operation) {
    let notify
    const interrupted = new Promise((resolve) => {
      notify = () =>
        resolve({
          ok: false,
          pending: true,
          dialog: pendingDialog(state.interaction),
          url: state.page.url()
        })
    })
    state.interaction.listeners.add(notify)
    try {
      if (state.interaction.dialog) notify()
      return await Promise.race([operation, interrupted])
    } finally {
      state.interaction.listeners.delete(notify)
    }
  }
  async function perform(state, action) {
    if (state.interaction.operation)
      throw Error("A page action is still pending; inspect and handle its dialog before continuing")
    const operation = Promise.resolve().then(action)
    state.interaction.operation = operation
    const clear = () => {
      if (state.interaction.operation === operation) state.interaction.operation = null
    }
    operation.then(clear, clear)
    return waitForInteraction(state, operation)
  }
  const run = async (name, args = {}) => {
    if (disposed) throw Error("Browser tools are closed")
    if (name === "browser_open") {
      const url = new URL(args.url)
      if (!["http:", "https:"].includes(url.protocol)) throw Error("Preview requires HTTP(S)")
      const opened = await call({ method: "open", params: { url: url.href } })
      // Without a Playwright connection there is nothing to observe the page with, nor to wait on.
      if (!attach) return opened
      // The tab exists before its document does: answer once it can be read, as browser_navigate does,
      // or the first observation finds the page still arriving.
      const state = await pageFor(opened.target)
      const arrived = (current) => ["http:", "https:", "chrome-error:"].includes(current.protocol)
      const outcome = await waitForInteraction(
        state,
        state.page.waitForURL(arrived, { waitUntil: "domcontentloaded" }).then(
          () => ({}),
          (cause) => ({ cause })
        )
      )
      // A page that asks something while it loads is open and waiting for browser_dialog.
      if (outcome.pending) return { ...opened, pending: true, dialog: outcome.dialog }
      if (outcome.cause)
        throw Error(`Tab ${opened.target} is open but its page did not load; inspect or close it`, {
          cause: outcome.cause
        })
      if (state.page.url().startsWith("chrome-error:"))
        throw Error(`Tab ${opened.target} is open but ${url.href} could not be reached; inspect or close it`)
      return opened
    }
    if (name === "browser_list") return call({ method: "list" })
    if (!tools.some((tool) => tool.name === name)) throw Error("Unknown browser tool")
    if (typeof args.target !== "string" || !args.target) throw Error("An explicit guest target is required")
    const target = args.target
    if (name === "browser_release") {
      const pending = connections.get(target)
      if (pending) {
        const { browser } = await pending
        await browser.close()
        connections.delete(target)
      }
      return call({ target, method: "release" })
    }
    if (name === "browser_run") {
      if (!runScript) throw Error("Scripts cannot run in this browser")
      if ((args.script === undefined) === (args.code === undefined)) throw Error("Give either script or code")
      if (args.script !== undefined && (typeof args.script !== "string" || !isAbsolute(args.script)))
        throw Error("script must be an absolute path")
      if (args.code !== undefined && (typeof args.code !== "string" || !args.code.trim()))
        throw Error("code must not be empty")
      if (
        args.timeoutMs !== undefined &&
        (!Number.isInteger(args.timeoutMs) || args.timeoutMs < 1000 || args.timeoutMs > MAX_TIMEOUT_MS)
      )
        throw Error("Invalid script timeout")
      // One client drives a tab at a time: the script takes over from this process and hands back when it ends.
      const pending = connections.get(target)
      if (pending) {
        connections.delete(target)
        await (await pending).browser.close()
      }
      return runScript(target, args)
    }
    if (name === "browser_focus" || name === "browser_close")
      return call({
        target,
        method: name === "browser_focus" ? "focus" : "close"
      })
    if (name === "browser_navigate") {
      const url = new URL(args.url)
      if (!["http:", "https:"].includes(url.protocol)) throw Error("Navigation requires HTTP(S)")
    }
    const definition = tools.find((entry) => entry.name === name)
    // Without a locator these act on the page itself; a download is then of the document the tab shows.
    const optionalLocator = ["browser_read_page", "browser_snapshot", "browser_screenshot", "browser_download"]
    if (
      definition.inputSchema.properties.selector &&
      !optionalLocator.includes(name) &&
      !(name === "browser_verify" && args.condition === "url") &&
      args.selector === undefined &&
      args.ref === undefined
    )
      throw Error("A locator or snapshot reference is required")
    if (
      args.ref !== undefined &&
      (typeof args.ref !== "string" || !args.ref || typeof args.snapshotId !== "string" || !args.snapshotId)
    )
      throw Error("A ref requires its snapshotId")
    if (args.snapshotId !== undefined && args.ref === undefined) throw Error("snapshotId requires a ref")
    if (args.ref !== undefined && (args.selector !== undefined || args.frame !== undefined))
      throw Error("Use a ref or a selector/frame, not both")
    if (name === "browser_snapshot") {
      if (args.depth !== undefined && (!Number.isInteger(args.depth) || args.depth < 1 || args.depth > 50))
        throw Error("Invalid snapshot depth")
      if (
        args.maxChars !== undefined &&
        (!Number.isInteger(args.maxChars) || args.maxChars < 500 || args.maxChars > 32000)
      )
        throw Error("Invalid snapshot size")
    }
    if (name === "browser_verify") {
      if (!["visible", "hidden", "text", "contains_text", "value", "checked", "count", "url"].includes(args.condition))
        throw Error("Invalid verification condition")
      if (["text", "contains_text", "value", "url"].includes(args.condition) && typeof args.expected !== "string")
        throw Error("Expected a string")
      if (args.condition === "checked" && typeof args.expected !== "boolean") throw Error("Expected a boolean")
      if (args.condition === "count" && (!Number.isSafeInteger(args.expected) || args.expected < 0))
        throw Error("Expected a nonnegative count")
      if (
        args.timeoutMs !== undefined &&
        (!Number.isInteger(args.timeoutMs) || args.timeoutMs < 1 || args.timeoutMs > 20000)
      )
        throw Error("Invalid verification timeout")
    }
    if (name === "browser_visual") {
      if (
        typeof args.imageId !== "string" ||
        !["click", "double_click", "hover", "scroll", "drag", "press", "type"].includes(args.action)
      )
        throw Error("Invalid visual action")
      if (args.action === "type" && typeof args.text !== "string") throw Error("Visual input requires text")
      if (args.action === "press" && (typeof args.key !== "string" || !args.key)) throw Error("Visual key is required")
      if (
        args.action === "scroll" &&
        (!Number.isFinite(args.deltaY) || (args.deltaX !== undefined && !Number.isFinite(args.deltaX)))
      )
        throw Error("Invalid scroll distance")
    }
    if (name === "browser_download" && (typeof args.path !== "string" || !isAbsolute(args.path)))
      throw Error("An absolute download path is required")
    if (name === "browser_type" && typeof args.text !== "string") throw Error("Text must be a string")
    if (name === "browser_type" && args.mode !== undefined && !["fill", "keyboard"].includes(args.mode))
      throw Error("Invalid text input mode")
    if (name === "browser_edit_text" || name === "browser_select_text") {
      if (typeof args.find !== "string" || !args.find || args.find.includes("\n"))
        throw Error("find must be text within one paragraph")
      if (name === "browser_edit_text" && typeof args.replace !== "string") throw Error("replace must be text")
      if (args.occurrence !== undefined && (!Number.isSafeInteger(args.occurrence) || args.occurrence < 1))
        throw Error("Invalid occurrence")
      if (args.all !== undefined && typeof args.all !== "boolean") throw Error("all must be a boolean")
      if (args.all && args.occurrence !== undefined) throw Error("Pass occurrence or all, not both")
    }
    if (name === "browser_evaluate" && (typeof args.expression !== "string" || !args.expression.trim()))
      throw Error("An expression is required")
    if (
      name === "browser_wait" &&
      args.state !== undefined &&
      !["visible", "hidden", "attached", "detached"].includes(args.state)
    )
      throw Error("Invalid wait state")
    if (args.frame !== undefined && (typeof args.frame !== "string" || !args.frame)) throw Error("Invalid frame id")
    if (args.selector !== undefined && (typeof args.selector !== "string" || !args.selector))
      throw Error("Invalid locator")
    if (["browser_read_page", "browser_read_elements"].includes(name)) {
      if (args.offset !== undefined && (!Number.isSafeInteger(args.offset) || args.offset < 0))
        throw Error("Invalid read offset")
      const maximum = name === "browser_read_page" ? 32000 : 100
      if (args.limit !== undefined && (!Number.isInteger(args.limit) || args.limit < 1 || args.limit > maximum))
        throw Error("Invalid read limit")
    }
    if (name === "browser_check" && typeof args.checked !== "boolean") throw Error("checked must be a boolean")
    if (name === "browser_drag" && (typeof args.destination !== "string" || !args.destination))
      throw Error("A destination locator is required")
    if (name === "browser_scroll" && (!Number.isFinite(args.y) || (args.x !== undefined && !Number.isFinite(args.x))))
      throw Error("Scroll distances must be finite numbers")
    if (name === "browser_upload") {
      if (
        !Array.isArray(args.paths) ||
        args.paths.length > 100 ||
        args.paths.some((path) => typeof path !== "string" || !isAbsolute(path))
      )
        throw Error("File paths must be an array of absolute paths")
      for (const path of args.paths) if (!(await stat(path)).isFile()) throw Error(`Not a file: ${path}`)
    }
    const state = await pageFor(target)
    const { page, messages, frames, listFrames, interaction, observations } = state
    if (name === "browser_dialog") {
      if (
        !Number.isInteger(args.id) ||
        typeof args.accept !== "boolean" ||
        (args.promptText !== undefined && typeof args.promptText !== "string")
      )
        throw Error("Invalid dialog response")
      if (!interaction.dialog || interaction.dialog.id !== args.id)
        throw Error("Dialog is no longer current; inspect the page again")
      const { dialog } = interaction.dialog
      const operation = interaction.operation
      interaction.dialog = null
      try {
        // Where the application shows a page's dialogs itself, it is the one that can answer them:
        // the protocol's own answer fails whenever it arrives before the browser has handed the
        // dialog over, which for the second of two dialogs in a row is more often than not.
        if (nativeDialogs)
          await call({
            target,
            method: "dialog",
            params: { accept: args.accept, ...(args.promptText !== undefined && { promptText: args.promptText }) }
          })
        else if (args.accept) await dialog.accept(args.promptText)
        else await dialog.dismiss()
      } catch (error) {
        throw Error(`Dialog response failed; inspect the page before retrying: ${error}`, { cause: error })
      }
      const stays = dialog.type() === "beforeunload" && !args.accept
      return waitForInteraction(
        state,
        (operation ?? Promise.resolve({ ok: true, url: page.url() })).catch((error) => {
          // Staying on a page that asks before it is left is the answer that was given, not a navigation that failed.
          if (!stays || !String(error).includes("ERR_ABORTED")) throw error
          return {
            ok: true,
            url: page.url(),
            outcome: "stayed on the page; the navigation was cancelled by this answer"
          }
        })
      )
    }
    if (interaction.dialog)
      return {
        ok: false,
        pending: true,
        dialog: pendingDialog(interaction),
        url: page.url()
      }
    listFrames()
    const scope = args.frame === undefined ? page.mainFrame() : frames.get(args.frame)
    if (!scope) throw Error("Frame is detached or unknown; read the page again")
    const locate = (currentScope = scope, input = args) => observations.locate(currentScope, input)
    if (interaction.operation) throw Error("A page action is pending; finish its dialog or wait before continuing")
    if (args.ref && !(name === "browser_verify" && args.condition === "hidden"))
      await observations.validate(scope, args)
    if (name === "browser_snapshot") {
      const snapshot = await observations.snapshot(scope, args, listFrames)
      // Only a page with nothing in it is asked what it is.
      return snapshot.text === "" && (await showsDocument(page))
        ? { ...snapshot, instruction: DOCUMENT_NOTE }
        : snapshot
    }
    if (name === "browser_resolve")
      return {
        locator: (await locate().normalize()).toString(),
        url: page.url()
      }
    if (name === "browser_screenshot") return observations.screenshot(scope, args, locate)
    if (name === "browser_visual") return perform(state, () => observations.visual(args))
    if (name === "browser_verify")
      return perform(state, () => verify(page, args.condition === "url" ? null : locate(), args))
    if (name === "browser_download")
      return perform(state, async () => {
        // Reserve the destination before clicking: a local conflict must never trigger a second download.
        const destination = await open(args.path, "wx")
        let saved = false
        try {
          if (nativeDownloads) {
            const read = async () => (await call({ target: args.target, method: "downloads" })).downloads
            const before = new Set((await read()).map((item) => item.id))
            // A document the browser would show rather than save (a PDF, an image) is no download when its
            // link is followed: the link opens it in a tab and nothing is saved. The browser is asked for
            // the address itself, as "Save link as" does, with the page's own cookies. The same holds for
            // the document a tab already shows, named by leaving the locator out.
            const located = args.selector !== undefined || args.ref !== undefined
            const address = located
              ? await locate().evaluate((element) =>
                  element instanceof HTMLAnchorElement && /^https?:/.test(element.href) ? element.href : null
                )
              : page.url()
            if (address) await call({ target: args.target, method: "download", params: { url: address } })
            else if (located) await locate().click()
            else throw Error("This tab shows nothing that can be saved; name the control that starts the download")
            let completed
            await expect
              .poll(
                async () => {
                  if (disposed) throw Error("Browser tools are closed")
                  const downloads = (await read()).filter((item) => !before.has(item.id))
                  if (downloads.length > 1)
                    throw Error("Multiple downloads started; inspect downloads before continuing")
                  completed = downloads[0]
                  if (completed && ["failed", "canceled"].includes(completed.state))
                    throw Error(`Download ${completed.state}; the action was not repeated`)
                  return completed?.state
                },
                { timeout: 20000, intervals: [50, 100, 250] }
              )
              .toBe("finished")
            await destination.writeFile(createReadStream(completed.path))
            saved = true
            return {
              ok: true,
              path: args.path,
              sourcePath: completed.path,
              bytes: (await stat(args.path)).size
            }
          }
          if (args.selector === undefined && args.ref === undefined)
            throw Error("Name the control that starts the download")
          const [download] = await Promise.all([page.waitForEvent("download", { timeout: 20000 }), locate().click()])
          const directory = await mkdtemp(join(tmpdir(), "alwith-download-"))
          try {
            const temporary = join(directory, "download")
            await download.saveAs(temporary)
            await destination.writeFile(createReadStream(temporary))
            saved = true
            return {
              ok: true,
              path: args.path,
              suggestedFilename: download.suggestedFilename(),
              bytes: (await stat(args.path)).size
            }
          } finally {
            await rm(directory, { recursive: true, force: true })
          }
        } finally {
          await destination.close()
          if (!saved) await rm(args.path, { force: true })
        }
      })
    if (name === "browser_inspect")
      return locate().evaluate((element) => {
        const rect = element.getBoundingClientRect()
        const style = getComputedStyle(element)
        return {
          html: element.outerHTML.slice(0, 8000),
          box: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
          styles: Object.fromEntries(
            [
              "display",
              "position",
              "width",
              "height",
              "overflow",
              "color",
              "background-color",
              "font-size",
              "margin",
              "padding"
            ].map((key) => [key, style.getPropertyValue(key)])
          ),
          stylesheets: [...document.styleSheets].map((sheet) => sheet.href).filter(Boolean)
        }
      })
    if (name === "browser_evaluate")
      return perform(state, async () => {
        // An expression that never finishes would hold the tab for good: nothing else may act on a
        // target while a call is out. It is given a time, then stopped.
        const evaluation = scope.evaluate(args.expression)
        let timer
        const expired = new Promise((resolve) => {
          timer = setTimeout(() => resolve(EXPIRED), EVALUATION_LIMIT_MS)
        })
        try {
          const result = await Promise.race([evaluation, expired])
          if (result !== EXPIRED) return { result }
        } finally {
          clearTimeout(timer)
        }
        // What is still running is stopped; a promise nobody settles has nothing left to stop.
        evaluation.catch(() => {})
        await call({ target, method: "Runtime.terminateExecution", params: {} })
        throw Object.assign(
          Error(
            `The expression did not finish in ${EVALUATION_LIMIT_MS / 1000} seconds and was stopped; what it did before that stays done, so read the page before going on`
          ),
          { name: "TimeoutError" }
        )
      })
    if (name === "browser_wait")
      return perform(state, async () => {
        await locate().waitFor({ state: args.state ?? "visible" })
        return { ok: true, url: page.url() }
      })
    if (name === "browser_read_page") {
      const root = args.ref ? locate() : scope.locator(args.selector ?? "body")
      const offset = args.offset ?? 0
      const limit = args.limit ?? 16000
      const text = await root.innerText()
      const snapshot = await observations.snapshot(scope, { maxChars: 32000 }, listFrames, root)
      const accessibility = snapshot.text
      return {
        url: page.url(),
        title: await page.title(),
        fileInputs: await scope.locator('input[type="file"]').evaluateAll((inputs) =>
          inputs.map((input) => ({
            id: input.id,
            name: input.name,
            accept: input.accept,
            multiple: input.multiple
          }))
        ),
        frames: snapshot.frames,
        frameUrl: scope.url(),
        accessibility: accessibility.slice(0, 32000),
        accessibilityTruncated: snapshot.truncated,
        snapshotId: snapshot.snapshotId,
        ...(text.trim() === "" && (await showsDocument(page)) && { note: DOCUMENT_NOTE }),
        text: text.slice(offset, offset + limit),
        totalLength: text.length,
        nextOffset: offset + limit < text.length ? offset + limit : null
      }
    }
    if (name === "browser_read_elements")
      return locate().evaluateAll(
        (elements, { offset, limit }) => ({
          total: elements.length,
          nextOffset: offset + limit < elements.length ? offset + limit : null,
          elements: elements.slice(offset, offset + limit).map((element, index) => ({
            index: offset + index,
            tag: element.tagName.toLowerCase(),
            role: element.getAttribute("role"),
            name: element.getAttribute("aria-label"),
            text: (element.innerText ?? element.textContent ?? "").slice(0, 4000),
            value: element.type === "password" ? undefined : element.value,
            checked: element.checked ?? element.getAttribute("aria-checked"),
            disabled: element.matches(":disabled") || element.getAttribute("aria-disabled") === "true",
            href: element.getAttribute("href"),
            type: element.getAttribute("type"),
            files: element.files
              ? [...element.files].map((file) => ({
                  name: file.name,
                  size: file.size,
                  type: file.type
                }))
              : undefined
          }))
        }),
        { offset: args.offset ?? 0, limit: args.limit ?? 50 }
      )
    if (name === "browser_diagnostics") return { url: page.url(), messages: [...messages] }
    if (name === "browser_cdp") {
      if (
        typeof args.method !== "string" ||
        (args.params !== undefined && (!args.params || typeof args.params !== "object" || Array.isArray(args.params)))
      )
        throw Error("Invalid CDP command")
      // Use the existing scoped native route; no additional debugger attachment.
      return call({ target, method: args.method, params: args.params ?? {} })
    }
    return perform(state, async () => {
      // A navigation that has not arrived holds every later command to the page until it does. One
      // that runs out of time is stopped, so the tab stays usable on the document it had.
      const arrive = async (navigation) => {
        try {
          await navigation
        } catch (cause) {
          if (cause.name !== "TimeoutError") throw cause
          const asked = await askedToSignIn(target, cause)
          if (asked) throw asked
          // Stopped here and said here: the call is not reported a second time as held.
          state.arrival.request = null
          await call({ target, method: "Page.stopLoading", params: {} })
          throw Error(
            `The page did not arrive in time and the navigation was stopped; the tab still shows ${page.url()}`,
            {
              cause
            }
          )
        }
      }
      if (name === "browser_navigate") await arrive(page.goto(args.url, { waitUntil: "domcontentloaded" }))
      else if (name === "browser_reload") await arrive(page.reload({ waitUntil: "domcontentloaded" }))
      else if (name === "browser_back") await arrive(page.goBack({ waitUntil: "commit" }))
      else if (name === "browser_forward") await arrive(page.goForward({ waitUntil: "commit" }))
      else {
        const locator = locate()
        if (name === "browser_click") await locator.click()
        else if (name === "browser_hover") await locator.hover()
        else if (name === "browser_double_click") await locator.dblclick()
        else if (name === "browser_check") await locator.setChecked(args.checked)
        else if (name === "browser_drag") {
          const destination = scope.locator(args.destination)
          // Settle destination scrolling before pressing the source; scrolling mid-drag can cancel native dragstart.
          await destination.scrollIntoViewIfNeeded()
          await locator.dragTo(destination, { steps: 8 })
        } else if (name === "browser_upload") {
          if (await locator.evaluate((element) => element instanceof HTMLInputElement && element.type === "file"))
            await locator.setInputFiles(args.paths)
          else {
            // Not a file input: the control a website opens its file chooser with. The input behind it
            // is often made on the spot and never put in the page, so there is nothing else to name.
            // The chooser is answered here; the system's own dialog is not shown.
            const chooser = page.waitForEvent("filechooser", { timeout: 5000 }).catch((cause) => {
              throw Error(
                "The control was pressed and opened no file chooser; whatever pressing it did stays done. Name a file input, or the control that opens the chooser",
                { cause }
              )
            })
            const [opened] = await Promise.all([chooser, locator.click()])
            await opened.setFiles(args.paths)
          }
        } else if (name === "browser_scroll")
          return locator.evaluate(
            (element, { x, y }) => {
              const scroller =
                element === document.body || element === document.documentElement ? document.scrollingElement : element
              if (!scroller) throw Error("Document has no scrolling element")
              scroller.scrollBy({ left: x, top: y, behavior: "instant" })
              return {
                ok: true,
                x: scroller.scrollLeft,
                y: scroller.scrollTop,
                width: scroller.scrollWidth,
                height: scroller.scrollHeight,
                viewportHeight: scroller.clientHeight
              }
            },
            { x: args.x ?? 0, y: args.y }
          )
        else if (name === "browser_select_text") {
          const selected = await locator.evaluate(documentText, {
            mode: "select",
            find: args.find,
            occurrence: args.occurrence
          })
          return { ok: true, url: page.url(), selected: args.find, in: shownBlocks([selected.block])[0].slice(0, 2000) }
        } else if (name === "browser_edit_text") {
          await locator.scrollIntoViewIfNeeded()
          const read = async () => shownBlocks((await locator.evaluate(documentText, { mode: "blocks" })).texts)
          const before = await read()
          // Every occurrence is changed from the last to the first, so the ones not yet changed stay where they were.
          const places = args.all
            ? Array.from(
                { length: (await locator.evaluate(documentText, { mode: "count", find: args.find })).count },
                (_, index) => index + 1
              ).toReversed()
            : [args.occurrence]
          if (places.length === 0) throw Error("The text is not in the document as written; read the document again")
          const type = async (text) => {
            for (const [index, line] of text.split("\n").entries()) {
              if (index > 0) await page.keyboard.press("Enter")
              if (line) await page.keyboard.insertText(line)
            }
          }
          const expected = [...before]
          for (const occurrence of places) {
            // What stays is not typed again: text added after or before what is there goes beside it.
            const grows = args.replace !== args.find && args.replace.startsWith(args.find)
            const leads = !grows && args.replace !== args.find && args.replace.endsWith(args.find)
            const selected = await locator.evaluate(documentText, {
              mode: "select",
              find: args.find,
              occurrence,
              collapse: grows ? "end" : leads ? "start" : undefined
            })
            // The editor learns of the selection from the document, a moment after it changes.
            await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => resolve())))
            const text = shownBlocks([selected.block])[0]
            const whole = args.replace === "" && text.trim() === args.find.trim()
            if (grows) await type(args.replace.slice(args.find.length))
            else if (leads) await type(args.replace.slice(0, -args.find.length))
            else {
              // Across formatting, the editor removes the text itself before anything is typed: a browser
              // left to join the pieces turns the spaces beside them into spaces that do not break.
              if (!selected.oneRun || !args.replace) await page.keyboard.press("Backspace")
              // A paragraph with nothing left in it goes too; a table keeps its cells.
              if (whole && !selected.cell) await page.keyboard.press("Backspace")
              await type(args.replace)
            }
            const changed = (text.slice(0, selected.start) + args.replace + text.slice(selected.end)).split("\n")
            expected.splice(selected.index, 1, ...(whole && !selected.cell ? [] : changed))
          }
          const after = await read()
          // Only what differs is answered: the blocks from the first to the last that changed.
          let first = 0
          while (first < before.length && first < after.length && before[first] === after[first]) first++
          let last = 0
          while (
            last < before.length - first &&
            last < after.length - first &&
            before[before.length - 1 - last] === after[after.length - 1 - last]
          )
            last++
          const same = after.length === expected.length && after.every((text, index) => text === expected[index])
          return {
            ok: same,
            url: page.url(),
            changed: places.length,
            before: before
              .slice(first, before.length - last)
              .join("\n")
              .slice(0, 4000),
            after: after
              .slice(first, after.length - last)
              .join("\n")
              .slice(0, 4000),
            undo: "ControlOrMeta+Z in the editor takes the change back",
            ...(same
              ? {}
              : { note: "The document is not what this change alone would make it; read it again before going on." })
          }
        } else if (name === "browser_type") {
          if (args.mode === "keyboard") {
            await locator.click()
            const editableFocus = await locator.evaluate((element) => {
              const focused = element.ownerDocument.activeElement
              return (
                focused &&
                element.contains(focused) &&
                (focused.isContentEditable ||
                  focused.matches("textarea:not([readonly]):not(:disabled), input:not([readonly]):not(:disabled)"))
              )
            })
            if (!editableFocus) throw Error("Editor did not receive editable focus; inspect the page before typing")
            await page.keyboard.press(args.replace ? "ControlOrMeta+A" : "ControlOrMeta+End")
            await page.keyboard.insertText(args.text)
            return {
              ok: true,
              url: page.url(),
              outcome: "action-dispatched",
              verificationRequired: true
            }
          }
          await locator.click()
          if (args.replace) await locator.fill(args.text)
          else {
            await locator.focus()
            await locator.press("ControlOrMeta+End")
            await locator.pressSequentially(args.text)
          }
          const observed = await locator.evaluate((element) => ({
            value: "value" in element ? element.value : element.innerText,
            sensitive: element.type === "password"
          }))
          const matchesRequestedText = args.replace
            ? observed.value.replaceAll("\r\n", "\n") === args.text.replaceAll("\r\n", "\n")
            : undefined
          return {
            ok: matchesRequestedText !== false,
            url: page.url(),
            matchesRequestedText,
            value: observed.sensitive ? undefined : observed.value
          }
        } else if (name === "browser_press") await locator.press(args.key)
        else if (name === "browser_select") await locator.selectOption(args.value)
      }
      return {
        ok: true,
        url: page.url(),
        outcome: "action-dispatched",
        verificationRequired: true
      }
    })
  }
  const busy = new Map()
  const stopping = new Set()
  const guarded = async (name, args = {}) => {
    const target = args.target
    if (target && (busy.has(target) || stopping.has(target)))
      throw Error("Target is busy; await its current tool call before continuing")
    const operation = Promise.resolve().then(() => run(name, args))
    if (target) busy.set(target, operation)
    try {
      return await operation
    } catch (error) {
      throw (await inDetachedFrame(target, args, error)) ?? (await heldByArrival(target, error)) ?? error
    } finally {
      if (target) busy.delete(target)
    }
  }
  /**
   * A frame taken out of its page a moment before a call named it is still listed when the call
   * starts, and the call then fails with whatever the browser says of a frame that is gone ("Target
   * page, context or browser has been closed"). It is said plainly instead.
   */
  async function inDetachedFrame(target, args, error) {
    if (args.frame === undefined) return undefined
    const state = await connections.get(target)?.catch(() => null)
    if (!state?.frames.get(args.frame)?.isDetached()) return undefined
    return Error("Frame was detached; read the page again", { cause: error })
  }
  /**
   * A page the tab is still on its way to holds every command to the document it shows: a link was
   * followed, the page behind it never answers, and each call after that runs out of time. The
   * navigation is stopped, and the call that ran out says why.
   */
  async function heldByArrival(target, error) {
    if (error?.name !== "TimeoutError") return undefined
    const state = await connections.get(target)?.catch(() => null)
    const waiting = state?.arrival.request
    if (!waiting) return undefined
    const asked = await askedToSignIn(target, error)
    if (asked) return asked
    state.arrival.request = null
    await call({ target, method: "Page.stopLoading", params: {} })
    return Error(
      `The tab was on its way to ${waiting.url()}, which has not arrived, and that held this call. The navigation was stopped and the tab still shows ${state.page.url()}. What the call did before running out of time may have happened: read the page before going on`,
      { cause: error }
    )
  }
  /**
   * A website that asks the browser for a user name and password holds its page until it is
   * answered, and the application asks the reader in the tab. That is not a page that does not
   * answer: the navigation is left as it is, for the reader, and the call says what it waits for.
   */
  async function askedToSignIn(target, cause) {
    if (!nativeDialogs) return undefined
    const { auth } = await call({ target, method: "status" })
    if (!auth) return undefined
    return Error(
      `The website asks the browser for a user name and password (${auth.host}), and the tab is asking the reader for them. A conversation cannot answer that: ask the reader to sign in there, then go on. The page stays as it is until they do`,
      { cause }
    )
  }
  // Disconnect only active operations. Idle transport and page state survive handoff.
  guarded.release = async (target) => {
    stopping.add(target)
    try {
      const pending = connections.get(target)
      const state = pending ? await pending.catch(() => null) : null
      const operation = busy.get(target)
      const interaction = state?.interaction.operation
      if (state && (operation || interaction || state.interaction.dialog)) {
        await state.browser.close()
        connections.delete(target)
      }
      await Promise.allSettled([operation, interaction])
      state?.observations.invalidate()
      if (state) state.messages.length = 0
      return { disconnected: !!state && !connections.has(target) }
    } finally {
      stopping.delete(target)
    }
  }
  guarded.close = async () => {
    disposed = true
    await Promise.allSettled([...connections.values()].map(async (pending) => (await pending).browser.close()))
    connections.clear()
  }
  return guarded
}
