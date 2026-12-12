/**
 * EBATT-921 §8.A Runtime Acceptance — the public issue store on a preview's local D1.
 *
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx opennextjs-cloudflare build
 *   node scripts/preview-local.mjs --config-only
 *   npx opennextjs-cloudflare preview -c wrangler.dev.jsonc -- --port 8788
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-public-issues-store.ts
 *   npx tsx scripts/verify-public-issues-store.ts --seed-only   # preflight/seed/cleanup
 *
 * Browser-free and same-origin. The probe refuses a non-local BASE_URL before any SQL, seeds only
 * `RA4990` rows through scripts/lib/local-d1-sqlite.ts, calls the shipped `upsertPublicIssue`
 * through the `localDb()` D1 shim, and removes its rows in a finally. It does not call the
 * redactor: the fixture strings are a brand, so the redactor's first runtime exercise stays F05's
 * RA 5000. 4990-a proves the three tables and their §6.1 columns; 4990-b that no column names an
 * email, user or URL; 4990-c the (source, issue_number) unique key; 4990-d that a sync preserves
 * `operator_override` and `detail_shown`; 4990-e that the app still serves.
 */
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { sqlInt, sqlLit } from "./lib/probe-sql";
import { runSqlite } from "./lib/local-d1-sqlite";
import { localDb } from "./lib/ebatt-542-local-d1";
import type { RedactedText } from "../src/lib/public-issues/redact";
import { upsertPublicIssue, type PublicIssueWrite } from "../src/lib/public-issues/store";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const SEED_ONLY = process.argv.includes("--seed-only");
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

const SOURCE = "RA4990";
const OWNER = "ra4990-owner";
const REPO = "ra4990-repo";
const PREFIX = "RA4990";
const REF = "RA4990-1";
const DUP_REF = "RA4990-dup";
const ISSUE_NUMBER = 1;
const HASH = "ra4990-hash-1";
const UPDATED_HASH = "ra4990-hash-2";

/** A fixture brand: the probe never calls `redact` (the redactor is unit-tested; RA 5000 runs it). */
const TITLE = "Fixture public title" as RedactedText;
const UPDATED_TITLE = "Fixture updated public title" as RedactedText;
const DETAIL = "Fixture public detail" as RedactedText;

const TABLES = ["public_issues", "public_issue_sources", "redaction_terms"] as const;
const ISSUE_COLUMNS = [
  "ref", "source", "issue_number", "kind", "origin", "area", "title_public", "detail_public",
  "detail_shown", "state", "visibility", "operator_override", "opened_at", "closed_at",
  "synced_at", "content_hash",
];
const SOURCE_COLUMNS = [
  "source", "owner", "repo", "prefix", "notice_live_at", "backlog_released", "last_synced_at",
];
const TERM_COLUMNS = ["term", "kind"];
const COLUMNS: Record<string, readonly string[]> = {
  public_issues: ISSUE_COLUMNS,
  public_issue_sources: SOURCE_COLUMNS,
  redaction_terms: TERM_COLUMNS,
};

const probe = createProbe("EBATT-921");

const SOURCE_LITERAL = sqlLit(SOURCE);
const REF_LITERAL = sqlLit(REF);

function localHostProblem(): string | null {
  let hostname: string;
  try {
    hostname = new URL(BASE_URL).hostname;
  } catch {
    return `BASE_URL ${JSON.stringify(BASE_URL)} is not a URL`;
  }
  return LOCAL_HOSTS.has(hostname)
    ? null
    : `BASE_URL host ${hostname} is not local; the probe seeds local D1`;
}

function tableExists(name: string): boolean {
  return Number(
    runSqlite(`SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name = ${sqlLit(name)}`)[0]?.n,
  ) === 1;
}

function tableColumns(name: string): string[] {
  return runSqlite(`PRAGMA table_info(${sqlLit(name)})`).map((row) => String(row.name));
}

function preflight(): string | null {
  try {
    const missing = TABLES.filter((name) => !tableExists(name));
    if (missing.length > 0) {
      return `local D1 lacks ${missing.join(", ")} — run \`npx wrangler d1 migrations apply DB --local --config wrangler.jsonc\` first`;
    }
    return null;
  } catch (err) {
    return `local D1 unavailable: ${errorText(err)}`;
  }
}

/** Deletes every row this probe seeds, the issue before its source (FK order). */
function cleanup(): void {
  runSqlite(`DELETE FROM public_issues WHERE source = ${SOURCE_LITERAL};
    DELETE FROM public_issue_sources WHERE source = ${SOURCE_LITERAL};`);
}

/** Seeds the one `RA4990` source and issue, read back through the same local D1 file. */
function seed(): void {
  cleanup();
  runSqlite(`INSERT INTO public_issue_sources (source, owner, repo, prefix)
    VALUES (${SOURCE_LITERAL}, ${sqlLit(OWNER)}, ${sqlLit(REPO)}, ${sqlLit(PREFIX)});
    INSERT INTO public_issues
      (ref, source, issue_number, kind, origin, area, title_public, detail_public, detail_shown,
       state, visibility, operator_override, opened_at, closed_at, synced_at, content_hash)
    VALUES (${REF_LITERAL}, ${SOURCE_LITERAL}, ${sqlInt(ISSUE_NUMBER)}, 'fault', 'internal', NULL,
            ${sqlLit(TITLE)}, ${sqlLit(DETAIL)}, 0, 'Logged', 'shown', NULL,
            '2026-12-01T00:00:00Z', NULL, '2026-12-02T00:00:00Z', ${sqlLit(HASH)});`);
}

/** The changed write RA-4990-d sends through the shipped store. */
const UPDATED_WRITE: PublicIssueWrite = {
  ref: REF,
  source: SOURCE,
  issueNumber: ISSUE_NUMBER,
  kind: "fault",
  origin: "internal",
  area: null,
  titlePublic: UPDATED_TITLE,
  detailPublic: DETAIL,
  detailAllowed: true,
  state: "Done",
  visibility: "held_filter",
  openedAt: "2026-12-01T00:00:00Z",
  closedAt: null,
  syncedAt: "2026-12-03T00:00:00Z",
  contentHash: UPDATED_HASH,
};

async function setupLeg(): Promise<LegVerdict> {
  const host = localHostProblem();
  if (host !== null) return host;
  const missing = preflight();
  if (missing !== null) return missing;
  seed();
  const rows = runSqlite(`SELECT ref FROM public_issues WHERE ref = ${REF_LITERAL}`);
  return rows.length === 1 ? null : `seed wrote ${rows.length} RA4990 issue row(s), expected 1`;
}

async function legA(): Promise<LegVerdict> {
  for (const name of TABLES) {
    if (!tableExists(name)) return `${name} is absent from sqlite_master`;
    const actual = tableColumns(name);
    const expected = COLUMNS[name];
    if (actual.join(",") !== expected.join(",")) {
      return `${name} columns ${actual.join(",")} != ${expected.join(",")}`;
    }
  }
  return null;
}

async function legB(): Promise<LegVerdict> {
  for (const name of TABLES) {
    const hits = tableColumns(name).filter((column) => /email|user|url/i.test(column));
    if (hits.length > 0) return `${name} has PII-named column(s): ${hits.join(", ")}`;
  }
  return null;
}

async function legC(): Promise<LegVerdict> {
  try {
    runSqlite(`INSERT INTO public_issues
        (ref, source, issue_number, kind, origin, title_public, state, visibility, opened_at,
         synced_at, content_hash)
      VALUES (${sqlLit(DUP_REF)}, ${SOURCE_LITERAL}, ${sqlInt(ISSUE_NUMBER)}, 'fault', 'internal',
              'duplicate fixture', 'Logged', 'shown', '2026-12-01T00:00:00Z',
              '2026-12-02T00:00:00Z', 'ra4990-dup-hash')`);
  } catch (err) {
    return /UNIQUE constraint failed/.test(errorText(err))
      ? null
      : `unexpected error: ${errorText(err)}`;
  }
  return "a second issue with the same (source, issue_number) was accepted";
}

async function legD(): Promise<LegVerdict> {
  runSqlite(`UPDATE public_issues
      SET operator_override = 'hide', detail_shown = 1
    WHERE ref = ${REF_LITERAL}`);
  await upsertPublicIssue(localDb(), UPDATED_WRITE);

  const row = runSqlite(`SELECT * FROM public_issues WHERE ref = ${REF_LITERAL}`)[0];
  if (row === undefined) return "the RA4990 row disappeared after the upsert";
  const changed: string[] = [];
  if (row.title_public !== UPDATED_TITLE) changed.push(`title_public=${String(row.title_public)}`);
  if (row.state !== "Done") changed.push(`state=${String(row.state)}`);
  if (row.visibility !== "held_filter") changed.push(`visibility=${String(row.visibility)}`);
  if (row.content_hash !== UPDATED_HASH) changed.push(`content_hash=${String(row.content_hash)}`);
  if (changed.length > 0) return `the upsert did not update ${changed.join(", ")}`;
  if (row.operator_override !== "hide") {
    return `operator_override=${String(row.operator_override)} (expected hide)`;
  }
  if (Number(row.detail_shown) !== 1) return `detail_shown=${String(row.detail_shown)} (expected 1)`;
  return null;
}

async function legE(): Promise<void> {
  try {
    const root = await probeFetch(`${BASE_URL}/`, {}, {
      timeoutMs: TIMEOUT_MS,
      retries: 0,
      label: "RA-4990-e GET /",
    });
    if (root.status !== 200) {
      probe.fail("4990-e", `GET / -> ${root.status} (expected 200)`);
      return;
    }
    const features = await probeFetch(`${BASE_URL}/features`, {}, {
      timeoutMs: TIMEOUT_MS,
      retries: 0,
      label: "RA-4990-e GET /features",
    });
    if (features.status === 200) {
      probe.pass("4990-e", "GET / and GET /features both answered 200");
      return;
    }
    if (features.status === 404) {
      probe.pass("4990-e", "GET / answered 200; GET /features 404 (F02 route has not landed)");
      return;
    }
    probe.fail("4990-e", `GET /features -> ${features.status} (expected 200 or 404)`);
  } catch (err) {
    probe.fail("4990-e", `threw: ${errorText(err)}`);
  }
}

function usage(): string {
  return "usage: BASE_URL=http://localhost:8788 npx tsx scripts/verify-public-issues-store.ts [--seed-only]";
}

async function main(): Promise<void> {
  if (process.argv.includes("--help")) {
    console.log(usage());
    return;
  }
  const host = localHostProblem();
  if (host !== null) {
    console.error(`EBATT-921 refused before any SQL: ${host}`);
    process.exit(1);
  }
  if (SEED_ONLY) {
    const missing = preflight();
    if (missing !== null) {
      console.error(`EBATT-921 seed check failed: ${missing}`);
      process.exit(1);
    }
    try {
      seed();
      const seeded = runSqlite(`SELECT COUNT(*) AS n FROM public_issues WHERE source = ${SOURCE_LITERAL}`)[0];
      cleanup();
      const left = runSqlite(`SELECT COUNT(*) AS n FROM public_issues WHERE source = ${SOURCE_LITERAL}`)[0];
      if (Number(seeded?.n) !== 1 || Number(left?.n) !== 0) {
        throw new Error(`seed read back ${String(seeded?.n)} rows and cleanup left ${String(left?.n)}`);
      }
      console.log("EBATT-921 seed check: seeded the RA4990 source and issue, read back, cleaned");
      process.exit(0);
    } catch (err) {
      console.error(`EBATT-921 seed check failed: ${errorText(err)}`);
      process.exit(1);
    }
  }

  try {
    await probe.leg("4990-setup", setupLeg);
    await probe.leg("4990-a", legA);
    await probe.leg("4990-b", legB);
    await probe.leg("4990-c", legC);
    await probe.leg("4990-d", legD);
    await legE();
  } finally {
    try {
      cleanup();
    } catch (err) {
      console.error(`EBATT-921 cleanup failed: ${errorText(err)}`);
    }
  }
  probe.finish();
}

void main().catch((err) => {
  probe.fail("4990x", `probe crashed: ${errorText(err)}`);
  probe.finish();
});
