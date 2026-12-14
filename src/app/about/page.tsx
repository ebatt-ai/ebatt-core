import type { Metadata } from "next";
import { MarketingPage, MarketingSection } from "@/components/marketing/MarketingPage";
import { MarketingProse } from "@/components/marketing/MarketingProse";
import { pageMetadata } from "@/lib/seo/metadata";

/**
 * /about (SITE-06, EBATT-577). Every visible string is plan appendix §8 byte for byte, as corrected
 * by APPENDIX-CORRECTIONS-2026-10-03.md §8a (the contact block) and §8b (the narrative's last
 * sentence), plus the plan's decision-D4 sentence. Copy changes go through the plan, and
 * src/__tests__/app/about-page.test.tsx pins every string. There is deliberately no security
 * address: it ships with SECURITY.md and /.well-known/security.txt (FND-06), and that change adds
 * "Security — security@ebatt.ai" to the contact block. Server component, no "use client".
 */

const TITLE = "About";
const DESCRIPTION = "Who builds eBatt, where, and under what company.";
const PAGE_URL = "https://ebatt.ai/about";

const PAGE_METADATA: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  openGraph: {
    title: TITLE,
    description: DESCRIPTION,
    url: PAGE_URL,
    siteName: "eBatt.ai",
    type: "website",
  },
};

export async function generateMetadata(): Promise<Metadata> {
  return { ...PAGE_METADATA, ...(await pageMetadata({ path: "/about" })) };
}

export default function AboutPage() {
  return (
    <MarketingPage title="About">
      <MarketingProse>
        <p>
          eBatt is built by Vanya Smythe, an electrical design and project engineer with more than
          thirty years in DC power systems, four of them as ABB&apos;s sole global specialist in
          standby DC and AC UPS. It exists because of work he did by hand for three decades: IEEE 485
          duty cycles, ventilation to EN 50272-2, and finding a battery in a catalogue nobody can
          search. A computer should have been doing that, in a way an engineer can audit.
        </p>
        <p>
          The company behind it is <strong>eBatt Limited</strong>, a New Zealand company, number
          9471791. It owns the platform and the brand, and it is the contracting party on every
          licence. It is one person, and says so. The open licence, the adjudication
          record and the roadmap are all built so that nothing here depends on that staying true.
        </p>
      </MarketingProse>
      {/* Plan decision D4: the page's one workflow sentence, kept out of the audited block. */}
      <MarketingProse>
        <p>
          Inside a project, IEEE 485 sizing, hydrogen venting and the DC system configurator open
          with the project&apos;s values, and a document uploaded in the Assistant is filed to the
          project.
        </p>
      </MarketingProse>
      <MarketingSection id="contact" heading="Contact">
        <MarketingProse>
          <p>
            Licensing — <a href="mailto:licensing@ebatt.ai">licensing@ebatt.ai</a>
          </p>
          <p>
            Everything else — <a href="mailto:info@ebatt.ai">info@ebatt.ai</a>
          </p>
        </MarketingProse>
      </MarketingSection>
    </MarketingPage>
  );
}
