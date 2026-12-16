import React, { useEffect, useMemo, useState } from 'react';
import axios from 'axios';
import { Link } from 'react-router-dom';
import {
  Table,
  Button,
  Input,
  Select,
  Modal,
  Form,
  message,
  Drawer,
} from 'antd';
import {
  Plus,
  RefreshCw,
  Play,
  CircleCheck,
  Flame,
  Zap,
  Minus,
  FolderGit2,
  GitBranch,
  Search,
  RotateCcw,
  ArrowUpRight,
  Settings2,
  SearchX,
  Inbox,
  LoaderCircle,
  ChevronDown,
} from 'lucide-react';
import { bugService } from '../../services/bugService';
import BugLink from './BugLink';
import BugDetail from './BugDetail';
import RepairReview from '../Agents/RepairReview';
import type { Bug } from '../../types';
import { getStatusLabel, isTerminalSourceStatus, repairStatusLabels, sourceStatusClass } from '../../utils/statusLabels';
import './bug-list.css';

const { Option } = Select;

type QuickTab = 'all' | 'pending' | 'active' | 'attention' | 'resolved' | 'failed';

const ACTIVE_STATUSES = new Set<Bug['status']>(['analyzing', 'fixing', 'testing']);
const ATTENTION_STATUSES = new Set<Bug['status']>(['awaiting_confirmation', 'awaiting_plan_confirmation']);

function errorDetail(error: unknown, fallback: string) {
  if (axios.isAxiosError(error)) {
    const detail = error.response?.data?.detail;
    if (typeof detail === 'string') return detail;
  }
  if (error instanceof Error && error.message) {
    return error.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
  }
  return fallback;
}

function repairStatusTone(status: Bug['status']): string {
  if (ACTIVE_STATUSES.has(status)) return 'is-running';
  if (ATTENTION_STATUSES.has(status)) return 'is-warning';
  if (status === 'failed') return 'is-error';
  return 'is-neutral';
}

type StatusOption = { value: string; label: string; statusId?: string };

type LocalBugs = {
  bugs: Bug[];
  renderDetail: (id: string, onDirtyChange: (dirty: boolean) => void) => React.ReactNode;
  start: (id: string) => Promise<void>;
  sync: () => Promise<{ total: number; created: number }>;
  configure: () => void;
  configured: boolean | undefined;
  progress: string;
  loadBugStatuses?: (bugId: string) => Promise<{ currentId: string; currentName: string; statuses: Array<{ id: string; name: string }> }>;
  updateBugStatus?: (bugId: string, statusId: string, statusName: string) => Promise<{ source_status: string }>;
};

function YunxiaoStatusCell({ bug, local, onChanged }: { bug: Bug; local?: LocalBugs; onChanged?: (status: string) => void }) {
  const current = bug.source_status || '';
  const [options, setOptions] = useState<StatusOption[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const displayOptions = useMemo(
    () => options.filter((item) => item.value !== current),
    [current, options],
  );

  if (bug.source !== 'yunxiao') return <span className="bug-muted-dash">—</span>;

  const canEdit = !local || Boolean(local.loadBugStatuses && local.updateBugStatus);
  if (!canEdit) {
    return current ? <span className={`${sourceStatusClass(current)} yunxiao-status-btn`}>{current}</span> : <span className="bug-muted-dash">—</span>;
  }

  return (
    <span className={`${sourceStatusClass(current || '其他')} yunxiao-status-btn${open ? ' is-open' : ''}`}>
      <Select
        className="yunxiao-status-select"
        popupClassName="yunxiao-status-dropdown"
        variant="borderless"
        size="small"
        aria-label={`修改云效状态：${bug.title}`}
        value={current || undefined}
        placeholder="选择状态"
        popupMatchSelectWidth={false}
        suffixIcon={<ChevronDown size={13} className="yunxiao-status-chevron" aria-hidden="true" />}
        optionRender={(option) => (
          <span className={`${sourceStatusClass(option.value as string)} yunxiao-status-option`}>
            {option.label}
          </span>
        )}
        loading={busy}
        open={open}
        options={displayOptions}
        notFoundContent={busy ? '加载中...' : '暂无可切换状态'}
        onDropdownVisibleChange={async (visible) => {
          if (!visible) {
            setOpen(false);
            return;
          }
          if (loaded) {
            setOpen(true);
            return;
          }
          if (busy) return;
          setBusy(true);
          try {
            if (local?.loadBugStatuses) {
              const workflow = await local.loadBugStatuses(bug.bug_id);
              const mapped: StatusOption[] = workflow.statuses.map((item) => ({
                value: item.name,
                label: item.name,
                statusId: item.id,
              }));
              if (current && !mapped.some((item) => item.value === current)) {
                mapped.unshift({ value: current, label: current, statusId: workflow.currentId || undefined });
              }
              setOptions(mapped);
              setLoaded(true);
              setOpen(true);
            } else {
              const names = await bugService.yunxiaoStatuses(bug.bug_id);
              const merged = current && !names.includes(current) ? [current, ...names] : names;
              setOptions(merged.map((status) => ({ value: status, label: status })));
              setLoaded(true);
              setOpen(true);
            }
          } catch (error) {
            message.error(errorDetail(error, '读取云效状态失败'));
            setOpen(false);
          } finally {
            setBusy(false);
          }
        }}
        onChange={async (status) => {
          if (status === current) return;
          setBusy(true);
          try {
            if (local?.updateBugStatus) {
              const chosen = options.find((item) => item.value === status);
              if (!chosen?.statusId) throw Error('未找到目标云效状态 ID，请重试');
              const result = await local.updateBugStatus(bug.bug_id, chosen.statusId, chosen.label);
              onChanged?.(result.source_status);
              message.success(`云效状态已改为「${result.source_status}」`);
            } else {
              const result = await bugService.updateYunxiaoStatus(bug.bug_id, status);
              onChanged?.(result.source_status);
              message.success(`云效状态已改为「${result.source_status}」`);
            }
          } catch (error) {
            message.error(errorDetail(error, '修改云效状态失败'));
          } finally {
            setBusy(false);
          }
        }}
      />
    </span>
  );
}

// 本地已修复但云效状态仍未进入终态的 Bug，在快捷标签中归入「待处理」，直到云效状态同步。
function tabStatusOf(b: Bug): Bug['status'] {
  return b.status === 'resolved' && b.source_status && !isTerminalSourceStatus(b.source_status) ? 'pending' : b.status;
}

const BugList: React.FC<{ local?: LocalBugs }> = ({ local }) => {
  const [bugs, setBugs] = useState<Bug[]>([]);
  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [submitting, setSubmitting] = useState<string[]>([]);
  const [total, setTotal] = useState(0);
  const [sourceStatuses, setSourceStatuses] = useState<string[]>([]);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [quickTab, setQuickTab] = useState<QuickTab>('all');
  const [searchInput, setSearchInput] = useState('');
  const [filters, setFilters] = useState({
    status: undefined as string | undefined,
    source_status: undefined as string | undefined,
    priority: undefined as string | undefined,
    search: '',
  });
  const [createModalVisible, setCreateModalVisible] = useState(false);
  const [reviewAgent, setReviewAgent] = useState<string | null>(null);
  const [detailBugId, setDetailBugId] = useState<string | null>(null);
  const [detailDirty, setDetailDirty] = useState(false);
  const [form] = Form.useForm();
  const hasActiveTasks = bugs.some((bug) => ACTIVE_STATUSES.has(bug.status));

  const loadSourceStatuses = async (silent = false) => {
    try {
      setSourceStatuses(await bugService.sourceStatuses());
    } catch (error) {
      if (!silent) message.error('加载云效状态筛选项失败');
      console.error(error);
    }
  };

  useEffect(() => {
    if (!local) loadSourceStatuses();
  }, []);

  useEffect(() => {
    if (!local) loadBugs();
  }, [page, pageSize, filters]);

  useEffect(() => {
    if (local || !hasActiveTasks) return;
    const interval = setInterval(loadBugs, 3000);
    return () => clearInterval(interval);
  }, [hasActiveTasks, page, pageSize, filters]);

  useEffect(() => {
    if (local) return;
    const interval = setInterval(() => {
      void loadBugs(true);
      void loadSourceStatuses(true);
    }, 30000);
    return () => clearInterval(interval);
  }, [page, pageSize, filters]);

  const loadBugs = async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const response = await bugService.list({
        page,
        page_size: pageSize,
        exclude_closed_yunxiao: true,
        ...filters,
      });
      setBugs(response.items || []);
      setTotal(response.total || 0);
    } catch (error) {
      if (!silent) message.error('加载 Bug 列表失败');
      console.error(error);
    } finally {
      if (!silent) setLoading(false);
    }
  };

  const handleSync = async () => {
    if (local && !local.configured) {
      local.configure();
      message.info('请先填写组织、项目和 Access Token，再同步 Bug');
      return;
    }
    setSyncing(true);
    try {
      if (local) {
        const { total: syncedTotal, created } = await local.sync();
        message.success(`同步完成，已核对 ${syncedTotal} 条 Bug，${created ? `新增 ${created} 条` : '没有新增'}`);
        return;
      }
      const result = await bugService.sync();
      message.success(
        `同步 ${result.total} 条：新增 ${result.created}，更新 ${result.updated}，无变化 ${result.unchanged}`,
      );
      await loadBugs();
      await loadSourceStatuses();
    } catch (error) {
      if (local) {
        const detail = errorDetail(error, '');
        message.error(detail ? `同步失败：${detail}` : '同步失败，请重试');
      } else {
        message.error(
          axios.isAxiosError(error)
            ? error.response?.data?.detail || '同步失败，请检查网络或后端服务'
            : error instanceof Error ? `同步失败：${error.message}` : '同步失败',
        );
      }
      console.error(error);
    } finally {
      setSyncing(false);
    }
  };

  const changeDetails = (bugId: string | null) => {
    const change = () => {
      setDetailBugId(bugId);
      setDetailDirty(false);
    };
    if (bugId === detailBugId) return;
    if (detailDirty) {
      Modal.confirm({
        title: '补充信息尚未保存',
        content: '离开当前 Bug 将丢弃修改。',
        okText: '丢弃并离开',
        cancelText: '继续编辑',
        onOk: change,
      });
    } else {
      change();
    }
  };

  const handleSubmitTask = async (bugId: string) => {
    setSubmitting((ids) => [...ids, bugId]);
    try {
      if (local) {
        await local.start(bugId);
        return;
      }
      await bugService.submitTask({ bug_id: bugId, priority: 5 });
      message.success('任务已加入修复队列，可在 Agent 状态中查看进度');
      await loadBugs();
    } catch (error) {
      message.error(errorDetail(error, '提交任务失败'));
      console.error(error);
    } finally {
      setSubmitting((ids) => ids.filter((id) => id !== bugId));
    }
  };

  const handleCreateBug = async (values: any) => {
    try {
      await bugService.create({
        bug_id: values.bug_id,
        title: values.title,
        description: values.description,
        priority: values.priority,
        source: 'manual',
        repo_path: values.repo_path,
        branch: values.branch || 'main',
        test_command: values.test_command,
      });
      message.success('Bug 创建成功');
      setCreateModalVisible(false);
      form.resetFields();
      loadBugs();
    } catch (error) {
      message.error('创建 Bug 失败');
      console.error(error);
    }
  };

  const handleQuickTabChange = (tab: QuickTab) => {
    setPage(1);
    if (local) {
      setQuickTab(tab);
      setFilters((prev) => ({ ...prev, status: undefined }));
      return;
    }
    const statusMap: Record<QuickTab, string | undefined> = {
      all: undefined,
      pending: 'pending',
      active: 'fixing',
      attention: 'awaiting_confirmation',
      resolved: 'resolved',
      failed: 'failed',
    };
    setQuickTab(tab);
    setFilters((prev) => ({ ...prev, status: statusMap[tab] }));
  };

  const handleResetFilters = () => {
    setPage(1);
    setQuickTab('all');
    setSearchInput('');
    setFilters({
      status: undefined,
      source_status: undefined,
      priority: undefined,
      search: '',
    });
  };

  const activeQuickTab: QuickTab = useMemo(() => {
    if (local) return filters.status ? 'all' : quickTab;
    if (!filters.status) return 'all';
    if (filters.status === 'pending') return 'pending';
    if (filters.status === 'fixing') return 'active';
    if (filters.status === 'awaiting_confirmation') return 'attention';
    if (filters.status === 'resolved') return 'resolved';
    if (filters.status === 'failed') return 'failed';
    return 'all';
  }, [local, filters.status, quickTab]);

  const baseLocalRows = useMemo(
    () => local?.bugs.filter((b) =>
      Boolean(b.workbench_resolved) || (b.assigned !== false && !isTerminalSourceStatus(b.source_status)),
    ),
    [local?.bugs],
  );

  const localCounts = useMemo(() => {
    if (!baseLocalRows) return null;
    let pending = 0;
    let active = 0;
    let attention = 0;
    let resolved = 0;
    let failed = 0;
    for (const b of baseLocalRows) {
      const tabStatus = tabStatusOf(b);
      if (tabStatus === 'pending') pending += 1;
      else if (ACTIVE_STATUSES.has(tabStatus)) active += 1;
      else if (ATTENTION_STATUSES.has(tabStatus)) attention += 1;
      else if (tabStatus === 'resolved') resolved += 1;
      else if (tabStatus === 'failed') failed += 1;
    }
    return {
      all: baseLocalRows.length,
      pending,
      active,
      attention,
      resolved,
      failed,
    };
  }, [baseLocalRows]);

  const localRows = useMemo(() => {
    if (!baseLocalRows) return undefined;
    const keyword = filters.search.trim().toLowerCase();
    const filtered = baseLocalRows.filter((b) => {
      if (filters.status && filters.status !== b.status) return false;
      if (!filters.status && quickTab !== 'all') {
        const tabStatus = tabStatusOf(b);
        if (quickTab === 'pending' && tabStatus !== 'pending') return false;
        if (quickTab === 'active' && !ACTIVE_STATUSES.has(tabStatus)) return false;
        if (quickTab === 'attention' && !ATTENTION_STATUSES.has(tabStatus)) return false;
        if (quickTab === 'resolved' && tabStatus !== 'resolved') return false;
        if (quickTab === 'failed' && tabStatus !== 'failed') return false;
      }
      if (filters.priority && filters.priority !== b.priority) return false;
      if (filters.source_status && filters.source_status !== b.source_status) return false;
      if (keyword && !`${b.title} ${b.bug_id} ${b.source_project || ''}`.toLowerCase().includes(keyword)) return false;
      return true;
    });

    const showingOnlyResolved = quickTab === 'resolved' || filters.status === 'resolved';
    const showingAllMixed = quickTab === 'all' && !filters.status;
    if (!showingOnlyResolved && !showingAllMixed) return filtered;

    return [...filtered].sort((a, b) => {
      if (showingAllMixed) {
        const aDone = a.status === 'resolved' ? 1 : 0;
        const bDone = b.status === 'resolved' ? 1 : 0;
        if (aDone !== bDone) return aDone - bDone;
        if (aDone === 0) return 0;
      }
      const aTime = a.resolved_at ? Date.parse(a.resolved_at) : 0;
      const bTime = b.resolved_at ? Date.parse(b.resolved_at) : 0;
      if (aTime !== bTime) return bTime - aTime;
      return 0;
    });
  }, [baseLocalRows, filters, quickTab]);

  const hasActiveFilters = Boolean(
    filters.search || filters.status || filters.source_status || filters.priority || activeQuickTab !== 'all',
  );

  const sourceStatusOptions = useMemo(() => {
    const list = local
      ? [...new Set((baseLocalRows ?? []).map((b) => b.source_status).filter((v): v is string => !!v))]
      : sourceStatuses;
    return list.map((status) => ({ value: status, label: status }));
  }, [local, baseLocalRows, sourceStatuses]);

  const quickTabs = useMemo(() => {
    const items: Array<{ key: QuickTab; label: string; dotClass?: string; count?: number; attention?: boolean }> = [
      { key: 'all', label: '全部', count: localCounts?.all },
      { key: 'pending', label: '待处理', count: localCounts?.pending },
      { key: 'active', label: '处理中', dotClass: 'is-running', count: localCounts?.active },
      {
        key: 'attention',
        label: '待确认',
        dotClass: 'is-warning',
        count: localCounts?.attention,
        attention: Boolean(localCounts && localCounts.attention > 0),
      },
      { key: 'resolved', label: '已解决', dotClass: 'is-success', count: localCounts?.resolved },
    ];
    if (!local || (localCounts && localCounts.failed > 0) || quickTab === 'failed') {
      items.push({ key: 'failed', label: '失败', dotClass: 'is-error', count: localCounts?.failed });
    }
    return items;
  }, [local, localCounts, quickTab]);

  const priorityRender = (priority: string) => {
    if (priority === 'critical') {
      return (
        <span className="bug-priority-pill is-critical">
          <Flame aria-hidden="true" />
          S级 · 关键
        </span>
      );
    }
    if (priority === 'important') {
      return (
        <span className="bug-priority-pill is-important">
          <Zap aria-hidden="true" />
          A级 · 重要
        </span>
      );
    }
    return (
      <span className="bug-priority-pill is-normal">
        <Minus aria-hidden="true" />
        B级 · 普通
      </span>
    );
  };

  const columns = [
    {
      title: '悬赏标题',
      dataIndex: 'title',
      key: 'title',
      ellipsis: true,
      render: (_: string, bug: Bug) => (
        <div className="bug-title-cell">
          <BugLink
            bug={bug}
            onClick={(event) => {
              if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
              event.preventDefault();
              changeDetails(bug.bug_id);
            }}
          />
          <div className="bug-title-meta">
            <span className="bug-id-chip" title={bug.bug_id}>#{bug.bug_id}</span>
            {bug.branch && (
              <>
                <span className="bug-meta-sep" aria-hidden="true">·</span>
                <span className="bug-branch-chip" title={`目标分支：${bug.branch}`}>
                  <GitBranch aria-hidden="true" />
                  <span>{bug.branch}</span>
                </span>
              </>
            )}
          </div>
        </div>
      ),
    },
    {
      title: '悬赏等级',
      dataIndex: 'priority',
      key: 'priority',
      width: 118,
      render: (priority: string) => priorityRender(priority),
    },
    {
      title: '云效项目',
      dataIndex: 'source_project',
      key: 'source_project',
      width: 158,
      ellipsis: true,
      render: (project?: string) => (
        project ? (
          <Link to="/projects" className="bug-project-link" title={project}>
            <FolderGit2 aria-hidden="true" />
            <span>{project}</span>
          </Link>
        ) : (
          <span className="bug-muted-dash">—</span>
        )
      ),
    },
    {
      title: '云效状态',
      dataIndex: 'source_status',
      key: 'source_status',
      width: 128,
      render: (_: string | undefined, bug: Bug) => (
        <YunxiaoStatusCell
          bug={bug}
          local={local}
          onChanged={local ? undefined : (status) => {
            if (isTerminalSourceStatus(status)) {
              void loadBugs();
            } else {
              setBugs((items) => items.map((item) => (item.bug_id === bug.bug_id ? { ...item, source_status: status } : item)));
            }
            void loadSourceStatuses();
          }}
        />
      ),
    },
    {
      title: '修复状态',
      dataIndex: 'status',
      key: 'status',
      width: 126,
      render: (status: Bug['status'], record: Bug) => status === 'resolved'
        ? (
          <span className="repair-status-resolved">
            <CircleCheck aria-hidden="true" />
            {getStatusLabel(status)}
          </span>
        ) : (
          <span className={`bug-repair-pill ${repairStatusTone(status)}`} title={record.repair_status_reason}>
            <span className="bug-repair-dot" aria-hidden="true" />
            {record.repair_status_label || getStatusLabel(status)}
          </span>
        ),
    },
    {
      title: '操作',
      key: 'action',
      width: 164,
      align: 'right' as const,
      render: (_: unknown, record: Bug) => {
        const hasTask = Boolean(record.assigned_agent_id);
        const canStart = !(local && hasTask)
          && ['pending', 'failed'].includes(record.status)
          && !isTerminalSourceStatus(record.source_status);
        const isAttention = ATTENTION_STATUSES.has(record.status);
        const taskLabel = record.status === 'awaiting_plan_confirmation'
          ? '审查方案'
          : record.status === 'awaiting_confirmation'
            ? '确认结果'
            : local
              ? '查看对话'
              : '查看任务';

        if (!hasTask && !canStart) {
          return <span className="bug-muted-dash">—</span>;
        }

        return (
          <div className="bug-row-actions">
            {hasTask && (
              <Button
                size="small"
                className={`bug-action-btn ${isAttention ? 'is-attention' : 'is-subtle'}`}
                onClick={() => (local ? local.start(record.bug_id) : setReviewAgent(record.assigned_agent_id!))}
              >
                {taskLabel}
                <ArrowUpRight size={13} aria-hidden="true" />
              </Button>
            )}
            {canStart && (
              <Button
                size="small"
                className="bug-action-btn is-start"
                icon={<Play size={12} aria-hidden="true" />}
                onClick={() => handleSubmitTask(record.bug_id)}
                loading={submitting.includes(record.bug_id)}
              >
                {record.status === 'failed' ? '重试修复' : '开始修复'}
              </Button>
            )}
          </div>
        );
      },
    },
  ];



  const emptyNode = (
    <div className="bug-empty-state">
      <div className="bug-empty-icon" aria-hidden="true">
        {hasActiveFilters ? <SearchX /> : <Inbox />}
      </div>
      <div className="bug-empty-title">
        {hasActiveFilters ? '没有匹配的 Bug' : '暂无待处理 Bug'}
      </div>
      <div className="bug-empty-desc">
        {hasActiveFilters
          ? '试试调整状态标签、筛选项，或清空搜索关键词后重新查看。'
          : '点击右上角“从云效同步”拉取最新待修复问题，或调整项目配置。'}
      </div>
      <div className="bug-empty-action">
        {hasActiveFilters ? (
          <Button size="small" icon={<RotateCcw size={13} />} onClick={handleResetFilters}>
            清空筛选
          </Button>
        ) : (
          <Button
            size="small"
            icon={<RefreshCw size={13} />}
            onClick={handleSync}
            disabled={!!local && local.configured === undefined}
            loading={syncing}
          >
            立即从云效同步
          </Button>
        )}
      </div>
    </div>
  );

  return (
    <div className="bug-list-page">
      <div className="filter-toolbar">
        <div className="bug-toolbar-top">
          <div className="bug-quick-tabs" role="tablist" aria-label="按修复状态快速筛选">
            {quickTabs.map((tab) => {
              const active = activeQuickTab === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  className={`bug-quick-tab${active ? ' is-active' : ''}${tab.attention ? ' has-attention' : ''}`}
                  onClick={() => handleQuickTabChange(tab.key)}
                >
                  {tab.dotClass && <span className={`bug-quick-tab-dot ${tab.dotClass}`} aria-hidden="true" />}
                  <span>{tab.label}</span>
                  {typeof tab.count === 'number' && (
                    <span className="bug-quick-tab-count">{tab.count}</span>
                  )}
                </button>
              );
            })}
          </div>

          <div className="filter-toolbar-actions">
            <Button
              icon={<RefreshCw size={14} className={`bug-sync-icon${syncing ? ' is-spinning' : ''}`} aria-hidden="true" />}
              onClick={handleSync}
              disabled={!!local && local.configured === undefined}
              loading={syncing}
              title="后台会定时自动同步，点此立即同步"
            >
              {syncing ? '正在同步…' : '从云效同步'}
            </Button>
            {local ? (
              <Button type="primary" icon={<Settings2 size={14} aria-hidden="true" />} onClick={local.configure}>
                项目设置
              </Button>
            ) : (
              <Button type="primary" icon={<Plus size={14} aria-hidden="true" />} onClick={() => setCreateModalVisible(true)}>
                创建 Bug
              </Button>
            )}
          </div>
        </div>

        <div className="bug-toolbar-filters">
          <Input
            className="bug-search-input"
            placeholder="搜索标题、Bug ID 或项目…"
            aria-label="搜索 Bug"
            prefix={<Search className="bug-search-prefix" aria-hidden="true" />}
            value={searchInput}
            allowClear
            onChange={(event) => {
              const val = event.target.value;
              setSearchInput(val);
              if (local || !val) {
                setPage(1);
                setFilters((prev) => ({ ...prev, search: val }));
              }
            }}
            onPressEnter={() => {
              setPage(1);
              setFilters((prev) => ({ ...prev, search: searchInput.trim() }));
            }}
          />
          <Select
            placeholder="修复状态"
            aria-label="筛选修复状态"
            value={filters.status}
            allowClear
            onChange={(value) => {
              setPage(1);
              if (value) setQuickTab('all');
              setFilters((prev) => ({ ...prev, status: value }));
            }}
          >
            {Object.entries(repairStatusLabels).map(([value, label]) => (
              <Option key={value} value={value}>
                {label}
              </Option>
            ))}
          </Select>
          <Select
            placeholder="云效状态"
            aria-label="筛选云效状态"
            value={filters.source_status}
            allowClear
            options={sourceStatusOptions}
            onChange={(value) => {
              setPage(1);
              setFilters((prev) => ({ ...prev, source_status: value }));
            }}
          />
          <Select
            placeholder="优先级"
            aria-label="筛选 Bug 优先级"
            value={filters.priority}
            allowClear
            onChange={(value) => {
              setPage(1);
              setFilters((prev) => ({ ...prev, priority: value }));
            }}
          >
            <Option value="critical">关键</Option>
            <Option value="important">重要</Option>
            <Option value="normal">普通</Option>
          </Select>

          {(hasActiveFilters || localCounts) && (
            <div className="bug-filter-meta">
              {localCounts && localRows && (
                <span>
                  {hasActiveFilters
                    ? `筛选出 ${localRows.length} / ${localCounts.all} 条`
                    : `共 ${localCounts.all} 条`}
                </span>
              )}
              {hasActiveFilters && (
                <Button
                  type="text"
                  size="small"
                  className="bug-filter-reset"
                  icon={<RotateCcw size={12} aria-hidden="true" />}
                  onClick={handleResetFilters}
                >
                  清空筛选
                </Button>
              )}
            </div>
          )}
        </div>

        {local && local.progress && (
          <div className="bug-sync-result" role="status">
            <LoaderCircle className="lucide-loader-circle" aria-hidden="true" />
            <span>{local.progress}</span>
          </div>
        )}
      </div>

      <section className="data-section">
        <Table
          scroll={{ x: 920, y: '100%' }}
          columns={columns}
          dataSource={localRows ?? bugs}
          rowKey="bug_id"
          rowClassName={(record) => (ATTENTION_STATUSES.has(record.status) ? 'bug-row-attention' : '')}
          loading={loading}
          locale={{ emptyText: emptyNode }}
          pagination={{
            current: page,
            pageSize: pageSize,
            total: localRows?.length ?? total,
            onChange: (p, ps) => {
              setPage(p);
              setPageSize(ps || 20);
            },
            showSizeChanger: true,
            showTotal: (t) => `共 ${t} 条`,
          }}
        />
        <Drawer
          title="Bug 详情"
          placement="right"
          width="min(960px, 100vw)"
          maskClosable
          styles={{ mask: { background: 'transparent' } }}
          getContainer={() => document.getElementById('main-content')!}
          rootStyle={{ position: 'absolute' }}
          rootClassName="bug-detail-drawer"
          open={detailBugId !== null}
          onClose={() => changeDetails(null)}
          destroyOnClose
        >
          {detailBugId && (local ? local.renderDetail(detailBugId, setDetailDirty) : (
            <BugDetail
              bugId={detailBugId}
              embedded
              onDirtyChange={setDetailDirty}
              onStarted={() => void loadBugs()}
            />
          ))}
        </Drawer>
      </section>

      <RepairReview
        agentId={reviewAgent}
        onClose={() => setReviewAgent(null)}
        onConfirmed={() => void loadBugs()}
      />

      <Modal
        title="创建 Bug"
        open={createModalVisible}
        onCancel={() => {
          setCreateModalVisible(false);
          form.resetFields();
        }}
        onOk={() => form.submit()}
      >
        <Form form={form} layout="vertical" onFinish={handleCreateBug}>
          <Form.Item
            name="bug_id"
            label="Bug ID"
            rules={[{ required: true, message: '请输入 Bug ID' }]}
          >
            <Input placeholder="BUG-001" />
          </Form.Item>
          <Form.Item
            name="title"
            label="标题"
            rules={[{ required: true, message: '请输入标题' }]}
          >
            <Input placeholder="Bug 标题" />
          </Form.Item>
          <Form.Item name="description" label="描述">
            <Input.TextArea rows={4} placeholder="Bug 详细描述" />
          </Form.Item>
          <Form.Item
            name="priority"
            label="优先级"
            rules={[{ required: true, message: '请选择优先级' }]}
          >
            <Select>
              <Option value="critical">关键</Option>
              <Option value="important">重要</Option>
              <Option value="normal">普通</Option>
            </Select>
          </Form.Item>
          <Form.Item
            name="repo_path"
            label="仓库路径"
            rules={[{ required: true, message: '请输入仓库路径' }]}
          >
            <Input placeholder="/path/to/repo" />
          </Form.Item>
          <Form.Item name="branch" label="分支">
            <Input placeholder="main" />
          </Form.Item>
          <Form.Item
            name="test_command"
            label="验证命令"
            rules={[{ required: true, message: '请输入本地验证命令' }]}
          >
            <Input placeholder="pnpm install --frozen-lockfile && pnpm run build" />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
};

export default BugList;
