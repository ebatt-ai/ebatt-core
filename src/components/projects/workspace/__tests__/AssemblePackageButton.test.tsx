// @vitest-environment jsdom
/**
 * EBATT-547 Sprint 5 — AssemblePackageButton jsdom tests (spec §5 Sprint 5 cases 1–8,
 * plus the skipped-count sentence). Opening the dialog must send no request; only the
 * confirm button POSTs. `next/navigation` is mocked with one shared `refresh` spy and
 * `global.fetch` is a `vi.fn`. Deterministic: literal fixtures, no time.
 *
 * EBATT-551 Sprint 1 — the URL fragment `#assemble-project-package` opens the dialog on
 * mount and on `hashchange`, and every close drops it. jsdom fires no `hashchange` on
 * `replaceState`, so the cases dispatch it by hand; browser leg RA-551B2 covers the real event.
 *
 * EBATT-758 (DL-7, OD-2): the floor3d slot is a placeholder (always N/A), so it is in neither list and
 * every Missing count below is one lower than before (13 → 12, 12 → 11).
 */
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { render, cleanup, fireEvent, within, act } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import React from 'react';

const refresh = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), back: vi.fn(), forward: vi.fn(), refresh }),
}));

import AssemblePackageButton from '../AssemblePackageButton';
import type { DocumentsCardRow } from '@/lib/doc-register/queries';
import { PHASE_META } from '@/lib/project-workspace/phase-model';
import { TenantBrandProvider } from '@/components/layout/TenantBrandProvider';
import { DEFAULT_SITE_SETTINGS } from '@/lib/tenant/site-settings';
import type { TenantBrand } from '@/lib/api/tenant';

// EBATT-899 (BS-UI-T2-9…T2-12): a waived branded site shows S-14 and no purchase path.
const WAIVED_BRAND: TenantBrand = {
  tenantId: 'ra-bs-ui',
  displayName: 'RA BS UI',
  productName: 'RA BS UI',
  logoUrl: null,
  primaryColorHex: null,
  settings: { ...DEFAULT_SITE_SETTINGS, creditsWaived: true },
};

/** Opens the dialog inside a waived tenant provider. */
function renderOpenWaived(): ReturnType<typeof render> {
  const view = render(
    <TenantBrandProvider brand={WAIVED_BRAND}>
      <AssemblePackageButton projectId="p1" documents={[]} notApplicable={new Set()} />
    </TenantBrandProvider>,
  );
  fireEvent.click(view.getByRole('button', { name: /Assemble project package/i }));
  return view;
}

const ANCHOR_URL = '/projects/p1#assemble-project-package';
const IEEE_LABEL = 'IEEE 485 Battery Sizing (eBatt)';
const DOWNLOAD_URL = '/api/v1/doc-register/d1/download?projectId=p1';

/** Same row shape as PackageBuilderPanel.test.tsx's fixture. */
function docRow(overrides: Partial<DocumentsCardRow>): DocumentsCardRow {
  return {
    id: 'doc-1',
    docNumber: 'EB-0001',
    title: 'Untitled',
    docType: 'IEEE485',
    originator: 'USER',
    currentRev: 0,
    revisionLetter: 'A',
    currentStatus: 'S0',
    updatedAt: 0,
    latestVersionSha256: '',
    latestVersionSealedExternally: 0,
    ...overrides,
  };
}

function packageResult(skipped: Array<{ docNumber: string; reason: string }> = []): Record<string, unknown> {
  return {
    docRegisterId: 'd1',
    docNumber: 'P-PROJECT_PACKAGE-001',
    pageCount: 1,
    merged: [],
    skipped,
    missing: [],
    purchaseId: 7,
    creditsDeducted: 3,
    downloadUrl: DOWNLOAD_URL,
  };
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

const fetchMock = vi.fn();
const realFetch = global.fetch;

function renderOpen(documents: DocumentsCardRow[] = [], notApplicable = new Set<string>()): ReturnType<typeof render> {
  const view = render(<AssemblePackageButton projectId="p1" documents={documents} notApplicable={notApplicable} />);
  fireEvent.click(view.getByRole('button', { name: /Assemble project package/i }));
  return view;
}

function renderButton(): ReturnType<typeof render> {
  return render(<AssemblePackageButton projectId="p1" documents={[]} notApplicable={new Set()} />);
}

/** Puts the anchor in the URL and fires the event a same-page fragment link produces. */
function navigateToAnchor(): void {
  window.history.replaceState(null, '', ANCHOR_URL);
  act(() => {
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  });
}

beforeEach(() => {
  fetchMock.mockReset();
  refresh.mockReset();
  global.fetch = fetchMock as unknown as typeof fetch;
});
afterEach(() => {
  cleanup();
  global.fetch = realFetch;
  window.history.replaceState(null, '', '/');
});

describe('AssemblePackageButton', () => {
  it('should render exactly one Assemble project package button and no dialog at rest', () => {
    const { getAllByRole, queryByRole } = render(
      <AssemblePackageButton projectId="p1" documents={[]} notApplicable={new Set()} />,
    );
    expect(getAllByRole('button', { name: /Assemble project package/i })).toHaveLength(1);
    expect(queryByRole('dialog')).toBeNull();
  });

  it('should open a dialog listing missing slots and the cost without sending a request', () => {
    const { getByRole } = renderOpen();
    const dialog = getByRole('dialog');
    expect(dialog).toHaveTextContent('Missing (12)');
    expect(dialog).toHaveTextContent(IEEE_LABEL);
    expect(dialog).toHaveTextContent('3 credits');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('should list a filed IEEE485 document under Included and not under Missing', () => {
    const { getByText } = renderOpen([docRow({ docType: 'IEEE485', originator: 'SYSTEM' })]);
    const included = getByText('Included (1)').closest('section') as HTMLElement;
    const missing = getByText('Missing (11)').closest('section') as HTMLElement;
    expect(within(included).getByText(IEEE_LABEL)).toBeInTheDocument();
    expect(within(missing).queryByText(IEEE_LABEL)).toBeNull();
  });

  it('should keep an N/A slot out of the dialog lists', () => {
    const { getByRole } = renderOpen([], new Set(['vendor_calc_h2']));
    expect(getByRole('dialog')).not.toHaveTextContent('Vendor H₂ Venting Calculation');
    expect(getByRole('dialog')).toHaveTextContent('Missing (11)');
  });

  it('should close on Cancel and on Escape without sending a request', () => {
    const { getByRole, queryByRole } = renderOpen();
    fireEvent.click(getByRole('button', { name: 'Cancel' }));
    expect(queryByRole('dialog')).toBeNull();
    fireEvent.click(getByRole('button', { name: /Assemble project package/i }));
    expect(getByRole('dialog')).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(queryByRole('dialog')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('should POST once on confirm and show the filed package with an Open link', async () => {
    fetchMock.mockResolvedValue(jsonResponse(201, { success: true, result: packageResult() }));
    const { getByRole, findByRole } = renderOpen();
    fireEvent.click(getByRole('button', { name: /assemble from what is saved/i }));
    const status = await findByRole('status');
    expect(status).toHaveTextContent(
      /^Project package assembled: 1 page, filed as P-PROJECT_PACKAGE-001\. 3 credits charged\.$/,
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/v1/projects/p1/package');
    expect(init.method).toBe('POST');
    expect(init.body).toBe('{"notApplicable":[]}');
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(getByRole('link', { name: 'Open the package' })).toHaveAttribute('href', DOWNLOAD_URL);
  });

  it('should show the server message and a Buy credits link on 402 and keep the dialog open', async () => {
    const message = 'This project package costs 3 credits and you have 1. Nothing was charged.';
    fetchMock.mockResolvedValue(jsonResponse(402, { success: false, error: { message } }));
    const { getByRole, findByRole } = renderOpen();
    fireEvent.click(getByRole('button', { name: /assemble from what is saved/i }));
    const alert = await findByRole('alert');
    expect(alert).toHaveTextContent(message);
    expect(within(alert).getByRole('link', { name: 'Buy credits' })).toHaveAttribute(
      'href',
      '/credits?returnTo=%2Fprojects%2Fp1',
    );
    expect(getByRole('dialog')).toBeInTheDocument();
    expect(getByRole('button', { name: /assemble from what is saved/i })).toBeEnabled();
    expect(refresh).not.toHaveBeenCalled();
  });

  it('should show the network failure message when fetch rejects', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    const { getByRole, findByRole } = renderOpen();
    fireEvent.click(getByRole('button', { name: /assemble from what is saved/i }));
    expect(await findByRole('alert')).toHaveTextContent('The request did not complete');
  });

  it('should append the skipped-document sentence when a filed PDF could not be merged', async () => {
    const skipped = [{ docNumber: 'P-IEEE485-001', reason: 'unreadable' }];
    fetchMock.mockResolvedValue(jsonResponse(201, { success: true, result: packageResult(skipped) }));
    const { getByRole, findByRole } = renderOpen();
    fireEvent.click(getByRole('button', { name: /assemble from what is saved/i }));
    expect(await findByRole('status')).toHaveTextContent(
      '3 credits charged. 1 filed document could not be merged; the cover sheet lists it.',
    );
  });
});

describe('AssemblePackageButton — waived site (EBATT-899)', () => {
  it('T2-9: shows S-14 in the confirm panel and offers no Buy credits link', () => {
    const { getByRole, queryByRole } = renderOpenWaived();
    const dialog = getByRole('dialog');
    expect(dialog).toHaveTextContent('No charge on this site');
    expect(dialog).not.toHaveTextContent('3 credits');
    expect(getByRole('button', { name: 'Assemble from what is saved · No charge on this site' })).toBeEnabled();
    expect(queryByRole('link', { name: 'Buy credits' })).toBeNull();
  });

  it('T2-10: a waived 402 shows the server message without a link and keeps the dialog open', async () => {
    const message = 'This project package requires payment. Nothing was charged.';
    fetchMock.mockResolvedValue(jsonResponse(402, { success: false, error: { message } }));
    const { getByRole, findByRole, queryByRole } = renderOpenWaived();

    fireEvent.click(getByRole('button', { name: /assemble from what is saved/i }));

    const alert = await findByRole('alert');
    expect(alert).toHaveTextContent(message);
    expect(queryByRole('link', { name: 'Buy credits' })).toBeNull();
    expect(getByRole('dialog')).toBeInTheDocument();
    expect(getByRole('button', { name: /assemble from what is saved/i })).toBeEnabled();
    expect(refresh).not.toHaveBeenCalled();
  });

  it('T2-11: a waived 201 done view shows S-14 and keeps the skipped-document sentence', async () => {
    const skipped = [{ docNumber: 'P-IEEE485-001', reason: 'unreadable' }];
    fetchMock.mockResolvedValue(jsonResponse(201, { success: true, result: packageResult(skipped) }));
    const { getByRole, findByRole } = renderOpenWaived();

    fireEvent.click(getByRole('button', { name: /assemble from what is saved/i }));

    const status = await findByRole('status');
    expect(status).toHaveTextContent('No charge on this site.');
    expect(status).toHaveTextContent(
      '1 filed document could not be merged; the cover sheet lists it.',
    );
    expect(status).not.toHaveTextContent('credits charged');
  });

  it('T2-12: with no provider, today\'s cost copy and the 402 Buy credits link are unchanged', async () => {
    const message = 'This project package costs 3 credits and you have 1. Nothing was charged.';
    fetchMock.mockResolvedValue(jsonResponse(402, { success: false, error: { message } }));
    const { getByRole, findByRole } = renderOpen();

    expect(getByRole('dialog')).toHaveTextContent('Assembling costs 3 credits');
    expect(getByRole('button', { name: 'Assemble from what is saved · 3 credits' })).toBeEnabled();

    fireEvent.click(getByRole('button', { name: /assemble from what is saved/i }));

    const alert = await findByRole('alert');
    expect(alert).toHaveTextContent(message);
    expect(within(alert).getByRole('link', { name: 'Buy credits' })).toHaveAttribute(
      'href',
      '/credits?returnTo=%2Fprojects%2Fp1',
    );
  });
});

describe('AssemblePackageButton — URL fragment (EBATT-551)', () => {
  it('should open the dialog on mount when the URL fragment names the button, without sending a request', () => {
    window.history.replaceState(null, '', ANCHOR_URL);
    const { getByRole } = renderButton();
    expect(getByRole('dialog')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('should open the dialog on a same-page hashchange to the anchor', () => {
    window.history.replaceState(null, '', '/projects/p1');
    const { getByRole, queryByRole } = renderButton();
    expect(queryByRole('dialog')).toBeNull();
    navigateToAnchor();
    expect(getByRole('dialog')).toBeInTheDocument();
  });

  it('should drop the fragment on Cancel so the same link opens it again', () => {
    window.history.replaceState(null, '', ANCHOR_URL);
    const { getByRole, queryByRole } = renderButton();
    fireEvent.click(getByRole('button', { name: 'Cancel' }));
    expect(window.location.hash).toBe('');
    expect(window.location.pathname).toBe('/projects/p1');
    expect(queryByRole('dialog')).toBeNull();
    navigateToAnchor();
    expect(getByRole('dialog')).toBeInTheDocument();
  });

  it('should not reset a busy dialog when the fragment arrives mid-assembly', () => {
    fetchMock.mockReturnValue(new Promise(() => {}));
    const { getByRole } = renderOpen();
    fireEvent.click(getByRole('button', { name: /assemble from what is saved · 3 credits/i }));
    expect(getByRole('button', { name: 'Assembling…' })).toBeDisabled();
    navigateToAnchor();
    expect(getByRole('button', { name: 'Assembling…' })).toBeDisabled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("should be the target of E6's primary action", () => {
    const action = PHASE_META.E6.primaryAction;
    expect(action.label).toBe('Assemble package');
    expect(action.href('p 1')).toBe('/projects/p%201#assemble-project-package');
    const { getByRole } = renderButton();
    const button = getByRole('button', { name: /Assemble project package/i });
    expect(new URL(action.href('p1'), 'http://x').hash.slice(1)).toBe(button.id);
  });
});
