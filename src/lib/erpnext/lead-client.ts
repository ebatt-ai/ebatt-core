/**
 * ERPNext Lead Client
 *
 * Extends the base ERPNext client with Lead-specific CRM operations:
 * find, update, upsert, file upload, and comments.
 *
 * Split from client.ts to keep each file under 300 lines.
 */

import { ERPNextClient, ERPNextError } from "./client";
import {
  type ERPNextResponse,
  type ERPNextListResponse,
  type Lead,
  type LeadCreateData,
  type LeadUpdateData,
  ERPNextErrorCode,
} from "./types";

export class ERPNextLeadClient extends ERPNextClient {
  /**
   * Find a Lead by email address.
   * Returns null if no Lead exists with the given email.
   */
  async findLeadByEmail(email: string): Promise<Lead | null> {
    const response = await this.request<ERPNextListResponse<Lead>>(
      "GET",
      `/api/resource/Lead?filters=[["email_id","=","${encodeURIComponent(email)}"]]&limit_page_length=1&fields=["*"]`,
    );
    return response.data[0] ?? null;
  }

  /**
   * Update an existing Lead by name/ID
   */
  async updateLead(name: string, data: LeadUpdateData): Promise<Lead> {
    const response = await this.request<ERPNextResponse<Lead>>(
      "PUT",
      `/api/resource/Lead/${encodeURIComponent(name)}`,
      data,
    );
    return response.data;
  }

  /**
   * Upsert a Lead by email — update if exists, create if new.
   * Returns the Lead and whether it was newly created.
   */
  async upsertLead(
    email: string,
    createData: LeadCreateData,
    updateData?: LeadUpdateData,
  ): Promise<{ lead: Lead; isNew: boolean }> {
    const existing = await this.findLeadByEmail(email);
    if (existing) {
      const updated = await this.updateLead(
        existing.name,
        updateData ?? createData,
      );
      return { lead: updated, isNew: false };
    }
    const created = await this.createLead(createData);
    return { lead: created, isNew: true };
  }

  /**
   * Upload a file and attach it to a document.
   * Uses multipart/form-data with the Frappe upload_file API method.
   */
  async uploadFile(
    doctype: string,
    docname: string,
    filename: string,
    fileBytes: ArrayBuffer,
    isPrivate: boolean = true,
  ): Promise<{ name: string; file_url: string }> {
    const url = `${this.baseUrl}/api/method/upload_file`;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), this.timeout);

    try {
      const formData = new FormData();
      formData.append(
        "file",
        new Blob([fileBytes], { type: "application/pdf" }),
        filename,
      );
      formData.append("doctype", doctype);
      formData.append("docname", docname);
      formData.append("is_private", isPrivate ? "1" : "0");

      const response = await fetch(url, {
        method: "POST",
        headers: {
          Authorization: this.getAuthHeader(),
          Accept: "application/json",
        },
        body: formData,
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      if (!response.ok) {
        const errorBody = await response.text();
        throw this.parseError(response.status, errorBody);
      }

      const result = (await response.json()) as {
        message: { name: string; file_url: string };
      };
      return result.message;
    } catch (error) {
      clearTimeout(timeoutId);
      if (error instanceof ERPNextError) throw error;
      if (error instanceof Error && error.name === "AbortError") {
        throw new ERPNextError(
          ERPNextErrorCode.UNAVAILABLE,
          `Upload timeout after ${this.timeout}ms`,
          408,
        );
      }
      throw new ERPNextError(
        ERPNextErrorCode.UNKNOWN,
        `Upload error: ${error instanceof Error ? error.message : String(error)}`,
        500,
      );
    }
  }

  /**
   * Add an Info comment to a document (e.g., tool usage log on Lead)
   */
  async addComment(
    doctype: string,
    docname: string,
    content: string,
  ): Promise<void> {
    await this.request<ERPNextResponse<unknown>>(
      "POST",
      "/api/resource/Comment",
      {
        comment_type: "Info",
        reference_doctype: doctype,
        reference_name: docname,
        content,
      },
    );
  }
}

/**
 * Create ERPNext Lead client from environment variables.
 * Throws if required env vars are missing.
 */
export function createERPNextLeadClient(env?: {
  ERPNEXT_URL?: string;
  ERPNEXT_API_KEY?: string;
  ERPNEXT_API_SECRET?: string;
}): ERPNextLeadClient {
  const baseUrl = env?.ERPNEXT_URL || process.env.ERPNEXT_URL;
  const apiKey = env?.ERPNEXT_API_KEY || process.env.ERPNEXT_API_KEY;
  const apiSecret = env?.ERPNEXT_API_SECRET || process.env.ERPNEXT_API_SECRET;

  if (!baseUrl) throw new Error("ERPNEXT_URL environment variable is required");
  if (!apiKey) throw new Error("ERPNEXT_API_KEY environment variable is required");
  if (!apiSecret) throw new Error("ERPNEXT_API_SECRET environment variable is required");

  return new ERPNextLeadClient({ baseUrl, apiKey, apiSecret });
}
