import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"

const root = resolve(import.meta.dirname, "../../..")

type Step = {
  if?: string
  name?: string
  uses?: string
  run?: string
  env?: Record<string, string>
  with?: Record<string, unknown>
}

type Job = {
  if?: string
  needs?: string | string[]
  outputs?: Record<string, string>
  permissions?: Record<string, string>
  strategy?: { matrix?: { include?: unknown[] } }
  steps?: Step[]
}

type Workflow = { jobs?: Record<string, Job> }

function read(path: string): string {
  return readFileSync(resolve(root, path), "utf8")
}

function releaseWorkflow(): Record<string, Job> {
  const parsed = Bun.YAML.parse(read(".github/workflows/release.yml")) as Workflow
  if (!parsed.jobs) throw new Error("release workflow has no jobs")
  return parsed.jobs
}

function tauriStep(job: Job): Step {
  const step = job.steps?.find((candidate) => candidate.uses?.startsWith("tauri-apps/tauri-action@"))
  if (!step) throw new Error("job has no tauri-action step")
  return step
}

const releaseTargets = [
  { target: "aarch64-apple-darwin", runner: "macos-26", backend: "experimental-cef" },
  { target: "x86_64-pc-windows-msvc", runner: "windows-2025", backend: "experimental-cef" }
]

test("release builds pass Cargo feature policy after the Tauri CLI argument separator", () => {
  const jobs = releaseWorkflow()
  for (const job of [jobs["test-bundles"], jobs.release]) {
    const args = String(tauriStep(job).with?.args)
    expect(args.endsWith("-- --no-default-features")).toBe(true)
    expect(args.split(" -- ")[0]).not.toContain("--no-default-features")
  }
})

test("every CI Bun installation uses the packageManager pin and checks toolchain consistency", () => {
  for (const path of [".github/workflows/ci.yml", ".github/workflows/release.yml"]) {
    const workflow = Bun.YAML.parse(read(path)) as Workflow
    for (const job of Object.values(workflow.jobs!)) {
      const steps = job.steps!
      const setup = steps.find((step) => step.uses === "oven-sh/setup-bun@v2")
      // A job that never runs Bun (the path filter, a Python job) needs no Bun installation.
      if (!setup && !steps.some((step) => /\bbunx?\b/.test(step.run ?? ""))) continue
      expect(setup?.with?.["bun-version-file"]).toBe("package.json")
      expect(steps.some((step) => step.run === "bun scripts/check-toolchain.ts")).toBe(true)
    }
  }
})

test("installers include Bun and the Codex executable pair with versioned Bun notices", () => {
  const config = JSON.parse(read("src-tauri/tauri.conf.json")) as {
    bundle: { externalBin: string[]; resources: Record<string, string> }
  }
  for (const binary of ["bun", "codex", "codex-code-mode-host", "alwith-runtime"]) {
    expect(config.bundle.externalBin).toContain(`binaries/${binary}`)
  }
  expect(config.bundle.externalBin).not.toContain("binaries/codex-acp-v2")
  expect(config.bundle.resources["resources/adapter"]).toBe("adapter")
  expect(config.bundle.resources["resources/licenses"]).toBe("licenses")
  const manifest = JSON.parse(read("package.json")) as { packageManager: string }
  const version = manifest.packageManager.slice("bun@".length)
  expect(read(`src-tauri/resources/licenses/bun-${version}.md`)).toContain(`bun-v${version}/LICENSE.md`)
})

test("manual runs build unsigned macOS and Windows workflow artifacts without creating a release", () => {
  const job = releaseWorkflow()["test-bundles"]

  expect(job).toBeDefined()
  expect(job.if).toBe("github.event_name == 'workflow_dispatch' && inputs.tos_release_tag == ''")
  expect(job.permissions).toEqual({ contents: "read" })
  expect(job.strategy?.matrix?.include).toEqual(releaseTargets)

  const step = tauriStep(job)
  expect(step.uses).toBe("tauri-apps/tauri-action@v1")
  expect(step.with?.args).toContain("src-tauri/tauri.ci-test.conf.json")
  expect(step.with?.uploadWorkflowArtifacts).toBe(true)
  expect(step.with).not.toHaveProperty("tagName")
  expect(step.with).not.toHaveProperty("releaseName")
})

test("tag runs validate release inputs and publish signed updater artifacts to a draft release", () => {
  const jobs = releaseWorkflow()
  const preflight = jobs["release-preflight"]
  const release = jobs.release

  expect(preflight).toBeDefined()
  expect(preflight.if).toBe("github.event_name == 'push' && startsWith(github.ref, 'refs/tags/v')")
  expect(preflight.outputs?.release_id).toBe("${{ steps.prepare-release.outputs.release_id }}")
  expect(preflight.permissions).toEqual({ contents: "write" })
  expect(release).toBeDefined()
  expect(release.if).toBe("github.event_name == 'push' && startsWith(github.ref, 'refs/tags/v')")
  expect(release.needs).toBe("release-preflight")
  expect(release.permissions).toEqual({ contents: "write" })
  expect(release.strategy?.matrix?.include).toEqual(releaseTargets)

  const step = tauriStep(release)
  expect(step.uses).toBe("tauri-apps/tauri-action@v1")
  expect(step.with?.tagName).toBe("${{ github.ref_name }}")
  expect(step.with?.releaseId).toBe("${{ needs.release-preflight.outputs.release_id }}")
  expect(step.with?.tauriScript).toBe("bun tauri")
  expect(step.with?.releaseName).toBe("ALwith U ${{ github.ref_name }}")
  expect(step.with?.releaseDraft).toBe(true)
  expect(step.with?.updaterJsonPreferNsis).toBe(true)
  expect(step.with?.releaseAssetNamePattern).toBe("alwith-u_[version]_[platform]_[arch][setup][ext]")
})

test("Tauri keeps ASCII technical identifiers while displaying ALwith U", () => {
  const config = JSON.parse(read("src-tauri/tauri.conf.json")) as {
    productName?: string
    mainBinaryName?: string
    identifier?: string
    app?: { windows?: Array<{ title?: string }> }
    bundle?: { publisher?: string }
    plugins?: { updater?: { endpoints?: string[] } }
  }
  const devConfig = JSON.parse(read("src-tauri/tauri.dev-instance.conf.json")) as {
    productName?: string
    identifier?: string
  }

  expect(config.productName).toBe("ALwith U")
  expect(config.mainBinaryName).toBe("alwith-u")
  expect(config.identifier).toBe("ai.alwith.u")
  expect(config.app?.windows?.[0]?.title).toBe("ALwith U")
  expect(config.bundle?.publisher).toBe("alwith.ai")
  expect(config.plugins?.updater?.endpoints).toEqual([
    "https://api.alwith.ai/service/api/v1/open-source-versions/alwith-u/update/{{target}}-{{arch}}/{{current_version}}"
  ])
  expect(devConfig.productName).toMatch(/^ALwith U Dev[1-9]$/)
  const instance = devConfig.productName?.match(/^ALwith U Dev([1-9])$/)?.[1]
  expect(devConfig.identifier).toBe(`ai.alwith.u.dev${instance}`)
})

test("COS mirroring follows successful tagged builds and can retry a draft release manually", () => {
  const job = releaseWorkflow()["upload-to-cos"]
  const testBundles = releaseWorkflow()["test-bundles"]
  expect(job).toBeDefined()
  expect(job.needs).toEqual(["release-preflight", "release"])
  expect(job.if).toContain("needs.release.result == 'success'")
  expect(job.if).toContain("inputs.tos_release_tag != ''")
  expect(testBundles.if).toContain("inputs.tos_release_tag == ''")
  expect(job.permissions).toEqual({ contents: "write" })
  const download = job.steps!.findIndex((step) => step.name === "Download release assets")
  const upload = job.steps!.findIndex(
    (step) =>
      step.run ===
      '"$RUNNER_TEMP/cos-venv/bin/python" scripts/upload-to-cos.py "$RUNNER_TEMP/cos-release" "$RELEASE_TAG"'
  )
  expect(download).toBeGreaterThan(-1)
  expect(job.steps![download]?.run).toContain("releases/$release_id/assets")
  expect(upload).toBeGreaterThan(download)
  expect(job.steps![upload]?.env).toEqual({
    RELEASE_TAG: "${{ inputs.tos_release_tag || github.ref_name }}",
    COS_SECRET_ID: "${{ secrets.COS_SECRET_ID }}",
    COS_SECRET_KEY: "${{ secrets.COS_SECRET_KEY }}",
    COS_REGION: "${{ secrets.COS_REGION }}",
    COS_BUCKET: "${{ secrets.COS_BUCKET }}"
  })
  const validate = job.steps!.findIndex((step) => step.name === "Validate complete release artifacts")
  expect(validate).toBeGreaterThan(download)
  expect(validate).toBeLessThan(upload)
  const register = job.steps!.findIndex((step) => step.name === "Register release artifacts")
  expect(register).toBeGreaterThan(upload)
  expect(job.steps![register]?.run).toBe('bun scripts/register-release.ts "$RUNNER_TEMP/cos-release" "$RELEASE_TAG"')
  const notify = job.steps!.findIndex((step) => step.name === "Notify Feishu")
  const publish = job.steps!.findIndex((step) => step.name === "Publish GitHub Release")
  expect(publish).toBeGreaterThan(register)
  expect(notify).toBeGreaterThan(publish)
  // Default success gating keeps the draft private if uploading or registration fails.
  expect(job.steps![publish]?.if).toBeUndefined()
  expect(job.steps![publish]?.env).toEqual({
    GH_TOKEN: "${{ github.token }}",
    RELEASE_TAG: "${{ inputs.tos_release_tag || github.ref_name }}"
  })
  expect(job.steps![publish]?.run).toContain('gh release edit "$RELEASE_TAG" --repo "$GITHUB_REPOSITORY" --draft=false')
  expect(job.steps![publish]?.run).toContain("--json tagName,isDraft")
  expect(job.steps![publish]?.run).toContain(".tagName == $tag and .isDraft == false")
  expect(job.steps![notify]?.env).toEqual({
    RELEASE_TAG: "${{ inputs.tos_release_tag || github.ref_name }}",
    LARK_ROBOT_URL: "${{ secrets.LARK_ROBOT_URL }}"
  })
  expect(job.steps![notify]?.run).toBe('bun scripts/notify-release.ts "$RUNNER_TEMP/cos-release" "$RELEASE_TAG"')
  expect(job.steps![register]?.env).toMatchObject({
    API_BASE: "${{ vars.API_BASE || secrets.API_BASE }}",
    CI_RELEASE_TOKEN: "${{ secrets.CI_RELEASE_TOKEN || vars.CI_RELEASE_TOKEN }}"
  })
  expect(job.steps!.find((step) => step.uses === "actions/setup-python@v5")?.with?.["python-version"]).toBe("3.12")
})

test("GitHub publication verifies the tag and published status and propagates API failures", () => {
  const publish = releaseWorkflow()["upload-to-cos"].steps!.find((step) => step.name === "Publish GitHub Release")!
  const mock = `
gh() {
  case "$*" in
    'release edit v26.11.24 --repo test/repo --draft=false')
      if [ "$SCENARIO" = edit-error ]; then return 42; fi ;;
    'release view v26.11.24 --repo test/repo --json tagName,isDraft')
      case "$SCENARIO" in
        view-error) return 43 ;;
        draft) printf '%s' '{"tagName":"v26.11.24","isDraft":true}' ;;
        wrong-tag) printf '%s' '{"tagName":"v26.11.23","isDraft":false}' ;;
        *) printf '%s' '{"tagName":"v26.11.24","isDraft":false}' ;;
      esac ;;
    *) return 44 ;;
  esac
}
`
  const run = (scenario: string) =>
    Bun.spawnSync(["bash", "-e", "-o", "pipefail", "-c", mock + publish.run], {
      env: { ...process.env, GITHUB_REPOSITORY: "test/repo", RELEASE_TAG: "v26.11.24", SCENARIO: scenario }
    }).exitCode
  expect(run("published")).toBe(0)
  expect(run("edit-error")).toBe(42)
  expect(run("view-error")).toBe(43)
  expect(run("draft")).not.toBe(0)
  expect(run("wrong-tag")).not.toBe(0)
})

test("mobile release dependencies are installable on every desktop build runner", () => {
  const manifest = JSON.parse(read("package.json")) as {
    dependencies: Record<string, string>
    devDependencies: Record<string, string>
    overrides: Record<string, string>
  }
  expect(manifest.dependencies["@alwith/module-mobile"]).toMatch(/^[~^]?\d+\.\d+\.\d+$/)
  expect(Object.keys(manifest.overrides).filter((name) => name.startsWith("@alwith/module-mobile"))).toEqual([])
  const workflow = Bun.YAML.parse(read(".github/workflows/ci.yml")) as Workflow
  expect(workflow.jobs?.["windows-staging"].steps?.some((step) => step.run === "bun run stage")).toBe(true)
})

test("Windows CI verifies staged artifacts through the standalone entry point", () => {
  const workflow = Bun.YAML.parse(read(".github/workflows/ci.yml")) as Workflow
  const commands = workflow.jobs?.["windows-staging"].steps?.flatMap((step) => (step.run ? [step.run] : [])) ?? []
  const stage = commands.indexOf("bun run stage")
  expect(stage).toBeGreaterThan(-1)
  expect(commands[stage + 1]).toBe("bun scripts/verify-staged-toolchain.ts")
  expect(commands.some((command) => command.includes("__tests__/"))).toBe(false)
})

test("Windows installers include both sandbox helpers without replacing the shared sidecars", () => {
  const base = JSON.parse(read("src-tauri/tauri.conf.json")) as { bundle: { externalBin: string[] } }
  const windows = JSON.parse(read("src-tauri/tauri.windows.conf.json")) as { bundle: { externalBin: string[] } }
  expect(windows.bundle.externalBin).toEqual([
    ...base.bundle.externalBin,
    "binaries/codex-windows-sandbox-setup",
    "binaries/codex-command-runner"
  ])
  expect(base.bundle.externalBin).not.toContain("binaries/codex-windows-sandbox-setup")
  expect(base.bundle.externalBin).not.toContain("binaries/codex-command-runner")
})

test("Windows packages the staged NY CEF payload at the executable root", () => {
  const windows = JSON.parse(read("src-tauri/tauri.windows.conf.json")) as {
    bundle: { cef: { embed: boolean }; resources: Record<string, string> }
  }
  expect(windows.bundle.cef.embed).toBe(false)
  expect(windows.bundle.resources["resources/cef/"]).toBe("")
})
