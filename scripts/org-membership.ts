#!/usr/bin/env -S npx tsx
/**
 * Operator membership tool (MT-P1A-S1B, OD-20). Prints the wrangler command; makes no network
 * call and holds no credentials.
 *
 *   npx tsx scripts/org-membership.ts add <email> <org-id-or-slug> [role] [project-access]
 *   npx tsx scripts/org-membership.ts remove <email> <org-id-or-slug> [--force]
 *   npx tsx scripts/org-membership.ts list <email>
 *
 * role:          owner | admin | member | viewer (default member)
 * project-access: own | team | all (default own)
 * `can_see_cost` is not set here: an existing row keeps its value, a new row takes 0.
 */
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { MEMBERSHIP_ROLES, PROJECT_ACCESS_LEVELS } from "../src/lib/orgs/types";

/** Every value interpolated into SQL must match this (emails, ids, slugs, roles). */
const SQL_SAFE = /^[A-Za-z0-9@._-]{1,128}$/;
const USAGE =
  "usage: org-membership.ts add|remove|list <email> [<org-id-or-slug>] [role] [project-access] [--force]";
const HELP = `${USAGE}

A removed \`personal\` or \`vendor_join\` membership is recreated at the user's next sign-in.`;

/** Amendment A3 wording, shared with scripts/set-user-role.ts. */
const PLATFORM_RIGHTS_NOTE =
  "platform rights need users.role admin/super_admin AND org_ebatt membership (OD-20).";

/**
 * The count query an operator must run before removing an operator-org membership. The tool is
 * print-only (no credentials), so it cannot name the number itself; amendment A3's
 * "warning naming the remaining operator-member count" is expressed as this command.
 */
const OPERATOR_COUNT_COMMAND =
  "npx wrangler d1 execute DB --remote --config wrangler.jsonc --command " +
  "\"SELECT COUNT(*) AS operator_members FROM memberships WHERE org_id = 'org_ebatt';\"";

export interface MembershipCommand {
  sql: string;
  warning?: string;
}

function safe(value: string, what: string): string {
  if (!SQL_SAFE.test(value)) throw new Error(`refusing to interpolate ${what}: ${JSON.stringify(value)}`);
  return value;
}

const isOperatorOrg = (org: string): boolean => org === "org_ebatt" || org === "ebatt";

/** The SQL for one command. Throws on invalid input; never returns a partially-built statement. */
export function buildCommand(argv: readonly string[]): MembershipCommand {
  const args = argv.filter((arg) => arg !== "--force");
  const force = args.length !== argv.length;
  const [action, rawEmail, org, role = "member", projectAccess = "own"] = args;

  if (!action || !rawEmail) throw new Error(HELP);
  // initiateLogin stores emails lower-cased (src/lib/auth/user.ts), so look up the same form.
  const email = safe(rawEmail.toLowerCase(), "email");
  if (!email.includes("@")) throw new Error(`not an email: ${JSON.stringify(rawEmail)}`);

  if (action === "list") {
    return {
      sql: `SELECT m.org_id, o.slug, m.role, m.project_access, m.can_see_cost, m.source
  FROM memberships m JOIN organisations o ON o.id = m.org_id
  JOIN users u ON u.id = m.user_id
 WHERE u.email = '${email}' ORDER BY m.org_id;`,
    };
  }

  if (!org) throw new Error(HELP);
  safe(org, "org");

  if (action === "remove") {
    if (isOperatorOrg(org) && !force) {
      // No write and a non-zero exit: main() catches and exits 1. Removing the membership the
      // operator is reading this on would lock out platform administration.
      throw new Error(
        `refusing to remove ${org} membership without --force: this grants platform rights on ` +
        `every admin API. Check how many operator members would remain:\n  ${OPERATOR_COUNT_COMMAND}\n` +
        `Re-run with --force to emit the DELETE.`,
      );
    }
    return {
      sql: `DELETE FROM memberships
 WHERE user_id = (SELECT id FROM users WHERE email = '${email}')
   AND org_id IN (SELECT id FROM organisations WHERE id = '${org}' OR slug = '${org}');`,
      warning: isOperatorOrg(org)
        ? `WARNING: ${PLATFORM_RIGHTS_NOTE} Run the operator-member count query before applying:\n  ${OPERATOR_COUNT_COMMAND}`
        : undefined,
    };
  }

  if (action !== "add") throw new Error(HELP);
  if (!(MEMBERSHIP_ROLES as readonly string[]).includes(role)) {
    throw new Error(`role must be one of ${MEMBERSHIP_ROLES.join(", ")}`);
  }
  if (!(PROJECT_ACCESS_LEVELS as readonly string[]).includes(projectAccess)) {
    throw new Error(`project access must be one of ${PROJECT_ACCESS_LEVELS.join(", ")}`);
  }
  return {
    sql: `INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source)
SELECT u.id, o.id, '${role}', '${projectAccess}', 0, 'operator'
  FROM users u, organisations o
 WHERE u.email = '${email}' AND (o.id = '${org}' OR o.slug = '${org}')
ON CONFLICT(user_id, org_id) DO UPDATE SET
  role = excluded.role, project_access = excluded.project_access, source = 'operator';`,
    warning: isOperatorOrg(org)
      ? `org_ebatt membership grants PLATFORM rights on every admin API. ${PLATFORM_RIGHTS_NOTE}`
      : undefined,
  };
}

export function main(argv: readonly string[] = process.argv.slice(2)): void {
  try {
    const { sql, warning } = buildCommand(argv);
    if (warning) console.error(warning);
    console.log("Run this command against production D1:\n");
    console.log(`npx wrangler d1 execute DB --remote --config wrangler.jsonc --command "${sql}"`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}

// Guarded so tests can import buildCommand without running the CLI.
if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main();
}
