import DOMPurify from 'dompurify';
import type { Bug } from '../../types';

export function prepareDescription(bug: Pick<Bug, 'description' | 'media_urls' | 'attachments'>) {
  const html = DOMPurify.sanitize(bug.description || '', {
    USE_PROFILES: { html: true },
    FORBID_TAGS: ['style', 'form', 'input', 'button'],
    FORBID_ATTR: ['style'],
  });
  const document = new DOMParser().parseFromString(html, 'text/html');
  const imageFileIds = new Set<string>();
  const imageSources = new Set<string>();
  document.querySelectorAll('img[src]').forEach((element) => {
    const src = element.getAttribute('src')!;
    imageSources.add(src);
    try {
      const url = new URL(src);
      if (url.origin === 'https://devops.aliyun.com' && url.pathname === '/projex/api/workitem/file/url') {
        const id = url.searchParams.get('fileIdentifier');
        if (id) imageFileIds.add(id);
      }
    } catch {
      // 相对地址和 data URL 仍按完整图片地址匹配。
    }
  });
  document.querySelectorAll('[src], [href], [poster]').forEach((element) => {
    ['src', 'href', 'poster'].forEach((attribute) => {
      const original = element.getAttribute(attribute);
      const url = original && bug.media_urls?.[original];
      if (url?.startsWith('https://')) element.setAttribute(attribute, url);
    });
  });
  document.querySelectorAll('video, audio').forEach((element) => element.setAttribute('controls', ''));
  const images: string[] = [];
  document.querySelectorAll('img').forEach((element) => {
    const src = element.getAttribute('src');
    if (!src) return;
    element.setAttribute('data-preview-index', String(images.length));
    element.setAttribute('tabindex', '0');
    element.setAttribute('role', 'button');
    if (!element.getAttribute('alt')) element.setAttribute('alt', `描述图片 ${images.length + 1}`);
    if (!element.getAttribute('title')) element.setAttribute('title', '点击预览');
    images.push(src);
    imageSources.add(src);
  });
  const attachments = bug.attachments?.filter((attachment) =>
    !imageFileIds.has(attachment.fileId || attachment.id) &&
    !(attachment.url && imageSources.has(attachment.url)),
  );
  return { html: document.body.innerHTML, images, attachments };
}
