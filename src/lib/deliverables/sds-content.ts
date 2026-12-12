/**
 * GHS Safety Data Sheet (SDS) 16-section content generator (EBATT-054 Sprint 2).
 * Extracted from shipping-content.ts to comply with the 300-line quality gate.
 * Generates template SDS content per chemistry (VRLA, VLA, LiFePO4, NiCd).
 */

import { mapChemistry } from './chemistry-helpers';
import {
  getHazardStatements,
  getPrecautionaryStatements,
  getFirstAidMeasures,
  getFireFightingMeasures,
  getHandlingStorage,
  getPhysicalProperties,
  getDisposalInfo,
} from './hazmat-content';

// ---------------------------------------------------------------------------
// Interfaces
// ---------------------------------------------------------------------------

export interface SDSSection {
  number: number;
  title: string;
  content: string[];
}

export interface SDSContent {
  sections: SDSSection[];
  disclaimer: string;
}

// ---------------------------------------------------------------------------
// Chemistry display helpers
// ---------------------------------------------------------------------------

/** Map chemistry to display name. */
function chemistryDisplayName(mapped: string): string {
  switch (mapped) {
    case 'vrla': return 'VRLA (Valve-Regulated Lead-Acid)';
    case 'vla': return 'VLA (Vented Lead-Acid / Flooded)';
    case 'lithium': return 'LiFePO4 (Lithium Iron Phosphate)';
    case 'nicad': return 'NiCd (Nickel-Cadmium)';
    default: return 'VRLA (Valve-Regulated Lead-Acid)';
  }
}

/** Derive HS code from chemistry (WCO HS 2022 heading 8507). */
function deriveHsCode(mapped: string): string {
  switch (mapped) {
    case 'lithium': return '8507.60';
    case 'nicad': return '8507.30';
    default: return '8507.20'; // VRLA, VLA — stationary lead-acid: HS 8507.20 "other lead-acid accumulators" (WCO HS 2022)
  }
}

// All supported battery chemistries carry the GHS 'Danger' signal word:
// lead-acid (corrosive), LiFePO4 (self-heating risk), NiCd (cadmium — fatal if inhaled).
const GHS_SIGNAL_WORD = 'Danger';

// ---------------------------------------------------------------------------
// Main SDS generator
// ---------------------------------------------------------------------------

/** Generate 16-section GHS Safety Data Sheet content for a chemistry. */
export function getSDSContent(chemistry: string): SDSContent {
  const mapped = mapChemistry(chemistry);
  const displayName = chemistryDisplayName(mapped);
  const hsCode = deriveHsCode(mapped);

  const hazardStmts = getHazardStatements(chemistry);
  const precautionStmts = getPrecautionaryStatements(chemistry);
  const firstAid = getFirstAidMeasures(chemistry);
  const fireFighting = getFireFightingMeasures(chemistry);
  const handlingStorage = getHandlingStorage(chemistry);
  const physicalProps = getPhysicalProperties(chemistry);
  const disposal = getDisposalInfo(chemistry);

  const sections: SDSSection[] = [
    {
      number: 1,
      title: 'Identification',
      content: [
        `Product: ${displayName} Battery`,
        `HS Code: ${hsCode}`,
        'Intended use: Stationary energy storage for UPS, telecommunications, and utility applications',
        'Manufacturer: [See commercial invoice — manufacturer details to be completed]',
        'Emergency telephone: [To be completed by manufacturer]',
      ],
    },
    {
      number: 2,
      title: 'Hazard Identification',
      content: [
        `GHS Classification: ${hazardStmts.map(h => h.code).join(', ')}`,
        `Signal Word: ${GHS_SIGNAL_WORD}`,
        '',
        'Hazard Statements:',
        ...hazardStmts.map(h => `  ${h.code}: ${h.text}`),
        '',
        'Precautionary Statements:',
        ...precautionStmts.map(p => `  ${p.code}: ${p.text}`),
      ],
    },
    {
      number: 3,
      title: 'Composition / Information on Ingredients',
      content: getCompositionContent(mapped),
    },
    {
      number: 4,
      title: 'First-Aid Measures',
      content: firstAid.map(f => `${f.route}: ${f.instruction}`),
    },
    {
      number: 5,
      title: 'Fire-Fighting Measures',
      content: fireFighting.map(f => `${f.item}: ${f.detail}`),
    },
    {
      number: 6,
      title: 'Accidental Release Measures',
      content: getAccidentalReleaseContent(mapped),
    },
    {
      number: 7,
      title: 'Handling and Storage',
      content: [
        'Handling:',
        ...handlingStorage.handling.map(h => `  - ${h}`),
        '',
        'Storage:',
        ...handlingStorage.storage.map(s => `  - ${s}`),
      ],
    },
    {
      number: 8,
      title: 'Exposure Controls / Personal Protection',
      content: getExposureControlsContent(mapped),
    },
    {
      number: 9,
      title: 'Physical and Chemical Properties',
      content: physicalProps.map(p => `${p.property}: ${p.value}`),
    },
    {
      number: 10,
      title: 'Stability and Reactivity',
      content: getStabilityContent(mapped),
    },
    {
      number: 11,
      title: 'Toxicological Information',
      content: getToxicologyContent(mapped),
    },
    {
      number: 12,
      title: 'Ecological Information',
      content: getEcologyContent(mapped),
    },
    {
      number: 13,
      title: 'Disposal Considerations',
      content: disposal,
    },
    {
      number: 14,
      title: 'Transport Information',
      content: getTransportContent(mapped),
    },
    {
      number: 15,
      title: 'Regulatory Information',
      content: getRegulatoryContent(mapped),
    },
    {
      number: 16,
      title: 'Other Information',
      content: [
        'This SDS is a TEMPLATE generated from project engineering data.',
        'It is NOT a manufacturer-certified Safety Data Sheet.',
        'Use the official SDS provided by the battery manufacturer for regulatory compliance.',
        `Revision date: ${new Date().toISOString().split('T')[0]}`,
        'Version: Template 1.0',
      ],
    },
  ];

  return {
    sections,
    disclaimer: 'TEMPLATE — NOT A MANUFACTURER-CERTIFIED SDS. Generated from project data for reference purposes. Use manufacturer\'s official SDS for regulatory compliance.',
  };
}

// ---------------------------------------------------------------------------
// SDS section content helpers
// ---------------------------------------------------------------------------

function getCompositionContent(mapped: string): string[] {
  switch (mapped) {
    case 'lithium':
      return [
        'Lithium iron phosphate (LiFePO₄) cathode: 25-35% by weight',
        'Graphite anode: 15-20% by weight',
        'Organic electrolyte with LiPF₆ salt: 10-15% by weight',
        'Copper/aluminum current collectors: 10-15% by weight',
        'Steel or aluminum casing: 20-30% by weight',
        'Polymer separator: 3-5% by weight',
      ];
    case 'nicad':
      return [
        'Nickel hydroxide (NiOOH) positive electrode: 20-30% by weight',
        'Cadmium (Cd) negative electrode: 15-25% by weight — CAS 7440-43-9 (IARC Group 1 carcinogen)',
        'Potassium hydroxide (KOH) electrolyte: 20-30% by weight — CAS 1310-58-3',
        'Steel casing: 15-25% by weight',
        'Separator material: 3-5% by weight',
      ];
    default: // VRLA, VLA
      return [
        'Lead (Pb) negative electrode: 25-35% by weight — CAS 7439-92-1',
        'Lead dioxide (PbO₂) positive electrode: 25-35% by weight — CAS 1309-60-0',
        'Sulfuric acid (H₂SO₄) electrolyte: 10-25% by weight — CAS 7664-93-9',
        mapped === 'vla'
          ? 'Electrolyte is free liquid (flooded design)'
          : 'Electrolyte is immobilized in glass mat (AGM) or gel',
        'Polypropylene or ABS casing: 5-10% by weight',
        'Antimony or calcium alloy grid: included in lead percentage',
      ];
  }
}

function getAccidentalReleaseContent(mapped: string): string[] {
  switch (mapped) {
    case 'lithium':
      return [
        'If cell is damaged and leaking: evacuate area, ventilate',
        'Do not touch leaking electrolyte — causes severe burns',
        'Absorb spilled electrolyte with inert absorbent (vermiculite, dry sand)',
        'If thermal event occurs: do not attempt to extinguish small single-cell fires — let burn in controlled area',
        'Collect damaged cells in non-conductive container',
        'Dispose as hazardous waste',
      ];
    case 'nicad':
      return [
        'Contain KOH electrolyte spill — alkaline, causes severe burns',
        'Neutralize with boric acid solution (not vinegar or other acids)',
        'Absorb with inert absorbent material',
        'WARNING: Cadmium contamination — do not wash spill into drains',
        'Collect all contaminated material as hazardous waste',
        'Ventilate area if hydrogen gas is present',
      ];
    default: // VRLA, VLA
      return [
        'Contain sulfuric acid spill — corrosive, causes severe burns',
        'Neutralize with sodium bicarbonate (baking soda) or lime',
        'Absorb with inert absorbent material',
        'Do not wash acid into drains or waterways',
        'Lead is a toxic heavy metal — collect all contaminated material',
        'Ventilate area if hydrogen gas is present',
        'Report spills per facility and local regulatory procedures',
      ];
  }
}

function getExposureControlsContent(mapped: string): string[] {
  const common = [
    'Engineering controls: Adequate ventilation in battery room',
    'Eye protection: Chemical splash safety goggles',
  ];
  switch (mapped) {
    case 'lithium':
      return [
        ...common,
        'Hand protection: Class 0 insulated rubber gloves for high-voltage DC work',
        'Body protection: Flame-resistant clothing when working with large battery banks',
        'Respiratory protection: Not required under normal use; full-face respirator if thermal event occurs',
        'OEL: Not applicable under normal sealed conditions',
      ];
    case 'nicad':
      return [
        ...common,
        'Hand protection: Alkali-resistant gloves (neoprene or nitrile)',
        'Body protection: Alkali-resistant apron or coveralls',
        'Respiratory protection: P100 particulate respirator when handling damaged cells (cadmium dust)',
        'OEL — Cadmium: TWA 0.005 mg/m³ (OSHA PEL), 0.002 mg/m³ (ACGIH TLV)',
        'OEL — KOH: Ceiling 2 mg/m³ (OSHA/ACGIH)',
        'Biological monitoring: Urinary cadmium and blood cadmium for workers with regular exposure',
      ];
    default: // VRLA, VLA
      return [
        ...common,
        'Hand protection: Acid-resistant gloves (neoprene, PVC, or rubber)',
        'Body protection: Acid-resistant apron',
        'Respiratory protection: Acid mist respirator if electrolyte is exposed or during equalization charge',
        'OEL — Lead: TWA 0.05 mg/m³ (OSHA PEL), 0.05 mg/m³ (ACGIH TLV)',
        'OEL — H₂SO₄: TWA 0.2 mg/m³ (ACGIH TLV)',
        'Biological monitoring: Blood lead level for workers with regular exposure',
      ];
  }
}

function getStabilityContent(mapped: string): string[] {
  const common = [
    'Conditions to avoid: Short circuit, overcharge, mechanical damage, extreme temperatures',
  ];
  switch (mapped) {
    case 'lithium':
      return [
        'Stable under normal conditions of use and storage',
        ...common,
        'Thermal stability: LiFePO₄ is the most thermally stable lithium chemistry (onset > 270°C)',
        'Incompatible materials: Water (reacts with lithium), strong oxidizers',
        'Hazardous decomposition products: HF (hydrogen fluoride), CO, CO₂, lithium oxides',
      ];
    case 'nicad':
      return [
        'Stable under normal conditions of use and storage',
        ...common,
        'Incompatible materials: Strong acids (react with KOH), strong oxidizers',
        'Hazardous decomposition products: Cadmium oxide fumes (extremely toxic), KOH aerosol, hydrogen gas',
      ];
    default:
      return [
        'Stable under normal conditions of use and storage',
        ...common,
        'Incompatible materials: Strong bases, combustible materials, reducing agents',
        'Hazardous decomposition products: Sulfuric acid mist, lead fumes, hydrogen gas',
        'Hydrogen gas evolution: 4-75% concentration in air is explosive',
      ];
  }
}

function getToxicologyContent(mapped: string): string[] {
  switch (mapped) {
    case 'lithium':
      return [
        'Intact cells: No toxicological hazard under normal use',
        'Damaged cells — electrolyte: Causes severe skin burns and eye damage',
        'Thermal event fumes: Contain HF (hydrogen fluoride) — acutely toxic',
        'Chronic effects: Not applicable under normal sealed conditions',
      ];
    case 'nicad':
      return [
        'Cadmium: IARC Group 1 human carcinogen',
        'Cadmium inhalation: LC50 (rat, 4h) = 25 mg/m³ — fatal if inhaled',
        'Cadmium chronic: Kidney damage (proteinuria), lung damage (emphysema), bone effects (osteoporosis)',
        'KOH: Causes severe skin burns and serious eye damage',
        'KOH oral LD50 (rat): 365 mg/kg',
      ];
    default:
      return [
        'Lead: Toxic to reproduction, may cause damage to nervous system, kidneys, blood',
        'Lead oral LD50 (rat): 450 mg/kg (as PbO₂)',
        'H₂SO₄: Causes severe skin burns and serious eye damage',
        'H₂SO₄ inhalation: LC50 (rat, 4h) = 510 mg/m³',
        'Chronic lead exposure: Anemia, neuropathy, nephropathy, reproductive toxicity',
      ];
  }
}

function getEcologyContent(mapped: string): string[] {
  switch (mapped) {
    case 'lithium':
      return [
        'Aquatic toxicity: Harmful to aquatic organisms (electrolyte)',
        'Persistence: Battery materials persist in the environment',
        'Bioaccumulation: Low potential for intact cells',
        'Do not allow damaged cells or electrolyte to enter waterways',
      ];
    case 'nicad':
      return [
        'Cadmium: Very toxic to aquatic life with long lasting effects (H410)',
        'Cadmium bioaccumulates in aquatic organisms and soil',
        'KOH: Harmful to aquatic organisms at elevated pH',
        'CRITICAL: Do not allow cadmium or KOH to enter waterways or soil',
        'Cadmium is a priority pollutant under the Clean Water Act',
      ];
    default:
      return [
        'Lead: Toxic to aquatic organisms, bioaccumulates in sediments',
        'H₂SO₄: Harmful to aquatic organisms — lowers pH',
        'Lead is a priority pollutant under the Clean Water Act',
        'Do not allow electrolyte or lead materials to enter waterways or soil',
      ];
  }
}

function getTransportContent(mapped: string): string[] {
  const hsCode = deriveHsCode(mapped);
  switch (mapped) {
    case 'lithium':
      return [
        'UN Number: UN3480 (standalone) / UN3481 (packed/contained with equipment)',
        'Proper Shipping Name: Lithium ion batteries',
        'Hazard Class: 9 (Miscellaneous dangerous goods)',
        'Packing Group: None',
        `HS Code: ${hsCode}`,
        'IMDG: Class 9, segregation from sources of heat',
        'IATA: Section II (≤100Wh) or Section IB/IA — packing instruction PI965/PI966/PI967',
        'ADR/RID: Class 9, Special Provision 188/230/310/636',
        'UN 38.3 test certification required',
      ];
    case 'nicad':
      return [
        'UN Number: UN2795',
        'Proper Shipping Name: Batteries, wet, filled with alkali',
        'Hazard Class: 8 (Corrosive)',
        'Packing Group: III',
        `HS Code: ${hsCode}`,
        'IMDG: Class 8, Packing Group III',
        'IATA: Packing instruction PI870 (non-spillable) or forbidden (spillable/vented)',
        'ADR/RID: Class 8, Packing Group III',
      ];
    default:
      return [
        mapped === 'vrla' ? 'UN Number: UN2800' : 'UN Number: UN2794',
        mapped === 'vrla'
          ? 'Proper Shipping Name: Batteries, wet, non-spillable'
          : 'Proper Shipping Name: Batteries, wet, filled with acid',
        'Hazard Class: 8 (Corrosive)',
        'Packing Group: III',
        `HS Code: ${hsCode}`,
        'IMDG: Class 8, Packing Group III',
        mapped === 'vrla'
          ? 'IATA: Packing instruction PI872 (non-spillable) — exempt if compliant with Special Provision A67'
          : 'IATA: Packing instruction PI870 — restricted on passenger aircraft',
        'ADR/RID: Class 8, Packing Group III',
      ];
  }
}

function getRegulatoryContent(mapped: string): string[] {
  const common = [
    'EU: Battery Directive 2006/66/EC — producer responsibility, collection, recycling',
    'EU: REACH Regulation (EC) No 1907/2006 — registration of chemical substances',
    'US: DOT 49 CFR — packaging, marking, labelling requirements for transport',
  ];
  switch (mapped) {
    case 'lithium':
      return [
        ...common,
        'UN: Recommendations on the Transport of Dangerous Goods — Class 9',
        'UN 38.3: Mandatory testing and certification before transport',
        'US: CPSC battery safety standards',
        'IEC 62619: Safety requirements for secondary lithium cells in industrial applications',
      ];
    case 'nicad':
      return [
        ...common,
        'UN: Recommendations on the Transport of Dangerous Goods — Class 8',
        'EU: Directive 2011/65/EU (RoHS) — cadmium restricted, exemptions for industrial batteries',
        'EU: Regulation (EC) No 1272/2008 (CLP) — cadmium classified as carcinogen Cat 1B',
        'US: OSHA Lead/Cadmium standards (29 CFR 1910.1025/1910.1027)',
        'US: RCRA hazardous waste (cadmium — D006)',
      ];
    default:
      return [
        ...common,
        'UN: Recommendations on the Transport of Dangerous Goods — Class 8',
        'US: OSHA Lead standards (29 CFR 1910.1025)',
        'US: EPA Universal Waste Rule (40 CFR 273) — simplified lead-acid battery management',
        'US: RCRA hazardous waste (lead — D008)',
      ];
  }
}
