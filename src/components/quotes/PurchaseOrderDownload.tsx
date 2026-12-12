/**
 * Purchase Order PDF download button.
 * Wraps PDFDownloadLink around PurchaseOrderPDF.
 * Pattern: follows IEEE485ComplianceCertDownload.tsx (81 lines).
 *
 * EBATT-047 Phase 3.
 */
'use client';

import React from 'react';
import { PDFDownloadLink } from '@react-pdf/renderer';
import { FileText } from 'lucide-react';
import PurchaseOrderPDF from './PurchaseOrderPDF';
import type { QuoteResponse } from './QuoteResponseList';
import type { SharedReportMetadata } from '@/lib/reports/types';

export interface PurchaseOrderDownloadProps {
  quoteId: string;
  quoteTitle: string;
  quoteStatus: string;
  buyerName: string | null;
  buyerEmail: string;
  acceptedResponse: QuoteResponse | null;
  acceptedAt: number | null;
  poNumber: string | null;
  manufacturerCompanyName: string | null;
  manufacturerEmail: string | null;
  isAuthenticated: boolean;
}

export default function PurchaseOrderDownload({
  quoteId,
  quoteTitle,
  quoteStatus,
  buyerName,
  buyerEmail,
  acceptedResponse,
  acceptedAt,
  poNumber,
  manufacturerCompanyName,
  manufacturerEmail,
  isAuthenticated,
}: PurchaseOrderDownloadProps): React.ReactElement | null {
  if (!isAuthenticated) {
    return (
      <p className="text-sm text-amber-400 mt-2">Sign in to download purchase orders.</p>
    );
  }

  if (quoteStatus !== 'completed' || !acceptedResponse || !acceptedAt || !poNumber || !manufacturerCompanyName) {
    return null;
  }

  const metadata: SharedReportMetadata = {
    title: `Purchase Order ${poNumber}`,
    reportType: 'purchase_order',
    generatedAt: new Date().toISOString(),
    reportId: `po-${Date.now()}`,
  };

  const fileName = `purchase-order-${poNumber}.pdf`;

  return (
    <div className="mt-3">
      <PDFDownloadLink
        document={
          <PurchaseOrderPDF
            poNumber={poNumber}
            acceptedAt={acceptedAt}
            quoteId={quoteId}
            quoteTitle={quoteTitle}
            buyerName={buyerName}
            buyerEmail={buyerEmail}
            response={acceptedResponse}
            manufacturerCompanyName={manufacturerCompanyName}
            manufacturerEmail={manufacturerEmail}
            metadata={metadata}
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
                <FileText size={18} />
                Error Generating Purchase Order
              </button>
            );
          }
          return (
            <button
              disabled={loading}
              className={`w-full py-3 rounded-lg border text-white flex items-center justify-center gap-2 transition-all ${
                loading
                  ? 'bg-slate-700/30 border-slate-600/30 cursor-wait'
                  : 'bg-green-600/20 border-green-500/30 hover:bg-green-600/30 hover:border-green-400/50'
              }`}
            >
              <FileText size={18} className={loading ? 'animate-pulse' : ''} />
              {loading ? 'Generating Purchase Order...' : 'Download Purchase Order'}
            </button>
          );
        }}
      </PDFDownloadLink>
    </div>
  );
}
