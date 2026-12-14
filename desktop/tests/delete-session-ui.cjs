// Real renderer, isolated user profile and deterministic IPC; never touches user sessions.
const { _electron } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");

async function main() {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "yunxiao-delete-session-ui-"));
  let app;
  try {
    app = await _electron.launch({
      executablePath: process.env.ELECTRON_BINARY,
      args: [...(process.env.PACKAGED_APP ? [] : [path.resolve(__dirname, "..")]), "--user-data-dir=" + temp],
      env: { ...process.env, YUNXIAO_DEV_URL: "" },
    });
    const page = await app.firstWindow();
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.getByText("悬赏池总 Bug 数").waitFor();
    await app.evaluate(({ ipcMain, BrowserWindow }) => {
      const base = {
        agent: "codex", repo: "/fixture/editor", branch: "main", project: "editor",
        model: "", effort: "", permission: "ask", workspaceMode: "direct", attention: null, bugId: null, bugTitle: null,
      };
      const blocked = { ...base, id: "blocked", title: "批注擦除后标记未更新", status: "回合结束",
        attention: "review", hasChanges:true, bugId: "bug-one" };
      const state = globalThis.deleteSessionTest = {
        sessions: [blocked, { ...base, id: "active", title: "分析中的任务", status: "运行中" },
          { ...base, id: "verifying", title: "修复中的任务", status: "运行中" },
          { ...base, id: "paused", title: "独立暂停对话", status: "已暂停" }],
        bugs: [{ id: "bug-one", title: blocked.title, status: "处理中", projectId: "editor", priority: "P1", sessionId: "blocked" }],
        deleted: [], started: [], fail: false, original: { ...blocked },
        notify: () => BrowserWindow.getAllWindows()[0].webContents.send("workbench:update", {}),
      };
      function handle(method, fn) {
        ipcMain.removeHandler("workbench:" + method);
        ipcMain.handle("workbench:" + method, (_, args) => fn(args));
      }
      handle("snapshot", ({ id }) => ({
        sessions: state.sessions, bugs: state.bugs, projects: [{ project_id: "editor", name: "教学资源", repo_path: base.repo, branch: "main" }],
        agents: [{ agent: "codex", path: "/fixture/codex" }], cloud: null, tokenConfigured: false,
        defaultAgent: "codex", error: null, live: "", card: null, syncProgress: "",
        entries: id === "blocked" ? [{ seq: 1, role: "Codex", body: "旧修复记录" }] : [],
      }));
      handle("catalog", () => ({ models: [], levels: [] }));
      handle("deleteSession", ({ id }) => {
        state.deleted.push(id);
        if (state.fail) throw Error("执行器仍在收尾，请稍后重试");
        state.sessions = state.sessions.filter(session => session.id !== id);
        for (const bug of state.bugs) if (bug.sessionId === id) bug.sessionId = null;
        state.notify();
      });
      handle("startBug", params => {
        state.started.push(params);
        state.sessions.push({ ...base, id: "fresh", title: "重新分析批注问题", status: "运行中", bugId: "bug-one" });
        state.bugs[0].sessionId = "fresh";
        state.notify();
        return "fresh";
      });
      state.notify();
    });
    const board = () => page.getByRole("menuitem", { name: "Agent 工位实况" }).click();
    const open = async title => {
      await board();
      await page.getByRole("button", { name: title, exact: true }).click();
      await page.getByRole("heading", { name: title, exact: true }).waitFor();
    };
    const blockedTitle = "批注擦除后标记未更新";
    const modal = page.getByRole("dialog", { name: "删除对话", exact: true });
    const confirm = modal.getByRole("button", { name: "删除对话", exact: true });
    const input = page.getByRole("textbox", { name: "消息", exact: true });
    const headerDelete = page.getByRole("button", { name: "删除对话", exact: true });

    await board();
    for (const title of ["分析中的任务", "修复中的任务"]) {
      assert(await page.getByRole("button", { name: "删除对话：" + title, exact: true }).isDisabled());
    }
    await page.getByRole("button", { name: "删除对话：" + blockedTitle, exact: true }).click();
    await modal.waitFor();
    await modal.getByText("删除后该对话将从工作台移除，关联 Bug 可以重新发起修复。项目原目录、依赖和代码改动会全部保留。", { exact: true }).waitFor();
    await modal.getByRole("button", { name: /^取\s*消$/ }).click();
    await modal.waitFor({ state: "hidden" });
    assert.deepEqual(await app.evaluate(() => globalThis.deleteSessionTest.deleted), []);
    for (const title of ["分析中的任务", "修复中的任务"]) {
      await open(title);
      assert(await headerDelete.isDisabled());
    }

    await open("独立暂停对话");
    await input.fill("另一条对话的草稿");
    await open(blockedTitle);
    await input.fill("这条草稿应随删除清空");
    await headerDelete.click();
    await modal.getByRole("button", { name: /^取\s*消$/ }).click();
    await modal.waitFor({ state: "hidden" });
    assert.equal(await input.inputValue(), "这条草稿应随删除清空");
    assert.deepEqual(await app.evaluate(() => globalThis.deleteSessionTest.deleted), []);
    await app.evaluate(() => { globalThis.deleteSessionTest.fail = true; });
    await headerDelete.click();
    await confirm.click();
    await modal.getByRole("alert").filter({ hasText: "执行器仍在收尾，请稍后重试" }).waitFor();
    assert(await modal.isVisible());
    assert.equal(await input.inputValue(), "这条草稿应随删除清空");
    assert.deepEqual(await app.evaluate(() => globalThis.deleteSessionTest.deleted), ["blocked"]);
    await app.evaluate(() => { globalThis.deleteSessionTest.fail = false; });
    await confirm.click();
    await modal.waitFor({ state: "hidden" });
    await page.getByRole("region", { name: "全部会话" }).waitFor();
    assert.equal(await page.getByRole("button", { name: blockedTitle, exact: true }).count(), 0);
    assert.equal(await page.getByRole("region", { name: "对话记录" }).count(), 0);
    await page.getByRole("menuitem", { name: "Bug 悬赏榜" }).click();
    const bugRow = page.getByRole("row").filter({ hasText: blockedTitle });
    await bugRow.getByText("待处理", { exact: true }).waitFor();
    assert(await bugRow.getByRole("button", { name: "修复", exact: true }).isEnabled());
    await bugRow.getByRole("button", { name: "修复", exact: true }).click();
    assert.equal(await page.getByRole("radio").count(), 0);
    await page.getByRole("heading", { name: "重新分析批注问题", exact: true }).waitFor();
    assert.equal(await input.inputValue(), "");
    assert.equal(await page.getByText("旧修复记录", { exact: true }).count(), 0);
    assert.equal(await app.evaluate(() => globalThis.deleteSessionTest.started.length), 1);

    // Restore the same fixture ID to prove its draft was removed, rather than just hidden by navigation.
    await app.evaluate(() => {
      const state = globalThis.deleteSessionTest;
      state.sessions.push({ ...state.original, bugId: null });
      state.notify();
    });
    await open(blockedTitle);
    assert.equal(await input.inputValue(), "");
    await open("独立暂停对话");
    assert.equal(await input.inputValue(), "另一条对话的草稿");

    await board();
    const pausedDelete = page.getByRole("button", { name: "删除对话：独立暂停对话", exact: true });
    await pausedDelete.click();
    await app.evaluate(() => {
      const state = globalThis.deleteSessionTest;
      state.sessions.find(session => session.id === "paused").status = "运行中";
      state.notify();
    });
    await modal.getByText("任务正在运行，请先停止任务或等待结束后再删除。", { exact: true }).waitFor();
    assert(await confirm.isDisabled());
    await modal.getByRole("button", { name: /^取\s*消$/ }).click();
    await modal.waitFor({ state: "hidden" });
    await app.evaluate(() => {
      const state = globalThis.deleteSessionTest;
      state.sessions.find(session => session.id === "paused").status = "已暂停";
      state.notify();
    });
    await pausedDelete.click();
    await confirm.click();
    await modal.waitFor({ state: "hidden" });
    await page.getByRole("region", { name: "全部会话" }).waitFor();
    assert.equal(await page.getByRole("button", { name: "独立暂停对话", exact: true }).count(), 0);
    assert.deepEqual(await app.evaluate(() => globalThis.deleteSessionTest.deleted), ["blocked", "blocked", "paused"]);
    assert.deepEqual(errors, []);
    console.log("PASS Electron 删除对话：列表与详情入口、取消零调用、忙时保护、失败保留、清理草稿、返回列表及 Bug 重启。");
  } finally {
    await app?.close();
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
