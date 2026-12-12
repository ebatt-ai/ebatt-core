/**
 * Pure-function state machine for 6-phase workflow transitions (EBATT-023 Sprint 3).
 * No D1, no IO, no side effects. Fully testable without infrastructure.
 */
import type { WorkflowPhase, PhaseStatus } from "./types";
import { PHASE_ORDER, APPROVAL_REQUIRED_PHASES } from "./types";

/** Actions that can trigger a state transition */
export type TransitionAction =
  | "start"
  | "complete"
  | "fail"
  | "skip"
  | "request-review";

/** Result of attempting a state transition */
export interface TransitionResult {
  success: boolean;
  newPhase?: WorkflowPhase;
  newStatus?: PhaseStatus;
  error?: string;
  requiresApproval?: boolean;
}

/**
 * Pure state machine for workflow phase transitions.
 * Holds current phase and status as instance state.
 * All methods are synchronous — no IO.
 */
export class WorkflowStateMachine {
  private _currentPhase: WorkflowPhase;
  private _currentStatus: PhaseStatus;

  constructor(currentPhase: WorkflowPhase, currentStatus: PhaseStatus) {
    this._currentPhase = currentPhase;
    this._currentStatus = currentStatus;
  }

  get currentPhase(): WorkflowPhase {
    return this._currentPhase;
  }

  get currentStatus(): PhaseStatus {
    return this._currentStatus;
  }

  /** Attempt a state transition. Returns result with new state or error. */
  transition(action: TransitionAction): TransitionResult {
    switch (action) {
      case "start":
        return this.handleStart();
      case "complete":
        return this.handleComplete();
      case "fail":
        return this.handleFail();
      case "skip":
        return this.handleSkip();
      case "request-review":
        return this.handleRequestReview();
      default:
        return { success: false, error: `Unknown action: ${action}` };
    }
  }

  /** Check if current phase can advance to next phase */
  canAdvance(): boolean {
    return (
      this._currentStatus === "completed" ||
      this._currentStatus === "skipped"
    );
  }

  /** Get the next phase in sequence, or null if at last phase */
  getNextPhase(): WorkflowPhase | null {
    const idx = PHASE_ORDER.indexOf(this._currentPhase);
    if (idx === -1 || idx >= PHASE_ORDER.length - 1) return null;
    return PHASE_ORDER[idx + 1];
  }

  /** Get the previous phase in sequence, or null if at first phase */
  getPreviousPhase(): WorkflowPhase | null {
    const idx = PHASE_ORDER.indexOf(this._currentPhase);
    if (idx <= 0) return null;
    return PHASE_ORDER[idx - 1];
  }

  /** Check if a phase requires human approval before completing */
  requiresApproval(phase: WorkflowPhase): boolean {
    return (APPROVAL_REQUIRED_PHASES as readonly string[]).includes(phase);
  }

  /** Check if workflow has reached terminal state (documentation + completed) */
  isTerminal(): boolean {
    return (
      this._currentPhase === "documentation" &&
      this._currentStatus === "completed"
    );
  }

  /** Apply the result of canAdvance + getNextPhase to move forward */
  advanceToNext(): TransitionResult {
    if (!this.canAdvance()) {
      return {
        success: false,
        error: `Cannot advance: phase '${this._currentPhase}' is '${this._currentStatus}', must be 'completed' or 'skipped'`,
      };
    }
    const next = this.getNextPhase();
    if (!next) {
      return {
        success: false,
        error: `No next phase after '${this._currentPhase}'`,
      };
    }
    this._currentPhase = next;
    this._currentStatus = "pending";
    return {
      success: true,
      newPhase: next,
      newStatus: "pending",
    };
  }

  // --- Private transition handlers ---

  private handleStart(): TransitionResult {
    if (this._currentStatus !== "pending") {
      return {
        success: false,
        error: `Cannot start: phase '${this._currentPhase}' is '${this._currentStatus}', expected 'pending'`,
      };
    }
    this._currentStatus = "in-progress";
    return {
      success: true,
      newPhase: this._currentPhase,
      newStatus: "in-progress",
    };
  }

  private handleComplete(): TransitionResult {
    if (this._currentStatus === "in-progress") {
      if (this.requiresApproval(this._currentPhase)) {
        return {
          success: false,
          error: `Phase '${this._currentPhase}' requires approval before completing. Use 'request-review' first.`,
          requiresApproval: true,
        };
      }
      this._currentStatus = "completed";
      return {
        success: true,
        newPhase: this._currentPhase,
        newStatus: "completed",
      };
    }
    if (this._currentStatus === "approved") {
      this._currentStatus = "completed";
      return {
        success: true,
        newPhase: this._currentPhase,
        newStatus: "completed",
      };
    }
    return {
      success: false,
      error: `Cannot complete: phase '${this._currentPhase}' is '${this._currentStatus}', expected 'in-progress' or 'approved'`,
    };
  }

  private handleFail(): TransitionResult {
    if (this._currentStatus !== "in-progress") {
      return {
        success: false,
        error: `Cannot fail: phase '${this._currentPhase}' is '${this._currentStatus}', expected 'in-progress'`,
      };
    }
    this._currentStatus = "failed";
    return {
      success: true,
      newPhase: this._currentPhase,
      newStatus: "failed",
    };
  }

  private handleSkip(): TransitionResult {
    if (this._currentPhase === "load-profile") {
      return {
        success: false,
        error: "Cannot skip 'load-profile': first phase is mandatory",
      };
    }
    if (
      this._currentStatus !== "pending" &&
      this._currentStatus !== "in-progress"
    ) {
      return {
        success: false,
        error: `Cannot skip: phase '${this._currentPhase}' is '${this._currentStatus}', expected 'pending' or 'in-progress'`,
      };
    }
    this._currentStatus = "skipped";
    return {
      success: true,
      newPhase: this._currentPhase,
      newStatus: "skipped",
    };
  }

  private handleRequestReview(): TransitionResult {
    if (this._currentStatus !== "in-progress") {
      return {
        success: false,
        error: `Cannot request review: phase '${this._currentPhase}' is '${this._currentStatus}', expected 'in-progress'`,
      };
    }
    if (!this.requiresApproval(this._currentPhase)) {
      return {
        success: false,
        error: `Phase '${this._currentPhase}' does not require approval. Use 'complete' directly.`,
      };
    }
    this._currentStatus = "review";
    return {
      success: true,
      newPhase: this._currentPhase,
      newStatus: "review",
      requiresApproval: true,
    };
  }
}
