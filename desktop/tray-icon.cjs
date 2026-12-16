const fs = require("node:fs");
const path = require("node:path");

/**
 * Load the @1x/@2x monochrome template icon for the macOS menu bar tray.
 */
function createTrayIcon(nativeImage, assetsDir = path.join(__dirname, "assets")) {
  const icon = nativeImage.createEmpty();
  const representations = [
    { file: "trayTemplate.png", scaleFactor: 1.0, width: 18, height: 18 },
    { file: "trayTemplate@2x.png", scaleFactor: 2.0, width: 36, height: 36 },
  ];
  for (const { file, scaleFactor, width, height } of representations) {
    const filePath = path.join(assetsDir, file);
    if (!fs.existsSync(filePath)) continue;
    icon.addRepresentation({
      scaleFactor,
      width,
      height,
      buffer: fs.readFileSync(filePath),
    });
  }
  if (process.platform === "darwin" && !icon.isEmpty()) {
    icon.setTemplateImage(true);
  }
  return icon;
}

module.exports = { createTrayIcon };
