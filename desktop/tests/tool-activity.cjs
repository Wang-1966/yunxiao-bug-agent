const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const ts = require("../../frontend/node_modules/typescript");
const source = readFileSync(require.resolve("../../frontend/src/desktop/toolActivity.ts"), "utf8");
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
const mod = { exports: {} };
new Function("module", "exports", compiled)(mod, mod.exports);

test("命令退出结果、授权拒绝、调用错误与历史记录分别展示，不推断预期失败或重试成功", () => {
  const { toolResult, summarizeTools } = mod.exports;
  const entry = tool => ({ seq: 1, role: "工具", body: "node check.cjs", tool });
  const nonzero = entry({ kind: "command", status: "failed", failed: true, exitCode: 1, output: "AssertionError" });
  assert.deepEqual(toolResult(nonzero), {
    category: "exit", tone: "neutral", label: "命令已结束 · 退出码 1",
    description: "非零退出是这次命令的结果，不代表工具故障或整个任务失败。具体原因请查看输出。",
  });
  assert.equal(toolResult(entry({ kind: "search", failed: true, exitCode: 1 })).category, "exit");
  assert.equal(toolResult(entry({ kind: "command", exitCode: 2 })).label, "命令已结束 · 退出码 2");
  assert.equal(toolResult(entry({ kind: "command", exitCode: 0 })), undefined);
  assert.equal(toolResult(entry({ kind: "command", failed: true, status: "declined" })).category, "declined");
  assert.equal(toolResult(entry({ kind: "tool", failed: true })).category, "call");
  assert.equal(toolResult(entry({ kind: "files", failed: true })).label, "文件变更未完成");
  assert.equal(toolResult(entry({ kind: "command", failed: true, output: "AssertionError" })).category, "incomplete");
  assert.equal(toolResult({ seq: 1, role: "工具", body: "old command" }), undefined);
  const summary = summarizeTools([nonzero, entry({ kind: "command", exitCode: 0 })], "codex");
  assert.equal(summary.label, "运行了 2 条命令");
  assert.deepEqual(summary.results, [{ tone: "neutral", label: "1 条命令非零退出" }]);
});
