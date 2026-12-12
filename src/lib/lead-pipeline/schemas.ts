/**
 * Zod Validation Schemas for Lead Pipeline
 * @shared-candidate — pure Zod schemas, no Next.js or eBatt-specific imports
 *
 * Input validation for lead capture and contact form submissions.
 * Enums derived from PLATFORM_CONFIG to avoid duplication.
 */

import { z } from "zod";
import { PLATFORM_CONFIG } from "./platformConfig";

export const LeadCaptureSchema = z.object({
  email: z.string().email("Valid email required"),
  fullName: z.string().min(1, "Name is required").max(200),
  company: z.string().max(200).optional(),
  calculatorType: z.enum(PLATFORM_CONFIG.calculatorTypes),
  projectName: z.string().max(200).optional(),
  consent: z.boolean().default(false),
  sourceType: z.enum(["calculator_export", "contact_form"]).optional(),
  leadStage: z.enum(["New", "Nurture", "MQL", "SQL", "Cold"]).optional(),
});

export type LeadCaptureInput = z.infer<typeof LeadCaptureSchema>;

export const ContactFormSchema = z.object({
  name: z.string().min(1, "Name is required").max(200),
  email: z.string().email("Valid email required"),
  company: z.string().max(200).optional(),
  interest: z.enum(PLATFORM_CONFIG.contactForm.interestAreas),
  message: z.string().min(10, "Message must be at least 10 characters").max(5000),
  turnstileToken: z.string().optional(),
});

export type ContactFormInput = z.infer<typeof ContactFormSchema>;
