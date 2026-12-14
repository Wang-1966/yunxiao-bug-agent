const { spawn } = require("node:child_process");
const { createInterface } = require("node:readline");
const {
  accessSync,
  constants,
  existsSync,
  mkdirSync,
  realpathSync,
} = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const {
  ACP_AGENTS,
  isAcpAgent,
  acpSpawnArgs,
  initializeAcp,
  probeAcpCatalog,
} = require("./acp.cjs");

const binPath = [
  ...new Set([
    ...(process.env.PATH || "").split(path.delimiter),
    path.join(os.homedir(), ".local/bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
    "/usr/bin",
    "/bin",
  ]),
].join(path.delimiter);
const overrides = new Map();
function executable(agent) {
  if (!["pi", "codex"].includes(agent) && !isAcpAgent(agent)) throw Error("未知 Agent");
  if (overrides.has(agent)) {
    const file = overrides.get(agent);
    accessSync(file, constants.X_OK);
    return file;
  }
  const candidates = isAcpAgent(agent) ? ACP_AGENTS[agent].binaries : [agent];
  for (const binName of candidates) {
    for (const dir of binPath.split(path.delimiter).filter(Boolean)) {
      const file = path.join(dir, binName);
      try {
        accessSync(file, constants.X_OK);
        return file;
      } catch {}
    }
  }
  const hint = isAcpAgent(agent) ? `${agent} (${candidates[0]})` : agent;
  throw Error("未找到 " + hint + "，请先安装本机 CLI");
}

function connect(agent, cwd, session, event, disconnected, options = {}) {
  const { readOnly = false, permission = "full-access" } = options;
  const pi = agent === "pi";
  const acp = isAcpAgent(agent);
  let tmpdir = process.env.TMPDIR;
  const args = pi
    ? [
        "--mode",
        "rpc",
        ...(session ? ["--session", session] : ["--no-session"]),
        ...(readOnly ? ["--tools", "read,grep,find,ls", "--no-extensions", "--no-mcp"] : []),
      ]
    : acp
      ? acpSpawnArgs(agent, { permission, readOnly })
      : ["app-server"];
  let command = executable(agent);
  // Pi has no native filesystem sandbox. Apply the same write boundary to its descendants.
  if (pi) {
    if (process.platform !== "darwin" || !existsSync("/usr/bin/sandbox-exec"))
      throw Error("此系统尚未支持 Pi 工作树隔离");
    const temp = path.join(session ? path.dirname(session) : cwd, "tmp");
    mkdirSync(temp, { recursive: true });
    const config = process.env.PI_CODING_AGENT_DIR || path.join(os.homedir(), ".pi/agent");
    const configDir = path.resolve(cwd, config.replace(/^~(?=\/|$)/, os.homedir()));
    // Pi locks these files even when reading saved credentials and model catalogs.
    const locks = ["auth.json", "models-store.json", "trust.json"].map(name => {
      const file = path.join(configDir, name);
      const target = existsSync(file) ? realpathSync(file) : file;
      return "(literal " + JSON.stringify(target + ".lock") + ")";
    });
    const allowed = [
      ...(readOnly ? [] : [realpathSync(cwd)]),
      realpathSync(temp),
      ...(session ? [path.dirname(session)] : []),
    ]
      .map((p) => "(subpath " + JSON.stringify(p) + ")")
      .concat(locks)
      .join(" ");
    tmpdir = temp;
    const profile =
      "(version 1)(allow default)(deny file-write*)(allow file-write* " +
      allowed +
      ' (literal "/dev/null"))';
    args.unshift("-p", profile, command);
    command = "/usr/bin/sandbox-exec";
  }
  const child = spawn(command, args, {
    cwd,
    env: { ...process.env, PATH: binPath, TMPDIR: tmpdir },
    stdio: ["pipe", "pipe", "pipe"],
    detached: true,
  });
  const waiting = new Map();
  let seq = 0,
    closed = false;
  const fail = (err) => {
    if (closed) return;
    closed = true;
    for (const p of waiting.values()) p.reject(err);
    waiting.clear();
    disconnected(err);
  };
  child.stderr.resume();
  child.once("error", fail);
  child.stdin.on("error", fail);
  child.once("exit", (code) =>
    fail(Error(agent + " 连接已关闭 (" + code + ")")),
  );
  const lines = createInterface({ input: child.stdout });
  lines.on("line", (line) => {
    if (!line.trim()) return;
    try {
      const msg = JSON.parse(line);
      const p = waiting.get(msg.id);
      if (p && (pi ? msg.type === "response" : !msg.method)) {
        waiting.delete(msg.id);
        if (msg.error || msg.success === false)
          p.reject(Error(msg.error?.message || msg.error || "CLI 请求失败"));
        else p.resolve(pi ? msg.data : msg.result);
      } else event(msg);
    } catch (err) {
      fail(err);
    }
  });
  function send(msg) {
    if (closed) throw Error("CLI 已断开");
    const payload = acp && !msg.jsonrpc ? { jsonrpc: "2.0", ...msg } : msg;
    child.stdin.write(JSON.stringify(payload) + "\n");
  }
  return {
    send,
    request(method, params = {}, { timeoutMs = 30000 } = {}) {
      const id = pi ? String(++seq) : ++seq;
      return new Promise((resolve, reject) => {
        const timer = timeoutMs > 0
          ? setTimeout(() => {
              waiting.delete(id);
              reject(Error(method + " 超时"));
            }, timeoutMs)
          : null;
        waiting.set(id, {
          resolve: (v) => {
            if (timer) clearTimeout(timer);
            resolve(v);
          },
          reject: (e) => {
            if (timer) clearTimeout(timer);
            reject(e);
          },
        });
        try {
          send(
            pi
              ? { id, type: method, ...params }
              : acp
                ? { jsonrpc: "2.0", id, method, params }
                : { id, method, params },
          );
        } catch (e) {
          waiting.get(id).reject(e);
          waiting.delete(id);
        }
      });
    },
    close() {
      try {
        process.kill(-child.pid, "SIGTERM");
      } catch {}
      const timer = setTimeout(() => {
        if (child.exitCode === null && !child.signalCode)
          try {
            process.kill(-child.pid, "SIGKILL");
          } catch {}
      }, 1500);
      timer.unref();
    },
  };
}

async function initialize(agent, cli) {
  if (agent === "codex") {
    await cli.request("initialize", {
      clientInfo: { name: "yunxiao_desktop", version: "0.1.0" },
      capabilities: { experimentalApi: true },
    });
    cli.send({ method: "initialized" });
    return null;
  }
  if (isAcpAgent(agent)) {
    return initializeAcp(cli);
  }
  return null;
}
// Match the repository root, not a cloud project ID or a display name.
async function codexProject(cli, repo) {
  const directory = realpathSync(repo);
  let cursor = null;
  do {
    const page = await cli.request("project/list", { cursor });
    const project = page.data.find(project => project.roots.some(root => {
      try { return realpathSync(root.path) === directory; } catch { return false; }
    }));
    if (project) return project.id;
    cursor = page.nextCursor;
  } while (cursor);
  const { project } = await cli.request("project/create", {
    idempotencyKey: "yunxiao-repository:" + directory,
    name: path.basename(directory),
    roots: [{ path: directory }],
  });
  return project.id;
}

async function catalog(agent, cwd, model) {
  if (isAcpAgent(agent)) {
    return probeAcpCatalog(connect, agent, cwd, model);
  }
  const cli = connect(
    agent,
    cwd,
    null,
    () => {},
    () => {},
  );
  try {
    await initialize(agent, cli);
    if (agent === "pi") {
      const { models } = await cli.request("get_available_models");
      if (model) await cli.request("set_model", JSON.parse(model));
      const { levels } = await cli.request("get_available_thinking_levels");
      return {
        models: models.map((m) => ({
          id: JSON.stringify({ provider: m.provider, modelId: m.id }),
          name: m.provider + " / " + m.id,
        })),
        levels,
      };
    }
    const models = [];
    let cursor = null;
    do {
      const page = await cli.request("model/list", { cursor });
      models.push(...page.data);
      cursor = page.nextCursor;
    } while (cursor);
    const selected =
      models.find((m) => m.id === model) || models.find((m) => m.isDefault);
    return {
      models: models.map((m) => ({ id: m.id, name: m.displayName || m.id })),
      levels:
        selected?.supportedReasoningEfforts?.map((e) => e.reasoningEffort) ||
        [],
    };
  } finally {
    cli.close();
  }
}
module.exports = {
  connect,
  initialize,
  codexProject,
  catalog,
  executable,
  binPath,
  overrides,
};
