export type AgentDefaults = { model: string; effort: string };
export type CodexDefaults = AgentDefaults;
export type ModelCatalog = { models: { id: string; name: string }[]; levels: string[] };

export function modelLabel(id: string, name = id) {
  return id.startsWith("gpt-") ? id.replace(/^gpt-/, "GPT-") : name;
}

export const effortNames: Record<string, string> = {
  off: "关闭", none: "关闭", minimal: "最低", low: "低", medium: "中", high: "高", xhigh: "极高",
  max: "最高", ultra: "超高",
};
