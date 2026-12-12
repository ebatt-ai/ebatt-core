/**
 * EBATT-495 — one definition of "what do we call this user", derived from
 * columns that exist.
 *
 * `users` has no `name` column: the effective shape is the 19-column rebuild in
 * migrations/0038a_users-role-expert-rebuild.sql, which carries `first_name`,
 * `last_name` and `company_name`. Two routes read a bare `name` and 500 on any
 * D1 built from migrations/ (#962).
 *
 * Precedence reproduces the intent of the unreachable expression this replaces
 * (`user?.name ?? user?.email ?? 'User'`): the person, then their email, then a
 * literal. `company_name` is deliberately NOT in the chain — see SPEC §2.5.
 */

/** The `users` columns a caller must SELECT to use resolveUserDisplayName. */
export const USER_DISPLAY_NAME_COLUMNS = ['email', 'first_name', 'last_name'] as const;

export interface UserDisplayNameRow {
  email?: string | null;
  first_name?: string | null;
  last_name?: string | null;
}

export function resolveUserDisplayName(
  row: UserDisplayNameRow | null | undefined,
  fallback = 'User',
): string {
  const parts = [row?.first_name, row?.last_name]
    .map((p) => p?.trim())
    .filter((p): p is string => Boolean(p));
  if (parts.length > 0) return parts.join(' ');

  const email = row?.email?.trim();
  if (email) return email;

  return fallback;
}
