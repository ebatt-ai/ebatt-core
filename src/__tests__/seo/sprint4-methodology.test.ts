// @vitest-environment jsdom
/**
 * EBATT-995 Sprint 4 — /methodology's metadata case (spec test 4's first half). It is the one
 * Sprint 4 company page with no page-level metadata test.
 *
 * Only generateMetadata runs. With no __cloudflare-context__ the real getRequestTenantBrand returns
 * DEFAULT_TENANT_BRAND, so the helper emits DEFAULT_ORIGIN.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ host: "ebatt.ai" }) }));

import { generateMetadata } from "@/app/methodology/page";

describe("/methodology metadata (EBATT-995)", () => {
  it("should keep its title, description and openGraph url and canonicalise on the eBatt host", async () => {
    const metadata = await generateMetadata();
    expect(metadata.title).toBe("Methodology — eBatt Atlas | eBatt.ai");
    expect(metadata.description).toBe(
      "How eBatt Atlas assesses battery manufacturers: the 6-component confidence model, weights, decay, evidence floors, Verified Vendor badge criteria, and the user-evidence gates now rolling out.",
    );
    expect(metadata.alternates).toEqual({ canonical: "https://ebatt.ai/methodology" });
    expect(metadata.robots).toBeUndefined();
    expect(metadata.openGraph?.url).toBe("https://ebatt.ai/methodology");
  });
});
