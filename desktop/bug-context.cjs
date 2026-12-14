const { mkdir, mkdtemp, open, rm } = require("node:fs/promises");
const path = require("node:path");

const DEFAULT_SINGLE_LIMIT = 256 * 1024 * 1024;
const DEFAULT_TOTAL_LIMIT = 512 * 1024 * 1024;
const DOWNLOAD_TIMEOUT_MS = 120_000;

function formatMB(bytes) {
  const mb = bytes / (1024 * 1024);
  return Number.isInteger(mb) ? `${mb} MB` : `${mb.toFixed(1)} MB`;
}

function tooLargeError(limit, scope = "single") {
  const label = scope === "total"
    ? `此 Bug 附件总量超过 ${formatMB(limit)}`
    : `附件大小超过 ${formatMB(limit)} 上限`;
  const err = Error(label);
  err.code = "ATTACHMENT_TOO_LARGE";
  return err;
}

function itemRoute(org, id) {
  return (
    "projex/organizations/" +
    encodeURIComponent(org) +
    "/workitems/" +
    encodeURIComponent(id)
  );
}

async function filesFor(request, org, bug, warn) {
  const route = itemRoute(org, bug.id);
  let attachments = [];
  try {
    const [items] = await request(route + "/attachments");
    if (!Array.isArray(items)) throw Error("云效附件列表格式错误");
    attachments = items;
  } catch (error) {
    if (!warn) throw error;
    warn(error.message);
  }
  const files = new Map();
  for (const a of attachments) {
    const id = a.fileId || a.id;
    if (!id) throw Error("云效附件缺少文件编号");
    files.set(id, { id, name: a.name || a.fileName || id, url: a.url, suffix: a.suffix, references: [] });
  }
  for (const match of (bug.description || "").matchAll(
    /https:\/\/devops\.aliyun\.com\/projex\/api\/workitem\/file\/url\?[^"'<>\s]+/gi,
  )) {
    const original = match[0].replaceAll("&amp;", "&");
    const id = new URL(original).searchParams.get("fileIdentifier");
    if (!id) continue;
    if (!files.has(id)) files.set(id, { id, name: id, references: [] });
    files.get(id).references.push(original);
  }
  return [...files.values()];
}

async function resolveFile(request, org, bug, f) {
  const meta = f.url ? f : (await request(itemRoute(org, bug.id) + "/files/" + encodeURIComponent(f.id)))[0];
  const url = new URL(meta?.url);
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    !(
      url.hostname.endsWith(".aliyuncs.com") ||
      url.hostname.endsWith(".aliyun.com")
    )
  )
    throw Error("无法获取受信任的云效附件地址：" + f.name);
  return { url, name: meta.fileName || meta.name || f.name, suffix: meta.suffix || f.suffix };
}

async function fetchAttachmentResponse(url, displayName, timeoutMs = DOWNLOAD_TIMEOUT_MS) {
  const res = await fetch(url, {
    redirect: "error",
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw Error("附件下载失败：" + displayName);
  return res;
}

async function streamResponseToFile(res, dest, limit, scope = "single", reportLimit = limit) {
  const declared = Number(res.headers?.get?.("content-length"));
  if (Number.isFinite(declared) && declared > limit) {
    try { await res.body?.cancel?.(); } catch {}
    throw tooLargeError(reportLimit, scope);
  }
  let size = 0;
  const handle = await open(dest, "w", 0o600);
  try {
    if (res.body) {
      for await (const chunk of res.body) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        size += buf.length;
        if (size > limit) throw tooLargeError(reportLimit, scope);
        await handle.write(buf);
      }
    }
    return size;
  } catch (error) {
    await handle.close().catch(() => {});
    await rm(dest, { force: true }).catch(() => {});
    throw error;
  } finally {
    await handle.close().catch(() => {});
  }
}

async function downloadToFile(request, org, bug, f, dest, limit = DEFAULT_SINGLE_LIMIT) {
  const resolved = await resolveFile(request, org, bug, f);
  const res = await fetchAttachmentResponse(resolved.url, resolved.name || f.name);
  const size = await streamResponseToFile(res, dest, limit, "single", limit);
  return { size, name: resolved.name, suffix: resolved.suffix };
}

async function prepareFiles(request, org, bug, root, options = {}) {
  const singleLimit = options.maxSingleBytes ?? DEFAULT_SINGLE_LIMIT;
  const totalLimit = options.maxTotalBytes ?? DEFAULT_TOTAL_LIMIT;
  const skipped = Array.isArray(options.skipped) ? options.skipped : null;
  const files = await filesFor(request, org, bug);
  if (!files.length) return [];
  await mkdir(root, { recursive: true });
  const dir = await mkdtemp(path.join(root, "bug-"));
  const paths = [];
  let total = 0;
  try {
    for (const f of files) {
      const resolved = await resolveFile(request, org, bug, f);
      let rawName = String(resolved.name || f.name || f.id);
      if (resolved.suffix && !path.extname(rawName)) {
        rawName += "." + String(resolved.suffix).replace(/^\./, "");
      }
      const remaining = totalLimit - total;
      if (remaining <= 0) {
        skipped?.push(`${rawName}（超出单 Bug 附件总量 ${formatMB(totalLimit)} 上限，已跳过自动下载）`);
        continue;
      }
      const filename = rawName
        .replace(/[^\p{L}\p{N}._-]/gu, "_")
        .slice(0, 100);
      const dest = path.join(dir, String(paths.length + 1) + "-" + filename);
      const hittingTotal = remaining < singleLimit;
      const limit = Math.min(singleLimit, remaining);
      try {
        const res = await fetchAttachmentResponse(resolved.url, rawName);
        const size = await streamResponseToFile(
          res,
          dest,
          limit,
          hittingTotal ? "total" : "single",
          hittingTotal ? totalLimit : singleLimit,
        );
        total += size;
        paths.push(dest);
      } catch (err) {
        if (err?.code === "ATTACHMENT_TOO_LARGE") {
          const reason = hittingTotal
            ? `超出单 Bug 附件总量 ${formatMB(totalLimit)} 上限`
            : `超出单文件 ${formatMB(singleLimit)} 上限`;
          skipped?.push(`${rawName}（${reason}，已跳过自动下载，可在 Bug 详情中查看或单独下载）`);
          continue;
        }
        throw err;
      }
    }
    if (!paths.length) {
      await rm(dir, { recursive: true, force: true });
    }
    return paths;
  } catch (e) {
    await rm(dir, { recursive: true, force: true });
    throw e;
  }
}

async function previewFiles(request, org, bug) {
  const warnings = new Set();
  const report = message => warnings.add(message);
  const files = await filesFor(request, org, bug, report);
  const mediaUrls = {};
  const attachments = await Promise.all(files.map(async file => {
    try {
      const { url, name, suffix } = await resolveFile(request, org, bug, file);
      for (const original of file.references) mediaUrls[original] = url.href;
      return { id: file.id, name, suffix, url: url.href };
    } catch {
      report("部分云效文件未能获取预览地址，请重试或检查文件权限");
      return { id: file.id, name: file.name };
    }
  }));
  return { files: attachments, mediaUrls, warning: [bug.warning, ...warnings].filter(Boolean).join("；") };
}

async function download(request, org, bug, f, limit = DEFAULT_SINGLE_LIMIT) {
  let size = 0;
  const resolved = await resolveFile(request, org, bug, f);
  const res = await fetchAttachmentResponse(resolved.url, resolved.name || f.name);
  const declared = Number(res.headers?.get?.("content-length"));
  if (Number.isFinite(declared) && declared > limit) {
    try { await res.body?.cancel?.(); } catch {}
    throw tooLargeError(limit, "single");
  }
  const chunks = [];
  if (res.body) {
    for await (const chunk of res.body) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += buf.length;
      if (size > limit) throw tooLargeError(limit, "single");
      chunks.push(buf);
    }
  }
  return Buffer.concat(chunks);
}

module.exports = {
  DEFAULT_SINGLE_LIMIT,
  DEFAULT_TOTAL_LIMIT,
  filesFor,
  prepareFiles,
  download,
  downloadToFile,
  previewFiles,
};
