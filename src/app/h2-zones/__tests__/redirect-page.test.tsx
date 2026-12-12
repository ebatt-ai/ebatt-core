/**
 * EBATT-255 Sprint 2 — /h2-zones flag-gated redirect.
 * Case 3 (flag true → redirects to /design-studio?...&panel=safety, projectId
 * preserved) plus the flag-false no-redirect guard. Same per-case module-flip
 * pattern as the room-layout redirect test.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const redirectMock = vi.fn();

type PageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

async function loadPage(
  flag: boolean,
): Promise<(props: PageProps) => Promise<React.ReactElement>> {
  vi.resetModules();
  vi.doMock("next/navigation", () => ({
    redirect: (url: string) => redirectMock(url),
  }));
  vi.doMock("@/lib/config", () => ({
    LEGACY_2D_REDIRECTS_ENABLED: flag,
    config: {},
  }));
  vi.doMock("../H2ZonesClient", () => ({ default: () => null }));
  const mod = await import("../page");
  return mod.default as (props: PageProps) => Promise<React.ReactElement>;
}

beforeEach(() => {
  redirectMock.mockClear();
});

describe("H2ZonesPage redirect (EBATT-255 Sprint 2)", () => {
  it("flag false → returns an element, no redirect", async () => {
    const H2ZonesPage = await loadPage(false);
    const el = await H2ZonesPage({ searchParams: Promise.resolve({}) });
    expect(el).toBeTruthy();
    expect(redirectMock).not.toHaveBeenCalled();
  });

  it("case 3: flag true → redirects to /design-studio?...&panel=safety, preserves projectId", async () => {
    const H2ZonesPage = await loadPage(true);
    await H2ZonesPage({
      searchParams: Promise.resolve({ projectId: "proj-1" }),
    });

    expect(redirectMock).toHaveBeenCalledTimes(1);
    const url: string = redirectMock.mock.calls[0][0];
    expect(url.startsWith("/design-studio?")).toBe(true);
    const params = new URLSearchParams(url.split("?")[1]);
    expect(params.get("projectId")).toBe("proj-1");
    expect(params.get("panel")).toBe("safety");
    expect(params.has("view")).toBe(false);
  });
});
