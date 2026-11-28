import fs from "node:fs";
import path from "node:path";

const rootDir = process.cwd();
const distDir = path.join(rootDir, "dist");
const exePath = path.join(rootDir, "src-tauri", "target", "release", "ticknest.exe");
const manifestPath = path.join(rootDir, "Package.appxmanifest");
const assetsDir = path.join(rootDir, "Assets");

for (const required of [exePath, manifestPath, assetsDir]) {
  if (!fs.existsSync(required)) {
    throw new Error(`Missing required MSIX input: ${required}`);
  }
}

fs.rmSync(distDir, { recursive: true, force: true });
fs.mkdirSync(distDir, { recursive: true });

fs.copyFileSync(exePath, path.join(distDir, "ticknest.exe"));
fs.copyFileSync(manifestPath, path.join(distDir, "Package.appxmanifest"));
fs.cpSync(assetsDir, path.join(distDir, "Assets"), { recursive: true });

console.log("Staged MSIX layout in dist/");
console.log("- dist/ticknest.exe");
console.log("- dist/Package.appxmanifest");
console.log("- dist/Assets/");
