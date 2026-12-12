/**
 * EBATT-355 Sprint 1 — envelope-parity test for the Origin discriminator.
 *
 * The probe (`scripts/verify-expert-authz-origin.ts`) reads the layer that
 * produced a 403 out of `body.error.type`. That key path is written by
 * `apiError` (`src/lib/api/response.ts:83-97`). This test feeds the REAL
 * `apiError` output — parsed with a real `.json()`, not a hand-written literal
 * — into `classifyVerdict`, so the classifier and its producer cannot drift
 * apart silently. If the envelope shape ever moves, this test fails and names
 * the probe.
 *
 * It deliberately does NOT mock `next/server`: the point is parity with what
 * the route actually emits. It makes no network call — the probe's `argv[1]`
 * entrypoint guard keeps `main()` from firing on import.
 */
import { describe, expect, it } from "vitest";
import { apiError } from "@/lib/api/response";
import {
  buildLegs,
  classifyVerdict,
  resolveBaseUrl,
} from "../../../scripts/verify-expert-authz-origin";

/** The exact 403 the CORS branch produces (auth-middleware.ts:99-105 →
 *  expert-queue/route.ts:71-76). */
function corsBranch403(): Response {
  return apiError(
    "authentication_error",
    "Session authentication is only available from ebatt.ai. Use an API key for programmatic access.",
    { status: 403 },
  );
}

/** The exact 403 the expert-role gate produces (expert-queue/route.ts:78-85). */
function roleGate403(): Response {
  return apiError("authorization_error", "expert_role_required", {
    status: 403,
    details: { code: "expert_role_required" },
  });
}

describe("EBATT-355 classifyVerdict — parity with the real apiError envelope", () => {
  it("classifies the CORS branch 403 as CORS-ORIGIN ARTIFACT", async () => {
    const res = corsBranch403();
    expect(res.status).toBe(403);
    expect(classifyVerdict(await res.json())).toBe("CORS-ORIGIN ARTIFACT");
  });

  it("classifies the expert-role gate 403 as ROLE GATE", async () => {
    const res = roleGate403();
    expect(res.status).toBe(403);
    const body = (await res.json()) as {
      error: { details?: { code?: string } };
    };
    expect(body.error.details?.code).toBe("expert_role_required");
    expect(classifyVerdict(body)).toBe("ROLE GATE");
  });

  it("never classifies the two 403 producers the same way", async () => {
    const cors = classifyVerdict(await corsBranch403().json());
    const role = classifyVerdict(await roleGate403().json());
    expect(cors).not.toBe(role);
  });

  it.each([
    ["null body (transport failure / non-JSON response)", null],
    ["undefined body", undefined],
    ["empty object", {}],
    ["error present but type absent", { error: {} }],
    ["a success envelope", { success: true, result: {} }],
  ])(
    "reports INDETERMINATE rather than a false verdict for %s",
    (_label, body) => {
      expect(classifyVerdict(body)).toBe("INDETERMINATE");
    },
  );
});

describe("EBATT-355 resolveBaseUrl — import safety", () => {
  // Regression guard: Vitest sets process.env.BASE_URL = "/" (Vite's `base`
  // config leaks into process.env). Feeding that to `new URL()` at module load
  // threw "Invalid URL" and made this very test file fail to import. The probe
  // must stay importable no matter what BASE_URL holds.
  it.each([
    ["Vitest's BASE_URL", "/"],
    ["empty string", ""],
    ["unset", undefined],
    ["a bare host with no scheme", "localhost:8788"],
  ])("falls back to the local preview default for %s", (_label, raw) => {
    expect(resolveBaseUrl(raw)).toBe("http://localhost:8788");
  });

  it("honours an absolute http(s) BASE_URL", () => {
    expect(resolveBaseUrl("http://127.0.0.1:9999")).toBe("http://127.0.0.1:9999");
    expect(resolveBaseUrl("https://preview.example.com")).toBe(
      "https://preview.example.com",
    );
  });

  it("derives the localhost leg's Origin from the resolved base URL", () => {
    const legs = buildLegs("http://127.0.0.1:9999");
    const localhostLeg = legs.find((l) => l.label === "origin-localhost");
    expect(localhostLeg?.origin).toBe("http://127.0.0.1:9999");
  });

  it("sends no Origin header on the control leg and expects 200", () => {
    const control = buildLegs("http://localhost:8788")[0];
    expect(control.label).toBe("no-origin");
    expect(control.origin).toBeUndefined();
    expect(control.expectStatus).toBe(200);
  });
});
