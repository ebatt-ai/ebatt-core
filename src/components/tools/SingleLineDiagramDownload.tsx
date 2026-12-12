/**
 * Single-Line Diagram PDF download button.
 * Wraps PDFDownloadLink around SingleLineDiagramPDF.
 * Pattern: follows IEEE485ComplianceCertDownload.tsx (EBATT-043 S3P1).
 *
 * EBATT-045 Sprint 2.
 */
'use client';

import React from 'react';
import { PDFDownloadLink } from '@react-pdf/renderer';
import { Zap } from 'lucide-react';
import SingleLineDiagramPDF from './SingleLineDiagramPDF';
import type { SharedReportMetadata } from '@/lib/reports/types';

interface SingleLineDiagramDownloadProps {
  systemVoltage: number;
  batteryType: string;
  ieee485Result: {
    cellsInSeries: number;
    stringCapacity: number;
    requiredCellCapacity: number;
    peakCurrent: number;
    avgCurrent: number;
  };
}

export default function SingleLineDiagramDownload({
  systemVoltage,
  batteryType,
  ieee485Result,
}: SingleLineDiagramDownloadProps): React.ReactElement {
  const metadata: SharedReportMetadata = {
    title: 'Battery System Single-Line Diagram',
    reportType: 'single_line_diagram',
    generatedAt: new Date().toISOString(),
    reportId: `sld-${Date.now()}`,
  };

  const fileName = `battery-sld-${systemVoltage}V-${Date.now()}.pdf`;

  return (
    <div className="mt-3">
      <PDFDownloadLink
        document={
          <SingleLineDiagramPDF
            metadata={metadata}
            systemVoltage={systemVoltage}
            batteryType={batteryType}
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
                <Zap size={18} />
                Error Generating Diagram
              </button>
            );
          }
          return (
            <button
              disabled={loading}
              className={`w-full py-3 rounded-lg border text-white flex items-center justify-center gap-2 transition-all ${
                loading
                  ? 'bg-slate-700/30 border-slate-600/30 cursor-wait'
                  : 'bg-indigo-600/20 border-indigo-500/30 hover:bg-indigo-600/30 hover:border-indigo-400/50'
              }`}
            >
              <Zap size={18} className={loading ? 'animate-pulse' : ''} />
              {loading ? 'Generating Diagram...' : 'Download Single-Line Diagram'}
            </button>
          );
        }}
      </PDFDownloadLink>
    </div>
  );
}
