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
} else require("node:test").test("推送后合并 test 分支（无冲突 / 冲突交给 Agent）并交给 Agent 触发 Jenkins 构建", {
  skip: process.platform !== "darwin", timeout: 45000,
}, async t => {
  const temp = realpathSync(mkdtempSync(path.join(os.tmpdir(), "yx-post-delivery-")));
  const bare = path.join(temp, "remote.git");
  const repo = path.join(temp, "repo");
  const peer = path.join(temp, "peer");
  const profile = path.join(temp, "profile");
  mkdirSync(bare); mkdirSync(repo); mkdirSync(profile);

  execFileSync("git", ["init", "--bare", "-q", "-b", "main"], { cwd: bare });
  const git = (...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
  const remoteShow = (ref) => execFileSync("git", ["show", ref], { cwd: bare, encoding: "utf8" });
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Fixture");
  git("config", "user.email", "fixture@example.com");
  git("remote", "add", "origin", bare);
  writeFileSync(path.join(repo, "a.txt"), "initial-a\n");
  writeFileSync(path.join(repo, "b.txt"), "initial-b\n");
  writeFileSync(path.join(repo, "conflict.txt"), "base-line\n");
  git("add", ".");
  git("commit", "-qm", "base");
  git("push", "-q", "-u", "origin", "main");
  git("push", "-q", "origin", "main:test");

  execFileSync("git", ["clone", "-q", "-b", "test", bare, peer]);
  const peerGit = (...args) => execFileSync("git", args, { cwd: peer, encoding: "utf8" }).trim();
  peerGit("config", "user.name", "Colleague");
  peerGit("config", "user.email", "colleague@example.com");

  // 其他 Bug 的已暂存改动与未跟踪文件，必须在切换分支前后完好保留。
  writeFileSync(path.join(repo, "b.txt"), "other-bug-staged\n");
  git("add", "b.txt");
  writeFileSync(path.join(repo, "other-untracked.txt"), "keep-me\n");

  const codex = path.join(temp, "codex");
  writeFileSync(codex, `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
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
    const done = text => {
      emit({method:"item/completed",params:{item:{type:"agentMessage",text}}});
      emit({method:"turn/completed",params:{turn:{status:"completed"}}});
    };
    if (prompt.includes("git merge 冲突现场")) {
      const branch = execFileSync("git", ["branch", "--show-current"], { cwd: process.cwd(), encoding: "utf8" }).trim();
      if (branch !== "test") throw Error("expected to be on test branch, got " + branch);
      const conflictFile = path.join(process.cwd(), "conflict.txt");
      if (!fs.readFileSync(conflictFile, "utf8").includes("<<<<<<<")) throw Error("expected conflict markers");
      fs.writeFileSync(conflictFile, "test-colleague-line\\nfix-line\\n");
      emit({method:"item/completed",params:{item:{type:"fileChange",status:"completed",changes:[{path:conflictFile,kind:{type:"update"}}]}}});
      return done("已融合 test 分支改动与本次修复");
    }
    if (prompt.includes("Jenkins")) return done("JENKINS_BUILD_TRIGGERED #42");
    if (prompt.includes("修改 conflict.txt")) {
      const conflictFile = path.join(process.cwd(), "conflict.txt");
      fs.writeFileSync(conflictFile, "fix-line\\n");
      emit({method:"item/completed",params:{item:{type:"fileChange",status:"completed",changes:[{path:conflictFile,kind:{type:"update"}}]}}});
      return done("已修改 conflict.txt");
    }
    const fileA = path.join(process.cwd(), "a.txt");
    fs.writeFileSync(fileA, "fixed-a\\n");
    emit({method:"item/completed",params:{item:{type:"fileChange",status:"completed",changes:[{path:fileA,kind:{type:"update"}}]}}});
    done("已修复 a.txt");
  }
});`, { mode: 0o755 });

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
  const call = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++seq;
    requests.set(id, { resolve, reject });
    child.send({ id, method, params });
  });
  t.after(async () => {
    if (child.connected) {
      const exited = once(child, "exit");
      child.send({ method: "shutdown" });
      await exited;
    }
    rmSync(temp, { recursive: true, force: true });
  });
  async function until(id, check) {
    for (let n = 0; n < 400; n++) {
      const value = await call("snapshot", { id });
      if (check(value, value.sessions.find(s => s.id === id))) return value;
      await delay(20);
    }
    assert.fail("等待回合结束超时");
  }
  const bodies = snap => snap.entries.map(e => e.body).join("\n");

  await call("cliPath", { agent: "codex", file: codex });
  await call("repository", { path: repo });
  await call("saveProject", { id: "project", config: { name: "Fixture", repo_path: repo, branch: "main", test_command: "" } });

  // 1. 无冲突：推送 → 合并 test → Jenkins 回合
  const id = await call("create", { agent: "codex", projectId: "project", title: "修复 a" });
  await call("send", { id, text: "修复 a.txt" });
  await until(id, (_, s) => s.status === "回合结束");
  const committed = await call("commitDelivery", {
    id, files: ["a.txt"], message: "fix: a", push: true,
    postDelivery: { mergeTest: true, jenkins: true },
  });
  assert.equal(committed.pushed, true);
  assert.equal(committed.postDelivery.merge, "merged");
  assert.equal(committed.postDelivery.jenkinsQueued, true);
  assert.equal(remoteShow("test:a.txt"), "fixed-a\n");
  assert.equal(git("branch", "--show-current"), "main");
  assert.match(git("status", "--porcelain"), /^M\s+b\.txt/m);
  assert.match(git("status", "--porcelain"), /^\?\?\s+other-untracked\.txt/m);
  const afterJenkins = await until(id, (snap, s) => s.status === "已完成" && bodies(snap).includes("JENKINS_BUILD_TRIGGERED"));
  const done1 = afterJenkins.sessions.find(s => s.id === id);
  assert.equal(done1.pushed, true);
  assert.equal(done1.commit, committed.commit);

  // 2. 冲突：同事在 test 上改了 conflict.txt → 交给 Agent 解决 → 工作台提交并推送 test
  peerGit("pull", "-q", "--no-rebase");
  writeFileSync(path.join(peer, "conflict.txt"), "test-colleague-line\n");
  peerGit("commit", "-qam", "test: colleague edit");
  peerGit("push", "-q", "origin", "test");
  const id2 = await call("create", { agent: "codex", projectId: "project", title: "修改冲突文件" });
  await call("send", { id: id2, text: "修改 conflict.txt" });
  await until(id2, (_, s) => s.status === "回合结束");
  const committed2 = await call("commitDelivery", {
    id: id2, files: ["conflict.txt"], message: "fix: conflict", push: true,
    postDelivery: { mergeTest: true, jenkins: false },
  });
  assert.equal(committed2.pushed, true);
  assert.equal(committed2.postDelivery.merge, "conflict");
  const afterMerge = await until(id2, (snap, s) => s.status === "已完成" && bodies(snap).includes("Agent 已解决冲突"));
  assert.equal(afterMerge.sessions.find(s => s.id === id2).pushed, true);
  assert.equal(remoteShow("test:conflict.txt"), "test-colleague-line\nfix-line\n");
  assert.equal(git("branch", "--show-current"), "main");
  assert.equal(readFileSync(path.join(repo, "conflict.txt"), "utf8"), "fix-line\n");
  assert.match(git("status", "--porcelain"), /^M\s+b\.txt/m);
  assert.match(git("status", "--porcelain"), /^\?\?\s+other-untracked\.txt/m);

  // 3. 未勾选合并且不在 test 分支时，Jenkins 选项被忽略
  const id3 = await call("create", { agent: "codex", projectId: "project", title: "修复 a 再次" });
  await call("send", { id: id3, text: "修复 a.txt" });
  await until(id3, (_, s) => s.status === "回合结束");
  writeFileSync(path.join(repo, "a.txt"), "fixed-a-3\n");
  const committed3 = await call("commitDelivery", {
    id: id3, files: ["a.txt"], message: "fix: a3", push: true,
    postDelivery: { mergeTest: false, jenkins: true },
  });
  assert.equal(committed3.pushed, true);
  assert.equal(committed3.postDelivery, null);
});
