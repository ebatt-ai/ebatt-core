import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo/metadata";

const PAGE_METADATA: Metadata = {
  title: "Acknowledgments — eBatt.ai",
  description:
    "The story of how eBatt came to exist and the manufacturers who shaped its early thinking. A company narrative, firewalled from the product: it does not influence any badge, ranking, or confidence score.",
  openGraph: {
    title: "Acknowledgments — eBatt.ai",
    description:
      "The story of how eBatt came to exist and the manufacturers who shaped its early thinking. A company narrative, firewalled from the product: it does not influence any badge, ranking, or confidence score.",
    url: "https://ebatt.ai/acknowledgments",
    siteName: "eBatt.ai",
    type: "website",
  },
};

export async function generateMetadata(): Promise<Metadata> {
  return { ...PAGE_METADATA, ...(await pageMetadata({ path: "/acknowledgments" })) };
}

export default function AcknowledgmentsPage() {
  return (
    <main className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-12 text-slate-300">
      <header className="mb-12">
        <h1 className="text-3xl sm:text-4xl font-bold text-slate-100 mb-4">
          Acknowledgments
        </h1>
        <p className="text-slate-400 text-lg leading-relaxed">
          eBatt was built by people who spent years inside the battery industry
          and grew tired of buying decisions made on brochures and reputation
          rather than evidence. This page tells that story and names some of the
          people and manufacturers who helped shape our early thinking. It is a
          company narrative — and it is kept deliberately separate from the
          product.
        </p>
      </header>

      <section aria-labelledby="origin" className="mb-12">
        <h2 id="origin" className="text-2xl font-semibold text-slate-100 mb-4">
          How eBatt came to exist
        </h2>
        <p className="leading-relaxed mb-4">
          eBatt started with a frustration that anyone who has specified
          stationary battery systems will recognise. Choosing a manufacturer
          meant wading through marketing claims, inconsistent datasheets, and
          relationships that mattered more than track records. Good products
          were hard to tell apart from confident ones. The information needed to
          decide well existed, but it was scattered, unverifiable, and easy to
          dress up.
        </p>
        <p className="leading-relaxed">
          The founder built eBatt to replace that guesswork with something
          auditable: an evidence-based assessment of how manufacturers actually
          perform, published openly so engineers can check the reasoning rather
          than take it on faith. The engineering tools came first; the Atlas
          assessment model grew out of the same conviction that trust should be
          earned on evidence, not granted by association.
        </p>
      </section>

      <section
        aria-labelledby="manufacturers"
        className="mb-12"
      >
        <h2
          id="manufacturers"
          className="text-2xl font-semibold text-slate-100 mb-4"
        >
          The manufacturers who shaped our thinking
        </h2>
        <p className="leading-relaxed mb-4">
          No product like this is built in isolation. Several manufacturers were
          generous with their time in the early days — answering hard questions
          about chemistry, field performance, and what honest evidence of
          quality really looks like. Those conversations sharpened the model
          that eBatt Atlas uses today.
        </p>
        <p className="leading-relaxed">
          EverExceed holds a particular place in that story. A longstanding
          relationship between the founder and the EverExceed team predates eBatt
          itself, and their early willingness to engage candidly helped us
          pressure-test what a fair, evidence-first assessment should demand of a
          manufacturer. We acknowledge that history warmly here — and we are
          equally clear, on the methodology page and below, that EverExceed was
          assessed on exactly the same evidence basis as every other
          manufacturer and earned its confidence score on that basis alone.
        </p>
      </section>

      <section aria-labelledby="firewall" className="mb-4">
        <h2
          id="firewall"
          className="text-2xl font-semibold text-slate-100 mb-4"
        >
          This page does not influence the product
        </h2>
        <p className="leading-relaxed">
          Everything on this page is gratitude and history, nothing more. This
          narrative <span className="text-slate-200">does not influence any
          badge, ranking, or confidence score</span> in eBatt Atlas. The
          relationships acknowledged here carry no weight in the scoring engine,
          earn no manufacturer any standing, and are firewalled by design from
          the evidence-based assessment described on our{" "}
          <span className="text-slate-200">methodology</span> page. Warm history
          lives here; cold, auditable scoring lives there, and the two never mix.
        </p>
      </section>
    </main>
  );
}
