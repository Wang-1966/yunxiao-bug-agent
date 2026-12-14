// NODE_PATH=<playwright node_modules> node tests/theme.cjs (against Vite)
const assert = require('node:assert/strict');
const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch({ headless: true });
  const origin = process.env.TEST_URL || 'http://localhost:3001';
  const failures = [];
  const bug = { bug_id: 'DEMO-1', title: '示例：检查工作台视觉层级', priority: 'critical', status: 'analyzing', source_project: '方田云', source_status: '处理中' };
  const agents = [{ agent_id: 'demo-agent', name: '夜猫子修修', status: 'busy', current_stage: 'analyzing', progress: 25, logs: [], current_bug: bug }];
  async function checkBrandLogo(page) {
    const logo = page.locator('img.brand-symbol');
    await logo.waitFor({ state: 'visible' });
    const logoPath = await logo.evaluate(async (image) => {
      await image.decode();
      return new URL(image.currentSrc).pathname;
    });
    const faviconPath = await page.locator('link[rel="icon"][type="image/svg+xml"]').evaluate((link) => new URL(link.href).pathname);
    assert.equal(logoPath, faviconPath, 'Sidebar and browser use the same brand artwork');
  }
  async function open({ saved, savedAccent, dark = false, deniedStorage = false } = {}) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1050 }, colorScheme: dark ? 'dark' : 'light' });
    await context.addInitScript(({ saved, savedAccent, deniedStorage }) => {
      if (saved) localStorage.setItem('yunxiao_ui_theme_mode', saved);
      if (savedAccent) localStorage.setItem('yunxiao_ui_accent_color', savedAccent);
      if (deniedStorage) {
        Storage.prototype.getItem = () => { throw new Error('Storage unavailable'); };
        Storage.prototype.setItem = () => { throw new Error('Storage unavailable'); };
      }
    }, { saved, savedAccent, deniedStorage });
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    page.on('pageerror', (error) => failures.push(error.message));
    await page.route('**/api/**', (route) => {
      const path = new URL(route.request().url()).pathname;
      const data = path === '/api/agents' ? agents
        : path === '/api/bugs/stats/dashboard' ? { total: 24, critical: 3, resolved: 18 }
        : path === '/api/llm-config' ? {
          providers: [{ id: 'demo', name: '示例提供商', type: 'openai-compatible', base_url: 'https://example.com/v1', api_key: '', default_model: 'demo-model', available_models: ['demo-model'], enabled: true }],
          stage_config: Object.fromEntries(['analyze', 'propose', 'fix', 'verify'].map((stage) => [stage, { provider: 'demo', model: 'demo-model', temperature: 0.2, max_tokens: 8000 }])),
        }
        : path === '/api/bugs/DEMO-1/details' ? bug
        : path.endsWith('/supplement') ? { notes: '', images: [] }
        : path === '/api/bugs' ? { items: [bug], total: 1 }
        : path.includes('statuses') ? [] : {};
      return route.fulfill({ json: data });
    });
    await page.goto(origin);
    await page.locator('.topbar-location').getByText('仪表盘', { exact: true }).waitFor();
    assert.equal(await page.locator('.app-content h1').count(), 0, 'Page banner title is removed');
    await page.locator('.metric-value').filter({ hasText: '24' }).waitFor();
    await page.getByRole('button', { name: '展开侧栏', exact: true }).waitFor();
    assert.equal(await page.locator('.app-sidebar').evaluate((node) => node.getBoundingClientRect().width), 56, 'Sidebar is collapsed by default');
    await checkBrandLogo(page);
    await page.getByRole('button', { name: '展开侧栏', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('.app-sidebar').getBoundingClientRect().width === 240);
    return { context, page };
  }
  async function palette(page) {
    return page.evaluate(() => {
      const style = (selector) => getComputedStyle(document.querySelector(selector));
      return {
        mode: document.documentElement.dataset.theme,
        scheme: style('html').colorScheme,
        body: style('body').backgroundColor,
        card: style('.metric').backgroundColor,
        button: style('.ant-btn-primary').backgroundColor,
        buttonText: style('.ant-btn-primary').color,
        link: style('.bug-link').color,
        metricTransform: style('.metric').transform,
      };
    });
  }
  async function checkTopbar(page, gap) {
    const header = await page.locator('.app-topbar').boundingBox();
    const content = await page.locator('.app-content').boundingBox();
    assert.equal(header.height, 48, 'Topbar stays compact');
    if (page.viewportSize().width >= 768) {
      const brand = await page.locator('.brand-symbol').boundingBox();
      const breadcrumb = await page.locator('.topbar-location').boundingBox();
      assert(Math.abs(brand.y + brand.height / 2 - breadcrumb.y - breadcrumb.height / 2) <= 1, 'Brand icon and breadcrumb share the vertical center');
    }
    assert.equal(content.y - header.y - header.height, gap, 'Header and content have a distinct gap');
    assert(Math.abs(header.x + header.width - content.x - content.width) <= 1, 'Header and content share the right edge');
  }
  function rgb(color) {
    return color.startsWith('#')
      ? color.slice(1).match(/../g).map((pair) => parseInt(pair, 16))
      : color.match(/[\d.]+/g).slice(0, 3).map(Number);
  }
  function luminance(color) {
    return rgb(color).map((value) => {
      const channel = value / 255;
      return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    }).reduce((sum, value, i) => sum + value * [0.2126, 0.7152, 0.0722][i], 0);
  }
  function contrast(a, b) {
    const values = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (values[0] + 0.05) / (values[1] + 0.05);
  }
  function colorDistance(a, b) {
    const other = rgb(b);
    return Math.max(...rgb(a).map((value, i) => Math.abs(value - other[i])));
  }
  async function navigationColors(page) {
    // Palette tooltips cast a shadow over the sidebar sample near the footer.
    await page.mouse.move(4, 4);
    await page.locator('.ant-tooltip:visible').first().waitFor({ state: 'hidden' });
    const png = await page.screenshot({ scale: 'css' });
    return page.evaluate(async (base64) => {
      const image = new Image();
      image.src = 'data:image/png;base64,' + base64;
      await image.decode();
      const ctx = new OffscreenCanvas(image.width, image.height).getContext('2d', { willReadFrequently: true });
      ctx.drawImage(image, 0, 0);
      const pixel = (x, y) => `rgb(${ctx.getImageData(x, y, 1, 1).data.slice(0, 3).join(', ')})`;
      function text(selector) {
        ctx.fillStyle = getComputedStyle(document.querySelector(selector)).color;
        ctx.fillRect(0, 0, 1, 1);
        return pixel(0, 0);
      }
      const bounds = (selector) => document.querySelector(selector).getBoundingClientRect();
      const header = bounds('.app-topbar');
      const selected = bounds('.app-sidebar .ant-menu-item-selected');
      const breadcrumb = bounds('.app-topbar .breadcrumb-home');
      const content = bounds('.app-content');
      return {
        origin: pixel(3, 3), right: pixel(image.width * 0.65, 3), bottom: pixel(3, image.height * 0.65),
        sidebar: pixel(3, selected.y), topbar: pixel(header.x + 4, header.y + 4),
        content: pixel(content.x + content.width / 2, content.y + 4),
        selectedText: text('.ant-menu-item-selected .ant-menu-title-content'),
        selectedBg: pixel(selected.x + 5, selected.y + selected.height / 2),
        breadcrumbText: text('.breadcrumb-home'), breadcrumbBg: pixel(breadcrumb.x + 2, breadcrumb.y + breadcrumb.height / 2),
      };
    }, png.toString('base64'));
  }
  async function checkAccents(page) {
    const choices = [['blue', '天际蓝', '#2563eb'], ['clay', '陶土橙', '#b75235'], ['jade', '翡翠绿', '#187858'], ['violet', '鸢尾紫', '#7055bb'], ['rose', '玫瑰红', '#b34166']];
    await page.emulateMedia({ reducedMotion: 'reduce' });
    for (const [mode, label] of [['light', '浅色'], ['dark', '深色']]) {
      await page.locator('.sidebar-theme-switcher').getByText(label, { exact: true }).click();
      const palettes = [];
      for (const [id, name, primary] of choices) {
        await page.getByRole('button', { name, exact: true }).click();
        const expected = `rgb(${rgb(primary).join(', ')})`;
        await page.waitForFunction((color) => getComputedStyle(document.querySelector('.ant-btn-primary')).backgroundColor === color, expected);
        assert.equal(await page.evaluate(() => document.documentElement.dataset.accent), id);
        assert.equal(await page.getByRole('button', { name, exact: true }).getAttribute('aria-pressed'), 'true');
        const colors = await page.evaluate(() => {
          const root = getComputedStyle(document.documentElement);
          const token = (key) => root.getPropertyValue(`--ft-${key}`).trim();
          return {
            actions: ['bg', 'hover-bg', 'active-bg'].map((state) => token(`comp-button-primary-${state}`)),
            text: token('sys-text-on-accent'), link: token('sys-accent-strong'), surface: token('sys-surface-raised'),
            info: token('sys-status-info'), error: token('sys-status-error-text'), neutral: token('sys-surface-subtle'),
          };
        });
        colors.actions.forEach((background) => assert(contrast(background, colors.text) >= 4.5, `${name} ${mode} button contrast`));
        assert(contrast(colors.link, colors.surface) >= 4.5, `${name} ${mode} link contrast`);
        const nav = await navigationColors(page);
        palettes.push(nav);
        for (const edge of ['right', 'bottom']) {
          assert(colorDistance(nav.origin, colors.neutral) > colorDistance(nav[edge], colors.neutral) + 4,
            `${name} ${mode} shell tint fades from the upper left toward the ${edge}`);
          assert(colorDistance(nav[edge], colors.neutral) <= 2, `${name} ${mode} ${edge} edge reaches neutral`);
        }
        assert.notEqual(nav.sidebar, nav.content, `${name} ${mode} sidebar is distinct from content`);
        assert.notEqual(nav.topbar, nav.content, `${name} ${mode} topbar is distinct from content`);
        assert(contrast(nav.selectedText, nav.selectedBg) >= 4.5, `${name} ${mode} selected navigation text contrast`);
        assert(contrast(nav.breadcrumbText, nav.breadcrumbBg) >= 4.5, `${name} ${mode} breadcrumb link contrast`);
        await checkBrandLogo(page);
        assert.equal(colors.info, '#539af8', 'Information status keeps its semantic color');
        assert.equal(colors.error, mode === 'light' ? '#dc2626' : '#fca5a5', 'Error status is independent of the accent');
      }
      for (const surface of ['sidebar', 'topbar']) {
        assert.equal(new Set(palettes.map(p => p[surface])).size, choices.length, `${mode} ${surface} follows all five accents`);
      }
      assert.equal(new Set(palettes.map(p => p.content)).size, 1, `${mode} content stays neutral across accents`);
    }
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.reload();
    await page.locator('.metric-value').filter({ hasText: '24' }).waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.dataset.accent), 'rose', 'Accent persists across reload');
    if (process.env.SCREENSHOT_DIR) await page.screenshot({ animations: 'disabled', path: `${process.env.SCREENSHOT_DIR}/accent-rose.png` });
    await page.getByRole('button', { name: '陶土橙', exact: true }).click();
    await page.locator('.sidebar-theme-switcher').getByText('浅色', { exact: true }).click();
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.metric')).backgroundColor === 'rgb(255, 255, 255)');
    if (process.env.SCREENSHOT_DIR) await page.screenshot({ animations: 'disabled', path: `${process.env.SCREENSHOT_DIR}/accent-clay.png` });
    await page.emulateMedia({ contrast: 'more' });
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.ant-btn-primary')).backgroundColor === 'rgb(164, 71, 43)');
    await page.emulateMedia({ forcedColors: 'active' });
    assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--ft-brand').trim()), 'Highlight', 'Forced colors override a custom palette');
    await page.emulateMedia({ contrast: 'no-preference', forcedColors: 'none' });
    await page.locator('.sidebar-theme-switcher').getByText('跟随系统', { exact: true }).click();
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.bug-link')).color === 'rgb(242, 182, 158)');
    await page.emulateMedia({ colorScheme: 'light' });
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.bug-link')).color === 'rgb(164, 71, 43)');
    assert.equal(await page.evaluate(() => document.documentElement.dataset.accent), 'clay', 'System appearance does not reset the accent');
    await page.getByRole('button', { name: '天际蓝', exact: true }).click();
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.ant-btn-primary')).backgroundColor === 'rgb(37, 99, 235)');
  }
  try {
    for (const [saved, mode] of [['warm', 'light'], ['arcade', 'light'], ['cyber', 'dark'], ['unknown', 'system']]) {
      const { context, page } = await open({ saved });
      assert.equal((await palette(page)).mode, mode, `Legacy theme ${saved}`);
      await context.close();
    }
    const invalidAccent = await open({ savedAccent: 'invalid-color' });
    assert.equal(await invalidAccent.page.evaluate(() => document.documentElement.dataset.accent), 'blue', 'Unknown saved accents fall back to blue');
    await invalidAccent.context.close();
    const { context, page } = await open();
    await checkTopbar(page, 6);
    assert.deepEqual(await palette(page), {
      mode: 'system', scheme: 'light', body: 'rgb(242, 243, 245)', card: 'rgb(255, 255, 255)',
      button: 'rgb(37, 99, 235)', buttonText: 'rgb(255, 255, 255)', link: 'rgb(29, 95, 196)', metricTransform: 'none',
    });
    await checkAccents(page);
    assert.equal(await page.locator('.app-topbar .ant-segmented').count(), 0, 'Theme controls move out of the topbar');
    assert.equal(await page.locator('.app-sidebar .sidebar-theme-switcher').count(), 1, 'Expanded sidebar contains the theme switcher');
    await page.getByRole('button', { name: '收起侧栏', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('.app-sidebar').getBoundingClientRect().width === 56);
    const rail = await page.locator('.app-sidebar').boundingBox();
    const item = await page.locator('.app-sidebar .ant-menu-item-selected').boundingBox();
    assert.deepEqual([item.width, item.height], [42, 42], 'Collapsed navigation has a 42px click target');
    assert(Math.abs(item.x + item.width / 2 - (rail.x + rail.width / 2)) <= 1, 'Collapsed navigation stays centered');
    await checkTopbar(page, 6);
    assert.equal(await page.locator('.brand-copy').count(), 0, 'Collapsed sidebar displays only the brand icon');
    assert.equal(await page.locator('.ant-menu-title-content').first().evaluate((node) => getComputedStyle(node).display), 'none', 'Collapsed navigation hides labels');
    await page.getByRole('menuitem', { name: 'Bug 悬赏榜', exact: true }).click();
    await page.locator('.breadcrumb-current').getByText('Bug 悬赏榜', { exact: true }).waitFor();
    await page.locator('.breadcrumb-home').click();
    await page.locator('.metric-value').filter({ hasText: '24' }).waitFor();
    await page.reload();
    await page.getByRole('button', { name: '展开侧栏', exact: true }).waitFor();
    await page.waitForFunction(() => document.querySelector('.app-sidebar').getBoundingClientRect().width === 56);
    await page.getByRole('button', { name: /切换界面主题，当前/ }).click();
    await page.getByRole('menuitem', { name: '深色', exact: true }).click();
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.metric')).backgroundColor === 'rgb(32, 36, 43)');
    if (process.env.SCREENSHOT_DIR) await page.screenshot({ animations: 'disabled', path: `${process.env.SCREENSHOT_DIR}/sidebar-collapsed.png` });
    await page.getByRole('button', { name: /切换主题色，当前/ }).click();
    await page.getByRole('menuitem', { name: '陶土橙', exact: true }).click();
    assert.equal(await page.evaluate(() => document.documentElement.dataset.accent), 'clay', 'Collapsed sidebar can switch accents');
    await page.getByRole('button', { name: /切换主题色，当前/ }).click();
    await page.getByRole('menuitem', { name: '天际蓝', exact: true }).click();
    await page.getByRole('button', { name: '展开侧栏', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('.app-sidebar').getBoundingClientRect().width === 240);
    await page.locator('.sidebar-theme-switcher').getByText('跟随系统', { exact: true }).click();
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.metric')).backgroundColor === 'rgb(32, 36, 43)');
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.ant-btn-primary')).backgroundColor === 'rgb(37, 99, 235)');
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.bug-link')).color === 'rgb(147, 197, 253)');
    if (process.env.SCREENSHOT_DIR) await page.screenshot({ animations: 'disabled', path: `${process.env.SCREENSHOT_DIR}/fangtian-dark.png` });
    await page.locator('.sidebar-theme-switcher').getByText('浅色', { exact: true }).click();
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.metric')).backgroundColor === 'rgb(255, 255, 255)');
    await page.reload();
    await page.locator('.metric-value').filter({ hasText: '24' }).waitFor();
    assert.equal((await palette(page)).mode, 'light', 'Theme persists across reload');
    if (process.env.SCREENSHOT_DIR) await page.screenshot({ animations: 'disabled', path: `${process.env.SCREENSHOT_DIR}/fangtian-light.png` });
    await page.locator('.sidebar-theme-switcher').getByText('深色', { exact: true }).click();
    await page.emulateMedia({ colorScheme: 'light' });
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.metric')).backgroundColor === 'rgb(32, 36, 43)');
    await page.emulateMedia({ contrast: 'more' });
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.ant-btn-primary')).backgroundColor === 'rgb(29, 78, 216)');
    await page.emulateMedia({ contrast: 'no-preference', reducedMotion: 'reduce' });
    await page.waitForFunction(() => { const node = document.querySelector('.agent-avatar-frame'); return node && getComputedStyle(node).animationName === 'none'; });
    await page.emulateMedia({ forcedColors: 'active' });
    assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--ft-comp-button-primary-bg').trim()), 'Highlight');
    await page.emulateMedia({ forcedColors: 'none' });
    await page.mouse.move(0, 0);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForFunction(() => document.documentElement.scrollWidth <= innerWidth);
    await checkTopbar(page, 8);
    assert.equal(await page.getByRole('button', { name: '收起侧栏', exact: true }).isVisible(), false, 'Mobile navigation stays expanded');
    assert(await page.getByRole('button', { name: /切换界面主题，当前/ }).isVisible(), 'Mobile sidebar retains theme access');
    const overflow = await page.evaluate(() => [...document.querySelectorAll('body *')].filter((node) => node.getBoundingClientRect().right > innerWidth + 1).map((node) => ({ tag: node.tagName, class: node.className.baseVal ?? node.className, right: node.getBoundingClientRect().right, width: node.clientWidth })).slice(0, 15));
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `Mobile overflow: ${JSON.stringify(overflow)}`);
    assert(await page.locator('.app-content').evaluate((node) => node.scrollWidth <= node.clientWidth), 'Compact workstation fits the mobile content pane');
    assert(await page.locator('.ant-menu-item').first().evaluate((node) => node.clientWidth < 200), 'Mobile navigation items stay compact');
    await page.mouse.move(0, 0);
    if (process.env.SCREENSHOT_DIR) await page.screenshot({ animations: 'disabled', path: `${process.env.SCREENSHOT_DIR}/fangtian-mobile.png` });
    await page.goto(`${origin}/bugs/DEMO-1`);
    await page.locator('.breadcrumb-current').getByText('Bug 详情与补充', { exact: true }).waitFor();
    const breadcrumb = await page.locator('.topbar-location').boundingBox();
    const topbar = await page.locator('.app-topbar').boundingBox();
    assert(breadcrumb.y >= topbar.y && breadcrumb.y + breadcrumb.height <= topbar.y + topbar.height, 'Nested breadcrumbs fit the mobile topbar');
    await page.locator('.breadcrumb-parent').click();
    await page.locator('.filter-toolbar').waitFor();
    await page.setViewportSize({ width: 1440, height: 1050 });
    await page.goto(`${origin}/llm-config`);
    await page.getByRole('button', { name: '添加提供商' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.waitFor();
    assert.equal(await dialog.locator('.ant-modal-content').evaluate((node) => getComputedStyle(node).backgroundColor), 'rgb(37, 42, 51)', 'Modal uses the floating dark surface');
    await page.getByRole('button', { name: '获取模型列表' }).click();
    await page.getByText('请先填写 Base URL', { exact: true }).waitFor();
    assert.equal(await page.locator('.ant-message-notice-content').evaluate((node) => getComputedStyle(node).backgroundColor), 'rgb(45, 51, 64)', 'Static Toast uses the shared dark theme');
    if (process.env.SCREENSHOT_DIR) await page.screenshot({ animations: 'disabled', path: `${process.env.SCREENSHOT_DIR}/fangtian-modal.png` });
    await dialog.getByRole('button', { name: /取.*消/ }).click();
    await dialog.waitFor({ state: 'hidden' });
    await context.close();
    const blocked = await open({ deniedStorage: true });
    await blocked.page.locator('.sidebar-theme-switcher').getByText('深色', { exact: true }).click();
    assert.equal((await palette(blocked.page)).mode, 'dark', 'Theme works without localStorage');
    await blocked.page.getByRole('button', { name: '陶土橙', exact: true }).click();
    assert.equal(await blocked.page.evaluate(() => document.documentElement.dataset.accent), 'clay', 'Accent works without localStorage');
    await blocked.context.close();
    assert.deepEqual(failures, [], 'No browser runtime errors');
    console.log('Theme: legacy migration, system updates, explicit overrides, persistence, storage fallback, contrast, forced colors, reduced motion, mobile layout, configuration modal, static Toast, sidebar collapse, icon navigation, sidebar persistence, compact theme menu, accent palettes, contrast, accent persistence passed');
  } finally {
    await browser.close();
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
