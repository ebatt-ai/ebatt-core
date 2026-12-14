/**
 * EBATT-495 guard (#962): no `SELECT` in `src/` may project a `users` column
 * that `migrations/` does not define.
 *
 * The defect this exists to prevent: two routes selected `users.name`, a column
 * no migration has ever created. Both passed every vitest mock — the suite mocks
 * D1, so a `SELECT` naming a nonexistent column is just a string — and then
 * returned HTTP 500 on the live Worker for every real request. The CI preview
 * hid it further by carrying a compensating `ALTER TABLE users ADD COLUMN name`
 * in the seed script, so CI's `users` had a shape production's never did.
 *
 * This guard derives the column set from `migrations/` and censuses the
 * projections in `src/`, so the mismatch is a red unit test instead of a
 * production 500.
 *
 * WHAT GREEN HERE PROVES: every `SELECT … FROM users` whose projection is a
 * comma-separated list of bare identifiers names only columns that
 * `migrations/` defines.
 *
 * WHAT IT DOES NOT PROVE: that the queries are correct, that D1 accepts them, or
 * that every `users` read is covered. The census deliberately SKIPS projections
 * it cannot parse without a real SQL parser (`JOIN`s, qualified aliases like
 * `u.email`, `COUNT(*)`) — a wrong parse is worse than no parse (spec §4.4).
 * Skipped sites are asserted against an explicit set below, so a newly
 * unparseable site fails loudly instead of silently dropping out of coverage.
 * This catches the `users.name` class, not all schema drift.
 *
 * Static-source only: `readFileSync` + regex, no compiler API — the same
 * convention as `src/__tests__/ai/model-literal-guard.test.ts`.
 */
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = process.cwd();
const MIGRATIONS_DIR = join(ROOT, "migrations");
const SRC_DIR = join(ROOT, "src");

/**
 * Split a `CREATE TABLE` body into column definitions and keep each one's name.
 *
 * STRUCTURAL RULE — do not replace this with `body.split(",")`. Two columns in
 * the winning rebuild carry `CHECK` constraints whose value lists contain
 * commas:
 *
 *   domain_type TEXT NOT NULL CHECK (domain_type IN ('business', 'personal', …)),
 *   role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin', …))
 *
 * A naive split yields junk members (`'personal'`, `'disposable'))`, …), the
 * count assertion below stops equalling 21, and the tempting "fix" is to loosen
 * that assertion — which silently guts the whole guard. Splitting at paren
 * depth 0 with quote tracking is what makes the count meaningful.
 */
function parseColumnList(body: string): Set<string> {
  const parts: string[] = [];
  let current = "";
  let depth = 0;
  let inQuote = false;

  for (const ch of body) {
    if (inQuote) {
      current += ch;
      if (ch === "'") inQuote = false;
      continue;
    }
    if (ch === "'") {
      inQuote = true;
      current += ch;
      continue;
    }
    if (ch === "(") depth++;
    else if (ch === ")") depth--;
    else if (ch === "," && depth === 0) {
      parts.push(current);
      current = "";
      continue;
    }
    current += ch;
  }
  parts.push(current);

  /** Table-level clauses are not columns: `PRIMARY KEY (a, b)`, `UNIQUE (…)`. */
  const TABLE_LEVEL = /^(PRIMARY|FOREIGN|UNIQUE|CHECK|CONSTRAINT)\b/i;
  const columns = new Set<string>();
  for (const part of parts) {
    const trimmed = part.replace(/--[^\n]*/g, "").trim();
    if (trimmed === "" || TABLE_LEVEL.test(trimmed)) continue;
    const name = /^["`[]?(\w+)/.exec(trimmed);
    if (name) columns.add(name[1]);
  }
  return columns;
}

/**
 * Effective `users` columns. Rule: the LAST `CREATE TABLE users(_new)?` in
 * migration-filename order, plus any `ALTER TABLE users ADD COLUMN` in a LATER
 * file. `users` has been table-rebuilt three times (0033, 0033a, 0038a) and the
 * last rebuild supersedes every earlier `ADD COLUMN` — both existing ALTERs
 * (0004 `tenant_id`, 0007 `role`) predate it and are correctly re-declared by
 * the rebuild rather than re-added here.
 */
function effectiveUsersColumns(): Set<string> {
  const files = readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  let columns: Set<string> | null = null;
  let sawRebuildAt = -1;

  files.forEach((file, i) => {
    const sql = readFileSync(join(MIGRATIONS_DIR, file), "utf-8");
    // Last match in the file, not the first: a future migration that creates
    // two tables must not have its `users` rebuild masked by an earlier one.
    const creates = [
      ...sql.matchAll(
        /CREATE TABLE (?:IF NOT EXISTS )?users(?:_new)?\s*\(([\s\S]*?)\n\)/gi,
      ),
    ];
    if (creates.length > 0) {
      columns = parseColumnList(creates[creates.length - 1][1]);
      sawRebuildAt = i;
    }
    if (i > sawRebuildAt && columns !== null) {
      for (const m of sql.matchAll(/ALTER TABLE users ADD COLUMN\s+(\w+)/gi)) {
        columns.add(m[1]);
      }
    }
  });

  if (columns === null) {
    throw new Error("no CREATE TABLE users found in migrations/");
  }
  return columns;
}

interface UsersSelectSite {
  /** Repo-relative, POSIX separators. */
  file: string;
  /** 1-based line of the `FROM`. */
  line: number;
  /** Bare identifiers only. */
  columns: string[];
}

type SkipReason =
  | "comment"
  | "join-or-alias"
  | "non-identifier-projection"
  | "no-select";

interface SkippedSite {
  file: string;
  line: number;
  reason: SkipReason;
}

interface Census {
  parsed: UsersSelectSite[];
  skipped: SkippedSite[];
}

/** Any reference to the table — `JOIN` included, so joins are reported, not missed. */
const USERS_REF = /\b(FROM|JOIN)\s+users\b/gi;

/**
 * A projection this guard is willing to trust: `a`, or `a, b, c`. The first
 * character must be a letter or underscore — a bare numeric literal
 * (`SELECT 1 FROM users …`, the operator-guard EXISTS form) is NOT an
 * identifier and projects no column, so it must fail here and be skipped as
 * `non-identifier-projection` rather than censused as `users.1`.
 */
const BARE_IDENTIFIER_LIST = /^[A-Za-z_]\w*(?:\s*,\s*[A-Za-z_]\w*)*$/;

/**
 * Census one source string. Exercised directly by the parser unit cases below,
 * so those test the same code path the repo-wide census uses rather than a
 * parallel reimplementation of it.
 */
function censusSource(file: string, src: string): Census {
  const parsed: UsersSelectSite[] = [];
  const skipped: SkippedSite[] = [];

  for (const match of src.matchAll(USERS_REF)) {
    const idx = match.index;
    const line = src.slice(0, idx).split("\n").length;
    const lineStart = src.lastIndexOf("\n", idx - 1) + 1;
    const newlineAfter = src.indexOf("\n", idx);
    const fullLine = src.slice(
      lineStart,
      newlineAfter === -1 ? undefined : newlineAfter,
    );

    // A match inside a comment is prose, not SQL. Reported with its own reason
    // on purpose: calling a doc comment a "join site" would assert something
    // untrue about the codebase (quality-gates.md Claim ↔ Effect Parity).
    if (
      src.slice(lineStart, idx).includes("//") ||
      fullLine.trimStart().startsWith("*")
    ) {
      skipped.push({ file, line, reason: "comment" });
      continue;
    }

    if (match[1].toUpperCase() === "JOIN") {
      skipped.push({ file, line, reason: "join-or-alias" });
      continue;
    }

    // Scan backwards for the SELECT — across newlines, NOT just this line. Five
    // of the parseable sites put `FROM users` on its own line with the
    // projection above it; a single-line-only scan finds 7 sites instead of 12
    // and makes the floor below fail outright.
    const selects = [...src.slice(0, idx).matchAll(/\bSELECT\b/gi)];
    if (selects.length === 0) {
      skipped.push({ file, line, reason: "no-select" });
      continue;
    }
    const lastSelect = selects[selects.length - 1];
    const projection = src
      .slice(lastSelect.index + lastSelect[0].length, idx)
      .replace(/\s+/g, " ")
      .trim();

    // Safety net: a backwards scan that overshoots a statement boundary
    // produces junk, which fails here and is skipped rather than mis-parsed.
    if (!BARE_IDENTIFIER_LIST.test(projection)) {
      skipped.push({ file, line, reason: "non-identifier-projection" });
      continue;
    }
    parsed.push({
      file,
      line,
      columns: projection.split(",").map((c) => c.trim()),
    });
  }

  return { parsed, skipped };
}

/**
 * STRUCTURAL RULE — the `__tests__` / `*.test.*` exclusion is what stops this
 * file censusing its OWN synthetic fixtures (the parser cases below contain a
 * literal `SELECT a, b FROM users`). Do not "simplify" it away.
 */
function collectSourceFiles(dir: string, acc: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (entry.name === "__tests__") continue;
      collectSourceFiles(join(dir, entry.name), acc);
    } else if (/\.tsx?$/.test(entry.name) && !/\.test\./.test(entry.name)) {
      acc.push(join(dir, entry.name));
    }
  }
  return acc;
}

function censusUsersSelects(): Census {
  const parsed: UsersSelectSite[] = [];
  const skipped: SkippedSite[] = [];
  for (const abs of collectSourceFiles(SRC_DIR)) {
    // POSIX separators so the expected skip set is platform-stable.
    const rel = relative(ROOT, abs).split("\\").join("/");
    const one = censusSource(rel, readFileSync(abs, "utf-8"));
    parsed.push(...one.parsed);
    skipped.push(...one.skipped);
  }
  return { parsed, skipped };
}

/**
 * The sites the census cannot parse, pinned exactly. This is the BRITTLEST
 * assertion in the file, deliberately: a legitimate new `JOIN users` turns it
 * red, and the correct response is to ADD the entry here — not to loosen or
 * delete the case, which would let sites leave coverage unnoticed.
 */
const EXPECTED_SKIPPED = [
  "src/lib/account-deletion/counts-scrub.ts:49:non-identifier-projection",
  "src/lib/admin/manufacturer-queries.ts:306:join-or-alias",
  "src/lib/admin/queries.ts:141:non-identifier-projection",
  "src/lib/admin/queries.ts:46:non-identifier-projection",
  "src/lib/api-keys/queries.ts:82:join-or-alias",
  "src/lib/comms/transmittal-queries.ts:351:join-or-alias",
  "src/lib/auth/session.ts:130:join-or-alias",
  "src/lib/auth/session.ts:101:join-or-alias",
  "src/lib/dc-systems/review-queue.ts:44:non-identifier-projection",
  "src/lib/design-package/package-queries.ts:418:join-or-alias",
  "src/lib/design-review/admin-queries.ts:30:join-or-alias",
  "src/lib/doc-register/event-ledger.ts:116:join-or-alias",
  "src/lib/doc-register/ownership.ts:92:join-or-alias",
  "src/lib/doc-register/queries.ts:393:join-or-alias",
  "src/lib/engineering-charge/notify.ts:35:join-or-alias",
  "src/lib/engineering-charge/notify.ts:36:non-identifier-projection",
  "src/lib/expert/queries.ts:450:comment",
  "src/lib/expert/queries.ts:451:comment",
  "src/lib/expert/queries.ts:503:join-or-alias",
  "src/lib/expert/queries.ts:504:join-or-alias",
  "src/lib/orgs/invitations.ts:183:join-or-alias",
  "src/lib/orgs/invitations.ts:98:join-or-alias",
  "src/lib/orgs/members.ts:158:non-identifier-projection",
  "src/lib/orgs/members.ts:29:join-or-alias",
  "src/lib/quotes/letter-release.ts:146:join-or-alias",
  "src/lib/quotes/queries.ts:699:non-identifier-projection",
  "src/lib/quotes/queries.ts:706:non-identifier-projection",
  "src/lib/quotes/response-queries.ts:285:join-or-alias",
  "src/lib/quotes/rfq-recipients.ts:65:join-or-alias",
  // EBATT-967 Sprint 1 — the operator list LEFT JOINs users for the author email (u.email alias).
  "src/lib/testimonials/operator.ts:112:join-or-alias",
];

describe("EBATT-495 — every projected users column exists in migrations/", () => {
  const columns = effectiveUsersColumns();
  const census = censusUsersSelects();

  it("derives the users column set from the last table rebuild", () => {
    // Pins the shape so a future rebuild that changes the count is a deliberate
    // edit. If this is red, reconcile it with migrations/ — do NOT just bump 21.
    expect([...columns].sort()).toEqual(
      [
        "account_status",
        "company_name",
        "created_at",
        "domain_type",
        "email",
        "email_domain",
        "email_verified",
        "first_name",
        "id",
        "last_login",
        "last_login_ip",
        "last_name",
        "role",
        "signup_date",
        "signup_ip",
        "tenant_id",
        "terms_accepted_at",
        "terms_version",
        "updated_at",
        "verification_expires",
        "verification_token",
      ].sort(),
    );
    expect(columns.size).toBe(21);
  });

  it("does not contain `name` — the column #962 selected but no migration creates", () => {
    expect(columns.has("name")).toBe(false);
  });

  it("censuses a non-trivial number of parseable sites", () => {
    // A floor, so a regex that quietly stopped matching fails instead of
    // passing vacuously. Measured today: 12. If this is red, the parser
    // regressed — do not lower the floor to fit it (spec §4.4).
    expect(census.parsed.length).toBeGreaterThanOrEqual(10);
  });

  it("projects no users column that migrations/ does not define", () => {
    // THE GUARD. Red on 0852f9fd (two routes projected `name`), green since.
    const violations = census.parsed.flatMap((site) =>
      site.columns
        .filter((c) => !columns.has(c))
        .map((c) => `${site.file}:${site.line}: users.${c}`),
    );
    expect(
      violations,
      "these SELECTs project a `users` column that no migration defines, " +
        "which is a 500 on the live Worker even though D1 is mocked here:\n" +
        violations.join("\n") +
        "\nAdd the column in a migration, or stop selecting it.",
    ).toEqual([]);
  });

  it("skips exactly the sites it cannot parse, and reports why", () => {
    const actual = census.skipped
      .map((s) => `${s.file}:${s.line}:${s.reason}`)
      .sort();
    expect(actual).toEqual([...EXPECTED_SKIPPED].sort());
  });

  it("parses a bare-identifier projection and skips one it cannot trust", () => {
    // Falsifiability: a census that cannot classify these proves nothing about
    // the repo-wide run above, which uses this exact function.
    const ok = censusSource(
      "synthetic.ts",
      "SELECT a, b FROM users WHERE id = ?",
    );
    expect(ok.parsed).toEqual([
      { file: "synthetic.ts", line: 1, columns: ["a", "b"] },
    ]);
    expect(ok.skipped).toEqual([]);

    const counted = censusSource(
      "synthetic.ts",
      "SELECT COUNT(*) as n FROM users",
    );
    expect(counted.parsed).toEqual([]);
    expect(counted.skipped).toEqual([
      { file: "synthetic.ts", line: 1, reason: "non-identifier-projection" },
    ]);

    // A numeric literal is not a column: the operator guard's EXISTS form must
    // skip, not census `users.1` (EBATT-671).
    const literal = censusSource(
      "synthetic.ts",
      "EXISTS (SELECT 1 FROM users u WHERE u.id = ?1)",
    );
    expect(literal.parsed).toEqual([]);
    expect(literal.skipped).toEqual([
      { file: "synthetic.ts", line: 1, reason: "non-identifier-projection" },
    ]);

    // A multi-line projection must still parse — this is the shape that a
    // single-line-only scan silently drops.
    const multiline = censusSource(
      "synthetic.ts",
      "SELECT id,\n  email\n  FROM users\n  WHERE id = ?",
    );
    expect(multiline.parsed).toEqual([
      { file: "synthetic.ts", line: 3, columns: ["id", "email"] },
    ]);
  });
});
