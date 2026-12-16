const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const {
  credentialPath,
  parseCredential,
  readCredential,
  writeCredential,
} = require("../credential-store.cjs");

test("writeCredential 写入凭据并设置 0600 权限，readCredential 可正确读取", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "yx-cred-"));
  try {
    const file = credentialPath(dir);
    writeCredential(file, "pt-secret-token-123");
    assert.equal(readCredential(file), "pt-secret-token-123");
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("writeCredential 覆盖权限较宽的已有文件时恢复为 0600", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "yx-cred-overwrite-"));
  try {
    const file = credentialPath(dir);
    fs.writeFileSync(file, "old-content", { mode: 0o644 });
    fs.chmodSync(file, 0o644);
    writeCredential(file, "pt-new-token-456");
    assert.equal(readCredential(file), "pt-new-token-456");
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("缺失凭据文件时 readCredential 返回 null", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "yx-cred-missing-"));
  try {
    assert.equal(readCredential(credentialPath(dir)), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("旧版二进制 safeStorage 凭据文件返回 null 且不抛出异常", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "yx-cred-legacy-"));
  try {
    const file = credentialPath(dir);
    const legacyBytes = Buffer.from([0x76, 0x31, 0x30, 0x00, 0xff, 0xfe]);
    fs.writeFileSync(file, legacyBytes);
    assert.equal(readCredential(file), null);
    assert.equal(parseCredential(legacyBytes), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
