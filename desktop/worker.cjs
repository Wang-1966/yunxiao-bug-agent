const { DatabaseSync } = require("node:sqlite");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { randomUUID } = require("node:crypto");
const { mkdirSync, realpathSync, existsSync, writeFileSync } = require("node:fs");
const path = require("node:path");
const {
  connect,
  initialize,
  catalog,
  executable,
  binPath,
  overrides,
  codexProject,
} = require("./cli.cjs");
const {
  ACP_AGENTS,
  isAcpAgent,
  openAcpSession,
  mapAcpToolPresentation,
  permissionOptionLabel,
  formatPermissionPromptTitle,
} = require("./acp.cjs");
const { review, mergeReviewed } = require("./review.cjs");
const {
  extractSessionFiles,
  isRebaseInProgress,
  hasSessionDirtyFiles,
  evaluateDeliveryReadiness,
  getDeliveryPreview,
  selectiveCommit,
  undoSelectiveCommit,
  syncAndPushBranch,
  beginAgentConflictRebase,
  completeAgentRebaseAndPush,
  cleanupAgentRebaseState,
  TEST_BRANCH,
  beginTestMerge,
  pushTestBranch,
  finishTestMerge,
  mergeIntoTestBranch,
  completeAgentTestMerge,
} = require("./delivery.cjs");
const { filesFor, prepareFiles, download, downloadToFile, previewFiles } = require("./bug-context.cjs");
const { BUG_TASK_INTRO, descriptionText, readableBugEntries, taskPresentation } = require("./bug-message.cjs");
const { fetchBugs, fetchBug, bugDescription, isReopenedStatus, fetchBugStatuses, parseYunxiaoResponse, updateBugStatus } = require("./yunxiao-sync.cjs");
const { ensureWebBugTables, readSupplement, prepareSupplementImages } = require("./bug-supplements.cjs");
const execute = promisify(execFile);
const root = realpathSync(process.argv[2]);
const port = process.parentPort;
function repairInstructions(session) {
  return `在会话目录 ${session.cwd} 的 ${session.workspaceMode === "direct" ? session.branch : "repair/" + session.id} 分支直接分析和修改代码。沿用现有依赖和环境，保留用户已有未提交改动，不覆盖或回退无关内容。不创建工作树、不切换分支、不启动预览服务。由你自主决定修复步骤及是否验证、如何验证，并如实说明结果。除非用户明确要求，不提交、合并或推送代码。`;
}
const db = new DatabaseSync(path.join(root, "workbench.sqlite"));
db.exec(`PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY, bug TEXT UNIQUE, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS entries(seq INTEGER PRIMARY KEY, session TEXT, role TEXT, body TEXT, tool TEXT);
CREATE INDEX IF NOT EXISTS session_entries ON entries(session,seq);
CREATE TABLE IF NOT EXISTS outbox(seq INTEGER PRIMARY KEY,session TEXT,payload TEXT);
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS bugs(id TEXT PRIMARY KEY, project TEXT, title TEXT, description TEXT, queued INTEGER);`);
db.exec(
  "CREATE TABLE IF NOT EXISTS bug_details(id TEXT PRIMARY KEY,status TEXT,priority TEXT,assignee TEXT,note TEXT NOT NULL DEFAULT '')",
);
if (!db.prepare("PRAGMA table_info(entries)").all().some(column => column.name === "tool"))
  db.exec("ALTER TABLE entries ADD COLUMN tool TEXT");
if (!db.prepare("PRAGMA table_info(entries)").all().some(column => column.name === "media"))
  db.exec("ALTER TABLE entries ADD COLUMN media TEXT");
if (!db.prepare("PRAGMA table_info(bugs)").all().some(column => column.name === "assigned"))
  db.exec("ALTER TABLE bugs ADD COLUMN assigned INTEGER NOT NULL DEFAULT 1");
ensureWebBugTables(db);
const active = new Map(),
  locks = new Set(),
  approvedRepos = new Set();
let token,
  syncing = null,
  syncProgress = "",
  notifyTimer;
function reportSync(progress) {
  syncProgress = progress;
  port.postMessage({ syncProgress: progress });
}
function notify() {
  if (!notifyTimer)
    notifyTimer = setTimeout(() => {
      notifyTimer = null;
      port.postMessage({ changed: true });
    }, 60);
}
function setting(key) {
  return JSON.parse(
    db.prepare("SELECT value FROM settings WHERE key=?").get(key)?.value ||
      "null",
  );
}
function saveSetting(key, value) {
  db.prepare("INSERT OR REPLACE INTO settings VALUES(?,?)").run(
    key,
    JSON.stringify(value),
  );
}
function codexDefaults() {
  return setting("codexDefaults") || { model: "gpt-6.1-sol", effort: "medium" };
}
function antigravityDefaults() {
  return setting("antigravityDefaults") || { model: "", effort: "" };
}
function modelPreferences(agent, values) {
  const defaults = agent === "codex"
    ? codexDefaults()
    : agent === "antigravity"
      ? antigravityDefaults()
      : {};
  return { model: values.model || defaults.model || "", effort: values.effort || defaults.effort || "" };
}
for (const [agent, file] of Object.entries(setting("cliPaths") || {}))
  overrides.set(agent, file);
async function refreshSessionDeliveryState(s) {
  let hasChanges = false;
  try {
    hasChanges = Boolean(await git(s.cwd, "status", "--porcelain") || await git(s.cwd, "diff", "--stat", s.base, "HEAD"));
  } catch {
    hasChanges = false;
  }
  const entries = db.prepare("SELECT seq,role,body,tool FROM entries WHERE session=? ORDER BY seq").all(s.id);
  let lastTurnIndex = -1;
  for (let i = entries.length - 1; i >= 0; i--) {
    if (entries[i].role === "用户" || entries[i].role === "工作台 · 任务交付") {
      lastTurnIndex = i;
      break;
    }
  }
  const lastTurnEntry = lastTurnIndex >= 0 ? entries[lastTurnIndex] : null;
  const userPrompt = lastTurnEntry?.role === "用户" ? lastTurnEntry.body : "";
  const turnReplies = entries
    .slice(lastTurnIndex >= 0 ? lastTurnIndex + 1 : 0)
    .filter((row) => row.role === "Codex" || row.role === "Pi" || row.role === "Antigravity")
    .map((row) => row.body)
    .filter(Boolean);
  const agentReply = turnReplies.length ? turnReplies[turnReplies.length - 1] : "";
  const hasSessionChanges = s.workspaceMode === "direct"
    ? await hasSessionDirtyFiles(s.cwd, entries)
    : hasChanges;
  const readiness = evaluateDeliveryReadiness({
    workspaceMode: s.workspaceMode || "direct",
    status: s.status,
    hasChanges,
    hasSessionChanges,
    userPrompt,
    agentReply,
    hasPushFailure: Boolean(s.pushFailure),
  });
  s.hasChanges = hasChanges;
  s.hasSessionChanges = hasSessionChanges;
  s.deliveryReady = readiness.ready;
  s.deliveryBlockedReason = readiness.reason;
}
function sessionSummaries() {
  return db
    .prepare(`SELECT s.data,COALESCE(s.bug,json_extract(s.data,'$.bugId')) AS bugId,b.title AS bugTitle
      FROM sessions s LEFT JOIN bugs b ON b.id=COALESCE(s.bug,json_extract(s.data,'$.bugId'))
      WHERE json_extract(s.data,'$.deletedAt') IS NULL ORDER BY s.rowid DESC`)
    .all()
    .map(({ data, bugId, bugTitle }) => {
      const session = JSON.parse(data);
      const deliveryReady = session.deliveryReady !== undefined ? Boolean(session.deliveryReady) : Boolean(session.hasChanges);
      const attention = active.get(session.id)?.card?.kind ??
        (session.pushFailure && session.status === "回合结束" ? "push_failed" :
         session.hasChanges && deliveryReady && session.status === "回合结束" ? "review" : null);
      return { ...session, bugId, bugTitle, attention };
    });
}
function get(id) {
  const row = db.prepare("SELECT data FROM sessions WHERE id=? AND json_extract(data,'$.deletedAt') IS NULL").get(id);
  if (!row) throw Error("对话不存在");
  return JSON.parse(row.data);
}
function save(s) {
  db.prepare("UPDATE sessions SET data=? WHERE id=?").run(
    JSON.stringify(s),
    s.id,
  );
  notify();
}
function entry(id, role, body, tool, media) {
  const record = db.prepare("INSERT INTO entries(session,role,body,tool,media) VALUES(?,?,?,?,?)").run(
    id, role, String(body), tool ? JSON.stringify(tool) : null, media ? JSON.stringify(media) : null,
  );
  notify();
  return record.lastInsertRowid;
}
function persistChatImage(sessionId, image) {
  if (!image) return null;
  const ext = image.mime === "image/png" ? ".png" : image.mime === "image/jpeg" ? ".jpg" : ".webp";
  const rawName = typeof image.name === "string" && image.name.trim() ? path.basename(image.name.trim()) : `image${ext}`;
  const dir = path.join(root, "attachments", "chat");
  mkdirSync(dir, { recursive: true });
  const filePath = path.join(dir, `${sessionId}-${randomUUID()}${ext}`);
  writeFileSync(filePath, Buffer.from(image.data, "base64"), { mode: 0o600 });
  return [{ path: filePath, name: rawName, mime: image.mime }];
}
function boundedToolOutput(text) {
  return text.length <= 8000 ? text : text.slice(0, 4000) + "\n…\n" + text.slice(-4000);
}
function codexTool(item) {
  let body, tool;
  if (item.type === "commandExecution") {
    const actions = item.commandActions || [];
    const type = actions[0]?.type;
    const homogeneous = actions.length && actions.every(action => action.type === type);
    let kind = "command";
    if (homogeneous && ["read", "search", "listFiles"].includes(type))
      kind = type === "listFiles" ? "list" : type;
    tool = { kind };
    body = item.command;
    if (item.aggregatedOutput) tool.output = boundedToolOutput(item.aggregatedOutput);
  } else if (item.type === "fileChange") {
    const files = (item.changes || []).map(change => ({ path: change.path, kind: change.kind?.type }));
    body = files.map(file => file.path).join("\n");
    tool = { kind: "files" };
    if (files.length && files.every(file => ["add", "update", "delete"].includes(file.kind))) tool.files = files;
  } else if (item.type === "webSearch") {
    body = item.query || "网页搜索";
    tool = { kind: "search" };
  } else if (item.type === "mcpToolCall" || item.type === "dynamicToolCall") {
    body = [item.server || item.namespace, item.tool].filter(Boolean).join(".");
    tool = { kind: "tool" };
  } else return;
  if (typeof item.status === "string") tool.status = item.status;
  if (item.type === "commandExecution" && Number.isInteger(item.exitCode)) tool.exitCode = item.exitCode;
  if (item.status === "failed" || item.status === "declined" || item.success === false ||
      (typeof item.exitCode === "number" && item.exitCode !== 0)) tool.failed = true;
  if (tool.failed && tool.kind === "tool") {
    const blocks = item.result?.content || item.contentItems;
    const output = [item.error?.message, ...(Array.isArray(blocks) ? blocks : [])
      .filter(block => ["text", "inputText"].includes(block?.type) && typeof block.text === "string")
      .map(block => block.text)].filter(Boolean).join("\n");
    if (output) tool.output = boundedToolOutput(output);
  }
  return { body, tool };
}
const piToolKinds = new Map([
  ["bash", "command"], ["read", "read"], ["grep", "search"], ["find", "search"],
  ["ls", "list"], ["edit", "edit"], ["write", "write"],
]);
function piTool({ toolName, args }) {
  const kind = piToolKinds.get(toolName) || "tool";
  const fields = kind === "command" ? [args?.command] : kind === "search" ? [args?.pattern, args?.path] :
    kind === "tool" ? [] : [args?.path];
  const body = [toolName, ...fields.filter(value => typeof value === "string" && value)].join(" ");
  return { body, tool: { kind } };
}
function git(cwd, ...args) {
  return execute("git", ["-c", "core.hooksPath=/dev/null", ...args], {
    cwd,
    timeout: 60000,
    maxBuffer: 8 * 1024 * 1024,
    env: { ...process.env, PATH: binPath, GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0" },
  }).then((r) => r.stdout.trimEnd());
}
async function exclusive(id, fn) {
  if (locks.has(id)) throw Error("操作正在进行");
  locks.add(id);
  try {
    return await fn();
  } finally {
    locks.delete(id);
  }
}
async function repository({ path: dir }) {
  const repo = realpathSync(await git(dir, "rev-parse", "--show-toplevel"));
  approvedRepos.add(repo);
  return repo;
}
function projects() {
  const rows = setting("projects") || [];
  const cloud = setting("cloud");
  if (cloud && cloud.project !== "*" && !rows.some(row => row.project_id === cloud.project)) {
    rows.push({ project_id: cloud.project, name: cloud.project, repo_path: cloud.repo,
      test_command: cloud.test });
  }
  const counts = new Map(db.prepare("SELECT project, count(*) AS count FROM bugs WHERE assigned=1 GROUP BY project")
    .all().map(row => [row.project, row.count]));
  return rows.map(row => ({ ...row, bug_count: counts.get((cloud?.org || "") + "/" + row.project_id) || 0 }));
}
function repairRepos(project) {
  const additional = project?.repair_repos || [];
  return project?.repo_path ? [project, ...additional] : additional;
}
function selectedRepairRepo(project, repo) {
  const candidates = repairRepos(project);
  if (!candidates.length) throw Error("请先为所选项目绑定本地仓库");
  if (repo == null && candidates.length === 1) return candidates[0];
  if (repo == null) throw Error("请选择本次任务的修复仓库");
  const selected = candidates.find(binding => binding.repo_path === repo);
  if (!selected) throw Error("所选修复仓库已变化，请重新选择");
  return selected;
}
function canAutoRepair(project) {
  const candidates = repairRepos(project);
  return candidates.length === 1;
}
function permittedRepo(dir) {
  return !!dir && (approvedRepos.has(dir) || projects().some(row => repairRepos(row).some(binding => binding.repo_path === dir)));
}
async function branches({ repo }) {
  if (!permittedRepo(repo)) throw Error("请选择本机仓库");
  const refs = await git(repo, "for-each-ref", "--format=%(refname:short)", "refs/heads/");
  return { repo_path: repo, branches: refs.split("\n").filter(Boolean),
    current_branch: await git(repo, "branch", "--show-current") };
}
function storeProject(row) {
  const cloud = setting("cloud");
  const rows = projects().filter(item => item.project_id !== row.project_id);
  const candidates = repairRepos(row);
  if (new Set(candidates.map(binding => binding.repo_path)).size !== candidates.length)
    throw Error("同一项目的修复仓库不能重复");
  db.exec("BEGIN");
  try {
    saveSetting("projects", [...rows, row]);
    if (cloud?.project === row.project_id) saveSetting("cloud", { ...cloud,
      repo: row.repo_path, test: row.test_command,
      auto: Boolean(candidates.length && cloud.auto) });
    db.exec("COMMIT");
  } catch (error) { db.exec("ROLLBACK"); throw error; }
  notify();
}
function validateAgent(value) {
  if (!["pi", "codex"].includes(value) && !isAcpAgent(value)) throw Error("请选择本地 Agent");
}
function resolvePermission(agent, value = (agent === "codex" || isAcpAgent(agent)) ? "full-access" : "workspace-write") {
  const allowed = (agent === "codex" || isAcpAgent(agent))
    ? ["ask", "auto-review", "full-access", "workspace-write", "read-only"]
    : ["workspace-write", "read-only"];
  if (!allowed.includes(value)) throw Error("所选 Agent 不支持此权限模式");
  return value;
}
function conversationTarget({ projectId, repo, repairRepo, branch }) {
  if (projectId != null) {
    const project = projects().find(row => row.project_id === projectId);
    if (!project) throw Error("所选项目已不存在，请重新选择");
    const binding = selectedRepairRepo(project, repairRepo);
    if (!existsSync(binding.repo_path)) throw Error("项目仓库已移走，请在项目与仓库中重新绑定");
    return { repo: binding.repo_path, branch: binding.branch, project: projectId, test: binding.test_command || "" };
  }
  if (!permittedRepo(repo)) throw Error("请选择本机仓库");
  const cloud = setting("cloud");
  const linked = projectId !== null && cloud?.repo === repo;
  return { repo, branch, project: linked ? cloud.project : null, test: linked ? cloud.test : "" };
}
async function create(p, confirmTarget) {
  validateAgent(p.agent);
  const permission = resolvePermission(p.agent, p.permission);
  const target = conversationTarget(p);
  const { repo, project, test } = target;
  const id = randomUUID(), cwd = repo;
  const branch = await git(repo, "branch", "--show-current");
  if (!branch) throw Error("仓库处于分离 HEAD，请先在项目中切换到要修改的本地分支");
  if (p.expectedBranch != null && branch !== p.expectedBranch)
    throw Error("项目当前分支已变化，请刷新分支后重试");
  if (locks.has(repo)) throw Error("项目目录正在被其他操作使用，请稍后再试");
  const base = await git(repo, "rev-parse", "HEAD");
  if (confirmTarget && !confirmTarget()) return;
  const s = {
    id,
    cwd,
    repo,
    workspaceMode: "direct",
    branch,
    base,
    agent: p.agent,
    sourceText: p.sourceText || "",
    bugDescriptionFormat: p.bug ? "text" : undefined,
    title: (p.title || "新对话").slice(0, 100),
    status: "空闲",
    ...modelPreferences(p.agent, p),
    permission,
    native: null,
    commit: null,
    project,
    localOnly: p.projectId === null,
    test,
  };
  db.prepare("INSERT INTO sessions VALUES(?,?,?)").run(id, p.bug || null, JSON.stringify(s));
  notify();
  return id;
}
async function run(s, p, queueSeq) {
  if (s.workspaceMode === "direct") return exclusive(s.repo, () => runTurn(s, p, queueSeq));
  return runTurn(s, p, queueSeq);
}
function toPushFailureRecord(res) {
  return {
    stage: res.stage || "push",
    reason: res.reason || "other",
    summary: res.summary || "推送到远端失败，已打断结单流程",
    rawError: res.rawError || "",
    conflictFiles: res.conflictFiles || [],
    remoteCommits: res.remoteCommits || [],
    remoteRef: res.remoteRef || "",
    behindCount: res.behindCount || 0,
    commit: res.commit || "",
    shortCommit: res.shortCommit || (res.commit ? res.commit.slice(0, 7) : ""),
    at: new Date().toISOString(),
  };
}
function buildPushResolutionPrompt(session, prep) {
  if (prep.mode === "conflict_active") {
    return [
      `工作台在推送前拉取远端分支 ${prep.target.upstream}（远端新增 ${prep.behindCount} 个提交）并执行变基时遇到代码冲突。工作区其他未提交改动已由工作台安全暂存，当前仓库正处于 git rebase 冲突现场。`,
      prep.remoteCommits.length ? `远端新增提交：\n${prep.remoteCommits.join("\n")}` : "",
      prep.conflictFiles.length ? `冲突文件列表：\n${prep.conflictFiles.map((f) => "- " + f).join("\n")}` : "",
      prep.localCommitPatch ? `本次修复提交原始改动摘要：\n${prep.localCommitPatch}` : "",
      "请执行以下步骤完成冲突解决：\n1. 打开并编辑上述冲突文件（注意：当前处于 git rebase 状态，`<<<<<<< HEAD` 一侧是远端分支最新代码，`>>>>>>>` 一侧是本次修复提交的代码），融合双方逻辑并彻底清除所有 `<<<<<<<`、`=======`、`>>>>>>>` 冲突标记；\n2. 如远端改动影响了相关引用或类型，可同步调整对应文件并运行最小必要的类型检查或单测验证；\n3. 修改保存完毕后直接结束回合汇报结果即可，**不要**执行 `git rebase --continue`、`git rebase --abort`、`git commit`、`git stash` 或 `git push`——你结束回合后，工作台会自动完成变基提交、恢复暂存文件并执行远端推送。",
    ].filter(Boolean).join("\n\n");
  }
  return [
    `工作台向远端分支 ${prep.target.upstream} 推送时失败，已打断结单流程：`,
    session.pushFailure?.summary || "推送被远端拒绝",
    session.pushFailure?.rawError ? `Git 输出：\n${session.pushFailure.rawError}` : "",
    "工作区无关未提交文件已临时安全暂存。请你排查上述推送失败原因：如果是代码、静态检查或测试问题，请直接修改对应文件并验证通过（不要自行执行 git commit / git stash / git push，回合结束后工作台会自动更新本次提交、恢复暂存文件并重新推送）；如果是凭据权限或受保护分支限制，请明确说明原因与处理建议。",
  ].filter(Boolean).join("\n\n");
}
// ---- 推送成功后的附加流程：合并 test 分支 + 交给 Agent 通过 MCP 触发 Jenkins ----
function normalizePostDelivery(s, options) {
  const mergeTest = Boolean(options?.mergeTest);
  // Jenkins 只构建 test 分支：仅在本次会合并到 test 或会话本身就在 test 分支时允许。
  const jenkins = Boolean(options?.jenkins) && (mergeTest || s.branch === TEST_BRANCH);
  return mergeTest || jenkins ? { mergeTest, jenkins } : null;
}
function queueInternalTurn(s, payload) {
  db.prepare("INSERT INTO outbox(session,payload) VALUES(?,?)").run(
    s.id,
    JSON.stringify({ taskDelivery: false, ...payload, id: s.id }),
  );
  if (!active.has(s.id)) startNextMessage(s);
}
function queueJenkinsBuild(s) {
  queueInternalTurn(s, {
    jenkinsBuild: true,
    text: "请通过已配置的 MCP 工具触发 test 环境的 Jenkins 构建（仅需触发，无需等待或汇报构建结果）。",
  });
}
function reportTestMerge(s, { pushRes, upstream, restored, jenkinsAfter, byAgent }) {
  let ok = true;
  if (!pushRes) {
    entry(s.id, "工作台", `${upstream} 已包含 ${s.branch} 的全部提交，无需合并`);
  } else if (pushRes.pushed) {
    entry(s.id, "工作台", `${byAgent ? "Agent 已解决冲突，" : ""}已将 ${s.branch} 合并并推送到 ${pushRes.upstream}（${pushRes.shortCommit}）`);
  } else {
    ok = false;
    entry(s.id, "工作台", `合并到 ${pushRes.upstream || upstream} 未完成（已恢复工作区现场）：${pushRes.summary}${pushRes.rawError ? "\n" + pushRes.rawError : ""}`);
  }
  if (restored?.warning) entry(s.id, "工作台", restored.warning);
  if (ok && jenkinsAfter) queueJenkinsBuild(s);
}
async function runPostDelivery(s, options, { repoLocked = false } = {}) {
  const opts = normalizePostDelivery(s, options);
  if (!opts) return null;
  const outcome = { merge: null, mergeMessage: "", jenkinsQueued: false };
  if (opts.mergeTest && s.branch === TEST_BRANCH) {
    outcome.merge = "skipped";
    outcome.mergeMessage = "当前已在 test 分支，已跳过合并";
    entry(s.id, "工作台", outcome.mergeMessage);
  } else if (opts.mergeTest) {
    let res;
    try {
      res = repoLocked
        ? await mergeIntoTestBranch(s.cwd, s.branch)
        : await exclusive(s.repo, () => mergeIntoTestBranch(s.cwd, s.branch));
    } catch (e) {
      outcome.merge = "failed";
      outcome.mergeMessage = `合并到 test 失败：${e.message}`;
      entry(s.id, "工作台", outcome.mergeMessage);
      return outcome;
    }
    if (res.conflict) {
      outcome.merge = "conflict";
      outcome.mergeMessage = `合并到 ${res.upstream} 时遇到冲突（${res.conflictFiles.join("、") || "未知文件"}），已恢复工作区并交给 Agent 解决`;
      entry(s.id, "工作台", outcome.mergeMessage);
      if (res.warning) entry(s.id, "工作台", res.warning);
      queueInternalTurn(s, {
        testMergeResolution: true,
        jenkinsAfter: opts.jenkins,
        text: `请解决修复分支 ${s.branch} 合并到 test 分支时的代码冲突。`,
      });
      return outcome;
    }
    if (!res.merged) {
      outcome.merge = "failed";
      outcome.mergeMessage = `合并到 ${res.upstream} 未完成（已恢复工作区现场）：${res.summary}`;
      entry(s.id, "工作台", outcome.mergeMessage + (res.rawError ? "\n" + res.rawError : ""));
      if (res.warning) entry(s.id, "工作台", res.warning);
      return outcome;
    }
    outcome.merge = res.alreadyMerged ? "already" : "merged";
    outcome.mergeMessage = res.alreadyMerged
      ? `${res.upstream} 已包含 ${s.branch} 的全部提交，无需合并`
      : `已将 ${s.branch} 合并并推送到 ${res.upstream}（${res.shortCommit}）`;
    entry(s.id, "工作台", outcome.mergeMessage);
    if (res.warning) entry(s.id, "工作台", res.warning);
  }
  if (opts.jenkins) {
    queueJenkinsBuild(s);
    outcome.jenkinsQueued = true;
  }
  return outcome;
}
function buildTestMergePrompt(prep) {
  return [
    `工作台在把修复分支 ${prep.sourceBranch} 合并到 ${prep.upstream} 时遇到代码冲突。工作区其他未提交改动已由工作台安全暂存；为完成合并，工作台已将仓库临时切换到本地 test 分支（已快进到 ${prep.upstream} 最新）并执行 \`git merge --no-ff ${prep.sourceBranch}\`，当前仓库正处于 git merge 冲突现场。这是工作台有意安排的特殊回合，请不要自行切换分支。`,
    prep.sourceCommits.length ? `待合并的修复分支提交：\n${prep.sourceCommits.join("\n")}` : "",
    prep.conflictFiles.length ? `冲突文件列表：\n${prep.conflictFiles.map((f) => "- " + f).join("\n")}` : "",
    `请执行以下步骤完成冲突解决：\n1. 打开并编辑上述冲突文件（\`<<<<<<< HEAD\` 一侧是 test 分支现有代码，\`>>>>>>> ${prep.sourceBranch}\` 一侧是修复分支代码），在保留 test 分支已有功能的前提下融合本次修复，彻底清除所有 \`<<<<<<<\`、\`=======\`、\`>>>>>>>\` 冲突标记；\n2. 如有必要可运行最小必要的类型检查或单测验证；\n3. 修改保存完毕后直接结束回合汇报结果即可，**不要**执行 \`git add\`、\`git commit\`、\`git merge --continue\`、\`git merge --abort\`、\`git checkout\`、\`git stash\` 或 \`git push\`——你结束回合后，工作台会自动完成合并提交、推送 test 分支、切回 ${prep.sourceBranch} 并恢复暂存文件。`,
  ].filter(Boolean).join("\n\n");
}
function buildJenkinsPrompt(s) {
  const delivered = s.branch === TEST_BRANCH ? "已推送到远端 test 分支" : "已合并并推送到远端 test 分支";
  return [
    `本次修复代码${delivered}（本地仓库：${s.repo}）。请使用你已配置的 MCP 工具（例如 mcp-toolkit 的 jenkins_deploy_execute）触发该仓库 test 环境的 Jenkins 构建：`,
    "1. 构建分支固定为 test；\n2. 根据仓库名称及项目配置（如 Jenkinsfile、部署脚本、package.json / pom.xml 中的应用名）确定 Jenkins 的 project 或 job，必要时可先调用 jenkins_deploy_dry_run 预检；仍无法确定时请停止并说明原因，不要猜测触发其他项目；\n3. 本回合只负责触发构建：不要修改任何文件，不要执行任何 git 命令；\n4. 构建是异步的，只需成功触发即可：调用 jenkins_deploy_execute 时请传 noWait=true，不要等待、轮询或汇报构建结果；触发后仅用一句话说明已触发的 project/job；如果当前没有可用的 Jenkins MCP 工具或触发失败，请如实说明。",
  ].join("\n\n");
}
async function runTurn(s, p, queueSeq) {
  const instructions = repairInstructions(s);
  const pi = s.agent === "pi";
  const acp = isAcpAgent(s.agent);
  const agentRoleName = pi ? "Pi" : acp ? (ACP_AGENTS[s.agent]?.displayName || "Antigravity") : "Codex";
  const isPushResolution = Boolean(p.pushResolution);
  const isTestMergeResolution = Boolean(p.testMergeResolution);
  const isJenkinsBuild = Boolean(p.jenkinsBuild);
  const isPostDelivery = isTestMergeResolution || isJenkinsBuild;
  const statusBeforeTurn = s.status;
  const previousCommit = s.commit;
  const piToolCalls = new Map();
  const acpToolCalls = new Map();
  const acpSessionState = { suppressReplay: false };
  const rt = {
    delta: "", card: null, cli: null,
    flushText(text = rt.delta) {
      if (text) {
        entry(s.id, agentRoleName, text);
      }
      rt.delta = "";
    },
  };
  s.status = "运行中";
  s.deliveryReady = false;
  delete s.deliveryBlockedReason;
  if (!isPushResolution && !isPostDelivery) {
    s.commit = null;
    s.pushed = false;
  }
  if (s.sourceText && !s.native) {
    p = { ...p, text: s.sourceText + "\n\n" + p.text };
  }
  Object.assign(s, modelPreferences(s.agent, { model: p.model ?? s.model, effort: p.effort ?? s.effort }));
  s.permission = resolvePermission(s.agent, p.permission ?? s.permission ?? "workspace-write");
  const media = p.media || (p.image ? persistChatImage(s.id, p.image) : null);
  let turnStartSeq = 0;
  db.exec("BEGIN");
  try {
    save(s);
    turnStartSeq = Number(entry(s.id, p.taskDelivery ? "工作台 · 任务交付" : "用户", p.text, null, media));
    db.prepare("DELETE FROM outbox WHERE seq=?").run(queueSeq);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  active.set(s.id, rt);
  let done, fail;
  const finished = new Promise((resolve, reject) => {
    done = resolve;
    fail = reject;
  });
  finished.catch(() => {});
  const timeout = setTimeout(
    () => fail(Error("回合超时，可继续原对话")),
    30 * 60 * 1000,
  );
  rt.stop = () => {
    rt.cancelled = Error("用户已停止本回合");
    if (acp && s.native && rt.cli) {
      try {
        rt.cli.send({ method: "session/cancel", params: { sessionId: s.native } });
      } catch {}
    }
    fail(rt.cancelled);
    rt.cli?.close();
  };
  function ask(kind, id, title, options, answer) {
    if (rt.card) {
      (rt.more ||= []).push(() => ask(kind, id, title, options, answer));
      return;
    }
    rt.card = { kind, id: String(id), title, options };
    port.postMessage({ attention: s.title + " 需要你的回复" });
    rt.answer = answer;
    notify();
  }
  function event(m) {
    try {
      if (pi) {
        if (
          m.type === "message_update" &&
          m.assistantMessageEvent?.type === "text_delta"
        )
          rt.delta += m.assistantMessageEvent.delta;
        if (m.type === "message_end" && m.message?.role === "assistant") {
          if (m.message.stopReason === "error")
            return fail(Error(m.message.errorMessage || "Pi 请求失败"));
          rt.flushText();
        }
        if (m.type === "tool_execution_start") {
          const { body, tool } = piTool(m);
          const seq = entry(s.id, "工具", body, tool);
          if (m.toolCallId) piToolCalls.set(m.toolCallId, { seq, kind: tool.kind });
        }
        if (m.type === "tool_execution_end") {
          const call = piToolCalls.get(m.toolCallId);
          if (call && (m.isError || call.kind === "command")) {
            const result = m.isError ? { failed: true } : {};
            const blocks = Array.isArray(m.result?.content) ? m.result.content : [];
            const output = blocks.filter(block => block?.type === "text").map(block => block.text).join("\n");
            if (output) result.output = boundedToolOutput(output);
            db.prepare("UPDATE entries SET tool=json_patch(tool,?) WHERE seq=?").run(JSON.stringify(result), call.seq);
          }
          piToolCalls.delete(m.toolCallId);
        }
        if (m.type === "agent_settled") done();
        if (m.type === "extension_ui_request") {
          if (["select", "confirm"].includes(m.method))
            ask(
              "question",
              m.id,
              [m.title, m.message].filter(Boolean).join("\n"),
              m.options || ["允许", "拒绝"],
              (v) =>
                rt.cli.send({
                  type: "extension_ui_response",
                  id: m.id,
                  ...(m.method === "confirm"
                    ? { confirmed: v === "允许" }
                    : { value: v }),
                }),
            );
          else if (["input", "editor"].includes(m.method))
            ask("question", m.id, m.title, [], (v) =>
              rt.cli.send({
                type: "extension_ui_response",
                id: m.id,
                value: v,
              }),
            );
          else if (m.method === "notify") entry(s.id, "Pi", m.message);
        }
      } else if (acp) {
        if (m.method === "session/update") {
          const u = m.params?.update;
          if (!u || acpSessionState.suppressReplay) return;
          if (u.sessionUpdate === "config_option_update" && Array.isArray(u.configOptions)) {
            acpSessionState.configOptions = u.configOptions;
          } else if (u.sessionUpdate === "agent_message_chunk") {
            const text = typeof u.content === "string"
              ? u.content
              : u.content?.type === "text" && typeof u.content.text === "string"
                ? u.content.text
                : "";
            if (text) rt.delta += text;
          } else if (u.sessionUpdate === "tool_call" || u.sessionUpdate === "tool_call_update") {
            rt.flushText();
            const callId = u.toolCallId || "";
            const prev = callId ? acpToolCalls.get(callId) : null;
            const mapped = mapAcpToolPresentation(prev, u, boundedToolOutput);
            if (mapped) {
              if (prev?.seq) {
                db.prepare("UPDATE entries SET body=?, tool=? WHERE seq=?").run(
                  mapped.body,
                  JSON.stringify(mapped.tool),
                  prev.seq,
                );
                mapped.state.seq = prev.seq;
              } else {
                mapped.state.seq = entry(s.id, "工具", mapped.body, mapped.tool);
              }
              if (callId) {
                if (["completed", "failed", "declined", "cancelled"].includes(u.status)) {
                  acpToolCalls.delete(callId);
                } else {
                  acpToolCalls.set(callId, mapped.state);
                }
              }
            }
          }
        } else if (m.id != null && m.method) {
          rt.flushText();
          if (m.method === "session/request_permission") {
            const rawOpts = Array.isArray(m.params?.options) ? m.params.options : [];
            const choiceMap = new Map();
            const labels = [];
            rawOpts.forEach((opt, index) => {
              let label = permissionOptionLabel(opt, index);
              if (choiceMap.has(label) && opt?.optionId) label = `${label} (${opt.optionId})`;
              if (!choiceMap.has(label)) {
                choiceMap.set(label, opt?.optionId || "");
                labels.push(label);
              }
            });
            const displayOptions = labels.length ? labels : ["本次允许", "拒绝"];
            ask(
              "approval",
              m.id,
              formatPermissionPromptTitle(m.params),
              displayOptions,
              (choice) => {
                const optionId = choiceMap.get(choice);
                if (optionId) {
                  rt.cli.send({ id: m.id, result: { outcome: { outcome: "selected", optionId } } });
                } else if (!rawOpts.length && choice === "本次允许") {
                  rt.cli.send({ id: m.id, result: { outcome: { outcome: "selected", optionId: "allow_once" } } });
                } else {
                  rt.cli.send({ id: m.id, result: { outcome: { outcome: "cancelled" } } });
                }
              },
            );
          } else if (m.method === "session/questions" && Array.isArray(m.params?.questions) && m.params.questions.length) {
            const questions = m.params.questions;
            const answers = {};
            const next = (i) => {
              const q = questions[i];
              if (!q) {
                rt.cli.send({ id: m.id, result: { answers } });
                return;
              }
              const opts = Array.isArray(q.options)
                ? q.options.map((o) => (typeof o === "string" ? o : (o?.label || o?.name || ""))).filter(Boolean)
                : [];
              ask("question", `${m.id}/${i}`, q.question || q.title || "请补充信息", opts, (v) => {
                answers[q.id || String(i)] = { answers: [v], answer: v };
                next(i + 1);
              });
            };
            next(0);
          } else if (m.method === "elicitation/create") {
            ask("question", m.id, m.params?.message || "请补充信息", [], (v) =>
              rt.cli.send({ id: m.id, result: { action: "accept", content: { answer: v } } }),
            );
          } else {
            rt.cli.send({
              id: m.id,
              error: { code: -32601, message: "Unsupported interaction" },
            });
          }
        }
      } else {
        const a = m.params || {};
        if (m.id != null && m.method) {
          if (
            [
              "item/commandExecution/requestApproval",
              "item/fileChange/requestApproval",
            ].includes(m.method)
          ) {
            ask(
              "approval",
              m.id,
              [a.command || a.reason || m.method, a.cwd]
                .filter(Boolean)
                .join("\n"),
              ["本次允许", "拒绝"],
              (v) =>
                rt.cli.send({
                  id: m.id,
                  result: { decision: v === "本次允许" ? "accept" : "decline" },
                }),
            );
          } else if (m.method === "item/permissions/requestApproval") {
            ask(
              "approval",
              m.id,
              JSON.stringify(a.permissions, null, 2),
              ["本回合允许", "拒绝"],
              (v) =>
                rt.cli.send({
                  id: m.id,
                  result: {
                    permissions: v === "本回合允许" ? a.permissions : {},
                    scope: "turn",
                  },
                }),
            );
          } else if (
            m.method === "item/tool/requestUserInput" &&
            a.questions?.length
          ) {
            const answers = {};
            const next = (i) => {
              const q = a.questions[i];
              if (!q) {
                rt.cli.send({ id: m.id, result: { answers } });
                return;
              }
              ask(
                "question",
                String(m.id) + "/" + i,
                q.question,
                (q.options || []).map((o) => o.label),
                (v) => {
                  answers[q.id] = { answers: [v] };
                  next(i + 1);
                },
              );
            };
            next(0);
          } else
            rt.cli.send({
              id: m.id,
              error: { code: -32601, message: "Unsupported interaction" },
            });
        }
        if (m.method === "item/agentMessage/delta") rt.delta += a.delta;
        if (m.method === "item/completed") {
          const item = a.item;
          if (item.type === "agentMessage") rt.flushText(item.text || rt.delta);
          const call = codexTool(item);
          if (call) entry(s.id, "工具", call.body, call.tool);
        }
        if (m.method === "turn/completed") {
          if (a.turn.status === "completed") done();
          else fail(Error(a.turn.error?.message || "回合已中止"));
        }
      }
      notify();
    } catch (e) {
      fail(e);
    }
  }
  let pushPrep = null;
  let testMergePrep = null;
  try {
    if (
      !existsSync(s.cwd) ||
      (s.workspaceMode === "direct" && s.cwd !== s.repo) ||
      (await git(s.cwd, "branch", "--show-current")) !== (s.workspaceMode === "direct" ? s.branch : "repair/" + s.id)
    )
      throw Error(s.workspaceMode === "direct" ? "项目目录不可用或当前分支已改变，请恢复启动时的分支后继续" : "原工作树不可用");
    if (rt.cancelled) throw rt.cancelled;

    let agentPrompt = p.text.trim() ? p.text : "请查看附图。";
    if (isPushResolution) {
      pushPrep = await beginAgentConflictRebase(s.cwd, s.branch);
      if (pushPrep.stash) {
        s.activePushStash = pushPrep.stash;
        save(s);
      }
      if (pushPrep.mode === "rebased_cleanly") {
        const pushRes = await syncAndPushBranch(s.cwd, s.branch);
        const restored = await cleanupAgentRebaseState(s.cwd, pushPrep.stash);
        pushPrep.stash = null;
        delete s.activePushStash;
        if (pushRes.pushed) {
          const pendingYx = s.pendingDelivery?.yunxiaoStatus || null;
          const pendingPost = s.pendingDelivery?.postDelivery || null;
          const bugId = sessionBugId(s.id, s);
          s.commit = pushRes.commit;
          s.pushed = true;
          s.status = "已完成";
          s.completedAt = new Date().toISOString();
          s.hasChanges = false;
          s.hasSessionChanges = false;
          s.deliveryReady = false;
          delete s.deliveryBlockedReason;
          delete s.pendingDelivery;
          delete s.pushFailure;
          save(s);
          markBugResolved(bugId);
          entry(s.id, "工作台", `远端 ${pushPrep.behindCount} 个新提交已自动无冲突完成变基，并推送到 ${pushRes.upstream}（${pushRes.shortCommit}）`);
          if (restored.warning) entry(s.id, "工作台", restored.warning);
          if (pendingYx) {
            const yx = await applyYunxiaoStatus(bugId, pendingYx);
            if (yx.updated) entry(s.id, "工作台", `已将云效 Bug 状态更新为「${yx.statusName}」`);
            else if (yx.error) entry(s.id, "工作台", `云效状态更新失败：${yx.error}`);
          }
          await runPostDelivery(s, pendingPost, { repoLocked: true });
          return;
        }
      }
      agentPrompt = buildPushResolutionPrompt(s, pushPrep);
    } else if (isTestMergeResolution) {
      testMergePrep = await beginTestMerge(s.cwd, s.branch);
      s.activeTestMerge = { ...testMergePrep, conflictPreview: "" };
      save(s);
      if (testMergePrep.mode !== "conflict") {
        // 远端 test 已变化导致本次无冲突（或已包含修复），工作台直接完成，无需 Agent。
        const prep = testMergePrep;
        const pushRes = prep.mode === "up_to_date" ? null : await pushTestBranch(s.cwd, prep);
        const restored = await finishTestMerge(s.cwd, prep, { keepMerge: Boolean(pushRes?.pushed) });
        testMergePrep = null;
        delete s.activeTestMerge;
        s.status = statusBeforeTurn;
        reportTestMerge(s, { pushRes, upstream: prep.upstream, restored, jenkinsAfter: Boolean(p.jenkinsAfter), byAgent: false });
        return;
      }
      agentPrompt = buildTestMergePrompt(testMergePrep);
    } else if (isJenkinsBuild) {
      agentPrompt = buildJenkinsPrompt(s);
    }

    const sessionsDir = path.join(root, "sessions", s.id);
    mkdirSync(sessionsDir, { recursive: true });
    const file = path.join(sessionsDir, "session.jsonl");
    if (pi && s.native && !existsSync(file))
      throw Error("原 Pi 会话文件不存在");
    const cli = (rt.cli = connect(
      s.agent,
      s.cwd,
      pi ? file : null,
      event,
      fail,
      { readOnly: s.permission === "read-only", permission: s.permission },
    ));
    const initCaps = await initialize(s.agent, cli);
    if (pi) {
      if (s.model) await cli.request("set_model", JSON.parse(s.model));
      if (s.effort)
        await cli.request("set_thinking_level", { level: s.effort });
      const state = await cli.request("get_state");
      if (s.native && state.sessionId !== s.native)
        throw Error("Pi 会话编号不一致");
      s.native = state.sessionId;
      save(s);
      const reply = await cli.request("prompt", {
        message: instructions + "\n\n" + agentPrompt,
        ...(p.image
          ? {
              images: [
                { type: "image", mimeType: p.image.mime, data: p.image.data },
              ],
            }
          : {}),
      });
      if (reply?.disposition === "handled") done();
    } else if (acp) {
      const opened = await openAcpSession(
        cli,
        initCaps || {},
        {
          cwd: s.cwd,
          sessionId: s.native,
          instructions,
          model: s.model,
          effort: s.effort,
          permission: s.permission,
        },
        acpSessionState,
      );
      s.native = opened.sessionId;
      save(s);
      const promptBlocks = [
        {
          type: "text",
          text: opened.prependInstructions ? `${instructions}\n\n${agentPrompt}` : agentPrompt,
        },
      ];
      if (p.image) {
        promptBlocks.push({
          type: "image",
          mimeType: p.image.mime,
          data: p.image.data,
        });
      }
      await cli.request(
        "session/prompt",
        { sessionId: s.native, prompt: promptBlocks },
        { timeoutMs: 0 },
      );
      rt.flushText();
      done();
    } else {
      const setup = {
        cwd: s.cwd,
        sandbox: s.permission === "full-access" ? "danger-full-access"
          : s.permission === "read-only" ? "read-only" : "workspace-write",
        approvalPolicy: ["ask", "auto-review"].includes(s.permission) ? "on-request" : "never",
        approvalsReviewer: s.permission === "auto-review" ? "auto_review" : "user",
        config: { "sandbox_workspace_write.network_access": ["workspace-write", "full-access"].includes(s.permission) },
        developerInstructions: instructions,
      };
      const projectId = s.native ? null : await codexProject(cli, s.repo);
      const requestThread = () => cli.request(
        s.native ? "thread/resume" : "thread/start",
        s.native
          ? { ...setup, threadId: s.native }
          : { ...setup, ephemeral: false, projectId },
      );
      let thread;
      try {
        ({ thread } = await requestThread());
      } catch (err) {
        if (s.native && /already has an active writer/i.test(err?.message || "")) {
          await new Promise((resolve) => setTimeout(resolve, 600));
          ({ thread } = await requestThread());
        } else {
          throw err;
        }
      }
      if (s.native && s.native !== thread.id)
        throw Error("Codex 会话编号不一致");
      if (!s.native && thread.projectId !== projectId)
        throw Error("Codex 未将会话关联到当前仓库项目，请检查 Codex CLI 与 Codex App 是否使用同一数据目录");
      s.native = thread.id;
      save(s);
      if (!s.nativeNamed) {
        await cli.request("thread/name/set", { threadId: s.native, name: s.title });
        s.nativeNamed = true;
        save(s);
      }
      const input = [{ type: "text", text: agentPrompt }];
      if (p.image)
        input.push({
          type: "image",
          url: "data:" + p.image.mime + ";base64," + p.image.data,
        });
      await cli.request("turn/start", {
        threadId: s.native,
        input,
        ...(s.model ? { model: s.model } : {}),
        ...(s.effort ? { effort: s.effort } : {}),
      });
    }
    await finished;
    if (isTestMergeResolution && testMergePrep) {
      const turnEntries = db.prepare("SELECT role,body,tool FROM entries WHERE session=? AND seq>? ORDER BY seq").all(s.id, turnStartSeq);
      const agentTouched = [...extractSessionFiles(turnEntries, s.cwd)];
      const prep = testMergePrep;
      let pushRes;
      try {
        pushRes = await completeAgentTestMerge(s.cwd, prep, agentTouched);
      } catch (err) {
        pushRes = { pushed: false, upstream: prep.upstream, summary: err.message, rawError: "" };
      }
      const restored = await finishTestMerge(s.cwd, prep, { keepMerge: pushRes.pushed });
      testMergePrep = null;
      delete s.activeTestMerge;
      s.status = statusBeforeTurn;
      reportTestMerge(s, { pushRes, upstream: prep.upstream, restored, jenkinsAfter: Boolean(p.jenkinsAfter), byAgent: true });
    } else if (isJenkinsBuild) {
      s.status = statusBeforeTurn;
    } else if (isPushResolution && pushPrep) {
      const turnEntries = db.prepare("SELECT role,body,tool FROM entries WHERE session=? AND seq>? ORDER BY seq").all(s.id, turnStartSeq);
      const agentTouched = [...extractSessionFiles(turnEntries, s.cwd)];
      const pushRes = await completeAgentRebaseAndPush(s.cwd, s.branch, pushPrep, agentTouched);
      const restored = await cleanupAgentRebaseState(s.cwd, pushPrep.stash);
      pushPrep.stash = null;
      delete s.activePushStash;
      if (pushRes.pushed) {
        const pendingYx = s.pendingDelivery?.yunxiaoStatus || null;
        const pendingPost = s.pendingDelivery?.postDelivery || null;
        const bugId = sessionBugId(s.id, s);
        s.commit = pushRes.commit;
        s.pushed = true;
        s.status = "已完成";
        s.completedAt = new Date().toISOString();
        s.hasChanges = false;
        s.hasSessionChanges = false;
        s.deliveryReady = false;
        delete s.deliveryBlockedReason;
        delete s.pendingDelivery;
        delete s.pushFailure;
        save(s);
        markBugResolved(bugId);
        entry(s.id, "工作台", `Agent 已解决冲突并成功推送到远端分支 ${pushRes.upstream}（${pushRes.shortCommit}）`);
        if (restored.warning) entry(s.id, "工作台", restored.warning);
        if (pendingYx) {
          const yx = await applyYunxiaoStatus(bugId, pendingYx);
          if (yx.updated) entry(s.id, "工作台", `已将云效 Bug 状态更新为「${yx.statusName}」`);
          else if (yx.error) entry(s.id, "工作台", `云效状态更新失败：${yx.error}`);
        }
        await runPostDelivery(s, pendingPost, { repoLocked: true });
      } else {
        s.commit = pushRes.commit || previousCommit;
        s.pushed = false;
        s.status = "回合结束";
        s.pushFailure = toPushFailureRecord(pushRes);
        s.hasChanges = Boolean(await git(s.cwd, "status", "--porcelain") || await git(s.cwd, "diff", "--stat", s.base, "HEAD"));
        s.deliveryReady = false;
        s.deliveryBlockedReason = "push_failed";
        entry(s.id, "工作台", "推送仍未成功，已保持打断状态：" + pushRes.summary);
        if (restored.warning) entry(s.id, "工作台", restored.warning);
      }
    } else {
      s.status = "回合结束";
      await refreshSessionDeliveryState(s);
    }
  } catch (e) {
    rt.flushText();
    if (testMergePrep) {
      const restored = await finishTestMerge(s.cwd, testMergePrep).catch(() => ({ warning: null }));
      testMergePrep = null;
      delete s.activeTestMerge;
      if (restored?.warning) entry(s.id, "工作台", restored.warning);
    }
    if (pushPrep) {
      const restored = await cleanupAgentRebaseState(s.cwd, pushPrep.stash).catch(() => ({ warning: null }));
      pushPrep = null;
      delete s.activePushStash;
      if (restored?.warning) entry(s.id, "工作台", restored.warning);
    }
    if (isPostDelivery) {
      const msg = (rt.cancelled || e).message || String(e);
      entry(s.id, "工作台", isTestMergeResolution
        ? `合并到 test 回合未完成（已恢复工作区现场）：${msg}`
        : `Jenkins 构建回合未完成：${msg}`);
      s.status = statusBeforeTurn;
    } else if (isPushResolution) {
      const msg = (rt.cancelled || e).message;
      entry(s.id, "工作台", "自动解决并推送未完成（已自动恢复工作区现场）：" + msg);
      s.commit = previousCommit;
      s.pushed = false;
      s.status = "回合结束";
      s.pushFailure = {
        ...(s.pushFailure || { stage: "rebase", reason: "conflict", conflictFiles: [], remoteCommits: [], remoteRef: "", behindCount: 0 }),
        summary: msg,
        at: new Date().toISOString(),
      };
    } else {
      const rawMsg = (rt.cancelled || e).message || String(e);
      const friendlyMsg = /already has an active writer/i.test(rawMsg)
        ? `当前 Codex 对话正被 Codex App 或其他进程占用（${rawMsg}）。请等待 Codex App 中该会话运行结束或切换离开该会话后，点击上方消息的「重新发送」或「编辑消息」重试。`
        : rawMsg;
      entry(s.id, "系统", friendlyMsg);
      s.status = "已暂停";
    }
  } finally {
    if (testMergePrep) {
      await finishTestMerge(s.cwd, testMergePrep).catch(() => {});
      testMergePrep = null;
      delete s.activeTestMerge;
    }
    if (pushPrep) {
      await cleanupAgentRebaseState(s.cwd, pushPrep.stash).catch(() => {});
      pushPrep = null;
      delete s.activePushStash;
    }
    rt.flushText();
    clearTimeout(timeout);
    rt.cli?.close();
    active.delete(s.id);
    save(s);
  }
}
function send(p) {
  p = { ...p, taskDelivery: false };
  enqueueMessage(p);
}
function enqueueMessage(p) {
  const s = get(p.id);
  if (p.permission != null) resolvePermission(s.agent, p.permission);
  if (locks.has(s.id) || s.status === "已合并") throw Error("当前任务无法发送");
  if (s.workspaceMode === "direct" && locks.has(s.repo) && !active.has(s.id))
    throw Error("项目目录正在被其他操作使用，请稍后再发送");
  const text = typeof p.text === "string" ? p.text : "";
  if (!text.trim() && !p.image) throw Error("请输入消息或添加图片");
  if (
    p.image &&
    (!["image/png", "image/jpeg", "image/webp"].includes(p.image.mime) ||
      typeof p.image.data !== "string" ||
      p.image.data.length > 12 * 1024 * 1024)
  )
    throw Error("图片格式或大小不支持");
  const media = p.image ? persistChatImage(s.id, p.image) : null;
  const payload = { ...p, text, ...(media ? { media } : {}) };
  db.prepare("INSERT INTO outbox(session,payload) VALUES(?,?)").run(s.id, JSON.stringify(payload));
  if (active.has(s.id)) entry(s.id, "排队", text, null, media);
  else startNextMessage(s);
}
function startNextMessage(s) {
  if (active.has(s.id)) return false;
  const queued = db.prepare("SELECT seq,payload FROM outbox WHERE session=? ORDER BY seq LIMIT 1").get(s.id);
  if (!queued) return false;
  void run(s, JSON.parse(queued.payload), queued.seq)
    .then(() => { if (s.status !== "已暂停") startNextMessage(s); })
    .catch(e => { s.status = "已暂停"; save(s); entry(s.id, "工作台", e.message); });
  return true;
}
async function merge({ id, revision }) {
  return exclusive(id, async () => {
    const s = get(id);
    if (active.has(id) || s.status === "已合并" || db.prepare("SELECT 1 FROM outbox WHERE session=?").get(id))
      throw Error("请等待 Agent 停止工作后再合并");
    if (s.workspaceMode === "direct") throw Error("直接修改模式的代码已在项目当前分支上，请自行管理提交，无需合并");
    // Two tasks targeting the same repository must not merge concurrently.
    return exclusive(s.repo, async () => {
      s.commit = await mergeReviewed(s, revision);
      s.status = "已合并";
      save(s);
      entry(id, "工作台", "已按用户确认合并到 " + s.branch);
    });
  });
}
async function request(route, body, accessToken = token, method) {
  if (!accessToken) throw Error("请先配置云效凭据");
  const effectiveMethod = method || (body ? "POST" : "GET");
  const res = await fetch("https://openapi-rdc.aliyuncs.com/oapi/v1/" + route, {
    method: effectiveMethod,
    redirect: "error",
    signal: AbortSignal.timeout(30000),
    headers: {
      "x-yunxiao-token": accessToken,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const status = typeof res.status === "number" ? res.status : (res.ok ? 200 : 500);
  if (typeof res.text === "function") {
    const text = await res.text();
    return [parseYunxiaoResponse(status, text, effectiveMethod), res.headers];
  }
  if (!res.ok) throw Error("云效请求失败 HTTP " + status);
  if (status === 204) return [null, res.headers];
  return [await res.json(), res.headers];
}
function bugScope(cloud) {
  const prefix = (cloud?.org || "") + "/";
  return cloud?.project === "*"
    ? { clause: "instr(b.project, ?) = 1", value: prefix, prefix }
    : { clause: "b.project = ?", value: prefix + (cloud?.project || ""), prefix };
}

const bugMetadata = "m.webStatus, m.sourceUrl, m.createdAt, m.updatedAt, m.resolvedAt, m.localRepair";
function currentBug(id) {
  const scope = bugScope(setting("cloud"));
  const bug = db.prepare(
    `SELECT b.*,d.note,d.status,d.priority,d.assignee,${bugMetadata}
     FROM bugs b LEFT JOIN bug_details d ON d.id=b.id
     LEFT JOIN bug_import_fields m ON m.id=b.id WHERE b.id=? AND ${scope.clause}`,
  ).get(id, scope.value);
  if (!bug) throw Error("当前项目中找不到该 Bug");
  return { ...bug, description: bugDescription(bug.description), projectId: bug.project.slice(scope.prefix.length) };
}

async function loadBugContent(id, org) {
  const cached = currentBug(id);
  let remote;
  try {
    remote = await fetchBug(request, org, id);
  } catch (error) {
    return { ...cached, warning: "云效正文加载失败：" + error.message + "。当前显示本地信息。" };
  }
  if (remote.space?.id && remote.space.id !== cached.projectId)
    throw Error("该 Bug 的云效项目已变化，请重新同步");
  const description = bugDescription(remote.description);
  if (typeof remote.description !== "undefined" && remote.description !== null)
    db.prepare("UPDATE bugs SET description=? WHERE id=? AND project=?").run(description, id, cached.project);
  return { ...cached, description: remote.description == null ? cached.description : description, warning: "" };
}

async function syncCloud() {
  const cloud = setting("cloud");
  const accessToken = token;
  if (!accessToken || !cloud?.org || !cloud.project) throw Error("请配置云效凭据与项目");
  const scope = bugScope(cloud);
  const tracked = db.prepare(`SELECT b.id, b.project FROM bugs b WHERE ${scope.clause}`)
    .all(scope.value).map(row => ({ id: row.id, projectId: row.project.slice(scope.prefix.length) }));
  const items = await fetchBugs((route, body) => request(route, body, accessToken), cloud, tracked, reportSync);
  const latest = setting("cloud");
  if (accessToken !== token || latest?.org !== cloud.org || latest.project !== cloud.project || latest.auto !== cloud.auto)
    throw Error("云效配置已变化，请重新同步");

  const baselineKey = cloud.org + "/" + cloud.project;
  const queueNew = cloud.auto && setting("baseline") === baselineKey;
  const bindings = new Map(projects().map(row => [row.project_id, row]));
  const putBug = db.prepare(`INSERT INTO bugs(id,project,title,description,queued,assigned) VALUES(?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET project=excluded.project,title=excluded.title,assigned=excluded.assigned,
    description=COALESCE(NULLIF(excluded.description,''),bugs.description)
    WHERE instr(bugs.project,?)=1`);
  const putDetails = db.prepare(`INSERT INTO bug_details(id,status,priority,assignee) VALUES(?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET status=excluded.status,priority=excluded.priority,assignee=excluded.assignee`);
  const clearQueue = db.prepare("UPDATE bugs SET queued=0 WHERE id=?");
  const previousDetails = db.prepare("SELECT status FROM bug_details WHERE id=?");
  const resetImportedRepair = db.prepare("UPDATE bug_import_fields SET webStatus='pending',resolvedAt=NULL,localRepair=0 WHERE id=? AND webStatus='resolved' AND (localRepair IS NOT 1 OR ?)");
  const archiveCompletedRepair = db.prepare(`UPDATE sessions SET data=json_set(data,'$.bugId',bug),bug=NULL
    WHERE bug=? AND json_extract(data,'$.status') IN ('已合并','已完成')`);
  db.exec("BEGIN IMMEDIATE");
  try {
    let discovered = false;
    for (const { bug, projectId, projectName, assigned } of items) {
      const previous = bindings.get(projectId);
      if (!previous || (projectName && previous.name === projectId && previous.name !== projectName)) {
        bindings.set(projectId, { ...previous, project_id: projectId, name: projectName || projectId });
        discovered = true;
      }
      const closed = ["Fixed", "Closed", "Won't Fix"].includes(bug.status?.nameEn);
      const eligible = assigned && !closed && canAutoRepair(bindings.get(projectId));
      const write = putBug.run(bug.id, scope.prefix + projectId, bug.subject, bugDescription(bug.description),
        Number(eligible && queueNew), Number(assigned), scope.prefix);
      if (!write.changes) throw Error("云效 Bug ID 与其他组织的本地数据冲突");
      const fields = bug.customFieldValues || [];
      const priority = (fields.find(f => ["优先级", "Priority"].includes(f.fieldName))
        || fields.find(f => ["严重程度", "Severity"].includes(f.fieldName)))?.values?.[0]?.displayValue || "";
      const sourceStatus = bug.status?.displayName || bug.status?.name || "";
      if (isReopenedStatus(sourceStatus)) {
        const reopened = !isReopenedStatus(previousDetails.get(bug.id)?.status);
        resetImportedRepair.run(bug.id, Number(reopened));
        if (reopened) archiveCompletedRepair.run(bug.id);
      }
      putDetails.run(bug.id, sourceStatus, priority,
        bug.assignedTo?.name || bug.assignedTo?.displayName || "");
      if (!eligible) clearQueue.run(bug.id);
    }
    if (discovered) saveSetting("projects", [...bindings.values()]);
    saveSetting("baseline", baselineKey);
    saveSetting("syncError", null);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  const existing = new Set(tracked.map(row => row.id));
  const summary = { total: items.length, created: items.filter(({ bug }) => !existing.has(bug.id)).length };
  notify();
  if (!cloud.auto) return summary;
  const queued = db.prepare(`SELECT b.id,b.project FROM bugs b WHERE ${scope.clause} AND b.queued=1`).all(scope.value);
  const failures = [];
  if (queued.length) reportSync("正在准备自动修复任务…");
  for (const bug of queued) {
    const current = setting("cloud");
    if (active.size >= 2 || !current?.auto || current.org !== cloud.org || current.project !== cloud.project) break;
    const projectId = bug.project.slice(scope.prefix.length);
    try {
      const id = await startBug({ bug: bug.id, agent: current.agent, projectId }, true);
      if (id) clearQueue.run(bug.id);
    } catch (error) {
      failures.push(`${bug.id}：${error.message}`);
    }
  }
  if (failures.length)
    throw Error("云效已同步，部分修复任务启动失败，将在下次同步重试。\n" + failures.join("\n"));
  return summary;
}
function sync() {
  if (!syncing) syncing = syncCloud().finally(() => { syncing = null; reportSync(""); });
  return syncing;
}
const startingBugs = new Map();
async function deleteSession({ id }) {
  const row = db.prepare("SELECT bug,data FROM sessions WHERE id=?").get(id);
  if (!row) return;
  const session = JSON.parse(row.data);
  if (session.deletedAt) return;
  if (active.has(id) || locks.has(id) || (row.bug && startingBugs.has(row.bug)))
    throw Error("对话仍在运行或处理操作，请结束后再删除");
  return exclusive(id, async () => {
    if (session.workspaceMode !== "direct") {
      const expected = path.join(root, "worktrees", id);
      if (session.cwd !== expected || path.resolve(session.repo) === expected)
        throw Error("对话工作树路径不符合预期，已取消删除");
      const worktrees = (await git(session.repo, "worktree", "list", "--porcelain", "-z"))
        .split("\0").filter(field => field.startsWith("worktree "))
        .map(field => field.slice("worktree ".length));
      if (worktrees[0] === expected)
        throw Error("不能删除主仓库工作树");
      if (worktrees.includes(expected)) {
        await git(session.repo, "worktree", "remove", "--force", expected);
      } else if (existsSync(expected)) {
        throw Error("对话目录未登记为 Git 工作树，已取消删除");
      }
    }
    session.deletedAt = new Date().toISOString();
    session.bugId = row.bug ?? session.bugId;
    db.exec("BEGIN");
    try {
      db.prepare("UPDATE sessions SET bug=NULL,data=? WHERE id=?").run(JSON.stringify(session), id);
      db.prepare("DELETE FROM outbox WHERE session=?").run(id);
      if (row.bug) {
        db.prepare("UPDATE bugs SET queued=0 WHERE id=?").run(row.bug);
        const merged = session.status === "已合并" || session.status === "已完成";
        db.prepare(`INSERT INTO bug_import_fields(id,webStatus,localRepair) VALUES(?,?,?)
          ON CONFLICT(id) DO UPDATE SET webStatus=excluded.webStatus,localRepair=excluded.localRepair,
            resolvedAt=CASE WHEN excluded.localRepair=1 THEN bug_import_fields.resolvedAt ELSE NULL END`)
          .run(row.bug, merged ? "resolved" : "pending", Number(merged));
      }
      db.exec("COMMIT");
    } catch (error) { db.exec("ROLLBACK"); throw error; }
    notify();
  });
}
async function startBug(p, automatic = false) {
  const cloud = setting("cloud");
  const bug = currentBug(p.bug);
  if (p.projectId != null && p.projectId !== bug.projectId)
    throw Error("当前云效项目已变化，请重新打开 Bug");
  const starting = startingBugs.get(bug.id);
  const found = starting || db.prepare("SELECT id,json_extract(data,'$.repo') AS repo FROM sessions WHERE bug=?").get(bug.id);
  if (found) {
    if (p.repairRepo != null && p.repairRepo !== found.repo)
      throw Error("此 Bug 已在其他修复仓库创建任务，请打开已有对话");
    if (!starting) return found.id;
    const id = await starting.task;
    if (!id && !automatic) throw Error("修复仓库配置已变化，请重新选择");
    return id;
  }
  const project = projects().find(row => row.project_id === bug.projectId);
  if (automatic && !canAutoRepair(project)) return;
  const binding = selectedRepairRepo(project, p.repairRepo);
  if (automatic && locks.has(binding.repo_path)) return;
  const task = (async () => {
    const attachments = path.join(root, "attachments");
    const content = await loadBugContent(bug.id, cloud.org);
    const skippedAttachments = [];
    const files = await prepareFiles(
      request,
      cloud.org,
      content,
      attachments,
      { skipped: skippedAttachments },
    );
    const images = await prepareSupplementImages(db, bug.id, attachments);
    const current = currentBug(bug.id);
    function confirmTarget() {
      const latest = setting("cloud");
      if (latest?.org !== cloud.org || currentBug(bug.id).projectId !== bug.projectId)
        throw Error("当前云效项目或仓库已变化，请重试");
      const currentProject = projects().find(row => row.project_id === bug.projectId);
      if (automatic && (!latest.auto || !canAutoRepair(currentProject))) return false;
      const latestBinding = selectedRepairRepo(currentProject, p.repairRepo);
      if (latestBinding.repo_path !== binding.repo_path || latestBinding.branch !== binding.branch)
        throw Error("修复仓库配置已变化，请重试");
      return true;
    }
    if (!confirmTarget()) return;
    const id = await create({
      projectId: bug.projectId,
      repairRepo: binding.repo_path,
      agent: p.agent || cloud.agent,
      bug: bug.id,
      title: bug.title,
      model: p.model,
      effort: p.effort,
      permission: p.permission,
      expectedBranch: p.expectedBranch,
    }, confirmTarget);
    if (!id) return;
    enqueueMessage({
      id,
      taskDelivery: true,
      text: [
        p.text || BUG_TASK_INTRO,
        current.title,
        descriptionText(content.description),
        content.warning,
        skippedAttachments.length && "附件提示：" + skippedAttachments.join("；"),
        current.note && "补充说明：" + current.note,
        images.length && "补充截图（按说明中的顺序）：\n" + images.join("\n"),
        files.length && "附件（本机路径）：\n" + files.join("\n"),
      ]
        .filter(Boolean)
        .join("\n\n"),
      image: p.image,
    });
    db.prepare("UPDATE bugs SET queued=0 WHERE id=?").run(bug.id);
    return id;
  })();
  startingBugs.set(bug.id, { repo: binding.repo_path, task });
  try {
    return await task;
  } finally {
    startingBugs.delete(bug.id);
  }
}
function sessionBugId(id, session) {
  return db.prepare("SELECT bug FROM sessions WHERE id=?").get(id)?.bug || session?.bugId || null;
}
function markBugResolved(bugId) {
  if (!bugId) return;
  const now = new Date().toISOString();
  db.prepare(`INSERT INTO bug_import_fields(id,webStatus,localRepair,resolvedAt) VALUES(?,'resolved',1,?)
    ON CONFLICT(id) DO UPDATE SET webStatus='resolved',localRepair=1,
      resolvedAt=COALESCE(bug_import_fields.resolvedAt,excluded.resolvedAt)`).run(bugId, now);
  db.prepare("UPDATE bugs SET queued=0 WHERE id=?").run(bugId);
}
async function applyYunxiaoStatus(bugId, yunxiaoStatus) {
  const statusId = typeof yunxiaoStatus === "string" ? yunxiaoStatus : yunxiaoStatus?.id;
  const statusName = typeof yunxiaoStatus === "object" ? yunxiaoStatus?.name : "";
  if (!bugId || !statusId) return { updated: false, statusName: "", error: null };
  const cloud = setting("cloud");
  if (!token || !cloud?.org) return { updated: false, statusName: "", error: "未配置云效凭据，未能同步云效状态" };
  try {
    const updated = await updateBugStatus(
      (route, body) => request(route, body, token),
      (route, body) => request(route, body, token, "PUT"),
      cloud.org,
      bugId,
      statusId,
      statusName,
    );
    if (updated.statusName) {
      db.prepare("INSERT INTO bug_details(id,status) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET status=excluded.status")
        .run(bugId, updated.statusName);
    }
    return { updated: true, statusName: updated.statusName || statusName || statusId, error: null };
  } catch (error) {
    return { updated: false, statusName: "", error: error.message };
  }
}
const handlers = {
  projects,
  branches,
  async saveProject({ id, config }) {
    if (!id?.trim() || !config.name?.trim()) throw Error("请填写项目 ID 和名称");
    if (id.trim() === "*") throw Error("仓库需要绑定到具体的云效项目");
    const refs = await branches({ repo: config.repo_path });
    if (!refs.current_branch) throw Error("请先在项目中切换到本地分支");
    const previous = projects().find(row => row.project_id === id);
    storeProject({ ...previous, project_id: id, name: config.name.trim(), repo_path: config.repo_path,
      branch: refs.current_branch, test_command: config.test_command || "" });
  },
  async saveRepairRepos({ id, repos }) {
    if (!Array.isArray(repos)) throw Error("请选择有效的修复仓库");
    const checked = [];
    for (const repo of repos) {
      if (!repo?.name?.trim()) throw Error("请填写修复仓库名称");
      const refs = await branches({ repo: repo.repo_path });
      if (!refs.current_branch) throw Error("请先在项目中切换到本地分支");
      if (realpathSync(await git(repo.repo_path, "rev-parse", "--show-toplevel")) !== repo.repo_path)
        throw Error("请选择本机仓库的根目录");
      checked.push({ ...repo, repo_path: repo.repo_path, name: repo.name.trim(), branch: refs.current_branch,
        test_command: repo.test_command || "" });
    }
    const project = projects().find(row => row.project_id === id);
    if (!project) throw Error("项目不存在");
    storeProject({ ...project, repair_repos: checked });
  },
  unbindProject({ id }) {
    const row = projects().find(item => item.project_id === id);
    if (!row) throw Error("项目不存在");
    storeProject({ ...row, repo_path: "", branch: "", test_command: "", preview_command: "", preview_env_files: [], preview_port: null });
  },
  defaultAgent({ agent }) {
    validateAgent(agent);
    saveSetting("defaultAgent", agent);
    const cloud = setting("cloud");
    if (cloud) saveSetting("cloud", { ...cloud, agent });
    notify();
  },
  async saveCodexDefaults({ model, effort }) {
    if (typeof model !== "string" || !model.trim() || typeof effort !== "string" || !effort.trim())
      throw Error("请选择默认模型和思考程度");
    const available = await handlers.catalog({ agent: "codex", model });
    if (!available.models.some(item => item.id === model)) throw Error("默认模型已不可用，请重新选择");
    if (!available.levels.includes(effort)) throw Error("此模型不支持所选思考程度，请重新选择");
    const defaults = { model, effort };
    saveSetting("codexDefaults", defaults);
    notify();
    return defaults;
  },
  async saveAntigravityDefaults({ model = "", effort = "" }) {
    const trimmedModel = typeof model === "string" ? model.trim() : "";
    const trimmedEffort = typeof effort === "string" ? effort.trim() : "";
    if (trimmedModel) {
      const available = await handlers.catalog({ agent: "antigravity", model: trimmedModel });
      if (available.models.length && !available.models.some(item => item.id === trimmedModel))
        throw Error("默认模型已不可用，请重新选择");
      if (trimmedEffort && available.levels.length && !available.levels.includes(trimmedEffort))
        throw Error("此模型不支持所选思考程度，请重新选择");
    }
    const defaults = { model: trimmedModel, effort: trimmedEffort };
    saveSetting("antigravityDefaults", defaults);
    notify();
    return defaults;
  },
  repository,
  startBug,
  deleteSession,
  async bugDetail({ id }) {
    const org = setting("cloud")?.org;
    const bug = await loadBugContent(id, org);
    const media = await previewFiles(request, org, bug);
    return { ...bug, ...media, supplement: readSupplement(db, id) };
  },
  async attachment({ id, fileId, dest }) {
    const bug = currentBug(id),
      org = setting("cloud").org;
    const file = (await filesFor(request, org, bug)).find(
      (v) => v.id === fileId,
    );
    if (!file) throw Error("附件不存在");
    if (dest) {
      await downloadToFile(request, org, bug, file, dest, 1024 * 1024 * 1024);
      return { saved: true };
    }
    return await download(request, org, bug, file);
  },
  saveNote({ id, note }) {
    const bug = currentBug(id);
    if (typeof note !== "string" || note.length > 50000)
      throw Error("补充说明最多 50000 字");
    if (note === bug.note) return;
    db.exec("BEGIN");
    try {
      db.prepare("INSERT INTO bug_details(id,note) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET note=excluded.note").run(id, note);
      db.prepare("UPDATE bug_supplements SET document=NULL,revision=revision+1,updated_at=CURRENT_TIMESTAMP WHERE id=?").run(id);
      db.exec("COMMIT");
    } catch (error) { db.exec("ROLLBACK"); throw error; }
  },
  create,
  send,
  merge,
  sync,
  cliPath({ agent, file }) {
    validateAgent(agent);
    overrides.set(agent, file);
    saveSetting("cliPaths", Object.fromEntries(overrides));
    notify();
  },
  worktree({ id }) { return get(id).cwd; },
  async snapshot({ id }) {
    const cloud = setting("cloud");
    const rows = projects();
    const scope = bugScope(cloud);
    const sessions = sessionSummaries();
    const session = sessions.find(session => session.id === id);
    if (session) {
      try {
        const [taskBranch, head, status, files] = await Promise.all([
          git(session.cwd, "branch", "--show-current"), git(session.cwd, "rev-parse", "--short", "HEAD"),
          git(session.cwd, "status", "--short"), git(session.cwd, "diff", "--stat", session.base, "HEAD"),
        ]);
        session.workspace = { taskBranch: taskBranch || "分离 HEAD", head, status, committedChanges: files };
      } catch (error) { session.workspace = { error: error.message }; }
    }
    const entries = session
      ? db.prepare("SELECT seq,role,body,tool,media FROM entries WHERE session=? ORDER BY seq")
          .all(id).map(({ tool, media, ...row }) => ({
            ...row,
            ...(tool ? { tool: JSON.parse(tool) } : {}),
            ...(media ? { media: JSON.parse(media) } : {}),
          }))
      : [];
    for (let i = 0; i < entries.length; i++) {
      const row = entries[i];
      if (row.role === "用户" && row.body.startsWith("请根据以下验证失败信息继续修复：\n")) {
        const prior = entries.slice(0, i).reverse().find(e => e.role === "验证失败");
        if (prior && row.body === "请根据以下验证失败信息继续修复：\n" + prior.body)
          row.role = "工作台 · 历史自动重修";
      }
    }
    return {
      sessions,
      entries: await taskPresentation(readableBugEntries(entries, session), path.join(root, "attachments")),
      live: active.get(id)?.delta || "",
      card: active.get(id)?.card || null,
      defaultAgent: setting("defaultAgent") || cloud?.agent || "codex",
      codexDefaults: codexDefaults(),
      antigravityDefaults: antigravityDefaults(),
      projects: rows,
      cloud,
      tokenConfigured: Boolean(token),
      syncProgress,
      error: setting("syncError"),
      bugs: db
        .prepare(
          `SELECT b.id,b.title,substr(b.project, ?) AS projectId,b.assigned,d.status,d.priority,d.assignee,
                  ${bugMetadata},s.id AS sessionId FROM bugs b
           LEFT JOIN bug_details d ON d.id=b.id LEFT JOIN sessions s ON s.bug=b.id
           LEFT JOIN bug_import_fields m ON m.id=b.id
           WHERE ${scope.clause}
             AND (
               b.assigned=1
               OR m.localRepair=1
               OR (m.webStatus='resolved' AND m.resolvedAt IS NOT NULL)
               OR json_extract(s.data,'$.status') IN ('已合并','已完成')
             )
           ORDER BY b.rowid DESC`,
        )
        .all(scope.prefix.length + 1, scope.value)
        .map(bug => isReopenedStatus(bug.status) && bug.webStatus === "resolved" && !bug.localRepair
          ? { ...bug, webStatus: "pending", resolvedAt: null } : bug),
      agents: ["codex", "antigravity", "pi"].map((agent) => {
        try {
          return { agent, path: executable(agent) };
        } catch {
          return { agent, path: null };
        }
      }),
    };
  },
  catalog: ({ agent, model }) => {
    const dir = path.join(root, "probe");
    mkdirSync(dir, { recursive: true });
    return catalog(agent, dir, model);
  },
  stop({ id }) {
    active.get(id)?.stop();
  },
  respond({ id, request, choice }) {
    const rt = active.get(id);
    if (
      !rt?.card ||
      rt.card.id !== request ||
      typeof choice !== "string" ||
      (rt.card.options.length && !rt.card.options.includes(choice))
    )
      throw Error("请求已失效");
    rt.card = null;
    rt.answer(choice);
    if (!rt.card) rt.more?.shift()?.();
    entry(id, "决定", choice);
    notify();
  },
  async review({ id }) {
    return exclusive(id, async () => {
      const s = get(id);
      if (s.workspaceMode === "direct") throw Error("直接修改模式无需合并，请使用查看目录改动");
      if (active.has(id)) throw Error("请等待 Agent 停止工作后再确认合并");
      return review(s);
    });
  },
  async deliveryPreview({ id }) {
    const s = get(id);
    if (s.workspaceMode !== "direct") throw Error("仅直接修改模式支持选择性提交");
    const bugId = sessionBugId(id, s);
    const bugRow = bugId
      ? db.prepare("SELECT b.title,d.status FROM bugs b LEFT JOIN bug_details d ON d.id=b.id WHERE b.id=?").get(bugId)
      : null;
    const entries = db.prepare("SELECT role,body,tool FROM entries WHERE session=? ORDER BY seq").all(id);
    const preview = await getDeliveryPreview(s.cwd, { ...s, bugTitle: bugRow?.title || s.bugTitle }, entries);
    return {
      ...preview,
      bugId,
      bugStatus: bugRow?.status || "",
      tokenConfigured: Boolean(token && setting("cloud")?.org),
    };
  },
  async bugStatuses({ id, bugId: directBugId }) {
    let bugId = directBugId;
    if (bugId) {
      currentBug(bugId);
    } else {
      const s = get(id);
      bugId = sessionBugId(id, s);
    }
    if (!bugId) return { currentId: "", currentName: "", statuses: [] };
    const cloud = setting("cloud");
    if (!token || !cloud?.org) throw Error("请先配置云效凭据");
    return fetchBugStatuses(request, cloud.org, bugId);
  },
  async updateBugStatus({ bugId, statusId, statusName }) {
    if (!bugId || !statusId) throw Error("缺少 Bug 或目标状态参数");
    currentBug(bugId);
    const cloud = setting("cloud");
    if (!token || !cloud?.org) throw Error("请先配置云效凭据");
    const updated = await updateBugStatus(
      (route, body) => request(route, body, token),
      (route, body) => request(route, body, token, "PUT"),
      cloud.org,
      bugId,
      statusId,
      statusName,
    );
    const confirmedName = updated.statusName || statusName || statusId;
    db.prepare("INSERT INTO bug_details(id,status) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET status=excluded.status")
      .run(bugId, confirmedName);
    if (isReopenedStatus(confirmedName)) {
      db.prepare("UPDATE bug_import_fields SET webStatus='pending',resolvedAt=NULL,localRepair=0 WHERE id=?").run(bugId);
      db.prepare(`UPDATE sessions SET data=json_set(data,'$.bugId',bug),bug=NULL
        WHERE bug=? AND json_extract(data,'$.status') IN ('已合并','已完成')`).run(bugId);
    } else if (confirmedName === "已修复" || confirmedName === "已关闭") {
      markBugResolved(bugId);
      const linked = db.prepare("SELECT id,data FROM sessions WHERE bug=? AND json_extract(data,'$.deletedAt') IS NULL").get(bugId);
      if (linked) {
        const linkedSession = JSON.parse(linked.data);
        if (linkedSession.status === "回合结束" && !linkedSession.hasChanges && !linkedSession.pushFailure && !(linkedSession.commit && !linkedSession.pushed)) {
          linkedSession.status = "已完成";
          linkedSession.completedAt = linkedSession.completedAt || new Date().toISOString();
          db.prepare("UPDATE sessions SET data=? WHERE id=?").run(JSON.stringify(linkedSession), linked.id);
        }
      }
    }
    notify();
    return { source_status: confirmedName };
  },
  async commitDelivery({ id, files, message, push = false, yunxiaoStatus = null, postDelivery = null }) {
    const result = await exclusive(id, async () => {
      const s = get(id);
      if (active.has(id) || db.prepare("SELECT 1 FROM outbox WHERE session=?").get(id))
        throw Error("请等待 Agent 停止工作后再提交");
      if (s.workspaceMode !== "direct") throw Error("仅直接修改模式支持选择性提交");
      const bugId = sessionBugId(id, s);
      return exclusive(s.repo, async () => {
        const committed = await selectiveCommit(s.cwd, s.branch, files, message);
        const summaryLine = String(message || "").trim().split("\n")[0];
        entry(id, "工作台", `已提交 ${files.length} 个文件（${committed.shortCommit}）：${summaryLine}`);

        if (!push) {
          s.commit = committed.commit;
          s.pushed = false;
          s.status = "已完成";
          s.completedAt = new Date().toISOString();
          s.hasChanges = false;
          s.hasSessionChanges = false;
          s.deliveryReady = false;
          delete s.deliveryBlockedReason;
          delete s.pendingDelivery;
          delete s.pushFailure;
          save(s);
          markBugResolved(bugId);
          const yunxiaoResult = await applyYunxiaoStatus(bugId, yunxiaoStatus);
          if (yunxiaoResult.updated) {
            entry(id, "工作台", `已将云效 Bug 状态更新为「${yunxiaoResult.statusName}」`);
          } else if (yunxiaoResult.error) {
            entry(id, "工作台", `云效状态更新失败：${yunxiaoResult.error}`);
          }
          notify();
          return {
            commit: committed.commit,
            shortCommit: committed.shortCommit,
            branch: committed.branch,
            pushed: false,
            interrupted: false,
            failure: null,
            pushError: null,
            rebasedCount: 0,
            yunxiaoUpdated: yunxiaoResult.updated,
            yunxiaoStatusName: yunxiaoResult.statusName,
            yunxiaoError: yunxiaoResult.error,
          };
        }

        // Pre-push pull/rebase + push: do NOT mark completed or update Yunxiao unless push succeeds!
        s.commit = committed.commit;
        s.pushed = false;
        s.pendingDelivery = {
          commit: committed.commit,
          prevHead: committed.prevHead,
          files: committed.files,
          message,
          yunxiaoStatus,
          postDelivery,
        };
        save(s);

        const syncRes = await syncAndPushBranch(s.cwd, s.branch);
        if (!syncRes.pushed) {
          const failure = toPushFailureRecord(syncRes);
          s.commit = syncRes.commit || committed.commit;
          s.pushed = false;
          s.status = "回合结束";
          s.pushFailure = failure;
          save(s);
          entry(id, "工作台", `推送已打断（本地提交 ${failure.shortCommit || committed.shortCommit} 已保留，会话未结单）：${failure.summary}`);
          if (syncRes.stashWarning) entry(id, "工作台", syncRes.stashWarning);
          notify();
          return {
            commit: s.commit,
            shortCommit: s.commit.slice(0, 7),
            branch: s.branch,
            pushed: false,
            interrupted: true,
            failure,
            pushError: failure.summary,
            rebasedCount: 0,
            yunxiaoUpdated: false,
            yunxiaoStatusName: "",
            yunxiaoError: null,
          };
        }

        s.commit = syncRes.commit;
        s.pushed = true;
        s.status = "已完成";
        s.completedAt = new Date().toISOString();
        s.hasChanges = false;
        s.hasSessionChanges = false;
        s.deliveryReady = false;
        delete s.deliveryBlockedReason;
        delete s.pendingDelivery;
        delete s.pushFailure;
        save(s);
        markBugResolved(bugId);
        if (syncRes.rebasedCount > 0) {
          entry(id, "工作台", `已拉取远端 ${syncRes.rebasedCount} 个最新提交完成变基，并推送到 ${syncRes.upstream}（${syncRes.shortCommit}）`);
        } else {
          entry(id, "工作台", `已推送到远端分支 ${syncRes.upstream}`);
        }
        if (syncRes.stashWarning) entry(id, "工作台", syncRes.stashWarning);
        const yunxiaoResult = await applyYunxiaoStatus(bugId, yunxiaoStatus);
        if (yunxiaoResult.updated) {
          entry(id, "工作台", `已将云效 Bug 状态更新为「${yunxiaoResult.statusName}」`);
        } else if (yunxiaoResult.error) {
          entry(id, "工作台", `云效状态更新失败：${yunxiaoResult.error}`);
        }
        notify();
        return {
          commit: syncRes.commit,
          shortCommit: syncRes.shortCommit,
          branch: syncRes.branch,
          pushed: true,
          interrupted: false,
          failure: null,
          pushError: null,
          rebasedCount: syncRes.rebasedCount,
          yunxiaoUpdated: yunxiaoResult.updated,
          yunxiaoStatusName: yunxiaoResult.statusName,
          yunxiaoError: yunxiaoResult.error,
        };
      });
    });
    if (result.pushed) result.postDelivery = await runPostDelivery(get(id), postDelivery);
    return result;
  },
  async pushDelivery({ id, yunxiaoStatus = null, postDelivery = null }) {
    let targetPost = null;
    const result = await exclusive(id, async () => {
      const s = get(id);
      if (active.has(id) || db.prepare("SELECT 1 FROM outbox WHERE session=?").get(id))
        throw Error("请等待 Agent 停止工作后再推送");
      if (s.workspaceMode !== "direct") throw Error("仅直接修改模式支持推送");
      const bugId = sessionBugId(id, s);
      return exclusive(s.repo, async () => {
        const targetYunxiao = yunxiaoStatus || s.pendingDelivery?.yunxiaoStatus || null;
        targetPost = postDelivery || s.pendingDelivery?.postDelivery || null;
        const syncRes = await syncAndPushBranch(s.cwd, s.branch);
        if (!syncRes.pushed) {
          const failure = toPushFailureRecord(syncRes);
          s.commit = syncRes.commit || s.commit;
          s.pushed = false;
          s.status = "回合结束";
          s.pushFailure = failure;
          if (targetYunxiao || targetPost) {
            s.pendingDelivery = { ...(s.pendingDelivery || {}), yunxiaoStatus: targetYunxiao, postDelivery: targetPost };
          }
          save(s);
          entry(id, "工作台", `推送已打断：${failure.summary}`);
          if (syncRes.stashWarning) entry(id, "工作台", syncRes.stashWarning);
          notify();
          return {
            pushed: false,
            interrupted: true,
            failure,
            branch: s.branch,
            upstream: failure.remoteRef,
            commit: s.commit || "",
            shortCommit: s.commit ? s.commit.slice(0, 7) : "",
            rebasedCount: 0,
            yunxiaoUpdated: false,
            yunxiaoStatusName: "",
            yunxiaoError: null,
          };
        }
        s.commit = syncRes.commit;
        s.pushed = true;
        s.status = "已完成";
        s.completedAt = s.completedAt || new Date().toISOString();
        s.hasChanges = false;
        s.hasSessionChanges = false;
        s.deliveryReady = false;
        delete s.deliveryBlockedReason;
        delete s.pendingDelivery;
        delete s.pushFailure;
        save(s);
        markBugResolved(bugId);
        if (syncRes.rebasedCount > 0) {
          entry(id, "工作台", `已拉取远端 ${syncRes.rebasedCount} 个最新提交完成变基，并推送到 ${syncRes.upstream}（${syncRes.shortCommit}）`);
        } else {
          entry(id, "工作台", `已推送到远端分支 ${syncRes.upstream}`);
        }
        if (syncRes.stashWarning) entry(id, "工作台", syncRes.stashWarning);
        const yx = await applyYunxiaoStatus(bugId, targetYunxiao);
        if (yx.updated) {
          entry(id, "工作台", `已将云效 Bug 状态更新为「${yx.statusName}」`);
        } else if (yx.error) {
          entry(id, "工作台", `云效状态更新失败：${yx.error}`);
        }
        notify();
        return {
          pushed: true,
          interrupted: false,
          failure: null,
          branch: syncRes.branch,
          upstream: syncRes.upstream,
          commit: syncRes.commit,
          shortCommit: syncRes.shortCommit,
          rebasedCount: syncRes.rebasedCount,
          yunxiaoUpdated: yx.updated,
          yunxiaoStatusName: yx.statusName,
          yunxiaoError: yx.error,
        };
      });
    });
    if (result.pushed) result.postDelivery = await runPostDelivery(get(id), targetPost);
    return result;
  },
  async undoDeliveryCommit({ id }) {
    return exclusive(id, async () => {
      const s = get(id);
      if (active.has(id) || db.prepare("SELECT 1 FROM outbox WHERE session=?").get(id))
        throw Error("请等待 Agent 停止工作后再操作");
      if (!s.pendingDelivery?.commit || !s.pendingDelivery?.prevHead)
        throw Error("没有可自动撤销的待推送本地提交");
      return exclusive(s.repo, async () => {
        const undone = await undoSelectiveCommit(
          s.cwd,
          s.branch,
          s.pendingDelivery.commit,
          s.pendingDelivery.prevHead,
          s.pendingDelivery.files,
        );
        s.commit = null;
        s.pushed = false;
        s.status = "回合结束";
        s.hasChanges = true;
        s.hasSessionChanges = true;
        s.deliveryReady = true;
        delete s.deliveryBlockedReason;
        delete s.pendingDelivery;
        delete s.pushFailure;
        save(s);
        entry(id, "工作台", `已撤销本地提交，改动已退回工作区未提交状态（HEAD -> ${undone.shortHead}）`);
        notify();
        return undone;
      });
    });
  },
  async resolvePushWithAgent({ id, yunxiaoStatus = null, postDelivery = null }) {
    const s = get(id);
    if (active.has(id) || db.prepare("SELECT 1 FROM outbox WHERE session=?").get(id))
      throw Error("Agent 正在运行中，请稍候");
    if (s.workspaceMode !== "direct") throw Error("仅直接修改模式支持自动拉取变基与推送");
    if (yunxiaoStatus || postDelivery) {
      s.pendingDelivery = {
        ...(s.pendingDelivery || {}),
        ...(yunxiaoStatus ? { yunxiaoStatus } : {}),
        ...(postDelivery ? { postDelivery } : {}),
      };
      save(s);
    }
    enqueueMessage({
      id,
      taskDelivery: false,
      pushResolution: true,
      text: "请拉取当前分支最新远端代码，解决合并冲突或推送阻碍，确保最终完成推送。",
    });
    return { started: true };
  },
  async completeSession({ id, yunxiaoStatus = null }) {
    return exclusive(id, async () => {
      const s = get(id);
      if (active.has(id) || db.prepare("SELECT 1 FROM outbox WHERE session=?").get(id))
        throw Error("请等待 Agent 停止工作后再标记完成");
      const bugId = sessionBugId(id, s);
      s.status = "已完成";
      s.completedAt = new Date().toISOString();
      s.hasChanges = false;
      s.hasSessionChanges = false;
      s.deliveryReady = false;
      delete s.deliveryBlockedReason;
      save(s);
      markBugResolved(bugId);
      entry(id, "工作台", "已确认完成并结单");
      const yunxiaoResult = await applyYunxiaoStatus(bugId, yunxiaoStatus);
      if (yunxiaoResult.updated) {
        entry(id, "工作台", `已将云效 Bug 状态更新为「${yunxiaoResult.statusName}」`);
      } else if (yunxiaoResult.error) {
        entry(id, "工作台", `云效状态更新失败：${yunxiaoResult.error}`);
      }
      notify();
      return {
        completed: true,
        yunxiaoUpdated: yunxiaoResult.updated,
        yunxiaoStatusName: yunxiaoResult.statusName,
        yunxiaoError: yunxiaoResult.error,
      };
    });
  },
  async diff({ id }) {
    const s = get(id);
    if (s.workspaceMode === "direct") {
      const branch = await git(s.cwd, "branch", "--show-current");
      if (branch !== s.branch) throw Error("项目分支已变化，请切回启动时的分支后查看改动");
      const [diff, untracked] = await Promise.all([
        git(s.cwd, "diff", "--no-ext-diff", "--no-textconv", s.base),
        git(s.cwd, "ls-files", "--others", "--exclude-standard"),
      ]);
      return "以下是项目目录相对启动时提交的改动，可能包含任务开始前已有的内容。未跟踪文件仅列出路径，不写入暂存区。\n\n" +
        (diff || "暂无已跟踪文件改动") + (untracked ? "\n\n未跟踪文件：\n" + untracked : "");
    }
    return (await review(s)).diff || "暂无改动";
  },
  credential(p) {
    token = p.token;
    notify();
    if (setting("cloud")) scheduleSync();
  },
  configure(p) {
    validateAgent(p.agent);
    if (!p.org?.trim() || !p.project?.trim())
      throw Error("请填写组织和项目 ID");
    const allProjects = p.project.trim() === "*";
    const repo = allProjects ? "" : p.repo || "";
    if (repo && !permittedRepo(repo)) throw Error("请选择仓库");
    const rows = projects();
    const selectedProject = rows.find(row => row.project_id === p.project.trim());
    const configured = { ...selectedProject, repo_path: repo, test_command: p.test };
    if (p.auto && !(allProjects ? rows : [configured]).some(row =>
      repairRepos(row).length > 0
    )) throw Error("自动派单需要已绑定的仓库");
    if (setting("cloud") && setting("cloud").project !== p.project.trim()) saveSetting("projects", projects());
    if (!setting("cloud")?.auto && p.auto) saveSetting("baseline", null);
    saveSetting("cloud", {
      repo,
      org: p.org.trim(),
      project: p.project.trim(),
      auto: Boolean(p.auto),
      test: allProjects ? "" : p.test || "",
      agent: p.agent,
    });
    notify();
  },
};
const migration = (async () => {
  // Retain historical entries, but retire validation/plan gates and queued automatic retries.
  for (const row of db.prepare("SELECT seq,payload FROM outbox").all()) {
    if (JSON.parse(row.payload).verificationRetry)
      db.prepare("DELETE FROM outbox WHERE seq=?").run(row.seq);
  }
  for (const { data } of db.prepare("SELECT data FROM sessions WHERE json_extract(data,'$.deletedAt') IS NULL").all()) {
    const s = JSON.parse(data);
    if (s.activePushStash && s.cwd && existsSync(s.cwd)) {
      await cleanupAgentRebaseState(s.cwd, s.activePushStash).catch(() => {});
      delete s.activePushStash;
    }
    if (s.activeTestMerge && s.cwd && existsSync(s.cwd)) {
      await finishTestMerge(s.cwd, s.activeTestMerge).catch(() => {});
      delete s.activeTestMerge;
    }
    if (s.status === "运行中") {
      s.status = s.pushFailure ? "回合结束" : "已暂停";
      entry(s.id, "工作台", "应用已重启，可继续原会话");
    } else if (["验证中", "验证失败", "验证受阻", "待验收", "待确认方案", "待继续"].includes(s.status)) {
      s.status = "回合结束";
      await refreshSessionDeliveryState(s);
    } else if (s.status === "回合结束" && s.deliveryReady === undefined) {
      await refreshSessionDeliveryState(s);
    }
    delete s.planStatus;
    delete s.planSeq;
    delete s.retried;
    save(s);
  }
})();
port.on("message", async ({ data: m }) => {
  if (m.method === "shutdown") {
    for (const rt of active.values()) {
      rt.flushText();
      rt.cli?.close();
    }
    process.exit(0);
  }
  try {
    await migration;
    if (m.method === "create" && m.params.bug)
      throw Error("请从 Bug 修复入口创建任务");
    const value = await handlers[m.method](m.params);
    port.postMessage({ id: m.id, value });
  } catch (e) {
    port.postMessage({ id: m.id, error: e.message });
  }
});
async function scheduleSync() {
  if (token && setting("cloud"))
    try {
      await sync();
      saveSetting("syncError", null);
    } catch (e) {
      saveSetting("syncError", e.message);
      notify();
    }
}
setInterval(scheduleSync, 300000).unref();
