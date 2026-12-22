/** After `vite build`: collects the licences and tells the service worker which files make up the app. */
import { createHash } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { CONTENT_POLICY } from "./policy.ts";

const root = new URL("../", import.meta.url);
const dist = new URL("dist/", root);
const text = (path: string): Promise<string> => readFile(new URL(path, root), "utf8");

const apache = await text("node_modules/typescript/LICENSE.txt");
if (!/^Apache License\s+Version 2\.0, January 2004/.test(apache)) throw new Error("the Apache licence text was not found");
await writeFile(new URL("lizenzen.txt", dist), [
  "Amy's Echo", await text("LICENSE"),
  "Pictures: Fluent Emoji, changed (colours, a few combined)", await text("src/pictures/LICENSE.txt"),
  "Font: Nunito", await text("node_modules/@fontsource-variable/nunito/LICENSE"),
  "Preact and @preact/signals", await text("node_modules/preact/LICENSE"),
  "Hand and pose tracker: MediaPipe Tasks Vision 0.10.35 with the models Hand Landmarker and Pose Landmarker (lite), Copyright Google LLC, unchanged, Apache License 2.0.",
  "Ear: speech embedding model (J. Lin, K. Kilgour, D. Roblek, M. Sharifi: Training Keyword Spotters with Limited and Synthesized Speech Data, 2020), Copyright Google LLC, weights converted to 16-bit numbers, Apache License 2.0.",
  "Hand shapes: the embedding part of MediaPipe's Gesture Recognizer, Copyright Google LLC, weights converted to 16-bit numbers and the depth input removed, Apache License 2.0.",
  apache,
].join("\n\n----------------------------------------\n\n"));

const folder = fileURLToPath(dist);
const files = (await readdir(folder, { recursive: true, withFileTypes: true }))
  .filter((entry) => entry.isFile() && entry.name !== "sw.js")
  .map((entry) => relative(folder, join(entry.parentPath, entry.name)).replaceAll("\\", "/")).sort();
const eye = files.filter((file) => file.startsWith("eye-"));
const app = files.filter((file) => !file.startsWith("eye-"));
const sums = await Promise.all(app.map(async (file): Promise<[string, string]> => [file === "index.html" ? "./" : `./${file}`, createHash("sha256").update(await readFile(new URL(file, dist))).digest("hex")]));

const place = new URL("sw.js", dist);
let worker = await readFile(place, "utf8");
const fill = (name: string, value: unknown): void => {
  const line = new RegExp(`^const ${name} = .*;$`, "m");
  if (!line.test(worker)) throw new Error(`sw.js: ${name} is missing`);
  worker = worker.replace(line, () => `const ${name} = ${JSON.stringify(value)};`);
};
fill("VERSION", createHash("sha256").update(JSON.stringify(sums)).digest("hex").slice(0, 12));
fill("APP", sums);
fill("EYE", eye.map((file) => `./${file}`));
fill("POLICY", CONTENT_POLICY);
await writeFile(place, worker);
console.log(`${app.length} files of the app and ${eye.length} of the hand tracker for use without internet`);
