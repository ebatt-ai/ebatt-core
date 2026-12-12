"use client";

import { useState, useEffect, useRef, useId } from "react";
import {
  Loader2,
  FileText,
  User,
  Download,
  Shield,
  CheckCircle,
  ArrowLeft,
  ShoppingCart,
} from "lucide-react";
import { CreditPackSelector } from "@/components/purchase/CreditPackSelector";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/ToastProvider";
import { Button } from "@/components/ui/Button";
import { useTenantBrand } from "@/components/layout/TenantBrandProvider";
import { siteSettingsOf } from "@/lib/tenant/site-settings";

interface PDFTier {
  id: "draft" | "submission";
  name: string;
  description: string;
  cost: number;
  watermarked: boolean;
}

interface TierSelectionModalProps {
  isOpen: boolean;
  onClose: () => void;

  // User state
  isAuthenticated: boolean;
  user?: {
    id: string;
    email: string;
    firstName?: string;
    lastName?: string;
  };

  // Credit state
  creditBalance: number;
  creditLoading: boolean;
  creditError?: string;

  // PDF state
  calculatorType: string;
  fileName: string;
  pdfPreviewElement?: React.ReactNode;

  // Tier selection
  availableTiers: PDFTier[];
  selectedTier: PDFTier | null;
  onTierSelect: (tier: PDFTier) => void;

  // Actions
  onConfirmDownload: () => Promise<void>;
  onAuthenticationRequired: () => void;
  isGenerating: boolean;
  error: string | null;
}

export function TierSelectionModal({
  isOpen,
  onClose,
  isAuthenticated,
  user,
  creditBalance,
  creditLoading,
  creditError,
  calculatorType,
  fileName,
  pdfPreviewElement: _pdfPreviewElement,
  availableTiers,
  selectedTier,
  onTierSelect,
  onConfirmDownload,
  onAuthenticationRequired,
  isGenerating,
  error,
}: TierSelectionModalProps) {
  const [showCreditPacks, setShowCreditPacks] = useState(false);
  const [creditPackLoading, setCreditPackLoading] = useState(false);
  const [creditPackLoadingId, setCreditPackLoadingId] = useState<string | null>(null);
  const [creditPackError, setCreditPackError] = useState<string | null>(null);
  const toast = useToast();
  const toastRef = useRef(toast);
  toastRef.current = toast;
  const authTitleId = useId();
  const mainTitleId = useId();
  // EBATT-899: a waived site asks for no payment. Null outside the provider (the default tenant).
  const waived = siteSettingsOf(useTenantBrand()).creditsWaived;
  const showPacks = showCreditPacks && !waived;

  // Reset credit pack view when modal closes
  useEffect(() => {
    if (!isOpen) {
      setShowCreditPacks(false);
      setCreditPackError(null);
    }
  }, [isOpen]);

  // Mirror error states to toasts
  useEffect(() => {
    if (creditError) toastRef.current.warn("Credit balance", creditError);
  }, [creditError]);

  useEffect(() => {
    if (creditPackError) toastRef.current.fault("Credit pack purchase failed", creditPackError);
  }, [creditPackError]);

  useEffect(() => {
    if (error) toastRef.current.fault("Download error", error);
  }, [error]);

  const handleBuyCredits = async (packId: string) => {
    setCreditPackLoading(true);
    setCreditPackLoadingId(packId);
    setCreditPackError(null);

    try {
      const response = await fetch("/api/credits/purchase", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ packId }),
      });

      const data = await response.json();

      if (data.success && data.checkoutUrl) {
        window.location.href = data.checkoutUrl;
        return; // Don't reset loading — user is navigating away
      }

      setCreditPackError(data.error || "Failed to create checkout session");
    } catch {
      setCreditPackError("Network error. Please try again.");
    }

    setCreditPackLoading(false);
    setCreditPackLoadingId(null);
  };

  const calculatorDisplayName =
    calculatorType === "h2-venting"
      ? "Hydrogen Venting"
      : "IEEE 485 Battery Sizing";

  return (
    <Modal
      open={isOpen}
      onClose={isGenerating ? () => {} : onClose}
      ariaLabelledBy={!isAuthenticated ? authTitleId : mainTitleId}
      widthClass="max-w-4xl"
    >
      {!isAuthenticated ? (
        // Authentication required view
        <div className="text-center">
          <h2 id={authTitleId} className="font-display text-ink-bright text-lg mb-4 pr-10">
            Authentication Required
          </h2>
          <Shield className="h-16 w-16 text-blue-600 mx-auto mb-4" />
          <p className="text-gray-600 dark:text-gray-400 mb-6">
            Create a free account to download professional reports — 3 free
            credits included
          </p>
          <Button
            variant="primary"
            size="lg"
            onClick={onAuthenticationRequired}
            className="w-full"
          >
            <User className="h-4 w-4 mr-2" />
            Sign In / Sign Up
          </Button>
          <p className="text-xs text-gray-500 dark:text-gray-400 mt-3">
            3 free professional reports on signup. No credit card required.
          </p>
        </div>
      ) : (
        // Main tier selection view — negate Plate's p-6 for edge-to-edge split
        <div className="-m-6">
          {/* Header */}
          <div className="flex items-center p-6 pr-16 border-b border-gray-200 dark:border-gray-700">
            <FileText className="h-6 w-6 text-blue-600 mr-3" />
            <div>
              <h2 id={mainTitleId} className="font-display text-ink-bright text-lg">
                Download {calculatorDisplayName} Report
              </h2>
              <p className="text-sm text-gray-600 dark:text-gray-400">
                {fileName}
              </p>
            </div>
          </div>

          {/* Content */}
          <div className="flex h-[calc(90vh-120px)]">
            {/* PDF Preview Section */}
            <div className="w-1/2 border-r border-gray-200 dark:border-gray-700 p-6 overflow-auto">
              <div className="text-center mb-4">
                <h3 className="text-lg font-medium text-gray-900 dark:text-gray-100 mb-2">
                  Sample Report
                </h3>
                <p className="text-sm text-gray-600 dark:text-gray-400">
                  See what a Submission Report includes
                </p>
              </div>

              {/* Sample Report Preview */}
              <div className="relative bg-white dark:bg-gray-900 rounded-lg border border-gray-200 dark:border-gray-700 overflow-hidden">
                {/* Mini report page 1 */}
                <div className="p-5 space-y-4">
                  {calculatorType === "h2-venting" ? (
                    <>
                      <div>
                        <h4 className="text-base font-bold text-gray-900 dark:text-gray-100">
                          EN 50272-2 Hydrogen Venting Report
                        </h4>
                        <p className="text-[10px] text-gray-400 dark:text-gray-500 mt-0.5">
                          Generated: February 17, 2026 | eBatt.ai
                        </p>
                      </div>

                      <div className="bg-cyan-50 dark:bg-cyan-900/20 rounded-md p-3 border-l-3 border-cyan-500">
                        <p className="text-[10px] text-gray-500 dark:text-gray-400 uppercase tracking-wide">
                          Required Ventilation Flow
                        </p>
                        <p className="text-xl font-bold text-cyan-700 dark:text-cyan-300">
                          0.847 m³/h
                        </p>
                        <p className="text-xs text-gray-500 dark:text-gray-400">
                          Natural ventilation, 24 VRLA cells
                        </p>
                      </div>

                      <div className="bg-gray-50 dark:bg-gray-800/50 rounded-md p-3 text-xs space-y-1">
                        <p className="font-semibold text-gray-700 dark:text-gray-300 text-[11px] mb-1.5">
                          System Configuration
                        </p>
                        <div className="grid grid-cols-2 gap-x-3 gap-y-0.5 text-[10px]">
                          <span className="text-gray-500 dark:text-gray-400">Battery Type</span>
                          <span className="text-gray-700 dark:text-gray-300">VRLA</span>
                          <span className="text-gray-500 dark:text-gray-400">Cells</span>
                          <span className="text-gray-700 dark:text-gray-300">24</span>
                          <span className="text-gray-500 dark:text-gray-400">Charging</span>
                          <span className="text-gray-700 dark:text-gray-300">Float</span>
                          <span className="text-gray-500 dark:text-gray-400">Room</span>
                          <span className="text-gray-700 dark:text-gray-300">5m × 4m × 3m</span>
                        </div>
                      </div>

                      <div className="text-[10px] text-gray-500 dark:text-gray-400 space-y-0.5">
                        <p className="font-semibold text-gray-600 dark:text-gray-300 text-[11px]">
                          Full report includes:
                        </p>
                        <p>Hydrogen production calculations</p>
                        <p>Natural ventilation aperture sizing</p>
                        <p>EN 50272-2 compliance assessment</p>
                        <p>Safety recommendations</p>
                      </div>
                    </>
                  ) : (
                    <>
                      <div>
                        <h4 className="text-base font-bold text-gray-900 dark:text-gray-100">
                          IEEE 485 Battery Sizing Report
                        </h4>
                        <p className="text-[10px] text-gray-400 dark:text-gray-500 mt-0.5">
                          Generated: February 16, 2026 | eBatt.ai
                        </p>
                      </div>

                      <div className="bg-blue-50 dark:bg-blue-900/20 rounded-md p-3 border-l-3 border-blue-500">
                        <p className="text-[10px] text-gray-500 dark:text-gray-400 uppercase tracking-wide">
                          Required Battery Capacity
                        </p>
                        <p className="text-xl font-bold text-blue-700 dark:text-blue-300">
                          2,341 Ah
                        </p>
                        <p className="text-xs text-gray-500 dark:text-gray-400">
                          at 48V DC = 112.4 kWh
                        </p>
                      </div>

                      <div className="bg-gray-50 dark:bg-gray-800/50 rounded-md p-3 text-xs space-y-1">
                        <p className="font-semibold text-gray-700 dark:text-gray-300 text-[11px] mb-1.5">
                          System Configuration
                        </p>
                        <div className="grid grid-cols-2 gap-x-3 gap-y-0.5 text-[10px]">
                          <span className="text-gray-500 dark:text-gray-400">Battery Type</span>
                          <span className="text-gray-700 dark:text-gray-300">VRLA</span>
                          <span className="text-gray-500 dark:text-gray-400">Max DOD</span>
                          <span className="text-gray-700 dark:text-gray-300">70%</span>
                          <span className="text-gray-500 dark:text-gray-400">Temperature</span>
                          <span className="text-gray-700 dark:text-gray-300">25°C</span>
                          <span className="text-gray-500 dark:text-gray-400">Application</span>
                          <span className="text-gray-700 dark:text-gray-300">Switchgear & Protection</span>
                        </div>
                      </div>

                      <div className="text-[10px] text-gray-500 dark:text-gray-400 space-y-0.5">
                        <p className="font-semibold text-gray-600 dark:text-gray-300 text-[11px]">
                          Full report includes:
                        </p>
                        <p>Load profile chart & duty cycle analysis</p>
                        <p>IEEE 485-2020 duty cycle worksheet</p>
                        <p>Temperature & Peukert compensation</p>
                        <p>Detailed engineering calculations</p>
                      </div>
                    </>
                  )}

                  {/* Page indicator */}
                  <div className="flex items-center justify-between pt-2 border-t border-gray-200 dark:border-gray-700">
                    <span className="text-[9px] text-gray-400 dark:text-gray-500">
                      Generated by eBatt.ai Professional Reports
                    </span>
                    <span className="text-[9px] text-gray-400 dark:text-gray-500">
                      {calculatorType === "h2-venting" ? "3 pages" : "4 pages"}
                    </span>
                  </div>
                </div>

                {/* Watermark overlay for draft tier */}
                {selectedTier?.watermarked && (
                  <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                    <div className="bg-gray-900 bg-opacity-75 text-white px-6 py-3 rounded-lg transform rotate-12 shadow-lg">
                      <div className="text-center">
                        <p className="text-lg font-bold">DRAFT</p>
                        <p className="text-sm">Review Version</p>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Download Sample Button */}
              <a
                href={calculatorType === "h2-venting" ? "/samples/h2-venting-sample-report.pdf" : "/samples/ieee485-sample-report.pdf"}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-4 w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-800 rounded-lg hover:bg-blue-100 dark:hover:bg-blue-900/40 transition-colors"
              >
                <Download className="h-4 w-4" />
                Download Sample Report (PDF)
              </a>

              {/* Value Comparison */}
              <div className="mt-4 bg-gray-50 dark:bg-gray-800/50 rounded-lg p-4">
                <p className="text-xs font-semibold text-gray-700 dark:text-gray-300 mb-2">
                  What&apos;s in a Professional Report?
                </p>
                <ul className="text-xs text-gray-600 dark:text-gray-400 space-y-1">
                  <li className="flex items-start gap-1.5">
                    <span className="text-green-600 dark:text-green-400 mt-0.5">&#10003;</span>
                    Clean PDF — no watermark
                  </li>
                  <li className="flex items-start gap-1.5">
                    <span className="text-green-600 dark:text-green-400 mt-0.5">&#10003;</span>
                    Ready for client submittals &amp; tenders
                  </li>
                  <li className="flex items-start gap-1.5">
                    <span className="text-green-600 dark:text-green-400 mt-0.5">&#10003;</span>
                    Full calculation methodology
                  </li>
                  <li className="flex items-start gap-1.5">
                    <span className="text-green-600 dark:text-green-400 mt-0.5">&#10003;</span>
                    Standards compliance documentation
                  </li>
                  <li className="flex items-start gap-1.5">
                    <span className="text-green-600 dark:text-green-400 mt-0.5">&#10003;</span>
                    Professional formatting with your data
                  </li>
                </ul>
                <p className="text-xs text-gray-500 dark:text-gray-500 mt-2 italic">
                  Draft reports are free but watermarked for internal review only.
                </p>
              </div>
            </div>

            {/* Tier Selection Section */}
            <div className="w-1/2 p-6 overflow-auto">
              {/* User Info */}
              <div className="bg-blue-50 dark:bg-blue-900/20 rounded-lg p-4 mb-6">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm font-medium text-blue-900 dark:text-blue-100">
                      Welcome, {user?.firstName || user?.email}
                    </p>
                    <p className="text-xs text-blue-700 dark:text-blue-300">
                      {user?.email}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-2xl font-bold text-blue-900 dark:text-blue-100">
                      {creditLoading ? (
                        <span className="flex items-center">
                          <Loader2 className="h-5 w-5 mr-1 animate-spin" />
                        </span>
                      ) : (
                        creditBalance
                      )}
                    </p>
                    <p className="text-xs text-blue-700 dark:text-blue-300">
                      Credits Available
                    </p>
                    {!creditLoading && creditBalance > 0 && !showPacks && !waived && (
                      <button
                        onClick={() => setShowCreditPacks(true)}
                        className="text-xs text-blue-600 dark:text-blue-400 hover:underline mt-1"
                      >
                        Buy More Credits
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {showPacks ? (
                /* Credit Pack Selector View */
                <>
                  <button
                    onClick={() => {
                      setShowCreditPacks(false);
                      setCreditPackError(null);
                    }}
                    className="flex items-center text-sm text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-200 mb-4 transition-colors"
                  >
                    <ArrowLeft className="h-4 w-4 mr-1" />
                    Back to download options
                  </button>

                  <CreditPackSelector
                    onSelectPack={handleBuyCredits}
                    isLoading={creditPackLoading}
                    loadingPackId={creditPackLoadingId}
                    currentCredits={creditBalance}
                  />
                </>
              ) : (
                /* Tier Selection View */
                <>
                  <div className="space-y-4 mb-6">
                    <h3 className="text-lg font-medium text-gray-900 dark:text-gray-100">
                      Choose Format
                    </h3>

                    {availableTiers.map((tier) => {
                      const canAfford =
                        waived || (!creditLoading && tier.cost <= creditBalance);
                      const isSelected = selectedTier?.id === tier.id;

                      return (
                        <div
                          key={tier.id}
                          onClick={() => canAfford && onTierSelect(tier)}
                          className={`
                            relative border-2 rounded-lg p-4 transition-all
                            ${
                              isSelected
                                ? "border-blue-500 bg-blue-50 dark:bg-blue-900/20 cursor-pointer"
                                : canAfford
                                  ? "border-gray-200 dark:border-gray-600 hover:border-blue-300 dark:hover:border-blue-700 cursor-pointer"
                                  : "border-gray-200 dark:border-gray-600 bg-gray-50 dark:bg-gray-800/50 cursor-not-allowed"
                            }
                          `}
                        >
                          {isSelected && (
                            <CheckCircle className="absolute top-2 right-2 h-5 w-5 text-blue-600" />
                          )}

                          <div className={!canAfford ? "opacity-50" : ""}>
                            <div className="flex justify-between items-start mb-2">
                              <h4 className="font-medium text-gray-900 dark:text-gray-100">
                                {tier.name}
                              </h4>
                              <span className="text-sm font-medium text-gray-600 dark:text-gray-400">
                                {tier.cost === 0
                                  ? "Free"
                                  : waived
                                    ? "No charge on this site"
                                    : `Costs ${tier.cost} Credit${tier.cost !== 1 ? "s" : ""}`}
                              </span>
                            </div>

                            <p className="text-sm text-gray-600 dark:text-gray-400 mb-3">
                              {tier.description}
                            </p>

                            <div className="flex items-center text-xs">
                              {tier.watermarked ? (
                                <span className="text-yellow-600 dark:text-yellow-400">
                                  ⚠️ Contains watermark
                                </span>
                              ) : (
                                <span className="text-green-600 dark:text-green-400">
                                  ✓ Professional quality
                                </span>
                              )}
                            </div>
                          </div>

                          {!canAfford && !creditLoading && tier.cost > 0 && (
                            <div className="mt-3 flex items-center justify-between">
                              <span className="text-xs text-ink-3">
                                You need {tier.cost} credit for a professional
                                report.
                              </span>
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setShowCreditPacks(true);
                                }}
                                className="px-3 py-1.5 text-xs font-semibold text-yellow-900 bg-yellow-400 hover:bg-yellow-500 dark:text-yellow-900 dark:bg-yellow-400 dark:hover:bg-yellow-300 rounded-md flex items-center gap-1.5 transition-colors shadow-sm"
                              >
                                <ShoppingCart className="h-3.5 w-3.5" />
                                Buy Credits — from $49
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {/* Action Buttons */}
                  <div className="flex gap-3">
                    <Button
                      variant="ghost"
                      onClick={onClose}
                      disabled={isGenerating}
                      className="flex-1"
                    >
                      Cancel
                    </Button>
                    <Button
                      variant="primary"
                      loading={isGenerating}
                      disabled={
                        isGenerating ||
                        creditLoading ||
                        !selectedTier ||
                        (!!selectedTier && !waived && selectedTier.cost > creditBalance)
                      }
                      onClick={onConfirmDownload}
                      className="flex-1"
                    >
                      {isGenerating ? (
                        "Generating..."
                      ) : (
                        <>
                          <Download className="h-4 w-4 mr-2" />
                          Download Report
                        </>
                      )}
                    </Button>
                  </div>

                  {selectedTier && (
                    <div className="mt-4 text-center">
                      <p className="text-xs text-gray-500 dark:text-gray-400">
                        {selectedTier.cost === 0
                          ? "Draft reports are unlimited and free"
                          : waived
                            ? "No charge on this site"
                            : `${selectedTier.cost} credit will be deducted from your account`}
                      </p>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
}

export default TierSelectionModal;
