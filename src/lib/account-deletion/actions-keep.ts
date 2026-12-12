// EBATT-898 AD_S2 (Sprint 2) — the kept-table column changes and the tombstone (plan steps 8–9).
// Every `sql` is one static string literal with numbered binds. `offers.org_id` is table-qualified
// because org-scope-guard reads `SET` as a keyword and the alias as null.
import type { ActionSpec } from "./types";

/** Step 8, in spec §4.5 order. Each statement binds the prefix of `[U, P, S, W, L, D]` it references. */
export const KEEP_ACTIONS: readonly ActionSpec[] = [
  {
    table: "pdf_downloads", step: 8,
    sql: `UPDATE pdf_downloads
   SET user_agent = NULL, download_ip = NULL
 WHERE user_id = ?1`,
  },
  {
    table: "design_review_orders", step: 8,
    sql: `UPDATE design_review_orders
   SET notes = NULL
 WHERE user_id = ?1`,
  },
  {
    table: "organisations", step: 8,
    sql: `UPDATE organisations
   SET name = 'Deleted account', business_number = NULL, country = NULL, status = 'suspended'
 WHERE id = ?2 AND kind = 'personal'`,
  },
  {
    table: "offers", step: 8,
    sql: `UPDATE offers
   SET status = 'withdrawn'
 WHERE offers.org_id = ?2`,
  },
];

/** Step 9: the tombstone. Lazily guarded so a second run and an already-deleted row write nothing. */
export const USERS_TOMBSTONE: ActionSpec = {
  table: "users",
  step: 9,
  sql: `UPDATE users
   SET email = 'deleted-' || ?6 || '@deleted.invalid', email_domain = 'deleted.invalid',
       domain_type = 'disposable', email_verified = 0,
       first_name = NULL, last_name = NULL, company_name = NULL,
       signup_ip = NULL, last_login_ip = NULL,
       verification_token = NULL, verification_expires = NULL,
       account_status = 'deleted', updated_at = CURRENT_TIMESTAMP
 WHERE id = ?1 AND COALESCE(account_status, 'active') <> 'deleted'`,
};
