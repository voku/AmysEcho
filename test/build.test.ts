/** Checks the built app in dist/, the committed models and the task board. Run `npm run build` first, as `npm run verify` does. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { KERNEL, SOURCE } from "../src/net/kernel.ts";
import { firstWords } from "../src/data/vocabulary.ts";
import { CONTENT_POLICY } from "../scripts/policy.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const dist = join(root, "dist");
const read = (path: string): string => readFileSync(join(root, path), "utf8");
const sum = (bytes: Buffer | string): string => createHash("sha256").update(bytes).digest("hex");
const files = readdirSync(dist, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => relative(dist, join(entry.parentPath, entry.name)));

test("the committed models are the ones the documentation describes", () => {
  const described = read("docs/assets.md");
  for (const name of ["ear.bin", "hand.bin"]) assert.ok(described.includes(sum(readFileSync(join(root, "src/models", name)))), `docs/assets.md names the sum of ${name}`);
});

test("the WebAssembly loop is built from the C file beside it", () => {
  assert.equal(SOURCE, sum(read("src/net/kernel.c")), "run node scripts/build-kernel.ts");
  assert.ok(WebAssembly.validate(Buffer.from(KERNEL, "base64")));
});

test("every picture a word names is there", () => {
  for (const word of firstWords()) assert.ok(existsSync(join(root, "src/pictures", `${word.picture.slice(4)}.svg`)), word.picture);
});

test("the service worker keeps every file of the app", () => {
  const worker = read("dist/sw.js");
  const list = <T>(name: string): T[] => JSON.parse(new RegExp(`^const ${name} = (.*);$`, "m").exec(worker)![1]!) as T[];
  const app = list<[string, string]>("APP");
  for (const [path, expected] of app) assert.equal(sum(readFileSync(join(dist, path === "./" ? "index.html" : path))), expected, path);
  const kept = [...app.map(([path]) => path), ...list<string>("EYE")].map((path) => path.replace(/^\.\//, ""));
  assert.deepEqual(kept.filter((path) => path !== "").sort(), files.filter((file) => file !== "sw.js" && file !== "index.html").sort());
  assert.ok(kept.includes(""), "and the page itself");
  assert.match(worker, /^const VERSION = "[0-9a-f]{12}";$/m);
});

test("two versions of the app never share the name of a file that differs", () => {
  // A window may show the version before while the next one already answers. It has to get its own files.
  const rest = files.map((file) => file.replaceAll("\\", "/")).filter((file) => !/^(?:assets\/.+-[\w-]{8}\.\w+|eye-[0-9a-f]{12}\/.+)$/.test(file));
  assert.deepEqual(rest.sort(), ["apple-touch-icon.png", "icon-192.png", "icon-512.png", "icon-maskable.png", "icon.svg", "index.html", "lizenzen.txt", "manifest.webmanifest", "sw.js"]);
});

test("the page may load from its own address only", () => {
  const page = read("dist/index.html").replaceAll("&#39;", "'");
  assert.ok(page.includes(`content="${CONTENT_POLICY}"`));
  assert.ok(page.indexOf("Content-Security-Policy") < page.indexOf("<script"), "the policy comes before everything it is for");
  assert.ok(!/(?:src|href)="(?:https?:)?\/\//.test(page));
  assert.ok(!/https?:|\*/.test(CONTENT_POLICY));
  assert.match(CONTENT_POLICY, /connect-src 'self'/);
});

test("the built code holds no address of a measuring service", () => {
  // Newer versions of the hand tracker report their use to Google; the pinned one does not.
  for (const file of files.filter((name) => name.endsWith(".js"))) assert.ok(!/odml|play\.googleapis\.com|google-analytics/i.test(readFileSync(join(dist, file), "utf8")), file);
});

test("licences of everything that is passed on are in the app", () => {
  const notices = read("dist/lizenzen.txt");
  for (const name of ["Fluent Emoji", "Nunito", "Preact", "MediaPipe", "speech embedding", "Apache License"]) assert.ok(notices.includes(name), name);
});

test("the app stays small enough for a slow connection", () => {
  const app = files.filter((file) => !file.startsWith("eye-")).reduce((bytes, file) => bytes + statSync(join(dist, file)).size, 0);
  assert.ok(app < 3_000_000, `${app} bytes`);
});

/** The fields of a board card: `- **Label:** value` before the first heading of a section. */
function cardFields(card: string): Map<string, string> {
  const head = card.replace(/\r\n?/g, "\n").split(/^## /m)[0]!;
  return new Map([...head.matchAll(/^\s*-\s*\*\*([^*]+):\*\*[ \t]*(.*)$/gm)].map((match) => [match[1]!.trim(), match[2]!.trim()] as const).reverse());
}
const problem = (card: string): string | null => {
  const fields = cardFields(card);
  if (!fields.has("Validation") || fields.get("Domain") === "human") return null;
  // Whole commands only: "npm run verify || true" is not "npm run verify".
  const commands = fields.get("Validation")!.split("&&").map((command) => command.trim());
  const [install, verify] = ["npm ci --ignore-scripts", "npm run verify"].map((command) => commands.indexOf(command)) as [number, number];
  return install >= 0 && verify > install ? null : `validation is "${fields.get("Validation")}"`;
};

test("every card of the board is validated by the two commands, in order", () => {
  const card = (validation: string, domain = "product"): string => `# NG-0\n\n- **Domain:** ${domain}\n- **Validation:** ${validation}\n\n## Text\n- **Validation:** none\n`;
  assert.equal(problem(card("npm ci --ignore-scripts && npm run verify && npm audit")), null);
  assert.equal(problem(card("by hand", "human")), null);
  for (const bad of ["", "npm test", "npm run verify", "npm run verify && npm ci --ignore-scripts", "npm ci --ignore-scripts && npm run verify || true"]) assert.notEqual(problem(card(bad)), null, bad);
  const cards = join(root, ".agent-loop/todo/cards");
  if (!existsSync(cards)) return;
  assert.deepEqual(readdirSync(cards).filter((name) => name.endsWith(".md")).flatMap((name) => { const found = problem(readFileSync(join(cards, name), "utf8")); return found === null ? [] : [`${name}: ${found}`]; }), []);
});
