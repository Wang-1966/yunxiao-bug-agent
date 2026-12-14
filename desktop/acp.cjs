const path = require("node:path");

const ACP_AGENTS = {
  antigravity: {
    binaries: ["agy", "antigravity"],
    displayName: "Antigravity",
  },
};

function isAcpAgent(agent) {
  return Object.hasOwn(ACP_AGENTS, agent);
}

function acpSpawnArgs(agent, { permission = "full-access", readOnly = false } = {}) {
  if (!isAcpAgent(agent)) throw Error("未知 ACP Agent: " + agent);
  const args = ["acp"];
  if (readOnly) {
    args.push("--sandbox");
  } else if (permission === "full-access") {
    args.push("--dangerously-skip-permissions");
  } else if (permission === "ask" || permission === "auto-review" || permission === "workspace-write") {
    args.push("--sandbox");
  }
  return args;
}

async function initializeAcp(cli) {
  const res = await cli.request("initialize", {
    protocolVersion: 1,
    clientCapabilities: {},
    clientInfo: { name: "yunxiao_desktop", version: "0.1.0" },
  });
  const agentCaps = res?.agentCapabilities || {};
  const sessionCaps = agentCaps.sessionCapabilities || agentCaps.session_capabilities || {};
  const promptCaps = agentCaps.promptCapabilities || {};
  const agyMeta = agentCaps._meta?.antigravity || {};
  return {
    canResume: Boolean(sessionCaps.resume),
    canLoad: Boolean(agentCaps.loadSession || agentCaps.load_session || sessionCaps.load),
    supportsImage: promptCaps.image !== false,
    supportsSystemPromptAppend: Boolean(agyMeta.systemPrompt?.append),
    autoReview: Boolean(agyMeta.autoReview),
  };
}

function flattenConfigSelectOptions(options) {
  if (!Array.isArray(options)) return [];
  const flat = [];
  for (const item of options) {
    if (!item || typeof item !== "object") continue;
    if (Array.isArray(item.options)) {
      for (const sub of item.options) {
        if (sub && typeof sub.value === "string") {
          flat.push({ value: sub.value, name: sub.name || sub.label || sub.value });
        }
      }
    } else if (typeof item.value === "string") {
      flat.push({ value: item.value, name: item.name || item.label || item.value });
    }
  }
  return flat;
}

function isEffortOption(opt) {
  if (!opt || typeof opt !== "object") return false;
  const category = String(opt.category || "").toLowerCase();
  const id = String(opt.id || "").toLowerCase();
  return (
    category === "thought_level" ||
    category === "thinking_level" ||
    category === "reasoning_effort" ||
    /(?:thought|thinking|effort|reasoning)/.test(id)
  );
}

function isModelOption(opt) {
  if (!opt || typeof opt !== "object") return false;
  const category = String(opt.category || "").toLowerCase();
  const id = String(opt.id || "").toLowerCase();
  return category === "model" || id === "model";
}

function extractAcpCatalogState(state) {
  const models = [];
  const seenModels = new Set();
  let currentModel = "";

  const availableModels = state?.models?.availableModels;
  if (typeof state?.models?.currentModelId === "string") {
    currentModel = state.models.currentModelId;
  }
  if (Array.isArray(availableModels)) {
    for (const m of availableModels) {
      const id = String(m?.modelId || m?.id || "").trim();
      if (!id || seenModels.has(id)) continue;
      seenModels.add(id);
      models.push({ id, name: String(m?.name || m?.displayName || id).trim() || id });
    }
  }

  const configOptions = Array.isArray(state?.configOptions) ? state.configOptions : [];
  const modelOpt = configOptions.find(isModelOption);
  if (modelOpt) {
    if (!currentModel && typeof modelOpt.currentValue === "string") {
      currentModel = modelOpt.currentValue;
    }
    for (const opt of flattenConfigSelectOptions(modelOpt.options)) {
      if (!opt.value || seenModels.has(opt.value)) continue;
      seenModels.add(opt.value);
      models.push({ id: opt.value, name: opt.name || opt.value });
    }
  }

  const effortOpt = configOptions.find(isEffortOption);
  const levels = effortOpt
    ? flattenConfigSelectOptions(effortOpt.options).map((o) => o.value).filter(Boolean)
    : [];
  const currentEffort = typeof effortOpt?.currentValue === "string" ? effortOpt.currentValue : "";

  const availableModes = Array.isArray(state?.modes?.availableModes)
    ? state.modes.availableModes.map((m) => String(m?.id || "")).filter(Boolean)
    : [];
  const currentMode = typeof state?.modes?.currentModeId === "string" ? state.modes.currentModeId : "";

  return {
    models,
    levels,
    currentModel,
    currentEffort,
    modelConfigId: modelOpt?.id || null,
    effortConfigId: effortOpt?.id || null,
    availableModes,
    currentMode,
  };
}

function mergeAcpSessionState(target, patch) {
  if (!patch || typeof patch !== "object") return target;
  if (patch.models) target.models = patch.models;
  if (patch.modes) target.modes = patch.modes;
  if (Array.isArray(patch.configOptions)) target.configOptions = patch.configOptions;
  return target;
}

async function setAcpModel(cli, sessionId, state, targetModel) {
  if (!targetModel) return;
  const parsed = extractAcpCatalogState(state);
  if (parsed.currentModel === targetModel) return;
  try {
    const res = await cli.request("session/set_model", { sessionId, modelId: targetModel });
    mergeAcpSessionState(state, res);
    return;
  } catch (err) {
    if (parsed.modelConfigId) {
      const res = await cli.request("session/set_config_option", {
        sessionId,
        configId: parsed.modelConfigId,
        value: targetModel,
      });
      mergeAcpSessionState(state, res);
      return;
    }
    throw err;
  }
}

async function setAcpEffort(cli, sessionId, state, targetEffort) {
  if (!targetEffort) return;
  const parsed = extractAcpCatalogState(state);
  if (!parsed.effortConfigId) return;
  if (parsed.levels.length && !parsed.levels.includes(targetEffort)) return;
  if (parsed.currentEffort === targetEffort) return;
  const res = await cli.request("session/set_config_option", {
    sessionId,
    configId: parsed.effortConfigId,
    value: targetEffort,
  });
  mergeAcpSessionState(state, res);
}

function desiredAcpMode(permission, availableModes) {
  const has = (id) => !availableModes.length || availableModes.includes(id);
  if (permission === "read-only") {
    return has("plan") ? "plan" : null;
  }
  if (permission === "auto-review") {
    if (has("auto")) return "auto";
    if (has("accept-edits")) return "accept-edits";
    return null;
  }
  if (permission === "ask") {
    return has("default") ? "default" : null;
  }
  if (permission === "workspace-write") {
    if (has("accept-edits")) return "accept-edits";
    if (has("auto")) return "auto";
    return null;
  }
  return null;
}

async function setAcpPermissionMode(cli, sessionId, state, permission) {
  const parsed = extractAcpCatalogState(state);
  const modeId = desiredAcpMode(permission, parsed.availableModes);
  if (!modeId || parsed.currentMode === modeId) return;
  try {
    const res = await cli.request("session/set_mode", { sessionId, modeId });
    mergeAcpSessionState(state, res);
  } catch {
    /* Non-fatal if the ACP agent handles permission mode solely via CLI flags */
  }
}

async function probeAcpCatalog(connectFn, agent, cwd, model) {
  const liveState = {};
  const cli = connectFn(
    agent,
    cwd,
    null,
    (msg) => {
      if (msg?.method === "session/update") {
        const u = msg.params?.update;
        if (u?.sessionUpdate === "config_option_update" && Array.isArray(u.configOptions)) {
          liveState.configOptions = u.configOptions;
        }
      }
    },
    () => {},
    { permission: "read-only", readOnly: true },
  );
  try {
    await initializeAcp(cli);
    const created = await cli.request("session/new", { cwd, mcpServers: [] });
    mergeAcpSessionState(liveState, created);
    const sessionId = created?.sessionId;
    if (sessionId && model) {
      const initial = extractAcpCatalogState(liveState);
      if (initial.models.some((m) => m.id === model)) {
        await setAcpModel(cli, sessionId, liveState, model).catch(() => {});
      }
    }
    const finalState = extractAcpCatalogState(liveState);
    return {
      models: finalState.models,
      levels: finalState.levels,
      defaultModel: finalState.currentModel || finalState.models[0]?.id || "",
      defaultEffort: finalState.currentEffort || "",
    };
  } finally {
    cli.close();
  }
}

async function openAcpSession(cli, caps, { cwd, sessionId, instructions, model, effort, permission }, stateSink = {}) {
  const meta = instructions && caps.supportsSystemPromptAppend
    ? { _meta: { antigravity: { systemPrompt: { append: instructions } } } }
    : {};

  let activeId = sessionId || null;
  let opened = null;

  if (activeId) {
    if (caps.canResume) {
      opened = await cli.request("session/resume", {
        sessionId: activeId,
        cwd,
        mcpServers: [],
        ...meta,
      });
    } else if (caps.canLoad) {
      stateSink.suppressReplay = true;
      try {
        opened = await cli.request("session/load", {
          sessionId: activeId,
          cwd,
          mcpServers: [],
          ...meta,
        });
      } finally {
        stateSink.suppressReplay = false;
      }
    } else {
      throw Error("当前 ACP Agent 不支持恢复已有会话");
    }
    if (opened?.sessionId && opened.sessionId !== activeId) {
      throw Error("ACP 会话编号不一致");
    }
  } else {
    opened = await cli.request("session/new", {
      cwd,
      mcpServers: [],
      ...meta,
    });
    activeId = opened?.sessionId;
    if (!activeId) throw Error("ACP Agent 未返回有效的 sessionId");
  }

  mergeAcpSessionState(stateSink, opened);
  await setAcpPermissionMode(cli, activeId, stateSink, permission);
  if (model) await setAcpModel(cli, activeId, stateSink, model);
  if (effort) await setAcpEffort(cli, activeId, stateSink, effort);

  return {
    sessionId: activeId,
    prependInstructions: Boolean(instructions && !caps.supportsSystemPromptAppend && !sessionId),
  };
}

function extractAcpFiles(update) {
  const files = [];
  const seen = new Set();
  const blocks = Array.isArray(update?.content) ? update.content : [];
  for (const block of blocks) {
    if (block?.type === "diff" && typeof block.path === "string" && block.path.trim()) {
      const p = block.path.trim();
      if (seen.has(p)) continue;
      seen.add(p);
      let action = "update";
      if (update.kind === "delete") action = "delete";
      else if ((block.oldText === null || block.oldText === undefined) && typeof block.newText === "string") {
        action = "add";
      }
      files.push({ path: p, kind: action });
    }
  }
  if (!files.length && ["edit", "delete", "move"].includes(update?.kind)) {
    const locs = Array.isArray(update?.locations) ? update.locations : [];
    for (const loc of locs) {
      const p = typeof loc?.path === "string" ? loc.path.trim() : "";
      if (!p || seen.has(p)) continue;
      seen.add(p);
      files.push({ path: p, kind: update.kind === "delete" ? "delete" : "update" });
    }
    const rawPath = update?.rawInput?.path || update?.rawInput?.Path || update?.rawInput?.file_path;
    if (!files.length && typeof rawPath === "string" && rawPath.trim()) {
      files.push({ path: rawPath.trim(), kind: update.kind === "delete" ? "delete" : "update" });
    }
  }
  return files;
}

function extractAcpCommandText(update) {
  const raw = update?.rawInput;
  if (raw && typeof raw === "object") {
    for (const key of ["command", "CommandLine", "cmd", "script"]) {
      if (typeof raw[key] === "string" && raw[key].trim()) return raw[key].trim();
    }
  }
  if (typeof update?.title === "string" && update.title.trim()) return update.title.trim();
  return "";
}

function extractAcpToolOutput(update, boundedToolOutput) {
  const parts = [];
  const blocks = Array.isArray(update?.content) ? update.content : [];
  for (const block of blocks) {
    if (block?.type === "content" && block.content?.type === "text" && typeof block.content.text === "string") {
      parts.push(block.content.text);
    } else if (block?.type === "text" && typeof block.text === "string") {
      parts.push(block.text);
    }
  }
  const out = update?.rawOutput;
  if (typeof out === "string" && out.trim()) {
    parts.push(out);
  } else if (out && typeof out === "object") {
    for (const key of ["output", "stdout", "stderr", "error", "message"]) {
      if (typeof out[key] === "string" && out[key].trim()) parts.push(out[key]);
    }
  }
  const combined = [...new Set(parts.map((s) => s.trimEnd()).filter(Boolean))].join("\n");
  return combined ? boundedToolOutput(combined) : "";
}

function extractAcpExitCode(update) {
  const out = update?.rawOutput;
  if (out && typeof out === "object") {
    for (const key of ["exitCode", "exit_code", "code"]) {
      if (Number.isInteger(out[key])) return out[key];
    }
  }
  if (Number.isInteger(update?._meta?.exitCode)) return update._meta.exitCode;
  return undefined;
}

function mapAcpToolPresentation(prev, update, boundedToolOutput) {
  const merged = {
    kind: update.kind || prev?.acpKind || "other",
    title: update.title || prev?.title || "",
    status: update.status || prev?.status || "in_progress",
    rawInput: update.rawInput ?? prev?.rawInput,
    rawOutput: update.rawOutput ?? prev?.rawOutput,
    locations: update.locations || prev?.locations || [],
    content: update.content || prev?.content || [],
    _meta: { ...(prev?._meta || {}), ...(update._meta || {}) },
  };
  if (merged.kind === "think") return null;

  const files = extractAcpFiles(merged);
  let toolKind = "tool";
  let body = merged.title;

  if (files.length || ["edit", "delete", "move"].includes(merged.kind)) {
    toolKind = "files";
    body = files.length ? files.map((f) => f.path).join("\n") : (merged.title || "修改文件");
  } else if (merged.kind === "execute") {
    toolKind = "command";
    body = extractAcpCommandText(merged) || "command";
  } else if (merged.kind === "read") {
    toolKind = "read";
    const loc = merged.locations[0]?.path || merged.rawInput?.path || merged.rawInput?.Path || "";
    body = merged.title || (loc ? `read ${loc}` : "read");
  } else if (merged.kind === "search" || merged.kind === "fetch") {
    toolKind = "search";
    const q = merged.rawInput?.query || merged.rawInput?.pattern || merged.locations[0]?.path || "";
    body = merged.title || (q ? `search ${q}` : "search");
  } else {
    toolKind = "tool";
    body = merged.title || "tool";
  }

  const tool = { kind: toolKind };
  if (files.length) tool.files = files;
  if (typeof merged.status === "string") tool.status = merged.status;
  const exitCode = extractAcpExitCode(merged);
  if (Number.isInteger(exitCode)) tool.exitCode = exitCode;
  if (
    merged.status === "failed" ||
    merged.status === "declined" ||
    (typeof exitCode === "number" && exitCode !== 0)
  ) {
    tool.failed = true;
  }
  const output = extractAcpToolOutput(merged, boundedToolOutput);
  if (output && (tool.failed || toolKind === "command" || toolKind === "tool")) {
    tool.output = output;
  }

  return {
    state: { ...merged, acpKind: merged.kind, seq: prev?.seq },
    body: body || "tool",
    tool,
  };
}

function permissionOptionLabel(opt, index) {
  if (typeof opt?.name === "string" && opt.name.trim()) return opt.name.trim();
  const kind = String(opt?.kind || "");
  if (kind === "allow_once") return "本次允许";
  if (kind === "allow_always") return "始终允许";
  if (kind === "reject_once") return "拒绝";
  if (kind === "reject_always") return "始终拒绝";
  return opt?.optionId ? String(opt.optionId) : `选项 ${index + 1}`;
}

function formatPermissionPromptTitle(params) {
  const tc = params?.toolCall || {};
  const lines = [];
  if (typeof tc.title === "string" && tc.title.trim()) lines.push(tc.title.trim());
  const cmd = extractAcpCommandText(tc);
  if (cmd && cmd !== lines[0]) lines.push(cmd);
  const locs = Array.isArray(tc.locations)
    ? tc.locations.map((l) => l?.path).filter(Boolean)
    : [];
  if (locs.length) {
    const joined = locs.map((p) => path.normalize(p)).join(", ");
    if (!lines.some((l) => l.includes(joined))) lines.push(joined);
  }
  return lines.join("\n") || "Agent 请求执行操作权限";
}

module.exports = {
  ACP_AGENTS,
  isAcpAgent,
  acpSpawnArgs,
  initializeAcp,
  extractAcpCatalogState,
  mergeAcpSessionState,
  probeAcpCatalog,
  openAcpSession,
  mapAcpToolPresentation,
  permissionOptionLabel,
  formatPermissionPromptTitle,
};
