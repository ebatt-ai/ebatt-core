import { describe, it, expect, vi, beforeEach } from "vitest";
import { ERPNextClient, ERPNextError } from "../lib/erpnext/client";
import { ERPNextLeadClient } from "../lib/erpnext/lead-client";
import { ERPNextErrorCode } from "../lib/erpnext/types";

const mockFetch = vi.fn();
global.fetch = mockFetch;

const TEST_CONFIG = {
  baseUrl: "https://erp.example.com",
  apiKey: "test-key",
  apiSecret: "test-secret",
};

function createClient(): ERPNextClient {
  return new ERPNextClient(TEST_CONFIG);
}

function createLeadClient(): ERPNextLeadClient {
  return new ERPNextLeadClient(TEST_CONFIG);
}

describe("ERPNextClient", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("createLead", () => {
    it("should create a lead and return data", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () =>
          Promise.resolve({
            data: { name: "LEAD-001", lead_name: "Test User" },
          }),
      });

      const client = createClient();
      const lead = await client.createLead({
        lead_name: "Test User",
        email_id: "test@example.com",
        source: "Website",
        source_site: "ebatt.ai",
      });

      expect(lead.name).toBe("LEAD-001");
      expect(mockFetch).toHaveBeenCalledWith(
        "https://erp.example.com/api/resource/Lead",
        expect.objectContaining({ method: "POST" }),
      );
    });
  });

  describe("error handling", () => {
    it("should throw UNAUTHORIZED on 401", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 401,
        text: () => Promise.resolve("Unauthorized"),
      });

      const client = createClient();
      try {
        await client.createLead({ lead_name: "Test" });
        expect.fail("Should have thrown");
      } catch (error) {
        expect(error).toBeInstanceOf(ERPNextError);
        expect((error as ERPNextError).code).toBe(
          ERPNextErrorCode.UNAUTHORIZED,
        );
      }
    });

    it("should throw NOT_FOUND on 404", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 404,
        text: () => Promise.resolve("Not Found"),
      });

      const client = createLeadClient();
      try {
        await client.findLeadByEmail("missing@example.com");
        expect.fail("Should have thrown");
      } catch (error) {
        expect(error).toBeInstanceOf(ERPNextError);
        expect((error as ERPNextError).code).toBe(
          ERPNextErrorCode.NOT_FOUND,
        );
      }
    });
  });
});

describe("ERPNextLeadClient", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("findLeadByEmail", () => {
    it("should return lead when found", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () =>
          Promise.resolve({
            data: [{ name: "LEAD-001", lead_name: "Existing User" }],
          }),
      });

      const client = createLeadClient();
      const lead = await client.findLeadByEmail("existing@example.com");

      expect(lead).not.toBeNull();
      expect(lead!.name).toBe("LEAD-001");
    });

    it("should return null when not found", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve({ data: [] }),
      });

      const client = createLeadClient();
      const lead = await client.findLeadByEmail("new@example.com");

      expect(lead).toBeNull();
    });
  });

  describe("updateLead", () => {
    it("should update and return the lead", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () =>
          Promise.resolve({
            data: { name: "LEAD-001", lead_stage: "MQL" },
          }),
      });

      const client = createLeadClient();
      const lead = await client.updateLead("LEAD-001", {
        lead_stage: "MQL",
      });

      expect(lead.lead_stage).toBe("MQL");
      expect(mockFetch).toHaveBeenCalledWith(
        "https://erp.example.com/api/resource/Lead/LEAD-001",
        expect.objectContaining({ method: "PUT" }),
      );
    });
  });

  describe("upsertLead", () => {
    it("should create a new lead when email not found", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve({ data: [] }),
      });
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () =>
          Promise.resolve({
            data: { name: "LEAD-NEW", lead_name: "New User" },
          }),
      });

      const client = createLeadClient();
      const { lead, isNew } = await client.upsertLead(
        "new@example.com",
        { lead_name: "New User", email_id: "new@example.com" },
      );

      expect(isNew).toBe(true);
      expect(lead.name).toBe("LEAD-NEW");
    });

    it("should update existing lead when email found", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () =>
          Promise.resolve({
            data: [{ name: "LEAD-001", lead_name: "Existing" }],
          }),
      });
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () =>
          Promise.resolve({
            data: { name: "LEAD-001", lead_stage: "Nurture" },
          }),
      });

      const client = createLeadClient();
      const { lead, isNew } = await client.upsertLead(
        "existing@example.com",
        { lead_name: "Existing", email_id: "existing@example.com" },
        { lead_stage: "Nurture" },
      );

      expect(isNew).toBe(false);
      expect(lead.name).toBe("LEAD-001");
    });
  });

  describe("addComment", () => {
    it("should POST a Comment with correct payload", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve({ data: {} }),
      });

      const client = createLeadClient();
      await client.addComment("Lead", "LEAD-001", "Used IEEE 485 calculator");

      const [url, options] = mockFetch.mock.calls[0];
      expect(url).toBe("https://erp.example.com/api/resource/Comment");
      expect(JSON.parse(options.body)).toEqual({
        comment_type: "Info",
        reference_doctype: "Lead",
        reference_name: "LEAD-001",
        content: "Used IEEE 485 calculator",
      });
    });
  });

  describe("uploadFile", () => {
    it("should upload via multipart form data", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () =>
          Promise.resolve({
            message: { name: "FILE-001", file_url: "/files/test.pdf" },
          }),
      });

      const client = createLeadClient();
      const fileBytes = new ArrayBuffer(8);
      const result = await client.uploadFile(
        "Lead",
        "LEAD-001",
        "test.pdf",
        fileBytes,
      );

      expect(result.name).toBe("FILE-001");
      expect(result.file_url).toBe("/files/test.pdf");
      expect(mockFetch).toHaveBeenCalledWith(
        "https://erp.example.com/api/method/upload_file",
        expect.objectContaining({ method: "POST" }),
      );
    });

    it("should throw on upload failure", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 500,
        text: () => Promise.resolve("Internal Server Error"),
      });

      const client = createLeadClient();
      await expect(
        client.uploadFile("Lead", "LEAD-001", "test.pdf", new ArrayBuffer(8)),
      ).rejects.toThrow(ERPNextError);
    });
  });
});
