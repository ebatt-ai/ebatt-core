// EBATT-889 AD_S1 (Sprint 3) — purchase and append-only records kept on execute (plan §6).
// The credit ledger, paid orders, package purchases, PDF downloads and the
// append-only catalogue review ledger are counted so the preview reports what stays.
import type { CountSpec } from "./types";

export const KEEP_COUNTS: readonly CountSpec[] = [
  { table: "catalogue_reviews", outcome: "keep", sql: "SELECT COUNT(*) AS n FROM catalogue_reviews WHERE reviewer_user_id = ?1" },
  { table: "credits", outcome: "keep", sql: "SELECT COUNT(*) AS n FROM credits WHERE user_id = ?1" },
  { table: "design_review_orders", outcome: "keep", sql: "SELECT COUNT(*) AS n FROM design_review_orders WHERE user_id = ?1" },
  { table: "package_purchases", outcome: "keep", sql: "SELECT COUNT(*) AS n FROM package_purchases WHERE user_id = ?1" },
  { table: "pdf_downloads", outcome: "keep", sql: "SELECT COUNT(*) AS n FROM pdf_downloads WHERE user_id = ?1" },
];
