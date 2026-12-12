/**
 * D1 query functions for manufacturer self-serve registration (EBATT-041 Sprint 1).
 * Sequential INSERT across 3 STRICT tables: manufacturers → manufacturer_profiles → manufacturer_users.
 * Token generation reuses pattern from magic-link.ts.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import type {
  PendingRegistration,
  RegistrationCheck,
  RegistrationResult,
} from "../../../generated/types";
import type { ManufacturerRegistration } from "@/lib/quotes/schemas";
import { approvalBatchStatements } from "./approval-batch";

const VERIFICATION_TTL_MINUTES = 60; // 1 hour for registration (longer than login's 15 min)

// --- Token generation (same pattern as magic-link.ts) ---

function generateToken(): string {
  const array = new Uint8Array(32);
  crypto.getRandomValues(array);
  return Array.from(array, (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
}

// --- Idempotency guard ---

/** Check for existing email or company name before registration. */
export async function checkExistingRegistration(
  db: D1Database,
  email: string,
  companyName: string,
): Promise<RegistrationCheck> {
  const [emailRow, companyRow] = await Promise.all([
    db
      .prepare("SELECT id FROM manufacturer_users WHERE email = ?")
      .bind(email.toLowerCase())
      .first<{ id: string }>(),
    db
      .prepare("SELECT id FROM manufacturers WHERE name = ?")
      .bind(companyName)
      .first<{ id: number }>(),
  ]);

  return {
    emailExists: emailRow !== null,
    companyExists: companyRow !== null,
  };
}

// --- Registration ---

/**
 * Register a new manufacturer: INSERT into manufacturers, manufacturer_profiles, manufacturer_users.
 * Sequential INSERTs — not atomic, but each step is idempotent-safe via UNIQUE constraints.
 * Returns userId + verificationToken for email dispatch.
 */
export async function registerManufacturer(
  db: D1Database,
  input: ManufacturerRegistration,
): Promise<RegistrationResult> {
  const now = Math.floor(Date.now() / 1000);
  const regionsJson = JSON.stringify(input.regionsServed);
  const chemistriesJson = JSON.stringify(input.chemistriesOffered);
  const token = generateToken();
  const expires = now + VERIFICATION_TTL_MINUTES * 60;

  // Step 1: INSERT into manufacturers
  const mfrResult = await db
    .prepare(
      `INSERT INTO manufacturers (name, country, website_url, created_at)
       VALUES (?, ?, ?, ?)`,
    )
    .bind(
      input.companyName,
      input.country,
      input.websiteUrl || null,
      now,
    )
    .run();

  const manufacturerId = Number(mfrResult.meta.last_row_id);

  // Step 2: INSERT into manufacturer_profiles
  await db
    .prepare(
      `INSERT INTO manufacturer_profiles
        (manufacturer_id, regions_served, chemistries_offered, profile_status, created_at, updated_at)
       VALUES (?, ?, ?, 'pending', ?, ?)`,
    )
    .bind(manufacturerId, regionsJson, chemistriesJson, now, now)
    .run();

  // Step 3: INSERT into manufacturer_users
  const userId = crypto.randomUUID();
  await db
    .prepare(
      `INSERT INTO manufacturer_users
        (id, manufacturer_id, email, first_name, last_name, role, email_verified,
         account_status, verification_token, verification_expires, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'admin', 0, 'pending', ?, ?, ?, ?)`,
    )
    .bind(
      userId,
      manufacturerId,
      input.email.toLowerCase(),
      input.firstName,
      input.lastName,
      token,
      expires,
      now,
      now,
    )
    .run();

  return { userId, verificationToken: token };
}

// --- Email verification ---

/** Verify registration email token. Single-use: clears token after verification. */
export async function verifyRegistrationEmail(
  db: D1Database,
  token: string,
): Promise<{ userId: string; email: string; firstName: string | null } | null> {
  const now = Math.floor(Date.now() / 1000);

  const user = await db
    .prepare(
      `SELECT id, email, first_name
       FROM manufacturer_users
       WHERE verification_token = ? AND verification_expires > ?`,
    )
    .bind(token, now)
    .first<{ id: string; email: string; first_name: string | null }>();

  if (!user) return null;

  // Clear token (single-use) + mark email verified
  await db
    .prepare(
      `UPDATE manufacturer_users
       SET verification_token = NULL, verification_expires = NULL,
           email_verified = 1, updated_at = ?
       WHERE id = ?`,
    )
    .bind(now, user.id)
    .run();

  return { userId: user.id, email: user.email, firstName: user.first_name };
}

// --- Admin queries ---

interface PendingRegistrationRow {
  id: number;
  manufacturer_id: number;
  company_name: string;
  email: string;
  first_name: string | null;
  last_name: string | null;
  chemistries_offered: string;
  regions_served: string;
  registered_at: number;
  email_verified: number;
}

/** Get pending registrations that have verified their email, for admin review. */
export async function getPendingRegistrations(
  db: D1Database,
): Promise<PendingRegistration[]> {
  const result = await db
    .prepare(
      `SELECT
        mp.id, mp.manufacturer_id, m.name AS company_name,
        mu.email, mu.first_name, mu.last_name,
        mp.chemistries_offered, mp.regions_served,
        mp.created_at AS registered_at, mu.email_verified
       FROM manufacturer_profiles mp
       JOIN manufacturers m ON m.id = mp.manufacturer_id
       JOIN manufacturer_users mu ON mu.manufacturer_id = mp.manufacturer_id
       WHERE mp.profile_status = 'pending' AND mu.email_verified = 1
       ORDER BY mp.created_at DESC`,
    )
    .all<PendingRegistrationRow>();

  return (result.results ?? []).map((row) => ({
    id: row.id,
    manufacturerId: row.manufacturer_id,
    companyName: row.company_name,
    email: row.email,
    firstName: row.first_name,
    lastName: row.last_name,
    chemistriesOffered: row.chemistries_offered,
    regionsServed: row.regions_served,
    registeredAt: row.registered_at,
    emailVerified: row.email_verified === 1,
  }));
}

/**
 * Approve a pending registration: activate the profile and portal users, and create + link the
 * vendor organisation with migration 0086's id scheme (EBATT-662, owner decision D3).
 */
export async function approveRegistration(
  db: D1Database,
  manufacturerId: number,
): Promise<{ changes: number }> {
  const now = Math.floor(Date.now() / 1000);
  const results = await db.batch(approvalBatchStatements(db, manufacturerId, now));
  return { changes: results[0]?.meta.changes ?? 0 };
}

/** Reject a pending registration: set profile_status to 'suspended' and suspend user account. */
export async function rejectRegistration(
  db: D1Database,
  manufacturerId: number,
  reason?: string,
): Promise<{ changes: number }> {
  const now = Math.floor(Date.now() / 1000);
  const result = await db
    .prepare(
      `UPDATE manufacturer_profiles
       SET profile_status = 'suspended', notes = ?, updated_at = ?
       WHERE manufacturer_id = ? AND profile_status = 'pending'`,
    )
    .bind(reason ?? null, now, manufacturerId)
    .run();

  // Suspend the manufacturer user account (blocks magic link login)
  if (result.meta.changes > 0) {
    await db
      .prepare(
        `UPDATE manufacturer_users
         SET account_status = 'suspended', updated_at = ?
         WHERE manufacturer_id = ?`,
      )
      .bind(now, manufacturerId)
      .run();
  }

  return { changes: result.meta.changes };
}

/**
 * Get the manufacturer user + company name for a manufacturer_id (for sending approval email).
 * Returns the admin user — first registered user for this manufacturer.
 */
export async function getManufacturerUser(
  db: D1Database,
  manufacturerId: number,
): Promise<{
  id: string;
  email: string;
  firstName: string | null;
  companyName: string;
} | null> {
  return db
    .prepare(
      `SELECT mu.id, mu.email, mu.first_name, m.name AS company_name
       FROM manufacturer_users mu
       JOIN manufacturers m ON m.id = mu.manufacturer_id
       WHERE mu.manufacturer_id = ? AND mu.role = 'admin'
       ORDER BY mu.created_at ASC
       LIMIT 1`,
    )
    .bind(manufacturerId)
    .first<{ id: string; email: string; first_name: string | null; company_name: string }>()
    .then((row) =>
      row
        ? { id: row.id, email: row.email, firstName: row.first_name, companyName: row.company_name }
        : null,
    );
}
