const { contextBridge, ipcRenderer } = require("electron");
if (process.platform === "darwin") {
  window.addEventListener("DOMContentLoaded", () => {
    document.documentElement.classList.add("mac-window");
  }, { once: true });
}
const api = { windowTitleBar: process.platform === "darwin" };
for (const method of [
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
  "openWorktree",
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
  api[method] = (params = {}) =>
    ipcRenderer.invoke("workbench:" + method, params);
}
api.subscribe = (callback) => {
  const handler = (_event, value) => callback(value);
  ipcRenderer.on("workbench:update", handler);
  return () => ipcRenderer.removeListener("workbench:update", handler);
};
contextBridge.exposeInMainWorld("workbench", api);
