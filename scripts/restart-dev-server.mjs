import { spawn, spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const appName = process.argv[2];
const apps = {
  api: {
    directory: "apps/api",
    port: 4000,
    expectedCommand: /tsx.*(?:watch\s+src\/server\.ts|src\/server\.ts)/,
    watcherCommand: /tsx.*watch\s+src\/server\.ts/,
    startCommand: ["exec", "tsx", "watch", "src/server.ts"],
  },
  web: {
    directory: "apps/web",
    port: 3000,
    expectedCommand: /next(?:-dev)?\s+dev(?:\s|$)/,
    startCommand: ["exec", "next", "dev"],
  },
};

const app = apps[appName];

if (!app) {
  console.error("Usage: node scripts/restart-dev-server.mjs <api|web>");
  process.exit(2);
}

const repositoryDirectory = resolve(fileURLToPath(new URL("..", import.meta.url)));
const appDirectory = realpathSync(resolve(repositoryDirectory, app.directory));

function run(command, args) {
  const result = spawnSync(command, args, { encoding: "utf8" });
  if (result.error) throw result.error;
  return result.stdout.trim();
}

function getListenerPids() {
  const output = run("lsof", ["-nP", `-iTCP:${app.port}`, "-sTCP:LISTEN", "-t"]);
  return output ? output.split(/\s+/).map(Number).filter(Number.isInteger) : [];
}

function getProcessDetails(pid) {
  const processInfo = run("ps", ["-p", String(pid), "-o", "ppid=,command="]);
  const [, parentPidText, command = ""] = processInfo.match(/^\s*(\d+)\s+(.*)$/) ?? [];
  const cwdOutput = run("lsof", ["-a", "-p", String(pid), "-d", "cwd", "-Fn"]);
  const cwd = cwdOutput.split("\n").find((line) => line.startsWith("n"))?.slice(1);
  let realCwd;
  try {
    if (cwd) realCwd = realpathSync(cwd);
  } catch {
    realCwd = cwd;
  }
  return { command, cwd: realCwd, parentPid: Number(parentPidText) || null };
}

function stopExistingServer() {
  const pids = getListenerPids();
  if (pids.length === 0) return;

  const processes = pids.map((pid) => ({ pid, ...getProcessDetails(pid) }));
  const foreign = processes.filter(
    ({ command, cwd }) => cwd !== appDirectory || !app.expectedCommand.test(command)
  );

  if (foreign.length > 0) {
    console.error(
      `Port ${app.port} is occupied by another process. It was left running. ` +
        "Stop that process or choose another port before starting this app."
    );
    for (const { pid, command, cwd } of foreign) {
      console.error(`PID ${pid}; cwd: ${cwd ?? "unavailable"}; command: ${command || "unavailable"}`);
    }
    process.exit(1);
  }

  const targets = new Map(processes.map((process) => [process.pid, process]));
  for (const listener of processes) {
    let parentPid = listener.parentPid;
    while (parentPid && parentPid !== 1) {
      const parent = { pid: parentPid, ...getProcessDetails(parentPid) };
      if (parent.cwd !== appDirectory) break;
      if (app.watcherCommand?.test(parent.command)) {
        targets.set(parent.pid, parent);
        break;
      }
      parentPid = parent.parentPid;
    }
  }

  for (const { pid } of targets.values()) {
    process.kill(pid, "SIGTERM");
    console.log(`Stopped existing ${appName} dev server (PID ${pid}).`);
  }

  const deadline = Date.now() + 5000;
  while (Date.now() < deadline && getListenerPids().length > 0) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
  }

  const remainingPids = getListenerPids();
  if (remainingPids.length > 0) {
    const remainingProcesses = remainingPids.map((pid) => ({ pid, ...getProcessDetails(pid) }));
    const unexpected = remainingProcesses.filter(
      ({ command, cwd }) => cwd !== appDirectory || !app.expectedCommand.test(command)
    );

    if (unexpected.length > 0) {
      console.error(`Port ${app.port} is now occupied by another process. It was left running.`);
      for (const { pid, command, cwd } of unexpected) {
        console.error(`PID ${pid}; cwd: ${cwd ?? "unavailable"}; command: ${command || "unavailable"}`);
      }
      process.exit(1);
    }

    for (const { pid } of remainingProcesses) {
      process.kill(pid, "SIGKILL");
      console.log(`Force-stopped remaining ${appName} listener (PID ${pid}).`);
    }

    const forceDeadline = Date.now() + 2000;
    while (Date.now() < forceDeadline && getListenerPids().length > 0) {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
    }

    if (getListenerPids().length > 0) {
      console.error(`The existing ${appName} server did not release port ${app.port}.`);
      process.exit(1);
    }
  }
}

try {
  stopExistingServer();
} catch (error) {
  console.error(`Could not check port ${app.port}: ${error.message}`);
  process.exit(1);
}

const child = spawn("pnpm", app.startCommand, {
  cwd: appDirectory,
  stdio: "inherit",
  detached: process.platform !== "win32",
});

let shuttingDown = false;

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    if (shuttingDown) return;
    shuttingDown = true;

    try {
      if (process.platform === "win32") child.kill(signal);
      else process.kill(-child.pid, signal);
    } catch (error) {
      if (error.code !== "ESRCH") throw error;
    }
  });
}

child.on("error", (error) => {
  console.error(`Could not start ${appName}: ${error.message}`);
  process.exitCode = 1;
});

child.on("exit", (code, signal) => {
  if (signal === "SIGINT") process.exitCode = 130;
  else if (signal === "SIGTERM") process.exitCode = 143;
  else process.exitCode = code ?? 1;
});
