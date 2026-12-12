#!/usr/bin/env node
/**
 * Preview liveness poller + trace summarizer (#557, EBATT-397 Sprint 2).
 *
 * Why this exists: the local Workers preview that `e2e-runtime-acceptance.yml`
 * runs its 19 browser-free probes against intermittently stops answering for
 * tens of seconds, then recovers. The stall lands on whichever probe step was
 * executing, so a required check reds on a gate unrelated to the diff and no
 * preview-side evidence survives the runner. This does not fix the stall — it
 * makes it observable: a 1 Hz NDJSON trace plus a human summary naming the
 * longest unhealthy window.
 *
 * Usage (SPEC §4.4) — poll mode is the default:
 *   node scripts/preview-liveness-probe.mjs --base <url> --out <ndjson>
 *     [--interval-ms 1000] [--timeout-ms 2000] [--max-ms 2700000]
 *   node scripts/preview-liveness-probe.mjs --summarize <ndjson> --out <txt>
 *     [--stall-ms 10000]
 *
 * BOTH MODES ALWAYS EXIT 0 (SPEC §4.4). This is observability and must never
 * gate — a red here would be a second false signal for a failure the probes
 * already report. A detected stall surfaces as a `::warning::` annotation.
 *
 * PRIVACY CONSTRAINT (SPEC §9) — a sample's key set is EXACTLY a subset of
 * {t, iso, ok, status, ms, err}. Never a header, body, cookie, token or URL.
 * `err` is a fixed classifier, never `String(err)`: a raw Node error message
 * can embed the full request URL including its query string, and this trace is
 * an artifact downloadable by anyone with repo read access. Do not "enrich" it.
 *
 * Runs under bare `node` (no tsx), so it cannot import scripts/lib/probe-fetch.ts;
 * the same AbortController bounding is implemented inline in takeSample().
 */
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** Defaults per SPEC §4.4 / §7. */
export const DEFAULTS = Object.freeze({
  intervalMs: 1000,
  timeoutMs: 2000,
  maxMs: 2_700_000,
  stallMs: 10_000,
});

/** The complete key set a sample may carry, and the complete `err` value set (SPEC §9). */
export const SAMPLE_KEYS = Object.freeze(["t", "iso", "ok", "status", "ms", "err"]);
export const ERR_CLASSIFIERS = Object.freeze(["timeout", "refused", "reset", "other"]);

/**
 * Pure flag parser. Unknown flags are ignored rather than fatal — this process
 * must never die on its caller's mistake (SPEC §4.4: always exit 0).
 * @param {string[]} argv
 * @returns {{base:string|null, out:string|null, summarize:string|null,
 *   intervalMs:number, timeoutMs:number, maxMs:number, stallMs:number}}
 */
export function parseArgs(argv) {
  const read = (flag) => {
    const i = argv.indexOf(flag);
    return i >= 0 && i + 1 < argv.length ? argv[i + 1] : null;
  };
  const num = (flag, fallback) => {
    const raw = read(flag);
    const parsed = raw === null ? Number.NaN : Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
  };
  return {
    base: read("--base"),
    out: read("--out"),
    summarize: read("--summarize"),
    intervalMs: num("--interval-ms", DEFAULTS.intervalMs),
    timeoutMs: num("--timeout-ms", DEFAULTS.timeoutMs),
    maxMs: num("--max-ms", DEFAULTS.maxMs),
    stallMs: num("--stall-ms", DEFAULTS.stallMs),
  };
}

/**
 * Map a transport failure onto one of four fixed classifiers. Walks `cause`
 * because Node's `fetch` wraps the socket error in a bare `TypeError`.
 * Deliberately returns no detail from the error itself (SPEC §9).
 * @param {unknown} err
 * @param {boolean} aborted whether our own AbortController fired
 * @returns {"timeout"|"refused"|"reset"|"other"} */
export function classifyError(err, aborted = false) {
  if (aborted) return "timeout";
  const names = new Set();
  const codes = new Set();
  let cur = err;
  for (let depth = 0; cur && depth < 5; depth += 1) {
    if (typeof cur.name === "string") names.add(cur.name);
    if (typeof cur.code === "string") codes.add(cur.code);
    cur = cur.cause;
  }
  if (names.has("AbortError") || names.has("TimeoutError")) return "timeout";
  if (codes.has("ECONNREFUSED")) return "refused";
  if (codes.has("ECONNRESET") || codes.has("EPIPE")) return "reset";
  return "other";
}

/**
 * One bounded probe of the preview. Never throws (SPEC §5 Sprint 2: refused,
 * reset and timeout all record as ok:false and the loop continues). The body is
 * drained INSIDE the armed window because `fetch` resolves on headers — a
 * preview that answers headers then stalls must read as a stall, not ok:true
 * (the §4.2 rationale, applied inline).
 * @param {string} baseUrl
 * @param {number} timeoutMs
 * @param {number} startedAt epoch ms the poll run began, for the `t` offset
 * @returns {Promise<{t:number, iso:string, ok:boolean, status?:number, err?:string, ms:number}>} */
export async function takeSample(baseUrl, timeoutMs, startedAt) {
  const began = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const stamp = { t: began - startedAt, iso: new Date(began).toISOString() };
  try {
    const res = await fetch(baseUrl, { signal: controller.signal, redirect: "manual" });
    await res.arrayBuffer();
    return { ...stamp, ok: true, status: res.status, ms: Date.now() - began };
  } catch (err) {
    return {
      ...stamp,
      ok: false,
      err: classifyError(err, controller.signal.aborted),
      ms: Date.now() - began,
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Contiguous runs of `ok:false` samples lasting >= stallMs, measured only AFTER
 * the preview first responds (#644 — see the comment in the body). Tolerant by
 * design: an unparseable or non-sample line is skipped, never thrown on — a
 * poller killed mid-write leaves a truncated last line and must still summarize.
 * @param {string[]} lines
 * @param {number} stallMs
 * @returns {{samples:number, unhealthy:number, startupMs:number,
 *   neverHealthy:boolean, longestStallMs:number,
 *   windows:Array<{startMs:number,endMs:number,durationMs:number}>}} */
export function summarizeTrace(lines, stallMs) {
  const samples = [];
  for (const line of lines) {
    if (typeof line !== "string" || !line.trim()) continue;
    let parsed;
    try {
      parsed = JSON.parse(line);
    } catch {
      continue; // truncated tail
    }
    // Only a real sample object counts: a line parsing to a scalar would give
    // `t: undefined` and silently produce a NaN-duration window.
    if (parsed === null || typeof parsed !== "object" || typeof parsed.t !== "number") continue;
    samples.push(parsed);
  }
  // #644: STARTUP IS NOT A STALL. The poller is launched before the readiness
  // loop on purpose, so every trace opens with 6-11 s of `refused` (workerd has
  // not bound the port) then `timeout` (it is binding) before the first 200.
  // Counting that as a stall made the ::warning:: fire on 17 of 17 real runs,
  // including every green one — a signal that fires always carries no
  // information, and trains readers to discount the very warning #557 exists to
  // raise. Windows are therefore measured only from the first healthy sample.
  //
  // A trace that NEVER goes healthy is not startup noise either; it is a
  // preview that never served, which is worth its own annotation.
  const firstHealthy = samples.findIndex((s) => s.ok);
  const neverHealthy = samples.length > 0 && firstHealthy === -1;
  const startupMs =
    firstHealthy > 0 ? samples[firstHealthy].t - samples[0].t : 0;

  const windows = [];
  let open = null;
  // Slice off the boot window: only what happens after the preview has proven
  // it can serve counts as the preview going away again.
  const afterBoot = firstHealthy === -1 ? [] : samples.slice(firstHealthy);
  for (const s of afterBoot) {
    if (!s.ok && open === null) open = s.t;
    if (s.ok && open !== null) {
      windows.push({ startMs: open, endMs: s.t, durationMs: s.t - open });
      open = null;
    }
  }
  if (open !== null && afterBoot.length) {
    const last = afterBoot[afterBoot.length - 1].t;
    windows.push({ startMs: open, endMs: last, durationMs: last - open });
  }
  const kept = windows.filter((w) => w.durationMs >= stallMs);
  return {
    samples: samples.length,
    unhealthy: samples.filter((s) => !s.ok).length,
    startupMs,
    neverHealthy,
    longestStallMs: kept.reduce((m, w) => Math.max(m, w.durationMs), 0),
    windows: kept,
  };
}

/**
 * Human-readable summary text. Emits the `::warning::` annotation itself rather
 * than leaving it to the workflow step, because SPEC §8.A A5 requires summarize
 * mode run DIRECTLY to put `::warning::` on stdout.
 * @param {ReturnType<typeof summarizeTrace>} result
 * @returns {string} */
export function formatSummary(result) {
  const out = [
    "preview liveness summary (#557)",
    `samples:           ${result.samples}`,
    `unhealthy samples: ${result.unhealthy}`,
    // #644: reported, never warned on. Time-to-first-healthy is useful
    // telemetry — a creeping boot time is worth seeing — but it is normal, so
    // it must not share a channel with "the preview died mid-run".
    `startup:           ${
      result.neverHealthy ? "NEVER healthy" : `${result.startupMs} ms to first healthy response`
    }`,
    `longest stall:     ${result.longestStallMs} ms`,
    `stall windows:     ${result.windows.length}`,
  ];
  for (const w of result.windows) {
    out.push(`  stall ${w.durationMs} ms  t=${w.startMs} ms -> t=${w.endMs} ms`);
  }
  if (result.longestStallMs > 0) {
    out.push(
      `::warning::preview liveness: longest unhealthy window ${result.longestStallMs} ms ` +
        `across ${result.windows.length} stall window(s) — preview stall signature (#557)`,
    );
  }
  if (result.neverHealthy) {
    // Distinct from a stall: nothing ever served, so the readiness loop will
    // have failed the job already. The annotation says WHY it failed.
    out.push(
      "::warning::preview liveness: the preview never returned a healthy response — " +
        "it failed to start, rather than stalling mid-run (#557)",
    );
  }
  return `${out.join("\n")}\n`;
}

/** Create the output file's directory; the poller must not depend on its caller. */
function ensureDir(outPath) {
  try {
    mkdirSync(dirname(resolve(outPath)), { recursive: true });
  } catch {
    /* an unwritable path is handled by the caller's own write catch */
  }
}

/**
 * Poll loop. Appends one JSON line per sample as it is taken, so a killed
 * poller still leaves a usable trace. Never throws.
 * @param {ReturnType<typeof parseArgs>} opts
 */
async function runPoll(opts) {
  ensureDir(opts.out);
  const startedAt = Date.now();
  while (Date.now() - startedAt < opts.maxMs) {
    const sample = await takeSample(opts.base, opts.timeoutMs, startedAt);
    try {
      appendFileSync(opts.out, `${JSON.stringify(sample)}\n`);
    } catch {
      /* a write failure must not kill the poller mid-run */
    }
    const wait = opts.intervalMs - sample.ms;
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  }
}

/** Summarize mode: read the trace, write the summary, echo it to stdout. */
function runSummarize(opts) {
  const source = existsSync(opts.summarize) ? readFileSync(opts.summarize, "utf8") : "";
  const text = formatSummary(summarizeTrace(source.split("\n"), opts.stallMs));
  if (opts.out) {
    ensureDir(opts.out);
    try {
      writeFileSync(opts.out, text);
    } catch {
      /* the stdout copy below is the fallback record */
    }
  }
  process.stdout.write(text);
}

/** Mode dispatch. @param {string[]} argv */
export async function main(argv) {
  const opts = parseArgs(argv);
  if (opts.summarize) {
    runSummarize(opts);
    return;
  }
  if (!opts.base || !opts.out) {
    process.stdout.write(
      "usage: node scripts/preview-liveness-probe.mjs --base <url> --out <ndjson>\n" +
        "       node scripts/preview-liveness-probe.mjs --summarize <ndjson> --out <txt>\n",
    );
    return;
  }
  await runPoll(opts);
}

/**
 * True only when node was invoked with THIS file as its entrypoint. realpathSync
 * on both sides because the script may resolve through a symlinked path.
 * @returns {boolean}
 */
function isDirectExecution() {
  const invoked = process.argv[1];
  if (!invoked) return false;
  try {
    return realpathSync(invoked) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    // argv[1] does not resolve to a real file (e.g. an in-memory test runner
    // entrypoint) — that is never this module, so treat it as an import.
    return false;
  }
}

// Only run the CLI when executed directly. Without this guard, importing the
// module from the unit test starts a 45-minute poll loop inside vitest and
// `npm test` never terminates.
if (isDirectExecution()) {
  // No process.exit(): a natural exit is 0 (SPEC §4.4 — this can never gate)
  // and, unlike process.exit, it flushes a piped stdout instead of truncating it.
  process.exitCode = 0;
  try {
    await main(process.argv.slice(2));
  } catch {
    /* observability must never gate: swallow and still exit 0 */
  }
}
