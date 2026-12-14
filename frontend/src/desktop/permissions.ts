import type { Agent } from "./stationSession";

export function defaultPermission(agent: Agent) {
  return agent === "codex" || agent === "antigravity" ? "full-access" : "workspace-write";
}

export function permissionOptions(agent: Agent, current: string) {
  const richPermissions = agent === "codex" || agent === "antigravity";
  const options = richPermissions ? [
    { value: "ask", label: "请求审批" },
    { value: "auto-review", label: "自动审批" },
    { value: "full-access", label: "Full access" },
  ] : [{ value: "workspace-write", label: "工作树可写（可联网）" }];
  // Keep saved legacy modes selectable without changing existing permissions.
  if (current === "read-only") options.push({ value: current, label: "只读" });
  if (richPermissions && current === "workspace-write")
    options.push({ value: current, label: "工作树可写（可联网）" });
  return options;
}
