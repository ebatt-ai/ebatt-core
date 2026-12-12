"use client";

import Link from "next/link";
import { useState } from "react";
import { Menu, X } from "lucide-react";
import { useAdminAuth } from "@/hooks/useAdminAuth";
import OfflineIndicator from "@/components/shared/OfflineIndicator";
import ProjectNavChip from "@/components/layout/ProjectNavChip";
import AccountMenu from "@/components/layout/AccountMenu";
import VendorHeaderIdentity, { useVendorHeaderSession } from "@/components/layout/VendorHeaderIdentity";
import { useTenantBrand } from "@/components/layout/TenantBrandProvider";
import { contrastRatio, WCAG_AA_TEXT_CONTRAST } from "@/lib/api/tenant";

// #1409 (EBATT-596): Tailwind's default slate-900 (not overridden in tailwind.config.ts); the
// header paints it at 95 %. The name is 20 px bold, which is WCAG large text (3:1), but #1409
// applies one 4.5:1 rule to both headers.
const HEADER_BG_HEX = "#0f172a";
// EBATT-775: the desktop Sign in / Sign up links share one class (unchanged from the two literals it replaces).
const DESKTOP_CTA_CLASS =
  "text-slate-200 hover:text-blue-300 px-3 py-2 rounded-lg hover:bg-slate-800/50 transition-colors duration-200 text-sm font-medium";

export default function LegacyHeader() {
  // DSC-PW-S1 (EBATT-585): null outside a branded tenant → the eBatt logo block below.
  const brand = useTenantBrand();
  // #1409 (EBATT-596): the name takes the brand colour only at 4.5:1 (WCAG 2.2 AA) on this
  // header. Below that it stays slate-100 and the colour moves to a decorative accent bar.
  const brandColor = brand?.primaryColorHex ?? null;
  const nameInBrand = brandColor !== null && contrastRatio(brandColor, HEADER_BG_HEX) >= WCAG_AA_TEXT_CONTRAST;
  const brandNameStyle = nameInBrand ? { color: "var(--brand-primary)" } : undefined;
  const showBrandAccent = brandColor !== null && !nameInBrand;
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const { isAdmin, state: adminAuthState, user } = useAdminAuth();
  const isAuthenticated = adminAuthState === "ready" || adminAuthState === "forbidden";
  // EBATT-775 (Q8): on /manufacturer/* a vendor session replaces the buyer Sign in / Sign up.
  const vendor = useVendorHeaderSession();
  const showBuyerCta = adminAuthState === "unauthenticated" && vendor.buyerCtaAllowed;

  const toggleMobileMenu = () => {
    setIsMobileMenuOpen(!isMobileMenuOpen);
  };

  const handleMobileSignOut = async () => {
    try {
      await fetch("/api/auth/logout", {
        method: "POST",
        credentials: "include",
      });
    } catch {
      // Best-effort: server-side cookie clear may fail; navigate anyway.
    }
    setIsMobileMenuOpen(false);
    if (typeof window !== "undefined") {
      window.location.assign("/");
    }
  };

  return (
    <header className="bg-slate-900/95 backdrop-blur border-b border-slate-700 sticky top-0 z-50">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between h-16">
          {/* Logo */}
          <div className="flex-shrink-0">
            <Link href="/" className="flex items-center space-x-2">
              {showBrandAccent && (
                <span aria-hidden="true" data-brand-accent="" className="h-6 w-[3px] rounded-full" style={{ backgroundColor: "var(--brand-primary)" }} />
              )}
              {brand?.logoUrl ? (
                <img src={brand.logoUrl} alt="" className="h-8 w-auto" />
              ) : (
                <div className="w-8 h-8 bg-gradient-to-r from-blue-400 to-blue-600 rounded-lg flex items-center justify-center">
                  <span className="text-white font-bold text-lg">e</span>
                </div>
              )}
              {brand ? (
                <span className="text-xl font-bold text-slate-100" style={brandNameStyle}>
                  {brand.productName ?? brand.displayName}
                </span>
              ) : (
                <span className="text-xl font-bold text-gradient">eBatt.ai</span>
              )}
            </Link>
          </div>

          {/* Project switcher chip (desktop-only, hidden when unauthenticated) */}
          <ProjectNavChip />

          {/* Desktop Navigation */}
          <nav className="hidden md:flex space-x-8">
            <Link
              href="/"
              className="text-slate-300 hover:text-blue-400 px-3 py-2 rounded-lg hover:bg-slate-800/50 transition-colors duration-200"
            >
              Home
            </Link>
            <Link
              href="/tools"
              className="text-slate-300 hover:text-blue-400 px-3 py-2 rounded-lg hover:bg-slate-800/50 transition-colors duration-200"
            >
              Calculators
            </Link>
            {isAuthenticated && (
              <>
                <Link
                  href="/projects"
                  className="text-indigo-300 hover:text-indigo-200 px-3 py-2 rounded-lg hover:bg-slate-800/50 transition-colors duration-200"
                >
                  Projects
                </Link>
                <Link
                  href="/quotes"
                  className="text-teal-300 hover:text-teal-200 px-3 py-2 rounded-lg hover:bg-slate-800/50 transition-colors duration-200"
                >
                  Quotes
                </Link>
                <Link
                  href="/battery-search"
                  className="text-amber-300 hover:text-amber-200 px-3 py-2 rounded-lg hover:bg-slate-800/50 transition-colors duration-200"
                >
                  Battery Search
                </Link>
                <Link
                  href="/design-studio"
                  className="text-emerald-300 hover:text-emerald-200 px-3 py-2 rounded-lg hover:bg-slate-800/50 transition-colors duration-200"
                >
                  Design Studio
                </Link>
                <Link
                  href="/hybrid-calculator"
                  className="text-sky-300 hover:text-sky-200 px-3 py-2 rounded-lg hover:bg-slate-800/50 transition-colors duration-200"
                >
                  Hybrid
                </Link>
              </>
            )}
            <Link
              href="/ai-assistant"
              className="text-cyan-300 hover:text-cyan-200 px-3 py-2 rounded-lg hover:bg-slate-800/50 transition-colors duration-200"
            >
              AI Assistant
            </Link>
            {isAdmin && (
              <Link
                href="/batteries"
                className="text-slate-300 hover:text-blue-400 px-3 py-2 rounded-lg hover:bg-slate-800/50 transition-colors duration-200"
              >
                Battery Data
              </Link>
            )}
          </nav>

          {/* CTA Button - Desktop */}
          <div className="hidden md:flex items-center gap-3">
            <OfflineIndicator />
            {showBuyerCta && <Link href="/auth/login" className={DESKTOP_CTA_CLASS}>Sign in</Link>}
            {showBuyerCta && <Link href="/auth/signup" className={DESKTOP_CTA_CLASS}>Sign up</Link>}
            <VendorHeaderIdentity session={vendor} />
            {isAuthenticated && user && <AccountMenu user={user} />}
            <Link href="/tools" className="btn-primary">
              Launch Tools
            </Link>
          </div>

          {/* Mobile offline indicator + menu button */}
          <div className="md:hidden flex items-center gap-2">
            <OfflineIndicator />
            <button
              onClick={toggleMobileMenu}
              className="text-slate-300 hover:text-blue-400 p-2.5 rounded-lg hover:bg-slate-800/50 transition-colors duration-200 min-h-[44px] min-w-[44px] flex items-center justify-center"
              aria-label="Toggle mobile menu"
            >
              {isMobileMenuOpen ? <X size={24} /> : <Menu size={24} />}
            </button>
          </div>
        </div>

        {/* Mobile Navigation */}
        {isMobileMenuOpen && (
          <div className="md:hidden border-t border-slate-700">
            <div className="px-2 pt-2 pb-3 space-y-1">
              <Link
                href="/"
                className="text-slate-300 hover:text-blue-400 block px-3 py-3 min-h-[44px] rounded-lg hover:bg-slate-800/50 transition-colors duration-200"
                onClick={() => setIsMobileMenuOpen(false)}
              >
                Home
              </Link>
              <Link
                href="/tools"
                className="text-slate-300 hover:text-blue-400 block px-3 py-3 min-h-[44px] rounded-lg hover:bg-slate-800/50 transition-colors duration-200"
                onClick={() => setIsMobileMenuOpen(false)}
              >
                Calculators
              </Link>
              {isAuthenticated && (
                <>
                  <Link
                    href="/projects"
                    className="text-indigo-300 hover:text-indigo-200 block px-3 py-3 min-h-[44px] rounded-lg hover:bg-slate-800/50 transition-colors duration-200"
                    onClick={() => setIsMobileMenuOpen(false)}
                  >
                    Projects
                  </Link>
                  <Link
                    href="/quotes"
                    className="text-teal-300 hover:text-teal-200 block px-3 py-3 min-h-[44px] rounded-lg hover:bg-slate-800/50 transition-colors duration-200"
                    onClick={() => setIsMobileMenuOpen(false)}
                  >
                    Quotes
                  </Link>
                  <Link
                    href="/battery-search"
                    className="text-amber-300 hover:text-amber-200 block px-3 py-3 min-h-[44px] rounded-lg hover:bg-slate-800/50 transition-colors duration-200"
                    onClick={() => setIsMobileMenuOpen(false)}
                  >
                    Battery Search
                  </Link>
                  <Link
                    href="/design-studio"
                    className="text-emerald-300 hover:text-emerald-200 block px-3 py-3 min-h-[44px] rounded-lg hover:bg-slate-800/50 transition-colors duration-200"
                    onClick={() => setIsMobileMenuOpen(false)}
                  >
                    Design Studio
                  </Link>
                  <Link
                    href="/hybrid-calculator"
                    className="text-sky-300 hover:text-sky-200 block px-3 py-3 min-h-[44px] rounded-lg hover:bg-slate-800/50 transition-colors duration-200"
                    onClick={() => setIsMobileMenuOpen(false)}
                  >
                    Hybrid
                  </Link>
                </>
              )}
              <Link
                href="/ai-assistant"
                className="text-cyan-300 hover:text-cyan-200 block px-3 py-3 min-h-[44px] rounded-lg hover:bg-slate-800/50 transition-colors duration-200"
                onClick={() => setIsMobileMenuOpen(false)}
              >
                AI Assistant
              </Link>
              {isAdmin && (
                <Link
                  href="/batteries"
                  className="text-slate-300 hover:text-blue-400 block px-3 py-3 min-h-[44px] rounded-lg hover:bg-slate-800/50 transition-colors duration-200"
                  onClick={() => setIsMobileMenuOpen(false)}
                >
                  Battery Data
                </Link>
              )}
              {showBuyerCta && (
                <Link
                  href="/auth/login"
                  className="text-slate-200 hover:text-blue-300 block px-3 py-3 min-h-[44px] rounded-lg hover:bg-slate-800/50 transition-colors duration-200"
                  onClick={() => setIsMobileMenuOpen(false)}
                >
                  Sign in
                </Link>
              )}
              {showBuyerCta && (
                <Link
                  href="/auth/signup"
                  className="text-slate-200 hover:text-blue-300 block px-3 py-3 min-h-[44px] rounded-lg hover:bg-slate-800/50 transition-colors duration-200"
                  onClick={() => setIsMobileMenuOpen(false)}
                >
                  Sign up
                </Link>
              )}
              <VendorHeaderIdentity session={vendor} onNavigate={() => setIsMobileMenuOpen(false)} />
              {isAuthenticated && user && (
                <div className="border-t border-slate-700 mt-2 pt-2">
                  <div className="px-3 py-2 text-xs text-slate-400 truncate" title={user.email}>{user.email}</div>
                  <button
                    type="button"
                    onClick={handleMobileSignOut}
                    className="text-slate-200 hover:text-red-300 block w-full text-left px-3 py-3 min-h-[44px] rounded-lg hover:bg-slate-800/50 transition-colors duration-200"
                  >
                    Sign out
                  </button>
                </div>
              )}
              <div className="pt-2">
                <Link
                  href="/tools"
                  className="btn-primary w-full text-center inline-block min-h-[44px]"
                  onClick={() => setIsMobileMenuOpen(false)}
                >
                  Launch Tools
                </Link>
              </div>
            </div>
          </div>
        )}
      </div>
    </header>
  );
}
