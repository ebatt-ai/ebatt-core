"use client";

import { useMemo, useState } from "react";
import { TestimonialCard } from "@/components/testimonials/TestimonialCard";
import { checkClaims, type ClaimMatch } from "@/lib/testimonials/claims";
import { TESTIMONIAL_FEATURES } from "@/lib/testimonials/features";
import type { TestimonialFeatureId, TestimonialNameStyle } from "@/lib/testimonials/types";
import { claimSegments } from "@/lib/testimonials/panel-claims";

export interface TestimonialDraft {
  body: string;
  nameStyle: TestimonialNameStyle;
  role: string;
  country: string;
  company: string;
  companyPermission: boolean;
  featuresTicked: TestimonialFeatureId[];
  consent: boolean;
}

export interface TestimonialFormProps {
  usedFeatures: readonly TestimonialFeatureId[];
  prefill: { firstName: string | null; lastInitial: string | null; company: string | null };
  onSubmit: (draft: TestimonialDraft) => void;
  /** Sprint 3: the parent's in-flight / limit gate. */
  submitting?: boolean;
  disabled?: boolean;
  /** Sprint 3: the server's 422 spans for the exact body that was submitted. */
  serverRefusal?: { body: string; matches: readonly ClaimMatch[] } | null;
}

const HEADING = "Tell other engineers what eBatt.ai did for you";
const WORDS_LABEL = "Your words";
const WORDS_PLACEHOLDER = "What did eBatt.ai do for you?";
const WORDS_HELP =
  "We publish them exactly as you write them, or not at all. 20 to 600 characters.";
const FEATURES_LEGEND = "Which features are you happy with?";
const USED_MARK = "You've used this";
const NAME_LEGEND = "How should we name you?";
const NAME_OPTIONS: ReadonlyArray<{ id: TestimonialNameStyle; label: string }> = [
  { id: "initial", label: 'First name and initial — shown as "Sarah K."' },
  { id: "role_country", label: 'Role and country — shown as "Electrical engineer, Australia"' },
  { id: "company", label: 'Company — shown as "Sarah K., Meridian Energy"' },
];
const COMPANY_TICK = "I'm allowed to name my company";
const PREVIEW_HEADING = "How it will look";
const CONSENT =
  "eBatt.ai may publish these words, unedited, on its home page with the name above. " +
  "I can withdraw them at any time from this panel.";
const SUBMIT = "Send for review";

const CLAIM_MARK_CLASSES: Record<string, string> = {
  compliance: "bg-red-500/40 text-transparent",
  safety: "bg-orange-500/40 text-transparent",
  savings: "bg-yellow-500/40 text-transparent",
  superlatives: "bg-purple-500/40 text-transparent",
  names: "bg-pink-500/40 text-transparent",
};

/** The byline the server will store, from the same three inputs (TM_S2 §4.4). */
export function bylineFor(
  style: TestimonialNameStyle,
  prefill: TestimonialFormProps["prefill"],
  role: string,
  country: string,
  company: string,
): string {
  if (style === "role_country") return `${role.trim()}, ${country.trim()}`;
  const name =
    prefill.firstName !== null && prefill.lastInitial !== null
      ? `${prefill.firstName} ${prefill.lastInitial}.`
      : "";
  return style === "company" ? `${name}, ${company.trim()}` : name;
}

export function TestimonialForm({
  usedFeatures,
  prefill,
  onSubmit,
  submitting = false,
  disabled = false,
  serverRefusal = null,
}: TestimonialFormProps): React.ReactElement {
  const nameAvailable = prefill.firstName !== null && prefill.lastInitial !== null;
  const [body, setBody] = useState("");
  const [featuresTicked, setFeaturesTicked] = useState<TestimonialFeatureId[]>([]);
  const [nameStyle, setNameStyle] = useState<TestimonialNameStyle>(
    nameAvailable ? "initial" : "role_country",
  );
  const [role, setRole] = useState("");
  const [country, setCountry] = useState("");
  const [company, setCompany] = useState(prefill.company ?? "");
  const [companyPermission, setCompanyPermission] = useState(false);
  const [consent, setConsent] = useState(false);

  const liveMatches = useMemo(
    () => checkClaims({ words: body, names: [] }),
    [body],
  );
  const matches =
    serverRefusal !== null && serverRefusal.body === body.trim()
      ? serverRefusal.matches
      : liveMatches;
  const segments = claimSegments(body, matches);
  const proven = featuresTicked.filter((id) => usedFeatures.includes(id));
  const byline = bylineFor(nameStyle, prefill, role, country, company);
  const wordsLength = body.trim().length;
  const bylineReady =
    nameStyle === "role_country"
      ? role.trim() !== "" && country.trim() !== ""
      : nameStyle === "company"
        ? nameAvailable && company.trim() !== "" && companyPermission
        : nameAvailable;
  const canSend =
    consent && wordsLength >= 20 && wordsLength <= 600 && bylineReady && !submitting && !disabled;

  const toggleFeature = (id: TestimonialFeatureId): void => {
    setFeaturesTicked((current) =>
      current.includes(id) ? current.filter((value) => value !== id) : [...current, id],
    );
  };

  const handleSubmit = (): void => {
    if (!canSend) return;
    const trimmed = body.trim();
    setBody(trimmed);
    onSubmit({
      body: trimmed,
      nameStyle,
      role: role.trim(),
      country: country.trim(),
      company: company.trim(),
      companyPermission: nameStyle === "company" && companyPermission,
      featuresTicked,
      consent,
    });
  };

  return (
    <div className="space-y-4">
      <h3 className="text-base font-semibold text-white">{HEADING}</h3>

      <div>
        <label htmlFor="testimonial-words" className="mb-1 block text-xs font-medium text-slate-400">
          {WORDS_LABEL}
        </label>
        <textarea
          id="testimonial-words"
          value={body}
          onChange={(event) => setBody(event.target.value)}
          placeholder={WORDS_PLACEHOLDER}
          aria-describedby="testimonial-words-help"
          rows={5}
          maxLength={600}
          className="w-full resize-y rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
        />
        <p id="testimonial-words-help" className="mt-1 text-xs text-slate-500">
          {WORDS_HELP}
        </p>
        <div
          data-testid="claim-highlights"
          aria-hidden="true"
          className="mt-2 whitespace-pre-wrap break-words rounded-lg bg-slate-800 px-3 py-2 text-sm text-slate-300"
        >
          {segments.map((segment, index) =>
            segment.claimClass === null ? (
              <span key={index}>{segment.text}</span>
            ) : (
              <mark key={index} className={CLAIM_MARK_CLASSES[segment.claimClass]}>
                {segment.text}
              </mark>
            ),
          )}
        </div>
      </div>

      <fieldset>
        <legend className="mb-2 text-sm font-medium text-slate-300">{FEATURES_LEGEND}</legend>
        <div className="space-y-1.5">
          {TESTIMONIAL_FEATURES.map((feature) => (
            <label key={feature.id} className="flex items-center gap-2 text-sm text-slate-200">
              <input
                type="checkbox"
                checked={featuresTicked.includes(feature.id)}
                onChange={() => toggleFeature(feature.id)}
                className="h-4 w-4 accent-blue-500"
              />
              <span>{feature.label}</span>
              {usedFeatures.includes(feature.id) && (
                <span className="text-xs text-cyan-400">{USED_MARK}</span>
              )}
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset>
        <legend className="mb-2 text-sm font-medium text-slate-300">{NAME_LEGEND}</legend>
        <div className="space-y-2">
          {NAME_OPTIONS.map((option) => (
            <div key={option.id}>
              <label className="flex items-center gap-2 text-sm text-slate-200">
                <input
                  type="radio"
                  name="testimonial-name-style"
                  checked={nameStyle === option.id}
                  onChange={() => setNameStyle(option.id)}
                  disabled={option.id !== "role_country" && !nameAvailable}
                  className="h-4 w-4 accent-blue-500"
                />
                <span>{option.label}</span>
              </label>
              {nameStyle === option.id && option.id === "role_country" && (
                <div className="ml-6 mt-2 grid grid-cols-2 gap-2">
                  <input
                    value={role}
                    onChange={(event) => setRole(event.target.value)}
                    aria-label="Role"
                    placeholder="Electrical engineer"
                    maxLength={60}
                    className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
                  />
                  <input
                    value={country}
                    onChange={(event) => setCountry(event.target.value)}
                    aria-label="Country"
                    placeholder="Australia"
                    maxLength={40}
                    className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
                  />
                </div>
              )}
              {nameStyle === option.id && option.id === "company" && (
                <div className="ml-6 mt-2 space-y-2">
                  <input
                    value={company}
                    onChange={(event) => setCompany(event.target.value)}
                    aria-label="Company"
                    placeholder="Meridian Energy"
                    maxLength={80}
                    className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
                  />
                  <label className="flex items-center gap-2 text-sm text-slate-200">
                    <input
                      type="checkbox"
                      checked={companyPermission}
                      onChange={(event) => setCompanyPermission(event.target.checked)}
                      className="h-4 w-4 accent-blue-500"
                    />
                    <span>{COMPANY_TICK}</span>
                  </label>
                </div>
              )}
            </div>
          ))}
        </div>
      </fieldset>

      <div>
        <h4 className="mb-2 text-sm font-medium text-slate-300">{PREVIEW_HEADING}</h4>
        <TestimonialCard
          body={body}
          byline={byline}
          featuresTicked={featuresTicked}
          featuresProven={proven}
        />
      </div>

      <label className="flex items-start gap-2.5 text-sm text-slate-200">
        <input
          type="checkbox"
          checked={consent}
          onChange={(event) => setConsent(event.target.checked)}
          className="mt-0.5 h-4 w-4 flex-shrink-0 accent-blue-500"
        />
        <span>{CONSENT}</span>
      </label>

      <button
        type="button"
        onClick={handleSubmit}
        disabled={!canSend}
        className="w-full rounded-lg bg-blue-600 py-2.5 text-sm font-medium text-white transition-colors hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {SUBMIT}
      </button>
    </div>
  );
}
