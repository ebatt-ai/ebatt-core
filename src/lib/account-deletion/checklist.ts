// EBATT-889 AD_S1 (Sprint 3) — the fixed external-systems checklist (plan §9).
// Each entry is operator prose: `label` and `action` are constants, never a value
// read from data, and no entry carries a person's email or name (D-9).
import type { ChecklistItem } from "./types";

export const EXTERNAL_SYSTEMS_CHECKLIST: readonly ChecklistItem[] = [
  { key: "stripe", label: "Stripe", action: "Search by the account email. Leave payments (purchase records). Customer object: owner question Q-8." },
  { key: "erpnext", label: "ERPNext Lead and Frappe CRM", action: "Delete or anonymise the Lead and CRM lead found by the account email." },
  { key: "listmonk", label: "Listmonk", action: "Delete the subscriber (blocklisting keeps the address)." },
  { key: "n8n", label: "n8n", action: "Delete stored executions that carry the account email, if execution saving is on." },
  { key: "resend", label: "Resend", action: "Check the dashboard's log retention; delete where the API allows. Retention not determined." },
  { key: "github", label: "GitHub issues ebatt-ai/ebatt", action: "Search issues for the account email; edit the body to remove it; delete screenshots/<feedbackId>.png by hand." },
  { key: "anthropic", label: "Anthropic", action: "Nothing to do: not recallable, deleted by Anthropic within 30 days." },
  { key: "turnstile", label: "Cloudflare Turnstile", action: "Nothing stored by eBatt." },
  { key: "calcom", label: "Cal.com", action: "Delete bookings whose calcom_booking_uid the preview lists." },
  { key: "vendors", label: "Vendors that received buyer details", action: "Owner question Q-7." },
  { key: "unchecked", label: "WORKFLOW_DO, PDF_STORAGE, LOGO_STORAGE", action: "Record \"not checked\" in the log note of the runbook." },
];
