/**
 * The private evaluation tool (card NG-5). Everything here is synthetic: generated gestures written
 * into a made-up profile export. Files are written to a temporary directory outside the repository.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { EXPORT_FORMAT, EXPORT_VERSION, parseProfileExport } from "../dist/profiles/backup.js";
import { MIN_BACKUP_ITERATIONS, encryptBackup } from "../dist/profiles/backup-file.js";
import { makeProfile, newProfileId } from "../dist/profiles/profile.js";
import { evaluateBySession } from "../dist/recognition/evaluate.js";
import { createExampleRecord, parseExampleRecord } from "../dist/recognition/examples.js";
import { buildFeatureSequence } from "../dist/recognition/features.js";
import { createGesture, createSession, renderGesture } from "../dist/recognition/synthetic.js";
import {
  PrivateEvaluationError, evaluatePrivateProfile, formatPrivateEvaluation, privateEvaluationJson, readExamples, sessionOf,
} from "../dist/recognition/private-eval.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const SCRIPT = join(ROOT, "scripts", "evaluate-profile.mjs");
const NAME = "Synthetisches Kind";
const PASSWORD = "synthetisch-123";
const DAYS = ["2026-03-01", "2026-03-02", "2026-03-03", "2026-03-04"];
/** Concept and generated gesture; "d" is never taught. */
const GESTURES = { a: 1, b: 2, c: 3, d: 4 };

function sequenceOf(gesture, day, repeat) {
  const result = buildFeatureSequence(renderGesture(createGesture(gesture, "right"), {
    seed: gesture * 1000 + day * 10 + repeat, session: createSession(100 + day), sloppiness: 0.5, disturbance: { restBeforeMs: 300, restAfterMs: 300 },
  }));
  assert.equal(result.ok, true, result.reason);
  return result.sequence;
}

/** A synthetic export: day 0 teaches a, b, c (3 each); later days hold 2 recordings each of a, b, c and d. */
function syntheticExport() {
  const data = {};
  let id = 0;
  DAYS.forEach((day, dayIndex) => {
    for (const [conceptId, gesture] of Object.entries(GESTURES)) {
      if (dayIndex === 0 && conceptId === "d") continue;
      const repeats = dayIndex === 0 ? 3 : 2;
      for (let repeat = 0; repeat < repeats; repeat += 1) {
        const record = createExampleRecord(conceptId, sequenceOf(gesture, dayIndex, repeat), {
          capturedAt: new Date(`${day}T10:${String(repeat).padStart(2, "0")}:00.000Z`), frames: 40, durationMs: 2000,
        });
        data[`gesture.${conceptId}.${(id += 1).toString(16).padStart(12, "0")}`] = record;
      }
    }
  });
  data["board.settings"] = { unrelated: true };
  return parseProfileExport({
    format: EXPORT_FORMAT, version: EXPORT_VERSION, exportedAt: "2026-03-05T08:00:00.000Z",
    profile: makeProfile(newProfileId(), NAME, Object.keys(GESTURES)), data,
  });
}

const DOCUMENT = syntheticExport();
const UTC = { timeZone: "UTC" };

/** The attempts of an export as evaluateBySession takes them, with `unknown` concepts as null. */
function attemptsOf(document, days, unknown) {
  return Object.entries(document.data)
    .filter(([name]) => name.startsWith("gesture."))
    .map(([, value]) => parseExampleRecord(value))
    .filter(({ record }) => days.includes(record.capturedAt.slice(0, 10)))
    .map(({ record, sequence }) => ({ conceptId: unknown.includes(record.conceptId) ? null : record.conceptId, sessionId: record.capturedAt.slice(0, 10), sequence }));
}

test("private eval: a capture time becomes the calendar day of the given time zone", () => {
  assert.equal(sessionOf("2026-03-01T23:30:00.000Z", "UTC"), "2026-03-01");
  assert.equal(sessionOf("2026-03-01T23:30:00.000Z", "Europe/Berlin"), "2026-03-02");
  assert.throws(() => sessionOf("2026-03-01T10:00:00.000Z", "Nowhere/Nothing"), RangeError);
});

test("private eval: without roles the oldest day teaches, the next tunes and later days evaluate; every day is listed with its role", () => {
  const result = evaluatePrivateProfile(DOCUMENT, UTC);
  assert.deepEqual(result.sessions, [
    { id: DAYS[0], role: "teaching", examples: 9 },
    { id: DAYS[1], role: "tuning", examples: 8 },
    { id: DAYS[2], role: "evaluation", examples: 8 },
    { id: DAYS[3], role: "evaluation", examples: 8 },
  ]);
  assert.deepEqual(result.tuning.map((score) => score.session), [DAYS[1]]);
  assert.deepEqual(result.evaluation.map((score) => score.session), [DAYS[2], DAYS[3]]);
  assert.equal(result.overall.session, "all");
  const text = formatPrivateEvaluation(result);
  for (const label of ["teaching", "tuning", "evaluation", "top-1", "top-3", "wrong concept spoken", "unknown rejected", "unknown accepted", "all evaluation sessions"]) {
    assert.ok(text.includes(label), label);
  }
});

test("private eval: with two days the older teaches and the newer evaluates; one day is refused", () => {
  const two = { ...DOCUMENT, data: Object.fromEntries(Object.entries(DOCUMENT.data).filter(([, value]) => !String(value.capturedAt).startsWith(DAYS[2]) && !String(value.capturedAt).startsWith(DAYS[3]))) };
  assert.deepEqual(evaluatePrivateProfile(two, UTC).sessions.map((session) => session.role), ["teaching", "evaluation"]);
  const one = { ...DOCUMENT, data: Object.fromEntries(Object.entries(DOCUMENT.data).filter(([, value]) => String(value.capturedAt).startsWith(DAYS[0]))) };
  assert.throws(() => evaluatePrivateProfile(one, UTC), PrivateEvaluationError);
});

test("private eval: each session and the evaluation sessions together score exactly as evaluateBySession on the same split; tuning is never pooled", () => {
  const result = evaluatePrivateProfile(DOCUMENT, UTC);
  const expected = (days) => evaluateBySession(attemptsOf(DOCUMENT, [DAYS[0], ...days], ["d"]), [DAYS[0]]);
  assert.deepEqual(result.tuning[0].report, expected([DAYS[1]]));
  assert.deepEqual(result.evaluation[0].report, expected([DAYS[2]]));
  assert.deepEqual(result.evaluation[1].report, expected([DAYS[3]]));
  assert.deepEqual(result.overall.report, expected([DAYS[2], DAYS[3]]));
  assert.equal(result.overall.report.knownAttempts, 12);
  assert.equal(result.overall.report.examples, 9);
});

test("private eval: explicit roles must be disjoint, name days with examples, and include teaching and evaluation", () => {
  const roles = (teaching, tuning, evaluation) => () => evaluatePrivateProfile(DOCUMENT, { ...UTC, teaching, tuning, evaluation });
  assert.throws(roles([DAYS[0]], [DAYS[1]], [DAYS[1]]), /cannot be both tuning and evaluation/);
  assert.throws(roles([DAYS[0]], [], [DAYS[0]]), /cannot be both teaching and evaluation/);
  assert.throws(roles([DAYS[0]], [], ["2026-04-01"]), /has no examples/);
  assert.throws(roles([], [], [DAYS[2]]), /no teaching session/);
  assert.throws(roles([DAYS[0]], [DAYS[1]], []), /no evaluation session/);
  const chosen = evaluatePrivateProfile(DOCUMENT, { ...UTC, teaching: [DAYS[0], DAYS[1]], evaluation: [DAYS[3]] });
  assert.deepEqual(chosen.sessions.map((session) => session.role), ["teaching", "teaching", null, "evaluation"]);
  assert.equal(chosen.tuning.length, 0);
  // Day 1 teaches "d" as well, so nothing is unknown here.
  assert.equal(chosen.unknownConcepts, 0);
  assert.deepEqual(chosen.overall.report, evaluateBySession(attemptsOf(DOCUMENT, [DAYS[0], DAYS[1], DAYS[3]], []), [DAYS[0], DAYS[1]]));
  assert.ok(formatPrivateEvaluation(chosen).includes("not used"));
});

test("private eval: untaught and held-out concepts are unknown movements, and a held-out concept is not taught", () => {
  const plain = evaluatePrivateProfile(DOCUMENT, UTC);
  assert.equal(plain.unknownConcepts, 1);
  assert.equal(plain.overall.report.unknownAttempts, 4);
  const held = evaluatePrivateProfile(DOCUMENT, { ...UTC, unknownConcepts: ["a"] });
  assert.equal(held.unknownConcepts, 2);
  assert.equal(held.overall.report.unknownAttempts, 8);
  assert.equal(held.overall.report.examples, 6);
  const teachingWithoutA = attemptsOf(DOCUMENT, [DAYS[0]], []).filter((attempt) => attempt.conceptId !== "a");
  assert.deepEqual(held.overall.report, evaluateBySession([...teachingWithoutA, ...attemptsOf(DOCUMENT, [DAYS[2], DAYS[3]], ["a", "d"])], [DAYS[0]]));
  assert.throws(() => evaluatePrivateProfile(DOCUMENT, { ...UTC, unknownConcepts: ["a", "b", "c"] }), PrivateEvaluationError);
});

test("private eval: damaged stored examples are counted by kind and skipped, never changed", () => {
  const [name, sample] = Object.entries(DOCUMENT.data).find(([key]) => key.startsWith("gesture.a."));
  const data = {
    ...DOCUMENT.data,
    "gesture.a.ffffffffff01": { ...sample, featureSchemaVersion: sample.featureSchemaVersion + 1 },
    "gesture.a.ffffffffff02": { ...sample, version: 99 },
    "gesture.a.ffffffffff03": { ...sample, steps: "nonsense" },
  };
  if (sample.featureSchemaVersion > 1) data["gesture.a.ffffffffff04"] = { ...sample, featureSchemaVersion: sample.featureSchemaVersion - 1 };
  const document = { ...DOCUMENT, data };
  const before = JSON.stringify(document);
  const { examples, damaged } = readExamples(document);
  assert.equal(examples.length, 33);
  assert.deepEqual(damaged, { "unsupported-version": 2, incompatible: sample.featureSchemaVersion > 1 ? 1 : 0, unreadable: 1 });
  const result = evaluatePrivateProfile(document, UTC);
  assert.deepEqual(result.overall.report, evaluatePrivateProfile(DOCUMENT, UTC).overall.report);
  assert.equal(JSON.stringify(document), before);
  assert.ok(name in document.data);
});

test("private eval: the report holds aggregates only, never feature values, capture times, the profile name or id", () => {
  const result = evaluatePrivateProfile(DOCUMENT, UTC);
  for (const output of [formatPrivateEvaluation(result), privateEvaluationJson(result)]) {
    assert.ok(!output.includes(NAME));
    assert.ok(!output.includes(DOCUMENT.profile.id));
    assert.ok(!output.includes("T10:"), "no capture time");
    assert.ok(!output.includes("steps"));
  }
  assert.doesNotMatch(formatPrivateEvaluation(result), /\d\.\d{2,}/, "shares are printed with one decimal; no feature value");
});

// --- The command ---

/** The lstat of the real checkout's private directories (absent, or kind and identity), to show the tests leave them alone. */
function privateDirectoriesOfCheckout() {
  return ["private", "local-data"].map((name) => {
    try {
      const stats = lstatSync(join(ROOT, name), { bigint: true });
      return `${name}: ${stats.isSymbolicLink() ? "link" : stats.isDirectory() ? "directory" : "file"} ${stats.dev}:${stats.ino}`;
    } catch {
      return `${name}: absent`;
    }
  });
}
const CHECKOUT_PRIVATE_DIRECTORIES = privateDirectoriesOfCheckout();

function run(args, env = {}, cwd = undefined, script = SCRIPT) {
  return spawnSync(process.execPath, [script, ...args], { cwd, encoding: "utf8", env: { ...process.env, INIT_CWD: "", AMYSECHO_BACKUP_PASSWORD: "", ...env }, stdio: ["ignore", "pipe", "pipe"] });
}

/**
 * Creates a link, or skips the test with a reason where this system does not permit symlinks
 * (Windows without Developer Mode reports EPERM). Any other error fails the test.
 */
function linkOrSkip(t, target, path, type = "dir") {
  try {
    symlinkSync(target, path, type);
    return true;
  } catch (error) {
    if (error.code !== "EPERM" && error.code !== "EACCES") throw error;
    t.skip(`symlinks are not permitted on this system (${error.code}; Windows needs Developer Mode)`);
    return false;
  }
}

/** A fresh temporary directory outside the repository, removed after the test; only the test that made it removes it. */
function temporaryDirectory(t, prefix = "amysecho-private-eval-") {
  const directory = realpathSync.native(mkdtempSync(join(tmpdir(), prefix)));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

/**
 * A fake repository in a fresh temporary directory: a copy of the command under <root>/scripts/,
 * which takes <root> as its repository (the parent of its own directory), plus the built modules it
 * loads (copied, so no link is needed) and a package.json for ES modules. Tests that need a
 * private/ or local-data/ create it here, never in the real checkout.
 */
function fakeRepository(t, { patch = (source) => source } = {}) {
  const root = temporaryDirectory(t, "amysecho-fake-root-");
  mkdirSync(join(root, "scripts"));
  const script = join(root, "scripts", "evaluate-profile.mjs");
  writeFileSync(script, patch(readFileSync(SCRIPT, "utf8")));
  const vendor = join(ROOT, "dist", "vendor");
  cpSync(join(ROOT, "dist"), join(root, "dist"), { recursive: true, filter: (source) => source !== vendor });
  writeFileSync(join(root, "package.json"), JSON.stringify({ type: "module" }));
  mkdirSync(join(root, "src"));
  writeFileSync(join(root, "src", "main.ts"), "// synthetic\n");
  mkdirSync(join(root, ".git"));
  return { root, run: (args, env = {}) => run(args, env, undefined, script) };
}

test("private eval command: reads a plain export and an encrypted backup outside the repository and prints the report", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "amysecho-private-eval-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const plain = join(directory, "profile.json");
  writeFileSync(plain, JSON.stringify(DOCUMENT));
  const expected = formatPrivateEvaluation(evaluatePrivateProfile(DOCUMENT, UTC));
  const fromPlain = run([plain, "--time-zone", "UTC"]);
  assert.equal(fromPlain.status, 0, fromPlain.stderr);
  assert.equal(fromPlain.stdout, expected);

  const backup = join(directory, "sicherung.amysecho");
  writeFileSync(backup, await encryptBackup(DOCUMENT, PASSWORD, { iterations: MIN_BACKUP_ITERATIONS }));
  const fromBackup = run([backup, "--time-zone", "UTC"], { AMYSECHO_BACKUP_PASSWORD: PASSWORD });
  assert.equal(fromBackup.status, 0, fromBackup.stderr);
  assert.equal(fromBackup.stdout, expected);
  const wrong = run([backup, "--time-zone", "UTC"], { AMYSECHO_BACKUP_PASSWORD: "falsches-passwort" });
  assert.notEqual(wrong.status, 0);
  assert.equal(wrong.stdout, "");

  const out = join(directory, "report.json");
  const withOut = run([plain, "--time-zone", "UTC", "--teach", DAYS[0], "--tune", DAYS[1], "--evaluate", `${DAYS[2]},${DAYS[3]}`, "--out", out]);
  assert.equal(withOut.status, 0, withOut.stderr);
  const report = JSON.parse(readFileSync(out, "utf8"));
  assert.equal(report.overall.knownGestures, 12);
  assert.ok(!readFileSync(out, "utf8").includes(NAME));
});

test("private eval command: refuses input and output inside the repository, a password on the command line, and overlapping roles", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "amysecho-private-eval-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const plain = join(directory, "profile.json");
  writeFileSync(plain, JSON.stringify(DOCUMENT));

  const inside = run([join(ROOT, "package.json")]);
  assert.equal(inside.status, 2);
  assert.match(inside.stderr, /inside the repository/);

  const target = join(ROOT, "private-eval-report.json");
  const outInside = run([plain, "--time-zone", "UTC", "--out", target]);
  assert.equal(outInside.status, 2);
  assert.match(outInside.stderr, /inside the repository/);
  assert.equal(existsSync(target), false);

  const password = run([plain, "--password", PASSWORD]);
  assert.equal(password.status, 2);
  assert.ok(!password.stderr.includes(PASSWORD));

  const overlap = run([plain, "--time-zone", "UTC", "--teach", DAYS[0], "--evaluate", `${DAYS[0]},${DAYS[1]}`]);
  assert.equal(overlap.status, 2);
  assert.match(overlap.stderr, /cannot be both/);
  assert.equal(overlap.stdout, "");
});

test("private eval command: --out never writes through a link into the repository, never overwrites, and never replaces the input", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "amysecho-private-eval-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const plain = join(directory, "profile.json");
  const original = JSON.stringify(DOCUMENT);
  writeFileSync(plain, original);

  // A dangling link outside the repository that points into it.
  const target = join(ROOT, "private-eval-linked-report.json");
  const link = join(directory, "report.json");
  if (linkOrSkip(t, target, link, "file")) {
    const linked = run([plain, "--time-zone", "UTC", "--out", link]);
    assert.equal(linked.status, 2);
    assert.match(linked.stderr, /already exists/);
    assert.equal(existsSync(target), false);
  }

  const same = run([plain, "--time-zone", "UTC", "--out", plain]);
  assert.equal(same.status, 2);
  assert.equal(readFileSync(plain, "utf8"), original);

  const existing = join(directory, "old.json");
  writeFileSync(existing, "keep");
  const over = run([plain, "--time-zone", "UTC", "--out", existing]);
  assert.equal(over.status, 2);
  assert.equal(readFileSync(existing, "utf8"), "keep");
  assert.equal(over.stdout, "", "nothing is evaluated when --out is refused");
});

test("private eval command: a password given in any form on the command line is refused and never echoed, nor is any unknown argument's value", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "amysecho-private-eval-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const plain = join(directory, "profile.json");
  writeFileSync(plain, JSON.stringify(DOCUMENT));
  const cases = [
    [[plain, "--password=SECRETPW"], "SECRETPW"], [["--password=SECRETPW", plain], "SECRETPW"], [[plain, "--passwordSECRETPW"], "SECRETPW"],
    [[plain, "--secret=SECRETPW"], "SECRETPW"], [[plain, "-pSECRETPW"], "SECRETPW"], [[plain, "SECRETPW"], "SECRETPW"],
    // Lowercase secrets glued to an option: nothing of the argument may appear.
    [[plain, "-psecretpw"], "secretpw"], [[plain, "--secretpw"], "secretpw"], [[plain, "-hunter2"], "hunter"], [[plain, "--hunter2=x"], "hunter"],
  ];
  for (const [args, secret] of cases) {
    const result = run(args);
    assert.equal(result.status, 2, args.join(" "));
    assert.ok(!result.stderr.includes(secret), result.stderr);
    assert.ok(!result.stdout.includes(secret));
    assert.equal(result.stdout, "");
  }
  // An empty password variable counts as unset: without a terminal the command stops instead of trying "".
  const backup = join(directory, "sicherung.amysecho");
  writeFileSync(backup, await encryptBackup(DOCUMENT, PASSWORD, { iterations: MIN_BACKUP_ITERATIONS }));
  const empty = run([backup], { AMYSECHO_BACKUP_PASSWORD: "" });
  assert.equal(empty.status, 2);
  assert.match(empty.stderr, /AMYSECHO_BACKUP_PASSWORD or run on a terminal/);
});

test("private eval command: relative paths are the caller's (INIT_CWD under npm run), not the repository's", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "amysecho-private-eval-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  writeFileSync(join(directory, "profile.json"), JSON.stringify(DOCUMENT));
  const result = run(["profile.json", "--time-zone", "UTC", "--out", "report.json"], { INIT_CWD: directory }, ROOT);
  assert.equal(result.status, 0, result.stderr);
  assert.ok(existsSync(join(directory, "report.json")));
  assert.equal(existsSync(join(ROOT, "report.json")), false);
});

test("private eval command: an option followed by another option, or by a value of the wrong shape, is refused without echoing it", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "amysecho-private-eval-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const plain = join(directory, "profile.json");
  writeFileSync(plain, JSON.stringify(DOCUMENT));
  const cases = [];
  for (const option of ["--teach", "--tune", "--evaluate", "--unknown", "--time-zone", "--out"]) {
    cases.push([[plain, option, "--password=SECRETPW"], "SECRETPW"], [[plain, option, "-psecretpw"], "secretpw"]);
  }
  cases.push(
    [[plain, "--time-zone", "SECRETPW"], "SECRETPW"], [[plain, "--teach", "secretpw"], "secretpw"], [[plain, "--tune", "2026-03-02,secretpw"], "secretpw"],
    [[plain, "--evaluate", "secret/pw"], "secret"], [[plain, "--unknown", "Secret_PW"], "Secret"],
  );
  for (const [args, secret] of cases) {
    const result = run(args);
    assert.equal(result.status, 2, args.join(" "));
    assert.ok(!result.stderr.includes(secret), result.stderr);
    assert.ok(!result.stderr.includes("password="), result.stderr);
    assert.equal(result.stdout, "");
  }
});

test("private eval command: a file it cannot read gets a fixed message that names nothing from the file", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "amysecho-private-eval-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  let deep = "PRIVVALUE";
  for (let level = 69; level >= 0; level -= 1) deep = { [`PRIVKEY${level}`]: deep };
  const files = {
    "deep.json": JSON.stringify({ ...DOCUMENT, data: { "board.x": deep } }),
    "fields.json": JSON.stringify({ ...DOCUMENT, PRIVKEYextra: "PRIVVALUE" }),
    "profile.json": JSON.stringify({ ...DOCUMENT, profile: { ...DOCUMENT.profile, PRIVKEYname: "PRIVVALUE" } }),
    "broken.json": "{ PRIVKEY: PRIVVALUE",
    "backup.amysecho": JSON.stringify({ format: "amys-echo-backup", version: 1, PRIVKEY: "PRIVVALUE" }),
  };
  for (const [name, text] of Object.entries(files)) {
    writeFileSync(join(directory, name), text);
    const result = run([join(directory, name), "--time-zone", "UTC"], { AMYSECHO_BACKUP_PASSWORD: PASSWORD });
    assert.equal(result.status, 2, name);
    assert.match(result.stderr, /cannot read the file: /, name);
    assert.ok(!result.stderr.includes("PRIVKEY") && !result.stderr.includes("PRIVVALUE"), `${name}: ${result.stderr}`);
    assert.equal(result.stdout, "");
  }
});

test("private eval: a held-out concept that has no recordings is refused, not ignored", () => {
  assert.throws(() => evaluatePrivateProfile(DOCUMENT, { ...UTC, unknownConcepts: ["zebra"] }), /an --unknown concept has no recordings/);
});

/** The synthetic export with every stored example of a newer feature schema, so none can be read. */
function unreadableExport() {
  const data = Object.fromEntries(Object.entries(DOCUMENT.data).map(([name, value]) => [
    name, name.startsWith("gesture.") ? { ...value, featureSchemaVersion: value.featureSchemaVersion + 1 } : value,
  ]));
  return { ...DOCUMENT, data };
}

test("private eval: when every stored example is skipped, the error says how many were skipped", () => {
  const all = unreadableExport();
  assert.throws(() => evaluatePrivateProfile(all, UTC), (error) => error instanceof PrivateEvaluationError
    && /0 recording session\(s\)/.test(error.message) && /33 stored example\(s\) were skipped/.test(error.message));
  // Nothing skipped: the message stays as before.
  const one = { ...DOCUMENT, data: Object.fromEntries(Object.entries(DOCUMENT.data).filter(([, value]) => String(value.capturedAt).startsWith(DAYS[0]))) };
  assert.throws(() => evaluatePrivateProfile(one, UTC), (error) => !/skipped/.test(error.message));
});

test("private eval command: the skipped count reaches the command's error", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "amysecho-private-eval-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const plain = join(directory, "profile.json");
  writeFileSync(plain, JSON.stringify(unreadableExport()));
  const result = run([plain, "--time-zone", "UTC"]);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /33 stored example\(s\) were skipped/);
  assert.equal(result.stdout, "");
});

test("private eval command: the --out file name is the last path segment, also at a file system root", async (t) => {
  // Writing to "/" is not done in a test; the name is taken with basename(), which keeps "report.json" there.
  const source = readFileSync(SCRIPT, "utf8");
  assert.match(source, /basename\(target\)/);
  assert.doesNotMatch(source, /target\.slice\(/);
  assert.equal(basename("/report.json"), "report.json");
  assert.equal(dirname("/report.json"), "/");
  const directory = mkdtempSync(join(tmpdir(), "amysecho-private-eval-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const plain = join(directory, "profile.json");
  writeFileSync(plain, JSON.stringify(DOCUMENT));
  const out = join(directory, "r.json");
  const result = run([plain, "--time-zone", "UTC", "--out", out]);
  assert.equal(result.status, 0, result.stderr);
  assert.ok(existsSync(out));
});

test("private eval command: the repository is recognised by file identity; its private directories are allowed", async (t) => {
  const directory = temporaryDirectory(t);
  const plain = join(directory, "profile.json");
  writeFileSync(plain, JSON.stringify(DOCUMENT));

  // Under the git-ignored private/ and local-data/ of a fake repository: allowed for input and output;
  // the private directory itself is not a file name.
  const fake = fakeRepository(t);
  for (const name of ["private", "local-data"]) {
    const work = join(fake.root, name, "work");
    mkdirSync(work, { recursive: true });
    const insidePrivate = join(work, "profile.json");
    writeFileSync(insidePrivate, JSON.stringify(DOCUMENT));
    const allowed = fake.run([insidePrivate, "--time-zone", "UTC", "--out", join(work, "report.json")]);
    assert.equal(allowed.status, 0, `${name}: ${allowed.stderr}`);
    assert.ok(existsSync(join(work, "report.json")));
    const itself = fake.run([join(fake.root, name)]);
    assert.equal(itself.status, 2, name);
    assert.match(itself.stderr, /inside the repository/);
  }
  const repositoryFile = fake.run([join(fake.root, "src", "main.ts")]);
  assert.equal(repositoryFile.status, 2);
  assert.match(repositoryFile.stderr, /inside the repository/);

  // Another path to the repository root: still the repository.
  const link = join(directory, "repository-link");
  if (!linkOrSkip(t, ROOT, link)) return;
  const viaLink = run([plain, "--time-zone", "UTC", "--out", join(link, "linked-report.json")]);
  assert.equal(viaLink.status, 2);
  assert.match(viaLink.stderr, /inside the repository/);
  assert.equal(existsSync(join(ROOT, "linked-report.json")), false);
  const inputViaLink = run([join(link, "package.json")]);
  assert.equal(inputViaLink.status, 2);
  assert.match(inputViaLink.stderr, /inside the repository/);
});

test("private eval command: file identities are read as bigint and real paths in the stored case", () => {
  const source = readFileSync(SCRIPT, "utf8");
  assert.match(source, /function identityOf\(path\) \{\n  try \{\n    const \{ dev, ino \} = statSync\(path, \{ bigint: true \}\);/);
  assert.match(source, /function privateIdentityOf\(path\) \{\n  try \{\n    const stats = lstatSync\(path, \{ bigint: true \}\);/);
  assert.doesNotMatch(source, /[^.]realpathSync\(/);
});

test("private eval command: the path text refuses repository paths even when file identities are unusable", async (t) => {
  // A copy whose file identities are always unknown, as with unstable file ids: the identity check
  // alone would then let everything through; the path-text check still refuses.
  const marker = "function identityOf(path) {\n";
  const blind = fakeRepository(t, {
    patch: (source) => {
      assert.ok(source.includes(marker));
      return source.replace(marker, `${marker}  return null;\n`);
    },
  });
  const normal = fakeRepository(t);
  for (const fake of [blind, normal]) {
    for (const path of [join(fake.root, "src", "main.ts"), join(fake.root, "package.json")]) {
      const result = fake.run([path]);
      assert.equal(result.status, 2, path);
      assert.match(result.stderr, /inside the repository/);
    }
    // A name that only starts with "private" is not the private directory.
    mkdirSync(join(fake.root, "private-other"));
    writeFileSync(join(fake.root, "private-other", "profile.json"), JSON.stringify(DOCUMENT));
    const other = fake.run([join(fake.root, "private-other", "profile.json"), "--time-zone", "UTC"]);
    assert.equal(other.status, 2);
    assert.match(other.stderr, /inside the repository/);
    const out = join(fake.root, "out-report.json");
    mkdirSync(join(fake.root, "private"));
    writeFileSync(join(fake.root, "private", "profile.json"), JSON.stringify(DOCUMENT));
    const outInside = fake.run([join(fake.root, "private", "profile.json"), "--time-zone", "UTC", "--out", out]);
    assert.equal(outInside.status, 2);
    assert.match(outInside.stderr, /inside the repository/);
    assert.equal(existsSync(out), false);
    // Under private/: allowed.
    const allowed = fake.run([join(fake.root, "private", "profile.json"), "--time-zone", "UTC", "--out", join(fake.root, "private", "report.json")]);
    assert.equal(allowed.status, 0, allowed.stderr);
    // A sibling folder whose name starts with the repository's name is outside the repository.
    const sibling = `${fake.root}-sibling`;
    mkdirSync(sibling);
    t.after(() => rmSync(sibling, { recursive: true, force: true }));
    writeFileSync(join(sibling, "profile.json"), JSON.stringify(DOCUMENT));
    const outside = fake.run([join(sibling, "profile.json"), "--time-zone", "UTC", "--out", join(sibling, "report.json")]);
    assert.equal(outside.status, 0, outside.stderr);
  }
});

test("private eval command: a differently cased path to the repository is refused on a case-insensitive file system", async (t) => {
  const name = basename(ROOT.replace(/[\\/]+$/, ""));
  const swapped = [...name].map((character) => (character === character.toLowerCase() ? character.toUpperCase() : character.toLowerCase())).join("");
  const variant = join(dirname(ROOT.replace(/[\\/]+$/, "")), swapped);
  let same = false;
  try {
    const [a, b] = [statSync(ROOT), statSync(variant)];
    same = swapped !== name && a.dev === b.dev && a.ino === b.ino;
  } catch {
    same = false;
  }
  if (!same) {
    t.skip("the file system holding the repository is case-sensitive, so no differently cased path reaches it");
    return;
  }
  const directory = mkdtempSync(join(tmpdir(), "amysecho-private-eval-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const plain = join(directory, "profile.json");
  writeFileSync(plain, JSON.stringify(DOCUMENT));
  const input = run([join(variant, "package.json")]);
  assert.equal(input.status, 2);
  assert.match(input.stderr, /inside the repository/);
  const out = run([plain, "--time-zone", "UTC", "--out", join(variant, "cased-report.json")]);
  assert.equal(out.status, 2);
  assert.match(out.stderr, /inside the repository/);
  assert.equal(existsSync(join(ROOT, "cased-report.json")), false);
});

test("private eval command: a private directory that is a link into the repository lets nothing through", async (t) => {
  // Each private directory name of a fresh fake repository becomes a link; the real checkout is not touched.
  const directory = temporaryDirectory(t);
  const plain = join(directory, "profile.json");
  writeFileSync(plain, JSON.stringify(DOCUMENT));
  for (const name of ["private", "local-data"]) {
    for (const target of ["src", ".git"]) {
      const fake = fakeRepository(t);
      const link = join(fake.root, name);
      if (!linkOrSkip(t, join(fake.root, target), link)) return;
      const input = fake.run([join(fake.root, "src", "main.ts")]);
      assert.equal(input.status, 2, `${name} -> ${target}`);
      assert.match(input.stderr, /inside the repository/);
      for (const out of [join(fake.root, target, "new-report.json"), join(link, "new-report.json")]) {
        const result = fake.run([plain, "--time-zone", "UTC", "--out", out]);
        assert.equal(result.status, 2, `${name} -> ${target}: ${out}`);
        assert.match(result.stderr, /inside the repository/);
        assert.equal(existsSync(join(fake.root, target, "new-report.json")), false);
      }
    }

    // A link to a folder outside the repository is fine: its paths never reach the repository.
    const fake = fakeRepository(t);
    const outsideFolder = temporaryDirectory(t);
    writeFileSync(join(outsideFolder, "profile.json"), JSON.stringify(DOCUMENT));
    const link = join(fake.root, name);
    if (!linkOrSkip(t, outsideFolder, link)) return;
    const outside = fake.run([join(link, "profile.json"), "--time-zone", "UTC", "--out", join(link, "report.json")]);
    assert.equal(outside.status, 0, outside.stderr);
    assert.ok(existsSync(join(outsideFolder, "report.json")));
  }
});

test("private eval: the errors about missing sessions name the skipped count, and only a count", () => {
  const all = unreadableExport();
  for (const [options, pattern] of [
    [{ teaching: [DAYS[0]], evaluation: [DAYS[1]] }, /teaching session 2026-03-01 has no examples in this export \(33 stored example\(s\) were skipped/],
    [{ teaching: [], evaluation: [] }, /no teaching session \(33 stored example\(s\) were skipped/],
  ]) {
    assert.throws(() => evaluatePrivateProfile(all, { ...UTC, ...options }), pattern);
  }
  // One readable day is enough to reach the "no evaluation session" check.
  const kept = Object.entries(DOCUMENT.data).find(([name]) => name.startsWith("gesture."));
  const some = { ...all, data: { ...all.data, [kept[0]]: kept[1] } };
  const day = String(kept[1].capturedAt).slice(0, 10);
  assert.throws(() => evaluatePrivateProfile(some, { ...UTC, teaching: [day] }), /no evaluation session \(32 stored example\(s\) were skipped/);
});

// Kept last: tests in this file run in order, so this checks after all the location tests ran.
test("private eval command: the tests leave the real checkout's private/ and local-data/ as they found them", () => {
  assert.deepEqual(privateDirectoriesOfCheckout(), CHECKOUT_PRIVATE_DIRECTORIES);
});
