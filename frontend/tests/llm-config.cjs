// Run against Vite: NODE_PATH=<playwright node_modules> node tests/llm-config.cjs
const assert = require('node:assert/strict');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

(async () => {
  const browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1200 } });
    page.setDefaultTimeout(10000);
    const providers = [
      { id: 'a', name: 'Provider A', default_model: 'a-default', available_models: ['a-default', 'a-other'] },
      { id: 'b', name: 'Provider B', default_model: 'b-default', available_models: ['b-other'] },
      { id: 'c', name: 'Provider C', default_model: '', available_models: ['c-first'] },
    ].map((provider) => ({ ...provider, type: 'openai-compatible', base_url: 'https://example.com/v1', api_key: '', enabled: true }));
    let config = {
      providers, default_provider: 'a', default_model: 'legacy-custom', use_stage_config: true,
      response_style: 'detailed',
      stage_config: Object.fromEntries(['analyze', 'propose', 'fix', 'verify'].map((stage) => [stage, {
        provider: 'a', model: 'a-other', temperature: 0.2, max_tokens: 8000,
      }])),
    };
    let saved;
    await page.route('**/api/**', async (route) => {
      if (new URL(route.request().url()).pathname === '/api/llm-config') {
        if (route.request().method() === 'PUT') {
          saved = route.request().postDataJSON();
          config = { ...config, ...saved };
        }
        await route.fulfill({ json: config });
      } else {
        await route.fulfill({ json: {} });
      }
    });
    await page.goto(process.env.TEST_URL || 'http://localhost:3001/llm-config');
    const defaultModel = page.locator('#default_model');
    await defaultModel.waitFor();
    assert.equal(await defaultModel.inputValue(), 'legacy-custom');

    async function chooseProvider(selector, name) {
      await page.locator('.ant-select').filter({ has: page.locator(selector) }).click();
      await page.locator('.ant-select-dropdown').filter({ has: page.locator(`${selector}_list`) })
        .locator('.ant-select-item-option-content').getByText(name, { exact: true }).click();
    }
    async function chooseModel(input, name) {
      await input.fill('');
      await input.click();
      await page.locator('.ant-select-dropdown').filter({ has: page.locator(`#${await input.getAttribute('id')}_list`) })
        .locator('.ant-select-item-option-content').getByText(name, { exact: true }).click();
      assert.equal(await input.inputValue(), name);
    }

    await chooseProvider('#default_provider', 'Provider B');
    assert.equal(await defaultModel.inputValue(), 'b-default');
    await chooseModel(defaultModel, 'b-other');
    await defaultModel.fill('custom-model');
    await page.locator('button[type="submit"]').filter({ hasText: '保存配置' }).click();
    await page.getByText('配置保存成功', { exact: true }).waitFor();
    assert.equal(saved.default_model, 'custom-model');
    assert.equal(saved.default_provider, 'b');
    assert.equal(saved.use_stage_config, false);
    await page.reload();
    await defaultModel.waitFor();
    assert.equal(await defaultModel.inputValue(), 'custom-model');
    await page.getByLabel('本地 Codex', { exact: true }).check();
    const savedEngine = page.waitForResponse((response) => response.url().endsWith('/api/llm-config') && response.request().method() === 'PUT');
    await page.getByRole('button', { name: '保存配置', exact: true }).click();
    await savedEngine;
    await page.getByText('配置保存成功', { exact: true }).last().waitFor();
    assert.equal(saved.engine, 'codex');
    const agent = 'agent-test';
    await page.route(/\/api\/agents\/agent-test(?:\/|$)/, async (route) => {
      const url = new URL(route.request().url());
      const json = url.pathname.endsWith('/conversation')
        ? { engine: 'codex', status: 'paused', can_send: true, messages: [{ id: 1, agent_id: agent, role: 'assistant', text: '已找到根因', created_at: '2026-12-04 08:00:00', images: [] }] }
        : url.pathname.endsWith('/transcript')
          ? { entries: url.searchParams.get('after') === '0' ? [{ id: 1, level: 'info', message: '源码操作 Codex（run_command）：git status', created_at: '2026-12-04 07:59:00' }] : [], live: null }
          : { agent_id: agent, engine: 'codex', name: '修复助手', status: 'paused', current_stage: 'waiting_for_reply', logs: [] };
      await route.fulfill({ json });
    });
    await page.goto(new URL('/agents/agent-test', page.url()).href);
    await page.getByText('已找到根因', { exact: true }).waitFor();
    await page.locator('.transcript-tool-group summary').click();
    await page.getByText('源码操作 Codex（run_command）：git status', { exact: true }).waitFor();
    await page.getByText('本地 Codex · 回复将进入同一个会话').waitFor();
    console.log('PASS: executor selection, save/reload, Codex chat timeline and command details');
  } finally {
    await browser.close();
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
