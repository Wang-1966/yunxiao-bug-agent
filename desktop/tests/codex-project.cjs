const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { codexProject } = require('../cli.cjs');

test('按真实仓库路径查找 Codex 项目，翻页并复用已有项目', async t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'yx-codex-project-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const repo = path.join(root, 'repo');
  fs.mkdirSync(repo);
  const alias = path.join(root, 'alias');
  fs.symlinkSync(repo, alias);
  const calls = [];
  const cli = { async request(method, params) {
    calls.push({ method, params });
    assert.equal(method, 'project/list');
    return params.cursor === null
      ? { data: [{ id: 'wrong-name-match', name: 'repo', roots: [{ path: root }] }], nextCursor: 'page-2' }
      : { data: [{ id: 'native-project', roots: [{ path: '/missing/repo' }, { path: alias }] }] };
  } };
  assert.equal(await codexProject(cli, repo), 'native-project');
  assert.deepEqual(calls.map(call => call.params.cursor), [null, 'page-2']);
});

test('未匹配时通过 app-server 幂等创建项目，不使用云效项目 ID', async t => {
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'yx-codex-create-')));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  const creates = [];
  const cli = { async request(method, params) {
    if (method === 'project/list') return { data: [], nextCursor: null };
    assert.equal(method, 'project/create');
    creates.push(params);
    return { project: { id: 'created-project' } };
  } };
  assert.equal(await codexProject(cli, repo), 'created-project');
  assert.equal(await codexProject(cli, repo), 'created-project');
  assert.deepEqual(creates[0], {
    idempotencyKey: 'yunxiao-repository:' + repo,
    name: path.basename(repo), roots: [{ path: repo }],
  });
  assert.deepEqual(creates[0], creates[1]);
  await assert.rejects(codexProject({ request: async () => { throw Error('project/list unavailable'); } }, repo), /unavailable/);
});
