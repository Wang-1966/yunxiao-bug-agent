const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { catalog, overrides } = require("../cli.cjs");

test("Pi catalog can lock its configuration while the credentials stay read-only", {
  skip: process.platform !== "darwin",
}, async (t) => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pi-catalog-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const workspace = path.join(root, "workspace");
  const config = path.join(root, "config");
  fs.mkdirSync(workspace);
  fs.mkdirSync(config);
  const credentials = '{"offline-fixture":"test-only"}';
  fs.writeFileSync(path.join(config, "auth.json"), credentials);
  fs.writeFileSync(path.join(config, "models-store.json"), "{}");
  fs.writeFileSync(path.join(config, "trust.json"), "{}");

  const pi = path.join(root, "pi");
  fs.writeFileSync(pi, `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const dir = process.env.PI_CODING_AGENT_DIR;
require("node:readline").createInterface({ input: process.stdin }).on("line", line => {
  const { type, id } = JSON.parse(line);
  try {
    let data;
    if (type === "get_available_models") {
      for (const name of ["auth.json", "models-store.json", "trust.json"]) {
        const file = path.join(dir, name);
        const lock = fs.realpathSync(file) + ".lock";
        fs.mkdirSync(lock);
        try { JSON.parse(fs.readFileSync(file, "utf8")); }
        finally { fs.rmdirSync(lock); }
      }
      assert.throws(() => fs.writeFileSync(path.join(dir, "auth.json"), "changed"),
        error => ["EPERM", "EACCES"].includes(error.code));
      data = { models: [{ provider: "offline", id: "test-model" }] };
    } else {
      assert.equal(type, "get_available_thinking_levels");
      data = { levels: ["low"] };
    }
    console.log(JSON.stringify({ type: "response", id, success: true, data }));
  } catch (error) {
    console.log(JSON.stringify({ type: "response", id, success: false, error: error.message }));
  }
});`, { mode: 0o755 });
  overrides.set("pi", pi);
  t.after(() => overrides.delete("pi"));
  const previousDir = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = config;
  t.after(() => {
    if (previousDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previousDir;
  });

  const result = await catalog("pi", workspace);
  assert.deepEqual(result, {
    models: [{ id: JSON.stringify({ provider: "offline", modelId: "test-model" }), name: "offline / test-model" }],
    levels: ["low"],
  });
  assert.equal(fs.readFileSync(path.join(config, "auth.json"), "utf8"), credentials);
  assert.deepEqual(fs.readdirSync(config).sort(), ["auth.json", "models-store.json", "trust.json"]);
});
