// Run with PLAYWRIGHT_MODULE and ELECTRON_BINARY pointing at the local browser test tools.
const { _electron } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
async function main() {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "yunxiao-chat-"));
  const repo = path.join(temp, "workbench");
  fs.mkdirSync(repo);
  const git = (...args) =>
    execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
  git("init", "-q", "-b", "main");
  git(
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.com",
    "commit",
    "--allow-empty",
    "-qm",
    "base",
  );
  git("switch", "-qc", "release");
  git("-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "--allow-empty", "-qm", "release base");
  const releaseBase = git("rev-parse", "HEAD");
  git("switch", "-q", "main");
  const bin = path.join(temp, "bin");
  fs.mkdirSync(bin);
  // Protocol fixture requests approval, then writes a tracked change in the session worktree.
  fs.writeFileSync(
    path.join(bin, "codex"),
    `#!/usr/bin/env node
const fs=require('fs'), readline=require('readline');
const emit=v=>console.log(JSON.stringify(v));
let turn;
readline.createInterface({input:process.stdin}).on('line',s=>{
 const m=JSON.parse(s);
 if(m.id===900 && m.result){if(m.result.decision!=='accept')process.exit(1);fs.writeFileSync('marker','verified');emit({method:'item/completed',params:{item:{type:'agentMessage',text:'修改已完成'}}});emit({method:'turn/completed',params:{turn:{id:turn,status:'completed'}}});return;}
 if(!m.method||m.id==null)return;
 const result=m.method==='model/list'?{data:[{id:'sample',isDefault:true,supportedReasoningEfforts:[{reasoningEffort:'high'}]}]}:m.method==='project/list'?{data:[],nextCursor:null}:m.method==='project/create'?{project:{id:'fixture-project'}}:m.method==='thread/start'?{thread:{id:'fixture-thread',projectId:m.params.projectId}}:m.method.startsWith('thread/')?{thread:{id:'fixture-thread'}}:{};
 emit({id:m.id,result});
 if(m.method==='turn/start'){turn='one';emit({id:900,method:'item/commandExecution/requestApproval',params:{command:'write marker'}});}
});`,
    { mode: 0o755 },
  );
  let app;
  try {
    const launch = async () =>
      _electron.launch({
        executablePath: process.env.ELECTRON_BINARY,
        args: [
          ...(process.env.PACKAGED_APP ? [] : [path.resolve(__dirname, "..")]),
          "--user-data-dir=" + path.join(temp, "profile"),
        ],
        env: {
          ...process.env,
          PATH: bin + path.delimiter + process.env.PATH,
          GIT_AUTHOR_NAME: "Test",
          GIT_AUTHOR_EMAIL: "test@example.com",
          GIT_COMMITTER_NAME: "Test",
          GIT_COMMITTER_EMAIL: "test@example.com",
        },
      });
    app = await launch();
    let page = await app.firstWindow();
    page.setDefaultTimeout(20000);
    await app.evaluate(({ dialog }, dir) => {
      dialog.repositorySelections = 0;
      dialog.showOpenDialog = async () => {
        dialog.repositorySelections++;
        return { canceled: false, filePaths: [dir] };
      };
    }, repo);
    await page.getByText("悬赏池总 Bug 数").waitFor();
    assert.equal(await page.locator(".metric").count(),4);
    assert.equal(await page.locator(".app-sidebar").evaluate(el=>el.getBoundingClientRect().width),56);
    if(process.env.DASHBOARD_SCREENSHOT)await page.screenshot({path:process.env.DASHBOARD_SCREENSHOT});
    if (process.env.NEW_CHAT_SCREENSHOT) {
      await page.evaluate(() => localStorage.setItem("yunxiao_ui_accent_color", "clay"));
      await page.emulateMedia({ colorScheme: "light" });
      await page.reload();
    }
    const board = page.getByRole("menuitem", { name: "Agent 工位实况" });
    const newChat = page.getByRole("button", { name: "新建对话" });
    const selectProject = page.getByRole("combobox", { name: "选择项目" });
    const message = page.getByLabel("消息", { exact: true });
    await page.getByRole("menuitem", { name: "Bug 悬赏榜" }).click();
    await page.getByRole("button", { name: "从云效同步" }).click();
    await page.getByRole("heading", { name: "云效连接" }).waitFor();
    assert.equal(await page.getByRole("tab", { name: "云效配置" }).getAttribute("aria-selected"), "true");
    await board.click();
    await page.getByRole("heading", { name: "开始第一个修复会话" }).waitFor();
    await newChat.click();
    await message.fill("检查工作项目");
    assert(await page.getByRole("button", { name: "发送", exact: true }).isDisabled());
    await selectProject.click();
    await page.getByText("管理项目", { exact: true }).click();
    await page.getByRole("button", { name: "添加项目" }).waitFor();
    await page.getByRole("button", { name: "返回新建对话" }).click();
    assert.equal(await message.inputValue(), "检查工作项目");
    await selectProject.click();
    await page.getByText("选择本机仓库", { exact: true }).click();
    await page.getByText("workbench", { exact: true }).waitFor();
    await page.evaluate(async (repo) => {
      await window.workbench.saveProject({
        id: "test", config: { name: "云效工作台", repo_path: repo, branch: "main", test_command: "false" },
      });
      await window.workbench.saveProject({
        id: "ops", config: { name: "运营控制台", repo_path: repo, branch: "release", test_command: "test -f marker" },
      });
      await window.workbench.configure({
        repo, agent: "codex", org: "test", project: "test", test: "false", auto: false,
      });
    }, fs.realpathSync(repo));
    await board.click();
    await newChat.click();
    await page.getByText("云效工作台", { exact: true }).waitFor();
    const draft = "修复任务列表返回后丢失筛选条件的问题";
    await message.fill(draft);
    await page.getByText("云效工作台", { exact: true }).click();
    await selectProject.fill("运营控制台");
    await page.getByRole("option", { name: /运营控制台/ }).waitFor();
    await selectProject.press("Enter");
    assert.equal(await message.inputValue(), draft);
    await page.locator(".conversation-branch").getByText("release", { exact: true }).waitFor();
    if (process.env.NEW_CHAT_SCREENSHOT) {
      await page.screenshot({ path: process.env.NEW_CHAT_SCREENSHOT, animations: "disabled" });
    }
    await page.getByRole("button", { name: "对话设置" }).click();
    await page.getByRole("combobox", { name: "模型", exact: true }).press("ArrowDown");
    await page.locator(".ant-select-item-option").filter({ hasText: /^sample$/ }).click();
    await page.getByRole("combobox", { name: "思考程度", exact: true }).press("ArrowDown");
    await page.locator(".ant-select-item-option").filter({ hasText: /^高$/ }).click();
    await page.getByRole("combobox", { name: "权限", exact: true }).press("ArrowDown");
    await page.locator(".ant-select-item-option").filter({ hasText: /^请求审批$/ }).click();
    await page.getByRole("button", { name: "对话设置" }).click();
    await page.getByRole("button", { name: "发送", exact: true }).click();
    await page.getByText("本次允许", { exact: true }).waitFor();
    await board.click();
    const pending = page.getByRole("region", { name: "待我处理" });
    const list = page.getByRole("region", { name: "全部会话" });
    await list.getByText("待授权", { exact: true }).waitFor();
    await list.getByText("Codex", { exact: true }).waitFor();
    await pending.getByRole("button", { name: /查看请求/ }).click();
    await page.getByText("本次允许", { exact: true }).click();
    await page.getByText("验收并合并").waitFor();
    await board.click();
    await pending.getByRole("button", { name: /去验收/ }).waitFor();
    assert(!fs.existsSync(path.join(repo, "marker")));
    const before = await page.evaluate(() => window.workbench.snapshot({}));
    const [session] = before.sessions;
    assert.equal(before.sessions.length, 1);
    assert.equal(session.native, "fixture-thread");
    assert.equal(session.project, "ops");
    assert.equal(session.branch, "release");
    assert.equal(session.base, releaseBase);
    assert.equal(session.repo, fs.realpathSync(repo));
    assert.equal(session.test, "test -f marker");
    assert.equal(session.model, "sample");
    assert.equal(session.effort, "high");
    assert.equal(session.permission, "ask");
    assert.equal(await app.evaluate(({ dialog }) => dialog.repositorySelections), 1);
    git("switch", "-q", "release");
    await page.evaluate(repo => window.workbench.configure({
      repo, agent: "codex", org: "test", project: "ops", test: "test -f marker", auto: false,
    }), session.repo);
    const dbPath = await app.evaluate(({ app }) => app.getPath("userData"));
    const database = new (require("node:sqlite").DatabaseSync)(
      path.join(dbPath, "workbench.sqlite"),
    );
    database
      .prepare("INSERT INTO bugs(id,project,title,description,queued) VALUES(?,?,?,?,?)")
      .run("fixture-bug", "test/ops", "支付失败", "<p>页面提示失败</p>", 0);
    database
      .prepare(
        "INSERT INTO bug_details(id,status,priority,assignee,note) VALUES(?,?,?,?,?)",
      )
      .run("fixture-bug", "处理中", "高", "测试用户", "复现说明");
    database
      .prepare("UPDATE sessions SET bug=? WHERE id=?")
      .run("fixture-bug", before.sessions[0].id);
    const longNote = "复现步骤\n".repeat(3100);
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/Zj8AAAAASUVORK5CYII=", "base64");
    database.prepare("INSERT INTO bugs(id,project,title,description,queued) VALUES(?,?,?,?,?)")
      .run("fixture-import", "test/ops", "导入的截图缺陷", "", 0);
    database.prepare("INSERT INTO bug_details(id,status,note) VALUES(?,?,?)")
      .run("fixture-import", "待确认", longNote);
    database.prepare("INSERT INTO bug_supplements(id,revision) VALUES(?,?)").run("fixture-import", 1);
    database.prepare("INSERT INTO bug_supplement_images VALUES(?,?,?,?,?)")
      .run("fixture-import", 0, "capture.png", "image/png", png);
    database.exec(`INSERT INTO bugs(id,project,title,description,queued) VALUES('fixture-reopened','test/ops','再次打开的缺陷','',0);
      INSERT INTO bug_details(id,status) VALUES('fixture-reopened','再次打开');
      INSERT INTO bug_import_fields(id,webStatus,resolvedAt) VALUES('fixture-reopened','resolved','2026-01-01');
      INSERT INTO bugs(id,project,title,description,queued) VALUES('fixture-resolved','test/ops','真正已解决的缺陷','',0);
      INSERT INTO bug_details(id,status) VALUES('fixture-resolved','处理中');
      INSERT INTO bug_import_fields(id,webStatus) VALUES('fixture-resolved','resolved');`);
    database.close();
    await app.close();
    app = await launch();
    page = await app.firstWindow();
    await page.getByRole("menuitem", { name: "Agent 工位实况" }).click();
    await page.getByRole("button", { name: "新建对话" }).click();
    const composer = page.getByRole("textbox", { name: "消息", exact: true });
    await composer.fill(draft);
    await page.getByRole("button", { name: "关联云效 Bug" }).click();
    const picker = page.getByRole("dialog");
    const searchBug = picker.getByRole("textbox", { name: "搜索 Bug" });
    await searchBug.fill("fixture-import");
    await searchBug.press("ArrowDown");
    await picker.getByRole("button", { name: /导入的截图缺陷/ }).press("Enter");
    await picker.waitFor({ state: "hidden" });
    assert.equal(await composer.inputValue(), draft);
    await page.getByRole("button", { name: "更换 Bug" }).click();
    await picker.getByRole("button", { name: /支付失败.*打开原对话/ }).click();
    await page.getByText("验收并合并").waitFor();
    await page.getByRole("menuitem", { name: "Bug 悬赏榜" }).click();
    const reopened = page.getByRole("row").filter({ hasText: "再次打开的缺陷" });
    await reopened.getByText("待处理", { exact: true }).waitFor();
    assert(await reopened.getByRole("button", { name: "修复", exact: true }).isEnabled());
    const resolved = page.getByRole("row").filter({ hasText: "真正已解决的缺陷" });
    await resolved.locator(".repair-status-resolved").waitFor();
    assert.equal(await resolved.locator(".repair-status-resolved svg").count(), 1);
    const syncButton = page.getByRole("button", { name: "从云效同步" });
    await syncButton.click();
    await page.getByText(/同步失败.*配置云效凭据/).waitFor();
    await app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler("workbench:sync");
      ipcMain.handle("workbench:sync", async event => {
        event.sender.send("workbench:update", { syncProgress: "正在同步项目 2/3 · 测试项目" });
        await new Promise(resolve => setTimeout(resolve, 500));
        event.sender.send("workbench:update", { syncProgress: "" });
        return { total: 2, created: 0 };
      });
    });
    await syncButton.click();
    await page.getByRole("button", { name: "正在同步…" }).waitFor();
    await page.getByRole("status").filter({ hasText: "正在同步项目 2/3 · 测试项目" }).waitFor();
    await page.getByRole("status").filter({ hasText: "同步完成，已核对 2 条 Bug，没有新增" }).waitFor();
    const listSearch = page.getByLabel("搜索 Bug");
    await listSearch.fill("导入");
    await listSearch.press("Enter");
    await page.getByRole("link", { name: "导入的截图缺陷" }).click();
    const drawer = page.getByRole("dialog", { name: "Bug 详情" });
    await drawer.waitFor();
    const bounds = await drawer.boundingBox();
    const content = await page.locator("#main-content").boundingBox();
    assert(bounds && content && bounds.y >= content.y, "Bug 抽屉必须位于顶部导航下方");
    const notes = page.getByRole("textbox", { name: "补充说明" });
    assert.equal(await notes.inputValue(), longNote);
    await page.locator(".ant-image").filter({ has: page.getByRole("img", { name: "补充截图 1" }) }).click();
    await page.locator(".ant-image-preview-img").waitFor();
    await page.waitForFunction(() => document.activeElement?.closest(".ant-image-preview-wrap"));
    await page.keyboard.press("Escape");
    await page.locator(".ant-image-preview-img").waitFor({ state: "hidden" });
    await notes.fill("已补充复现步骤");
    await page.getByRole("button", { name: "保存说明" }).click();
    await page.getByRole("button", { name: "已保存" }).waitFor();
    const reloaded = await page.evaluate(() => window.workbench.bugDetail({ id: "fixture-import" }));
    assert.equal(reloaded.note, "已补充复现步骤");
    assert.equal(reloaded.supplement.images[0].dataUrl, "data:image/png;base64," + png.toString("base64"));
    await app.evaluate(({ shell }) => {
      shell.openExternal = async url => { globalThis.lastBugUrl = url; };
    });
    await page.getByRole("button", { name: /在浏览器查看云效原单/ }).click();
    assert.equal(await app.evaluate(() => globalThis.lastBugUrl), "https://devops.aliyun.com/projex/project/ops/bug/fixture-import");
    await assert.rejects(page.evaluate(() => window.workbench.openBugSource({ projectId: "..", id: "fixture-import" })), /工作项地址无效/);
    await notes.fill("尚未保存的补充");
    await notes.press("Escape");
    await page.getByRole("button", { name: "继续编辑" }).click();
    assert.equal(await notes.inputValue(), "尚未保存的补充");
    await notes.press("Escape");
    await page.getByRole("button", { name: "丢弃并离开" }).click();
    await drawer.waitFor({ state: "hidden" });
    assert.equal(await listSearch.inputValue(), "导入");
    await page.getByLabel("搜索 Bug").fill("支付");
    await page.getByLabel("搜索 Bug").press("Enter");
    await page.getByRole("link", { name: "支付失败" }).click();
    await page.getByText("页面提示失败").waitFor();
    await page.getByText("复现说明").waitFor();
    await page.getByRole("button", { name: "打开原对话" }).click();
    assert.equal(
      (await page.evaluate(() => window.workbench.snapshot({}))).sessions
        .length,
      1,
    );
    await page.getByText("验收并合并").click();
    await page.getByRole("button",{name:"全部对话"}).click();
    await page.getByText("已合并",{exact:true}).waitFor();
    assert.equal(
      fs.readFileSync(path.join(repo, "marker"), "utf8"),
      "verified",
    );
    console.log(
      "PASS Electron standalone repository selection, configured project and branch, draft, approval, restart and exact-commit merge",
    );
  } finally {
    await app?.close();
    fs.rmSync(temp, { recursive: true, force: true });
  }
}
main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
