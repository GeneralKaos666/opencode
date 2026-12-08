// Runs cargo after installing OpenTUI's native library, which `bun run cargo` has always done. On an Android host the
// vendored bionic library is built for API 29, so it imports symbols the device's libc defines under the `LIBC_P`
// version. rustc's linker stub for this host predates some of them, and Android's driver refuses unresolved
// shared-library symbols, so pass them to the device's loader instead. Android also links that library as a shared
// object, and no build script can put another crate's directory on a binary's rpath, so name it here.
import path from "node:path"

const root = path.resolve(import.meta.dir, "..")
const env = { ...process.env }
const installer = path.join(import.meta.dir, "opentui-native.ts")
// The Bun running this script, so a Windows-spawned wrapper needs no `bun` on PATH.
const bun = process.execPath
const android = host() === "aarch64-linux-android"
const library = android ? install() : undefined

if (!android) run([bun, "run", installer, "--quiet"])
run(["cargo", ...process.argv.slice(2)], library ? androidRustflags(library) : undefined)

/** Installs the library and returns its directory, which the binary's rpath needs. */
function install() {
  if (env.OPENTUI_LIB_DIR) return path.resolve(root, env.OPENTUI_LIB_DIR)
  const child = Bun.spawnSync([bun, "run", installer], {
    cwd: root,
    stdout: "pipe",
    stderr: "inherit",
    env,
  })
  if (child.exitCode) process.exit(child.exitCode)
  return child.stdout.toString().trim()
}

function androidRustflags(library: string) {
  return `${env.RUSTFLAGS ?? ""} -C link-arg=-Wl,--allow-shlib-undefined -C link-arg=-Wl,-rpath,${library}`.trim()
}

function run(command: string[], rustflags?: string) {
  const child = Bun.spawnSync(command, {
    cwd: root,
    stdio: ["inherit", "inherit", "inherit"],
    env: rustflags === undefined ? env : { ...env, RUSTFLAGS: rustflags },
  })
  if (child.exitCode) process.exit(child.exitCode)
}

function host() {
  return Bun.spawnSync([process.env.RUSTC ?? "rustc", "-vV"]).stdout.toString().match(/^host: (\S+)/m)?.[1] ?? ""
}
