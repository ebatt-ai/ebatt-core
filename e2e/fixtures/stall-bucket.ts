/**
 * EBATT-383 Sprint 1 (spec §4.1) — the stall-bucket vocabulary: the pure, browser-free
 * classification core. A MEASUREMENT, not a fix; a row going green on this item's evidence
 * is a FAILURE of the item, not a success.
 *
 * WHAT IT ANSWERS, EVENTUALLY: EBATT-381's two-way split reported `unattributedMs = 0` in
 * every instrumented spec, because Chromium populates
 * `PerformanceLongTaskTiming.attribution[0].containerType` for essentially every top-level
 * long task — so the bucket meant to catch GC/raster/GPU is empty by construction of the
 * API, not by a property of the workload. The four-way bucket has to come from a CDP
 * `Tracing` session carrying the v8-GC and GPU categories. THIS module is only the
 * vocabulary for that: the category→bucket table, the totals/sidecar types, the marker
 * formatter and the sidecar writer.
 *
 * It ships NO consumer. Sprint 2 adds the streaming reducer here; Sprint 3's
 * `stall-bucket-recorder.ts` is the first caller, exactly as `paint-timeline.ts`
 * (EBATT-378 Sprint 1) stands to `paint-timeline-recorder.ts` and `scene-attribution.ts`
 * (EBATT-381 Sprint 2) stands to `scene-attribution-recorder.ts`.
 *
 * There is NO `@playwright/test` import of any kind — not even `import type`, strictly
 * stronger than `deadline-probe.ts`'s erased type import — so vitest drives this module
 * directly. Its only non-`node:` import is `./runtime-diagnostics`, whose own import block
 * is `node:crypto`/`node:fs`/`node:path`, so the transitive graph is Playwright-free too.
 * `src/__tests__/e2e/stall-bucket.test.ts` case S1-6 asserts that mechanically, and the
 * fact that vitest can collect this file at all is itself part of the proof.
 *
 * A later sprint's `console.log` of `STALL_BUCKET_MARKER` is not a
 * `.claude/rules/quality-gates.md` violation, for the reason `scene-attribution.ts`'s
 * docblock records: this is Playwright infrastructure under `e2e/`, never bundled into a
 * Worker, and that line IS the artifact §8.A reads out of the CI job log.
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

// EBATT-354's directory and basename digest are IMPORTED, never re-derived — two writers
// deriving them separately drift silently and a sidecar lands outside the uploaded
// artifact directory (the same rule `scene-attribution.ts`'s import block records).
import { DIAGNOSTICS_DIR, sanitizeReportFilename } from "./runtime-diagnostics";

/** Grep anchor for the per-leg bucket line in a CI job log. */
export const STALL_BUCKET_MARKER = "[STALL_BUCKET]";

/** Suffix distinguishing this sidecar from `.deadlines.json` / `.paint-windows.json`
 *  / `.attribution.json`. */
export const STALL_BUCKET_SIDECAR_SUFFIX = ".stall-bucket.json";

/** Trace buffer ceiling, KB. Bounded ON PURPOSE: an unbounded buffer trades a
 *  reportable truncation for an OOM, and `dataLossOccurred` makes the truncation
 *  legible (the `truncated` field precedent on `AttributionSummary`,
 *  `scene-attribution.ts`). */
export const TRACE_BUFFER_KB = 65_536;

/** How many named `(category, name)` slices survive into the sidecar. */
export const TOP_SLICE_CAP = 25;

export type StallBucket = "script" | "gc" | "raster" | "gpu" | "other";

/** One trace event, reduced to the fields this module reads. Every field is
 *  SUSPECT — it arrives off the CDP wire as `{ [key: string]: string }`.
 *
 *  Consumed by Sprint 2's `createStallBucketReducer`; it has no Sprint-1 caller by
 *  design, and is landed here because the spec §4.1 surface places it in this file. */
export interface TraceEvent {
  cat?: unknown;
  name?: unknown;
  ph?: unknown;
  ts?: unknown;
  dur?: unknown;
  pid?: unknown;
  tid?: unknown;
  args?: unknown;
}

/** A named slice's total SELF time, µs-derived and rounded to ms. Populated by
 *  Sprint 2's reducer; referenced from `StallBucketTotals` below. */
export interface TopSlice {
  category: string;
  name: string;
  bucket: StallBucket;
  selfMs: number;
  count: number;
}

export interface StallBucketTotals {
  /** Sum of the five buckets BY CONSTRUCTION — one pass, one bucket per slice. */
  totalMs: number;
  scriptMs: number;
  gcMs: number;
  rasterMs: number;
  /** The residual. Unlike `unattributedMs` it is defined as EVERYTHING UNMATCHED,
   *  and `topSlices` names its contents. A large `otherMs` is a finding about the
   *  classification table, and is legible as one. */
  otherMs: number;
  gpuMs: number;
  /** Self time per Chromium process name, from `ph: "M"` `process_name` metadata. */
  byProcess: Record<string, number>;
  topSlices: readonly TopSlice[];
  /** Events the reducer could not use (unknown phase, unclosed `B`, non-finite `dur`). */
  ignoredEvents: number;
  eventsSeen: number;
  /** `Tracing.tracingComplete.dataLossOccurred` — the trace buffer wrapped. */
  dataLossOccurred: boolean;
  /** ADDED IN SPRINT 2, and a declared extension of the §4.1 interface. Open-slice records
   *  the reducer's own memory bound discarded before every relative could be paired with
   *  them — counted whether or not the record had found a parent, since a discarded parent
   *  strands its later descendants just as a discarded child strands its parent.
   *
   *  AN UPPER BOUND ON POSSIBLE MIS-ATTRIBUTION, NOT A MEASUREMENT OF IT. A discard costs
   *  accuracy only if a slice related to the discarded record — one enclosing it, or one it
   *  encloses — arrives AFTER the discard. A record whose relatives have all already
   *  arrived is settled, and dropping it changes no bucket. Most discards are of the settled
   *  kind, so read this as a CEILING: 0 proves no slice kept time belonging to another,
   *  while a non-zero value says only that up to that many pairings could have been missed
   *  and the self-time split is at worst that much coarser. Reported rather than hidden: an
   *  instrument whose error is invisible is not an instrument. Expected 0 only while a
   *  thread stays under BOTH bounds — fewer than `OPEN_SLICE_CAP` retained records AND a
   *  span shorter than `PRUNE_WINDOW_US` — which is where every committed fixture sits.
   *  EITHER BOUND ALONE IS ENOUGH TO PRUNE, and the count bound is duration-blind, so a
   *  short trace is no guarantee of 0: a real renderer main thread emits well past 4,096
   *  `toplevel`/`v8.execute` slices in seconds of page load and will trip it long before
   *  60 s elapse (measured: 5,000 disjoint 50 us slices spanning 0.5 s on one `(pid,tid)`
   *  report 904 pruned — exactly 5000 - 4096, the cap branch alone — on a trace 120x
   *  SHORTER than `PRUNE_WINDOW_US`, with `totalMs` exact at 250). Neither bound implies
   *  loss: 400 disjoint slices over 400 s of trace report 339 pruned by the recency window
   *  while `totalMs` is exact to the millisecond. Sprint 6 must therefore not read this
   *  figure as an error rate, and must not compare one taken before the parented-drops fix
   *  against one taken after. A true loss counter is a separate field
   *  and a later sprint. It is deliberately NOT folded into `ignoredEvents` (a pruned
   *  slice WAS counted, and folding it there breaks the `ignored + counted ===
   *  eventsSeen` identity) and deliberately NOT emitted by `formatStallBucketMarker`
   *  (that byte format is pinned by S1-4 and parsed by Sprint 6). */
  openSlicesPruned: number;
}

/** Precedence is DECLARED, not incidental: a slice tagged `toplevel,v8.execute`
 *  under a GC category must count as GC. Order: gc > gpu > raster > script.
 *
 * REQUESTED, NOT ASSUMED. Sprint 3 intersects these with the runtime
 * `Tracing.getCategories()` reply and records BOTH lists in the sidecar; a name
 * Chromium does not know contributes nothing and is reported as un-granted. No browser is
 * launchable in this container class, so nothing below has been confirmed against a real
 * Chromium — treating these as verified would be a claim this repo cannot back.
 */
export const CATEGORY_BUCKETS: ReadonlyArray<readonly [string, StallBucket]> = [
  ["disabled-by-default-v8.gc", "gc"],
  ["gpu", "gpu"],
  ["viz", "gpu"],
  ["cc", "raster"],
  ["disabled-by-default-devtools.timeline.frame", "raster"],
  ["blink", "raster"],
  ["v8.execute", "script"],
  ["devtools.timeline", "script"],
  ["toplevel", "script"],
];

/** Total: never throws, returns `"other"` for anything unmatched or malformed. */
export function bucketOf(cat: unknown): StallBucket {
  if (typeof cat !== "string" || cat === "") return "other";
  // `cat` is a comma-joined list. Test the TABLE in order, not the list: a slice
  // tagged `toplevel,disabled-by-default-v8.gc` is GC, and iterating the slice's
  // own list first would make the answer depend on Chromium's field order.
  const members = cat.split(",");
  for (const [needle, bucket] of CATEGORY_BUCKETS) {
    if (members.includes(needle)) return bucket;
  }
  return "other";
}

/** No marker field may ever read `NaN` or `Infinity` — the rule `deadline-probe.ts`'s own
 *  `safeRound` states for `LagSummary`, applied here to every numeric marker field.
 *  Re-declared rather than imported: `scene-attribution.ts`'s `safeRound` is
 *  module-private there, and exporting it would widen that module's surface for a
 *  consumer it does not have. */
function safeRound(value: number): number {
  return Number.isFinite(value) ? Math.round(value) : 0;
}

/**
 * Pure: one machine-readable log line with a pinned key set. The byte format is
 * load-bearing — Sprint 6 parses these lines out of the job log exactly as EBATT-381
 * Sprint 5 parsed `[SCENE_ATTRIBUTION]` — so field order and spacing may not drift. No
 * trailing whitespace.
 *
 * FIELD ORDER IS THE SPEC'S, NOT THE INTERFACE'S: the line emits `gpuMs` BEFORE `otherMs`,
 * while `StallBucketTotals` declares `otherMs` before `gpuMs`. Transcribing the interface
 * order here would ship a different byte format that nothing notices until Sprint 6 fails
 * to parse it; case S1-4 is byte-pinned against a literal to catch exactly that.
 *
 * `topSlices` and `byProcess` are deliberately absent: a marker line carrying a
 * variable-length list is not reliably greppable, and the sidecar carries them instead.
 *
 * @example
 * [STALL_BUCKET] spec=ebatt-383-stall-bucket row=4 leg=traced totalMs=41230 \
 *   scriptMs=9104 gcMs=1877 rasterMs=6620 gpuMs=21109 otherMs=2520 \
 *   events=184220 ignored=311 dataLoss=false grantedCats=9 outcome=exhausted
 */
export function formatStallBucketMarker(
  spec: string,
  row: 4 | 6,
  leg: "traced" | "untraced",
  totals: StallBucketTotals,
  grantedCategories: number,
  outcome: "exhausted" | "completed",
): string {
  return (
    `${STALL_BUCKET_MARKER} spec=${spec} row=${row} leg=${leg} ` +
    `totalMs=${safeRound(totals.totalMs)} ` +
    `scriptMs=${safeRound(totals.scriptMs)} ` +
    `gcMs=${safeRound(totals.gcMs)} ` +
    `rasterMs=${safeRound(totals.rasterMs)} ` +
    `gpuMs=${safeRound(totals.gpuMs)} ` +
    `otherMs=${safeRound(totals.otherMs)} ` +
    `events=${safeRound(totals.eventsSeen)} ` +
    `ignored=${safeRound(totals.ignoredEvents)} ` +
    `dataLoss=${totals.dataLossOccurred} ` +
    `grantedCats=${safeRound(grantedCategories)} ` +
    `outcome=${outcome}`
  );
}

export interface StallBucketSidecar {
  specFile: string;
  /** BYTE-VERBATIM test title — never normalized (runtime-diagnostics.ts:114-124). */
  testTitle: string;
  row: 4 | 6;
  /** Exactly what was asked for, and exactly what Chromium granted. */
  requestedCategories: readonly string[];
  grantedCategories: readonly string[];
  traced: StallBucketTotals;
  /** Un-traced leg: no bucket, only the comparators §2.5's bands need. */
  untracedBlockedMs: number;
  untracedLongTasks: number;
  untracedElapsedMs: number;
  tracedBlockedMs: number;
  tracedLongTasks: number;
  tracedElapsedMs: number;
  /** §2.5 F and P, computed here so the verdict cannot compute them differently. */
  fidelityRatio: number | null;
  perturbationRatio: number | null;
  /** Whether the replica's bounded retry EXHAUSTED (the row's mode) or completed. */
  tracedOutcome: "exhausted" | "completed";
  untracedOutcome: "exhausted" | "completed";
}

/**
 * Flush one sidecar to `<DIAGNOSTICS_DIR>/<sanitized-title>.stall-bucket.json`. Mirrors
 * `writeAttributionSidecar` (`scene-attribution.ts`) and its three load-bearing
 * properties: (1) the directory is created when absent, since a sidecar can be written
 * before Playwright's JSON reporter creates it; (2) the write is UNCONDITIONAL, including
 * an all-zero `traced` summary, because an ABSENT file is ambiguous between "armed,
 * observed nothing" and "never armed" while an empty one is evidence; (3) `testTitle`
 * stays BYTE-VERBATIM in the JSON body — sanitization applies to the filename ONLY, so
 * `[§8.A #3]` does not normalize (runtime-diagnostics.ts:114-124).
 */
export function writeStallBucketSidecar(sidecar: StallBucketSidecar): void {
  const dir = resolve(process.cwd(), DIAGNOSTICS_DIR);
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }
  const target = join(
    dir,
    `${sanitizeReportFilename(sidecar.testTitle)}${STALL_BUCKET_SIDECAR_SUFFIX}`,
  );
  writeFileSync(target, JSON.stringify(sidecar, null, 2), "utf-8");
}

/** Per-`(pid,tid)` ceiling on retained open-slice records. Generous on purpose: a record
 *  is only retained so a not-yet-arrived relative can still be paired with it, and the
 *  overwhelming majority are paired within a handful of arrivals. */
const OPEN_SLICE_CAP = 4_096;

/** A record whose slice ended this much before the newest arrival can no longer plausibly
 *  be a relative of anything still to come. 60 s, against a thread whose longest observed
 *  task is ~800 ms (EBATT-381 §3.1). */
const PRUNE_WINDOW_US = 60_000_000;

/** Streaming fold of `Tracing.dataCollected` batches. */
export interface StallBucketReducer {
  /** Fold one `Tracing.dataCollected` batch. Never throws, never retains the batch. */
  ingest(events: readonly TraceEvent[]): void;
  /** Bucket totals as of now. Pure read; callable more than once. */
  snapshot(dataLossOccurred: boolean): StallBucketTotals;
}

/** A named `(bucket, category, name)` accumulator, in µs. Rounded only at `snapshot`. */
interface SliceTally {
  category: string;
  name: string;
  bucket: StallBucket;
  selfUs: number;
  count: number;
}

/** A `ph:"X"` slice retained only so a later-arriving relative can be paired with it.
 *  Carries the identity it was credited under, so the pairing can debit it back. */
interface OpenSlice {
  ts: number;
  end: number;
  dur: number;
  pid: number;
  bucket: StallBucket;
  category: string;
  name: string;
  sliceKey: string;
  /** Arrival ordinal, and the LAST resort of `enclosesStrictly`'s tie-break. It is reached
   *  only by two records agreeing on interval AND on `sliceKey` — interchangeable in every
   *  field a snapshot can report — so ordering those two by arrival changes no output. */
  seq: number;
  /** The record this slice's duration is currently debited from, or `null` while it is
   *  still un-claimed. A POINTER rather than a boolean because the claim is revisable: a
   *  slice arriving between an existing parent and child is the child's true parent, and
   *  the earlier claim has to be refunded rather than merely refused. */
  parent: OpenSlice | null;
}

/** A `ph:"B"` awaiting its `ph:"E"`. */
interface PendingSlice {
  ts: number;
  pid: number;
  bucket: StallBucket;
  category: string;
  name: string;
  sliceKey: string;
}

/** Off the CDP wire every field is suspect; a non-string reads as empty, never as
 *  `"undefined"`, which would pollute the named-slice table with a fake name. */
function readText(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/**
 * The one pairing decision: does `outer` enclose `inner`, i.e. may `inner`'s duration be
 * debited from `outer`? A STRICT PARTIAL ORDER — irreflexive, antisymmetric, transitive —
 * on the records of one `(pid,tid)`, not merely an interval test, and that is the whole
 * point.
 *
 * PARTIAL, AND THAT IS THE POINT TOO: two disjoint siblings are INCOMPARABLE, neither
 * enclosing the other in either direction, and their incomparability is exactly what makes
 * S2-2 pass. Totality would be a bug, not a strengthening — it would nest every sibling
 * inside every other and debit each from the next, destroying the measurement. Measured on
 * an 18-record pool (3 start times x 3 durations incl. dur=0 x 2 `sliceKey`s): 176 of the
 * 306 ordered pairs are incomparable. Two consequences for later sprints: a record may
 * legitimately have NO container, and this predicate may NOT be lifted into a `sort()`
 * comparator — one that answers "neither" for most pairs is inconsistent, and `sort()`'s
 * behaviour on an inconsistent comparator is undefined.
 *
 * Interval containment settles it whenever the two intervals differ. When they are
 * IDENTICAL — a `toplevel` slice and a `disabled-by-default-v8.gc` slice with the same `ts`
 * and the same `dur`, which a real trace does produce — containment alone says neither
 * encloses the other, and an earlier revision of this function therefore excluded the tie
 * from both directions. That was wrong twice over: the two slices were then EACH credited
 * their full `dur`, reporting 20 ms of stall for 10 ms of thread wall time (exactly the
 * double-count this reducer exists to prevent, and silently — `openSlicesPruned` stays 0
 * and the five buckets still sum), and a third slice nested inside the pair was attributed
 * to whichever of them the arrival order happened to offer first.
 *
 * So the tie IS broken, by `sliceKey` and then by arrival ordinal. That choice is arbitrary
 * — the trace carries nothing that says which of two co-extensive slices is the outer one —
 * but arbitrary is not the same as order-dependent, and it is order-independence, not
 * physical fidelity, that the docblock above claims and that the six-order cases pin. The
 * `seq` fallback is reached only by records identical in interval and `sliceKey`, which are
 * interchangeable in every reported field, so it too changes no observable output.
 *
 * Antisymmetric and transitive by construction, so the pairing has a unique fixed point ON
 * A LAMINAR FAMILY — slices on one `(pid,tid)` that are pairwise either properly nested or
 * disjoint, never partially overlapping. Under that precondition, and only under it, every
 * record's parent is the innermost record that encloses it, whatever order they arrived in.
 *
 * THE PRECONDITION IS ASSUMED, NOT ENFORCED (planner risk R3, unverified against a real
 * Chromium; first testable at Sprint 4). Two records that partially overlap are
 * incomparable, so a slice nested inside BOTH has no well-defined innermost container and
 * the loop at `ingestComplete` settles it by arrival position instead. Measured on the
 * triple `[0,10]` / `[5,15]` / `[6,8]`: the six arrival orders yield two distinct bucket
 * splits. `totalMs` is stable across all six — it is the SPLIT that becomes
 * arrival-dependent, which is the harder failure to notice.
 */
function enclosesStrictly(outer: OpenSlice, inner: OpenSlice): boolean {
  if (outer.ts > inner.ts || outer.end < inner.end) return false;
  if (outer.ts < inner.ts || outer.end > inner.end) return true;
  if (outer.sliceKey !== inner.sliceKey) return outer.sliceKey < inner.sliceKey;
  return outer.seq < inner.seq;
}

/**
 * Self time, not wall time: a parent slice's `dur` INCLUDES its children's, so summing raw
 * `dur` double-counts every nested slice and inflates whichever bucket owns the outermost
 * frame. That is the whole reason this reducer exists rather than a `sum(dur)` one-liner.
 *
 * WHY THIS IS NOT THE SPEC'S SKETCH, AND WHY IT IS NOT THE PLAN'S EITHER.
 * Spec §5 Sprint 2 sketches a start-ordered stack for `ph:"X"` ("pop finished ancestors,
 * credit this slice to its parent"). `docs/plans/EBATT-383-Sprint2-implementation-plan.md`
 * §4.1 rejects that and prescribes the mirror image — a tail-pop absorb rule justified by
 * "`X` events arrive in non-decreasing END order, so a child always arrives before its
 * parent". BOTH are bets on an arrival order, and the two bets are OPPOSITE. Neither can
 * be settled here: no browser is launchable in this container class
 * (`docs/test-plans/EBATT-381-local-reproduction.md` §§1-2), and the two orders are each
 * defensible from Chromium's source — the legacy `TraceLog` allocates a COMPLETE event's
 * buffer slot at scope ENTRY and back-fills `dur` at exit (start order), while a scope
 * exit is what makes the event reportable at all (end order), and which one survives the
 * Perfetto JSON export path is exactly the thing that cannot be read off here.
 *
 * So this implementation DOES NOT BET. Pairing is decided by the intervals themselves,
 * never by arrival position, and the accounting is made order-independent — for a LAMINAR
 * family, the precondition stated and measured on `enclosesStrictly` — by the one
 * property that makes that cheap: addition commutes. Every slice is credited its FULL
 * `dur` on arrival, and each parent/child pairing DEBITS the child's `dur` back off the
 * PARENT — whenever that pairing happens to be discoverable, before or after.
 *
 * A pairing is also REVISABLE, which is the part that is easy to get wrong: when a slice
 * lands between a parent and a child already paired with each other, it is the child's
 * true parent, so the old claim is refunded and re-made against the new one. Skipping that
 * leaves a three-level nest mis-split — the totals still add up, so nothing looks wrong,
 * but the time lands in the wrong buckets, which is the only thing this instrument is for.
 * The six arrival orders of a three-level nest are the case that pins it.
 *
 * `ph:"B"`/`"E"` pairs are genuinely start-ordered (the two events ARE the two ends), so
 * they use a real per-thread stack, feeding the same credit/debit primitive.
 *
 * NO CLAMP. A bucket can in principle be driven negative by malformed input whose children
 * outlast their parent. It is left negative, for `scene-attribution.ts:161-166`'s reason:
 * a `Math.max(0, …)` on a derived subtraction hides the bug it appears to prevent. Here it
 * would also break the partition — the five buckets sum to `totalMs` BY CONSTRUCTION only
 * because every credit and every debit moves exactly one bucket.
 *
 * Bounded (spec §7.3): batches are folded and discarded, which is what §7.3 actually asks.
 * The `ph:"X"` records retained for pairing are additionally capped by `OPEN_SLICE_CAP` and
 * a `PRUNE_WINDOW_US` recency window, with every discard counted into `openSlicesPruned`
 * rather than absorbed silently. THE `ph:"B"` STACK IS SUBJECT TO NEITHER — a trace of
 * 50,000 `B` events with no matching `E` retains 50,000 entries — because dropping an entry
 * from a stack would silently mis-pair every `E` after it, which is worse than the growth.
 * That residual is instead REPORTED: `snapshot` folds each thread's leftover depth into
 * `ignoredEvents`, so an all-`B` trace reads as unusable input rather than as an idle
 * thread. Stated at its true strength here because Sprint 6's verdict is read against it.
 */
export function createStallBucketReducer(): StallBucketReducer {
  const bucketUs: Record<StallBucket, number> = {
    script: 0,
    gc: 0,
    raster: 0,
    gpu: 0,
    other: 0,
  };
  // Keyed by NUMERIC pid, not by process name: `ph:"M"` metadata may arrive after the
  // slices it names, and resolving the label at `snapshot` instead of at ingest keeps the
  // result independent of that arrival order too.
  const processUs = new Map<number, number>();
  const processNames = new Map<number, string>();
  const tallies = new Map<string, SliceTally>();
  const openByThread = new Map<string, OpenSlice[]>();
  const stackByThread = new Map<string, PendingSlice[]>();
  let eventsSeen = 0;
  let ignoredEvents = 0;
  let openSlicesPruned = 0;
  let arrivals = 0;

  /** The single accounting primitive. `us` is signed: a credit is positive, a debit
   *  negative, and `countDelta` is 1 only for the credit so `count` stays an occurrence
   *  count rather than a mutation count. */
  const apply = (
    slice: { pid: number; bucket: StallBucket; category: string; name: string; sliceKey: string },
    us: number,
    countDelta: number,
  ): void => {
    bucketUs[slice.bucket] += us;
    processUs.set(slice.pid, (processUs.get(slice.pid) ?? 0) + us);
    const tally = tallies.get(slice.sliceKey);
    if (tally) {
      tally.selfUs += us;
      tally.count += countDelta;
      return;
    }
    tallies.set(slice.sliceKey, {
      category: slice.category,
      name: slice.name,
      bucket: slice.bucket,
      selfUs: us,
      count: countDelta,
    });
  };

  /** Drop records that can no longer be usefully paired. EVERY drop is counted, parented or
   *  not, because both directions are lossy: dropping an un-parented record lets a parent
   *  arriving later keep time that belongs to it, and dropping a PARENTED one leaves any
   *  descendant still to come debited from the wrong ancestor or from nothing at all. An
   *  earlier revision counted only the un-parented drops, which under-reported exactly the
   *  error the counter exists to expose. */
  const prune = (records: OpenSlice[], newestEnd: number): void => {
    let cut = 0;
    while (
      cut < records.length &&
      (records.length - cut > OPEN_SLICE_CAP || records[cut].end < newestEnd - PRUNE_WINDOW_US)
    ) {
      openSlicesPruned += 1;
      cut += 1;
    }
    if (cut > 0) records.splice(0, cut);
  };

  const ingestComplete = (event: TraceEvent, pid: number, tid: number): boolean => {
    const ts = Number(event.ts);
    const dur = Number(event.dur);
    // `Number(...)` then a finiteness guard, exactly `summarizeAttribution`'s idiom
    // (`scene-attribution.ts:177-180`): a malformed entry off the wire coerces to NaN and
    // is refused by the same test that refuses a missing field.
    if (!Number.isFinite(ts) || !Number.isFinite(dur) || dur < 0) return false;

    const end = ts + dur;
    const bucket = bucketOf(event.cat);
    const category = readText(event.cat);
    const name = readText(event.name);
    const arrival: OpenSlice = {
      ts,
      end,
      dur,
      pid,
      bucket,
      category,
      name,
      sliceKey: `${bucket} ${category} ${name}`,
      seq: (arrivals += 1),
      parent: null,
    };

    const threadKey = `${pid}|${tid}`;
    let records = openByThread.get(threadKey);
    if (!records) {
      records = [];
      openByThread.set(threadKey, records);
    }

    // One pass over the thread's retained records decides both directions of pairing.
    let container: OpenSlice | null = null;
    for (const record of records) {
      if (enclosesStrictly(arrival, record)) {
        // The record is inside the arrival. Claim it only if the arrival is a TIGHTER
        // container than whatever holds it now — which, because nested slices form a
        // laminar family, is exactly the test "its current parent also contains the
        // arrival". Without this the middle slice of a three-level nest is skipped
        // whenever it arrives last: the grandchild stays debited from the grandparent,
        // and the two of them split the child's time between the wrong buckets.
        const holder = record.parent;
        if (holder === null || enclosesStrictly(holder, arrival)) {
          // Refund the looser claim before making the tighter one, so the hand-off is
          // exactly zero-sum and no bucket keeps time twice.
          if (holder !== null) apply(holder, record.dur, 0);
          record.parent = arrival;
          apply(arrival, -record.dur, 0);
        }
      } else if (enclosesStrictly(record, arrival)) {
        // Innermost enclosing record wins — only the DIRECT parent may be debited. Two
        // records that both enclose the arrival are themselves ordered by the same
        // relation, so "nearer" is just "the one the incumbent encloses", which keeps the
        // choice on the relation rather than on which one this loop happened to reach
        // first. Laminarity is what makes those two containers comparable at all; if they
        // only PARTIALLY overlap this line falls back to loop order, which is the
        // arrival-dependence `enclosesStrictly`'s docblock measures.
        if (container === null || enclosesStrictly(container, record)) container = record;
      }
    }

    if (container !== null) {
      apply(container, -dur, 0);
      arrival.parent = container;
    }
    apply(arrival, dur, 1);
    records.push(arrival);
    prune(records, end);
    return true;
  };

  const ingestBegin = (event: TraceEvent, pid: number, tid: number): boolean => {
    const ts = Number(event.ts);
    if (!Number.isFinite(ts)) return false;
    const bucket = bucketOf(event.cat);
    const category = readText(event.cat);
    const name = readText(event.name);
    const threadKey = `${pid}|${tid}`;
    const stack = stackByThread.get(threadKey) ?? [];
    if (stack.length === 0) stackByThread.set(threadKey, stack);
    stack.push({ ts, pid, bucket, category, name, sliceKey: `${bucket} ${category} ${name}` });
    return true;
  };

  const ingestEnd = (event: TraceEvent, pid: number, tid: number): boolean => {
    const ts = Number(event.ts);
    const stack = stackByThread.get(`${pid}|${tid}`);
    // An `E` with nothing open is unusable — the matching `B` fell outside the trace
    // buffer. It is reported, not guessed at.
    if (!Number.isFinite(ts) || !stack || stack.length === 0) return false;
    const opened = stack[stack.length - 1];
    const dur = ts - opened.ts;
    if (!Number.isFinite(dur) || dur < 0) return false;
    stack.pop();
    // Credited under the `B` event's identity: the `E` event carries no useful `cat`/`name`
    // of its own, and reading them off it would file the slice under an empty name.
    apply(opened, dur, 1);
    const parent = stack[stack.length - 1];
    if (parent) apply(parent, -dur, 0);
    return true;
  };

  const ingestMetadata = (event: TraceEvent, pid: number): void => {
    if (readText(event.name) !== "process_name") return;
    const args = event.args;
    if (typeof args !== "object" || args === null) return;
    const processName = readText((args as { name?: unknown }).name);
    if (processName !== "") processNames.set(pid, processName);
  };

  const ingest = (events: readonly TraceEvent[]): void => {
    for (const event of events) {
      eventsSeen += 1;
      // A `null` element, a non-object, or one with no readable `ph` is refused here
      // rather than throwing: a batch off the wire is not trusted to be well-formed, and
      // one bad element may not cost the whole batch.
      if (typeof event !== "object" || event === null) {
        ignoredEvents += 1;
        continue;
      }
      const pid = Number(event.pid);
      const tid = Number(event.tid);
      const phase = event.ph;
      if (phase === "M") {
        // Metadata is COUNTED, never ignored: `ignoredEvents` means "could not use", and
        // a metadata event the reducer chose not to read is not a defect in the trace.
        if (Number.isFinite(pid)) ingestMetadata(event, pid);
        continue;
      }
      if (!Number.isFinite(pid) || !Number.isFinite(tid)) {
        ignoredEvents += 1;
        continue;
      }
      const used =
        phase === "X"
          ? ingestComplete(event, pid, tid)
          : phase === "B"
            ? ingestBegin(event, pid, tid)
            : phase === "E"
              ? ingestEnd(event, pid, tid)
              : false;
      if (!used) ignoredEvents += 1;
    }
  };

  /** Pure and repeatable: sorts a COPY, mutates nothing, and may be called more than once
   *  with equal results (Sprint 3 calls it after `Tracing.end`). A `ph:"B"` still unclosed
   *  when this runs contributes no TIME at all — its duration is genuinely unknown, and
   *  inventing an end at "now" would be a fabricated measurement — but it is not therefore
   *  silent: it is added to `ignoredEvents` here, which §4.1 defines by enumeration as
   *  including exactly this case. The correction belongs HERE and not in `ingest`, which
   *  must treat every `B` as usable — its `E` may be in a batch not yet delivered, and
   *  `snapshot` is the first moment at which "never closed" is knowable at all. Computed
   *  from live state rather than accumulated into it, so the read stays pure and repeatable,
   *  and `ignored + used === eventsSeen` still holds with `used` read off the same
   *  snapshot. */
  const snapshot = (dataLossOccurred: boolean): StallBucketTotals => {
    let unclosedBegins = 0;
    for (const stack of stackByThread.values()) unclosedBegins += stack.length;

    const scriptMs = safeRound(bucketUs.script / 1000);
    const gcMs = safeRound(bucketUs.gc / 1000);
    const rasterMs = safeRound(bucketUs.raster / 1000);
    const otherMs = safeRound(bucketUs.other / 1000);
    const gpuMs = safeRound(bucketUs.gpu / 1000);

    const byProcess: Record<string, number> = {};
    for (const [pid, us] of processUs) {
      // Two pids can carry the same process name (Chromium runs several renderers), so
      // the label accumulates rather than overwrites.
      const label = processNames.get(pid) ?? `pid:${pid}`;
      byProcess[label] = (byProcess[label] ?? 0) + safeRound(us / 1000);
    }

    const topSlices: TopSlice[] = [...tallies.entries()]
      // Ties broken by key so the listing is deterministic, which a byte-compared
      // sidecar and a re-run of this test both depend on.
      .sort((a, b) => b[1].selfUs - a[1].selfUs || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
      .slice(0, TOP_SLICE_CAP)
      .map(([, tally]) => ({
        category: tally.category,
        name: tally.name,
        bucket: tally.bucket,
        selfMs: safeRound(tally.selfUs / 1000),
        count: tally.count,
      }));

    return {
      // Summed from the ROUNDED buckets, not rounded from the summed µs: the interface
      // declares `totalMs` to be the five buckets' sum BY CONSTRUCTION, and rounding the
      // total independently would let it disagree with them by a millisecond on input
      // that is not a whole number of them. `byProcess` is a second, independent
      // partition of the same µs, so its rounded values can differ from `totalMs` by
      // under 1 ms per process — stated here rather than papered over.
      totalMs: scriptMs + gcMs + rasterMs + otherMs + gpuMs,
      scriptMs,
      gcMs,
      rasterMs,
      otherMs,
      gpuMs,
      byProcess,
      topSlices,
      ignoredEvents: ignoredEvents + unclosedBegins,
      eventsSeen,
      dataLossOccurred,
      openSlicesPruned,
    };
  };

  return { ingest, snapshot };
}
