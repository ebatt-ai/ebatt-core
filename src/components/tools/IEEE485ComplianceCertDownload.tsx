/**
 * IEEE 485-2020 Battery Sizing Calculation Record download button.
 * Wraps PDFDownloadLink around IEEE485ComplianceCert.
 * Pattern: follows QuoteComparisonDownload.tsx / LogisticsReportDownload.tsx.
 *
 * EBATT-043 Sprint 3, Phase 1.
 * EBATT-424 Sprint 2: the genre rename reaches the thing that circulates — the
 * saved filename, the PDF title, and the button copy. See PRD §10.1.
 */
'use client';

import React from 'react';
import { PDFDownloadLink } from '@react-pdf/renderer';
import { Award } from 'lucide-react';
import IEEE485ComplianceCert from './IEEE485ComplianceCert';
import type { IEEE485ComplianceCertProps } from './IEEE485ComplianceCert';
import type { SharedReportMetadata } from '@/lib/reports/types';
import {
  CALCULATION_RECORD_TITLE,
  CALCULATION_RECORD_FILENAME_SLUG,
} from '@/lib/reports/calculation-record-naming';

/** Props match the certificate component minus metadata (constructed internally). */
interface IEEE485ComplianceCertDownloadProps {
  batterySpecs: IEEE485ComplianceCertProps['batterySpecs'];
  calculations: IEEE485ComplianceCertProps['calculations'];
  ieee485Result: IEEE485ComplianceCertProps['ieee485Result'];
}

export default function IEEE485ComplianceCertDownload({
  batterySpecs,
  calculations,
  ieee485Result,
}: IEEE485ComplianceCertDownloadProps): React.ReactElement {
  const metadata: SharedReportMetadata = {
    title: CALCULATION_RECORD_TITLE,
    reportType: 'ieee485_compliance',
    generatedAt: new Date().toISOString(),
    reportId: `ieee485-cert-${Date.now()}`,
  };

  const fileName = `${CALCULATION_RECORD_FILENAME_SLUG}-${Date.now()}.pdf`;

  return (
    <div className="mt-3">
      <PDFDownloadLink
        document={
          <IEEE485ComplianceCert
            metadata={metadata}
            batterySpecs={batterySpecs}
            calculations={calculations}
            ieee485Result={ieee485Result}
          />
        }
        fileName={fileName}
        style={{ textDecoration: 'none', width: '100%' }}
      >
        {({ loading, error }) => {
          if (error) {
            return (
              <button
                disabled
                className="w-full py-3 rounded-lg bg-red-500/20 border border-red-500/30 text-red-300 flex items-center justify-center gap-2 cursor-not-allowed"
              >
                <Award size={18} />
                Error Generating Calculation Record
              </button>
            );
          }
          return (
            <button
              disabled={loading}
              className={`w-full py-3 rounded-lg border text-white flex items-center justify-center gap-2 transition-all ${
                loading
                  ? 'bg-slate-700/30 border-slate-600/30 cursor-wait'
                  : 'bg-blue-600/20 border-blue-500/30 hover:bg-blue-600/30 hover:border-blue-400/50'
              }`}
            >
              <Award size={18} className={loading ? 'animate-pulse' : ''} />
              {loading ? 'Generating Calculation Record...' : 'Download Calculation Record'}
            </button>
          );
        }}
      </PDFDownloadLink>
    </div>
  );
}
