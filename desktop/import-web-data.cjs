const { DatabaseSync } = require("node:sqlite");
const { createHash } = require("node:crypto");
const { lstatSync, readFileSync } = require("node:fs");
const path = require("node:path");
const { ensureWebBugTables } = require("./bug-supplements.cjs");

const projectQuery = `
  WITH known AS (
    SELECT source_project_id AS project_id,MAX(source_project) AS name FROM bugs
    WHERE source='yunxiao' AND source_project_id IS NOT NULL GROUP BY source_project_id
  ), ids AS (SELECT project_id FROM known UNION SELECT project_id FROM projects)
  SELECT ids.project_id,COALESCE(known.name,p.name,ids.project_id) AS name,
         p.repo_path,p.branch,p.test_command,p.preview_command,p.preview_env_files,p.preview_port
  FROM ids LEFT JOIN known USING(project_id) LEFT JOIN projects p USING(project_id) ORDER BY name,ids.project_id`;
const mimeTypes = { png: "image/png", jpg: "image/jpeg", gif: "image/gif", webp: "image/webp" };

function setting(db, key) {
  return JSON.parse(db.prepare("SELECT value FROM settings WHERE key=?").get(key)?.value ?? "null");
}

function saveSetting(db, key, value) {
  db.prepare("INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
    .run(key, JSON.stringify(value));
}

function mergeProjects(db, sourceProjects) {
  const existing = setting(db, "projects") || [];
  const projects = new Map(existing.map(row => [row.project_id, row]));
  for (const imported of sourceProjects) {
    const current = projects.get(imported.project_id);
    if (!current) {
      projects.set(imported.project_id, imported);
      continue;
    }
    if (imported.repo_path) {
      for (const key of ["repo_path", "branch", "test_command", "preview_command", "preview_port", "preview_env_files"]) {
        if (current[key] != null && JSON.stringify(current[key]) !== JSON.stringify(imported[key])) {
          throw Error(`项目「${imported.name}」已有不同的桌面绑定配置，已取消导入`);
        }
      }
    }
    projects.set(imported.project_id, { ...imported, ...current });
  }
  saveSetting(db, "projects", [...projects.values()]);
  return projects.size - existing.length;
}

function importBugs(db, bugs, org) {
  const current = db.prepare("SELECT project FROM bugs WHERE id=?");
  const addBug = db.prepare("INSERT INTO bugs(id,project,title,description,queued) VALUES(?,?,?,?,0)");
  const addDetails = db.prepare("INSERT INTO bug_details(id,status,priority,assignee,note) VALUES(?,?,?,'','') ON CONFLICT(id) DO NOTHING");
  const addMetadata = db.prepare(`INSERT INTO bug_import_fields(id,webStatus,sourceUrl,createdAt,updatedAt,resolvedAt)
    VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING`);
  let added = 0;
  for (const bug of bugs) {
    if (!bug.source_project_id || bug.source_project_id.includes("/")) throw Error("Web Bug 缺少有效的项目归属");
    const scope = org + "/" + bug.source_project_id;
    const existing = current.get(bug.bug_id);
    if (existing && existing.project !== scope) throw Error("同一 Bug 在桌面端属于另一个项目，已取消导入");
    if (!existing) {
      addBug.run(bug.bug_id, scope, bug.title, bug.description ?? "");
      added++;
    }
    addDetails.run(bug.bug_id, bug.source_status ?? "", bug.priority);
    addMetadata.run(bug.bug_id, bug.status, bug.source_url, bug.created_at, bug.updated_at, bug.resolved_at);
  }
  return added;
}

function importSupplements(db, rows, imageDir) {
  const findNote = db.prepare("SELECT note FROM bug_details WHERE id=?");
  const saveNote = db.prepare("UPDATE bug_details SET note=? WHERE id=?");
  const addDocument = db.prepare("INSERT INTO bug_supplements(id,document,revision,updated_at) VALUES(?,?,?,?) ON CONFLICT(id) DO NOTHING");
  const addImage = db.prepare("INSERT INTO bug_supplement_images(bug,position,name,mime,data) VALUES(?,?,?,?,?)");
  let count = 0;
  for (const row of rows) {
    const names = JSON.parse(row.image_names);
    if (!Array.isArray(names)) throw Error("Web 补充截图索引格式有误");
    count += names.length;
    if (row.document) JSON.parse(row.document);
    // A previously imported document may have been edited on the desktop.
    if (!addDocument.run(row.bug_id, row.document, row.revision, row.updated_at).changes) continue;
    const current = findNote.get(row.bug_id);
    if (current.note && current.note !== row.notes) throw Error("同一 Bug 已有不同的桌面补充说明，已取消导入");
    saveNote.run(row.notes, row.bug_id);
    for (const [position, name] of names.entries()) {
      if (typeof name !== "string" || !/^[a-f0-9]{64}\.(png|jpg|gif|webp)$/.test(name)) throw Error("Web 补充截图文件名无效");
      const file = path.join(imageDir, name);
      const info = lstatSync(file);
      if (!info.isFile() || info.size > 5_000_000) throw Error("Web 补充截图文件无效");
      const data = readFileSync(file);
      const [digest, extension] = name.split(".");
      if (createHash("sha256").update(data).digest("hex") !== digest) throw Error("Web 补充截图内容校验失败");
      addImage.run(row.bug_id, position, name, mimeTypes[extension], data);
    }
  }
  return count;
}

function importWebData({ sourcePath, db, org, project, apiBase }) {
  if (apiBase !== "https://openapi-rdc.aliyuncs.com") throw Error("云效 API 地址与桌面端不一致");
  if (!org?.trim() || !project?.trim() || [org, project].some(id => id.includes("/"))) throw Error("云效组织或项目范围无效");
  const source = new DatabaseSync(sourcePath, { readOnly: true });
  try {
    source.exec("PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; BEGIN");
    const projects = source.prepare(projectQuery).all().map(row => ({
      ...row, preview_env_files: JSON.parse(row.preview_env_files || "[]"),
    }));
    const bugs = source.prepare(`SELECT bug_id,source_project_id,title,description,source_status,priority,
      status,source_url,created_at,updated_at,resolved_at FROM bugs WHERE source='yunxiao' ORDER BY created_at,id`).all();
    const supplements = source.prepare(`SELECT s.bug_id,s.notes,s.image_names,s.document,s.revision,s.updated_at
      FROM bug_supplements s JOIN bugs b USING(bug_id) WHERE b.source='yunxiao'`).all();
    db.exec("BEGIN IMMEDIATE");
    try {
      const cloud = setting(db, "cloud");
      if (cloud && (cloud.org !== org || cloud.project !== project)) throw Error("桌面端已配置其他云效组织或项目范围，已取消导入");
      ensureWebBugTables(db);
      const projectsAdded = mergeProjects(db, projects);
      const bugsAdded = importBugs(db, bugs, org);
      const images = importSupplements(db, supplements, path.join(path.dirname(sourcePath), "feedback_images"));
      if (!cloud) {
        const binding = projects.find(row => row.project_id === project);
        saveSetting(db, "cloud", {
          org, project, apiBase, agent: setting(db, "defaultAgent") || "codex", auto: false,
          repo: binding?.repo_path || "", test: binding?.test_command || "", preview: binding?.preview_command || "",
        });
      }
      source.exec("COMMIT");
      db.exec("COMMIT");
      return { projects: projects.length, bindings: projects.filter(row => row.repo_path).length,
        bugs: bugs.length, supplements: supplements.length, images, projectsAdded, bugsAdded };
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  } finally {
    source.close();
  }
}

module.exports = { importWebData };
