// Compiles the Blue Book scripts in bluebook/ to plain JavaScript in out/bluebook/, so the app
// runs them with the Node.js built into Electron: no tsx, and no per-OS esbuild binary at run time.
// Only types are removed; each file stays a separate module, so the "run main() when started
// directly" check at the bottom of each script keeps working.
import { build } from "esbuild";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const outdir = path.join(root, "out", "bluebook");
const entries = ["bluebook-search.ts", "bluebook-agent.ts"].map((f) => path.join(root, "bluebook", f));

// Empty the folder rather than delete it: Windows refuses to delete a folder a shell has open.
fs.mkdirSync(outdir, { recursive: true });
for (const f of fs.readdirSync(outdir)) fs.rmSync(path.join(outdir, f), { recursive: true, force: true });
await build({
  entryPoints: entries,
  outdir,
  outExtension: { ".js": ".mjs" },
  format: "esm",
  platform: "node",
  target: "node20",
  bundle: false,
  logLevel: "warning",
});

// The sources import each other as "./x.ts"; point those imports at the compiled .mjs files.
for (const f of fs.readdirSync(outdir)) {
  const file = path.join(outdir, f);
  const code = fs.readFileSync(file, "utf8");
  fs.writeFileSync(file, code.replace(/(["'])(\.\.?\/[^"']+)\.ts\1/g, "$1$2.mjs$1"));
}
console.log(`Blue Book scripts compiled to ${path.relative(root, outdir)}`);
