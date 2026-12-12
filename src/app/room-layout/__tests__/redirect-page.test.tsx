/**
 * EBATT-255 Sprint 2 — /room-layout flag-gated redirect.
 * Cases 1 (flag false → renders client, no redirect) and 2 (flag true →
 * redirects to /design-studio?...&view=plan, projectId preserved).
 *
 * The flag is a module-level const, so we flip it per case with
 * vi.resetModules() + vi.doMock() + dynamic import (the plan's prescribed
 * pattern for module-const flags). The client and next/navigation are mocked
 * so importing the page does not pull the heavy client component graph or
 * throw the framework redirect signal.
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
  vi.doMock("../RoomLayoutClient", () => ({ default: () => null }));
  const mod = await import("../page");
  return mod.default as (props: PageProps) => Promise<React.ReactElement>;
}

beforeEach(() => {
  redirectMock.mockClear();
});

describe("RoomLayoutPage redirect (EBATT-255 Sprint 2)", () => {
  it("case 1: flag false → returns an element, no redirect", async () => {
    const RoomLayoutPage = await loadPage(false);
    const el = await RoomLayoutPage({ searchParams: Promise.resolve({}) });
    expect(el).toBeTruthy();
    expect(redirectMock).not.toHaveBeenCalled();
  });

  it("case 2: flag true → redirects to /design-studio?...&view=plan, preserves projectId", async () => {
    const RoomLayoutPage = await loadPage(true);
    await RoomLayoutPage({
      searchParams: Promise.resolve({ projectId: "proj-1" }),
    });

    expect(redirectMock).toHaveBeenCalledTimes(1);
    const url: string = redirectMock.mock.calls[0][0];
    expect(url.startsWith("/design-studio?")).toBe(true);
    const params = new URLSearchParams(url.split("?")[1]);
    expect(params.get("projectId")).toBe("proj-1");
    expect(params.get("view")).toBe("plan");
    expect(params.has("panel")).toBe(false);
  });
});
