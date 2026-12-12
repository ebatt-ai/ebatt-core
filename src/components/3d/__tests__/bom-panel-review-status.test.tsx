// @vitest-environment jsdom
/**
 * EBATT-719 Sprint 4 (spec §5 Sprint 4 case 5): the studio BOM panel's battery review caveat —
 * the visible line under the table, the downloaded CSV and the copied text. Documents fail
 * closed (a CSV written while the read is in flight says "not available"); surfaces render
 * nothing until the read fails (D27/E12).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import BomPanel from "../BomPanel";
import { bomToCsv, generateBom } from "@/lib/3d/bom-generator";
import type { SceneData } from "@/lib/3d/scene-types";
import goldensJson from "@/lib/3d/__tests__/fixtures/scene-goldens.json";

const goldens = goldensJson as unknown as Record<string, { scene: SceneData }>;
const scene = goldens.rack.scene;

const CAVEAT = "Battery data review status: unreviewed - verify against the manufacturer datasheet";
const NOT_AVAILABLE = "Battery data review status: not available";
const CAVEAT_404 = `${NOT_AVAILABLE} - verify against the manufacturer datasheet`;
const MARKER = "Battery data review status";
const TESTID = "bom-battery-review-caveat";

let capturedBlob: Blob | null = null;

/** A payload `fetchBatteryReviewStatus` reads. */
function answer(reviewStatus: string, status = 200): Response {
  return new Response(JSON.stringify({ success: true, result: { battery: { review_status: reviewStatus } } }), {
    status,
  });
}

function stubFetch(reviewStatus: string, status = 200): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn(async () => answer(reviewStatus, status));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function batteryFetches(fetchMock: ReturnType<typeof vi.fn>): string[] {
  return (fetchMock.mock.calls as unknown as Array<[string]>)
    .map(([url]) => url)
    .filter((url) => url.startsWith("/api/v1/batteries/"));
}

/** Clicks CSV and returns the text of the blob handed to `URL.createObjectURL`. */
async function downloadCsv(): Promise<string> {
  capturedBlob = null;
  fireEvent.click(screen.getByTitle("Download CSV"));
  if (!capturedBlob) throw new Error("no blob was created");
  const blob: Blob = capturedBlob;
  if (typeof blob.text !== "function") throw new Error("blob.text is not a function");
  return blob.text();
}

/** Clicks Copy and returns the text handed to `navigator.clipboard.writeText`. */
function copyText(): string {
  const writeText = vi.fn();
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  fireEvent.click(screen.getByTitle("Copy to clipboard"));
  return String(writeText.mock.calls[0]?.[0]);
}

beforeEach(() => {
  capturedBlob = null;
  URL.createObjectURL = vi.fn((blob: Blob) => {
    capturedBlob = blob;
    return "blob:bom-review";
  }) as unknown as typeof URL.createObjectURL;
  URL.revokeObjectURL = vi.fn() as unknown as typeof URL.revokeObjectURL;
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete (URL as unknown as Record<string, unknown>).createObjectURL;
  delete (URL as unknown as Record<string, unknown>).revokeObjectURL;
});

describe("BomPanel battery review caveat (EBATT-719 Sprint 4 cases 13-19)", () => {
  it("should show the caveat under the table for an unreviewed catalogue battery, from one request", async () => {
    const fetchMock = stubFetch("unreviewed");
    render(<BomPanel sceneData={scene} batteryId="812" />);
    const caveat = await screen.findByTestId(TESTID);
    expect(caveat.tagName).toBe("P");
    expect(caveat).toHaveTextContent(CAVEAT);
    expect(batteryFetches(fetchMock)).toEqual(["/api/v1/batteries/812"]);
  });

  it("should end the downloaded CSV with a blank line and the caveat", async () => {
    stubFetch("unreviewed");
    render(<BomPanel sceneData={scene} batteryId="812" />);
    await screen.findByTestId(TESTID);
    const csv = await downloadCsv();
    expect(csv).toContain(CAVEAT);
    expect(csv.split("\n").slice(-2)).toEqual(["", CAVEAT]);
  });

  it("should append the caveat to the copied text the same way", async () => {
    stubFetch("unreviewed");
    render(<BomPanel sceneData={scene} batteryId="812" />);
    await screen.findByTestId(TESTID);
    const text = copyText();
    expect(text.split("\n").slice(-2)).toEqual(["", CAVEAT]);
  });

  it("should print no caveat anywhere when the battery is verified", async () => {
    stubFetch("verified");
    render(<BomPanel sceneData={scene} batteryId="812" />);
    await waitFor(() => expect(screen.queryByTestId(TESTID)).toBeNull());
    const csv = await downloadCsv();
    expect(csv).not.toContain(MARKER);
    expect(copyText()).not.toContain(MARKER);
  });

  it("should say 'not available' on the panel and in the CSV when the read is a 404", async () => {
    stubFetch("unreviewed", 404);
    render(<BomPanel sceneData={scene} batteryId="812" />);
    const caveat = await screen.findByTestId(TESTID);
    expect(caveat).toHaveTextContent(CAVEAT_404);
    expect(await downloadCsv()).toContain(CAVEAT_404);
  });

  it("should make no request, render no caveat and produce today's CSV without a batteryId", async () => {
    const fetchMock = stubFetch("unreviewed");
    render(<BomPanel sceneData={scene} />);
    expect(screen.queryByTestId(TESTID)).toBeNull();
    const csv = await downloadCsv();
    expect(csv).toBe(bomToCsv(generateBom(scene)));
    expect(csv).not.toContain(MARKER);
    expect(batteryFetches(fetchMock)).toEqual([]);
  });

  it("should write 'not available' into a CSV downloaded while the read is pending, with no on-screen caveat", async () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => {})));
    render(<BomPanel sceneData={scene} batteryId="812" />);
    expect(screen.queryByTestId(TESTID)).toBeNull();
    expect(await downloadCsv()).toContain(CAVEAT_404);
    expect(screen.queryByTestId(TESTID)).toBeNull();
  });
});
