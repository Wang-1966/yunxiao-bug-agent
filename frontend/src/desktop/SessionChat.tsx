import { memo, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Button, Image, Input, Tag, Tooltip } from "antd";
import {
  ArrowDown, Check, CheckCheck, ChevronDown, ChevronRight, CircleCheck, CircleX, Copy,
  FileText, ListPlus, MessageCircle, Paperclip, Pencil, RotateCcw, ShieldQuestion, Terminal, Trash2, TriangleAlert,
} from "lucide-react";
import { GitIcon } from "../components/Shared/GitIcon";
import { Marked } from "marked";
import DOMPurify from "dompurify";
import { AgentBrand } from "./AgentBrand";
import { stationStatus, type Agent, type StationSession } from "./stationSession";
import { groupChatEntries, summarizeTools, toolResult, type ChatEntry } from "./toolActivity";
import "./session-chat.css";
import "./session-workspace.css";

export type { ChatEntry } from "./toolActivity";
export type ChatRequest = { id: string; kind: "approval" | "question"; title: string; options: string[] };

const TASK_INTRO = "请调查并修复以下云效 Bug。";

function escapeHtml(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function parseTaskBrief(body: string) {
  const prefix = `${TASK_INTRO}\n\n`;
  if (!body.startsWith(prefix)) return { intro: null, headline: null, description: body, note: null };
  const rest = body.slice(prefix.length);
  const noteMatch = rest.match(/\n\n补充说明：([\s\S]*)$/);
  const main = noteMatch && noteMatch.index !== undefined ? rest.slice(0, noteMatch.index) : rest;
  const note = noteMatch ? noteMatch[1].trim() : null;
  const splitAt = main.indexOf("\n\n");
  if (splitAt < 0) return { intro: TASK_INTRO, headline: main.trim(), description: "", note };
  return {
    intro: TASK_INTRO,
    headline: main.slice(0, splitAt).trim(),
    description: main.slice(splitAt + 2).trim(),
    note,
  };
}

// Keep destinations selectable without letting agent output navigate the renderer or fetch remote content.
const markdown = new Marked({ renderer: {
  html({ text }) { return escapeHtml(text); },
  image({ text }) { return escapeHtml(text); },
  link({ href, tokens, text }) {
    const label = this.parser.parseInline(tokens);
    return href === text ? label : `${label} (<code>${escapeHtml(href)}</code>)`;
  },
} });

const ReplyBody = memo(function ReplyBody({ text }: { text: string }) {
  const html = DOMPurify.sanitize(markdown.parse(text, { async: false }), {
    ALLOWED_TAGS: ["p", "br", "hr", "strong", "em", "del", "code", "pre", "blockquote", "ul", "ol", "li",
      "h1", "h2", "h3", "h4", "h5", "h6", "table", "thead", "tbody", "tr", "th", "td"],
    ALLOWED_ATTR: ["start"],
  });
  return <div className="session-markdown" dangerouslySetInnerHTML={{ __html: html }} />;
});

function ToolGroup({ entries, agent, inTurn }: { entries: ChatEntry[]; agent: Agent; inTurn?: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const { label, results } = summarizeTools(entries, agent);
  return <details className={`session-tool-group${inTurn ? " is-in-turn" : ""}`} onToggle={event => setExpanded(event.currentTarget.open)}>
    <summary>
      <ChevronRight className="session-chevron" aria-hidden="true" />
      <Terminal className="session-tool-icon" aria-hidden="true" />
      <span className="session-tool-summary-text">{label}</span>
      {results.map(result => <span key={result.label} className={`session-result-pill session-result-${result.tone}`}>{result.label}</span>)}
    </summary>
    {expanded && <ol aria-label="工具调用明细">
      {entries.map(entry => {
        const result = toolResult(entry);
        return <li key={entry.seq}>
          <div className="session-tool-card">
            {result && <span className={`session-tool-result session-result-${result.tone}`} title={result.description}>{result.label}</span>}
            <pre>{entry.body}</pre>
            {entry.tool?.output && <details className="session-tool-output">
              <summary><ChevronRight className="session-output-chevron" aria-hidden="true" /><span>查看输出</span></summary>
              <pre>{entry.tool.output}</pre>
            </details>}
          </div>
        </li>;
      })}
    </ol>}
  </details>;
}

const TaskBriefCard = memo(function TaskBriefCard({ body, taskMedia }: Pick<ChatEntry, "body" | "taskMedia">) {
  const brief = parseTaskBrief(body);
  const canCollapse = Boolean(brief.description && (brief.description.length > 360 || brief.description.split("\n").length > 8));
  const [collapsed, setCollapsed] = useState(false);

  return <article className="session-task" aria-label="任务资料">
    <div className="session-task-header">
      <div className="session-task-badge">
        <span className="session-task-icon" aria-hidden="true"><FileText size={13} /></span>
        <span className="session-task-label">任务资料</span>
      </div>
      {brief.intro && <span className="session-task-intro">{brief.intro}</span>}
      {canCollapse && (
        <button type="button" className="session-task-toggle" onClick={() => setCollapsed(value => !value)}>
          <span>{collapsed ? "展开详情" : "收起详情"}</span>
          <ChevronDown size={13} className={collapsed ? "is-collapsed" : ""} aria-hidden="true" />
        </button>
      )}
    </div>
    <div className="session-task-body">
      {brief.headline && <div className="session-task-headline">{brief.headline}</div>}
      {brief.description && !collapsed && <div className="session-task-description">{brief.description}</div>}
      {brief.note && (
        <div className="session-task-note">
          <span className="session-task-note-label">补充说明：</span>
          <span>{brief.note}</span>
        </div>
      )}
      {!!taskMedia?.length && <Image.PreviewGroup><div className="session-task-media">
        {taskMedia.map((file, index) => file.video
          ? <video key={index} className="session-task-video" src={file.video} controls preload="metadata" aria-label={file.name} title={file.name} />
          : file.src
          ? <Image key={index} src={file.src} width={148} height={100} alt={`问题截图 ${index + 1}`} />
          : <span className="session-task-file" key={index}><Paperclip size={12} aria-hidden="true" /><span>{file.name}{file.unavailable ? "（文件不可用）" : ""}</span></span>)}
      </div></Image.PreviewGroup>}
    </div>
  </article>;
});

function UserMediaGallery({ items, compact = false }: { items: NonNullable<ChatEntry["userMedia"]>; compact?: boolean }) {
  return (
    <Image.PreviewGroup>
      <div className={`session-user-media${compact ? " is-compact" : ""}`}>
        {items.map((file, index) =>
          file.src ? (
            <Image
              key={index}
              src={file.src}
              alt={file.name || `附图 ${index + 1}`}
            />
          ) : (
            <span className="session-task-file" key={index}>
              <Paperclip size={12} aria-hidden="true" />
              <span>{file.name}{file.unavailable ? "（图片不可用）" : ""}</span>
            </span>
          ),
        )}
      </div>
    </Image.PreviewGroup>
  );
}

function UserMessageBubble({
  body, userMedia, failedAfter, disabled, onEdit, onResend,
}: {
  body: string;
  userMedia?: ChatEntry["userMedia"];
  failedAfter?: boolean;
  disabled?: boolean;
  onEdit?: (payload: { body: string; userMedia?: ChatEntry["userMedia"] }) => void;
  onResend?: (payload: { body: string; userMedia?: ChatEntry["userMedia"] }) => void;
}) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);
  useEffect(() => () => {
    if (timerRef.current) window.clearTimeout(timerRef.current);
  }, []);
  const hasMedia = Boolean(userMedia?.length);
  const hasText = Boolean(body.trim());

  async function handleCopy() {
    if (!hasText) return;
    try {
      await navigator.clipboard.writeText(body);
      setCopied(true);
      if (timerRef.current) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => setCopied(false), 1600);
    } catch {
      /* ignore clipboard denial */
    }
  }

  return (
    <div className={`session-user-block${failedAfter ? " is-failed-turn" : ""}`}>
      <article aria-label="你的消息" className={`session-user${hasMedia ? " has-media" : ""}${hasMedia && !hasText ? " is-media-only" : ""}`}>
        {hasMedia && <UserMediaGallery items={userMedia!} />}
        {hasText && <div className="session-user-text">{body}</div>}
      </article>
      <div className="session-user-actions" role="toolbar" aria-label="消息操作">
        {hasText && (
          <Tooltip title={copied ? "已复制" : "复制消息"} placement="top">
            <button
              type="button"
              className={`session-user-action-btn${copied ? " is-copied" : ""}`}
              aria-label={copied ? "已复制" : "复制消息"}
              onClick={() => void handleCopy()}
            >
              {copied ? <Check size={13} /> : <Copy size={13} />}
            </button>
          </Tooltip>
        )}
        {onEdit && (
          <Tooltip title="编辑消息" placement="top">
            <button
              type="button"
              className="session-user-action-btn"
              aria-label="编辑消息"
              disabled={disabled}
              onClick={() => onEdit({ body, userMedia })}
            >
              <Pencil size={13} />
            </button>
          </Tooltip>
        )}
        {failedAfter && onResend && (
          <Tooltip title="直接重新发送" placement="top">
            <button
              type="button"
              className="session-user-action-btn is-resend"
              aria-label="重新发送"
              disabled={disabled}
              onClick={() => onResend({ body, userMedia })}
            >
              <RotateCcw size={12.5} />
              <span>重新发送</span>
            </button>
          </Tooltip>
        )}
      </div>
    </div>
  );
}

const Entry = memo(function Entry({
  role, body, taskMedia, userMedia, continuation, failedAfter, disabled, onEditMessage, onResendMessage,
}: Pick<ChatEntry, "role" | "body" | "taskMedia" | "userMedia"> & {
  continuation?: boolean;
  failedAfter?: boolean;
  disabled?: boolean;
  onEditMessage?: (payload: { body: string; userMedia?: ChatEntry["userMedia"] }) => void;
  onResendMessage?: (payload: { body: string; userMedia?: ChatEntry["userMedia"] }) => void;
}) {
  const agent = role.toLowerCase();
  if (taskMedia || role === "工作台 · 任务交付") {
    return <TaskBriefCard body={body} taskMedia={taskMedia} />;
  }
  if (agent === "codex" || agent === "pi" || agent === "antigravity") {
    return <article className={`session-reply${continuation ? " is-continuation" : ""}`}>
      {!continuation && <div className="session-reply-header"><AgentBrand agent={agent} /></div>}
      <ReplyBody text={body} />
    </article>;
  }
  if (role === "用户") {
    return (
      <UserMessageBubble
        body={body}
        userMedia={userMedia}
        failedAfter={failedAfter}
        disabled={disabled}
        onEdit={onEditMessage}
        onResend={onResendMessage}
      />
    );
  }
  if (role === "验证" || role === "验证失败") {
    const passed = role === "验证";
    return <details className={`session-tool${passed ? " is-passed" : " is-failed"}`}>
      <summary>
        {passed ? <CircleCheck className="session-success" /> : <CircleX className="session-failure" />}
        <span>{passed ? "验证通过" : "验证失败"}</span>
        <code>{body.trim().split("\n", 1)[0]}</code><ChevronRight className="session-chevron" />
      </summary>
      <pre>{body}</pre>
    </details>;
  }
  const Icon = role === "排队" ? ListPlus : role === "决定" ? CheckCheck : TriangleAlert;
  const tone = role === "排队" ? "queued" : role === "决定" ? "decision" : "system";
  return <article className={`session-event is-${tone}`}>
    <Icon aria-hidden="true" />
    <div className="session-event-body">
      <div className="session-event-content"><strong>{role}</strong>{body && <p>{body}</p>}</div>
      {!!userMedia?.length && <UserMediaGallery items={userMedia} compact />}
    </div>
  </article>;
});

function RequestPanel({ card, busy, respond }: { card: ChatRequest; busy: boolean; respond: (choice: string) => void }) {
  const [answer, setAnswer] = useState("");
  const approval = card.kind === "approval";
  return <section className={`session-request${approval ? " is-approval" : " is-question"}`} aria-label={approval ? "权限请求" : "智能体提问"}>
    <div className="session-request-header">
      <span className="session-request-icon" aria-hidden="true">
        {approval ? <ShieldQuestion size={15} /> : <MessageCircle size={15} />}
      </span>
      <strong>{approval ? "需要你的授权" : "需要你补充信息"}</strong>
    </div>
    <p className="session-request-body">{card.title}</p>
    {card.options.length > 0 ? <div className="session-options">{card.options.map((choice, index) =>
      <Button key={choice} type={index === 0 ? "primary" : "default"} aria-label={choice} size="small"
        disabled={busy} onClick={() => respond(choice)}>{choice}</Button>
    )}</div> : <form onSubmit={event => {
      event.preventDefault();
      if (answer.trim()) respond(answer.trim());
    }}>
      <Input aria-label="回答" autoComplete="off" size="small" value={answer} disabled={busy}
        onChange={event => setAnswer(event.target.value)} placeholder="输入你的回答…" />
      <Button type="primary" size="small" htmlType="submit" aria-label="回答" disabled={busy || !answer.trim()}>回答</Button>
    </form>}
  </section>;
}

type Props = {
  session: StationSession;
  projectName?: string;
  entries: ChatEntry[];
  live: string;
  card: ChatRequest | null;
  busy: boolean;
  historyButton: ReactNode;
  banner?: ReactNode;
  actions: ReactNode;
  composer: ReactNode;
  respond: (choice: string) => void;
  onDelete: () => void;
  onEditMessage?: (payload: { body: string; userMedia?: ChatEntry["userMedia"] }) => void;
  onResendMessage?: (payload: { body: string; userMedia?: ChatEntry["userMedia"] }) => void;
};

export function SessionChat({ session, projectName, entries, live, card, busy, historyButton, banner, actions, composer, respond, onDelete, onEditMessage, onResendMessage }: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const [showJump, setShowJump] = useState(false);
  const status = stationStatus(session);
  const working = session.status === "运行中" && !card;
  const repoName = session.repo.split(/[/\\]/).filter(Boolean).pop();
  const statusTone = session.status === "运行中" && !session.attention ? "running"
    : session.attention === "approval" || session.attention === "question" || session.attention === "push_failed" ? "warning"
    : session.attention === "review" ? "info"
    : session.status === "已合并" || session.status === "已完成" ? "success"
    : session.status === "已暂停" ? "paused"
    : "neutral";

  useLayoutEffect(() => {
    if (pinned.current && scroller.current) scroller.current.scrollTop = scroller.current.scrollHeight;
  }, [entries.length, live, card?.id, working]);

  function jump() {
    if (scroller.current) scroller.current.scrollTop = scroller.current.scrollHeight;
    pinned.current = true;
    setShowJump(false);
  }

  const grouped = groupChatEntries(entries);
  let lastAgent: string | null = null;
  const actionsDisabled = busy || session.status === "已合并";
  const renderedEntries = grouped.map((row, index) => {
    if (Array.isArray(row)) {
      return <ToolGroup key={row[0].seq} entries={row} agent={session.agent} inTurn={lastAgent !== null} />;
    }
    const lower = row.role.toLowerCase();
    const isAgent = lower === "codex" || lower === "pi" || lower === "antigravity";
    const continuation = isAgent && lastAgent === lower;
    lastAgent = isAgent ? lower : null;
    const nextRow = grouped[index + 1];
    const failedAfter = row.role === "用户" && !Array.isArray(nextRow) && nextRow?.role === "系统";
    return (
      <Entry
        key={row.seq}
        role={row.role}
        body={row.displayBody ?? row.body}
        taskMedia={row.taskMedia}
        userMedia={row.userMedia}
        continuation={continuation}
        failedAfter={failedAfter}
        disabled={actionsDisabled}
        onEditMessage={onEditMessage}
        onResendMessage={onResendMessage}
      />
    );
  });
  const liveContinuation = Boolean(live) && lastAgent === session.agent;

  return <section className="session-chat">
    <header className="session-header">
      <div className="session-header-inner">
        <div className="session-heading">
          <h2 title={session.title}>{session.title}</h2>
          <div className="session-meta">
            <Tag className={`session-status-badge is-${statusTone}`} bordered={false}>
              <span className="session-status-dot" aria-hidden="true" />
              <span>{status.label}</span>
            </Tag>
            <span className="session-meta-item" title={session.repo}>
              <GitIcon />
              <span>{projectName && repoName && projectName !== repoName ? `${projectName} · ${repoName}` : projectName || repoName}</span>
            </span>
            {session.branch && (
              <span className="session-meta-item" title={session.branch}>
                <GitIcon />
                <span className="session-meta-prefix">{session.workspaceMode === "direct" ? "直接修改：" : "合并目标："}</span>
                <code className="session-branch-pill">{session.branch}</code>
              </span>
            )}
            {session.commit && (
              <span className="session-meta-item" title={session.commit}>
                <code className="session-branch-pill">{session.commit.slice(0, 7)}</code>
                {session.workspaceMode === "direct" && (
                  <span className={`session-push-state${session.pushed ? " is-pushed" : ""}`}>
                    {session.pushed ? "已推送" : "未推送"}
                  </span>
                )}
              </span>
            )}
          </div>
        </div>
        <div className="session-header-actions">
          {historyButton}
          <span className="session-header-divider" aria-hidden="true" />
          <Button type="text" className="session-delete-btn" icon={<Trash2 size={15} />} aria-label="删除对话"
            title={session.status === "运行中" ? "任务结束或停止后可以删除" : "删除对话"}
            disabled={busy || session.status === "运行中"} onClick={onDelete} />
        </div>
      </div>
    </header>
    <div className="session-body">
      <div className="session-scroll" aria-label="对话记录" role="region" tabIndex={0} ref={scroller}
        onScroll={event => {
          const el = event.currentTarget;
          pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 44;
          setShowJump(!pinned.current);
        }}>
        <div className="session-messages">
          {renderedEntries}
          {live && <article className={`session-reply${liveContinuation ? " is-continuation" : ""}`}>
            {!liveContinuation && <div className="session-reply-header"><AgentBrand agent={session.agent} /></div>}
            <ReplyBody text={live} />
          </article>}
          {working && (
            <div className="session-working" role="status">
              <span className="session-working-dots" aria-hidden="true"><span /><span /><span /></span>
              <span>{live ? "正在回复…" : "正在处理…"}</span>
            </div>
          )}
        </div>
      </div>
      {showJump && <Button className="session-jump" size="small" icon={<ArrowDown size={14} />} onClick={jump}>回到最新消息</Button>}
    </div>
    <div className="session-footer">
      {card ? <RequestPanel key={card.id} card={card} busy={busy} respond={respond} /> : banner}
      <div className="session-actions">{actions}</div>
      {composer}
    </div>
  </section>;
}
