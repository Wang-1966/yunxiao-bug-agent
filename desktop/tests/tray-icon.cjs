const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { createTrayIcon } = require("../tray-icon.cjs");

function readPngDimensions(filePath) {
  const buf = fs.readFileSync(filePath);
  assert.equal(buf.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
  };
}

test("trayTemplate.png (@1x) 与 trayTemplate@2x.png (@2x) 存在且尺寸符合 18×18 / 36×36", () => {
  const assetsDir = path.join(__dirname, "..", "assets");
  assert.deepEqual(readPngDimensions(path.join(assetsDir, "trayTemplate.png")), {
    width: 18,
    height: 18,
  });
  assert.deepEqual(readPngDimensions(path.join(assetsDir, "trayTemplate@2x.png")), {
    width: 36,
    height: 36,
  });
});

test("createTrayIcon 注册 @1x 和 @2x 图像并在 darwin 上启用 TemplateImage", () => {
  const added = [];
  let templateFlag = false;
  const mockNativeImage = {
    createEmpty() {
      return {
        addRepresentation(rep) {
          added.push(rep);
        },
        isEmpty() {
          return added.length === 0;
        },
        setTemplateImage(flag) {
          templateFlag = flag;
        },
      };
    },
  };

  createTrayIcon(mockNativeImage);
  assert.equal(added.length, 2);
  assert.deepEqual(
    added.map(({ scaleFactor, width, height }) => ({ scaleFactor, width, height })),
    [
      { scaleFactor: 1.0, width: 18, height: 18 },
      { scaleFactor: 2.0, width: 36, height: 36 },
    ],
  );
  assert.ok(Buffer.isBuffer(added[0].buffer) && added[0].buffer.length > 0);
  assert.ok(Buffer.isBuffer(added[1].buffer) && added[1].buffer.length > 0);
  if (process.platform === "darwin") {
    assert.equal(templateFlag, true);
  }
});
