// One-command iOS demo. From the repository root:  pnpm demo:ios [--manual] [--record out.mp4]
//
// Uses only Node.js built-ins, because it also runs before dependencies are installed.
// Every child process leads its own process group. Ctrl+C therefore reaches only this
// script, which then stops each group in order and waits for it to disappear.
import { spawn, spawnSync } from "node:child_process";
import { accessSync, constants, createWriteStream, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { connect, createServer } from "node:net";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, extname, join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const IOS = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(IOS, "../..");
const PORT = 8788; // Both apps have this address built in.
const SERVER = `http://127.0.0.1:${PORT}`;
const SIM_NAME = process.env.MW3_SIM_NAME || "mobile-web3 Demo";
const WALLET = "com.kairose.mobileweb3.demo.wallet";
const PARTNER = "com.kairose.mobileweb3.demo.partner";
const TEST_RUNNER = "com.kairose.mobileweb3.demo.uitests.xctrunner";
const MINUTE = 60_000;

const HELP = `Usage: pnpm demo:ios [--manual] [--record <file.mp4>]

Builds and runs the two-app iOS owner-approval demo on a simulator and local Anvil.
By default a UI test plays the owner: reject, new quote, approve and settle, replay refused.

Options:
  --manual             Open the simulator and leave the apps to you, until Ctrl+C
  --meshkit            Use signed MeshKit calls (also: pnpm demo:ios:meshkit)
  --record <file.mp4>  Record the simulator screen (relative to the current directory)
  -h, --help           Show this help

Environment:
  MW3_UDID      Use this simulator instead of choosing one
  MW3_SIM_NAME  Reuse the simulator with this name (default: "mobile-web3 Demo")
  MW3_PAUSE     Seconds the automatic flow pauses before each tap (default: 2.5)

If no simulator has that name, a temporary one is created and deleted afterwards.
Requires an Apple silicon Mac, Xcode with an iOS 17+ simulator runtime, Node.js 22.13+,
pnpm 10+ and Foundry. Guide: examples/ios/README.md`;

/** An expected problem: shown without a stack trace. */
class DemoError extends Error {}

let lastOutput = 0;
const say = (text) => {
  lastOutput = Date.now();
  console.log(text);
};
const step = (text) => say(`\n==> ${text}`);

// MARK: - Arguments

function parseArgs(argv) {
  const args = argv[0] === "--" ? argv.slice(1) : [...argv];
  const options = { manual: false, meshkit: false, record: undefined, help: false };
  while (args.length > 0) {
    const arg = args.shift();
    if (arg === "--manual") options.manual = true;
    else if (arg === "--meshkit") options.meshkit = true;
    else if (arg === "--help" || arg === "-h") options.help = true;
    else if (arg === "--record" || arg.startsWith("--record=")) {
      const value = arg === "--record" ? args.shift() : arg.slice("--record=".length);
      if (!value || value.startsWith("-")) throw new DemoError("--record needs a file name, for example --record out.mp4");
      if (options.record) throw new DemoError("--record was given twice");
      options.record = value;
    } else throw new DemoError(`Unknown argument: ${arg}\n\n${HELP}`);
  }
  return options;
}

function resolveRecording(file) {
  // pnpm runs scripts from the package root and keeps the caller's directory in INIT_CWD.
  const caller = ["demo:ios", "demo:ios:meshkit"].includes(process.env.npm_lifecycle_event) ? process.env.INIT_CWD : undefined;
  const path = resolve(caller || process.cwd(), file);
  if (extname(path).toLowerCase() !== ".mp4") throw new DemoError(`The recording must be an .mp4 file: ${path}`);
  if (existsSync(path)) throw new DemoError(`${path} already exists. Move it or choose another name.`);
  try {
    if (!statSync(dirname(path)).isDirectory()) throw new Error();
    accessSync(dirname(path), constants.W_OK);
  } catch {
    throw new DemoError(`Cannot write to the directory ${dirname(path)}`);
  }
  return path;
}

// MARK: - Child processes

const groups = new Set();
let stopping = false;
let tempDir;
let evidence;
let meshEnvironment;
const meshLaunchEnv = (prefix) => Object.fromEntries(
  Object.entries(meshEnvironment ?? {}).map(([name, value]) => [`${prefix}${name}`, value]),
);
/** Rejects when something the demo depends on fails, whatever the main flow is waiting for. */
const broken = Promise.withResolvers();
broken.promise.catch(() => {});

function groupAlive({ child }) {
  if (!child.pid) return false;
  try {
    process.kill(-child.pid, 0);
    return true;
  } catch {
    return false; // ESRCH, or EPERM when only exited processes remain.
  }
}

function signalGroup({ child }, signal) {
  try {
    process.kill(-child.pid, signal);
  } catch {
    // Already gone.
  }
}

async function groupGone(proc, timeout) {
  const deadline = Date.now() + timeout;
  while (groupAlive(proc)) {
    if (Date.now() > deadline) return false;
    await sleep(50);
  }
  return true;
}

/** Stops the whole process group and waits for it, using stronger signals if it stays. */
async function stop(proc, signal = "SIGTERM", grace = 10_000) {
  const stronger = [["SIGTERM", 5_000], ["SIGKILL", 5_000]].filter(([next]) => next !== signal);
  for (const [next, wait] of [[signal, grace], ...stronger]) {
    if (!groupAlive(proc)) break;
    signalGroup(proc, next);
    if (await groupGone(proc, wait)) break;
  }
  if (groupAlive(proc)) console.error(`warning: ${proc.label} (process group ${proc.child.pid}) did not stop`);
  else groups.delete(proc);
}

/** `duringCleanup` marks the few commands that may still start after shutdown began. */
function start(label, command, args, { env, cwd = ROOT, onLine, duringCleanup = false } = {}) {
  if (stopping && !duringCleanup) throw new DemoError("The demo is stopping");
  const child = spawn(command, args, {
    cwd,
    env: { ...process.env, ...env },
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const proc = { label, child, tail: [], stdout: "", result: undefined };
  groups.add(proc);
  const log = tempDir && !duringCleanup ? createWriteStream(join(evidence ?? tempDir, "demo.log"), { flags: "a" }) : undefined;
  log?.on("error", () => {});
  for (const [name, stream] of [["stdout", child.stdout], ["stderr", child.stderr]]) {
    let rest = "";
    const line = (text) => {
      proc.tail.push(text);
      if (proc.tail.length > 60) proc.tail.shift();
      onLine?.(text);
    };
    stream.setEncoding("utf8").on("data", (chunk) => {
      log?.write(chunk);
      if (name === "stdout" && !onLine) proc.stdout += chunk;
      const lines = (rest + chunk).split("\n");
      rest = lines.pop();
      lines.forEach(line);
    });
    stream.on("end", () => rest && line(rest));
  }
  proc.exited = new Promise((done) => {
    const finish = (result) => {
      if (proc.result) return;
      proc.result = result;
      log?.end();
      if (!groupAlive(proc)) groups.delete(proc);
      done(result);
    };
    child.once("error", (error) => finish({ code: 127, reason: error.message }));
    child.once("close", (code, signal) => finish({ code: code ?? 1, reason: signal ? `stopped by ${signal}` : `exit code ${code}` }));
    // A leftover helper can hold the pipes open after the command itself is done.
    child.once("exit", (code, signal) =>
      setTimeout(() => finish({ code: code ?? 1, reason: signal ? `stopped by ${signal}` : `exit code ${code}` }), 2_000).unref());
  });
  return proc;
}

/** Runs a command to completion and returns its stdout. Its output is shown only if it fails. */
async function run(label, command, args, { timeout = 10 * MINUTE, allowFailure = false, hint = "", ...options } = {}) {
  const proc = start(label, command, args, options);
  const began = Date.now();
  const heartbeat = setInterval(() => {
    if (Date.now() - lastOutput > 25_000) say(`    still working: ${label} (${Math.round((Date.now() - began) / 1000)}s)`);
  }, 30_000);
  const timer = Promise.withResolvers();
  const timeoutId = setTimeout(() => timer.resolve(undefined), timeout);
  try {
    const waits = [proc.exited, timer.promise];
    const result = await Promise.race(options.duringCleanup ? waits : [...waits, broken.promise]);
    if (!result) {
      await stop(proc);
      if (allowFailure) return "";
      throw new DemoError(`${label} did not finish within ${Math.round(timeout / 1000)} seconds.${hint && ` ${hint}`}`);
    }
    if (result.code !== 0 && !allowFailure) {
      throw new DemoError(`${label} failed (${result.reason}).${hint && ` ${hint}`}\n${proc.tail.join("\n")}`);
    }
    return proc.stdout;
  } finally {
    clearInterval(heartbeat);
    clearTimeout(timeoutId);
  }
}

const simctl = (label, args, options) => run(label, "xcrun", ["simctl", ...args], { timeout: 3 * MINUTE, ...options });

// MARK: - Checks before anything starts

function probe(command, args) {
  const { status, stdout, stderr, error } = spawnSync(command, args, { encoding: "utf8", timeout: 2 * MINUTE });
  return { ok: status === 0, out: (stdout ?? "").trim(), detail: (stderr || stdout || error?.message || "").trim() };
}

const atLeast = (version, major, minor = 0) => {
  const [a = 0, b = 0] = version.split(".").map(Number);
  return a > major || (a === major && b >= minor);
};

function checkTools() {
  if (process.platform !== "darwin") throw new DemoError("The iOS demo needs macOS, because it runs in Apple's iOS Simulator.");
  const problems = [];
  if (probe("sysctl", ["-n", "hw.optional.arm64"]).out !== "1") {
    problems.push("Apple silicon is required: the demo apps are built for arm64 simulators only.");
  }
  if (!atLeast(process.versions.node, 22, 13)) {
    problems.push(`Node.js 22.13 or later is required; found ${process.versions.node}. Install it from https://nodejs.org/`);
  }
  const pnpm = probe("pnpm", ["--version"]);
  if (!pnpm.ok || !atLeast(pnpm.out, 10)) {
    problems.push(`pnpm 10 or later is required; ${pnpm.ok ? `found ${pnpm.out}` : "it was not found"}. See https://pnpm.io/installation`);
  }
  for (const tool of ["anvil", "forge"]) {
    // server/chain.ts looks in the same two places.
    const installed = join(homedir(), ".foundry/bin", tool);
    const { ok, detail } = probe(existsSync(installed) ? installed : tool, ["--version"]);
    if (!ok) problems.push(`Foundry's ${tool} does not run (${detail}). Install Foundry: curl -L https://foundry.paradigm.xyz | bash && foundryup`);
  }
  const xcode = probe("xcodebuild", ["-version"]);
  if (!xcode.ok) {
    problems.push(
      `Xcode is not ready: ${xcode.detail}\n    Install Xcode from the App Store, open it once, then run:\n` +
        "    sudo xcode-select -s /Applications/Xcode.app/Contents/Developer",
    );
  } else if (!probe("xcodebuild", ["-checkFirstLaunchStatus"]).ok) {
    problems.push("Xcode has not finished its setup. Run: sudo xcodebuild -runFirstLaunch");
  }
  if (problems.length > 0) throw new DemoError(`Requirements are missing:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
  say(`Node.js ${process.versions.node}, pnpm ${pnpm.out}, Foundry, ${xcode.out.split("\n")[0]}`);
}

async function checkPort() {
  // A listener on all interfaces does not always stop us binding 127.0.0.1, so try both ways.
  const answers = await new Promise((done) => {
    const socket = connect({ port: PORT, host: "127.0.0.1" });
    const answer = (value) => {
      socket.destroy();
      done(value);
    };
    socket.setTimeout(2_000, () => answer(true));
    socket.once("connect", () => answer(true)).once("error", () => answer(false));
  });
  const bindable = await new Promise((done) => {
    const server = createServer();
    server.once("error", () => done(false));
    server.listen(PORT, "127.0.0.1", () => server.close(() => done(true)));
  });
  if (!answers && bindable) return;
  const [pid, command] = probe("lsof", ["-nP", `-iTCP:${PORT}`, "-sTCP:LISTEN", "-Fpc"]).out.split("\n");
  const user = pid ? ` by ${command?.slice(1)} (PID ${pid.slice(1)})` : "";
  throw new DemoError(
    `Port ${PORT} is already in use${user}. The demo server needs it, and both apps have it built in.\n` +
      `Nothing was stopped. Close that program, then try again. To inspect it: lsof -nP -iTCP:${PORT} -sTCP:LISTEN`,
  );
}

// MARK: - Simulator

/** `booted` and `created` record what this run did, and so what it may undo. */
const sim = { udid: undefined, name: undefined, booted: false, created: false };

async function chooseSimulator() {
  const list = JSON.parse(await simctl("Listing simulators", ["list", "-j"]));
  const runtimes = list.runtimes
    .filter((r) => r.isAvailable && r.identifier.includes("SimRuntime.iOS-") && atLeast(r.version, 17))
    .sort((a, b) => b.version.localeCompare(a.version, "en", { numeric: true }));
  if (runtimes.length === 0) {
    throw new DemoError("No iOS 17 or later simulator runtime is installed. Install one with: xcodebuild -downloadPlatform iOS");
  }
  const devices = runtimes.flatMap((r) => (list.devices[r.identifier] ?? []).map((d) => ({ ...d, runtime: r.name })));
  const wanted = process.env.MW3_UDID;
  const found = devices.find((d) => d.isAvailable && (wanted ? d.udid === wanted : d.name === SIM_NAME));
  if (wanted && !found) throw new DemoError(`MW3_UDID=${wanted} is not an available iOS 17+ simulator. See: xcrun simctl list devices`);
  if (found) {
    Object.assign(sim, { udid: found.udid, name: found.name });
    say(`Using simulator "${found.name}" (${found.runtime}, ${found.state})`);
    return found.state;
  }

  const [runtime] = runtimes;
  const phones = runtime.supportedDeviceTypes.filter((t) => t.productFamily === "iPhone");
  const type = ["iPhone 17 Pro", "iPhone 17", "iPhone 16 Pro", "iPhone 16", "iPhone 15 Pro", "iPhone 15"]
    .map((name) => phones.find((t) => t.name === name)).find(Boolean) ?? phones[0];
  if (!type) throw new DemoError(`${runtime.name} supports no iPhone simulator. Update Xcode or its iOS runtime.`);
  // The unique name lets cleanup find the device even if creation is interrupted.
  Object.assign(sim, { name: basename(tempDir), created: true });
  say(`Creating a temporary ${type.name} simulator (${runtime.name})`);
  sim.udid = (await simctl("Creating the simulator", ["create", sim.name, type.identifier, runtime.identifier])).trim();
  return "Shutdown";
}

async function bootSimulator(state) {
  if (state !== "Booted") {
    sim.booted = true; // Set first, so an interrupted boot is undone too.
    try {
      await simctl("Starting the simulator", ["boot", sim.udid], { timeout: 10 * MINUTE });
    } catch (error) {
      if (!/current state: Boot(ed|ing)/.test(error.message)) throw error;
      sim.booted = false; // Something else started it in the meantime.
    }
  }
  await simctl("Waiting for the simulator to boot", ["bootstatus", sim.udid], {
    timeout: 20 * MINUTE,
    hint: "The Mac may be short of memory. Close other apps and try again.",
  });
  say("Simulator is ready");
}

async function releaseSimulator() {
  const quiet = { duringCleanup: true, allowFailure: true, timeout: MINUTE };
  // An interrupted creation can still complete a moment later.
  for (let attempt = 0; sim.created && !sim.udid && attempt < 5; attempt++) {
    if (attempt > 0) await sleep(1_000);
    const { devices = {} } = JSON.parse((await simctl("Finding the simulator", ["list", "-j", "devices"], quiet)) || "{}");
    sim.udid = Object.values(devices).flat().find((d) => d.name === sim.name)?.udid;
  }
  if (!sim.udid) return;
  if (sim.booted) await simctl("Shutting down the simulator", ["shutdown", sim.udid], quiet);
  else if (serverReady) {
    // Someone else's running simulator: close only the demo apps.
    for (const app of [TEST_RUNNER, PARTNER, WALLET]) await simctl("Closing an app", ["terminate", sim.udid, app], quiet);
  }
  if (sim.created) {
    try {
      await simctl("Deleting the simulator", ["delete", sim.udid], { duringCleanup: true, timeout: 2 * MINUTE });
    } catch {
      console.error(`warning: could not delete the temporary simulator. Run: xcrun simctl delete ${sim.udid}`);
    }
  }
}

// MARK: - Build

async function buildPackagesAndContracts() {
  if (!existsSync(join(ROOT, "node_modules/tsx")) || !existsSync(join(ROOT, "packages/conformance/node_modules"))) {
    say("Installing dependencies");
    await run("Installing dependencies", "pnpm", ["install", "--frozen-lockfile"], { timeout: 20 * MINUTE });
  }
  say("Building the workspace packages");
  await run("Building the packages", "pnpm", ["--filter", "@mobile-web3/conformance...", "build"]);
  say("Compiling the contract");
  const forge = join(homedir(), ".foundry/bin/forge");
  await run("Compiling the contract", existsSync(forge) ? forge : "forge", ["build"], { cwd: join(ROOT, "contracts") });
}

// This demo always settles on Anvil, so ignore any MW3_WALLET_NETWORK in the shell.
const buildEnv = (meshkit = false) => ({
  MW3_BUILD_ROOT: tempDir,
  MW3_SERVER: SERVER,
  MW3_MESHKIT: meshkit ? "1" : "0",
  MW3_WALLET_NETWORK: "anvil",
});

async function buildApps(manual, meshkit) {
  for (const [app, name] of [["AppA", "MW3 Partner"], ["AppB", "MW3 Wallet"]]) {
    say(`Building ${name}`);
    await run(`Building ${name}`, "bash", [join(IOS, app, "build.sh")], { env: buildEnv(meshkit), timeout: 20 * MINUTE });
  }
  if (manual) return;
  say("Building the UI test");
  await run("Building the UI test", "bash", [join(IOS, "integration/build-ui-tests.sh"), sim.udid], { env: buildEnv(), timeout: 20 * MINUTE });
}

// MARK: - Server

/** What the server itself reported. The automatic flow must produce all three. */
const seen = { rejected: false, settled: undefined, replay: undefined, meshQuotes: 0, meshConversion: undefined };
let serverReady = false;

async function startServer(meshkit) {
  await checkPort(); // Again, because the build took a while.
  const ready = Promise.withResolvers();
  const server = start("Demo server", process.execPath, ["--import", "tsx", join(IOS, "server/run.ts")], {
    env: { GLUE_PORT: String(PORT), MW3_MESHKIT: meshkit ? "1" : "0" },
    onLine(line) {
      if (line.startsWith("[")) say(`    ${line}`);
      if (line.startsWith("[demo] ready")) ready.resolve();
      if (line.startsWith("[demo] rejected ")) seen.rejected = true;
      const settled = /^\[demo\] settled (\S+) tx=(\S+) block=(\d+)/.exec(line);
      if (settled) seen.settled = { id: settled[1], tx: settled[2], block: settled[3] };
      const replay = /^\[demo\] replay refused \S+ error=(\S+) reverted-tx=(\S+)/.exec(line);
      if (replay) seen.replay = { error: replay[1], tx: replay[2] };
      if (line.startsWith("[meshkit-demo] quote ")) seen.meshQuotes++;
      if (line.startsWith("[meshkit-demo] conversion ")) seen.meshConversion = line.split(" ")[2];
    },
  });
  void server.exited.then(({ reason }) => {
    if (!stopping) broken.reject(new DemoError(`The demo server stopped (${reason}).\n${server.tail.join("\n")}`));
  });
  const slow = setTimeout(() => broken.reject(new DemoError("The demo server did not become ready within 2 minutes.")), 2 * MINUTE);
  await Promise.race([ready.promise, broken.promise]);
  clearTimeout(slow);
  serverReady = true;
}

// MARK: - Recording

let recorder;
let recordingStopped;

async function startRecording(path) {
  const started = Promise.withResolvers();
  recorder = start("Recorder", "xcrun", ["simctl", "io", sim.udid, "recordVideo", "--codec=h264", path], {
    onLine: (line) => line.includes("Recording started") && started.resolve(true),
  });
  recorder.path = path;
  void recorder.exited.then(({ reason }) => {
    if (!recordingStopped) broken.reject(new DemoError(`Recording stopped early (${reason}).\n${recorder.tail.join("\n")}`));
  });
  const ok = await Promise.race([started.promise, sleep(MINUTE, false, { ref: false }), broken.promise]);
  if (!ok) throw new DemoError("The simulator did not start recording within a minute.");
  say(`Recording to ${path}`);
}

/** SIGINT makes simctl finish the file; it exits once the video is complete. */
function stopRecording() {
  if (!recorder) return true;
  recordingStopped ??= (async () => {
    const early = recorder.result;
    await stop(recorder, "SIGINT", MINUTE);
    const { code, reason } = await recorder.exited;
    const saved = existsSync(recorder.path) && statSync(recorder.path).size > 0;
    if (early || code !== 0 || !saved) {
      console.error(`warning: the recording may be incomplete (${reason}): ${recorder.path}`);
      return false;
    }
    say(`Recording saved: ${recorder.path}`);
    return true;
  })();
  return recordingStopped;
}

// MARK: - The two modes

async function playAutomatically() {
  step("Running the owner-approval flow");
  await run("Running the UI test", "bash", [join(IOS, "integration/run-ui.sh"), sim.udid], {
    env: { ...buildEnv(), ...(evidence && { MW3_UI_EVIDENCE: evidence }), ...meshLaunchEnv("TEST_RUNNER_") },
    timeout: 30 * MINUTE,
    onLine(line) {
      const shown = /MW3_STEP \S+ (\+\S+) (\S+)/.exec(line);
      if (shown) say(`    [test] ${shown[1]} ${shown[2]}`);
    },
  });
  if (!seen.rejected || !seen.settled || seen.replay?.error !== "NonceAlreadyUsed") {
    throw new DemoError(`The UI test passed, but the server did not report every step: ${JSON.stringify(seen)}`);
  }
  if (meshEnvironment && (seen.meshQuotes < 2 || seen.meshConversion !== seen.settled.id.toLowerCase())) {
    throw new DemoError("The flow passed, but the server did not report both MeshKit quotes and the MeshKit conversion.");
  }
  if (!(await stopRecording())) throw new DemoError("The flow passed, but the recording was not completed.");
  step("Demo passed");
  say("Rejected:        first request; nothing was signed and no balance changed");
  say(`Settled:         ${seen.settled.tx} (block ${seen.settled.block}, local Anvil)`);
  say(`Replay refused:  ${seen.replay.error} (reverted transaction ${seen.replay.tx})`);
}

function openSimulatorWindow() {
  const contents = dirname(probe("xcode-select", ["-p"]).out);
  // Xcode 27 replaced Simulator.app with Device Hub.
  const app = [join(contents, "Applications/DeviceHub.app"), join(contents, "Developer/Applications/Simulator.app")].find(existsSync);
  const args = app?.endsWith("Simulator.app") ? ["-a", app, "--args", "-CurrentDeviceUDID", sim.udid] : ["-a", app ?? "Simulator"];
  if (!probe("open", args).ok) throw new DemoError("Could not open Device Hub or Simulator. Open it from Xcode's Open Developer Tool menu.");
  say(`Opened ${app ? basename(app, ".app") : "Simulator"}. If the phone is not visible, select "${sim.name}" there.`);
}

async function registeredOwner() {
  try {
    const response = await fetch(`${SERVER}/demo/state`, { signal: AbortSignal.timeout(5_000) });
    return (await response.json()).owner;
  } catch {
    return null;
  }
}

async function playManually() {
  step("Opening the apps");
  openSimulatorWindow();
  const launch = (app) => simctl("Opening an app", ["launch", "--terminate-running-process", sim.udid, app], {
    timeout: 5 * MINUTE,
    env: app === PARTNER ? meshLaunchEnv("SIMCTL_CHILD_") : undefined,
  });
  // The wallet goes first: it creates its key and registers its address with the server.
  let owner = null;
  for (let attempt = 0; attempt < 4 && !owner; attempt++) {
    await launch(WALLET);
    for (const deadline = Date.now() + 45_000; !owner && Date.now() < deadline; ) {
      owner = await registeredOwner();
      if (!owner) await Promise.race([sleep(500), broken.promise]);
    }
  }
  if (!owner) throw new DemoError("MW3 Wallet did not register its address. The simulator may be too slow; close other apps and try again.");
  await launch(PARTNER);
  step("Ready. Use MW3 Partner in the simulator");
  say("1. Request a conversion, send it to the wallet, and tap Reject.");
  say("2. Request again, and tap Approve and sign. It settles on local Anvil.");
  say("3. Tap Try replay. The contract refuses it with NonceAlreadyUsed.");
  say("Press Ctrl+C to stop and clean up.");
  await broken.promise;
}

// MARK: - Shutdown

let finished;

function finish(code) {
  finished ??= (async () => {
    stopping = true;
    if (groups.size > 0 || sim.udid || sim.created) step("Cleaning up");
    // First, while the simulator is still running.
    await stopRecording();
    await Promise.all([...groups].map((proc) => stop(proc)));
    await releaseSimulator();
    if (tempDir) rmSync(tempDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  })()
    .catch((error) => {
      console.error(`warning: cleanup was incomplete: ${error.message}`);
      code ||= 1;
    })
    .then(() => process.exit(code));
  return finished;
}

/** The pnpm processes above this one. If they are killed, no signal may reach us. */
function pnpmAncestors() {
  if (!process.env.npm_lifecycle_event) return [];
  const rows = probe("ps", ["-axo", "pid=,ppid=,command="]).out.split("\n").map((row) => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(row));
  const table = new Map(rows.filter(Boolean).map(([, pid, parent, command]) => [Number(pid), { parent: Number(parent), command }]));
  const chain = [];
  for (let pid = process.ppid; pid > 1 && table.has(pid); pid = table.get(pid).parent) chain.push(pid);
  const isPnpm = (pid) => /(^|\/)pnpm(\.c?js)?(\s|$)/.test(table.get(pid).command.split(" ").slice(0, 2).join(" "));
  return chain.slice(0, chain.findLastIndex(isPnpm) + 1);
}

function handleShutdown(manual) {
  // Losing the terminal must not interrupt the cleanup.
  for (const stream of [process.stdout, process.stderr]) stream.on("error", () => {});
  // pnpm can deliver a signal twice, so repeats are ignored; every wait in the cleanup is limited.
  const codes = { SIGINT: manual ? 0 : 130, SIGTERM: 143, SIGHUP: 129 };
  for (const [signal, code] of Object.entries(codes)) process.on(signal, () => void finish(code));
  for (const event of ["uncaughtException", "unhandledRejection"]) {
    process.on(event, (error) => {
      console.error(error);
      void finish(1);
    });
  }
  const parents = pnpmAncestors();
  setInterval(() => {
    const lost = parents.some((pid) => {
      try {
        return !process.kill(pid, 0);
      } catch {
        return true;
      }
    });
    if (lost) void finish(129);
  }, 1_000).unref();
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) return say(HELP);
  const recording = options.record && resolveRecording(options.record);
  handleShutdown(options.manual);

  step("Checking requirements");
  checkTools();
  await checkPort();
  tempDir = mkdtempSync(join(tmpdir(), "mw3-ios-demo-"));
  const mesh = options.meshkit ? await import("../meshkit/ios/demo-mode.mjs") : undefined;
  if (mesh) {
    const root = resolve(process.env.MW3_EVIDENCE_DIR || join(ROOT, "../evidence"));
    mkdirSync(root, { recursive: true });
    evidence = mkdtempSync(join(root, "ios-meshkit-"));
    say(`Evidence: ${evidence}`);
  }

  const state = await chooseSimulator();
  step("Building, while the simulator boots (a first boot can take several minutes)");
  await Promise.all([
    bootSimulator(state),
    (async () => {
      await buildPackagesAndContracts();
      if (mesh) await mesh.setupMeshKit(run);
      await startServer(options.meshkit);
      if (mesh) {
        meshEnvironment = await mesh.startMeshKit({ start, broken, server: SERVER, tempDir });
        say(`MeshKit adapter ready at ${meshEnvironment.MW3_MESHKIT_URL}`);
      }
      await buildApps(options.manual, options.meshkit);
    })(),
  ]);

  if (options.manual) {
    say("Installing both apps");
    for (const app of ["AppB/MW3Wallet.app", "AppA/MW3Partner.app"]) {
      await simctl("Installing an app", ["install", sim.udid, join(tempDir, app)], { timeout: 10 * MINUTE });
    }
  }
  if (recording) await startRecording(recording);
  await (options.manual ? playManually() : playAutomatically());
  await finish(0);
}

try {
  await main();
} catch (error) {
  if (!stopping) {
    console.error(`\nerror: ${error instanceof DemoError ? error.message : error.stack}`);
    if (recorder) console.error("The recording does not show a completed demo.");
  }
  await finish(1);
}
