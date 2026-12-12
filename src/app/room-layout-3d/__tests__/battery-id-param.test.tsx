// @vitest-environment jsdom
/**
 * EBATT-635 Sprint 2 — spec §5 S2 cases 3–8: the URL `batteryId` catalogue lookup (use-battery-id-param.ts).
 * fetch is injected (fetchCatalogBattery) or stubbed globally (the hook); no timers.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";

import type { ProjectContext } from "@/lib/project-context/types";
import { INITIAL_FORM, type FormState } from "../DesignFormPanel";
import {
  batteryIdParam,
  catalogBatteryFields,
  fetchCatalogBattery,
  useBatteryIdParam,
  type CatalogBatteryIdentity,
} from "../use-battery-id-param";

const BATTERY = { model_name: "M", manufacturer: "Mf", nominal_voltage: 12, chemistry: "VRLA" };
const IDENTITY: CatalogBatteryIdentity = { batteryId: "42", model: "M", manufacturer: "Mf", nominalVoltageV: 12, chemistry: "VRLA" };
const PROJECT = { id: "p1" } as unknown as ProjectContext;

function respond(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

// Required: use3DHydration-battery-apply.test.tsx's null-project case asserts setForm is never called, so no
// query string may outlive a case here.
afterEach(() => {
  window.history.replaceState({}, "", "/");
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("batteryIdParam (case 3)", () => {
  it.each([
    ["batteryId=42", "42"],
    ["batteryId=0", null],
    ["batteryId=-1", null],
    ["batteryId=4.2", null],
    ["batteryId=abc", null],
    ["batteryId=12345678901", null],
    ["systemVoltage=48", null],
  ])("should return %s → %s", (query, expected) => {
    expect(batteryIdParam(new URLSearchParams(query))).toBe(expected);
  });
});

describe("fetchCatalogBattery (case 4)", () => {
  it("should return the identity when the route answers 200 with a well-formed body", async () => {
    const fetchImpl = vi.fn(async () => respond({ success: true, result: { battery: BATTERY } }));
    expect(await fetchCatalogBattery("42", fetchImpl)).toEqual(IDENTITY);
    expect(fetchImpl).toHaveBeenCalledWith(
      "/api/v1/batteries/42",
      expect.objectContaining({ credentials: "same-origin", cache: "no-store" }),
    );
  });

  it.each<[string, Record<string, unknown>]>([
    ["no chemistry key", { model_name: "M", manufacturer: "Mf", nominal_voltage: 12 }],
    ["an empty chemistry", { model_name: "M", manufacturer: "Mf", nominal_voltage: 12, chemistry: "" }],
    ["a non-string chemistry", { model_name: "M", manufacturer: "Mf", nominal_voltage: 12, chemistry: 42 }],
  ])("should return the identity with chemistry null for %s (EBATT-820 T3)", async (_label, battery) => {
    const fetchImpl = vi.fn(async () => respond({ success: true, result: { battery } }));
    expect(await fetchCatalogBattery("42", fetchImpl)).toEqual({ ...IDENTITY, chemistry: null });
  });

  it.each<[string, () => Promise<Response>]>([
    ["401", async () => respond({ success: false }, 401)],
    ["404", async () => respond({ success: false }, 404)],
    ["success: false", async () => respond({ success: false, result: { battery: BATTERY } })],
    ["a missing model_name", async () => respond({ success: true, result: { battery: { ...BATTERY, model_name: undefined } } })],
    ["nominal_voltage 0", async () => respond({ success: true, result: { battery: { ...BATTERY, nominal_voltage: 0 } } })],
    ["a rejected fetch", async () => { throw new TypeError("network"); }],
  ])("should return null when the lookup gives %s", async (_label, impl) => {
    expect(await fetchCatalogBattery("42", vi.fn(impl))).toBeNull();
  });
});

describe("catalogBatteryFields (case 5)", () => {
  const catalogued = {
    batteryNominalVoltage: "12",
    batteryVoltageSource: { kind: "catalog", catalogV: 12 },
    batteryId: "42",
    batteryModel: "M",
    batteryManufacturer: "Mf",
    batteryChemistry: "VRLA",
  };

  it.each<[string, FormState]>([
    ["a derived block voltage (108 V / 18)", {
      ...INITIAL_FORM,
      batteryNominalVoltage: "6",
      batteryVoltageSource: { kind: "derived", systemVoltageV: 108, blockCount: 18 },
    }],
    ["no voltage source", INITIAL_FORM],
  ])("should set the catalogue voltage and identity when the form has %s", (_label, prev) => {
    expect(catalogBatteryFields(prev, IDENTITY)).toMatchObject(catalogued);
  });

  it("should keep the form whole when another catalogue source already set the battery", () => {
    const prev: FormState = { ...INITIAL_FORM, batteryVoltageSource: { kind: "catalog", catalogV: 2 } };
    expect(catalogBatteryFields(prev, IDENTITY)).toBe(prev);
  });
});

describe("useBatteryIdParam (cases 6–8)", () => {
  function deferredFetch(): { fetchMock: ReturnType<typeof vi.fn>; resolve: (r: Response) => void } {
    let resolve: (r: Response) => void = () => undefined;
    const fetchMock = vi.fn(() => new Promise<Response>((r) => { resolve = r; }));
    vi.stubGlobal("fetch", fetchMock);
    return { fetchMock, resolve: (r) => resolve(r) };
  }

  it.each<[string, ProjectContext | null, string]>([
    ["a project is loaded", PROJECT, "?batteryId=42"],
    ["the URL has no batteryId", null, "?systemVoltage=108&batteryCount=18"],
  ])("should not fetch when %s", (_label, project, query) => {
    window.history.replaceState({}, "", `/design-studio${query}`);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    renderHook(() => useBatteryIdParam(project, vi.fn()));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("should apply the catalogue battery once when the URL names one", async () => {
    window.history.replaceState({}, "", "/design-studio?batteryId=42");
    vi.stubGlobal("fetch", vi.fn(async () => respond({ success: true, result: { battery: BATTERY } })));
    const setForm = vi.fn();
    renderHook(() => useBatteryIdParam(null, setForm));
    await waitFor(() => expect(setForm).toHaveBeenCalledTimes(1));
    const updater = setForm.mock.calls[0][0] as (prev: FormState) => FormState;
    expect(updater(INITIAL_FORM).batteryModel).toBe("M");
  });

  it("should drop the result when the hook unmounts before the fetch resolves", async () => {
    window.history.replaceState({}, "", "/design-studio?batteryId=42");
    const { fetchMock, resolve } = deferredFetch();
    const setForm = vi.fn();
    const { unmount } = renderHook(() => useBatteryIdParam(null, setForm));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    unmount();
    await act(async () => { resolve(respond({ success: true, result: { battery: BATTERY } })); });
    expect(setForm).not.toHaveBeenCalled();
  });

  it("should drop the result when a project arrives before the fetch resolves", async () => {
    window.history.replaceState({}, "", "/design-studio?batteryId=42");
    const { fetchMock, resolve } = deferredFetch();
    const setForm = vi.fn();
    const { rerender } = renderHook(
      ({ project }: { project: ProjectContext | null }) => useBatteryIdParam(project, setForm),
      { initialProps: { project: null as ProjectContext | null } },
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    rerender({ project: PROJECT });
    await act(async () => { resolve(respond({ success: true, result: { battery: BATTERY } })); });
    expect(setForm).not.toHaveBeenCalled();
  });
});
