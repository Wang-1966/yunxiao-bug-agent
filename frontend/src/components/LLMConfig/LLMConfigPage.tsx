import React, { useEffect, useState } from 'react';
import {
  Form,
  Input,
  Switch,
  Button,
  Space,
  Select,
  Radio,
  message,
  Table,
  Tag,
  Modal,
  Popconfirm,
  AutoComplete,
  Tooltip,
  Typography,
} from 'antd';
import { CircleCheck, Trash2, Download, Pencil, Plus, Save } from 'lucide-react';
import { SettingsTabs } from '../Settings/SettingsTabs';
import { llmConfigService } from '../../services/llmConfigService';
import type { LLMConfig, LLMProvider, YunxiaoConfig } from '../../types';

function errorDetail(error: unknown, fallback: string) {
  const detail = (error as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail;
  return typeof detail === 'string' ? detail : fallback;
}

function createProviderId(name: string, existing: string[]) {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const base = slug || 'provider';
  let id = base;
  let index = 2;
  while (existing.includes(id)) {
    id = `${base}-${index}`;
    index += 1;
  }
  return id;
}

const LLMConfigPage: React.FC = () => {
  const [config, setConfig] = useState<LLMConfig | null>(null);
  const [loading, setLoading] = useState(false);
  const [testingProvider, setTestingProvider] = useState<string | null>(null);
  const [yunxiaoConfig, setYunxiaoConfig] = useState<YunxiaoConfig | null>(null);
  const [yunxiaoLoading, setYunxiaoLoading] = useState(false);
  const [form] = Form.useForm();
  const engine = Form.useWatch('engine', form);
  const defaultProvider = Form.useWatch('default_provider', form);
  const selectedProvider = config?.providers.find((item) => item.id === defaultProvider);
  const [probing, setProbing] = useState(false);
  const [codexStatus, setCodexStatus] = useState('');
  const [yunxiaoForm] = Form.useForm();
  const [promptForm] = Form.useForm();
  const [providerForm] = Form.useForm();
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingProvider, setEditingProvider] = useState<LLMProvider | null>(null);
  const [savingProvider, setSavingProvider] = useState(false);
  const [fetchingModels, setFetchingModels] = useState(false);
  const [modelOptions, setModelOptions] = useState<string[]>([]);
  const [modelWindows, setModelWindows] = useState<Record<string, number>>({});

  const probeCodex = async () => {
    setProbing(true);
    try { setCodexStatus((await llmConfigService.codexStatus()).message); }
    catch { setCodexStatus('无法连接后端服务'); }
    finally { setProbing(false); }
  };

  useEffect(() => {
    loadConfig();
    llmConfigService
      .getYunxiao()
      .then((yunxiao) => {
        setYunxiaoConfig(yunxiao);
        yunxiaoForm.setFieldsValue(yunxiao);
      })
      .catch(() => message.error('加载云效配置失败'));
  }, []);

  const loadConfig = async () => {
    setLoading(true);
    try {
      const data = await llmConfigService.get();
      setConfig(data);
      form.setFieldsValue(data);
      promptForm.setFieldsValue({ response_style: data.response_style || 'detailed' });
    } catch (error) {
      message.error('加载配置失败');
      console.error(error);
    } finally {
      setLoading(false);
    }
  };

  const handleSaveYunxiao = async (values: {
    api_base: string;
    org_id: string;
    project_id: string;
    access_token?: string;
  }) => {
    setYunxiaoLoading(true);
    try {
      const updated = await llmConfigService.updateYunxiao(values);
      setYunxiaoConfig(updated);
      yunxiaoForm.resetFields(['access_token']);
      message.success('云效配置保存成功');
    } catch (error: any) {
      message.error(error?.response?.data?.detail || '保存云效配置失败');
    } finally {
      setYunxiaoLoading(false);
    }
  };

  const handleSave = async (values: any) => {
    const payload = values.engine === 'pi'
      ? { engine: 'pi' as const, default_provider: values.default_provider, default_model: values.default_model, use_stage_config: false }
      : values.engine === 'codex' ? { engine: 'codex' as const } : { response_style: values.response_style };
    setLoading(true);
    try {
      const updated = await llmConfigService.update(payload);
      setConfig(updated);
      message.success('配置保存成功');
    } catch (error) {
      message.error(errorDetail(error, '保存配置失败'));
    } finally {
      setLoading(false);
    }
  };

  const persistProviders = async (
    providers: LLMProvider[],
    defaults?: Partial<Pick<LLMConfig, 'default_provider' | 'default_model' | 'stage_config'>>,
  ) => {
    const updated = await llmConfigService.update({ providers, ...defaults });
    setConfig(updated);
    form.setFieldsValue({ default_provider: updated.default_provider, default_model: updated.default_model });
    return updated;
  };

  const fetchProviderModels = async () => {
    const baseUrl = String(providerForm.getFieldValue('base_url') || '').trim();
    if (!baseUrl) {
      message.error('请先填写 Base URL');
      return;
    }
    setFetchingModels(true);
    try {
      const { models, context_windows = {} } = await llmConfigService.fetchModels({
        provider_id: editingProvider?.id,
        base_url: baseUrl,
        api_key: providerForm.getFieldValue('api_key'),
      });
      const current = providerForm.getFieldValue('default_model')?.trim();
      setModelWindows((existing) => ({ ...context_windows, ...existing }));
      setModelOptions(models);
      providerForm.setFieldsValue({
        available_models: models,
        default_model: current && models.includes(current) ? current : models[0],
      });
      message.success(`已获取 ${models.length} 个模型`);
    } catch (error) {
      message.error(errorDetail(error, '获取模型列表失败'));
    } finally {
      setFetchingModels(false);
    }
  };

  const openProviderEditor = (provider: LLMProvider | null) => {
    setEditingProvider(provider);
    setModelOptions(provider?.available_models || []);
    setModelWindows(provider?.context_windows || {});
    providerForm.resetFields();
    providerForm.setFieldsValue(
      provider
        ? {
            name: provider.name,
            base_url: provider.base_url,
            default_model: provider.default_model,
            available_models: provider.available_models,
            enabled: provider.enabled,
            stream_usage: provider.stream_usage ?? false,
          }
        : { enabled: true },
    );
    setEditorOpen(true);
  };

  const saveProvider = async (values: {
    name: string;
    base_url: string;
    api_key?: string;
    default_model: string;
    available_models?: string[];
    enabled?: boolean;
    stream_usage?: boolean;
  }) => {
    if (!config) return;
    const apiKey = values.api_key?.trim() || '';
    if (!editingProvider && !apiKey) {
      message.error('请输入 API Key');
      return;
    }
    const defaultModel = values.default_model.trim();
    const models = [
      ...new Set([
        ...(values.available_models || []).map((model) => model.trim()).filter(Boolean),
        defaultModel,
      ]),
    ];
    const provider: LLMProvider = {
      id:
        editingProvider?.id ||
        createProviderId(
          values.name,
          config.providers.map((item) => item.id),
        ),
      name: values.name.trim(),
      type: 'openai-compatible',
      base_url: values.base_url.trim(),
      api_key: apiKey,
      available_models: models,
      default_model: defaultModel,
      enabled: values.enabled ?? true,
      context_windows: modelWindows,
      stream_usage: values.stream_usage ?? false,
    };
    const providers = editingProvider
      ? config.providers.map((item) => (item.id === editingProvider.id ? provider : item))
      : [...config.providers, provider];
    setSavingProvider(true);
    try {
      const defaults =
        !config.default_provider || config.default_provider === provider.id
          ? {
              default_provider: provider.id,
              default_model: provider.default_model,
            }
          : undefined;
      await persistProviders(providers, defaults);
      message.success(editingProvider ? '提供商已更新' : '提供商已添加');
      setEditorOpen(false);
    } catch (error) {
      message.error(errorDetail(error, '保存提供商失败'));
    } finally {
      setSavingProvider(false);
    }
  };

  const removeProvider = async (provider: LLMProvider) => {
    if (!config) return;
    const providers = config.providers.filter((item) => item.id !== provider.id);
    const defaults =
      config.default_provider === provider.id
        ? {
            default_provider: providers[0]?.id || '',
            default_model: providers[0]?.default_model || '',
          }
        : undefined;
    setSavingProvider(true);
    try {
      const stages = Object.fromEntries(Object.entries(config.stage_config || {}).filter(([, stage]) => stage.provider !== provider.id));
      await persistProviders(providers, { ...defaults, stage_config: stages });
      message.success('提供商已删除');
    } catch (error) {
      message.error(errorDetail(error, '删除提供商失败'));
    } finally {
      setSavingProvider(false);
    }
  };

  const handleTestConnection = async (provider: LLMProvider) => {
    setTestingProvider(provider.id);
    try {
      const result = await llmConfigService.testConnection(provider);
      if (result.success) {
        message.success(`连接成功 (${result.latency_ms?.toFixed(0)}ms)`);
      } else {
        message.error(`连接失败: ${result.message}`);
      }
    } catch (error) {
      message.error('测试连接失败');
      console.error(error);
    } finally {
      setTestingProvider(null);
    }
  };

  const providerColumns = [
    {
      title: '提供商',
      dataIndex: 'name',
      key: 'name',
      render: (name: string) => <strong>{name}</strong>,
    },
    {
      title: 'Base URL',
      dataIndex: 'base_url',
      key: 'base_url',
      ellipsis: true,
    },
    {
      title: '默认模型',
      dataIndex: 'default_model',
      key: 'default_model',
      render: (model: string) => <Tag color="processing">{model}</Tag>,
    },
    {
      title: '状态',
      dataIndex: 'enabled',
      key: 'enabled',
      render: (enabled: boolean) => (
        <Tag color={enabled ? 'success' : 'default'}>{enabled ? '启用' : '禁用'}</Tag>
      ),
    },
    {
      title: '操作',
      key: 'action',
      render: (_: any, record: LLMProvider) => (
        <Space size={4} wrap>
          <Button size="small" icon={<Pencil />} onClick={() => openProviderEditor(record)}>
            编辑
          </Button>
          <Button
            size="small"
            icon={<CircleCheck />}
            loading={testingProvider === record.id}
            onClick={() => handleTestConnection(record)}
          >
            测试连接
          </Button>
          <Popconfirm
            title="删除该提供商？"
            description="删除后需要重新添加才能使用。"
            onConfirm={() => removeProvider(record)}
            okText="删除"
            cancelText="取消"
            okButtonProps={{ danger: true }}
          >
            <Button size="small" danger icon={<Trash2 />}>
              删除
            </Button>
          </Popconfirm>
        </Space>
      ),
    },
  ];

  return (
    <SettingsTabs defaultActiveKey="llm"
        items={[
          {
            key: 'llm',
            label: '智能体配置',
            children: (
              <>
                <Form form={form} layout="vertical" onFinish={handleSave} initialValues={{ engine: 'pi' }}>
                  <section className="config-section">
                    <h2>任务执行器</h2>
                    <Form.Item name="engine" label="新任务默认使用">
                      <Radio.Group options={[{ label: '本地 Codex', value: 'codex' }, { label: 'Pi · API 模型', value: 'pi' }]} />
                    </Form.Item>
                    {engine === 'pi' && <>
                      <Form.Item name="default_provider" label="提供商"><Select options={config?.providers.map((p) => ({ label: p.name, value: p.id }))}
                        onChange={(id) => { const p = config?.providers.find((item) => item.id === id); form.setFieldValue('default_model', p?.default_model || p?.available_models[0]); }} /></Form.Item>
                      <Form.Item name="default_model" label="模型"><AutoComplete placeholder="选择或输入模型名称"
                        options={(selectedProvider?.available_models || []).map((value) => ({ value }))}
                        filterOption={(input, option) => String(option?.value).toLowerCase().includes(input.toLowerCase())} /></Form.Item>
                    </>}
                    {engine === 'codex' && <div className="codex-connection">
                      <span>使用后端主机的 Codex 登录账号，每个 Bug 使用独立对话。</span>
                      <Button onClick={() => void probeCodex()} loading={probing}>检测连接</Button>
                      <span role="status">{codexStatus}</span>
                    </div>}
                    <Button type="primary" htmlType="submit" loading={loading} icon={<Save />}>保存配置</Button>
                  </section>
                </Form>
                <section className="data-section">
                  <div className="section-heading">
                    <h2>提供商列表</h2>
                    <Space>
                      <span>{config?.providers.length || 0} 个提供商</span>
                      <Button
                        type="primary"
                        icon={<Plus />}
                        onClick={() => openProviderEditor(null)}
                      >
                        添加提供商
                      </Button>
                    </Space>
                  </div>
                  <Table
                    scroll={{ x: 860 }}
                    locale={{ emptyText: '还没有提供商，点击右上角添加' }}
                    columns={providerColumns}
                    dataSource={config?.providers || []}
                    rowKey="id"
                    pagination={false}
                    loading={loading}
                  />
                </section>

                <Modal
                  title={editingProvider ? '编辑提供商' : '添加提供商'}
                  open={editorOpen}
                  onCancel={() => !savingProvider && setEditorOpen(false)}
                  onOk={() => providerForm.submit()}
                  confirmLoading={savingProvider}
                  okText="保存"
                  cancelText="取消"
                  destroyOnClose
                >
                  <Form form={providerForm} layout="vertical" onFinish={saveProvider}>
                    <Form.Item
                      name="name"
                      label="名称"
                      rules={[{ required: true, whitespace: true, message: '请输入名称' }]}
                    >
                      <Input placeholder="例如 Claude 中转" />
                    </Form.Item>
                    <Form.Item
                      name="base_url"
                      label="Base URL"
                      rules={[
                        { required: true, whitespace: true, message: '请输入 Base URL' },
                        {
                          pattern: /^https?:\/\/\S+$/,
                          message: '请输入以 http:// 或 https:// 开头的地址',
                        },
                      ]}
                    >
                      <Input placeholder="https://api.example.com/v1" />
                    </Form.Item>
                    <Form.Item
                      name="api_key"
                      label="API Key"
                      extra={editingProvider ? '留空则保持当前 Key 不变' : undefined}
                      rules={[
                        {
                          required: !editingProvider,
                          whitespace: true,
                          message: '请输入 API Key',
                        },
                      ]}
                    >
                      <Input.Password
                        placeholder={editingProvider ? '已配置，留空保持不变' : '请输入 API Key'}
                        autoComplete="new-password"
                      />
                    </Form.Item>
                    <Form.Item
                      label="默认模型"
                      required
                      extra="点击右侧按钮从提供商获取模型列表，也可以手动输入。"
                    >
                      <Space.Compact style={{ width: '100%' }}>
                        <Form.Item
                          name="default_model"
                          noStyle
                          rules={[{ required: true, whitespace: true, message: '请输入默认模型' }]}
                        >
                          <AutoComplete
                            style={{ width: '100%' }}
                            placeholder="例如 gpt-4.1"
                            options={modelOptions.map((model) => ({ value: model }))}
                            filterOption={(input, option) =>
                              String(option?.value).toLowerCase().includes(input.toLowerCase())
                            }
                          />
                        </Form.Item>
                        <Tooltip title="获取模型列表">
                          <Button
                            aria-label="获取模型列表"
                            icon={<Download />}
                            loading={fetchingModels}
                            onClick={fetchProviderModels}
                          />
                        </Tooltip>
                      </Space.Compact>
                    </Form.Item>
                    <Form.Item
                      name="available_models"
                      label="可用模型"
                      extra="获取模型列表后会自动填入，也可输入模型名后回车。默认模型会自动加入。"
                    >
                      <Select
                        mode="tags"
                        placeholder="可添加多个模型"
                        tokenSeparators={[',']}
                        options={modelOptions.map((model) => ({ value: model }))}
                      />
                    </Form.Item>
                    <Form.Item label="模型上下文窗口">
                      <Typography.Text type="secondary">按所选模型自动应用内置配置，无需填写；提供商返回窗口信息时优先采用。</Typography.Text>
                    </Form.Item>
                    <Form.Item name="stream_usage" label="请求流式 token 用量" valuePropName="checked"
                      extra="仅在提供商支持 stream_options.include_usage 时开启；用于比较估算和真实消耗。">
                      <Switch />
                    </Form.Item>
                    <Form.Item name="enabled" label="启用" valuePropName="checked">
                      <Switch />
                    </Form.Item>
                  </Form>
                </Modal>
              </>
            ),
          },
          {
            key: 'prompts',
            label: '提示词工程',
            children: (
              <Form
                form={promptForm}
                layout="vertical"
                onFinish={handleSave}
                disabled={!config || loading}
                initialValues={{ response_style: 'detailed' }}
              >
                <section className="config-section config-fields">
                  <h2>Agent 回答风格</h2>
                  <Form.Item
                    name="response_style"
                    label="回答详细程度"
                    rules={[{ required: true }]}
                    extra="控制根因分析、修复方案和修复说明的表达。各档位均保留必要依据、风险和验证要求，已生成的回答保持原样。"
                  >
                    <Select
                      options={[
                        { value: 'detailed', label: '具体 · 当前详细程度' },
                        { value: 'concise', label: '较简 · 保留关键原因和步骤' },
                        { value: 'minimal', label: '极简 · 只保留核心结论和方向' },
                      ]}
                    />
                  </Form.Item>
                  <Button
                    type="primary"
                    htmlType="submit"
                    loading={loading}
                    icon={<Save />}
                  >
                    保存回答设置
                  </Button>
                </section>
              </Form>
            ),
          },
          {
            key: 'yunxiao',
            label: '云效 MCP 配置',
            children: (
              <Form
                form={yunxiaoForm}
                layout="vertical"
                onFinish={handleSaveYunxiao}
                disabled={!yunxiaoConfig || yunxiaoLoading}
              >
                <section className="config-section config-fields">
                  <h2>云效连接</h2>
                  <Form.Item name="api_base" label="API 地址" rules={[{ required: true }]}>
                    <Select
                      options={[{ value: 'https://openapi-rdc.aliyuncs.com', label: '云效 OpenAPI' }]}
                    />
                  </Form.Item>
                  <Form.Item
                    name="org_id"
                    label="组织 ID"
                    rules={[{ required: true, message: '请输入组织 ID' }]}
                  >
                    <Input placeholder="实际组织 ID" />
                  </Form.Item>
                  <Form.Item
                    name="project_id"
                    label="项目 ID"
                    rules={[{ required: true, message: '请输入项目 ID' }]}
                  >
                    <Input placeholder="项目 ID，填写 * 表示全部项目" />
                  </Form.Item>
                  <Form.Item
                    name="access_token"
                    label={
                      yunxiaoConfig?.token_configured
                        ? 'Access Token（留空保持不变）'
                        : 'Access Token'
                    }
                    rules={[
                      {
                        required: !yunxiaoConfig?.token_configured,
                        message: '请输入 Access Token',
                      },
                    ]}
                  >
                    <Input.Password
                      placeholder={
                        yunxiaoConfig?.token_configured ? '已配置，留空保持不变' : '请输入云效 Token'
                      }
                    />
                  </Form.Item>
                  <Button
                    type="primary"
                    htmlType="submit"
                    loading={yunxiaoLoading}
                    icon={<Save />}
                  >
                    保存云效配置
                  </Button>
                </section>
              </Form>
            ),
          },
        ]}
      />
  );
};

export default LLMConfigPage;
