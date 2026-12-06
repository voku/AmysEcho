// Private evaluation of one profile's own recordings (card NG-5, docs/recognition.md
// "Private evaluation on real recordings"). Local only: never run it in CI, never commit or
// upload its input or its output.
//
//   npm run eval:private -- <export.json | backup.amysecho> [options]
//
//   --teach <day,...>     teaching sessions (capture days, YYYY-MM-DD)
//   --tune <day,...>      tuning sessions
//   --evaluate <day,...>  evaluation sessions
//                         (none of the three: oldest day teaches, the next tunes, later ones evaluate)
//   --unknown <concept,...>  concepts held out of teaching; their recordings count as unknown movements
//   --time-zone <IANA>    time zone of the capture days (default: this computer's)
//   --out <file.json>     also write the aggregate report as JSON to a new file (outside the repository or git-ignored)
//
// A backup file's password comes from AMYSECHO_BACKUP_PASSWORD (empty counts as unset) or is asked for on the terminal;
// it is never taken from the command line. The input has to lie outside the repository or under
// its git-ignored private/ or local-data/ directories.
import { closeSync, existsSync, lstatSync, openSync, readFileSync, realpathSync, statSync, writeSync } from "node:fs";
import { basename, dirname, resolve, sep } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

// realpathSync.native returns the case the file system stores, so the path-text check below compares
// like with like on a case-insensitive file system.
const ROOT = realpathSync.native(resolve(dirname(fileURLToPath(import.meta.url)), ".."));
/** Repository directories that .gitignore ignores and that may hold private files. */
const PRIVATE_DIRECTORIES = ["private", "local-data"];
/** Relative paths are the caller's: `npm run` starts the script in the repository but keeps the caller's directory in INIT_CWD. */
const BASE = process.env.INIT_CWD || process.cwd();

function fail(message) {
  process.stderr.write(`evaluate-profile: ${message}\n`);
  process.exit(2);
}

/**
 * The file identity (device and inode) of an existing path, or null. Follows links. Read as bigint:
 * 64-bit file ids (NTFS) above 2^53 would round as numbers, and two of them could compare equal.
 */
function identityOf(path) {
  try {
    const { dev, ino } = statSync(path, { bigint: true });
    return `${dev}:${ino}`;
  } catch {
    return null;
  }
}

/**
 * The identity of a private directory, or null. Taken without following links: a private/ that
 * is a link is not a private directory here, so a link into the repository (to src/ or .git/)
 * never lets a repository path through. A link to a folder outside the repository needs no
 * exception, since paths there never reach the repository root.
 */
function privateIdentityOf(path) {
  try {
    const stats = lstatSync(path, { bigint: true });
    return stats.isDirectory() ? `${stats.dev}:${stats.ino}` : null;
  } catch {
    return null;
  }
}

/** True when `path` is `directory` or lies below it, by text; a separator bounds the name. */
function within(path, directory) {
  return path === directory || path.startsWith(directory.endsWith(sep) ? directory : `${directory}${sep}`);
}

/**
 * True unless the text of `path` (absolute, symlinks resolved) names the repository or a path in
 * it outside its private directories. An additional refusal next to the file-identity check, so
 * file ids that are unstable or collide cannot let a repository path through.
 */
function allowedByText(path) {
  if (!within(path, ROOT)) return true;
  return PRIVATE_DIRECTORIES.some((directory) => {
    const privateRoot = resolve(ROOT, directory);
    return path !== privateRoot && within(path, privateRoot);
  });
}

/**
 * True when `path` (absolute, symlinks resolved) is outside the repository or inside one of its
 * private directories, by both checks: the path text, and file identity. Directories are compared
 * by file identity, not only by name, so a differently cased path on a case-insensitive file
 * system (default macOS) still counts as the repository.
 */
function allowedLocation(path) {
  return allowedByText(path) && allowedByIdentity(path);
}

/** The file-identity half of allowedLocation: the path's existing ancestors are compared with the repository root and its private directories. */
function allowedByIdentity(path) {
  const root = identityOf(ROOT);
  const privates = new Set(PRIVATE_DIRECTORIES.map((directory) => privateIdentityOf(resolve(ROOT, directory))).filter((identity) => identity !== null));
  // `child` is the identity of the ancestor one level below `current`; a private directory itself is not allowed.
  let child = null;
  for (let current = path; ; current = dirname(current)) {
    const identity = identityOf(current);
    if (identity !== null && identity === root) return child !== null && child.path !== path && privates.has(child.identity);
    child = { path: current, identity };
    if (dirname(current) === current) return true;
  }
}

/** Fixed text for an unknown option: the argument itself is never echoed, since part of it could be a secret. */
const KNOWN_OPTIONS = "--teach, --tune, --evaluate, --unknown, --time-zone, --out";

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const CONCEPT = /^[a-z0-9][a-z0-9-]{0,39}$/;

function parseArguments(argv) {
  const options = { input: null, out: null, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone };
  const list = (value) => value.split(",").map((entry) => entry.trim()).filter((entry) => entry !== "");
  for (let at = 0; at < argv.length; at += 1) {
    const argument = argv[at];
    const value = () => {
      const next = argv[at += 1];
      // `argument` is one of the known option names below; the value itself is never echoed.
      if (next === undefined || next.startsWith("-")) fail(`${argument} needs a value, and a value never starts with "-"`);
      return next;
    };
    switch (argument) {
      case "--teach": options.teaching = [...(options.teaching ?? []), ...list(value())]; break;
      case "--tune": options.tuning = [...(options.tuning ?? []), ...list(value())]; break;
      case "--evaluate": options.evaluation = [...(options.evaluation ?? []), ...list(value())]; break;
      case "--unknown": options.unknownConcepts = [...(options.unknownConcepts ?? []), ...list(value())]; break;
      case "--time-zone": options.timeZone = value(); break;
      case "--out": options.out = value(); break;
      default:
        // Any spelling of a password option is refused, and no argument value is ever echoed: it could be a secret.
        if (argument.startsWith("--password")) fail("the password is never taken from the command line; set AMYSECHO_BACKUP_PASSWORD or type it when asked");
        if (argument.startsWith("-")) fail(`unknown option; the options are ${KNOWN_OPTIONS} (each takes its value as the next argument)`);
        if (options.input !== null) fail("give exactly one input file");
        options.input = argument;
    }
  }
  // Values are checked for their shape before anything can name them in a message.
  for (const [name, days] of [["--teach", options.teaching], ["--tune", options.tuning], ["--evaluate", options.evaluation]]) {
    if ((days ?? []).some((day) => !DAY.test(day))) fail(`${name} takes capture days written YYYY-MM-DD`);
  }
  if ((options.unknownConcepts ?? []).some((conceptId) => !CONCEPT.test(conceptId))) fail("--unknown takes concept ids (a-z, 0-9 and -)");
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: options.timeZone });
  } catch {
    fail("--time-zone is not a time zone this computer knows (IANA names such as Europe/Berlin)");
  }
  if (options.input === null) fail("usage: npm run eval:private -- <export.json | backup.amysecho> [--teach d,..] [--tune d,..] [--evaluate d,..] [--unknown c,..] [--time-zone Z] [--out file.json]");
  return options;
}

async function askPassword() {
  if (!process.stdin.isTTY) fail("the file is a backup file: set AMYSECHO_BACKUP_PASSWORD or run on a terminal");
  const readline = createInterface({ input: process.stdin, output: process.stderr, terminal: true });
  readline._writeToOutput = () => undefined;
  process.stderr.write("Backup password: ");
  const password = await new Promise((done) => readline.question("", done));
  readline.close();
  process.stderr.write("\n");
  return password;
}

const options = parseArguments(process.argv.slice(2));
if (!existsSync(resolve(BASE, options.input))) fail("the input file does not exist");
const input = realpathSync.native(resolve(BASE, options.input));
if (!allowedLocation(input)) fail(`the input lies inside the repository; keep private recordings outside it or under ${PRIVATE_DIRECTORIES.join("/ or ")}/`);
let out = null;
if (options.out !== null) {
  const target = resolve(BASE, options.out);
  if (!existsSync(dirname(target))) fail("the directory of --out does not exist");
  // Never overwrite: not the input, not another file, and not through a link (also a dangling one).
  let taken = true;
  try {
    lstatSync(target);
  } catch {
    taken = false;
  }
  if (taken) fail("--out already exists; name a new file");
  out = resolve(realpathSync.native(dirname(target)), basename(target));
  if (!allowedLocation(out)) fail(`--out lies inside the repository; write it outside or under ${PRIVATE_DIRECTORIES.join("/ or ")}/`);
}

if (!existsSync(resolve(ROOT, "dist/recognition/private-eval.js"))) fail("dist/ is missing: run `npm run build` first");
const { ExportFormatError, ExportSizeError, parseProfileExport } = await import("../dist/profiles/backup.js");
const { BACKUP_FILE_FORMAT, BackupFileError, decryptBackup } = await import("../dist/profiles/backup-file.js");
const { PrivateEvaluationError, evaluatePrivateProfile, formatPrivateEvaluation, privateEvaluationJson } = await import("../dist/recognition/private-eval.js");

let document;
try {
  const parsed = JSON.parse(readFileSync(input, "utf8"));
  if (parsed !== null && typeof parsed === "object" && parsed.format === BACKUP_FILE_FORMAT) {
    const password = process.env.AMYSECHO_BACKUP_PASSWORD || await askPassword();
    document = await decryptBackup(readFileSync(input, "utf8"), password);
  } else {
    document = parseProfileExport(parsed);
  }
} catch (error) {
  // A fixed message per kind of problem: the owners' messages can name keys or values from the file.
  let why = "it could not be read";
  if (error instanceof SyntaxError) why = "it is not JSON";
  else if (error instanceof BackupFileError) why = error.reason === "password" ? "wrong password, or the file was changed" : "it is not a readable backup file of this app";
  else if (error instanceof ExportSizeError) why = "the export is larger than the app allows";
  else if (error instanceof ExportFormatError) why = "it is not a readable profile export of this app";
  fail(`cannot read the file: ${why}`);
}

let result;
try {
  result = evaluatePrivateProfile(document, options);
} catch (error) {
  // These messages name only session days (checked as YYYY-MM-DD above) and counts.
  if (error instanceof PrivateEvaluationError) fail(error.message);
  throw error;
}
process.stdout.write(formatPrivateEvaluation(result));
if (out !== null) {
  // "wx": create only (O_EXCL), so a file or link that appeared meanwhile is refused, not followed.
  let descriptor;
  try {
    descriptor = openSync(out, "wx", 0o600);
  } catch (error) {
    fail(error.code === "EEXIST" ? "--out already exists; name a new file" : "cannot create --out");
  }
  writeSync(descriptor, privateEvaluationJson(result));
  closeSync(descriptor);
}
