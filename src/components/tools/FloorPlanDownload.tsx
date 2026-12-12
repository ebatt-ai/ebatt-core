/**
 * Floor Plan PDF download button.
 * Wraps PDFDownloadLink around FloorPlanPDF.
 * Pattern: follows EN50272ComplianceCertDownload.tsx (EBATT-043 S3P2).
 *
 * EBATT-045 Sprint 1.
 */
'use client';

import React from 'react';
import { PDFDownloadLink } from '@react-pdf/renderer';
import { Layout } from 'lucide-react';
import FloorPlanPDF from './FloorPlanPDF';
import type { SharedReportMetadata } from '@/lib/reports/types';
import type { FloorPlanInput } from '@/lib/drawings/floor-plan-layout';

interface FloorPlanDownloadProps {
  floorPlanInput: FloorPlanInput;
}

export default function FloorPlanDownload({
  floorPlanInput,
}: FloorPlanDownloadProps): React.ReactElement {
  const metadata: SharedReportMetadata = {
    title: 'Battery Room Floor Plan',
    reportType: 'floor_plan',
    generatedAt: new Date().toISOString(),
    reportId: `floor-plan-${Date.now()}`,
  };

  const fileName = `battery-room-floor-plan-${Date.now()}.pdf`;

  return (
    <div className="mt-3">
      <PDFDownloadLink
        document={
          <FloorPlanPDF
            metadata={metadata}
            floorPlanInput={floorPlanInput}
          />
        }
        fileName={fileName}
        style={{ textDecoration: 'none', width: '100%' }}
      >
        {({ loading, error }) => {
          if (error) {
            console.error('[FloorPlanDownload] PDF generation error:', error);
            return (
              <button
                disabled
                className="w-full py-3 rounded-lg bg-red-500/20 border border-red-500/30 text-red-300 flex items-center justify-center gap-2 cursor-not-allowed"
              >
                <Layout size={18} />
                Error Generating Floor Plan
              </button>
            );
          }
          return (
            <button
              disabled={loading}
              className={`w-full py-3 rounded-lg border text-white flex items-center justify-center gap-2 transition-all ${
                loading
                  ? 'bg-slate-700/30 border-slate-600/30 cursor-wait'
                  : 'bg-emerald-600/20 border-emerald-500/30 hover:bg-emerald-600/30 hover:border-emerald-400/50'
              }`}
            >
              <Layout size={18} className={loading ? 'animate-pulse' : ''} />
              {loading ? 'Generating Floor Plan...' : 'Download Floor Plan'}
            </button>
          );
        }}
      </PDFDownloadLink>
    </div>
  );
}
