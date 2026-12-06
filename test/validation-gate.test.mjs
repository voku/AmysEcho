import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const runner = join(root, "scripts", "run-tests.mjs");
const cardsDirectory = join(root, ".agent-loop", "todo", "cards");

/** Runs the test runner with `args`; returns its result. A nested runner must not report into this test run. */
function runRunner(args, extraEnv = {}) {
  const env = { ...process.env, ...extraEnv };
  delete env.NODE_TEST_CONTEXT;
  // A safety net for the gate's own tests: the runner's timeout is what is tested.
  return spawnSync(process.execPath, [runner, ...args], { env, encoding: "utf8", timeout: 60_000 });
}

/** Runs the test runner on a new directory holding `files`; `pick` chooses the arguments (default: the directory). */
function runOn(files, { pick = (directory) => [directory], env = {} } = {}) {
  const directory = mkdtempSync(join(tmpdir(), "amys-echo-gate-"));
  try {
    for (const [name, text] of Object.entries(files)) writeFileSync(join(directory, name), text);
    return runRunner(pick(directory), env);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

const passing = 'import { test } from "node:test"; test("ok", () => {});';

test("the test runner fails when it finds no test file", () => {
  const result = runOn({ "notes.txt": "nothing to run" });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /no \*\.test\.mjs file/);
});

test("the test runner fails when the directory does not exist", () => {
  // A path below a new directory: no other run can have made it.
  const result = runOn({}, { pick: (directory) => [join(directory, "missing")] });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /cannot read/);
});

test("the test runner fails when the files hold no test or only skipped tests", () => {
  const none = runOn({ "empty.test.mjs": "export const nothing = 1;" });
  assert.notEqual(none.status, 0);
  assert.match(none.stderr, /no test passed/);

  const skipped = runOn({
    "skipped.test.mjs": 'import { test } from "node:test"; test("later", { skip: true }, () => {});',
  });
  assert.notEqual(skipped.status, 0);
  assert.match(skipped.stderr, /no test passed/);
});

test("the test runner passes with one passing test and fails with one failing test", () => {
  assert.equal(runOn({ "one.test.mjs": passing }).status, 0);

  const failing = runOn({
    "one.test.mjs": passing,
    "two.test.mjs": 'import { test } from "node:test"; test("bad", () => { throw new Error("no"); });',
  });
  assert.notEqual(failing.status, 0);
});

test("the test runner takes files and directories as arguments (npm test -- <file>)", () => {
  const files = {
    "one.test.mjs": passing,
    "two.test.mjs": 'import { test } from "node:test"; test("bad", () => { throw new Error("no"); });',
  };
  assert.equal(runOn(files, { pick: (directory) => [join(directory, "one.test.mjs")] }).status, 0, "only the passing file");
  assert.notEqual(runOn(files, { pick: (directory) => [join(directory, "two.test.mjs")] }).status, 0, "only the failing file");
  assert.notEqual(runOn(files, { pick: (directory) => [join(directory, "one.test.mjs"), join(directory, "two.test.mjs")] }).status, 0, "both files");
  const nested = runOn({ "one.test.mjs": passing }, { pick: (directory) => [directory, join(directory, "one.test.mjs")] });
  assert.equal(nested.status, 0, "a directory and a file");
  assert.equal(nested.stdout.match(/✔ ok/g)?.length, 1, "a file named twice runs once");
  const missing = runOn(files, { pick: (directory) => [join(directory, "one.test.mjs"), join(directory, "gone.test.mjs")] });
  assert.notEqual(missing.status, 0, "a file that is not there");
  assert.match(missing.stderr, /cannot read/);
});

test("the test runner fails a test that never settles instead of hanging", () => {
  // Node 22 cancels the pending test when the file's event loop drains; Node 24 ends it by the
  // timeout. The timeout also bounds starting each file's process, so it leaves room for a loaded
  // machine: at 500 ms other file entries were cancelled too.
  const started = Date.now();
  const result = runOn({
    "one.test.mjs": passing,
    "hang.test.mjs": 'import { test } from "node:test"; test("hangs", () => new Promise(() => {}));',
  }, { env: { RUN_TESTS_TIMEOUT_MS: "5000" } });
  assert.equal(result.error, undefined, "the runner ended by itself");
  assert.notEqual(result.status, 0);
  assert.match(result.stdout, /✖ hangs/);
  // A colour reset may follow the count when the outer run writes to a terminal.
  assert.match(result.stdout, /cancelled 1(?!\d)/, "only the hanging test");
  assert.match(result.stdout, /✔ ok/, "the passing test still passes");
  assert.ok(Date.now() - started < 30_000);
});

test("a failing todo test does not fail the run, as with node --test; todo tests alone are no passing test", () => {
  const todo = 'import { test } from "node:test"; test("later", { todo: true }, () => { throw new Error("not yet"); });';
  assert.equal(runOn({ "one.test.mjs": passing, "todo.test.mjs": todo }).status, 0);
  const alone = runOn({ "todo.test.mjs": todo });
  assert.notEqual(alone.status, 0);
  assert.match(alone.stderr, /no test passed/);
});

test("npm test uses the test runner", () => {
  const scripts = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).scripts;
  assert.equal(scripts.test, "node scripts/run-tests.mjs");
  assert.match(scripts.verify, /npm test/);
});

/**
 * The metadata of a board card as agent-kanban reads it (`BulletMetadata::parseUpToFirstSection`,
 * vendor/voku/agent-kanban/src/Repository/BulletMetadata.php): each trimmed `- **Label:** value`
 * line before the first `## ` heading; label and value trimmed. agent-kanban refuses a card with a
 * field twice; here the first one counts.
 */
function cardFields(cardText) {
  const fields = new Map();
  for (const line of cardText.replace(/\r\n?/g, "\n").split("\n")) {
    if (line.startsWith("## ")) break;
    const match = /^-\s*\*\*([^*]+):\*\*\s*(.*)$/.exec(line.trim());
    if (match === null) continue;
    const label = match[1].trim();
    if (!fields.has(label)) fields.set(label, match[2].trim());
  }
  return fields;
}

/** A card with a Validation field that is not work for a person (`human` domain, validated by hand). */
function isAutomated(fields) {
  return fields.has("Validation") && fields.get("Domain") !== "human";
}

const INSTALL = "npm ci --ignore-scripts";
const VERIFY = "npm run verify";

/** Why a card's validation is not acceptable, or null when it is or the card is not checked. */
function validationProblem(cardText) {
  const fields = cardFields(cardText);
  if (!isAutomated(fields)) return null;
  // Whole commands only: "npm run verify || true" is not "npm run verify".
  const commands = fields.get("Validation").split("&&").map((command) => command.trim());
  const install = commands.indexOf(INSTALL);
  const verify = commands.indexOf(VERIFY);
  if (verify === -1) return `does not name ${VERIFY} as a command of its own`;
  if (install === -1) return `does not name ${INSTALL} as a command of its own`;
  if (install > verify) return `names ${VERIFY} before ${INSTALL}`;
  return null;
}

/**
 * The problems of the automated cards in `directory`, or null when there is nothing to check: no
 * board directory, or no automated card. Closing the last automated card must not turn main red.
 */
function boardProblems(directory) {
  let names;
  try {
    names = readdirSync(directory).filter((name) => name.endsWith(".md"));
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
  const cards = names.map((name) => ({ name, text: readFileSync(join(directory, name), "utf8") }));
  if (!cards.some((card) => isAutomated(cardFields(card.text)))) return null;
  return cards.flatMap((card) => {
    const problem = validationProblem(card.text);
    return problem === null ? [] : [`${card.name}: ${problem}`];
  });
}

const card = (field, domain = "product") =>
  `# NG-0: Example\n\n- **Lane:** READY\n- **Domain:** ${domain}\n- **Validation:** ${field}\n`;

test("the card check accepts the two commands in order and names what is missing", () => {
  assert.equal(validationProblem(card("npm ci --ignore-scripts && npm run verify")), null);
  assert.equal(validationProblem(card("npm ci --ignore-scripts && npm run verify && npm audit")), null);
  assert.equal(validationProblem("# NG-0: Example\n\n- **Lane:** HUMAN\n"), null);
  assert.equal(validationProblem(card("Manual protocol on the device", "human")), null);
  assert.match(validationProblem(card("Manual protocol on the device", "humane")), /npm run verify/);
  assert.match(validationProblem(card("npm test")), /npm run verify/);
  assert.match(validationProblem(card("")), /npm run verify/);
  assert.match(validationProblem(card("npm run verify")), /npm ci/);
  assert.match(validationProblem(card("npm run verify && npm ci --ignore-scripts")), /before/);
});

test("the card check matches whole commands and reads fields as agent-kanban does", () => {
  // Substrings are not commands.
  assert.match(validationProblem(card("npm ci --ignore-scripts && npm run verify || true")), /npm run verify as a command/);
  assert.match(validationProblem(card("npm ci --ignore-scripts && npm run verify:fast")), /npm run verify as a command/);
  assert.match(validationProblem(card("npm ci --ignore-scripts --force && npm run verify")), /npm ci --ignore-scripts as a command/);
  assert.equal(validationProblem(card("  npm ci --ignore-scripts&&npm run verify  ")), null, "spaces around && do not matter");
  // agent-kanban's grammar: indented bullets, no space after "-", spaces before the value.
  assert.match(validationProblem("# NG-0\n\n  -**Validation:**   npm test\n"), /npm run verify/, "an unusual spelling is still checked");
  assert.equal(validationProblem("# NG-0\n\n-  **Domain:**  human \n- **Validation:** by hand\n"), null, "and so is the domain");
  // Only the metadata before the first section counts.
  assert.equal(validationProblem("# NG-0\n\n- **Lane:** READY\n\n## Notes\n- **Validation:** npm test\n"), null);
  // The first of two fields counts (agent-kanban refuses such a card).
  assert.match(validationProblem(`${card("npm test")}- **Validation:** npm ci --ignore-scripts && npm run verify\n`), /npm run verify/);
});

test("the board check: no board or no automated card is nothing to check; a bad card is named", () => {
  const base = mkdtempSync(join(tmpdir(), "amys-echo-board-"));
  try {
    assert.equal(boardProblems(join(base, "missing")), null, "no board directory");
    assert.equal(boardProblems(base), null, "an empty board");
    writeFileSync(join(base, "NG-1.md"), card("Manual protocol on the device", "human"));
    writeFileSync(join(base, "NG-2.md"), "# NG-2: No validation\n\n- **Lane:** BACKLOG\n");
    assert.equal(boardProblems(base), null, "only a human card and a card without Validation");
    writeFileSync(join(base, "NG-3.md"), card("npm ci --ignore-scripts && npm run verify"));
    assert.deepEqual(boardProblems(base), []);
    writeFileSync(join(base, "NG-4.md"), card("npm run verify || true"));
    assert.deepEqual(boardProblems(base), ["NG-4.md: does not name npm run verify as a command of its own"]);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("every automated board card names the validation commands", (t) => {
  const problems = boardProblems(cardsDirectory);
  if (problems === null) {
    t.skip(`no automated card in ${cardsDirectory}: nothing to check`);
    return;
  }
  assert.deepEqual(problems, []);
});
