/**
 * Chemistry-specific GHS/SDS hazmat content generators (EBATT-054 Sprint 2).
 * Static typed data for Safety Data Sheet 16-section GHS format.
 * Four chemistry branches: VRLA, LiFePO4, VLA, NiCd.
 */

import { mapChemistry } from './chemistry-helpers';

export interface HazardStatement {
  code: string;
  text: string;
}

export interface PrecautionaryStatement {
  code: string;
  text: string;
}

export interface FirstAidMeasure {
  route: string;
  instruction: string;
}

export interface FireFightingMeasure {
  item: string;
  detail: string;
}

export interface HandlingStorageContent {
  handling: string[];
  storage: string[];
}

export interface PhysicalProperty {
  property: string;
  value: string;
}

// ---------------------------------------------------------------------------
// Hazard Statements by Chemistry
// ---------------------------------------------------------------------------

function vrlaHazardStatements(): HazardStatement[] {
  return [
    { code: 'H314', text: 'Causes severe skin burns and eye damage (sulfuric acid electrolyte)' },
    { code: 'H290', text: 'May be corrosive to metals' },
    { code: 'H280', text: 'Contains gas under pressure (hydrogen evolved during charging)' },
    { code: 'H302', text: 'Harmful if swallowed (lead compounds)' },
    { code: 'H332', text: 'Harmful if inhaled (lead dust, acid mist)' },
    { code: 'H360', text: 'May damage fertility or the unborn child (lead)' },
    { code: 'H373', text: 'May cause damage to organs through prolonged exposure (lead)' },
  ];
}

function vlaHazardStatements(): HazardStatement[] {
  return [
    { code: 'H314', text: 'Causes severe skin burns and eye damage (sulfuric acid electrolyte — free liquid)' },
    { code: 'H290', text: 'May be corrosive to metals' },
    { code: 'H280', text: 'Contains gas under pressure (hydrogen evolved during charging — highest gassing rate)' },
    { code: 'H302', text: 'Harmful if swallowed (lead compounds)' },
    { code: 'H332', text: 'Harmful if inhaled (lead dust, acid mist)' },
    { code: 'H360', text: 'May damage fertility or the unborn child (lead)' },
    { code: 'H373', text: 'May cause damage to organs through prolonged exposure (lead)' },
    { code: 'H335', text: 'May cause respiratory irritation (acid fumes during equalization charge)' },
  ];
}

function lithiumHazardStatements(): HazardStatement[] {
  return [
    { code: 'H302', text: 'Harmful if swallowed (electrolyte contains lithium salts)' },
    { code: 'H314', text: 'Causes severe skin burns and eye damage (electrolyte)' },
    { code: 'H261', text: 'In contact with water releases flammable gases (lithium)' },
    { code: 'H412', text: 'Harmful to aquatic life with long lasting effects' },
    { code: 'H251', text: 'Self-heating; may catch fire (if damaged or defective)' },
  ];
}

function nicadHazardStatements(): HazardStatement[] {
  return [
    { code: 'H314', text: 'Causes severe skin burns and eye damage (potassium hydroxide electrolyte)' },
    { code: 'H290', text: 'May be corrosive to metals' },
    { code: 'H280', text: 'Contains gas under pressure (hydrogen evolved during charging)' },
    { code: 'H350', text: 'May cause cancer (cadmium — IARC Group 1)' },
    { code: 'H330', text: 'Fatal if inhaled (cadmium dust/fumes)' },
    { code: 'H341', text: 'Suspected of causing genetic defects (cadmium)' },
    { code: 'H372', text: 'Causes damage to organs through prolonged exposure (cadmium — kidneys, lungs)' },
    { code: 'H410', text: 'Very toxic to aquatic life with long lasting effects (cadmium)' },
  ];
}

// ---------------------------------------------------------------------------
// Precautionary Statements by Chemistry
// ---------------------------------------------------------------------------

function leadAcidPrecautionaryStatements(): PrecautionaryStatement[] {
  return [
    { code: 'P260', text: 'Do not breathe dust/fume/gas/mist/vapours/spray' },
    { code: 'P264', text: 'Wash hands thoroughly after handling' },
    { code: 'P280', text: 'Wear protective gloves/protective clothing/eye protection/face protection' },
    { code: 'P301+P330+P331', text: 'IF SWALLOWED: Rinse mouth. Do NOT induce vomiting' },
    { code: 'P303+P361+P353', text: 'IF ON SKIN: Remove/Take off immediately all contaminated clothing. Rinse skin with water' },
    { code: 'P305+P351+P338', text: 'IF IN EYES: Rinse cautiously with water for several minutes. Remove contact lenses if present' },
    { code: 'P310', text: 'Immediately call a POISON CENTER/doctor' },
    { code: 'P501', text: 'Dispose of contents/container in accordance with local/regional regulations' },
  ];
}

function lithiumPrecautionaryStatements(): PrecautionaryStatement[] {
  return [
    { code: 'P235', text: 'Keep cool' },
    { code: 'P280', text: 'Wear protective gloves/protective clothing/eye protection' },
    { code: 'P370+P378', text: 'In case of fire: Use dry chemical or CO2 for extinction — do NOT use water' },
    { code: 'P402+P404', text: 'Store in a dry place. Store in a closed container' },
    { code: 'P410', text: 'Protect from sunlight' },
    { code: 'P501', text: 'Dispose of contents/container in accordance with local/regional regulations' },
  ];
}

function nicadPrecautionaryStatements(): PrecautionaryStatement[] {
  return [
    { code: 'P260', text: 'Do not breathe dust/fume/gas/mist' },
    { code: 'P264', text: 'Wash hands thoroughly after handling' },
    { code: 'P270', text: 'Do not eat, drink or smoke when using this product' },
    { code: 'P280', text: 'Wear protective gloves/protective clothing/eye protection/face protection' },
    { code: 'P284', text: 'Wear respiratory protection (when handling damaged cells)' },
    { code: 'P301+P330+P331', text: 'IF SWALLOWED: Rinse mouth. Do NOT induce vomiting' },
    { code: 'P305+P351+P338', text: 'IF IN EYES: Rinse cautiously with water for several minutes' },
    { code: 'P310', text: 'Immediately call a POISON CENTER/doctor' },
    { code: 'P501', text: 'Dispose as hazardous waste — cadmium requires special handling' },
  ];
}

// ---------------------------------------------------------------------------
// First Aid Measures by Chemistry
// ---------------------------------------------------------------------------

function leadAcidFirstAid(): FirstAidMeasure[] {
  return [
    { route: 'Inhalation', instruction: 'Move to fresh air. If breathing is difficult, give oxygen. Seek medical attention for acid mist exposure.' },
    { route: 'Skin contact', instruction: 'Remove contaminated clothing. Flush skin with copious water for at least 15 minutes. For acid burns, do not neutralize — flush only. Seek medical attention.' },
    { route: 'Eye contact', instruction: 'Flush eyes with water for at least 15 minutes, lifting eyelids. Seek immediate medical attention.' },
    { route: 'Ingestion', instruction: 'Rinse mouth with water. Do NOT induce vomiting. Seek immediate medical attention. If conscious, give water or milk to drink.' },
  ];
}

function lithiumFirstAid(): FirstAidMeasure[] {
  return [
    { route: 'Inhalation', instruction: 'Move to fresh air. If exposed to fumes from thermal event, seek medical attention. Lithium battery fumes contain toxic fluorine compounds.' },
    { route: 'Skin contact', instruction: 'Remove contaminated clothing. Flush skin with water for at least 15 minutes. If electrolyte exposure, treat as chemical burn.' },
    { route: 'Eye contact', instruction: 'Flush eyes with water for at least 15 minutes. Seek immediate medical attention.' },
    { route: 'Ingestion', instruction: 'Do NOT induce vomiting. Seek immediate medical attention.' },
  ];
}

function nicadFirstAid(): FirstAidMeasure[] {
  return [
    { route: 'Inhalation', instruction: 'Move to fresh air. If exposed to cadmium dust/fumes, seek immediate medical attention. Cadmium inhalation can cause delayed pulmonary edema.' },
    { route: 'Skin contact', instruction: 'Remove contaminated clothing. Flush skin with water for at least 15 minutes. For KOH burns, flush copiously — do not neutralize with acid.' },
    { route: 'Eye contact', instruction: 'Flush eyes with water for at least 30 minutes (KOH is extremely damaging to eyes). Seek immediate medical attention.' },
    { route: 'Ingestion', instruction: 'Rinse mouth with water. Do NOT induce vomiting. Seek immediate medical attention.' },
  ];
}

// ---------------------------------------------------------------------------
// Fire Fighting Measures by Chemistry
// ---------------------------------------------------------------------------

function leadAcidFireFighting(): FireFightingMeasure[] {
  return [
    { item: 'Suitable extinguishing media', detail: 'CO2, dry chemical, foam. Water spray can be used to cool surrounding equipment.' },
    { item: 'Unsuitable extinguishing media', detail: 'None specifically excluded, but avoid directing water stream into acid electrolyte.' },
    { item: 'Specific hazards', detail: 'Hydrogen gas may accumulate in enclosed spaces — explosive when mixed with air at 4-75% concentration. Lead fumes may be released at elevated temperatures.' },
    { item: 'Protective equipment', detail: 'Full SCBA and acid-resistant protective clothing required for firefighting.' },
  ];
}

function lithiumFireFighting(): FireFightingMeasure[] {
  return [
    { item: 'Suitable extinguishing media', detail: 'Class D dry chemical, dry sand, CO2. Specialized lithium battery fire extinguisher recommended.' },
    { item: 'Unsuitable extinguishing media', detail: 'DO NOT USE WATER — lithium reacts violently with water producing flammable hydrogen gas.' },
    { item: 'Specific hazards', detail: 'Thermal runaway may occur. Toxic fumes including HF (hydrogen fluoride) may be released. Adjacent cells may ignite (thermal propagation). Fire may reignite after apparent extinguishment.' },
    { item: 'Protective equipment', detail: 'Full SCBA required. HF-rated protective clothing. Minimum 10m standoff distance if possible.' },
  ];
}

function nicadFireFighting(): FireFightingMeasure[] {
  return [
    { item: 'Suitable extinguishing media', detail: 'CO2, dry chemical, water spray. Water is acceptable for NiCd fires.' },
    { item: 'Unsuitable extinguishing media', detail: 'None specifically excluded.' },
    { item: 'Specific hazards', detail: 'Hydrogen gas produced during charging. Cadmium oxide fumes released at high temperatures — extremely toxic. KOH electrolyte is caustic.' },
    { item: 'Protective equipment', detail: 'Full SCBA required due to cadmium fume risk. Alkali-resistant protective clothing.' },
  ];
}

// ---------------------------------------------------------------------------
// Handling & Storage by Chemistry
// ---------------------------------------------------------------------------

function leadAcidHandlingStorage(): HandlingStorageContent {
  return {
    handling: [
      'Keep upright at all times to prevent electrolyte spillage (VLA) or valve damage (VRLA)',
      'Use insulated tools to prevent short circuits',
      'Remove metallic jewelry before handling',
      'Provide adequate ventilation — hydrogen gas is produced during charging',
      'Wash hands after handling — lead is toxic',
      'Keep away from flames, sparks, and ignition sources',
    ],
    storage: [
      'Store in a cool, dry, well-ventilated area',
      'Maintain temperature between 10-30°C for optimal shelf life',
      'Store on insulating surface — do not store directly on metal shelving',
      'Keep terminals protected to prevent short circuits during storage',
      'Apply freshening charge every 3 months during extended storage',
      'Store away from incompatible materials: oxidizers, alkalies, combustibles',
    ],
  };
}

function lithiumHandlingStorage(): HandlingStorageContent {
  return {
    handling: [
      'Do not short circuit terminals — risk of fire and thermal runaway',
      'Do not puncture, crush, or mechanically damage cells',
      'Use insulated tools to prevent short circuits',
      'Remove metallic jewelry before handling',
      'Handle with care — damaged cells may undergo thermal runaway',
      'Ensure BMS is functional before connecting to load or charger',
    ],
    storage: [
      'Store at 40-60% state of charge for long-term storage',
      'Maintain temperature between 15-25°C (never exceed 45°C)',
      'Store in fireproof or fire-resistant storage area',
      'Separate from combustible materials by minimum 2.5m',
      'Keep away from water and moisture sources',
      'Check state of charge every 6 months during extended storage',
    ],
  };
}

function nicadHandlingStorage(): HandlingStorageContent {
  return {
    handling: [
      'Keep upright for vented cells to prevent KOH electrolyte spillage',
      'Use insulated tools to prevent short circuits',
      'Remove metallic jewelry before handling',
      'Wear alkali-resistant PPE — KOH causes severe chemical burns',
      'Provide adequate ventilation — hydrogen gas is produced during charging',
      'Wash hands thoroughly after handling — cadmium is toxic',
    ],
    storage: [
      'Store in a cool, dry, well-ventilated area',
      'Maintain temperature between 0-35°C (NiCd has wide temperature tolerance)',
      'Store on insulating surface',
      'Keep terminals protected to prevent short circuits',
      'Apply freshening charge every 6 months during extended storage',
      'Dispose of according to hazardous waste regulations (cadmium)',
    ],
  };
}

// ---------------------------------------------------------------------------
// Physical Properties by Chemistry
// ---------------------------------------------------------------------------

function leadAcidPhysicalProperties(): PhysicalProperty[] {
  return [
    { property: 'Appearance', value: 'Sealed (VRLA) or open (VLA) rectangular cells with lead terminals' },
    { property: 'Electrolyte', value: 'Sulfuric acid (H₂SO₄), specific gravity 1.215-1.300 at 25°C' },
    { property: 'pH', value: '< 1 (strongly acidic)' },
    { property: 'Boiling point', value: '110°C (electrolyte)' },
    { property: 'Flashpoint', value: 'Not applicable (non-flammable), but hydrogen gas is flammable' },
    { property: 'Solubility', value: 'Electrolyte miscible with water — exothermic reaction' },
    { property: 'Active materials', value: 'Lead (Pb), lead dioxide (PbO₂), sulfuric acid (H₂SO₄)' },
  ];
}

function lithiumPhysicalProperties(): PhysicalProperty[] {
  return [
    { property: 'Appearance', value: 'Sealed prismatic or cylindrical cells in metal or polymer casing' },
    { property: 'Electrolyte', value: 'Organic solvent with lithium salt (LiPF₆) — sealed, non-accessible' },
    { property: 'Cathode material', value: 'Lithium iron phosphate (LiFePO₄)' },
    { property: 'Anode material', value: 'Graphite' },
    { property: 'Nominal voltage', value: '3.2V per cell' },
    { property: 'Flashpoint', value: 'Electrolyte solvent: ~30°C (sealed, no exposure under normal use)' },
    { property: 'Thermal runaway onset', value: '> 270°C (LiFePO₄ is most thermally stable lithium chemistry)' },
  ];
}

function nicadPhysicalProperties(): PhysicalProperty[] {
  return [
    { property: 'Appearance', value: 'Sealed or vented rectangular cells with nickel-plated steel terminals' },
    { property: 'Electrolyte', value: 'Potassium hydroxide (KOH), specific gravity 1.160-1.190 at 25°C' },
    { property: 'pH', value: '> 14 (strongly alkaline)' },
    { property: 'Boiling point', value: '138°C (electrolyte)' },
    { property: 'Flashpoint', value: 'Not applicable (non-flammable), but hydrogen gas is flammable' },
    { property: 'Solubility', value: 'Electrolyte miscible with water — exothermic reaction' },
    { property: 'Active materials', value: 'Nickel hydroxide (NiOOH), cadmium (Cd), potassium hydroxide (KOH)' },
  ];
}

// ---------------------------------------------------------------------------
// Disposal Info by Chemistry
// ---------------------------------------------------------------------------

function leadAcidDisposal(): string[] {
  return [
    'Lead-acid batteries are classified as hazardous waste (EPA Universal Waste Rule in US)',
    'Must be recycled through licensed lead-acid battery recycler',
    'Do not dispose of in municipal waste or landfill',
    'Electrolyte must be neutralized before disposal or sent to licensed treatment facility',
    'Lead recycling rate exceeds 99% — most recycled consumer product',
    'Transport to recycler must comply with DOT/ADR hazardous waste regulations',
  ];
}

function lithiumDisposal(): string[] {
  return [
    'Lithium batteries must be disposed of as electronic waste or hazardous waste',
    'Do not dispose of in municipal waste, landfill, or incinerate',
    'Fully discharge to below 1V per cell before packaging for disposal (reduce fire risk)',
    'Tape exposed terminals to prevent short circuits during transport to recycler',
    'Contact licensed lithium battery recycler for collection',
    'Damaged or swollen cells require special packaging per DOT/IATA dangerous goods regulations',
    'EU Battery Directive 2006/66/EC requires producer take-back',
  ];
}

function nicadDisposal(): string[] {
  return [
    'NiCd batteries are classified as hazardous waste due to cadmium content',
    'MUST be recycled — cadmium is a priority pollutant (EPA) and IARC Group 1 carcinogen',
    'Do not dispose of in municipal waste or landfill under any circumstances',
    'EU Battery Directive 2006/66/EC specifically restricts NiCd batteries — producer take-back required',
    'Transport to recycler must comply with DOT/ADR hazardous waste regulations',
    'KOH electrolyte must be neutralized with boric acid before disposal or sent to licensed facility',
    'Cadmium recovery rate target: > 75% per EU requirements',
  ];
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/** Get GHS hazard statements for a chemistry. */
export function getHazardStatements(chemistry: string): HazardStatement[] {
  const mapped = mapChemistry(chemistry);
  switch (mapped) {
    case 'lithium': return lithiumHazardStatements();
    case 'vla': return vlaHazardStatements();
    case 'nicad': return nicadHazardStatements();
    default: return vrlaHazardStatements();
  }
}

/** Get GHS precautionary statements for a chemistry. */
export function getPrecautionaryStatements(chemistry: string): PrecautionaryStatement[] {
  const mapped = mapChemistry(chemistry);
  switch (mapped) {
    case 'lithium': return lithiumPrecautionaryStatements();
    case 'nicad': return nicadPrecautionaryStatements();
    default: return leadAcidPrecautionaryStatements(); // VRLA and VLA share precautionary statements
  }
}

/** Get chemistry-specific first aid measures. */
export function getFirstAidMeasures(chemistry: string): FirstAidMeasure[] {
  const mapped = mapChemistry(chemistry);
  switch (mapped) {
    case 'lithium': return lithiumFirstAid();
    case 'nicad': return nicadFirstAid();
    default: return leadAcidFirstAid(); // VRLA and VLA share first aid
  }
}

/** Get chemistry-specific fire fighting measures. */
export function getFireFightingMeasures(chemistry: string): FireFightingMeasure[] {
  const mapped = mapChemistry(chemistry);
  switch (mapped) {
    case 'lithium': return lithiumFireFighting();
    case 'nicad': return nicadFireFighting();
    default: return leadAcidFireFighting(); // VRLA and VLA share fire fighting
  }
}

/** Get chemistry-specific handling and storage guidance. */
export function getHandlingStorage(chemistry: string): HandlingStorageContent {
  const mapped = mapChemistry(chemistry);
  switch (mapped) {
    case 'lithium': return lithiumHandlingStorage();
    case 'nicad': return nicadHandlingStorage();
    default: return leadAcidHandlingStorage(); // VRLA and VLA share handling/storage
  }
}

/** Get chemistry-specific physical properties. */
export function getPhysicalProperties(chemistry: string): PhysicalProperty[] {
  const mapped = mapChemistry(chemistry);
  switch (mapped) {
    case 'lithium': return lithiumPhysicalProperties();
    case 'nicad': return nicadPhysicalProperties();
    default: return leadAcidPhysicalProperties(); // VRLA and VLA share physical properties
  }
}

/** Get chemistry-specific disposal requirements. */
export function getDisposalInfo(chemistry: string): string[] {
  const mapped = mapChemistry(chemistry);
  switch (mapped) {
    case 'lithium': return lithiumDisposal();
    case 'nicad': return nicadDisposal();
    default: return leadAcidDisposal(); // VRLA and VLA share disposal
  }
}
