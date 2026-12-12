// @vitest-environment jsdom
/**
 * EBATT-680 Sprint 1 + Sprint 2 + Sprint 3: PublisherConsoleClient.
 *
 * `fetch` is stubbed per URL (the org-members-client.test.tsx pattern). Proves
 * the section, heading and seeding copy render before the list answers, a 200
 * list renders its rows with status labels, the API denial lands in an alert
 * with no table, a network failure shows the fallback, the first request is
 * exactly the screen's documented call, the truncation and empty notes, the
 * filter's visibility and query, the filtered-empty text, that History fetches
 * the selected code's versions, and Sprint 3's role-gated withdraw (viewer sees
 * no control, admin/owner do, live rows only, every outcome reloads the list).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

import PublisherConsoleClient from "@/components/publisher/PublisherConsoleClient";
import { makeDcSystemRow } from "@/__tests__/fixtures/publisher-dc-system-row";

const LIST_PATH = "/api/v1/publisher/standard-systems?status=live";
const HISTORY_PATH = "/api/v1/publisher/standard-systems?status=all&systemCode=RA680-A";
const WITHDRAW_PATH = "/api/v1/publisher/standard-systems/withdraw";
const ROLE_PATH = "/api/v1/orgs/current";
const SEEDING_COPY = { headline: "Free during launch", detail: "Live count detail." };

const okList = (rows: unknown[], truncated = false) => ({
  ok: true,
  status: 200,
  json: async () => ({ success: true, result: { orgId: "org_kereru", rows, truncated } }),
});

const denyJson = (status: number, message: string) => ({
  ok: false,
  status,
  json: async () => ({ success: false, error: { message } }),
});

const okRole = (membershipRole: string | null) => ({
  ok: true,
  status: 200,
  json: async () => ({ success: true, result: { membershipRole } }),
});

const okWithdraw = (withdrawn = 1, systemCode = "RA680-A") => ({
  ok: true,
  status: 200,
  json: async () => ({
    success: true,
    result: { withdrawn, systemCode, id: 1, version: 1, rows: [{ id: 1, version: 1 }] },
  }),
});

let mockFetch: ReturnType<typeof vi.fn>;

beforeEach(() => {
  mockFetch = vi.fn();
  vi.stubGlobal("fetch", mockFetch);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("PublisherConsoleClient (EBATT-680)", () => {
  it("renders the section and heading while the list is still pending", () => {
    mockFetch.mockImplementation(() => new Promise(() => {}));
    render(<PublisherConsoleClient seedingCopy={SEEDING_COPY} />);

    expect(screen.getByTestId("publisher-console-page")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Standard systems", level: 1 })).toBeInTheDocument();
  });

  it("renders the seeding copy in every state", async () => {
    mockFetch.mockImplementation(() => new Promise(() => {}));
    render(<PublisherConsoleClient seedingCopy={SEEDING_COPY} />);

    const pending = screen.getByTestId("publisher-seeding-copy");
    expect(within(pending).getByText("Free during launch")).toBeInTheDocument();
    expect(within(pending).getByText("Live count detail.")).toBeInTheDocument();

    cleanup();
    mockFetch.mockResolvedValue(denyJson(403, "Not a publisher."));
    render(<PublisherConsoleClient seedingCopy={SEEDING_COPY} />);

    expect(await screen.findByRole("alert")).toHaveTextContent("Not a publisher.");
    const denied = screen.getByTestId("publisher-seeding-copy");
    expect(within(denied).getByText("Free during launch")).toBeInTheDocument();
    expect(within(denied).getByText("Live count detail.")).toBeInTheDocument();
  });

  it("renders one table row per returned row with status labels and no other code", async () => {
    mockFetch.mockResolvedValue(
      okList([
        makeDcSystemRow({ id: 1, system_code: "RA680-A", status: "published" }),
        makeDcSystemRow({
          id: 2,
          system_code: "RA680-P",
          version: 1,
          status: "pending_review",
          published_at: null,
        }),
      ]),
    );
    render(<PublisherConsoleClient seedingCopy={SEEDING_COPY} />);

    expect(await screen.findByText("RA680-A")).toBeInTheDocument();
    expect(screen.getByText("RA680-P")).toBeInTheDocument();
    expect(screen.queryByText("RA680-S")).not.toBeInTheDocument();
    const rows = screen.getAllByRole("row");
    expect(rows).toHaveLength(3); // header + two body rows
    expect(within(rows[1]).getByText("Published")).toBeInTheDocument();
    expect(within(rows[2]).getByText("Pending review")).toBeInTheDocument();
  });

  it("shows the API denial in an alert and no table", async () => {
    mockFetch.mockResolvedValue(
      denyJson(403, "Your organisation does not hold the C1 capability."),
    );
    render(<PublisherConsoleClient seedingCopy={SEEDING_COPY} />);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Your organisation does not hold the C1 capability.",
    );
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("shows the fallback message when the request rejects", async () => {
    mockFetch.mockRejectedValue(new Error("network down"));
    render(<PublisherConsoleClient seedingCopy={SEEDING_COPY} />);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The request failed. Reload the page and try again.",
    );
  });

  it("requests the live list with credentials and no cache", async () => {
    mockFetch.mockResolvedValue(okList([]));
    render(<PublisherConsoleClient seedingCopy={SEEDING_COPY} />);

    await waitFor(() => expect(mockFetch).toHaveBeenCalled());
    expect(mockFetch.mock.calls[0][0]).toBe(LIST_PATH);
    expect(mockFetch.mock.calls[0][1]).toMatchObject({
      credentials: "include",
      cache: "no-store",
    });
  });

  it("renders the truncation note", async () => {
    mockFetch.mockResolvedValue(okList([makeDcSystemRow({ id: 1 })], true));
    render(<PublisherConsoleClient seedingCopy={SEEDING_COPY} />);

    expect(await screen.findByText("Showing the first 1000 rows.")).toBeInTheDocument();
  });

  it("renders the empty line when the default list has no rows", async () => {
    mockFetch.mockResolvedValue(okList([]));
    render(<PublisherConsoleClient seedingCopy={SEEDING_COPY} />);

    expect(await screen.findByText("No live standard systems.")).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("fetches the selected code's versions when History is pressed, and Close hides them", async () => {
    mockFetch.mockImplementation((url: string) => {
      if (url === LIST_PATH) {
        return Promise.resolve(okList([makeDcSystemRow({ id: 1, system_code: "RA680-A" })]));
      }
      if (url === "/api/v1/publisher/standard-systems?status=all&systemCode=RA680-A") {
        return Promise.resolve(
          okList([
            makeDcSystemRow({ id: 12, system_code: "RA680-A", version: 2, status: "published" }),
            makeDcSystemRow({ id: 11, system_code: "RA680-A", version: 1, status: "superseded" }),
          ]),
        );
      }
      return Promise.reject(new Error(`unexpected fetch ${url}`));
    });
    render(<PublisherConsoleClient seedingCopy={SEEDING_COPY} />);

    fireEvent.click(await screen.findByRole("button", { name: "History of RA680-A" }));

    expect(
      await screen.findByRole("heading", { name: "Version history of RA680-A" }),
    ).toBeInTheDocument();
    const historyCalls = mockFetch.mock.calls.filter(([url]) => url === HISTORY_PATH);
    expect(historyCalls).toHaveLength(1);

    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(
      screen.queryByRole("heading", { name: "Version history of RA680-A" }),
    ).not.toBeInTheDocument();
  });

  it("reloads with the filter's query after Apply", async () => {
    mockFetch.mockImplementation((url: string) => {
      if (url === LIST_PATH) {
        return Promise.resolve(okList([makeDcSystemRow({ id: 1, system_code: "RA680-A" })]));
      }
      return Promise.resolve(okList([]));
    });
    render(<PublisherConsoleClient seedingCopy={SEEDING_COPY} />);

    await screen.findByRole("form", { name: "Filter standard systems" });
    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "all" } });
    fireEvent.change(screen.getByLabelText("Battery voltage"), { target: { value: "48" } });
    fireEvent.change(screen.getByLabelText("System code"), { target: { value: "PB-1" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));

    await waitFor(() =>
      expect(mockFetch.mock.calls.map(([url]) => url)).toContain(
        "/api/v1/publisher/standard-systems?status=all&batteryVoltage=48&systemCode=PB-1",
      ),
    );
  });

  it("never shows the filter to a non-publisher", async () => {
    mockFetch.mockResolvedValue(denyJson(403, "Not a publisher."));
    render(<PublisherConsoleClient seedingCopy={SEEDING_COPY} />);

    expect(await screen.findByRole("alert")).toHaveTextContent("Not a publisher.");
    expect(
      screen.queryByRole("form", { name: "Filter standard systems" }),
    ).not.toBeInTheDocument();
  });

  it("keeps the filter and shows the server message when a filtered query is rejected", async () => {
    mockFetch.mockImplementation((url: string) => {
      if (url === LIST_PATH) {
        return Promise.resolve(okList([makeDcSystemRow({ id: 1, system_code: "RA680-A" })]));
      }
      return Promise.resolve(denyJson(400, "Invalid publisher catalogue query"));
    });
    render(<PublisherConsoleClient seedingCopy={SEEDING_COPY} />);

    await screen.findByRole("form", { name: "Filter standard systems" });
    fireEvent.change(screen.getByLabelText("Battery voltage"), { target: { value: "48" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Invalid publisher catalogue query",
    );
    expect(
      screen.getByRole("form", { name: "Filter standard systems" }),
    ).toBeInTheDocument();
  });

  it("distinguishes a filtered empty result from the default empty list", async () => {
    mockFetch.mockImplementation((url: string) => {
      if (url === LIST_PATH) {
        return Promise.resolve(okList([makeDcSystemRow({ id: 1, system_code: "RA680-A" })]));
      }
      if (url === "/api/v1/publisher/standard-systems?status=withdrawn") {
        return Promise.resolve(okList([]));
      }
      return Promise.reject(new Error(`unexpected fetch ${url}`));
    });
    render(<PublisherConsoleClient seedingCopy={SEEDING_COPY} />);

    await screen.findByRole("form", { name: "Filter standard systems" });
    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "withdrawn" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));

    expect(
      await screen.findByText("No standard systems match this filter."),
    ).toBeInTheDocument();
    expect(screen.queryByText("No live standard systems.")).not.toBeInTheDocument();
  });

  it("renders no actions column for a viewer", async () => {
    mockFetch.mockImplementation((url: string) => {
      if (url === ROLE_PATH) return Promise.resolve(okRole("viewer"));
      if (url === LIST_PATH) {
        return Promise.resolve(okList([makeDcSystemRow({ id: 1, system_code: "RA680-A" })]));
      }
      return Promise.reject(new Error(`unexpected fetch ${url}`));
    });
    render(<PublisherConsoleClient seedingCopy={SEEDING_COPY} />);

    expect(await screen.findByText("RA680-A")).toBeInTheDocument();
    await waitFor(() => expect(mockFetch.mock.calls.map(([url]) => url)).toContain(ROLE_PATH));
    expect(screen.queryByRole("columnheader", { name: "Actions" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Withdraw RA680-A" })).not.toBeInTheDocument();
  });

  it.each(["admin", "owner"])(
    "renders one Withdraw button per live row for a role %s",
    async (role) => {
      mockFetch.mockImplementation((url: string) => {
        if (url === ROLE_PATH) return Promise.resolve(okRole(role));
        if (url === LIST_PATH) {
          return Promise.resolve(
            okList([
              makeDcSystemRow({ id: 1, system_code: "RA680-A", status: "published" }),
              makeDcSystemRow({ id: 2, system_code: "RA680-S", status: "superseded" }),
            ]),
          );
        }
        return Promise.reject(new Error(`unexpected fetch ${url}`));
      });
      render(<PublisherConsoleClient seedingCopy={SEEDING_COPY} />);

      expect(
        await screen.findByRole("button", { name: "Withdraw RA680-A" }),
      ).toBeInTheDocument();
      expect(screen.getByRole("columnheader", { name: "Actions" })).toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "Withdraw RA680-S" }),
      ).not.toBeInTheDocument();
    },
  );

  it.each([
    ["401", () => Promise.resolve(denyJson(401, "No session."))],
    ["a rejection", () => Promise.reject(new Error("no session"))],
  ])("renders no write control when the role read gives %s", async (_label, roleReply) => {
    mockFetch.mockImplementation((url: string) => {
      if (url === ROLE_PATH) return roleReply();
      if (url === LIST_PATH) {
        return Promise.resolve(okList([makeDcSystemRow({ id: 1, system_code: "RA680-A" })]));
      }
      return Promise.reject(new Error(`unexpected fetch ${url}`));
    });
    render(<PublisherConsoleClient seedingCopy={SEEDING_COPY} />);

    expect(await screen.findByText("RA680-A")).toBeInTheDocument();
    await waitFor(() => expect(mockFetch.mock.calls.map(([url]) => url)).toContain(ROLE_PATH));
    expect(screen.queryByRole("button", { name: "Withdraw RA680-A" })).not.toBeInTheDocument();
  });

  it("shows no write control when the list is denied even for an admin", async () => {
    mockFetch.mockImplementation((url: string) => {
      if (url === ROLE_PATH) return Promise.resolve(okRole("admin"));
      if (url === LIST_PATH) return Promise.resolve(denyJson(403, "Not a publisher."));
      return Promise.reject(new Error(`unexpected fetch ${url}`));
    });
    render(<PublisherConsoleClient seedingCopy={SEEDING_COPY} />);

    expect(await screen.findByRole("alert")).toHaveTextContent("Not a publisher.");
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Withdraw RA680-A" })).not.toBeInTheDocument();
  });

  it("reloads the list after a withdraw and shows the message in a status region", async () => {
    let liveCalls = 0;
    mockFetch.mockImplementation((url: string) => {
      if (url === ROLE_PATH) return Promise.resolve(okRole("admin"));
      if (url === WITHDRAW_PATH) return Promise.resolve(okWithdraw(1, "RA680-A"));
      if (url === LIST_PATH) {
        liveCalls += 1;
        return Promise.resolve(
          okList(liveCalls === 1 ? [makeDcSystemRow({ id: 1, system_code: "RA680-A" })] : []),
        );
      }
      return Promise.reject(new Error(`unexpected fetch ${url}`));
    });
    render(<PublisherConsoleClient seedingCopy={SEEDING_COPY} />);

    fireEvent.click(await screen.findByRole("button", { name: "Withdraw RA680-A" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm withdraw" }));

    expect(await screen.findByRole("status")).toHaveTextContent("Withdrew 1 row of RA680-A.");
    await waitFor(() => expect(liveCalls).toBe(2));
    await waitFor(() => expect(screen.queryByText("RA680-A")).not.toBeInTheDocument());
  });

  it("reloads the list after a partial-withdraw 409 and shows the server message", async () => {
    const partial =
      "The catalogue changed during the write: 1 of 2 live rows of RA680-A were withdrawn — reload to see the current state";
    let liveCalls = 0;
    mockFetch.mockImplementation((url: string) => {
      if (url === ROLE_PATH) return Promise.resolve(okRole("admin"));
      if (url === WITHDRAW_PATH) return Promise.resolve(denyJson(409, partial));
      if (url === LIST_PATH) {
        liveCalls += 1;
        return Promise.resolve(
          okList(liveCalls === 1 ? [makeDcSystemRow({ id: 1, system_code: "RA680-A" })] : []),
        );
      }
      return Promise.reject(new Error(`unexpected fetch ${url}`));
    });
    render(<PublisherConsoleClient seedingCopy={SEEDING_COPY} />);

    fireEvent.click(await screen.findByRole("button", { name: "Withdraw RA680-A" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm withdraw" }));

    expect(await screen.findByRole("status")).toHaveTextContent(partial);
    await waitFor(() => expect(liveCalls).toBe(2));
  });

  it("fetches the acting role exactly once across a filter apply and a withdraw reload", async () => {
    let roleCalls = 0;
    let listCalls = 0;
    mockFetch.mockImplementation((url: string) => {
      if (url === ROLE_PATH) {
        roleCalls += 1;
        return Promise.resolve(okRole("admin"));
      }
      if (url === WITHDRAW_PATH) return Promise.resolve(okWithdraw(1, "RA680-A"));
      if (url.startsWith("/api/v1/publisher/standard-systems?")) {
        listCalls += 1;
        return Promise.resolve(okList([makeDcSystemRow({ id: 1, system_code: "RA680-A" })]));
      }
      return Promise.reject(new Error(`unexpected fetch ${url}`));
    });
    render(<PublisherConsoleClient seedingCopy={SEEDING_COPY} />);

    await screen.findByRole("form", { name: "Filter standard systems" });
    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "all" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(listCalls).toBe(2));

    fireEvent.click(await screen.findByRole("button", { name: "Withdraw RA680-A" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm withdraw" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Withdrew 1 row of RA680-A.");
    await waitFor(() => expect(listCalls).toBe(3));

    expect(roleCalls).toBe(1);
  });
});

const UPLOAD_PATH = "/api/v1/publisher/standard-systems/upload";
const CSV_TEXT = "system_code,battery_voltage\nPB-1,48\n";

const okUpload = (result: Record<string, unknown>) => ({
  ok: true,
  status: 200,
  json: async () => ({ success: true, result }),
});

function previewView(): Record<string, unknown> {
  return {
    mode: "preview",
    dataVintage: "2026",
    counts: { new: 1, changed: 0, unchanged: 0, withdrawn: 0 },
    diff: { new: [], changed: [], unchanged: [], withdrawn: [] },
    warnings: [],
    firstPublication: false,
    previewHash: "a".repeat(64),
    written: false,
  };
}

function csvFile(text: string): File {
  const file = new File([text], "range.csv", { type: "text/csv" });
  if (typeof file.text !== "function") {
    Object.defineProperty(file, "text", { value: async () => text });
  }
  return file;
}

async function fillUploadPanel(): Promise<void> {
  fireEvent.change(screen.getByLabelText("CSV file"), {
    target: { files: [csvFile(CSV_TEXT)] },
  });
  fireEvent.change(screen.getByLabelText("Data vintage"), { target: { value: "2026" } });
  await waitFor(() => expect(screen.getByRole("button", { name: "Preview" })).toBeEnabled());
  fireEvent.click(screen.getByRole("button", { name: "Preview" }));
  await screen.findByRole("button", { name: "Confirm changes" });
}

describe("PublisherConsoleClient CSV upload (EBATT-680 Sprint 4)", () => {
  it("T4.11 shows the upload heading to admin and owner only", async () => {
    for (const role of ["admin", "owner"]) {
      cleanup();
      mockFetch.mockImplementation((url: string) => {
        if (url === ROLE_PATH) return Promise.resolve(okRole(role));
        if (url === LIST_PATH) {
          return Promise.resolve(okList([makeDcSystemRow({ id: 1, system_code: "RA680-A" })]));
        }
        return Promise.reject(new Error(`unexpected fetch ${url}`));
      });
      render(<PublisherConsoleClient seedingCopy={SEEDING_COPY} />);

      expect(
        await screen.findByRole("heading", { name: "Upload a CSV range" }),
      ).toBeInTheDocument();
    }
  });

  it("T4.11 hides the upload heading from a viewer", async () => {
    mockFetch.mockImplementation((url: string) => {
      if (url === ROLE_PATH) return Promise.resolve(okRole("viewer"));
      if (url === LIST_PATH) {
        return Promise.resolve(okList([makeDcSystemRow({ id: 1, system_code: "RA680-A" })]));
      }
      return Promise.reject(new Error(`unexpected fetch ${url}`));
    });
    render(<PublisherConsoleClient seedingCopy={SEEDING_COPY} />);

    expect(await screen.findByText("RA680-A")).toBeInTheDocument();
    await waitFor(() => expect(mockFetch.mock.calls.map(([url]) => url)).toContain(ROLE_PATH));
    expect(
      screen.queryByRole("heading", { name: "Upload a CSV range" }),
    ).not.toBeInTheDocument();
  });

  it("T4.11b hides the upload panel when an admin's list is denied (A6)", async () => {
    mockFetch.mockImplementation((url: string) => {
      if (url === ROLE_PATH) return Promise.resolve(okRole("admin"));
      if (url === LIST_PATH) return Promise.resolve(denyJson(403, "Not a publisher."));
      return Promise.reject(new Error(`unexpected fetch ${url}`));
    });
    render(<PublisherConsoleClient seedingCopy={SEEDING_COPY} />);

    expect(await screen.findByRole("alert")).toHaveTextContent("Not a publisher.");
    expect(
      screen.queryByRole("heading", { name: "Upload a CSV range" }),
    ).not.toBeInTheDocument();
  });

  it("T4.17 shows the written message and reloads the list after a confirmed upload", async () => {
    let liveCalls = 0;
    mockFetch.mockImplementation((url: string) => {
      if (url === ROLE_PATH) return Promise.resolve(okRole("admin"));
      if (url.startsWith(`${UPLOAD_PATH}?`) && url.includes("mode=preview")) {
        return Promise.resolve(okUpload(previewView()));
      }
      if (url.startsWith(`${UPLOAD_PATH}?`) && url.includes("mode=confirm")) {
        return Promise.resolve(okUpload({ ...previewView(), mode: "confirm", written: true }));
      }
      if (url === LIST_PATH) {
        liveCalls += 1;
        return Promise.resolve(okList([makeDcSystemRow({ id: 1, system_code: "RA680-A" })]));
      }
      return Promise.reject(new Error(`unexpected fetch ${url}`));
    });
    render(<PublisherConsoleClient seedingCopy={SEEDING_COPY} />);

    await screen.findByRole("heading", { name: "Upload a CSV range" });
    await fillUploadPanel();
    fireEvent.click(screen.getByRole("button", { name: "Confirm changes" }));

    expect(await screen.findByRole("status")).toHaveTextContent(
      "Written. The list below shows each row's status.",
    );
    await waitFor(() => expect(liveCalls).toBe(2));
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Confirm changes" })).not.toBeInTheDocument(),
    );
  });

  it("T4.17 shows a stale 409 message and reloads the list (A5)", async () => {
    const stale = "The catalogue changed since the preview — preview again; nothing written";
    let liveCalls = 0;
    mockFetch.mockImplementation((url: string) => {
      if (url === ROLE_PATH) return Promise.resolve(okRole("admin"));
      if (url.startsWith(`${UPLOAD_PATH}?`) && url.includes("mode=preview")) {
        return Promise.resolve(okUpload(previewView()));
      }
      if (url.startsWith(`${UPLOAD_PATH}?`) && url.includes("mode=confirm")) {
        return Promise.resolve(denyJson(409, stale));
      }
      if (url === LIST_PATH) {
        liveCalls += 1;
        return Promise.resolve(okList([makeDcSystemRow({ id: 1, system_code: "RA680-A" })]));
      }
      return Promise.reject(new Error(`unexpected fetch ${url}`));
    });
    render(<PublisherConsoleClient seedingCopy={SEEDING_COPY} />);

    await screen.findByRole("heading", { name: "Upload a CSV range" });
    await fillUploadPanel();
    fireEvent.click(screen.getByRole("button", { name: "Confirm changes" }));

    expect(await screen.findByRole("status")).toHaveTextContent(stale);
    await waitFor(() => expect(liveCalls).toBe(2));
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Confirm changes" })).not.toBeInTheDocument(),
    );
  });

  it("T4.18 mounting the panel sends no upload request", async () => {
    let roleCalls = 0;
    mockFetch.mockImplementation((url: string) => {
      if (url === ROLE_PATH) {
        roleCalls += 1;
        return Promise.resolve(okRole("admin"));
      }
      if (url === LIST_PATH) {
        return Promise.resolve(okList([makeDcSystemRow({ id: 1, system_code: "RA680-A" })]));
      }
      return Promise.reject(new Error(`unexpected fetch ${url}`));
    });
    render(<PublisherConsoleClient seedingCopy={SEEDING_COPY} />);

    await screen.findByRole("heading", { name: "Upload a CSV range" });
    expect(roleCalls).toBe(1);
    expect(mockFetch.mock.calls.map(([url]) => String(url)).some((url) => url.includes("/upload"))).toBe(
      false,
    );
  });
});

const EDIT_ROW = makeDcSystemRow({
  id: 1,
  system_code: "RA680-A",
  status: "published",
  charger_input_supply: 3,
  data_vintage: "2025-2026",
  market_countries: '["AU","NZ"]',
  weight_kg: 120.5,
  battery_model: "PB-BAT-1",
});

function rowOf(code: string): HTMLElement {
  const role = screen.getByText(code, { selector: "td" }).closest("tr");
  if (role === null) throw new Error(`no table row for ${code}`);
  return role;
}

describe("PublisherConsoleClient single-row edit (EBATT-680 Sprint 5)", () => {
  it("T5.7 offers Edit on live rows only, and never without a writable ready list", async () => {
    for (const role of ["admin", "owner"]) {
      cleanup();
      mockFetch.mockImplementation((url: string) => {
        if (url === ROLE_PATH) return Promise.resolve(okRole(role));
        if (url === LIST_PATH) {
          return Promise.resolve(
            okList([
              makeDcSystemRow({ id: 1, system_code: "RA680-A", status: "published" }),
              makeDcSystemRow({ id: 2, system_code: "RA680-P", status: "pending_review", published_at: null }),
              makeDcSystemRow({ id: 3, system_code: "RA680-OLD", status: "superseded" }),
            ]),
          );
        }
        return Promise.reject(new Error(`unexpected fetch ${url}`));
      });
      render(<PublisherConsoleClient seedingCopy={SEEDING_COPY} />);

      expect(await screen.findByText("RA680-A")).toBeInTheDocument();
      expect(screen.getAllByRole("button", { name: "Edit" })).toHaveLength(2);
      expect(within(rowOf("RA680-A")).getByRole("button", { name: "Edit" })).toBeInTheDocument();
      expect(within(rowOf("RA680-P")).getByRole("button", { name: "Edit" })).toBeInTheDocument();
      expect(
        within(rowOf("RA680-OLD")).queryByRole("button", { name: "Edit" }),
      ).not.toBeInTheDocument();
    }

    cleanup();
    mockFetch.mockImplementation((url: string) => {
      if (url === ROLE_PATH) return Promise.resolve(okRole("viewer"));
      if (url === LIST_PATH) return Promise.resolve(okList([EDIT_ROW]));
      return Promise.reject(new Error(`unexpected fetch ${url}`));
    });
    render(<PublisherConsoleClient seedingCopy={SEEDING_COPY} />);
    expect(await screen.findByText("RA680-A")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();

    cleanup();
    mockFetch.mockImplementation((url: string) => {
      if (url === ROLE_PATH) return Promise.resolve(okRole("admin"));
      if (url === LIST_PATH) return Promise.resolve(denyJson(403, "Not a publisher."));
      return Promise.reject(new Error(`unexpected fetch ${url}`));
    });
    render(<PublisherConsoleClient seedingCopy={SEEDING_COPY} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Not a publisher.");
    expect(screen.queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();
  });

  it("T5.7b opens the prefilled form and Cancel closes it without a fetch", async () => {
    mockFetch.mockImplementation((url: string) => {
      if (url === ROLE_PATH) return Promise.resolve(okRole("admin"));
      if (url === LIST_PATH) return Promise.resolve(okList([EDIT_ROW]));
      return Promise.reject(new Error(`unexpected fetch ${url}`));
    });
    render(<PublisherConsoleClient seedingCopy={SEEDING_COPY} />);

    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));

    expect(await screen.findByRole("heading", { name: "Edit RA680-A" })).toBeInTheDocument();
    const form = screen.getByTestId("publisher-row-edit");
    expect(within(form).getByLabelText("System code")).toHaveValue("RA680-A");
    const callsBefore = mockFetch.mock.calls.length;

    fireEvent.click(screen.getByRole("button", { name: "Cancel edit" }));

    expect(screen.queryByTestId("publisher-row-edit")).not.toBeInTheDocument();
    expect(mockFetch.mock.calls.length).toBe(callsBefore);
  });

  it("T5.7c shows the written message, reloads the list and closes the form", async () => {
    let liveCalls = 0;
    mockFetch.mockImplementation((url: string) => {
      if (url === ROLE_PATH) return Promise.resolve(okRole("admin"));
      if (url === LIST_PATH) {
        liveCalls += 1;
        return Promise.resolve(okList([EDIT_ROW]));
      }
      if (url.startsWith(`${UPLOAD_PATH}?`) && url.includes("mode=preview")) {
        return Promise.resolve(okUpload(previewView()));
      }
      if (url.startsWith(`${UPLOAD_PATH}?`) && url.includes("mode=confirm")) {
        return Promise.resolve(okUpload({ ...previewView(), mode: "confirm", written: true }));
      }
      return Promise.reject(new Error(`unexpected fetch ${url}`));
    });
    render(<PublisherConsoleClient seedingCopy={SEEDING_COPY} />);

    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    fireEvent.click(await screen.findByRole("button", { name: "Preview change" }));
    fireEvent.click(await screen.findByRole("button", { name: "Confirm changes" }));

    expect(await screen.findByRole("status")).toHaveTextContent(
      "Written. The list below shows the row's status.",
    );
    await waitFor(() => expect(liveCalls).toBe(2));
    await waitFor(() =>
      expect(screen.queryByTestId("publisher-row-edit")).not.toBeInTheDocument(),
    );
  });

  it("T5.7c shows a stale 409 verbatim, reloads the list and closes the form (A5)", async () => {
    const stale = "The catalogue changed since the preview — preview again; nothing written";
    let liveCalls = 0;
    mockFetch.mockImplementation((url: string) => {
      if (url === ROLE_PATH) return Promise.resolve(okRole("admin"));
      if (url === LIST_PATH) {
        liveCalls += 1;
        return Promise.resolve(okList([EDIT_ROW]));
      }
      if (url.startsWith(`${UPLOAD_PATH}?`) && url.includes("mode=preview")) {
        return Promise.resolve(okUpload(previewView()));
      }
      if (url.startsWith(`${UPLOAD_PATH}?`) && url.includes("mode=confirm")) {
        return Promise.resolve(denyJson(409, stale));
      }
      return Promise.reject(new Error(`unexpected fetch ${url}`));
    });
    render(<PublisherConsoleClient seedingCopy={SEEDING_COPY} />);

    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    fireEvent.click(await screen.findByRole("button", { name: "Preview change" }));
    fireEvent.click(await screen.findByRole("button", { name: "Confirm changes" }));

    expect(await screen.findByRole("status")).toHaveTextContent(stale);
    await waitFor(() => expect(liveCalls).toBe(2));
    await waitFor(() =>
      expect(screen.queryByTestId("publisher-row-edit")).not.toBeInTheDocument(),
    );
  });

  it("T5.7d applying the filter closes an open edit form", async () => {
    mockFetch.mockImplementation((url: string) => {
      if (url === ROLE_PATH) return Promise.resolve(okRole("admin"));
      if (url.startsWith("/api/v1/publisher/standard-systems?")) {
        return Promise.resolve(okList([EDIT_ROW]));
      }
      return Promise.reject(new Error(`unexpected fetch ${url}`));
    });
    render(<PublisherConsoleClient seedingCopy={SEEDING_COPY} />);

    await screen.findByRole("form", { name: "Filter standard systems" });
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    expect(await screen.findByRole("heading", { name: "Edit RA680-A" })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "all" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));

    await waitFor(() =>
      expect(screen.queryByTestId("publisher-row-edit")).not.toBeInTheDocument(),
    );
  });

  it("T6.7a renders the ranking preview for a viewer and for an admin", async () => {
    for (const role of ["viewer", "admin"]) {
      mockFetch.mockImplementation((url: string) => {
        if (url === ROLE_PATH) return Promise.resolve(okRole(role));
        if (url === LIST_PATH) {
          return Promise.resolve(okList([makeDcSystemRow({ id: 1, system_code: "RA680-A" })]));
        }
        return Promise.reject(new Error(`unexpected fetch ${url}`));
      });
      render(<PublisherConsoleClient seedingCopy={SEEDING_COPY} />);

      expect(
        await screen.findByRole("heading", { name: "Ranking preview" }),
      ).toBeInTheDocument();
      cleanup();
    }
  });

  it("T6.7b shows no ranking preview when the first list is refused", async () => {
    mockFetch.mockResolvedValue(denyJson(403, "Not a publisher."));
    render(<PublisherConsoleClient seedingCopy={SEEDING_COPY} />);

    expect(await screen.findByRole("alert")).toHaveTextContent("Not a publisher.");
    expect(
      screen.queryByRole("heading", { name: "Ranking preview" }),
    ).not.toBeInTheDocument();
  });

  it("T6.7c never calls ranking-preview on mount", async () => {
    mockFetch.mockImplementation((url: string) => {
      if (url === ROLE_PATH) return Promise.resolve(okRole("viewer"));
      if (url === LIST_PATH) {
        return Promise.resolve(okList([makeDcSystemRow({ id: 1, system_code: "RA680-A" })]));
      }
      return Promise.reject(new Error(`unexpected fetch ${url}`));
    });
    render(<PublisherConsoleClient seedingCopy={SEEDING_COPY} />);

    await screen.findByRole("heading", { name: "Ranking preview" });
    expect(
      mockFetch.mock.calls.some(([url]) => String(url).includes("ranking-preview")),
    ).toBe(false);
  });
});
