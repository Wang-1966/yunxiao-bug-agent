// Exercise the Electron worker protocol in two separate Node processes.
const { fork, execFileSync } = require("node:child_process");
const { once, EventEmitter } = require("node:events");
const { mkdtempSync, mkdirSync, writeFileSync, readFileSync, realpathSync } = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const assert = require("node:assert/strict");
const { DatabaseSync } = require("node:sqlite");
const { setTimeout: delay } = require("node:timers/promises");

if (process.send) {
  const port = new EventEmitter();
  port.postMessage = value => process.send(value);
  process.on("message", data => port.emit("message", { data }));
  process.parentPort = port;
  require("../worker.cjs");
} else {
  require("node:test").test("桌面重启保留原会话、已输出文字与排队顺序", async t => {
    const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "yx-worker-restart-")));
    const repo = path.join(root, "repo");
    const profile = path.join(root, "profile");
    const protocolLog = path.join(root, "protocol.jsonl");
    mkdirSync(repo);
    mkdirSync(profile);
    const previous = new DatabaseSync(path.join(profile, "workbench.sqlite"));
    previous.exec("CREATE TABLE entries(seq INTEGER PRIMARY KEY, session TEXT, role TEXT, body TEXT); INSERT INTO entries VALUES(1, 'legacy', '工具', 'git status')");
    previous.exec("CREATE TABLE sessions(id TEXT PRIMARY KEY,bug TEXT UNIQUE,data TEXT NOT NULL)");
    previous.prepare("INSERT INTO sessions VALUES(?,?,?)").run("legacy",null,JSON.stringify({id:"legacy",status:"空闲",agent:"codex",permission:"workspace-write",repo,cwd:repo}));
    previous.close();
    const git = (...args) => execFileSync("git", args, { cwd: repo });
    git("init", "-q", "-b", "main");
    git("-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "--allow-empty", "-qm", "base");

    function launch() {
      const child = fork(__filename, [profile], { stdio: ["ignore", "inherit", "inherit", "ipc"],
        env: { ...process.env, WORKER_PROTOCOL_LOG: protocolLog } });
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
        for (const request of requests.values()) request.reject(Error("测试 worker 已退出"));
      });
      t.after(async () => {
        if (child.connected) await shutdown();
      });
      async function shutdown() {
        const exited = once(child, "exit");
        child.send({ method: "shutdown" });
        await exited;
      }
      return { shutdown, call(method, params = {}) {
        return new Promise((resolve, reject) => {
          const id = ++seq;
          requests.set(id, { resolve, reject });
          child.send({ id, method, params });
        });
      } };
    }
    async function until(read, check) {
      for (let i = 0; i < 100; i++) {
        const value = await read();
        if (check(value)) return value;
        await delay(50);
      }
      assert.fail("等待 worker 状态超时");
    }
    const codex = path.join(root, "codex");
    writeFileSync(codex, `#!/usr/bin/env node
const emit = message => console.log(JSON.stringify(message));
require("node:readline").createInterface({input:process.stdin}).on("line", line => {
  const m = JSON.parse(line);
  require("node:fs").appendFileSync(process.env.WORKER_PROTOCOL_LOG, line + "\\n");
  if (m.method === "project/list") emit({id:m.id,result:{data:[{id:"codex-project",roots:[{path:process.cwd()}]}]}});
  if (m.method === "thread/name/set") emit({id:m.id,result:{}});
  if (m.method === "initialize") emit({id:m.id,result:{}});
  if (m.method === "model/list") emit({id:m.id,result:{models:[],data:[
    {id:"gpt-6.1-sol",displayName:"GPT-6.1-sol",isDefault:true,supportedReasoningEfforts:[{reasoningEffort:"low"},{reasoningEffort:"medium"},{reasoningEffort:"high"}]},
    {id:"gpt-6.2-sol",displayName:"GPT-6.2-sol",supportedReasoningEfforts:[{reasoningEffort:"low"},{reasoningEffort:"high"}]}
  ]}});
  if (m.method === "thread/start") emit({id:m.id,result:{thread:{id:"first-thread",projectId:m.params.projectId}}});
  if (m.method === "thread/resume") emit({id:m.id,result:{thread:{id:m.params.threadId,projectId:m.params.projectId}}});
  if (m.method === "turn/start") {
    emit({id:m.id,result:{turn:{id:"turn"}}});
    const text = m.params.input[0].text;
    if (text === "第一条") {
      const completed = item => emit({method:"item/completed",params:{item}});
      completed({type:"commandExecution",command:"rg query",commandActions:[{type:"search"}],aggregatedOutput:"too long ".repeat(10000),status:"failed",exitCode:2});
      completed({type:"commandExecution",command:"ls && cat file",commandActions:[{type:"listFiles"},{type:"read"}],status:"completed"});
      completed({type:"fileChange",changes:[{path:"one.ts",kind:{type:"add"}},{path:"two.ts",kind:{type:"update"}},{path:"three.ts",kind:{type:"delete"}}]});
      completed({type:"fileChange",changes:[{path:"unknown.ts"}]});
      completed({type:"webSearch",query:"search words"});
      completed({type:"mcpToolCall",server:"demo",tool:"lookup",status:"failed",arguments:{private:"hidden"}});
      completed({type:"mcpToolCall",server:"node_repl",tool:"js",status:"failed",result:{content:[{type:"text",text:"fetch failed"},{type:"image",data:"private image"}]}});
      completed({type:"mcpToolCall",server:"demo",tool:"offline",status:"failed",error:{message:"server disconnected"}});
      completed({type:"dynamicToolCall",namespace:"demo",tool:"fetch",status:"completed",success:false,contentItems:[{type:"inputText",text:"DNS failed"}]});
      completed({type:"commandExecution",command:"node assertion.cjs",status:"failed",exitCode:1,aggregatedOutput:"AssertionError"});
      completed({type:"commandExecution",command:"node assertion.cjs",status:"completed",exitCode:0,aggregatedOutput:"PASS"});
      completed({type:"commandExecution",command:"restricted command",status:"declined",exitCode:null});
      emit({method:"item/agentMessage/delta",params:{delta:"已经完成初步检查"}});
    }
    else {
      emit({method:"item/completed",params:{item:{type:"agentMessage",text:"收到："+text}}});
      emit({method:"turn/completed",params:{turn:{status:"completed"}}});
    }
  }
});`, { mode: 0o755 });
    const first = launch();
    assert.deepEqual((await first.call("snapshot", { id: "legacy" })).entries, [{seq:1, role:"工具", body:"git status"}]);
    await first.call("cliPath", { agent: "codex", file: codex });
    await first.call("repository", { path: repo });
    const builtInDefaults = { model: "gpt-6.1-sol", effort: "medium" };
    assert.deepEqual((await first.call("snapshot")).codexDefaults, builtInDefaults);
    const id = await first.call("create", { agent: "codex", repo, projectId: null });
    const created = (await first.call("snapshot")).sessions.find(session => session.id === id);
    assert.equal(created.model, builtInDefaults.model);
    assert.equal(created.effort, builtInDefaults.effort);
    const configuredDefaults = { model: "gpt-6.2-sol", effort: "high" };
    await assert.rejects(first.call("saveCodexDefaults", {model:"",effort:"medium"}), /请选择/);
    await assert.rejects(first.call("saveCodexDefaults", {model:"missing",effort:"high"}), /不可用/);
    await assert.rejects(first.call("saveCodexDefaults", {...configuredDefaults,effort:"medium"}), /不支持/);
    assert.deepEqual((await first.call("snapshot")).codexDefaults, builtInDefaults);
    assert.deepEqual(await first.call("saveCodexDefaults", configuredDefaults), configuredDefaults);
    assert.equal((await first.call("snapshot", { id })).sessions.find(row => row.id === id).permission, "full-access");
    await assert.rejects(first.call("send", { id, text: "无效权限", permission: "typo" }), /权限/);
    await first.call("send", { id, text: "第一条" });
    await until(() => first.call("snapshot", { id }), s => s.live === "已经完成初步检查");
    await first.call("send", { id, text: "第二条" });
    await first.shutdown();
    const second = launch();
    const saved = await second.call("snapshot", { id });
    assert.equal(saved.sessions[0].status, "已暂停");
    assert.deepEqual(saved.codexDefaults, configuredDefaults);
    assert.equal(saved.sessions.find(row => row.id === "legacy").permission, "workspace-write");
    assert.equal(saved.sessions[0].native, "first-thread");
    assert.ok(saved.entries.some(entry => entry.role === "Codex" && entry.body === "已经完成初步检查"));
    const [search, mixed, changes, unknown, web, mcp, fetch, offline, dynamic, assertion, passed, declined] = saved.entries.filter(entry => entry.role === "工具");
    assert.equal(search.tool.kind, "search");
    assert.equal(search.tool.failed, true);
    assert.equal(search.tool.exitCode, 2);
    assert.equal(search.tool.status, "failed");
    assert.equal(search.body, "rg query");
    assert.ok(search.tool.output.startsWith("too long "));
    assert.ok(search.tool.output.length < 10000);
    assert.deepEqual(mixed.tool, {kind:"command", status:"completed"});
    assert.deepEqual(changes.tool, {kind:"files", files:[{path:"one.ts",kind:"add"},{path:"two.ts",kind:"update"},{path:"three.ts",kind:"delete"}]});
    assert.deepEqual(unknown.tool, {kind:"files"});
    assert.equal(unknown.body,"unknown.ts");
    assert.deepEqual(web.tool, {kind:"search"});
    assert.equal(web.body, "search words");
    assert.deepEqual(mcp.tool, {kind:"tool", failed:true, status:"failed"});
    assert.equal(mcp.body, "demo.lookup");
    assert.deepEqual(fetch.tool, {kind:"tool", failed:true, status:"failed", output:"fetch failed"});
    assert.deepEqual(offline.tool, {kind:"tool", failed:true, status:"failed", output:"server disconnected"});
    assert.deepEqual(dynamic.tool, {kind:"tool", failed:true, status:"completed", output:"DNS failed"});
    assert.deepEqual(assertion.tool, {kind:"command", failed:true, status:"failed", exitCode:1, output:"AssertionError"});
    assert.deepEqual(passed.tool, {kind:"command", status:"completed", exitCode:0, output:"PASS"});
    assert.deepEqual(declined.tool, {kind:"command", failed:true, status:"declined"});
    await second.call("send", { id, text: "第三条" });
    const resumed = await until(() => second.call("snapshot", { id }),
      s => s.sessions.find(row => row.id === id).status === "回合结束" && s.entries.some(entry => entry.body === "收到：第三条"));
    assert.deepEqual(resumed.entries.filter(entry => entry.role === "用户").map(entry => entry.body),
      ["第一条", "第二条", "第三条"]);
    assert.equal(resumed.sessions.length, 2);
    assert.equal(resumed.sessions[0].native, "first-thread");
    const permissions = ["workspace-write", "read-only", "ask", "auto-review", "full-access", "ask"];
    for (const permission of permissions) {
      await second.call("send", { id, text: permission, permission });
      await until(() => second.call("snapshot", { id }), s =>
        s.sessions.find(row => row.id === id).status === "回合结束" &&
        s.entries.some(entry => entry.body === "收到：" + permission));
    }
    const setups = readFileSync(protocolLog, "utf8").trim().split("\n").map(JSON.parse)
      .filter(message => ["thread/start", "thread/resume"].includes(message.method));
    assert.deepEqual(setups.map(message => message.method),
      ["thread/start", ...Array(2 + permissions.length).fill("thread/resume")]);
    for (const [index, { params }] of setups.entries()) {
      const permission = ["full-access", "full-access", "full-access", ...permissions][index];
      assert.equal(params.sandbox, permission === "full-access" ? "danger-full-access" : permission === "read-only" ? "read-only" : "workspace-write");
      assert.equal(params.approvalPolicy, ["ask", "auto-review"].includes(permission) ? "on-request" : "never");
      assert.equal(params.approvalsReviewer, permission === "auto-review" ? "auto_review" : "user");
      assert.deepEqual(params.config, { "sandbox_workspace_write.network_access": ["workspace-write", "full-access"].includes(permission) });
    }
    const turns = readFileSync(protocolLog, "utf8").trim().split("\n").map(JSON.parse)
      .filter(message => message.method === "turn/start");
    assert(turns.every(turn => turn.params.model === builtInDefaults.model && turn.params.effort === builtInDefaults.effort),
      "修改全局默认不能覆盖已有会话的明确参数");
    await second.call("repository", { path: repo });
    const configured = await second.call("create", {agent:"codex",repo,projectId:null});
    const configuredSession = (await second.call("snapshot")).sessions.find(session => session.id === configured);
    assert.equal(configuredSession.model, configuredDefaults.model);
    assert.equal(configuredSession.effort, configuredDefaults.effort);
    await second.call("send", {id:configured,text:"使用保存的默认参数"});
    await until(() => second.call("snapshot", {id:configured}), value => value.sessions.find(session => session.id === configured).status === "回合结束");
    const finalTurn = readFileSync(protocolLog, "utf8").trim().split("\n").map(JSON.parse)
      .filter(message => message.method === "turn/start").at(-1);
    assert.equal(finalTurn.params.model, configuredDefaults.model);
    assert.equal(finalTurn.params.effort, configuredDefaults.effort);
    const explicit = await second.call("create", {agent:"codex",repo,projectId:null,model:"gpt-6.1-sol",effort:"low"});
    const explicitSession = (await second.call("snapshot")).sessions.find(session => session.id === explicit);
    assert.equal(explicitSession.model, "gpt-6.1-sol");
    assert.equal(explicitSession.effort, "low");
    const pi = await second.call("create", { agent: "pi", repo, projectId: null });
    const piSession = (await second.call("snapshot", { id: pi })).sessions.find(row => row.id === pi);
    assert.equal(piSession.permission, "workspace-write");
    assert.equal(piSession.model, "");
    assert.equal(piSession.effort, "");
    await assert.rejects(second.call("send", { id: pi, text: "错误模式", permission: "full-access" }), /权限/);
  });
}
