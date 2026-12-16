const fs = require("node:fs");
const path = require("node:path");

const CREDENTIAL_FILE = "yunxiao.credential";
const PLAIN_FORMAT = "plain";

/**
 * Resolve the path to the local Yunxiao credential file inside userData.
 */
function credentialPath(userDataDir) {
  return path.join(userDataDir, CREDENTIAL_FILE);
}

/**
 * Serialize a Yunxiao access token into the plain local storage envelope.
 */
function serializeCredential(token) {
  return JSON.stringify({ format: PLAIN_FORMAT, token });
}

/**
 * Parse a serialized credential payload; returns null for legacy or invalid data.
 */
function parseCredential(raw) {
  try {
    const text = Buffer.isBuffer(raw) ? raw.toString("utf8") : String(raw);
    const data = JSON.parse(text);
    if (data && data.format === PLAIN_FORMAT && typeof data.token === "string" && data.token.length > 0) {
      return data.token;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Read the saved Yunxiao access token from disk, or return null if missing/unreadable.
 */
function readCredential(filePath) {
  try {
    return parseCredential(fs.readFileSync(filePath, "utf8"));
  } catch {
    return null;
  }
}

/**
 * Write the Yunxiao access token to disk with owner-only (0600) permissions.
 */
function writeCredential(filePath, token, options = {}) {
  fs.writeFileSync(filePath, serializeCredential(token), { mode: 0o600, ...options });
  try {
    fs.chmodSync(filePath, 0o600);
  } catch {
    /* Best-effort permission hardening. */
  }
}

module.exports = {
  CREDENTIAL_FILE,
  PLAIN_FORMAT,
  credentialPath,
  serializeCredential,
  parseCredential,
  readCredential,
  writeCredential,
};
