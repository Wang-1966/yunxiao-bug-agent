const {
  app,
  BrowserWindow,
  ipcMain,
  dialog,
  utilityProcess,
  safeStorage,
  shell,
  Menu,
  Tray,
  nativeImage,
  Notification,
  protocol,
  net,
} = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const { pathToFileURL } = require("node:url");
// 附件视频通过只读自定义协议播放（支持 Range 拖动进度），避免把大文件编码为 base64 经 IPC 传输。
const ATTACHMENT_SCHEME = "yx-attachment";
protocol.registerSchemesAsPrivileged([
  { scheme: ATTACHMENT_SCHEME, privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true } },
]);
function registerAttachmentProtocol() {
  protocol.handle(ATTACHMENT_SCHEME, async (request) => {
    try {
      const url = new URL(request.url);
      if (url.hostname !== "local") return new Response(null, { status: 404 });
      const root = fs.realpathSync(path.join(app.getPath("userData"), "attachments"));
      const file = fs.realpathSync(path.join(root, decodeURIComponent(url.pathname)));
      if (!file.startsWith(root + path.sep) || !fs.statSync(file).isFile()) return new Response(null, { status: 404 });
      return net.fetch(pathToFileURL(file).href, { headers: request.headers });
    } catch {
      return new Response(null, { status: 404 });
    }
  });
}
const page = path.join(__dirname, "renderer", "desktop.html");
const devUrl = !app.isPackaged && process.env.YUNXIAO_DEV_URL;
if (devUrl) {
  const url = new URL(devUrl);
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" ||
      url.pathname !== "/desktop.html" || url.search || url.hash || url.username || url.password)
    throw Error("开发页面必须是本机 Vite 的 desktop.html");
  app.setName("云效工作台（开发）");
  app.setPath("userData", path.join(app.getPath("appData"), "云效工作台-dev"));
  process.on("SIGTERM", () => app.quit());
  process.on("SIGINT", () => app.quit());
}
const pageUrl = devUrl || pathToFileURL(page).href;
let window,
  worker,
  tray,
  quitting = false,
  nextId = 0;
const pending = new Map();
function startWorker() {
  worker = utilityProcess.fork(
    path.join(__dirname, "worker.cjs"),
    [app.getPath("userData")],
    { serviceName: "云效任务执行器" },
  );
  worker.on("message", (msg) => {
    if (!msg.id) {
      if (msg.attention && !window?.isFocused() && Notification.isSupported()) {
        const note = new Notification({
          title: "云效工作台",
          body: msg.attention,
        });
        note.on("click", show);
        note.show();
      }
      window?.webContents.send("workbench:update", msg);
      return;
    }
    const p = pending.get(msg.id);
    if (!p) return;
    pending.delete(msg.id);
    if (msg.error) p.reject(Error(msg.error));
    else p.resolve(msg.value);
  });
  worker.once("exit", () => {
    worker = null;
    for (const p of pending.values()) p.reject(Error("执行器已退出"));
    pending.clear();
    if (!quitting)
      window?.webContents.send("workbench:update", {
        error: "执行器已退出，重新打开应用可恢复对话",
      });
  });
}
function call(method, params) {
  return new Promise((resolve, reject) => {
    if (!worker) throw Error("执行器未连接");
    const id = ++nextId;
    pending.set(id, { resolve, reject });
    worker.postMessage({ id, method, params });
  });
}
function show() {
  if (window) {
    window.show();
    return;
  }
  window = new BrowserWindow({
    width: 1250,
    height: 850,
    minWidth: 760,
    minHeight: 560,
    ...(process.platform === "darwin" && {
      titleBarStyle: "hidden",
      trafficLightPosition: { x: 14, y: 17 },
    }),
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (e) => e.preventDefault());
  window.on("close", (e) => {
    if (!quitting && process.platform === "darwin") {
      e.preventDefault();
      window.hide();
    }
  });
  window.on("closed", () => {
    window = null;
  });
  if (devUrl) window.loadURL(pageUrl);
  else window.loadFile(page);
}
if (!app.requestSingleInstanceLock()) app.quit();
else
  app.whenReady().then(() => {
    if (process.platform === "darwin" && !app.isPackaged) {
      app.dock.setIcon(path.join(__dirname, "build", "icon.png"));
    }
    fs.mkdirSync(app.getPath("userData"), { recursive: true });
    registerAttachmentProtocol();
    startWorker();
    const secret = path.join(app.getPath("userData"), "yunxiao.credential");
    if (fs.existsSync(secret)) {
      try {
        call("credential", {
          token: safeStorage.decryptString(fs.readFileSync(secret)),
        }).catch(console.error);
      } catch {
        /* Reauthorize from settings. */
      }
    }
    for (const method of [
      "openWorktree",
      "snapshot",
      "projects",
      "branches",
      "saveProject",
      "saveRepairRepos",
      "unbindProject",
      "defaultAgent",
      "saveCodexDefaults",
      "saveAntigravityDefaults",
      "startBug",
      "deleteSession",
      "bugDetail",
      "openBugSource",
      "saveNote",
      "saveAttachment",
      "cliPath",
      "repository",
      "catalog",
      "create",
      "send",
      "stop",
      "respond",
      "diff",
      "review",
      "merge",
      "deliveryPreview",
      "bugStatuses",
      "updateBugStatus",
      "commitDelivery",
      "pushDelivery",
      "undoDeliveryCommit",
      "resolvePushWithAgent",
      "completeSession",
      "configure",
      "sync",
    ]) {
      ipcMain.handle("workbench:" + method, async (event, params) => {
        if (
          event.senderFrame !== window?.webContents.mainFrame ||
          event.senderFrame.url !== pageUrl
        )
          throw Error("来源无效");
        if (method === "openBugSource") {
          const { projectId, id } = params;
          if (![projectId, id].every(value => typeof value === "string" && /^[A-Za-z0-9_-]+$/.test(value)))
            throw Error("云效工作项地址无效");
          return shell.openExternal(`https://devops.aliyun.com/projex/project/${projectId}/bug/${id}`);
        }
        if (method === "saveAttachment") {
          const result = await dialog.showSaveDialog(window, {
            title: "保存云效附件",
            defaultPath: path.basename(params.name || "附件"),
          });
          if (result.canceled || !result.filePath) return;
          await call("attachment", {
            id: params.id,
            fileId: params.fileId,
            dest: result.filePath,
          });
          return;
        }
        if (method === "openWorktree") {
          const error = await shell.openPath(await call("worktree", params));
          if (error) throw Error(error);
          return;
        }
        if (method === "cliPath") {
          const result = await dialog.showOpenDialog(window, {
            title: "选择 " + params.agent + " 的可执行文件",
            properties: ["openFile"],
          });
          if (result.canceled) return;
          return call("cliPath", {
            agent: params.agent,
            file: result.filePaths[0],
          });
        }
        if (method === "repository") {
          const result = await dialog.showOpenDialog(window, {
            properties: ["openDirectory"],
          });
          if (result.canceled) return null;
          return call(method, { path: result.filePaths[0] });
        }
        if (method === "configure" && params.token) {
          if (!safeStorage.isEncryptionAvailable())
            throw Error("系统凭据存储不可用");
          fs.writeFileSync(secret, safeStorage.encryptString(params.token), {
            mode: 0o600,
          });
          await call("credential", { token: params.token });
          delete params.token;
        }
        return call(method, params);
      });
    }
    const icon = nativeImage.createFromNamedImage("NSActionTemplate");
    if (!icon.isEmpty()) {
      tray = new Tray(icon);
      tray.setToolTip("云效工作台");
      tray.setContextMenu(
        Menu.buildFromTemplate([
          { label: "打开云效工作台", click: show },
          { role: "quit", label: "退出" },
        ]),
      );
    }
    Menu.setApplicationMenu(
      Menu.buildFromTemplate([
        { role: "appMenu" },
        { role: "editMenu" },
        { role: "windowMenu" },
      ]),
    );
    show();
    app.on("activate", show);
    app.on("second-instance", show);
  });
app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
app.on("before-quit", (event) => {
  if (quitting) return;
  quitting = true;
  if (!worker) return;
  event.preventDefault();
  const timer = setTimeout(() => worker?.kill(), 3000);
  worker.once("exit", () => {
    clearTimeout(timer);
    app.quit();
  });
  worker.postMessage({ method: "shutdown" });
});
