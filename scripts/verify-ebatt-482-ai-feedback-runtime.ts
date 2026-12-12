/**
 * EBATT-482 §8.A runtime acceptance (Sprints 2–3 of 5) — the browser-free legs
 * of the assistant-feedback program probe: RA-0 (seed readback), RA-1
 * (offline-only static scan), RA-2 (probe registration census) and, from
 * Sprint 3, the HTTP legs RA-3…RA-7 (the user→admin join, the aggregate delta,
 * the dynamic `atlas_*` row-count invariant and the CSV).
 *
 * WHAT THIS PROVES THAT THE UNIT SUITE CANNOT. Two things, neither observable
 * from a vitest mock:
 *   - that the PRD §0.1 offline-only invariant holds across ALL eleven shipped
 *     feedback source files at once — no `atlas_*` identifier and no confidence
 *     write. A unit test pins the file it imports; this pins the SET, so adding
 *     a twelfth feedback path without adding it here is the only way to escape,
 *     and OFFLINE_ONLY_PATHS is itself pinned by a colocated vitest case;
 *   - that the six program probes are still *wired into the required CI job* —
 *     registered in `package.json` AND invoked either by a step in
 *     `.github/workflows/e2e-runtime-acceptance.yml` or by a leg file under
 *     `.github/ra-legs/` that job's manifest step runs (parallelism P2,
 *     ops/p2-ra-manifest). That is the ebatt#876 class: a probe file sitting
 *     on disk, gating nothing, while the board stays green. No unit test can
 *     see a workflow file's or leg file's contents mattering.
 * RA-0 additionally proves the Sprint 1 `482e` fixture parses under real SQLite
 * and that the assistant row reads back with its `model_id` snapshot — the SQL
 * a mocked D1 binding never judges.
 *
 * RA-4 IS THE REASON THIS PROBE EXISTS. It is the only assertion in the
 * repository that crosses the user→admin boundary: EBATT-479's probe stops at
 * the user API, and EBATT-480's probe seeds its feedback rows straight into D1
 * with SQL and never POSTs one. A vote cast the way a real user casts it has
 * never been observed arriving in the admin list. RA-6 is likewise the only
 * RUNTIME assertion of the PRD §0.1 offline-only invariant (RA-1 is its static
 * half). Everything else here is scaffolding for those two.
 *
 * THREE LEG CLASSES, the shape the sibling feedback probes already use
 * (`verify-ebatt-479-feedback-api-runtime.ts`,
 * `verify-ebatt-480-admin-ai-feedback-runtime.ts:20-32`):
 *   STATIC     RA-1 and RA-2 read source and config text only. No D1, no
 *              network, no preview. They always run.
 *   SQL work   RA-0 (and RA-6's row-count census) need only
 *              `wrangler d1 execute --local` — seconds, safe inside a bounded
 *              agent dispatch, but they do need a MIGRATED local D1.
 *   HTTP       RA-3…RA-7 need a booted preview (`npm run preview`) on
 *              BASE_URL. Booting one pays a ~45-min opennext build (#333), so
 *              they are NOT exercised in an ordinary agent dispatch.
 *
 *   REQUIRE_HTTP_LEGS=1  RA-0 and RA-3…RA-7 MUST run and pass; an absent or
 *                        unmigrated local D1, an unset E2E_SESSION_COOKIE or an
 *                        unreachable preview is a FAILURE (exit 1). Set in the
 *                        CI step, where migrations have been applied and a
 *                        preview is listening.
 *   unset (default)      An unreachable local D1 downgrades RA-0, and an
 *                        unreachable preview downgrades RA-3…RA-7, to loud
 *                        `note()` lines — NOT passes, and printed as such. This
 *                        keeps the probe runnable in a dispatch without ever
 *                        inventing a green leg.
 *
 * The two cookies: the user leg authenticates with `E2E_SESSION_COOKIE` from
 * `scripts/seed-runtime-acceptance-e2e.ts` (FIXTURE.userId is that shared
 * `339e…001` identity, so no cookie may be forged for it), and the admin leg
 * with `FIXTURE.adminSessionId` from `scripts/seed-admin-expert-requests-e2e.ts`,
 * the 480 model. Both are already in the environment at the point the CI step
 * runs.
 *
 * Prereqs:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx tsx scripts/seed-runtime-acceptance-e2e.ts   # tenant + owner identity
 *   npx tsx scripts/seed-admin-expert-requests-e2e.ts  # admin session (RA-4…RA-7)
 *   npm run verify:runtime:ai-feedback
 *
 * Exit 0 = every EXECUTED assertion passed; exit 1 = at least one failed. A
 * failing leg is a finding against already-merged code — do NOT edit the
 * assertion to make it green.
 */

import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  FIXTURE,
  buildCleanupSql,
  buildSeedSql,
} from "./seed-ebatt-482-ai-feedback-e2e";
import { probeFetch } from "./lib/probe-fetch";
// `SESSION_CONFIG` IS imported from src/, the one permitted exception to §8.A's
// no-src-imports rule: it is request plumbing (a cookie name,
// src/lib/auth/types.ts = "ebatt_session"), never an asserted value. Same
// exception taken at verify-ebatt-479-feedback-api-runtime.ts:49-54.
import { SESSION_CONFIG } from "../src/lib/auth/types";
// The admin session is a forged `user_sessions` row owned by the 286e seed —
// the 480 model (`verify-ebatt-480-admin-ai-feedback-runtime.ts:46,61`).
// Importing it runs nothing: that module gates `main()` on `process.argv[1]`
// (`seed-admin-expert-requests-e2e.ts:183`).
import { FIXTURE as ADMIN_FIXTURE } from "./seed-admin-expert-requests-e2e";

/** Local D1 target: the stable `DB` *binding* (wrangler.jsonc d1_databases[].binding),
 *  NOT the drifting database_name. EBATT-344. */
const D1_NAME = "DB";
const WRANGLER_CONFIG = "wrangler.jsonc";

/** Fail-closed switch. Set in the CI step, unset locally. */
const REQUIRE_HTTP_LEGS = process.env.REQUIRE_HTTP_LEGS === "1";

/** Must stay `localhost`, never `127.0.0.1`: `src/lib/api/auth-middleware.ts`
 *  prefix-matches the request Origin against the configured origin list. */
const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";

/** Printed by `scripts/seed-runtime-acceptance-e2e.ts` into `$GITHUB_ENV`
 *  (`e2e-runtime-acceptance.yml:682`). Unset in an ordinary dispatch. */
const SESSION_COOKIE = process.env.E2E_SESSION_COOKIE ?? "";

function ownerHeaders(): Record<string, string> {
  return {
    "content-type": "application/json",
    Cookie: `${SESSION_CONFIG.COOKIE_NAME}=${SESSION_COOKIE}`,
  };
}

function adminHeaders(): Record<string, string> {
  return { Cookie: `${SESSION_CONFIG.COOKIE_NAME}=${ADMIN_FIXTURE.adminSessionId}` };
}

const PACKAGE_JSON = "package.json";
const ACCEPTANCE_WORKFLOW = ".github/workflows/e2e-runtime-acceptance.yml";
const RA_LEGS_DIR = ".github/ra-legs";

/**
 * EBATT parallelism P2 (ops/p2-ra-manifest, 2026-09-24): the §8.A per-leg
 * steps that used to live inline in ACCEPTANCE_WORKFLOW now live as one file
 * per leg under RA_LEGS_DIR, invoked from a single manifest step
 * (scripts/ra-run-legs.sh). "wired into CI" now means "invoked by the
 * workflow OR by a leg file the workflow's manifest step runs" — concatenate
 * both so a substring search over the result still finds a probe's script
 * path wherever it actually lives.
 */
function wiringText(): string {
  const workflow = existsSync(ACCEPTANCE_WORKFLOW)
    ? readFileSync(ACCEPTANCE_WORKFLOW, "utf8")
    : "";
  if (!existsSync(RA_LEGS_DIR)) return workflow;
  const legs = readdirSync(RA_LEGS_DIR)
    .filter((f) => f.endsWith(".sh"))
    .map((f) => readFileSync(join(RA_LEGS_DIR, f), "utf8"))
    .join("\n");
  return `${workflow}\n${legs}`;
}

const failures: string[] = [];
const notes: string[] = [];

/** The `RA-` prefix is load-bearing: scripts/ra-floor-guard.sh counts
 *  `PASS  RA-` lines (literal, TWO spaces) as §8.A legs and fails on `FAIL  RA-`. */
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(`${name}: ${detail}`);
}

/** A note is NOT a pass — it records a leg deliberately not exercised. Never
 *  formatted `PASS  RA-`, or the floor guard would count it as an assertion. */
function note(message: string): void {
  console.log(`  NOTE  ${message}`);
  notes.push(message);
}

/** Run SQL against local D1 and return the FIRST statement's parsed rows.
 *  `--json` returns one result object PER statement; batches passed here are
 *  seed/cleanup work whose rows are discarded, and every assertion reads back
 *  through a single-statement SELECT. */
function sql(command: string): Array<Record<string, unknown>> {
  const out = execFileSync(
    "npx",
    [
      "wrangler",
      "d1",
      "execute",
      D1_NAME,
      // Hardcoded, never env-derived: this probe must never be aimable at
      // remote D1.
      "--local",
      "--config",
      WRANGLER_CONFIG,
      "--json",
      "--command",
      command,
    ],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  );
  const parsed: unknown = JSON.parse(out);
  if (Array.isArray(parsed)) {
    return (parsed[0] as { results?: Array<Record<string, unknown>> })?.results ?? [];
  }
  return (parsed as { results?: Array<Record<string, unknown>> })?.results ?? [];
}

/**
 * Run a multi-statement SQL BATCH from a temp file, the way
 * `seed-ebatt-482-ai-feedback-e2e.ts:184-214` does. `--file`, not `--command`,
 * is mandatory for the seed batch and is not a style choice: wrangler parses
 * the `--command` VALUE through yargs, so the batch's `-- ` SQL line comments
 * are read as CLI flags and the call dies with
 * `Unknown arguments: Project context (parent of the thread…)`. Verified
 * against wrangler in this tree, not assumed.
 */
function sqlBatch(batch: string, label: string): void {
  const dir = mkdtempSync(join(tmpdir(), "ebatt-482-probe-"));
  const file = join(dir, `${label}.sql`);
  writeFileSync(file, batch, "utf8");
  execFileSync(
    "npx",
    [
      "wrangler",
      "d1",
      "execute",
      D1_NAME,
      "--local",
      "--config",
      WRANGLER_CONFIG,
      "--file",
      file,
    ],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  );
}

function errText(err: unknown): string {
  if (err && typeof err === "object" && "stderr" in err) {
    const stderr = String((err as { stderr: unknown }).stderr ?? "").trim();
    if (stderr) return stderr.split("\n").slice(-3).join(" | ");
  }
  // `wrangler d1 execute --json` reports a SQL error as JSON on STDOUT and
  // leaves stderr EMPTY, so the stderr branch above falls through to a bare
  // "Command failed: npx wrangler …" — the whole failing statement echoed back
  // with no reason attached. Observed, not theorised: it is exactly what
  // `too many terms in compound SELECT` looked like while RA-6 was being
  // written. Surface the reported text instead.
  if (err && typeof err === "object" && "stdout" in err) {
    const stdout = String((err as { stdout: unknown }).stdout ?? "").trim();
    try {
      const parsed = JSON.parse(stdout) as { error?: { text?: string } };
      if (parsed.error?.text) return parsed.error.text;
    } catch {
      // Not JSON — fall through to the generic message below.
    }
  }
  return err instanceof Error ? err.message : String(err);
}

// ---------------------------------------------------------------------------
// RA-0 — the seed readback leg
// ---------------------------------------------------------------------------

const RA0 =
  "RA-0 482e chat fixture seeds and the assistant row reads back with model_id";

/**
 * Seed the Sprint 1 `482e` fixture into the local D1. Cleanup runs FIRST
 * (re-run idempotency on a D1 shared by every probe in one CI job).
 *
 * Returns whether the fixture is in place. Cleanup is deliberately NOT done
 * here and NOT done by the readback leg: through Sprint 2 it lived in
 * `legSeedReadback`'s own `finally`, which would delete the `482e` rows before
 * any HTTP leg could vote on them. It now runs once, from `main()`'s outer
 * `finally`, so it covers RA-0…RA-7 and still runs when a leg throws
 * (spec §5 Sprint 3, test case 5).
 */
function seedFixture(): boolean {
  try {
    sqlBatch(buildCleanupSql(FIXTURE), "cleanup");
    sqlBatch(buildSeedSql(FIXTURE), "fixture");
    return true;
  } catch (err: unknown) {
    const detail = `local D1 unavailable or unmigrated: ${errText(err)}`;
    if (REQUIRE_HTTP_LEGS) {
      check(RA0, false, detail);
    } else {
      note(
        `${RA0} — NOT EXERCISED (${detail}). A skip is NOT a pass; CI runs this ` +
          "fail-closed under REQUIRE_HTTP_LEGS=1.",
      );
    }
    return false;
  }
}

/** The readback assertion only — `seedFixture()` must have returned true. */
function legSeedReadback(): void {
  try {
    const rows = sql(
      `SELECT id, model_id, turn_index, role FROM ai_messages WHERE id = '${FIXTURE.assistantId}';`,
    );
    const row = rows[0];
    const ok =
      rows.length === 1 &&
      row?.role === "assistant" &&
      Number(row?.turn_index) === 1 &&
      row?.model_id === FIXTURE.modelId;
    check(
      RA0,
      ok,
      `expected exactly one assistant row at turn_index 1 with model_id=${FIXTURE.modelId}; got ${JSON.stringify(rows)}`,
    );
  } catch (err: unknown) {
    check(RA0, false, `readback SELECT failed: ${errText(err)}`);
  }
}

/** Idempotent teardown, including any vote RA-3 cast (`buildCleanupSql` deletes
 *  `ai_message_feedback` child-first). Called from `main()`'s outer `finally`. */
function cleanupFixture(): void {
  try {
    sqlBatch(buildCleanupSql(FIXTURE), "cleanup");
  } catch (err: unknown) {
    const detail = `cleanup left 482e rows behind: ${errText(err)}`;
    if (REQUIRE_HTTP_LEGS) {
      // Fail-closed, the same shape as `seedFixture()` above. Spec §5 Sprint 3
      // states every probe in the CI job shares one local D1, so leaking 482e
      // rows there is a real defect and must not exit 0. `main()`'s outer
      // `finally` runs BEFORE the `failures.length` check, so this `check()`
      // does drive the exit code. Deliberately NOT named `RA-`: teardown is not
      // one of the §8.A legs, and inventing a leg id for it would misreport the
      // leg census that scripts/ra-floor-guard.sh reads. The CI step has no
      // continue-on-error, so a non-zero exit is red regardless of the prefix.
      check("cleanup the 482e fixture rows were removed from local D1", false, detail);
    } else {
      note(detail);
    }
  }
}

// ---------------------------------------------------------------------------
// RA-1 — offline-only, static
// ---------------------------------------------------------------------------

/**
 * Every shipped assistant-feedback code path, SPEC §5 Sprint 2. The
 * `src/app/api/v1/admin/ai-feedback/**` glob in the spec is enumerated here:
 * a literal list is what makes a *missing* file a failure rather than a glob
 * that quietly matches nothing.
 */
export const OFFLINE_ONLY_PATHS: readonly string[] = [
  "src/lib/ai/feedback-store.ts",
  "src/lib/ai/feedback-projection.ts",
  "src/lib/ai/feedback-schemas.ts",
  "src/lib/ai/surfaced-manufacturers.ts",
  "src/app/api/v1/ai/messages/[id]/feedback/route.ts",
  "src/app/api/v1/ai/threads/[id]/feedback/route.ts",
  "src/app/api/v1/admin/ai-feedback/route.ts",
  "src/app/api/v1/admin/ai-feedback/aggregate/route.ts",
  "src/app/api/v1/admin/ai-feedback/export/route.ts",
  "src/components/ai/ThumbFeedback.tsx",
  "src/hooks/useMessageFeedback.ts",
];

/** Any `atlas_`-prefixed identifier — table, column or binding name. */
export const ATLAS_TABLE_RE = /\batlas_[a-z_]+\b/;

/**
 * The confidence half, deliberately IDENTIFIER-shaped rather than the bare word
 * `confidence`. `src/lib/ai/feedback-store.ts:10` reads "table, confidence
 * component, or ranking input" — that prose IS the offline-only disclaimer, and
 * a bare-word grep would fail the leg on the very comment asserting the
 * invariant. `atlas_confidence_scores`/`atlas_confidence_components` are caught
 * by ATLAS_TABLE_RE; this half catches an UNPREFIXED write.
 */
export const CONFIDENCE_WRITE_RE =
  /\b(confidence_scores?|confidence_components?|verified_user_evidence)\b/;

export interface OfflineScanHit {
  path: string;
  line: number;
  text: string;
}

export interface OfflineScanResult {
  missing: string[];
  hits: OfflineScanHit[];
}

/**
 * PURE. Scans `paths` for offline-only violations using an injected reader, so
 * vitest can exercise it without touching the real tree. `read` returns null
 * for a path that does not exist.
 *
 * A path that cannot be read lands in `missing`, and the caller must treat a
 * non-empty `missing` as a FAILURE: a file that is not there is not a file that
 * is clean (SPEC §5 Sprint 2).
 *
 * The comment filter is a second layer only. It skips block-comment
 * continuations and full-line `//` comments; it is NOT a comment parser, and it
 * is deliberately not what keeps the leg green — the identifier-shaped patterns
 * above are.
 */
export function scanOfflineOnlyViolations(
  paths: readonly string[],
  read: (p: string) => string | null,
): OfflineScanResult {
  const missing: string[] = [];
  const hits: OfflineScanHit[] = [];

  for (const path of paths) {
    const source = read(path);
    if (source === null) {
      missing.push(path);
      continue;
    }
    source.split("\n").forEach((text, index) => {
      const trimmed = text.trimStart();
      if (trimmed.startsWith("*") || trimmed.startsWith("//")) return;
      if (ATLAS_TABLE_RE.test(text) || CONFIDENCE_WRITE_RE.test(text)) {
        hits.push({ path, line: index + 1, text: text.trim() });
      }
    });
  }

  return { missing, hits };
}

function readOrNull(path: string): string | null {
  return existsSync(path) ? readFileSync(path, "utf8") : null;
}

function legOfflineOnly(): void {
  const name = "RA-1 no atlas_/confidence write in any feedback code path";
  const { missing, hits } = scanOfflineOnlyViolations(
    OFFLINE_ONLY_PATHS,
    readOrNull,
  );

  if (missing.length > 0) {
    check(
      name,
      false,
      `cannot scan — absent: ${missing.join(", ")}. A file that is not there is not a file that is clean.`,
    );
    return;
  }

  check(
    name,
    hits.length === 0,
    hits.map((h) => `${h.path}:${h.line} (${h.text})`).join("; "),
  );
}

// ---------------------------------------------------------------------------
// RA-2 — the registration census
// ---------------------------------------------------------------------------

export interface ProgramProbe {
  script: string;
  label: string;
}

/**
 * The SIX probes of the assistant-feedback program — the five siblings and, from
 * Sprint 3, EBATT-482's own `verify:runtime:ai-feedback`.
 *
 * The self-entry was deliberately absent through Sprint 2 (the workflow did not
 * invoke this probe yet, so listing it would have failed RA-2 for the whole
 * sprint). It is added in the SAME commit as the workflow step that invokes it;
 * splitting the two reddens RA-2. A probe that gates nothing is exactly the
 * ebatt#876 class this census exists to catch, and exempting ourselves from our
 * own census would be the most obvious place for it to happen.
 */
export const PROGRAM_PROBES: readonly ProgramProbe[] = [
  { script: "verify:runtime:ai-feedback-schema", label: "EBATT-471 schema" },
  { script: "verify:runtime:ai-feedback-api", label: "EBATT-479 feedback API" },
  { script: "verify:runtime:ai-feedback-ui", label: "EBATT-481 message-id plumbing" },
  { script: "verify:runtime:ai-feedback-admin", label: "EBATT-480 admin ai-feedback" },
  { script: "verify:runtime:admin-tabs", label: "EBATT-472 admin tab registry" },
  { script: "verify:runtime:ai-feedback", label: "EBATT-482 program join" },
];

export interface CensusResult {
  /** Inputs that make the census meaningless (empty probe list / empty or
   *  unparseable inputs). Non-empty ⇒ FAIL, never a clean census. */
  vacuous: string[];
  /** No such key in package.json `scripts`. */
  unregistered: string[];
  /** Key present, but no `scripts/*.ts` path in it, or that file is absent. */
  missingFile: string[];
  /** File present, but never invoked by the acceptance workflow. */
  unwired: string[];
}

const SCRIPT_PATH_RE = /(scripts\/[A-Za-z0-9._-]+\.ts)/;

/**
 * PURE, three-hop. The acceptance workflow invokes probes as
 * `npx tsx scripts/<file>.ts` and NEVER as `npm run`, so ZERO
 * `verify:runtime:*` names appear anywhere in the YAML — a census that greps
 * the workflow for the npm-script name fails on five healthy probes. Instead:
 * npm-script key → the `scripts/<file>.ts` path in its value → that path's
 * presence in the workflow text. That is strictly stronger than matching a
 * name: it pins the package.json entry and the workflow step to the SAME file,
 * which is precisely the ebatt#876 failure mode.
 *
 * Takes both file bodies as strings and an injected existence predicate — no
 * I/O of its own.
 */
export function auditProbeRegistration(
  probes: readonly ProgramProbe[],
  packageJsonText: string,
  workflowText: string,
  fileExists: (p: string) => boolean,
): CensusResult {
  const result: CensusResult = {
    vacuous: [],
    unregistered: [],
    missingFile: [],
    unwired: [],
  };

  if (probes.length === 0) result.vacuous.push("probe list is empty");
  if (packageJsonText.trim() === "") result.vacuous.push("package.json text is empty");
  if (workflowText.trim() === "") result.vacuous.push("workflow text is empty");
  if (result.vacuous.length > 0) return result;

  let scripts: Record<string, unknown>;
  try {
    const parsed = JSON.parse(packageJsonText) as { scripts?: Record<string, unknown> };
    scripts = parsed.scripts ?? {};
  } catch (err: unknown) {
    result.vacuous.push(`package.json did not parse: ${errText(err)}`);
    return result;
  }
  if (Object.keys(scripts).length === 0) {
    result.vacuous.push("package.json declares no scripts");
    return result;
  }

  for (const probe of probes) {
    const command = scripts[probe.script];
    if (typeof command !== "string") {
      result.unregistered.push(`${probe.script} (${probe.label})`);
      continue;
    }
    const match = SCRIPT_PATH_RE.exec(command);
    if (!match || !fileExists(match[1])) {
      result.missingFile.push(`${probe.script} → ${match?.[1] ?? command}`);
      continue;
    }
    if (!workflowText.includes(match[1])) {
      result.unwired.push(`${probe.script} → ${match[1]}`);
    }
  }

  return result;
}

export function censusIsClean(result: CensusResult): boolean {
  return (
    result.vacuous.length === 0 &&
    result.unregistered.length === 0 &&
    result.missingFile.length === 0 &&
    result.unwired.length === 0
  );
}

export function describeCensus(result: CensusResult): string {
  const parts: string[] = [];
  if (result.vacuous.length > 0) parts.push(`vacuous: ${result.vacuous.join(", ")}`);
  if (result.unregistered.length > 0)
    parts.push(`unregistered in package.json: ${result.unregistered.join(", ")}`);
  if (result.missingFile.length > 0)
    parts.push(`script file absent: ${result.missingFile.join(", ")}`);
  if (result.unwired.length > 0)
    parts.push(`not invoked by ${ACCEPTANCE_WORKFLOW}: ${result.unwired.join(", ")}`);
  return parts.join("; ");
}

function legRegistrationCensus(): void {
  const name =
    "RA-2 all six assistant-feedback program probes registered and wired";
  const result = auditProbeRegistration(
    PROGRAM_PROBES,
    existsSync(PACKAGE_JSON) ? readFileSync(PACKAGE_JSON, "utf8") : "",
    wiringText(),
    existsSync,
  );
  check(name, censusIsClean(result), describeCensus(result));
}

// ---------------------------------------------------------------------------
// RA-3…RA-7 — the HTTP legs
// ---------------------------------------------------------------------------

/** One row of `GET /api/v1/admin/ai-feedback`. Declared locally rather than
 *  imported from `src/lib/ai/admin-feedback-queries.ts`: §8.A probes assert the
 *  wire contract, and importing the producer's own type would let a rename pass
 *  unnoticed on both sides at once. */
export interface AdminFeedbackRow {
  messageId: string;
  threadId: string;
  vote: number;
  qualifier: string | null;
  comment: string | null;
  modelId: string | null;
  manufacturers: string[];
  answerText: string;
  questionText: string | null;
}

/**
 * PURE. Exact `messageId` match, never a prefix or `includes` — a substring
 * match would let the `482e…003` user turn or the `482e…005` tool turn satisfy
 * a leg that is about the `…004` assistant turn.
 */
export function findJoinedRow(
  rows: readonly AdminFeedbackRow[],
  messageId: string,
): AdminFeedbackRow | null {
  return rows.find((r) => r.messageId === messageId) ?? null;
}

/**
 * PURE. Human-readable `table: n → m` for every table whose count differs, plus
 * an entry for any table present on one side only. `[]` means identical, which
 * is what RA-6 asserts.
 */
export function diffTableCounts(
  before: Readonly<Record<string, number>>,
  after: Readonly<Record<string, number>>,
): string[] {
  const names = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
  const diffs: string[] = [];
  for (const name of names) {
    const b = before[name];
    const a = after[name];
    if (b !== a) diffs.push(`${name}: ${b ?? "absent"} → ${a ?? "absent"}`);
  }
  return diffs;
}

/**
 * PURE, minimal RFC 4180 field splitter for ONE record: handles `""` escapes
 * and commas inside quoted fields. The export route quotes any field containing
 * `,`, `"`, `\n` or `\r` (`export/route.ts:50-62`), so a naive `split(",")`
 * would mis-column every row carrying a comment like
 * `He said "40 A, not 45 A"`.
 */
export function parseCsvLine(line: string): string[] {
  const fields: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inQuotes) {
      if (ch !== '"') current += ch;
      else if (line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else inQuotes = false;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ",") {
      fields.push(current);
      current = "";
    } else current += ch;
  }
  fields.push(current);
  return fields;
}

/** Column order is the export contract (spec §4.3, `export/route.ts:32-44`). */
export const CSV_MESSAGE_ID_COLUMN = 6;
export const CSV_VOTE_COLUMN = 1;
export const EXPECTED_CSV_HEADER =
  "created_at_iso,vote,qualifier,model_id,manufacturers,thread_id,message_id,question,answer,comment";

/**
 * PURE. The PARSED data rows (header excluded, blank lines excluded) whose
 * `message_id` COLUMN equals `messageId`.
 *
 * Deviation from the plan's `string[]` signature, deliberate: returning parsed
 * fields is what lets RA-7 assert the `vote` COLUMN is `down` rather than that
 * the word "down" appears somewhere in the record — a comment reading "thumbs
 * down" would satisfy the weaker form. Matching on the column rather than on
 * `row.includes(messageId)` closes the same hole on the id side.
 */
export function csvDataRowsFor(csv: string, messageId: string): string[][] {
  return csv
    .split("\n")
    .slice(1)
    .filter((line) => line.trim() !== "")
    .map(parseCsvLine)
    .filter((fields) => fields[CSV_MESSAGE_ID_COLUMN] === messageId);
}

/** Every live `atlas_*` table, read from the schema rather than hardcoded — see
 *  the RA-6 leg comment for why the spec's literal list cannot be used. */
function atlasTableNames(): string[] {
  const rows = sql(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'atlas\\_%' ESCAPE '\\' ORDER BY name;",
  );
  return rows.map((r) => String(r.name));
}

/**
 * Row counts for `names`, in ONE statement: a single flat `SELECT` whose
 * columns are scalar `(SELECT COUNT(*) FROM t)` subqueries, one per table.
 *
 * NOT `UNION ALL`, and that is a measured constraint rather than a preference.
 * The obvious `SELECT 't' , COUNT(*) FROM t UNION ALL …` form fails on D1's
 * SQLite from as few as EIGHT tables with
 * `too many terms in compound SELECT: SQLITE_ERROR` — SQLITE_MAX_COMPOUND_SELECT
 * is a compile-time limit in the D1 build, so chunking into groups would only
 * move the cliff and would still break silently the day a migration adds the
 * table that crosses it. Scalar subqueries are not compound terms and are
 * subject to no such bound. Reproduced against this tree's local D1 at 15
 * tables, not assumed.
 *
 * One statement also means ONE `npx wrangler` spawn per side rather than ~15
 * against a 5-minute step budget, and `sql()` returns only the first
 * statement's rows anyway. The names come from `sqlite_master`, so they are
 * schema-derived and not attacker-influenced.
 */
function atlasCounts(names: readonly string[]): Record<string, number> {
  const columns = names
    .map((n) => `(SELECT COUNT(*) FROM ${n}) AS "${n}"`)
    .join(", ");
  const row = sql(`SELECT ${columns};`)[0] ?? {};
  const counts: Record<string, number> = {};
  for (const name of names) counts[name] = Number(row[name]);
  return counts;
}

interface AggregateView {
  totals?: { up?: number; down?: number; rows?: number };
  byManufacturer?: Array<{ manufacturer: string; up: number; down: number }>;
}

/** `?manufacturer=` scopes every admin read to rows THIS fixture produced.
 *  Tenant-wide would be a lie waiting to happen: the 479/480/481 probes write
 *  and delete `ai_message_feedback` rows in the SAME CI job against the SAME
 *  local D1, so a tenant-wide delta would measure their behaviour too. 480 hit
 *  this and solved it with a fixed ±1 h window
 *  (`verify-ebatt-480-admin-ai-feedback-runtime.ts:99-107`); the manufacturer
 *  filter is the same idea, and `E2E-482-MFG` is seeded by this fixture alone.
 *  The +1 delta assertion itself is unchanged. */
const MFG_QUERY = `manufacturer=${encodeURIComponent(FIXTURE.manufacturer)}`;

function jsonResult(text: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(text) as { result?: Record<string, unknown> };
    return parsed.result ?? {};
  } catch {
    return {};
  }
}

async function runHttpLegs(): Promise<void> {
  try {
    // Baselines, taken BEFORE the vote. Neither emits a leg line of its own —
    // they are the "before" half of RA-5 and RA-6.
    const atlasNames = atlasTableNames();
    const atlasBefore = atlasNames.length > 0 ? atlasCounts(atlasNames) : {};

    const baselineRes = await probeFetch(
      `${BASE_URL}/api/v1/admin/ai-feedback/aggregate?${MFG_QUERY}`,
      { method: "GET", headers: adminHeaders() },
      { retries: 0, label: "EBATT-482 RA-5 baseline" },
    );
    const baseline = jsonResult(baselineRes.text) as AggregateView;
    const baseRows = baseline.totals?.rows ?? 0;
    const baseDown = baseline.totals?.down ?? 0;
    const baseMfgDown =
      (baseline.byManufacturer ?? []).find(
        (m) => m.manufacturer === FIXTURE.manufacturer,
      )?.down ?? 0;

    // -- RA-3: cast the vote the way a real user casts it ------------------
    const postRes = await probeFetch(
      `${BASE_URL}/api/v1/ai/messages/${FIXTURE.assistantId}/feedback`,
      {
        method: "POST",
        headers: ownerHeaders(),
        // `wrong_numbers` IS a member of FEEDBACK_QUALIFIERS
        // (`src/lib/ai/feedback-schemas.ts:17-25`) — verified, not assumed: the
        // route's Zod enum drops an unknown qualifier and RA-4's expectation
        // would then fail for a reason that reads like a join bug.
        body: JSON.stringify({
          vote: -1,
          qualifier: "wrong_numbers",
          comment: "EBATT-482 RA-3 join probe",
        }),
      },
      { retries: 0, label: "EBATT-482 RA-3 vote" },
    );
    check(
      "RA-3 authenticated POST /api/v1/ai/messages/{482e…004}/feedback → 200",
      postRes.status === 200,
      `got ${postRes.status} ${postRes.text.slice(0, 400)}`,
    );

    // THE id under test comes from RA-3's RESPONSE BODY, never from
    // FIXTURE.assistantId. Reading the constant would re-run EBATT-479's RA-1
    // under a new name and prove nothing about the join (spec §8.A criterion 2).
    const feedback = (jsonResult(postRes.text).feedback ?? {}) as {
      messageId?: unknown;
    };
    const votedMessageId =
      typeof feedback.messageId === "string" ? feedback.messageId : "";
    if (votedMessageId === "") {
      check(
        "RA-3 the 200 body carries result.feedback.messageId (RA-4 reads its id from here)",
        false,
        `body did not yield a messageId: ${postRes.text.slice(0, 400)}`,
      );
      return;
    }

    // -- RA-4: THE JOIN ----------------------------------------------------
    const listRes = await probeFetch(
      `${BASE_URL}/api/v1/admin/ai-feedback?${MFG_QUERY}`,
      { method: "GET", headers: adminHeaders() },
      { retries: 0, label: "EBATT-482 RA-4 admin list" },
    );
    const rows = (jsonResult(listRes.text).rows ?? []) as AdminFeedbackRow[];
    const joined = findJoinedRow(rows, votedMessageId);
    check(
      "RA-4 the vote cast in RA-3 arrives in the admin list, joined to its question, answer, model and manufacturer",
      joined !== null &&
        joined.vote === -1 &&
        joined.modelId === FIXTURE.modelId &&
        joined.manufacturers.includes(FIXTURE.manufacturer) &&
        joined.answerText.includes(FIXTURE.manufacturer) &&
        joined.questionText !== null &&
        joined.questionText.includes("48V UPS string"),
      // The returned rows, not a bare "not found" — a miss with no body is
      // unactionable at 3am in a CI log.
      `status=${listRes.status} votedMessageId=${votedMessageId} matched=${JSON.stringify(joined)} of ${rows.length} row(s): ${JSON.stringify(rows).slice(0, 600)}`,
    );

    // -- RA-5: the same vote moves the aggregate ---------------------------
    const aggRes = await probeFetch(
      `${BASE_URL}/api/v1/admin/ai-feedback/aggregate?${MFG_QUERY}`,
      { method: "GET", headers: adminHeaders() },
      { retries: 0, label: "EBATT-482 RA-5 aggregate" },
    );
    const agg = jsonResult(aggRes.text) as AggregateView;
    const mfgDown =
      (agg.byManufacturer ?? []).find((m) => m.manufacturer === FIXTURE.manufacturer)
        ?.down ?? 0;
    check(
      `RA-5 /aggregate totals.rows, totals.down and byManufacturer['${FIXTURE.manufacturer}'].down each rise by exactly 1`,
      // The BASELINE status is asserted, not just the after-status. Without it
      // a transient non-200 baseline is swallowed by `jsonResult` (`catch {
      // return {}; }`), every base* silently falls back to 0, and this leg
      // degrades from the delta its own name promises into an absolute-count
      // assertion — which at fixture scale still holds, so it would print
      // `PASS  RA-5` having never measured the baseline it claims to compare
      // against. `retries: 0` makes one answer final, so there is no second
      // chance to catch it downstream.
      baselineRes.status === 200 &&
        aggRes.status === 200 &&
        (agg.totals?.rows ?? -1) === baseRows + 1 &&
        (agg.totals?.down ?? -1) === baseDown + 1 &&
        mfgDown === baseMfgDown + 1,
      `baselineStatus=${baselineRes.status} status=${aggRes.status} baseline={rows:${baseRows},down:${baseDown},mfgDown:${baseMfgDown}} after={rows:${agg.totals?.rows},down:${agg.totals?.down},mfgDown:${mfgDown}}`,
    );

    // -- RA-6: offline-only, dynamic (PRD §0.1) ----------------------------
    // The table list is enumerated from sqlite_master, NOT the spec's hardcoded
    // sixteen. `atlas_certificates_new` is transient scratch inside migrations
    // 0053 and 0067 — created and renamed away within the same migration — so
    // it is not a live table and `SELECT COUNT(*)` on it would abort the leg
    // with `no such table`. Enumeration is also strictly stronger: it picks up
    // an atlas_* table a future migration adds without anyone editing this file.
    // The spec's real requirement — an empty list fails the leg — is preserved
    // below, and enumeration is now the ONLY way the scan could go vacuous.
    if (atlasNames.length === 0) {
      check(
        "RA-6 casting a vote moves no atlas_* row",
        false,
        "the atlas_* table list resolved to ZERO tables — an empty scan is a broken guard, not a clean result (spec §5 Sprint 3, case 4)",
      );
    } else {
      const drift = diffTableCounts(atlasBefore, atlasCounts(atlasNames));
      check(
        `RA-6 casting a vote moves no atlas_* row (${atlasNames.length} tables scanned)`,
        drift.length === 0,
        `PRD §0.1 offline-only invariant violated: ${drift.join(", ")}`,
      );
    }

    // -- RA-7: the CSV -----------------------------------------------------
    const csvRes = await probeFetch(
      `${BASE_URL}/api/v1/admin/ai-feedback/export?${MFG_QUERY}`,
      { method: "GET", headers: adminHeaders() },
      { retries: 0, label: "EBATT-482 RA-7 export" },
    );
    const contentType = csvRes.headers.get("content-type") ?? "";
    const csvRows = csvDataRowsFor(csvRes.text, votedMessageId);
    check(
      "RA-7 /export → 200 text/csv, the contract header, and the RA-3 vote in exactly ONE data row rendered `down`",
      csvRes.status === 200 &&
        contentType.startsWith("text/csv") &&
        csvRes.text.split("\n")[0] === EXPECTED_CSV_HEADER &&
        csvRows.length === 1 &&
        csvRows[0][CSV_VOTE_COLUMN] === "down",
      `status=${csvRes.status} content-type='${contentType}' header='${csvRes.text.split("\n")[0]}' matchedRows=${csvRows.length} ${JSON.stringify(csvRows[0] ?? null)}`,
    );
  } catch (err: unknown) {
    // Anything thrown mid-run, not only a transport failure: this is the SOLE
    // handler for the whole leg sequence, and `rows` is cast
    // `as AdminFeedbackRow[]` with no validation, so an admin response missing
    // `manufacturers` reaches here as a TypeError. The name therefore claims
    // only what it can back — `errText(err)` carries the real cause. Every leg
    // that already printed stands; the rest are absent. `main()`'s outer
    // `finally` still tears the fixture down (spec §5 Sprint 3, case 5).
    check(
      "RA-3…RA-7 the HTTP legs ran to completion",
      false,
      `${errText(err)} (BASE_URL=${BASE_URL})`,
    );
  }
}

/** One loud note PER LEG — five lines, never a `PASS  RA-`, which the floor
 *  guard would count as an assertion that ran. */
function noteHttpLegsUnexercised(reason: string): void {
  const legs: Array<[string, string]> = [
    ["RA-3", "authenticated POST feedback → 200"],
    ["RA-4", "THE JOIN: the vote arrives in the admin list with question, answer, model and manufacturer"],
    ["RA-5", "/aggregate totals and byManufacturer each rise by exactly 1"],
    ["RA-6", "casting a vote moves no atlas_* row (PRD §0.1, dynamic)"],
    ["RA-7", "/export CSV carries the vote in exactly one data row, rendered `down`"],
  ];
  for (const [id, what] of legs) {
    note(`${id} NOT EXERCISED (${reason}): ${what}`);
  }
}

// ---------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------

/** Is a preview actually listening? Only consulted when REQUIRE_HTTP_LEGS is
 *  unset. `/api/v1/health` does NOT exist and that is fine — `probeFetch`
 *  throws only on transport failure, so a 404 ANSWER is a reachable preview.
 *  Copied verbatim from `verify-ebatt-479-feedback-api-runtime.ts:604-610`;
 *  do not "fix" the target. */
async function previewReachable(): Promise<boolean> {
  try {
    await probeFetch(
      `${BASE_URL}/api/v1/health`,
      { method: "GET" },
      { timeoutMs: 4000, retries: 0, label: "EBATT-482 preview ping" },
    );
    return true;
  } catch {
    return false;
  }
}

async function main(): Promise<void> {
  console.log(
    `EBATT-482 §8.A assistant-feedback probe — RA-0…RA-7 (D1 local; HTTP against ${BASE_URL})\n`,
  );

  const seeded = seedFixture();
  try {
    if (seeded) legSeedReadback();
    legOfflineOnly();
    legRegistrationCensus();

    if (!seeded) {
      noteHttpLegsUnexercised(
        "the 482e fixture could not be seeded — see the RA-0 line above; the HTTP legs have no assistant turn to vote on",
      );
    } else if (!SESSION_COOKIE) {
      const msg =
        "RA-3…RA-7 need E2E_SESSION_COOKIE (printed by scripts/seed-runtime-acceptance-e2e.ts); it is unset.";
      if (REQUIRE_HTTP_LEGS) {
        // Fail-closed: a REQUIRE_HTTP_LEGS run with no cookie is a
        // misconfiguration, and reporting it as a skip would be a false green.
        check("RA-3 the HTTP legs are exercised under REQUIRE_HTTP_LEGS=1", false, msg);
      } else {
        noteHttpLegsUnexercised(msg);
      }
    } else if (REQUIRE_HTTP_LEGS || (await previewReachable())) {
      await runHttpLegs();
    } else {
      noteHttpLegsUnexercised(
        `no preview reachable at ${BASE_URL}. This is the designed in-dispatch outcome ` +
          "(booting one pays a 45-min opennext build, #333) and is NOT a pass; CI runs " +
          "them fail-closed under REQUIRE_HTTP_LEGS=1",
      );
    }
  } finally {
    if (seeded) cleanupFixture();
  }

  if (notes.length > 0) {
    console.log(`\nNOTES (legs not exercised — a note is NOT a pass): ${notes.length}`);
    for (const n of notes) console.log(`  - ${n}`);
  }

  if (failures.length > 0) {
    console.error(`\nFAILED ${failures.length} assertion(s):`);
    for (const f of failures) console.error(`  - ${f}`);
    process.exit(1);
  }

  console.log(
    REQUIRE_HTTP_LEGS
      ? "\nAll assertions passed (static + SQL legs + HTTP legs, fail-closed)."
      : "\nAll EXECUTED assertions passed. See the NOTE lines for legs this run did not exercise.",
  );
}

// Run only when invoked directly (tsx), NOT when vitest imports the scanners.
// Importing this module must execute no D1 command, no filesystem scan and no
// process.exit — the 480 shape (`void main()` at module scope) would.
if (
  process.argv[1] &&
  /verify-ebatt-482-ai-feedback-runtime(\.ts)?$/.test(process.argv[1])
) {
  // `main()` is async from Sprint 3, so the crash handler has to be a
  // `.catch()` — a synchronous try/catch around it would let a rejected promise
  // exit 0 and report a green probe that never ran a leg. Still INSIDE the
  // invoked-directly guard, never a module-scope `void main()`.
  void main().catch((err: unknown) => {
    console.error(
      `EBATT-482 §8.A probe crashed: ${err instanceof Error ? err.stack : String(err)}`,
    );
    process.exit(1);
  });
}
