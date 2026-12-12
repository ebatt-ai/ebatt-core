/**
 * Quote Comparison Download button — extracted from QuoteDetailClient
 * to stay under the 300-line gate. Dynamically imported with { ssr: false }.
 */
'use client';

import React, { useState, useEffect } from 'react';
import { PDFDownloadLink } from '@react-pdf/renderer';
import { FileDown } from 'lucide-react';
import QuoteComparisonReport from './QuoteComparisonReport';
import type { QuoteResponse } from './QuoteResponseList';
import type { SharedReportMetadata } from '@/lib/reports/types';
import { toComparisonView } from './comparison-view';
import type { ComparisonView } from './comparison-view';

interface QuoteComparisonDownloadProps {
  quote: {
    id: string;
    title: string;
    chemistry: string | null;
    systemVoltage: number | null;
    minCapacityAh: number | null;
    quantity: number;
    deliveryRegion: string | null;
    urgency: string;
    requirementsText: string | null;
  };
  responses: QuoteResponse[];
}

export default function QuoteComparisonDownload({
  quote,
  responses,
}: QuoteComparisonDownloadProps): React.ReactElement | null {
  const [comparison, setComparison] = useState<ComparisonView | null>(null);

  useEffect(() => {
    if (responses.length < 2) return;
    fetch(`/api/v1/quotes/${quote.id}/compare`, { credentials: "include", cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: unknown) => {
        const view = toComparisonView(data);
        if (view) setComparison(view);
      })
      .catch(() => {});
  }, [quote.id, responses.length]);

  if (responses.length === 0) return null;

  const metadata: SharedReportMetadata = {
    title: quote.title,
    reportType: 'quote_comparison',
    generatedAt: new Date().toISOString(),
    reportId: quote.id,
  };

  const fileName = `quote-comparison-${quote.id}.pdf`;

  return (
    <div className="mt-4">
      <PDFDownloadLink
        document={
          <QuoteComparisonReport
            quote={quote}
            responses={responses}
            metadata={metadata}
            comparison={comparison ?? undefined}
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
                <FileDown size={18} />
                Error Generating Report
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
              <FileDown size={18} className={loading ? 'animate-pulse' : ''} />
              {loading ? 'Generating Report...' : 'Download Comparison Report'}
            </button>
          );
        }}
      </PDFDownloadLink>
    </div>
  );
}
