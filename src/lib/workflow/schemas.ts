/**
 * Zod schemas for workflow API validation (EBATT-023).
 */
import { z } from "zod";

/** Valid workflow phases */
const workflowPhaseEnum = z.enum([
  "load-profile",
  "ieee485-calc",
  "battery-select",
  "spatial-layout",
  "ventilation",
  "documentation",
]);

/** Valid application types (matches selection-schemas.ts APPLICATION_TYPES) */
const applicationTypeEnum = z.enum([
  "substation",
  "telecom",
  "ups",
  "industrial",
  "renewable",
]);

// --- Project schemas ---

export const createProjectSchema = z.object({
  name: z.string().min(1).max(200),
  description: z.string().max(2000).optional(),
  applicationType: applicationTypeEnum.optional(),
  systemVoltage: z.number().int().positive().optional(),
});

export type CreateProjectInput = z.infer<typeof createProjectSchema>;

// --- Load profile schemas ---

export const loadProfileEntrySchema = z.object({
  name: z.string().min(1).max(100),
  powerWatts: z.number().positive(),
  durationMinutes: z.number().positive(),
  priority: z.union([z.literal(1), z.literal(2), z.literal(3)]),
});

export const loadProfileSchema = z.object({
  loads: z.array(loadProfileEntrySchema).min(1).max(50),
  ambientTemperatureC: z.number().min(-40).max(60),
  designAutonomyMinutes: z.number().positive().max(1440),
  agingFactor: z.number().min(1.0).max(2.0).default(1.25),
  designMargin: z.number().min(0).max(0.5).default(0.10),
});

export type LoadProfileInput = z.infer<typeof loadProfileSchema>;

// --- Phase transition schemas ---

export const phaseTransitionSchema = z.object({
  phase: workflowPhaseEnum,
  action: z.enum(["start", "complete", "fail", "skip", "request-review"]),
  reason: z.string().max(500).optional(),
});

export type PhaseTransitionInput = z.infer<typeof phaseTransitionSchema>;

// --- Approval schemas ---

export const approvalRequestSchema = z.object({
  phase: workflowPhaseEnum,
  comments: z.string().max(2000).optional(),
});

export type ApprovalRequestInput = z.infer<typeof approvalRequestSchema>;

export const approvalDecisionSchema = z.object({
  decision: z.enum(["approve", "reject"]),
  comments: z.string().max(2000).optional(),
});

export type ApprovalDecisionInput = z.infer<typeof approvalDecisionSchema>;

// --- List/filter schemas ---

export const listProjectsSchema = z.object({
  status: z.enum(["draft", "active", "completed", "archived"]).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
});

export type ListProjectsInput = z.infer<typeof listProjectsSchema>;
