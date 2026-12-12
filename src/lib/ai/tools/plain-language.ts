/**
 * EBATT-955 (#3192): plain-language names for model-authored user-facing text.
 *
 * `suggestNextActions` takes free-text action labels from the model and stores
 * its result in the turn, so a label such as "Run analyzeProjectSpec with these
 * extracted params" names an internal tool to the user. The tool boundary
 * sanitises every label and the context line before returning, so the stored
 * output is already clean. The input vocabulary is held-input-model-facing.ts's
 * MISSING_INPUT_LABELS / missingInputLabel; this module reuses it and does not
 * re-list it. It carries no `server-only` import.
 */
import { missingInputLabel } from './held-input-model-facing';

interface ToolWords {
  /** Imperative form for "run/launch/start <tool> ...". */
  readonly action: string;
  /** Noun form for every other mention. */
  readonly noun: string;
}

/** Tools whose names the model can copy into a label, with their user-facing words. */
const TOOL_WORDS: ReadonlyMap<string, ToolWords> = new Map([
  ['analyzeProjectSpec', { action: 'analyse the project specification', noun: 'the project specification analysis' }],
  ['interpretProjectDocument', { action: 'interpret the project document', noun: 'the project document interpretation' }],
  ['listProjectDocuments', { action: 'list the project documents', noun: 'the project document list' }],
  ['recommendProjectBatteries', { action: 'find recommended batteries', noun: 'the battery recommendation' }],
  ['recommendBatteries', { action: 'find recommended batteries', noun: 'the battery recommendation' }],
  ['advancedBatterySearch', { action: 'search the battery catalogue', noun: 'the battery search' }],
  ['calculateIEEE485', { action: 'run the IEEE 485 sizing', noun: 'the IEEE 485 sizing' }],
  ['calculateH2Zones', { action: 'calculate the hydrogen zones', noun: 'the hydrogen zone calculation' }],
  ['designVentilationSystem', { action: 'design the ventilation system', noun: 'the ventilation design' }],
  ['designSubstationBattery', { action: 'design the substation battery', noun: 'the substation battery design' }],
  ['calculateShippingLogistics', { action: 'calculate the shipping logistics', noun: 'the shipping calculation' }],
  ['assessDesignRisk', { action: 'assess the design risk', noun: 'the design risk assessment' }],
  ['optimizeLayout', { action: 'optimise the room layout', noun: 'the room layout' }],
  ['optimizeMechanicalLayout', { action: 'optimise the cabinet layout', noun: 'the cabinet layout' }],
  ['generateQuoteRequest', { action: 'request a quote', noun: 'the quote request' }],
  ['compareQuoteResponses', { action: 'compare the quotes', noun: 'the quote comparison' }],
  ['generateInstallationDocs', { action: 'generate the installation documents', noun: 'the installation documents' }],
  ['generateContainerLoadingPlan', { action: 'generate the container loading plan', noun: 'the container loading plan' }],
  ['requestStructuredInput', { action: 'ask for the missing values', noun: 'the input form' }],
  ['applyExtractedLoads', { action: 'apply the load schedule', noun: 'the load schedule' }],
  ['checkActiveWorkflow', { action: 'check for an active workflow', noun: 'the workflow check' }],
  ['saveDeliverableToRegister', { action: 'save the document to the project', noun: 'saving the document' }],
  ['suggestNextActions', { action: 'suggest the next steps', noun: 'the next steps' }],
]);

/** Domain and unit words that look like identifiers but must survive unchanged. */
const SAFE_TOKENS: ReadonlySet<string> = new Set([
  'IEEE', 'H2', 'LiFePO4', 'NiCd', 'VRLA', 'VLA', 'eBatt', 'SoC', 'DoD', 'SoH',
  'kW', 'kWp', 'kWh', 'kVA', 'kvar', 'mA', 'mAh', 'mV', 'mW',
  'kHz', 'MHz', 'kPa', 'MPa', 'Pa',
]);

const BACKTICKED = /`([^`]+)`/g;
// Operator amendment 2 (SPEC "Operator amendments (binding)", 2026-12-11): no PascalCase
// alternative — it rewrote product names (`PowerSafe`, `EnerSys`, `EverExceed`). The camelCase
// alternative needs >= 2 lower-case letters before the first capital, so unit symbols (`kW`,
// `mAh`, `mV`) survive; the snake_case alternative is unchanged.
const IDENTIFIER_SOURCE =
  '(?:[a-z]{2,}[a-z0-9]*[A-Z][A-Za-z0-9]*|[a-z][a-z0-9]*(?:_[a-z0-9]+)+)';
const IDENTIFIER = new RegExp(`\\b${IDENTIFIER_SOURCE}\\b`, 'g');
const IDENTIFIER_ONE = new RegExp(`^${IDENTIFIER_SOURCE}$`);
const RUN_TOOL = /^(?:run|launch|start)\s+`?([A-Za-z][A-Za-z0-9]*)`?(?:\s+(.*))?$/i;
const EXTRACTED_PARAMS = /\b(these|the)?\s*(?:extracted\s+)?(?:params|parameters)\b/gi;

const capitalise = (text: string): string =>
  text.length === 0 ? text : text.charAt(0).toUpperCase() + text.slice(1);

const tidy = (text: string): string => text.replace(/\s+/g, ' ').trim();

/** User-facing words for one identifier token ("momentaryLoadWatts" -> "momentary load"). */
function wordsFor(token: string): string {
  return TOOL_WORDS.get(token)?.noun ?? missingInputLabel(token);
}

/** True for a token the sanitiser must not leave in a user-facing string. */
function isInternalToken(token: string): boolean {
  return !SAFE_TOKENS.has(token) && (TOOL_WORDS.has(token) || IDENTIFIER_ONE.test(token));
}

/** Replace every backticked or identifier-shaped token with its user-facing words. */
function sanitiseIdentifiers(text: string): string {
  const unbackticked = text.replace(BACKTICKED, (_match, inner: string) => {
    const token = inner.trim();
    return isInternalToken(token) ? wordsFor(token) : token;
  });
  return unbackticked.replace(IDENTIFIER, (token: string) =>
    SAFE_TOKENS.has(token) ? token : wordsFor(token));
}

/** Sanitise free text that stays inside a sentence; the first letter is unchanged. */
export function plainLanguageText(text: string): string {
  const trimmed = text.trim();
  const run = RUN_TOOL.exec(trimmed);
  const words = run ? TOOL_WORDS.get(run[1]!) : undefined;
  if (run && words) {
    const rest = sanitiseIdentifiers(
      (run[2] ?? '').replace(EXTRACTED_PARAMS, (_match, determiner: string | undefined) =>
        determiner ? `${determiner} values` : 'values'),
    );
    return tidy(capitalise(`${words.action} ${rest}`));
  }
  return tidy(sanitiseIdentifiers(trimmed));
}

/** A button label: sanitised, with its first letter capitalised. */
export function plainActionLabel(label: string): string {
  return capitalise(plainLanguageText(label));
}

/** True when `text` still names a tool, parameter or camelCase/snake_case identifier. */
export function hasInternalIdentifier(text: string): boolean {
  if (/`[^`]+`/.test(text)) return true;
  return (text.match(IDENTIFIER) ?? []).some((token) => !SAFE_TOKENS.has(token));
}
