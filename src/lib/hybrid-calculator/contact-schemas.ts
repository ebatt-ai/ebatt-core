/**
 * Zod validation for hybrid simulation contact capture.
 * EBATT-104 Sprint 1.
 */

import { z } from 'zod';

export const hybridContactSchema = z.object({
  email: z.string().email('Valid email required'),
  fullName: z.string().min(1, 'Name is required').max(200),
  company: z.string().max(200).optional(),
  phone: z.string().max(50).optional(),
  requestDiscussion: z.boolean().default(false),
  requestQuote: z.boolean().default(false),
  // The quick-design box consents only to receiving the requested design report.
  // Marketing consent is never requested or recorded for this form.
  consent: z.custom<true>((value) => value === true, 'Please agree to receive your design report'),
});

export type HybridContactInput = z.infer<typeof hybridContactSchema>;
