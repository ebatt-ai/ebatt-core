// @vitest-environment jsdom
/**
 * EBATT-714 Sprint 5 — EvidenceUploadForm (spec §5 Sprint 5 cases 3–4, amended by A3(a)).
 *
 * A3(a): the console stores a multipart PDF only. There is no URL input, no mode switch and no copy
 * offering a mirror; case 3.6 asserts that absence. The multipart POST sets no `Content-Type`, so the
 * browser writes the boundary. A 400/422 shows the server's message and reports nothing stored.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import type { EvidenceDocument } from "@/lib/products/evidence-types";
import EvidenceUploadForm from "@/app/admin-catalogue-review/EvidenceUploadForm";

const PDF = (): File => new File(["%PDF-1.4"], "a.pdf", { type: "application/pdf" });

function evidenceDocument(): EvidenceDocument {
  return {
    id: "pdoc_ev_777",
    documentType: "datasheet",
    title: "RA-714 evidence",
    issuer: null,
    issuedDate: "2026-10-01",
    sourceUrl: "/api/v1/admin/catalogue/evidence/pdoc_ev_777",
    sha256: "ab12cd",
    sizeBytes: 1024,
    mimeType: "application/pdf",
    createdAt: "2026-10-02T00:00:00Z",
  };
}

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return { ok, status, json: async () => body } as unknown as Response;
}

function stubFetch(response: Response) {
  const mock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit): Promise<Response> => response);
  vi.stubGlobal("fetch", mock);
  return mock;
}

function fill(view: ReturnType<typeof render>, options: { issuer?: string } = {}): File {
  fireEvent.change(screen.getByLabelText("Document type"), { target: { value: "datasheet" } });
  fireEvent.change(screen.getByLabelText("Title"), { target: { value: "RA-714 evidence" } });
  if (options.issuer !== undefined) fireEvent.change(screen.getByLabelText("Issuer"), { target: { value: options.issuer } });
  fireEvent.change(screen.getByLabelText("Document date"), { target: { value: "2026-10-01" } });
  const pdf = PDF();
  const input = view.container.querySelector('input[type="file"]') as HTMLInputElement;
  fireEvent.change(input, { target: { files: [pdf] } });
  return pdf;
}

function submit(view: ReturnType<typeof render>): void {
  fireEvent.submit(view.container.querySelector("form") as HTMLFormElement);
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("EvidenceUploadForm (EBATT-714)", () => {
  it("should list the five evidence types and start empty", () => {
    render(<EvidenceUploadForm onStored={vi.fn()} />);
    const select = screen.getByLabelText("Document type") as HTMLSelectElement;
    expect(select.value).toBe("");
    expect(Array.from(select.options).map((option) => option.textContent)).toEqual([
      "Choose a document type",
      "datasheet",
      "test_report",
      "vendor_statement",
      "price_list",
      "other",
    ]);
  });

  it("should keep submit disabled until a type, title, date and file are all present", () => {
    const view = render(<EvidenceUploadForm onStored={vi.fn()} />);
    const button = (): HTMLElement => screen.getByRole("button");
    expect(button()).toBeDisabled();

    fireEvent.change(screen.getByLabelText("Document type"), { target: { value: "datasheet" } });
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "RA-714 evidence" } });
    fireEvent.change(screen.getByLabelText("Document date"), { target: { value: "2026-10-01" } });
    expect(button()).toBeDisabled();

    const input = view.container.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [PDF()] } });
    expect(button()).toBeEnabled();

    fireEvent.change(screen.getByLabelText("Document date"), { target: { value: "" } });
    expect(button()).toBeDisabled();
  });

  it("should post a multipart body with no Content-Type and omit an empty issuer", async () => {
    const fetchMock = stubFetch(jsonResponse({ success: true, result: { document: evidenceDocument() } }, true, 201));
    const view = render(<EvidenceUploadForm onStored={vi.fn()} />);
    const pdf = fill(view);
    submit(view);

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/v1/admin/catalogue/evidence");
    expect(init).toMatchObject({ method: "POST", credentials: "include", cache: "no-store" });
    expect(JSON.stringify(init?.headers ?? {}).toLowerCase()).not.toContain("content-type");
    const body = init?.body as FormData;
    expect(body).toBeInstanceOf(FormData);
    expect(body.get("file")).toBe(pdf);
    expect(body.get("documentType")).toBe("datasheet");
    expect(body.get("title")).toBe("RA-714 evidence");
    expect(body.get("issuedDate")).toBe("2026-10-01");
    expect(body.get("issuer")).toBeNull();
  });

  it("should append the issuer when one is typed", async () => {
    const fetchMock = stubFetch(jsonResponse({ success: true, result: { document: evidenceDocument() } }, true, 201));
    const view = render(<EvidenceUploadForm onStored={vi.fn()} />);
    fill(view, { issuer: "Alpha Cells" });
    submit(view);

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const body = fetchMock.mock.calls[0][1]?.body as FormData;
    expect(body.get("issuer")).toBe("Alpha Cells");
  });

  it("should call onStored with the document and show its title and sha256 on a 201", async () => {
    const document = evidenceDocument();
    const onStored = vi.fn();
    stubFetch(jsonResponse({ success: true, result: { document } }, true, 201));
    const view = render(<EvidenceUploadForm onStored={onStored} />);
    fill(view);
    submit(view);

    await waitFor(() => expect(onStored).toHaveBeenCalledTimes(1));
    expect(onStored).toHaveBeenCalledWith(document);
    expect(await screen.findByText("Stored RA-714 evidence · sha256 ab12cd")).toBeInTheDocument();
  });

  it("should show the server's message and report nothing stored on a 400", async () => {
    const onStored = vi.fn();
    stubFetch(jsonResponse({ success: false, error: { message: "Invalid multipart body" } }, false, 400));
    const view = render(<EvidenceUploadForm onStored={onStored} />);
    fill(view);
    submit(view);

    expect(await screen.findByText("Invalid multipart body")).toBeInTheDocument();
    expect(onStored).not.toHaveBeenCalled();
    expect(screen.queryByText(/^Stored /)).toBeNull();
  });

  it("should show the server's message and report nothing stored on a 422", async () => {
    const onStored = vi.fn();
    stubFetch(jsonResponse({ success: false, error: { message: "The document could not be reached" } }, false, 422));
    const view = render(<EvidenceUploadForm onStored={onStored} />);
    fill(view);
    submit(view);

    expect(await screen.findByText("The document could not be reached")).toBeInTheDocument();
    expect(onStored).not.toHaveBeenCalled();
    expect(screen.queryByText(/^Stored /)).toBeNull();
  });

  it("should offer no URL or mirror way in (A3(a))", () => {
    const { container } = render(<EvidenceUploadForm onStored={vi.fn()} />);
    const text = container.textContent ?? "";
    expect(text).not.toMatch(/https?:\/\//);
    expect(text).not.toMatch(/url|mirror/i);
    expect(screen.queryByLabelText(/url/i)).toBeNull();
    expect(container.querySelectorAll('input[type="file"]')).toHaveLength(1);
    expect(screen.getAllByRole("button")).toHaveLength(1);
  });
});
