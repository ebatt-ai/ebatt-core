/**
 * Lead Pipeline — Public API
 *
 * Main entry point for the lead capture + drip marketing pipeline.
 */

export { captureLeadAsync, type CaptureResult, type CaptureOptions } from "./capture";
export { PLATFORM_CONFIG, type CalculatorType, type InterestArea } from "./platformConfig";
export { LeadCaptureSchema, ContactFormSchema, type LeadCaptureInput, type ContactFormInput } from "./schemas";
export { ListmonkClient, createListmonkClient, ListmonkError } from "./clients/listmonk-client";
export { fireWebhook, type WebhookResult } from "./webhook/fire-webhook";
