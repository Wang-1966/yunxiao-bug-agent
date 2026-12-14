const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { randomUUID } = require("node:crypto");
const { existsSync, readFileSync, realpathSync, rmSync, statSync } = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { binPath } = require("./cli.cjs");

const execute = promisify(execFile);

function gitExec(cwd, args, extraEnv) {
  return execute("git", ["-c", "core.hooksPath=/dev/null", ...args], {
    cwd,
    timeout: 60000,
    maxBuffer: 8 * 1024 * 1024,
    env: { ...process.env, PATH: binPath, GIT_TERMINAL_PROMPT: "0", ...extraEnv },
  }).then((r) => r.stdout);
}

function cleanGitErrorText(error) {
  const stderr = typeof error?.stderr === "string" ? error.stderr.trim() : "";
  const stdout = typeof error?.stdout === "string" ? error.stdout.trim() : "";
  if (stderr && stdout) return `${stderr}\n${stdout}`;
  if (stderr || stdout) return stderr || stdout;
  const msg = error instanceof Error ? error.message : String(error || "");
  return msg.replace(/^Command failed:\s*git\s+-c\s+core\.hooksPath=\/dev\/null\s+[^\n]+\n?/, "").trim() || msg;
}

function classifyGitError(error, stage = "push") {
  const rawError = cleanGitErrorText(error);
  const lower = rawError.toLowerCase();

  if (stage === "rebase" || /conflict|could not apply|merge conflict/.test(lower)) {
    return {
      reason: "conflict",
      summary: "拉取远端最新代码时遇到合并冲突，已自动打断并恢复工作区现场",
      rawError,
    };
  }
  if (/non-fast-forward|fetch first|tip of your current branch is behind|\[rejected\]/.test(lower)) {
    return {
      reason: "non_fast_forward",
      summary: "远端分支存在本地尚未同步的新提交（non-fast-forward），推送已打断",
      rawError,
    };
  }
  if (/authentication failed|permission denied|could not read username|access denied|http 401|http 403|403 forbidden/.test(lower)) {
    return {
      reason: "auth",
      summary: "Git 远端鉴权失败，请检查本机 Git 凭据或仓库权限后重试",
      rawError,
    };
  }
  if (/could not resolve host|failed to connect|connection timed out|operation timed out|unable to access|network is unreachable/.test(lower)) {
    return {
      reason: "network",
      summary: "连接远端 Git 仓库超时或网络不可达，推送已打断",
      rawError,
    };
  }
  if (/pre-receive hook declined|protected branch|remote rejected|gh006/.test(lower)) {
    return {
      reason: "hook_or_protected",
      summary: "远端仓库拒绝了本次推送（受保护分支或服务端校验未通过）",
      rawError,
    };
  }
  return {
    reason: "other",
    summary: stage === "fetch" ? "拉取远端分支信息失败，已打断推送" : "推送到远端失败，已打断结单流程",
    rawError,
  };
}

async function isRebaseInProgress(repo) {
  try {
    const [mergePath, applyPath] = await Promise.all([
      gitExec(repo, ["rev-parse", "--git-path", "rebase-merge"]).then((s) => s.trim()),
      gitExec(repo, ["rev-parse", "--git-path", "rebase-apply"]).then((s) => s.trim()),
    ]);
    return existsSync(path.resolve(repo, mergePath)) || existsSync(path.resolve(repo, applyPath));
  } catch {
    return false;
  }
}

function toPosixRelative(repoRoot, rawPath) {
  if (typeof rawPath !== "string") return "";
  const cleaned = rawPath.trim().replace(/^["']|["']$/g, "");
  if (!cleaned) return "";
  let resolved;
  try {
    const candidate = path.isAbsolute(cleaned) ? cleaned : path.resolve(repoRoot, cleaned);
    resolved = existsSync(candidate) ? realpathSync(candidate) : path.resolve(candidate);
  } catch {
    return "";
  }
  const rel = path.relative(repoRoot, resolved).split(path.sep).join("/");
  if (!rel || rel === "." || rel.startsWith("../") || rel === "..") return "";
  return rel;
}

function extractSessionFiles(entries, repo) {
  const touched = new Set();
  if (!existsSync(repo)) return touched;
  const repoRoot = realpathSync(repo);
  for (const row of entries || []) {
    if (row.role !== "工具") continue;
    let tool = row.tool;
    if (typeof tool === "string") {
      try { tool = JSON.parse(tool); } catch { tool = null; }
    }
    if (!tool || typeof tool !== "object") continue;
    if (tool.kind === "files") {
      if (Array.isArray(tool.files) && tool.files.length) {
        for (const item of tool.files) {
          const rel = toPosixRelative(repoRoot, item?.path);
          if (rel) touched.add(rel);
        }
      } else if (typeof row.body === "string") {
        for (const line of row.body.split("\n")) {
          const rel = toPosixRelative(repoRoot, line);
          if (rel) touched.add(rel);
        }
      }
    } else if ((tool.kind === "edit" || tool.kind === "write") && typeof row.body === "string") {
      const stripped = row.body.replace(/^(?:edit|write)\s+/, "");
      const rel = toPosixRelative(repoRoot, stripped);
      if (rel) touched.add(rel);
    }
  }
  return touched;
}

function parsePorcelainZ(stdout) {
  if (!stdout) return [];
  const tokens = stdout.split("\0");
  const files = [];
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (!token || token.length < 4) continue;
    const x = token[0];
    const y = token[1];
    const filePath = token.slice(3);
    if (!filePath) continue;
    let origPath;
    if (x === "R" || y === "R" || x === "C" || y === "C") {
      origPath = tokens[++i] || undefined;
    }
    let status = "modified";
    if (x === "?" && y === "?") status = "untracked";
    else if (x === "D" || y === "D") status = "deleted";
    else if (x === "R" || y === "R") status = "renamed";
    else if (x === "A" || y === "A") status = "added";
    files.push({ path: filePath, origPath, status, staged: x !== " " && x !== "?" });
  }
  return files;
}

function formatUntrackedPreview(repo, filePath) {
  const abs = path.join(repo, filePath);
  try {
    const stat = statSync(abs);
    if (!stat.isFile()) return "非普通文件，无法预览文本差异";
    if (stat.size > 200 * 1024) return `新文件（${Math.round(stat.size / 1024)} KB），内容较大已省略预览`;
    const buf = readFileSync(abs);
    if (buf.subarray(0, 8192).includes(0)) return "二进制文件，无法预览文本差异";
    const lines = buf.toString("utf8").split("\n");
    const preview = lines.slice(0, 400).map((line) => "+" + line).join("\n");
    const suffix = lines.length > 400 ? `\n…（已省略剩余 ${lines.length - 400} 行）` : "";
    return `--- /dev/null\n+++ b/${filePath}\n@@ -0,0 +1,${lines.length} @@\n${preview}${suffix}`;
  } catch (error) {
    return "无法读取文件内容：" + error.message;
  }
}

async function readFileDiff(repo, item) {
  if (item.status === "untracked") return formatUntrackedPreview(repo, item.path);
  const paths = item.origPath ? [item.origPath, item.path] : [item.path];
  try {
    const raw = (await gitExec(repo, ["diff", "--no-ext-diff", "--no-textconv", "HEAD", "--", ...paths])).trimEnd();
    if (raw.length > 120 * 1024) return raw.slice(0, 120 * 1024) + "\n…（差异内容过长，已截断）";
    return raw || "暂无文本差异（可能仅权限或换行符变化）";
  } catch {
    return "无法读取该文件的 Git 差异";
  }
}

async function resolveRemoteTarget(repo, currentBranch) {
  let upstream = "";
  try {
    upstream = (await gitExec(repo, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"])).trim();
  } catch {
    upstream = "";
  }
  if (upstream && upstream.includes("/")) {
    const slash = upstream.indexOf("/");
    return {
      remote: upstream.slice(0, slash),
      remoteBranch: upstream.slice(slash + 1),
      upstream,
      hasUpstream: true,
    };
  }
  const remotesRaw = (await gitExec(repo, ["remote"])).trim();
  const remotes = remotesRaw ? remotesRaw.split("\n").map((s) => s.trim()).filter(Boolean) : [];
  if (!remotes.length) return null;
  const remote = remotes.includes("origin") ? "origin" : remotes[0];
  return {
    remote,
    remoteBranch: currentBranch,
    upstream: `${remote}/${currentBranch}`,
    hasUpstream: false,
  };
}

async function getDeliveryPreview(repo, session, entries) {
  if (!existsSync(repo)) throw Error("项目仓库目录不存在");
  const currentBranch = (await gitExec(repo, ["branch", "--show-current"])).trim();
  if (!currentBranch) throw Error("仓库处于分离 HEAD，请先切换到本地分支后再提交");
  if (session.branch && currentBranch !== session.branch) {
    throw Error(`项目当前分支已变为 ${currentBranch}，与会话分支 ${session.branch} 不一致，请切回原分支后再提交`);
  }
  const [fullHead, head, statusRaw, remotesRaw] = await Promise.all([
    gitExec(repo, ["rev-parse", "HEAD"]).then((s) => s.trim()),
    gitExec(repo, ["rev-parse", "--short", "HEAD"]).then((s) => s.trim()),
    gitExec(repo, ["--no-optional-locks", "status", "--porcelain=v1", "-z", "-uall"]),
    gitExec(repo, ["remote"]).then((s) => s.trim()),
  ]);
  let upstream = "";
  let aheadCount = 0;
  let behindCount = 0;
  try {
    upstream = (await gitExec(repo, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"])).trim();
    if (upstream) {
      const [aheadRaw, behindRaw] = await Promise.all([
        gitExec(repo, ["rev-list", "--count", "@{u}..HEAD"]),
        gitExec(repo, ["rev-list", "--count", "HEAD..@{u}"]),
      ]);
      aheadCount = Number(aheadRaw.trim()) || 0;
      behindCount = Number(behindRaw.trim()) || 0;
    }
  } catch {
    upstream = "";
  }
  const remotes = remotesRaw ? remotesRaw.split("\n").map((s) => s.trim()).filter(Boolean) : [];
  const defaultRemote = remotes.includes("origin") ? "origin" : (remotes[0] || "");
  const touchedSet = extractSessionFiles(entries, repo);
  const parsed = parsePorcelainZ(statusRaw);
  const files = await Promise.all(parsed.map(async (item) => ({
    path: item.path,
    origPath: item.origPath || null,
    status: item.status,
    staged: item.staged,
    touchedBySession: touchedSet.has(item.path) || (item.origPath ? touchedSet.has(item.origPath) : false),
    diff: await readFileDiff(repo, item),
  })));
  const titleText = String(session.bugTitle || session.title || "修复问题").trim();
  const canUndoCommit = Boolean(
    session.pendingDelivery?.commit
      && session.pendingDelivery?.prevHead
      && session.pendingDelivery.commit === fullHead,
  );
  return {
    branch: currentBranch,
    head,
    upstream,
    hasRemote: remotes.length > 0,
    defaultRemote,
    aheadCount,
    behindCount,
    defaultMessage: session.pendingDelivery?.message || `fix: ${titleText}`,
    files,
    pendingCommit: session.commit && !session.pushed ? session.commit.slice(0, 7) : null,
    pushFailure: session.pushFailure || null,
    canUndoCommit,
  };
}

function validateRelativePaths(paths) {
  if (!Array.isArray(paths) || !paths.length) throw Error("请至少勾选一个要提交的文件");
  const clean = [];
  for (const raw of paths) {
    if (typeof raw !== "string" || !raw.trim()) continue;
    const normalized = raw.trim().replace(/\\/g, "/");
    if (path.isAbsolute(normalized) || normalized === ".." || normalized.startsWith("../") || normalized.includes("/../")) {
      throw Error("包含非法文件路径：" + normalized);
    }
    clean.push(normalized);
  }
  const unique = [...new Set(clean)];
  if (!unique.length) throw Error("请至少勾选一个要提交的文件");
  return unique;
}

async function selectiveCommit(repo, expectedBranch, selectedFiles, message) {
  if (!existsSync(repo)) throw Error("项目仓库目录不存在");
  const commitMessage = typeof message === "string" ? message.trim() : "";
  if (!commitMessage) throw Error("请填写提交说明（Commit Message）");
  const currentBranch = (await gitExec(repo, ["branch", "--show-current"])).trim();
  if (!currentBranch) throw Error("仓库处于分离 HEAD，无法提交");
  if (expectedBranch && currentBranch !== expectedBranch) {
    throw Error(`项目当前分支已变为 ${currentBranch}，与会话分支 ${expectedBranch} 不一致，已取消提交`);
  }
  const paths = validateRelativePaths(selectedFiles);
  const oldHead = (await gitExec(repo, ["rev-parse", "HEAD"])).trim();
  const headTree = (await gitExec(repo, ["rev-parse", "HEAD^{tree}"])).trim();
  const tmpIndex = path.join(os.tmpdir(), "yunxiao-index-" + randomUUID());
  const tmpEnv = { GIT_INDEX_FILE: tmpIndex };
  try {
    await gitExec(repo, ["read-tree", "HEAD"], tmpEnv);
    const existing = [];
    const deleted = [];
    for (const rel of paths) {
      if (existsSync(path.join(repo, rel))) existing.push(rel);
      else deleted.push(rel);
    }
    if (existing.length) {
      await gitExec(repo, ["add", "--", ...existing], tmpEnv);
    }
    if (deleted.length) {
      await gitExec(repo, ["rm", "--cached", "--ignore-unmatch", "--", ...deleted], tmpEnv);
    }
    const tree = (await gitExec(repo, ["write-tree"], tmpEnv)).trim();
    if (tree === headTree) {
      throw Error("所选文件相对于当前提交没有改动，无法创建空提交");
    }
    const commitHash = (await gitExec(repo, ["commit-tree", tree, "-p", oldHead, "-m", commitMessage], tmpEnv)).trim();
    const reflogTitle = "commit: " + commitMessage.split("\n")[0].slice(0, 120);
    await gitExec(repo, ["update-ref", "-m", reflogTitle, "HEAD", commitHash, oldHead]);
    // Sync only the committed paths in the real index so unchecked staged/unstaged changes remain untouched.
    await gitExec(repo, ["reset", "--quiet", "HEAD", "--", ...paths]);
    return {
      commit: commitHash,
      shortCommit: commitHash.slice(0, 7),
      prevHead: oldHead,
      branch: currentBranch,
      files: paths,
    };
  } finally {
    rmSync(tmpIndex, { force: true });
  }
}

async function undoSelectiveCommit(repo, expectedBranch, commitSha, prevHead, files) {
  if (!existsSync(repo)) throw Error("项目仓库目录不存在");
  if (await isRebaseInProgress(repo)) throw Error("当前仓库正在变基中，请先中止变基");
  const currentBranch = (await gitExec(repo, ["branch", "--show-current"])).trim();
  if (expectedBranch && currentBranch !== expectedBranch) {
    throw Error(`项目当前分支已变为 ${currentBranch}，无法撤销提交`);
  }
  const head = (await gitExec(repo, ["rev-parse", "HEAD"])).trim();
  if (head !== commitSha) {
    throw Error("当前分支已有新的提交变化，无法自动撤销该次提交");
  }
  const parent = (await gitExec(repo, ["rev-parse", "HEAD^"])).trim();
  if (parent !== prevHead) {
    throw Error("当前提交的父节点已变化，无法自动撤销");
  }
  await gitExec(repo, ["update-ref", "-m", "reset: undo interrupted delivery commit", "HEAD", prevHead, commitSha]);
  if (Array.isArray(files) && files.length) {
    await gitExec(repo, ["reset", "--quiet", "HEAD", "--", ...files]);
  }
  return { head: prevHead, shortHead: prevHead.slice(0, 7) };
}

async function findStashByMarker(repo, marker) {
  if (!marker) return null;
  const listRaw = (await gitExec(repo, ["stash", "list", "--format=%gd\t%s"])).trim();
  if (!listRaw) return null;
  for (const line of listRaw.split("\n")) {
    const tab = line.indexOf("\t");
    if (tab > 0 && line.slice(tab + 1).includes(marker)) {
      return line.slice(0, tab).trim();
    }
  }
  return null;
}

async function stashUncommittedChanges(repo, remoteTreeSha) {
  const statusRaw = await gitExec(repo, ["status", "--porcelain=v1", "-z", "-uall"]);
  const items = parsePorcelainZ(statusRaw);
  const trackedPaths = [];
  const untrackedPaths = [];
  for (const item of items) {
    if (item.status === "untracked") {
      untrackedPaths.push(item.path);
    } else {
      trackedPaths.push(item.path);
      if (item.origPath) trackedPaths.push(item.origPath);
    }
  }
  let collidingUntracked = [];
  if (untrackedPaths.length && remoteTreeSha) {
    try {
      const remoteFiles = new Set(
        (await gitExec(repo, ["ls-tree", "-r", "--name-only", remoteTreeSha]))
          .split("\n")
          .map((s) => s.trim())
          .filter(Boolean),
      );
      collidingUntracked = untrackedPaths.filter((p) => remoteFiles.has(p));
    } catch {
      collidingUntracked = [];
    }
  }
  if (!trackedPaths.length && !collidingUntracked.length) return null;

  const marker = "yunxiao-autostash-" + randomUUID();
  if (collidingUntracked.length) {
    const specs = [...new Set([...trackedPaths, ...collidingUntracked])];
    await gitExec(repo, ["stash", "push", "-u", "-m", marker, "--", ...specs]);
  } else {
    await gitExec(repo, ["stash", "push", "-m", marker]);
  }
  const ref = await findStashByMarker(repo, marker);
  return ref ? { marker } : null;
}

async function restoreAutostash(repo, stashHandle) {
  if (!stashHandle?.marker) return { restored: true, warning: null };
  const ref = await findStashByMarker(repo, stashHandle.marker);
  if (!ref) return { restored: true, warning: null };

  try {
    await gitExec(repo, ["stash", "apply", "--index", "--quiet", ref]);
    await gitExec(repo, ["stash", "drop", "--quiet", ref]);
    return { restored: true, warning: null };
  } catch {
    await gitExec(repo, ["reset", "--quiet"]).catch(() => {});
  }

  try {
    await gitExec(repo, ["stash", "apply", "--quiet", ref]);
    await gitExec(repo, ["stash", "drop", "--quiet", ref]);
    return { restored: true, warning: null };
  } catch {
    await gitExec(repo, ["reset", "--hard", "HEAD"]).catch(() => {});
    return {
      restored: false,
      warning: `工作区其他未勾选改动与远端更新存在交叉，已安全保留在 Git Stash（${stashHandle.marker}）中`,
    };
  }
}

async function fetchRemoteBranch(repo, remote, remoteBranch) {
  try {
    await gitExec(repo, ["fetch", "--no-tags", remote, remoteBranch]);
    const remoteSha = (await gitExec(repo, ["rev-parse", "FETCH_HEAD"])).trim();
    return { ok: true, exists: true, remoteSha };
  } catch (error) {
    const raw = cleanGitErrorText(error);
    if (/couldn't find remote ref|cannot lock ref|remote ref does not exist/i.test(raw)) {
      return { ok: true, exists: false, remoteSha: "" };
    }
    return { ok: false, exists: false, remoteSha: "", error };
  }
}

async function collectRebaseConflictDetails(repo, remoteSha) {
  let conflictFiles = [];
  try {
    conflictFiles = (await gitExec(repo, ["diff", "--name-only", "--diff-filter=U"]))
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean);
  } catch {
    conflictFiles = [];
  }
  let conflictPreview = "";
  try {
    conflictPreview = (await gitExec(repo, ["diff", "--no-ext-diff", "--no-textconv"])).slice(0, 16000);
  } catch {
    conflictPreview = "";
  }
  let remoteCommits = [];
  if (remoteSha) {
    try {
      remoteCommits = (await gitExec(repo, ["log", "--oneline", "-n", "8", `ORIG_HEAD..${remoteSha}`]))
        .split("\n")
        .map((s) => s.trim())
        .filter(Boolean);
    } catch {
      remoteCommits = [];
    }
  }
  return { conflictFiles, conflictPreview, remoteCommits };
}

async function syncAndPushBranch(repo, expectedBranch) {
  if (!existsSync(repo)) throw Error("项目仓库目录不存在");
  if (await isRebaseInProgress(repo)) {
    throw Error("当前仓库存在未完成的 Git 变基（rebase），请先处理或中止后再推送");
  }
  const currentBranch = (await gitExec(repo, ["branch", "--show-current"])).trim();
  if (!currentBranch) throw Error("仓库处于分离 HEAD，无法推送");
  if (expectedBranch && currentBranch !== expectedBranch) {
    throw Error(`项目当前分支已变为 ${currentBranch}，与会话分支 ${expectedBranch} 不一致，已取消推送`);
  }
  const target = await resolveRemoteTarget(repo, currentBranch);
  if (!target) throw Error("当前仓库未配置远端（remote），无法推送");

  let rebasedCount = 0;
  let stashWarning = null;

  for (let attempt = 0; attempt < 2; attempt++) {
    const fetched = await fetchRemoteBranch(repo, target.remote, target.remoteBranch);
    if (!fetched.ok) {
      const classified = classifyGitError(fetched.error, "fetch");
      const head = (await gitExec(repo, ["rev-parse", "HEAD"])).trim();
      return {
        pushed: false,
        interrupted: true,
        stage: "fetch",
        ...classified,
        conflictFiles: [],
        remoteCommits: [],
        remoteRef: target.upstream,
        behindCount: 0,
        commit: head,
        shortCommit: head.slice(0, 7),
      };
    }

    let behindCount = 0;
    if (fetched.exists && fetched.remoteSha) {
      behindCount = Number((await gitExec(repo, ["rev-list", "--count", `HEAD..${fetched.remoteSha}`])).trim()) || 0;
      if (behindCount > 0) {
        const remoteCommits = (await gitExec(repo, ["log", "--oneline", "-n", "8", `HEAD..${fetched.remoteSha}`]))
          .split("\n")
          .map((s) => s.trim())
          .filter(Boolean);
        const stash = await stashUncommittedChanges(repo, fetched.remoteSha);
        try {
          await gitExec(repo, ["rebase", fetched.remoteSha]);
          rebasedCount += behindCount;
        } catch (rebaseErr) {
          const details = await collectRebaseConflictDetails(repo, fetched.remoteSha);
          if (await isRebaseInProgress(repo)) {
            await gitExec(repo, ["rebase", "--abort"]).catch(() => {});
          }
          const restored = await restoreAutostash(repo, stash);
          const classified = classifyGitError(rebaseErr, "rebase");
          const head = (await gitExec(repo, ["rev-parse", "HEAD"])).trim();
          return {
            pushed: false,
            interrupted: true,
            stage: "rebase",
            reason: "conflict",
            summary: `拉取远端最新代码（${behindCount} 个新提交）时遇到合并冲突，已自动打断并恢复工作区现场`,
            rawError: classified.rawError,
            conflictFiles: details.conflictFiles,
            conflictPreview: details.conflictPreview,
            remoteCommits: details.remoteCommits.length ? details.remoteCommits : remoteCommits,
            remoteRef: target.upstream,
            behindCount,
            commit: head,
            shortCommit: head.slice(0, 7),
            stashWarning: restored.warning,
          };
        }
        const restored = await restoreAutostash(repo, stash);
        if (restored.warning) stashWarning = restored.warning;
      }
    }

    try {
      if (target.hasUpstream) {
        await gitExec(repo, ["push"]);
      } else {
        await gitExec(repo, ["push", "-u", target.remote, currentBranch]);
      }
      const finalHead = (await gitExec(repo, ["rev-parse", "HEAD"])).trim();
      return {
        pushed: true,
        interrupted: false,
        branch: currentBranch,
        upstream: target.upstream,
        commit: finalHead,
        shortCommit: finalHead.slice(0, 7),
        rebasedCount,
        stashWarning,
      };
    } catch (pushErr) {
      const classified = classifyGitError(pushErr, "push");
      if (classified.reason === "non_fast_forward" && attempt === 0) {
        continue;
      }
      const head = (await gitExec(repo, ["rev-parse", "HEAD"])).trim();
      return {
        pushed: false,
        interrupted: true,
        stage: "push",
        ...classified,
        conflictFiles: [],
        remoteCommits: [],
        remoteRef: target.upstream,
        behindCount,
        commit: head,
        shortCommit: head.slice(0, 7),
        stashWarning,
      };
    }
  }

  const head = (await gitExec(repo, ["rev-parse", "HEAD"])).trim();
  return {
    pushed: false,
    interrupted: true,
    stage: "push",
    reason: "non_fast_forward",
    summary: "远端分支持续更新导致推送被拒绝，请重试或交给 Agent 处理",
    rawError: "",
    conflictFiles: [],
    remoteCommits: [],
    remoteRef: target.upstream,
    behindCount: 0,
    commit: head,
    shortCommit: head.slice(0, 7),
  };
}

// Legacy helper kept compatible for direct callers; routes through syncAndPushBranch and throws if interrupted.
async function pushBranch(repo, expectedBranch) {
  const res = await syncAndPushBranch(repo, expectedBranch);
  if (!res.pushed) {
    const err = Error(res.rawError ? `${res.summary}：${res.rawError}` : res.summary);
    err.deliveryFailure = res;
    throw err;
  }
  return res;
}

async function beginAgentConflictRebase(repo, expectedBranch) {
  if (!existsSync(repo)) throw Error("项目仓库目录不存在");
  if (await isRebaseInProgress(repo)) {
    throw Error("当前仓库已有未完成的 Git 变基，请先在外部处理或中止后再试");
  }
  const currentBranch = (await gitExec(repo, ["branch", "--show-current"])).trim();
  if (!currentBranch) throw Error("仓库处于分离 HEAD，无法执行拉取变基");
  if (expectedBranch && currentBranch !== expectedBranch) {
    throw Error(`项目当前分支已变为 ${currentBranch}，与会话分支 ${expectedBranch} 不一致`);
  }
  const target = await resolveRemoteTarget(repo, currentBranch);
  if (!target) throw Error("当前仓库未配置远端（remote），无法推送");

  const fetched = await fetchRemoteBranch(repo, target.remote, target.remoteBranch);
  if (!fetched.ok) {
    const classified = classifyGitError(fetched.error, "fetch");
    throw Error(`${classified.summary}：${classified.rawError}`);
  }

  const origHead = (await gitExec(repo, ["rev-parse", "HEAD"])).trim();
  const localCommitPatch = (await gitExec(repo, ["show", "--stat", "-p", origHead])).slice(0, 12000);

  if (!fetched.exists || !fetched.remoteSha) {
    const stash = await stashUncommittedChanges(repo, null);
    return {
      mode: "no_rebase",
      target,
      origHead,
      behindCount: 0,
      conflictFiles: [],
      remoteCommits: [],
      localCommitPatch,
      stash,
    };
  }

  const behindCount = Number((await gitExec(repo, ["rev-list", "--count", `HEAD..${fetched.remoteSha}`])).trim()) || 0;
  const stash = await stashUncommittedChanges(repo, fetched.remoteSha);
  if (behindCount === 0) {
    return {
      mode: "no_rebase",
      target,
      origHead,
      behindCount: 0,
      conflictFiles: [],
      remoteCommits: [],
      localCommitPatch,
      stash,
    };
  }

  const remoteCommits = (await gitExec(repo, ["log", "--oneline", "-n", "10", `HEAD..${fetched.remoteSha}`]))
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);

  try {
    await gitExec(repo, ["rebase", fetched.remoteSha]);
    return {
      mode: "rebased_cleanly",
      target,
      origHead,
      behindCount,
      conflictFiles: [],
      remoteCommits,
      localCommitPatch,
      stash,
    };
  } catch {
    const details = await collectRebaseConflictDetails(repo, fetched.remoteSha);
    return {
      mode: "conflict_active",
      target,
      origHead,
      behindCount,
      conflictFiles: details.conflictFiles,
      conflictPreview: details.conflictPreview,
      remoteCommits: details.remoteCommits.length ? details.remoteCommits : remoteCommits,
      localCommitPatch,
      stash,
    };
  }
}

function fileHasConflictMarkers(absPath) {
  if (!existsSync(absPath)) return false;
  try {
    const stat = statSync(absPath);
    if (!stat.isFile() || stat.size > 5 * 1024 * 1024) return false;
    const text = readFileSync(absPath, "utf8");
    return /^(?:<{7}(?: |$)|={7}\r?$|>{7}(?: |$))/m.test(text);
  } catch {
    return false;
  }
}

async function findRemainingConflictFiles(repo, knownConflictFiles = []) {
  const candidates = new Set(knownConflictFiles);
  try {
    const unmerged = (await gitExec(repo, ["diff", "--name-only", "--diff-filter=U"]))
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean);
    for (const f of unmerged) candidates.add(f);
  } catch {
    /* ignore */
  }
  const remaining = [];
  for (const rel of candidates) {
    if (fileHasConflictMarkers(path.join(repo, rel))) {
      remaining.push(rel);
    }
  }
  return remaining;
}

async function completeAgentRebaseAndPush(repo, expectedBranch, prep, agentTouchedFiles = []) {
  if (await isRebaseInProgress(repo)) {
    const remaining = await findRemainingConflictFiles(repo, prep.conflictFiles);
    if (remaining.length > 0) {
      throw Error(`以下冲突文件中仍残留未解决的冲突标记：${remaining.join(", ")}`);
    }
    await gitExec(repo, ["add", "-u"]);
    for (const rel of agentTouchedFiles) {
      if (rel && existsSync(path.join(repo, rel))) {
        await gitExec(repo, ["add", "--", rel]);
      }
    }
    let hasStaged = false;
    try {
      await gitExec(repo, ["diff", "--cached", "--quiet"]);
      hasStaged = false;
    } catch {
      hasStaged = true;
    }
    if (hasStaged) {
      await gitExec(repo, ["-c", "core.editor=true", "rebase", "--continue"], { GIT_EDITOR: "true" });
    } else {
      await gitExec(repo, ["rebase", "--skip"]);
    }
    if (await isRebaseInProgress(repo)) {
      throw Error("变基过程中后续提交仍存在其他冲突，已自动中止变基并恢复现场");
    }
  } else if (prep.mode === "no_rebase" && agentTouchedFiles.length > 0) {
    // If push previously failed due to pre-receive/hook check and Agent fixed files on top of HEAD, amend HEAD with those files.
    const statusRaw = await gitExec(repo, ["status", "--porcelain=v1", "-z", "-uall"]);
    const dirty = parsePorcelainZ(statusRaw);
    if (dirty.length > 0) {
      for (const rel of agentTouchedFiles) {
        if (existsSync(path.join(repo, rel))) {
          await gitExec(repo, ["add", "--", rel]);
        } else {
          await gitExec(repo, ["rm", "--cached", "--ignore-unmatch", "--", rel]);
        }
      }
      let hasStaged = false;
      try {
        await gitExec(repo, ["diff", "--cached", "--quiet"]);
      } catch {
        hasStaged = true;
      }
      if (hasStaged) {
        await gitExec(repo, ["commit", "--amend", "--no-edit"]);
      }
    }
  }

  // Push while unselected files are still safely stashed; caller's finally block restores the stash right after.
  return syncAndPushBranch(repo, expectedBranch);
}

async function cleanupAgentRebaseState(repo, stash) {
  if (await isRebaseInProgress(repo)) {
    await gitExec(repo, ["rebase", "--abort"]).catch(() => {});
  }
  return restoreAutostash(repo, stash);
}

async function hasSessionDirtyFiles(repo, entries) {
  if (!repo || !existsSync(repo)) return false;
  const touched = extractSessionFiles(entries, repo);
  if (!touched.size) return false;
  try {
    const statusRaw = await gitExec(repo, ["--no-optional-locks", "status", "--porcelain=v1", "-z", "-uall"]);
    const dirty = parsePorcelainZ(statusRaw);
    return dirty.some((item) => touched.has(item.path) || (item.origPath ? touched.has(item.origPath) : false));
  } catch {
    return false;
  }
}

const USER_NO_FIX_RE = /(?:不要|先别|暂不|先不|别先|不用先)(?:修复|修改代码|改业务|提交|结单)/;
const USER_ALSO_FIX_RE = /(?:并|顺便|同时|直接|然后|一并).{0,6}(?:修复|解决)/;
const USER_LOG_ONLY_RE = /(?:先|只|仅|帮忙|帮我)?(?:加|加上|增加|打|打印|埋|补充|输出)(?:点|一些|一下|几条)?(?:诊断|排查|调试)?(?:日志|log|logs|console\.log|vConsole|埋点)/i;
const USER_INVESTIGATE_ONLY_RE = /(?:先|只|仅)(?:帮我|帮忙)?(?:排查|分析|定位|看看原因|查一下|复现|调研|诊断)/;

const AGENT_UNCONFIRMED_PATTERNS = [
  /(?:尚不能|还不能|暂时无法|暂无法|仍无法|未能|无法|尚无法|不能)(?:确认|确定|断言|保证|验证|证明).{0,28}(?:已解决|已修复|根因|修复效果|是否生效|生效|原始\s*Bug|问题)/i,
  /(?:尚未|还未|暂未|还没有|未)(?:真正)?(?:修复|解决|复现|确认根因|定位到根因|定位根因)/i,
  /(?:仅|只)(?:增加|加入|添加|补充|打印|埋入)了?.{0,16}(?:日志|log|诊断|调试|排查)/i,
];

const AGENT_NEEDS_DIAGNOSIS_PATTERNS = [
  /(?:下一步|接下来|后续|仍需|还需要|需要你?).{0,28}(?:收集|提供|查看|贴出|发我|发给我|采集|复测|在真机|打开.{0,12}页面).{0,28}(?:日志|log|vConsole|根因|定位)/i,
  /(?:请|麻烦).{0,20}(?:收集|提供|贴出|发一下|发我|上传).{0,20}(?:日志|log|vConsole|复现结果)/i,
];

const AGENT_AWAITING_PLAN_RE = /(?:请确认|你希望|是否需要我|要不要我|确认后再).{0,20}(?:方案|继续|开始修复|修改|改动)/;

function evaluateDeliveryReadiness({
  workspaceMode = "direct",
  status = "",
  hasChanges = false,
  hasSessionChanges = false,
  userPrompt = "",
  agentReply = "",
  hasPushFailure = false,
} = {}) {
  if (status !== "回合结束") return { ready: false, reason: "not_finished" };
  if (hasPushFailure) return { ready: false, reason: "push_failed" };
  if (workspaceMode === "direct") {
    if (!hasSessionChanges) return { ready: false, reason: "no_session_changes" };
  } else if (!hasChanges) {
    return { ready: false, reason: "no_changes" };
  }

  const prompt = String(userPrompt || "").trim();
  if (prompt) {
    if (
      USER_NO_FIX_RE.test(prompt)
      || ((USER_LOG_ONLY_RE.test(prompt) || USER_INVESTIGATE_ONLY_RE.test(prompt)) && !USER_ALSO_FIX_RE.test(prompt))
    ) {
      return { ready: false, reason: "user_requested_investigation" };
    }
  }

  const reply = String(agentReply || "").trim();
  if (reply) {
    if (
      AGENT_UNCONFIRMED_PATTERNS.some((re) => re.test(reply))
      || AGENT_NEEDS_DIAGNOSIS_PATTERNS.some((re) => re.test(reply))
      || AGENT_AWAITING_PLAN_RE.test(reply)
    ) {
      return { ready: false, reason: "unconfirmed_or_diagnostic" };
    }
  }

  return { ready: true, reason: null };
}

// ---- 推送后合并到 test 分支（原地切换分支，结束后切回并恢复暂存） ----
const TEST_BRANCH = "test";

async function isMergeInProgress(repo) {
  try {
    await gitExec(repo, ["rev-parse", "-q", "--verify", "MERGE_HEAD"]);
    return true;
  } catch {
    return false;
  }
}

async function localBranchExists(repo, branch) {
  try {
    await gitExec(repo, ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`]);
    return true;
  } catch {
    return false;
  }
}

// 搭建合并现场：暂存改动 → 切到 test 并快进到远端 → merge --no-ff 修复分支。
// mode: "merged" 已本地合并待推送；"up_to_date" test 已包含修复分支；"conflict" 处于合并冲突现场。
async function beginTestMerge(repo, sourceBranch) {
  if (!existsSync(repo)) throw Error("项目仓库目录不存在");
  if (await isRebaseInProgress(repo) || await isMergeInProgress(repo)) {
    throw Error("当前仓库存在未完成的变基或合并，请先处理后再合并到 test");
  }
  const currentBranch = (await gitExec(repo, ["branch", "--show-current"])).trim();
  if (!currentBranch) throw Error("仓库处于分离 HEAD，无法合并到 test");
  if (sourceBranch && currentBranch !== sourceBranch) {
    throw Error(`项目当前分支已变为 ${currentBranch}，与会话分支 ${sourceBranch} 不一致，已取消合并到 test`);
  }
  if (currentBranch === TEST_BRANCH) throw Error("当前已在 test 分支，无需合并");
  const target = await resolveRemoteTarget(repo, currentBranch);
  if (!target) throw Error("当前仓库未配置远端（remote），无法合并到 test");
  const fetched = await fetchRemoteBranch(repo, target.remote, TEST_BRANCH);
  if (!fetched.ok) {
    const classified = classifyGitError(fetched.error, "fetch");
    throw Error(`拉取远端 ${target.remote}/${TEST_BRANCH} 失败：${classified.rawError || classified.summary}`);
  }
  if (!fetched.exists || !fetched.remoteSha) throw Error(`远端不存在 ${target.remote}/${TEST_BRANCH} 分支`);

  const prep = {
    remote: target.remote,
    upstream: `${target.remote}/${TEST_BRANCH}`,
    sourceBranch: currentBranch,
    stash: null,
    switched: false,
    createdLocalTest: false,
    testBase: "",
    mode: "",
    conflictFiles: [],
    conflictPreview: "",
    sourceCommits: [],
    finished: false,
  };
  try {
    prep.stash = await stashUncommittedChanges(repo, fetched.remoteSha);
    if (await localBranchExists(repo, TEST_BRANCH)) {
      const localOnly = Number((await gitExec(repo, ["rev-list", "--count", `${fetched.remoteSha}..refs/heads/${TEST_BRANCH}`])).trim()) || 0;
      if (localOnly > 0) {
        throw Error(`本地 test 分支有 ${localOnly} 个未推送到 ${prep.upstream} 的提交，为避免误推送已取消合并，请先手动处理本地 test 分支`);
      }
      await gitExec(repo, ["checkout", "--quiet", TEST_BRANCH]);
      prep.switched = true;
      await gitExec(repo, ["merge", "--ff-only", "--quiet", fetched.remoteSha]);
    } else {
      await gitExec(repo, ["checkout", "--quiet", "-b", TEST_BRANCH, fetched.remoteSha]);
      prep.switched = true;
      prep.createdLocalTest = true;
    }
    prep.testBase = (await gitExec(repo, ["rev-parse", "HEAD"])).trim();
    prep.sourceCommits = (await gitExec(repo, ["log", "--oneline", "-n", "10", `${prep.testBase}..${currentBranch}`]))
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean);
    if (!prep.sourceCommits.length) {
      prep.mode = "up_to_date";
      return prep;
    }
    try {
      await gitExec(repo, ["merge", "--no-ff", "--no-edit", "-m", `Merge branch '${currentBranch}' into ${TEST_BRANCH}`, currentBranch]);
      prep.mode = "merged";
    } catch (mergeErr) {
      if (!(await isMergeInProgress(repo))) throw Error(`合并到 test 失败：${cleanGitErrorText(mergeErr)}`);
      const details = await collectRebaseConflictDetails(repo, "");
      prep.mode = "conflict";
      prep.conflictFiles = details.conflictFiles;
      prep.conflictPreview = details.conflictPreview;
    }
    return prep;
  } catch (error) {
    await finishTestMerge(repo, prep).catch(() => {});
    throw error;
  }
}

async function pushTestBranch(repo, prep) {
  try {
    await gitExec(repo, ["push", prep.remote, `HEAD:refs/heads/${TEST_BRANCH}`]);
    const head = (await gitExec(repo, ["rev-parse", "HEAD"])).trim();
    return { pushed: true, upstream: prep.upstream, commit: head, shortCommit: head.slice(0, 7) };
  } catch (error) {
    const classified = classifyGitError(error, "push");
    return {
      pushed: false,
      upstream: prep.upstream,
      summary: classified.reason === "non_fast_forward"
        ? `远端 ${prep.upstream} 在合并期间有新提交，推送被拒绝，请稍后重试`
        : classified.summary,
      rawError: classified.rawError,
    };
  }
}

// 幂等清理：中止合并 →（未推送时）回退本地 test → 切回修复分支 → 恢复暂存。
async function finishTestMerge(repo, prep, { keepMerge = false } = {}) {
  if (!prep || prep.finished) return { warning: null };
  prep.finished = true;
  if (await isMergeInProgress(repo)) {
    await gitExec(repo, ["merge", "--abort"]).catch(() => {});
  }
  if (prep.switched) {
    const current = (await gitExec(repo, ["branch", "--show-current"]).catch(() => "")).trim();
    if (!keepMerge && current === TEST_BRANCH && prep.testBase) {
      await gitExec(repo, ["reset", "--hard", "--quiet", prep.testBase]).catch(() => {});
    }
    try {
      await gitExec(repo, ["checkout", "--quiet", prep.sourceBranch]);
    } catch (error) {
      return {
        warning: `未能自动切回分支 ${prep.sourceBranch}（${cleanGitErrorText(error)}），请手动切回`
          + (prep.stash?.marker ? `，并从 Git Stash（${prep.stash.marker}）恢复暂存改动` : ""),
      };
    }
    if (!keepMerge && prep.createdLocalTest) {
      await gitExec(repo, ["branch", "-D", TEST_BRANCH]).catch(() => {});
    }
  }
  return restoreAutostash(repo, prep.stash);
}

// 工作台直接合并；冲突时恢复现场并返回 conflict，交由调用方决定是否交给 Agent。
async function mergeIntoTestBranch(repo, sourceBranch) {
  const prep = await beginTestMerge(repo, sourceBranch);
  let result;
  let keepMerge = false;
  try {
    if (prep.mode === "conflict") {
      result = { merged: false, conflict: true, conflictFiles: prep.conflictFiles, upstream: prep.upstream, summary: `合并到 ${prep.upstream} 时遇到代码冲突` };
    } else if (prep.mode === "up_to_date") {
      result = { merged: true, alreadyMerged: true, upstream: prep.upstream, commit: prep.testBase, shortCommit: prep.testBase.slice(0, 7) };
    } else {
      const pushed = await pushTestBranch(repo, prep);
      keepMerge = pushed.pushed;
      result = pushed.pushed
        ? { merged: true, alreadyMerged: false, upstream: pushed.upstream, commit: pushed.commit, shortCommit: pushed.shortCommit }
        : { merged: false, conflict: false, upstream: pushed.upstream, summary: pushed.summary, rawError: pushed.rawError };
    }
  } catch (error) {
    await finishTestMerge(repo, prep).catch(() => {});
    throw error;
  }
  const restored = await finishTestMerge(repo, prep, { keepMerge });
  return { ...result, warning: restored.warning };
}

// Agent 解决冲突后：校验冲突标记 → 完成合并提交 → 推送 test。调用方负责 finishTestMerge。
async function completeAgentTestMerge(repo, prep, agentTouchedFiles = []) {
  const current = (await gitExec(repo, ["branch", "--show-current"])).trim();
  if (current !== TEST_BRANCH) throw Error(`仓库当前分支已变为 ${current || "分离 HEAD"}，无法完成 test 合并`);
  if (await isMergeInProgress(repo)) {
    const remaining = await findRemainingConflictFiles(repo, prep.conflictFiles);
    if (remaining.length > 0) {
      throw Error(`以下冲突文件中仍残留未解决的冲突标记：${remaining.join(", ")}`);
    }
    await gitExec(repo, ["add", "-u"]);
    for (const rel of agentTouchedFiles) {
      if (rel && existsSync(path.join(repo, rel))) {
        await gitExec(repo, ["add", "--", rel]);
      }
    }
    const unmerged = (await gitExec(repo, ["diff", "--name-only", "--diff-filter=U"])).trim();
    if (unmerged) throw Error(`仍有未解决的冲突文件：${unmerged.split("\n").join(", ")}`);
    await gitExec(repo, ["-c", "core.editor=true", "commit", "--no-edit"], { GIT_EDITOR: "true" });
  }
  const head = (await gitExec(repo, ["rev-parse", "HEAD"])).trim();
  if (head === prep.testBase) throw Error("未检测到合并提交，test 合并状态已丢失");
  return pushTestBranch(repo, prep);
}

module.exports = {
  TEST_BRANCH,
  beginTestMerge,
  pushTestBranch,
  finishTestMerge,
  mergeIntoTestBranch,
  completeAgentTestMerge,
  extractSessionFiles,
  parsePorcelainZ,
  isRebaseInProgress,
  hasSessionDirtyFiles,
  evaluateDeliveryReadiness,
  getDeliveryPreview,
  selectiveCommit,
  undoSelectiveCommit,
  syncAndPushBranch,
  pushBranch,
  beginAgentConflictRebase,
  completeAgentRebaseAndPush,
  cleanupAgentRebaseState,
};
