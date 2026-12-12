// @vitest-environment jsdom
/**
 * EBATT-338 Sprint 3 — DocumentSetCheckoutButton jsdom render + interaction tests.
 *
 * Covers the four spec §5 Sprint-3 cases:
 *   1. documentCount === 0 → disabled "No documents to collate yet"; no fetch.
 *   2. 201 with result.zipDownloadUrl → window.location.assign(url); no router.push.
 *   3. 402 → router.push('/credits?returnTo=%2Fprojects%2F<id>'); no location.assign.
 *   4. non-2xx (500) → inline error from error.message; button re-enabled; no navigation.
 *
 * EBATT-537 Sprint 2 adds a confirmation step: every POST case above now opens the
 * panel and clicks Confirm first (`openAndConfirm`). New cases (spec §5 Sprint 2):
 *   S2-1. first click opens the panel (count + cost), sends no request.
 *   S2-2. Cancel closes the panel, restores the button, sends no request.
 *   S2-3. Confirm POSTs exactly once with the projectId body.
 *   S2-5. store/mint 500 "… No credits were charged." shows; panel closes, button re-enabled.
 *   S2-6. singular copy at documentCount === 1 ("1 document", not "1 documents").
 *
 * Harness mirrors PackageBuilderPanel.test.tsx (next/navigation useRouter mock)
 * and design-package-card-upgrade-402.test.tsx (fetch mock returning the REAL
 * { success, result } / { success:false, error } envelope + window.location.assign
 * override). Deterministic: literal fixtures, mocked fetch/router/location, no time.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import React from 'react';

const { pushMock } = vi.hoisted(() => ({ pushMock: vi.fn() }));

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: pushMock,
    replace: vi.fn(),
    prefetch: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    refresh: vi.fn(),
  }),
}));

import DocumentSetCheckoutButton from '../DocumentSetCheckoutButton';
import { TenantBrandProvider } from '@/components/layout/TenantBrandProvider';
import { DEFAULT_SITE_SETTINGS } from '@/lib/tenant/site-settings';
import type { TenantBrand } from '@/lib/api/tenant';

const PROJECT_ID = 'proj-1';

// EBATT-899 (BS_S5): a waived branded site shows S-14 and never deep-links to /credits.
const WAIVED_BRAND: TenantBrand = {
  tenantId: 'ra-bs-ui',
  displayName: 'RA BS UI',
  productName: 'RA BS UI',
  logoUrl: null,
  primaryColorHex: null,
  settings: { ...DEFAULT_SITE_SETTINGS, creditsWaived: true },
};

/** Renders the button inside a waived tenant provider. */
function renderWaived(documentCount: number): void {
  render(
    <TenantBrandProvider brand={WAIVED_BRAND}>
      <DocumentSetCheckoutButton projectId={PROJECT_ID} documentCount={documentCount} />
    </TenantBrandProvider>,
  );
}

/** Install a global.fetch mock returning the real API envelope for one response. */
function installFetch(status: number, jsonBody: unknown): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn(
    async () =>
      new Response(JSON.stringify(jsonBody), {
        status,
        headers: { 'Content-Type': 'application/json' },
      }),
  );
  global.fetch = fetchMock as typeof global.fetch;
  return fetchMock;
}

/** Open the confirmation panel and click Confirm (EBATT-537 Sprint 2). */
function openAndConfirm(): void {
  fireEvent.click(screen.getByTestId('document-set-checkout-button'));
  fireEvent.click(screen.getByTestId('document-set-checkout-confirm-button'));
}

let assignSpy: ReturnType<typeof vi.fn>;

beforeEach(() => {
  pushMock.mockReset();
  assignSpy = vi.fn();
  Object.defineProperty(window, 'location', {
    writable: true,
    value: { ...window.location, assign: assignSpy, href: window.location.href },
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('DocumentSetCheckoutButton (EBATT-338)', () => {
  it('renders the disabled "no documents" state and never fetches when documentCount is 0', () => {
    const fetchMock = installFetch(201, {});
    render(<DocumentSetCheckoutButton projectId={PROJECT_ID} documentCount={0} />);

    const btn = screen.getByTestId('document-set-checkout-empty');
    expect(btn).toBeDisabled();
    expect(btn).toHaveTextContent('No documents to collate yet');
    expect(screen.queryByTestId('document-set-checkout-button')).toBeNull();

    fireEvent.click(btn);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('navigates to the returned zipDownloadUrl on a 201 success', async () => {
    installFetch(201, {
      success: true,
      result: {
        purchaseId: 7,
        creditsDeducted: 3,
        documentCount: 4,
        zipDownloadUrl: '/api/v1/packages/7/download?token=abc',
      },
    });
    render(<DocumentSetCheckoutButton projectId={PROJECT_ID} documentCount={4} />);

    openAndConfirm();

    await waitFor(() =>
      expect(assignSpy).toHaveBeenCalledWith('/api/v1/packages/7/download?token=abc'),
    );
    expect(pushMock).not.toHaveBeenCalled();
    expect(screen.queryByTestId('document-set-checkout-error')).toBeNull();
  });

  it('deep-links to /credits with a returnTo on a 402 (insufficient credits)', async () => {
    installFetch(402, {
      success: false,
      error: {
        type: 'validation_error',
        message: 'Insufficient credits',
        details: { creditsNeeded: 3, creditsAvailable: 0 },
      },
    });
    render(<DocumentSetCheckoutButton projectId={PROJECT_ID} documentCount={4} />);

    openAndConfirm();

    await waitFor(() =>
      expect(pushMock).toHaveBeenCalledWith('/credits?returnTo=%2Fprojects%2Fproj-1'),
    );
    expect(assignSpy).not.toHaveBeenCalled();
  });

  it('surfaces the error.message and re-enables the button on a non-2xx failure', async () => {
    installFetch(500, {
      success: false,
      error: { type: 'internal_error', message: 'Document assembly failed' },
    });
    render(<DocumentSetCheckoutButton projectId={PROJECT_ID} documentCount={4} />);

    openAndConfirm();

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Document assembly failed');
    expect(assignSpy).not.toHaveBeenCalled();
    expect(pushMock).not.toHaveBeenCalled();
    // Button re-enabled (no auto-retry, but clickable again).
    expect(screen.getByTestId('document-set-checkout-button')).not.toBeDisabled();
  });
});

describe('DocumentSetCheckoutButton confirmation (EBATT-537)', () => {
  it('opens the confirmation panel with the count and cost on the first click, without fetching', () => {
    const fetchMock = installFetch(201, {});
    render(<DocumentSetCheckoutButton projectId={PROJECT_ID} documentCount={4} />);

    fireEvent.click(screen.getByTestId('document-set-checkout-button'));

    const panel = screen.getByTestId('document-set-checkout-confirm');
    expect(panel).toHaveTextContent('3 credits');
    expect(panel).toHaveTextContent('4 documents');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.queryByTestId('document-set-checkout-button')).toBeNull();
  });

  it('closes the panel and restores the button on Cancel, without fetching', () => {
    const fetchMock = installFetch(201, {});
    render(<DocumentSetCheckoutButton projectId={PROJECT_ID} documentCount={4} />);

    fireEvent.click(screen.getByTestId('document-set-checkout-button'));
    fireEvent.click(screen.getByTestId('document-set-checkout-cancel'));

    expect(screen.queryByTestId('document-set-checkout-confirm')).toBeNull();
    expect(screen.getByTestId('document-set-checkout-button')).not.toBeDisabled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('POSTs exactly once with the projectId body when Confirm is clicked', async () => {
    const fetchMock = installFetch(201, {
      success: true,
      result: {
        purchaseId: 7,
        creditsDeducted: 3,
        documentCount: 4,
        zipDownloadUrl: '/api/v1/packages/abc/download?token=t',
      },
    });
    render(<DocumentSetCheckoutButton projectId={PROJECT_ID} documentCount={4} />);

    openAndConfirm();

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/v1/packages/document-set');
    expect(init.method).toBe('POST');
    expect(init.body).toBe('{"projectId":"proj-1"}');
    await waitFor(() => expect(assignSpy).toHaveBeenCalled());
  });

  it('shows the no-charge message and re-enables the button when preparation fails', async () => {
    const message = 'Could not prepare the document set. No credits were charged.';
    installFetch(500, {
      success: false,
      error: { type: 'internal_error', message, details: { creditsCharged: 0 } },
    });
    render(<DocumentSetCheckoutButton projectId={PROJECT_ID} documentCount={4} />);

    openAndConfirm();

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(message);
    expect(screen.queryByTestId('document-set-checkout-confirm')).toBeNull();
    expect(screen.getByTestId('document-set-checkout-button')).not.toBeDisabled();
  });

  it('uses the singular "document" when documentCount is 1', () => {
    installFetch(201, {});
    render(<DocumentSetCheckoutButton projectId={PROJECT_ID} documentCount={1} />);

    fireEvent.click(screen.getByTestId('document-set-checkout-button'));

    const panel = screen.getByTestId('document-set-checkout-confirm');
    expect(panel).toHaveTextContent('1 document');
    expect(panel).not.toHaveTextContent('1 documents');
  });
});

describe('DocumentSetCheckoutButton credit waiver (EBATT-899)', () => {
  it('T2-5: a waived provider renders the S-14 labels in the button and confirm panel', () => {
    installFetch(201, {});
    renderWaived(4);

    fireEvent.click(screen.getByTestId('document-set-checkout-button'));

    const panel = screen.getByTestId('document-set-checkout-confirm');
    expect(panel).toHaveTextContent(
      'Collating 4 documents. No charge on this site.',
    );
    expect(panel).not.toHaveTextContent('costs 3 credits');
    expect(screen.getByTestId('document-set-checkout-confirm-button')).toHaveTextContent(
      'Confirm · No charge on this site',
    );
  });

  it('T2-6: a waived 402 shows the server message inline, does not navigate, and re-enables the button', async () => {
    installFetch(402, {
      success: false,
      error: { type: 'validation_error', message: 'Server still charged, retry later' },
    });
    renderWaived(4);

    const trigger = screen.getByTestId('document-set-checkout-button');
    expect(trigger).toHaveTextContent('Download document set · No charge on this site');
    openAndConfirm();

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Server still charged, retry later');
    expect(pushMock).not.toHaveBeenCalled();
    expect(assignSpy).not.toHaveBeenCalled();
    expect(screen.getByTestId('document-set-checkout-button')).not.toBeDisabled();
  });

  it("T2-7: no provider keeps today's labels and the 402 deep link", async () => {
    installFetch(402, {
      success: false,
      error: { type: 'validation_error', message: 'Insufficient credits' },
    });
    render(<DocumentSetCheckoutButton projectId={PROJECT_ID} documentCount={4} />);

    const trigger = screen.getByTestId('document-set-checkout-button');
    expect(trigger).toHaveTextContent('Download document set · 3 credits');
    fireEvent.click(trigger);
    expect(screen.getByTestId('document-set-checkout-confirm')).toHaveTextContent(
      'costs 3 credits',
    );
    fireEvent.click(screen.getByTestId('document-set-checkout-confirm-button'));

    await waitFor(() =>
      expect(pushMock).toHaveBeenCalledWith('/credits?returnTo=%2Fprojects%2Fproj-1'),
    );
    expect(assignSpy).not.toHaveBeenCalled();
  });

  it('T2-8: a waived 201 still navigates to zipDownloadUrl', async () => {
    installFetch(201, {
      success: true,
      result: {
        purchaseId: 7,
        creditsDeducted: 0,
        documentCount: 4,
        zipDownloadUrl: '/api/v1/packages/7/download?token=waived',
      },
    });
    renderWaived(4);

    openAndConfirm();

    await waitFor(() =>
      expect(assignSpy).toHaveBeenCalledWith('/api/v1/packages/7/download?token=waived'),
    );
    expect(pushMock).not.toHaveBeenCalled();
    expect(screen.queryByTestId('document-set-checkout-error')).toBeNull();
  });
});
