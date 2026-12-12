/**
 * EBATT-255 Sprint 1 — /room-layout-3d redirect + toQueryString param preservation.
 * Case 3 of the Sprint 1 test contract. We mock next/navigation's redirect to
 * capture the target URL rather than throwing the framework redirect signal.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const redirectMock = vi.fn();
vi.mock("next/navigation", () => ({
  redirect: (url: string) => redirectMock(url),
}));

import RoomLayout3DPage from "../page";

beforeEach(() => {
  redirectMock.mockClear();
});

describe("RoomLayout3DPage redirect (EBATT-255 Sprint 1)", () => {
  it("case 3: preserves projectId/intent, drops undefined, takes first of array values", async () => {
    await RoomLayout3DPage({
      searchParams: Promise.resolve({
        projectId: "proj-1",
        intent: "design-room",
        preset: ["plan", "front"],
        gone: undefined,
      }),
    });

    const url: string = redirectMock.mock.calls[0][0];
    expect(url.startsWith("/design-studio?")).toBe(true);

    const params = new URLSearchParams(url.split("?")[1]);
    expect(params.get("projectId")).toBe("proj-1");
    expect(params.get("intent")).toBe("design-room");
    expect(params.get("preset")).toBe("plan"); // first of the array
    expect(params.has("gone")).toBe(false); // undefined dropped
  });

  it("no params → bare /design-studio (no query string)", async () => {
    await RoomLayout3DPage({ searchParams: Promise.resolve({}) });
    expect(redirectMock.mock.calls[0][0]).toBe("/design-studio");
  });
});
