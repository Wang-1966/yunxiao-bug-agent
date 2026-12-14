const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { test } = require("node:test");
const { importWebData } = require("../import-web-data.cjs");
const { prepareSupplementImages, readSupplement } = require("../bug-supplements.cjs");

function fixture(t) {
  const root = mkdtempSync(path.join(os.tmpdir(), "yunxiao-web-import-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const sourcePath = path.join(root, "web.sqlite");
  const source = new DatabaseSync(sourcePath);
  source.exec(readFileSync(path.resolve(__dirname, "../../backend/src/db/init.sql"), "utf8"));
  source.exec(`INSERT INTO projects(project_id,name,repo_path,branch,test_command,preview_command,preview_port)
    VALUES ('app','应用','/repo','release','test','dev --port {port}',3000);
    INSERT INTO bugs(bug_id,title,description,priority,status,source,source_project_id,source_project,source_status)
    VALUES ('a','Bug A','description','important','pending','yunxiao','app','应用','处理中'),
      ('b','Bug B','','normal','resolved','yunxiao','unbound','未绑定项目','已关闭')`);
  const data = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aKE0AAAAASUVORK5CYII=", "base64");
  const name = createHash("sha256").update(data).digest("hex") + ".png";
  mkdirSync(path.join(root, "feedback_images"));
  const file = path.join(root, "feedback_images", name);
  writeFileSync(file, data);
  const document = { type: "doc", content: [{ type: "image", attrs: { image_index: 0 } }] };
  source.prepare("INSERT INTO bug_supplements(bug_id,notes,image_names,revision,document) VALUES(?,?,?,?,?)")
    .run("a", "截图", JSON.stringify([name]), 1, JSON.stringify(document));
  source.close();
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(`CREATE TABLE bugs(id TEXT PRIMARY KEY, project TEXT, title TEXT, description TEXT, queued INTEGER);
    CREATE TABLE bug_details(id TEXT PRIMARY KEY,status TEXT,priority TEXT,assignee TEXT,note TEXT NOT NULL DEFAULT '');
    CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT);
    INSERT INTO settings VALUES('defaultAgent','"pi"')`);
  return { db, data, file, document, root, run: () => importWebData({ sourcePath, db,
    org: "org", project: "*", apiBase: "https://openapi-rdc.aliyuncs.com" }) };
}

test("projects, assigned Bugs and rich supplements survive repeat import and later desktop edits", async t => {
  const { db, run, data, document, root } = fixture(t);
  assert.deepEqual(run(), { projects: 2, bindings: 1, bugs: 2, supplements: 1, images: 1, projectsAdded: 2, bugsAdded: 2 });
  const readSetting = key => JSON.parse(db.prepare("SELECT value FROM settings WHERE key=?").get(key).value);
  const binding = readSetting("projects").find(row => row.project_id === "app");
  assert.equal(binding.branch, "release");
  assert.equal(binding.preview_port, 3000);
  assert.equal(readSetting("cloud").agent, "pi");
  assert.equal(readSetting("cloud").auto, false);
  assert.equal(db.prepare("SELECT project FROM bugs WHERE id='b'").get().project, "org/unbound");
  assert.equal(db.prepare("SELECT webStatus FROM bug_import_fields WHERE id='b'").get().webStatus, "resolved");
  const supplement = readSupplement(db, "a");
  assert.deepEqual(supplement.document, document);
  assert.equal(supplement.images[0].dataUrl, "data:image/png;base64," + data.toString("base64"));
  const [file] = await prepareSupplementImages(db, "a", path.join(root, "attachments"));
  assert.deepEqual(readFileSync(file), data);
  db.exec("UPDATE bug_details SET note='桌面已编辑' WHERE id='a'; UPDATE bugs SET title='新标题' WHERE id='a'");
  const repeat = run();
  assert.equal(repeat.projectsAdded, 0);
  assert.equal(repeat.bugsAdded, 0);
  assert.equal(db.prepare("SELECT count(*) AS n FROM bug_supplement_images").get().n, 1);
  assert.equal(db.prepare("SELECT note FROM bug_details WHERE id='a'").get().note, "桌面已编辑");
  assert.equal(db.prepare("SELECT title FROM bugs WHERE id='a'").get().title, "新标题");
});

test("a corrupt screenshot rolls back every imported record", t => {
  const { db, run, file } = fixture(t);
  writeFileSync(file, "incomplete");
  assert.throws(run, /校验失败/);
  assert.equal(db.prepare("SELECT count(*) AS n FROM bugs").get().n, 0);
  assert.equal(db.prepare("SELECT count(*) AS n FROM settings").get().n, 1);
});

test("a shared ID in a different project cannot replace the desktop Bug", t => {
  const { db, run } = fixture(t);
  db.exec("INSERT INTO bugs VALUES('a','other/project','旧标题','',1)");
  assert.throws(run, /另一个项目/);
  assert.equal(db.prepare("SELECT queued FROM bugs WHERE id='a'").get().queued, 1);
  assert.equal(db.prepare("SELECT count(*) AS n FROM bugs").get().n, 1);
});
