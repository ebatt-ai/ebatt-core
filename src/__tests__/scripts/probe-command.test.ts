/**
 * EBATT-982: `scripts/lib/probe-command.ts` runs one command and, on failure, throws an error
 * that carries the command's own words (ebatt#3379).
 *
 * Each stub is `process.execPath -e <script>`, so no wrangler, network or fixture is involved.
 * The module under test is not mocked.
 */
import { describe, expect, it } from "vitest";

import {
  OUTPUT_TAIL_CHARS,
  ProbeCommandError,
  runProbeCommand,
  type ProbeCommandSpec,
} from "../../../scripts/lib/probe-command";

/** Runs `spec`, requires a failure, and returns the thrown ProbeCommandError. */
function runExpectingFailure(spec: ProbeCommandSpec): ProbeCommandError {
  try {
    runProbeCommand(spec);
  } catch (error) {
    if (error instanceof ProbeCommandError) return error;
    throw error;
  }
  throw new Error("expected runProbeCommand to throw, but it returned");
}

/** A spec that runs `script` with Node. */
function stub(script: string, extra: Partial<ProbeCommandSpec> = {}): ProbeCommandSpec {
  return { label: "stub", file: process.execPath, args: ["-e", script], ...extra };
}

describe("runProbeCommand", () => {
  it("carries the exit status and both streams in the message (case 1)", () => {
    const err = runExpectingFailure(
      stub("process.stdout.write('stub-stdout'); process.stderr.write('stub-stderr'); process.exit(3);"),
    );
    expect(err.message).toContain("stub failed (exit 3)");
    expect(err.message).toContain("stub-stdout");
    expect(err.message).toContain("stub-stderr");
    expect(err.status).toBe(3);
    expect(err.timedOut).toBe(false);
  });

  it("redacts every caller-supplied string from the message and both fields (case 2)", () => {
    const target = "probe-bucket/probe-key";
    const key = "probe-key";
    const err = runExpectingFailure(
      stub(`process.stdout.write(${JSON.stringify(`${target} ${key}`)}); process.stderr.write(${JSON.stringify(key)}); process.exit(1);`, {
        redact: [target, key],
      }),
    );
    for (const text of [err.message, err.stdout, err.stderr]) {
      expect(text).not.toContain(target);
      expect(text).not.toContain(key);
      expect(text).toContain("<redacted>");
    }
  });

  it("reports a timeout as a timeout, not as its signal (case 3)", () => {
    const err = runExpectingFailure(
      stub("setTimeout(() => {}, 60000);", { timeoutMs: 400 }),
    );
    expect(err.message).toContain("timed out after 400 ms");
    expect(err.timedOut).toBe(true);
    expect(err.status).toBeNull();
    expect(err.message).not.toContain("killed by");
  });

  it("returns stdout bytes unchanged on success (case 4)", () => {
    const out = runProbeCommand(
      stub("process.stdout.write(Buffer.from([0, 1, 127, 128, 255]));"),
    );
    expect(Buffer.isBuffer(out)).toBe(true);
    expect(out.equals(Buffer.from([0x00, 0x01, 0x7f, 0x80, 0xff]))).toBe(true);
  });

  it("does not treat stderr on a successful command as a failure (case 5)", () => {
    const out = runProbeCommand(
      stub("process.stdout.write('payload'); process.stderr.write('warning');"),
    );
    expect(out.toString("utf8")).toBe("payload");
  });

  it("caps each captured stream at OUTPUT_TAIL_CHARS (case 6)", () => {
    const err = runExpectingFailure(
      stub(`process.stdout.write("x".repeat(${String(OUTPUT_TAIL_CHARS * 2)})); process.exit(2);`),
    );
    expect(err.stdout.length).toBe(OUTPUT_TAIL_CHARS);
    expect(err.message.length).toBeLessThan(OUTPUT_TAIL_CHARS * 3);
  });

  it("names a spawn failure as one (case 7)", () => {
    const err = runExpectingFailure({
      label: "missing",
      file: "/nonexistent/ebatt-982-no-such-binary",
      args: [],
    });
    expect(err.message).toMatch(/could not start \(ENOENT\)/);
  });

  it("hides wrangler's banner via WRANGLER_HIDE_BANNER (case 8)", () => {
    const err = runExpectingFailure(
      stub("process.stderr.write(String(process.env.WRANGLER_HIDE_BANNER)); process.exit(1);"),
    );
    expect(err.message).toContain("true");
  });

  it("strips ANSI before redacting, so a coloured key cannot escape (case 9)", () => {
    const key = "coloured-probe-key";
    const err = runExpectingFailure(
      stub(`process.stderr.write("\\u001b[31m" + ${JSON.stringify(key)} + "\\u001b[0m"); process.exit(1);`, {
        redact: [key],
      }),
    );
    for (const text of [err.message, err.stderr]) {
      expect(text).not.toContain("\u001b");
      expect(text).not.toContain(key);
      expect(text).toContain("<redacted>");
    }
  });
});
