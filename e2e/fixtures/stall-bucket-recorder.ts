/**
 * EBATT-383 Sprint 3 (spec §4.2) — the Playwright-typed half of the stall-bucket
 * instrument: attach a CDP session, ask Chromium which of the requested trace categories
 * it knows, record, stream `Tracing.dataCollected` batches into the Sprint-2 reducer,
 * drain, detach. Structural mirror of `scene-attribution-recorder.ts`, one tier above
 * `stall-bucket.ts` exactly as that file stands to `scene-attribution.ts`.
 *
 * A MEASUREMENT, not a fix. This module ships no consumer: the probe spec that calls it
 * is Sprint 4, and the marker/sidecar emitters (`formatStallBucketMarker`,
 * `writeStallBucketSidecar`) are deliberately NOT called from here — the probe owns that
 * emission, and calling it in both tiers would print the marker twice once Sprint 4 lands.
 *
 * TYPE-ONLY Playwright tier. The import below erases at compile time, so vitest can read
 * this file directly and drive it against a fake session; case S3-6 in
 * `src/__tests__/e2e/stall-bucket-recorder.test.ts` pins that it never becomes a value
 * import. S3-6 works over BLOCK-comment-stripped source — its `executableSourceOf` strips
 * block comments ONLY, because stripping line comments would corrupt `https://` literals —
 * so this docblock may name the Playwright package freely while NO line comment in this
 * file may. A line comment naming it survives the strip, is counted as an import line, and
 * fails the guard.
 *
 * `console.error` is not a `.claude/rules/quality-gates.md` violation here, for the reason
 * `scene-attribution-recorder.ts:16-20` records: the ban targets PRODUCTION code, this is
 * Playwright infrastructure under `e2e/` never bundled into a Worker, and a protocol
 * failure that is not printed beside a red row is a failure nobody can attribute. No
 * module-level mutable state: everything lives in the returned closure, so two recorders
 * on two pages never share a reducer.
 *
 * WHAT IS UNVERIFIED HERE, stated because the spec §2.7 does the same. No browser is
 * launchable in this container class (`docs/test-plans/EBATT-381-local-reproduction.md`
 * §2), so nothing below has been observed against a real Chromium: not the category names,
 * not whether any of them is granted, not the batch volume, not the timing. Every claim in
 * this file is either about THIS code (checkable by reading it) or is marked UNVERIFIED.
 * The first observation of the CDP wire is Sprint 4's CI run.
 *
 * DELIBERATE DIVERGENCE FROM PLAYWRIGHT'S OWN TRACING. `browser.startTracing` sends
 * `transferMode: "ReturnAsStream"` with the legacy `categories` string
 * (`playwright-core/lib/server/chromium/crBrowser.js:263-266`). This recorder sends
 * `"ReportEvents"` with a `traceConfig` instead, because the deliverable is a bucket, not
 * a trace file: folding each batch as it arrives is what keeps memory bounded and keeps a
 * large trace artifact off the runner (spec §4.2 clause 3, §7.3).
 *
 * The drain wraps `crBrowser.js:270-273`'s `Promise.all` in a BOUNDED RACE, and that IS a
 * second divergence — introduced by Sprint 5b, deliberately, because the unbounded copy can
 * hang forever if `Tracing.tracingComplete` never arrives. OBSERVED: run `30981359834`
 * (head `69eef7f5`) died at the probe's 300 000 ms `test.setTimeout` budget with both legs
 * still null, which spec §4.4 PC-0 reads as `probe-did-not-run` — no measurement at all.
 * INFERRED, not observed: that the unbounded drain is where it hung. That attribution is
 * read off this code path, not off a captured stack, so a future timeout by some other
 * mechanism is NOT covered by this bound and nobody should read it as having been.
 * `DRAIN_TIMEOUT_MS` below caps the wait so a hung drain degrades to a truncated-but-real
 * reading instead of erasing the run (OPERATOR ADDENDUM 8 §3). See `drain` for what expiry
 * does and does NOT establish.
 */
import type { CDPSession, Page } from "@playwright/test";

import {
  createStallBucketReducer,
  TRACE_BUFFER_KB,
  type StallBucketTotals,
} from "./stall-bucket";

/** The categories this item asks Chromium for. `-*` first DISABLES the default set, so the
 *  trace carries only what is listed — the smallest trace that can answer the question, and
 *  the smallest perturbation that can produce it.
 *
 *  REQUESTED, NOT ASSUMED, in the same sense as `CATEGORY_BUCKETS`: `preflight()` intersects
 *  this list with the runtime `Tracing.getCategories` reply, so a name Chromium does not know
 *  contributes nothing and is reported as un-granted rather than silently relied on.
 *  `disabled-by-default-devtools.timeline` appears here but not in `CATEGORY_BUCKETS`; that
 *  is not an omission — slices arriving under it fall to the `"other"` bucket, which spec
 *  §4.1 defines as everything unmatched and whose contents `topSlices` names. */
export const REQUESTED_CATEGORIES: readonly string[] = [
  "-*",
  "disabled-by-default-v8.gc",
  "gpu",
  "viz",
  "cc",
  "disabled-by-default-devtools.timeline",
  "disabled-by-default-devtools.timeline.frame",
  "v8.execute",
  "devtools.timeline",
  "toplevel",
];

/** The bounded wait for `Tracing.tracingComplete` after `Tracing.end`, in ms.
 *
 *  PRE-COMMITTED, and the trade-off runs both ways. Too high re-admits the failure this
 *  constant exists to close: run `30981359834` died at Playwright's 300 000 ms per-test
 *  budget with `traced`/`untraced` still null, which spec §4.4 PC-0 reads as
 *  `probe-did-not-run` — no bucket at all. Too low truncates a drain that would have
 *  completed, and the reading is then published as a lower bound labelled `(truncated)`
 *  (spec §4.4 step 5) — degraded, but still a reading.
 *
 *  UNVERIFIED: no observation of how long a healthy drain takes exists anywhere in this
 *  spec's record. The sidecar records leg wall-clock, not drain duration, and the one full
 *  reading on record (run `30974496465`, 443 070 events) reports no drain timing. 45 000 ms
 *  is chosen as comfortably above a plausible healthy drain and comfortably below the
 *  probe's 300 000 ms per-test budget, which BOTH legs must also fit inside. It is an
 *  engineering choice, not a measurement, and it is stated as one. */
export const DRAIN_TIMEOUT_MS = 45_000;

export interface StallBucketRecorder {
  /** Attach the session and ask Chromium which of `REQUESTED_CATEGORIES` it knows. Returns
   *  the granted subset. An empty return is a REPORTABLE VERDICT of the item, not a throw:
   *  if the session is unattachable or the categories unavailable under the preview
   *  harness, the caller records an empty grant and the sidecar says so (spec §4.2
   *  clause 2, §8.A A1's "legitimate negative form"). */
  preflight(): Promise<readonly string[]>;
  /** Begin recording. Returns `false` — sending nothing — when the grant carries no real
   *  category. Never throws. */
  start(granted: readonly string[]): Promise<boolean>;
  /** End recording, drain `Tracing.dataCollected`, detach. Never throws, and returns totals
   *  on every path: a failure here must not convert a captured measurement into an
   *  uncaptured failure. Safe to call when `start` was never called, and safe to call
   *  twice.
   *
   *  Returns within a BOUNDED time as well — at most `DRAIN_TIMEOUT_MS` of drain plus
   *  whatever `detach()` costs. That is the property the probe's own `finally` depends on:
   *  a `stop()` that never settles takes the probe's `finally` with it and the run publishes
   *  nothing (spec §4.4 PC-0). It is a bound on THIS code's wait, not a promise about the
   *  browser — see `drain`. */
  stop(): Promise<StallBucketTotals>;
}

/** An unknown thrown value reduced to one printable line. */
const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** Whether a grant would actually record anything. `preflight` always retains `-*`, which
 *  is a FILTER DIRECTIVE rather than a category, so a preflight that matched no real name
 *  returns `["-*"]` — non-empty, yet a trace started with it would carry no events at all.
 *  Testing emptiness alone would therefore report success for a recording that cannot exist;
 *  both shapes are pinned by case S3-3. */
const hasRealCategory = (granted: readonly string[]): boolean =>
  granted.some((category) => category !== "-*");

export function createStallBucketRecorder(page: Page): StallBucketRecorder {
  const reducer = createStallBucketReducer();
  let session: CDPSession | null = null;
  /** `true` once a `Tracing.start` has been ATTEMPTED — i.e. once an end may be owed to the
   *  browser. Deliberately not "recording succeeded": it is set BEFORE the send is awaited,
   *  so a `Tracing.start` that rejects after the command reached the browser still leaves
   *  `stop()` willing to send `Tracing.end`. Spec §4.2 clause 6 makes a trace left running
   *  the most damaging failure in this item — `playwright.preview.config.ts` runs
   *  `workers:1, fullyParallel:false, retries:0`, so it would follow the browser into every
   *  later spec in the run. An unnecessary `Tracing.end` merely rejects, and `stop()`
   *  already survives that (S3-5); a missing one does not merely reject. */
  let endOwed = false;
  /** Folded into the published totals by `snapshot`. Latches: once any batch is known to be
   *  missing, no later success can un-know it. */
  let dataLoss = false;

  const preflight = async (): Promise<readonly string[]> => {
    try {
      // The page-level session Playwright itself sends `Tracing.start` on
      // (`crBrowser.js:241` → `:263`), so this is the supported path, not a protocol liberty.
      session = await page.context().newCDPSession(page);
      const { categories } = await session.send("Tracing.getCategories");
      const known = new Set(categories);
      // `-*` is retained unconditionally: Chromium never lists it, and dropping it would
      // silently re-enable the default category set — precisely the set that carries no GC
      // and no GPU category, which is the reason this item exists (spec §2.2).
      return REQUESTED_CATEGORIES.filter((c) => c === "-*" || known.has(c));
    } catch (error) {
      // Report, never infer (the `scene-attribution-recorder.ts:78-84` contract). An empty
      // grant beside a red row is itself evidence and is readable as such.
      console.error(`[stall-bucket] preflight failed: ${messageOf(error)}`);
      return [];
    }
  };

  const start = async (granted: readonly string[]): Promise<boolean> => {
    if (!session || endOwed || !hasRealCategory(granted)) {
      return false;
    }
    const active = session;
    // Subscribed BEFORE the start command, not after: a batch emitted between the browser
    // acting on `Tracing.start` and this promise settling would otherwise have no handler
    // and be dropped. The event name is inline on purpose — holding it in a `string`
    // variable widens the handler's parameter to `any` and the payload stops being checked.
    active.on("Tracing.dataCollected", (payload) => {
      // No cast: `payload.value` is `{ [key: string]: string }[]`, which is assignable to
      // `readonly TraceEvent[]` because every `TraceEvent` field is an optional `unknown`.
      // The reducer is total over the element values and never retains the batch.
      reducer.ingest(payload.value);
    });
    endOwed = true;
    try {
      await active.send("Tracing.start", {
        transferMode: "ReportEvents",
        traceConfig: {
          recordMode: "recordUntilFull",
          // Imported, never re-stated as a literal: two writers naming the ceiling
          // separately drift, and the sidecar would then describe a buffer that was
          // never requested.
          traceBufferSizeInKb: TRACE_BUFFER_KB,
          includedCategories: [...granted],
        },
      });
      return true;
    } catch (error) {
      console.error(`[stall-bucket] Tracing.start failed: ${messageOf(error)}`);
      return false;
    }
  };

  /** The `Promise.all([once(tracingComplete), send(Tracing.end)])` shape at
   *  `crBrowser.js:270-273`, raced against a `DRAIN_TIMEOUT_MS` timer. Subscribing after the
   *  send would race: the completion event can arrive before the `send` promise settles, and
   *  the drain would then never resolve.
   *
   *  THE BOUND IS NOT OPTIONAL, and the reasoning that once said it was is recorded here
   *  because it was wrong in both of its clauses. It claimed a timer would be "a
   *  timing-dependent test and a future flake": the UNBOUNDED wait is itself the flake, and
   *  is the inferred site of run `30981359834`'s death at the probe's 300 000 ms budget
   *  (inferred from this code path, not from a captured stack — see the file docblock). It
   *  claimed the leak "is already closed by `stop()`'s `finally`": it is not — an `await`
   *  that never settles never REACHES that `finally`, so neither `detach()` nor the totals
   *  were ever arrived at. That second clause is wrong by reading alone, no run required.
   *
   *  What expiry establishes and what it does not. It establishes that `Tracing.end` was
   *  SENT and that this code stopped waiting for an answer. It does NOT establish that
   *  Chromium acted on it, so a trace may still be running when `stop()` returns (spec §4.2
   *  clause 6 makes that the most damaging failure in this item; the observable is §8.A A8).
   *  It is still strictly better than the unbounded wait, which reached neither the answer
   *  nor `detach()`. Nor is expiry proof of a defect: it can in principle fire on a healthy
   *  run whose drain simply ran long, which is why the reading it yields is published as a
   *  lower bound rather than discarded.
   *
   *  Returns `true` on expiry, which `stop()`'s existing fold at the call site turns into
   *  `dataLossOccurred = true` — the same conservative reading a REJECTING drain already
   *  produced. No new vocabulary and no new sidecar field (OPERATOR ADDENDUM 8 §3). */
  const drain = async (active: CDPSession): Promise<boolean> => {
    const completed = new Promise<boolean>((resolveCompleted) => {
      active.once("Tracing.tracingComplete", (payload) => {
        resolveCompleted(payload.dataLossOccurred === true);
      });
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const expired = new Promise<boolean>((resolveExpired) => {
      timer = setTimeout(() => {
        console.error(
          `[stall-bucket] drain did not complete within ${DRAIN_TIMEOUT_MS}ms; ` +
            "publishing the totals collected so far as a lower bound",
        );
        resolveExpired(true);
      }, DRAIN_TIMEOUT_MS);
    });
    try {
      // `Promise.race` subscribes to BOTH inputs, so a `Tracing.end` that rejects AFTER the
      // timer has won is still an observed rejection and never surfaces as an unhandled one.
      // A rejection that wins the race propagates unchanged out of `drain`, which is what
      // keeps the pre-existing "Tracing.end rejects" path behaving exactly as it did.
      return await Promise.race([
        Promise.all([completed, active.send("Tracing.end")]).then(([lost]) => lost),
        expired,
      ]);
    } finally {
      // Cleared on EVERY path, including the fast one. An uncleared drain timer holds the
      // Node event loop open and would make the vitest suite that drives this file hang at
      // teardown — the failure this fix must not trade for the one it removes.
      clearTimeout(timer);
    }
  };

  const stop = async (): Promise<StallBucketTotals> => {
    const active = session;
    const owed = endOwed;
    // Cleared before any await, so a second `stop()` sends nothing, detaches nothing, and
    // simply re-reads the totals. `snapshot` is a pure read and is callable more than once.
    session = null;
    endOwed = false;
    if (!active) {
      // Never attached, or already stopped. All-zero totals honestly report that nothing
      // was observed; inventing a failure here would be the uncaptured-failure conversion
      // the interface exists to prevent.
      return reducer.snapshot(dataLoss);
    }
    try {
      if (owed) {
        try {
          dataLoss = (await drain(active)) || dataLoss;
        } catch (error) {
          // A drain that did not complete leaves batches undelivered, so data IS known to
          // be missing from this reduction. `true` is therefore the conservative reading
          // and never understates: CDP's own `false` means "not known to have been lost",
          // and passing it here would assert a clean trace this recorder cannot vouch for.
          dataLoss = true;
          console.error(`[stall-bucket] drain failed: ${messageOf(error)}`);
        }
      }
    } finally {
      // In a `finally`, in its own try: detaching is what releases the session regardless of
      // how the drain went, and a rejecting `detach` must not become the caller's exception.
      try {
        await active.detach();
      } catch (error) {
        console.error(`[stall-bucket] detach failed: ${messageOf(error)}`);
      }
    }
    return reducer.snapshot(dataLoss);
  };

  return { preflight, start, stop };
}
