/**
 * EBATT-970: labels and URL-category detection for the feedback issue form, moved verbatim out of
 * FeedbackPanel so the panel frame and the form can both stay small. No strings change.
 */
import type { FeedbackCategory, FeedbackPriority } from "@/lib/feedback/schemas";

export const CATEGORY_LABELS: Record<FeedbackCategory, string> = {
  calculator: "Calculator",
  "battery-data": "Battery Data",
  "ai-assistant": "AI Assistant",
  "room-layout": "Room Layout",
  "battery-search": "Battery Search",
  authentication: "Authentication",
  payments: "Payments",
  "pdf-reports": "PDF Reports",
  other: "Other",
};

export const PRIORITY_LABELS: Record<FeedbackPriority, string> = {
  low: "Low",
  medium: "Medium",
  high: "High",
  critical: "Critical",
};

/** Detect likely category from current URL path. */
export function detectCategory(url: string): FeedbackCategory {
  const path = new URL(url).pathname;
  if (path.includes("ieee485") || path.includes("h2-venting") || path === "/tools") return "calculator";
  if (path.includes("batteries") && !path.includes("search")) return "battery-data";
  if (path.includes("ai-assistant")) return "ai-assistant";
  if (path.includes("room-layout")) return "room-layout";
  if (path.includes("battery-search")) return "battery-search";
  if (path.includes("auth")) return "authentication";
  if (path.includes("checkout") || path.includes("credits")) return "payments";
  return "other";
}
