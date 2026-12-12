/**
 * EBATT-715 A1 (C2) — the movement probe's fingerprint projection
 * (`scripts/verify-ebatt-527-movement-replay-runtime.ts`). RA-3 scopes its comparison to the
 * payload keys the reference engine itself produces (EBATT-715 added `review_status` /
 * `rating_basis` after `REFERENCE_STAGE`); RA-1 keeps the whole-payload comparison. Pure:
 * importing the probe runs nothing (its `main()` is argv-guarded).
 */
import { describe, it, expect } from "vitest";
import {
  batteryKeysOf, fingerprint, firstDiff,
} from "../../../scripts/verify-ebatt-527-movement-replay-runtime";

type Obj = Record<string, unknown>;
const battery = (o: Obj = {}): Obj => ({
  id: 1, manufacturer: "Acme", model_name: "M-1", nominal_capacity_ah: 150, ...o,
});
const entry = (b: Obj, composite = 90): Obj => ({
  battery: b, score: { composite }, configuration: {}, reasoning: "r", source: "catalog",
});
const result = (o: Obj = {}): Obj => ({
  recommendation: null, alternatives: [], excluded: [], metadata: {}, ...o,
});

/** The two post-REFERENCE_STAGE keys EBATT-715 adds, present on the edge only. */
const EDGE_EXTRA = { review_status: "unreviewed", rating_basis: null };

describe("EBATT-527 movement probe fingerprint projection (EBATT-715 A1)", () => {
  it("1. without a key set a ranked review_status difference is unequal — whole-payload RA-1 intact", () => {
    const edge = result({ recommendation: entry(battery(EDGE_EXTRA)) });
    const replay = result({ recommendation: entry(battery()) });
    const d = firstDiff(fingerprint(edge), fingerprint(replay));
    expect(d).toContain("$.ranked.0.battery.review_status");
    expect(d).toContain('edge "unreviewed" vs replay undefined');
  });

  it("2. with the reference's own key set the payloads compare equal, keeping every reference key", () => {
    const edge = result({ recommendation: entry(battery(EDGE_EXTRA)) });
    const reference = result({ recommendation: entry(battery()) });
    const keys = batteryKeysOf(reference);
    expect(keys.has("review_status")).toBe(false);
    expect(keys.has("rating_basis")).toBe(false);
    expect(firstDiff(fingerprint(edge, keys), fingerprint(reference, keys))).toBeNull();
    const projected = (fingerprint(edge, keys) as { ranked: { battery: Obj }[] }).ranked[0].battery;
    expect(Object.keys(projected).sort()).toEqual([...keys].sort());
    expect(projected.nominal_capacity_ah).toBe(150);
  });

  it("3. a difference in a shared field — battery payload or score — is unequal under the projection", () => {
    const keys = batteryKeysOf(result({ recommendation: entry(battery()) }));
    const base = result({ recommendation: entry(battery()) });
    const capacity = result({ recommendation: entry(battery({ nominal_capacity_ah: 151 })) });
    expect(firstDiff(fingerprint(base, keys), fingerprint(capacity, keys)))
      .toContain("$.ranked.0.battery.nominal_capacity_ah");
    const scored = result({ recommendation: entry(battery(), 91) });
    expect(firstDiff(fingerprint(base, keys), fingerprint(scored, keys))).toContain("$.ranked.0.score.composite");
  });

  it("4. a rank-order change and an excluded change are unequal under the projection", () => {
    const a = entry(battery({ id: 1 }));
    const b = entry(battery({ id: 2 }));
    const keys = batteryKeysOf(result({ recommendation: a, alternatives: [b] }));
    const ordered = result({ recommendation: a, alternatives: [b] });
    const swapped = result({ recommendation: b, alternatives: [a] });
    expect(firstDiff(fingerprint(ordered, keys), fingerprint(swapped, keys))).toContain("$.ranked.0.battery.id");

    const excluded = (batteryId: number): Obj => ({ batteryId, cause: "capacity", reason: "r", basis: null });
    const x = result({ recommendation: a, excluded: [excluded(1)] });
    const y = result({ recommendation: a, excluded: [excluded(2)] });
    expect(firstDiff(fingerprint(x, keys), fingerprint(y, keys))).toContain("$.excluded.0.batteryId");
  });

  it("5. no ranked entry yields an empty key set, and an omitted set still sees a post-stage key", () => {
    const empty = result({ recommendation: null, alternatives: [] });
    expect(batteryKeysOf(empty).size).toBe(0);
    const edge = result({ recommendation: entry(battery(EDGE_EXTRA)) });
    const all = fingerprint(edge) as { ranked: { battery: Obj }[] };
    expect(all.ranked[0].battery).toHaveProperty("review_status", "unreviewed");
    expect(all.ranked[0].battery).toHaveProperty("rating_basis", null);
  });
});
