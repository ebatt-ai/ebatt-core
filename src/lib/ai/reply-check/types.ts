/** EBATT-924: reply-check vocabulary and shapes (issue #3081 parts 1 and 4). Pure, no imports. */
export const REPLY_VIOLATION_KINDS = ["excluded_recommended", "below_requirement", "unsourced_number", "method_misnamed"] as const;
export type ReplyViolationKind = (typeof REPLY_VIOLATION_KINDS)[number];
/** One quantity after unit normalisation: kW folded to W, h folded to min. */
export interface ReplyCheckQuantity { value: number; unit: "V" | "A" | "Ah" | "W" | "min" | "°C"; }
/** One tool result of the turn, in the shape collectTurnParts / the stored rows carry. */
export interface ReplyCheckToolResult { toolName: string; input: unknown; output: unknown; }
/** The project values a reply may legitimately restate. Built in memory from ProjectRecord. */
export interface ReplyCheckRecord { quantities: ReplyCheckQuantity[]; requiredCapacityAh: number | null; }
export interface ReplyCheckInput {
  text: string;
  toolResults: ReadonlyArray<ReplyCheckToolResult>;
  record?: ReplyCheckRecord | null;
  /** The user's current message; a number the user typed is sourced. */
  userText?: string;
}
export interface ReplyViolation { kind: ReplyViolationKind; match: string; sentence: string; detail?: string; }
export interface ReplyCheckResult { violations: ReplyViolation[]; requiredCapacityAh: number | null; excludedModelNames: string[]; lithiumTurn: boolean; }
/** One plain sentence per kind, used only by the Sprint 4 transform when a repair still violates. */
export const REPLY_FALLBACK_SENTENCES: Readonly<Record<ReplyViolationKind, string>> = {
  excluded_recommended: "The selection engine did not qualify that battery; see the excluded list.",
  below_requirement: "That configuration is below the required capacity; see the selection result.",
  unsourced_number: "I cannot restate that figure without a tool result; see the tool result above.",
  method_misnamed: "This result is LFP-1 (eBatt method, ADR-077).",
};
