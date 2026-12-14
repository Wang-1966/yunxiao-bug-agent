import { useEffect, useMemo, useRef, useState } from 'react';
import axios from 'axios';
import {
  AutoComplete,
  Button,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Select,
  Space,
  Table,
  Tag,
  Tooltip,
  message,
} from 'antd';
import {
  ChevronDown,
  Folder,
  FolderGit2,
  Folders,
  GitBranch,
  Pencil,
  Plus,
  RotateCcw,
  RotateCw,
  Search,
  SearchX,
  Unlink,
} from 'lucide-react';
import {
  getRepairRepositories,
  projectService,
  type Project,
  type ProjectConfig,
  type RepairRepository,
  type RepositoryBranches,
} from '../../services/projectService';
import ProjectDevelopment from './ProjectDevelopment';
import RepairRepositories from './RepairRepositories';
import './project-list.css';

function errorMessage(error: unknown, fallback: string) {
  const detail = axios.isAxiosError(error) ? error.response?.data?.detail : undefined;
  return typeof detail === 'string' ? detail : error instanceof Error ? error.message : fallback;
}

function showError(error: unknown, fallback: string) {
  message.error(errorMessage(error, fallback));
}

function shortenPath(rawPath: string): { base: string; display: string } {
  const trimmed = rawPath.replace(/[/\\]+$/, '');
  const base = trimmed.split(/[/\\]/).pop() || rawPath;
  const display = trimmed.replace(/^\/Users\/[^/]+/, '~');
  return { base, display };
}

type ProjectQuickTab = 'all' | 'bound' | 'unbound';

type ProjectListProps = {
  service?: Pick<typeof projectService, 'list' | 'save' | 'branches' | 'unbind'>;
  chooseRepository?: () => Promise<string | null>;
  saveRepairRepos?: (id: string, repos: RepairRepository[]) => Promise<void>;
};

export default function ProjectList({ service = projectService, chooseRepository, saveRepairRepos }: ProjectListProps) {
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(false);
  const [quickTab, setQuickTab] = useState<ProjectQuickTab>('all');
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<Project | null>(null);
  const [repairProject, setRepairProject] = useState<Project | null>(null);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm<ProjectConfig & { project_id: string }>();
  const repoPath = Form.useWatch('repo_path', form) as string | undefined;
  const [branchData, setBranchData] = useState<RepositoryBranches | null>(null);
  const [branchesLoading, setBranchesLoading] = useState(false);
  const [branchError, setBranchError] = useState('');
  const [branchSearch, setBranchSearch] = useState('');
  const [branchDropdownOpen, setBranchDropdownOpen] = useState(false);
  const branchRequest = useRef<{ path: string; controller: AbortController } | null>(null);

  const isDesktop = Boolean(chooseRepository);

  const resetBranches = () => {
    branchRequest.current?.controller.abort();
    branchRequest.current = null;
    setBranchData(null);
    setBranchesLoading(false);
    setBranchError('');
    setBranchSearch('');
    setBranchDropdownOpen(false);
  };

  const loadBranches = async (targetRepoPath: string, refresh = false) => {
    const path = targetRepoPath.trim();
    if (!path || (!refresh && branchRequest.current?.path === path)) return;
    branchRequest.current?.controller.abort();
    const request = { path, controller: new AbortController() };
    branchRequest.current = request;
    setBranchData(null);
    setBranchError('');
    setBranchesLoading(true);
    try {
      const data = await service.branches(path, request.controller.signal);
      if (branchRequest.current === request) setBranchData(data);
    } catch (error) {
      if (branchRequest.current === request && !axios.isCancel(error)) {
        setBranchError(errorMessage(error, '读取本地分支失败，请点击刷新重试'));
      }
    } finally {
      if (branchRequest.current === request) setBranchesLoading(false);
    }
  };

  const close = () => {
    resetBranches();
    setOpen(false);
  };

  const matchingBranches =
    branchData?.branches.filter((branch) =>
      branch.toLowerCase().includes(branchSearch.toLowerCase()),
    ) || [];
  const branchStatus = branchesLoading
    ? '正在读取本地分支…'
    : branchError ||
      (!repoPath?.trim()
        ? '请先填写本地仓库路径'
        : !branchData
          ? '点击分支框或刷新按钮读取本地分支'
          : !branchData.branches.length
            ? '仓库暂无本地分支，请确认已创建首次提交'
            : !matchingBranches.length
              ? '没有匹配的本地分支；也可直接填写其他 Git 引用，保存时会验证'
              : '');

  const load = async () => {
    setLoading(true);
    try {
      setProjects(await service.list());
    } catch (error) {
      showError(error, '加载项目失败');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);
  useEffect(
    () => () => {
      branchRequest.current?.controller.abort();
      branchRequest.current = null;
    },
    [],
  );

  const edit = (project: Project | null) => {
    resetBranches();
    setEditing(project);
    form.resetFields();
    form.setFieldsValue(
      project
        ? {
            project_id: project.project_id,
            name: project.name,
            repo_path: project.repo_path || '',
            branch: project.branch || '',
            test_command: project.test_command || '',
            preview_command: project.preview_command || '',
            preview_env_files: project.preview_env_files || [],
            preview_port: project.preview_port,
            preview_host: project.preview_host || 'localhost',
            preview_path: project.preview_path || '/',
            preview_directory: project.preview_directory || '',
          }
        : {
            project_id: '',
            name: '',
            repo_path: '',
            branch: '',
            test_command: '',
            preview_command: '',
            preview_env_files: [],
            preview_port: null,
          },
    );
    setOpen(true);
    if (!chooseRepository && project?.repo_path) void loadBranches(project.repo_path);
  };

  const save = async (values: ProjectConfig & { project_id: string }) => {
    setSaving(true);
    try {
      const { project_id, ...config } = values;
      if (!editing && projects.some((project) => project.project_id === project_id.trim())) {
        message.error('项目已存在，请在列表中配置仓库');
        return;
      }
      await service.save(project_id.trim(), config);
      message.success('项目配置已保存，后续任务将使用此配置');
      close();
      await load();
    } catch (error) {
      showError(error, '保存项目失败');
    } finally {
      setSaving(false);
    }
  };

  const unbind = async (project: Project) => {
    try {
      await service.unbind(project.project_id);
      message.success('仓库绑定已解除，Bug 已保留');
      await load();
    } catch (error) {
      showError(error, '解除绑定失败');
    }
  };

  const isProjectBound = (project: Project) => getRepairRepositories(project).length > 0;

  const counts = useMemo(() => {
    let bound = 0;
    for (const p of projects) {
      if (isProjectBound(p)) bound += 1;
    }
    return {
      all: projects.length,
      bound,
      unbound: projects.length - bound,
    };
  }, [projects]);

  const filteredProjects = useMemo(() => {
    const keyword = search.trim().toLowerCase();
    const list = projects.filter((project) => {
      const bound = isProjectBound(project);
      if (quickTab === 'bound' && !bound) return false;
      if (quickTab === 'unbound' && bound) return false;
      if (keyword) {
        const repos = getRepairRepositories(project)
          .map((r) => `${r.name || ''} ${r.repo_path || ''}`)
          .join(' ');
        const haystack = `${project.name} ${project.project_id} ${project.repo_path || ''} ${repos}`.toLowerCase();
        if (!haystack.includes(keyword)) return false;
      }
      return true;
    });
    return [...list].sort((a, b) => {
      const aBound = Number(isProjectBound(a));
      const bBound = Number(isProjectBound(b));
      if (aBound !== bBound) return bBound - aBound;
      return (b.bug_count || 0) - (a.bug_count || 0);
    });
  }, [projects, quickTab, search]);

  const hasFilters = Boolean(search.trim() || quickTab !== 'all');
  const resetFilters = () => {
    setQuickTab('all');
    setSearch('');
  };

  return (
    <div className="project-list-page">
      <div className="project-sticky-header">
      <div className="project-control-card">
        <div className="project-toolbar-top">
          <div className="project-quick-tabs" role="tablist" aria-label="按绑定状态筛选项目">
            {([
              { key: 'all', label: '全部', count: counts.all },
              { key: 'bound', label: '已绑定', count: counts.bound, dot: 'is-bound' },
              { key: 'unbound', label: '未绑定', count: counts.unbound, dot: 'is-unbound' },
            ] as const).map((tab) => {
              const active = quickTab === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  className={`project-quick-tab${active ? ' is-active' : ''}`}
                  onClick={() => setQuickTab(tab.key)}
                >
                  {'dot' in tab && tab.dot && <span className={`project-quick-dot ${tab.dot}`} aria-hidden="true" />}
                  <span>{tab.label}</span>
                  <span className="project-quick-count">{tab.count}</span>
                </button>
              );
            })}
          </div>

          <Button type="primary" icon={<Plus size={15} />} onClick={() => edit(null)}>
            添加项目
          </Button>
        </div>

        <div className="project-toolbar-filters">
          <Input
            className="project-search-input"
            placeholder="搜索项目名称、ID 或本地仓库路径…"
            aria-label="搜索项目"
            allowClear
            prefix={<Search className="project-search-icon" aria-hidden="true" />}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <span className="project-toolbar-note">
            <GitBranch size={13} aria-hidden="true" />
            <span>
              {saveRepairRepos
                ? '单项目可关联多个修复仓库，修复直接在所选仓库当前本地分支执行'
                : '将云效项目绑定到本地仓库，所属 Bug 自动使用该项目的修复配置'}
            </span>
          </span>
          <div className="project-toolbar-meta">
            <span>
              {hasFilters ? `筛选出 ${filteredProjects.length} / ${projects.length} 个` : `共 ${projects.length} 个项目`}
            </span>
            {hasFilters && (
              <Button type="text" size="small" icon={<RotateCcw size={12} />} onClick={resetFilters}>
                清空筛选
              </Button>
            )}
          </div>
        </div>
      </div>
      </div>

      <section className="data-section">
        <Table<Project>
          className="project-table"
          tableLayout="fixed"
          size={isDesktop ? 'middle' : undefined}
          rowKey="project_id"
          loading={loading}
          dataSource={filteredProjects}
          scroll={isDesktop ? undefined : { x: 1320 }}
          pagination={{ pageSize: 15, hideOnSinglePage: true, showSizeChanger: false }}
          locale={{
            emptyText: hasFilters ? (
              <div className="project-empty-state">
                <span className="project-empty-icon" aria-hidden="true"><SearchX size={18} /></span>
                <div className="project-empty-title">没有匹配的项目</div>
                <div className="project-empty-desc">试试切换绑定状态标签，或清空搜索关键词。</div>
                <Button size="small" icon={<RotateCcw size={13} />} onClick={resetFilters}>清空筛选</Button>
              </div>
            ) : (
              <div className="project-empty-state">
                <span className="project-empty-icon" aria-hidden="true"><Folder size={18} /></span>
                <div className="project-empty-title">暂无云效项目</div>
                <div className="project-empty-desc">请先从「Bug 悬赏榜」同步云效 Bug，或点击右上角手动添加项目。</div>
              </div>
            ),
          }}
          columns={[
            {
              title: '云效项目',
              dataIndex: 'name',
              width: isDesktop ? '28%' : 200,
              render: (name: string, project: Project) => {
                const bound = isProjectBound(project);
                return (
                  <div className="project-name-cell">
                    <span className={`project-icon-badge${bound ? ' is-bound' : ''}`} aria-hidden="true">
                      {bound ? <FolderGit2 size={16} /> : <Folder size={16} />}
                    </span>
                    <div className="project-name-meta">
                      <strong className="project-name-title" title={name}>{name}</strong>
                      <span className="project-table-id" title={project.project_id}>{project.project_id}</span>
                    </div>
                  </div>
                );
              },
            },
            {
              title: 'Bug 数量',
              dataIndex: 'bug_count',
              width: 96,
              align: 'right',
              render: (count?: number) => {
                const n = count || 0;
                return <span className={`project-bug-pill${n > 0 ? ' has-bugs' : ''}`}>{n}</span>;
              },
            },
            {
              title: saveRepairRepos ? '本机仓库' : '本地仓库',
              dataIndex: 'repo_path',
              ellipsis: true,
              render: (path: string | undefined, project: Project) => {
                const extraCount = project.repair_repos?.length || 0;
                if (!path && !extraCount) {
                  return <span className="project-unbound-pill">未绑定</span>;
                }
                const info = path ? shortenPath(path) : null;
                return (
                  <div className="project-repo-cell">
                    {info && path && (
                      <Tooltip title={path}>
                        <span className="project-repo-chip">
                          <FolderGit2 size={13} aria-hidden="true" />
                          <span className="project-repo-name">{info.base}</span>
                          <span className="project-repo-path">{info.display}</span>
                        </span>
                      </Tooltip>
                    )}
                    {saveRepairRepos && extraCount > 0 && (
                      <button
                        type="button"
                        className="project-extra-repos-btn"
                        onClick={() => setRepairProject(project)}
                      >
                        <Folders size={12} aria-hidden="true" />
                        <span>{path ? `+${extraCount} 个额外仓库` : `${extraCount} 个修复仓库`}</span>
                      </button>
                    )}
                  </div>
                );
              },
            },
            {
              hidden: !!chooseRepository,
              title: '修复分支',
              dataIndex: 'branch',
              width: 150,
              ellipsis: true,
              render: (branch?: string) => (branch ? <Tag color="processing" title={branch}>{branch}</Tag> : '—'),
            },
            {
              hidden: !!chooseRepository,
              title: '验证命令',
              dataIndex: 'test_command',
              width: 160,
              ellipsis: true,
              render: (command?: string) => command || '未配置',
            },
            {
              hidden: !!chooseRepository,
              title: '预览命令',
              dataIndex: 'preview_command',
              width: 160,
              ellipsis: true,
              render: (command?: string) => command || '未配置',
            },
            {
              hidden: !!chooseRepository,
              title: '开发入口',
              width: 240,
              render: (_: unknown, project: Project) =>
                project.repo_path && project.preview_port ? (
                  <ProjectDevelopment
                    projectId={project.project_id}
                    port={project.preview_port}
                  />
                ) : (
                  '配置固定入口端口后启用'
                ),
            },
            {
              title: '操作',
              width: isDesktop ? 236 : 140,
              align: isDesktop ? 'right' : 'left',
              render: (_: unknown, project: Project) => (
                <div className="project-row-actions">
                  <Button size="small" icon={<Pencil size={13} />} onClick={() => edit(project)}>
                    配置仓库
                  </Button>
                  {chooseRepository && saveRepairRepos && (
                    <Button size="small" icon={<Folders size={13} />} onClick={() => setRepairProject(project)}>
                      修复仓库
                    </Button>
                  )}
                  {project.repo_path && (
                    <Popconfirm
                      title={saveRepairRepos ? '解除主仓库绑定？' : '解除仓库绑定？'}
                      description={saveRepairRepos ? '云效 Bug 会保留在原项目中。' : 'Bug 保留，后续任务将不再使用此项目配置。'}
                      onConfirm={() => unbind(project)}
                      okText="解除绑定"
                      cancelText="取消"
                    >
                      <Tooltip title="解除仓库绑定">
                        <Button size="small" type="text" danger icon={<Unlink size={14} />} aria-label="解除绑定" />
                      </Tooltip>
                    </Popconfirm>
                  )}
                </div>
              ),
            },
          ]}
        />
      </section>

      <Modal
        title={editing ? `配置仓库 · ${editing.name}` : '添加项目'}
        open={open}
        onCancel={() => !saving && close()}
        onOk={() => form.submit()}
        confirmLoading={saving}
        okText="保存配置"
        cancelText="取消"
        destroyOnClose
      >
        <Form form={form} layout="vertical" onFinish={save}>
          <Form.Item
            name="project_id"
            label="云效项目 ID"
            rules={[{ required: true, whitespace: true, message: '请输入云效项目 ID' }]}
            extra="云效项目地址中 /project/ 后的项目 ID。"
          >
            <Input disabled={!!editing} />
          </Form.Item>
          <Form.Item name="name" label="项目名称" rules={[{ required: true, whitespace: true }]}>
            <Input />
          </Form.Item>
          <Form.Item
            name="repo_path"
            label="本地仓库路径"
            rules={[{ required: true, whitespace: true }]}
            extra={chooseRepository ? (
              <Button
                type="link"
                style={{ paddingInline: 0 }}
                onClick={async () => {
                  try {
                    const dir = await chooseRepository();
                    if (dir) {
                      resetBranches();
                      form.setFieldsValue({ repo_path: dir, branch: '' });
                    }
                  } catch (error) {
                    showError(error, '选择仓库失败');
                  }
                }}
              >
                选择本机仓库…
              </Button>
            ) : '填写后端所在机器上的 Git 仓库根目录绝对路径。'}
          >
            <Input
              readOnly={!!chooseRepository}
              placeholder="/Users/your-name/Code/project"
              onChange={() => {
                resetBranches();
                form.setFieldValue('branch', '');
              }}
              onBlur={(event) => {
                void loadBranches(event.target.value);
              }}
            />
          </Form.Item>
          {!chooseRepository && (
            <Form.Item
              label="修复基于的分支"
              htmlFor="project-branch"
              required
              extra={
                <>
                  <div>读取后端所在机器上的本地分支，也可直接填写 Git 引用。</div>
                  {branchStatus && (
                    <div
                      role={branchError ? 'alert' : 'status'}
                      style={branchError ? { color: 'var(--ft-sys-status-error-text)' } : undefined}
                    >
                      {branchStatus}
                    </div>
                  )}
                </>
              }
            >
              <Space.Compact style={{ width: '100%' }}>
                <Form.Item
                  name="branch"
                  noStyle
                  rules={[{ required: true, whitespace: true, message: '请选择分支或填写 Git 引用' }]}
                >
                  <AutoComplete<string>
                    style={{ flex: 1, minWidth: 0 }}
                    placeholder="搜索本地分支或填写 Git 引用"
                    allowClear
                    open={branchDropdownOpen}
                    filterOption={false}
                    options={
                      matchingBranches.length
                        ? matchingBranches.map((branch) => ({
                            value: branch,
                            label: (
                              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                                <span>{branch}</span>
                                {branch === branchData?.current_branch && <Tag>当前分支</Tag>}
                              </div>
                            ),
                          }))
                        : [{ value: '', disabled: true, label: branchStatus }]
                    }
                    onSearch={setBranchSearch}
                    onSelect={() => setBranchSearch('')}
                    onFocus={() => {
                      setBranchDropdownOpen(true);
                      void loadBranches(form.getFieldValue('repo_path') || '');
                    }}
                    onOpenChange={(visible) => {
                      setBranchDropdownOpen(visible);
                      if (!visible) setBranchSearch('');
                    }}
                  >
                    <Input id="project-branch" suffix={<ChevronDown aria-hidden />} />
                  </AutoComplete>
                </Form.Item>
                <Button
                  icon={<RotateCw />}
                  loading={branchesLoading}
                  disabled={!repoPath?.trim()}
                  title="刷新本地分支"
                  aria-label="刷新本地分支"
                  onClick={() => {
                    void loadBranches(form.getFieldValue('repo_path') || '', true);
                  }}
                />
              </Space.Compact>
            </Form.Item>
          )}
          {chooseRepository && (
            <p className="project-modal-hint">
              修复时直接使用项目当前本地分支，保留目录内已有依赖、环境与未提交改动。
            </p>
          )}
          {!chooseRepository && (
            <Form.Item
              name="test_command"
              label="验证命令"
              extra="在仓库根目录运行，例如 pnpm test。此处仅保存配置，不会执行命令。"
            >
              <Input placeholder="填写项目实际使用的测试或构建命令" />
            </Form.Item>
          )}
          {!chooseRepository && (
            <Form.Item
              name="preview_command"
              label="开发与验收启动命令"
              extra="原项目和修复工作树均使用此命令。保留 {port}，由系统分配内部端口；浏览器访问下面配置的固定入口。"
            >
              <Input placeholder="pnpm dev:test --host 127.0.0.1 --port {port} --strictPort" />
            </Form.Item>
          )}
          {!chooseRepository && (
            <>
              <Form.Item
                name="preview_port"
                label="固定入口端口"
                extra="填写原浏览器使用的端口，例如 3000。首次接入先停止占用该端口的原服务，再通过项目列表启动项目；之后预览只切换内容，原窗口刷新即可，地址和参数保持不变。留空则使用独立端口预览。"
              >
                <InputNumber
                  min={1}
                  max={65535}
                  precision={0}
                  placeholder="例如 3000"
                  style={{ width: '100%' }}
                />
              </Form.Item>
              <Form.Item
                name="preview_env_files"
                label="预览环境文件"
                extra="按需填写相对路径，例如 .env.local、frontend/.env.local。从本地仓库复制到工作树，仅复制被 Git 忽略的文件，已有文件不覆盖。"
              >
                <Select mode="tags" placeholder="输入路径后按回车，留空则不复制" />
              </Form.Item>
            </>
          )}
        </Form>
      </Modal>

      {repairProject && chooseRepository && saveRepairRepos && (
        <RepairRepositories
          project={repairProject}
          chooseRepository={chooseRepository}
          branches={service.branches}
          onCancel={() => setRepairProject(null)}
          onSave={async (repos) => {
            await saveRepairRepos(repairProject.project_id, repos);
            setRepairProject(null);
            message.success('修复仓库已保存');
            await load();
          }}
        />
      )}
    </div>
  );
}
