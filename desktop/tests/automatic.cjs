// Simulate the cloud and Pi protocols. The real worker owns SQLite, Git and its message queue.
const { EventEmitter } = require("node:events");
const {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  existsSync,
  realpathSync,
} = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { setTimeout: delay } = require("node:timers/promises");
const { BUG_TASK_INTRO } = require("../bug-message.cjs");
async function test() {
  const temp = realpathSync(
    mkdtempSync(path.join(os.tmpdir(), "yunxiao-automatic-")),
  );
  const repo = path.join(temp, "repo"),
    user = path.join(temp, "user");
  mkdirSync(repo);
  mkdirSync(user);
  const git = (...args) =>
    execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
  process.env.GIT_AUTHOR_NAME = process.env.GIT_COMMITTER_NAME = "Fixture";
  process.env.GIT_AUTHOR_EMAIL = process.env.GIT_COMMITTER_EMAIL =
    "test@example.com";
  git("init", "-q", "-b", "main");
  git("commit", "--allow-empty", "-qm", "base");
  const pi = path.join(temp, "pi");
  writeFileSync(
    pi,
    `#!/usr/bin/env node
const fs=require('fs'),readline=require('readline');
const file=process.argv[process.argv.indexOf('--session')+1];
const planning=process.argv.includes('--tools');
fs.writeFileSync(require('node:path').join(require('node:path').dirname(file),'started'),'yes');
const emit=v=>console.log(JSON.stringify(v));
readline.createInterface({input:process.stdin}).on('line',s=>{
 const m=JSON.parse(s);emit({id:m.id,type:'response',success:true,data:m.type==='get_state'?{sessionId:'pi-session'}:{disposition:'started'}});
 if(m.type==='prompt'){
   fs.appendFileSync(file,'{}\\n');
   if(planning){
     try { fs.writeFileSync('planning-write.txt','must not write'); throw Error('planning sandbox allowed source write'); }
     catch(error){ if(error.code !== 'EPERM' && error.code !== 'EACCES') throw error; }
     emit({type:'message_update',assistantMessageEvent:{type:'text_delta',delta:'方案：检查原因，调整实现并运行验证，请确认后执行。'}});
     emit({type:'message_end',message:{role:'assistant'}});
     setTimeout(()=>emit({type:'agent_settled'}),250);
     return;
   }
   emit({type:'tool_execution_start',toolCallId:'edit-1',toolName:'edit',args:{path:'example.ts',oldText:'sensitive content'}});
   emit({type:'tool_execution_start',toolCallId:'search-2',toolName:'grep',args:{pattern:'query',path:'src'}});
   emit({type:'tool_execution_end',toolCallId:'search-2',isError:false});
   emit({type:'tool_execution_end',toolCallId:'edit-1',isError:true,result:{content:[{type:'text',text:'patch failed'}]}});
   if(!m.message.endsWith('解释验证结果')) fs.appendFileSync('repair.txt','ok\\n');
   emit({type:'message_update',assistantMessageEvent:{type:'text_delta',delta:'完成'}});
   emit({type:'message_end',message:{role:'assistant'}});emit({type:'agent_end'});
   setTimeout(()=>emit({type:'agent_settled'}),250);
 }
});`,
    { mode: 0o755 },
  );
  let bugs = [],
    seq = 0;
  const wait = new Map();
  global.fetch = async (url) =>
    url instanceof URL
      ? new Response("attachment fixture")
      : {
          ok: true,
          json: async () =>
            url.endsWith("/user")
              ? { id: "tester" }
              : url.endsWith("/attachments")
                ? [
                    {
                      id: "file1",
                      name: "info.txt",
                      url: "https://fixture.aliyuncs.com/sample",
                    },
                  ]
                : url.includes("/workitems/") ? bugs.find(b => url.endsWith("/" + b.id)) : bugs,
          headers: new Headers(),
        };
  const firstFetch = global.fetch;
  const port = new EventEmitter();
  process.parentPort = port;
  port.postMessage = (msg) => {
    if (!msg.id) return;
    const p = wait.get(msg.id);
    wait.delete(msg.id);
    if (msg.error) p.reject(Error(msg.error));
    else p.resolve(msg.value);
  };
  process.argv[2] = user;
  require("../worker.cjs");
  function call(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++seq;
      wait.set(id, { resolve, reject });
      port.emit("message", { data: { id, method, params } });
    });
  }
  async function waitForSession(id, status) {
    for (let i = 0; i < 100; i++) {
      const session = (await call("snapshot", { id })).sessions.find(row => row.id === id);
      if (session.status === status) return session;
      await delay(50);
    }
    assert.fail(`会话没有进入${status}：${JSON.stringify((await call("snapshot", { id })).entries)}`);
  }
  async function waitForRepair(id) {
    const session = await waitForSession(id, "回合结束");
    assert.equal(session.planStatus, undefined);
    assert.equal(session.hasChanges, true);
  }
  await call("credential", { token: "fixture" });
  await call("repository", { path: repo });
  const config = { name: "测试项目", repo_path: repo, branch: "main", test_command: "", preview_command: "npm run preview -- --port {port}" };
  assert.deepEqual((await call("branches", { repo })).branches, ["main"]);
  await call("saveProject", { id: "project", config: { ...config, branch: "missing" } });
  assert.equal((await call("projects"))[0].branch, "main");
  await call("saveProject", { id: "project", config });
  assert.equal((await call("projects"))[0].repo_path, repo);
  await call("unbindProject", { id: "project" });
  assert.equal((await call("projects"))[0].repo_path, "");
  await call("saveProject", { id: "project", config });
  await call("defaultAgent", { agent: "pi" });
  assert.equal((await call("snapshot")).defaultAgent, "pi");
  await call("cliPath", { agent: "pi", file: pi });
  await call("configure", {
    repo,
    agent: "pi",
    org: "org",
    project: "project",
    auto: true,
    test: "test -f repair.txt",
  });
  assert.deepEqual(await call("sync"), { total: 0, created: 0 });
  bugs = [
    {
      id: "b1",
      subject: "测试修复",
      categoryId: "Bug",
      assignedTo: { id: "tester" },
    },
  ];
  assert.deepEqual(await call("sync"), { total: 1, created: 1 });
  assert.deepEqual(await call("sync"), { total: 1, created: 0 });
  const { sessions } = await call("snapshot");
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].bugId, "b1");
  assert.equal(sessions[0].bugTitle, "测试修复");
  assert.equal(sessions[0].project, "project");
  assert.equal(sessions[0].preview, undefined);
  assert.equal(sessions[0].cwd, repo);
  assert.equal(sessions[0].workspaceMode, "direct");
  const { id } = sessions[0];
  assert.equal(await call("startBug", { bug: "b1" }), id);
  await assert.rejects(call("startBug", { bug: "b1", projectId: "other" }), /当前云效项目已变化/);
  const first = (await call("snapshot", { id })).entries.find(
    (e) => e.role === "工作台 · 任务交付",
  ).body;
  const file = first.split("\n").at(-1);
  assert.equal(readFileSync(file, "utf8"), "attachment fixture");
  assert.equal(
    (await call("bugDetail", { id: "b1" })).files[0].name,
    "info.txt",
  );
  await waitForRepair(id);
  await call("send", { id, text: "再确认一次" });
  let s;
  for (let i = 0; i < 100; i++) {
    s = (await call("snapshot", { id })).sessions[0];
    if (s.status === "回合结束") break;
    await delay(100);
  }
  assert.equal(
    s.status,
    "回合结束",
    JSON.stringify((await call("snapshot", { id })).entries),
  );
  assert.equal(s.native, "pi-session");
  const piTools = (await call("snapshot", {id})).entries.filter(entry => entry.role === "工具");
  assert.deepEqual(piTools[0].tool, {kind:"edit", failed:true, output:"patch failed"});
  assert.match(piTools[0].body, /edit.*example\.ts/);
  assert.doesNotMatch(piTools[0].body, /sensitive content/);
  assert.deepEqual(piTools[1].tool, {kind:"search"});
  assert.match(piTools[1].body, /query.*src/);
  assert.equal(s.attention, "review");
  await call("send", { id, text: "解释验证结果" });
  assert.equal((await waitForSession(id, "回合结束")).commit, s.commit);
  const originalRepair = readFileSync(path.join(repo, "repair.txt"), "utf8");
  const stopped = await call("create", { agent: "pi", projectId: "project" });
  await call("send", { id: stopped, text: "这次请求刚发送就停止" });
  await call("send", { id: stopped, text: "先排队的请求" });
  await call("stop", { id: stopped });
  const stoppedSession = await waitForSession(stopped, "已暂停");
  assert.equal(readFileSync(path.join(stoppedSession.cwd, "repair.txt"), "utf8"), originalRepair);
  assert.equal(existsSync(path.join(user, "sessions", stopped, "started")), false);
  await call("send", { id: stopped, text: "继续处理" });
  await waitForSession(stopped, "回合结束");
  assert.deepEqual((await call("snapshot", { id: stopped })).entries
    .filter(entry => entry.role === "用户").map(entry => entry.body),
    ["这次请求刚发送就停止", "先排队的请求", "继续处理"]);
  // A request in a different conversation must surface even while reviewing this Pi session.
  const codex = path.join(temp, "codex");
  writeFileSync(codex, `#!/usr/bin/env node
const emit = message => console.log(JSON.stringify(message));
require("node:readline").createInterface({ input: process.stdin }).on("line", line => {
  const m = JSON.parse(line);
  if (!m.method || m.id == null) return;
  emit({ id: m.id, result: m.method === "thread/start" ? { thread: { id: "fixture", projectId: m.params.projectId } } : m.method === "project/list" ? {data:[{id:"fixture-project",roots:[{path:process.cwd()}]}]} : {} });
  if (m.method === "turn/start") {
    emit({ id: 100, method: "item/commandExecution/requestApproval", params: { command: "private command arguments" } });
    emit({ id: 101, method: "item/tool/requestUserInput", params: { questions: [{ id: "target", question: "private question" }] } });
  }
});`, { mode: 0o755 });
  await call("cliPath", { agent: "codex", file: codex });
  const manual = await call("create", { repo, agent: "codex", title: "工位回归" });
  try {
    await call("send", { id: manual, text: "处理问题" });
    let board;
    for (let i = 0; i < 100; i++) {
      board = await call("snapshot", { id });
      if (board.sessions.some(session => session.attention === "approval")) break;
      await delay(50);
    }
    const manualRow = board.sessions.find(session => session.id === manual);
    assert.equal(manualRow.attention, "approval");
    assert.equal(manualRow.status, "运行中");
    assert.equal(manualRow.bugId, null);
    assert.equal(manualRow.project, "project");
    assert.equal(manualRow.preview, undefined);
    assert.equal(board.card, null);
    assert.doesNotMatch(JSON.stringify(board), /private command arguments|private question/);
    await call("respond", { id: manual, request: "100", choice: "拒绝" });
    assert.equal((await call("snapshot")).sessions.find(session => session.id === manual).attention, "question");
    await call("respond", { id: manual, request: "101/0", choice: "main" });
    assert.equal((await call("snapshot")).sessions.find(session => session.id === manual).attention, null);
  } finally {
    await call("stop", { id: manual });
  }
  await assert.rejects(call("merge", { id }), /直接修改模式/);
  assert.equal((await call("snapshot")).sessions.find(session => session.id === id).attention, "review");
  assert.equal(readFileSync(path.join(repo, "repair.txt"), "utf8"), originalRepair + "ok\nok\n");

  // Project choice controls the repository; repairs always use its current branch.
  git("branch", "maintenance", s.base);
  const maintenance = { ...config, branch: "maintenance", test_command: "test -f patch.txt", preview_command: "" };
  await call("saveProject", { id: "maintenance-project", config: maintenance });
  const fromProject = { agent: "codex", projectId: "maintenance-project" };
  const selected = await call("create", { ...fromProject, repo: temp, branch: "main" });
  const row = (await call("snapshot")).sessions.find(session => session.id === selected);
  assert.equal(row.project, fromProject.projectId);
  assert.equal(row.repo, repo);
  assert.equal(row.branch, "main");
  assert.equal(row.test, maintenance.test_command);
  assert.equal(row.preview, undefined);
  assert.equal(row.base, s.base);
  assert.equal(git("-C", row.cwd, "rev-parse", "HEAD"), s.base);
  assert.equal(git("branch", "--show-current"), "main");
  writeFileSync(path.join(row.cwd, "patch.txt"), "fixed");
  await assert.rejects(call("review", {id:selected}), /直接修改模式/);
  git("branch", "-d", maintenance.branch);
  assert.ok(await call("create", fromProject), "配置的旧分支已删除时仍使用仓库当前分支");
  await call("unbindProject", { id: fromProject.projectId });
  await assert.rejects(call("create", { ...fromProject, repo }), /绑定本地仓库/);
  await assert.rejects(call("create", { ...fromProject, projectId: "missing", repo }), /项目已不存在/);

  // A configured failing test must not run or generate another Agent turn.
  git("branch", "retry-base", s.base);
  const retryConfig = { ...config, branch: "retry-base", test_command: 'test "$(wc -l < repair.txt)" -eq 2 || { echo "need two lines"; exit 1; }' };
  await call("saveProject", { id: "retry", config: retryConfig });
  const retry = await call("create", { agent: "pi", projectId: "retry" });
  await call("send", { id: retry, text: "尝试修复" });
  const verifiedRetry = await waitForSession(retry, "回合结束");
  const retryLog = (await call("snapshot", { id: retry })).entries;
  assert.equal(retryLog.filter(entry => entry.role === "验证失败").length, 0);
  assert.equal(retryLog.filter(entry => entry.role === "验证").length, 0);
  assert.equal(retryLog.filter(entry => entry.role === "用户").length, 1);
  assert.equal(verifiedRetry.native, "pi-session");

  const local = await call("create", { repo, projectId: null, agent: "codex" });
  const localRow = (await call("snapshot")).sessions.find(session => session.id === local);
  assert.equal(localRow.project, null);
  assert.equal(localRow.test, "");
  assert.equal(localRow.preview, undefined);
  await assert.rejects(call("preview", { id: local }), /is not a function/);
  await assert.rejects(call("review",{id:local}), /直接修改模式/);

  await call("configure", {
    repo,
    agent: "pi",
    org: "org",
    project: "project",
    test: "test -f repair.txt",
    auto: false,
  });
  bugs.push({ ...bugs[0], id: "b2", description: "manual description" });
  await call("sync");
  await call("saveNote", { id: "b2", note: "manual note" });
  const [one, two] = await Promise.all([
    call("startBug", { bug: "b2" }),
    call("startBug", { bug: "b2" }),
  ]);
  assert.equal(one, two);
  const msg = (await call("snapshot", { id: one })).entries[0].body;
  assert.match(msg, /manual description/);
  assert.match(msg, /manual note/);
  await call("configure", { repo: "", org: "org", project: "unbound", agent: "pi", auto: false });
  assert.deepEqual((await call("snapshot")).bugs, []);
  await call("configure", { repo: "", org: "org", project: "*", agent: "pi", auto: false });
  const secondRepo = path.join(temp, "service");
  mkdirSync(secondRepo);
  git("-C", secondRepo, "init", "-q", "-b", "release");
  git("-C", secondRepo, "commit", "--allow-empty", "-qm", "service");
  await call("repository", { path: secondRepo });
  await call("saveProject", { id: "service", config: { ...config, name: "服务项目", repo_path: secondRepo, branch: "release" } });
  let invalid = false, offline = false, onPageTwo = false, reassigned = true;
  const snapshotBug = { ...bugs[0], id: "scoped", subject: "跨项目", space: { id: "service", name: "服务项目" }, description: "" };
  const lost = { ...bugs[0], id: "open", space: { id: "unbound", name: "未绑定项目" } };
  const response = (data, headers = {}) => ({ ok: true, headers: new Headers(headers), json: async () => data });
  global.fetch = async (url, options) => {
    const query = options.body && JSON.parse(options.body);
    if (url.endsWith("/user")) return response({ id: "tester" });
    if (url.endsWith("/projects:search")) return query.page === 1
      ? response([{ id: "service", name: "服务项目" }], { "x-next-page": "2" })
      : response([{ id: "project" }, { id: "unbound" }]);
    if (url.endsWith("/workitems:search")) {
      assert.notEqual(query.spaceId, "*");
      if (query.spaceId === "service") {
        if (query.page === 1) return response([snapshotBug], { "x-total-pages": "2" });
        onPageTwo = true;
        return response([]);
      }
      if (query.spaceId === "unbound") return response([invalid ? { ...lost, categoryId: "Task" } : lost]);
      return response([bugs[0]]); // Previously imported b2 has been reassigned.
    }
    if (url.endsWith("/attachments")) return response([]);
    if (url.endsWith("/b2")) return response({ ...bugs[1], assignedTo: reassigned ? { id: "another", name: "其他人" } : { id: "tester" } });
    if (url.endsWith("/scoped")) {
      if (offline) throw Error("fixture offline");
      return response({ ...snapshotBug, description: JSON.stringify({ htmlValue: "<p>完整复现信息</p>" }) });
    }
    throw Error("unexpected fixture URL");
  };
  const organizationFetch = global.fetch;
  invalid = true;
  await assert.rejects(call("sync"), /不匹配/);
  assert(!(await call("snapshot")).bugs.some(b => b.id === "scoped"));
  invalid = false;
  await call("sync");
  const all = await call("snapshot");
  assert.equal(all.tokenConfigured, true);
  assert(onPageTwo);
  assert(!all.projects.some(row => row.project_id === "*"));
  assert.equal(all.bugs.length, 3);
  assert.equal(all.bugs.find(b => b.id === "scoped").projectId, "service");
  assert(!all.bugs.some(b => b.id === "b2"));
  assert.equal((await call("bugDetail", { id: "b2" })).assignee, "其他人");
  assert(all.sessions.some(session => session.id === one));
  assert.equal(all.projects.find(row => row.project_id === "project").bug_count, 1);
  assert.equal(all.projects.find(row => row.project_id === "unbound").bug_count, 1);
  reassigned = false;
  await call("sync");
  assert((await call("snapshot")).bugs.some(b => b.id === "b2"));
  reassigned = true;
  await call("sync");
  assert(!(await call("snapshot")).bugs.some(b => b.id === "b2"));
  await assert.rejects(call("startBug", { bug: "open" }), /绑定/);
  await assert.rejects(call("startBug", { bug: "scoped", projectId: "project" }), /项目已变化/);
  assert.equal((await call("bugDetail", { id: "scoped" })).description, "<p>完整复现信息</p>");
  await call("sync"); // List search only returns a summary.
  offline = true;
  const cached = await call("bugDetail", { id: "scoped" });
  assert.equal(cached.description, "<p>完整复现信息</p>");
  assert.match(cached.warning, /本地信息/);
  offline = false;
  const imported = new (require("node:sqlite").DatabaseSync)(path.join(user, "workbench.sqlite"));
  imported.prepare("INSERT INTO bug_supplements VALUES(?,?,?,?)").run("scoped", "{}", 1, "2026-01-01");
  imported.prepare("INSERT INTO bug_supplement_images VALUES(?,?,?,?,?)").run("scoped", 0, "fixture.png", "image/png", Buffer.from("fixture"));
  imported.close();
  await call("saveNote", { id: "scoped", note: "补充复现" });
  const supplement = (await call("bugDetail", { id: "scoped" })).supplement;
  assert.equal(supplement.revision, 2);
  assert.equal(supplement.document, null);
  assert.equal(supplement.images[0].dataUrl, "data:image/png;base64,Zml4dHVyZQ==");
  const scoped = await call("startBug", { bug: "scoped", projectId: "service" });
  const chat = await call("snapshot", { id: scoped });
  const target = chat.sessions.find(row => row.id === scoped);
  assert.equal(target.project, "service");
  assert.equal(target.repo, secondRepo);
  assert.equal(target.branch, "release");
  const prompt = chat.entries[0].body;
  assert.match(prompt, /完整复现信息/);
  assert.doesNotMatch(prompt, /<\/?p>/);
  assert.match(prompt, /补充复现/);
  assert.equal(readFileSync(prompt.split("\n").at(-1), "utf8"), "fixture");
  assert.equal(target.bugDescriptionFormat, "text");
  await waitForRepair(scoped);
  await waitForRepair(one);
  await waitForSession(scoped, "回合结束");
  const historyDb = new (require("node:sqlite").DatabaseSync)(path.join(user, "workbench.sqlite"));
  assert.equal(historyDb.prepare("SELECT body FROM entries WHERE seq=?").get(chat.entries[0].seq).body, prompt);
  const legacyPrompt = prompt;
  const legacy = legacyPrompt.replace("完整复现信息", "<article><p>完整复现信息</p></article>");
  historyDb.prepare("UPDATE entries SET role='用户',body=? WHERE seq=?").run(legacy, chat.entries[0].seq);
  historyDb.prepare("UPDATE sessions SET data=json_remove(data,'$.bugDescriptionFormat') WHERE id=?").run(scoped);
  const history = await call("snapshot", { id: scoped });
  assert.equal(history.entries[0].body, legacyPrompt);
  assert.equal(historyDb.prepare("SELECT body FROM entries WHERE seq=?").get(chat.entries[0].seq).body, legacy);
  historyDb.close();
  await waitForSession(one, "回合结束");
  await waitForSession(scoped, "回合结束");
  await call("configure", { repo, agent: "pi", org: "org", project: "project", auto: true, test: config.test_command });
  global.fetch = firstFetch;
  await call("sync");
  const failedLaunch = { ...bugs[0], id: "missing-attachment" };
  const ready = { ...bugs[0], id: "ready" };
  bugs.push(failedLaunch, ready);
  global.fetch = async (url, options) => {
    if (typeof url === "string" && url.endsWith("/missing-attachment/attachments"))
      throw Error("附件暂时不可读");
    return firstFetch(url, options);
  };
  await assert.rejects(call("sync"), /附件暂时不可读/);
  const started = (await call("snapshot")).sessions.find(row => row.bugId === ready.id);
  assert.ok(started, "一个 Bug 启动失败时其他已就绪任务仍应派发");
  await waitForRepair(started.id);
  await waitForSession(started.id, "回合结束");
  assert.equal((await call("snapshot")).sessions.some(row => row.bugId === failedLaunch.id), false);
  global.fetch = firstFetch;
  await call("sync");
  const recovered = (await call("snapshot")).sessions.find(row => row.bugId === failedLaunch.id);
  await waitForRepair(recovered.id);
  await waitForSession(recovered.id, "回合结束");
  await call("configure", { repo, agent: "pi", org: "org", project: "project", auto: false, test: config.test_command });
  const reopenedDb = new (require("node:sqlite").DatabaseSync)(path.join(user, "workbench.sqlite"));
  reopenedDb.prepare("UPDATE sessions SET data=json_set(data,'$.status','已合并') WHERE id=?").run(id);
  reopenedDb.prepare("INSERT INTO bug_import_fields(id,webStatus,resolvedAt) VALUES(?,?,?)")
    .run("b1", "resolved", "2026-01-01");
  bugs[0].status = { displayName: "再次打开", nameEn: "Reopened" };
  await call("sync");
  const reopenedSnapshot = await call("snapshot");
  const reopenedBug = reopenedSnapshot.bugs.find(bug => bug.id === "b1");
  assert.equal(reopenedBug.webStatus, "pending");
  assert.equal(reopenedBug.resolvedAt, null);
  assert.equal(reopenedBug.sessionId, null);
  assert.equal(reopenedSnapshot.sessions.find(session => session.id === id).bugId, "b1");
  assert.equal(reopenedSnapshot.sessions.find(session => session.id === id).status, "已合并");
  assert.equal(reopenedDb.prepare("SELECT webStatus FROM bug_import_fields WHERE id='b1'").get().webStatus, "pending");
  const nextRepair = await call("startBug", { bug: "b1" });
  assert.notEqual(nextRepair, id);
  await call("stop", { id: nextRepair });
  await waitForSession(nextRepair, "已暂停");
  await call("sync");
  assert.equal((await call("snapshot")).bugs.find(bug => bug.id === "b1").sessionId, nextRepair);
  const padConfig = {
    repo_path: secondRepo, name: "老师端 PAD", branch: "release",
    test_command: 'test -s repair.txt && test "$(git log -1 --format=%s)" = service',
    preview_command: "",
  };
  const changeTargets = repos => call("saveRepairRepos", { id: "project", repos });
  await changeTargets([padConfig]);
  await assert.rejects(changeTargets([{ ...padConfig, repo_path: repo, branch: "main" }]), /重复/);
  await assert.rejects(changeTargets([padConfig, padConfig]), /重复/);
  await assert.rejects(changeTargets([{ ...padConfig, repo_path: temp }]), /请选择本机仓库/);
  await changeTargets([{ ...padConfig, branch: "missing" }]);
  await call("saveProject", { id: "project", config });
  assert.deepEqual((await call("projects")).find(row => row.project_id === "project").repair_repos, [padConfig]);
  await assert.rejects(call("saveProject", { id: "project", config: { ...config, ...padConfig } }), /重复/);

  const primaryHead = git("rev-parse", "HEAD");
  const primaryTrees = git("worktree", "list", "--porcelain");
  await call("configure", { repo, agent: "pi", org: "org", project: "project", auto: true, test: config.test_command });
  await call("sync");
  const padBug = { ...bugs[0], id: "pad-bug", subject: "老师端功能异常" };
  bugs.push(padBug);
  await call("sync");
  assert.equal((await call("snapshot")).bugs.find(b => b.id === padBug.id).sessionId, null);
  await assert.rejects(call("startBug", { bug: padBug.id }), /选择.*修复仓库/);
  await assert.rejects(call("startBug", { bug: padBug.id, repairRepo: temp }), /修复仓库/);
  const startPad = () => call("startBug", { bug: padBug.id, projectId: "project", repairRepo: secondRepo });
  const startup = startPad();
  await assert.rejects(call("startBug", { bug: padBug.id, repairRepo: repo }), /其他修复仓库/);
  const padTask = await startup;
  assert.equal(await startPad(), padTask);
  await assert.rejects(call("startBug", { bug: padBug.id, repairRepo: repo }), /其他修复仓库/);
  await waitForRepair(padTask);
  const fixedPad = await waitForSession(padTask, "回合结束");
  assert.equal(fixedPad.repo, secondRepo);
  assert.equal(fixedPad.branch, padConfig.branch);
  assert.equal(fixedPad.project, "project");
  assert.equal(fixedPad.test, padConfig.test_command);
  assert.equal(fixedPad.preview, undefined);
  assert.equal(fixedPad.base, git("-C", secondRepo, "rev-parse", "release"));
  await assert.rejects(call("merge", {id:padTask}), /直接修改模式/);
  assert.equal(git("-C", secondRepo, "rev-parse", "release"), git("-C",fixedPad.cwd,"rev-parse","HEAD"));
  assert.equal(git("rev-parse", "HEAD"), primaryHead);
  assert.equal(git("worktree", "list", "--porcelain"), primaryTrees);
  await call("unbindProject", { id: "project" });
  const onlyPad = await call("create", { agent: "pi", projectId: "project" });
  assert.equal((await call("snapshot")).sessions.find(row => row.id === onlyPad).repo, secondRepo);
  await call("saveProject", { id: "project", config });
  await changeTargets([]);
  const changingBug = { ...padBug, id: "changing-target" };
  bugs.push(changingBug);
  let markAttachmentRequested, releaseAttachment;
  const attachmentRequested = new Promise(resolve => { markAttachmentRequested = resolve; });
  const attachmentGate = new Promise(resolve => { releaseAttachment = resolve; });
  global.fetch = async (url, options) => {
    if (typeof url === "string" && url.endsWith("/changing-target/attachments")) {
      markAttachmentRequested();
      await attachmentGate;
    }
    return firstFetch(url, options);
  };
  const changingSync = call("sync");
  await attachmentRequested;
  try {
    await changeTargets([padConfig]);
  } finally {
    releaseAttachment();
  }
  await changingSync;
  assert.equal((await call("snapshot")).bugs.find(b => b.id === changingBug.id).sessionId, null);
  assert.equal(git("worktree", "list", "--porcelain"), primaryTrees);

  const serviceBugs = [snapshotBug];
  global.fetch = async (url, options) => {
    if (typeof url === "string" && url.endsWith("/workitems:search")) {
      const { spaceId } = JSON.parse(options.body);
      if (spaceId === "project") return response(bugs);
      if (spaceId === "service") return response(serviceBugs);
    }
    if (typeof url === "string" && url.endsWith("/service-auto")) return response(serviceBugs[1]);
    return organizationFetch(url, options);
  };
  await call("configure", { org: "org", project: "*", agent: "pi", auto: true });
  await call("sync");
  bugs.push({ ...padBug, id: "awaiting-choice" });
  serviceBugs.push({ ...snapshotBug, id: "service-auto" });
  await call("sync");
  const mixed = (await call("snapshot")).bugs;
  assert.equal(mixed.find(b => b.id === "awaiting-choice").sessionId, null);
  await waitForRepair(mixed.find(b => b.id === "service-auto").sessionId);
  await waitForSession(mixed.find(b => b.id === "service-auto").sessionId, "回合结束");
  assert.equal(git("worktree", "list", "--porcelain"), primaryTrees);
  // Two new Bugs in the same checkout must not lose the second dispatch while the first holds the lock.
  serviceBugs.push({ ...snapshotBug, id: "service-busy-one" }, { ...snapshotBug, id: "service-busy-two" });
  const fetchBeforeBusy = global.fetch;
  global.fetch = async (url, options) => {
    if (typeof url === "string" && /\/service-busy-(one|two)$/.test(url))
      return response(serviceBugs.find(bug => url.endsWith("/" + bug.id)));
    return fetchBeforeBusy(url, options);
  };
  await call("sync");
  const busy = (await call("snapshot")).bugs;
  assert.ok(busy.find(bug => bug.id === "service-busy-one").sessionId);
  assert.equal(busy.find(bug => bug.id === "service-busy-two").sessionId, null);
  assert.equal(reopenedDb.prepare("SELECT queued FROM bugs WHERE id='service-busy-two'").get().queued, 1);
  await waitForSession(busy.find(bug => bug.id === "service-busy-one").sessionId, "回合结束");
  await call("sync");
  const delayedId = (await call("snapshot")).bugs.find(bug => bug.id === "service-busy-two").sessionId;
  assert.ok(delayedId);
  await waitForSession(delayedId, "回合结束");
  assert.equal(git("worktree", "list", "--porcelain"), primaryTrees);
  reopenedDb.close();
  console.log(
    "PASS auto dispatch, repository selection, local branches, preserved changes, organization scope, hydrated bug content and migrated supplements",
  );
}
test().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
