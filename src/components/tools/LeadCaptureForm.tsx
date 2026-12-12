"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import Link from "next/link";
import {
  X,
  Mail,
  User,
  Building2,
  FileDown,
  Loader2,
  CheckCircle,
  AlertCircle,
} from "lucide-react";

export type CalculatorType = "h2-venting" | "ieee-485";

/** Report-only consent (EBATT-BUGFIX-240): no marketing opt-in; the privacy policy now exists and its link ships beside the consent (EBATT-865). */
const REPORT_CONSENT_LABEL =
  "I consent to eBatt.ai storing my contact information to receive this report.";

interface LeadCaptureFormProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
  calculatorType: CalculatorType;
  projectName?: string;
}

interface FormData {
  email: string;
  fullName: string;
  company: string;
  consent: boolean;
}

interface FormErrors {
  email?: string;
  fullName?: string;
  consent?: string;
  general?: string;
}

export function LeadCaptureForm({
  isOpen,
  onClose,
  onSuccess,
  calculatorType,
  projectName: _projectName,
}: LeadCaptureFormProps) {
  const [formData, setFormData] = useState<FormData>({
    email: "",
    fullName: "",
    company: "",
    consent: false,
  });
  const [errors, setErrors] = useState<FormErrors>({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitStatus, setSubmitStatus] = useState<
    "idle" | "success" | "error"
  >("idle");

  const modalRef = useRef<HTMLDivElement>(null);
  const firstInputRef = useRef<HTMLInputElement>(null);

  // Calculator type labels
  const calculatorLabels: Record<CalculatorType, string> = {
    "h2-venting": "Hydrogen Venting",
    "ieee-485": "IEEE 485 Battery Sizing",
  };

  // Focus trap and escape key handler
  useEffect(() => {
    if (!isOpen) return;

    // Focus first input when modal opens
    setTimeout(() => firstInputRef.current?.focus(), 100);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      }
      // Focus trap
      if (e.key === "Tab" && modalRef.current) {
        const focusableElements = modalRef.current.querySelectorAll(
          'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
        );
        const firstElement = focusableElements[0] as HTMLElement;
        const lastElement = focusableElements[
          focusableElements.length - 1
        ] as HTMLElement;

        if (e.shiftKey && document.activeElement === firstElement) {
          e.preventDefault();
          lastElement?.focus();
        } else if (!e.shiftKey && document.activeElement === lastElement) {
          e.preventDefault();
          firstElement?.focus();
        }
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    // Prevent body scroll when modal is open
    document.body.style.overflow = "hidden";

    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = "";
    };
  }, [isOpen, onClose]);

  // Validate form
  const validateForm = useCallback((): boolean => {
    const newErrors: FormErrors = {};

    // Email validation
    if (!formData.email) {
      newErrors.email = "Email is required";
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(formData.email)) {
      newErrors.email = "Please enter a valid email address";
    }

    // Name validation
    if (!formData.fullName) {
      newErrors.fullName = "Name is required";
    } else if (formData.fullName.length < 2) {
      newErrors.fullName = "Name must be at least 2 characters";
    }

    // Consent validation
    if (!formData.consent) {
      newErrors.consent = "You must consent to receive your report";
    }

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  }, [formData]);

  // Handle form submission
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!validateForm()) return;

    setIsSubmitting(true);
    setErrors({});

    try {
      const response = await fetch("/api/leads/capture", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          email: formData.email,
          fullName: formData.fullName,
          company: formData.company || undefined,
          calculatorType,
          consent: formData.consent,
        }),
      });

      const result = (await response.json()) as {
        success: boolean;
        leadCreated?: boolean;
        error?: string;
      };

      if (result.success) {
        setSubmitStatus("success");
        // Trigger PDF download after short delay
        setTimeout(() => {
          onSuccess();
        }, 1500);
      } else {
        setErrors({ general: result.error || "Failed to submit form" });
        setSubmitStatus("error");
      }
    } catch {
      setErrors({ general: "Network error. Please try again." });
      setSubmitStatus("error");
    } finally {
      setIsSubmitting(false);
    }
  };

  // Handle input change
  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const { name, value, type, checked } = e.target;
    setFormData((prev) => ({
      ...prev,
      [name]: type === "checkbox" ? checked : value,
    }));
    // Clear error for this field
    if (errors[name as keyof FormErrors]) {
      setErrors((prev) => ({ ...prev, [name]: undefined }));
    }
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="lead-capture-title"
      data-testid="lead-capture-modal"
    >
      {/* Backdrop */}
      <div
        className="absolute inset-0 bg-black/60 backdrop-blur-sm"
        onClick={onClose}
        aria-hidden="true"
        data-testid="lead-capture-backdrop"
      />

      {/* Modal */}
      <div
        ref={modalRef}
        className="relative w-full max-w-md rounded-2xl shadow-2xl overflow-hidden"
        style={{
          background:
            "linear-gradient(135deg, rgba(15,23,42,0.98) 0%, rgba(30,41,59,0.98) 100%)",
        }}
        data-testid="lead-capture-content"
      >
        {/* Header */}
        <div className="flex items-center justify-between p-5 border-b border-slate-700/50">
          <div>
            <h2
              id="lead-capture-title"
              className="text-xl font-bold text-white"
            >
              Download Your Report
            </h2>
            <p className="text-sm text-slate-400 mt-1">
              {calculatorLabels[calculatorType]} Calculator
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-2 rounded-lg hover:bg-slate-700/50 text-slate-400 hover:text-white transition-colors"
            aria-label="Close dialog"
          >
            <X size={20} />
          </button>
        </div>

        {/* Success State */}
        {submitStatus === "success" ? (
          <div className="p-8 text-center">
            <div className="w-16 h-16 mx-auto mb-4 rounded-full bg-emerald-500/20 flex items-center justify-center">
              <CheckCircle size={32} className="text-emerald-400" />
            </div>
            <h3 className="text-lg font-semibold text-white mb-2">
              Thank You!
            </h3>
            <p className="text-slate-400">
              Your PDF report is downloading now...
            </p>
          </div>
        ) : (
          /* Form */
          <form onSubmit={handleSubmit} className="p-5 space-y-4">
            {/* General Error */}
            {errors.general && (
              <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/30 flex items-start gap-2">
                <AlertCircle
                  size={18}
                  className="text-red-400 flex-shrink-0 mt-0.5"
                />
                <span className="text-sm text-red-300">{errors.general}</span>
              </div>
            )}

            {/* Email Field */}
            <div>
              <label
                htmlFor="email"
                className="block text-sm font-medium text-slate-300 mb-2"
              >
                Email Address <span className="text-red-400">*</span>
              </label>
              <div className="relative">
                <Mail
                  size={18}
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
                />
                <input
                  ref={firstInputRef}
                  type="email"
                  id="email"
                  name="email"
                  value={formData.email}
                  onChange={handleChange}
                  placeholder="you@company.com"
                  className={`w-full pl-10 pr-4 py-3 rounded-xl bg-slate-800/80 border text-white placeholder-slate-500 focus:ring-2 focus:ring-cyan-400 focus:border-transparent transition-all ${
                    errors.email ? "border-red-500/50" : "border-slate-600/50"
                  }`}
                  aria-invalid={!!errors.email}
                  aria-describedby={errors.email ? "email-error" : undefined}
                />
              </div>
              {errors.email && (
                <p
                  id="email-error"
                  className="mt-1 text-xs text-red-400"
                  role="alert"
                >
                  {errors.email}
                </p>
              )}
            </div>

            {/* Full Name Field */}
            <div>
              <label
                htmlFor="fullName"
                className="block text-sm font-medium text-slate-300 mb-2"
              >
                Full Name <span className="text-red-400">*</span>
              </label>
              <div className="relative">
                <User
                  size={18}
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
                />
                <input
                  type="text"
                  id="fullName"
                  name="fullName"
                  value={formData.fullName}
                  onChange={handleChange}
                  placeholder="John Smith"
                  className={`w-full pl-10 pr-4 py-3 rounded-xl bg-slate-800/80 border text-white placeholder-slate-500 focus:ring-2 focus:ring-cyan-400 focus:border-transparent transition-all ${
                    errors.fullName
                      ? "border-red-500/50"
                      : "border-slate-600/50"
                  }`}
                  aria-invalid={!!errors.fullName}
                  aria-describedby={
                    errors.fullName ? "fullName-error" : undefined
                  }
                />
              </div>
              {errors.fullName && (
                <p
                  id="fullName-error"
                  className="mt-1 text-xs text-red-400"
                  role="alert"
                >
                  {errors.fullName}
                </p>
              )}
            </div>

            {/* Company Field (Optional) */}
            <div>
              <label
                htmlFor="company"
                className="block text-sm font-medium text-slate-300 mb-2"
              >
                Company Name{" "}
                <span className="text-slate-500 text-xs">(optional)</span>
              </label>
              <div className="relative">
                <Building2
                  size={18}
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
                />
                <input
                  type="text"
                  id="company"
                  name="company"
                  value={formData.company}
                  onChange={handleChange}
                  placeholder="ACME Corporation"
                  className="w-full pl-10 pr-4 py-3 rounded-xl bg-slate-800/80 border border-slate-600/50 text-white placeholder-slate-500 focus:ring-2 focus:ring-cyan-400 focus:border-transparent transition-all"
                />
              </div>
            </div>

            {/* Consent Checkbox */}
            <div className="pt-2">
              <label className="flex items-start gap-3 cursor-pointer group">
                <input
                  type="checkbox"
                  name="consent"
                  checked={formData.consent}
                  onChange={handleChange}
                  className="mt-1 w-4 h-4 rounded border-slate-600 bg-slate-800 text-cyan-500 focus:ring-cyan-400 focus:ring-offset-0 cursor-pointer"
                  aria-invalid={!!errors.consent}
                  aria-describedby={
                    errors.consent ? "consent-error" : undefined
                  }
                />
                <span className="text-sm text-slate-400 group-hover:text-slate-300 transition-colors">
                  {REPORT_CONSENT_LABEL}
                </span>
              </label>
              <Link
                href="/privacy"
                className="text-xs text-slate-400 underline hover:text-slate-200"
              >
                Privacy Policy
              </Link>
              {errors.consent && (
                <p
                  id="consent-error"
                  className="mt-1 text-xs text-red-400"
                  role="alert"
                >
                  {errors.consent}
                </p>
              )}
            </div>

            {/* Submit Button */}
            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full flex items-center justify-center gap-2 px-6 py-4 rounded-xl font-semibold text-white transition-all hover:scale-[1.02] active:scale-[0.98] disabled:opacity-60 disabled:cursor-not-allowed disabled:hover:scale-100"
              style={{
                background: isSubmitting
                  ? "linear-gradient(135deg, #475569 0%, #334155 100%)"
                  : "linear-gradient(135deg, #06b6d4 0%, #0891b2 100%)",
              }}
            >
              {isSubmitting ? (
                <>
                  <Loader2 size={20} className="animate-spin" />
                  Processing...
                </>
              ) : (
                <>
                  <FileDown size={20} />
                  Download PDF Report
                </>
              )}
            </button>

            {/* Skip Option */}
            <p className="text-center text-xs text-slate-500">
              Want to skip this?{" "}
              <button
                type="button"
                onClick={onSuccess}
                className="text-cyan-400 hover:text-cyan-300 underline"
              >
                Download without saving contact info
              </button>
            </p>
          </form>
        )}
      </div>
    </div>
  );
}

export default LeadCaptureForm;
