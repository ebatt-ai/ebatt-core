/**
 * EBATT-944 §8.A runtime acceptance, browser-free and same-origin.
 *
 * WHAT IT PROVES. On a real Workers preview the Quick Design wizard sizes its
 * three batteries with CYC-1 through the public `POST /api/v1/hybrid/quick-design`
 * route, and the browser path freezes that bank into the simulation body:
 *
 *   944a  the fixed telecom/medium/12/balanced body → 200, three batteries, each
 *         methodVersion CYC-1, standard AS/NZS 4509.2:2010, batteryKWh equal to
 *         installedAh × systemVoltage / 1000, shares 0.4/0.5/0.6, a design-margin
 *         sentence on every battery.
 *   944b  a POST to /api/v1/calculate/raps with the independently rebuilt balanced
 *         body (24 steps scaled by 0.5, daysOfAutonomy 1) reports exactly the
 *         balanced quick-design installedAh.
 *   944c  an unknown application id → 400 validation_error with the exact preset
 *         message and no result.
 *   944d  installedAh strictly increases economy → balanced → premium.
 *   944e  the response names the imported RAPS_METHOD_VERSION / RAPS_STANDARD.
 *   944f  generateQuickDesignScenarios(input, fetchedBatteries) — the same call
 *         the browser makes — yields three scenarios whose
 *         estimateBatteryCapacityKWh equals the CYC-1 batteryKWh.
 *   944g  each route battery carries the exact no-design-margin sentence.
 *
 * The probe never imports `cyc-battery.ts` (it is server-only); it rebuilds the
 * balanced body from the client-safe basis and `selectVoltage`. 944b needs the
 * D1-backed RAPS route; the other legs need only the app. No SQL, no git.
 *
 * Usage:
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-raps-hybrid.ts
 *   BASE_URL=https://ebatt.ai npx tsx scripts/verify-raps-hybrid.ts
 */
import { createProbe, errorText, type LegVerdict } from './lib/probe-kit';
import { probeFetch } from './lib/probe-fetch';
import { buildScenarioBases } from '../src/lib/hybrid-calculator/auto-sizer/scenario-bases';
import { generateQuickDesignScenarios } from '../src/lib/hybrid-calculator/auto-sizer/auto-sizer';
import { selectVoltage } from '../src/lib/hybrid-calculator/auto-sizer/sizing-rules';
import { estimateBatteryCapacityKWh } from '../src/lib/hybrid-calculator/cost-model/component-costs';
import {
  RAPS_METHOD_VERSION,
  RAPS_STANDARD,
} from '../src/lib/calculations/shared/raps-types';
import { RAPS_DEFAULTS } from '../src/lib/calculations/shared/raps-defaults';
import type {
  QuickDesignBatterySizing,
  QuickDesignInput,
} from '../src/lib/hybrid-calculator/auto-sizer/types';

const BASE_URL = (process.env.BASE_URL ?? 'http://localhost:8788').replace(/\/$/, '');
const QUICK_DESIGN_URL = `${BASE_URL}/api/v1/hybrid/quick-design`;
const RAPS_URL = `${BASE_URL}/api/v1/calculate/raps`;
const DESIGN_MARGIN_NOTE =
  'No design margin applied (ADR-078: none by default; enter designMargin to add one).';

const INPUT: QuickDesignInput = {
  applicationId: 'telecom',
  size: 'medium',
  location: { latitude: -1.29, longitude: 36.82, country: 'KE' },
  autonomyHours: 12,
  budgetPreference: 'balanced',
};

interface BatteryProjection {
  methodVersion?: string;
  standard?: string;
  designTemperatureC?: number;
  systemVoltage?: number;
  installedAh?: number;
  batteryKWh?: number;
  nBatt?: number;
  socMin?: number;
  batteryShare?: number;
  designMarginNote?: string | null;
}

interface Envelope<T> {
  success?: boolean;
  result?: T;
  error?: { type?: string; message?: string };
  metadata?: { standard?: string };
}

interface QuickDesignResult {
  batteries?: BatteryProjection[];
}

interface RapsResult {
  installedAh?: number;
}

interface Reply<T> {
  status: number;
  body: Envelope<T> | null;
}

const probe = createProbe('EBATT-944 §8.A Quick Design CYC-1 wiring');

async function post<T>(
  url: string,
  body: unknown,
  label: string,
): Promise<Reply<T>> {
  const res = await probeFetch(
    url,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    },
    { retries: 0, label },
  );
  let parsed: Envelope<T> | null = null;
  try {
    parsed = JSON.parse(res.text) as Envelope<T>;
  } catch {
    parsed = null;
  }
  return { status: res.status, body: parsed };
}

/** The balanced basis, rebuilt independently of the route (no server-only import). */
function balancedCycBody(): Record<string, unknown> {
  const { bases } = buildScenarioBases(INPUT);
  const basis = bases[1]; // SCENARIO_ORDER: economy, balanced, premium
  const share = (basis.autonomyHours * basis.autonomyFraction) / 24;
  const dailyLoad = basis.scaledSummerLoads
    .map((kw, hour) => ({
      startMinute: hour * 60,
      endMinute: (hour + 1) * 60,
      watts: kw * 1000 * Math.min(share, 1),
    }))
    .filter((step) => step.watts > 0);
  return {
    chemistry: 'lithium',
    systemVoltage: selectVoltage(basis.peakLoadKW),
    temperature: basis.designTemperatureC,
    dailyLoad,
    daysOfAutonomy: Math.max(share, 1),
    dailyDepthOfDischargeLimit: RAPS_DEFAULTS.lithiumUsableFraction,
    lithium: { cellChemistry: 'LFP' },
  };
}

/** One quick-design POST, cached so later legs reuse the same response. */
let quickDesignReply: Reply<QuickDesignResult> | null = null;
async function fetchedQuickDesign(): Promise<Reply<QuickDesignResult>> {
  if (quickDesignReply === null) {
    quickDesignReply = await post<QuickDesignResult>(
      QUICK_DESIGN_URL,
      INPUT,
      'EBATT-944 POST hybrid/quick-design',
    );
  }
  return quickDesignReply;
}

/** The three route batteries, or a FAIL reason. */
async function batteriesOf(): Promise<BatteryProjection[] | string> {
  const reply = await fetchedQuickDesign();
  if (reply.status !== 200) return `status ${reply.status}`;
  if (reply.body === null) return 'body is not JSON';
  if (reply.body.success !== true) return `success ${String(reply.body.success)}`;
  const batteries = reply.body.result?.batteries;
  if (!Array.isArray(batteries) || batteries.length !== 3) {
    return `batteries length ${batteries?.length ?? 'missing'} (want 3)`;
  }
  return batteries;
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-944 Quick Design CYC-1 wiring against ${BASE_URL}`);

  await probe.leg('944a', async (): Promise<LegVerdict> => {
    const batteries = await batteriesOf();
    if (typeof batteries === 'string') return batteries;
    for (const [index, battery] of batteries.entries()) {
      if (battery.methodVersion !== 'CYC-1') {
        return `battery ${index} methodVersion ${JSON.stringify(battery.methodVersion)} (want CYC-1)`;
      }
      if (battery.standard !== 'AS/NZS 4509.2:2010') {
        return `battery ${index} standard ${JSON.stringify(battery.standard)} (want AS/NZS 4509.2:2010)`;
      }
      const expectedKWh = (Number(battery.installedAh) * Number(battery.systemVoltage)) / 1000;
      if (Math.abs(Number(battery.batteryKWh) - expectedKWh) > 1e-9) {
        return `battery ${index} batteryKWh ${String(battery.batteryKWh)} (want ${String(expectedKWh)})`;
      }
      if (battery.designMarginNote === null || battery.designMarginNote === undefined) {
        return `battery ${index} has no designMarginNote`;
      }
    }
    const shares = batteries.map((battery) => battery.batteryShare);
    const expectedShares = [0.4, 0.5, 0.6];
    for (let i = 0; i < expectedShares.length; i += 1) {
      if (Math.abs(Number(shares[i]) - expectedShares[i]) > 1e-9) {
        return `battery ${i} batteryShare ${String(shares[i])} (want ${expectedShares[i]})`;
      }
    }
    return null;
  });

  await probe.leg('944b', async (): Promise<LegVerdict> => {
    const batteries = await batteriesOf();
    if (typeof batteries === 'string') return batteries;
    const balanced = batteries[1];
    const reply = await post<RapsResult>(
      RAPS_URL,
      balancedCycBody(),
      'EBATT-944 POST calculate/raps',
    );
    if (reply.status !== 200) return `raps status ${reply.status}`;
    if (reply.body === null) return 'raps body is not JSON';
    if (reply.body.success !== true) {
      return `raps success ${String(reply.body.success)}`;
    }
    const installedAh = reply.body.result?.installedAh;
    if (installedAh === undefined) return 'raps result has no installedAh';
    if (installedAh !== balanced.installedAh) {
      return `raps installedAh ${String(installedAh)} !== quick-design balanced installedAh ${String(balanced.installedAh)}`;
    }
    return null;
  });

  await probe.leg('944c', async (): Promise<LegVerdict> => {
    const reply = await post<QuickDesignResult>(
      QUICK_DESIGN_URL,
      { ...INPUT, applicationId: 'no-such-app' },
      'EBATT-944 POST hybrid/quick-design unknown preset',
    );
    if (reply.status !== 400) return `status ${reply.status} (want 400)`;
    if (reply.body === null) return 'body is not JSON';
    if (reply.body.error?.type !== 'validation_error') {
      return `error.type ${JSON.stringify(reply.body.error?.type)} (want validation_error)`;
    }
    const message = reply.body.error.message ?? '';
    if (!message.startsWith('Unknown application preset: "no-such-app". Valid IDs: ')) {
      return `error.message ${JSON.stringify(message)} (want the exact preset refusal)`;
    }
    if (reply.body.result !== undefined) return 'the 400 envelope carried a result';
    return null;
  });

  await probe.leg('944d', async (): Promise<LegVerdict> => {
    const batteries = await batteriesOf();
    if (typeof batteries === 'string') return batteries;
    const [economy, balanced, premium] = batteries;
    if (
      !(
        Number(economy.installedAh) < Number(balanced.installedAh) &&
        Number(balanced.installedAh) < Number(premium.installedAh)
      )
    ) {
      return `installedAh ${String(economy.installedAh)} / ${String(balanced.installedAh)} / ${String(premium.installedAh)} is not strictly increasing`;
    }
    return null;
  });

  await probe.leg('944e', async (): Promise<LegVerdict> => {
    const batteries = await batteriesOf();
    if (typeof batteries === 'string') return batteries;
    for (const [index, battery] of batteries.entries()) {
      if (battery.methodVersion !== RAPS_METHOD_VERSION) {
        return `battery ${index} methodVersion ${JSON.stringify(battery.methodVersion)} !== ${RAPS_METHOD_VERSION}`;
      }
      if (battery.standard !== RAPS_STANDARD) {
        return `battery ${index} standard ${JSON.stringify(battery.standard)} !== ${RAPS_STANDARD}`;
      }
    }
    return null;
  });

  await probe.leg('944f', async (): Promise<LegVerdict> => {
    const batteries = await batteriesOf();
    if (typeof batteries === 'string') return batteries;
    const output = generateQuickDesignScenarios(
      INPUT,
      batteries as unknown as readonly QuickDesignBatterySizing[],
    );
    if (output.scenarios.length !== 3) {
      return `scenario count ${output.scenarios.length} (want 3)`;
    }
    for (const [index, scenario] of output.scenarios.entries()) {
      const sizing = scenario.batterySizing;
      if (!sizing) return `scenario ${index} has no batterySizing`;
      if (sizing.methodVersion !== RAPS_METHOD_VERSION) {
        return `scenario ${index} methodVersion ${JSON.stringify(sizing.methodVersion)} !== ${RAPS_METHOD_VERSION}`;
      }
      const capacity = estimateBatteryCapacityKWh(scenario.simulationInput);
      if (Math.abs(capacity - sizing.batteryKWh) > 1e-9) {
        return `scenario ${index} capacity ${String(capacity)} !== batteryKWh ${String(sizing.batteryKWh)}`;
      }
    }
    return null;
  });

  await probe.leg('944g', async (): Promise<LegVerdict> => {
    const batteries = await batteriesOf();
    if (typeof batteries === 'string') return batteries;
    for (const [index, battery] of batteries.entries()) {
      if (battery.designMarginNote !== DESIGN_MARGIN_NOTE) {
        return `battery ${index} designMarginNote ${JSON.stringify(battery.designMarginNote)} (want the no-margin sentence)`;
      }
    }
    return null;
  });

  probe.finish();
}

main().catch((err: unknown) => {
  console.error(`EBATT-944 probe crashed: ${errorText(err)}`);
  probe.finish();
});
