/**
 * Private evaluation of one profile's own recordings (card NG-5,
 * docs/recognition.md "Private evaluation on real recordings").
 *
 * Reads the gesture examples of one profile export, puts each into the
 * recording session of its capture day, gives every session one role and
 * scores the matcher with `evaluateBySession`:
 *
 * - teaching: its examples are the only examples the matcher knows (and the
 *   only ones its limits are calibrated from);
 * - tuning: scored on its own, for agreeing thresholds with the caregiver;
 * - evaluation: scored on its own and together, checked once a choice is made.
 *
 * The roles never share a session. The export holds no attempts and no
 * unknown movements (the app stores neither), so the examples of later
 * sessions are the attempts, and recordings of a concept without teaching
 * examples, or of a concept held out on purpose, count as unknown movements.
 *
 * The result holds aggregate counts only: no feature values, no capture times
 * beyond the session day, nothing of the profile record itself. Nothing here
 * writes, repairs or migrates a stored example.
 */
import type { ProfileExportV1 } from "../profiles/backup.js";
import { evaluateBySession, type EvaluationReport, type LabelledAttempt } from "./evaluate.js";
import { ExampleFormatError, exampleConceptOf, parseExampleRecord, type ExampleDamage } from "./examples.js";
import type { FeatureSequence } from "./features.js";

export type SessionRole = "teaching" | "tuning" | "evaluation";

/** A recording session: the calendar day (YYYY-MM-DD) of the capture in the evaluation's time zone. */
export interface RecordingSession {
  readonly id: string;
  /** null: the session was left out by an explicit assignment. */
  readonly role: SessionRole | null;
  readonly examples: number;
}

export interface SessionScore {
  /** A session id, or "all" for the evaluation sessions together. */
  readonly session: string;
  readonly role: "tuning" | "evaluation";
  readonly report: EvaluationReport;
}

export interface PrivateEvaluation {
  readonly timeZone: string;
  /** Oldest first. */
  readonly sessions: readonly RecordingSession[];
  /** Stored examples that could not be read, by kind; skipped, never changed. */
  readonly damaged: Readonly<Record<ExampleDamage, number>>;
  /** How many concepts were treated as unknown in tuning and evaluation sessions. */
  readonly unknownConcepts: number;
  readonly tuning: readonly SessionScore[];
  readonly evaluation: readonly SessionScore[];
  /** The evaluation sessions together (session "all"). */
  readonly overall: SessionScore;
}

export interface PrivateEvaluationOptions {
  /** IANA time zone in which a capture time becomes a session day. */
  readonly timeZone: string;
  /**
   * Explicit roles; a session named in none of them is not used. Without any of them: the oldest
   * session teaches, the next tunes, all later ones evaluate (with exactly two sessions: teach and evaluate).
   */
  readonly teaching?: readonly string[];
  readonly tuning?: readonly string[];
  readonly evaluation?: readonly string[];
  /** Concepts held out of teaching: their recordings in tuning and evaluation sessions are unknown movements. */
  readonly unknownConcepts?: readonly string[];
}

/** Wrong options or too little data; nothing was scored. */
export class PrivateEvaluationError extends Error {}

interface ReadExample {
  readonly conceptId: string;
  readonly capturedAt: string;
  readonly sequence: FeatureSequence;
}

/** The session day of a UTC capture time in `timeZone`. Throws RangeError for a time zone the runtime does not know. */
export function sessionOf(capturedAt: string, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(capturedAt));
  const part = (type: string): string => parts.find((entry) => entry.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

/** The readable examples of an export, and a count of the damaged ones by kind. Other data names are ignored. */
export function readExamples(document: ProfileExportV1): { readonly examples: readonly ReadExample[]; readonly damaged: Record<ExampleDamage, number> } {
  const damaged: Record<ExampleDamage, number> = { "unsupported-version": 0, incompatible: 0, unreadable: 0 };
  const examples: ReadExample[] = [];
  for (const [name, value] of Object.entries(document.data)) {
    const conceptId = exampleConceptOf(name);
    if (conceptId === null) continue;
    try {
      const { record, sequence } = parseExampleRecord(value, conceptId);
      examples.push({ conceptId, capturedAt: record.capturedAt, sequence });
    } catch (error) {
      if (!(error instanceof ExampleFormatError)) throw error;
      damaged[error.kind] += 1;
    }
  }
  return { examples, damaged };
}

/** `skipped`: stored examples that could not be read; their count is named in the errors about missing sessions. */
function assignRoles(sessionIds: readonly string[], options: PrivateEvaluationOptions, skipped: number): Map<string, SessionRole> {
  const roles = new Map<string, SessionRole>();
  // A count only: it names nothing from the export.
  const why = skipped === 0 ? "" : ` (${skipped} stored example(s) were skipped as damaged, newer or incompatible)`;
  const explicit = options.teaching !== undefined || options.tuning !== undefined || options.evaluation !== undefined;
  if (!explicit) {
    if (sessionIds.length < 2) throw new PrivateEvaluationError(`the examples come from ${sessionIds.length} recording session(s)${why}; at least two are needed`);
    sessionIds.forEach((id, index) => roles.set(id, index === 0 ? "teaching" : index === 1 && sessionIds.length > 2 ? "tuning" : "evaluation"));
    return roles;
  }
  const given: [SessionRole, readonly string[]][] = [["teaching", options.teaching ?? []], ["tuning", options.tuning ?? []], ["evaluation", options.evaluation ?? []]];
  for (const [role, ids] of given) {
    for (const id of ids) {
      if (!sessionIds.includes(id)) throw new PrivateEvaluationError(`${role} session ${id} has no examples in this export${why}`);
      const taken = roles.get(id);
      if (taken !== undefined) throw new PrivateEvaluationError(`session ${id} cannot be both ${taken} and ${role}`);
      roles.set(id, role);
    }
  }
  if (given[0][1].length === 0) throw new PrivateEvaluationError(`no teaching session${why}`);
  if (given[2][1].length === 0) throw new PrivateEvaluationError(`no evaluation session${why}`);
  return roles;
}

/**
 * Scores one profile export as described at the top of this file. Throws
 * `PrivateEvaluationError` before any scoring when the roles overlap, name a
 * session without examples, leave teaching or evaluation empty, or leave the
 * teaching sessions without a usable example.
 */
export function evaluatePrivateProfile(document: ProfileExportV1, options: PrivateEvaluationOptions): PrivateEvaluation {
  const { examples, damaged } = readExamples(document);
  const bySession = new Map<string, ReadExample[]>();
  for (const example of examples) {
    const id = sessionOf(example.capturedAt, options.timeZone);
    bySession.set(id, [...(bySession.get(id) ?? []), example]);
  }
  const sessionIds = [...bySession.keys()].sort();
  const roles = assignRoles(sessionIds, options, Object.values(damaged).reduce((sum, count) => sum + count, 0));
  const held = new Set(options.unknownConcepts ?? []);
  const recorded = new Set(examples.map((example) => example.conceptId));
  if ([...held].some((conceptId) => !recorded.has(conceptId))) throw new PrivateEvaluationError("an --unknown concept has no recordings in this export");
  const sessionsOf = (role: SessionRole): string[] => sessionIds.filter((id) => roles.get(id) === role);

  const teachingAttempts: LabelledAttempt[] = [];
  for (const id of sessionsOf("teaching")) {
    for (const example of bySession.get(id)!) {
      if (!held.has(example.conceptId)) teachingAttempts.push({ conceptId: example.conceptId, sessionId: id, sequence: example.sequence });
    }
  }
  if (teachingAttempts.length === 0) throw new PrivateEvaluationError("the teaching sessions hold no example of a concept that is not held out");
  const taught = new Set(teachingAttempts.map((attempt) => attempt.conceptId));
  const teachingIds = sessionsOf("teaching");
  const unknown = new Set<string>();
  const attemptsOf = (id: string): LabelledAttempt[] => bySession.get(id)!.map((example) => {
    const known = taught.has(example.conceptId) && !held.has(example.conceptId);
    if (!known) unknown.add(example.conceptId);
    return { conceptId: known ? example.conceptId : null, sessionId: id, sequence: example.sequence };
  });
  const scoreOf = (session: string, role: "tuning" | "evaluation", ids: readonly string[]): SessionScore => ({
    session,
    role,
    report: evaluateBySession([...teachingAttempts, ...ids.flatMap(attemptsOf)], teachingIds),
  });

  const tuning = sessionsOf("tuning").map((id) => scoreOf(id, "tuning", [id]));
  const evaluationIds = sessionsOf("evaluation");
  const evaluation = evaluationIds.map((id) => scoreOf(id, "evaluation", [id]));
  const overall = scoreOf("all", "evaluation", evaluationIds);
  return {
    timeZone: options.timeZone,
    sessions: sessionIds.map((id) => ({ id, role: roles.get(id) ?? null, examples: bySession.get(id)!.length })),
    damaged,
    unknownConcepts: unknown.size,
    tuning,
    evaluation,
    overall,
  };
}

function rate(share: number, of: number): string {
  if (of === 0 || Number.isNaN(share)) return "not measured";
  const count = Math.round(share * of);
  return `${count}/${of} (${(share * 100).toFixed(1)}%)`;
}

function scoreLines(score: SessionScore): string[] {
  const { report } = score;
  const title = score.session === "all" ? "all evaluation sessions" : `${score.role} session ${score.session}`;
  return [
    `${title}: ${report.knownAttempts} known gestures, ${report.unknownAttempts} unknown movements, ${report.examples} teaching examples`,
    `  top-1:                ${rate(report.top1, report.knownAttempts)}`,
    `  top-3:                ${rate(report.top3, report.knownAttempts)}`,
    `  wrong concept spoken: ${rate(report.wrongAccept, report.knownAttempts)}`,
    `  unknown rejected:     ${rate(report.unknownRecall, report.unknownAttempts)}`,
    `  unknown accepted:     ${rate(report.falseAccept, report.unknownAttempts)}`,
  ];
}

/** The report as text: aggregate counts and shares only. */
export function formatPrivateEvaluation(result: PrivateEvaluation): string {
  const lines = [`Private evaluation (sessions are capture days in ${result.timeZone})`, "Sessions:"];
  for (const session of result.sessions) {
    lines.push(`  ${session.id}  ${(session.role ?? "not used").padEnd(10)}  ${session.examples} examples`);
  }
  const damaged = Object.entries(result.damaged).filter(([, count]) => count > 0);
  lines.push(`Skipped stored examples: ${damaged.length === 0 ? "none" : damaged.map(([kind, count]) => `${count} ${kind}`).join(", ")}`);
  lines.push(`Concepts scored as unknown: ${result.unknownConcepts}`);
  for (const score of [...result.tuning, ...result.evaluation, result.overall]) lines.push("", ...scoreLines(score));
  return `${lines.join("\n")}\n`;
}

/** The report as JSON: the same aggregates as the text, shares as numbers (null when not measured). */
export function privateEvaluationJson(result: PrivateEvaluation): string {
  const finite = (value: number): number | null => (Number.isFinite(value) ? value : null);
  const scored = (score: SessionScore): Record<string, unknown> => ({
    session: score.session,
    role: score.role,
    examples: score.report.examples,
    knownGestures: score.report.knownAttempts,
    unknownMovements: score.report.unknownAttempts,
    top1: finite(score.report.top1),
    top3: finite(score.report.top3),
    wrongConceptSpoken: finite(score.report.wrongAccept),
    unknownRejected: finite(score.report.unknownRecall),
    unknownAccepted: finite(score.report.falseAccept),
  });
  return `${JSON.stringify({
    timeZone: result.timeZone,
    sessions: result.sessions,
    damaged: result.damaged,
    unknownConcepts: result.unknownConcepts,
    tuning: result.tuning.map(scored),
    evaluation: result.evaluation.map(scored),
    overall: scored(result.overall),
  }, null, 2)}\n`;
}
