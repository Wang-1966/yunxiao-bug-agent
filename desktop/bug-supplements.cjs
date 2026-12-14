const path = require("node:path");
const { mkdir, mkdtemp, rm, writeFile } = require("node:fs/promises");

function ensureWebBugTables(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS bug_import_fields(
      id TEXT PRIMARY KEY, webStatus TEXT, sourceUrl TEXT, createdAt TEXT, updatedAt TEXT, resolvedAt TEXT
    );
    CREATE TABLE IF NOT EXISTS bug_supplements(
      id TEXT PRIMARY KEY, document TEXT, revision INTEGER NOT NULL, updated_at TEXT
    );
    CREATE TABLE IF NOT EXISTS bug_supplement_images(
      bug TEXT NOT NULL, position INTEGER NOT NULL, name TEXT NOT NULL, mime TEXT NOT NULL, data BLOB NOT NULL,
      PRIMARY KEY(bug, position)
    );
  `);
  if (!db.prepare("PRAGMA table_info(bug_import_fields)").all().some(column => column.name === "localRepair"))
    db.exec("ALTER TABLE bug_import_fields ADD COLUMN localRepair INTEGER");
}

function supplementImages(db, id) {
  return db.prepare("SELECT name,mime,data FROM bug_supplement_images WHERE bug=? ORDER BY position").all(id);
}

function readSupplement(db, id) {
  const row = db.prepare("SELECT document,revision,updated_at AS updatedAt FROM bug_supplements WHERE id=?").get(id);
  if (!row) return null;
  return {
    ...row,
    document: row.document ? JSON.parse(row.document) : null,
    images: supplementImages(db, id).map(({ name, mime, data }) => ({
      name, mime, dataUrl: `data:${mime};base64,${Buffer.from(data).toString("base64")}`,
    })),
  };
}

async function prepareSupplementImages(db, id, rootDir) {
  const images = supplementImages(db, id);
  if (!images.length) return [];
  await mkdir(rootDir, { recursive: true });
  const dir = await mkdtemp(path.join(rootDir, "supplement-"));
  const files = [];
  try {
    for (const { name, data } of images) {
      const file = path.join(dir, `${files.length + 1}-${path.basename(name)}`);
      await writeFile(file, data, { mode: 0o600 });
      files.push(file);
    }
    return files;
  } catch (error) {
    await rm(dir, { recursive: true, force: true });
    throw error;
  }
}

module.exports = { ensureWebBugTables, readSupplement, prepareSupplementImages };
