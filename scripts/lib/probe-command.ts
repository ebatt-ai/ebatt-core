/**
 * Runs one external command for a §8.A probe and, on failure, throws an error that carries the
 * command's own output (ebatt#3379).
 *
 * scripts/verify-ad-preview-files.ts, scripts/verify-ebatt-513-doc-write-ownership-runtime.ts and
 * scripts/verify-ebatt-525-namespace-divergence-runtime.ts called `execFileSync` directly. The
 * first attached wrangler's stderr to an error nothing printed — leg RA-908b failed in CI on
 * 2026-12-12 with no cause and passed unchanged on a re-run. The other two let wrangler's
 * `--json` error on stdout die with the process. A swallowed error also never matches the
 * SQLITE_BUSY text scripts/ra-run-legs.sh retries on (:241), so that retry could not fire.
 *
 * This is NOT a retry mechanism: the command runs once under the caller's timeout. A successful
 * run returns stdout byte-for-byte. On failure, caller-supplied strings (an R2 object key, a
 * bucket/key target, SQL text) become `<redacted>` in the message AND in the `stdout`/`stderr`
 * fields, because the probe log is public and `probe.leg` prints a thrown error's message on its
 * FAIL line (scripts/lib/probe-kit.ts:88-96).
 */
import { execFileSync } from "node:child_process";

/** What every caller-supplied secret becomes in a failure. */
export const REDACTED = "<redacted>";
/** Characters kept from the end of each captured stream. */
export const OUTPUT_TAIL_CHARS = 600;
/**
 * CSI escape sequences. wrangler colours its `[ERROR]` label even with `NO_COLOR=1` (measured
 * 2026-12-12), and a colour code inside a key would split it so `redact` could not remove it;
 * stripping runs first, before redaction (amendment A1). Same escape class as
 * scripts/verify-ebatt-874-letter-release.ts:804, widened from SGR (`m`) to every CSI final byte.
 */
const ANSI_ESCAPE = /\u001b\[[0-9;]*[A-Za-z]/g;

export interface ProbeCommandSpec {
  /** Names the command in the thrown message, e.g. "wrangler r2 object get". */
  label: string;
  /** Executable, e.g. "npx". */
  file: string;
  args: readonly string[];
  /** Ceiling in ms. A kill by this ceiling is reported as a timeout, not as its signal. */
  timeoutMs?: number;
  /** Strings to hide from every failure: object key, bucket/key target, SQL text. */
  redact?: readonly string[];
}

interface ProbeCommandParts {
  label: string;
  status: number | null;
  signal: string | null;
  timedOut: boolean;
  timeoutMs: number | null;
  code: string | null;
  stdout: string;
  stderr: string;
  redact: readonly string[];
}

/** One failed run: the command's own words, and the status that produced them. */
export class ProbeCommandError extends Error {
  readonly label: string;
  readonly status: number | null;
  readonly signal: string | null;
  readonly timedOut: boolean;
  /** Redacted tail of stdout, at most OUTPUT_TAIL_CHARS characters. */
  readonly stdout: string;
  /** Redacted tail of stderr, at most OUTPUT_TAIL_CHARS characters. */
  readonly stderr: string;

  constructor(parts: ProbeCommandParts) {
    const state = parts.timedOut
      ? `timed out after ${String(parts.timeoutMs)} ms`
      : parts.status !== null
        ? `exit ${String(parts.status)}`
        : parts.signal !== null
          ? `killed by ${parts.signal}`
          : parts.code !== null
            ? `could not start (${parts.code})`
            : "unknown status";
    const stderr = tail(redactText(stripAnsi(parts.stderr), parts.redact));
    const stdout = tail(redactText(stripAnsi(parts.stdout), parts.redact));
    super(
      `${parts.label} failed (${state}); stderr: ${stderr || "(empty)"}; stdout: ${stdout || "(empty)"}`,
    );
    this.name = "ProbeCommandError";
    this.label = parts.label;
    this.status = parts.status;
    this.signal = parts.signal;
    this.timedOut = parts.timedOut;
    this.stdout = stdout;
    this.stderr = stderr;
  }
}

/** Removes ANSI colour/control sequences before redaction and truncation. */
function stripAnsi(text: string): string {
  return text.replace(ANSI_ESCAPE, "");
}

/** The last whole lines of `text`, at most OUTPUT_TAIL_CHARS characters. */
function tail(text: string): string {
  const trimmed = text.trim();
  if (trimmed.length <= OUTPUT_TAIL_CHARS) return trimmed;
  const slice = trimmed.slice(-OUTPUT_TAIL_CHARS);
  const newline = slice.indexOf("\n");
  return newline === -1 ? slice : slice.slice(newline + 1);
}

/** Every occurrence of every secret replaced; longest first, so a target hides its own key. */
function redactText(text: string, secrets: readonly string[]): string {
  const ordered = [...secrets].sort((a, b) => b.length - a.length);
  let out = text;
  for (const secret of ordered) {
    if (secret === "") continue;
    out = out.split(secret).join(REDACTED);
  }
  return out;
}

/** `value` as UTF-8 text; a captured stream is a Buffer when `encoding` is unset. */
function textOf(value: unknown): string {
  if (Buffer.isBuffer(value)) return value.toString("utf8");
  return typeof value === "string" ? value : "";
}

/**
 * Runs `spec` once. Returns stdout as a Buffer (bytes unchanged) on exit 0; throws a
 * ProbeCommandError whose message names the command, its status and its last output otherwise.
 */
export function runProbeCommand(spec: ProbeCommandSpec): Buffer {
  try {
    return execFileSync(spec.file, spec.args, {
      stdio: ["ignore", "pipe", "pipe"],
      timeout: spec.timeoutMs,
      // A1: wrangler 4.173.1 prints a ten-line `cf` banner before its error; with the banner the
      // useful line falls outside the 300-char FAIL detail (measurement in SPEC §Operator
      // amendments A1). Nothing else in the environment changes.
      env: { ...process.env, WRANGLER_HIDE_BANNER: "true" },
    });
  } catch (error) {
    const failure = (error ?? {}) as {
      status?: number | null;
      signal?: string | null;
      code?: string;
      stdout?: Buffer | string;
      stderr?: Buffer | string;
    };
    throw new ProbeCommandError({
      label: spec.label,
      status: typeof failure.status === "number" ? failure.status : null,
      signal: typeof failure.signal === "string" ? failure.signal : null,
      timedOut: failure.code === "ETIMEDOUT",
      timeoutMs: spec.timeoutMs ?? null,
      code: typeof failure.code === "string" ? failure.code : null,
      stdout: textOf(failure.stdout),
      stderr: textOf(failure.stderr),
      redact: spec.redact ?? [],
    });
  }
}
