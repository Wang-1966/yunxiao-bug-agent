const assert = require('node:assert/strict');
const { test } = require('node:test');
const { descriptionText, readableBugEntries, BUG_TASK_INTRO } = require('../bug-message.cjs');
const { taskPresentation } = require('../bug-message.cjs');
const { mkdtemp, writeFile, rm } = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');

test('任务正文不重复发送图片 URL；历史任务使用唯一缩略图且保留原始消息', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'bug-message-'));
  try {
    const file = path.join(root, 'image-without-extension');
    await writeFile(file, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aM1sAAAAASUVORK5CYII=', 'base64'));
    const url = 'https://devops.aliyun.com/projex/api/workitem/file/url?fileIdentifier=img';
    assert.equal(descriptionText(`<p>检查截图</p><img src="${url}">`).trim(), '检查截图');
    const entry = { role: '工作台 · 任务交付', body: `${BUG_TASK_INTRO}\n\n标题\n\n[${url}]\n\n附件（本机路径）：\n${file}\n${file}` };
    const [result] = await taskPresentation([entry], root);
    assert.equal(result.taskMedia.length, 1);
    assert.match(result.taskMedia[0].src, /^data:image\/png;base64,/);
    assert.doesNotMatch(result.displayBody, /https:|本机路径|image-without-extension/);
    assert.equal(result.body, entry.body);
    assert.match(entry.body, /fileIdentifier/);
    const [outside] = await taskPresentation([{ ...entry, body: `${BUG_TASK_INTRO}\n\n附件（本机路径）：\n${__filename}` }], root);
    assert.equal(outside.taskMedia[0].src, undefined);
    const [missing] = await taskPresentation([{ ...entry, body: `${BUG_TASK_INTRO}\n\n附件（本机路径）：\n${file}-missing` }], root);
    assert.equal(missing.taskMedia[0].unavailable, true);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('云效描述转为可读文本，保留段落、列表、链接、实体和代码', () => {
  const html = '<article class="4ever-article"><p>详情请看附件视频</p><p></p>' +
    '<ol><li>打开页面</li><li>输入页码<br>确认跳转</li></ol>' +
    '<p><a href="https://example.com/?a=1&amp;b=2">参考说明</a></p>' +
    '<pre><code>if (a &lt; b) {\n  return &quot;&lt;button&gt;&quot;;\n}</code></pre>' +
    '<script>alert(1)</script><style>.secret { color: red }</style></article>';
  const text = descriptionText(html);
  assert.match(text, /^详情请看附件视频\n\n/);
  assert.match(text, /1\. 打开页面\n\s+2\. 输入页码\n\s+确认跳转/);
  assert.match(text, /参考说明 \[https:\/\/example.com\/\?a=1&b=2\]/);
  assert.match(text, /if \(a < b\) \{\n  return "<button>";\n\}/);
  assert.doesNotMatch(text, /article|<p>|alert\(1\)|secret/);
  assert.equal(descriptionText('步骤一\n\n步骤二：a < b && c > d'), '步骤一\n\n步骤二：a < b && c > d');
});

test('历史 Bug 首条任务消息只转换描述，保留补充说明和附件路径且不改写原记录', () => {
  const prefix = `${BUG_TASK_INTRO}\n\n键盘遮挡\n\n`;
  const suffix = '\n\n补充说明：保留 <Widget<T>> 代码\n\n附件（本机路径）：\n/Users/test/a b.mp4';
  const entries = [
    { seq: 1, role: '用户', body: prefix + '<article><p>详情请看附件视频</p></article>' + suffix },
    { seq: 2, role: '用户', body: '请检查 <article> 和 <p> 的样式' },
  ];
  const result = readableBugEntries(entries, { bugId: 'bug', title: '键盘遮挡' });
  assert.equal(result[0].body, prefix + '详情请看附件视频' + suffix);
  assert.equal(result[1], entries[1]);
  assert.match(entries[0].body, /<article>/);
  assert.equal(readableBugEntries(entries, { title: '键盘遮挡' }), entries);
  assert.equal(readableBugEntries([entries[1]], { bugId: 'bug', title: '键盘遮挡' })[0], entries[1]);
  const converted = [{ seq: 1, role: '用户', body: prefix + '<div> 是代码示例，不是排版标签' + suffix }];
  assert.equal(readableBugEntries(converted, { bugId: 'bug', bugDescriptionFormat: 'text' }), converted);
});

test('用户消息与排队消息的附图解析为 userMedia，不误触发任务资料卡片且不暴露本机路径', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'user-media-'));
  try {
    const chatDir = path.join(root, 'chat');
    await require('node:fs/promises').mkdir(chatDir, { recursive: true });
    const imgPath = path.join(chatDir, 'session-1.png');
    await writeFile(
      imgPath,
      Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aM1sAAAAASUVORK5CYII=', 'base64'),
    );
    const entries = [
      { seq: 1, role: '排队', body: '追加修改样式', media: [{ path: imgPath, name: 'pad-shot.png', mime: 'image/png' }] },
      { seq: 2, role: '用户', body: '追加修改样式', media: [{ path: imgPath, name: 'pad-shot.png', mime: 'image/png' }] },
    ];
    const [queued, sent] = await taskPresentation(entries, root);
    assert.equal(queued.taskMedia, undefined);
    assert.equal(sent.taskMedia, undefined);
    assert.equal(sent.media, undefined);
    assert.equal(sent.userMedia.length, 1);
    assert.equal(sent.userMedia[0].name, 'pad-shot.png');
    assert.match(sent.userMedia[0].src, /^data:image\/png;base64,/);
    assert.equal(queued.userMedia.length, 1);
    assert.match(queued.userMedia[0].src, /^data:image\/png;base64,/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
