import { useRef, useState, type RefObject } from "react";
import { Button, Input, Modal, Pagination, type InputRef } from "antd";
import { ArrowUpRight, Check, ChevronRight, Flag, FolderClosed, Link2, Search, SearchX, UserRound, X } from "lucide-react";
import { getSourcePriority, getSourcePriorityLabel, isTerminalSourceStatus } from "../utils/statusLabels";
import type { BugRow } from "./BugWorkspace";
import "./conversation-bug-picker.css";

type Props = {
  bugs: BugRow[];
  value: string;
  projectName?: string;
  disabled: boolean;
  onChange: (id: string) => void;
};

const pageSize = 20;

function BugOption({ bug, selected, disabled, onSelect }: {
  bug: BugRow; selected: boolean; disabled: boolean; onSelect: () => void;
}) {
  const parts = /^【([^】]+)】\s*(\S[\s\S]*)$/u.exec(bug.title.trim());
  const shortId = /^[\da-f-]{18,}$/i.test(bug.id) ? `…${bug.id.slice(-8)}` : bug.id;
  const priority = getSourcePriorityLabel(bug.priority);
  const description = [bug.title, bug.id, bug.status || "状态未知", "优先级" + priority, bug.assignee,
    bug.sessionId && "打开原对话"].filter(Boolean).join("，");
  return <button type="button" className="bug-picker-option" disabled={disabled} aria-current={selected || undefined}
    aria-label={description} onClick={onSelect}>
    <span className="bug-picker-title">{parts?.[2] || bug.title}</span>
    <span className="bug-picker-meta">
      {parts && <span className="bug-picker-module">{parts[1]}</span>}
      <span>{bug.status || "状态未知"}</span>
      <span className={`bug-picker-priority ${getSourcePriority(bug.priority)}`}><Flag />{priority}</span>
      {bug.assignee && <span><UserRound />{bug.assignee}</span>}
      <code title={bug.id}>{shortId}</code>
    </span>
    <span className="bug-picker-action" aria-hidden="true">{bug.sessionId
      ? <>打开原对话 <ArrowUpRight /></> : selected ? <Check /> : <ChevronRight />}</span>
  </button>;
}

export function ConversationBugPicker({ bugs, value, projectName, disabled, onChange }: Props) {
  const [open, setOpen] = useState(false);
  const search = useRef<InputRef>(null);
  const selected = bugs.find(row => row.id === value);

  return <>
    <Button className="bug-picker-trigger" icon={<Link2 />} disabled={disabled}
      aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>{value ? "更换 Bug" : "关联云效 Bug"}</Button>
    {value && <div className="bug-picker-linked">
      <Link2 aria-hidden="true" /><span>{selected?.title || "原 Bug 已不可用"}</span>
      <Button type="text" size="small" disabled={disabled} aria-label="解除关联" title="解除关联"
        icon={<X />} onClick={() => onChange("")} />
    </div>}
    <Modal className="bug-picker-modal" open={open} centered width={660} footer={null} destroyOnHidden
      title={<div className="bug-picker-heading">关联云效 Bug
        {projectName && <span><FolderClosed />{projectName}</span>}
      </div>} onCancel={() => setOpen(false)}
      afterOpenChange={visible => { if (visible) search.current?.focus(); }}>
      <BugSearchResults bugs={bugs} value={value} disabled={disabled} search={search}
        initialScope={isTerminalSourceStatus(selected?.status) ? "all" : "pending"}
        onChange={id => { setOpen(false); onChange(id); }} />
    </Modal>
  </>;
}

function BugSearchResults({ bugs, value, disabled, onChange, initialScope, search }: Omit<Props, "projectName"> & {
  initialScope: "pending" | "all"; search: RefObject<InputRef>;
}) {
  const [scope, setScope] = useState(initialScope);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const results = useRef<HTMLDivElement>(null);
  const pending = bugs.filter(row => !isTerminalSourceStatus(row.status));
  const rows = scope === "all" ? bugs : pending;
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = !terms.length ? rows : rows.filter(row => {
    const haystack = [row.title, row.id, row.assignee].join(" ").toLowerCase();
    return terms.every(term => haystack.includes(term));
  });
  const current = Math.min(page, Math.max(1, Math.ceil(matches.length / pageSize)));
  return <>
    <Input ref={search} aria-label="搜索 Bug" className="bug-picker-search" size="large" allowClear
      prefix={<Search />} placeholder="搜索标题、Bug ID 或负责人" value={query}
      onChange={event => { setQuery(event.target.value); setPage(1); }}
      onKeyDown={event => {
        if (event.key === "ArrowDown" && !event.nativeEvent.isComposing) {
          event.preventDefault();
          results.current?.querySelector("button")?.focus();
        }
      }} />
    <div className="bug-picker-filters" role="group" aria-label="Bug 范围">
      {(["pending", "all"] as const).map(item => <button key={item} type="button"
        aria-pressed={scope === item} onClick={() => { setScope(item); setPage(1); }}>
        {item === "pending" ? "待处理" : "全部"} <span>{item === "pending" ? pending.length : bugs.length}</span>
      </button>)}
    </div>
    <div className="bug-picker-results" key={`${scope}:${query}:${current}`} ref={results}
      role="group" aria-label="Bug 搜索结果" onKeyDown={event => {
        const row = event.target;
        if (!(row instanceof HTMLButtonElement) || row.parentElement !== event.currentTarget) return;
        if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
        event.preventDefault();
        const next = event.key === "ArrowDown" ? row.nextElementSibling : row.previousElementSibling;
        if (next instanceof HTMLButtonElement) next.focus();
        else if (event.key === "ArrowUp") search.current?.focus();
      }}>
      {matches.slice((current - 1) * pageSize, current * pageSize).map(bug =>
        <BugOption key={bug.id} bug={bug} selected={bug.id === value} disabled={disabled}
          onSelect={() => onChange(bug.id)} />)}
      {!matches.length && <div className="bug-picker-empty" role="status"><SearchX />
        <strong>{!bugs.length ? "当前项目暂无已同步的 Bug" : terms.length ? "没有匹配的 Bug" : "当前项目没有待处理的 Bug"}</strong>
        {bugs.length > 0 && (scope === "pending" && bugs.length > pending.length
          ? <Button type="link" size="small" onClick={() => { setScope("all"); setPage(1); }}>在全部 Bug 中查看</Button>
          : terms.length > 0 && <Button type="link" size="small" onClick={() => { setQuery(""); search.current?.focus(); }}>清除搜索</Button>)}
      </div>}
    </div>
    {matches.length > pageSize && <div className="bug-picker-pages">
      <span>共 {matches.length} 条</span>
      <Pagination size="small" current={current} pageSize={pageSize} total={matches.length}
        showSizeChanger={false} showLessItems onChange={setPage} />
    </div>}
  </>;
}
