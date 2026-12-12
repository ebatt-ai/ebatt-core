/**
 * Cloudflare Turnstile siteverify response types (EBATT-216 Sprint 2).
 *
 * Shape per Cloudflare docs:
 * https://developers.cloudflare.com/turnstile/get-started/server-side-validation/
 *
 * Verify implementation lands in Sprint 3 (`src/lib/turnstile/verify.ts`);
 * Sprint 2 only defines the validation schema so downstream libs can import
 * the type without pulling the full verify code path.
 */
import { z } from "zod";

export const turnstileSiteverifyResponseSchema = z.object({
  success: z.boolean(),
  "challenge_ts": z.string().optional(),
  hostname: z.string().optional(),
  "error-codes": z.array(z.string()).optional(),
  action: z.string().optional(),
  cdata: z.string().optional(),
});

export type TurnstileSiteverifyResponse = z.infer<
  typeof turnstileSiteverifyResponseSchema
>;
