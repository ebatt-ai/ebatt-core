/**
 * EBATT-919 Sprint 1 — the pure `/features` resolver.
 *
 * Proves: `resolveFeature` maps a fixed, manual and switch-gated entry to the public six-state
 * vocabulary, picks `limitWhenOn` only when a gated entry is on, suppresses every action while an
 * entry is off, and maps each of the four switches to its own gate; `matchesStateFilter` treats
 * `live` as Live + Live by role and `all` as everything.
 * Does NOT prove: the copy, the page or the rendered tags (Sprints 2–4).
 */
import { describe, expect, it } from "vitest";
import {
  resolveFeature,
  matchesStateFilter,
  FEATURE_STATE_FILTERS,
  type FeatureStateFilter,
} from "@/lib/marketing/features/resolve";
import { FEATURE_STATES } from "@/lib/marketing/features/types";
import type {
  FeatureEntry,
  FeatureGate,
  FeatureSwitchValues,
} from "@/lib/marketing/features/types";

const ALL_OFF: FeatureSwitchValues = {
  engineeringCharge: false,
  letterOfIntent: false,
  vendorStatements: false,
  reviewedDesign: false,
};

function entry(overrides: Partial<FeatureEntry> = {}): FeatureEntry {
  return {
    id: "fixture",
    name: "Fixture",
    what: "What it does.",
    limit: "Its normal limit.",
    section: "size",
    access: "open",
    tryIt: null,
    action: "none",
    gate: null,
    checkedOn: "2026-12-07",
    ...overrides,
  };
}

const GATES: Array<{ gate: FeatureGate; key: keyof FeatureSwitchValues }> = [
  { gate: { kind: "siteSetting", key: "engineeringCharge" }, key: "engineeringCharge" },
  { gate: { kind: "env", fn: "isLetterOfIntentEnabled" }, key: "letterOfIntent" },
  { gate: { kind: "env", fn: "isVendorStatementsEnabled" }, key: "vendorStatements" },
  { gate: { kind: "env", fn: "getDesignReviewOffer" }, key: "reviewedDesign" },
];

describe("EBATT-919 — resolveFeature", () => {
  it("should resolve a fixed open try entry as live with no-account and its href", () => {
    const resolved = resolveFeature(
      entry({
        access: "open",
        action: "try",
        tryIt: { href: "/tools/ieee-485-battery-sizing" },
      }),
      ALL_OFF,
    );

    expect(resolved.state).toBe("live");
    expect(resolved.limit).toBe("Its normal limit.");
    expect(resolved.accessLabel).toBe("No account");
    expect(resolved.action).toEqual({ kind: "try", href: "/tools/ieee-485-battery-sizing" });
  });

  it("should label a fixed account entry with a free account", () => {
    const resolved = resolveFeature(
      entry({ access: "account", action: "try", tryIt: { href: "/projects" } }),
      ALL_OFF,
    );

    expect(resolved.state).toBe("live");
    expect(resolved.accessLabel).toBe("Free account");
  });

  it("should resolve a fixed role entry as role with no label and a demo to /contact by default", () => {
    const resolved = resolveFeature(entry({ access: "role", action: "demo" }), ALL_OFF);

    expect(resolved.state).toBe("role");
    expect(resolved.accessLabel).toBeNull();
    expect(resolved.action).toEqual({ kind: "demo", href: "/contact" });
  });

  it("should send a demo action to its actionHref when one is set", () => {
    const resolved = resolveFeature(
      entry({ access: "role", action: "demo", actionHref: "/commercial-licence" }),
      ALL_OFF,
    );

    expect(resolved.action).toEqual({ kind: "demo", href: "/commercial-licence" });
  });

  it("should resolve a manual request entry with a demo action", () => {
    const resolved = resolveFeature(
      entry({ access: "none", action: "demo", gate: { kind: "manual", state: "request" } }),
      ALL_OFF,
    );

    expect(resolved.state).toBe("request");
    expect(resolved.action).toEqual({ kind: "demo", href: "/contact" });
  });

  it("should resolve a manual building entry with no action", () => {
    const resolved = resolveFeature(
      entry({ access: "none", action: "none", gate: { kind: "manual", state: "building" } }),
      ALL_OFF,
    );

    expect(resolved.state).toBe("building");
    expect(resolved.action).toBeNull();
  });

  it("should resolve a manual not-built entry with an ask action", () => {
    const resolved = resolveFeature(
      entry({ access: "none", action: "ask", gate: { kind: "manual", state: "not-built" } }),
      ALL_OFF,
    );

    expect(resolved.state).toBe("not-built");
    expect(resolved.action).toEqual({ kind: "ask" });
  });

  it.each(GATES)("should resolve $gate.kind $key off with the normal limit and no action", ({ gate, key }) => {
    const resolved = resolveFeature(
      entry({
        access: "account",
        action: "try",
        tryIt: { href: "/quotes/new" },
        actionHref: "/commercial-licence",
        limitWhenOn: "Its limit once on.",
        gate,
      }),
      ALL_OFF,
    );

    expect(resolved.state).toBe("off");
    expect(resolved.limit).toBe("Its normal limit.");
    expect(resolved.action).toBeNull();

    const onlyThisOn: FeatureSwitchValues = { ...ALL_OFF, [key]: true };
    expect(
      resolveFeature(entry({ access: "account", limitWhenOn: "Its limit once on.", gate }), onlyThisOn)
        .state,
    ).toBe("live");

    for (const other of GATES.filter((candidate) => candidate.key !== key)) {
      const onlyOtherOn: FeatureSwitchValues = { ...ALL_OFF, [other.key]: true };
      expect(
        resolveFeature(
          entry({ access: "account", limitWhenOn: "Its limit once on.", gate }),
          onlyOtherOn,
        ).state,
      ).toBe("off");
    }
  });

  it("should resolve a switch-gated entry on as live with limitWhenOn", () => {
    const resolved = resolveFeature(
      entry({ access: "account", action: "demo", limitWhenOn: "Its limit once on.", gate: GATES[0].gate }),
      { ...ALL_OFF, engineeringCharge: true },
    );

    expect(resolved.state).toBe("live");
    expect(resolved.limit).toBe("Its limit once on.");
    expect(resolved.action).toEqual({ kind: "demo", href: "/contact" });
  });

  it("should resolve a role-access gated entry on as role with limitWhenOn", () => {
    const resolved = resolveFeature(
      entry({ access: "role", action: "demo", limitWhenOn: "Its limit once on.", gate: GATES[2].gate }),
      { ...ALL_OFF, vendorStatements: true },
    );

    expect(resolved.state).toBe("role");
    expect(resolved.limit).toBe("Its limit once on.");
  });
});

describe("EBATT-919 — matchesStateFilter", () => {
  it("should match every state for all", () => {
    for (const state of FEATURE_STATES) expect(matchesStateFilter(state, "all")).toBe(true);
  });

  it("should match live and role for live and nothing else", () => {
    for (const state of FEATURE_STATES) {
      const expected = state === "live" || state === "role";
      expect(matchesStateFilter(state, "live")).toBe(expected);
    }
  });

  it("should match exactly its own state for every other filter", () => {
    const specific = FEATURE_STATE_FILTERS.map((filter) => filter.value).filter(
      (value) => value !== "all" && value !== "live",
    ) as FeatureStateFilter[];

    for (const filter of specific) {
      for (const state of FEATURE_STATES) {
        expect(matchesStateFilter(state, filter)).toBe(state === filter);
      }
    }
  });
});
