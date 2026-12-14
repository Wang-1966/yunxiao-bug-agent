import { useEffect, useMemo, useState } from "react";
import { Button, Checkbox, Input, Modal, Select, Spin, Tooltip } from "antd";
import {
  AlertTriangle,
  Bot,
  Check,
  ChevronRight,
  CloudUpload,
  GitCommitHorizontal,
  RefreshCw,
  Undo2,
} from "lucide-react";
import { GitIcon } from "../components/Shared/GitIcon";
import type { PushFailureRecord } from "./stationSession";
import "./delivery-modal.css";

export type DeliveryFile = {
  path: string;
  origPath: string | null;
  status: "modified" | "added" | "deleted" | "renamed" | "untracked";
  staged: boolean;
  touchedBySession: boolean;
  diff: string;
};

export type DeliveryPreview = {
  branch: string;
  head: string;
  upstream: string;
  hasRemote: boolean;
  defaultRemote: string;
  aheadCount: number;
  behindCount: number;
  defaultMessage: string;
  files: DeliveryFile[];
  pendingCommit: string | null;
  pushFailure: PushFailureRecord | null;
  canUndoCommit: boolean;
  bugId: string | null;
  bugStatus: string;
  tokenConfigured: boolean;
};

export type BugWorkflowStatuses = {
  currentId: string;
  currentName: string;
  statuses: { id: string; name: string }[];
};

export const TEST_BRANCH = "test";

/** 推送成功后的可选附加流程 */
export type PostDeliveryOptions = {
  mergeTest: boolean;
  jenkins: boolean;
};

export type PostDeliveryOutcome = {
  merge: "merged" | "already" | "skipped" | "conflict" | "failed" | null;
  mergeMessage: string;
  jenkinsQueued: boolean;
} | null;

export type CommitDeliveryResult = {
  commit: string;
  shortCommit: string;
  branch: string;
  pushed: boolean;
  interrupted: boolean;
  failure: PushFailureRecord | null;
  pushError: string | null;
  rebasedCount: number;
  yunxiaoUpdated: boolean;
  yunxiaoStatusName: string;
  yunxiaoError: string | null;
  postDelivery?: PostDeliveryOutcome;
};

export type PushDeliveryResult = {
  pushed: boolean;
  interrupted: boolean;
  failure: PushFailureRecord | null;
  branch: string;
  upstream: string;
  commit: string;
  shortCommit: string;
  rebasedCount: number;
  yunxiaoUpdated: boolean;
  yunxiaoStatusName: string;
  yunxiaoError: string | null;
  postDelivery?: PostDeliveryOutcome;
};

type Props = {
  open: boolean;
  loading: boolean;
  preview: DeliveryPreview | null;
  submitting: boolean;
  onCancel: () => void;
  onRefresh: () => void;
  loadBugStatuses: () => Promise<BugWorkflowStatuses>;
  onCommit: (params: {
    files: string[];
    message: string;
    push: boolean;
    yunxiaoStatus: { id: string; name: string } | null;
    postDelivery: PostDeliveryOptions | null;
  }) => Promise<CommitDeliveryResult>;
  onRetryPush: (yunxiaoStatus: { id: string; name: string } | null, postDelivery: PostDeliveryOptions | null) => Promise<PushDeliveryResult>;
  onUndoCommit: () => Promise<void>;
  onResolveWithAgent: (yunxiaoStatus: { id: string; name: string } | null, postDelivery: PostDeliveryOptions | null) => Promise<void>;
  onCompleteOnly: (yunxiaoStatus: { id: string; name: string } | null) => Promise<void>;
};

const statusLabels: Record<DeliveryFile["status"], string> = {
  modified: "修改",
  added: "新增",
  untracked: "未跟踪",
  deleted: "删除",
  renamed: "重命名",
};

function DiffLines({ diff }: { diff: string }) {
  const lines = useMemo(() => diff.split("\n"), [diff]);
  return (
    <div className="delivery-diff-scroll">
      {lines.map((line, index) => {
        const cls = line.startsWith("+") && !line.startsWith("+++")
          ? "is-add"
          : line.startsWith("-") && !line.startsWith("---")
            ? "is-del"
            : line.startsWith("@@")
              ? "is-hunk"
              : "";
        return <div key={index} className={`delivery-diff-line ${cls}`}>{line || " "}</div>;
      })}
    </div>
  );
}

function InterruptionPanel({ failure }: { failure: PushFailureRecord }) {
  const isConflict = failure.reason === "conflict";
  const isAuthOrNet = failure.reason === "auth" || failure.reason === "network";

  return (
    <section className="delivery-interruption-card" role="alert">
      <div className="delivery-interruption-head">
        <span className="delivery-interruption-icon" aria-hidden="true">
          <AlertTriangle size={16} />
        </span>
        <div className="delivery-interruption-title">
          <strong>{failure.summary}</strong>
          <span>
            {isConflict
              ? "工作台已自动中止变基并恢复工作区干净现场（未勾选的其他改动完好保留），会话尚未结单，云效状态未修改。可一键交给当前 Agent 融合远端改动并完成推送。"
              : isAuthOrNet
                ? "会话已保持未结单状态。请检查网络或本机 Git 凭据后点击「拉取并重试推送」，或交给 Agent 协助排查。"
                : "会话已保持未结单状态，云效状态未修改。可点击「交给 Agent 解决并推送」让智能体拉取远端最新代码、处理阻碍并完成推送。"}
          </span>
        </div>
      </div>

      {failure.conflictFiles.length > 0 && (
        <div className="delivery-interruption-section">
          <span className="delivery-interruption-label">冲突文件 ({failure.conflictFiles.length})</span>
          <div className="delivery-conflict-chips">
            {failure.conflictFiles.map((file) => (
              <code key={file} className="delivery-conflict-chip">{file}</code>
            ))}
          </div>
        </div>
      )}

      {failure.remoteCommits.length > 0 && (
        <div className="delivery-interruption-section">
          <span className="delivery-interruption-label">
            远端新增提交 ({failure.behindCount || failure.remoteCommits.length})
          </span>
          <ul className="delivery-remote-commits">
            {failure.remoteCommits.map((line) => (
              <li key={line}><code>{line}</code></li>
            ))}
          </ul>
        </div>
      )}

      {failure.rawError && (
        <details className="delivery-raw-details">
          <summary>
            <ChevronRight size={13} className="delivery-raw-chevron" aria-hidden="true" />
            <span>查看 Git 原始输出</span>
          </summary>
          <pre>{failure.rawError}</pre>
        </details>
      )}
    </section>
  );
}

export function DeliveryModal({
  open,
  loading,
  preview,
  submitting,
  onCancel,
  onRefresh,
  loadBugStatuses,
  onCommit,
  onRetryPush,
  onUndoCommit,
  onResolveWithAgent,
  onCompleteOnly,
}: Props) {
  const [selected, setSelected] = useState<string[]>([]);
  const [activePath, setActivePath] = useState<string>("");
  const [commitMessage, setCommitMessage] = useState("");
  const [workflow, setWorkflow] = useState<BugWorkflowStatuses | null>(null);
  const [workflowLoading, setWorkflowLoading] = useState(false);
  const [workflowError, setWorkflowError] = useState("");
  const [targetStatusId, setTargetStatusId] = useState<string>("");
  const [actionError, setActionError] = useState("");
  const [liveFailure, setLiveFailure] = useState<PushFailureRecord | null>(null);
  const [mergeTest, setMergeTest] = useState(false);
  const [jenkinsBuild, setJenkinsBuild] = useState(false);

  useEffect(() => {
    if (!open || !preview) return;
    const sessionFiles = preview.files.filter((f) => f.touchedBySession).map((f) => f.path);
    setSelected(sessionFiles);
    setActivePath(sessionFiles[0] || preview.files[0]?.path || "");
    setCommitMessage(preview.defaultMessage);
    setActionError("");
    setLiveFailure(preview.pushFailure || null);
  }, [open, preview]);

  useEffect(() => {
    if (!open) {
      setTargetStatusId("");
      setMergeTest(false);
      setJenkinsBuild(false);
    }
  }, [open]);

  useEffect(() => {
    if (!open || !preview?.bugId || !preview.tokenConfigured) {
      setWorkflow(null);
      setWorkflowError("");
      setWorkflowLoading(false);
      return;
    }
    let live = true;
    setWorkflowLoading(true);
    setWorkflowError("");
    loadBugStatuses()
      .then((data) => {
        if (live) setWorkflow(data);
      })
      .catch((err) => {
        if (live) setWorkflowError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (live) setWorkflowLoading(false);
      });
    return () => { live = false; };
  }, [open, preview?.bugId, preview?.tokenConfigured, loadBugStatuses]);

  const sessionFiles = useMemo(() => (preview?.files ?? []).filter((f) => f.touchedBySession), [preview]);
  const otherFiles = useMemo(() => (preview?.files ?? []).filter((f) => !f.touchedBySession), [preview]);
  const selectedSet = useMemo(() => new Set(selected), [selected]);
  const activeFile = useMemo(
    () => preview?.files.find((f) => f.path === activePath) || preview?.files[0] || null,
    [preview, activePath],
  );

  const activeFailure = liveFailure || preview?.pushFailure || null;
  const hasPendingUnpushedCommit = Boolean(
    activeFailure
      || preview?.pendingCommit
      || (preview && preview.files.filter((f) => f.touchedBySession).length === 0 && preview.aheadCount > 0),
  );

  function toggleFile(filePath: string) {
    setSelected((prev) => (prev.includes(filePath) ? prev.filter((item) => item !== filePath) : [...prev, filePath]));
  }

  function setGroupSelection(group: DeliveryFile[], checked: boolean) {
    const paths = new Set(group.map((f) => f.path));
    setSelected((prev) => {
      const rest = prev.filter((item) => !paths.has(item));
      return checked ? [...rest, ...group.map((f) => f.path)] : rest;
    });
  }

  function selectedYunxiaoStatus() {
    if (!targetStatusId || !workflow) return null;
    const found = workflow.statuses.find((item) => item.id === targetStatusId);
    return found ? { id: found.id, name: found.name } : null;
  }

  const onTestBranch = preview?.branch === TEST_BRANCH;
  // Jenkins 只构建 test：需勾选合并，或当前已在 test 分支。
  const jenkinsAllowed = onTestBranch || mergeTest;

  function selectedPostDelivery(): PostDeliveryOptions | null {
    const merge = mergeTest && !onTestBranch;
    const jenkins = jenkinsBuild && jenkinsAllowed;
    return merge || jenkins ? { mergeTest: merge, jenkins } : null;
  }

  function expandSelectedPaths() {
    const out: string[] = [];
    for (const file of preview?.files ?? []) {
      if (!selectedSet.has(file.path)) continue;
      out.push(file.path);
      if (file.origPath) out.push(file.origPath);
    }
    return out;
  }

  async function handleSubmit(push: boolean) {
    setActionError("");
    try {
      const result = await onCommit({
        files: expandSelectedPaths(),
        message: commitMessage.trim(),
        push,
        yunxiaoStatus: selectedYunxiaoStatus(),
        postDelivery: push ? selectedPostDelivery() : null,
      });
      if (push && result.interrupted && result.failure) {
        setLiveFailure(result.failure);
        onRefresh();
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleRetryPush() {
    setActionError("");
    try {
      const result = await onRetryPush(selectedYunxiaoStatus(), selectedPostDelivery());
      if (result.interrupted && result.failure) {
        setLiveFailure(result.failure);
        onRefresh();
      } else {
        setLiveFailure(null);
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleUndoCommit() {
    setActionError("");
    try {
      await onUndoCommit();
      setLiveFailure(null);
      onRefresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleResolveWithAgent() {
    setActionError("");
    try {
      await onResolveWithAgent(selectedYunxiaoStatus(), selectedPostDelivery());
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    }
  }

  const canCommit = Boolean(preview && selected.length > 0 && commitMessage.trim() && !submitting && !loading);

  function renderFileGroup(title: string, hint: string, items: DeliveryFile[]) {
    if (!items.length) return null;
    const allChecked = items.every((item) => selectedSet.has(item.path));
    return (
      <div>
        <div className="delivery-group-header">
          <span>
            {title} ({items.length})
            {hint && <span className="delivery-group-hint"> · {hint}</span>}
          </span>
          <button
            type="button"
            className="delivery-group-action"
            onClick={() => setGroupSelection(items, !allChecked)}
          >
            {allChecked ? "取消全选" : "全选"}
          </button>
        </div>
        <ul className="delivery-file-list">
          {items.map((file) => (
            <li
              key={file.path}
              className={`delivery-file-row${activeFile?.path === file.path ? " is-active" : ""}`}
              onClick={() => setActivePath(file.path)}
            >
              <Checkbox
                checked={selectedSet.has(file.path)}
                onClick={(e) => e.stopPropagation()}
                onChange={() => toggleFile(file.path)}
                aria-label={`选择文件 ${file.path}`}
              />
              <span className="delivery-file-name" title={file.origPath ? `${file.origPath} → ${file.path}` : file.path}>
                {file.path}
              </span>
              <span className={`delivery-status-pill is-${file.status}`}>
                {statusLabels[file.status]}
              </span>
            </li>
          ))}
        </ul>
      </div>
    );
  }

  return (
    <Modal
      className="delivery-modal"
      title={activeFailure ? "推送已打断 · 待处理冲突或重试" : "审查改动并提交"}
      open={open}
      onCancel={() => { if (!submitting) onCancel(); }}
      closable={!submitting}
      maskClosable={!submitting}
      keyboard={!submitting}
      width="min(980px, 94vw)"
      footer={
        activeFailure || (hasPendingUnpushedCommit && selected.length === 0) ? (
          <div className="delivery-footer">
            <div className="delivery-footer-left">
              <span className="delivery-footer-summary">
                本地提交 <code>{activeFailure?.shortCommit || preview?.pendingCommit || preview?.head}</code> 待推送 · 会话未结单
              </span>
              {preview?.canUndoCommit && (
                <Button
                  type="text"
                  size="small"
                  className="delivery-undo-btn"
                  icon={<Undo2 size={13} />}
                  disabled={submitting}
                  onClick={handleUndoCommit}
                >
                  撤销本次提交
                </Button>
              )}
            </div>
            <div className="delivery-footer-buttons">
              <Button onClick={onCancel} disabled={submitting}>先关闭</Button>
              <Button
                icon={<CloudUpload size={14} />}
                loading={submitting}
                onClick={handleRetryPush}
              >
                拉取并重试推送
              </Button>
              <Button
                type="primary"
                icon={<Bot size={14} />}
                loading={submitting}
                onClick={handleResolveWithAgent}
              >
                交给 Agent 解决并推送
              </Button>
            </div>
          </div>
        ) : (
          <div className="delivery-footer">
            <span className="delivery-footer-summary">
              {preview?.files.length
                ? `已勾选 ${selected.length} / ${preview.files.length} 个文件 · 推送前将自动拉取远端最新代码`
                : "工作区暂无未提交改动"}
            </span>
            <div className="delivery-footer-buttons">
              <Button onClick={onCancel} disabled={submitting}>取消</Button>
              {preview && preview.files.length === 0 ? (
                <Button
                  type="primary"
                  icon={<Check size={14} />}
                  loading={submitting}
                  onClick={() => onCompleteOnly(selectedYunxiaoStatus()).catch((err) => setActionError(err instanceof Error ? err.message : String(err)))}
                >
                  直接标记已完成
                </Button>
              ) : (
                <>
                  <Button
                    icon={<GitCommitHorizontal size={14} />}
                    disabled={!canCommit}
                    loading={submitting}
                    onClick={() => handleSubmit(false)}
                  >
                    仅本地提交
                  </Button>
                  <Tooltip title={preview && !preview.hasRemote ? "当前仓库未配置远端（remote），无法推送" : "先自动拉取远端最新代码并变基（保护未勾选改动），无冲突则直接推送结单"}>
                    <Button
                      type="primary"
                      icon={<CloudUpload size={14} />}
                      disabled={!canCommit || !preview?.hasRemote}
                      loading={submitting}
                      onClick={() => handleSubmit(true)}
                    >
                      拉取并提交推送
                    </Button>
                  </Tooltip>
                </>
              )}
            </div>
          </div>
        )
      }
    >
      {loading && !preview ? (
        <div style={{ display: "grid", placeItems: "center", padding: "40px 0" }}>
          <Spin tip="正在读取工作区改动…" />
        </div>
      ) : preview ? (
        <>
          <div className="delivery-meta-bar">
            <div className="delivery-meta-items">
              <span className="delivery-meta-item">
                <GitIcon />
                <span>分支</span>
                <code className="delivery-meta-code">{preview.branch}</code>
              </span>
              <span className="delivery-meta-item">
                <span>HEAD</span>
                <code className="delivery-meta-code">{preview.head}</code>
              </span>
              <span className="delivery-meta-item">
                <span>远端</span>
                <code className="delivery-meta-code">
                  {preview.upstream
                    ? preview.upstream
                    : preview.hasRemote
                      ? `${preview.defaultRemote}/${preview.branch}（首次推送自动关联）`
                      : "未配置"}
                </code>
              </span>
              {preview.aheadCount > 0 && (
                <span className="delivery-sync-pill is-ahead">本地待推 {preview.aheadCount}</span>
              )}
              {preview.behindCount > 0 && (
                <span className="delivery-sync-pill is-behind">远端领先 {preview.behindCount}</span>
              )}
            </div>
            <Button
              size="small"
              type="text"
              icon={<RefreshCw size={13} />}
              disabled={loading || submitting}
              onClick={onRefresh}
            >
              刷新改动
            </Button>
          </div>

          {activeFailure && <InterruptionPanel failure={activeFailure} />}

          {actionError && (
            <div className="delivery-inline-alert is-error" role="alert">
              <span>{actionError}</span>
            </div>
          )}

          {preview.files.length === 0 ? (
            !activeFailure && (
              <div className="delivery-empty-state">
                <strong>
                  {hasPendingUnpushedCommit
                    ? `本地提交 ${preview.pendingCommit || preview.head} 尚未推送到远端`
                    : "当前工作区没有未提交的代码改动"}
                </strong>
                <span>
                  {hasPendingUnpushedCommit
                    ? "点击下方「拉取并重试推送」可自动同步远端最新分支后推送；若遇到代码冲突，可一键交给当前 Agent 解决并推送。"
                    : "如果你已在外部 IDE 中完成提交，可以直接点击下方「直接标记已完成」来结单。"}
                </span>
              </div>
            )
          ) : (
            <div className="delivery-split">
              <div className="delivery-file-pane">
                <div className="delivery-pane-header">
                  <span>{activeFailure ? "工作区其余未提交文件" : "选择要提交的文件"}</span>
                  <span>{selected.length} 已选</span>
                </div>
                <div className="delivery-file-scroll">
                  {renderFileGroup("本会话改动的文件", "默认勾选", sessionFiles)}
                  {renderFileGroup("工作区其他改动", "默认不选，防混提", otherFiles)}
                </div>
              </div>
              <div className="delivery-diff-pane">
                <div className="delivery-pane-header">
                  <span className="delivery-pane-path" title={activeFile?.path}>
                    {activeFile ? activeFile.path : "点击左侧文件查看差异"}
                  </span>
                  {activeFile && (
                    <span className={`delivery-status-pill is-${activeFile.status}`}>
                      {statusLabels[activeFile.status]}
                    </span>
                  )}
                </div>
                {activeFile ? (
                  <DiffLines diff={activeFile.diff} />
                ) : (
                  <div className="delivery-diff-empty">选择左侧文件查看变更内容</div>
                )}
              </div>
            </div>
          )}

          <div className="delivery-form-grid">
            {preview.files.length > 0 && !activeFailure && (
              <div className="delivery-field">
                <label className="delivery-field-label" htmlFor="delivery-commit-message">
                  <span>提交说明（Commit Message）</span>
                </label>
                <Input.TextArea
                  id="delivery-commit-message"
                  rows={2}
                  value={commitMessage}
                  disabled={submitting}
                  onChange={(e) => setCommitMessage(e.target.value)}
                  placeholder="输入本次 Git 提交说明…"
                />
              </div>
            )}

            {preview.bugId && (
              <div className="delivery-field">
                <label className="delivery-field-label">
                  <span>推送成功后同步更新云效 Bug 状态（可选）</span>
                  <span className="delivery-field-sub">
                    {workflow?.currentName || preview.bugStatus
                      ? `当前状态：${workflow?.currentName || preview.bugStatus}`
                      : ""}
                  </span>
                </label>
                <Select
                  aria-label="同时更新云效 Bug 状态"
                  value={targetStatusId}
                  disabled={submitting || !preview.tokenConfigured}
                  loading={workflowLoading}
                  onChange={setTargetStatusId}
                  options={[
                    { value: "", label: "不修改云效状态" },
                    ...(workflow?.statuses ?? []).map((item) => ({
                      value: item.id,
                      label: item.id === workflow?.currentId ? `${item.name}（当前）` : item.name,
                    })),
                  ]}
                  placeholder={preview.tokenConfigured ? "选择目标云效状态（默认不修改）" : "未配置云效凭据"}
                />
                {workflowError && (
                  <span className="delivery-field-sub">云效状态列表加载失败（不影响代码提交）：{workflowError}</span>
                )}
              </div>
            )}

            {preview.hasRemote && (preview.files.length > 0 || hasPendingUnpushedCommit) && (
              <div className="delivery-field">
                <label className="delivery-field-label">
                  <span>推送成功后的附加流程（可选）</span>
                  <span className="delivery-field-sub">
                    {onTestBranch ? "当前已在 test 分支，无需合并" : "合并时会临时切换到 test 分支，完成后自动切回"}
                  </span>
                </label>
                <div className="delivery-post-options">
                  <Checkbox
                    checked={mergeTest && !onTestBranch}
                    disabled={submitting || onTestBranch}
                    onChange={(e) => setMergeTest(e.target.checked)}
                  >
                    合并到 test 分支并推送{onTestBranch ? "（已在 test，跳过）" : "（冲突时交给 Agent 解决）"}
                  </Checkbox>
                  <Tooltip title={jenkinsAllowed ? "" : "请先勾选「合并到 test 分支」，避免构建到不含本次修复的 test"}>
                    <Checkbox
                      checked={jenkinsBuild && jenkinsAllowed}
                      disabled={submitting || !jenkinsAllowed}
                      onChange={(e) => setJenkinsBuild(e.target.checked)}
                    >
                      交给 Agent 通过 MCP 触发 Jenkins 构建（test）
                    </Checkbox>
                  </Tooltip>
                </div>
              </div>
            )}
          </div>
        </>
      ) : null}
    </Modal>
  );
}
