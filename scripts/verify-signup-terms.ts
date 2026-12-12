/**
 * EBATT-871 §8.A Runtime Acceptance — sign-up records terms acceptance and refuses an
 * unaccepted or stale-version body. Browser-free, no session, no seed.
 *
 * Run against a real Workers preview whose local D1 has migration `0115` applied:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-signup-terms.ts
 *
 * The probe first fails cleanly when `PRAGMA table_info(users)` lacks the two columns
 * (migration not applied), then asserts:
 *   RA-871a  POST /api/auth/signup with no `terms_accepted`/`terms_version` → 400
 *            `{ success:false, error:"Validation failed" }`, `details` names
 *            `terms_accepted`, and no `users` row is written.
 *   RA-871b  The same body with `terms_accepted:true, terms_version:"terms@0"` → 400,
 *            `details` names `terms_version`, and no `users` row is written.
 *   RA-871c  The same body with `terms_accepted:true, terms_version:"terms@1"` → 200
 *            `{ success:true, requires_verification:true }`, and the local D1 row has
 *            `terms_version = 'terms@1'` and an ISO-8601 `terms_accepted_at`.
 *
 * The success leg writes one account (plus its starter credits row) and deletes it in a
 * `finally`, credits before users, so a re-run starts clean. The emails use
 * `example.com`, which the domain classifier treats as `business` (not disposable), so
 * the success leg reaches the insert. A distinct `cf-connecting-ip` per leg keeps the
 * in-memory 5/hour/IP sign-up limiter from 429ing a rerun.
 *
 * Does NOT prove: the UI notices (render-tested) or remote D1 state.
 */
import { createProbe, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { runSqlite } from "./lib/local-d1-sqlite";
import { sqlLit } from "./lib/probe-sql";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const ROUTE = `${BASE_URL}/api/auth/signup`;

const HTTP_OK = 200;
const HTTP_BAD_REQUEST = 400;
const VALIDATION_FAILED = "Validation failed";

/** Probe convention: the literal, not an import, so the probe cannot pass because app code changed. */
const TERMS_VERSION = "terms@1";
const ISO_8601 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

const EMAILS = {
  a: "probe-871-a@example.com",
  b: "probe-871-b@example.com",
  c: "probe-871-c@example.com",
} as const;

interface Reply {
  status: number;
  text: string;
}

interface Envelope {
  success?: boolean;
  requires_verification?: boolean;
  error?: string;
  details?: Array<{ path?: unknown[]; message?: string }>;
}

/** The sign-up body; the terms fields are added per leg. */
function signupBody(email: string): Record<string, unknown> {
  return {
    email,
    first_name: "Probe",
    last_name: "Terms",
    company_name: "Probe Co",
    consent: true,
  };
}

/** One sign-up POST with its own client IP; no retries (a sign-up records a limiter hit). */
async function postSignup(
  body: Record<string, unknown>,
  ipLastOctet: number,
): Promise<Reply> {
  const res = await probeFetch(
    ROUTE,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "cf-connecting-ip": `198.51.100.${ipLastOctet}`,
      },
      body: JSON.stringify(body),
    },
    { retries: 0, label: "EBATT-871 POST api/auth/signup" },
  );
  return { status: res.status, text: res.text };
}

/** The envelope, or the reason it cannot be read (never a body dump). */
function envelopeOf(reply: Reply): Envelope | string {
  try {
    const parsed = JSON.parse(reply.text) as unknown;
    if (typeof parsed !== "object" || parsed === null) return "body is not a JSON object";
    return parsed as Envelope;
  } catch {
    return "body is not JSON";
  }
}

/** Whether `details` has an issue whose `path[0]` is `field`. */
function namesPath(env: Envelope, field: string): boolean {
  return (env.details ?? []).some((issue) => issue.path?.[0] === field);
}

/** A validation-error verdict: the 400 envelope names `field`. */
function validationVerdict(reply: Reply, field: string): LegVerdict {
  if (reply.status !== HTTP_BAD_REQUEST) {
    return `expected ${HTTP_BAD_REQUEST}, got ${reply.status}: ${reply.text.slice(0, 200)}`;
  }
  const env = envelopeOf(reply);
  if (typeof env === "string") return env;
  if (env.error !== VALIDATION_FAILED) {
    return `expected "${VALIDATION_FAILED}", got ${JSON.stringify(env.error)}`;
  }
  if (!namesPath(env, field)) {
    return `details do not name ${field}: ${JSON.stringify(env.details)}`;
  }
  return null;
}

/** `users` column names from `PRAGMA table_info(users)`. */
function userColumns(): Set<string> {
  const rows = runSqlite("PRAGMA table_info(users);");
  return new Set(rows.map((row) => String(row.name)));
}

/** Number of `users` rows for `email`. */
function userCount(email: string): number {
  const rows = runSqlite(
    `SELECT count(*) AS n FROM users WHERE email = ${sqlLit(email)};`,
  );
  const value = rows[0]?.n;
  return Number(value ?? 0);
}

/** The stored terms columns for `email`, or null when no row exists. */
function storedRow(email: string): Record<string, unknown> | null {
  const rows = runSqlite(
    `SELECT terms_version, terms_accepted_at FROM users WHERE email = ${sqlLit(email)};`,
  );
  return rows[0] ?? null;
}

/** Deletes the probe's credits row before its `users` row. */
function cleanup(email: string): void {
  const literal = sqlLit(email);
  runSqlite(
    `PRAGMA defer_foreign_keys = TRUE; ` +
      `DELETE FROM credits WHERE user_id IN (SELECT id FROM users WHERE email = ${literal}); ` +
      `DELETE FROM users WHERE email = ${literal};`,
  );
}

async function main(): Promise<void> {
  const probe = createProbe("EBATT-871 signup terms acceptance");

  const columns = userColumns();
  const missing = ["terms_version", "terms_accepted_at"].filter(
    (column) => !columns.has(column),
  );
  if (missing.length > 0) {
    probe.fail(
      "871-preflight",
      `migration 0115 not applied to local D1: users lacks ${missing.join(", ")}`,
    );
    probe.finish();
    return;
  }

  try {
    for (const email of Object.values(EMAILS)) {
      cleanup(email);
    }
  } catch (err) {
    probe.fail("871-preclean", err instanceof Error ? err.message : String(err));
    probe.finish();
    return;
  }

  let cleanupError: string | null = null;
  try {
    await probe.leg("871a", async () => {
      const reply = await postSignup(signupBody(EMAILS.a), 71);
      const verdict = validationVerdict(reply, "terms_accepted");
      if (verdict !== null) return verdict;
      const count = userCount(EMAILS.a);
      return count === 0 ? null : `${count} users row(s) written for ${EMAILS.a}`;
    });

    await probe.leg("871b", async () => {
      const reply = await postSignup(
        { ...signupBody(EMAILS.b), terms_accepted: true, terms_version: "terms@0" },
        72,
      );
      const verdict = validationVerdict(reply, "terms_version");
      if (verdict !== null) return verdict;
      const count = userCount(EMAILS.b);
      return count === 0 ? null : `${count} users row(s) written for ${EMAILS.b}`;
    });

    await probe.leg("871c", async () => {
      const reply = await postSignup(
        { ...signupBody(EMAILS.c), terms_accepted: true, terms_version: TERMS_VERSION },
        73,
      );
      if (reply.status !== HTTP_OK) {
        return `expected ${HTTP_OK}, got ${reply.status}: ${reply.text.slice(0, 200)}`;
      }
      const env = envelopeOf(reply);
      if (typeof env === "string") return env;
      if (env.success !== true) return `success is ${JSON.stringify(env.success)}`;
      if (env.requires_verification !== true) {
        return `requires_verification is ${JSON.stringify(env.requires_verification)}`;
      }
      const row = storedRow(EMAILS.c);
      if (row === null) return `no users row stored for ${EMAILS.c}`;
      if (row.terms_version !== TERMS_VERSION) {
        return `stored terms_version is ${JSON.stringify(row.terms_version)}`;
      }
      if (typeof row.terms_accepted_at !== "string" || !ISO_8601.test(row.terms_accepted_at)) {
        return `terms_accepted_at is ${JSON.stringify(row.terms_accepted_at)}`;
      }
      return null;
    });
  } finally {
    try {
      for (const email of Object.values(EMAILS)) {
        cleanup(email);
      }
    } catch (err) {
      cleanupError = err instanceof Error ? err.message : String(err);
    }
  }

  if (cleanupError !== null) probe.fail("871-cleanup", cleanupError);

  probe.finish();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
