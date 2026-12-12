/**
 * Zod validation schemas for admin API (EBATT-015 Sprint 2).
 */
import { z } from "zod";

export const listUsersQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export const updateRoleSchema = z.object({
  role: z.enum(["user", "admin", "super_admin", "expert"]),
});

export type ListUsersQuery = z.infer<typeof listUsersQuerySchema>;
export type UpdateRoleInput = z.infer<typeof updateRoleSchema>;
