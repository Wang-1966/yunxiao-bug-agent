// NODE_PATH=<playwright node_modules> node frontend/tests/bug-table-layout.cjs
const assert = require('node:assert/strict');
const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    let count = 30;
    await page.route('**/api/**', (route) => {
      const path = new URL(route.request().url()).pathname;
      return route.fulfill({ json: path === '/api/bugs' ? {
        items: Array.from({ length: count }, (_, i) => ({
          bug_id: `LAYOUT-${i}`, title: `表格自适应高度回归 ${i} ${'较长标题'.repeat(i % 4)}`,
          priority: 'normal', status: 'pending', source: 'manual',
        })), total: count,
      } : path.includes('statuses') ? [] : {} });
    });
    async function check(width, height, rows) {
      count = rows;
      await page.setViewportSize({ width, height });
      await page.goto(`${process.env.TEST_URL || 'http://localhost:3001'}/bugs`);
      await page.locator(rows ? '.ant-table-row' : '.ant-empty').first().waitFor();
      await page.waitForFunction(() => !document.querySelector('.ant-spin-spinning'));
      const metrics = await page.evaluate(() => {
        const content = document.querySelector('.app-content');
        const body = document.querySelector('.ant-table-body');
        const table = document.querySelector('.ant-table-wrapper');
        const pagination = document.querySelector('.ant-pagination');
        const bottom = (node) => node.getBoundingClientRect().bottom;
        return {
          outerHeight: content.clientHeight, outerScroll: content.scrollHeight,
          bodyHeight: body.clientHeight, bodyScroll: body.scrollHeight,
          bottom: bottom(content), tableBottom: bottom(table),
          paginationBottom: pagination && bottom(pagination),
          spare: bottom(content) - bottom(table),
        };
      });
      assert(metrics.outerScroll <= metrics.outerHeight + 1, 'Table must not overflow its outer container');
      assert(metrics.tableBottom <= metrics.bottom, 'Table stays within the workspace');
      assert(!metrics.paginationBottom || metrics.paginationBottom <= metrics.bottom, 'Pagination stays visible');
      if (rows > 10) {
        assert(metrics.bodyHeight > 0 && metrics.bodyScroll > metrics.bodyHeight, 'Long table scrolls internally');
        const headerBefore = await page.locator('.ant-table-header').boundingBox();
        assert(await page.locator('.ant-table-body').evaluate((node) => {
          node.scrollTop = 150;
          return node.scrollTop > 0;
        }), 'Table body can scroll');
        assert.deepEqual(await page.locator('.ant-table-header').boundingBox(), headerBefore, 'Header stays fixed');
      } else {
        assert(metrics.spare > 40, 'Short and empty tables keep their natural height');
      }
    }
    for (const size of [[1440, 900], [1024, 600], [390, 844]]) {
      for (const rows of [30, 1, 0]) await check(...size, rows);
    }
    console.log('PASS: table containment, internal scrolling, fixed header/pagination, natural short/empty height on desktop and mobile');
  } finally {
    await browser.close();
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
