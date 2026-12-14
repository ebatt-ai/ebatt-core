/**
 * EBATT-982 §8.A Runtime Acceptance — a failed probe command carries its own cause (#3379).
 *
 * RA-5600: a real missing-object `wrangler r2 object get --local` must put wrangler's own
 * missing-object text, exit status and no object key into the thrown message, inside the
 * 300-character detail probe-kit keeps (amendment A2).
 * RA-5601: a real `wrangler d1 execute --json` failure must put SQLite's own text (whichever
 * stream carries it) and the exit status into the thrown message.
 * Local state only; seeds nothing; creates only a temp directory, removed in `finally`.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { DETAIL_MAX_CHARS, createProbe, errorText } from "./lib/probe-kit";
import { runProbeCommand } from "./lib/probe-command";

const probe = createProbe("EBATT-982 probe-command-errors");
const BUCKET = "ebatt-project-docs";
const KEY = "probe-command-errors/ra5600-missing-object";
const TARGET = `${BUCKET}/${KEY}`;

/** The thrown message, or the reason the command did not fail. */
function failureMessage(run: () => unknown): string {
  try {
    run();
    return "the command exited 0";
  } catch (error) {
    return errorText(error);
  }
}

/** The first DETAIL_MAX_CHARS of `text` after whitespace is collapsed, as probe-kit's cleanDetail does. */
function flattenedHead(text: string): string {
  return text.replace(/\s+/g, " ").trim().slice(0, DETAIL_MAX_CHARS);
}

function main(): void {
  const dir = mkdtempSync(join(tmpdir(), "ebatt-982-"));
  try {
    const r2 = failureMessage(() =>
      runProbeCommand({
        label: "wrangler r2 object get",
        file: "npx",
        args: ["wrangler", "r2", "object", "get", TARGET, "--file", join(dir, "object.bin"), "--local", "--config", "wrangler.jsonc"],
        timeoutMs: 120_000,
        redact: [TARGET, KEY],
      }),
    );
    const r2Head = flattenedHead(`threw: ${r2}`);
    probe.check(
      "5600",
      /not found|no such key|nosuchkey|404|does not exist/i.test(r2Head) &&
        /(exit [0-9]+|timed out)/.test(r2) &&
        !r2.includes(KEY),
      r2,
    );

    const d1 = failureMessage(() =>
      runProbeCommand({
        label: "wrangler d1 execute DB",
        file: "npx",
        args: ["wrangler", "d1", "execute", "DB", "--local", "--config", "wrangler.jsonc", "--json", "--command", "SELECT * FROM __probe_command_errors_missing_table__"],
        timeoutMs: 120_000,
        redact: ["SELECT * FROM __probe_command_errors_missing_table__"],
      }),
    );
    probe.check("5601", /no such table/i.test(d1) && /exit [0-9]+/.test(d1), d1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  probe.finish();
}

main();
