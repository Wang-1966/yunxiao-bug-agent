const { compile } = require('html-to-text');
const { open, readFile, realpath } = require('node:fs/promises');
const path = require('node:path');

const BUG_TASK_INTRO = '请调查并修复以下云效 Bug。';
const MAX_INLINE_IMAGE_BYTES = 20_000_000;
const VIDEO_EXTENSIONS = new Set(['.mp4', '.mov', '.m4v', '.webm']);
const VIDEO_PROTOCOL = 'yx-attachment://local/';
const descriptionText = compile({
  wordwrap: false,
  preserveNewlines: true,
  selectors: [
    { selector: 'img', format: 'skip' },
    ...['script', 'style', 'iframe'].map(selector => ({ selector, format: 'skip' })),
    ...['h1', 'h2', 'h3', 'h4', 'h5', 'h6'].map(selector => ({ selector, options: { uppercase: false } })),
  ],
});

// Older automatic task messages stored the HTML description between the title and context sections.
// Format that description on read; retain the original history and leave user-authored messages alone.
function readableBugEntries(entries, session) {
  if (!session?.bugId || session.bugDescriptionFormat === 'text') return entries;
  const index = entries.findIndex(entry => entry.role === '用户');
  const initial = entries[index];
  const intro = `${BUG_TASK_INTRO}\n\n`;
  if (!initial?.body.startsWith(intro)) return entries;
  const titleEnd = initial.body.indexOf('\n\n', intro.length);
  if (titleEnd < 0) return entries;
  const prefix = initial.body.slice(0, titleEnd + 2);
  const context = initial.body.slice(prefix.length);
  const suffixIndex = context.search(/\n\n(?=云效正文加载失败：|附件提示：|补充说明：|补充截图（按说明中的顺序）：|附件（本机路径）：)/);
  const description = suffixIndex < 0 ? context : context.slice(0, suffixIndex);
  const suffix = suffixIndex < 0 ? '' : context.slice(suffixIndex);
  const body = prefix + descriptionText(description) + suffix;
  return entries.map((entry, i) => i === index ? { ...entry, body } : entry);
}

function detectImageMime(header) {
  if (header.length >= 8 && header.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
    return 'image/png';
  }
  if (header.length >= 3 && header[0] === 255 && header[1] === 216 && header[2] === 255) {
    return 'image/jpeg';
  }
  if (header.length >= 6 && /^GIF8[79]a/.test(header.toString('ascii', 0, 6))) {
    return 'image/gif';
  }
  if (header.length >= 12 && header.toString('ascii', 0, 4) === 'RIFF' && header.toString('ascii', 8, 12) === 'WEBP') {
    return 'image/webp';
  }
  return null;
}

async function readAttachmentFile(file, attachmentRoot, displayName) {
  const name = displayName || path.basename(String(file || ''));
  try {
    const resolved = await realpath(file);
    const root = await realpath(attachmentRoot);
    if (!resolved.startsWith(root + path.sep)) return { name };
    if (VIDEO_EXTENSIONS.has(path.extname(resolved).toLowerCase())) {
      const relative = path.relative(root, resolved).split(path.sep).map(encodeURIComponent).join('/');
      return { name, video: VIDEO_PROTOCOL + relative };
    }
    const handle = await open(resolved, 'r');
    let size = 0;
    let mime = null;
    try {
      const info = await handle.stat();
      size = info.size;
      const header = Buffer.alloc(16);
      const { bytesRead } = await handle.read(header, 0, 16, 0);
      mime = detectImageMime(header.subarray(0, bytesRead));
    } finally {
      await handle.close();
    }
    if (!mime || size > MAX_INLINE_IMAGE_BYTES) return { name };
    const data = await readFile(resolved);
    return { name, src: `data:${mime};base64,${data.toString('base64')}` };
  } catch {
    return { name, unavailable: true };
  }
}

async function taskPresentation(entries, attachmentRoot) {
  return Promise.all(entries.map(async entry => {
    const isTask = entry.role === '工作台 · 任务交付'
      || (entry.role === '用户' && entry.body.startsWith(BUG_TASK_INTRO + '\n\n'));
    const extraItems = Array.isArray(entry.media) ? entry.media : [];

    if (!isTask) {
      if (!extraItems.length) return entry;
      const userMedia = await Promise.all(
        extraItems.map(item => readAttachmentFile(item.path, attachmentRoot, item.name)),
      );
      const { media: _omitted, ...rest } = entry;
      return { ...rest, userMedia };
    }

    const sections = entry.body.split(/\n\n(?=补充截图（按说明中的顺序）：|附件（本机路径）：)/);
    if (sections.length < 2 && !extraItems.length) return entry;
    const sectionFiles = sections.length >= 2
      ? [...new Set(sections.slice(1).flatMap(section => section.slice(section.indexOf('：') + 1).trim().split('\n')).filter(Boolean))]
      : [];
    const [sectionMedia, attachedMedia] = await Promise.all([
      Promise.all(sectionFiles.map(file => readAttachmentFile(file, attachmentRoot))),
      Promise.all(extraItems.map(item => readAttachmentFile(item.path, attachmentRoot, item.name))),
    ]);
    // 历史任务曾把云效图片 URL 转成独立的方括号文本；本机文件已包含同一张图。
    const body = sections[0].replace(/\[https:\/\/devops\.aliyun\.com\/projex\/api\/workitem\/file\/url\?[^\]\s]+\]/g, '').replace(/\n{3,}/g, '\n\n').trim();
    const { media: _omitted, ...rest } = entry;
    return { ...rest, displayBody: body, taskMedia: [...sectionMedia, ...attachedMedia] };
  }));
}

module.exports = { BUG_TASK_INTRO, descriptionText, readableBugEntries, taskPresentation };
