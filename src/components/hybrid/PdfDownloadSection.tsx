/**
 * PDF download button for hybrid simulation results.
 * Wraps PDFDownloadLink around HybridSimulationReport with dynamic import.
 * Extracted to keep SimulationResultsView.tsx under 300-line gate.
 *
 * EBATT-103 Sprint 4.
 */
'use client';

import React from 'react';
import { PDFDownloadLink } from '@react-pdf/renderer';
import HybridSimulationReport from '@/components/hybrid/HybridSimulationReport';
import type { SimulationSummary, SimulationOutput } from '@/lib/hybrid-calculator/engine/types';
import type { HybridFormState } from '@/lib/hybrid-calculator/form-types';

interface PdfDownloadSectionProps {
  simulationId: string;
  topologyId: number;
  summary: SimulationSummary;
  formState: HybridFormState;
  hourlyData: SimulationOutput | null;
}

export function PdfDownloadSection({
  simulationId,
  topologyId,
  summary,
  formState,
  hourlyData,
}: PdfDownloadSectionProps): React.ReactElement {
  return (
    <PDFDownloadLink
      document={
        <HybridSimulationReport
          simulationId={simulationId}
          topologyId={topologyId}
          summary={summary}
          formState={formState}
          hourlyData={hourlyData}
        />
      }
      fileName={`hybrid-simulation-${simulationId}.pdf`}
    >
      {({ loading: pdfLoading, error: pdfError }) => {
        if (pdfError) {
          return (
            <button
              type="button"
              disabled
              data-state="error"
              className="hybrid-pdf-download-section__button hybrid-pdf-download-section__button--error px-6 py-2 rounded-lg bg-red-900/30 border border-red-700 text-red-400 cursor-not-allowed"
            >
              PDF Error
            </button>
          );
        }
        return (
          <button
            type="button"
            disabled={pdfLoading}
            data-state={pdfLoading ? 'loading' : 'idle'}
            className={`hybrid-pdf-download-section__button px-6 py-2 rounded-lg transition-colors ${
              pdfLoading
                ? 'bg-slate-800 text-slate-400 cursor-wait'
                : 'bg-emerald-600 text-white hover:bg-emerald-500'
            }`}
          >
            {pdfLoading ? 'Preparing PDF...' : 'Download PDF'}
          </button>
        );
      }}
    </PDFDownloadLink>
  );
}
