/** EBATT-626 (ENCLRACK) Sprint 3: the "Separate open racks" sizing request — spec §5 Sprint 3 cases 19–23.
 *  `fetch` is stubbed with a RackConfigResult literal built from RACK_CONFIG plus a second frame's configuration. */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { RACK_CONFIG, RACK_FRAME } from "@/lib/3d/__tests__/fixtures/scene-golden-inputs";
import type { RackConfigResult } from "@/lib/calculations/shared/rack-config-types";
import { SIGN_IN_CTA } from "../generate-paths/generate-context";
import { RACK_FRAME_MISSING_ERROR, sizeSeparateRacks } from "../generate-paths/separate-racks-sizing";
import { buildRackOptimizeBody, formatPruneSummary, type ValidatedRackInputs } from "../rack-mode";

const fetchMock = vi.fn();
const respond = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const INPUTS: ValidatedRackInputs = {
  roomLength: 10, roomWidth: 8, roomHeight: 3, batteryWidthMm: 210, batteryDepthMm: 175, batteryHeightMm: 220,
  batteryCount: 110, batteryWeightKg: 25,
};
const FRAME2 = { ...RACK_FRAME, id: "frame-2", name: "Frame Two" };
const CONFIG2 = { ...RACK_CONFIG, id: "rack-config-2", frameId: "frame-2", frameName: "Frame Two" };
const RESULT: RackConfigResult = {
  candidates: [RACK_CONFIG, CONFIG2],
  stats: { framesConsidered: 2, framesFeasible: 2, pruned: { tier_ventilation: 1 } },
  requestedCount: 110,
};
const OK = (): Response => respond(200, { success: true, result: RESULT });
const form = (rackFrameId: string) => ({ sectorPreset: "balanced" as const, rackFrameId });
const size = (rackFrameId: string, frames = [RACK_FRAME, FRAME2]) =>
  sizeSeparateRacks(INPUTS, 48, form(rackFrameId), frames, new AbortController().signal);

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("sizeSeparateRacks — EBATT-626 (cases 19–23)", () => {
  it("should POST rack mode's body to the rack engine and place the top configuration (case 19)", async () => {
    fetchMock.mockResolvedValueOnce(OK());
    await expect(size("")).resolves.toEqual({ ok: true, set: { config: RACK_CONFIG, frame: RACK_FRAME } });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/v1/racks/optimize");
    expect(init).toMatchObject({ method: "POST", credentials: "same-origin" });
    expect(JSON.parse(init.body as string)).toEqual(buildRackOptimizeBody(INPUTS, 48, "balanced"));
  });

  it("should apply the rack family filter (case 20)", async () => {
    fetchMock.mockResolvedValueOnce(OK());
    const r = await size("frame-2");
    // The config crosses the JSON response (a copy); the frame is the caller's own catalogue row.
    expect(r.ok && r.set.config).toEqual(CONFIG2);
    expect(r.ok && r.set.frame).toBe(FRAME2);
  });

  it("should report the prune summary when no configuration matches the family (case 21)", async () => {
    fetchMock.mockResolvedValueOnce(OK());
    const error = "No feasible rack configuration — 2 feasible of 2 frames (tier_ventilation ×1)";
    expect(error).toBe(`No feasible rack configuration — ${formatPruneSummary(RESULT.stats)}`);
    await expect(size("no-such")).resolves.toEqual({ ok: false, error });
  });

  it("should report a frame missing from the catalogue with rack mode's literal (case 22)", async () => {
    fetchMock.mockResolvedValueOnce(OK());
    await expect(size("", [FRAME2])).resolves.toEqual({ ok: false, error: RACK_FRAME_MISSING_ERROR });
    const src = readFileSync(resolve(process.cwd(), "src/app/room-layout-3d/generate-paths/rack-generate.ts"), "utf8");
    expect(src).toContain(JSON.stringify(RACK_FRAME_MISSING_ERROR));
  });

  it("should return the sign-in error for a 401 (case 23)", async () => {
    fetchMock.mockResolvedValueOnce(respond(401, { success: false }));
    await expect(size("")).resolves.toEqual({ ok: false, error: "Sign in to generate a layout.", cta: SIGN_IN_CTA });
  });

  it.each([
    ["a 400 with an error message", 400, { success: false, error: { message: "x" } }, "x"],
    ["a 200 with success false", 200, { success: false }, "No layout result returned"],
    ["a 429 without the anonymous quota header", 429, { success: false }, "Request failed (429)"],
  ])("should throw for %s (case 23)", async (_label, status, body, message) => {
    fetchMock.mockResolvedValueOnce(respond(status, body));
    await expect(size("")).rejects.toThrow(message);
  });
});
