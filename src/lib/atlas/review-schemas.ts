/**
 * EBATT-242 Sprint 1 — Zod schemas for the Atlas review surface.
 *
 * reviewListQuerySchema validates the list endpoint's query string (stage
 * defaults to under_review; coerced page/pageSize). reviewDecisionSchema
 * validates the decision body and enforces that a reason is present when
 * rejecting. Shapes are the spec §4 schemas verbatim.
 */
import { z } from "zod";

export const reviewListQuerySchema = z.object({
  stage: z
    .enum(["under_review", "approved", "rejected", "dormant"])
    .default("under_review"),
  q: z.string().trim().max(120).optional(),
  sort: z.enum(["created_at"]).default("created_at"),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
export type ReviewListQuery = z.infer<typeof reviewListQuerySchema>;

export const reviewDecisionSchema = z
  .object({
    decision: z.enum(["approve", "reject"]),
    reason: z.string().trim().max(2000).optional(),
    override: z.boolean().default(false),
  })
  .refine((d) => d.decision !== "reject" || (d.reason && d.reason.length > 0), {
    message: "reason is required when rejecting",
    path: ["reason"],
  });
export type ReviewDecisionBody = z.infer<typeof reviewDecisionSchema>;
