/**
 * Zod schemas for feedback / bug report submissions.
 */
import { z } from "zod";

export const FEEDBACK_TYPES = ["bug", "suggestion"] as const;
export type FeedbackType = (typeof FEEDBACK_TYPES)[number];

export const FEEDBACK_PRIORITIES = ["low", "medium", "high", "critical"] as const;
export type FeedbackPriority = (typeof FEEDBACK_PRIORITIES)[number];

export const FEEDBACK_CATEGORIES = [
  "calculator",
  "battery-data",
  "ai-assistant",
  "room-layout",
  "battery-search",
  "authentication",
  "payments",
  "pdf-reports",
  "other",
] as const;
export type FeedbackCategory = (typeof FEEDBACK_CATEGORIES)[number];

export const FeedbackSubmissionSchema = z.object({
  type: z.enum(FEEDBACK_TYPES),
  title: z
    .string()
    .min(5, "Title must be at least 5 characters")
    .max(200, "Title must be under 200 characters"),
  description: z
    .string()
    .min(10, "Description must be at least 10 characters")
    .max(5000, "Description must be under 5000 characters"),
  priority: z.enum(FEEDBACK_PRIORITIES).default("medium"),
  category: z.enum(FEEDBACK_CATEGORIES),
  pageUrl: z.string().url("Invalid page URL"),
  screenshotBase64: z
    .string()
    .max(5_000_000, "Screenshot too large (max ~3.5MB)")
    .optional(),
  userAgent: z.string().max(500).optional(),
  /**
   * EBATT-969: publication consent. Required at submit time from Sprint 2; `false` is invalid
   * (`z.literal(true)`). Nothing is stored for the consent itself; the public row's existence is
   * the publication.
   */
  publicNoticeAccepted: z.literal(true),
});

export type FeedbackSubmission = z.infer<typeof FeedbackSubmissionSchema>;
