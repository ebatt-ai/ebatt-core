import type { FormState } from "@/app/room-layout-3d/DesignFormPanel";
import { EMPTY_OVERRIDES, type PlacementOverrides } from "./placement-overrides";

/** One design-state snapshot: form fields + manual placement overrides.
 *  A single past/present timeline — one Ctrl+Z stream covers typing and
 *  dragging chronologically (plan Decision 3a, approved). */
export interface DesignState {
  form: FormState;
  overrides: PlacementOverrides;
}

export type FormAction =
  | { type: "SET"; state: FormState }
  | { type: "SET_FN"; updater: (prev: FormState) => FormState }
  | { type: "SET_OVERRIDES"; overrides: PlacementOverrides }
  | { type: "HYDRATE_OVERRIDES"; overrides: PlacementOverrides }
  | { type: "UNDO" }
  | { type: "RESET"; state: FormState };

export interface FormHistory {
  past: DesignState[];
  present: DesignState;
}

const MAX_HISTORY = 50;

function push(history: FormHistory, present: DesignState): FormHistory {
  return { past: [...history.past, history.present].slice(-MAX_HISTORY), present };
}

export function formReducer(history: FormHistory, action: FormAction): FormHistory {
  switch (action.type) {
    case "SET":
      return push(history, { ...history.present, form: action.state });
    case "SET_FN":
      return push(history, { ...history.present, form: action.updater(history.present.form) });
    case "SET_OVERRIDES":
      return push(history, { ...history.present, overrides: action.overrides });
    case "HYDRATE_OVERRIDES":
      // Seeds `present.overrides` WITHOUT a history entry: the one-shot project-load
      // hydration (Ctrl+Z cannot cross back over it) and the EBATT-605 per-mode swap on
      // a segment switch (the segment click's own SET_FN entry already holds the old set).
      return { past: history.past, present: { ...history.present, overrides: action.overrides } };
    case "UNDO": {
      if (history.past.length === 0) return history;
      const previous = history.past[history.past.length - 1];
      return { past: history.past.slice(0, -1), present: previous };
    }
    case "RESET":
      return { past: [], present: { form: action.state, overrides: EMPTY_OVERRIDES } };
  }
}
