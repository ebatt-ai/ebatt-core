// @vitest-environment jsdom
/**
 * EBATT-311 Sprint 3 — useWalkthroughView enter/exit state machine (T1–T5).
 * Harness: renderHook + initialProps/rerender (the useLayoutGeneration-auto
 * idiom); origins seeded via initialProps, then rerendered to the post-enter
 * view state to prove exit restores from the SAVED ref, not current args.
 * Presets are the REAL objects via getPresetByName (identity-matched).
 */
import { describe, expect, it, vi, type Mock } from "vitest";
import { act, renderHook } from "@testing-library/react";

import { getPresetByName, type CameraPreset } from "@/lib/3d/camera-presets";

import { useWalkthroughView } from "../useWalkthroughView";

type HookArgs = Parameters<typeof useWalkthroughView>[0];

const asMock = (fn: unknown): Mock => fn as Mock;

function makeArgs(overrides: Partial<HookArgs> = {}): HookArgs {
  return { cameraType: "perspective", activePreset: null, setCameraType: vi.fn(), setActivePreset: vi.fn(), ...overrides };
}

function renderWalkthrough(args: HookArgs) {
  return renderHook((p: HookArgs) => useWalkthroughView(p), { initialProps: args });
}

/** Post-enter parent state: enter nulls the preset and forces perspective. */
function rerenderPostEnter(hook: ReturnType<typeof renderWalkthrough>, args: HookArgs): void {
  hook.rerender({ ...args, cameraType: "perspective", activePreset: null });
}

function clearSetters(args: HookArgs): void {
  asMock(args.setActivePreset).mockClear();
  asMock(args.setCameraType).mockClear();
}

describe("useWalkthroughView — EBATT-311 Sprint 3 enter/exit state machine", () => {
  it("T1: toggle from {perspective, preset: null} — active flips true, view resets, onBeforeEnter fires first", () => {
    const onBeforeEnter = vi.fn();
    const args = makeArgs({ onBeforeEnter });
    const hook = renderWalkthrough(args);
    expect(hook.result.current.walkthroughActive).toBe(false);

    act(() => hook.result.current.toggleWalkthrough());

    expect(hook.result.current.walkthroughActive).toBe(true);
    expect(args.setActivePreset).toHaveBeenCalledTimes(1);
    expect(args.setActivePreset).toHaveBeenCalledWith(null);
    expect(args.setCameraType).toHaveBeenCalledTimes(1);
    expect(args.setCameraType).toHaveBeenCalledWith("perspective");
    const enterOrder = onBeforeEnter.mock.invocationCallOrder[0];
    expect(enterOrder).toBeLessThan(asMock(args.setActivePreset).mock.invocationCallOrder[0]);
    expect(enterOrder).toBeLessThan(asMock(args.setCameraType).mock.invocationCallOrder[0]);
  });

  it("T2: exit from an orthographic preset origin (plan) restores the preset object and 'orthographic'", () => {
    const plan = getPresetByName("plan") as CameraPreset;
    const args = makeArgs({ cameraType: "orthographic", activePreset: plan });
    const hook = renderWalkthrough(args);
    act(() => hook.result.current.toggleWalkthrough());
    rerenderPostEnter(hook, args);
    clearSetters(args);

    act(() => hook.result.current.exitWalkthrough());

    expect(hook.result.current.walkthroughActive).toBe(false);
    expect(args.setActivePreset).toHaveBeenCalledTimes(1);
    expect(asMock(args.setActivePreset).mock.calls[0][0]).toBe(plan);
    expect(args.setCameraType).toHaveBeenCalledTimes(1);
    expect(args.setCameraType).toHaveBeenCalledWith("orthographic");
  });

  it("T3: exit from a perspective preset origin (isometric) restores the preset object and 'perspective'", () => {
    const isometric = getPresetByName("isometric") as CameraPreset;
    const args = makeArgs({ cameraType: "perspective", activePreset: isometric });
    const hook = renderWalkthrough(args);
    act(() => hook.result.current.toggleWalkthrough());
    rerenderPostEnter(hook, args);
    clearSetters(args);

    act(() => hook.result.current.exitWalkthrough());

    expect(hook.result.current.walkthroughActive).toBe(false);
    expect(args.setActivePreset).toHaveBeenCalledTimes(1);
    expect(asMock(args.setActivePreset).mock.calls[0][0]).toBe(isometric);
    expect(args.setCameraType).toHaveBeenCalledTimes(1);
    expect(args.setCameraType).toHaveBeenCalledWith("perspective");
  });

  it("T4: exitWalkthrough(false) flips inactive with ZERO restore setter calls (preset-override path)", () => {
    const plan = getPresetByName("plan") as CameraPreset;
    const args = makeArgs({ cameraType: "orthographic", activePreset: plan });
    const hook = renderWalkthrough(args);
    act(() => hook.result.current.toggleWalkthrough());
    rerenderPostEnter(hook, args);
    clearSetters(args);
    act(() => hook.result.current.exitWalkthrough(false));

    expect(hook.result.current.walkthroughActive).toBe(false);
    expect(args.setActivePreset).not.toHaveBeenCalled();
    expect(args.setCameraType).not.toHaveBeenCalled();
  });

  it("T5: toggle while active exits WITH restore; a second exit makes no further calls (saved ref cleared)", () => {
    const isometric = getPresetByName("isometric") as CameraPreset;
    const args = makeArgs({ cameraType: "perspective", activePreset: isometric });
    const hook = renderWalkthrough(args);
    act(() => hook.result.current.toggleWalkthrough());
    rerenderPostEnter(hook, args);
    clearSetters(args);
    act(() => hook.result.current.toggleWalkthrough());

    expect(hook.result.current.walkthroughActive).toBe(false);
    expect(args.setActivePreset).toHaveBeenCalledTimes(1);
    expect(asMock(args.setActivePreset).mock.calls[0][0]).toBe(isometric);
    expect(args.setCameraType).toHaveBeenCalledTimes(1);
    expect(args.setCameraType).toHaveBeenCalledWith("perspective");

    clearSetters(args);
    act(() => hook.result.current.exitWalkthrough());

    expect(hook.result.current.walkthroughActive).toBe(false);
    expect(args.setActivePreset).not.toHaveBeenCalled();
    expect(args.setCameraType).not.toHaveBeenCalled();
  });
});
