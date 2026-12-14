import { useMemo, useState } from "react";
import { Button, Input, Select, Spin, Table } from "antd";
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  Bug,
  ChevronDown,
  CircleCheck,
  FolderGit2,
  GitBranch,
  GitCommitHorizontal,
  MessageSquarePlus,
  RotateCcw,
  Search,
  SearchX,
  Settings2,
  Trash2,
} from "lucide-react";
import { AgentMascot } from "../components/Shared/AgentMascot";
import { resolveAgentLook } from "../utils/agentLooks";
import { AgentBrand } from "./AgentBrand";
import "./station-board.css";

import {
  attentionKinds,
  isSessionDone,
  sessionQuickCategory,
  sessionVisualTone,
  sortStationSessions,
  stationStatus,
  type Agent,
  type SessionQuickTab,
  type StationSession,
} from "./stationSession";
export type { StationSession } from "./stationSession";

type StationBoardProps = {
  sessions: StationSession[];
  agents: { agent: Agent; path: string | null }[];
  projects: { project_id: string; name: string }[];
  loading: boolean;
  busy: boolean;
  onNewSession: () => void;
  onOpenSession: (id: string) => void;
  onDeleteSession: (session: StationSession) => void;
  onOpenBugs: () => void;
  onOpenSettings: () => void;
};

const stationMascot = resolveAgentLook("修复专员");

function repoDisplayName(session: StationSession, projectNames: Map<string, string>): string {
  const repo = session.repo.split(/[/\\]/).filter(Boolean).pop() || session.repo;
  const project = session.project ? projectNames.get(session.project) : undefined;
  return project && project !== repo ? `${project} · ${repo}` : repo;
}

function renderStatusBadge(session: StationSession) {
  const { label } = stationStatus(session);
  const tone = sessionVisualTone(session);
  if (tone === "done") {
    return (
      <span className="station-status-pill is-done">
        <CircleCheck aria-hidden="true" />
        <span>{label}</span>
      </span>
    );
  }
  const titleHint = label === "回合结束"
    ? "本轮回复已结束，可进入对话继续提问或排查"
    : label === "已暂停"
      ? "上次运行已暂停或中断，可进入对话重新发送或继续"
      : undefined;
  return (
    <span className={`station-status-pill is-${tone}`} title={titleHint}>
      <span className="station-status-dot" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}

export function StationBoard({
  sessions, agents, projects, loading, busy, onNewSession, onOpenSession, onDeleteSession, onOpenBugs, onOpenSettings,
}: StationBoardProps) {
  const [quickTab, setQuickTab] = useState<SessionQuickTab>("all");
  const [statusFilter, setStatusFilter] = useState("");
  const [repoFilter, setRepoFilter] = useState("");
  const [search, setSearch] = useState("");
  const [archiveCollapsed, setArchiveCollapsed] = useState(false);

  const projectNames = useMemo(
    () => new Map(projects.map(project => [project.project_id, project.name])),
    [projects],
  );

  const sortedSessions = useMemo(() => sortStationSessions(sessions), [sessions]);

  const counts = useMemo(() => {
    let attention = 0;
    let active = 0;
    let paused = 0;
    let done = 0;
    for (const session of sessions) {
      const cat = sessionQuickCategory(session);
      if (cat === "attention") attention += 1;
      else if (cat === "active") active += 1;
      else if (cat === "paused") paused += 1;
      else if (cat === "done") done += 1;
    }
    return {
      all: sessions.length,
      attention,
      active,
      paused,
      done,
    };
  }, [sessions]);

  const repoOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const session of sessions) {
      if (!session.repo || map.has(session.repo)) continue;
      map.set(session.repo, repoDisplayName(session, projectNames));
    }
    return Array.from(map.entries()).map(([value, label]) => ({ value, label }));
  }, [sessions, projectNames]);

  const statuses = useMemo(
    () => Array.from(new Set([...sessions.map(session => stationStatus(session).label), statusFilter])).filter(Boolean),
    [sessions, statusFilter],
  );

  const activeQuickTab: SessionQuickTab = statusFilter ? "all" : quickTab;

  const visible = useMemo(() => {
    const keyword = search.trim().toLowerCase();
    return sortedSessions.filter(session => {
      if (statusFilter && stationStatus(session).label !== statusFilter) return false;
      if (!statusFilter && quickTab !== "all" && sessionQuickCategory(session) !== quickTab) return false;
      if (repoFilter && session.repo !== repoFilter) return false;
      if (keyword) {
        const haystack = [
          session.bugTitle,
          session.title,
          session.bugId,
          repoDisplayName(session, projectNames),
          session.branch,
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(keyword)) return false;
      }
      return true;
    });
  }, [sortedSessions, statusFilter, quickTab, repoFilter, search, projectNames]);

  if (loading) return <div className="station-loading" role="status"><Spin size="small" />正在读取本机工位…</div>;

  const pending = sortedSessions.filter(session => session.attention);
  const available = agents.some(agent => agent.path);
  const hasActiveFilters = Boolean(search.trim() || statusFilter || repoFilter || activeQuickTab !== "all");

  const resetFilters = () => {
    setQuickTab("all");
    setStatusFilter("");
    setRepoFilter("");
    setSearch("");
  };

  const ongoingVisible = visible.filter(session => !isSessionDone(session));
  const completedVisible = visible.filter(session => isSessionDone(session));
  const splitGroups = activeQuickTab === "all" && !statusFilter && ongoingVisible.length > 0 && completedVisible.length > 0;

  const quickTabs: Array<{
    key: SessionQuickTab;
    label: string;
    dotClass?: string;
    count: number;
    attention?: boolean;
  }> = [
    { key: "all", label: "全部", count: counts.all },
    {
      key: "attention",
      label: "待我处理",
      dotClass: "is-warning",
      count: counts.attention,
      attention: counts.attention > 0,
    },
    { key: "active", label: "进行中", dotClass: "is-running", count: counts.active },
    { key: "paused", label: "已暂停", dotClass: "is-paused", count: counts.paused },
    { key: "done", label: "已完成", dotClass: "is-success", count: counts.done },
  ];

  const columns = [
    {
      title: "任务 / 对话",
      key: "title",
      render: (_: unknown, session: StationSession) => {
        const repoLabel = repoDisplayName(session, projectNames);
        const displayTitle = session.bugTitle || session.title;
        const shortCommit = session.commit ? session.commit.slice(0, 7) : null;
        return (
          <div className="station-task">
            <button
              type="button"
              className="station-task-link"
              title={displayTitle}
              onClick={() => onOpenSession(session.id)}
            >
              {displayTitle}
            </button>
            <div className="station-task-meta">
              <span className="station-meta-repo" title={session.repo}>
                <FolderGit2 aria-hidden="true" />
                <span>{repoLabel}</span>
              </span>
              {session.branch && (
                <span
                  className="station-branch-chip"
                  title={session.workspaceMode === "direct" ? `直接修改分支：${session.branch}` : `合并目标分支：${session.branch}`}
                >
                  <GitBranch aria-hidden="true" />
                  <span>{session.branch}</span>
                </span>
              )}
              {session.workspaceMode && session.workspaceMode !== "direct" && (
                <span className="station-mode-chip">独立工作树</span>
              )}
              {shortCommit && (
                <span
                  className={`station-commit-chip${session.pushed ? " is-pushed" : ""}`}
                  title={session.pushed ? `已推送提交 ${shortCommit}` : `本地已提交 ${shortCommit}（尚未推送）`}
                >
                  <GitCommitHorizontal aria-hidden="true" />
                  <span>{shortCommit}</span>
                </span>
              )}
            </div>
          </div>
        );
      },
    },
    {
      title: "Agent",
      key: "agent",
      width: 112,
      render: (_: unknown, session: StationSession) => <AgentBrand agent={session.agent} />,
    },
    {
      title: "状态",
      key: "status",
      width: 132,
      render: (_: unknown, session: StationSession) => renderStatusBadge(session),
    },
    {
      title: "操作",
      key: "actions",
      width: 132,
      align: "right" as const,
      render: (_: unknown, session: StationSession) => {
        const active = session.status === "运行中";
        const tone = sessionVisualTone(session);
        const openLabel = session.attention
          ? attentionKinds[session.attention].action
          : session.status === "已暂停"
            ? "继续"
            : "打开";
        return (
          <div className="station-row-actions">
            <Button
              size="small"
              className={`station-open-btn${tone === "warning" || tone === "review" ? " is-attention" : ""}`}
              aria-label={`进入会话：${session.title}`}
              onClick={() => onOpenSession(session.id)}
            >
              <span>{openLabel}</span>
              <ArrowUpRight size={13} aria-hidden="true" />
            </Button>
            <Button
              type="text"
              size="small"
              className="station-session-delete"
              icon={<Trash2 size={15} />}
              aria-label={`删除对话：${session.title}`}
              title={active ? "任务结束或停止后可以删除" : "删除对话"}
              disabled={busy || active}
              onClick={() => onDeleteSession(session)}
            />
          </div>
        );
      },
    },
  ];

  const rowClassName = (session: StationSession) => {
    const tone = sessionVisualTone(session);
    if (tone === "warning" || tone === "review") return `station-row is-attention is-${tone}`;
    if (tone === "running") return "station-row is-running";
    if (tone === "paused") return "station-row is-paused";
    if (tone === "done") return "station-row is-done";
    return "station-row";
  };

  const emptyFilteredNode = (
    <div className="station-filter-empty">
      <div className="station-filter-empty-icon" aria-hidden="true">
        <SearchX size={18} />
      </div>
      <div className="station-filter-empty-title">没有匹配的会话</div>
      <div className="station-filter-empty-desc">试试切换上方状态标签，或清空搜索词与筛选条件。</div>
      {hasActiveFilters && (
        <Button size="small" icon={<RotateCcw size={13} />} onClick={resetFilters}>
          清空筛选
        </Button>
      )}
    </div>
  );

  const newButton = <Button type="primary" icon={<MessageSquarePlus />} onClick={onNewSession}>新建对话</Button>;

  return (
    <div className="station-board">
      <div className="station-sticky-header">
      <div className="station-control-card">
        <div className="station-toolbar">
          {sessions.length > 0 ? (
            <div className="station-quick-tabs" role="tablist" aria-label="按会话状态快速筛选">
              {quickTabs.map((tab) => {
                const active = activeQuickTab === tab.key;
                return (
                  <button
                    key={tab.key}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    className={`station-quick-tab${active ? " is-active" : ""}${tab.attention ? " has-attention" : ""}`}
                    onClick={() => {
                      setQuickTab(tab.key);
                      setStatusFilter("");
                    }}
                  >
                    {tab.dotClass && <span className={`station-quick-tab-dot ${tab.dotClass}`} aria-hidden="true" />}
                    <span>{tab.label}</span>
                    <span className="station-quick-tab-count">{tab.count}</span>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="station-agents" role="group" aria-label="本机 Agent 检测结果">
              <span className="station-agents-label">本机 Agent</span>
              {agents.map(({ agent, path }) => (
                <span className="station-install" key={agent} title={path || "未找到 CLI 程序"}>
                  <AgentBrand agent={agent} />
                  <span className={path ? "station-installed" : "station-missing"}>{path ? "已检测到" : "未找到"}</span>
                </span>
              ))}
            </div>
          )}

          <div className="station-actions">
            {sessions.length > 0 && (
              <div className="station-agents is-compact" role="group" aria-label="本机 Agent 检测结果">
                {agents.map(({ agent, path }) => (
                  <span
                    className={`station-agent-chip${path ? " is-ready" : " is-missing"}`}
                    key={agent}
                    title={path ? `${agent.toUpperCase()} 已就绪：${path}` : `未找到 ${agent} CLI 程序`}
                  >
                    <AgentBrand agent={agent} />
                    <span className="station-agent-dot" aria-hidden="true" />
                  </span>
                ))}
              </div>
            )}
            <Button
              type="text"
              size="small"
              className="station-settings-btn"
              aria-label="配置本机 Agent"
              title="配置本机 Agent"
              icon={<Settings2 />}
              onClick={onOpenSettings}
            />
            {sessions.length > 0 && newButton}
          </div>
        </div>

        {sessions.length > 0 && (
          <div className="station-toolbar-filters">
            <Input
              className="station-search-input"
              placeholder="搜索会话标题、仓库或分支…"
              aria-label="搜索会话"
              prefix={<Search className="station-search-prefix" aria-hidden="true" />}
              value={search}
              allowClear
              onChange={(e) => setSearch(e.target.value)}
            />
            <Select
              className="station-repo-select"
              aria-label="筛选仓库"
              placeholder="全部仓库"
              value={repoFilter || undefined}
              allowClear
              popupMatchSelectWidth={false}
              options={repoOptions}
              onChange={(val) => setRepoFilter(val || "")}
            />
            <Select
              className="station-status-select"
              aria-label="筛选会话状态"
              value={statusFilter}
              popupMatchSelectWidth={false}
              options={[
                { value: "", label: "全部状态" },
                ...statuses.map((status) => ({ value: status, label: status })),
              ]}
              onChange={(val) => {
                setStatusFilter(val);
                if (val) setQuickTab("all");
              }}
            />

            <div className="station-filter-meta">
              <span>
                {hasActiveFilters
                  ? `筛选出 ${visible.length} / ${sessions.length} 条`
                  : `共 ${sessions.length} 条会话`}
              </span>
              {hasActiveFilters && (
                <Button
                  type="text"
                  size="small"
                  className="station-filter-reset"
                  icon={<RotateCcw size={12} aria-hidden="true" />}
                  onClick={resetFilters}
                >
                  清空筛选
                </Button>
              )}
            </div>
          </div>
        )}
      </div>
      </div>

      {pending.length > 0 && activeQuickTab !== "done" && activeQuickTab !== "paused" && (
        <section className="attention-queue station-pending" aria-label="待我处理">
          <div className="attention-heading">
            <h2>
              <AlertTriangle size={15} className="station-pending-icon" aria-hidden="true" />
              <span>待我处理</span>
              <span className="attention-total">{pending.length}</span>
            </h2>
          </div>
          <div className="station-pending-list">
            {pending.map((session) => {
              const kind = attentionKinds[session.attention!];
              return (
                <article className="attention-item" key={session.id}>
                  <div className="attention-item-main">
                    <div className="station-pending-title">
                      {renderStatusBadge(session)}
                      <h3>{session.bugTitle || session.title}</h3>
                    </div>
                    <p>{kind.description}</p>
                  </div>
                  <Button
                    size="small"
                    className="station-pending-action"
                    onClick={() => onOpenSession(session.id)}
                    aria-label={`${kind.action}：${session.title}`}
                  >
                    {kind.action}
                    <ArrowRight size={13} />
                  </Button>
                </article>
              );
            })}
          </div>
        </section>
      )}

      {sessions.length ? (
        <section className="station-list-region" aria-label="全部会话">
          {splitGroups ? (
            <>
              <div className="data-section station-list station-group-card">
                <div className="station-group-header">
                  <div className="station-group-title">
                    <span className="station-group-dot is-active" aria-hidden="true" />
                    <h2>进行中与未结单</h2>
                    <span className="station-group-count">{ongoingVisible.length}</span>
                  </div>
                  <span className="station-group-hint">按「待处理 → 运行中 → 待继续 → 已暂停」优先级排列</span>
                </div>
                <Table<StationSession>
                  rowKey="id"
                  dataSource={ongoingVisible}
                  rowClassName={rowClassName}
                  size="small"
                  tableLayout="fixed"
                  pagination={false}
                  columns={columns}
                />
              </div>

              <div className={`data-section station-list station-group-card is-archive${archiveCollapsed ? " is-collapsed" : ""}`}>
                <div className="station-group-header">
                  <button
                    type="button"
                    className="station-archive-toggle"
                    aria-expanded={!archiveCollapsed}
                    onClick={() => setArchiveCollapsed((prev) => !prev)}
                  >
                    <ChevronDown
                      size={15}
                      className={`station-archive-chevron${archiveCollapsed ? " is-collapsed" : ""}`}
                      aria-hidden="true"
                    />
                    <span className="station-group-dot is-done" aria-hidden="true" />
                    <h2>已完成归档</h2>
                    <span className="station-group-count">{completedVisible.length}</span>
                  </button>
                  <span className="station-group-hint">
                    {archiveCollapsed ? "已折叠历史完成记录，点击展开" : "已结单的历史会话"}
                  </span>
                </div>
                {!archiveCollapsed && (
                  <Table<StationSession>
                    rowKey="id"
                    dataSource={completedVisible}
                    rowClassName={rowClassName}
                    size="small"
                    tableLayout="fixed"
                    pagination={{ pageSize: 15, hideOnSinglePage: true, showSizeChanger: false }}
                    columns={columns}
                  />
                )}
              </div>
            </>
          ) : (
            <div className="data-section station-list station-group-card">
              <Table<StationSession>
                rowKey="id"
                dataSource={visible}
                rowClassName={rowClassName}
                size="small"
                tableLayout="fixed"
                pagination={{ pageSize: 20, hideOnSinglePage: true, showSizeChanger: false }}
                locale={{ emptyText: emptyFilteredNode }}
                columns={columns}
              />
            </div>
          )}
        </section>
      ) : (
        <section className="station-empty" aria-labelledby="station-empty-title">
          <svg className="station-mascot" aria-hidden="true" viewBox="-35 -67 70 73">
            <AgentMascot look={stationMascot} arms="cup" />
          </svg>
          <h2 id="station-empty-title">{available ? "开始第一个修复会话" : "连接本机 Agent"}</h2>
          <p>{available ? "直接描述问题，或从云效 Bug 开始修复。" : "在设置中选择本机的 Codex 或 Pi 程序，即可开始对话。"}</p>
          <div className="station-empty-actions">
            {available ? (
              newButton
            ) : (
              <Button type="primary" icon={<Settings2 />} onClick={onOpenSettings}>
                配置本机 Agent
              </Button>
            )}
            <Button icon={<Bug />} onClick={onOpenBugs}>
              前往 Bug 悬赏榜
            </Button>
          </div>
        </section>
      )}
    </div>
  );
}
