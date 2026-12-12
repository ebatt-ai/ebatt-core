// @vitest-environment jsdom
/**
 * DISTSWUI (EBATT-631) Sprint 2, cases 1-13 (spec §5 S2): useStudioDistribution. Harness: renderHook + rerender for
 * project arrival; patchContextDebounced is a vi.fn() whose captured (wrapped) onSettled the test calls to settle a batch.
 */
import { describe, expect, it, vi } from "vitest";
import { act, renderHook, type RenderHookResult } from "@testing-library/react";

import { DEFAULT_CLEARANCES } from "@/lib/3d/cabinet-templates";
import { TWO_STRING_TWO_BUS as TWO } from "@/lib/distribution/fixtures/two-string-two-bus";
import { topologyDevices } from "@/lib/distribution/topology-bom";
import { addBus, addBusTie, STARTER_TOPOLOGY as STARTER } from "@/lib/distribution/topology-edit";
import type { ProjectContext, ProjectContextPatch } from "@/lib/project-context/types";
import { INITIAL_FORM, type FormState } from "../DesignFormPanel";
import { buildStudioSelection } from "../studio-selection";
import { carryDistribution, type StudioDistributionSource } from "../studio-selection-distribution";
import { useStudioDistribution, type StudioDistribution, type StudioDistributionArgs } from "../use-studio-distribution";

const build = (form: Partial<FormState> & StudioDistributionSource): unknown => buildStudioSelection({ ...INITIAL_FORM, ...form }, DEFAULT_CLEARANCES);
const [PLAIN, LAYOUT, OTHER] = [build({}), build({ cabinetMode: "custom" }), build({ designMode: "rack" })];
const [WITH_TWO, WITH_STARTER] = [build({ distribution: TWO }), build({ distribution: STARTER })];
/** The hook reads only studioSelection, so a partial project is cast. */
const projectWith = (studioSelection: unknown): ProjectContext => ({ id: "p1", studioSelection }) as unknown as ProjectContext;
/** A selection's JSON without its distribution key. */
const restOf = (sel: unknown): string => JSON.stringify({ ...(sel as Record<string, unknown>), distribution: undefined });
const topologyOf = (p: ProjectContextPatch): unknown => (p.studioSelection as Record<string, unknown>).distribution;

interface Harness {
  hook: RenderHookResult<StudioDistribution, StudioDistributionArgs>;
  props: StudioDistributionArgs;
  send: ReturnType<typeof vi.fn>;
  now: () => StudioDistribution;
  sent: (i: number) => ProjectContextPatch;
  settle: (i: number, ok: boolean) => void;
  run: (...fns: ((r: StudioDistribution) => void)[]) => void;
}

function setup(project: ProjectContext | null = null, hold: unknown = null): Harness {
  const send = vi.fn();
  const props: StudioDistributionArgs = { project, patchContextDebounced: send, holdRef: { current: hold } };
  const hook = renderHook((p: StudioDistributionArgs) => useStudioDistribution(p), { initialProps: props });
  const now = (): StudioDistribution => hook.result.current;
  return {
    hook, props, send, now,
    sent: (i) => send.mock.calls[i][0] as ProjectContextPatch,
    settle: (i, ok) => act(() => send.mock.calls[i][1](ok)),
    run: (...fns) => fns.forEach((fn) => act(() => fn(now()))),   // one act per step, so each sees the last render
  };
}

describe("EBATT-631 useStudioDistribution", () => {
  it("should hold no topology and carry patches unchanged before any edit (case 1)", () => {
    const r = setup().now();
    expect([r.draft, r.effective, r.issues, r.bomLines, r.saveState]).toEqual([null, null, {}, [], "idle"]);
    const p: ProjectContextPatch = { studioSelection: PLAIN };
    expect([r.carry(p) === p, r.carry(null)]).toEqual([true, null]);
    expect([PLAIN, LAYOUT, OTHER, WITH_TWO, WITH_STARTER]).not.toContain(null);
  });

  it("should draft the starter topology on start (case 2)", () => {
    const { now, run } = setup();
    run((r) => r.start());
    expect([now().draft, now().effective, now().issues]).toEqual([STARTER, STARTER, {}]);
  });

  it("should keep the last valid topology effective and carried while the draft is invalid (case 3)", () => {
    const { now, run, sent } = setup();
    run((r) => r.start(), (r) => r.edit(addBusTie(addBus(STARTER))));
    expect(Object.keys(now().issues)).toContain("busTie.device.model");
    expect(now().effective).toEqual(STARTER);
    run((r) => r.queue({ studioSelection: LAYOUT }));
    expect(topologyOf(sent(0))).toEqual(STARTER);
  });

  it("should make a valid edit effective with one BOM line per device (case 4)", () => {
    const { now, run } = setup();
    run((r) => r.edit(TWO));
    expect(now().effective).toEqual(TWO);
    expect([now().bomLines.length, topologyDevices(TWO).length]).toEqual([10, 10]);
  });

  it("should restore the stored topology once, for the first project seen (case 5)", () => {
    const { hook, props, now } = setup(projectWith(WITH_TWO));
    expect([now().draft, now().effective]).toEqual([TWO, TWO]);
    hook.rerender({ ...props, project: projectWith(WITH_STARTER) });
    expect(now().draft).toEqual(TWO);
  });

  it("should restore nothing when the hold is set as the first project arrives (case 6)", () => {
    const { hook, props, now } = setup(projectWith(WITH_TWO), { held: true });
    expect(now().draft).toBeNull();
    hook.rerender({ ...props, holdRef: { current: null }, project: projectWith(WITH_TWO) });
    expect(now().draft).toBeNull();
  });

  it("should keep a draft started before the first project arrives (case 7)", () => {
    const { hook, props, now, run } = setup();
    run((r) => r.start());
    hook.rerender({ ...props, project: projectWith(WITH_TWO) });
    expect(now().draft).toEqual(STARTER);
  });

  it("should queue the carried patch and forward the settle (case 8)", () => {
    const bare = setup();
    const plain: ProjectContextPatch = { studioSelection: PLAIN };
    bare.run((r) => r.queue(plain));
    expect(bare.sent(0)).toBe(plain);                      // no topology: the same object (S4's regression guard)
    const { run, sent, settle } = setup();
    const cb = vi.fn();
    run((r) => r.edit(TWO), (r) => r.queue(plain, cb));
    expect(sent(0)).toEqual(carryDistribution(plain, TWO));
    settle(0, true);
    expect(cb).toHaveBeenCalledWith(true);
  });

  it.each([["no-project", null], ["no-selection", projectWith(null)]] as const)(
    "should set %s and send nothing (cases 9-10)", (state, project) => {
      const { now, run, send } = setup(project);
      run((r) => r.edit(TWO), (r) => r.saveTopology());
      expect([now().saveState, send.mock.calls.length]).toEqual([state, 0]);
    });

  it("should save on the newest queued selection, saying saved or failed only after the settle (case 11)", () => {
    const { now, run, sent, settle } = setup(projectWith(PLAIN));
    run((r) => r.edit(TWO), (r) => r.queue({ studioSelection: LAYOUT }), (r) => r.edit(STARTER), (r) => r.saveTopology());
    expect(Object.keys(sent(1))).toEqual(["studioSelection"]);
    expect(restOf(sent(1).studioSelection)).toBe(restOf(sent(0).studioSelection));
    expect([topologyOf(sent(1)), now().saveState]).toEqual([STARTER, "saving"]);
    settle(1, true);
    expect(now().saveState).toBe("saved");
    run((r) => r.saveTopology());
    settle(2, false);
    expect(now().saveState).toBe("failed");
  });

  it("should save on the project's selection once the queued batch settles (case 12)", () => {
    const { hook, props, run, sent, settle } = setup(projectWith(PLAIN));
    run((r) => r.edit(TWO), (r) => r.queue({ studioSelection: LAYOUT }));
    settle(0, true);
    hook.rerender({ ...props, project: projectWith(OTHER) });
    run((r) => r.saveTopology());
    expect(restOf(sent(1).studioSelection)).toBe(restOf(OTHER));
    expect(restOf(OTHER)).not.toBe(restOf(LAYOUT));
  });

  it("should keep the newer queued selection when a coalesced earlier send settles (J3)", () => {
    const { run, sent, settle } = setup(projectWith(PLAIN));
    run((r) => r.edit(TWO), (r) => r.queue({ studioSelection: LAYOUT }), (r) => r.queue({ studioSelection: OTHER }));
    settle(0, true);
    run((r) => r.saveTopology());
    expect(restOf(sent(2).studioSelection)).toBe(restOf(OTHER));
  });

  it.each([["an edit", (r: StudioDistribution) => r.edit(STARTER)], ["a remove", (r: StudioDistribution) => r.remove()]] as const)(
    "should stay idle when %s lands between the save and its settle", (_name, change) => {
      const { now, run, settle } = setup(projectWith(PLAIN));
      run((r) => r.edit(TWO), (r) => r.saveTopology(), change);
      settle(0, true);
      expect(now().saveState).toBe("idle");
      settle(0, false);
      expect(now().saveState).toBe("idle");
    });

  it("should report only the newest save when an earlier save settles after a re-save", () => {
    const { now, run, settle } = setup(projectWith(PLAIN));
    run((r) => r.edit(TWO), (r) => r.saveTopology(), (r) => r.edit(STARTER), (r) => r.saveTopology());
    settle(0, true);
    expect(now().saveState).toBe("saving");
    settle(1, false);
    expect(now().saveState).toBe("failed");
  });

  it("should drop the key after remove and return a saved state to idle on edit (case 13)", () => {
    const { now, run, sent, settle } = setup(projectWith(WITH_TWO));
    run((r) => r.saveTopology());
    settle(0, true);
    expect(now().saveState).toBe("saved");
    run((r) => r.edit(STARTER));
    expect(now().saveState).toBe("idle");
    run((r) => r.remove(), (r) => r.queue({ studioSelection: WITH_TWO }));
    expect(now().effective).toBeNull();
    expect("distribution" in (sent(1).studioSelection as object)).toBe(false);
  });
});
