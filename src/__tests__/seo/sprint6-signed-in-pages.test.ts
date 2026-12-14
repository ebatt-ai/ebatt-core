// @vitest-environment jsdom
/**
 * EBATT-995 Sprint 6: the six signed-in pages with no existing importer test return the helper's
 * noindex rule and keep their titles (or inherit the layout title unchanged).
 */
import { describe, expect, it, vi } from "vitest";
import type { Metadata } from "next";

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ cookies: vi.fn(), headers: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn(), notFound: vi.fn() }));
vi.mock("@/app/expert-queue/ExpertQueueClient", () => ({ default: () => null }));
vi.mock("@/app/projects/ProjectLibraryClient", () => ({ default: () => null }));
vi.mock("@/app/projects/new/ProjectCreatePageClient", () => ({ default: () => null }));
vi.mock("@/app/design-packages/[packageId]/DesignPackageDetailClient", () => ({ default: () => null }));
vi.mock("@/components/purchase/CreditsSuccessContent", () => ({ default: () => null }));

import { generateMetadata as expertQueue } from "@/app/expert-queue/page";
import { generateMetadata as projects } from "@/app/projects/page";
import { generateMetadata as projectNew } from "@/app/projects/new/page";
import { generateMetadata as designPackage } from "@/app/design-packages/[packageId]/page";
import { generateMetadata as purchaseCancel } from "@/app/purchase/cancel/page";
import { generateMetadata as creditsSuccess } from "@/app/purchase/credits-success/page";

const NOINDEX: Metadata["robots"] = { index: false, follow: false };

interface PageCase {
  name: string;
  load: () => Promise<Metadata>;
  title: string | undefined;
  description: string | undefined;
}

const CASES: readonly PageCase[] = [
  { name: "/expert-queue", load: expertQueue, title: "Expert Queue | eBatt.ai", description: "Consultant dashboard." },
  { name: "/projects", load: projects, title: undefined, description: undefined },
  { name: "/projects/new", load: projectNew, title: undefined, description: undefined },
  { name: "/design-packages/[packageId]", load: designPackage, title: "Design Package | eBatt.ai",
    description: "Design document package detail — download and refresh generated reports." },
  { name: "/purchase/cancel", load: purchaseCancel, title: "Payment Cancelled | eBatt.ai",
    description: "Your payment was cancelled. No charge was made." },
  { name: "/purchase/credits-success", load: creditsSuccess, title: undefined, description: undefined },
];

describe.each(CASES)("$name generateMetadata (EBATT-995 Sprint 6)", (page) => {
  it("should declare noindex/nofollow, no canonical and the unchanged title", async () => {
    const metadata = await page.load();
    expect(metadata.robots).toEqual(NOINDEX);
    expect(metadata.alternates).toBeUndefined();
    expect(metadata.title).toBe(page.title);
    expect(metadata.description).toBe(page.description);
  });
});
