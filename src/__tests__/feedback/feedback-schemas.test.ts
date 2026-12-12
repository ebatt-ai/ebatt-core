/**
 * Tests for feedback Zod schemas.
 */
import { describe, it, expect } from "vitest";
import { FeedbackSubmissionSchema } from "@/lib/feedback/schemas";

const VALID_SUBMISSION = {
  type: "bug",
  title: "Calculator shows wrong result",
  description: "When I enter 48V system voltage, the capacity calculation returns NaN instead of a number.",
  priority: "high",
  category: "calculator",
  pageUrl: "https://ebatt.ai/tools/ieee485",
  userAgent: "Mozilla/5.0",
  publicNoticeAccepted: true,
};

describe("FeedbackSubmissionSchema", () => {
  it("should accept a valid bug report", () => {
    const result = FeedbackSubmissionSchema.safeParse(VALID_SUBMISSION);
    expect(result.success).toBe(true);
  });

  it("should accept a valid suggestion", () => {
    const result = FeedbackSubmissionSchema.safeParse({
      ...VALID_SUBMISSION,
      type: "suggestion",
      priority: "low",
    });
    expect(result.success).toBe(true);
  });

  it("should accept submission with screenshot", () => {
    const result = FeedbackSubmissionSchema.safeParse({
      ...VALID_SUBMISSION,
      screenshotBase64: "data:image/png;base64,iVBORw0KGgo=",
    });
    expect(result.success).toBe(true);
  });

  it("should default priority to medium", () => {
    const { priority, ...noPriority } = VALID_SUBMISSION;
    void priority;
    const result = FeedbackSubmissionSchema.safeParse(noPriority);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.priority).toBe("medium");
    }
  });

  it("should reject empty title", () => {
    const result = FeedbackSubmissionSchema.safeParse({
      ...VALID_SUBMISSION,
      title: "",
    });
    expect(result.success).toBe(false);
  });

  it("should reject title under 5 characters", () => {
    const result = FeedbackSubmissionSchema.safeParse({
      ...VALID_SUBMISSION,
      title: "Bug",
    });
    expect(result.success).toBe(false);
  });

  it("should reject description under 10 characters", () => {
    const result = FeedbackSubmissionSchema.safeParse({
      ...VALID_SUBMISSION,
      description: "Short",
    });
    expect(result.success).toBe(false);
  });

  it("should reject invalid type", () => {
    const result = FeedbackSubmissionSchema.safeParse({
      ...VALID_SUBMISSION,
      type: "question",
    });
    expect(result.success).toBe(false);
  });

  it("should reject invalid category", () => {
    const result = FeedbackSubmissionSchema.safeParse({
      ...VALID_SUBMISSION,
      category: "unknown-category",
    });
    expect(result.success).toBe(false);
  });

  it("should reject invalid URL", () => {
    const result = FeedbackSubmissionSchema.safeParse({
      ...VALID_SUBMISSION,
      pageUrl: "not-a-url",
    });
    expect(result.success).toBe(false);
  });

  it("should reject title over 200 characters", () => {
    const result = FeedbackSubmissionSchema.safeParse({
      ...VALID_SUBMISSION,
      title: "A".repeat(201),
    });
    expect(result.success).toBe(false);
  });

  it("should accept all valid categories", () => {
    const categories = [
      "calculator", "battery-data", "ai-assistant", "room-layout",
      "battery-search", "authentication", "payments", "pdf-reports", "other",
    ];
    for (const category of categories) {
      const result = FeedbackSubmissionSchema.safeParse({
        ...VALID_SUBMISSION,
        category,
      });
      expect(result.success).toBe(true);
    }
  });

  it("should accept all valid priorities", () => {
    for (const priority of ["low", "medium", "high", "critical"]) {
      const result = FeedbackSubmissionSchema.safeParse({
        ...VALID_SUBMISSION,
        priority,
      });
      expect(result.success).toBe(true);
    }
  });

  // EBATT-969 Sprint 2 case 4: the field is required from this sprint.
  it("should reject a submission without publicNoticeAccepted", () => {
    const { publicNoticeAccepted, ...noTick } = VALID_SUBMISSION;
    void publicNoticeAccepted;
    expect(FeedbackSubmissionSchema.safeParse(noTick).success).toBe(false);
  });

  // EBATT-969 Sprint 1 case 5: false and null are invalid; true is accepted.
  it("should accept publicNoticeAccepted true and reject false or null", () => {
    expect(
      FeedbackSubmissionSchema.safeParse({ ...VALID_SUBMISSION, publicNoticeAccepted: true })
        .success,
    ).toBe(true);
    expect(
      FeedbackSubmissionSchema.safeParse({ ...VALID_SUBMISSION, publicNoticeAccepted: false })
        .success,
    ).toBe(false);
    expect(
      FeedbackSubmissionSchema.safeParse({ ...VALID_SUBMISSION, publicNoticeAccepted: null })
        .success,
    ).toBe(false);
  });

  // EBATT-969 Sprint 2 case 10: F01's probe body parses against the final schema (the probe cannot
  // be imported, so this literal is the static check; the builder also reads the real body).
  it("should accept the F01 probe's fixed body", () => {
    const result = FeedbackSubmissionSchema.safeParse({
      type: "bug",
      title: "EBATT-920 runtime reference probe",
      description: "Browser-free runtime acceptance for the feedback panel reference line.",
      priority: "low",
      category: "other",
      pageUrl: "https://ebatt.ai/",
      publicNoticeAccepted: true,
    });
    expect(result.success).toBe(true);
  });
});
