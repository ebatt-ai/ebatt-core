/**
 * Transparency probe contract (EBATT-385 Sprint 1, spec §4.2). Pure constants,
 * types, registry and marker math for the row-8 W6 opacity discriminator — no
 * React, no `window`, no I/O. Sprint 2 mounts a component on top of it and
 * Sprint 3 parses the marker, so the strings and the grammar are load-bearing.
 */

/** Arm the probe with `?transparencyProbe=1` on the studio URL. */
export const TRANSPARENCY_PROBE_QUERY_PARAM = "transparencyProbe";
export const TRANSPARENCY_PROBE_WINDOW_KEY = "__EBATT_TRANSPARENCY_PROBE__";
/** Grep anchor for the probe line in a parsed artifact's stdout. */
export const TRANSPARENCY_STATE_MARKER = "[TRANSPARENCY_STATE]";
/** Bumped whenever the sample shape or grammar changes, so a stale bundle is
 *  detectable rather than silently mis-parsed (§5.1 rows 1/2). */
export const TRANSPARENCY_PROBE_VERSION = "EBATT-385.4";

export const CABINET_BASE_OPACITY = 0.96; // Block.tsx:60
export const WALKTHROUGH_OPACITY_FACTOR = 0.4; // Block.tsx:69
/** The walk-through resting opacity (0.384) as the PRODUCT of the two named
 *  constants above, never the literal, so it survives a Block.tsx change. */
export const WALKTHROUGH_OPACITY =
  WALKTHROUGH_OPACITY_FACTOR * CABINET_BASE_OPACITY;
/** 5x the opacity spring's config.precision (TransparentWhen.tsx:36), ~115x
 *  smaller than the 0.96 - 0.384 gap it discriminates, and wide enough for the
 *  float artefact `0.4 * 0.96 === 0.38400000000000006`. */
export const OPACITY_EPS = 0.005;
/** A material opacity at or above this prints "1.0000" at 4dp — the value the
 *  aggregate `opacity=<min>/<max>` MAX can otherwise only report anonymously. */
export const AT_ONE_MIN = 1 - 5e-5;

/** One TransparentWhen instance's live state, MUTATED IN PLACE by that
 *  component's existing useFrame — never reallocated per frame (risk R1/R3).
 *  `opacity` is `-1` until the material binds; `shouldBeTransparent` is the
 *  classification computed at TransparentWhen.tsx:59-61, BEFORE the edge test
 *  at :63 compares it with the held `isTransparent`.
 *
 *  Per-call PRIMITIVES only: useRelativeCameraPosition returns `direction` and
 *  `cameraForward` as module-level Vector3 singletons aliased across every
 *  instance (:24-27, :108-109), so publishing either would report one panel's
 *  vector for all N and manufacture a false finding (spec §2.4). */
export interface PanelSample {
  id: number;
  opacity: number;
  transparent: boolean;
  isTransparent: boolean;
  shouldBeTransparent: boolean;
  /** EBATT-385 census — READ-ONLY, zero material writes. Required, not
   *  optional: a missed seed must be a compile error, not a silent default.
   *
   *  `contract` is `behind || above`, static per instance: only these can ever
   *  reach the spring, so they are the population every opacity claim is about.
   *  `initOpacity` is the material's opacity latched at bind (-1 until bound);
   *  a value of 1 means this instance latched a material that was AT 1.0 when
   *  it bound, i.e. not the authored one. `goal` is the opacity spring's
   *  TARGET (`getFluidValue(animation.to)`, @react-spring/core dist:633); -1
   *  when non-finite. `peak` is the running MAX of this panel's material
   *  opacity across every rendered frame since mount — CUMULATIVE, so an
   *  excursion cannot be missed by an unlucky capture phase (-1 until first
   *  read). Together these discriminate a corrupted spring GOAL from a bad
   *  bind and from frame starvation, which no aggregate of `opacity` can. */
  contract: boolean;
  initOpacity: number;
  goal: number;
  peak: number;
  horizontal: string;
  vertical: string;
}

/** The `window.__EBATT_TRANSPARENCY_PROBE__` shape Sprint 2 installs. `armed`
 *  false ⇒ the query param was not plumbed (§5.1 row 2); `renders` is counted
 *  in the probe's own useFrame, `glFrames` is gl.info.render.frame, and
 *  `panels()` is a live view rather than an install-time copy. */
export interface TransparencyProbeHandle {
  version: string;
  armed: boolean;
  renders: number;
  glFrames: number;
  panels(): PanelSample[];
}

const registry: PanelSample[] = [];
let panelIdCounter = 0;

/** Next stable id — strictly increasing, so ids follow registration order. */
export function nextPanelId(): number {
  panelIdCounter += 1;
  return panelIdCounter;
}

/** Register one instance; returns its unregister. Removal is by object identity
 *  and idempotent, so a second call can never evict a later registration. */
export function registerPanel(sample: PanelSample): () => void {
  registry.push(sample);
  return (): void => {
    const i = registry.indexOf(sample);
    if (i >= 0) registry.splice(i, 1);
  };
}

/** A fresh array holding the SAME sample objects: they are mutated in place by
 *  their owning component, which is what makes the read live. */
export function readPanels(): PanelSample[] {
  return [...registry];
}

/** Pure summary. `atWalkthroughOpacity` counts instances within OPACITY_EPS of
 *  WALKTHROUGH_OPACITY; `horizontals`/`verticals` are the distinct
 *  classifications observed, sorted and comma-joined. Empty-safe: never throws,
 *  never returns Infinity or NaN, as fps-probe.ts is. */
export function summarizePanels(samples: readonly PanelSample[]): {
  count: number;
  opacityMin: number;
  opacityMax: number;
  atWalkthroughOpacity: number;
  isTransparentTrue: number;
  shouldBeTransparentTrue: number;
  horizontals: string;
  verticals: string;
} {
  const ops = samples.map((s) => s.opacity).filter((o) => Number.isFinite(o));
  const uniq = (xs: string[]): string => [...new Set(xs)].sort().join(",");
  return {
    count: samples.length,
    opacityMin: ops.length ? Math.min(...ops) : 0,
    opacityMax: ops.length ? Math.max(...ops) : 0,
    atWalkthroughOpacity: samples.filter(
      (s) => Math.abs(s.opacity - WALKTHROUGH_OPACITY) < OPACITY_EPS,
    ).length,
    isTransparentTrue: samples.filter((s) => s.isTransparent).length,
    shouldBeTransparentTrue: samples.filter((s) => s.shouldBeTransparent).length,
    horizontals: uniq(samples.map((s) => s.horizontal)),
    verticals: uniq(samples.map((s) => s.vertical)),
  };
}

/** EBATT-385 census over the CONTRACT population only, joined per panel.
 *  `summarizePanels` above is deliberately UNTOUCHED. Empty-safe: never NaN,
 *  never Infinity, same discipline.
 *
 *  Why a separate population: `opacityMin`/`opacityMax` are statistics over all
 *  26-50 mounted instances, of which only a handful can ever fade, so neither
 *  carries information about the faders. Every disputed inference in this
 *  spec's history failed on that aggregation, not on missing instrumentation.
 *
 *  `goalBuckets` is further restricted to panels whose LAST classification edge
 *  was TRANSPARENT (`isTransparent` is written ONLY by the edge test), because
 *  a contract panel that has never edged still carries the spring's initial
 *  target and would otherwise swamp the histogram. Buckets are disjoint:
 *  |0.384 - 0.4| = 0.016 and |0.96 - 1.0| = 0.04, both > 2 * OPACITY_EPS. */
export function summarizeContract(samples: readonly PanelSample[]): {
  count: number;
  initMin: number;
  initMax: number;
  goalBuckets: string;
  atOne: number;
} {
  const c = samples.filter((s) => s.contract);
  const bound = c.map((s) => s.initOpacity).filter((v) => v >= 0);
  const near = (a: number, b: number): boolean => Math.abs(a - b) < OPACITY_EPS;
  const t = c.filter((s) => s.isTransparent);
  const n384 = t.filter((s) => near(s.goal, WALKTHROUGH_OPACITY)).length;
  const n40 = t.filter((s) => near(s.goal, WALKTHROUGH_OPACITY_FACTOR)).length;
  const n96 = t.filter((s) => near(s.goal, CABINET_BASE_OPACITY)).length;
  const n1 = t.filter((s) => near(s.goal, 1)).length;
  return {
    count: c.length,
    initMin: bound.length ? Math.min(...bound) : 0,
    initMax: bound.length ? Math.max(...bound) : 0,
    goalBuckets: `${n384}/${n40}/${n96}/${n1}/${t.length - n384 - n40 - n96 - n1}`,
    atOne: c.filter((s) => s.peak >= AT_ONE_MIN).length,
  };
}

/** One machine-readable line, same grammar as formatPoseRestoreMarker: no
 *  newline, `key=value` space-separated, no spaces inside a value, floats at
 *  4dp, an empty field as `-`. `at` is the capture point ("F0" | "B1" | "C1" |
 *  "Fin" | "exit" | "F1" | "F2" | "orbit"). `at` is a free string field, so
 *  Sprint 3 adding "exit" is NOT a grammar change and does not bump the
 *  version. LOAD-BEARING — Sprint 3 parses it. */
export function formatTransparencyMarker(fields: {
  spec: string;
  leg: string;
  at: string;
  handlePresent: boolean;
  armed: boolean;
  version: string;
  renders: number;
  glFrames: number;
  samples: readonly PanelSample[];
}): string {
  const s = summarizePanels(fields.samples);
  const c = summarizeContract(fields.samples);
  return (
    `${TRANSPARENCY_STATE_MARKER} spec=${fields.spec} leg=${fields.leg} ` +
    `at=${fields.at} handle=${fields.handlePresent} armed=${fields.armed} ` +
    `version=${fields.version} renders=${fields.renders} ` +
    `glFrames=${fields.glFrames} panels=${s.count} ` +
    `opacity=${s.opacityMin.toFixed(4)}/${s.opacityMax.toFixed(4)} ` +
    `at384=${s.atWalkthroughOpacity} isTransparent=${s.isTransparentTrue} ` +
    `shouldBe=${s.shouldBeTransparentTrue} ` +
    `horiz=${s.horizontals || "-"} vert=${s.verticals || "-"}` +
    // EBATT-385 census. APPENDED at the very end, never reordered, so every
    // existing grep and the Sprint-3 parser keep working unchanged. Read
    // `cinit` FIRST: it separates a corrupted goal on a healthy bind
    // (initMax 0.9600) from a bad bind (1.0000); `cgoalT` is the goal
    // histogram over the transparent-classified contract panels; `cpeak1`
    // counts panels ever driven to 1.0.
    ` cn=${c.count}` +
    ` cinit=${c.initMin.toFixed(4)}/${c.initMax.toFixed(4)}` +
    ` cgoalT=${c.goalBuckets}` +
    ` cpeak1=${c.atOne}`
  );
}
