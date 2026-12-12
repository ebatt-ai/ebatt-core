import { Suspense } from "react";
import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import "./globals.css";
import Header from "@/components/layout/Header";
import { SiteFooter } from "@/components/layout/BrandedFooter";
import FeedbackWidget from "@/components/feedback/FeedbackWidget";
import ServiceWorkerRegistration from "@/components/shared/ServiceWorkerRegistration";
import { readUiFlag } from "@/lib/flags/ui-flag";
import { ToastProviderClient } from "@/components/ui/ToastProviderClient";
import { ToastFromQuery } from "@/components/ui/ToastFromQuery";
import { TenantBrandProvider } from "@/components/layout/TenantBrandProvider";
import { brandBodyStyle, brandMetadata, getRequestTenantBrand, isBrandedTenant } from "@/lib/tenant/brand";

// Vendored rather than fetched from fonts.gstatic.com at build time (#635): a
// CDN blip used to fail `opennextjs-cloudflare build` outright, which reds the
// required `ebatt-269-runtime` gate for reasons unrelated to the change under
// test. See src/app/fonts/README.md for provenance and how to refresh.
//
// Both files are the exact latin-subset variable faces Google serves for the
// weights previously requested, so the declared ranges below reproduce the old
// `next/font/google` behaviour: one variable file per family, clamped to the
// weights the design system actually uses.
// `adjustFontFallback` is spelled out because the local loader defaults to
// "Arial" where the Google loader picked a metric-matched face per family:
// Newsreader is a serif, and no monospace option exists for the local loader,
// so mono opts out and leans on Tailwind's `"JetBrains Mono", monospace`.
const display = localFont({
  src: "./fonts/Newsreader-latin.woff2",
  weight: "400 600",
  style: "normal",
  variable: "--font-display",
  display: "swap",
  adjustFontFallback: "Times New Roman",
});

const mono = localFont({
  src: "./fonts/JetBrainsMono-latin.woff2",
  weight: "400 700",
  style: "normal",
  variable: "--font-mono",
  display: "swap",
  adjustFontFallback: false,
});

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
  themeColor: "#0f172a",
};

const BASE_METADATA: Metadata = {
  title:
    "eBatt.ai - Professional Battery Sizing & Hydrogen Venting Calculators",
  description:
    "Advanced battery sizing calculations and hydrogen venting analysis for industrial applications. IEEE 485 compliance, professional-grade tools for engineers and system designers.",
  keywords: [
    "battery sizing",
    "hydrogen venting",
    "IEEE 485",
    "industrial batteries",
    "battery calculations",
    "engineering tools",
    "electrical engineering",
  ],
  authors: [{ name: "eBatt.ai Team" }],
  creator: "eBatt.ai",
  publisher: "eBatt.ai",
  alternates: {
    canonical: "https://ebatt.ai",
  },
  manifest: "/manifest.json",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "eBatt.ai",
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
    },
  },
  openGraph: {
    type: "website",
    locale: "en_US",
    url: "https://ebatt.ai",
    title: "eBatt.ai - Professional Battery Engineering Tools",
    description:
      "Advanced battery sizing calculations and hydrogen venting analysis for industrial applications.",
    siteName: "eBatt.ai",
    images: [
      {
        url: "https://ebatt.ai/images/og-default.png",
        width: 1200,
        height: 630,
        alt: "eBatt.ai — AI-Powered Battery Engineering Platform",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "eBatt.ai - Professional Battery Engineering Tools",
    description:
      "Advanced battery sizing calculations and hydrogen venting analysis for industrial applications.",
    images: ["https://ebatt.ai/images/og-default.png"],
  },
};

// DSC-PW-S1 (EBATT-585): a branded tenant's product name replaces the default title.
export async function generateMetadata(): Promise<Metadata> {
  return brandMetadata(BASE_METADATA, await getRequestTenantBrand());
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const flag = await readUiFlag();
  const brand = await getRequestTenantBrand();
  const content = (
    <ToastProviderClient>
      <Suspense fallback={null}><ToastFromQuery /></Suspense>
      <ServiceWorkerRegistration />
      <FeedbackWidget>
        <Header />
        <main>{children}</main>
        <SiteFooter brand={brand} />
      </FeedbackWidget>
    </ToastProviderClient>
  );

  return (
    <html lang="en" data-ui={flag}>
      {/* EBATT-558 (#1237): pin the single column to the viewport so no descendant can widen the page */}
      <body
        className={`${display.variable} ${mono.variable} antialiased min-h-screen grid grid-rows-[auto_1fr_auto] grid-cols-[minmax(0,1fr)]`}
        style={brandBodyStyle(brand)}
      >
        {/* Default tenant: no provider, so its HTML and RSC payload gain nothing (EBATT-585 §2.4) */}
        {isBrandedTenant(brand) ? <TenantBrandProvider brand={brand}>{content}</TenantBrandProvider> : content}
      </body>
    </html>
  );
}
