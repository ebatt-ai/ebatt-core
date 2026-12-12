/**
 * Tests for shared report types, styles, and constants (EBATT-043 Sprint 1 Phase 1).
 *
 * @react-pdf component rendering cannot be tested with Vitest node environment
 * (no jsdom configured, pre-existing testing gap). Tests cover:
 * - Type definitions compile correctly
 * - Style objects have expected structure
 * - Color palette constants
 * - Report type labels
 */
import { describe, it, expect } from 'vitest';
import { reportStyles, REPORT_COLORS } from '@/lib/reports/styles';
import type {
  ReportType,
  SharedReportMetadata,
  ReportTableColumn,
  ReportTableRow,
} from '@/lib/reports/types';

describe('REPORT_COLORS', () => {
  it('should have all required brand colors', () => {
    expect(REPORT_COLORS.primary).toBe('#1e40af');
    expect(REPORT_COLORS.primaryLight).toBe('#3b82f6');
    expect(REPORT_COLORS.headerBg).toBe('#1e293b');
    expect(REPORT_COLORS.headerText).toBe('#f8fafc');
    expect(REPORT_COLORS.border).toBe('#e2e8f0');
    expect(REPORT_COLORS.success).toBe('#16a34a');
    expect(REPORT_COLORS.warning).toBe('#d97706');
    expect(REPORT_COLORS.danger).toBe('#dc2626');
  });

  it('should have all expected keys', () => {
    const expectedKeys = [
      'primary', 'primaryLight', 'primaryBg',
      'heading', 'subheading', 'body', 'muted',
      'border', 'borderLight',
      'headerBg', 'headerText',
      'success', 'warning', 'danger',
    ];
    for (const key of expectedKeys) {
      expect(REPORT_COLORS).toHaveProperty(key);
    }
  });
});

describe('reportStyles', () => {
  it('should define page styles', () => {
    expect(reportStyles.page).toBeDefined();
  });

  it('should define header styles', () => {
    expect(reportStyles.headerBar).toBeDefined();
    expect(reportStyles.headerTitle).toBeDefined();
    expect(reportStyles.headerSubtitle).toBeDefined();
    expect(reportStyles.headerBadge).toBeDefined();
  });

  it('should define section styles', () => {
    expect(reportStyles.section).toBeDefined();
    expect(reportStyles.sectionTitle).toBeDefined();
    expect(reportStyles.subsectionTitle).toBeDefined();
  });

  it('should define table styles', () => {
    expect(reportStyles.table).toBeDefined();
    expect(reportStyles.tableHeaderRow).toBeDefined();
    expect(reportStyles.tableHeaderCell).toBeDefined();
    expect(reportStyles.tableRow).toBeDefined();
    expect(reportStyles.tableRowAlt).toBeDefined();
    expect(reportStyles.tableCell).toBeDefined();
  });

  it('should define highlight box styles', () => {
    expect(reportStyles.infoBox).toBeDefined();
    expect(reportStyles.successBox).toBeDefined();
    expect(reportStyles.warningBox).toBeDefined();
  });

  it('should define footer styles', () => {
    expect(reportStyles.footer).toBeDefined();
    expect(reportStyles.footerText).toBeDefined();
    expect(reportStyles.pageNumber).toBeDefined();
  });

  it('should define utility styles', () => {
    expect(reportStyles.row).toBeDefined();
    expect(reportStyles.divider).toBeDefined();
  });
});

describe('Report types', () => {
  it('should accept valid ReportType values', () => {
    const types: ReportType[] = [
      'quote_comparison',
      'logistics_assessment',
      'ieee485_compliance',
      'en50272_compliance',
    ];
    expect(types).toHaveLength(4);
  });

  it('should accept valid SharedReportMetadata', () => {
    const metadata: SharedReportMetadata = {
      title: 'Test Report',
      reportType: 'quote_comparison',
      generatedAt: '2026-03-06',
    };
    expect(metadata.title).toBe('Test Report');
    expect(metadata.reportType).toBe('quote_comparison');
  });

  it('should accept SharedReportMetadata with optional fields', () => {
    const metadata: SharedReportMetadata = {
      title: 'Test Report',
      reportType: 'logistics_assessment',
      generatedAt: '2026-03-06',
      projectName: 'Project Alpha',
      engineerName: 'John Doe',
      reportId: 'RPT-001',
    };
    expect(metadata.projectName).toBe('Project Alpha');
    expect(metadata.engineerName).toBe('John Doe');
    expect(metadata.reportId).toBe('RPT-001');
  });

  it('should accept valid ReportTableColumn definitions', () => {
    const columns: ReportTableColumn[] = [
      { key: 'name', header: 'Name' },
      { key: 'price', header: 'Price', flex: 0.8, align: 'right' },
      { key: 'status', header: 'Status', align: 'center' },
    ];
    expect(columns).toHaveLength(3);
    expect(columns[1].flex).toBe(0.8);
    expect(columns[1].align).toBe('right');
  });

  it('should accept ReportTableRow with string and number values', () => {
    const row: ReportTableRow = {
      name: 'EverExceed',
      price: 49.99,
      quantity: 100,
      status: 'Active',
    };
    expect(row.name).toBe('EverExceed');
    expect(row.price).toBe(49.99);
    expect(typeof row.quantity).toBe('number');
  });

  it('should handle empty ReportTableRow', () => {
    const row: ReportTableRow = {};
    expect(Object.keys(row)).toHaveLength(0);
  });
});
