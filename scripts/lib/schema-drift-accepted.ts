/**
 * EBATT-987: the accepted differences between production D1 and the schema built from the
 * migrations production records as applied. The list may only shrink: a repaired entry fails as
 * stale until its line is deleted. Adding an entry is an owner decision (#2456), not a fix.
 */
import type { Acceptance } from "./schema-drift";

const TRIGGER = "Production carries the trigger 0001 created; the 0033a/0038a users rebuilds drop it and no later migration recreates it. Removing or restoring it is an owner action.";

/** Applied migration names the checkout can no longer produce (A2). */
const ABSENT_MIGRATIONS: readonly Acceptance[] = [
  {
    key: "migration:0035_ai-chat-history.sql:only-in-production",
    reason:
      "Production applied 0035_ai-chat-history.sql; it was renamed to 0050_ai-chat-history.sql in 679560bc0, so the checkout cannot produce the applied name.",
  },
  {
    key: "migration:0068a_doc-register-doctype-codification.sql:only-in-production",
    reason:
      "Production applied 0068a_doc-register-doctype-codification.sql; it was deleted in 91cd4512 (ADR-0006), so the checkout cannot produce the applied name.",
  },
];

/** Accepted differences. The list may only shrink: a repaired entry fails as stale. */
export const ACCEPTED_DIFFERENCES: readonly Acceptance[] = [
  {
    key: "object:trigger:update_users_timestamp:only-in-production",
    reason: TRIGGER,
  },
  ...ABSENT_MIGRATIONS,
];
