// Run against npm run dev -- --remote-debugging-port=9223.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const root = path.resolve(__dirname, '..');
const endpoint = 'http://127.0.0.1:9223';
let browser;
async function connect() {
  for (let i = 0; i < 60; i++) {
    try {
      browser = await chromium.connectOverCDP(endpoint);
      const page = browser.contexts()[0].pages().find(p => p.url().includes('/desktop.html'));
      if (page) {
        await page.waitForFunction(() => !!window.workbench);
        return page;
      }
      await browser.close();
    } catch {}
    await delay(200);
  }
  throw Error('Electron 开发窗口未启动');
}
async function edit(file, change, check, restored) {
  const original = await fs.readFile(file, 'utf8');
  try {
    await fs.writeFile(file, change(original));
    await check();
  } finally {
    await fs.writeFile(file, original);
    await restored();
  }
}
(async () => {
  let page = await connect();
  await page.getByRole('menuitem', { name: 'Agent 工位实况' }).click();
  await page.getByLabel('本机 Agent 检测结果').waitFor();
  await page.evaluate(() => { window.__hotUpdateProbe = 'preserved'; });
  await edit(path.resolve(root, '../frontend/src/desktop/station-board.css'),
    text => text + '\n.station-board { --hot-update-probe: ready; }\n',
    () => page.waitForFunction(() => getComputedStyle(document.querySelector('.station-board')).getPropertyValue('--hot-update-probe').trim() === 'ready'),
    () => page.waitForFunction(() => getComputedStyle(document.querySelector('.station-board')).getPropertyValue('--hot-update-probe').trim() === ''));
  await edit(path.resolve(root, '../frontend/src/desktop/StationBoard.tsx'),
    text => text.replace('>本机 Agent</span>', '>本机 Agent 热更新验证</span>'),
    () => page.getByText('本机 Agent 热更新验证', { exact: true }).waitFor(),
    () => page.getByText('本机 Agent', { exact: true }).waitFor());
  assert.equal(await page.evaluate(() => window.__hotUpdateProbe), 'preserved');
  for (const file of ['preload.cjs', 'worker.cjs', 'main.cjs']) {
    async function restarted() {
      await browser.close();
      await delay(1000);
      page = await connect();
      const snap = await page.evaluate(() => window.workbench.snapshot({}));
      assert.ok(Array.isArray(snap.sessions));
      assert.equal(await page.evaluate(() => window.__hotUpdateProbe), undefined);
      await page.evaluate(() => { window.__hotUpdateProbe = 'preserved'; });
    }
    await edit(path.join(root, file), text => text + '\n// Development reload probe.\n', restarted, restarted);
  }
  console.log('PASS CSS/React HMR preserves the renderer, main/preload/worker changes restart Electron with working IPC');
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => { await browser?.close(); });
