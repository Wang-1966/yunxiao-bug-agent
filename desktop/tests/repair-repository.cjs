const { _electron } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

async function main() {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "yunxiao-repair-repository-"));
  const source = "teaching";
  const primary = "/fixture/resources";
  const secondary = "/fixture/handout-notability-h5";
  let app;
  try {
    app = await _electron.launch({
      executablePath: process.env.ELECTRON_BINARY,
      args: [...(process.env.PACKAGED_APP ? [] : [path.resolve(__dirname, "..")]), "--user-data-dir=" + profile],
      env: { ...process.env, YUNXIAO_DEV_URL: "" },
    });
    const page = await app.firstWindow();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.setDefaultTimeout(10000);
    await page.getByText("悬赏池总 Bug 数").waitFor();
    await app.evaluate(({ BrowserWindow, ipcMain }, { source, primary, secondary }) => {
      const project = {
        project_id: source, name: "教学资源平台", repo_path: primary, branch: "main",
        repair_repos: [{ name: "老师端 PAD", repo_path: secondary, branch: "test", test_command: "", preview_command: "" }],
      };
      const bugs = ["批注无法保存", "讲义目录缺页", "画笔颜色异常"].map((title, index) => ({
        id: "issue-" + index, title, status: "处理中", priority: "P1", assignee: "", projectId: source, sessionId: null,
      }));
      const sessions = [];
      const calls = globalThis.repairCalls = [];
      const update = () => BrowserWindow.getAllWindows()[0].webContents.send("workbench:update", {});
      const handle = (name, fn) => {
        ipcMain.removeHandler("workbench:" + name);
        ipcMain.handle("workbench:" + name, (_, args) => fn(args));
      };
      handle("snapshot", () => ({
        projects: [project], bugs, sessions, agents: [{ agent: "codex", path: "/fixture/codex" }],
        cloud: null, tokenConfigured: false, defaultAgent: "codex", live: "", entries: [], card: null, syncProgress: "", error: null,
      }));
      handle("branches", ({ repo }) => ({ repo_path: repo, current_branch: "local-current", branches: ["local-current"] }));
      handle("catalog", () => ({ levels: [], models: [] }));
      handle("bugDetail", ({ id }) => ({ ...bugs.find(b => b.id === id), description: "", note: "", files: [], warning: "" }));
      handle("startBug", params => {
        calls.push(params);
        const bug = bugs.find(b => b.id === params.bug);
        bug.sessionId = "session-" + bug.id;
        sessions.push({
          id: bug.sessionId, title: bug.title, agent: "codex", repo: params.repairRepo,
          project: source, branch: params.repairRepo === secondary ? "test" : "main",
          status: "已暂停", attention: null, bugId: bug.id, bugTitle: bug.title,
          model: "", effort: "", permission: "workspace-write", workspaceMode: "direct",
        });
        update();
        return bug.sessionId;
      });
      update();
    }, { source, primary, secondary });

    const list = () => page.getByRole("menuitem", { name: "Bug 悬赏榜" }).click();
    const row = title => page.getByRole("row").filter({ hasText: title });
    const chooser = page.getByRole("dialog", { name: "开始修复" });
    const confirm = chooser.getByRole("button", { name: "开始修复" });
    const chooseRepo = async (scope, name) => {
      await scope.getByRole("combobox", { name: "修复仓库" }).click();
      await page.getByRole("option", { name: /老师端 PAD/ }).getByText("handout-notability-h5", { exact: true }).waitFor();
      await page.getByRole("option", { name }).click();
    };
    const requests = () => app.evaluate(() => globalThis.repairCalls);
    const opened = title => page.getByRole("heading", { name: title, exact: true }).waitFor();
    await list();
    await row("批注无法保存").getByRole("button", { name: "修复", exact: true }).click();
    await chooser.waitFor();
    assert.equal(await chooser.getByRole("radio").count(), 0);
    assert(await confirm.isDisabled());
    await chooseRepo(chooser, /老师端 PAD/);
    await chooser.getByRole("button", { name: /取\s*消/ }).click();
    await chooser.waitFor({ state: "hidden" });
    assert.equal((await requests()).length, 0);
    await row("批注无法保存").getByRole("button", { name: "修复", exact: true }).click();
    assert(await confirm.isDisabled());
    await chooseRepo(chooser, /老师端 PAD/);
    await confirm.click();
    await opened("批注无法保存");

    await list();
    await row("批注无法保存").getByRole("button", { name: "查看修复任务" }).click();
    await opened("批注无法保存");
    assert.equal((await requests()).length, 1);
    await list();
    await page.getByRole("link", { name: "讲义目录缺页" }).click();
    const drawer = page.getByRole("dialog", { name: "Bug 详情" });
    await drawer.getByRole("button", { name: "开始修复" }).click();
    await chooser.waitFor();
    assert.equal(await chooser.getByRole("radio").count(), 0);
    assert(await confirm.isDisabled());
    await chooseRepo(chooser, /教学资源平台/);
    await confirm.click();
    await opened("讲义目录缺页");

    await page.getByRole("menuitem", { name: "Agent 工位实况" }).click();
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(760, 560));
    await page.getByRole("button", { name: "新建对话" }).click();
    await page.getByRole("button", { name: "关联云效 Bug" }).click();
    await page.getByRole("dialog").getByRole("button", { name: /画笔颜色异常/ }).click();
    const send = page.getByRole("button", { name: "发送", exact: true });
    assert(await send.isDisabled());
    await chooseRepo(page, /老师端 PAD/);
    const composer = page.locator(".chat-composer");
    assert(await composer.evaluate(node => {
      const field = node.querySelector(".repair-repository-field").getBoundingClientRect();
      const bounds = node.getBoundingClientRect();
      return field.left >= bounds.left && field.right <= bounds.right;
    }));
    await send.click();
    await opened("画笔颜色异常");
    const calls = await requests();
    assert.deepEqual(calls.map(({ bug, projectId, repairRepo }) => [bug, projectId, repairRepo]), [
      ["issue-0", source, secondary], ["issue-1", source, primary], ["issue-2", source, secondary],
    ]);
    assert(calls.every(call => call.expectedBranch === "local-current"));
    assert(calls.every(call => call.workspaceMode === undefined));
    assert.equal(await page.getByRole("button", { name: "预览效果", exact: true }).count(), 0);
    assert.deepEqual(errors, []);
    console.log("通过：列表、详情与新对话均按所选仓库修复，取消和重开已有会话均未创建修复。");
  } finally {
    await app?.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
