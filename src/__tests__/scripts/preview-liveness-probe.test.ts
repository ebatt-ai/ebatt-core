/**
 * EBATT-397 Sprint 2 — the five cases SPEC §5 Sprint 2 enumerates for
 * `summarizeTrace`, plus four the plan adds (§7 R3/R4/D5).
 *
 * Cases 6-9 exist because `scripts/preview-liveness-probe.mjs` is covered by
 * NEITHER `tsc` (tsconfig.json `include` has no `.mjs` glob and `checkJs` is
 * absent) NOR eslint (eslint.config.mjs has no `**\/*.mjs` block), and no CI
 * job runs eslint at all. Sprint 3 launches it with `nohup … &` and uploads its
 * output with `if-no-files-found: warn`, so a poller that crashes on startup is
 * observationally identical to "the preview was healthy all run" — a silent
 * failure inside the tool built to end silent failures. These cases are the
 * only executable check on that path.
 *
 * Case 6 in particular protects the whole suite: without the module's
 * `isDirectExecution()` guard, the static import at the top of THIS file starts
 * a 45-minute poll loop inside vitest and `npm test` never terminates.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  ERR_CLASSIFIERS,
  SAMPLE_KEYS,
  formatSummary,
  parseArgs,
  summarizeTrace,
  takeSample,
} from "../../../scripts/preview-liveness-probe.mjs";

const SCRIPT_PATH = join(process.cwd(), "scripts", "preview-liveness-probe.mjs");
const STALL_MS = 10_000;

/** One NDJSON line. `ok:false` samples carry `err`, healthy ones carry `status`. */
function line(t: number, ok: boolean): string {
  const base = { t, iso: new Date(t).toISOString(), ms: ok ? 11 : 2000 };
  return JSON.stringify(ok ? { ...base, ok: true, status: 200 } : { ...base, ok: false, err: "timeout" });
}

let server: Server;
let base = "";
let tmp = "";

beforeAll(async () => {
  server = createServer((req, res) => {
    if (req.url === "/ok") {
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("up");
      return;
    }
    // "/never": accept the connection and never reply — the blackhole case.
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  tmp = mkdtempSync(join(tmpdir(), "ebatt397-"));
});

afterAll(async () => {
  // The /never socket is deliberately hung; without this the server handle
  // stays open and the vitest worker hangs at teardown.
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  rmSync(tmp, { recursive: true, force: true });
});

/** A port nothing listens on: bind port 0, read it, then close that server. */
async function refusedBase(): Promise<string> {
  const t = createServer();
  await new Promise<void>((resolve) => t.listen(0, "127.0.0.1", resolve));
  const { port } = t.address() as AddressInfo;
  await new Promise<void>((resolve) => t.close(() => resolve()));
  return `http://127.0.0.1:${port}`;
}

describe("summarizeTrace", () => {
  it("case 1: an all-healthy trace reports no unhealthy samples and no windows", () => {
    const result = summarizeTrace([line(0, true), line(1000, true), line(2000, true)], STALL_MS);
    expect(result).toEqual({
      samples: 3, unhealthy: 0, startupMs: 0, neverHealthy: false,
      longestStallMs: 0, windows: [],
    });
  });

  it("case 2: a 96 s unhealthy run bracketed by healthy samples is one 96000 ms window", () => {
    const lines = [line(0, true)];
    for (let t = 1000; t <= 96_000; t += 1000) lines.push(line(t, false));
    lines.push(line(97_000, true));
    const result = summarizeTrace(lines, STALL_MS);
    expect(result.windows).toEqual([{ startMs: 1000, endMs: 97_000, durationMs: 96_000 }]);
    expect(result.longestStallMs).toBe(96_000);
    expect(result.unhealthy).toBe(96);
  });

  it("case 3: a 3 s blip under stallMs drops from windows but still counts as unhealthy", () => {
    const result = summarizeTrace(
      [line(0, true), line(1000, false), line(2000, false), line(3000, false), line(4000, true)],
      STALL_MS,
    );
    expect(result.windows).toEqual([]);
    expect(result.longestStallMs).toBe(0);
    expect(result.unhealthy).toBe(3);
  });

  it("case 4: a trace ending mid-stall closes the window at the last sample, not dropped", () => {
    const lines = [line(0, true)];
    for (let t = 1000; t <= 40_000; t += 1000) lines.push(line(t, false));
    const result = summarizeTrace(lines, STALL_MS);
    // No recovery sample ever arrives — the poller was killed with the runner.
    expect(result.windows).toEqual([{ startMs: 1000, endMs: 40_000, durationMs: 39_000 }]);
    expect(result.longestStallMs).toBe(39_000);
  });

  it("case 5: a truncated final line is skipped and the preceding samples still summarize", () => {
    const truncated = line(3000, true).slice(0, 20);
    const result = summarizeTrace([line(0, true), line(1000, true), truncated, ""], STALL_MS);
    expect(result.samples).toBe(2);
    expect(result.unhealthy).toBe(0);
    // A line parsing to a scalar must be rejected too, or it opens a NaN window.
    expect(summarizeTrace(["4", "null", '"str"'], STALL_MS).samples).toBe(0);
  });

  // --- #644: startup is not a stall ----------------------------------------
  //
  // The poller is launched BEFORE the readiness loop by design, so every real
  // trace opens with `refused` (workerd has not bound) then `timeout` (it is
  // binding) before the first 200. Counting that as a stall made the
  // ::warning:: fire on 17 of 17 real runs, INCLUDING every green one.
  // Measured across those 17 archived traces: startup ranged 8,007-11,018 ms,
  // and exactly one run had a genuine post-startup window (54,027 ms, the run
  // that actually failed). These cases pin that discrimination.

  it("case 9: a leading unhealthy run is startup, not a stall (#644)", () => {
    // Shape taken from a real GREEN run (31649450019): unhealthy until 11 s,
    // healthy thereafter. Must produce NO stall window at any threshold.
    const lines: string[] = [];
    for (let t = 0; t <= 10_000; t += 1000) lines.push(line(t, false));
    for (let t = 11_000; t <= 60_000; t += 1000) lines.push(line(t, true));

    const result = summarizeTrace(lines, STALL_MS);
    expect(result.startupMs).toBe(11_000);
    expect(result.neverHealthy).toBe(false);
    expect(result.windows).toEqual([]);
    expect(result.longestStallMs).toBe(0);
    // Still counted as unhealthy samples — the data is not discarded, only
    // reclassified, so a creeping boot time stays visible.
    expect(result.unhealthy).toBe(11);
    expect(formatSummary(result)).not.toContain("::warning::");
    expect(formatSummary(result)).toContain("11000 ms to first healthy response");
  });

  it("case 10: a stall AFTER startup is still reported (#644)", () => {
    // Shape of run 31647810418, the one genuine failure in the archive:
    // boots at 9 s, serves, then dies at 35 s and never returns.
    const lines: string[] = [];
    for (let t = 0; t < 9000; t += 1000) lines.push(line(t, false));
    for (let t = 9000; t < 35_000; t += 1000) lines.push(line(t, true));
    for (let t = 35_000; t <= 89_000; t += 1000) lines.push(line(t, false));

    const result = summarizeTrace(lines, STALL_MS);
    expect(result.startupMs).toBe(9000);
    expect(result.windows).toEqual([
      { startMs: 35_000, endMs: 89_000, durationMs: 54_000 },
    ]);
    expect(result.longestStallMs).toBe(54_000);
    // The startup window must NOT be merged into the stall — that merge is what
    // produced the old "54027 ms" figure spanning both.
    expect(result.windows).toHaveLength(1);
    expect(formatSummary(result)).toContain("::warning::");
  });

  it("case 11: a preview that never serves is flagged distinctly, not as a stall (#644)", () => {
    // Not startup noise and not a mid-run stall: nothing ever bound. The
    // readiness loop fails the job anyway; this annotation says why.
    const lines: string[] = [];
    for (let t = 0; t <= 60_000; t += 1000) lines.push(line(t, false));

    const result = summarizeTrace(lines, STALL_MS);
    expect(result.neverHealthy).toBe(true);
    expect(result.startupMs).toBe(0);
    expect(result.windows).toEqual([]);
    expect(result.longestStallMs).toBe(0);
    const text = formatSummary(result);
    expect(text).toContain("NEVER healthy");
    expect(text).toContain("failed to start, rather than stalling mid-run");
  });

});

describe("formatSummary", () => {
  it("emits ::warning:: only when a stall window survived the threshold (SPEC §8.A A5)", () => {
    const clean = formatSummary(summarizeTrace([line(0, true)], STALL_MS));
    expect(clean).not.toContain("::warning::");
    const stalled = formatSummary({
      samples: 100,
      unhealthy: 96,
      startupMs: 0,
      neverHealthy: false,
      longestStallMs: 96_000,
      windows: [{ startMs: 1000, endMs: 97_000, durationMs: 96_000 }],
    });
    expect(stalled).toContain("::warning::");
    expect(stalled).toContain("96000 ms");
  });
});

describe("parseArgs", () => {
  it("applies SPEC §4.4 defaults and rejects unusable numeric flags rather than collapsing them", () => {
    expect(parseArgs(["--base", "http://x", "--out", "t.ndjson"])).toMatchObject({
      base: "http://x",
      out: "t.ndjson",
      summarize: null,
      intervalMs: 1000,
      timeoutMs: 2000,
      maxMs: 2_700_000,
      stallMs: 10_000,
    });
    // A "0" or garbage --max-ms must NOT produce a poller that exits immediately.
    expect(parseArgs(["--max-ms", "0"]).maxMs).toBe(2_700_000);
    expect(parseArgs(["--interval-ms", "1s"]).intervalMs).toBe(1000);
    expect(parseArgs(["--stall-ms", "500"]).stallMs).toBe(500);
  });
});

describe("module side effects", () => {
  it("case 6: importing the module starts no poll loop and writes no file", () => {
    // The strongest evidence is empirical and implicit: this file imported the
    // module at load time, and vitest reached this assertion instead of hanging
    // for the 45-minute --max-ms default. The structural checks below pin WHY.
    const source = readFileSync(SCRIPT_PATH, "utf8");
    const guardAt = source.indexOf("if (isDirectExecution()) {");
    expect(guardAt).toBeGreaterThan(-1);
    // Every invocation of main() must sit after the guard — no top-level call.
    const callSites = [...source.matchAll(/^\s*(?:await )?main\(/gm)].map((m) => m.index ?? -1);
    expect(callSites.length).toBeGreaterThan(0);
    for (const at of callSites) expect(at).toBeGreaterThan(guardAt);
    // The default poll output path from SPEC §5 Sprint 3 must not have appeared.
    expect(existsSync(join(process.cwd(), "e2e-results", "preview-liveness.ndjson"))).toBe(false);
  });
});

describe("takeSample", () => {
  it("case 7: records a live server as ok:true/200 and a blackhole as ok:false/timeout", async () => {
    const startedAt = Date.now();
    const good = await takeSample(`${base}/ok`, 2000, startedAt);
    expect(good).toMatchObject({ ok: true, status: 200 });
    expect(typeof good.ms).toBe("number");
    expect(typeof good.t).toBe("number");

    const began = Date.now();
    const bad = await takeSample(`${base}/never`, 300, startedAt);
    expect(bad).toMatchObject({ ok: false, err: "timeout" });
    expect(Date.now() - began).toBeLessThan(300 + 250);
  });

  it("case 8: every sample's key set stays within SPEC §9 and err is a classifier", async () => {
    const startedAt = Date.now();
    const samples = [
      await takeSample(`${base}/ok`, 2000, startedAt),
      await takeSample(`${base}/never`, 300, startedAt),
      await takeSample(`${await refusedBase()}/`, 2000, startedAt),
    ];
    for (const s of samples) {
      // A raw error message can embed the request URL and query string; this
      // artifact is downloadable by anyone with repo read access (SPEC §9).
      expect(Object.keys(s).every((k) => SAMPLE_KEYS.includes(k))).toBe(true);
      if (s.err !== undefined) expect(ERR_CLASSIFIERS).toContain(s.err);
    }
    expect(samples[2]).toMatchObject({ ok: false, err: "refused" });
  });
});

describe("CLI smoke", () => {
  it(
    "case 9: poll mode against a live server exits 0 and leaves parseable NDJSON",
    async () => {
      const out = join(tmp, "poll.ndjson");
      // spawn, NOT spawnSync: the fixture server lives in THIS process, and a
      // synchronous spawn blocks this event loop so the server can never answer
      // the child — every sample would time out and the case would prove nothing.
      const child = spawn(
        process.execPath,
        [SCRIPT_PATH, "--base", `${base}/ok`, "--out", out, "--interval-ms", "250", "--max-ms", "2000"],
        { stdio: "ignore" },
      );
      const status = await new Promise<number | null>((resolve) => child.on("exit", resolve));
      expect(status).toBe(0);
      const lines = readFileSync(out, "utf8").split("\n").filter(Boolean);
      expect(lines.length).toBeGreaterThanOrEqual(4);
      for (const l of lines) {
        const s = JSON.parse(l);
        expect(typeof s.t).toBe("number");
        expect(typeof s.ok).toBe("boolean");
      }
    },
    20_000,
  );
});
