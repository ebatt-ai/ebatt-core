import type { Metadata } from "next";
import { MarketingPage, MarketingSection } from "@/components/marketing/MarketingPage";
import { MarketingProse, MarketingTable } from "@/components/marketing/MarketingProse";
import { PRIVACY_LAST_UPDATED, PUBLIC_ISSUES_NOTICE_DATE } from "@/lib/legal/versions";
import { pageMetadata } from "@/lib/seo/metadata";

/**
 * /privacy (programme legal-pages-2026-12, EBATT-865). Every visible string is the owner-approved
 * copy in docs/legal/2026-12-03-privacy-policy-draft.md above its "## Review notes (not for
 * publication)" boundary, word for word. Mechanical conversions only: **bold** becomes <strong>,
 * backticked names become <code>, the three markdown tables become MarketingTable, and the
 * "Effective [publication date]" line is replaced by "Last updated". A copy change is a programme
 * change; never edit the approved words to satisfy a test. EBATT-886 adds the usage-records paragraph
 * and retention row from the same draft. EBATT-969 replaces the Feedback paragraph and adds the
 * consent sentence from COPY §6. Server component, no "use client".
 */

const TITLE = "Privacy Policy";
const DESCRIPTION =
  "What personal information eBatt.ai collects, why, who it goes to, and the rights you have over it.";
const PAGE_URL = "https://ebatt.ai/privacy";

const PAGE_METADATA: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  openGraph: { title: TITLE, description: DESCRIPTION, url: PAGE_URL, siteName: "eBatt.ai", type: "website" },
};
export async function generateMetadata(): Promise<Metadata> {
  return { ...PAGE_METADATA, ...(await pageMetadata({ path: "/privacy" })) };
}

const COOKIE_COLUMNS = ["Cookie", "What it does", "Lasts"];
const COOKIE_ROWS = [
  [<code key="s">ebatt_session</code>, "Keeps you signed in", "30 days"],
  [<code key="a">ebatt_anon_sid</code>, "Lets you use the calculators and the assistant before you sign up", "30 days"],
  [<code key="m">ebatt_mfr_session</code>, "Keeps a manufacturer signed in to the manufacturer portal", "30 days"],
];

const RECIPIENT_COLUMNS = ["Who", "What for", "What they receive", "Where"];
const RECIPIENT_ROWS = [
  [
    "Cloudflare",
    "Hosting, storage, sign-up check",
    "Everything stored on the site; your IP address",
    "Database in Oceania; files and cache on Cloudflare's global network",
  ],
  [
    "Anthropic",
    "The AI assistant and reading uploaded documents",
    "Your messages, project details, uploaded documents and datasheets",
    "United States",
  ],
  ["Stripe", "Card payments", "Your email address and the purchase", "United States and elsewhere"],
  ["Resend", "Sending email", "Your email address and the message", "United States"],
  ["GitHub", "Tracking feedback you send", "Your email address, page, browser and feedback", "United States"],
  [
    "OpenStreetMap (Nominatim)",
    "Turning a site address into a map position",
    "The address text you typed, without your name",
    "United Kingdom, served through a global content network",
  ],
  ["NASA POWER", "Solar data for a site", "The site's coordinates only", "United States"],
];

const RETENTION_COLUMNS = ["What", "How long"];
const RETENTION_ROWS = [
  ["Your account and your work", "While your account is open, and until you ask us to delete it"],
  ["Sign-in records (IP address, browser)", "While your account is open"],
  ["Usage records", "While your account is open; on deletion we remove the link to you and keep the count"],
  ["Assistant conversations you delete", "Removed from our database 30 days after you delete them"],
  ["Purchase records", "7 years, because New Zealand tax law requires it"],
  [
    "Interview research answers",
    "As set out in the notice you saw before the interview (no more than 36 months after the round closes)",
  ],
  ["Backups", "Deleted data leaves our database backups within 30 days"],
];

export default function PrivacyPage() {
  return (
    <MarketingPage title="Privacy Policy">
      {/* One text node, not `Last updated {PRIVACY_LAST_UPDATED}`: React inserts `<!-- -->` between
          adjacent text nodes on the server, so the probe's contiguous-string check would fail. */}
      <p className="mb-8 text-sm text-[color:var(--foreground-muted)]">{`Last updated ${PRIVACY_LAST_UPDATED}`}</p>
      <MarketingSection id="who-we-are" heading="Who we are">
        <MarketingProse>
          <p>
            eBatt.ai is run by <strong>eBatt Limited</strong>, a New Zealand company (number 9471791), 2 Brookside,
            Nelson 7010, New Zealand. We are responsible for the personal information described here. Our privacy
            officer is Vanya Smythe. Write to <strong>hello@ebatt.ai</strong> about anything in this policy.
          </p>
          <p>
            We follow the New Zealand Privacy Act 2020. Where the Australian Privacy Act 1988 or the EU or UK GDPR
            applies to you, we follow it as well.
          </p>
        </MarketingProse>
      </MarketingSection>
      <MarketingSection id="what-we-collect" heading="What we collect, and why">
        <MarketingProse>
          <p>
            <strong>Your account.</strong> When you sign up we record your name, email address, company if you give it,
            and the IP address you signed up from. You sign in with a link we email you; we hold no password. When you
            sign in we record the IP address and browser of that session. We use this to run your account, to keep it
            secure and to stop abuse.
          </p>
          <p>
            <strong>Your work.</strong> Projects, calculations, reports, uploaded documents and datasheets, saved
            batteries, simulations and the conversations you have with the AI assistant are stored against your account
            so that you can come back to them.
          </p>
          <p>
            <strong>Payments.</strong> Stripe takes your card details on its own page; we never see them. Stripe tells us
            your email address and what you bought, and we keep a record of each purchase and of your credits.
          </p>
          <p>
            <strong>Enquiries and forms.</strong> When you use the contact form, ask for a report by email, request a
            quote from a vendor, ask for a commercial licence or ask an expert, we keep what you send us.
          </p>
          <p>
            <strong>Feedback.</strong>{" "}
            {`If you send feedback from inside the site, we record the page you were on, your browser, your email address, what you wrote and any screenshot you chose to attach. We publish a summary of each report at ebatt.ai/features/issues: its title, its type, its state and, once we have reviewed it, what you wrote with names and contact details removed. We never publish your name, your email address, the page, your browser or your screenshot. Reports sent before ${PUBLIC_ISSUES_NOTICE_DATE} show their title and state only.`}
          </p>
          <p>
            <strong>Testimonials.</strong> If you send a testimonial, we keep your words, the name you
            chose, the features you ticked and the date. We publish them on our home page only if we
            approve them, exactly as you wrote them, and never with your email address. A notice that one
            arrived goes to our private issue tracker without your words. You can withdraw a testimonial
            at any time from the feedback panel; it comes off the site at once and we delete your words,
            name and ticks, keeping only the dates so we can limit how often testimonials are sent.
            Deleting your account deletes the rest.
          </p>
          <p>
            <strong>How you use the site.</strong> When you run a calculation, download a report or issue a
            quote, we record that it happened, when, and which account or anonymous session did it. We use
            these records to count which parts of the site people use. They hold none of your inputs or
            results.
          </p>
          <p>
            <strong>Information other people give us about you.</strong> If someone invites you to an organisation, or
            sends you a transmittal, they give us your email address and we use it to send you that invitation or
            document. If a user&apos;s project or uploaded document names you, we hold it as part of their work. This
            policy applies to that information, and you have the same rights to see and correct it.
          </p>
          <p>
            <strong>What we do not collect.</strong> We use no advertising or analytics trackers and no third-party
            advertising cookies. We do not buy personal information about you from anyone.
          </p>
        </MarketingProse>
      </MarketingSection>
      <MarketingSection id="legal-basis" heading="Our legal basis (EU and UK users)">
        <MarketingProse>
          <p>
            We hold your account, your work, payments and the assistant conversations because we need them to give you the
            service you signed up for (contract). We keep sign-in IP addresses and browser details, and send feedback to
            GitHub, because we have a legitimate interest in keeping the site secure and fixing faults. We publish the
            summary of a report with your consent, which you give by ticking the box on the feedback form. We send news
            only with your consent. We keep purchase records because tax law requires it.
          </p>
        </MarketingProse>
      </MarketingSection>
      <MarketingSection id="emails" heading="Emails">
        <MarketingProse>
          <p>
            We send account emails (sign-in links, receipts, reports you asked for, replies to your requests). We send news
            only if you ticked the box asking for it, and every news email lets you stop. Asking for a report, a quote or a
            reply to a message does not sign you up for news.
          </p>
        </MarketingProse>
      </MarketingSection>
      <MarketingSection id="cookies" heading="Cookies">
        <MarketingProse>
          <p>We set three cookies, all needed for the site to work:</p>
        </MarketingProse>
        <MarketingTable caption="Cookies" columns={COOKIE_COLUMNS} rows={COOKIE_ROWS} />
        <MarketingProse>
          <p>
            Your browser also stores a few settings locally, such as the page to return to after signing in. Sign-up uses
            Cloudflare Turnstile to check that you are a person; Cloudflare receives your IP address for that check.
          </p>
        </MarketingProse>
      </MarketingSection>
      <MarketingSection id="who-else-sees-it" heading="Who else sees it">
        <MarketingProse>
          <p>We do not sell personal information. These companies handle it for us, on our instructions:</p>
        </MarketingProse>
        <MarketingTable
          caption="Who else sees it"
          columns={RECIPIENT_COLUMNS}
          rows={RECIPIENT_ROWS}
        />
        <MarketingProse>
          <p>
            Our customer records, mailing list and booking system run on servers we operate ourselves (
            <code>crm.ethospower.ai</code>, <code>erp.ethospower.org</code>, <code>mail.ethospower.ai</code>,{" "}
            <code>n8n.ethospower.org</code>, <code>book.ethospower.ai</code>). They are operated by eBatt Limited on a
            server rented from RimuHosting in Dallas, United States. Atlas, our research on manufacturers and their
            products, runs on a server we operate ourselves in Nelson, New Zealand.
          </p>
          <p>
            <strong>Anthropic.</strong> The assistant is an AI system, not a person. What you send to it, and any document
            you upload for it to read, goes to Anthropic so that its model can answer. Anthropic deletes it within 30 days.
            If its automated safety checks flag a conversation as breaking its usage policy, Anthropic may keep that
            conversation for up to two years. By default it does not use it to train its models. We cannot recall it once
            sent.
          </p>
          <p>
            <strong>Vendors and manufacturers.</strong> If you ask a vendor for a quote, we pass your name, contact details
            and message to that vendor only when it chooses to take up your request, which costs the vendor one credit.
            Before you send, we show you which vendor will receive your details, and sending is your consent to that. When
            you publish a request for quotation, manufacturers see the specification and the delivery country, region and
            city. They may also see your name and company, so that they know who is asking. We do not give a manufacturer
            your contact details unless you accept its quote.
          </p>
          <p>
            <strong>Your organisation.</strong> If you join an organisation account on eBatt.ai, its administrators can see
            your name and email address.
          </p>
          <p>
            <strong>When the law requires it.</strong> We disclose information when the law requires us to, or to protect
            someone&apos;s safety.
          </p>
        </MarketingProse>
      </MarketingSection>
      <MarketingSection id="overseas" heading="Overseas">
        <MarketingProse>
          <p>
            Cloudflare, Anthropic, Resend and GitHub hold or process information for us. Stripe, and any vendor or
            manufacturer you choose to deal with, use it for their own purposes too, under their own privacy policies. Your
            information is held in or sent to the United States (Anthropic, Stripe, Resend, our own server, GitHub,
            Cloudflare) and other countries where Cloudflare runs data centres. Many recipients are outside New Zealand and
            Australia and may not be required to protect your information in a way comparable to New Zealand or Australian
            law. Before your contact details go to a vendor or manufacturer, we name it, and you choose whether to send.
          </p>
          <p>
            New Zealand is recognised by the European Commission and the United Kingdom as giving adequate protection. Our
            terms with Anthropic, Cloudflare, Resend and Stripe include the European Commission&apos;s standard contractual
            clauses and the UK addendum to them. GitHub is certified under the EU–US Data Privacy Framework. Write to us
            for a copy of the safeguard that applies.
          </p>
        </MarketingProse>
      </MarketingSection>
      <MarketingSection id="how-long-we-keep-it" heading="How long we keep it">
        <MarketingTable caption="How long we keep it" columns={RETENTION_COLUMNS} rows={RETENTION_ROWS} />
      </MarketingSection>
      <MarketingSection id="your-rights" heading="Your rights">
        <MarketingProse>
          <p>
            You can ask to see, correct or delete the personal information we hold about you, to receive a copy in a
            machine-readable form, or to have us restrict its use. You can object to any use we base on legitimate
            interests, and you can withdraw consent to news emails at any time; withdrawing does not affect what we did
            before. If you ask us to delete your account, we delete everything in it, including the files you bought, and
            keep only the record of each purchase, because New Zealand tax law requires it. We reply within 20 working
            days, and in any case within one month. There is no delete button yet, so write to hello@ebatt.ai from the
            address on your account.
          </p>
          <p>
            If you are unhappy with how we handled your information, tell us first. We acknowledge a complaint within 5
            working days and give you our answer within 30 days. You can also complain to the New Zealand Privacy
            Commissioner (privacy.org.nz), the Office of the Australian Information Commissioner (oaic.gov.au), or the
            data-protection authority where you live.
          </p>
        </MarketingProse>
      </MarketingSection>
      <MarketingSection id="automated-decisions" heading="Automated decisions">
        <MarketingProse>
          <p>
            We do not use computer programs to make decisions about you, or to substantially help make them, that could
            significantly affect your rights or interests. The AI assistant answers questions; it decides nothing about
            you.
          </p>
        </MarketingProse>
      </MarketingSection>
      <MarketingSection id="security" heading="Security">
        <MarketingProse>
          <p>
            The site runs over HTTPS. Sessions use secure, HTTP-only cookies. Files you upload are stored privately and
            served only to you and the people you share them with. No system is perfectly secure; if a breach is likely to
            cause you serious harm, we will tell you and the Privacy Commissioner as the law requires.
          </p>
        </MarketingProse>
      </MarketingSection>
      <MarketingSection id="changes" heading="Changes">
        <MarketingProse>
          <p>
            If we change this policy in a way that matters, we will say so on this page and, for a change that affects how
            we use what we already hold, email you first.
          </p>
        </MarketingProse>
      </MarketingSection>
    </MarketingPage>
  );
}
