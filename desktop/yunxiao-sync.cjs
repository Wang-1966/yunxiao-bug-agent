// Fetch all pages before writing to SQLite so a failed project does not leave a partial sync.
async function searchPages(request, route, query) {
  const items = [];
  let page = 1;
  while (true) {
    const [batch, headers] = await request(route, {
      ...query, page, perPage: 200, orderBy: "gmtCreate", sort: "desc",
    });
    if (!Array.isArray(batch)) throw Error("云效分页格式错误");
    items.push(...batch);
    const total = headers.get("x-total-pages");
    if (total && (!Number.isSafeInteger(Number(total)) || Number(total) < 0)) throw Error("无效的云效分页总数");
    const next = headers.get("x-next-page");
    if (!batch.length || (total && page >= Number(total)) || next === "" || next === "0") break;
    if (next === null && !total && batch.length < 200) break;
    const following = next === null ? page + 1 : Number(next);
    if (!Number.isSafeInteger(following) || following <= page) throw Error("无效的云效分页");
    page = following;
  }
  return items;
}

async function fetchBug(request, org, id) {
  const [bug] = await request("projex/organizations/" + encodeURIComponent(org) + "/workitems/" + encodeURIComponent(id));
  if (bug?.id !== id || bug.categoryId !== "Bug" || !bug.subject)
    throw Error("云效详情与已入库的 Bug 不匹配");
  return bug;
}

function bugDescription(value) {
  if (!value) return "";
  let document = value;
  if (typeof value === "string") {
    if (!value.trimStart().startsWith("{")) return value;
    try { document = JSON.parse(value); } catch { return value; }
  }
  return typeof document?.htmlValue === "string" ? document.htmlValue : String(value);
}

async function fetchBugs(request, cloud, tracked, report = () => {}) {
  report("正在连接云效…");
  const [user] = await request("platform/user");
  if (!user?.id) throw Error("无法确认当前云效用户");
  const root = "projex/organizations/" + encodeURIComponent(cloud.org);
  if (cloud.project === "*") report("正在读取云效项目…");
  const projects = cloud.project === "*"
    ? await searchPages(request, root + "/projects:search", {})
    : [{ id: cloud.project }];
  const conditions = JSON.stringify({ conditionGroups: [[{
    fieldIdentifier: "assignedTo", operator: "CONTAINS", value: [user.id],
    toValue: null, className: "user", format: "list",
  }]] });
  const items = new Map();
  function record(bug, projectId, projectName, assigned) {
    if (!bug?.id || !bug.subject || bug.categoryId !== "Bug" || !projectId)
      throw Error("云效返回不匹配的工作项");
    items.set(bug.id, { bug, projectId, projectName: bug.space?.name || projectName, assigned });
  }
  for (const [index, project] of projects.entries()) {
    if (!project?.id || project.id === "*") throw Error("云效项目缺少有效 ID");
    report(`正在同步项目 ${index + 1}/${projects.length}${project.name ? " · " + project.name : ""}`);
    const batch = await searchPages(request, root + "/workitems:search", {
      category: "Bug", spaceId: project.id, spaceType: "Project", conditions,
    });
    for (const bug of batch) {
      if (bug?.assignedTo?.id !== user.id || (bug.space?.id && bug.space.id !== project.id))
        throw Error("云效返回不匹配的工作项");
      record(bug, project.id, project.name, true);
    }
  }
  // A previously tracked bug can be reassigned. Keep its status and description current.
  const missing = tracked.filter(previous => !items.has(previous.id));
  for (const [index, previous] of missing.entries()) {
    report(`正在核对历史 Bug ${index + 1}/${missing.length}`);
    const bug = await fetchBug(request, cloud.org, previous.id);
    record(bug, bug.space?.id || previous.projectId, "", bug.assignedTo?.id === user.id);
  }
  return [...items.values()];
}

function isReopenedStatus(status) {
  return ["再次打开", "重新打开", "Reopened", "Reopen"].includes(status);
}

async function fetchBugStatuses(request, org, id) {
  const bug = await fetchBug(request, org, id);
  const projectId = bug.space?.id;
  const typeId = bug.workitemType?.id;
  if (!projectId || !typeId) throw Error("无法获取云效工作项的工作流信息");
  const [workflow] = await request(
    "projex/organizations/" + encodeURIComponent(org) +
    "/projects/" + encodeURIComponent(projectId) +
    "/workitemTypes/" + encodeURIComponent(typeId) + "/workflows",
  );
  const rawList = Array.isArray(workflow?.statuses)
    ? workflow.statuses
    : Array.isArray(workflow) && Array.isArray(workflow[0]?.statuses)
      ? workflow[0].statuses
      : [];
  const seen = new Set();
  const statuses = [];
  for (const item of rawList) {
    const statusId = String(item?.id || "").trim();
    const name = String(item?.displayName || item?.name || "").trim();
    if (!statusId || !name || seen.has(statusId)) continue;
    seen.add(statusId);
    statuses.push({ id: statusId, name });
  }
  return {
    currentId: String(bug.status?.id || ""),
    currentName: String(bug.status?.displayName || bug.status?.name || ""),
    statuses,
  };
}

function parseYunxiaoResponse(status, text, method = "GET") {
  const trimmed = typeof text === "string" ? text.trim() : "";
  if (status < 200 || status >= 300) {
    let payload = null;
    if (trimmed) {
      try { payload = JSON.parse(trimmed); } catch {}
    }
    if (payload?.errorCode === "Forbidden.InvalidUser.UserNotInCurrentOrganization") {
      throw Error("当前账号不属于配置的组织，请检查云效组织 ID");
    }
    const detail = String(payload?.errorMessage || payload?.message || "").trim();
    const messages = {
      401: "云效 Token 无效或已过期",
      403: method !== "GET" ? "Token 或当前账号缺少工作项读写权限" : "Token 缺少用户、项目工作项或工作流读取权限",
      404: "组织、项目或工作项不存在，或当前账号无权访问",
      429: "云效请求频率受限，请稍后重试",
    };
    const base = messages[status] || ("云效请求失败 HTTP " + status);
    throw Error(detail && !base.includes(detail) ? `${base}（${detail}）` : base);
  }
  if (status === 204 || !trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    throw Error("云效返回了非 JSON 响应");
  }
}

async function updateBugStatus(request, putRequest, org, id, statusId, statusName = "") {
  if (!statusId) throw Error("请选择目标云效状态");
  const targetId = String(statusId);
  const current = await fetchBug(request, org, id);
  if (String(current.status?.id || "") !== targetId) {
    await putRequest(
      "projex/organizations/" + encodeURIComponent(org) + "/workitems/" + encodeURIComponent(id),
      { status: targetId },
    );
    const verified = await fetchBug(request, org, id);
    if (String(verified.status?.id || "") !== targetId) {
      const actual = String(verified.status?.displayName || verified.status?.name || "原状态");
      throw Error(`云效状态更新后尚未确认为「${statusName || targetId}」（当前仍为「${actual}」），请检查云效工作流流转规则`);
    }
    return {
      statusId: targetId,
      statusName: String(verified.status?.displayName || verified.status?.name || statusName || targetId),
    };
  }
  return {
    statusId: targetId,
    statusName: String(current.status?.displayName || current.status?.name || statusName || targetId),
  };
}

module.exports = {
  fetchBugs,
  fetchBug,
  bugDescription,
  isReopenedStatus,
  fetchBugStatuses,
  parseYunxiaoResponse,
  updateBugStatus,
};
