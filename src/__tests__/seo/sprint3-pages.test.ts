// @vitest-environment jsdom
/**
 * EBATT-995 Sprint 3 — the five converted pages with no page-level metadata test:
 * /battery-search, /batteries/[id], /contact, /acknowledgments and /offline.
 *
 * Only generateMetadata runs; the client trees are stubbed so importing a page reaches no binding.
 * With no __cloudflare-context__ the real getRequestTenantBrand returns DEFAULT_TENANT_BRAND, so
 * the helper emits DEFAULT_ORIGIN.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ host: "ebatt.ai" }),
  cookies: async () => ({ get: () => undefined }),
}));

vi.mock("@/app/battery-search/BatterySearchClient", () => ({ default: () => null }));
vi.mock("@/components/batteries/BatteryDetailClient", () => ({ default: () => null }));
vi.mock("@/components/contact/ContactPageClient", () => ({ ContactPageClient: () => null }));
vi.mock("@/components/offline/OfflineFallback", () => ({ default: () => null }));

import { generateMetadata as batterySearchMetadata } from "@/app/battery-search/page";
import { generateMetadata as batteryDetailMetadata } from "@/app/batteries/[id]/page";
import { generateMetadata as contactMetadata } from "@/app/contact/page";
import { generateMetadata as acknowledgmentsMetadata } from "@/app/acknowledgments/page";
import { generateMetadata as offlineMetadata } from "@/app/offline/page";

const DESCRIPTION =
  "Find the right battery for your application with context-aware search and scoring.";

describe("/battery-search metadata (EBATT-995)", () => {
  it("should canonicalise the page on the default host and keep its title and description", async () => {
    const metadata = await batterySearchMetadata();
    expect(metadata.alternates).toEqual({ canonical: "https://ebatt.ai/battery-search" });
    expect(metadata.title).toBe("Battery Search | eBatt.ai");
    expect(metadata.description).toBe(DESCRIPTION);
    expect(metadata.robots).toBeUndefined();
  });
});

describe("/batteries/[id] metadata (EBATT-995 placeholder)", () => {
  it("should be noindex, nofollow with no canonical", async () => {
    const metadata = await batteryDetailMetadata();
    expect(metadata.robots).toEqual({ index: false, follow: false });
    expect(metadata.alternates).toBeUndefined();
  });
});

describe("/contact metadata (EBATT-995)", () => {
  it("should canonicalise the page and keep its title and openGraph url", async () => {
    const metadata = await contactMetadata();
    expect(metadata.alternates).toEqual({ canonical: "https://ebatt.ai/contact" });
    expect(metadata.title).toBe("Contact eBatt.ai — Battery Engineering Support");
    expect(metadata.openGraph?.url).toBe("https://ebatt.ai/contact");
  });
});

describe("/acknowledgments metadata (EBATT-995)", () => {
  it("should keep eBatt's canonical on a company page and its title", async () => {
    const metadata = await acknowledgmentsMetadata();
    expect(metadata.alternates).toEqual({ canonical: "https://ebatt.ai/acknowledgments" });
    expect(metadata.title).toBe("Acknowledgments — eBatt.ai");
    expect(metadata.robots).toBeUndefined();
  });
});

describe("/offline metadata (EBATT-995)", () => {
  it("should be noindex, nofollow with no canonical and its existing title", async () => {
    const metadata = await offlineMetadata();
    expect(metadata.robots).toEqual({ index: false, follow: false });
    expect(metadata.alternates).toBeUndefined();
    expect(metadata.title).toBe("Offline — eBatt.ai");
  });
});
