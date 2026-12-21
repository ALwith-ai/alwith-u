# ALwith U

- Rust dependency requirements use the compatibility line only: `0.minor` for
  `0.x` packages (for example `0.1`), and `major` for `1.x` or newer packages
  (for example `1`). Do not pin a patch version or add explicit `^` or `=` operators.

Always answer the user in Chinese.

## Product

- Independent desktop client for the Codex CLI. Codex owns every conversation
  (`~/.codex`); the app persists preferences and its own ALwith login credentials. Never add a second conversation store.
- File tree, editing and preview use the shared `@alwith/module-*` packages in a right-side workspace.
- Computer use integrates a shared host module and Cua Driver through application-wide
  tools. Codex retains reasoning and conversation ownership. The application grant applies to all sessions and forks; disabling it must revoke
  every native connection.
- Production uses CEF for the main UI, embedded live browser, floating windows and pets on macOS ARM64 and Windows x64. Development builds include both backends and expose an optional restart-to-switch setting. Non-development builds hide and reject backend switching. Wry has no embedded-browser capability. Atlas gestures are deferred. Never substitute screenshots for live browser composition.
- Cloud tasks remain out of scope.
  Git stays at diff review; no commit, PR or worktree features.
- Skills and plugins come from Codex's own catalogs through the adapter's `_codex/skills_*`,
  `_codex/plugin_*` and `_codex/marketplace_*` methods (`src/features/plugins`); the UI is
  Desktop's extensions page reduced. Model providers (DeepSeek, OpenRouter, Qwen, xAI;
  `src/lib/providers.ts`) are per-session gateways in the adapter's catalog mode: their
  models sit in every chat's model picker under their own group and only a chat that
  selects one runs on it. Providers speak the Responses API, or Anthropic Messages, which the adapter translates for Codex. Anthropic runs on an API key or on the application's own Claude subscription sign-in; the adapter keeps and renews that login, and another application's Claude login is never read. Never write `~/.codex/config.toml`; a global provider switch is
  out of the question.
- Open source under Apache-2.0. Not affiliated with OpenAI: no OpenAI or Codex
  branding that implies endorsement.
- ALwith Desktop is a sibling repo, not a parent. Do not copy its modules to maintain
  a second implementation; extract shared pieces into packages both apps consume.
  The Codex chat look under `src/features/chat/codex/` is the one deliberate import.

## Runtime interface compatibility

- Shared application features must use the same public host interfaces on Wry and CEF. Keep method names, argument and result types, coordinate units, errors, and event lifecycle semantics consistent; matching signatures alone is insufficient.
- Resolve backend differences in the Tauri runtime or shared native adapter. Do not add CEF-specific coordinate corrections, timing delays, or duplicated pet, lounge, and floating-window logic to application components.
- Preserve the distinction between desktop positions and window-relative offsets, and between logical points and physical pixels. Window restoration must preserve geometry across displays with different scale factors.
- Expose genuinely additional browser capabilities through explicit capability interfaces. An unsupported capability must report that fact; never silently substitute different behavior.
- Cover each corrected compatibility regression with a contract test at the affected boundary. A passing CEF test alone does not establish Wry/CEF parity; report which backends were actually tested.
- Origin: explicit user requirement (2026-11-10).

## Protocol

- Two boundaries, both process boundaries with versioned protocols: the Runtime
  (`alwith-runtime-v1` frames over stdio inside Tauri, WebSocket for scripts; client `@alwith/api` in the sibling `alwith-api` repo) owns the agent process;
  `@nyssance/codex-acp-v2` speaks ACP v2 for Codex. Never depend on Runtime source.
- The installed `@alwith/api` package supplies both the TypeScript client and the
  `rust/` SDK. Cargo must consume `../node_modules/@alwith/api/rust`; never add a
  Git or sibling-source dependency on `alwith-api`.
- ACP v2 only: import `@agentclientprotocol/sdk/experimental/v2`.
- The UI never consumes Codex app-server events directly. Extension methods the
  adapter exposes (`_codex/session_archive`, `_meta.codex.*`) are documented in its
  `docs/protocol.md`.
- Run states come from the Runtime (`runStates` in the store): `done` is Runtime-synthesised
  and cleared only by `markRead`. Do not derive a second unread flag in the UI.
- Route every update and action by explicit session id. Never infer a response's
  destination from the selected chat.
- Prompt responses are acceptance, not completion. State comes from `state_update`.
- Respect message upserts, tool patch semantics (omitted keeps, null clears) and
  history replay boundaries.
- ACP unions carry a `{type: string}` catch-all; narrow with the guards in
  `src/core/blocks.ts`, never with a bare `type ===` comparison.

## Bundled Codex CLI

- The chat engine comes whole from `@alwith/module-chat`: `stageChatEngine` stages the ACP adapter, the Codex build that adapter was generated against, and `resources/adapter/engine.json`, which says how the Runtime starts them. Never declare `@openai/codex` or its platform packages in the application manifest, and never write the engine entry by hand: `engines_table` reads the manifest with `alwith_api::engine_from_manifest`, scripts with `engineFromManifest`. Commit the Bun lockfile for reproducible builds. Origin: user decision (2026-11-19).

## Code

- Bun for everything: `bun add`, `bun run`, `bunx`. No npm, pnpm or yarn.
- Comments and documentation are English only. README, docs and other published text carry no
  internal platform planning or its terms; that planning belongs in the private Desktop repository.
- Keep `src/core` and `src/agent` free of React, Tauri and DOM assumptions.
- shadcn components only; never edit `src/components/ui/`. Add missing ones with
  `bunx --bun shadcn@latest add <name>`.
- Semantic colour tokens only. Run-state dots (red `requires_action`, yellow `running`)
  and diff +/- colours are the one sanctioned exception.
- No fallbacks for impossible states: throw. Validate only at system boundaries.
- Tests live in `__tests__/` beside the code they cover and use the in-process fake
  agent, never a child process. The runner is Bun's built-in one (`scripts/bun-test.ts`,
  Bun 1.5), with jsdom and jest-dom: component suites run in the `frontend` suite (jsdom,
  `bun-test.setup.ts` stubs), `src/agent` and `src/core` suites in the `engine` suite (node)
  because a DOM in scope breaks the ACP stream tests. Tests import their API from
  `vitest`, which Bun provides. `vi.mock` replaces a module for the application's own
  files only; to replace one that a dependency package imports, use `mock.module` from
  `bun:test`, and copy the real exports first when the mock keeps some of them.
  Vitest itself remains for the contracts and the Storybook checks, which have their
  own configurations.
- Storybook is a catalog for people, not a test suite. Behaviour, state and interaction
  assertions belong in vitest unit tests. A story runs as a browser test only when it
  asserts something jsdom cannot compute (layout geometry, computed CSS, `:hover`,
  canvas or media): tag its meta `layout`. Workflow stories are never tested.
- Pieces reduced from ALwith Desktop (`chat/composer`, `chat/dialogs`, the virtualized
  turn list, `src-tauri/src/updater`, `menu.rs`) stay recognisably Desktop's code:
  subtract, do not redesign.
- Sidecars are staged by `scripts/stage.ts`; `src-tauri/binaries/` is not committed.
  `alwith-runtime` is pinned through `@alwith/runtime` in `package.json` and staged
  from its checksum-verified platform package by default. Local Runtime builds require
  explicit `RUNTIME_SOURCE=sibling` or `RUNTIME_PATH`.

## Validate before handing back

`bun check --no-script -b`, `bun run test`, `bun lint`, `bun run knip`, `bun run build`;
these are CI's gates and match ALwith Desktop's (`bun lint`, knip for dead
code). `bun fmt` before committing; formatting is not a gate. Run
`bun run test:live` (uses the user's Codex login) when touching the protocol or
turn lifecycle. In `src-tauri` when touching Rust: `cargo fmt`, `cargo clippy
--all-targets`, `cargo test --lib` (rustfmt.toml is Desktop's). Stable toolchain
only: never pass `+nightly` or any other `+<toolchain>` to `cargo` or `rustfmt`
(see "Rust formatting: stable only, never nightly").

## Never bump a minor or major version on your own

- For any package or app (`@alwith/api`, `@alwith/module-*`, `codex-acp-v2`, `alwith-cli`, Desktop / U / TV) an agent may only bump the **patch** version (x.y.Z).
- Minor and major bumps are the user's decision alone; "types changed", "breaking change" or "semver convention" never justify doing it yourself. Ask first, change only after the user agrees.
- Origin: user instruction (2026-10-19; `@alwith/api` was published as 0.4.0 instead of 0.3.1 without permission, and a published version number cannot be taken back).

## Working rules

Private boundary notes (dependency and process boundaries, platform goals) live in the untracked `CLAUDE.local.md`.

## Keep pace with me in discussion

When we discuss, keep pace with me: keep trying to understand what I am thinking right now, iterate your thinking on that, and talk to me as a peer.

- When I state a new judgment, first re-derive from it, then say what it means for the architecture or plan. Do not cling to the previous round's conclusion.
- When one sentence of mine overturns an earlier assumption, immediately list the affected parts. Do not re-explain the overturned plan.
- Talk as a peer: disagree directly and give one clear recommendation. Do not flatter, and do not condescend by re-teaching what I already know.

Origin: explicit user instruction (2026-09-13).

## Derive from my premises, not from the status quo

My thinking runs ahead of existing products and industry common sense; the status quo is the old system. The mistake you keep making is importing old-system concepts as defaults and only changing after I correct you. The fix:

- Run every judgment through my premises before speaking: code is cheap, UI and business logic are tailored per person; all apps are peers, and U is ALwith's own app and a complete reference. What is shared is not only the Runtime but also complex interactions, capabilities and platform public services. Apps are the user's own programs; the Runtime does not manage users on the OS's behalf.
- Treat every concept borrowed from the status quo (SDK, plugin point, official version, template, seed, trusted surface, paternalistic safety, "verify the public interface") as an old-system artifact. Use it only if it can be re-derived from the premises; otherwise drop it.
- When unsure, push the premises to the end and give a conclusion; do not fall back to common sense. Better to overshoot and be pulled back than to stop inside the old system and wait for me to push.
- Keep the two sides apart: the Runtime side (the executor's own plugins, skills, MCP) and the app side (code level). Applying my claim to the wrong side is as wrong as importing an old concept.

Origin: explicit user instruction (2026-09-13).

## Go straight to world best, do not report gaps

When I ask "is this world best", answering "no" and then not acting is forbidden. Whatever is missing, fill it in on the spot and finish in the same turn before replying. There are only two answers: it already is, or it has been changed to be. Do not list gaps and wait for me to say "fix it". Only what cannot be done is written up, saying what cannot be done and what is missing; that is the exception, not the norm.

Origin: explicit user instruction (2026-09-13).

## Language and naming in the repository

Comments and documentation are English only. README, docs and other published text carry no internal platform planning or its terms; that planning lives in the private Desktop repository (`docs/plans`).

Origin: explicit user instruction (2026-09-30).

## Commit messages: English only, one commit per change

- Write commit messages in English only. No Chinese in subjects or bodies, in any repo.
- Squash churn before pushing: one commit per logical change. Never leave an add-then-remove sequence (a feature commit followed by its revert, or a dependency pinned and re-pinned) in history; rewrite it into the net result.
- Origin: user instruction (2026-10-20).

## Desktop architecture policy

Support macOS ARM64 and Windows x64 distributions only. Do not build, stage, or publish Linux distributions or Windows ARM64 packages. This also applies to shared Runtime and native module distributions. User decision: 2026-10-25.

## Shared dependency release line

- Keep the shared dependencies updated by this migration on the `0.5.x` release line. Use patch updates only; do not publish `0.6`.
- Origin: explicit user instruction (2026-10-28).

## Vibémon context menu

- The vibemon context menu must use `vibemon.recall`: "叫回休息室" / "Return to lounge". Keep this distinct from the account menu's show/hide labels; do not replace it with `vibemon.hide`.
- Origin: explicit user instruction (2026-10-28).

## Test Runtime isolation

Scripts that start Runtime/engine sessions, including temporary probes, must use
`startTestRuntime` from `@alwith/api/node`. Never use the real Codex home as test
state. Default tests use mocks; only an explicitly authorized live test supplies
`authFrom` to copy auth.json into the helper's temporary home. Use `await using`
or await `dispose()` in `finally`. Existing server protocol fixtures that already
create isolated homes remain valid; they must never fall back to the real home.

## Desktop debugging

Prefer Hasgard for desktop debugging and UI verification: inspect the running application's snapshots, elements, interactions and logs. Use other tools when Hasgard is unavailable or unsuitable for the issue.

## Release only after completion

Develop, debug and validate with local candidate packages in isolated environments. Publish only after the complete implementation meets the final delivery standard and quality and compatibility checks pass. Never publish merely to unblock debugging or release repeatedly during development. Keep local candidate paths out of production manifests and lockfiles.

## "Release" means the dependency packages, never an application

- When I say release or publish without naming a target, it means the dependency packages: the CEF SDK, the bindings, the runtime, the shared modules and other libraries that applications consume.
- It never means a final application. Do not bump the version of, tag, or start the release workflow of ALwith U, ALwith TV, WorkBonny, Yijoy or any other application unless I name that application and say to release it.
- Do not propose releasing an application as the next step, and do not read agreement with such a proposal out of a short answer.
- Moving an application onto newly released dependency versions is ordinary work: commit and push it, and stop there.
- Origin: user instruction (2026-12-17; a bare "release" after a discussion of dependency versions was taken as an order to tag ALwith U, and the release run had to be cancelled and the tag deleted).

## Act on corrections

- When the user points out an omission or a mismatch with an agreed requirement, fix it in the current task. Do not stop at apologizing, explaining, or promising a later change.
- A design or mockup is not an implementation. Apply accepted UI decisions to the actual running application and verify them before claiming completion.

## Shared chat dependency boundary

Application code imports the client and session projections from `@alwith/module-chat/client` and adapter staging from `@alwith/module-chat/stage`. The shared chat package owns codex-acp; do not declare it directly or locate its files through the application's node_modules. The adapter still owns protocol implementation, and Runtime owns agent processes.

## Refresh previews after every change

- After every change affecting the product UI or Storybook, proactively refresh the affected open page and verify that the latest change is visible before reporting completion. Do not wait for the user to request a refresh.
- Keep the relevant preview service running. If hot reload does not update the page, refresh explicitly; if the service is stale, restart the current project's service and reload the affected page. Storybook navigation labels and generated story changes must also appear in the running preview.
- Verify the displayed result after refresh; a dispatched refresh action, successful build, or HTTP response alone does not prove that the page shows the latest change. Keep the verified page open for the user.
- If computer access is unavailable or refresh cannot be verified, state the specific blocker and clearly mark visual verification as incomplete. Follow the active computer-tool rules; never substitute an unauthorized automation channel.

Origin: explicit user instruction (2026-11-03).

## Verify the live Storybook catalog before reporting completion

For every Storybook change, follow this sequence:

1. Update the source stories and their generated page-board exports together. Run `bun run storybook:check`.
2. Read `/index.json` from the running preview. Check the affected story IDs, names and category paths against the intended result. Added stories must be present; renamed stories must have their new names; removed stories must be absent. HTTP 200 alone is insufficient.
3. If the catalog is stale or indexing fails, inspect the response and server logs, confirm that the listener belongs to this checkout, restart that preview service, then recheck `/index.json`. Do this before repeatedly refreshing the browser. Do not assume hot reload has reindexed story exports or file additions/deletions.
4. Open the affected stories in the browser, refresh and inspect the resulting screenshots. Verify every requested state against the actual product component and its conditions, including content, counts, expanded/collapsed behavior, menus and dialogs as applicable. Confirm that the browser sidebar also shows the current catalog. Keep the checked page open.
5. Report completion only after both the live catalog and rendered states are verified. Distinguish source/type-check results, catalog verification and visual verification; none substitutes for another. If a step is blocked, report the specific blocker and the unfinished step without claiming full parity or asking the user to perform the verification themselves.

When browser control is slow or an action is unverified, inspect the result before retrying. Use the server catalog and logs to diagnose stale/missing stories first; avoid repeated blind clicks, navigation or refresh loops. Follow the active computer-tool restrictions and stop computer actions on connection failure or revocation.

Origin: explicit user instruction following stale Storybook catalog verification (2026-11-03).

## Build the installed development candidate with the full feature set

- The development application that gets installed and launched is built with `bun run stage`, then `bun run build`, then `cargo build --features 'dev-backends,hasgard-testing,tauri/custom-protocol'` in `src-tauri`, in that order. Staging copies the native libraries of the installed module packages into `src-tauri/resources/native`, which git does not track; skipping it leaves out a newly added module's library. Never install a binary built with any other feature set.
- Without `tauri/custom-protocol` the binary runs in development mode: it does not serve the embedded frontend, it copies the resources next to the executable (which then breaks signing the bundle), and without `hasgard-testing` it cannot be inspected. A plain `cargo build --features dev-backends` is a compile check only.
- The isolated test application is the same command with the test frontend (`ALWITH_NATIVE_TEST=1 bun run build`) and its own identifier. Rebuild the normal frontend and binary before installing afterwards.
- After installing, confirm that the running application answers on its Hasgard socket and shows the product page before reporting it installed.
- Origin: explicit user instruction (2026-11-13; a candidate built without these features was installed twice).

## Never lose the user's login state

- Every build the user runs (`bun tauri dev`, the bundled development candidate, Wry or CEF) keeps the ALwith account, the Codex login and the websites signed in inside the embedded browser. Rebuilding, reinstalling or switching backend must never sign the user out.
- Never change what that state is keyed by: the application identifier, the CEF root cache path (`~/Library/Caches/<identifier>/cef-development` in development), its secret storage mode, the keychain service names, or the application data directory. If a change must move a store, it migrates the existing data in the same change; starting from an empty store is not allowed.
- Never delete, reset or overwrite these stores while debugging. Tests use their own identifier and temporary profiles (`.contract-test`, `startTestRuntime`).
- Development runs through `bun dev:tauri`, which uses the `ai.alwith.u.dev` identity and its own login; never launch development with a bare `bun tauri dev`, which runs under the release identity.
- Origin: explicit user instruction (2026-11-16; a bare `bun tauri dev` ran under the release identity and the user had to sign in again).

## Rust formatting: stable only, never nightly

- Format Rust with stable `cargo fmt` only. `rustfmt.toml` keeps options that only nightly applies; on stable they are ignored with a warning, which is known and accepted.
- Never run `cargo +nightly`, `rustfmt +nightly` or `rustup toolchain install nightly`, and never install a nightly toolchain to make those warnings go away.
- The nightly-only options in `rustfmt.toml` are not a reason to do anything: do not check, apply or edit them. A `+<toolchain>` argument makes rustup install that toolchain when it is missing, so none is ever passed.
- Origin: user instruction (2026-07-25 in alwith-desktop; repeated here 2026-11-25 after a session auto-installed nightly through `cargo +nightly fmt`; repeated again 2026-12-09 after `rustfmt +nightly --check` did the same).
