import React, { useEffect, useMemo, useState } from 'react';
import { Button, Drawer, Empty, Table, message } from 'antd';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  Bot,
  BugIcon,
  CircleCheck,
  Flame,
  FolderGit2,
  GitBranch,
  MessageSquarePlus,
  Minus,
  Play,
  Zap,
} from 'lucide-react';
import { bugService } from '../../services/bugService';
import BugLink from '../Bugs/BugLink';
import BugDetail from '../Bugs/BugDetail';
import RepairReview from '../Agents/RepairReview';
import { AgentWorkstationCard } from '../Agents/AgentWorkstationCard';
import { AgentMascot } from '../Shared/AgentMascot';
import { AgentBrand } from '../../desktop/AgentBrand';
import {
  attentionKinds,
  isSessionDone,
  sessionVisualTone,
  sortStationSessions,
  stationStatus,
  type StationSession,
} from '../../desktop/stationSession';
import { agentService } from '../../services/agentService';
import type { Project } from '../../services/projectService';
import { resolveAgentLook } from '../../utils/agentLooks';
import { getStatusLabel, repairStatusLabels, sourceStatusClass } from '../../utils/statusLabels';
import type { AgentStatus, Bug } from '../../types';
import './dashboard.css';

type DashboardProps = {
  local?: {
    bugs: Bug[];
    agents: AgentStatus[];
    sessions?: StationSession[];
    projects?: Project[];
    startBug?: (id: string) => Promise<unknown>;
    newSession?: () => void;
    stats: { total: number; critical: number; resolved: number };
  };
  openBug?: (id: string) => void;
  openSession?: (id: string) => void;
};

const dashboardMascot = resolveAgentLook('修复专员');

function renderPriorityPill(priority: string) {
  if (priority === 'critical') {
    return (
      <span className="dashboard-priority-pill is-critical">
        <Flame aria-hidden="true" />
        <span>S级 · 关键</span>
      </span>
    );
  }
  if (priority === 'important') {
    return (
      <span className="dashboard-priority-pill is-important">
        <Zap aria-hidden="true" />
        <span>A级 · 重要</span>
      </span>
    );
  }
  return (
    <span className="dashboard-priority-pill is-normal">
      <Minus aria-hidden="true" />
      <span>B级 · 普通</span>
    </span>
  );
}

function renderRepairStatusPill(bug: Bug) {
  const label = bug.repair_status_label || repairStatusLabels[bug.status] || getStatusLabel(bug.status);
  if (bug.status === 'resolved') {
    return (
      <span className="dashboard-repair-pill is-done">
        <CircleCheck size={12.5} aria-hidden="true" />
        <span>{label}</span>
      </span>
    );
  }
  const tone = ['analyzing', 'fixing', 'testing'].includes(bug.status)
    ? 'is-running'
    : ['awaiting_confirmation', 'awaiting_plan_confirmation'].includes(bug.status)
      ? 'is-warning'
      : bug.status === 'failed'
        ? 'is-error'
        : 'is-neutral';
  return (
    <span className={`dashboard-repair-pill ${tone}`}>
      <span className="dashboard-repair-dot" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}

const Dashboard: React.FC<DashboardProps> = ({ local, openBug, openSession }) => {
  const [loadedBugs, setBugs] = useState<Bug[]>([]);
  const [loadedAgents, setAgents] = useState<AgentStatus[]>([]);
  const [loading, setLoading] = useState(true);
  const [startingBugId, setStartingBugId] = useState<string | null>(null);
  const [loadedStats, setStats] = useState({
    total: 0,
    critical: 0,
    resolved: 0,
  });
  const [detailBugId, setDetailBugId] = useState<string | null>(null);
  const [reviewAgent, setReviewAgent] = useState<string | null>(null);

  const loadData = async () => {
    try {
      const [bugsData, agentsData, statsData] = await Promise.all([
        bugService.list({ page_size: 10, exclude_closed_yunxiao: true }),
        agentService.list(),
        bugService.dashboardStats(),
      ]);

      setBugs(bugsData.items || []);
      setAgents(agentsData || []);
      setStats(statsData);
      setLoading(false);
    } catch (error) {
      console.error('Failed to load dashboard data:', error);
      setLoading(false);
    }
  };

  const hasLocal = Boolean(local);
  useEffect(() => {
    if (hasLocal) return;
    void loadData();
    const interval = setInterval(loadData, 5000);
    return () => clearInterval(interval);
  }, [hasLocal]);

  const bugs = local?.bugs ?? loadedBugs;
  const agents = local?.agents ?? loadedAgents;
  const stats = local?.stats ?? loadedStats;
  const showBug = openBug ?? setDetailBugId;

  const localProjects = local?.projects;
  const projectNames = useMemo(
    () => new Map((localProjects ?? []).map((p) => [p.project_id, p.name])),
    [localProjects],
  );

  const localSessions = local?.sessions;
  const activeDesktopSessions = useMemo(() => {
    if (!localSessions) return [];
    return sortStationSessions(
      localSessions.filter((s) => !isSessionDone(s) && (s.status === '运行中' || Boolean(s.attention))),
    );
  }, [localSessions]);

  const activeAgents = agents.filter((a) =>
    ['busy', 'awaiting_plan_confirmation', 'awaiting_confirmation', 'paused'].includes(a.status),
  );

  const attentionCount = local?.sessions
    ? local.sessions.filter((s) => !isSessionDone(s) && Boolean(s.attention)).length
    : agents.filter((a) => ['awaiting_plan_confirmation', 'awaiting_confirmation'].includes(a.status)).length;

  const onlineCount = local?.sessions ? activeDesktopSessions.length : activeAgents.length;

  const handleQuickStart = async (bug: Bug) => {
    if (bug.assigned_agent_id && openSession) {
      openSession(bug.assigned_agent_id);
      return;
    }
    if (!local?.startBug) return;
    setStartingBugId(bug.bug_id);
    try {
      await local.startBug(bug.bug_id);
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err);
      message.error(raw.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, ''));
    } finally {
      setStartingBugId(null);
    }
  };

  const recentBugsColumns = [
    {
      title: '悬赏标题',
      dataIndex: 'title',
      key: 'title',
      ellipsis: true,
      render: (_: string, bug: Bug) => (
        <BugLink
          bug={bug}
          onClick={(event) => {
            if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
            event.preventDefault();
            showBug(bug.bug_id);
          }}
        />
      ),
    },
    {
      title: '悬赏等级',
      dataIndex: 'priority',
      key: 'priority',
      width: 124,
      render: (priority: string) => renderPriorityPill(priority),
    },
    {
      title: '云效项目',
      dataIndex: 'source_project',
      key: 'source_project',
      width: 176,
      ellipsis: true,
      render: (project?: string) =>
        project ? (
          <span className="dashboard-project-cell" title={project}>
            <FolderGit2 aria-hidden="true" />
            <span>{project}</span>
          </span>
        ) : (
          '—'
        ),
    },
    ...(local
      ? [
          {
            title: '云效状态',
            dataIndex: 'source_status',
            key: 'source_status',
            width: 112,
            render: (sourceStatus?: string) =>
              sourceStatus ? (
                <span className={sourceStatusClass(sourceStatus)}>{sourceStatus}</span>
              ) : (
                '—'
              ),
          },
        ]
      : []),
    {
      title: local ? '修复状态' : '当前状态',
      dataIndex: 'status',
      key: 'status',
      width: 116,
      render: (_: string, bug: Bug) => renderRepairStatusPill(bug),
    },
    ...(local?.startBug
      ? [
          {
            title: '操作',
            key: 'action',
            width: 114,
            align: 'right' as const,
            render: (_: unknown, bug: Bug) =>
              bug.assigned_agent_id ? (
                <Button
                  size="small"
                  onClick={() => openSession?.(bug.assigned_agent_id!)}
                >
                  <span>查看对话</span>
                  <ArrowUpRight size={13} aria-hidden="true" />
                </Button>
              ) : (
                <Button
                  size="small"
                  loading={startingBugId === bug.bug_id}
                  icon={<Play size={12} />}
                  onClick={() => void handleQuickStart(bug)}
                >
                  开始修复
                </Button>
              ),
          },
        ]
      : []),
  ];

  return (
    <div className="dashboard-page">
      <header className="dashboard-hero-bar">
        <div className="dashboard-hero-copy">
          <div className="dashboard-hero-title-row">
            <h1>工作台总览</h1>
            {attentionCount > 0 && (
              <Link to="/agents" className="dashboard-attention-badge">
                <AlertTriangle size={12.5} aria-hidden="true" />
                <span>{attentionCount} 项待你处理</span>
              </Link>
            )}
          </div>
          <span className="dashboard-hero-sub">
            {local
              ? '直连本机 Codex / Antigravity / Pi CLI，在仓库原目录与当前分支直接定位并交付代码'
              : '实时监控缺陷同步、Agent 进度与待验收任务'}
          </span>
        </div>

        <div className="dashboard-hero-actions">
          {local?.newSession && (
            <Button icon={<MessageSquarePlus size={15} />} onClick={local.newSession}>
              新建对话
            </Button>
          )}
          <Link to="/agents">
            <Button icon={<Bot size={15} />}>巡视 Agent 工位</Button>
          </Link>
          <Link to="/bugs">
            <Button type="primary" icon={<BugIcon size={15} />}>
              前往 Bug 悬赏榜
            </Button>
          </Link>
        </div>
      </header>

      <div className="metrics">
        <div className="metric">
          <div className="metric-label">
            悬赏池总 Bug 数
            <span className="metric-icon">
              <BugIcon />
            </span>
          </div>
          <div className="metric-value">{stats.total}</div>
          <div className="metric-note">当前分配给我的未关闭缺陷</div>
        </div>

        <div className="metric metric-critical">
          <div className="metric-label">
            S 级关键悬赏
            <span className="metric-icon">
              <Flame />
            </span>
          </div>
          <div className="metric-value">{stats.critical}</div>
          <div className="metric-note">最高优先级，建议优先处理</div>
        </div>

        <div className="metric metric-resolved">
          <div className="metric-label">
            已通关消灭
            <span className="metric-icon">
              <CircleCheck />
            </span>
          </div>
          <div className="metric-value">{stats.resolved}</div>
          <div className="metric-note">{local ? '已完成交付或标记解决的修复单' : 'Agent 修复并人工验收通过'}</div>
        </div>

        <div className="metric metric-agents">
          <div className="metric-label">
            在线作战 Agent
            <span className="metric-icon">
              <Bot />
            </span>
          </div>
          <div className="metric-value">{onlineCount}</div>
          <div className="metric-note">
            {attentionCount > 0
              ? `其中 ${attentionCount} 个会话等待授权或确认交付`
              : local
                ? '本机仓库当前分支实时会话'
                : '独立 Git Worktree 并发闯关中'}
          </div>
        </div>
      </div>

      <section className="dashboard-section-card" aria-label="活跃 Agent 工位实况">
        <div className="dashboard-section-header">
          <div className="dashboard-section-title">
            <h2>活跃 Agent 工位实况</h2>
            <span className="dashboard-section-count">{onlineCount}</span>
          </div>
          <Link to="/agents" className="dashboard-section-link">
            <span>查看全部工位</span>
            <ArrowRight size={13} aria-hidden="true" />
          </Link>
        </div>

        {local?.sessions ? (
          activeDesktopSessions.length > 0 ? (
            <div className="dashboard-session-grid">
              {activeDesktopSessions.slice(0, 6).map((session) => {
                const status = stationStatus(session);
                const tone = sessionVisualTone(session);
                const repoBase = session.repo.split(/[/\\]/).filter(Boolean).pop() || session.repo;
                const projName = session.project ? projectNames.get(session.project) : undefined;
                const displayTitle = session.bugTitle || session.title;
                const actionLabel = session.attention
                  ? attentionKinds[session.attention].action
                  : '进入对话';
                return (
                  <article
                    key={session.id}
                    className={`dashboard-session-card${session.attention ? ' is-attention' : ''}`}
                  >
                    <div className="dashboard-session-top">
                      <AgentBrand agent={session.agent} />
                      <span className={`station-status-pill is-${tone}`}>
                        <span className="station-status-dot" aria-hidden="true" />
                        <span>{status.label}</span>
                      </span>
                    </div>
                    <button
                      type="button"
                      className="dashboard-session-title"
                      title={displayTitle}
                      onClick={() => openSession?.(session.id)}
                    >
                      {displayTitle}
                    </button>
                    {session.attention && (
                      <p className="dashboard-session-note">
                        {attentionKinds[session.attention].description}
                      </p>
                    )}
                    <div className="dashboard-session-bottom">
                      <div className="dashboard-session-meta">
                        <span className="dashboard-meta-chip" title={session.repo}>
                          <FolderGit2 aria-hidden="true" />
                          <span>{projName && projName !== repoBase ? `${projName} · ${repoBase}` : repoBase}</span>
                        </span>
                        {session.branch && (
                          <span className="dashboard-meta-chip" title={session.branch}>
                            <GitBranch aria-hidden="true" />
                            <code className="dashboard-branch-code">{session.branch}</code>
                          </span>
                        )}
                      </div>
                      <Button
                        size="small"
                        type={session.attention ? 'primary' : 'default'}
                        onClick={() => openSession?.(session.id)}
                      >
                        <span>{actionLabel}</span>
                        <ArrowUpRight size={13} aria-hidden="true" />
                      </Button>
                    </div>
                  </article>
                );
              })}
            </div>
          ) : (
            <div className="dashboard-empty-state">
              <svg className="dashboard-empty-mascot" aria-hidden="true" viewBox="-35 -67 70 73">
                <AgentMascot look={dashboardMascot} arms="cup" />
              </svg>
              <div className="dashboard-empty-title">当前暂无运行中或待处理的会话</div>
              <div className="dashboard-empty-desc">
                可在下方悬赏情报点击「开始修复」直接唤起本机 Agent，或新建对话处理日常编码任务。
              </div>
              <div className="dashboard-empty-actions">
                {local.newSession && (
                  <Button size="small" icon={<MessageSquarePlus size={14} />} onClick={local.newSession}>
                    新建对话
                  </Button>
                )}
                <Link to="/bugs">
                  <Button size="small" type="primary" icon={<BugIcon size={14} />}>
                    浏览 Bug 悬赏榜
                  </Button>
                </Link>
              </div>
            </div>
          )
        ) : activeAgents.length > 0 ? (
          <div className="workstation-grid is-compact" style={{ padding: 18 }}>
            {activeAgents.map((agent) => (
              <AgentWorkstationCard
                key={agent.agent_id}
                agent={agent}
                compact
                onOpenBug={(bugId) => showBug(bugId)}
                onReview={(agentId) => (openSession ?? setReviewAgent)(agentId)}
              />
            ))}
          </div>
        ) : (
          <div className="dashboard-empty-state">
            <svg className="dashboard-empty-mascot" aria-hidden="true" viewBox="-35 -67 70 73">
              <AgentMascot look={dashboardMascot} arms="cup" />
            </svg>
            <div className="dashboard-empty-title">当前暂无运行中的 Agent</div>
            <div className="dashboard-empty-desc">
              前往 <Link to="/bugs">Bug 悬赏榜</Link> 点击「开始修复」发起任务。
            </div>
          </div>
        )}

        <Drawer
          title="Bug 详情"
          placement="right"
          width="min(960px, 100vw)"
          maskClosable
          styles={{ mask: { background: 'transparent' } }}
          rootClassName="bug-detail-drawer"
          open={detailBugId !== null}
          onClose={() => setDetailBugId(null)}
          destroyOnClose
        >
          {detailBugId && <BugDetail bugId={detailBugId} embedded onStarted={() => void loadData()} />}
        </Drawer>
        <RepairReview
          agentId={reviewAgent}
          onClose={() => setReviewAgent(null)}
          onConfirmed={() => void loadData()}
        />
      </section>

      <section className="dashboard-section-card" aria-label="最新悬赏情报">
        <div className="dashboard-section-header">
          <div className="dashboard-section-title">
            <h2>最新悬赏情报</h2>
            <span className="dashboard-section-count">{Math.min(bugs.length, 10)}</span>
          </div>
          <span className="dashboard-section-hint">最近 10 条未关闭记录</span>
        </div>
        <Table
          scroll={{ x: 640 }}
          size="middle"
          locale={{
            emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无待处理 Bug 记录" />,
          }}
          dataSource={bugs.slice(0, 10)}
          columns={recentBugsColumns}
          rowKey="bug_id"
          loading={!local && loading}
          pagination={false}
        />
      </section>
    </div>
  );
};

export default Dashboard;
