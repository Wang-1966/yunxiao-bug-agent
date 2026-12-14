const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, writeFileSync, readFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { review, mergeReviewed } = require('../review.cjs');
function fixture(t) {
  const repo = mkdtempSync(path.join(tmpdir(), 'yx-merge-'));
  const cwd = repo + '-task';
  const git = (dir, ...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore','pipe','pipe'] }).trim();
  t.after(() => { rmSync(cwd, { recursive:true, force:true }); rmSync(repo, { recursive:true, force:true }); });
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'user.name', 'Fixture'); git(repo, 'config', 'user.email', 'fixture@example.com');
  writeFileSync(path.join(repo, 'base.txt'), 'base\n');
  git(repo, 'add', '.'); git(repo, 'commit', '-qm', 'base');
  const base = git(repo, 'rev-parse', 'HEAD');
  git(repo, 'worktree', 'add', '-qb', 'task', cwd, base);
  return { s: { id:'task', repo, cwd, base, branch:'main', title:'test' }, git };
}
test('review includes untracked contents without changing staging, merges only after confirmation', async t => {
  const {s,git} = fixture(t);
  writeFileSync(path.join(s.cwd,'base.txt'),'staged\n'); git(s.cwd,'add','.');
  writeFileSync(path.join(s.cwd,'base.txt'),'latest\n'); writeFileSync(path.join(s.cwd,'new.txt'),'new content\n');
  const staged = git(s.cwd,'diff','--cached');
  const r = await review(s);
  assert.match(r.diff,/new content/); assert.match(r.diff,/latest/);
  assert.equal(git(s.cwd,'diff','--cached'), staged); assert.equal(git(s.repo,'rev-parse','HEAD'),s.base);
  await mergeReviewed(s,r);
  assert.equal(readFileSync(path.join(s.repo,'new.txt'),'utf8'),'new content\n');
  assert.equal(git(s.cwd,'status','--porcelain'),'');
});
test('changed source or target invalidates confirmation', async t => {
  const {s,git} = fixture(t); writeFileSync(path.join(s.cwd,'new.txt'),'first');
  const r = await review(s); writeFileSync(path.join(s.cwd,'new.txt'),'second');
  await assert.rejects(mergeReviewed(s,r),/已变化/);
  const r2 = await review(s); git(s.repo,'commit','--allow-empty','-qm','advance');
  await assert.rejects(mergeReviewed(s,r2),/已变化/);
  assert.equal(git(s.cwd,'rev-parse','HEAD'),s.base);
});
test('advanced target merges cleanly without executing hooks', async t => {
  const {s,git} = fixture(t); writeFileSync(path.join(s.cwd,'new.txt'),'task');
  writeFileSync(path.join(s.repo,'other.txt'),'other'); git(s.repo,'add','.'); git(s.repo,'commit','-qm','advance');
  writeFileSync(path.join(s.repo,'.git/hooks/pre-merge-commit'),'#!/bin/sh\nexit 1\n',{mode:0o755});
  writeFileSync(path.join(s.repo,'.git/hooks/pre-commit'),'#!/bin/sh\nexit 1\n',{mode:0o755});
  await mergeReviewed(s,await review(s));
  assert.equal(readFileSync(path.join(s.repo,'new.txt'),'utf8'),'task');
  assert.equal(readFileSync(path.join(s.repo,'other.txt'),'utf8'),'other');
});
test('conflicts preserve both branches and the uncommitted task', async t => {
  const {s,git} = fixture(t); writeFileSync(path.join(s.cwd,'base.txt'),'task\n');
  writeFileSync(path.join(s.repo,'base.txt'),'target\n'); git(s.repo,'add','.'); git(s.repo,'commit','-qm','advance');
  const target=git(s.repo,'rev-parse','HEAD');
  await assert.rejects(mergeReviewed(s,await review(s)),/无法自动合并/);
  assert.equal(git(s.repo,'rev-parse','HEAD'),target); assert.equal(git(s.repo,'status','--porcelain'),'');
  assert.equal(git(s.cwd,'rev-parse','HEAD'),s.base);
  assert.equal(readFileSync(path.join(s.cwd,'base.txt'),'utf8'),'task\n');
});
