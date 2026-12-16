import type { Agent } from "./stationSession";

type FileAction = "add" | "update" | "delete";
type ToolKind = "command" | "read" | "search" | "list" | "edit" | "write" | "tool" | "files";
export type ChatEntry = {
  seq: number;
  role: string;
  body: string;
  displayBody?: string;
  taskMedia?: { name: string; src?: string; video?: string; unavailable?: boolean }[];
  userMedia?: { name: string; src?: string; video?: string; unavailable?: boolean }[];
  tool?: { kind: ToolKind; files?: { path: string; kind: FileAction }[]; failed?: boolean; output?: string;
    exitCode?: number; status?: string };
};

type ResultCategory = "exit" | "declined" | "call" | "incomplete";
type ResultTone = "neutral" | "warning" | "error";
type ToolResult = { category: ResultCategory; tone: ResultTone; label: string; description: string };

export function toolResult(entry: ChatEntry): ToolResult | undefined {
  const tool = entry.tool;
  if (!tool) return;
  if (tool.status === "declined") return {
    category: "declined", tone: "warning", label: "未获授权",
    description: "这次操作未获授权，尚未完成。",
  };
  if (Number.isInteger(tool.exitCode) && tool.exitCode !== 0) return {
    category: "exit", tone: "neutral", label: `命令已结束 · 退出码 ${tool.exitCode}`,
    description: "非零退出是这次命令的结果，不代表工具故障或整个任务失败。具体原因请查看输出。",
  };
  if (!tool.failed && tool.status !== "failed") return;
  if (tool.kind === "tool") return {
    category: "call", tone: "error", label: "工具调用未成功",
    description: "这次工具调用返回错误。具体原因请查看输出。",
  };
  return {
    category: "incomplete", tone: "neutral",
    label: ["files", "edit", "write"].includes(tool.kind) ? "文件变更未完成" : "操作返回未成功结果",
    description: "记录未提供具体退出状态，不能据此判断是否为权限或工具故障。请查看输出。",
  };
}

export function groupChatEntries(entries: ChatEntry[]) {
  const rows: (ChatEntry | ChatEntry[])[] = [];
  for (const entry of entries) {
    const previous = rows.at(-1);
    if (entry.role !== "工具") rows.push(entry);
    else if (Array.isArray(previous)) previous.push(entry);
    else rows.push([entry]);
  }
  return rows;
}

const piTools: Record<string, ToolKind> = {
  bash: "command", read: "read", grep: "search", find: "search", ls: "list", edit: "edit", write: "write",
};

function shellActivity(line: string): ToolKind {
  const command = line.replace(/^(?:\S*\/)?(?:ba|z|da)?sh\s+-[a-z]*c\s+['"]?/, "");
  // Compound shell calls have one recorded result and can contain several different operations.
  if (/[;&|<>]/.test(command)) return "command";
  if (/^(?:rg|grep|find|fd)\s/.test(command)) return "search";
  if (/^(?:cat|head|tail|less)\s|^sed\s+-n\s/.test(command)) return "read";
  if (/^(?:ls|tree)(?:\s|['"]?$)/.test(command)) return "list";
  return "command";
}

function toolKind(entry: ChatEntry, agent: Agent): ToolKind {
  const line = entry.body.split("\n", 1)[0].trim();
  if (entry.tool) return entry.tool.kind === "command" ? shellActivity(line) : entry.tool.kind;
  if (agent === "pi") return Object.hasOwn(piTools, line) ? piTools[line] : "tool";
  // Older Codex records contain either a shell invocation or newline-separated changed paths.
  if (!/\s-[a-zA-Z]/.test(line) && /^(?:\/|\.\.?\/|[\w.-]+\/|\.[\w-]+$|[\w.-]+\.\w+$)/.test(line)) return "files";
  return shellActivity(line);
}

const summaryText = {
  command: (n: number) => `运行了 ${n} 条命令`,
  read: (n: number) => `读取了 ${n} 次`,
  search: (n: number) => `搜索了 ${n} 次`,
  list: (n: number) => `列出了 ${n} 次目录`,
  edit: (n: number) => `编辑了 ${n} 次`,
  write: (n: number) => `写入了 ${n} 次`,
  tool: (n: number) => `调用了 ${n} 次工具`,
  files: (n: number) => `变更了 ${n} 个文件`,
  add: (n: number) => `新增了 ${n} 个文件`,
  update: (n: number) => `编辑了 ${n} 个文件`,
  delete: (n: number) => `删除了 ${n} 个文件`,
  attempted: (n: number) => `尝试了 ${n} 次文件变更`,
};

export function summarizeTools(entries: ChatEntry[], agent: Agent) {
  const counts = new Map<keyof typeof summaryText, number>();
  const seenPaths = new Map<FileAction | "files", Set<string>>();
  function count(kind: keyof typeof summaryText) {
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
  }
  function countFile(kind: FileAction | "files", path: string) {
    const paths = seenPaths.get(kind) ?? new Set<string>();
    if (!path || paths.has(path)) return;
    paths.add(path);
    seenPaths.set(kind, paths);
    count(kind);
  }
  const results = new Map<ResultCategory, number>();
  for (const entry of entries) {
    const kind = toolKind(entry, agent);
    const result = toolResult(entry);
    if (result) results.set(result.category, (results.get(result.category) ?? 0) + 1);
    if (kind !== "files") count(kind);
    else if (entry.tool?.failed) count("attempted");
    else if (entry.tool?.files?.length) {
      for (const file of entry.tool.files) countFile(file.kind, file.path);
    } else {
      for (const path of entry.body.split("\n")) countFile("files", path.trim());
    }
  }
  return {
    label: Array.from(counts, ([kind, n]) => summaryText[kind](n)).join(" · ") || summaryText.tool(entries.length),
    results: Array.from(results, ([category, n]): { tone: ResultTone; label: string } => {
      switch (category) {
        case "exit": return { tone: "neutral", label: `${n} 条命令非零退出` };
        case "declined": return { tone: "warning", label: `${n} 项未获授权` };
        case "call": return { tone: "error", label: `${n} 次工具调用未成功` };
        case "incomplete": return { tone: "neutral", label: `${n} 项操作未完成` };
      }
    }),
  };
}
