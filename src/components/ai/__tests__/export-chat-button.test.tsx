// @vitest-environment jsdom
/**
 * Tests for EBATT-268 Sprint 4 — ExportChatButton.
 *
 * The button is pure UI glue over the Sprint-3 `useExportChatPdf` hook (whose
 * own logic is covered by use-export-chat-pdf.test.ts). These cases mock the
 * hook and exercise only the button's own behaviour: label, click wiring, the
 * saved/error discriminated state, and the disabled-while-exporting gate.
 */
import {
  describe,
  it,
  expect,
  vi,
  beforeEach,
  afterEach,
} from "vitest";
import {
  render,
  screen,
  fireEvent,
  waitFor,
  cleanup,
} from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

// Mock the hook BEFORE importing the component so the module graph picks it up.
const exportChatPdfMock = vi.fn();
let exportingMock = false;
vi.mock("@/hooks/useExportChatPdf", () => ({
  useExportChatPdf: () => ({
    exportChatPdf: exportChatPdfMock,
    exporting: exportingMock,
    error: null,
  }),
}));

import ExportChatButton from "@/components/ai/ExportChatButton";

beforeEach(() => {
  exportChatPdfMock.mockReset();
  exportingMock = false;
});

afterEach(() => {
  cleanup();
});

describe("ExportChatButton", () => {
  it("T1 renders the button labelled 'Export chat to PDF'", () => {
    render(<ExportChatButton threadId="thread-1" />);
    expect(
      screen.getByRole("button", { name: "Export chat to PDF" }),
    ).toBeInTheDocument();
  });

  it("T2 click calls exportChatPdf once with the threadId prop", async () => {
    exportChatPdfMock.mockResolvedValueOnce({
      docNumber: "DC-ALPHA-CHAT_TRANSCRIPT-001",
      revisionLetter: "A",
    });
    render(<ExportChatButton threadId="thread-42" />);

    fireEvent.click(screen.getByTestId("export-chat-button"));

    await waitFor(() => {
      expect(exportChatPdfMock).toHaveBeenCalledTimes(1);
    });
    expect(exportChatPdfMock).toHaveBeenCalledWith("thread-42");
  });

  it("T3 on success shows a role=status with the doc number and revision", async () => {
    exportChatPdfMock.mockResolvedValueOnce({
      docNumber: "DC-ALPHA-CHAT_TRANSCRIPT-001",
      revisionLetter: "A",
    });
    render(<ExportChatButton threadId="thread-1" />);

    fireEvent.click(screen.getByTestId("export-chat-button"));

    const status = await screen.findByRole("status");
    expect(status).toHaveTextContent(
      "Saved as DC-ALPHA-CHAT_TRANSCRIPT-001 Rev A",
    );
  });

  it("T4 on failure shows a role=alert with the error message", async () => {
    exportChatPdfMock.mockRejectedValueOnce(new Error("Unauthenticated"));
    render(<ExportChatButton threadId="thread-1" />);

    fireEvent.click(screen.getByTestId("export-chat-button"));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Unauthenticated");
  });

  it("T5 disables the button while exporting", () => {
    exportingMock = true;
    render(<ExportChatButton threadId="thread-1" />);
    expect(screen.getByTestId("export-chat-button")).toBeDisabled();
  });
});
