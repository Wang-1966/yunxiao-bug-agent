import { useEffect, useState } from 'react';
import { Alert, Button, Typography } from 'antd';
import type { RepositoryBranches } from '../services/projectService';

export type CurrentBranch = { repo: string; branch: string };

type Props = {
  repo?: string;
  disabled?: boolean;
  onBranch: (value: CurrentBranch | null) => void;
  branches: (repo: string) => Promise<RepositoryBranches>;
};

export function CurrentBranchInfo({ repo, disabled, onBranch, branches }: Props) {
  const [current, setCurrent] = useState<CurrentBranch | null>(null);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let live = true;
    onBranch(null); setCurrent(null); setError('');
    if (repo) {
      void branches(repo).then(result => {
        if (!live) return;
        if (!result.current_branch) throw Error('仓库处于分离 HEAD，请先在项目中切换到要修改的分支');
        const value = { repo, branch: result.current_branch };
        setCurrent(value); onBranch(value);
      }).catch(e => { if (live) setError(e instanceof Error ? e.message : String(e)); });
    }
    return () => { live = false; };
  }, [repo, revision, onBranch, branches]);
  return <section className="workspace-mode-picker" aria-label="项目当前分支">
    <p>直接在项目当前目录和当前分支修复，保留已有改动，由你管理提交。</p>
      {repo ? <>
        <Typography.Text copyable>{repo}</Typography.Text>
        <div>当前分支：<strong>{current?.repo === repo ? current.branch : error ? '无法读取' : '正在读取…'}</strong>
          <Button type="link" size="small" disabled={disabled} onClick={() => setRevision(value => value + 1)}>刷新分支</Button></div>
      </> : <p>先选择要修改的项目仓库。</p>}
      {error && <Alert type="error" message={error}/>}
  </section>;
}
