import { describe, it, expect } from "vitest";
import { formReducer, type DesignState, type FormHistory } from "@/lib/3d/form-reducer";
import { EMPTY_OVERRIDES, type PlacementOverrides } from "@/lib/3d/placement-overrides";
import { INITIAL_FORM, type FormState } from "@/app/room-layout-3d/DesignFormPanel";

function designState(form: FormState): DesignState {
  return { form, overrides: EMPTY_OVERRIDES };
}

function makeHistory(present: FormState, past: FormState[] = []): FormHistory {
  return { past: past.map(designState), present: designState(present) };
}

function withField(field: keyof FormState, value: string): FormState {
  return { ...INITIAL_FORM, [field]: value };
}

describe("formReducer", () => {
  it("SET pushes previous present to past and updates present", () => {
    const history = makeHistory(INITIAL_FORM);
    const next = withField("roomLength", "10");
    const result = formReducer(history, { type: "SET", state: next });

    expect(result.present.form).toBe(next);
    expect(result.past).toHaveLength(1);
    expect(result.past[0].form).toBe(INITIAL_FORM);
  });

  it("UNDO pops from past and restores as present", () => {
    const prev = withField("roomLength", "3");
    const current = withField("roomLength", "7");
    const history = makeHistory(current, [INITIAL_FORM, prev]);

    const result = formReducer(history, { type: "UNDO" });

    expect(result.present.form).toBe(prev);
    expect(result.past).toHaveLength(1);
    expect(result.past[0].form).toBe(INITIAL_FORM);
  });

  it("UNDO with empty past returns unchanged history", () => {
    const history = makeHistory(INITIAL_FORM);
    const result = formReducer(history, { type: "UNDO" });

    expect(result).toBe(history);
  });

  it("history caps at 50 entries", () => {
    let history = makeHistory(INITIAL_FORM);
    for (let i = 0; i < 52; i++) {
      history = formReducer(history, { type: "SET", state: withField("roomLength", String(i)) });
    }

    expect(history.past).toHaveLength(50);
    // 52 SETs: present at end is rl("51"), past is rl("1")..rl("50")
    expect(history.past[0].form.roomLength).toBe("1");
  });

  it("SET_FN resolves updater against current present (not stale closure)", () => {
    const history = makeHistory(INITIAL_FORM);

    // Simulate two sequential SET_FN dispatches — both should resolve against latest state
    const after1 = formReducer(history, {
      type: "SET_FN",
      updater: (prev) => ({ ...prev, terminalClearance: "300" }),
    });
    const after2 = formReducer(after1, {
      type: "SET_FN",
      updater: (prev) => ({ ...prev, clearancePreset: "custom" }),
    });

    // Both fields should be present — the second updater sees the first's result
    expect(after2.present.form.terminalClearance).toBe("300");
    expect(after2.present.form.clearancePreset).toBe("custom");
    expect(after2.past).toHaveLength(2);
  });

  it("SET_FN pushes previous present to past", () => {
    const history = makeHistory(INITIAL_FORM);
    const result = formReducer(history, {
      type: "SET_FN",
      updater: (prev) => ({ ...prev, roomLength: "15" }),
    });

    expect(result.present.form.roomLength).toBe("15");
    expect(result.past).toHaveLength(1);
    expect(result.past[0].form).toBe(INITIAL_FORM);
  });

  it("RESET clears past and sets new present", () => {
    const prev = withField("roomLength", "3");
    const history = makeHistory(withField("roomLength", "7"), [INITIAL_FORM, prev]);
    const resetState = withField("roomWidth", "99");

    const result = formReducer(history, { type: "RESET", state: resetState });

    expect(result.present.form).toBe(resetState);
    expect(result.past).toHaveLength(0);
  });

  it("T6: UNDO walks back chronologically across SET and SET_OVERRIDES", () => {
    const formA = withField("roomLength", "10");
    const oA: PlacementOverrides = { "rack-1": { x: 1, y: 1 } };
    let history = makeHistory(INITIAL_FORM);
    history = formReducer(history, { type: "SET", state: formA });
    history = formReducer(history, { type: "SET_OVERRIDES", overrides: oA });
    expect(history.present.form).toBe(formA);
    expect(history.present.overrides).toBe(oA);

    const undo1 = formReducer(history, { type: "UNDO" });
    expect(undo1.present.form).toBe(formA);
    expect(undo1.present.overrides).toBe(EMPTY_OVERRIDES);

    const undo2 = formReducer(undo1, { type: "UNDO" });
    expect(undo2.present.form).toBe(INITIAL_FORM);
    expect(undo2.present.overrides).toBe(EMPTY_OVERRIDES);
  });

  it("T7: HYDRATE_OVERRIDES replaces present.overrides without growing past", () => {
    const formA = withField("roomLength", "10");
    const oH: PlacementOverrides = { "rack-1": { x: 2, y: 2 } };
    let history = makeHistory(INITIAL_FORM);
    history = formReducer(history, { type: "SET", state: formA });
    expect(history.past).toHaveLength(1);

    history = formReducer(history, { type: "HYDRATE_OVERRIDES", overrides: oH });
    expect(history.past).toHaveLength(1);
    expect(history.present.overrides).toBe(oH);
    expect(history.present.form).toBe(formA);

    // The undo target is the pre-hydration form edit, never the hydration.
    const undone = formReducer(history, { type: "UNDO" });
    expect(undone.present.form).toBe(INITIAL_FORM);
    expect(undone.present.overrides).toBe(EMPTY_OVERRIDES);
  });

  it("T8: RESET clears overrides to the EMPTY_OVERRIDES identity constant", () => {
    let history = makeHistory(INITIAL_FORM);
    history = formReducer(history, {
      type: "SET_OVERRIDES",
      overrides: { "rack-1": { x: 1, y: 1 } },
    });
    const resetState = withField("roomWidth", "99");

    const result = formReducer(history, { type: "RESET", state: resetState });

    expect(result.past).toHaveLength(0);
    expect(result.present.form).toBe(resetState);
    // Reference identity — the §4.5 ref-compare baseline depends on it.
    expect(result.present.overrides).toBe(EMPTY_OVERRIDES);
  });

  it("T9: history caps at 50 with mixed SET/SET_OVERRIDES actions", () => {
    let history = makeHistory(INITIAL_FORM);
    for (let i = 0; i < 52; i++) {
      history = i % 2 === 0
        ? formReducer(history, { type: "SET", state: withField("roomLength", String(i)) })
        : formReducer(history, { type: "SET_OVERRIDES", overrides: { [`rack-${i}`]: { x: i, y: i } } });
    }

    expect(history.past).toHaveLength(50);
  });
});
