/**
 * Lead Pipeline Integration Tests
 *
 * These tests call REAL external services (ERPNext, Listmonk).
 * They require credentials in .env.local and are skipped in CI.
 *
 * Run manually: npm run test:integration
 *
 * Test data uses `test-e2e-{timestamp}@ebatt-test.invalid` pattern.
 * Cleanup is attempted in afterAll — if it fails, test data remains
 * but uses an invalid email domain so it won't affect real leads.
 */

import { describe, it, expect, afterAll } from "vitest";
import { captureLeadAsync } from "@/lib/lead-pipeline/capture";
import { createERPNextLeadClient } from "@/lib/erpnext/lead-client";
import { createListmonkClient } from "@/lib/lead-pipeline/clients/listmonk-client";
import { fireWebhook } from "@/lib/lead-pipeline/webhook/fire-webhook";
import type { LeadCaptureInput } from "@/lib/lead-pipeline/schemas";

// ============================================================================
// Environment check — skip all if credentials missing
// ============================================================================

const hasERPNextCreds =
  !!process.env.ERPNEXT_URL &&
  !!process.env.ERPNEXT_API_KEY &&
  !!process.env.ERPNEXT_API_SECRET;

const hasListmonkCreds =
  !!process.env.LISTMONK_URL &&
  !!process.env.LISTMONK_USERNAME &&
  !!process.env.LISTMONK_PASSWORD;

const hasWebhookUrl = !!process.env.N8N_WEBHOOK_URL;

// ============================================================================
// Test data
// ============================================================================

const TEST_TIMESTAMP = Date.now();
const TEST_EMAIL = `test-e2e-${TEST_TIMESTAMP}@ebatt-test.invalid`;
const TEST_NAME = `E2E Test User ${TEST_TIMESTAMP}`;
const TEST_COMPANY = "E2E Test Company";

const testLeadInput: LeadCaptureInput = {
  email: TEST_EMAIL,
  fullName: TEST_NAME,
  company: TEST_COMPANY,
  calculatorType: "ieee-485",
  consent: false,
};

// Track created resources for cleanup
const cleanup: {
  erpnextLeadName?: string;
  listmonkSubscriberId?: number;
} = {};

// ============================================================================
// ERPNext Integration Tests
// ============================================================================

describe("ERPNext Integration", () => {
  const describeOrSkip = hasERPNextCreds ? describe : describe.skip;

  describeOrSkip("with real ERPNext credentials", () => {
    it("healthCheck returns ok and version", async () => {
      const client = createERPNextLeadClient();
      const result = await client.healthCheck();

      expect(result.ok).toBe(true);
      expect(result.version).toBeDefined();
      expect(typeof result.version).toBe("string");
    });

    it("captureLeadAsync creates lead in ERPNext", async () => {
      const result = await captureLeadAsync(testLeadInput);

      expect(result.erpnext.success).toBe(true);
      expect(result.erpnext.leadName).toBeDefined();
      expect(result.erpnext.isNew).toBe(true);

      // Save for cleanup
      if (result.erpnext.leadName) {
        cleanup.erpnextLeadName = result.erpnext.leadName;
      }
    });

    it("captureLeadAsync updates existing lead on second call", async () => {
      // Second call with same email should update, not duplicate
      const result = await captureLeadAsync(testLeadInput);

      expect(result.erpnext.success).toBe(true);
      expect(result.erpnext.leadName).toBeDefined();
      expect(result.erpnext.isNew).toBe(false);
    });

    it("findLeadByEmail returns the created test lead", async () => {
      const client = createERPNextLeadClient();
      const lead = await client.findLeadByEmail(TEST_EMAIL);

      expect(lead).not.toBeNull();
      expect(lead?.email_id).toBe(TEST_EMAIL);
    });
  });
});

// ============================================================================
// Listmonk Integration Tests
// ============================================================================

describe("Listmonk Integration", () => {
  const describeOrSkip = hasListmonkCreds ? describe : describe.skip;

  describeOrSkip("with real Listmonk credentials", () => {
    it("healthCheck returns ok", async () => {
      const client = createListmonkClient();
      expect(client).not.toBeNull();

      const result = await client!.healthCheck();
      expect(result.ok).toBe(true);
    });

    it("upsertSubscriber creates subscriber with test email", async () => {
      const client = createListmonkClient();
      expect(client).not.toBeNull();

      // Use transactional list (19) for test — lowest impact
      const result = await client!.upsertSubscriber(
        TEST_EMAIL,
        TEST_NAME,
        [19],
        { source: "integration-test", test_run: String(TEST_TIMESTAMP) },
      );

      expect(result.success).toBe(true);
      expect(result.subscriberId).toBeGreaterThan(0);

      // Save for cleanup
      if (result.subscriberId) {
        cleanup.listmonkSubscriberId = result.subscriberId;
      }
    });
  });
});

// ============================================================================
// Webhook Integration Tests
// ============================================================================

describe("Webhook Integration", () => {
  const describeOrSkip = hasWebhookUrl ? describe : describe.skip;

  describeOrSkip("with real webhook URL", () => {
    it("fireWebhook delivers payload and returns success", async () => {
      const webhookUrl = process.env.N8N_WEBHOOK_URL!;
      const webhookSecret = process.env.N8N_WEBHOOK_SECRET;

      const result = await fireWebhook(
        webhookUrl,
        {
          event: "test.integration",
          source_site: "ebatt.ai",
          email: TEST_EMAIL,
          timestamp: new Date().toISOString(),
          test: true,
        },
        webhookSecret,
      );

      expect(result.success).toBe(true);
      expect(result.statusCode).toBeGreaterThanOrEqual(200);
      expect(result.statusCode).toBeLessThan(300);
    });
  });
});

// ============================================================================
// Graceful Degradation Tests (no external services needed)
// ============================================================================

describe("Graceful Degradation", () => {
  it("captureLeadAsync handles ERPNext down gracefully", async () => {
    // Temporarily set a bad URL
    const originalUrl = process.env.ERPNEXT_URL;
    process.env.ERPNEXT_URL = "https://erpnext-does-not-exist.invalid";

    try {
      const result = await captureLeadAsync({
        ...testLeadInput,
        email: `degradation-test-${TEST_TIMESTAMP}@ebatt-test.invalid`,
      });

      // Should NOT throw — returns structured error
      expect(result.erpnext.success).toBe(false);
      expect(result.erpnext.error).toBeDefined();
    } finally {
      // Restore original URL
      if (originalUrl) {
        process.env.ERPNEXT_URL = originalUrl;
      } else {
        delete process.env.ERPNEXT_URL;
      }
    }
  });

  it("captureLeadAsync handles Listmonk down gracefully", async () => {
    const originalUrl = process.env.LISTMONK_URL;
    process.env.LISTMONK_URL = "https://listmonk-does-not-exist.invalid";

    try {
      const result = await captureLeadAsync({
        ...testLeadInput,
        email: `degradation-test-lm-${TEST_TIMESTAMP}@ebatt-test.invalid`,
      });

      expect(result.listmonk.success).toBe(false);
      expect(result.listmonk.error).toBeDefined();
    } finally {
      if (originalUrl) {
        process.env.LISTMONK_URL = originalUrl;
      } else {
        delete process.env.LISTMONK_URL;
      }
    }
  });

  it("captureLeadAsync handles webhook down gracefully", async () => {
    const originalUrl = process.env.N8N_WEBHOOK_URL;
    process.env.N8N_WEBHOOK_URL =
      "https://webhook-does-not-exist.invalid/test";

    try {
      const result = await captureLeadAsync({
        ...testLeadInput,
        email: `degradation-test-wh-${TEST_TIMESTAMP}@ebatt-test.invalid`,
      });

      expect(result.webhook.success).toBe(false);
      expect(result.webhook.error).toBeDefined();
    } finally {
      if (originalUrl) {
        process.env.N8N_WEBHOOK_URL = originalUrl;
      } else {
        delete process.env.N8N_WEBHOOK_URL;
      }
    }
  });
});

// ============================================================================
// Cleanup
// ============================================================================

afterAll(async () => {
  const errors: string[] = [];

  // Clean up ERPNext test lead
  if (cleanup.erpnextLeadName && hasERPNextCreds) {
    try {
      const client = createERPNextLeadClient();
      await (client as unknown as { request: (method: string, path: string) => Promise<unknown> })
        .request("DELETE", `/api/resource/Lead/${cleanup.erpnextLeadName}`);
    } catch (error) {
      errors.push(
        `ERPNext cleanup failed for ${cleanup.erpnextLeadName}: ${error}`,
      );
    }
  }

  // Clean up Listmonk test subscriber
  if (cleanup.listmonkSubscriberId && hasListmonkCreds) {
    try {
      const client = createListmonkClient();
      if (client) {
        // Listmonk doesn't have a delete method on our client,
        // but the subscriber uses an invalid email domain so it's harmless
      }
    } catch (error) {
      errors.push(
        `Listmonk cleanup failed for subscriber ${cleanup.listmonkSubscriberId}: ${error}`,
      );
    }
  }

  if (errors.length > 0) {
    console.warn("Integration test cleanup warnings:", errors);
  }
});
