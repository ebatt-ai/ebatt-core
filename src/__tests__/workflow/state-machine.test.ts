import { describe, it, expect } from "vitest";
import { WorkflowStateMachine } from "@/lib/workflow/state-machine";
import { PHASE_ORDER, APPROVAL_REQUIRED_PHASES } from "@/lib/workflow/types";
import type { WorkflowPhase, PhaseStatus } from "@/lib/workflow/types";

function makeSM(
  phase: WorkflowPhase = "load-profile",
  status: PhaseStatus = "pending",
): WorkflowStateMachine {
  return new WorkflowStateMachine(phase, status);
}

describe("WorkflowStateMachine", () => {
  // --- Valid transitions ---
  describe("valid transitions", () => {
    it("should transition pending -> in-progress via start", () => {
      const sm = makeSM("load-profile", "pending");
      const result = sm.transition("start");
      expect(result.success).toBe(true);
      expect(result.newStatus).toBe("in-progress");
      expect(sm.currentStatus).toBe("in-progress");
    });

    it("should transition in-progress -> completed via complete (non-approval phase)", () => {
      const sm = makeSM("load-profile", "in-progress");
      const result = sm.transition("complete");
      expect(result.success).toBe(true);
      expect(result.newStatus).toBe("completed");
    });

    it("should transition in-progress -> review via request-review (approval phase)", () => {
      const sm = makeSM("ieee485-calc", "in-progress");
      const result = sm.transition("request-review");
      expect(result.success).toBe(true);
      expect(result.newStatus).toBe("review");
      expect(result.requiresApproval).toBe(true);
    });

    it("should transition approved -> completed via complete", () => {
      const sm = makeSM("ieee485-calc", "approved");
      const result = sm.transition("complete");
      expect(result.success).toBe(true);
      expect(result.newStatus).toBe("completed");
    });

    it("should transition in-progress -> failed via fail", () => {
      const sm = makeSM("load-profile", "in-progress");
      const result = sm.transition("fail");
      expect(result.success).toBe(true);
      expect(result.newStatus).toBe("failed");
    });

    it("should transition pending -> skipped via skip (non-mandatory phase)", () => {
      const sm = makeSM("ventilation", "pending");
      const result = sm.transition("skip");
      expect(result.success).toBe(true);
      expect(result.newStatus).toBe("skipped");
    });

    it("should transition in-progress -> skipped via skip", () => {
      const sm = makeSM("ventilation", "in-progress");
      const result = sm.transition("skip");
      expect(result.success).toBe(true);
      expect(result.newStatus).toBe("skipped");
    });
  });

  // --- Invalid transitions ---
  describe("invalid transitions", () => {
    it("should reject pending -> completed (must go through in-progress)", () => {
      const sm = makeSM("load-profile", "pending");
      const result = sm.transition("complete");
      expect(result.success).toBe(false);
      expect(result.error).toContain("expected 'in-progress' or 'approved'");
    });

    it("should reject completed -> in-progress (no backwards)", () => {
      const sm = makeSM("load-profile", "completed");
      const result = sm.transition("start");
      expect(result.success).toBe(false);
      expect(result.error).toContain("expected 'pending'");
    });

    it("should reject start from in-progress", () => {
      const sm = makeSM("load-profile", "in-progress");
      const result = sm.transition("start");
      expect(result.success).toBe(false);
    });

    it("should reject fail from pending", () => {
      const sm = makeSM("load-profile", "pending");
      const result = sm.transition("fail");
      expect(result.success).toBe(false);
      expect(result.error).toContain("expected 'in-progress'");
    });

    it("should reject complete from failed", () => {
      const sm = makeSM("load-profile", "failed");
      const result = sm.transition("complete");
      expect(result.success).toBe(false);
    });
  });

  // --- Approval gate ---
  describe("approval gate", () => {
    it("should block direct complete on approval-required phase", () => {
      const sm = makeSM("ieee485-calc", "in-progress");
      const result = sm.transition("complete");
      expect(result.success).toBe(false);
      expect(result.requiresApproval).toBe(true);
      expect(result.error).toContain("requires approval");
    });

    it("should block request-review on non-approval phase", () => {
      const sm = makeSM("load-profile", "in-progress");
      const result = sm.transition("request-review");
      expect(result.success).toBe(false);
      expect(result.error).toContain("does not require approval");
    });

    it("should allow complete after approval on approval-required phase", () => {
      const sm = makeSM("battery-select", "approved");
      const result = sm.transition("complete");
      expect(result.success).toBe(true);
      expect(result.newStatus).toBe("completed");
    });
  });

  // --- canAdvance ---
  describe("canAdvance", () => {
    it("should return true when completed", () => {
      expect(makeSM("load-profile", "completed").canAdvance()).toBe(true);
    });

    it("should return true when skipped", () => {
      expect(makeSM("ventilation", "skipped").canAdvance()).toBe(true);
    });

    it("should return false when in-progress", () => {
      expect(makeSM("load-profile", "in-progress").canAdvance()).toBe(false);
    });

    it("should return false when pending", () => {
      expect(makeSM("load-profile", "pending").canAdvance()).toBe(false);
    });

    it("should return false when failed", () => {
      expect(makeSM("load-profile", "failed").canAdvance()).toBe(false);
    });
  });

  // --- getNextPhase / getPreviousPhase ---
  describe("phase navigation", () => {
    it("should return correct next phase for each phase", () => {
      for (let i = 0; i < PHASE_ORDER.length - 1; i++) {
        const sm = makeSM(PHASE_ORDER[i], "completed");
        expect(sm.getNextPhase()).toBe(PHASE_ORDER[i + 1]);
      }
    });

    it("should return null for next phase from documentation", () => {
      expect(makeSM("documentation", "completed").getNextPhase()).toBeNull();
    });

    it("should return correct previous phase for each phase", () => {
      for (let i = 1; i < PHASE_ORDER.length; i++) {
        const sm = makeSM(PHASE_ORDER[i], "pending");
        expect(sm.getPreviousPhase()).toBe(PHASE_ORDER[i - 1]);
      }
    });

    it("should return null for previous phase from load-profile", () => {
      expect(makeSM("load-profile", "pending").getPreviousPhase()).toBeNull();
    });
  });

  // --- requiresApproval ---
  describe("requiresApproval", () => {
    it("should return true for approval-required phases", () => {
      const sm = makeSM();
      for (const phase of APPROVAL_REQUIRED_PHASES) {
        expect(sm.requiresApproval(phase)).toBe(true);
      }
    });

    it("should return false for non-approval phases", () => {
      const sm = makeSM();
      const nonApproval: WorkflowPhase[] = [
        "load-profile",
        "ventilation",
        "documentation",
      ];
      for (const phase of nonApproval) {
        expect(sm.requiresApproval(phase)).toBe(false);
      }
    });
  });

  // --- isTerminal ---
  describe("isTerminal", () => {
    it("should return true for documentation + completed", () => {
      expect(makeSM("documentation", "completed").isTerminal()).toBe(true);
    });

    it("should return false for documentation + in-progress", () => {
      expect(makeSM("documentation", "in-progress").isTerminal()).toBe(false);
    });

    it("should return false for non-documentation + completed", () => {
      expect(makeSM("load-profile", "completed").isTerminal()).toBe(false);
    });
  });

  // --- Skip guard ---
  describe("skip guard", () => {
    it("should reject skip on load-profile (mandatory first phase)", () => {
      const sm = makeSM("load-profile", "pending");
      const result = sm.transition("skip");
      expect(result.success).toBe(false);
      expect(result.error).toContain("mandatory");
    });

    it("should reject skip on completed phase", () => {
      const sm = makeSM("ventilation", "completed");
      const result = sm.transition("skip");
      expect(result.success).toBe(false);
      expect(result.error).toContain("expected 'pending' or 'in-progress'");
    });
  });

  // --- advanceToNext ---
  describe("advanceToNext", () => {
    it("should advance from completed phase to next pending phase", () => {
      const sm = makeSM("load-profile", "completed");
      const result = sm.advanceToNext();
      expect(result.success).toBe(true);
      expect(result.newPhase).toBe("ieee485-calc");
      expect(result.newStatus).toBe("pending");
      expect(sm.currentPhase).toBe("ieee485-calc");
      expect(sm.currentStatus).toBe("pending");
    });

    it("should reject advance from non-completed phase", () => {
      const sm = makeSM("load-profile", "in-progress");
      const result = sm.advanceToNext();
      expect(result.success).toBe(false);
      expect(result.error).toContain("must be 'completed' or 'skipped'");
    });

    it("should reject advance from last phase", () => {
      const sm = makeSM("documentation", "completed");
      const result = sm.advanceToNext();
      expect(result.success).toBe(false);
      expect(result.error).toContain("No next phase");
    });
  });

  // --- Full workflow ---
  describe("full workflow traversal", () => {
    it("should traverse all 6 phases with approvals where required", () => {
      const sm = makeSM("load-profile", "pending");
      const phases: WorkflowPhase[] = [...PHASE_ORDER];

      for (const phase of phases) {
        expect(sm.currentPhase).toBe(phase);

        // Start phase
        expect(sm.transition("start").success).toBe(true);
        expect(sm.currentStatus).toBe("in-progress");

        // Complete (with approval if required)
        if (sm.requiresApproval(phase)) {
          expect(sm.transition("request-review").success).toBe(true);
          expect(sm.currentStatus).toBe("review");
          // Simulate external approval
          (sm as unknown as { _currentStatus: PhaseStatus })._currentStatus =
            "approved";
          expect(sm.transition("complete").success).toBe(true);
        } else {
          expect(sm.transition("complete").success).toBe(true);
        }
        expect(sm.currentStatus).toBe("completed");

        // Advance to next (unless last)
        if (phase !== "documentation") {
          expect(sm.advanceToNext().success).toBe(true);
        }
      }

      expect(sm.isTerminal()).toBe(true);
    });
  });
});
