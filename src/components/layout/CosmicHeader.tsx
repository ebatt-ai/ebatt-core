"use client";

import Link from "next/link";
import { useState } from "react";
import { usePathname } from "next/navigation";
import { Menu } from "lucide-react";
import { useAdminAuth } from "@/hooks/useAdminAuth";
import OfflineIndicator from "@/components/shared/OfflineIndicator";
import ProjectNavChip from "@/components/layout/ProjectNavChip";
import AccountMenu from "@/components/layout/AccountMenu";
import VendorHeaderIdentity, { useVendorHeaderSession } from "@/components/layout/VendorHeaderIdentity";
import { EbattMark } from "@/components/ui/EbattMark";
import { useTenantBrand } from "@/components/layout/TenantBrandProvider";
import { siteSettingsOf } from "@/lib/tenant/site-settings";
import { contrastRatio, WCAG_AA_TEXT_CONTRAST } from "@/lib/api/tenant";

function useNavActive(paths: string[]) {
  const pathname = usePathname() ?? "";
  return paths.some(
    (p) => pathname === p || (p !== "/" && pathname.startsWith(p + "/")) || (p !== "/" && pathname.startsWith(p))
  );
}

function navLinkClass(active: boolean) {
  return active
    ? "text-rim border-b border-rim px-3 py-2 text-sm font-medium"
    : "text-ink-2 hover:text-ink px-3 py-2 text-sm font-medium transition-colors duration-200";
}

const mobileSubItemClass =
  "block px-3 py-2 text-sm text-ink-2 hover:text-ink min-h-[44px] flex items-center";

function mobileItemClass(active: boolean) {
  return active
    ? "block px-3 py-2 text-base text-rim border-l-2 border-rim min-h-[44px] flex items-center"
    : "block px-3 py-2 text-base text-ink-2 hover:text-ink min-h-[44px] flex items-center";
}

function DropdownMenu({
  children,
  open,
}: {
  children: React.ReactNode;
  open: boolean;
}) {
  if (!open) return null;
  return (
    <div className="absolute top-full left-0 mt-1 min-w-[14rem] bg-surface/95 backdrop-blur border border-rim-hair rounded-sm shadow-rim py-1 z-10">
      {children}
    </div>
  );
}

function DropdownItem({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      className="block px-4 py-2 text-sm text-ink-2 hover:text-ink hover:bg-surface-raised transition-colors duration-150"
    >
      {children}
    </Link>
  );
}

// #1409 (EBATT-596): the opaque bg-bg-deep (--bg-deep, globals.css). The header paints it at
// 85 % over a body that is bg-deep too, so at rest the name sits on exactly this colour.
const HEADER_BG_HEX = "#060d1f";

export default function CosmicHeader() {
  // DSC-PW-S1 (EBATT-585): null outside a branded tenant → the eBatt mark below.
  const brand = useTenantBrand();
  // EBATT-899 (BS_S5): a waived site takes no payment, so the drawer links nowhere.
  const waived = siteSettingsOf(brand).creditsWaived;
  // #1409 (EBATT-596): 16 px regular text needs 4.5:1 (WCAG 2.2 AA). Below that the name stays
  // ink and the colour moves to a decorative accent bar — for any tenant colour.
  const brandColor = brand?.primaryColorHex ?? null;
  const nameInBrand = brandColor !== null && contrastRatio(brandColor, HEADER_BG_HEX) >= WCAG_AA_TEXT_CONTRAST;
  const brandNameStyle = nameInBrand ? { color: "var(--brand-primary)" } : undefined;
  const showBrandAccent = brandColor !== null && !nameInBrand;
  const [sizingOpen, setSizingOpen] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);

  const { state: adminAuthState, user, isAdmin } = useAdminAuth();
  const isAuthenticated = adminAuthState === "ready" || adminAuthState === "forbidden";
  // EBATT-775 (Q8): on /manufacturer/* a vendor session replaces the buyer Sign in / Sign up.
  const vendor = useVendorHeaderSession();
  const showBuyerCta = adminAuthState === "unauthenticated" && vendor.buyerCtaAllowed;

  // Route parity with isExpertQueueRole() (authorization.ts:139): an allowlist
  // that denies `admin` — gating on isAdmin would bounce admins to "/".
  const canSeeExpertQueue =
    user?.role === "expert" || user?.role === "super_admin";

  const sizingActive = useNavActive(["/tools", "/hybrid-calculator"]);
  const searchActive = useNavActive(["/battery-search"]);
  // EBATT-255 Sprint 1: nav collapsed to a single "Design Studio" item, but keep the
  // legacy paths in the active-state match so a user on a not-yet-redirected legacy
  // page still shows the nav item active.
  const layoutActive = useNavActive(["/design-studio", "/room-layout", "/room-layout-3d", "/h2-zones"]);
  const quotesActive = useNavActive(["/quotes"]);
  const assistantActive = useNavActive(["/ai-assistant"]);
  const libraryActive = useNavActive(["/projects"]);
  // R1: keep this hook top-level with the sibling *Active consts. Inlining it in
  // the {canSeeExpertQueue && …} JSX changes the hook count at the auth
  // loading→ready transition and crashes the header for expert/super_admin.
  const expertQueueActive = useNavActive(["/expert-queue"]);

  const closeDrawer = () => setIsMobileMenuOpen(false);

  const handleSignOut = async () => {
    try {
      await fetch("/api/auth/logout", { method: "POST", credentials: "include" });
    } catch {}
    closeDrawer();
    if (typeof window !== "undefined") window.location.assign("/");
  };

  return (
    <header className="bg-bg-deep/85 backdrop-blur border-b border-rim-hair-low sticky top-0 z-50">
      <div className="max-w-7xl 2xl:max-w-[96rem] mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between h-16 gap-4">
          {/* Logo */}
          <div className="min-w-0">
            <Link href="/" className="inline-flex min-w-0 max-w-full" aria-label={brand ? `${brand.productName ?? brand.displayName} home` : "eBatt.ai home"}>
              {brand ? (
                <span className="inline-flex min-w-0 items-center gap-2">
                  {showBrandAccent && (
                    <span aria-hidden="true" data-brand-accent="" className="h-5 w-[3px] shrink-0 rounded-full" style={{ backgroundColor: "var(--brand-primary)" }} />
                  )}
                  {/* shrink-0 lives on the wrapper so the img keeps the exact class EBATT-585's
                      tenant-brand probe asserts ('h-6 w-auto'); a shrinkable logo would distort. */}
                  {brand.logoUrl && (
                    <span className="inline-flex shrink-0">
                      <img src={brand.logoUrl} alt="" className="h-6 w-auto" />
                    </span>
                  )}
                  <span className="font-display text-sm leading-tight max-w-[11rem] min-w-0 text-ink-bright" style={brandNameStyle}>
                    {brand.productName ?? brand.displayName}
                  </span>
                </span>
              ) : (
                <EbattMark size="md" className="shrink-0" />
              )}
            </Link>
          </div>

          {/* Project switcher chip (desktop-only) */}
          <ProjectNavChip authed={isAuthenticated} />

          {/* Desktop Navigation */}
          <nav className="hidden xl:flex items-center gap-1 whitespace-nowrap" aria-label="Main navigation">
            {/* Sizing — link + hover dropdown */}
            <div
              className="relative"
              onMouseEnter={() => setSizingOpen(true)}
              onMouseLeave={() => setSizingOpen(false)}
              onFocus={() => setSizingOpen(true)}
              onBlur={() => setSizingOpen(false)}
            >
              <Link
                href="/tools"
                className={navLinkClass(sizingActive)}
                aria-current={sizingActive ? "page" : undefined}
              >
                Sizing
              </Link>
              <DropdownMenu open={sizingOpen}>
                <DropdownItem href="/tools/ieee-485-battery-sizing">IEEE 485 Sizing</DropdownItem>
                <DropdownItem href="/tools/hydrogen-venting-calculator">Hydrogen Venting</DropdownItem>
                <DropdownItem href="/tools/dc-system-configurator">DC System Configurator</DropdownItem>
                <DropdownItem href="/hybrid-calculator">Hybrid</DropdownItem>
              </DropdownMenu>
            </div>

            {isAuthenticated && (
              <>
                <Link
                  href="/battery-search"
                  className={navLinkClass(searchActive)}
                  aria-current={searchActive ? "page" : undefined}
                >
                  Search
                </Link>

                {/* EBATT-255 Sprint 1: single "Design Studio" item replaces the
                    3-item Layout dropdown (2D Floor Plan / 3D View / H2 Zones). */}
                <Link
                  href="/design-studio"
                  className={navLinkClass(layoutActive)}
                  aria-current={layoutActive ? "page" : undefined}
                >
                  Design Studio
                </Link>

                <Link
                  href="/quotes"
                  className={navLinkClass(quotesActive)}
                  aria-current={quotesActive ? "page" : undefined}
                >
                  Quotes
                </Link>

                <Link
                  href="/projects"
                  className={navLinkClass(libraryActive)}
                  aria-current={libraryActive ? "page" : undefined}
                >
                  Library
                </Link>

                {canSeeExpertQueue && (
                  <Link
                    href="/expert-queue"
                    className={navLinkClass(expertQueueActive)}
                    aria-current={expertQueueActive ? "page" : undefined}
                  >
                    Expert Queue
                  </Link>
                )}
              </>
            )}

            <Link
              href="/ai-assistant"
              className={navLinkClass(assistantActive)}
              aria-current={assistantActive ? "page" : undefined}
            >
              Assistant
            </Link>
          </nav>

          {/* Right section: auth CTAs + account + CTA */}
          <div className="hidden xl:flex items-center gap-3 whitespace-nowrap">
            <OfflineIndicator />
            {showBuyerCta && <Link href="/auth/login" className={navLinkClass(false)}>Sign in</Link>}
            {showBuyerCta && <Link href="/auth/signup" className={navLinkClass(false)}>Sign up</Link>}
            <VendorHeaderIdentity session={vendor} />
            {isAuthenticated && user && <AccountMenu user={user} />}
            <Link
              href="/tools"
              className="inline-flex items-center justify-center rounded-sm font-sans transition-colors min-h-[44px] px-4 py-2 text-base bg-rim text-ink-bright hover:bg-rim-deep focus-visible:bg-rim-deep focus-visible:ring-2 focus-visible:ring-rim focus-visible:ring-offset-2 cursor-pointer"
            >
              Launch Tools
            </Link>
          </div>

          {/* Mobile: offline indicator + hamburger */}
          <div className="xl:hidden flex items-center gap-2">
            <OfflineIndicator />
            <button
              type="button"
              onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
              className="text-ink hover:text-rim p-2.5 rounded-lg hover:bg-surface/50 transition-colors duration-200 min-h-[44px] min-w-[44px] flex items-center justify-center"
              aria-label="Open menu"
              aria-expanded={isMobileMenuOpen}
            >
              <Menu size={24} />
            </button>
          </div>
        </div>
      </div>

      {/* Mobile drawer — rendered inside <header>, outside the max-w container */}
      {isMobileMenuOpen && (
        <div className="xl:hidden border-t border-rim-hair-low bg-bg-deep/95 backdrop-blur" id="mobile-menu">
          <nav className="px-4 py-3 space-y-1" aria-label="Mobile navigation">
            {/* Sizing — always visible + always-expanded sub-items */}
            <Link href="/tools" onClick={closeDrawer} className={mobileItemClass(sizingActive)} aria-current={sizingActive ? "page" : undefined}>
              Sizing
            </Link>
            <div className="ml-4 space-y-1">
              <Link href="/tools/ieee-485-battery-sizing" onClick={closeDrawer} className={mobileSubItemClass}>IEEE 485 Sizing</Link>
              <Link href="/tools/hydrogen-venting-calculator" onClick={closeDrawer} className={mobileSubItemClass}>Hydrogen Venting</Link>
              <Link href="/tools/dc-system-configurator" onClick={closeDrawer} className={mobileSubItemClass}>DC System Configurator</Link>
              <Link href="/hybrid-calculator" onClick={closeDrawer} className={mobileSubItemClass}>Hybrid</Link>
            </div>

            {/* Auth-gated nav bundle */}
            {isAuthenticated && (
              <>
                <Link href="/battery-search" onClick={closeDrawer} className={mobileItemClass(searchActive)} aria-current={searchActive ? "page" : undefined}>Search</Link>

                {/* EBATT-255 Sprint 1: single "Design Studio" item replaces the Layout sub-menu. */}
                <Link href="/design-studio" onClick={closeDrawer} className={mobileItemClass(layoutActive)} aria-current={layoutActive ? "page" : undefined}>Design Studio</Link>

                <Link href="/quotes" onClick={closeDrawer} className={mobileItemClass(quotesActive)} aria-current={quotesActive ? "page" : undefined}>Quotes</Link>
                <Link href="/projects" onClick={closeDrawer} className={mobileItemClass(libraryActive)} aria-current={libraryActive ? "page" : undefined}>Library</Link>
                {canSeeExpertQueue && (
                  <Link href="/expert-queue" onClick={closeDrawer} className={mobileItemClass(expertQueueActive)} aria-current={expertQueueActive ? "page" : undefined}>Expert Queue</Link>
                )}
              </>
            )}

            <Link href="/ai-assistant" onClick={closeDrawer} className={mobileItemClass(assistantActive)} aria-current={assistantActive ? "page" : undefined}>Assistant</Link>

            <div className="pt-3 mt-3 border-t border-rim-hair-low">
              {showBuyerCta && (
                <>
                  <Link href="/auth/login" onClick={closeDrawer} className={mobileItemClass(false)}>Sign in</Link>
                  <Link href="/auth/signup" onClick={closeDrawer} className={mobileItemClass(false)}>Sign up</Link>
                </>
              )}
              <VendorHeaderIdentity session={vendor} onNavigate={closeDrawer} />
              {isAuthenticated && isAdmin && (
                <Link href="/batteries" onClick={closeDrawer} className={mobileItemClass(false)}>Battery Data</Link>
              )}
              {isAuthenticated && !waived && (
                <Link href="/credits" onClick={closeDrawer} className={mobileItemClass(false)}>Credits</Link>
              )}
              {isAuthenticated && (
                <button type="button" onClick={handleSignOut} className={`${mobileItemClass(false)} text-left w-full`}>
                  Sign out
                </button>
              )}
              <Link href="/tools" onClick={closeDrawer} className="block mt-3 inline-flex items-center justify-center rounded-sm font-sans transition-colors min-h-[44px] px-4 py-2 text-base bg-rim text-ink-bright hover:bg-rim-deep">
                Launch Tools
              </Link>
            </div>
          </nav>
        </div>
      )}
    </header>
  );
}
