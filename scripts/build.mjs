import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const workerPath = resolve(root, "worker/index.js");
const pagePath = resolve(root, "worker/page.html");
const manifestPath = resolve(root, ".openai/hosting.json");
const outputPath = resolve(root, "dist/server/index.js");
const marker = 'const PAGE = "__SOONISH_PAGE__";';
const worker = readFileSync(workerPath, "utf8");
const page = readFileSync(pagePath, "utf8");
if (!worker.includes(marker)) throw new Error("Worker page marker is missing.");
if (worker.split(marker).length !== 2) throw new Error("Worker page marker must appear once.");
const bundled = worker.replace(marker, "const PAGE = " + JSON.stringify(page) + ";");
mkdirSync(dirname(outputPath), { recursive: true });
mkdirSync(resolve(root, "dist/.openai"), { recursive: true });
writeFileSync(outputPath, bundled);
copyFileSync(manifestPath, resolve(root, "dist/.openai/hosting.json"));

