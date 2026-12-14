import type { Bug } from '../types';

export const repairStatusLabels: Record<Bug['status'], string> = {
  pending: '待处理',
  analyzing: '分析中',
  fixing: '修复中',
  testing: '测试中',
  awaiting_plan_confirmation: '待确认方案',
  awaiting_confirmation: '待你确认',
  resolved: '已解决',
  failed: '失败',
};

const statusLabels: Record<string, string> = {
  ...repairStatusLabels,
  idle: '空闲',
  busy: '执行中',
  paused: '已暂停',
  waiting_for_reply: '等待回复',
  error: repairStatusLabels.failed,
  queued: '排队中',
  proposing: '方案生成中',
  verifying: repairStatusLabels.testing,
  completed: repairStatusLabels.resolved,
  rejected: '未修复',
  cancelled: '已停止',
};

export function getStatusLabel(status?: string): string {
  if (!status) return '-';
  return Object.hasOwn(statusLabels, status) ? statusLabels[status] : '未知状态';
}

const sourceStatusTones: Record<string, string> = {
  待确认: 'todo',
  再次打开: 'todo',
  处理中: 'doing',
  暂不修复: 'hold',
  下个版本迭代: 'hold',
  已修复: 'done',
  已关闭: 'closed',
};

export function sourceStatusClass(status: string): string {
  return `yunxiao-status yunxiao-status-${sourceStatusTones[status] || 'other'}`;
}

const terminalSourceStatuses = new Set(['已修复', '已关闭', '暂不修复']);

export function isTerminalSourceStatus(status?: string | null): boolean {
  return terminalSourceStatuses.has(status ?? '');
}

const criticalSourcePriorities = new Set(['critical', 'urgent', 'p0', 'p1', '紧急', '致命', '严重', '最高']);
const importantSourcePriorities = new Set(['important', '高', '重要', 'p2', 'high', 'major']);

export function getSourcePriority(priority?: string | null): Bug['priority'] {
  const value = priority?.toLowerCase().split('-').pop() || '';
  if (criticalSourcePriorities.has(value)) return 'critical';
  if (importantSourcePriorities.has(value)) return 'important';
  return 'normal';
}

const sourcePriorityLabels: Record<string, string> = {
  critical: '关键', important: '重要', normal: '普通', urgent: '紧急',
  high: '高', major: '重要', medium: '中', low: '低',
};

export function getSourcePriorityLabel(priority?: string | null): string {
  const value = priority?.trim();
  if (!value) return '未设置';
  const key = value.toLowerCase();
  return Object.hasOwn(sourcePriorityLabels, key) ? sourcePriorityLabels[key] : value;
}
