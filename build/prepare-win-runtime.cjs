const fs = require("fs");
const path = require("path");

const REQUIRED_DLLS = [
  "vcruntime140.dll",
  "vcruntime140_1.dll",
  "msvcp140.dll",
  "msvcp140_1.dll",
  "msvcp140_atomic_wait.dll",
];

const outDir = path.resolve(__dirname, "win-runtime");
fs.mkdirSync(outDir, { recursive: true });

if (process.platform !== "win32") {
  console.log("[win-runtime] Non-Windows host; skipping VC++ DLL bundling.");
  process.exit(0);
}

const system32 = path.join(process.env.SystemRoot || "C:\\Windows", "System32");
const missing = [];

for (const dll of REQUIRED_DLLS) {
  const src = path.join(system32, dll);
  const dst = path.join(outDir, dll);
  if (fs.existsSync(src)) {
    fs.copyFileSync(src, dst);
    const size = fs.statSync(dst).size;
    console.log(`[win-runtime] Bundled ${dll} (${size.toLocaleString()} bytes)`);
  } else {
    missing.push(dll);
  }
}

if (missing.length > 0) {
  console.error(
    `[win-runtime] Missing x64 VC++ runtime DLL(s) in ${system32}: ${missing.join(", ")}`
  );
  process.exit(1);
}

console.log(`[win-runtime] All ${REQUIRED_DLLS.length} VC++ runtime DLLs ready in ${outDir}`);
