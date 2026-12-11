#!/usr/bin/env node
// Runs Vitest. On Windows, a working folder with a lowercase drive letter ("c:\...", as VS Code's
// terminal opens it) makes Vitest load itself twice, and every suite fails with "reading 'config'";
// so Vitest is started in the same folder spelled with an uppercase drive letter.
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const cwd = process.cwd().replace(/^[a-z]:/, (d) => d.toUpperCase());
// Both the folder and the CLI path need the uppercase drive letter.
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..").replace(/^[a-z]:/, (d) => d.toUpperCase());
const vitest = path.join(root, "node_modules", "vitest", "vitest.mjs"); // its CLI isn't an export
// Always a single run (`npm test -- path/to/file.spec.ts` runs one file); use `npx vitest` to watch.
const child = spawn(process.execPath, [vitest, "run", ...process.argv.slice(2)], { cwd, stdio: "inherit" });
child.on("exit", (code) => process.exit(code ?? 1));
