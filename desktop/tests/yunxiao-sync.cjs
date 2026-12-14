const test = require("node:test");
const assert = require("node:assert/strict");
const {
  fetchBugStatuses,
  parseYunxiaoResponse,
  updateBugStatus,
} = require("../yunxiao-sync.cjs");

test("parseYunxiaoResponse handles HTTP 204 No Content and empty bodies without JSON parse failure", () => {
  assert.equal(parseYunxiaoResponse(204, "", "PUT"), null);
  assert.equal(parseYunxiaoResponse(200, "   ", "PUT"), null);
  assert.deepEqual(parseYunxiaoResponse(200, '{"ok":true}', "GET"), { ok: true });
});

test("parseYunxiaoResponse formats structured Yunxiao error payloads cleanly", () => {
  assert.throws(
    () => parseYunxiaoResponse(403, '{"errorMessage":"无权限修改该工作项"}', "PUT"),
    /Token 或当前账号缺少工作项读写权限（无权限修改该工作项）/,
  );
  assert.throws(
    () => parseYunxiaoResponse(400, '{"message":"目标状态不允许直接流转"}', "PUT"),
    /云效请求失败 HTTP 400（目标状态不允许直接流转）/,
  );
});

test("updateBugStatus accepts 204 PUT response, verifies remote transition, and skips redundant PUT", async () => {
  let remoteStatus = { id: "status-pending", displayName: "待确认" };
  const calls = [];

  const getRequest = async (route) => {
    calls.push(["GET", route]);
    if (route.endsWith("/workflows")) {
      return [{
        statuses: [
          { id: "status-pending", displayName: "待确认" },
          { id: "status-progress", displayName: "处理中" },
          { id: "status-fixed", displayName: "已修复" },
        ],
      }];
    }
    return [{
      id: "bug-1",
      categoryId: "Bug",
      subject: "【讲义审核】状态切换测试",
      space: { id: "proj-1" },
      workitemType: { id: "type-bug" },
      status: remoteStatus,
    }];
  };

  const putRequest = async (route, body) => {
    calls.push(["PUT", route, body]);
    remoteStatus = { id: body.status, displayName: body.status === "status-progress" ? "处理中" : "已修复" };
    return [parseYunxiaoResponse(204, "", "PUT")];
  };

  const workflow = await fetchBugStatuses(getRequest, "org-1", "bug-1");
  assert.equal(workflow.currentId, "status-pending");
  assert.equal(workflow.statuses.length, 3);

  const first = await updateBugStatus(getRequest, putRequest, "org-1", "bug-1", "status-progress", "处理中");
  assert.deepEqual(first, { statusId: "status-progress", statusName: "处理中" });
  assert.equal(calls.filter(([method]) => method === "PUT").length, 1);

  // Calling again when remote is already at target skips redundant PUT
  const second = await updateBugStatus(getRequest, putRequest, "org-1", "bug-1", "status-progress", "处理中");
  assert.deepEqual(second, { statusId: "status-progress", statusName: "处理中" });
  assert.equal(calls.filter(([method]) => method === "PUT").length, 1);
});

test("updateBugStatus throws explicit message when remote workflow blocks status transition", async () => {
  const getRequest = async () => [{
    id: "bug-2",
    categoryId: "Bug",
    subject: "流转受限测试",
    space: { id: "proj-1" },
    workitemType: { id: "type-bug" },
    status: { id: "status-pending", displayName: "待确认" },
  }];
  const putRequest = async () => [parseYunxiaoResponse(204, "", "PUT")];

  await assert.rejects(
    () => updateBugStatus(getRequest, putRequest, "org-1", "bug-2", "status-closed", "已关闭"),
    /云效状态更新后尚未确认为「已关闭」（当前仍为「待确认」）/,
  );
});
