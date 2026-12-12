// @vitest-environment jsdom
/**
 * EBATT-331 Sprint 2 (F-2) — async ProjectContext overwrite race-fix REGRESSION GUARD.
 *
 * The battery→studio reader effect writes batteryWidth/Depth/Height/NominalVoltage/
 * Count — the SAME form fields use3DHydration fills from a project's battery snapshot.
 * ProjectContextProvider hydrates `project` asynchronously (null → activate() fetch),
 * so on a fresh /design-studio arrival for a user with an active project the snapshot
 * lands in a LATER commit and would silently overwrite the explicit IEEE 485 handoff
 * (a correctness bug + claim↔effect-parity violation). The fire-once re-assert closes
 * that race. This test proves it WITHOUT a preview fixture (the e2e seed's project row
 * carries no battery snapshot, so a Playwright Assertion 3 cannot exercise the
 * collision — F-2 fallback), driving a REAL null→project transition via rerender under
 * act() — NOT a mock-flip (the EBATT-328 M1 false-green lesson).
 *
 * Heavy hooks + the WebGL canvas are stubbed (mirror studio-save-chip.test.tsx) so the
 * component mounts deterministically in jsdom. use3DHydration is stubbed with a
 * FAITHFUL COLLISION: it writes the project's battery-dim fields (+ a room dim) the
 * first time an async project resolves — the exact overwrite the re-assert must beat.
 * Because RoomLayout3DClient calls use3DHydration() BEFORE it declares the re-assert
 * effect, the mock's effect runs first in the null→project commit and the re-assert
 * (registered after) overrides it — the real component's load-bearing ordering.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, act } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { writeBatterySendPayload } from "@/lib/batteries/send-to-studio";

const projectCtxMock = vi.hoisted(() => ({
  value: {
    project: null as null | Record<string, unknown>,
    patchContext: vi.fn(),
    patchContextDebounced: vi.fn(),
    advanceStage: vi.fn(async () => {}),
    activate: vi.fn(async () => {}),
    listProjects: vi.fn(async () => [] as unknown[]),
    createProject: vi.fn(async () => ({ id: "new", name: "New" })),
  } as Record<string, unknown>,
}));

// The project's battery snapshot the COLLISION hydration writes — DELIBERATELY
// different from the handoff below, so the winner is observable.
const PROJECT_SNAPSHOT = vi.hoisted(() => ({
  widthMm: 999,
  depthMm: 888,
  heightMm: 777,
  nominalVoltageV: 12,
  count: 3,
  roomLengthM: 7,
}));

// EBATT-686 Sprint 4: the studio mounts StandardSystemMatchesCard for a design-mode project; keep
// its GET off this file's fetch stub.
vi.mock("@/lib/dc-systems/matches-client", () => ({
  fetchStandardSystemMatches: vi.fn(async () => ({
    ok: true,
    result: {
      projectId: "p", reason: "no_requirement", requirement: null,
      market: null, totalMatches: 0, matches: [],
    },
  })),
}));
vi.mock("@/hooks/useProjectContext", () => ({
  useProjectContext: () => projectCtxMock.value,
  useActiveProject: () => projectCtxMock.value.project,
}));

vi.mock("@/hooks/useWorkflowState", () => ({
  useWorkflowState: () => ({ state: null, reportResult: vi.fn() }),
}));

vi.mock("../useLayoutGeneration", () => ({
  useLayoutGeneration: () => ({
    result: null,
    selectedIndex: 0,
    loading: false,
    error: null,
    handleGenerate: vi.fn(),
    handleResyncTopology: vi.fn(),
    handleCandidateSwitch: vi.fn(),
  }),
}));

// COLLISION mock of use3DHydration: reproduces the REAL PC-effect (use3DHydration.ts
// L52/L83–90) that writes the SAME battery-dim form fields (+ a room dim) from a
// project's snapshot the first time an async project resolves. Registered when
// use3DHydration(...) is called at RoomLayout3DClient L294 — BEFORE the fire-once
// re-assert (declared after) — so it runs first in the null→project commit.
vi.mock("../use3DHydration", async () => {
  const react = await import("react");
  return {
    use3DHydration: ({
      project,
      setForm,
    }: {
      project: unknown;
      setForm: (u: (prev: Record<string, string>) => Record<string, string>) => void;
    }) => {
      const done = react.useRef(false);
      react.useEffect(() => {
        if (!project || done.current) return;
        done.current = true;
        const s = PROJECT_SNAPSHOT;
        setForm((prev) => ({
          ...prev,
          roomLength: String(s.roomLengthM),
          batteryWidth: String(s.widthMm),
          batteryDepth: String(s.depthMm),
          batteryHeight: String(s.heightMm),
          batteryNominalVoltage: String(s.nominalVoltageV),
          batteryCount: String(s.count),
        }));
      }, [project, setForm]);
    },
  };
});

vi.mock("@/components/3d/BatterySceneCanvas", () => ({ default: () => null }));
vi.mock("@/lib/wizard/recommendations", () => ({ getNextStepFor: () => null }));
vi.mock("@/components/projects/ProjectCreateModal", () => ({
  default: ({ open }: { open: boolean }) =>
    open ? <div data-testid="project-create-modal" /> : null,
}));

import RoomLayout3DClient from "../RoomLayout3DClient";

const HANDOFF = {
  battery: {
    model: "HANDOFF-9000",
    manufacturer: "Acme",
    chemistry: "VRLA",
    capacityAh: 100,
    widthMm: 111,
    depthMm: 222,
    heightMm: 333,
    nominalVoltageV: 2,
    count: 60,
  },
  systemVoltageV: 120,
};

/** DesignNumberField renders `<div><label>{label}</label><input/></div>` with no
 *  htmlFor/id (DesignFormPanel.tsx L683–694), so reach the input via the label's
 *  parent. Labels used here ("Battery Count", "Length (m)", "Nominal Block Voltage
 *  (V)") are each unique in the rendered form. */
function fieldInput(label: string): HTMLInputElement {
  const input = screen.getByText(label).parentElement?.querySelector("input");
  if (!input) throw new Error(`no input for label "${label}"`);
  return input as HTMLInputElement;
}

beforeEach(() => {
  projectCtxMock.value.project = null;
  sessionStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("EBATT-331 Sprint 2 — battery handoff survives async project hydration (F-2 race-fix guard)", () => {
  it("re-applies the IEEE 485 handoff battery-dim fields after a null→project hydration overwrite", async () => {
    // Seed the one-shot payload (the explicit handoff) before mount.
    expect(writeBatterySendPayload(HANDOFF)).toBe(true);

    const { rerender } = render(<RoomLayout3DClient />);

    // Mount commit (project null): the read-once reader applied the handoff and the
    // confirmation chip renders.
    expect(
      screen.getByText(
        `Battery from IEEE 485 sizing: ${HANDOFF.battery.model} · ${HANDOFF.battery.count} blocks`,
      ),
    ).toBeInTheDocument();
    expect(fieldInput("Battery Count").value).toBe(String(HANDOFF.battery.count)); // "60"

    // Async project resolves (null → project with a DIFFERENT battery snapshot).
    projectCtxMock.value.project = { id: "p1", name: "Alpha", stage: 5, cabinetPlacements: [] };
    await act(async () => {
      rerender(<RoomLayout3DClient />);
    });

    // The collision hydration DID fire (room length reflects the project snapshot) …
    expect(fieldInput("Length (m)").value).toBe(String(PROJECT_SNAPSHOT.roomLengthM)); // "7"
    // … but the fire-once re-assert overrode it on the battery-dim fields: the handoff
    // battery WINS. Without the fix, these would read the project snapshot ("3" / "12").
    expect(fieldInput("Battery Count").value).toBe(String(HANDOFF.battery.count)); // "60", not "3"
    expect(fieldInput("Nominal Block Voltage (V)").value).toBe(
      String(HANDOFF.battery.nominalVoltageV),
    ); // "2", not "12"
    // The chip still truthfully reflects the handoff (claim↔effect parity holds).
    expect(
      screen.getByText(
        `Battery from IEEE 485 sizing: ${HANDOFF.battery.model} · ${HANDOFF.battery.count} blocks`,
      ),
    ).toBeInTheDocument();
  });
});
