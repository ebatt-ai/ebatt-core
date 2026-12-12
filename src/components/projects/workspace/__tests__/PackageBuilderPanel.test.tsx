// @vitest-environment jsdom
/**
 * EBATT-337 Sprint 2 — PackageBuilderPanel jsdom render + interaction tests.
 * Covers the six spec §5.2 cases: row count, missing-generate action link,
 * per-slot Upload pre-selecting the DocType, N/A dismissal + localStorage
 * persistence, header status badge, and the folded PackagesIndexCard with no
 * link to the withdrawn compile intent. `next/navigation` and
 * `UploadDocumentModal` are mocked (the modal's own
 * fetch flow is out of scope here). Deterministic: literal fixtures, no time.
 */
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { render, cleanup, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import React from 'react';

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    prefetch: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    refresh: vi.fn(),
  }),
}));

// Stub the modal so case 3 can assert the pre-selected DocType without the
// modal's two-step fetch logic.
vi.mock('@/components/documents/UploadDocumentModal', () => ({
  default: (props: { defaultDocType?: string }) => (
    <div
      data-testid="upload-modal"
      data-default-doctype={props.defaultDocType ?? ''}
    />
  ),
}));

import PackageBuilderPanel from '../PackageBuilderPanel';
import { PACKAGE_CHECKLIST } from '@/lib/project-workspace/package-checklist';
import type { PhaseRollup, PhaseStatus } from '@/lib/project-workspace/aggregate';
import type { DocumentsCardRow } from '@/lib/doc-register/queries';

/** Minimal `DocumentsCardRow` fixture — only the fields the checklist reads carry
 *  intent; the rest are inert literals satisfying the interface. */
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

function makeRollup(status: PhaseStatus): PhaseRollup {
  return { phase: 'E6', status, completeCount: 0, totalCount: 1 };
}

const PROJECT_ID = 'proj-1';

afterEach(cleanup);
beforeEach(() => localStorage.clear());

describe('PackageBuilderPanel', () => {
  it('renders one row per catalog slot', () => {
    const { getAllByTestId } = render(
      <PackageBuilderPanel
        projectId={PROJECT_ID}
        phase={makeRollup('not-started')}
        documents={[]}
        packages={[]}
      />,
    );
    expect(getAllByTestId('package-checklist-row')).toHaveLength(
      PACKAGE_CHECKLIST.length,
    );
  });

  it('renders the "Open sizing calculator" link for the missing ieee485 slot', () => {
    const { container } = render(
      <PackageBuilderPanel
        projectId={PROJECT_ID}
        phase={makeRollup('not-started')}
        documents={[]}
        packages={[]}
      />,
    );
    const row = container.querySelector('[data-slot="ieee485"]');
    expect(row?.getAttribute('data-state')).toBe('missing');
    const action = row?.querySelector<HTMLAnchorElement>(
      '[data-testid="package-row-action"]',
    );
    expect(action).not.toBeNull();
    expect(action?.getAttribute('href')).toBe(
      `/tools/ieee-485-battery-sizing?projectId=${PROJECT_ID}`,
    );
  });

  it('opens the upload modal with the slot DocType pre-selected on Upload click', () => {
    const { container, getByTestId, queryByTestId } = render(
      <PackageBuilderPanel
        projectId={PROJECT_ID}
        phase={makeRollup('not-started')}
        documents={[]}
        packages={[]}
      />,
    );
    expect(queryByTestId('upload-modal')).toBeNull();
    const uploadBtn = container.querySelector<HTMLButtonElement>(
      '[data-slot="vendor_calc_h2"] [data-testid="package-row-upload"]',
    );
    expect(uploadBtn).not.toBeNull();
    fireEvent.click(uploadBtn as HTMLButtonElement);
    expect(getByTestId('upload-modal').getAttribute('data-default-doctype')).toBe(
      'VENDOR_CALC_H2',
    );
  });

  it('flips a row to na and persists the dismissal to localStorage', () => {
    const { container } = render(
      <PackageBuilderPanel
        projectId={PROJECT_ID}
        phase={makeRollup('not-started')}
        documents={[]}
        packages={[]}
      />,
    );
    const naBtn = container.querySelector<HTMLButtonElement>(
      '[data-slot="ieee485"] [data-testid="package-row-na"]',
    );
    fireEvent.click(naBtn as HTMLButtonElement);
    expect(
      container
        .querySelector('[data-slot="ieee485"]')
        ?.getAttribute('data-state'),
    ).toBe('na');
    const raw = localStorage.getItem(`ebatt.pkgChecklist.na.${PROJECT_ID}`);
    expect(raw).not.toBeNull();
    expect(JSON.parse(raw as string)).toContain('ieee485');
  });

  it('shows the E6 status badge for a complete rollup', () => {
    const { container } = render(
      <PackageBuilderPanel
        projectId={PROJECT_ID}
        phase={makeRollup('complete')}
        documents={[docRow({ docType: 'IEEE485', originator: 'SYSTEM' })]}
        packages={[]}
      />,
    );
    const header = container.querySelector('header');
    expect(header?.textContent).toContain('E6 · Package');
    expect(header?.textContent).toContain('complete');
  });

  it('renders the folded PackagesIndexCard and no link to the withdrawn compile intent', () => {
    const { container, getByTestId, queryByTestId } = render(
      <PackageBuilderPanel
        projectId={PROJECT_ID}
        phase={makeRollup('not-started')}
        documents={[]}
        packages={[]}
      />,
    );
    expect(getByTestId('packages-index-card')).toBeInTheDocument();
    // EBATT-551 (D4): the compile CTA and every other `?intent=` link are gone.
    expect(queryByTestId('package-compile-cta')).toBeNull();
    const intentLinks = Array.from(
      container.querySelectorAll('[data-testid="package-builder-panel"] a[href]'),
    ).filter((a) => (a.getAttribute('href') ?? '').includes('intent='));
    expect(intentLinks).toHaveLength(0);
  });
});
