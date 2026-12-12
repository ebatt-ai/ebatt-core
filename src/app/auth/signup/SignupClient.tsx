"use client";

import { useState, useEffect, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { Mail, User, Building2, Check, AlertTriangle } from "lucide-react";
import { SignupSchema, type SignupData } from "@/lib/auth/types";
import {
  classifyEmailDomain,
  getDomainMessage,
} from "@/lib/email/domain-classifier";
import {
  TurnstileWidget,
  isTurnstileConfigured,
} from "@/components/auth/TurnstileWidget";
import { isSafeReturnTo } from "@/lib/routing/return-to";
import { TERMS_VERSION } from "@/lib/legal/versions";

function SignupContent() {
  const [formData, setFormData] = useState<SignupData>({
    email: "",
    first_name: "",
    last_name: "",
    company_name: "",
    consent: false,
    marketing_consent: false,
    terms_accepted: false,
    terms_version: TERMS_VERSION,
  });
  const [errors, setErrors] = useState<
    Partial<Record<keyof SignupData, string>>
  >({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitResult, setSubmitResult] = useState<{
    success: boolean;
    message: string;
  } | null>(null);
  const [emailDomain, setEmailDomain] = useState<{
    type: string;
    message: string;
  } | null>(null);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const turnstileRequired = isTurnstileConfigured();

  const router = useRouter();
  const searchParams = useSearchParams();

  // Store returnTo in localStorage so it survives the email magic link flow.
  // EBATT-BUGFIX-726 (#726): reject off-origin values at first contact so a
  // poisoned value never reaches storage, let alone router.push.
  useEffect(() => {
    const returnTo = searchParams.get("returnTo");
    if (returnTo && isSafeReturnTo(returnTo)) {
      localStorage.setItem("ebatt_returnTo", returnTo);
    }
  }, [searchParams]);

  const validateField = (field: keyof SignupData, value: any) => {
    try {
      const fieldSchema = SignupSchema.pick({ [field]: true } as any);
      fieldSchema.parse({ [field]: value });
      setErrors((prev) => ({ ...prev, [field]: undefined }));
    } catch (error: any) {
      const fieldError = error.issues?.[0]?.message;
      setErrors((prev) => ({ ...prev, [field]: fieldError }));
    }
  };

  const handleEmailChange = (email: string) => {
    setFormData((prev) => ({ ...prev, email }));
    validateField("email", email);

    // Classify email domain for user feedback
    if (email.includes("@")) {
      const classification = classifyEmailDomain(email);
      setEmailDomain({
        type: classification.type,
        message: getDomainMessage(classification),
      });
    } else {
      setEmailDomain(null);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    setSubmitResult(null);

    try {
      // Validate all fields
      const validatedData = SignupSchema.parse(formData);

      // Submit to API (include Turnstile token when widget is configured)
      const response = await fetch("/api/auth/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...validatedData,
          ...(turnstileToken ? { turnstileToken } : {}),
        }),
      });

      const result = await response.json();

      if (result.success) {
        setSubmitResult({
          success: true,
          message:
            "Account created successfully! Please check your email for verification instructions.",
        });

        // Redirect to check email page after 2 seconds
        setTimeout(() => {
          router.push(
            `/auth/verify?email=${encodeURIComponent(formData.email)}`,
          );
        }, 2000);
      } else {
        setSubmitResult({
          success: false,
          message:
            result.error || "Failed to create account. Please try again.",
        });
      }
    } catch (error: any) {
      if (error.issues) {
        // Validation errors
        const fieldErrors: Partial<Record<keyof SignupData, string>> = {};
        error.issues.forEach((err: any) => {
          const field = err.path?.[0];
          if (field) fieldErrors[field as keyof SignupData] = err.message;
        });
        setErrors(fieldErrors);
      } else {
        setSubmitResult({
          success: false,
          message: "An unexpected error occurred. Please try again.",
        });
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-900 to-blue-900 flex items-center justify-center p-4">
      <div className="max-w-md w-full bg-white rounded-2xl shadow-xl p-8">
        <div className="text-center mb-8">
          <h1 className="text-3xl font-bold text-slate-800 mb-2">
            Join eBatt.ai
          </h1>
          <p className="text-slate-600">
            Get free PDF credits and access professional battery reports
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-6">
          {/* Email Field */}
          <div>
            <label
              htmlFor="email"
              className="block text-sm font-medium text-slate-700 mb-2"
            >
              Email Address *
            </label>
            <div className="relative">
              <Mail
                className="absolute left-3 top-1/2 transform -translate-y-1/2 text-slate-400"
                size={18}
              />
              <input
                type="email"
                id="email"
                value={formData.email}
                onChange={(e) => handleEmailChange(e.target.value)}
                className={`w-full pl-10 pr-4 py-3 border rounded-xl focus:outline-none focus:ring-2 transition-colors text-slate-900 placeholder:text-slate-400
                  ${
                    errors.email
                      ? "border-red-300 focus:ring-red-500 focus:border-red-500"
                      : "border-slate-300 focus:ring-blue-500 focus:border-blue-500"
                  }`}
                placeholder="your@company.com"
                required
              />
            </div>
            {errors.email && (
              <p className="mt-1 text-sm text-red-600 flex items-center gap-1">
                <AlertTriangle size={14} />
                {errors.email}
              </p>
            )}
            {emailDomain && !errors.email && (
              <p
                className={`mt-1 text-sm flex items-center gap-1 ${
                  emailDomain.type === "business"
                    ? "text-green-600"
                    : emailDomain.type === "personal"
                      ? "text-blue-600"
                      : "text-red-600"
                }`}
              >
                <Check size={14} />
                {emailDomain.message}
              </p>
            )}
          </div>

          {/* Name Fields */}
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="first_name"
                className="block text-sm font-medium text-slate-700 mb-2"
              >
                First Name *
              </label>
              <div className="relative">
                <User
                  className="absolute left-3 top-1/2 transform -translate-y-1/2 text-slate-400"
                  size={18}
                />
                <input
                  type="text"
                  id="first_name"
                  value={formData.first_name}
                  onChange={(e) => {
                    setFormData((prev) => ({
                      ...prev,
                      first_name: e.target.value,
                    }));
                    validateField("first_name", e.target.value);
                  }}
                  className={`w-full pl-10 pr-4 py-3 border rounded-xl focus:outline-none focus:ring-2 transition-colors text-slate-900 placeholder:text-slate-400
                    ${
                      errors.first_name
                        ? "border-red-300 focus:ring-red-500 focus:border-red-500"
                        : "border-slate-300 focus:ring-blue-500 focus:border-blue-500"
                    }`}
                  placeholder="John"
                  required
                />
              </div>
              {errors.first_name && (
                <p className="mt-1 text-sm text-red-600">{errors.first_name}</p>
              )}
            </div>

            <div>
              <label
                htmlFor="last_name"
                className="block text-sm font-medium text-slate-700 mb-2"
              >
                Last Name *
              </label>
              <input
                type="text"
                id="last_name"
                value={formData.last_name}
                onChange={(e) => {
                  setFormData((prev) => ({
                    ...prev,
                    last_name: e.target.value,
                  }));
                  validateField("last_name", e.target.value);
                }}
                className={`w-full px-4 py-3 border rounded-xl focus:outline-none focus:ring-2 transition-colors text-slate-900 placeholder:text-slate-400
                  ${
                    errors.last_name
                      ? "border-red-300 focus:ring-red-500 focus:border-red-500"
                      : "border-slate-300 focus:ring-blue-500 focus:border-blue-500"
                  }`}
                placeholder="Doe"
                required
              />
              {errors.last_name && (
                <p className="mt-1 text-sm text-red-600">{errors.last_name}</p>
              )}
            </div>
          </div>

          {/* Company Field */}
          <div>
            <label
              htmlFor="company_name"
              className="block text-sm font-medium text-slate-700 mb-2"
            >
              Company / Organization
            </label>
            <div className="relative">
              <Building2
                className="absolute left-3 top-1/2 transform -translate-y-1/2 text-slate-400"
                size={18}
              />
              <input
                type="text"
                id="company_name"
                value={formData.company_name}
                onChange={(e) =>
                  setFormData((prev) => ({
                    ...prev,
                    company_name: e.target.value,
                  }))
                }
                className="w-full pl-10 pr-4 py-3 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 text-slate-900 placeholder:text-slate-400"
                placeholder="Acme Engineering Corp"
              />
            </div>
          </div>

          {/* Consent Checkbox */}
          <div className="flex items-start gap-3">
            <input
              type="checkbox"
              id="consent"
              checked={formData.consent}
              onChange={(e) => {
                setFormData((prev) => ({ ...prev, consent: e.target.checked }));
                validateField("consent", e.target.checked);
              }}
              className="mt-1 w-4 h-4 text-blue-600 border-slate-300 rounded focus:ring-blue-500"
            />
            <label htmlFor="consent" className="text-sm text-slate-600">
              I agree to receive verification emails and service notifications
              from eBatt.ai. *
            </label>
          </div>
          {errors.consent && (
            <p className="text-sm text-red-600">{errors.consent}</p>
          )}

          {/* Optional marketing consent — EBATT-BUGFIX-2687. Unticked by default. */}
          <div className="flex items-start gap-3">
            <input
              type="checkbox"
              id="marketing_consent"
              checked={formData.marketing_consent === true}
              onChange={(e) =>
                setFormData((prev) => ({
                  ...prev,
                  marketing_consent: e.target.checked,
                }))
              }
              className="mt-1 w-4 h-4 text-blue-600 border-slate-300 rounded focus:ring-blue-500"
            />
            <label htmlFor="marketing_consent" className="text-sm text-slate-600">
              {"Send me occasional news about ebatt.ai (optional). You can unsubscribe at any time."}
            </label>
          </div>

          {/* Required terms acceptance — EBATT-871 / OD-L4. Unticked by default. */}
          <div className="flex items-start gap-3">
            <input
              type="checkbox"
              id="terms_accepted"
              checked={formData.terms_accepted}
              onChange={(e) => {
                setFormData((prev) => ({
                  ...prev,
                  terms_accepted: e.target.checked,
                }));
                validateField("terms_accepted", e.target.checked);
              }}
              className="mt-1 w-4 h-4 text-blue-600 border-slate-300 rounded focus:ring-blue-500"
            />
            <label htmlFor="terms_accepted" className="text-sm text-slate-600">
              I use eBatt.ai for my business, and I agree to the{" "}
              <a
                href="/terms"
                target="_blank"
                rel="noopener noreferrer"
                className="text-blue-600 underline"
              >
                Terms of Service
              </a>{" "}
              and have read the{" "}
              <a
                href="/privacy"
                target="_blank"
                rel="noopener noreferrer"
                className="text-blue-600 underline"
              >
                Privacy Policy
              </a>
            </label>
          </div>
          {errors.terms_accepted && (
            <p className="text-sm text-red-600">{errors.terms_accepted}</p>
          )}

          {/* Cloudflare Turnstile (rendered only when site key configured) */}
          {turnstileRequired && (
            <TurnstileWidget onToken={setTurnstileToken} />
          )}

          {/* Submit Button */}
          <button
            type="submit"
            disabled={
              isSubmitting || (turnstileRequired && !turnstileToken)
            }
            className="w-full py-3 px-4 bg-blue-600 hover:bg-blue-700 disabled:bg-blue-400 text-white font-medium rounded-xl transition-colors flex items-center justify-center gap-2"
          >
            {isSubmitting ? (
              <>
                <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                Creating Account...
              </>
            ) : (
              "Create Account"
            )}
          </button>

          {/* Result Message */}
          {submitResult && (
            <div
              className={`p-4 rounded-xl text-sm ${
                submitResult.success
                  ? "bg-green-50 text-green-700 border border-green-200"
                  : "bg-red-50 text-red-700 border border-red-200"
              }`}
            >
              {submitResult.message}
            </div>
          )}
        </form>

        <div className="mt-8 text-center">
          <p className="text-sm text-slate-600">
            Already have an account?{" "}
            <Link
              href="/auth/login"
              className="text-blue-600 hover:text-blue-700 font-medium"
            >
              Log in
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}

export default function SignupClient() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-gradient-to-br from-slate-900 to-blue-900 flex items-center justify-center p-4">
          <div className="max-w-md w-full bg-white rounded-2xl shadow-xl p-8 text-center">
            <div className="w-12 h-12 border-4 border-blue-600 border-t-transparent rounded-full animate-spin mx-auto mb-4" />
            <h1 className="text-2xl font-bold text-slate-800 mb-2">
              Loading...
            </h1>
          </div>
        </div>
      }
    >
      <SignupContent />
    </Suspense>
  );
}
