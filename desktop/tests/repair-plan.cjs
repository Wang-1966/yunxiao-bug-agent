// Exercise the real worker, SQLite and Git using a deterministic local app-server fixture.
const { fork, execFileSync } = require("node:child_process");
const { once, EventEmitter } = require("node:events");
const { mkdtempSync, mkdirSync, writeFileSync, readFileSync, realpathSync, existsSync, rmSync } = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const assert = require("node:assert/strict");
const { setTimeout: delay } = require("node:timers/promises");

if (process.send) {
  const bug = { id: "plan-bug", subject: "页码输入被键盘遮挡", categoryId: "Bug", assignedTo: { id: "tester" } };
  global.fetch = async url => {
    const body = url.endsWith("/user") ? { id: "tester" } : url.endsWith("/attachments") ? [] :
      url.endsWith("/plan-bug") ? bug : [bug];
    return { ok: true, headers: new Headers(), json: async () => body, text: async () => JSON.stringify(body) };
  };
  const port = new EventEmitter();
  port.postMessage = value => process.send(value);
  process.on("message", data => port.emit("message", { data }));
  process.parentPort = port;
  require("../worker.cjs");
} else {
  require("node:test").test("Bug 直接交付本地 Agent，不强制方案确认或工作台验证", async t => {
    const temp = realpathSync(mkdtempSync(path.join(os.tmpdir(), "yx-repair-plan-")));
    const repo = path.join(temp, "repo");
    const profile = path.join(temp, "profile");
    const protocolLog = path.join(temp, "protocol.jsonl");
    mkdirSync(repo);
    mkdirSync(profile);
    const git = (...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
    git("init", "-q", "-b", "main");
    git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.com", "commit", "--allow-empty", "-qm", "base");
    const workers = [];
    t.after(async () => {
      for (const worker of workers) if (worker.child.connected) await worker.shutdown();
      rmSync(temp, { recursive: true, force: true });
    });
    function launch() {
      const child = fork(__filename, [profile], { stdio: ["ignore", "inherit", "inherit", "ipc"], env: {
        ...process.env, PLAN_PROTOCOL_LOG: protocolLog,
        GIT_AUTHOR_NAME: "Fixture", GIT_COMMITTER_NAME: "Fixture",
        GIT_AUTHOR_EMAIL: "fixture@example.com", GIT_COMMITTER_EMAIL: "fixture@example.com",
      } });
      const requests = new Map();
      let seq = 0;
      child.on("message", message => {
        if (!message.id) return;
        const request = requests.get(message.id);
        requests.delete(message.id);
        if (message.error) request.reject(Error(message.error));
        else request.resolve(message.value);
      });
      child.on("exit", () => {
        for (const request of requests.values()) request.reject(Error("测试 worker 已退出"));
      });
      const worker = { child, async shutdown() {
        const exited = once(child, "exit");
        child.send({ method: "shutdown" });
        await exited;
      }, call(method, params = {}) {
        return new Promise((resolve, reject) => {
          const id = ++seq;
          requests.set(id, { resolve, reject });
          child.send({ id, method, params });
        });
      } };
      workers.push(worker);
      return worker;
    }
    async function until(worker, id, predicate) {
      for (let i = 0; i < 100; i++) {
        const snapshot = await worker.call("snapshot", { id });
        const session = snapshot.sessions.find(session => session.id === id);
        if (predicate(session, snapshot)) return { session, snapshot };
        await delay(50);
      }
      assert.fail("等待方案流程超时");
    }
    const codex = path.join(temp, "codex");
    writeFileSync(codex, `#!/usr/bin/env node
const fs = require("node:fs");
const emit = message => console.log(JSON.stringify(message));
let setup;
require("node:readline").createInterface({input:process.stdin}).on("line", line => {
  const m = JSON.parse(line);
  fs.appendFileSync(process.env.PLAN_PROTOCOL_LOG, JSON.stringify(m) + "\\n");
  if (m.method === "project/list") emit({id:m.id,result:{data:[{id:"codex-project",roots:[{path:process.cwd()}]}]}});
  if (m.method === "thread/name/set") emit({id:m.id,result:{}});
  if (m.method === "initialize") emit({id:m.id,result:{}});
  if (m.method === "thread/start" || m.method === "thread/resume") {
    setup=m.params;
    emit({id:m.id,result:{thread:{id:setup.threadId || "plan-native-thread",projectId:setup.projectId}}});
  }
  if (m.method === "turn/start") {
    emit({id:m.id,result:{turn:{id:"turn"}}});
    const planning=setup.sandbox === "read-only";
    if (planning) emit({id:900,method:"item/commandExecution/requestApproval",params:{command:"write attempt"}});
    else fs.writeFileSync("repair.txt", "fixed\\n");
    const text=planning ? "方案：先检查页码定位，在屏幕上方展示输入框并补充回归验证。" : "修复完成，等待工作台验证。";
    emit({method:"item/completed",params:{item:{type:"agentMessage",text}}});
    setTimeout(()=>emit({method:"turn/completed",params:{turn:{status:"completed"}}}),150);
  }
});`, { mode: 0o755 });
    const first = launch();
    await first.call("cliPath", { agent: "codex", file: codex });
    await first.call("repository", { path: repo });
    await first.call("saveProject", { id: "project", config: { name: "项目", repo_path: repo, branch: "main", test_command: "test -f repair.txt", preview_command: "" } });
    await first.call("credential", { token: "fixture" });
    await first.call("configure", { repo, org: "org", project: "project", agent: "codex", auto: false, test: "test -f repair.txt" });
    await first.call("sync");
    const id = await first.call("startBug", { bug: "plan-bug" });
    const { session: fixed, snapshot: result } = await until(first, id, session => session.status === "回合结束");
    assert.equal(fixed.planStatus, undefined);
    assert.equal(fixed.hasChanges, true);
    assert.equal(readFileSync(path.join(fixed.cwd, "repair.txt"), "utf8"), "fixed\n");
    assert.equal(result.entries.filter(entry => entry.role === "验证").length, 0);
    assert.equal(result.entries.filter(entry => entry.role === "工作台 · 任务交付").length, 1);
    assert.equal(fixed.cwd, repo);
    assert.equal(fixed.workspaceMode, "direct");
    assert.equal(existsSync(path.join(profile, "worktrees")), false);
    assert.equal(existsSync(path.join(repo, "repair.txt")), true);
    const messages = readFileSync(protocolLog, "utf8").trim().split("\n").map(JSON.parse);
    const starts = messages.filter(message => ["thread/start", "thread/resume"].includes(message.method));
    const turn = messages.find(message => message.method === "turn/start");
    assert.equal(turn.params.model, "gpt-6.1-sol");
    assert.equal(turn.params.effort, "medium");
    assert.equal(starts[0].params.cwd, repo);
    assert.equal(starts[0].params.projectId, "codex-project");
    assert.equal(messages.find(message => message.method === "initialize").params.capabilities.experimentalApi, true);
    assert.equal(messages.find(message => message.method === "thread/name/set").params.name, fixed.title);
    assert.match(starts[0].params.developerInstructions, /保留用户已有未提交改动/);
    assert.equal(fixed.preview, undefined);
    assert.equal(fixed.permission, "full-access");
    assert.equal(starts[0].params.sandbox, "danger-full-access");
    assert.equal(starts[0].params.approvalPolicy, "never");
    assert.doesNotMatch(starts[0].params.developerInstructions, /等待工作台的方案确认/);
  });
}
