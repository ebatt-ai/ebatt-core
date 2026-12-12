"use client";

import { useState, useEffect, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import {
  Mail,
  CheckCircle,
  XCircle,
  ArrowRight,
  RefreshCw,
} from "lucide-react";
import { safeReturnTo } from "@/lib/routing/return-to";

function VerifyEmailContent() {
  const [isVerifying, setIsVerifying] = useState(false);
  const [verificationResult, setVerificationResult] = useState<{
    success: boolean;
    message: string;
  } | null>(null);
  const [email, setEmail] = useState<string>("");

  const router = useRouter();
  const searchParams = useSearchParams();

  useEffect(() => {
    const token = searchParams.get("token");
    const emailParam = searchParams.get("email");

    if (emailParam) {
      setEmail(decodeURIComponent(emailParam));
    }

    if (token) {
      verifyEmailToken(token);
    }
  }, [searchParams]);

  const verifyEmailToken = async (token: string) => {
    setIsVerifying(true);

    try {
      const response = await fetch("/api/auth/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });

      const result = await response.json();

      if (result.success) {
        setVerificationResult({
          success: true,
          message: "Email verified successfully! You're now logged in.",
        });

        // Redirect to the page the user was on before auth, or /tools.
        // EBATT-BUGFIX-726 (#726): re-validate on read — storage may predate
        // this fix or have been written by another tab.
        const stored = localStorage.getItem("ebatt_returnTo");
        localStorage.removeItem("ebatt_returnTo");
        setTimeout(() => {
          router.push(safeReturnTo(stored, "/tools?welcome=true"));
        }, 2000);
      } else {
        setVerificationResult({
          success: false,
          message: result.error || "Email verification failed.",
        });
      }
    } catch (_error) {
      setVerificationResult({
        success: false,
        message: "Failed to verify email. Please try again.",
      });
    } finally {
      setIsVerifying(false);
    }
  };

  const resendVerification = async () => {
    if (!email) {
      setVerificationResult({
        success: false,
        message: "Email address not found. Please sign up again.",
      });
      return;
    }

    try {
      const response = await fetch("/api/auth/resend-verification", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });

      const result = await response.json();

      if (result.success) {
        setVerificationResult({
          success: true,
          message: "Verification email sent! Please check your inbox.",
        });
      } else {
        setVerificationResult({
          success: false,
          message: result.error || "Failed to resend verification email.",
        });
      }
    } catch (_error) {
      setVerificationResult({
        success: false,
        message: "Failed to resend verification email. Please try again.",
      });
    }
  };

  // Show verification in progress
  if (isVerifying) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-slate-900 to-blue-900 flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-white rounded-2xl shadow-xl p-8 text-center">
          <div className="w-12 h-12 border-4 border-blue-600 border-t-transparent rounded-full animate-spin mx-auto mb-4" />
          <h1 className="text-2xl font-bold text-slate-800 mb-2">
            Verifying Email...
          </h1>
          <p className="text-slate-600">
            Please wait while we verify your email address.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-900 to-blue-900 flex items-center justify-center p-4">
      <div className="max-w-md w-full bg-white rounded-2xl shadow-xl p-8 text-center">
        {verificationResult ? (
          // Show verification result
          <div>
            {verificationResult.success ? (
              <CheckCircle className="w-16 h-16 text-green-500 mx-auto mb-4" />
            ) : (
              <XCircle className="w-16 h-16 text-red-500 mx-auto mb-4" />
            )}

            <h1
              className={`text-2xl font-bold mb-4 ${
                verificationResult.success ? "text-green-800" : "text-red-800"
              }`}
            >
              {verificationResult.success
                ? "Email Verified!"
                : "Verification Failed"}
            </h1>

            <p
              className={`mb-6 ${
                verificationResult.success ? "text-green-600" : "text-red-600"
              }`}
            >
              {verificationResult.message}
            </p>

            {verificationResult.success ? (
              <div className="space-y-4">
                <div className="bg-green-50 border border-green-200 rounded-xl p-4 text-sm text-green-700">
                  <p className="font-medium mb-1">Welcome to eBatt.ai!</p>
                  <p>
                    Your account is now active. Redirecting you to the
                    calculator tools...
                  </p>
                </div>

                <Link
                  href="/tools"
                  className="inline-flex items-center gap-2 px-6 py-3 bg-green-600 hover:bg-green-700 text-white font-medium rounded-xl transition-colors"
                >
                  Go to Tools
                  <ArrowRight size={18} />
                </Link>
              </div>
            ) : (
              <div className="space-y-4">
                {email && (
                  <button
                    onClick={resendVerification}
                    className="w-full py-3 px-4 bg-blue-600 hover:bg-blue-700 text-white font-medium rounded-xl transition-colors flex items-center justify-center gap-2"
                  >
                    <RefreshCw size={18} />
                    Resend Verification Email
                  </button>
                )}

                <Link
                  href="/auth/signup"
                  className="block text-blue-600 hover:text-blue-700 font-medium"
                >
                  Sign up again
                </Link>
              </div>
            )}
          </div>
        ) : (
          // Show check email instructions
          <div>
            <Mail className="w-16 h-16 text-blue-500 mx-auto mb-4" />

            <h1 className="text-2xl font-bold text-slate-800 mb-4">
              Check Your Email
            </h1>

            <div className="text-left space-y-4 mb-8">
              <p className="text-slate-600">
                We've sent a verification link to{" "}
                {email && <strong>{email}</strong>}
              </p>

              <div className="bg-blue-50 border border-blue-200 rounded-xl p-4 text-sm">
                <p className="font-medium text-blue-800 mb-2">Next steps:</p>
                <ol className="list-decimal list-inside space-y-1 text-blue-700">
                  <li>Check your email inbox (and spam folder)</li>
                  <li>Click the verification link in the email</li>
                  <li>Complete your account setup</li>
                </ol>
              </div>
            </div>

            <div className="space-y-4">
              {email && (
                <button
                  onClick={resendVerification}
                  className="w-full py-3 px-4 bg-blue-600 hover:bg-blue-700 text-white font-medium rounded-xl transition-colors flex items-center justify-center gap-2"
                >
                  <RefreshCw size={18} />
                  Resend Email
                </button>
              )}

              <p className="text-sm text-slate-600">
                Wrong email address?{" "}
                <Link
                  href="/auth/signup"
                  className="text-blue-600 hover:text-blue-700 font-medium"
                >
                  Sign up again
                </Link>
              </p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default function VerifyClient() {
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
              Please wait while we prepare your verification page.
            </p>
          </div>
        </div>
      }
    >
      <VerifyEmailContent />
    </Suspense>
  );
}
