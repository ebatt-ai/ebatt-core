/**
 * Shared report types for EBATT-043 Enhanced Report Generation.
 * Used by QuoteComparisonReport, LogisticsReportPDF, the EN 50272-2 compliance
 * certificate, and the IEEE 485 calculation record (genre renamed by EBATT-424
 * — the `ieee485_compliance` member below is a persisted KEY and is unchanged,
 * §4.2; only its label VALUE in components.tsx moved).
 */

/** Report type discriminator for all new report types */
export type ReportType =
  | 'quote_comparison'
  | 'logistics_assessment'
  | 'ieee485_compliance'
  | 'en50272_compliance'
  | 'floor_plan'
  | 'single_line_diagram'
  | 'purchase_order'
  | 'installation_checklist'
  | 'maintenance_schedule'
  | 'container_loading_plan'
  | 'dc_system_configuration'; // EBATT-330 Sprint 2 (DCSC report; label added Sprint 3)

/** Common metadata present on every generated report */
export interface SharedReportMetadata {
  title: string;
  reportType: ReportType;
  generatedAt: string;
  projectName?: string;
  engineerName?: string;
  reportId?: string;
}

/** Column definition for ReportTable component */
export interface ReportTableColumn {
  key: string;
  header: string;
  /** Flex weight for column width (default 1) */
  flex?: number;
  /** Text alignment (default 'left') */
  align?: 'left' | 'center' | 'right';
}

/** Row data for ReportTable — keyed by column key */
export type ReportTableRow = Record<string, string | number>;
