// Real Electron renderer with deterministic agent events and an isolated user profile.
const { _electron } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");

async function main() {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "yunxiao-session-ui-"));
  let app;
  try {
    app = await _electron.launch({
      executablePath: process.env.ELECTRON_BINARY,
      args: [...(process.env.PACKAGED_APP ? [] : [path.resolve(__dirname, "..")]), "--user-data-dir=" + temp],
      env: { ...process.env, YUNXIAO_DEV_URL: "" },
    });
    const page = await app.firstWindow();
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.setDefaultTimeout(10000);
    await page.getByText("悬赏池总 Bug 数").waitFor();
    await app.evaluate(({ ipcMain, BrowserWindow }) => {
      const base = {
        agent: "codex", repo: "/workspace/handout-editor", branch: "release", project: "editor",
        model: "", effort: "", permission: "ask", status: "运行中", attention: "approval",
        bugId: null, bugTitle: null, canPreview: true,
      };
      const sessions = [
        { ...base, id: "one", title: "擦除最后一条批注后，页码仍显示批注标记" },
        { ...base, id: "two", title: "讲义导出缺少页眉", agent: "pi", permission: "workspace-write", status: "已暂停", attention: null },
      ];
      const state = globalThis.conversationTest = {
        sessions,
        defaults: {model:"gpt-6.1-sol",effort:"medium"},
        entries: [
          { seq: 1, role: "用户", body: "请修复批注擦除后页码标记没有消失的问题，并补充回归测试。" },
          { seq: 2, role: "工具", body: "/bin/zsh -lc 'rg -n hasAnnotations src/editor'" },
          { seq: 3, role: "工具", body: "/bin/zsh -lc 'git status --short'" },
          { seq: 4, role: "Codex", body: "### 已定位到页码标记的更新逻辑\n擦除最后一条批注时，画布已刷新，页码仍使用旧状态。\n\n1. 在删除批注后重新计算当前页状态。\n2. 增加覆盖最后一条批注的回归测试。\n\n```ts\nconst hasAnnotations = page.annotations.length > 0\n```" },
          { seq: 5, role: "工具", body: "src/editor/annotation-state.ts\ntest/annotation-state.test.ts" },
          { seq: 6, role: "系统", body: "工作树的基准分支已变更" },
          { seq: 7, role: "工具", body: "/bin/zsh -lc 'git log -1'" },
        ],
        card: { id: "permission", kind: "approval", title: "运行 pnpm test annotation-state？", options: ["本次允许", "拒绝"] },
        live: "",
        notify: () => BrowserWindow.getAllWindows()[0].webContents.send("workbench:update", {}),
      };
      function handle(method, fn) {
        ipcMain.removeHandler("workbench:" + method);
        ipcMain.handle("workbench:" + method, (_, args) => fn(args));
      }
      handle("snapshot", ({ id }) => ({
        sessions, cloud: null, tokenConfigured: false, error: null, agents: [{ agent: "codex", path: "/fixture/codex" }],
        projects: [{ project_id: "editor", name: "讲义编辑器", repo_path: base.repo, branch: base.branch }],
        bugs: [{ id: "keyboard-bug", title: sessions[0].title, status: "处理中", projectId: "editor",
          priority: "P1", assignee: "", sessionId: "one" }], defaultAgent: "codex", codexDefaults: state.defaults,
        entries: id === "one" ? state.entries : [], live: id === "one" ? state.live : "",
        card: id === "one" ? state.card : null,
      }));
      handle("catalog", () => ({ models: [{ id: "gpt-6.1-sol", name: "GPT-6.1-Sol" }, { id: "fixture-model", name: "测试模型" }], levels: ["low", "medium", "high"] }));
      handle("saveCodexDefaults", values => { state.defaults = values; state.notify(); return values; });
      handle("diff", () => "diff --git a/annotation.ts b/annotation.ts\n+ const changed = true;");
      handle("respond", ({ id, request, choice }) => {
        if (id !== "one" || request !== state.card?.id) throw Error("无效的请求");
        state.answer = choice;
        state.card = null;
        state.notify();
      });
      handle("send", p => { state.sent = p; });
      handle("review", ({id}) => ({id, branch:"release", head:"head", tree:"tree", target:"target", changed:true,
        files:"annotation.ts | 1 +", diff:"+ const changed = true;"}));
      handle("merge", p => { state.merged = p; Object.assign(sessions[0], {status:"已合并",attention:null}); state.notify(); });
      state.notify();
    });
    const list = () => page.getByRole("menuitem", { name: "Agent 工位实况" }).click();
    const open = async title => {
      await list();
      await page.getByRole("button", { name: title, exact: true }).click();
      await page.getByRole("heading", { name: title }).waitFor();
    };
    const first = "擦除最后一条批注后，页码仍显示批注标记";
    const second = "讲义导出缺少页眉";
    await list();
    await page.getByRole("button", { name: "新建对话", exact: true }).click();
    await page.getByRole("button", { name: "权限：Full access", exact: true }).waitFor();
    await open(first);
    const scroll = page.getByRole("region", { name: "对话记录" });
    await scroll.getByRole("heading", { name: "已定位到页码标记的更新逻辑" }).waitFor();
    assert.equal(await scroll.locator(".session-markdown ol > li").count(), 2);
    assert.match(await scroll.locator(".session-markdown pre code").innerText(), /annotations.length/);
    const groups = scroll.locator("details.session-tool-group");
    assert.equal(await groups.count(), 3);
    assert(await groups.evaluateAll(items => items.every(item => !item.open)));
    await scroll.getByText("工作树的基准分支已变更", { exact: true }).waitFor();
    const firstSummary = groups.first().locator("summary").first();
    assert.match(await firstSummary.innerText(), /搜索了 1 次.*运行了 1 条命令/);
    const searchCommand = groups.first().getByText("/bin/zsh -lc 'rg -n hasAnnotations src/editor'", { exact: true });
    assert(await searchCommand.isHidden());
    await firstSummary.press("Enter");
    await searchCommand.waitFor();
    await groups.first().getByText("/bin/zsh -lc 'git status --short'", { exact: true }).waitFor();
    await firstSummary.press("Enter");
    await searchCommand.waitFor({ state: "hidden" });
    await groups.nth(1).locator("summary").first().click();
    await groups.nth(1).getByText("src/editor/annotation-state.ts test/annotation-state.test.ts", { exact: true }).waitFor();
    await groups.nth(1).locator("summary").first().click();
    const tail = groups.last();
    await tail.locator("summary").first().click();
    await app.evaluate(() => {
      const state = globalThis.conversationTest;
      state.entries.push({ seq: 8, role: "工具", body: "/bin/zsh -lc 'git diff --stat'" });
      state.notify();
    });
    await tail.getByText("/bin/zsh -lc 'git diff --stat'", { exact: true }).waitFor();
    assert.equal(await groups.count(), 3);
    assert.match(await tail.locator("summary").first().innerText(), /运行了 2 条命令/);
    assert(await tail.evaluate(item => item.open));
    await tail.locator("summary").first().click();
    await app.evaluate(() => {
      const state = globalThis.conversationTest;
      state.entries.push(
        { seq: 9, role: "用户", body: "请验证修改" },
        { seq: 10, role: "工具", body: "src/page.ts\ntest/page.test.ts", tool: { kind: "files", files: [
          { path: "src/page.ts", kind: "update" }, { path: "test/page.test.ts", kind: "add" },
        ] } },
        { seq: 11, role: "工具", body: "pnpm test page", tool: {
          kind: "command", failed: true, status: "failed", exitCode: 1, output: "断言失败：页码标记应为空",
        } },
        { seq: 12, role: "验证失败", body: "期望页码标记清空" },
      );
      state.notify();
    });
    await scroll.getByText("验证失败", { exact: true }).waitFor();
    assert.equal(await groups.count(), 4);
    assert.equal(await groups.last().evaluate(item => item.open), false);
    const summary = await groups.last().locator("summary").first().innerText();
    for (const detail of ["编辑了 1 个文件", "新增了 1 个文件", "运行了 1 条命令", "1 条命令非零退出"]) {
      assert(summary.includes(detail), summary);
    }
    const changed = groups.last();
    await changed.locator("summary").first().click();
    await changed.getByText("命令已结束 · 退出码 1", { exact: true }).waitFor();
    assert.equal(await changed.locator(".session-result-error").count(), 0);
    assert.equal(await changed.getByText("执行失败", { exact: true }).count(), 0);
    const output = changed.getByText("断言失败：页码标记应为空", { exact: true });
    assert(await output.isHidden());
    await changed.getByText("查看输出", { exact: true }).click();
    await output.waitFor();
    await app.evaluate(() => {
      const state = globalThis.conversationTest;
      state.entries.splice(-1, 0,
        { seq: 120, role: "工具", body: "pnpm test page", tool: { kind: "command", status: "completed", exitCode: 0, output: "PASS" } },
        { seq: 121, role: "工具", body: "legacy command", tool: { kind: "command", failed: true, output: "old error" } },
        { seq: 122, role: "工具", body: "restricted command", tool: { kind: "command", failed: true, status: "declined" } },
        { seq: 123, role: "工具", body: "node_repl.js", tool: { kind: "tool", failed: true, status: "failed", output: "fetch failed" } },
      );
      state.notify();
    });
    await changed.getByText("操作返回未成功结果", { exact: true }).waitFor();
    await changed.getByText("未获授权", { exact: true }).waitFor();
    await changed.getByText("工具调用未成功", { exact: true }).waitFor();
    assert.equal(await changed.locator(".session-tool-result.session-result-error").count(), 1);
    assert.match(await changed.locator("summary").first().innerText(), /1 条命令非零退出/);
    await changed.locator("summary").first().click();
    if (process.env.CONVERSATION_SCREENSHOT) {
      await page.screenshot({ path: process.env.CONVERSATION_SCREENSHOT, animations: "disabled" });
    }
    const input = page.getByRole("textbox", { name: "消息", exact: true });
    await input.fill("保留这份草稿");
    const pastedImage = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j3ioAAAAASUVORK5CYII=";
    const paste = (mime = "image/png") => input.evaluate((element, { data, mime }) => {
      const clipboardData = new DataTransfer();
      clipboardData.items.add(new File([Uint8Array.from(atob(data), c => c.charCodeAt(0))], "截图.png", { type: mime }));
      element.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
    }, { data: pastedImage, mime });
    await paste();
    await page.getByRole("img", { name: "截图.png", exact: true }).waitFor();
    assert.equal(await input.inputValue(), "保留这份草稿");
    await page.getByRole("button", { name: "移除图片", exact: true }).click();
    assert.equal(await page.getByRole("img", { name: "截图.png", exact: true }).count(), 0);
    await paste("image/gif");
    await page.getByText("请选择 PNG、JPEG 或 WebP 图片", { exact: false }).waitFor();
    await paste();
    await page.getByRole("img", { name: "截图.png", exact: true }).waitFor();
    await paste();
    await page.getByText("每条消息支持一张图片，请先移除已有图片", { exact: false }).waitFor();
    await page.getByRole("button", { name: "查看差异" }).click();
    await page.getByRole("dialog", { name: "工作树差异" }).waitFor();
    await page.waitForFunction(() => document.activeElement?.closest(".ant-modal-wrap"));
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    await open(second);
    assert.equal(await input.inputValue(), "");
    assert.equal(await scroll.locator("article").count(), 0);
    await input.fill("另一条草稿");
    await open(first);
    assert.equal(await input.inputValue(), "保留这份草稿");
    await page.getByRole("button", { name: "本次允许" }).click();
    await page.getByText("正在处理…").waitFor();
    assert.equal(await app.evaluate(() => globalThis.conversationTest.answer), "本次允许");
    await app.evaluate(() => {
      const state = globalThis.conversationTest;
      state.card = { id: "question", kind: "question", title: "使用哪个分支？", options: [] };
      state.notify();
    });
    await page.getByRole("textbox", { name: "回答" }).fill("release");
    await page.getByRole("button", { name: "回答", exact: true }).click();
    await page.getByText("正在处理…").waitFor();
    assert.equal(await app.evaluate(() => globalThis.conversationTest.answer), "release");
    await app.evaluate(() => {
      const state = globalThis.conversationTest;
      state.entries.push({ seq: 13, role: "Codex", body: '<img src="https://example.invalid/private">\n![截图](https://example.invalid/image)\n[文档](https://example.invalid/doc)' });
      for (let n = 14; n < 49; n++) state.entries.push({ seq: n, role: "用户", body: "先前消息 " + n });
      state.live = "第一段回复";
      state.notify();
    });
    await scroll.getByText("第一段回复").waitFor();
    assert.equal(await scroll.locator("img, iframe, a").count(), 0);
    await page.waitForFunction(() => { const el = document.querySelector(".session-scroll"); return el.scrollHeight - el.scrollTop - el.clientHeight < 3; });
    await scroll.evaluate(el => { el.scrollTop = 0; });
    const jump = page.getByRole("button", { name: "回到最新消息" });
    await jump.waitFor();
    await app.evaluate(() => {
      globalThis.conversationTest.live += "，继续追加";
      globalThis.conversationTest.notify();
    });
    await scroll.getByText("第一段回复，继续追加").waitFor({ state: "attached" });
    assert.equal(await scroll.evaluate(el => el.scrollTop), 0);
    await jump.click();
    await jump.waitFor({ state: "hidden" });
    assert.equal(await page.getByRole("button", { name: "对话设置", exact: true }).count(), 0);
    await page.getByRole("button", { name: "模型：GPT-6.1-sol", exact: true }).click();
    await page.getByRole("menuitem", { name: "测试模型", exact: true }).click();
    await page.getByRole("button", { name: "模型：测试模型", exact: true }).waitFor();
    await page.getByRole("button", { name: "思考程度：中", exact: true }).click();
    await page.getByRole("menuitem", { name: "高", exact: true }).click();
    await page.getByRole("button", { name: "权限：请求审批", exact: true }).click();
    assert.deepEqual(await page.getByRole("menu").last().getByRole("menuitem").allTextContents(),
      ["请求审批", "自动审批", "Full access"]);
    await page.getByRole("menuitem", { name: "自动审批", exact: true }).click();
    await page.getByRole("button", { name: "权限：自动审批", exact: true }).click();
    await page.getByRole("menuitem", { name: "Full access", exact: true }).click();
    await page.getByRole("button", { name: "追加到下一轮" }).click();
    await page.waitForFunction(el => el.value === "", await input.elementHandle());
    assert.equal(await app.evaluate(() => globalThis.conversationTest.sent.text), "保留这份草稿");
    assert.deepEqual(await app.evaluate(() => {
      const { model, effort, permission } = globalThis.conversationTest.sent;
      return { model, effort, permission };
    }), { model: "fixture-model", effort: "high", permission: "full-access" });
    assert.deepEqual(await app.evaluate(() => globalThis.conversationTest.sent.image), {
      mime: "image/png", name: "截图.png", data: pastedImage,
    });
    assert.equal(await page.getByRole("img", { name: "截图.png", exact: true }).count(), 0);
    await open(second);
    assert.equal(await input.inputValue(), "另一条草稿");
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(760, 560));
    await page.emulateMedia({ colorScheme: "dark" });
    await open(first);
    await app.evaluate(() => {
      const state = globalThis.conversationTest;
      state.card = { id: "narrow", kind: "question", title: "继续验证？", options: ["继续", "结束"] };
      state.notify();
    });
    const option = page.getByRole("button", { name: "继续", exact: true });
    await option.waitFor();
    assert(await page.evaluate(() => {
      const { height, width } = document.documentElement.getBoundingClientRect();
      const rect = document.querySelector(".session-footer").getBoundingClientRect();
      return rect.bottom <= height + 1 && rect.right <= width + 1 && rect.top > 0;
    }));
    await app.evaluate(() => {
      const state = globalThis.conversationTest;
      Object.assign(state.sessions[0], { status: "回合结束", hasChanges:true, attention:"review" });
      state.live = ""; state.card = null; state.notify();
    });
    await page.getByText("有改动待查看", {exact:true}).waitFor();
    assert.equal(await page.getByRole("button",{name:"运行验证",exact:true}).count(),0);
    assert.equal(await page.getByRole("button",{name:"确认方案并开始修复",exact:true}).count(),0);
    assert(await input.isEnabled());
    await page.getByRole("button",{name:"审查并合并",exact:true}).click();
    const review = page.getByRole("dialog",{name:"确认合并到 release"});
    await review.getByText("+ const changed = true;",{exact:true}).waitFor();
    assert.equal(await app.evaluate(() => globalThis.conversationTest.merged),undefined);
    await review.getByRole("button",{name:"确认并合并",exact:true}).click();
    await review.waitFor({state:"hidden"});
    assert.equal(await app.evaluate(() => globalThis.conversationTest.merged.revision.tree),"tree");
    await page.getByRole("menuitem", {name:"模型与通用配置"}).click();
    await page.getByRole("heading", {name:"Codex 默认参数",exact:true}).waitFor();
    const defaultsForm = page.getByRole("region", {name:"Codex 默认参数"});
    await defaultsForm.locator(".ant-select-selector").nth(0).click();
    await page.locator(".ant-select-dropdown:visible").getByText("测试模型", {exact:true}).click();
    await defaultsForm.locator(".ant-select-selector").nth(1).click();
    await page.locator(".ant-select-dropdown:visible").getByText("高", {exact:true}).click();
    await defaultsForm.getByRole("button", {name:"保存默认参数",exact:true}).click();
    await page.getByText("Codex 默认参数已保存", {exact:true}).waitFor();
    assert.deepEqual(await app.evaluate(() => globalThis.conversationTest.defaults), {model:"fixture-model",effort:"high"});
    await list();
    await page.getByRole("button", {name:"新建对话",exact:true}).click();
    await page.getByRole("button", {name:"模型：测试模型",exact:true}).waitFor();
    await page.getByRole("button", {name:"思考程度：高",exact:true}).waitFor();
    assert.equal(await page.getByRole("button", {name:"模型：默认模型",exact:true}).count(), 0);
    assert.equal(await page.getByRole("button", {name:"思考程度：默认思考",exact:true}).count(), 0);
    assert.deepEqual(errors, []);
    console.log("Electron 会话回归通过：工具分组、审批问答、自主修复、人工确认合并、草稿与窄屏。");
  } finally {
    await app?.close();
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
