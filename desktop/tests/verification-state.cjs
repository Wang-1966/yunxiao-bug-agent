const { fork, execFileSync } = require("node:child_process");
const { EventEmitter, once } = require("node:events");
const { mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync } = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { DatabaseSync } = require("node:sqlite");
const { setTimeout: delay } = require("node:timers/promises");
const assert = require("node:assert/strict");

if (process.send) {
  const port = new EventEmitter();
  process.parentPort = port;
  port.postMessage = value => process.send(value);
  process.on("message", data => port.emit("message", { data }));
  require("../worker.cjs");
} else require("node:test").test("历史验证状态迁移后不自动验证、不自动重修，新任务直接修改", {
  skip: process.platform !== "darwin", timeout: 30000,
}, async t => {
  const temp = realpathSync(mkdtempSync(path.join(os.tmpdir(), "yx-verification-state-")));
  const repo = path.join(temp, "repo"), profile = path.join(temp, "profile");
  mkdirSync(repo); mkdirSync(profile);
  const git = (...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
  git("init", "-q", "-b", "main");
  git("config","user.name","Fixture"); git("config","user.email","fixture@example.com");
  git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.com", "commit", "--allow-empty", "-qm", "base");
  const previous = new DatabaseSync(path.join(profile, "workbench.sqlite"));
  previous.exec("CREATE TABLE sessions(id TEXT PRIMARY KEY,bug TEXT UNIQUE,data TEXT NOT NULL); CREATE TABLE entries(seq INTEGER PRIMARY KEY,session TEXT,role TEXT,body TEXT)");
  previous.prepare("INSERT INTO sessions VALUES(?,?,?)").run("legacy", null, JSON.stringify({
    id:"legacy", agent:"codex", status:"验证失败", title:"旧验证失败", test:"npm test", repo, cwd:repo,
  }));
  previous.prepare("INSERT INTO entries VALUES(?,?,?,?)").run(1,"legacy","验证失败","Error: EPERM: operation not permitted, mkdtemp '/tmp/test'");
  previous.exec("CREATE TABLE outbox(seq INTEGER PRIMARY KEY,session TEXT,payload TEXT)");
  previous.prepare("INSERT INTO outbox(session,payload) VALUES(?,?)").run("legacy",JSON.stringify({id:"legacy",text:"不应重发",verificationRetry:true}));
  previous.prepare("INSERT INTO entries VALUES(?,?,?,?)").run(2,"legacy","用户","请根据以下验证失败信息继续修复：\nError: EPERM: operation not permitted, mkdtemp '/tmp/test'");
  previous.close();
  const codex = path.join(temp, "codex");
  writeFileSync(codex, `#!/usr/bin/env node
const fs = require("node:fs");
const emit = value => console.log(JSON.stringify(value));
require("node:readline").createInterface({input:process.stdin}).on("line", line => {
 const m = JSON.parse(line);
  if (m.method === "project/list") emit({id:m.id,result:{data:[{id:"codex-project",roots:[{path:process.cwd()}]}]}});
  if (m.method === "thread/name/set") emit({id:m.id,result:{}});
 if(m.method === "initialize") emit({id:m.id,result:{}});
 if(m.method === "thread/start") emit({id:m.id,result:{thread:{id:"verification-thread",projectId:m.params.projectId}}});
 if(m.method === "thread/resume") emit({id:m.id,result:{thread:{id:m.params.threadId}}});
 if(m.method === "turn/start") {
  emit({id:m.id,result:{}});
  fs.appendFileSync("repair.txt", "changed\\n");
  emit({method:"item/completed",params:{item:{type:"agentMessage",text:"本轮修复完成"}}});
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
        return new Promise((resolve,reject) => {
          const id = ++seq;
          requests.set(id,{resolve,reject});
          child.send({id,method,params});
        });
      },
      async close() {
        if (!child.connected) return;
        const exited = once(child,"exit");
        child.send({method:"shutdown"});
        await exited;
      },
    };
  }
  t.after(async () => {
    await worker?.close();
    rmSync(temp, { recursive: true, force: true });
  });
  worker = launch();
  const session = async id => (await worker.call("snapshot",{id})).sessions.find(s => s.id === id);
  async function until(id, check) {
    for (let n=0;n<200;n++) {
      const value = await worker.call("snapshot",{id});
      if (check(value, value.sessions.find(s=>s.id === id))) return value;
      await delay(20);
    }
    assert.fail("等待回合结束超时: " + JSON.stringify(await worker.call("snapshot",{id})));
  }
  const old = await session("legacy");
  assert.equal(old.status,"回合结束");
  assert.equal(old.attention,null);
  assert.equal((await worker.call("snapshot",{id:"legacy"})).entries[1].role,"工作台 · 历史自动重修");
  const migrated = new DatabaseSync(path.join(profile,"workbench.sqlite"),{readOnly:true});
  assert.equal(migrated.prepare("SELECT COUNT(*) AS n FROM outbox").get().n,0);
  assert.equal(migrated.prepare("SELECT role FROM entries WHERE seq=2").get().role,"用户");
  migrated.close();
  await worker.call("cliPath",{agent:"codex",file:codex});
  await worker.call("repository",{path:repo});
  const config = {name:"Fixture",repo_path:repo,branch:"main",test_command:"touch SHOULD_NOT_RUN; exit 1"};
  await worker.call("saveProject",{id:"project",config});
  const id = await worker.call("create",{agent:"codex",projectId:"project"});
  const initial = await session(id);
  await worker.call("send",{id,text:"修复这个问题"});
  const result = await until(id,(_,s)=>s.status==="回合结束");
  assert.equal(result.entries.filter(e=>e.role==="用户").length,1);
  assert.equal(result.entries.filter(e=>e.role==="验证失败" || e.role==="验证").length,0);
  assert.equal(result.sessions.find(s=>s.id===id).hasChanges,true);
  assert.equal(require("node:fs").existsSync(path.join(initial.cwd,"SHOULD_NOT_RUN")),false);
  assert.equal(execFileSync("git",["rev-parse","HEAD"],{cwd:initial.cwd,encoding:"utf8"}).trim(),initial.base);
  await delay(150);
  assert.equal((await worker.call("snapshot",{id})).entries.filter(e=>e.role==="用户").length,1);
  await assert.rejects(worker.call("review",{id}), /直接修改模式/);
  await assert.rejects(worker.call("merge",{id}), /直接修改模式/);
  assert.equal((await session(id)).status,"回合结束");
  assert.equal(require("node:fs").readFileSync(path.join(repo,"repair.txt"),"utf8"),"changed\n");
});
