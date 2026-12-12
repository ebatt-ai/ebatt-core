// @vitest-environment jsdom
/**
 * EBATT-669 Sprint 2: OrgSwitcher.
 *
 * `fetch` is stubbed per URL and `window.location.reload` is stubbed. Proves the null renders
 * (one org, fetch rejection, non-2xx), the two-radio render with the acting flag and the
 * "Personal workspace" label, the PUT body on a click of another org, the reload, no PUT when
 * the acting org is clicked, and the inline alert (no reload) when the PUT is refused.
 * Sprint 6: `onLoaded` fires once with the list on success, and never on a non-2xx or a rejection.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

import OrgSwitcher from "@/components/orgs/OrgSwitcher";

const PERSONAL = { id: "org_ra669_vm_personal", slug: "ra669-vm", kind: "personal" as const, name: "Personal workspace" };
const VENDOR = { id: "org_ra669_vendor", slug: "ra669-vendor", kind: "business" as const, name: "RA 669 Vendor" };

const orgsBody = (orgs: unknown[]) => ({ success: true, result: { orgs } });
const okJson = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
const errJson = (status: number, body: unknown) => ({ ok: false, status, json: async () => body });

let mockFetch: ReturnType<typeof vi.fn>;
let reloadMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  mockFetch = vi.fn();
  vi.stubGlobal("fetch", mockFetch);
  reloadMock = vi.fn();
  Object.defineProperty(window, "location", {
    configurable: true,
    value: { ...window.location, reload: reloadMock },
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("OrgSwitcher (EBATT-669 Sprint 2)", () => {
  it("renders nothing when the caller has one org", async () => {
    mockFetch.mockResolvedValue(okJson(orgsBody([{ org: PERSONAL, role: "owner", acting: true }])));

    const { container } = render(<OrgSwitcher />);

    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });

  it("renders nothing when the fetch rejects", async () => {
    mockFetch.mockRejectedValue(new Error("offline"));

    const { container } = render(<OrgSwitcher />);

    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });

  it("renders nothing on a non-2xx answer", async () => {
    mockFetch.mockResolvedValue(errJson(500, { success: false }));

    const { container } = render(<OrgSwitcher />);

    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });

  it("renders one radio per org with the acting one checked and the personal label", async () => {
    mockFetch.mockResolvedValue(okJson(orgsBody([
      { org: PERSONAL, role: "owner", acting: true },
      { org: VENDOR, role: "member", acting: false },
    ])));

    render(<OrgSwitcher />);

    const radios = await screen.findAllByRole("menuitemradio");
    expect(radios).toHaveLength(2);
    expect(screen.getByRole("menuitemradio", { name: "Personal workspace" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("menuitemradio", { name: "RA 669 Vendor" })).toHaveAttribute("aria-checked", "false");
    expect(screen.getByRole("group", { name: "Acting as" })).toBeInTheDocument();
  });

  it("PUTs the chosen org and reloads when another org is clicked", async () => {
    mockFetch
      .mockResolvedValueOnce(okJson(orgsBody([
        { org: PERSONAL, role: "owner", acting: true },
        { org: VENDOR, role: "member", acting: false },
      ])))
      .mockResolvedValueOnce(okJson({ success: true, result: {} }));

    render(<OrgSwitcher />);

    fireEvent.click(await screen.findByRole("menuitemradio", { name: "RA 669 Vendor" }));

    await waitFor(() => expect(reloadMock).toHaveBeenCalledTimes(1));
    const put = mockFetch.mock.calls.find(([, init]) => (init as RequestInit | undefined)?.method === "PUT");
    expect(put?.[0]).toBe("/api/v1/orgs/current");
    expect((put?.[1] as RequestInit).body).toBe(JSON.stringify({ orgId: "org_ra669_vendor" }));
  });

  it("does not PUT when the acting org is clicked", async () => {
    mockFetch.mockResolvedValue(okJson(orgsBody([
      { org: PERSONAL, role: "owner", acting: true },
      { org: VENDOR, role: "member", acting: false },
    ])));

    render(<OrgSwitcher />);

    fireEvent.click(await screen.findByRole("menuitemradio", { name: "Personal workspace" }));
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(mockFetch.mock.calls.some(([, init]) => (init as RequestInit | undefined)?.method === "PUT")).toBe(false);
    expect(reloadMock).not.toHaveBeenCalled();
  });

  it("calls onLoaded once with the list on a successful read", async () => {
    const list = [
      { org: PERSONAL, role: "owner", acting: true },
      { org: VENDOR, role: "member", acting: false },
    ];
    mockFetch.mockResolvedValue(okJson(orgsBody(list)));
    const onLoaded = vi.fn();

    render(<OrgSwitcher onLoaded={onLoaded} />);

    await waitFor(() => expect(onLoaded).toHaveBeenCalledTimes(1));
    expect(onLoaded).toHaveBeenCalledWith(list);
  });

  it("does not call onLoaded on a non-2xx answer or a rejected fetch", async () => {
    const onLoaded = vi.fn();
    mockFetch.mockResolvedValue(errJson(500, { success: false }));

    const first = render(<OrgSwitcher onLoaded={onLoaded} />);
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(onLoaded).not.toHaveBeenCalled();
    first.unmount();

    mockFetch.mockReset();
    mockFetch.mockRejectedValue(new Error("offline"));
    render(<OrgSwitcher onLoaded={onLoaded} />);
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(onLoaded).not.toHaveBeenCalled();
  });

  it("shows the API error in an alert and does not reload when the PUT is refused", async () => {
    mockFetch
      .mockResolvedValueOnce(okJson(orgsBody([
        { org: PERSONAL, role: "owner", acting: true },
        { org: VENDOR, role: "member", acting: false },
      ])))
      .mockResolvedValueOnce(errJson(403, {
        success: false,
        error: { type: "authorization_error", message: "You are not a member of that organisation." },
      }));

    render(<OrgSwitcher />);

    fireEvent.click(await screen.findByRole("menuitemradio", { name: "RA 669 Vendor" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("You are not a member of that organisation.");
    expect(reloadMock).not.toHaveBeenCalled();
  });
});
