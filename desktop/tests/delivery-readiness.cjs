const test = require("node:test");
const assert = require("node:assert/strict");
const { evaluateDeliveryReadiness } = require("../delivery.cjs");

test("仅加入诊断日志且未确认解决时，不展示交付确认横幅", () => {
  const res = evaluateDeliveryReadiness({
    workspaceMode: "direct",
    status: "回合结束",
    hasChanges: true,
    hasSessionChanges: true,
    userPrompt: "",
    agentReply:
      "已补齐文字缩放兼容规则并加入诊断日志，但尚不能确认 P50 的原始 Bug 已解决。\n下一步需在 P50 打开截图对应页面，收集 vConsole 中的上述日志，以确认根因和修复效果。",
  });
  assert.equal(res.ready, false);
  assert.equal(res.reason, "unconfirmed_or_diagnostic");
});

test("用户明确只要求先加日志或排查分析时，不展示交付确认横幅", () => {
  const logOnly = evaluateDeliveryReadiness({
    workspaceMode: "direct",
    status: "回合结束",
    hasChanges: true,
    hasSessionChanges: true,
    userPrompt: "先帮我加一下诊断 log，不要改业务逻辑",
    agentReply: "已在渲染入口补充了日志输出。",
  });
  assert.equal(logOnly.ready, false);
  assert.equal(logOnly.reason, "user_requested_investigation");

  const investigateOnly = evaluateDeliveryReadiness({
    workspaceMode: "direct",
    status: "回合结束",
    hasChanges: true,
    hasSessionChanges: true,
    userPrompt: "先排查一下为什么这里会错乱",
    agentReply: "已完成初步排查。",
  });
  assert.equal(investigateOnly.ready, false);
  assert.equal(investigateOnly.reason, "user_requested_investigation");
});

test("仓库存在历史未提交改动但本会话未修改任何文件时，不展示交付确认横幅", () => {
  const res = evaluateDeliveryReadiness({
    workspaceMode: "direct",
    status: "回合结束",
    hasChanges: true,
    hasSessionChanges: false,
    userPrompt: "帮我看看这个问题可能出在哪",
    agentReply: "问题出在样式计算逻辑中。",
  });
  assert.equal(res.ready, false);
  assert.equal(res.reason, "no_session_changes");
});

test("真正完成修复且本会话有改动时，展示交付确认横幅", () => {
  const normalFix = evaluateDeliveryReadiness({
    workspaceMode: "direct",
    status: "回合结束",
    hasChanges: true,
    hasSessionChanges: true,
    userPrompt: "修复 Pad 布局错乱",
    agentReply: "已修复：Pad >= 600px 使用双栏布局。4项回归测试和类型检查通过，请更新真机页面确认双栏展示效果。",
  });
  assert.equal(normalFix.ready, true);
  assert.equal(normalFix.reason, null);

  const logAndFix = evaluateDeliveryReadiness({
    workspaceMode: "direct",
    status: "回合结束",
    hasChanges: true,
    hasSessionChanges: true,
    userPrompt: "帮忙加一下日志并修复这个渲染错乱问题",
    agentReply: "已定位根因并修复渲染错乱，同时保留关键日志，单测已通过。",
  });
  assert.equal(logAndFix.ready, true);
  assert.equal(logAndFix.reason, null);
});
