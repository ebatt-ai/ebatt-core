/**
 * Regional compliance text — operator-curated lookup per ISO 3166-1 alpha-2 country
 * code and install path (professional vs DIY).
 *
 * IMPORTANT — DISCLAIMER (EBATT-230 §1.2):
 * The strings below are operator-curated and **NOT legally vetted**. They cite the
 * canonical references per country:
 *   - AU: CEC (now SAA) installer accreditation + AS/NZS 4777.
 *   - NZ: EWRB electrical-worker registration and a Certificate of Compliance (CoC)
 *     under the Electricity (Safety) Regulations 2010 + AS/NZS 4777 (EBATT-642;
 *     CEC accreditation is Australian and does not apply in NZ).
 *   - US: NEC + UL 9540. GB: BS 7671 + MCS. DE: VDE-AR-N 4100.
 * Real installation regulations vary by state/province, system size, grid-connect
 * vs off-grid, and frequently update. This lookup is intended as a **prompt and
 * pointer**, not authoritative guidance. Every DIY entry ends with the closing
 * sentence "Consult a licensed electrician in your jurisdiction." verbatim. Future
 * spec EBATT-232 may replace the static lookup with a vendor-curated CMS surface;
 * for now, operator owns the data.
 *
 * DE German localisation is deferred — see EBATT-230 §2.5 / §11 #5. The DE entries
 * ship in English so coverage is consistent across all five countries; native-
 * language follow-up may add a `locale` parameter without breaking callers.
 *
 * Pure module: no DB, no env, no I/O. Safe to call from any layer (system prompt
 * builder, React component, AI tool factory).
 */

export type InstallPath = "professional" | "diy";

interface ComplianceEntry {
  professional: string;
  diy: string;
}

const COMPLIANCE_BY_COUNTRY: Record<string, ComplianceEntry> = {
  AU: {
    professional:
      "Grid-connect installs require a CEC-accredited installer (AS/NZS 4777). Contact a local CEC member.",
    diy:
      "DIY component prices below; you are responsible for compliance with AS/NZS 4777 and CEC accreditation. Consult a licensed electrician in your jurisdiction.",
  },
  NZ: {
    professional:
      "Grid-connect installs must be done by an EWRB-registered electrical worker and certified with a Certificate of Compliance (CoC) under the Electricity (Safety) Regulations 2010 (AS/NZS 4777). Contact an EWRB-registered electrician.",
    diy:
      "DIY component prices below; you are responsible for compliance with AS/NZS 4777, and grid-connect work must be done by an EWRB-registered electrical worker and certified with a Certificate of Compliance (CoC) under the Electricity (Safety) Regulations 2010. Consult a licensed electrician in your jurisdiction.",
  },
  US: {
    professional:
      "Installations must comply with NEC Article 706 / 690 and UL 9540 listing for energy storage systems. Contact a licensed electrical contractor.",
    diy:
      "DIY component prices below; permit and inspection required. Consult a licensed electrician in your jurisdiction.",
  },
  GB: {
    professional:
      "Installations must comply with BS 7671 (18th Edition) and MCS for grid-connect. Contact an MCS-certified installer.",
    diy:
      "DIY component prices below; you are responsible for compliance with BS 7671 and DNO notification. Consult a licensed electrician in your jurisdiction.",
  },
  DE: {
    professional:
      "Installations must comply with VDE-AR-N 4100 / 4105. Contact a certified electrician (zertifizierter Elektriker).",
    diy:
      "DIY component prices below; you are responsible for compliance with VDE-AR-N 4100 / 4105. Consult a licensed electrician in your jurisdiction.",
  },
};

/**
 * Look up the compliance note for a country code and install path. Returns null
 * for unknown / null / empty input so the UI can fall back to a generic banner.
 *
 * Case-insensitive: callers may pass "au" or "AU"; both resolve to the AU entry.
 */
export function getComplianceNote(
  countryCode: string | null | undefined,
  installPath: InstallPath = "professional",
): string | null {
  if (!countryCode) return null;
  const cc = countryCode.toUpperCase();
  const entry = COMPLIANCE_BY_COUNTRY[cc];
  if (!entry) return null;
  return entry[installPath] ?? null;
}
