/**
 * EN 50272-2 Ventilation Calculation Certificate download button.
 * Wraps PDFDownloadLink around EN50272ComplianceCert.
 * Pattern: follows IEEE485ComplianceCertDownload.tsx (S3P1).
 *
 * EBATT-043 Sprint 3, Phase 2.
 */
'use client';

import React from 'react';
import { PDFDownloadLink } from '@react-pdf/renderer';
import { Award } from 'lucide-react';
import EN50272ComplianceCert from './EN50272ComplianceCert';
import type { EN50272ComplianceCertProps } from './EN50272ComplianceCert';
import type { SharedReportMetadata } from '@/lib/reports/types';
import { CERTIFICATE_TITLE, DOWNLOAD_BUTTON_LABEL } from '@/lib/calculations/shared/h2-venting-copy';

/** Props match the certificate component minus metadata (constructed internally). */
interface EN50272ComplianceCertDownloadProps {
  batteryParams: EN50272ComplianceCertProps['batteryParams'];
  roomParams: EN50272ComplianceCertProps['roomParams'];
  results: EN50272ComplianceCertProps['results'];
}

export default function EN50272ComplianceCertDownload({
  batteryParams,
  roomParams,
  results,
}: EN50272ComplianceCertDownloadProps): React.ReactElement {
  const metadata: SharedReportMetadata = {
    title: CERTIFICATE_TITLE,
    reportType: 'en50272_compliance',
    generatedAt: new Date().toISOString(),
    reportId: `en50272-cert-${Date.now()}`,
  };

  const fileName = `en50272-compliance-certificate-${Date.now()}.pdf`;

  return (
    <div className="mt-3">
      <PDFDownloadLink
        document={
          <EN50272ComplianceCert
            metadata={metadata}
            batteryParams={batteryParams}
            roomParams={roomParams}
            results={results}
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
                Error Generating Certificate
              </button>
            );
          }
          return (
            <button
              disabled={loading}
              className={`w-full py-3 rounded-lg border text-white flex items-center justify-center gap-2 transition-all ${
                loading
                  ? 'bg-slate-700/30 border-slate-600/30 cursor-wait'
                  : 'bg-cyan-600/20 border-cyan-500/30 hover:bg-cyan-600/30 hover:border-cyan-400/50'
              }`}
            >
              <Award size={18} className={loading ? 'animate-pulse' : ''} />
              {loading ? 'Generating Certificate...' : DOWNLOAD_BUTTON_LABEL}
            </button>
          );
        }}
      </PDFDownloadLink>
    </div>
  );
}
