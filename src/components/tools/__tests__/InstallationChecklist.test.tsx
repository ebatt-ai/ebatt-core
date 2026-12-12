/**
 * Tests for InstallationChecklist PDF component (EBATT-054 Sprint 1).
 * Validates React.createElement construction with various props.
 * Full visual verification requires browser — these tests verify structure only.
 */
import { describe, it, expect } from 'vitest';
import React from 'react';
import InstallationChecklist from '../InstallationChecklist';
import type { InstallationChecklistProps } from '../InstallationChecklist';
import type { SharedReportMetadata } from '@/lib/reports/types';
import type { InstallationContent } from '@/lib/deliverables/installation-content';
import { renderText, RENDER_TIMEOUT_MS } from '../../../__tests__/reports/pdf-render-harness';

const metadata: SharedReportMetadata = {
  title: 'Installation Checklist',
  reportType: 'installation_checklist',
  generatedAt: '2026-03-16T00:00:00Z',
  projectName: 'Test Project',
  reportId: 'test-001',
};

const projectSummary: InstallationChecklistProps['projectSummary'] = {
  batteryModel: 'PowerSafe SBS 190F',
  chemistry: 'VRLA (Valve-Regulated Lead-Acid)',
  quantity: 60,
  systemVoltage: 125,
  capacity: 190,
};

function makeContent(overrides?: Partial<InstallationContent>): InstallationContent {
  return {
    preInstallationChecks: [
      { item: 'Verify room temperature 15–35°C', critical: true },
      { item: 'Confirm ventilation operational' },
    ],
    handlingInstructions: [
      { item: 'Maintain upright orientation at all times', critical: true },
      { item: 'Use insulated tools only', detail: 'Prevent short circuits' },
    ],
    seismicRestraint: null,
    ventilationVerification: [
      { item: 'Verify minimum air changes per hour' },
    ],
    electricalConnectionSequence: [
      { item: 'Connect cells in series, negative to positive' },
    ],
    commissioningTests: [
      { item: 'Measure open-circuit voltage of each cell' },
    ],
    ...overrides,
  };
}

describe('InstallationChecklist', () => {
  it('creates element with VRLA content', () => {
    const element = React.createElement(InstallationChecklist, {
      metadata,
      projectSummary,
      content: makeContent(),
    });
    expect(element).toBeDefined();
    expect(element.type).toBe(InstallationChecklist);
    expect(element.props.content.preInstallationChecks).toHaveLength(2);
  });

  it('creates element with LiFePO4 content', () => {
    const element = React.createElement(InstallationChecklist, {
      metadata,
      projectSummary: { ...projectSummary, chemistry: 'LiFePO4' },
      content: makeContent({
        preInstallationChecks: [
          { item: 'Verify BMS firmware version', critical: true },
        ],
      }),
    });
    expect(element).toBeDefined();
    expect(element.props.projectSummary.chemistry).toBe('LiFePO4');
  });

  it('creates element with VLA content', () => {
    const element = React.createElement(InstallationChecklist, {
      metadata,
      projectSummary: { ...projectSummary, chemistry: 'VLA (Flooded)' },
      content: makeContent(),
    });
    expect(element).toBeDefined();
  });

  it('handles null seismicRestraint (section omitted)', () => {
    const content = makeContent({ seismicRestraint: null });
    const element = React.createElement(InstallationChecklist, {
      metadata,
      projectSummary,
      content,
    });
    expect(element.props.content.seismicRestraint).toBeNull();
  });

  it('includes seismic section when provided', () => {
    const content = makeContent({
      seismicRestraint: [
        { item: 'Install seismic restraint brackets per IEEE 693', critical: true },
        { item: 'Verify anchor bolt torque to manufacturer spec' },
      ],
    });
    const element = React.createElement(InstallationChecklist, {
      metadata,
      projectSummary,
      content,
    });
    expect(element.props.content.seismicRestraint).toHaveLength(2);
  });

  it('passes disclaimer in metadata', () => {
    const element = React.createElement(InstallationChecklist, {
      metadata: { ...metadata, reportId: 'report-abc' },
      projectSummary,
      content: makeContent(),
    });
    expect(element.props.metadata.reportId).toBe('report-abc');
  });

  it('handles empty checklist arrays', () => {
    const content = makeContent({
      preInstallationChecks: [],
      handlingInstructions: [],
      ventilationVerification: [],
      electricalConnectionSequence: [],
      commissioningTests: [],
    });
    const element = React.createElement(InstallationChecklist, {
      metadata,
      projectSummary,
      content,
    });
    expect(element.props.content.preInstallationChecks).toHaveLength(0);
  });

  it('preserves critical flag on items', () => {
    const content = makeContent({
      preInstallationChecks: [
        { item: 'Critical step', critical: true },
        { item: 'Normal step', critical: false },
        { item: 'Default step' },
      ],
    });
    const element = React.createElement(InstallationChecklist, {
      metadata,
      projectSummary,
      content,
    });
    expect(element.props.content.preInstallationChecks[0].critical).toBe(true);
    expect(element.props.content.preInstallationChecks[1].critical).toBe(false);
    expect(element.props.content.preInstallationChecks[2].critical).toBeUndefined();
  });
});

describe('InstallationChecklist — EBATT-719 battery review caveat', () => {
  it(
    'should print the caveat below the project summary for an unreviewed battery',
    async () => {
      const element = React.createElement(InstallationChecklist, {
        metadata,
        projectSummary: { ...projectSummary, batteryReviewStatus: 'unreviewed' },
        content: makeContent(),
      });
      const text = await renderText(element as never);
      expect(text).toContain('Battery data review status: unreviewed');
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'should print no caveat for a verified battery',
    async () => {
      const element = React.createElement(InstallationChecklist, {
        metadata,
        projectSummary: { ...projectSummary, batteryReviewStatus: 'verified' },
        content: makeContent(),
      });
      const text = await renderText(element as never);
      expect(text).not.toContain('Battery data review status');
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'should print no caveat when the caller supplies no status',
    async () => {
      const element = React.createElement(InstallationChecklist, {
        metadata,
        projectSummary,
        content: makeContent(),
      });
      const text = await renderText(element as never);
      expect(text).not.toContain('Battery data review status');
    },
    RENDER_TIMEOUT_MS,
  );
});
