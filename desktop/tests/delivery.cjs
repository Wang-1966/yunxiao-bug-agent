const { fork, execFileSync } = require("node:child_process");
const { EventEmitter, once } = require("node:events");
const { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, realpathSync } = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { setTimeout: delay } = require("node:timers/promises");
const assert = require("node:assert/strict");

if (process.send) {
  const port = new EventEmitter();
  process.parentPort = port;
  port.postMessage = value => process.send(value);
  process.on("message", data => port.emit("message", { data }));
  require("../worker.cjs");
} else require("node:test").test("选择性提交、推送前自动拉取变基、冲突打断与 Agent 自动解决冲突并推送", {
  skip: process.platform !== "darwin", timeout: 45000,
}, async t => {
  const temp = realpathSync(mkdtempSync(path.join(os.tmpdir(), "yx-delivery-")));
  const bare = path.join(temp, "remote.git");
  const repo = path.join(temp, "repo");
  const peer = path.join(temp, "peer");
  const profile = path.join(temp, "profile");
  mkdirSync(bare); mkdirSync(repo); mkdirSync(profile);

  execFileSync("git", ["init", "--bare", "-q", "-b", "main"], { cwd: bare });
  const git = (...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Fixture");
  git("config", "user.email", "fixture@example.com");
  git("remote", "add", "origin", bare);
  writeFileSync(path.join(repo, "a.txt"), "initial-a\n");
  writeFileSync(path.join(repo, "b.txt"), "initial-b\n");
  writeFileSync(path.join(repo, "conflict.txt"), "base-line\n");
  git("add", "a.txt", "b.txt", "conflict.txt");
  git("commit", "-qm", "base");
  git("push", "-q", "-u", "origin", "main");

  // Clone a peer repo to simulate colleague pushing new commits to origin/main.
  execFileSync("git", ["clone", "-q", bare, peer]);
  const peerGit = (...args) => execFileSync("git", args, { cwd: peer, encoding: "utf8" }).trim();
  peerGit("config", "user.name", "Colleague");
  peerGit("config", "user.email", "colleague@example.com");

  // Simulate another bug's uncommitted + staged work on the same branch in local repo.
  writeFileSync(path.join(repo, "b.txt"), "other-bug-staged\n");
  git("add", "b.txt");
  writeFileSync(path.join(repo, "other-untracked.txt"), "keep-me\n");

  const codex = path.join(temp, "codex");
  writeFileSync(codex, `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const emit = value => console.log(JSON.stringify(value));
require("node:readline").createInterface({input:process.stdin}).on("line", line => {
  const m = JSON.parse(line);
  if (m.method === "project/list") emit({id:m.id,result:{data:[{id:"codex-project",roots:[{path:process.cwd()}]}]}});
  if (m.method === "thread/name/set") emit({id:m.id,result:{}});
  if (m.method === "initialize") emit({id:m.id,result:{}});
  if (m.method === "thread/start") emit({id:m.id,result:{thread:{id:"thread-" + Math.random().toString(36).slice(2),projectId:m.params.projectId}}});
  if (m.method === "thread/resume") emit({id:m.id,result:{thread:{id:m.params.threadId}}});
  if (m.method === "turn/start") {
    emit({id:m.id,result:{}});
    const prompt = (m.params.input || []).map(i => i.text || "").join("\\n");
    if (prompt.includes("git rebase 冲突现场")) {
      const conflictFile = path.join(process.cwd(), "conflict.txt");
      const raw = fs.readFileSync(conflictFile, "utf8");
      if (!raw.includes("<<<<<<<")) {
        throw Error("expected active conflict markers in conflict.txt");
      }
      fs.writeFileSync(conflictFile, "remote-colleague-line\\nlocal-agent-fix-line\\n");
      emit({method:"item/completed",params:{item:{type:"fileChange",status:"completed",changes:[
        {path:conflictFile,kind:{type:"update"}},
      ]}}});
      emit({method:"item/completed",params:{item:{type:"agentMessage",text:"已融合远端改动与本次修复逻辑"}}});
      emit({method:"turn/completed",params:{turn:{status:"completed"}}});
      return;
    }
    if (prompt.includes("修改 conflict.txt")) {
      const conflictFile = path.join(process.cwd(), "conflict.txt");
      fs.writeFileSync(conflictFile, "local-agent-fix-line\\n");
      emit({method:"item/completed",params:{item:{type:"fileChange",status:"completed",changes:[
        {path:conflictFile,kind:{type:"update"}},
      ]}}});
      emit({method:"item/completed",params:{item:{type:"agentMessage",text:"已修改 conflict.txt"}}});
      emit({method:"turn/completed",params:{turn:{status:"completed"}}});
      return;
    }
    const fileA = path.join(process.cwd(), "a.txt");
    const fileC = path.join(process.cwd(), "c.txt");
    fs.writeFileSync(fileA, "fixed-a\\n");
    fs.writeFileSync(fileC, "new-c\\n");
    emit({method:"item/completed",params:{item:{type:"fileChange",status:"completed",changes:[
      {path:fileA,kind:{type:"update"}},
      {path:fileC,kind:{type:"add"}},
    ]}}});
    emit({method:"item/completed",params:{item:{type:"agentMessage",text:"已修复 a.txt 并新增 c.txt"}}});
    emit({method:"turn/completed",params:{turn:{status:"completed"}}});
  }
});`, { mode: 0o755 });

  let worker;
  function launch() {
    const child = fork(__filename, [profile], { stdio: ["ignore", "inherit", "inherit", "ipc"] });
    const requests = new Map();
    let seq = 0;
    child.on("message", message => {
      if (!message.id) return;
      const result = requests.get(message.id);
      requests.delete(message.id);
      if (message.error) result.reject(Error(message.error));
      else result.resolve(message.value);
    });
    child.on("exit", () => {
      for (const request of requests.values()) request.reject(Error("worker exited"));
    });
    return {
      call(method, params = {}) {
        return new Promise((resolve, reject) => {
          const id = ++seq;
          requests.set(id, { resolve, reject });
          child.send({ id, method, params });
        });
      },
      async close() {
        if (!child.connected) return;
        const exited = once(child, "exit");
        child.send({ method: "shutdown" });
        await exited;
      },
    };
  }
  t.after(async () => {
    await worker?.close();
    rmSync(temp, { recursive: true, force: true });
  });

  worker = launch();
  async function until(id, check) {
    for (let n = 0; n < 300; n++) {
      const value = await worker.call("snapshot", { id });
      if (check(value, value.sessions.find(s => s.id === id))) return value;
      await delay(20);
    }
    assert.fail("等待回合结束超时");
  }

  await worker.call("cliPath", { agent: "codex", file: codex });
  await worker.call("repository", { path: repo });
  await worker.call("saveProject", {
    id: "project",
    config: { name: "Fixture", repo_path: repo, branch: "main", test_command: "" },
  });

  // 1. Colleague pushes a non-conflicting commit to origin/main BEFORE our commitDelivery(push: true)
  writeFileSync(path.join(peer, "peer-only.txt"), "from-colleague\n");
  peerGit("add", "peer-only.txt");
  peerGit("commit", "-qm", "feat: colleague non-conflicting commit");
  peerGit("push", "-q", "origin", "main");

  const id = await worker.call("create", { agent: "codex", projectId: "project", title: "修复卡片展示" });
  await worker.call("send", { id, text: "修复 a.txt" });
  await until(id, (_, s) => s.status === "回合结束");

  const preview = await worker.call("deliveryPreview", { id });
  const byPath = new Map(preview.files.map(f => [f.path, f]));
  assert.equal(byPath.get("a.txt")?.touchedBySession, true);
  assert.equal(byPath.get("c.txt")?.touchedBySession, true);
  assert.equal(byPath.get("b.txt")?.touchedBySession, false);
  assert.equal(byPath.get("other-untracked.txt")?.touchedBySession, false);

  // Selective commit + pre-push pull/rebase + push succeeds automatically despite remote being ahead!
  const committed = await worker.call("commitDelivery", {
    id,
    files: ["a.txt", "c.txt"],
    message: "fix: 修复卡片展示",
    push: true,
  });
  assert.equal(committed.pushed, true);
  assert.equal(committed.interrupted, false);
  assert.equal(committed.rebasedCount, 1);

  const committedFiles = git("show", "--pretty=", "--name-only", committed.commit).split("\n").sort();
  assert.deepEqual(committedFiles, ["a.txt", "c.txt"]);
  assert.equal(readFileSync(path.join(repo, "peer-only.txt"), "utf8"), "from-colleague\n");

  const remoteHead1 = execFileSync("git", ["rev-parse", "refs/heads/main"], { cwd: bare, encoding: "utf8" }).trim();
  assert.equal(remoteHead1, committed.commit);

  // Unselected staged b.txt and untracked file remain completely intact!
  const remainingStatus = git("status", "--porcelain");
  assert.match(remainingStatus, /^M\s+b\.txt/m);
  assert.match(remainingStatus, /^\?\?\s+other-untracked\.txt/m);

  // 2. Now simulate a MERGE CONFLICT on conflict.txt!
  peerGit("pull", "-q", "--rebase");
  writeFileSync(path.join(peer, "conflict.txt"), "remote-colleague-line\n");
  peerGit("add", "conflict.txt");
  peerGit("commit", "-qm", "feat: colleague conflicting edit");
  peerGit("push", "-q", "origin", "main");

  const idConflict = await worker.call("create", { agent: "codex", projectId: "project", title: "修改冲突文件" });
  await worker.call("send", { id: idConflict, text: "修改 conflict.txt" });
  await until(idConflict, (_, s) => s.status === "回合结束");

  const interrupted = await worker.call("commitDelivery", {
    id: idConflict,
    files: ["conflict.txt"],
    message: "fix: 修改冲突文件",
    push: true,
  });
  // Push MUST interrupt immediately without marking session completed!
  assert.equal(interrupted.pushed, false);
  assert.equal(interrupted.interrupted, true);
  assert.equal(interrupted.failure?.reason, "conflict");
  assert.deepEqual(interrupted.failure?.conflictFiles, ["conflict.txt"]);

  const snapAfterInterrupt = await worker.call("snapshot", { id: idConflict });
  const sessionInterrupted = snapAfterInterrupt.sessions.find(s => s.id === idConflict);
  assert.equal(sessionInterrupted.status, "回合结束");
  assert.equal(sessionInterrupted.attention, "push_failed");
  assert.equal(sessionInterrupted.pushed, false);

  // Repo must NOT be stuck in rebase, and b.txt must still be staged!
  assert.equal(git("branch", "--show-current"), "main");
  assert.doesNotMatch(readFileSync(path.join(repo, "conflict.txt"), "utf8"), /<<<<<<</);
  assert.match(git("status", "--porcelain"), /^M\s+b\.txt/m);

  // Test undoDeliveryCommit escape hatch
  const previewInterrupted = await worker.call("deliveryPreview", { id: idConflict });
  assert.equal(previewInterrupted.canUndoCommit, true);
  await worker.call("undoDeliveryCommit", { id: idConflict });
  assert.match(git("status", "--porcelain"), /^\s*M\s+conflict\.txt/m);
  assert.match(git("status", "--porcelain"), /^M\s+b\.txt/m);

  // Re-commit and hand off to Agent to resolve conflict & auto-push!
  const interruptedAgain = await worker.call("commitDelivery", {
    id: idConflict,
    files: ["conflict.txt"],
    message: "fix: 修改冲突文件",
    push: true,
  });
  assert.equal(interruptedAgain.interrupted, true);

  await worker.call("resolvePushWithAgent", { id: idConflict });
  await until(idConflict, (_, s) => s.status === "已完成" && s.pushed === true);

  // Verify conflict was resolved, pushed to remote, and unrelated b.txt + other-untracked.txt remain intact!
  assert.equal(readFileSync(path.join(repo, "conflict.txt"), "utf8"), "remote-colleague-line\nlocal-agent-fix-line\n");
  const finalSnap = await worker.call("snapshot", { id: idConflict });
  const finalSession = finalSnap.sessions.find(s => s.id === idConflict);
  assert.equal(finalSession.status, "已完成");
  assert.equal(finalSession.pushed, true);
  assert.equal(finalSession.attention, null);

  const remoteHead2 = execFileSync("git", ["rev-parse", "refs/heads/main"], { cwd: bare, encoding: "utf8" }).trim();
  assert.equal(remoteHead2, finalSession.commit);
  assert.match(git("status", "--porcelain"), /^M\s+b\.txt/m);
  assert.match(git("status", "--porcelain"), /^\?\?\s+other-untracked\.txt/m);
  assert.equal(readFileSync(path.join(repo, "b.txt"), "utf8"), "other-bug-staged\n");

  // 3. Also test completeSession without touching Git
  const id2 = await worker.call("create", { agent: "codex", projectId: "project", title: "仅标记完成" });
  const headBefore = git("rev-parse", "HEAD");
  const done = await worker.call("completeSession", { id: id2 });
  assert.equal(done.completed, true);
  assert.equal(git("rev-parse", "HEAD"), headBefore);
});
