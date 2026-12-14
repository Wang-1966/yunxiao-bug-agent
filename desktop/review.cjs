const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const execute = promisify(execFile);
function git(cwd, args, env = {}) {
  return execute('git', ['-c', 'core.hooksPath=/dev/null', ...args], {
    cwd, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...env },
    timeout: 60000, maxBuffer: 16 * 1024 * 1024,
  }).then(result => result.stdout.trimEnd());
}
// A private index includes untracked files without changing the user's staging area.
async function review(s) {
  const temp = await mkdtemp(path.join(tmpdir(), 'yx-review-'));
  try {
    const env = { GIT_INDEX_FILE: path.join(temp, 'index') };
    const head = await git(s.cwd, ['rev-parse', 'HEAD']);
    await git(s.cwd, ['read-tree', head], env);
    await git(s.cwd, ['add', '-A'], env);
    const tree = await git(s.cwd, ['write-tree'], env);
    const taskRef = await git(s.cwd, ['symbolic-ref', 'HEAD']);
    const target = await git(s.repo, ['rev-parse', 'refs/heads/' + s.branch]);
    const baseTree = await git(s.cwd, ['rev-parse', s.base + '^{tree}']);
    return { id: s.id, branch: s.branch, head, tree, target, taskRef,
      changed: tree !== baseTree,
      diff: await git(s.cwd, ['diff', '--no-ext-diff', '--no-textconv', s.base, tree]),
      files: await git(s.cwd, ['diff', '--stat', s.base, tree]),
    };
  } finally { await rm(temp, { recursive: true, force: true }); }
}
async function mergeReviewed(s, expected) {
  if (s.workspaceMode === 'direct') throw Error('直接修改模式无需合并');
  const current = await review(s);
  if (!expected || ['id', 'head', 'tree', 'target', 'branch', 'taskRef'].some(key => current[key] !== expected[key]))
    throw Error('代码或目标分支已变化，请重新查看差异并确认');
  if (!current.changed) throw Error('没有待合并改动');
  if (await git(s.repo, ['branch', '--show-current']) !== s.branch || await git(s.repo, ['status', '--porcelain']))
    throw Error('请将目标仓库切换到修复分支并保留干净工作区后重试');
  // Build the exact reviewed candidate before touching either branch. No hooks or tests run.
  let candidate = current.head;
  if (current.tree !== await git(s.cwd, ['rev-parse', 'HEAD^{tree}']))
    candidate = await git(s.cwd, ['commit-tree', current.tree, '-p', current.head, '-m', 'fix: ' + s.title]);
  try {
    await git(s.repo, ['merge-tree', '--write-tree', current.target, candidate]);
  } catch (error) {
    throw Error('无法自动合并，请交由本地 Agent 处理后重新确认。\n' + (error.stdout || error.stderr || error.message));
  }
  const latest = await review(s);
  if (['head', 'tree', 'target', 'taskRef'].some(key => latest[key] !== current[key]))
    throw Error('合并前代码已变化，请重新查看差异并确认');
  if (await git(s.repo, ['branch', '--show-current']) !== s.branch || await git(s.repo, ['status', '--porcelain']))
    throw Error('目标工作区已变化，请重新确认');
  if (candidate !== current.head) {
    await git(s.cwd, ['update-ref', 'HEAD', candidate, current.head]);
    await git(s.cwd, ['reset', '--mixed', candidate]);
  }
  await git(s.repo, ['merge', '--no-edit', candidate]);
  return candidate;
}
module.exports = { review, mergeReviewed };
