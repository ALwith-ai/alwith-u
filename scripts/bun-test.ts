// Entry for `bun run test`: the source suites run on Bun's built-in runner. vite.config stays the
// only source of build-time constants; it is evaluated once here and handed to the runner as defines.
import { config } from "../vite.config.ts"

const SUITES = [
  {
    name: "frontend",
    // Component and browser-facing suites: a jsdom window per file.
    environment: "jsdom",
    include: "src/**/__tests__/**/*.{test,spec}.{ts,tsx}",
    exclude: /^src\/(agent|core)\//
  },
  {
    name: "engine",
    // ACP engine suites talk to in-process fakes over Node streams; a DOM in scope breaks them.
    environment: "node",
    include: "src/{agent,core}/**/__tests__/**/*.{test,spec}.ts",
    exclude: undefined
  }
]

const defines = config().define
if (defines === undefined) throw new Error("vite.config has no define")

// Options are always written `--name=value`: any argument that does not start with `-` is a test file or
// a directory, and narrows the default set to it.
const args = process.argv.slice(2)
const flags = args.filter((argument) => argument.startsWith("-"))
const OUTFILE = "--reporter-outfile="
const paths = args.filter((argument) => !argument.startsWith("-")).map((file) => file.replace(/^\.\//, ""))

let failed = false
for (const suite of SUITES) {
  // A path names a test file or a directory of them.
  const files = Array.from(new Bun.Glob(suite.include).scanSync()).filter(
    (file) =>
      (suite.exclude === undefined || !suite.exclude.test(file)) &&
      (paths.length === 0 || paths.some((path) => file === path || file.startsWith(`${path.replace(/\/$/, "")}/`)))
  )
  if (files.length === 0) continue
  const child = Bun.spawn(
    [
      process.execPath,
      "test",
      "--root=.",
      "--parallel",
      `--environment=${suite.environment}`,
      "--preload=./vitest.setup.ts",
      ...Object.entries(defines).map(([name, value]) => `--define=${name}=${value as string}`),
      // Each suite is its own run, so a report file is written once per suite: `name.xml` becomes `name-frontend.xml`.
      ...flags.map((flag) =>
        flag.startsWith(OUTFILE) ? flag.replace(/(\.[^./]+)?$/, (extension) => `-${suite.name}${extension}`) : flag
      ),
      ...files.map((file) => `./${file}`)
    ],
    { stdio: ["inherit", "inherit", "inherit"] }
  )
  if ((await child.exited) !== 0) failed = true
}
process.exit(failed ? 1 : 0)
