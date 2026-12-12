import { describe, it, expect, afterEach } from "vitest";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

// scripts/ra-run-legs.sh paces legs that declare `# shared-session-writes: N`
// so the shared E2E user never exceeds 28 writes per 62 s against the product's
// 30 writes/min limiter (EBATT-BUGFIX-1264). The clock is deterministic: `date`
// and `sleep` are PATH shims over the integer in $STATE/clock, so no test ever
// sleeps for real and the runner itself has no clock/budget override.

const REPO_ROOT = path.resolve(__dirname, "../../..");
const RUNNER = path.join(REPO_ROOT, "scripts/ra-run-legs.sh");
const REAL_DATE = spawnSync("bash", ["-c", "command -v date"], { encoding: "utf-8" }).stdout.trim();
const START_CLOCK = 1000;
const dirs: string[] = [];

afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

interface Leg {
  writes?: string;
  /** Seconds the leg takes on the shimmed clock. */
  takes?: number;
  body?: string;
}

interface RunResult {
  status: number | null;
  out: string;
  state: string;
  pacing: string[];
  sleeps: string[] | null;
}

function writeShims(binDir: string): void {
  fs.mkdirSync(binDir);
  fs.writeFileSync(
    path.join(binDir, "date"),
    `#!/usr/bin/env bash\nif [ "$1" = "+%s" ]; then cat "$STATE/clock"; else exec ${REAL_DATE} "$@"; fi\n`,
    { mode: 0o755 },
  );
  fs.writeFileSync(
    path.join(binDir, "sleep"),
    `#!/usr/bin/env bash\necho "$1" >> "$STATE/sleeps"\necho $(( $(cat "$STATE/clock") + $1 )) > "$STATE/clock"\n`,
    { mode: 0o755 },
  );
}

function legFile(name: string, leg: Leg): string {
  const header = leg.writes === undefined ? "" : `# shared-session-writes: ${leg.writes}\n`;
  const advance = leg.takes ? `echo $(( $(cat "$STATE/clock") + ${leg.takes} )) > "$STATE/clock"\n` : "";
  return `# ${name}\n# timeout-minutes: 5\n${header}#\n${advance}${leg.body ?? "true"}\n`;
}

/** Writes `legs` into a fresh manifest dir and runs the real runner over them. */
function run(legs: Record<string, Leg>): RunResult {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ra-legs-pace-"));
  dirs.push(root);
  const legsDir = path.join(root, "legs");
  const state = path.join(root, "state");
  const binDir = path.join(root, "bin");
  fs.mkdirSync(legsDir);
  fs.mkdirSync(state);
  writeShims(binDir);
  fs.writeFileSync(path.join(state, "clock"), `${START_CLOCK}\n`);
  for (const [name, leg] of Object.entries(legs)) {
    fs.writeFileSync(path.join(legsDir, name), legFile(name, leg));
  }
  const r = spawnSync("bash", [RUNNER], {
    cwd: REPO_ROOT,
    encoding: "utf-8",
    env: {
      ...process.env,
      PATH: `${binDir}:${process.env.PATH ?? ""}`,
      RA_LEGS_DIR: legsDir,
      STATE: state,
      GITHUB_ENV: "",
    },
  });
  const out = r.stdout + r.stderr;
  const sleepsFile = path.join(state, "sleeps");
  return {
    status: r.status,
    out,
    state,
    pacing: out.split("\n").filter((l) => l.startsWith("[ra-run-legs] pacing:")),
    sleeps: fs.existsSync(sleepsFile) ? fs.readFileSync(sleepsFile, "utf-8").trim().split("\n") : null,
  };
}

describe("ra-run-legs shared-session write pacing", () => {
  it("should make the second of two 20-write legs wait until the first ages out", () => {
    const r = run({
      "0100-a.sh": { writes: "20", takes: 1 },
      "0200-b.sh": { writes: "20" },
    });
    expect(r.status).toBe(0);
    expect(r.pacing).toEqual([
      "[ra-run-legs] pacing: waited 62s before 0200-b.sh (window writes 20 + 20 > 28)",
    ]);
    expect(r.sleeps).toEqual(["62"]);
    expect(r.out).toMatch(/0100-a\.sh\s+PASS/);
    expect(r.out).toMatch(/0200-b\.sh\s+PASS/);
  });

  it("should not wait for legs of 10 + 10 + 8 back to back", () => {
    const r = run({
      "0100-a.sh": { writes: "10" },
      "0200-b.sh": { writes: "10" },
      "0300-c.sh": { writes: "8" },
    });
    expect(r.status).toBe(0);
    expect(r.pacing).toEqual([]);
    expect(r.sleeps).toBeNull();
  });

  it("should fail a leg declaring 29 writes without running it, and keep going", () => {
    const r = run({
      "0100-over.sh": { writes: "29", body: 'touch "$STATE/ran"' },
      "0200-plain.sh": {},
    });
    expect(r.status).toBe(1);
    expect(r.out).toContain("::error::0100-over.sh declares shared-session-writes: 29");
    expect(r.out).toMatch(
      /0100-over\.sh\s+FAIL \(shared-session-writes 29 > budget 28: config error, not run\)/,
    );
    expect(fs.existsSync(path.join(r.state, "ran"))).toBe(false);
    expect(r.out).toMatch(/0200-plain\.sh\s+PASS/);
  });

  it("should not pace an unannotated leg after a full-budget leg", () => {
    const r = run({
      "0100-full.sh": { writes: "28" },
      "0200-plain.sh": {},
    });
    expect(r.status).toBe(0);
    expect(r.pacing).toEqual([]);
    expect(r.sleeps).toBeNull();
  });

  it("should age a ledger entry from the leg's end, not its start", () => {
    const r = run({
      "0100-slow.sh": { writes: "20", takes: 30 },
      "0200-b.sh": { writes: "20" },
    });
    expect(r.status).toBe(0);
    expect(r.pacing).toEqual([
      "[ra-run-legs] pacing: waited 62s before 0200-b.sh (window writes 20 + 20 > 28)",
    ]);
    expect(r.sleeps).toEqual(["62"]);
  });

  it("should pace the existing SQLITE_BUSY retry like a first run", () => {
    const busyOnce = `c=$(cat "$STATE/count" 2>/dev/null || echo 0); echo $((c+1)) > "$STATE/count"
if [ "$c" -lt 1 ]; then echo "database is locked: SQLITE_BUSY"; exit 1; fi`;
    const r = run({ "0100-busy.sh": { writes: "20", body: busyOnce } });
    expect(r.status).toBe(0);
    expect(r.pacing).toEqual([
      "[ra-run-legs] pacing: waited 62s before 0100-busy.sh (window writes 20 + 20 > 28)",
    ]);
    expect(r.out).toMatch(/0100-busy\.sh\s+PASS after SQLITE_BUSY retry/);
  });

  it("should fail a leg with a malformed write count without running it", () => {
    const r = run({ "0100-bad.sh": { writes: "abc", body: 'touch "$STATE/ran"' } });
    expect(r.status).toBe(1);
    expect(r.out).toMatch(/0100-bad\.sh\s+FAIL \(invalid shared-session-writes/);
    expect(fs.existsSync(path.join(r.state, "ran"))).toBe(false);
  });

  it("should fail a leading-zero write count without running it, and keep going", () => {
    // Bash arithmetic reads 09 as invalid octal; unguarded it aborted the leg loop with exit 0.
    const r = run({
      "0100-a.sh": { writes: "20" },
      "0200-zero.sh": { writes: "09", body: 'touch "$STATE/ran"' },
      "0300-plain.sh": {},
    });
    expect(r.status).toBe(1);
    expect(r.out).toMatch(/0200-zero\.sh\s+FAIL \(invalid shared-session-writes '09'/);
    expect(fs.existsSync(path.join(r.state, "ran"))).toBe(false);
    expect(r.out).toMatch(/0300-plain\.sh\s+PASS/);
  });
});
