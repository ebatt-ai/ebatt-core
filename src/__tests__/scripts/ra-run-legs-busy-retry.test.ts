import { describe, it, expect, afterEach } from "vitest";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

// scripts/ra-run-legs.sh retries a leg ONCE when its output shows a locked
// local D1 (SQLITE_BUSY), and defuses the discarded attempt's `PASS  RA-` /
// `FAIL  RA-` markers so ra-floor-guard.sh, which counts them in the job log,
// never counts a retried leg twice (ebatt#1087).

const REPO_ROOT = path.resolve(__dirname, "../../..");
const RUNNER = path.join(REPO_ROOT, "scripts/ra-run-legs.sh");
const dirs: string[] = [];

afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

/** Writes `legs` into a fresh manifest dir; `$STATE` is a per-run scratch dir. */
function run(legs: Record<string, string>) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ra-legs-busy-"));
  dirs.push(root);
  const legsDir = path.join(root, "legs");
  const state = path.join(root, "state");
  fs.mkdirSync(legsDir);
  fs.mkdirSync(state);
  for (const [name, body] of Object.entries(legs)) {
    fs.writeFileSync(path.join(legsDir, name), `# ${name}\n${body}\n`);
  }
  const r = spawnSync("bash", [RUNNER], {
    cwd: REPO_ROOT,
    encoding: "utf-8",
    env: { ...process.env, RA_LEGS_DIR: legsDir, STATE: state, GITHUB_ENV: "" },
  });
  const out = r.stdout + r.stderr;
  return {
    status: r.status,
    out,
    passRa: (out.match(/PASS {2}RA-/g) ?? []).length,
    failRa: (out.match(/FAIL {2}RA-/g) ?? []).length,
  };
}

// Fails with a locked-D1 message the first `n` times, then passes.
const busyThen = (n: number) => `
c=$(cat "$STATE/count" 2>/dev/null || echo 0); echo $((c+1)) > "$STATE/count"
echo "PASS  RA-1a seeded"
if [ "$c" -lt ${n} ]; then
  echo "FAIL  RA-1b threw: database is locked: SQLITE_BUSY"; exit 1
fi
echo "PASS  RA-1b read back"`;

describe("ra-run-legs SQLITE_BUSY retry", () => {
  it("retries a locked leg once and counts only the kept attempt's markers", () => {
    const r = run({ "0100-busy.sh": busyThen(1), "0200-ok.sh": 'echo "PASS  RA-2a ok"' });
    expect(r.status).toBe(0);
    expect(r.passRa).toBe(3); // RA-1a + RA-1b from attempt 2, RA-2a
    expect(r.failRa).toBe(0);
    expect(r.out).toContain("PASS(discarded-attempt-1) RA-1a");
    expect(r.out).toMatch(/0100-busy\.sh\s+PASS after SQLITE_BUSY retry/);
  });

  it("fails a leg that is still locked on the retry", () => {
    const r = run({ "0100-busy.sh": busyThen(2) });
    expect(r.status).toBe(1);
    expect(r.failRa).toBe(1);
    expect(r.out).toMatch(/0100-busy\.sh\s+FAIL \(exit 1 after SQLITE_BUSY retry\)/);
  });

  it("does not retry any other failure", () => {
    const r = run({
      "0100-real.sh": `c=$(cat "$STATE/n" 2>/dev/null || echo 0); echo $((c+1)) > "$STATE/n"
echo "FAIL  RA-9 wrong rows"; exit 1`,
    });
    expect(r.status).toBe(1);
    expect(r.out).not.toContain("discarded");
    expect(fs.readFileSync(path.join(dirs[0], "state/n"), "utf-8").trim()).toBe("1");
  });
});
