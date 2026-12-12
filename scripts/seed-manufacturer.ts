#!/usr/bin/env -S npx tsx
/**
 * Seed a manufacturer profile + portal user into the D1 database.
 * Generates wrangler D1 execute commands — does NOT execute them directly.
 *
 * Usage:
 *   npx tsx scripts/seed-manufacturer.ts <manufacturer_name> <contact_email> [firstName] [lastName]
 *
 * Example:
 *   npx tsx scripts/seed-manufacturer.ts "EverExceed" "sales@everexceed.com" "Sales" "Team"
 *
 * The script:
 * 1. Generates a SELECT to look up the manufacturer_id by name
 * 2. Generates INSERTs for manufacturer_profiles and manufacturer_users
 * 3. Outputs wrangler d1 execute commands to run against production D1
 * 4. Outputs a verification SELECT to confirm success
 *
 * Pattern: follows scripts/set-user-role.ts (generates SQL, human executes)
 */

const DB_NAME = "ebatt-users";

// --- CLI argument parsing ---

const args = process.argv.slice(2);
const manufacturerName = args[0];
const contactEmail = args[1];
const firstName = args[2] ?? null;
const lastName = args[3] ?? null;

if (!manufacturerName || !contactEmail) {
  console.error(
    "Usage: npx tsx scripts/seed-manufacturer.ts <manufacturer_name> <contact_email> [firstName] [lastName]",
  );
  console.error(
    '\nExample: npx tsx scripts/seed-manufacturer.ts "EverExceed" "sales@everexceed.com" "Sales" "Team"',
  );
  process.exit(1);
}

if (!contactEmail.includes("@")) {
  console.error(`Invalid email: ${contactEmail}`);
  process.exit(1);
}

// --- EverExceed-specific profile data ---
// Derived from existing battery catalog: 95 batteries (84 VRLA + 11 LiFePO4),
// capacity range 7-3500Ah, voltages 2V/6V/12V.

interface ManufacturerSeedProfile {
  regionsServed: string[];
  chemistriesOffered: string[];
  acceptsRfq: number;
  profileStatus: string;
  minCapacityAh: number;
  maxCapacityAh: number;
  voltageRanges: string[];
  certifications: string[];
}

const EVEREXCEED_PROFILE: ManufacturerSeedProfile = {
  regionsServed: [
    "asia_pacific",
    "north_america",
    "europe",
    "middle_east",
    "africa",
    "latin_america",
  ],
  chemistriesOffered: ["VRLA", "LiFePO4"],
  acceptsRfq: 1,
  profileStatus: "active",
  minCapacityAh: 7.0,
  maxCapacityAh: 3500.0,
  voltageRanges: ["2V", "6V", "12V"],
  certifications: ["ISO9001", "UL"],
};

// Select profile based on manufacturer name
function getProfileForManufacturer(name: string): ManufacturerSeedProfile {
  if (name.toLowerCase() === "everexceed") {
    return EVEREXCEED_PROFILE;
  }
  // Generic profile for unknown manufacturers — human should customize
  return {
    regionsServed: [],
    chemistriesOffered: [],
    acceptsRfq: 1,
    profileStatus: "active",
    minCapacityAh: 0,
    maxCapacityAh: 0,
    voltageRanges: [],
    certifications: [],
  };
}

// --- SQL helpers ---

function escapeSql(val: string): string {
  return val.replace(/'/g, "''");
}

function sqlStr(val: string | null): string {
  if (val === null) return "NULL";
  return `'${escapeSql(val)}'`;
}

function shellEscape(sql: string): string {
  return sql.replace(/"/g, '\\"');
}

// --- Generate commands ---

const profile = getProfileForManufacturer(manufacturerName);
const mfrUserId = crypto.randomUUID();
const normalizedEmail = contactEmail.toLowerCase();

console.log("=".repeat(70));
console.log("MANUFACTURER SEED SCRIPT");
console.log("=".repeat(70));
console.log(`\nManufacturer: ${manufacturerName}`);
console.log(`Email: ${normalizedEmail}`);
console.log(`First Name: ${firstName ?? "(not provided)"}`);
console.log(`Last Name: ${lastName ?? "(not provided)"}`);
console.log(`User ID: ${mfrUserId}`);
console.log(`Profile: ${JSON.stringify(profile.chemistriesOffered)} chemistry, ${profile.minCapacityAh}-${profile.maxCapacityAh}Ah`);

// Step 1: Look up manufacturer_id
console.log("\n" + "-".repeat(70));
console.log("STEP 1: Look up manufacturer_id (run this first, note the id)");
console.log("-".repeat(70));

const lookupSql = `SELECT id, name FROM manufacturers WHERE name = '${escapeSql(manufacturerName)}';`;
console.log(`\nnpx wrangler d1 execute ${DB_NAME} --remote --command "${shellEscape(lookupSql)}"`);

// Step 2: Insert manufacturer_profiles
// Uses a subquery to avoid hardcoding the manufacturer_id
console.log("\n" + "-".repeat(70));
console.log("STEP 2: Insert manufacturer_profiles");
console.log("-".repeat(70));

const profileSql = `INSERT INTO manufacturer_profiles (manufacturer_id, regions_served, chemistries_offered, accepts_rfq, profile_status, min_capacity_ah, max_capacity_ah, voltage_ranges, certifications) SELECT id, '${escapeSql(JSON.stringify(profile.regionsServed))}', '${escapeSql(JSON.stringify(profile.chemistriesOffered))}', ${profile.acceptsRfq}, '${escapeSql(profile.profileStatus)}', ${profile.minCapacityAh}, ${profile.maxCapacityAh}, '${escapeSql(JSON.stringify(profile.voltageRanges))}', '${escapeSql(JSON.stringify(profile.certifications))}' FROM manufacturers WHERE name = '${escapeSql(manufacturerName)}';`;

console.log(`\nnpx wrangler d1 execute ${DB_NAME} --remote --command "${shellEscape(profileSql)}"`);

// Step 3: Insert manufacturer_users
console.log("\n" + "-".repeat(70));
console.log("STEP 3: Insert manufacturer_users");
console.log("-".repeat(70));

const userSql = `INSERT INTO manufacturer_users (id, manufacturer_id, email, first_name, last_name, role, email_verified, account_status) SELECT '${escapeSql(mfrUserId)}', id, '${escapeSql(normalizedEmail)}', ${sqlStr(firstName)}, ${sqlStr(lastName)}, 'admin', 0, 'active' FROM manufacturers WHERE name = '${escapeSql(manufacturerName)}';`;

console.log(`\nnpx wrangler d1 execute ${DB_NAME} --remote --command "${shellEscape(userSql)}"`);

// Step 4: Verification
console.log("\n" + "-".repeat(70));
console.log("STEP 4: Verify (run these after the inserts)");
console.log("-".repeat(70));

const verifyProfileSql = `SELECT mp.id, mp.manufacturer_id, m.name, mp.profile_status, mp.chemistries_offered, mp.min_capacity_ah, mp.max_capacity_ah FROM manufacturer_profiles mp JOIN manufacturers m ON mp.manufacturer_id = m.id WHERE m.name = '${escapeSql(manufacturerName)}';`;

const verifyUserSql = `SELECT id, manufacturer_id, email, role, account_status FROM manufacturer_users WHERE email = '${escapeSql(normalizedEmail)}';`;

console.log(`\nnpx wrangler d1 execute ${DB_NAME} --remote --command "${shellEscape(verifyProfileSql)}"`);
console.log(`\nnpx wrangler d1 execute ${DB_NAME} --remote --command "${shellEscape(verifyUserSql)}"`);

console.log("\n" + "=".repeat(70));
console.log("NEXT STEPS after running the commands above:");
console.log("=".repeat(70));
console.log("1. Visit /admin-13 → Manufacturers tab → confirm manufacturer appears");
console.log(`2. Trigger magic link: POST /api/v1/manufacturer/auth/login with email: ${normalizedEmail}`);
console.log("3. Check email for magic link, click through to /manufacturer/portal");
console.log("4. From a buyer account: run calculator → Request Quote → submit");
console.log("5. Check manufacturer portal for incoming RFQ");
console.log("6. Respond to RFQ via manufacturer response form");
console.log('7. Ask AI assistant "what\'s the status of my quotes?"');
