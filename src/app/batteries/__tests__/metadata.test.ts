// @vitest-environment jsdom
/**
 * EBATT-992 Sprint 3 — the /batteries page metadata no longer names NiCd.
 * The metadata object is the user-facing claim in the served <head>; the page
 * itself renders only its loading skeleton on the server.
 */
import { describe, it, expect, vi } from "vitest";
import type { Metadata } from "next";

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ host: "ebatt.ai" }) }));

import { generateMetadata } from "@/app/batteries/page";

const FIELDS = ["title", "description", "openGraph.description"] as const;
type Field = (typeof FIELDS)[number];

async function readField(field: Field): Promise<string> {
  const metadata: Metadata = await generateMetadata();
  if (field === "title") return String(metadata.title);
  if (field === "description") return String(metadata.description);
  return String(metadata.openGraph?.description);
}

describe("/batteries metadata — no NiCd (EBATT-992)", () => {
  it("should declare the /batteries canonical and inherit the layout robots (EBATT-995)", async () => {
    const metadata = await generateMetadata();
    expect(metadata.alternates).toEqual({ canonical: "https://ebatt.ai/batteries" });
    expect(metadata.robots).toBeUndefined();
  });

  it.each(FIELDS)("should name VRLA, VLA and LiFePO4 in %s", async (field) => {
    const text = await readField(field);
    expect(text).toContain("VRLA");
    expect(text).toContain("VLA");
    expect(text).toContain("LiFePO4");
  });

  it.each(FIELDS)("should not name NiCd or Nickel-Cadmium in %s", async (field) => {
    const text = await readField(field);
    expect(text).not.toContain("NiCd");
    expect(text).not.toContain("Nickel-Cadmium");
  });
});
