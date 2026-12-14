import type { Bug } from "../types";

export type Agent = "codex" | "antigravity" | "pi";

export type PushFailureRecord = {
  stage: "fetch" | "rebase" | "push";
  reason: "conflict" | "non_fast_forward" | "auth" | "network" | "hook_or_protected" | "other";
  summary: string;
  rawError: string;
  conflictFiles: string[];
  remoteCommits: string[];
  remoteRef: string;
  behindCount: number;
  commit: string;
  shortCommit: string;
  at: string;
};

export const attentionKinds = {
  approval: { label: "待授权", color: "warning", description: "Agent 正在等待你的权限决定", action: "查看请求" },
  question: { label: "待回答", color: "warning", description: "Agent 需要你补充信息才能继续", action: "回答问题" },
  push_failed: { label: "推送待处理", color: "warning", description: "拉取远端或推送时中断，可重试或交给 Agent 解决冲突并推送", action: "处理推送" },
  review: { label: "有改动待查看", color: "processing", description: "Agent 回合已结束，请查看回复、改动及运行效果", action: "查看改动" },
} as const;

export type StationSession = {
  id: string;
  agent: Agent;
  title: string;
  repo: string;
  branch: string;
  cwd?: string;
  workspaceMode?: 'worktree' | 'direct';
  base?: string;
  workspace?: { taskBranch?: string; head?: string; status?: string; committedChanges?: string; error?: string };
  status: string;
  project?: string | null;
  attention: keyof typeof attentionKinds | null;
  bugId: string | null;
  bugTitle: string | null;
  hasChanges?: boolean;
  hasSessionChanges?: boolean;
  deliveryReady?: boolean;
  deliveryBlockedReason?: string | null;
  commit?: string | null;
  pushed?: boolean;
  pushFailure?: PushFailureRecord | null;
  completedAt?: string;
};

export type SessionQuickTab = "all" | "attention" | "active" | "paused" | "done";

export type SessionVisualTone = "running" | "warning" | "review" | "paused" | "done" | "neutral";

export function isSessionDone(session: StationSession): boolean {
  return session.status === "已完成" || session.status === "已合并";
}

export function sessionQuickCategory(session: StationSession): Exclude<SessionQuickTab, "all"> {
  if (isSessionDone(session)) return "done";
  if (session.attention) return "attention";
  if (session.status === "已暂停") return "paused";
  return "active";
}

export function sessionVisualTone(session: StationSession): SessionVisualTone {
  if (isSessionDone(session)) return "done";
  if (session.attention === "review") return "review";
  if (session.attention) return "warning";
  if (session.status === "运行中") return "running";
  if (session.status === "已暂停") return "paused";
  return "neutral";
}

function sessionPriorityRank(session: StationSession): number {
  if (isSessionDone(session)) return 5;
  if (session.attention && session.attention !== "review") return 0;
  if (session.attention === "review") return 1;
  if (session.status === "运行中") return 2;
  if (session.status === "已暂停") return 4;
  return 3;
}

export function sortStationSessions<T extends StationSession>(sessions: T[]): T[] {
  return sessions
    .map((session, index) => ({ session, index, rank: sessionPriorityRank(session) }))
    .sort((a, b) => {
      if (a.rank !== b.rank) return a.rank - b.rank;
      if (a.rank === 5) {
        const aTime = a.session.completedAt ? Date.parse(a.session.completedAt) : 0;
        const bTime = b.session.completedAt ? Date.parse(b.session.completedAt) : 0;
        if (aTime !== bTime) return bTime - aTime;
      }
      return a.index - b.index;
    })
    .map((entry) => entry.session);
}

export function stationStatus(session: StationSession) {
  if (session.attention) return attentionKinds[session.attention];
  if (session.status === "已完成" || session.status === "已合并") {
    return { label: session.status, color: "success" as const };
  }
  return { label: session.status, color: session.status === "运行中" ? "processing" : "default" };
}

export function sessionBugStatus(session: StationSession): Bug["status"] {
  if (session.status === "已合并" || session.status === "已完成") return "resolved";
  const readyForReview = session.deliveryReady !== false && Boolean(session.hasChanges);
  if ((readyForReview || session.pushFailure || (session.commit && !session.pushed)) && session.status === "回合结束") {
    return "awaiting_confirmation";
  }
  if (session.status === "运行中" || (session.status === "回合结束" && session.hasChanges && session.deliveryReady === false)) {
    return "fixing";
  }
  if (session.status === "已暂停") return "failed";
  return "pending";
}
