const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const sourceDir = path.join(root, "build", "icon-source");
const iconsetPath = path.join(root, "build", "icon.iconset");
const outputPath = path.join(root, "build", "icon.icns");

// Every size has its own checked-in PNG, so the small ones stay on whole pixels.
// icon_16x16.png and icon_32x32.png are left out on purpose: macOS 26 puts a grey frame
// around those two in any .icns, and scales the @2x files down cleanly without them.
const sizes = [
  [32, "icon_16x16@2x.png"],
  [64, "icon_32x32@2x.png"],
  [128, "icon_128x128.png"],
  [256, "icon_128x128@2x.png"],
  [256, "icon_256x256.png"],
  [512, "icon_256x256@2x.png"],
  [512, "icon_512x512.png"],
  [1024, "icon_512x512@2x.png"],
].map(([size, filename]) => {
  const png = fs.readFileSync(path.join(sourceDir, `app-icon-${size}.png`));
  if (png.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a") {
    throw new Error(`app-icon-${size}.png is not a PNG`);
  }
  if (png.readUInt32BE(16) !== size || png.readUInt32BE(20) !== size) {
    throw new Error(`app-icon-${size}.png is not ${size}x${size}`);
  }
  return [filename, png];
});

if (process.platform !== "darwin") {
  throw new Error("macOS is required to generate build/icon.icns");
}

fs.rmSync(iconsetPath, { recursive: true, force: true });
fs.rmSync(outputPath, { force: true });
fs.mkdirSync(iconsetPath, { recursive: true });
for (const [filename, png] of sizes) fs.writeFileSync(path.join(iconsetPath, filename), png);

execFileSync("iconutil", ["-c", "icns", iconsetPath, "-o", outputPath], { stdio: "inherit" });
fs.rmSync(iconsetPath, { recursive: true, force: true });
console.log(`Generated ${path.relative(root, outputPath)} from build/icon-source.`);
