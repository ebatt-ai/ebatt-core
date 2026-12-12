// @vitest-environment jsdom
/**
 * EBATT-730 Sprint 3 — the file list (plan §S3.7 6c).
 *
 * Renders ArtefactList directly with full ReviewArtefactSummary fixtures (12 fields, fixed
 * timestamps). The component sends no request: each Download link is an anchor whose href is the
 * shipped builder's path. No timers, no clock.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

import ArtefactList from "@/components/admin-interviews/ArtefactList";
import {
  ARTEFACT_UNTRUSTED_NOTE, artefactDownloadRequest, artefactSizeLabel,
} from "@/lib/interviews/operator-api";
import type { ReviewArtefactSummary } from "@/lib/interviews/response-detail";

const OPERATOR_ONLY_NOTE = "Files are served to operator staff only, never through a public link.";

function artefact(overrides: Partial<ReviewArtefactSummary> = {}): ReviewArtefactSummary {
  return {
    id: "iart-1",
    respondentId: "respd-1",
    responseId: "resp-1",
    questionId: "A4.08",
    fileName: "quote.pdf",
    contentType: "application/pdf",
    sizeBytes: 2048,
    sha256: "0".repeat(64),
    description: "The signed quote",
    uploadedBy: "respd-1",
    status: "stored",
    createdAt: "2026-11-10T09:20:00Z",
    ...overrides,
  };
}

afterEach(cleanup);

describe("EBATT-730 Sprint 3 — ArtefactList", () => {
  it("case 1: each file lists its name, type, size and a download link to the operator route", () => {
    const first = artefact();
    const second = artefact({ id: "iart-2", fileName: "sheet.xlsx", contentType: "application/vnd.ms-excel", sizeBytes: 1025 });
    render(<ArtefactList artefacts={[first, second]} />);

    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    expect(screen.getByText("quote.pdf")).toBeInTheDocument();
    expect(screen.getByText(/application\/pdf/).textContent).toContain(artefactSizeLabel(2048));
    expect(screen.getByText(/application\/vnd\.ms-excel/).textContent).toContain(artefactSizeLabel(1025));

    const link = screen.getByRole("link", { name: "Download quote.pdf" });
    expect(link).toHaveAttribute("href", artefactDownloadRequest("iart-1").path);
    expect(link).toHaveAttribute("download");
    expect(screen.getByRole("link", { name: "Download sheet.xlsx" }))
      .toHaveAttribute("href", artefactDownloadRequest("iart-2").path);
  });

  it("case 2: the untrusted-file note precedes the list when files exist, and is absent otherwise", () => {
    const { rerender } = render(<ArtefactList artefacts={[artefact()]} />);
    const note = screen.getByText(ARTEFACT_UNTRUSTED_NOTE);
    const list = screen.getByRole("list");
    expect(note.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    rerender(<ArtefactList artefacts={[]} />);
    expect(screen.queryByText(ARTEFACT_UNTRUSTED_NOTE)).toBeNull();
  });

  it("case 3: no files reads No files uploaded and renders no list", () => {
    render(<ArtefactList artefacts={[]} />);
    expect(screen.getByText("No files uploaded.")).toBeInTheDocument();
    expect(screen.queryByRole("list")).toBeNull();

    cleanup();
    render(<ArtefactList artefacts={[artefact()]} />);
    expect(screen.queryByText("No files uploaded.")).toBeNull();
  });

  it("case 4: the operator-only sentence renders whether or not files exist", () => {
    const { rerender } = render(<ArtefactList artefacts={[]} />);
    expect(screen.getByText(OPERATOR_ONLY_NOTE)).toBeInTheDocument();
    rerender(<ArtefactList artefacts={[artefact()]} />);
    expect(screen.getByText(OPERATOR_ONLY_NOTE)).toBeInTheDocument();
  });

  it("case 5: respondent-supplied name and description render as literal text", () => {
    render(<ArtefactList artefacts={[artefact({ fileName: "<b>x</b>.pdf", description: "<img src=x>" })]} />);
    const section = screen.getByRole("region", { name: "Files" });
    expect(screen.getByText("<b>x</b>.pdf").textContent).toBe("<b>x</b>.pdf");
    expect(screen.getByText("<img src=x>").textContent).toBe("<img src=x>");
    expect(section.querySelector("b")).toBeNull();
    expect(section.querySelector("img")).toBeNull();
  });

  it("case 6: the question is named only when stored, and a null description renders nothing", () => {
    const { rerender } = render(<ArtefactList artefacts={[artefact({ questionId: "A4.08", description: null })]} />);
    expect(screen.getByText(/question A4\.08/)).toBeInTheDocument();

    rerender(<ArtefactList artefacts={[artefact({ questionId: null })]} />);
    expect(screen.queryByText(/question /)).toBeNull();
  });

  it("case 7: the section is a region named Files", () => {
    render(<ArtefactList artefacts={[]} />);
    expect(screen.getByRole("region", { name: "Files" })).toBeInTheDocument();
  });

  it("case 8: the Download link keeps its route and download semantics and takes the button classes", () => {
    render(<ArtefactList artefacts={[artefact()]} />);
    const link = screen.getByRole("link", { name: "Download quote.pdf" });
    expect(link).toHaveAttribute("href", artefactDownloadRequest("iart-1").path);
    expect(link).toHaveAttribute("download");
    expect(link).toHaveClass("ui-button", "min-h-[44px]");
  });
});
