/** A published version is never edited; a new wording is a new version (consent-texts.ts rule). */
export const DESIGN_REVIEW_TERMS_LEGAL_STATUS = "draft" as const;
/** The active terms version. It starts with "draft" until a lawyer-approved text lands. */
export const DESIGN_REVIEW_TERMS_VERSION = "draft-0";

export interface DesignReviewTermsSection {
  heading: string;
  body: string;
}

export interface DesignReviewTerms {
  version: string;
  legalStatus: "draft" | "approved";
  title: string;
  sections: readonly DesignReviewTermsSection[];
}

export const DESIGN_REVIEW_TERMS: DesignReviewTerms = {
  version: DESIGN_REVIEW_TERMS_VERSION,
  legalStatus: DESIGN_REVIEW_TERMS_LEGAL_STATUS,
  title: "Reviewed-design terms (draft)",
  sections: [
    {
      heading: "Draft.",
      body: "These terms are a draft. They are not approved and no order can be placed against them.",
    },
    {
      heading: "What is reviewed.",
      body: "A design you send to eBatt is reviewed by eBatt's founder, who signs the review that is returned to you.",
    },
    {
      heading: "What is not included.",
      body: "The review is not a construction certificate, a warranty or an approval by a third party. The invoice for a review is issued outside this platform.",
    },
  ],
};
