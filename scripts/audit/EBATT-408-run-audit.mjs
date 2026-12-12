// EBATT-408 Sprint 1 capture runner (read-only).
// `wrangler d1 execute --file` uploads multi-statement files and returns only a
// summary row, never the result sets — so this splits the audit file and runs
// each labelled statement with --command --json, assembling one artifact.
// Usage: node scripts/audit/EBATT-408-run-audit.mjs [sql-path] > <output.json>
//   sql-path defaults to EBATT-408's file, so every existing invocation is unchanged.
//   EBATT-527 passes scripts/audit/EBATT-527-catalogue-capture.sql.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const SQL_PATH = process.argv[2] ?? "scripts/audit/EBATT-408-discharge-integrity.sql";
const DB = "ebatt-users-v6";
const WRITE_TOKENS =
  /\b(insert|update|delete|drop|alter|create|replace|attach|detach|pragma|vacuum|begin|commit)\b/i;

const statements = [];
let buffer = [];
let label = "";
for (const line of readFileSync(SQL_PATH, "utf8").split("\n")) {
  const labelled = line.match(/^--\s*(Q[0-9a-z]+)\b(.*)$/);
  if (labelled && buffer.length === 0) label = `${labelled[1]}${labelled[2]}`.trim();
  if (line.trim().startsWith("--") || line.trim() === "") continue;
  buffer.push(line);
  if (line.trimEnd().endsWith(";")) {
    statements.push({ label, sql: buffer.join("\n") });
    buffer = [];
    label = "";
  }
}

const out = [];
for (const [index, stmt] of statements.entries()) {
  if (WRITE_TOKENS.test(stmt.sql)) throw new Error(`non-SELECT statement at ${index}`);
  const raw = execFileSync(
    "npx",
    ["wrangler", "d1", "execute", DB, "--remote", "--json", "--command", stmt.sql],
    { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 },
  );
  const parsed = JSON.parse(raw.slice(raw.indexOf("[")));
  const results = parsed[0]?.results ?? [];
  out.push({ index, label: stmt.label, sql: stmt.sql, rowCount: results.length, results });
  process.stderr.write(`${index} ${stmt.label} -> ${results.length} rows\n`);
}
process.stdout.write(`${JSON.stringify({ database: DB, statements: out.length, queries: out }, null, 2)}\n`);
