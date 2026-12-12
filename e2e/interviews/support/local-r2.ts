/**
 * EBATT-737 (programme ic-e2e, P04): read and delete objects in the LOCAL R2 store the localhost
 * preview writes, through `wrangler r2 object … --local` — the RA-727h technique
 * (scripts/verify-interview-artefacts.ts:286-326). The preview and this helper share the repo-root
 * `.wrangler/state`, as runSqlite does for D1. P08 (J8) reuses it.
 *
 * Privacy (EBATT-727 A8): an error names the subcommand and exit status only, never the key.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** `PROJECT_DOCS` in wrangler.jsonc:85-86; interview artefacts live under `interview-artefacts/`. */
export const LOCAL_R2_BUCKET = "ebatt-project-docs";
const R2_CONFIG = "wrangler.jsonc";
/** Each `npx wrangler` start costs seconds; 120 s matches the RA-727 probe's R2_TIMEOUT_MS. */
const R2_TIMEOUT_MS = 120_000;
/** The stderr wording wrangler uses for an absent object (scripts/verify-interview-artefacts.ts:322). */
const MISSING_PATTERN = /not found|no such key|nosuchkey|404|does not exist/i;

class R2CommandError extends Error {
  constructor(subcommand: string, status: unknown, readonly stderr: string) {
    super(`wrangler r2 object ${subcommand} failed (exit ${String(status ?? "unknown")})`);
  }
}

function r2Command(args: readonly string[]): void {
  try {
    execFileSync("npx", ["wrangler", "r2", "object", ...args, "--local", "--config", R2_CONFIG], {
      stdio: ["ignore", "ignore", "pipe"], timeout: R2_TIMEOUT_MS,
    });
  } catch (error) {
    const failure = (error ?? {}) as { status?: unknown; stderr?: unknown };
    throw new R2CommandError(args[0], failure.status, String(failure.stderr ?? ""));
  }
}

/** The object's bytes, or null when wrangler reports it missing; any other failure throws. */
export function readLocalR2(key: string): Buffer | null {
  const dir = mkdtempSync(join(tmpdir(), "ebatt-737-r2-"));
  const file = join(dir, "object.bin");
  try {
    r2Command(["get", `${LOCAL_R2_BUCKET}/${key}`, "--file", file]);
    return readFileSync(file);
  } catch (error) {
    if (error instanceof R2CommandError && MISSING_PATTERN.test(error.stderr)) return null;
    throw error;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Deletes one object; R2 treats an absent key as deleted, so a repeat is harmless. */
export function deleteLocalR2(key: string): void {
  r2Command(["delete", `${LOCAL_R2_BUCKET}/${key}`]);
}
