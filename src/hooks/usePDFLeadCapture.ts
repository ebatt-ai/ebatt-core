"use client";

import { useState, useCallback } from "react";
import type { CalculatorType } from "@/components/tools/LeadCaptureForm";

interface UsePDFLeadCaptureOptions {
  calculatorType: CalculatorType;
  projectName?: string;
  generatePDF: () => Promise<Blob | null>;
  fileName: string;
  email?: string; // For payment flow
  inputsHash?: string; // For payment flow
}

interface UsePDFLeadCaptureReturn {
  showLeadCapture: boolean;
  showPaymentModal: boolean;
  isGenerating: boolean;
  error: string | null;
  pdfBlob: Blob | null;
  initiateDownload: () => Promise<void>;
  showPaymentFlow: () => Promise<void>;
  handleLeadCaptureClose: () => void;
  handleLeadCaptureSuccess: () => void;
  handlePaymentModalClose: () => void;
  triggerDirectDownload: () => void;
}

/**
 * Hook for managing PDF generation with payment/lead capture flow
 *
 * Flow Options:
 * 1. Payment Flow (if email/inputsHash provided):
 *    - User clicks download → Payment modal shown → Stripe checkout → PDF delivered via email
 * 2. Legacy Lead Capture Flow:
 *    - User clicks download → PDF generated → Lead capture form → Direct download
 */
export function usePDFLeadCapture({
  generatePDF,
  fileName,
  email: _email,
  inputsHash,
}: UsePDFLeadCaptureOptions): UsePDFLeadCaptureReturn {
  const [showLeadCapture, setShowLeadCapture] = useState(false);
  const [showPaymentModal, setShowPaymentModal] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [pdfBlob, setPdfBlob] = useState<Blob | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Determine if we should use payment flow
  // Email is collected in the payment modal, so only inputsHash is needed
  const usePaymentFlow = Boolean(inputsHash);

  // Trigger browser download
  const triggerDownload = useCallback(
    (blob: Blob) => {
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    },
    [fileName],
  );

  // Initiate the download flow (legacy - shows lead capture)
  const initiateDownload = useCallback(async () => {
    setError(null);
    setIsGenerating(true);

    try {
      const blob = await generatePDF();

      if (!blob) {
        throw new Error("Failed to generate PDF");
      }

      setPdfBlob(blob);
      setShowLeadCapture(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to generate PDF");
    } finally {
      setIsGenerating(false);
    }
  }, [generatePDF]);

  // Show payment flow (new - shows payment modal)
  const showPaymentFlow = useCallback(async () => {
    setError(null);

    if (!usePaymentFlow) {
      // Fallback to legacy flow if no payment info
      await initiateDownload();
      return;
    }

    setIsGenerating(true);

    try {
      // Generate PDF for preview (optional - could be skipped for performance)
      const blob = await generatePDF();

      if (blob) {
        setPdfBlob(blob);
      }

      setShowPaymentModal(true);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to prepare PDF preview",
      );
    } finally {
      setIsGenerating(false);
    }
  }, [generatePDF, usePaymentFlow, initiateDownload]);

  // Handle lead capture modal close (cancelled)
  const handleLeadCaptureClose = useCallback(() => {
    setShowLeadCapture(false);
    // Don't download if user closed without submitting
  }, []);

  // Handle lead capture success (form submitted or skipped)
  const handleLeadCaptureSuccess = useCallback(() => {
    setShowLeadCapture(false);
    if (pdfBlob) {
      triggerDownload(pdfBlob);
    }
    // Clean up
    setPdfBlob(null);
  }, [pdfBlob, triggerDownload]);

  // Handle payment modal close
  const handlePaymentModalClose = useCallback(() => {
    setShowPaymentModal(false);
    // Clean up PDF blob
    setPdfBlob(null);
  }, []);

  // Direct download without lead capture (for skip link)
  const triggerDirectDownload = useCallback(() => {
    setShowLeadCapture(false);
    if (pdfBlob) {
      triggerDownload(pdfBlob);
    }
    // Clean up
    setPdfBlob(null);
  }, [pdfBlob, triggerDownload]);

  return {
    showLeadCapture,
    showPaymentModal,
    isGenerating,
    error,
    pdfBlob,
    initiateDownload,
    showPaymentFlow,
    handleLeadCaptureClose,
    handleLeadCaptureSuccess,
    handlePaymentModalClose,
    triggerDirectDownload,
  };
}

export default usePDFLeadCapture;
