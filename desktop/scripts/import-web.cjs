// Run with the desktop Electron binary. The development workbench must have been opened once.
const { app, safeStorage } = require("electron");
const { DatabaseSync, backup } = require("node:sqlite");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { importWebData } = require("../import-web-data.cjs");

const target = path.join(app.getPath("appData"), "云效工作台-dev");
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "yunxiao-web-import-"));
app.setName("云效工作台（开发）");
app.setPath("userData", scratch);

function webSettings() {
  const cwd = path.resolve(__dirname, "../../backend");
  // Use the Web application's own settings precedence. Only the subprocess pipe carries the token.
  const code = `
import json
from pathlib import Path
from src.config import get_settings
s = get_settings()
prefix = "sqlite+aiosqlite:///"
if not s.database_url.startswith(prefix):
    raise ValueError("Expected local sqlite database")
print(json.dumps(dict(sourcePath=str(Path(s.database_url[len(prefix):]).resolve()),
    org=s.yunxiao_org_id, project=s.yunxiao_project_id,
    apiBase=s.yunxiao_api_base, token=s.yunxiao_access_token)))
`;
  try {
    return JSON.parse(execFileSync(path.join(cwd, "venv/bin/python"), ["-c", code],
      { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
  } catch {
    throw Error("无法从 Web 后端的 Python 环境读取有效配置");
  }
}

async function migrate() {
  const { token, ...source } = webSettings();
  if (!token || !source.org || !source.project || source.apiBase !== "https://openapi-rdc.aliyuncs.com")
    throw Error("Web 云效配置不完整或地址不受支持");
  const databasePath = path.join(target, "workbench.sqlite");
  const credential = path.join(target, "yunxiao.credential");
  if (!fs.existsSync(databasePath)) throw Error("请先打开桌面开发版，初始化目标数据库");
  if (!safeStorage.isEncryptionAvailable()) throw Error("当前系统凭据存储不可用");
  const existing = fs.existsSync(credential);
  if (existing && safeStorage.decryptString(fs.readFileSync(credential)) !== token)
    throw Error("桌面已有不同的云效凭据，请确认要使用的账号");

  const db = new DatabaseSync(databasePath);
  let staged;
  try {
    db.exec("PRAGMA busy_timeout=5000");
    const backups = path.join(target, "backups");
    fs.mkdirSync(backups, { mode: 0o700, recursive: true });
    const backupDir = fs.mkdtempSync(path.join(backups, "before-web-import-"));
    const backupPath = path.join(backupDir, "workbench.sqlite");
    await backup(db, backupPath);
    fs.chmodSync(backupPath, 0o600);
    if (!existing) {
      staged = path.join(backupDir, "import.credential.tmp");
      fs.writeFileSync(staged, safeStorage.encryptString(token), { mode: 0o600, flag: "wx" });
      if (safeStorage.decryptString(fs.readFileSync(staged)) !== token) throw Error("凭据加密校验失败");
    }
    const counts = importWebData({ ...source, db });
    if (staged) fs.linkSync(staged, credential);
    console.log(JSON.stringify({ ...counts, profile: target, backup: backupPath, credentialVerified: true }));
  } finally {
    if (staged) fs.rmSync(staged, { force: true });
    db.close();
  }
}

app.whenReady().then(migrate).then(() => app.exit(0)).catch(error => {
  console.error(error.message);
  app.exit(1);
});
app.once("quit", () => fs.rmSync(scratch, { recursive: true, force: true }));
