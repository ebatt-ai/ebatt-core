#!/usr/bin/env -S npx tsx
/**
 * Set a user's role in the D1 database.
 * Usage: npx tsx scripts/set-user-role.ts <email> <role>
 *
 * This generates the SQL command to run via wrangler:
 *   npx wrangler d1 execute DB --remote --config wrangler.jsonc --command "UPDATE users SET role = '<role>' WHERE email = '<email>';"
 *
 * Roles: user, admin, super_admin
 */

const VALID_ROLES = ["user", "admin", "super_admin"] as const;
type Role = (typeof VALID_ROLES)[number];

const [email, role] = process.argv.slice(2);

if (!email || !role) {
  console.error("Usage: npx tsx scripts/set-user-role.ts <email> <role>");
  console.error(`Roles: ${VALID_ROLES.join(", ")}`);
  process.exit(1);
}

if (!VALID_ROLES.includes(role as Role)) {
  console.error(`Invalid role: ${role}`);
  console.error(`Valid roles: ${VALID_ROLES.join(", ")}`);
  process.exit(1);
}

if (!email.includes("@")) {
  console.error(`Invalid email: ${email}`);
  process.exit(1);
}

const sql = `UPDATE users SET role = '${role}' WHERE email = '${email.toLowerCase()}';`;

console.log("Run this command to update the user role:\n");
console.log(`npx wrangler d1 execute DB --remote --config wrangler.jsonc --command "${sql}"`);
console.log(`\nThis will set ${email} to role '${role}'.`);
console.log(`\nNote: users.role no longer grants platform rights (MT-P1A-S1B / OD-20).`);
console.log(`platform rights need users.role admin/super_admin AND org_ebatt membership (OD-20).`);
console.log(`To grant platform rights: npx tsx scripts/org-membership.ts add <email> org_ebatt admin`);
