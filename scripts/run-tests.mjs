// Runs the given test files and directories (default: test/) and fails when no test ran.
// `node --test <glob>` exits 0 when the glob matches nothing, so a renamed
// directory or a broken build step could pass the gate without testing anything.
//
//   node scripts/run-tests.mjs                     every test/*.test.mjs
//   node scripts/run-tests.mjs test/browser        every *.test.mjs in that directory
//   node scripts/run-tests.mjs test/a.test.mjs ... these files (npm test -- <file>)
//
// Each test has a timeout (5 minutes, or RUN_TESTS_TIMEOUT_MS): a test that never settles fails
// instead of hanging the run. A failing `todo` test does not fail the run, as with `node --test`:
// it marks known unfinished work.
import { readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { run } from "node:test";
import { spec } from "node:test/reporters";

// Generous: the slowest browser test takes well under a minute. The variable is for the gate's own tests.
const DEFAULT_TIMEOUT_MS = 5 * 60_000;
const fromEnv = Number(process.env.RUN_TESTS_TIMEOUT_MS);
const timeout = Number.isInteger(fromEnv) && fromEnv > 0 ? fromEnv : DEFAULT_TIMEOUT_MS;

const targets = process.argv.slice(2);
if (targets.length === 0) targets.push("test");

const files = [];
for (const target of targets) {
  const path = resolve(target);
  try {
    if (statSync(path).isDirectory()) {
      files.push(...readdirSync(path).filter((name) => name.endsWith(".test.mjs")).sort().map((name) => join(path, name)));
    } else {
      files.push(path);
    }
  } catch (error) {
    console.error(`run-tests: cannot read ${path}: ${error.message}`);
    process.exit(1);
  }
}

// A file named twice (or by its directory and itself) runs once.
const unique = [...new Set(files)];
if (unique.length === 0) {
  console.error(`run-tests: no *.test.mjs file in ${targets.map((target) => resolve(target)).join(", ")}`);
  process.exit(1);
}

const fileSet = new Set(unique);
let passed = 0;
let failed = 0;

// Some Node versions report each file as a test of its own; those do not count.
const isRealTest = (data) => data.details?.type !== "suite" && !fileSet.has(data.name);

const stream = run({ files: unique, concurrency: true, timeout });
stream.on("test:pass", (data) => {
  if (isRealTest(data) && data.skip === undefined && data.todo === undefined) passed += 1;
});
stream.on("test:fail", (data) => {
  if (data.todo === undefined) failed += 1;
});
stream.compose(spec).pipe(process.stdout);

stream.on("end", () => {
  if (failed > 0) {
    process.exitCode = 1;
    return;
  }
  if (passed === 0) {
    console.error(`run-tests: ${unique.length} test file(s), but no test passed`);
    process.exitCode = 1;
  }
});
