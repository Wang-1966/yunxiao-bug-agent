const assert = require("node:assert/strict");
const { test } = require("node:test");
const { mkdtemp, readFile, rm, writeFile } = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const {
  DEFAULT_SINGLE_LIMIT,
  DEFAULT_TOTAL_LIMIT,
  prepareFiles,
  downloadToFile,
  previewFiles,
} = require("../bug-context.cjs");
const { BUG_TASK_INTRO, taskPresentation } = require("../bug-message.cjs");

test("默认附件上限支持大体积录屏附件（单文件 256 MB / 单 Bug 512 MB）", () => {
  assert.equal(DEFAULT_SINGLE_LIMIT, 256 * 1024 * 1024);
  assert.equal(DEFAULT_TOTAL_LIMIT, 512 * 1024 * 1024);
});

test("正文和附件使用当前工作项的签名地址，单个文件失败时仍返回其他预览", async () => {
  const file = "https://devops.aliyun.com/projex/api/workitem/file/url?fileIdentifier=";
  const bug = { id: "bug", description: `<img src="${file}img&amp;version=1"><video><source src="${file}video"></video>` };
  const signed = id => "https://fixture.aliyuncs.com/" + id;
  const request = async route => {
    if (route.endsWith("/attachments")) return [[{ id: "video", fileName: "录屏.mp4", url: signed("video") }, { id: "missing" }]];
    if (route.endsWith("/files/img")) return [{ fileName: "截图.png", url: signed("img") }];
    throw Error("附件已移除");
  };
  const result = await previewFiles(request, "org", bug);
  assert.equal(result.mediaUrls[file + "img&version=1"], signed("img"));
  assert.equal(result.mediaUrls[file + "video"], signed("video"));
  assert.equal(result.files.find(row => row.id === "img").name, "截图.png");
  assert.equal(result.files.find(row => row.id === "missing").url, undefined);
  assert.match(result.warning, /部分云效文件/);
});

test("prepareFiles 流式落盘保留真实文件名后缀，超大附件自动跳过且不阻断其他附件下载", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "bug-prepare-"));
  const prevFetch = global.fetch;
  try {
    const inlineBase = "https://devops.aliyun.com/projex/api/workitem/file/url?fileIdentifier=";
    const signed = id => "https://fixture.aliyuncs.com/" + id;
    const bug = {
      id: "ipad-bug",
      description: `<p>参考录屏</p><img src="${inlineBase}inline-shot">`,
    };
    const request = async route => {
      if (route.endsWith("/attachments")) {
        return [[
          { id: "huge-video", fileName: "ipad-notability-demo.mp4", url: signed("huge-video") },
          { id: "normal-video", name: "repro-clip", suffix: "mp4", url: signed("normal-video") },
          { id: "overflow-video", fileName: "second-clip.mp4", url: signed("overflow-video") },
        ]];
      }
      if (route.endsWith("/files/inline-shot")) {
        return [{ fileName: "页码输入截图.png", url: signed("inline-shot") }];
      }
      throw Error("unexpected route: " + route);
    };

    global.fetch = async url => {
      const href = String(url);
      if (href.endsWith("/huge-video")) {
        return new Response(Buffer.alloc(2048, 1), {
          status: 200,
          headers: { "content-length": String(2048) },
        });
      }
      if (href.endsWith("/normal-video")) {
        return new Response(Buffer.from("video-bytes-600".padEnd(600, "x")), { status: 200 });
      }
      if (href.endsWith("/overflow-video")) {
        return new Response(Buffer.alloc(700, 2), { status: 200 });
      }
      if (href.endsWith("/inline-shot")) {
        return new Response(Buffer.from("png-shot-bytes"), { status: 200 });
      }
      return new Response("not found", { status: 404 });
    };

    const skipped = [];
    const saved = await prepareFiles(request, "org", bug, root, {
      maxSingleBytes: 1024,
      maxTotalBytes: 1024,
      skipped,
    });

    assert.equal(saved.length, 2);
    assert.match(path.basename(saved[0]), /^1-repro-clip\.mp4$/);
    assert.match(path.basename(saved[1]), /^2-页码输入截图\.png$/);
    assert.equal((await readFile(saved[0], "utf8")).slice(0, 15), "video-bytes-600");
    assert.equal(await readFile(saved[1], "utf8"), "png-shot-bytes");
    assert.equal(skipped.length, 2);
    assert.match(skipped[0], /ipad-notability-demo\.mp4.*单文件/);
    assert.match(skipped[1], /second-clip\.mp4.*附件总量/);

    const manualDest = path.join(root, "manual-save.mp4");
    const dl = await downloadToFile(
      request,
      "org",
      bug,
      { id: "huge-video", fileName: "ipad-notability-demo.mp4", url: signed("huge-video") },
      manualDest,
      4096,
    );
    assert.equal(dl.size, 2048);
    assert.equal((await readFile(manualDest)).length, 2048);
  } finally {
    global.fetch = prevFetch;
    await rm(root, { recursive: true, force: true });
  }
});

test("taskPresentation 对视频附件返回自定义协议播放地址而不生成内联 base64，同时保留跳过提示文案", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "bug-video-present-"));
  try {
    const videoFile = path.join(root, "1-ipad-demo.mp4");
    const pngFile = path.join(root, "2-shot.png");
    await writeFile(videoFile, Buffer.from([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 1, 2, 3, 4]));
    await writeFile(
      pngFile,
      Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aM1sAAAAASUVORK5CYII=", "base64"),
    );
    const entry = {
      role: "工作台 · 任务交付",
      body: [
        BUG_TASK_INTRO,
        "ipad页码跳转未显示",
        "复现步骤见录屏",
        "附件提示：超大录屏.mp4（超出单文件 256 MB 上限，已跳过自动下载，可在 Bug 详情中查看或单独下载）",
        `附件（本机路径）：\n${videoFile}\n${pngFile}`,
      ].join("\n\n"),
    };
    const [presented] = await taskPresentation([entry], root);
    assert.match(presented.displayBody, /附件提示：超大录屏\.mp4/);
    assert.equal(presented.taskMedia.length, 2);
    assert.deepEqual(presented.taskMedia[0], { name: "1-ipad-demo.mp4", video: "yx-attachment://local/1-ipad-demo.mp4" });
    assert.equal(presented.taskMedia[1].name, "2-shot.png");
    assert.match(presented.taskMedia[1].src, /^data:image\/png;base64,/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
