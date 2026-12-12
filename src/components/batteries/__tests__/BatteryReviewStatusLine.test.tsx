// @vitest-environment jsdom
/**
 * EBATT-719 Sprint 4 (spec §5 Sprint 4 cases 1-2): the `useBatteryReviewStatus` hook and the
 * `BatteryReviewStatusLine` component — loading, settled, id change with a stale answer dropped,
 * the wording taken from review-caveat.ts, and no request without a catalogue id.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import BatteryReviewStatusLine, { useBatteryReviewStatus } from "../BatteryReviewStatusLine";
import type { BatteryReviewState } from "@/lib/batteries/review-caveat";

const UNREVIEWED = "Battery data review status: unreviewed";
const VERIFIED = "Battery data review status: verified";
const NOT_AVAILABLE = "Battery data review status: not available";

/** The payload shape `fetchBatteryReviewStatus` reads. */
function answer(reviewStatus: string, status = 200): Response {
  return new Response(JSON.stringify({ success: true, result: { battery: { review_status: reviewStatus } } }), {
    status,
  });
}

/** Renders the hook's state as text: "loading" for undefined, "none" for null, else the state. */
function Probe({ batteryId }: { batteryId: unknown }): React.ReactElement {
  const state = useBatteryReviewStatus(batteryId);
  const shown: BatteryReviewState | "loading" | "none" = state === undefined ? "loading" : state === null ? "none" : state;
  return <span data-testid="probe">{shown}</span>;
}

const probe = (): HTMLElement => screen.getByTestId("probe");

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("useBatteryReviewStatus (EBATT-719 Sprint 4 case 1)", () => {
  it("should be undefined on the first render then the fetched state, from one request", async () => {
    const fetchMock = vi.fn(async () => answer("unreviewed"));
    vi.stubGlobal("fetch", fetchMock);
    render(<Probe batteryId="812" />);
    expect(probe()).toHaveTextContent("loading");
    await waitFor(() => expect(probe()).toHaveTextContent("unreviewed"));
    expect(probe()).not.toHaveTextContent("loading");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toBe("/api/v1/batteries/812");
  });

  it("should be null and make no request without a catalogue id", () => {
    const fetchMock = vi.fn(async () => answer("unreviewed"));
    vi.stubGlobal("fetch", fetchMock);
    for (const id of [undefined, null, "", "ub-1", "0"] as unknown[]) {
      const { unmount } = render(<Probe batteryId={id} />);
      expect(probe()).toHaveTextContent("none");
      unmount();
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("should refetch on an id change and keep the second answer when the first resolves later", async () => {
    const settle: Array<(body: Response) => void> = [];
    const fetchMock = vi.fn(
      () => new Promise<Response>((resolve) => { settle.push(resolve); }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const { rerender } = render(<Probe batteryId="812" />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    rerender(<Probe batteryId="813" />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(String((fetchMock.mock.calls[1] as unknown[])[0])).toBe("/api/v1/batteries/813");

    await act(async () => { settle[1](answer("verified")); });
    await waitFor(() => expect(probe()).toHaveTextContent("verified"));

    await act(async () => { settle[0](answer("unreviewed")); });
    expect(probe()).toHaveTextContent("verified");
  });
});

describe("BatteryReviewStatusLine (EBATT-719 Sprint 4 case 2)", () => {
  it("should render the surface line for a settled catalogue battery", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => answer("unreviewed")));
    render(<BatteryReviewStatusLine batteryId="812" />);
    const line = await screen.findByTestId("battery-review-status-line");
    expect(line.tagName).toBe("P");
    expect(line).toHaveTextContent(UNREVIEWED);
  });

  it("should render the verified line with no caveat sentence", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => answer("verified")));
    render(<BatteryReviewStatusLine batteryId="812" />);
    expect(await screen.findByTestId("battery-review-status-line")).toHaveTextContent(VERIFIED);
    expect(screen.queryByText(/verify against the manufacturer datasheet/)).toBeNull();
  });

  it("should render nothing without a catalogue id", () => {
    const fetchMock = vi.fn(async () => answer("unreviewed"));
    vi.stubGlobal("fetch", fetchMock);
    render(<BatteryReviewStatusLine batteryId="ub-1" />);
    expect(screen.queryByTestId("battery-review-status-line")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("should render 'not available' for a 404 and for a rejected fetch (fail closed)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 404 })));
    const first = render(<BatteryReviewStatusLine batteryId="812" />);
    expect(await screen.findByTestId("battery-review-status-line")).toHaveTextContent(NOT_AVAILABLE);
    first.unmount();

    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("network down"); }));
    render(<BatteryReviewStatusLine batteryId="813" />);
    expect(await screen.findByTestId("battery-review-status-line")).toHaveTextContent(NOT_AVAILABLE);
  });

  it("should render nothing while the read is deferred (D27)", async () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => {})));
    render(<BatteryReviewStatusLine batteryId="812" />);
    await act(async () => {});
    expect(screen.queryByTestId("battery-review-status-line")).toBeNull();
    expect(screen.queryByText(/Battery data review status/)).toBeNull();
  });
});
