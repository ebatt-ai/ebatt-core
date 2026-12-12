"use client";

import { useState, useCallback, useEffect } from "react";
import { useRouter } from "next/navigation";
import type { CalculatorType } from "@/components/tools/LeadCaptureForm";

interface UseAuthenticatedPDFDownloadOptions {
  calculatorType: CalculatorType;
  projectName?: string;
  generatePDF: (tier: "draft" | "submission") => Promise<Blob | null>;
  fileName: string;
  inputsHash: string;
  calculationResults?: Record<string, unknown>;
}

interface PDFTier {
  id: "draft" | "submission";
  name: string;
  description: string;
  cost: number;
  watermarked: boolean;
}

interface AuthenticationState {
  isAuthenticated: boolean;
  user?: {
    id: string;
    email: string;
    firstName?: string;
    lastName?: string;
  };
  loading: boolean;
}

interface CreditState {
  balance: number;
  loading: boolean;
  error?: string;
  /** Server truth for this request's Host, from GET /api/credits/balance. */
  waived: boolean;
}

interface UseAuthenticatedPDFDownloadReturn {
  // Authentication state
  authentication: AuthenticationState;

  // Credit state
  credits: CreditState;

  // Download state
  isGenerating: boolean;
  error: string | null;
  pdfBlob: Blob | null;

  // UI state
  showTierSelection: boolean;
  availableTiers: PDFTier[];
  selectedTier: PDFTier | null;

  // Actions
  initiateDownload: () => Promise<void>;
  selectTier: (tier: PDFTier) => void;
  confirmDownload: () => Promise<void>;
  handleAuthenticationRequired: () => void;
  closeTierSelection: () => void;
}

/**
 * Hook for managing authenticated PDF downloads with credit system
 *
 * New Flow:
 * 1. User clicks download → Check authentication
 * 2. If not authenticated → Redirect to login
 * 3. If authenticated → Check credits and show tier selection
 * 4. User selects tier → Deduct credits → Generate & download PDF
 */
export function useAuthenticatedPDFDownload({
  calculatorType,
  generatePDF,
  fileName,
  inputsHash,
  calculationResults: _calculationResults,
}: UseAuthenticatedPDFDownloadOptions): UseAuthenticatedPDFDownloadReturn {
  const router = useRouter();

  // State management
  const [authentication, setAuthentication] = useState<AuthenticationState>({
    isAuthenticated: false,
    loading: true,
  });

  const [credits, setCredits] = useState<CreditState>({
    balance: 0,
    loading: false,
    waived: false,
  });

  const [isGenerating, setIsGenerating] = useState(false);
  const [pdfBlob, setPdfBlob] = useState<Blob | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showTierSelection, setShowTierSelection] = useState(false);
  const [selectedTier, setSelectedTier] = useState<PDFTier | null>(null);

  // Available PDF tiers
  const availableTiers: PDFTier[] = [
    {
      id: "draft",
      name: "Draft Report",
      description: "Free watermarked PDF for internal review and verification",
      cost: 0,
      watermarked: true,
    },
    {
      id: "submission",
      name: "Submission Report",
      description:
        "Clean professional PDF ready for client submittals, tenders, and compliance packages",
      cost: 1,
      watermarked: false,
    },
  ];

  // Check user authentication status
  const checkAuthentication = useCallback(async () => {
    setAuthentication((prev) => ({ ...prev, loading: true }));
    setError(null);

    try {
      const response = await fetch("/api/auth/check", {
        method: "GET",
        credentials: "include",
        cache: "no-store",
      });

      if (response.ok) {
        const data = await response.json();
        setAuthentication({
          isAuthenticated: data.authenticated,
          user: data.user,
          loading: false,
        });
      } else {
        setAuthentication({
          isAuthenticated: false,
          loading: false,
        });
      }
    } catch (_err) {
      setAuthentication({
        isAuthenticated: false,
        loading: false,
      });
      setError("Failed to check authentication status");
    }
  }, []);

  // Check user credit balance (always fetches fresh from API)
  const checkCredits = useCallback(async () => {
    if (!authentication.isAuthenticated || !authentication.user) {
      return;
    }

    setCredits((prev) => ({ ...prev, loading: true, error: undefined }));

    try {
      const response = await fetch(
        `/api/credits/balance?_t=${Date.now()}`,
        {
          method: "GET",
          credentials: "include",
          cache: "no-store",
        },
      );

      if (response.ok) {
        const data = await response.json();
        setCredits({
          balance: data.balance?.total_credits ?? 0,
          loading: false,
          waived: data.balance?.creditsWaived === true,
        });
      } else {
        setCredits((prev) => ({
          ...prev,
          loading: false,
          error: "Failed to load credit balance",
        }));
      }
    } catch (_err) {
      setCredits((prev) => ({
        ...prev,
        loading: false,
        error: "Failed to check credit balance",
      }));
    }
  }, [authentication.isAuthenticated, authentication.user]);

  // Handle authentication required (redirect to login)
  const handleAuthenticationRequired = useCallback(() => {
    const currentPath = window.location.pathname + window.location.search;
    const loginUrl = `/auth/login?returnTo=${encodeURIComponent(currentPath)}`;
    router.push(loginUrl);
  }, [router]);

  // Trigger download flow — always fetches fresh credits
  const initiateDownload = useCallback(async () => {
    setError(null);

    // Check authentication first
    if (!authentication.isAuthenticated) {
      await checkAuthentication();
    }

    if (!authentication.isAuthenticated) {
      handleAuthenticationRequired();
      return;
    }

    // Always fetch fresh credits from API before showing modal
    await checkCredits();

    // Show tier selection
    setShowTierSelection(true);
  }, [
    authentication.isAuthenticated,
    checkAuthentication,
    checkCredits,
    handleAuthenticationRequired,
  ]);

  // Select PDF tier
  const selectTier = useCallback((tier: PDFTier) => {
    setSelectedTier(tier);
    setError(null);
  }, []);

  // Confirm download with selected tier
  const confirmDownload = useCallback(async () => {
    if (!selectedTier || !authentication.user) {
      return;
    }

    setError(null);
    setIsGenerating(true);

    try {
      // Check if user has sufficient credits for submission tier
      if (
        selectedTier.id === "submission" &&
        !credits.waived &&
        credits.balance < selectedTier.cost
      ) {
        setError(
          "Insufficient credits for submission PDF. Please select draft version or purchase more credits.",
        );
        setIsGenerating(false);
        return;
      }

      // Generate PDF with selected tier
      const blob = await generatePDF(selectedTier.id);
      if (!blob) {
        throw new Error("Failed to generate PDF");
      }

      // For submission tier, deduct credits and record transaction
      if (selectedTier.id === "submission") {
        const response = await fetch("/api/credits/use", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({
            pdfTier: "submission",
            calculatorType: calculatorType,
            calculationHash: inputsHash,
          }),
        });

        if (!response.ok) {
          throw new Error("Failed to deduct credits");
        }

        const result = await response.json();
        if (!result.success) {
          throw new Error(result.error || "Credit deduction failed");
        }

        // The waived path returns `remaining_balance: Infinity`, which JSON serialises as null;
        // keep the previous balance rather than blank the display.
        const remaining = Number.isFinite(result.remaining_balance as number)
          ? (result.remaining_balance as number)
          : credits.balance;
        setCredits((prev) => ({ ...prev, balance: remaining, loading: false }));
      }

      // For draft tier, just record the download (no credit deduction)
      if (selectedTier.id === "draft") {
        await fetch("/api/credits/use", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({
            pdfTier: "draft",
            calculatorType: calculatorType,
            calculationHash: inputsHash,
          }),
        });
      }

      // Trigger download
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);

      setPdfBlob(blob);

      // Keep modal open so user sees updated balance, then close
      await new Promise((resolve) => setTimeout(resolve, 1500));
      setShowTierSelection(false);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to process download",
      );
    } finally {
      setIsGenerating(false);
    }
  }, [
    selectedTier,
    authentication.user,
    credits.balance,
    credits.waived,
    generatePDF,
    inputsHash,
    calculatorType,
    fileName,
  ]);

  // Close tier selection modal
  const closeTierSelection = useCallback(() => {
    setShowTierSelection(false);
    setSelectedTier(null);
    setError(null);
    setPdfBlob(null);
  }, []);

  // Initialize authentication check on first render
  useEffect(() => {
    checkAuthentication();
  }, [checkAuthentication]);

  return {
    authentication,
    credits,
    isGenerating,
    error,
    pdfBlob,
    showTierSelection,
    availableTiers,
    selectedTier,
    initiateDownload,
    selectTier,
    confirmDownload,
    handleAuthenticationRequired,
    closeTierSelection,
  };
}

export default useAuthenticatedPDFDownload;
