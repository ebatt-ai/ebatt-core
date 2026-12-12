/**
 * Logistics Assessment Report download button — dynamic import target.
 * Wraps PDFDownloadLink around LogisticsReportPDF.
 * Pattern: follows QuoteComparisonDownload.tsx exactly.
 */
'use client';

import React from 'react';
import { PDFDownloadLink } from '@react-pdf/renderer';
import { FileDown } from 'lucide-react';
import { ToolCardShell } from '@/components/ui/ToolCardShell';
import LogisticsReportPDF from '@/components/tools/LogisticsReportPDF';
import type { SharedReportMetadata } from '@/lib/reports/types';
import type { LogisticsReportProps } from '@/lib/reports/logistics-report-props';
import type { LogisticsOutput } from './logistics-cards';

/** Props use LogisticsOutput (card interface) — structurally compatible with LogisticsResult at runtime. */
interface LogisticsReportDownloadProps {
  result: LogisticsOutput;
  inputSummary: NonNullable<LogisticsOutput['inputSummary']>;
}

export default function LogisticsReportDownload({
  result,
  inputSummary,
}: LogisticsReportDownloadProps): React.ReactElement {
  const metadata: SharedReportMetadata = {
    title: 'Logistics Assessment Report',
    reportType: 'logistics_assessment',
    generatedAt: new Date().toISOString(),
    reportId: `logistics-${Date.now()}`,
  };

  const fileName = `logistics-assessment-${Date.now()}.pdf`;

  return (
    <ToolCardShell toolName="logisticsReport" status="ok">
      <PDFDownloadLink
        document={
          <LogisticsReportPDF
            {...({ result, inputSummary, metadata } as unknown as LogisticsReportProps)}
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
                className="w-full py-3 rounded-lg bg-[--fault]/20 border border-[--fault]/30 text-[--fault] flex items-center justify-center gap-2 cursor-not-allowed"
              >
                <FileDown size={18} />
                Error Generating Report
              </button>
            );
          }
          return (
            <button
              disabled={loading}
              className={`w-full py-3 rounded-lg border text-[--ink-bright] flex items-center justify-center gap-2 transition-all ${
                loading
                  ? 'bg-[--bg-near]/30 border-[--ink-2]/30 cursor-wait'
                  : 'bg-[--rim]/20 border-[--rim]/30 hover:bg-[--rim]/30 hover:border-[--rim]/50'
              }`}
            >
              <FileDown size={18} className={loading ? 'animate-pulse' : ''} />
              {loading ? 'Generating Report...' : 'Download Logistics Report'}
            </button>
          );
        }}
      </PDFDownloadLink>
    </ToolCardShell>
  );
}
