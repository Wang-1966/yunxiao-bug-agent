// NODE_PATH=<playwright node_modules> node frontend/tests/bug-description-attachments.cjs
const assert = require('node:assert/strict');
const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.goto(process.env.TEST_URL || 'http://localhost:3001');
    const result = await page.evaluate(async () => {
      const { prepareDescription } = await import('/src/components/Bugs/prepareDescription.ts');
      const original = 'https://devops.aliyun.com/projex/api/workitem/file/url?fileIdentifier=embedded&version=1';
      const attachments = [
        { id: 'record', fileId: 'embedded', fileName: '正文.jpeg', url: 'https://files.test/img?signature=other' },
        { id: 'direct', fileName: '直接引用.png', url: 'https://files.test/direct.png' },
        { id: 'extra', fileName: '额外图片.png', url: 'https://files.test/extra.png' },
        { id: 'video', fileName: '录屏.mp4', url: 'https://files.test/video.mp4' },
        { id: 'document', fileName: '说明.pdf' },
      ];
      const bug = {
        description: `<img src="${original.replaceAll('&', '&amp;')}"><img src="https://files.test/direct.png">`,
        media_urls: { [original]: 'https://files.test/img?signature=current' },
        attachments,
      };
      const prepared = prepareDescription(bug);
      return {
        remaining: prepared.attachments.map(item => item.id),
        images: prepared.images,
        emptyDescription: prepareDescription({ ...bug, description: '' }).attachments.length,
        onlyEmbedded: prepareDescription({ ...bug, attachments: attachments.slice(0, 2) }).attachments.length,
        originalCount: attachments.length,
      };
    });
    assert.deepEqual(result.remaining, ['extra', 'video', 'document']);
    assert.deepEqual(result.images, ['https://files.test/img?signature=current', 'https://files.test/direct.png']);
    assert.equal(result.emptyDescription, 5);
    assert.equal(result.onlyEmbedded, 0);
    assert.equal(result.originalCount, 5);
    console.log('PASS: 正文图片按文件 ID/地址去重，保留独立附件和原始数据');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
