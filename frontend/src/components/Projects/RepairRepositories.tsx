import { useState } from 'react';
import { Button, Form, Input, Modal, Tag, message } from 'antd';
import { FolderPlus, Trash2 } from 'lucide-react';
import { GitIcon } from '../Shared/GitIcon';
import type { Project, RepairRepository, RepositoryBranches } from '../../services/projectService';
import './repair-repositories.css';

interface Props {
  project: Project;
  chooseRepository: () => Promise<string | null>;
  branches: (path: string) => Promise<RepositoryBranches>;
  onCancel: () => void;
  onSave: (repos: RepairRepository[]) => Promise<void>;
}

export default function RepairRepositories({ project, chooseRepository, branches, onCancel, onSave }: Props) {
  const [form] = Form.useForm<{ repos: RepairRepository[] }>();
  const [choosing, setChoosing] = useState(false);
  const [saving, setSaving] = useState(false);
  const busy = choosing || saving;

  const addRepository = async (add: (repo: RepairRepository) => void) => {
    setChoosing(true);
    try {
      const dir = await chooseRepository();
      if (!dir) return;
      const data = await branches(dir);
      const path = data.repo_path;
      const existing = form.getFieldValue('repos') as RepairRepository[];
      if (project.repo_path === path || existing.some(repo => repo.repo_path === path)) {
        message.info('这个仓库已经关联到当前项目');
        return;
      }
      if (!data.branches.length) throw new Error('这个仓库没有本地分支，请先创建分支并提交代码');
      add({
        name: path.split(/[\\/]/).filter(Boolean).pop() || path,
        repo_path: path,
        branch: data.current_branch || (data.branches.length === 1 ? data.branches[0] : ''),
        test_command: '',
        preview_command: '',
      });
    } catch (error) {
      message.error(error instanceof Error ? error.message : '读取仓库失败，请重新选择');
    } finally {
      setChoosing(false);
    }
  };

  const save = async ({ repos }: { repos: RepairRepository[] }) => {
    setSaving(true);
    try {
      await onSave(repos.map(repo => ({
        ...repo, name: repo.name.trim(), test_command: repo.test_command.trim(),
        preview_command: repo.preview_command || '',
      })));
    } catch (error) {
      message.error(error instanceof Error ? error.message : '保存修复仓库失败，请重试');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open width={700} title={`修复仓库 · ${project.name}`}
      onCancel={() => !busy && onCancel()} onOk={() => form.submit()}
      confirmLoading={saving} okButtonProps={{ disabled: choosing }} cancelButtonProps={{ disabled: busy }}
      okText="保存修复仓库" cancelText="取消"
    >
      <div className="repair-repositories-body">
        <p className="repair-repositories-intro">关联多个仓库后，修复 Bug 时需要先选择目标仓库。</p>
        {project.repo_path && (
          <div className="repair-repositories-primary">
            <GitIcon />
            <Tag>主仓库</Tag>
            <code>{project.repo_path}</code>
            <span>使用当前分支</span>
          </div>
        )}
        <Form form={form} layout="vertical" disabled={busy} initialValues={{ repos: project.repair_repos || [] }} onFinish={save}>
          <Form.List name="repos">
            {(fields, { add, remove }) => (
              <>
                {fields.map(field => {
                  const path = form.getFieldValue(['repos', field.name, 'repo_path']) as string;
                  return (
                    <section className="repair-repositories-item" key={field.key}>
                      <header>
                        <GitIcon />
                        <code>{path}</code>
                        <Button type="text" danger size="small" icon={<Trash2 size={14} />} onClick={() => remove(field.name)}
                          aria-label={`移除仓库 ${path}`}>移除</Button>
                      </header>
                      <Form.Item name={[field.name, 'repo_path']} hidden><Input /></Form.Item>
                      <div className="repair-repositories-fields">
                        <Form.Item name={[field.name, 'name']} label="仓库名称"
                          rules={[{ required: true, whitespace: true, message: '请输入仓库名称' }]}>
                          <Input placeholder="例如：老师端 PAD" />
                        </Form.Item>
                        <p>直接在仓库当前分支修复。</p>
                      </div>
                    </section>
                  );
                })}
                <Button block type="dashed" icon={<FolderPlus size={16} />} loading={choosing}
                  onClick={() => void addRepository(add)}>添加仓库</Button>
              </>
            )}
          </Form.List>
        </Form>
      </div>
    </Modal>
  );
}
