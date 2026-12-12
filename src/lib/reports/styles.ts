/**
 * Shared @react-pdf StyleSheet for EBATT-043 Enhanced Report Generation.
 * Color palette: slate/blue theme consistent with eBatt.ai branding.
 *
 * These styles are for NEW report types only (quote comparison, logistics, the
 * EN 50272-2 compliance certificate, and the IEEE 485 calculation record —
 * genre renamed by EBATT-424). Existing IEEE485PDFReport.tsx and
 * HydrogenVentingPDFReport.tsx are NOT modified.
 */
import { StyleSheet } from '@react-pdf/renderer';

/** eBatt.ai brand colors used across all reports */
export const REPORT_COLORS = {
  primary: '#1e40af',       // Blue-800
  primaryLight: '#3b82f6',  // Blue-500
  primaryBg: '#eff6ff',     // Blue-50
  heading: '#1e293b',       // Slate-800
  subheading: '#334155',    // Slate-700
  body: '#475569',          // Slate-600
  muted: '#64748b',         // Slate-500
  border: '#e2e8f0',        // Slate-200
  borderLight: '#f1f5f9',   // Slate-100
  headerBg: '#1e293b',      // Slate-800
  headerText: '#f8fafc',    // Slate-50
  success: '#16a34a',       // Green-600
  warning: '#d97706',       // Amber-600
  danger: '#dc2626',        // Red-600
} as const;

export const reportStyles = StyleSheet.create({
  page: {
    padding: 40,
    paddingBottom: 60,
    fontSize: 10,
    fontFamily: 'Helvetica',
    color: REPORT_COLORS.body,
  },

  /* --- Header --- */
  headerBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: REPORT_COLORS.headerBg,
    padding: 14,
    borderRadius: 4,
    marginBottom: 20,
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: 'bold',
    color: REPORT_COLORS.headerText,
  },
  headerSubtitle: {
    fontSize: 9,
    color: '#94a3b8', // Slate-400
    marginTop: 2,
  },
  headerBadge: {
    backgroundColor: REPORT_COLORS.primaryLight,
    color: '#ffffff',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 3,
    fontSize: 8,
    fontWeight: 'bold',
    textTransform: 'uppercase',
  },

  /* --- Sections --- */
  section: {
    marginBottom: 16,
  },
  sectionTitle: {
    fontSize: 13,
    fontWeight: 'bold',
    color: REPORT_COLORS.heading,
    marginBottom: 8,
    paddingBottom: 4,
    borderBottomWidth: 1,
    borderBottomColor: REPORT_COLORS.border,
  },
  subsectionTitle: {
    fontSize: 11,
    fontWeight: 'bold',
    color: REPORT_COLORS.subheading,
    marginBottom: 6,
  },

  /* --- Text --- */
  text: {
    fontSize: 10,
    marginBottom: 4,
    lineHeight: 1.5,
  },
  label: {
    fontSize: 9,
    color: REPORT_COLORS.muted,
    marginBottom: 2,
  },
  value: {
    fontSize: 11,
    fontWeight: 'bold',
    color: REPORT_COLORS.heading,
  },

  /* --- Table --- */
  table: {
    width: '100%',
    marginVertical: 8,
  },
  tableHeaderRow: {
    flexDirection: 'row',
    backgroundColor: REPORT_COLORS.headerBg,
    minHeight: 28,
    alignItems: 'center',
  },
  tableHeaderCell: {
    fontSize: 9,
    fontWeight: 'bold',
    color: REPORT_COLORS.headerText,
    padding: 6,
    textTransform: 'uppercase',
  },
  tableRow: {
    flexDirection: 'row',
    borderBottomWidth: 1,
    borderBottomColor: REPORT_COLORS.borderLight,
    minHeight: 24,
    alignItems: 'center',
  },
  tableRowAlt: {
    flexDirection: 'row',
    borderBottomWidth: 1,
    borderBottomColor: REPORT_COLORS.borderLight,
    minHeight: 24,
    alignItems: 'center',
    backgroundColor: '#f8fafc',
  },
  tableCell: {
    fontSize: 9,
    padding: 6,
    color: REPORT_COLORS.body,
  },

  /* --- Highlight boxes --- */
  infoBox: {
    backgroundColor: REPORT_COLORS.primaryBg,
    padding: 12,
    borderRadius: 4,
    borderLeftWidth: 3,
    borderLeftColor: REPORT_COLORS.primaryLight,
    marginBottom: 12,
  },
  successBox: {
    backgroundColor: '#f0fdf4',
    padding: 12,
    borderRadius: 4,
    borderLeftWidth: 3,
    borderLeftColor: REPORT_COLORS.success,
    marginBottom: 12,
  },
  warningBox: {
    backgroundColor: '#fffbeb',
    padding: 12,
    borderRadius: 4,
    borderLeftWidth: 3,
    borderLeftColor: REPORT_COLORS.warning,
    marginBottom: 12,
  },

  /* --- Footer --- */
  footer: {
    position: 'absolute',
    bottom: 20,
    left: 40,
    right: 40,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderTopWidth: 1,
    borderTopColor: REPORT_COLORS.border,
    paddingTop: 8,
  },
  footerText: {
    fontSize: 8,
    color: REPORT_COLORS.muted,
  },
  pageNumber: {
    fontSize: 8,
    color: REPORT_COLORS.muted,
  },

  /* --- Utility --- */
  row: {
    flexDirection: 'row',
  },
  divider: {
    borderBottomWidth: 1,
    borderBottomColor: REPORT_COLORS.border,
    marginVertical: 10,
  },
});
