import { useEffect, useState } from "react";
import { Alert, Button, Form, Select, Spin, Tooltip } from "antd";
import { Check, FolderOpen, Sparkles, Terminal } from "lucide-react";
import { AgentBrand, agentDisplayName } from "./AgentBrand";
import { effortNames, modelLabel, type AgentDefaults, type CodexDefaults, type ModelCatalog } from "./modelPreferences";
import type { Agent } from "./stationSession";
import "./agent-preferences.css";

type Props = {
  agents?: { agent: Agent; path: string | null }[];
  selected?: Agent;
  busy: boolean;
  onSelect: (agent: Agent) => void;
  onChooseProgram: (agent: Agent) => void;
  defaults?: CodexDefaults;
  antigravityDefaults?: AgentDefaults;
  loadCatalog: (params: { agent: Agent; model: string }) => Promise<ModelCatalog>;
  onSaveDefaults: (values: CodexDefaults) => Promise<void>;
  onSaveAntigravityDefaults?: (values: AgentDefaults) => Promise<void>;
};

const AGENT_DESCRIPTIONS: Record<Agent, { protocol: string; summary: string }> = {
  codex: {
    protocol: "App Server · JSON-RPC",
    summary: "自动关联 Codex 项目归属，支持三档沙箱权限与会话原地恢复",
  },
  antigravity: {
    protocol: "ACP · agy acp",
    summary: "标准 Agent Client Protocol 接入，复用本机 agy 登录态、技能与 MCP",
  },
  pi: {
    protocol: "CLI RPC · Sandbox",
    summary: "macOS sandbox-exec 工作区隔离，轻量本地终端编码代理",
  },
};

function shortenExecPath(filePath: string): string {
  return filePath.replace(/^\/Users\/[^/]+/, "~");
}

function CodexDefaultsForm({
  defaults, busy, loadCatalog, onSaveDefaults,
}: Pick<Props, "busy" | "loadCatalog" | "onSaveDefaults"> & { defaults: CodexDefaults }) {
  const [form] = Form.useForm<CodexDefaults>();
  const model = Form.useWatch("model", form) || defaults.model;
  const [result, setResult] = useState<{ model: string; catalog?: ModelCatalog; error?: string }>();
  const loading = result?.model !== model;
  const error = loading ? "" : result?.error;
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let live = true;
    void loadCatalog({ agent: "codex", model }).then(value => {
      if (live) setResult({ model, catalog: value });
    }).catch(err => {
      if (live) setResult({ model, error: err instanceof Error ? err.message : String(err) });
    });
    return () => { live = false; };
  }, [model, loadCatalog]);

  return (
    <section className="settings-card agent-model-defaults" aria-labelledby="codex-defaults-title">
      <div className="settings-card-header">
        <div className="settings-card-title-group">
          <div className="settings-card-title-row">
            <AgentBrand agent="codex" />
            <h2 id="codex-defaults-title">Codex 默认参数</h2>
          </div>
          <p>用于新建对话、手动修复和自动派单。已有对话中明确选择的参数继续保留。</p>
        </div>
      </div>
      <Form
        form={form}
        layout="vertical"
        initialValues={defaults}
        disabled={busy || saving}
        onFinish={async values => {
          setSaving(true);
          try { await onSaveDefaults(values); } finally { setSaving(false); }
        }}
      >
        <div className="settings-form-grid">
          <Form.Item name="model" label="默认模型" rules={[{ required: true, message: "请选择默认模型" }]}>
            <Select
              aria-label="默认模型"
              showSearch
              optionFilterProp="label"
              loading={loading}
              options={result?.catalog?.models.map(item => ({ value: item.id, label: modelLabel(item.id, item.name) }))}
              onChange={() => form.setFieldValue("effort", undefined)}
            />
          </Form.Item>
          <Form.Item name="effort" label="默认思考程度" rules={[{ required: true, message: "请选择默认思考程度" }]}>
            <Select
              aria-label="默认思考程度"
              loading={loading}
              disabled={busy || saving || loading || !!error}
              options={loading ? [] : result?.catalog?.levels.map(value => ({ value, label: effortNames[value] || value }))}
            />
          </Form.Item>
        </div>
        {error && <Alert type="error" showIcon message="无法读取 Codex 模型" description={error} />}
        <div className="settings-card-footer">
          <Button type="primary" htmlType="submit" loading={saving} disabled={busy || loading || !!error}>
            保存默认参数
          </Button>
        </div>
      </Form>
    </section>
  );
}

function AntigravityDefaultsForm({
  defaults, busy, loadCatalog, onSave,
}: {
  defaults: AgentDefaults;
  busy: boolean;
  loadCatalog: Props["loadCatalog"];
  onSave: (values: AgentDefaults) => Promise<void>;
}) {
  const [form] = Form.useForm<AgentDefaults>();
  const model = Form.useWatch("model", form) ?? defaults.model ?? "";
  const [result, setResult] = useState<{ model: string; catalog?: ModelCatalog; error?: string }>();
  const loading = result?.model !== model;
  const error = loading ? "" : result?.error;
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let live = true;
    void loadCatalog({ agent: "antigravity", model }).then(value => {
      if (live) setResult({ model, catalog: value });
    }).catch(err => {
      if (live) setResult({ model, error: err instanceof Error ? err.message : String(err) });
    });
    return () => { live = false; };
  }, [model, loadCatalog]);

  const modelOptions = [
    { value: "", label: "跟随 agy CLI 默认模型" },
    ...(result?.catalog?.models.map(item => ({ value: item.id, label: modelLabel(item.id, item.name) })) ?? []),
  ];
  const levelOptions = [
    { value: "", label: "跟随模型默认思考" },
    ...(result?.catalog?.levels.map(value => ({ value, label: effortNames[value] || value })) ?? []),
  ];

  return (
    <section className="settings-card agent-model-defaults" aria-labelledby="antigravity-defaults-title">
      <div className="settings-card-header">
        <div className="settings-card-title-group">
          <div className="settings-card-title-row">
            <AgentBrand agent="antigravity" />
            <h2 id="antigravity-defaults-title">Antigravity 默认参数</h2>
          </div>
          <p>通过本机 agy acp 读取可用模型与思考档位；留空则沿用 ~/.gemini/antigravity-cli 默认配置。</p>
        </div>
      </div>
      <Form
        form={form}
        layout="vertical"
        initialValues={{ model: defaults.model || "", effort: defaults.effort || "" }}
        disabled={busy || saving}
        onFinish={async values => {
          setSaving(true);
          try {
            await onSave({ model: values.model || "", effort: values.effort || "" });
          } finally {
            setSaving(false);
          }
        }}
      >
        <div className="settings-form-grid">
          <Form.Item name="model" label="默认模型">
            <Select
              aria-label="Antigravity 默认模型"
              showSearch
              optionFilterProp="label"
              loading={loading}
              options={modelOptions}
              onChange={() => form.setFieldValue("effort", "")}
            />
          </Form.Item>
          <Form.Item name="effort" label="默认思考程度">
            <Select
              aria-label="Antigravity 默认思考程度"
              loading={loading}
              disabled={busy || saving || loading || !!error}
              options={loading ? [] : levelOptions}
            />
          </Form.Item>
        </div>
        {error && (
          <Alert
            type="warning"
            showIcon
            message="暂无法从 agy acp 读取模型列表"
            description={`${error}（请确认已在本机终端运行 agy login 完成登录）`}
          />
        )}
        <div className="settings-card-footer">
          <Button type="primary" htmlType="submit" loading={saving} disabled={busy || loading}>
            保存 Antigravity 参数
          </Button>
        </div>
      </Form>
    </section>
  );
}

export function AgentPreferences({
  agents, selected, busy, onSelect, onChooseProgram, defaults, antigravityDefaults, loadCatalog, onSaveDefaults, onSaveAntigravityDefaults,
}: Props) {
  const agyDetected = Boolean(agents?.find(item => item.agent === "antigravity")?.path);

  return (
    <div className="agent-preferences">
      <section className="settings-card" aria-labelledby="agent-default-title">
        <div className="settings-card-header">
          <div className="settings-card-title-group">
            <div className="settings-card-title-row">
              <span className="settings-card-icon" aria-hidden="true"><Sparkles size={16} /></span>
              <h2 id="agent-default-title">默认智能体</h2>
            </div>
            <p id="agent-default-hint">用于新建对话、手动修复和云效 Bug 自动修复，也可在每次对话输入框底部随时切换。</p>
          </div>
        </div>

        {agents ? (
          <fieldset
            className="agent-options"
            aria-labelledby="agent-default-title"
            aria-describedby="agent-default-hint"
            disabled={busy}
          >
            {agents.map(({ agent, path }) => {
              const meta = AGENT_DESCRIPTIONS[agent];
              const isSelected = agent === selected;
              const name = agentDisplayName(agent);
              return (
                <div key={agent} className={`agent-option-row${isSelected ? " is-selected" : ""}`}>
                  <label className="agent-option">
                    <input
                      type="radio"
                      name="default-agent"
                      value={agent}
                      checked={isSelected}
                      aria-label={name}
                      aria-describedby={`availability-${agent}`}
                      onChange={() => onSelect(agent)}
                    />
                    <span className="agent-option-brand-box">
                      <AgentBrand agent={agent} />
                    </span>
                    <div className="agent-option-main">
                      <div className="agent-option-headline">
                        <span className="agent-option-title">{name}</span>
                        <span className="agent-protocol-pill">{meta.protocol}</span>
                      </div>
                      <span className="agent-option-summary">{meta.summary}</span>
                      <div id={`availability-${agent}`} className="agent-detection" data-detected={Boolean(path)}>
                        <span className="agent-detection-status">
                          {path ? "本机已检测到" : "本机未检测到 CLI"}
                        </span>
                        {path && (
                          <code className="agent-detection-path" title={path}>
                            <Terminal size={11} aria-hidden="true" />
                            <span>{shortenExecPath(path)}</span>
                          </code>
                        )}
                      </div>
                    </div>
                    <span className="agent-option-choice" aria-hidden="true">
                      <span>{isSelected ? "当前默认" : "设为默认"}</span>
                      <span className="agent-option-indicator">
                        {isSelected && <Check size={12} strokeWidth={3} />}
                      </span>
                    </span>
                  </label>
                  <Tooltip title={path ? `更换 ${name} 可执行文件（当前：${path}）` : `手动指定本机 ${name} 可执行文件`}>
                    <Button
                      size="small"
                      type="text"
                      className="agent-program-btn"
                      icon={<FolderOpen size={14} />}
                      disabled={busy}
                      aria-label={`选择 ${name} 程序`}
                      onClick={() => onChooseProgram(agent)}
                    >
                      {path ? "更换路径" : "指定程序"}
                    </Button>
                  </Tooltip>
                </div>
              );
            })}
          </fieldset>
        ) : (
          <div className="settings-loading" role="status">
            <Spin size="small" />
            <span>正在检测本机 CLI 环境…</span>
          </div>
        )}
      </section>

      {defaults && (
        <CodexDefaultsForm
          key={`codex:${defaults.model}/${defaults.effort}`}
          defaults={defaults}
          busy={busy}
          loadCatalog={loadCatalog}
          onSaveDefaults={onSaveDefaults}
        />
      )}

      {onSaveAntigravityDefaults && (agyDetected || Boolean(antigravityDefaults?.model)) && (
        <AntigravityDefaultsForm
          key={`agy:${antigravityDefaults?.model || ""}/${antigravityDefaults?.effort || ""}`}
          defaults={antigravityDefaults || { model: "", effort: "" }}
          busy={busy}
          loadCatalog={loadCatalog}
          onSave={onSaveAntigravityDefaults}
        />
      )}
    </div>
  );
}
