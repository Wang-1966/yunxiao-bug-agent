// Real worker, Git and SQLite with an isolated profile and a deterministic Codex protocol fixture.
const { fork, execFileSync } = require("node:child_process");
const { once, EventEmitter } = require("node:events");
const { mkdtempSync, mkdirSync, writeFileSync, readFileSync, realpathSync, existsSync, rmSync } = require("node:fs");
const { DatabaseSync } = require("node:sqlite");
const { setTimeout: delay } = require("node:timers/promises");
const os = require("node:os");
const path = require("node:path");
const assert = require("node:assert/strict");

if (process.send) {
  const bug = { id: "delete-bug", subject: "键盘遮挡页码", categoryId: "Bug", assignedTo: { id: "tester" } };
  global.fetch = async url => ({ ok: true, headers: new Headers(), json: async () =>
    url.endsWith("/user") ? { id: "tester" } : url.endsWith("/attachments") ? [] :
      url.endsWith("/delete-bug") ? bug : [bug] });
  const port = new EventEmitter();
  port.postMessage = message => process.send(message);
  process.on("message", data => {
    if (data.method === "fixtureStatus") {
      bug.status = { displayName: data.params.status };
      process.send({ id: data.id, value: true });
    } else port.emit("message", { data });
  });
  process.parentPort = port;
  require("../worker.cjs");
} else require("node:test").test("删除对话释放 Bug，保留项目改动并从当前分支重新开始", {
  skip: process.platform !== "darwin", timeout: 30000,
}, async t => {
  const temp = realpathSync(mkdtempSync(path.join(os.tmpdir(), "yx-delete-session-")));
  const repo = path.join(temp, "repo"), profile = path.join(temp, "profile");
  mkdirSync(repo); mkdirSync(profile);
  const git = (...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
  git("init", "-q", "-b", "main");
  git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.com", "commit", "--allow-empty", "-qm", "base");
  const originalBase = git("rev-parse", "HEAD");
  const codex = path.join(temp, "codex");
  writeFileSync(codex, `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const emit = message => console.log(JSON.stringify(message));
let planning;
require("node:readline").createInterface({input:process.stdin}).on("line", line => {
 const m = JSON.parse(line);
  if (m.method === "project/list") emit({id:m.id,result:{data:[{id:"codex-project",roots:[{path:process.cwd()}]}]}});
  if (m.method === "thread/name/set") emit({id:m.id,result:{}});
 if(m.method === "initialize") emit({id:m.id,result:{}});
 if(m.method === "thread/start" || m.method === "thread/resume") {
  planning = m.params.sandbox === "read-only";
  emit({id:m.id,result:{thread:{id:m.params.threadId || "native-"+require("node:crypto").randomUUID(),projectId:m.params.projectId}}});
 }
 if(m.method === "turn/start") {
  emit({id:m.id,result:{}});
  if(!planning) fs.writeFileSync("repair.txt", "本轮未合并的修复\\n");
  emit({method:"item/completed",params:{item:{type:"agentMessage",text:planning?"先分析并讨论页码定位方案。":"代码修改完成，准备验证。"}}});
  setTimeout(()=>emit({method:"turn/completed",params:{turn:{status:"completed"}}}),300);
 }
});`, { mode: 0o755 });
  const workers = [];
  let worker;
  const database = () => new DatabaseSync(path.join(profile, "workbench.sqlite"));
  function launch() {
    const child = fork(__filename, [profile], { stdio: ["ignore", "inherit", "inherit", "ipc"], env: {
      ...process.env, GIT_AUTHOR_NAME:"Fixture", GIT_COMMITTER_NAME:"Fixture",
      GIT_AUTHOR_EMAIL:"fixture@example.com", GIT_COMMITTER_EMAIL:"fixture@example.com",
    } });
    const requests = new Map();
    let seq = 0;
    child.on("message", message => {
      if (!message.id) return;
      const pending = requests.get(message.id);
      requests.delete(message.id);
      if (message.error) pending.reject(Error(message.error));
      else pending.resolve(message.value);
    });
    child.on("exit", () => {
      for (const pending of requests.values()) pending.reject(Error("worker exited"));
    });
    const instance = { child, call(method, params = {}) {
      return new Promise((resolve, reject) => {
        const id = ++seq;
        requests.set(id, { resolve, reject });
        child.send({ id, method, params });
      });
    }, async close() {
      if (!child.connected) return;
      const exited = once(child, "exit");
      child.send({ method:"shutdown" });
      await exited;
    } };
    workers.push(instance);
    return instance;
  }
  async function until(id, status) {
    for (let n=0; n<200; n++) {
      const snapshot = await worker.call("snapshot", { id });
      const session = snapshot.sessions.find(session => session.id === id);
      if (session?.status === status) return { session, snapshot };
      await delay(20);
    }
    assert.fail("等待状态超时 " + status);
  }
  t.after(async () => {
    for (const instance of workers) await instance.close();
    rmSync(temp, { recursive:true, force:true });
  });
  worker = launch();
  await worker.call("cliPath", { agent:"codex", file:codex });
  await worker.call("repository", { path:repo });
  const command = `node -e "setTimeout(()=>require('node:fs').mkdtempSync('/tmp/yx-delete-denied-'),350)"`;
  await worker.call("saveProject", { id:"project", config:{name:"教学资源平台",repo_path:repo,branch:"main",test_command:command,preview_command:""} });
  await worker.call("credential", { token:"fixture" });
  await worker.call("configure", {repo, org:"org", project:"project", agent:"codex", auto:false, test:command});
  await worker.call("sync");
  const id = await worker.call("startBug", {bug:"delete-bug"});
  await assert.rejects(worker.call("deleteSession", {id}));
  const { session:blocked, snapshot:before } = await until(id,"回合结束");
  assert.equal(blocked.base,originalBase);
  assert.equal(git("-C",blocked.cwd,"status","--porcelain"),"?? repair.txt");
  const db = database();
  db.prepare("INSERT INTO outbox(session,payload) VALUES(?,?)").run(id,JSON.stringify({id,text:"旧的排队消息"}));
  db.prepare("INSERT INTO bug_import_fields(id,webStatus,resolvedAt) VALUES(?,?,?)")
    .run("delete-bug","fixing","2026-01-01T00:00:00.000Z");
  const entries = db.prepare("SELECT seq,role,body FROM entries WHERE session=? ORDER BY seq").all(id);
  db.close();
  await worker.call("deleteSession",{id});
  await worker.call("deleteSession",{id});
  const deleted = await worker.call("snapshot",{id});
  assert.equal(deleted.sessions.some(session=>session.id===id),false);
  assert.deepEqual(deleted.entries,[]);
  assert.equal(deleted.bugs.find(bug=>bug.id==="delete-bug").sessionId,null);
  assert.equal(deleted.bugs.find(bug=>bug.id==="delete-bug").webStatus,"pending");
  assert.equal(deleted.bugs.find(bug=>bug.id==="delete-bug").resolvedAt,null);
  assert.equal(deleted.bugs.length,before.bugs.length);
  assert.equal(existsSync(blocked.cwd),true);
  assert.equal(blocked.cwd,repo);
  assert.equal(existsSync(path.join(profile,"worktrees")),false);
  assert.equal(git("rev-parse","HEAD"),originalBase);
  const removedDb = database();
  const row = removedDb.prepare("SELECT bug,data FROM sessions WHERE id=?").get(id);
  const removed = JSON.parse(row.data);
  assert.equal(row.bug,null);
  assert.equal(removed.bugId,"delete-bug");
  assert.equal(removed.native,blocked.native);
  assert(removed.deletedAt);
  assert.deepEqual(removedDb.prepare("SELECT seq,role,body FROM entries WHERE session=? ORDER BY seq").all(id),entries);
  assert.equal(removedDb.prepare("SELECT COUNT(*) AS n FROM outbox WHERE session=?").get(id).n,0);
  assert.deepEqual({...removedDb.prepare("SELECT webStatus,resolvedAt,localRepair FROM bug_import_fields WHERE id=?").get("delete-bug")},
    {webStatus:"pending",resolvedAt:null,localRepair:0});
  removedDb.close();
  for (const [method,params] of [
    ["send",{id,text:"不应恢复已删除对话"}], ["review",{id}], ["diff",{id}],
  ]) await assert.rejects(worker.call(method,params),/不存在|已删除/);
  await worker.close();
  worker = launch();
  assert.equal((await worker.call("snapshot")).sessions.some(session=>session.id===id),false);
  writeFileSync(path.join(repo,"new-base.txt"),"新的修复基线\n");
  git("add","new-base.txt");
  git("-c","user.name=Fixture","-c","user.email=fixture@example.com","commit","-qm","advance target");
  const latestBase = git("rev-parse","HEAD");
  await worker.call("credential",{token:"fixture"});
  const nextId = await worker.call("startBug",{bug:"delete-bug"});
  const {session:fresh,snapshot:restarted} = await until(nextId,"回合结束");
  assert.notEqual(nextId,id);
  assert.notEqual(fresh.native,blocked.native);
  assert.equal(fresh.cwd,blocked.cwd);
  assert.equal(fresh.base,latestBase);
  assert.equal(fresh.planStatus,undefined);
  assert.equal(existsSync(path.join(fresh.cwd,"repair.txt")),true);
  assert.equal(readFileSync(path.join(fresh.cwd,"new-base.txt"),"utf8"),"新的修复基线\n");
  assert.equal(restarted.bugs.find(bug=>bug.id==="delete-bug").sessionId,nextId);
  await worker.call("deleteSession",{id});
  assert.equal((await worker.call("snapshot")).bugs.find(bug=>bug.id==="delete-bug").sessionId,nextId);
  assert.equal(await worker.call("startBug",{bug:"delete-bug"}),nextId);
  assert.equal(git("rev-parse","HEAD"),latestBase);

  // The source may still say reopened while a newer local repair is already merged.
  await worker.call("fixtureStatus",{status:"再次打开"});
  await worker.call("sync");
  const completedDb = database();
  completedDb.prepare("UPDATE sessions SET data=json_set(data,'$.status','已合并') WHERE id=?").run(nextId);
  completedDb.close();
  await worker.call("deleteSession",{id:nextId});
  const completedBug = (await worker.call("snapshot")).bugs.find(bug=>bug.id==="delete-bug");
  assert.equal(completedBug.sessionId,null);
  assert.equal(completedBug.webStatus,"resolved");
  assert.equal(completedBug.localRepair,1);
  assert.equal(completedBug.resolvedAt,null,"删除对话不能虚构修复时间");
  await worker.call("sync");
  const unchangedSource = (await worker.call("snapshot")).bugs.find(bug=>bug.id==="delete-bug");
  assert.equal(unchangedSource.webStatus,"resolved","旧的再次打开状态不能重置本轮修复结果");
  assert.equal(unchangedSource.localRepair,1);
  await worker.call("fixtureStatus",{status:"已解决"});
  await worker.call("sync");
  await worker.call("fixtureStatus",{status:"再次打开"});
  await worker.call("sync");
  const reopenedBug = (await worker.call("snapshot")).bugs.find(bug=>bug.id==="delete-bug");
  assert.equal(reopenedBug.webStatus,"pending");
  assert.equal(reopenedBug.localRepair,0);
  assert.equal(reopenedBug.resolvedAt,null);
  // Direct mode uses the actual checked-out branch and preserves both the user's index and dependencies.
  git("branch", "configured-target");
  await worker.call("saveProject", {id:"project",config:{name:"教学资源平台",repo_path:repo,branch:"configured-target",test_command:"",preview_command:""}});
  mkdirSync(path.join(repo,"node_modules"));
  writeFileSync(path.join(repo,"node_modules","existing.txt"),"existing dependency");
  writeFileSync(path.join(repo,"user.txt"),"user changes");
  git("add","user.txt");
  const indexBefore = git("diff","--cached","--binary");
  const worktreesBefore = git("worktree","list","--porcelain");
  await assert.rejects(worker.call("create",{projectId:"project",agent:"codex",workspaceMode:"direct",expectedBranch:"configured-target"}),/当前分支/);
  const directId = await worker.call("startBug",{bug:"delete-bug",workspaceMode:"direct",expectedBranch:"main"});
  const {session:direct} = await until(directId,"回合结束");
  assert.equal(direct.workspaceMode,"direct");
  assert.equal(direct.cwd,repo);
  assert.equal(direct.branch,"main");
  assert.equal(existsSync(path.join(profile,"worktrees",directId)),false);
  assert.equal(git("worktree","list","--porcelain"),worktreesBefore);
  assert.equal(git("diff","--cached","--binary"),indexBefore);
  assert.match(await worker.call("diff",{id:directId}),/任务开始前已有/);
  await assert.rejects(worker.call("preview",{id:directId}));
  await assert.rejects(worker.call("review",{id:directId}),/直接修改模式/);
  await assert.rejects(worker.call("merge",{id:directId}),/直接修改模式/);
  git("switch","configured-target");
  await worker.call("send",{id:directId,text:"继续"});
  const {snapshot:paused} = await until(directId,"已暂停");
  assert(paused.entries.some(entry=>entry.body.includes("当前分支已改变")));
  git("switch","main");
  await worker.call("deleteSession",{id:directId});
  assert.equal(readFileSync(path.join(repo,"node_modules","existing.txt"),"utf8"),"existing dependency");
  assert.equal(readFileSync(path.join(repo,"user.txt"),"utf8"),"user changes");
  assert.equal(readFileSync(path.join(repo,"repair.txt"),"utf8"),"本轮未合并的修复\n");
  assert.equal(git("diff","--cached","--binary"),indexBefore);
  assert.equal(git("branch","--show-current"),"main");
  assert.equal(git("rev-parse","HEAD"),latestBase);
  console.log("PASS 删除对话、并发保护、保留本地改动、当前分支重开，以及已合并/再次打开状态");
});
