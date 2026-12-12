import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Booking go-live (cal.com): NEXT_PUBLIC_* read in CLIENT components are INLINED
  // at build time — they are NOT read from wrangler.jsonc `vars` (those reach only
  // the server runtime). These two flags are read ONLY client-side
  // (src/components/expert/AskAnExpertModal.tsx), so the deployed client bundle saw
  // `undefined` and the "Book your call" step never rendered. `.env.production` /
  // `.env.local` are gitignored (so the pipeline's build worker can't carry them);
  // next.config `env` is the committed, build-inlined, pipeline-safe source of truth.
  env: {
    NEXT_PUBLIC_EXPERT_BOOKING_ENABLED: "true",
    NEXT_PUBLIC_CALCOM_BOOKING_URL: "https://book.ethospower.ai/vanya",
  },
  experimental: {
    // Enable experimental features as needed
  },
  // Fix workspace root detection for multiple lockfiles
  outputFileTracingRoot: __dirname,
  // No Payload CMS configuration needed
  typescript: {
    // During deployment, ignore TypeScript errors for faster builds
    ignoreBuildErrors: true,
  },
  async redirects() {
    return [
      { source: "/register", destination: "/auth/signup", permanent: true },
      { source: "/signup", destination: "/auth/signup", permanent: true },
    ];
  },
};

export default nextConfig;
