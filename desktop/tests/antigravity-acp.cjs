const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { connect, initialize, catalog, executable, overrides } = require("../cli.cjs");
const {
  openAcpSession,
  mapAcpToolPresentation,
  permissionOptionLabel,
  formatPermissionPromptTitle,
} = require("../acp.cjs");
const { extractSessionFiles } = require("../delivery.cjs");

test("Antigravity ACP driver: catalog, session new/resume, model/effort/mode, tool diffs & permissions", async (t) => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agy-acp-test-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const repo = path.join(root, "repo");
  fs.mkdirSync(path.join(repo, "src"), { recursive: true });
  fs.writeFileSync(path.join(repo, "src", "app.ts"), "export const ok = true;\n");

  const logFile = path.join(root, "rpc-log.jsonl");
  const mockAgy = path.join(root, "agy");
  fs.writeFileSync(
    mockAgy,
    `#!/usr/bin/env node
const fs = require("node:fs");
const readline = require("node:readline");
const logFile = ${JSON.stringify(logFile)};
const args = process.argv.slice(2);
let currentModel = "gemini-4-carbon";
let currentEffort = "high";
let currentMode = "default";

function send(obj) {
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...obj }) + "\\n");
}

function makeConfigOptions(model) {
  const efforts = model === "gemini-flash-lite"
    ? []
    : [{ value: "low", name: "Low" }, { value: "medium", name: "Medium" }, { value: "high", name: "High" }];
  const opts = [];
  if (efforts.length) {
    opts.push({
      id: "thought_level",
      name: "Thinking Level",
      category: "thought_level",
      currentValue: currentEffort,
      options: efforts,
    });
  }
  return opts;
}

function sessionState(sessionId) {
  return {
    sessionId,
    models: {
      currentModelId: currentModel,
      availableModels: [
        { modelId: "gemini-4-carbon", name: "Gemini 4 Carbon" },
        { modelId: "gemini-flash-lite", name: "Gemini Flash Lite" },
      ],
    },
    modes: {
      currentModeId: currentMode,
      availableModes: [
        { id: "default", name: "Default" },
        { id: "auto", name: "Auto" },
        { id: "plan", name: "Plan" },
      ],
    },
    configOptions: makeConfigOptions(currentModel),
  };
}

const rl = readline.createInterface({ input: process.stdin });
rl.on("line", (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  fs.appendFileSync(logFile, JSON.stringify({ args, msg }) + "\\n");
  if (msg.id === 777 && msg.result) {
    // Permission reply received from client
    const outcome = msg.result.outcome;
    if (outcome?.outcome === "selected" && outcome.optionId === "allow_once") {
      send({
        method: "session/update",
        params: {
          sessionId: "agy-sess-1",
          update: {
            sessionUpdate: "tool_call_update",
            toolCallId: "tc-1",
            kind: "edit",
            status: "completed",
            content: [{ type: "diff", path: "src/app.ts", oldText: "old", newText: "new" }],
          },
        },
      });
      send({
        method: "session/update",
        params: {
          sessionId: "agy-sess-1",
          update: {
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: "修复已完成。" },
          },
        },
      });
    }
    if (globalThis.pendingPromptId != null) {
      send({ id: globalThis.pendingPromptId, result: { stopReason: "end_turn" } });
      globalThis.pendingPromptId = null;
    }
    return;
  }

  const { id, method, params } = msg;
  if (method === "initialize") {
    send({
      id,
      result: {
        protocolVersion: 1,
        agentCapabilities: {
          loadSession: true,
          promptCapabilities: { image: true },
          sessionCapabilities: { resume: {}, load: {} },
          _meta: { antigravity: { systemPrompt: { append: true }, autoReview: true } },
        },
        agentInfo: { name: "Antigravity ACP Server", version: "1.5.29" },
      },
    });
  } else if (method === "session/new") {
    send({ id, result: sessionState("agy-sess-1") });
  } else if (method === "session/resume") {
    send({ id, result: sessionState(params.sessionId) });
  } else if (method === "session/set_model") {
    currentModel = params.modelId;
    send({ id, result: sessionState(params.sessionId) });
  } else if (method === "session/set_mode") {
    currentMode = params.modeId;
    send({ id, result: sessionState(params.sessionId) });
  } else if (method === "session/set_config_option") {
    if (params.configId === "thought_level") currentEffort = params.value;
    send({ id, result: sessionState(params.sessionId) });
  } else if (method === "session/prompt") {
    send({
      method: "session/update",
      params: {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: "tool_call",
          toolCallId: "tc-1",
          title: "编辑 src/app.ts",
          kind: "edit",
          status: "pending",
          locations: [{ path: "src/app.ts" }],
        },
      },
    });
    globalThis.pendingPromptId = id;
    send({
      id: 777,
      method: "session/request_permission",
      params: {
        sessionId: params.sessionId,
        toolCall: { toolCallId: "tc-1", title: "编辑 src/app.ts", locations: [{ path: "src/app.ts" }] },
        options: [
          { optionId: "allow_once", name: "本次允许", kind: "allow_once" },
          { optionId: "reject_once", name: "拒绝", kind: "reject_once" },
        ],
      },
    });
  }
});
`,
    { mode: 0o755 },
  );

  overrides.set("antigravity", mockAgy);
  t.after(() => overrides.delete("antigravity"));

  assert.equal(executable("antigravity"), mockAgy);

  // 1. Catalog probing per model
  const carbonCat = await catalog("antigravity", repo, "gemini-4-carbon");
  assert.equal(carbonCat.models.length, 2);
  assert.deepEqual(carbonCat.levels, ["low", "medium", "high"]);

  const liteCat = await catalog("antigravity", repo, "gemini-flash-lite");
  assert.deepEqual(liteCat.levels, []);

  // 2. Full turn execution with permission request, tool diff update, and file tracking
  const entries = [];
  const toolStates = new Map();
  let textDelta = "";

  let closed = false;
  let cli;
  cli = connect(
    "antigravity",
    repo,
    null,
    (m) => {
      if (m.method === "session/update") {
        const u = m.params.update;
        if (u.sessionUpdate === "agent_message_chunk") {
          textDelta += u.content.text;
        } else if (u.sessionUpdate === "tool_call" || u.sessionUpdate === "tool_call_update") {
          const prev = toolStates.get(u.toolCallId);
          const mapped = mapAcpToolPresentation(prev, u, (s) => s);
          if (mapped) {
            if (prev?.index != null) {
              entries[prev.index] = { role: "工具", body: mapped.body, tool: mapped.tool };
              mapped.state.index = prev.index;
            } else {
              mapped.state.index = entries.length;
              entries.push({ role: "工具", body: mapped.body, tool: mapped.tool });
            }
            toolStates.set(u.toolCallId, mapped.state);
          }
        }
      } else if (m.id != null && m.method === "session/request_permission") {
        assert.match(formatPermissionPromptTitle(m.params), /src\/app\.ts/);
        assert.equal(permissionOptionLabel(m.params.options[0], 0), "本次允许");
        cli.send({ id: m.id, result: { outcome: { outcome: "selected", optionId: "allow_once" } } });
      }
    },
    (err) => {
      if (!closed) throw err;
    },
    { permission: "auto-review" },
  );

  try {
    const caps = await initialize("antigravity", cli);
    assert.equal(caps.canResume, true);
    assert.equal(caps.supportsSystemPromptAppend, true);

    const opened = await openAcpSession(cli, caps, {
      cwd: repo,
      sessionId: null,
      instructions: "遵守最小改动原则",
      model: "gemini-4-carbon",
      effort: "medium",
      permission: "auto-review",
    });
    assert.equal(opened.sessionId, "agy-sess-1");
    assert.equal(opened.prependInstructions, false);

    const res = await cli.request(
      "session/prompt",
      {
        sessionId: opened.sessionId,
        prompt: [{ type: "text", text: "请修复问题" }],
      },
      { timeoutMs: 0 },
    );
    assert.equal(res.stopReason, "end_turn");
    assert.equal(textDelta, "修复已完成。");

    // Verify DeliveryModal session file tracking recognizes ACP diff files!
    const touched = extractSessionFiles(entries, repo);
    assert.deepEqual([...touched], ["src/app.ts"]);

    // 3. Resume existing session without replaying history
    const resumed = await openAcpSession(cli, caps, {
      cwd: repo,
      sessionId: "agy-sess-1",
      instructions: "遵守最小改动原则",
      model: "gemini-4-carbon",
      effort: "high",
      permission: "ask",
    });
    assert.equal(resumed.sessionId, "agy-sess-1");
  } finally {
    closed = true;
    cli.close();
  }

  const logged = fs.readFileSync(logFile, "utf8").trim().split("\n").map((l) => JSON.parse(l));
  assert(logged.some((row) => row.msg.method === "session/set_mode" && row.msg.params.modeId === "auto"));
  assert(logged.some((row) => row.msg.method === "session/set_config_option" && row.msg.params.value === "medium"));
  assert(logged.some((row) => row.msg.method === "session/resume" && row.msg.params.sessionId === "agy-sess-1"));
});
