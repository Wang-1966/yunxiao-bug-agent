import { spawn } from "node:child_process";
import { once } from "node:events";
import { watch } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "../frontend/node_modules/vite/dist/node/index.js";

const root = path.dirname(fileURLToPath(import.meta.url));
const frontend = path.resolve(root, "../frontend");
const require = createRequire(import.meta.url);
const binary = process.env.ELECTRON_BINARY || require("electron");
const server = await createServer({ root: frontend, configFile: path.join(frontend, "vite.desktop.ts") });
let child, watcher, debounce, stopping = false, restarting = false, changed = false;

async function stopElectron() {
  const current = child;
  if (!current || current.exitCode !== null || current.signalCode) return;
  const exited = once(current, "exit");
  const timeout = setTimeout(() => current.kill("SIGKILL"), 5000);
  current.kill("SIGTERM");
  await exited;
  clearTimeout(timeout);
}

async function shutdown(code = 0) {
  if (stopping) return;
  stopping = true;
  clearTimeout(debounce);
  watcher?.close();
  await stopElectron();
  await server.close();
  process.exitCode = code;
}

function startElectron() {
  child = spawn(binary, [root, ...process.argv.slice(2)], {
    stdio: "inherit",
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "", YUNXIAO_DEV_URL: "http://127.0.0.1:5174/desktop.html" },
  });
  console.log(`[desktop] Electron 已启动，PID ${child.pid}`);
  child.once("error", error => {
    console.error(error);
    void shutdown(1);
  });
  child.once("exit", code => {
    if (!restarting && !stopping) void shutdown(code || 0);
  });
}

async function restart() {
  changed = true;
  if (restarting || stopping) return;
  restarting = true;
  try {
    while (changed && !stopping) {
      changed = false;
      await stopElectron();
      if (!stopping) startElectron();
    }
  } finally {
    restarting = false;
  }
}

process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
try {
  await server.listen();
  watcher = watch(root, (_event, file) => {
    if (!file || !(file.endsWith(".cjs") || file === "package.json")) return;
    clearTimeout(debounce);
    debounce = setTimeout(() => {
      console.log(`[desktop] ${file} 已修改，正在重启 Electron`);
      void restart().catch(error => { console.error(error); void shutdown(1); });
    }, 250);
  });
  server.printUrls();
  startElectron();
} catch (error) {
  console.error(error);
  await shutdown(1);
}
