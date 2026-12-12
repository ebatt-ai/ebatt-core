"use client";

import { useState, useEffect, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { Mail, ArrowRight, CheckCircle } from "lucide-react";
import { LoginSchema, type LoginData } from "@/lib/auth/types";
import { isSafeReturnTo, safeReturnTo } from "@/lib/routing/return-to";

function LoginContent() {
  const [formData, setFormData] = useState<LoginData>({ email: "" });
  const [errors, setErrors] = useState<
    Partial<Record<keyof LoginData, string>>
  >({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitResult, setSubmitResult] = useState<{
    success: boolean;
    message: string;
  } | null>(null);
  const [isProcessingToken, setIsProcessingToken] = useState(false);

  const router = useRouter();
  const searchParams = useSearchParams();

  // Store returnTo in localStorage so it survives the email magic link flow
  // Check for login token in URL params
  // EBATT-BUGFIX-726 (#726): reject off-origin values at first contact so a
  // poisoned value never reaches storage, let alone router.push.
  useEffect(() => {
    const returnTo = searchParams.get("returnTo");
    if (returnTo && isSafeReturnTo(returnTo)) {
      localStorage.setItem("ebatt_returnTo", returnTo);
    }

    const token = searchParams.get("token");
    if (token) {
      processLoginToken(token);
    }
  }, [searchParams]);

  const processLoginToken = async (token: string) => {
    setIsProcessingToken(true);

    try {
      const response = await fetch("/api/auth/login/complete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });

      const result = await response.json();

      if (result.success) {
        setSubmitResult({
          success: true,
          message: "Successfully logged in! Redirecting...",
        });

        // Redirect to the page the user was on before auth, or /tools.
        // EBATT-BUGFIX-726 (#726): re-validate on read — storage may predate
        // this fix or have been written by another tab.
        const stored = localStorage.getItem("ebatt_returnTo");
        localStorage.removeItem("ebatt_returnTo");
        setTimeout(() => {
          router.push(safeReturnTo(stored, "/tools"));
        }, 1500);
      } else {
        setSubmitResult({
          success: false,
          message: result.error || "Invalid or expired login link.",
        });
      }
    } catch (_error) {
      setSubmitResult({
        success: false,
        message: "Failed to process login link. Please try again.",
      });
    } finally {
      setIsProcessingToken(false);
    }
  };

  const validateField = (field: keyof LoginData, value: any) => {
    try {
      const fieldSchema = LoginSchema.pick({ [field]: true } as any);
      fieldSchema.parse({ [field]: value });
      setErrors((prev) => ({ ...prev, [field]: undefined }));
    } catch (error: any) {
      const fieldError = error.issues?.[0]?.message;
      setErrors((prev) => ({ ...prev, [field]: fieldError }));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    setSubmitResult(null);

    try {
      // Validate email
      const validatedData = LoginSchema.parse(formData);

      // Submit to API
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(validatedData),
      });

      const result = await response.json();

      if (result.success) {
        setSubmitResult({
          success: true,
          message: "Login link sent! Please check your email.",
        });
      } else {
        setSubmitResult({
          success: false,
          message:
            result.error || "Failed to send login link. Please try again.",
        });
      }
    } catch (error: any) {
      if (error.issues) {
        // Validation errors
        const fieldErrors: Partial<Record<keyof LoginData, string>> = {};
        error.issues.forEach((err: any) => {
          const field = err.path?.[0];
          if (field) fieldErrors[field as keyof LoginData] = err.message;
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

  // If processing a token, show loading state
  if (isProcessingToken) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-slate-900 to-blue-900 flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-white rounded-2xl shadow-xl p-8 text-center">
          <div className="w-12 h-12 border-4 border-blue-600 border-t-transparent rounded-full animate-spin mx-auto mb-4" />
          <h1 className="text-2xl font-bold text-slate-800 mb-2">
            Logging you in...
          </h1>
          <p className="text-slate-600">
            Please wait while we verify your login link.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-900 to-blue-900 flex items-center justify-center p-4">
      <div className="max-w-md w-full bg-white rounded-2xl shadow-xl p-8">
        <div className="text-center mb-8">
          <h1 className="text-3xl font-bold text-slate-800 mb-2">
            Welcome Back
          </h1>
          <p className="text-slate-600">
            Enter your email to receive a secure login link
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-6">
          {/* Email Field */}
          <div>
            <label
              htmlFor="email"
              className="block text-sm font-medium text-slate-700 mb-2"
            >
              Email Address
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
                onChange={(e) => {
                  setFormData((prev) => ({ ...prev, email: e.target.value }));
                  validateField("email", e.target.value);
                }}
                className={`w-full pl-10 pr-4 py-3 border rounded-xl focus:outline-none focus:ring-2 transition-colors text-slate-900 placeholder:text-slate-400
                  ${
                    errors.email
                      ? "border-red-300 focus:ring-red-500 focus:border-red-500"
                      : "border-slate-300 focus:ring-blue-500 focus:border-blue-500"
                  }`}
                placeholder="your@company.com"
                required
                disabled={isSubmitting}
              />
            </div>
            {errors.email && (
              <p className="mt-1 text-sm text-red-600">{errors.email}</p>
            )}
          </div>

          {/* Submit Button */}
          <button
            type="submit"
            disabled={isSubmitting}
            className="w-full py-3 px-4 bg-blue-600 hover:bg-blue-700 disabled:bg-blue-400 text-white font-medium rounded-xl transition-colors flex items-center justify-center gap-2"
          >
            {isSubmitting ? (
              <>
                <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                Sending Login Link...
              </>
            ) : (
              <>
                Send Login Link
                <ArrowRight size={18} />
              </>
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
              {submitResult.success && (
                <CheckCircle className="inline mr-2" size={16} />
              )}
              {submitResult.message}
            </div>
          )}

          {/* Help Text */}
          {submitResult?.success && (
            <div className="bg-blue-50 border border-blue-200 rounded-xl p-4 text-sm text-blue-700">
              <p className="font-medium mb-1">Check your email inbox</p>
              <p>
                We've sent a secure login link to your email address. Click the
                link to access your eBatt.ai account.
              </p>
            </div>
          )}
        </form>

        <div className="mt-8 text-center">
          <p className="text-sm text-slate-600">
            Don't have an account?{" "}
            <Link
              href="/auth/signup"
              className="text-blue-600 hover:text-blue-700 font-medium"
            >
              Sign up for free
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}

export default function LoginClient() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-gradient-to-br from-slate-900 to-blue-900 flex items-center justify-center p-4">
          <div className="max-w-md w-full bg-white rounded-2xl shadow-xl p-8 text-center">
            <div className="w-12 h-12 border-4 border-blue-600 border-t-transparent rounded-full animate-spin mx-auto mb-4" />
            <h1 className="text-2xl font-bold text-slate-800 mb-2">
              Loading...
            </h1>
            <p className="text-slate-600">
              Please wait while we prepare your login page.
            </p>
          </div>
        </div>
      }
    >
      <LoginContent />
    </Suspense>
  );
}
