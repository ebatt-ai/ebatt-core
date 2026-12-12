// @vitest-environment jsdom
/**
 * EBATT-556 Sprint 3 (#1236) — the four chat write tools without a card of their own
 * show a SAVED receipt naming what was written; a non-write or unrecognisable result
 * falls back to GenericCard, and `{ error }` still routes to ErrorCard.
 */
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

import { writeReceipt, WriteReceiptCard } from "../write-receipt-cards";
import { GenericCard, ErrorCard } from "../shared-cards";
import { getToolCard } from "../../ToolResultCard";

afterEach(() => {
  cleanup();
});

const FIXTURES: Record<string, Record<string, unknown>> = {
  saveDeliverableToRegister: {
    docRegisterId: "r1", docVersionId: "v1", revisionLetter: "A", docNumber: "PRJ-ELE-001", sha256: "abc", createdAt: 1,
  },
  createTransmittal: { transmittalId: "t1", itemCount: 2, recipientCount: 1, purposeCode: "IFR" },
  manageRFI: { action: "create", rfiId: "rfi-1", title: "Cable size?", linkCount: 0 },
  retryDocumentExtraction: { success: true, retried: true, uploadId: "u1", filename: "spec.pdf", status: "review" },
};

describe("WriteReceiptCard", () => {
  it("should name the document and revision saved to the register", () => {
    render(getToolCard("saveDeliverableToRegister", FIXTURES.saveDeliverableToRegister));
    expect(screen.getByTestId("write-receipt-card-shell")).toBeInTheDocument();
    expect(screen.getByText("SAVED")).toBeInTheDocument();
    expect(screen.getByText("Saved to the project register")).toBeInTheDocument();
    expect(screen.getByText("PRJ-ELE-001")).toBeInTheDocument();
    expect(screen.getByText("A", { exact: true })).toBeInTheDocument();
    expect(screen.queryByText("abc")).toBeNull();
  });

  it("should show the transmittal's purpose, document and recipient counts", () => {
    render(getToolCard("createTransmittal", FIXTURES.createTransmittal));
    expect(screen.getByText("Transmittal issued")).toBeInTheDocument();
    for (const text of ["IFR", "2", "1", "Purpose", "Documents", "Recipients"]) {
      expect(screen.getByText(text, { exact: true })).toBeInTheDocument();
    }
  });

  it("should receipt RFI create and transition, and leave list on GenericCard", () => {
    render(getToolCard("manageRFI", FIXTURES.manageRFI));
    expect(screen.getByText("RFI created")).toBeInTheDocument();
    expect(screen.getByText("Cable size?")).toBeInTheDocument();
    expect(screen.getByText("0", { exact: true })).toBeInTheDocument();
    cleanup();

    render(getToolCard("manageRFI", { action: "transition", rfiId: "rfi-1", newStatus: "ANSWERED" }));
    expect(screen.getByText("RFI status changed")).toBeInTheDocument();
    expect(screen.getByText("ANSWERED")).toBeInTheDocument();

    const list = { action: "list", rfis: [] };
    expect(writeReceipt("manageRFI", list)).toBeNull();
    expect(getToolCard("manageRFI", list).type).toBe(GenericCard);
  });

  it("should receipt a successful extraction retry", () => {
    render(getToolCard("retryDocumentExtraction", FIXTURES.retryDocumentExtraction));
    expect(screen.getByText("Extraction re-run")).toBeInTheDocument();
    expect(screen.getByText("spec.pdf")).toBeInTheDocument();
    expect(screen.getByText("review")).toBeInTheDocument();
    expect(writeReceipt("retryDocumentExtraction", { success: false, filename: "spec.pdf" })).toBeNull();
  });

  it("should fall back to GenericCard when a write result has nothing recognisable", () => {
    expect(writeReceipt("saveDeliverableToRegister", {})).toBeNull();
    expect(getToolCard("saveDeliverableToRegister", {}).type).toBe(GenericCard);
    expect(writeReceipt("saveDeliverableToRegister", { docNumber: "  " })).toBeNull();
    expect(() => getToolCard("createTransmittal", null)).not.toThrow();
    expect(getToolCard("createTransmittal", null).type).toBe(GenericCard);
  });

  it("should route all four write tools to WriteReceiptCard, and their errors to ErrorCard", () => {
    for (const [name, out] of Object.entries(FIXTURES)) {
      expect(getToolCard(name, out).type).toBe(WriteReceiptCard);
      expect(getToolCard(name, { error: "x" }).type).toBe(ErrorCard);
    }
  });

  it("should not route other tools to receipts", () => {
    expect(writeReceipt("listProjectFacts", { docNumber: "X" })).toBeNull();
  });
});
