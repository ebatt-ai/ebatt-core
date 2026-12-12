/**
 * EBATT-952 §8.A runtime acceptance — the CYC-1 route inputs and the report page.
 *
 * Legs a–d POST the public quick-design route (lithium, VRLA, both refusals);
 * leg e renders the real HybridSimulationReport from RA-5270a's balanced battery
 * and reads the CYC-1 page back. Leg f is the browser surface, opt-in behind
 * RAPS_REPORT_BROWSER=1; unset it prints one NOTE and records no PASS.
 *
 * Usage: BASE_URL=http://localhost:8788 npx tsx scripts/verify-raps-report.ts
 */
import { createProbe, errorText, type LegVerdict } from './lib/probe-kit';
import { probeFetch } from './lib/probe-fetch';
import { createDefaultFormState } from '../src/lib/hybrid-calculator/form-defaults';
import type { QuickDesignBatterySizing } from '../src/lib/hybrid-calculator/auto-sizer/types';

const BASE_URL = (process.env.BASE_URL ?? 'http://localhost:8788').replace(/\/$/, '');
const QUICK_DESIGN_URL = `${BASE_URL}/api/v1/hybrid/quick-design`;
const BROWSER_TIMEOUT_MS = 30_000;

interface Envelope<T> {
  success?: boolean;
  result?: T;
  error?: { type?: string; message?: string };
}
interface Reply<T> {
  status: number;
  body: Envelope<T> | null;
}
interface QuickDesignResult {
  batteries?: QuickDesignBatterySizing[];
}

const CYCLING = {
  maxDepthOfDischarge: 0.6,
  dailyDepthOfDischargeLimit: 0.6,
  cycleLife: {
    cycles: 4000,
    rateC: 1,
    temperatureC: 25,
    depthOfDischarge: 0.8,
    endOfHealthFraction: 0.8,
  },
  designLifeYears: 10,
};

const LITHIUM_BODY = {
  applicationId: 'telecom',
  size: 'medium',
  location: { latitude: -1.29, longitude: 36.82, country: 'KE' },
  autonomyHours: 12,
  budgetPreference: 'balanced',
  cycling: CYCLING,
};

const VRLA_BODY = {
  ...LITHIUM_BODY,
  chemistry: 'vrla',
  cycling: {
    maxDepthOfDischarge: 0.5,
    dailyDepthOfDischargeLimit: 0.5,
    ratedAh100h: 1200,
  },
};

const probe = createProbe('EBATT-952 §8.A CYC-1 report page');

async function post<T>(body: unknown, label: string): Promise<Reply<T>> {
  const res = await probeFetch(
    QUICK_DESIGN_URL,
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

let lithiumReply: Reply<QuickDesignResult> | null = null;
async function lithium(): Promise<Reply<QuickDesignResult>> {
  if (lithiumReply === null) {
    lithiumReply = await post<QuickDesignResult>(LITHIUM_BODY, 'EBATT-952 POST lithium');
  }
  return lithiumReply;
}

async function batteriesOf(reply: Reply<QuickDesignResult>): Promise<QuickDesignBatterySizing[] | string> {
  if (reply.status !== 200) return `status ${reply.status}`;
  if (reply.body === null) return 'body is not JSON';
  if (reply.body.success !== true) return `success ${String(reply.body.success)}`;
  const batteries = reply.body.result?.batteries;
  if (!Array.isArray(batteries) || batteries.length !== 3) {
    return `batteries length ${batteries?.length ?? 'missing'} (want 3)`;
  }
  return batteries;
}

function refusal(reply: Reply<QuickDesignResult>, message: string): LegVerdict {
  if (reply.status !== 400) return `status ${reply.status} (want 400)`;
  if (reply.body === null) return 'body is not JSON';
  if (reply.body.error?.message !== message) {
    return `error.message ${JSON.stringify(reply.body.error?.message)} (want ${JSON.stringify(message)})`;
  }
  return reply.body.result === undefined ? null : 'the 400 envelope carried a result';
}

async function renderReportText(battery: QuickDesignBatterySizing): Promise<{ text: string; pages: number }> {
  const [{ createElement }, { renderToBuffer }, reportModule, unpdf] = await Promise.all([
    import('react'),
    import('@react-pdf/renderer'),
    import('../src/components/hybrid/HybridSimulationReport'),
    import('unpdf'),
  ]);
  const formState = {
    ...createDefaultFormState(),
    topology: 4,
    cyclingSizing: battery,
  };
  const element = createElement(reportModule.default, {
    simulationId: 'EBATT-952-RA-5270e',
    topologyId: 4,
    summary: { totalEnergyDemand: 1_234_567, energyUnsupplied: 12_345, unsuppliedPercent: 1.5 },
    formState,
    hourlyData: null,
    pro: true,
  }) as unknown as Parameters<typeof renderToBuffer>[0];
  const buffer = await renderToBuffer(element);
  const bytes = new Uint8Array(buffer);
  // One extraction only: pdf.js transfers (detaches) the input ArrayBuffer to its
  // fake worker on the first call, so a second call on the same Uint8Array throws
  // DataCloneError "Cannot transfer object of unsupported type" (CI RA-5270e).
  const extracted = await unpdf.extractText(bytes, { mergePages: false });
  const raw = Array.isArray(extracted.text) ? extracted.text.join(' ') : String(extracted.text);
  return {
    text: raw.replace(/\s+/g, ' ').trim(),
    pages: extracted.totalPages,
  };
}

const NOTE_5270F =
  'NOTE  RA-5270f needs RAPS_REPORT_BROWSER=1 (Chromium on the preview) and the shared ' +
  'runtime-acceptance seed (scripts/seed-runtime-acceptance-e2e.ts) for the anonymous ' +
  'simulation user: complete the wizard, customize Balanced, run the simulation, ' +
  'download the PDF and read the same strings.';

type Browser = import('@playwright/test').Browser;

async function browserLeg(): Promise<LegVerdict> {
  let chromium: typeof import('@playwright/test').chromium;
  try {
    ({ chromium } = await import('@playwright/test'));
  } catch (err) {
    return `@playwright/test unavailable: ${errorText(err)}`;
  }
  let browser: Browser;
  try {
    browser = await chromium.launch();
  } catch (err) {
    return `Chromium launch failed: ${errorText(err)}`;
  }
  try {
    const context = await browser.newContext();
    // Pin the default UI so the fine-tune rail below is the one the app ships.
    await context.addCookies([{ name: 'ui', value: 'cosmic', url: BASE_URL }]);
    const page = await context.newPage();
    await page.goto(`${BASE_URL}/hybrid-calculator`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: /Telecom/i }).first().click();
    // Telecom's medium size card is labelled "Standard Tower" (size-configs.ts:16).
    await page.getByRole('button', { name: /Standard Tower/i }).first().click();
    // The location step opens on address search; the manual fields render only
    // after "Enter coordinates manually" (LocationInput.tsx:226-230).
    await page.getByRole('button', { name: /Enter coordinates manually/i }).click();
    await page.locator('#manual-lat').fill('-1.29');
    await page.locator('#manual-lng').fill('36.82');
    await page.getByRole('button', { name: /Use Coordinates/i }).click();
    await page.getByRole('button', { name: /12 hours/i }).click();
    // Step 5 renders the collapsed cycling panel; fill the RA-5270a inputs before
    // the budget click, which posts the request immediately.
    await page.getByRole('button', { name: /Cycling details \(optional\)/i }).click();
    await page.locator('#cycling-max-depth').fill('60');
    await page.locator('#cycling-daily-depth').fill('60');
    await page.locator('#cycling-cycle-cycles').fill('4000');
    await page.locator('#cycling-cycle-rate').fill('1');
    await page.locator('#cycling-cycle-temperature').fill('25');
    await page.locator('#cycling-cycle-depth').fill('80');
    await page.locator('#cycling-cycle-end-health').fill('80');
    await page.locator('#cycling-design-life').fill('10');
    await page.getByRole('button', { name: /Balanced/i }).first().click();
    await page
      .getByRole('button', { name: /Customize This Design/i })
      .nth(1)
      .click({ timeout: BROWSER_TIMEOUT_MS });
    // Customize opens the fine-tune wizard at "Select System Topology". Run
    // Simulation exists only on Review & Run (ReviewRunStep.tsx), so use the
    // section rail that every step renders.
    await page
      .getByRole('button', { name: /Review & Run/i })
      .first()
      .click({ timeout: BROWSER_TIMEOUT_MS });
    await page.getByRole('button', { name: /Run Simulation/i }).click({ timeout: BROWSER_TIMEOUT_MS });
    // The report is rendered client-side by PDFDownloadLink; wait for the link's
    // button to finish preparing, then catch the blob download. Promise.all keeps
    // both rejections handled when the click itself fails.
    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 120_000 }),
      page.getByRole('button', { name: /Download PDF/i }).click({ timeout: 90_000 }),
    ]);
    const path = await download.path();
    if (!path) return 'the download produced no path';
    const { readFile } = await import('node:fs/promises');
    const bytes = new Uint8Array(await readFile(path));
    const unpdf = await import('unpdf');
    const { text } = await unpdf.extractText(bytes, { mergePages: true });
    const flat = String(text).replace(/\s+/g, ' ');
    const missing = [
      'CYC-1',
      'AS/NZS 4509.2:2010',
      '3.4.7.3',
      '3.4.7.5',
      '12 h requested',
      '0.60 (entered)',
    ].filter((needle) => !flat.includes(needle));
    return missing.length === 0 ? null : `downloaded PDF lacks ${missing.join(', ')}`;
  } finally {
    await browser.close();
  }
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-952 CYC-1 report page against ${BASE_URL}`);

  await probe.leg('5270a', async (): Promise<LegVerdict> => {
    const batteries = await batteriesOf(await lithium());
    if (typeof batteries === 'string') return batteries;
    for (const [index, battery] of batteries.entries()) {
      const cycling = battery.cycling;
      if (!cycling) return `battery ${index} has no cycling result`;
      if (cycling.methodVersion !== 'CYC-1') return `battery ${index} methodVersion ${JSON.stringify(cycling.methodVersion)}`;
      if (cycling.standard !== 'AS/NZS 4509.2:2010') return `battery ${index} standard ${JSON.stringify(cycling.standard)}`;
      if (cycling.factors.maxDepthOfDischarge.value !== 0.6) return `battery ${index} maxDepth ${cycling.factors.maxDepthOfDischarge.value}`;
      if (cycling.factors.maxDepthOfDischarge.source !== 'entered') return `battery ${index} maxDepth source ${cycling.factors.maxDepthOfDischarge.source}`;
      if (cycling.factors.dailyDepthOfDischarge.value !== 0.6) return `battery ${index} dailyDepth ${cycling.factors.dailyDepthOfDischarge.value}`;
      if (!cycling.checks.energyStorage.clauses.includes('3.4.7.3')) return `battery ${index} energy clauses ${cycling.checks.energyStorage.clauses.join(',')}`;
      if (cycling.checks.dailyDepth.clause !== '3.4.7.5') return `battery ${index} dailyDepth clause ${cycling.checks.dailyDepth.clause}`;
      if (cycling.cycleLife.status !== 'ok') return `battery ${index} cycleLife status ${cycling.cycleLife.status}`;
      if (cycling.cycleLife.requiredCycles !== 3650) return `battery ${index} requiredCycles ${cycling.cycleLife.requiredCycles}`;
      if (battery.autonomyHours !== 12) return `battery ${index} autonomyHours ${battery.autonomyHours}`;
    }
    return null;
  });

  await probe.leg('5270b', async (): Promise<LegVerdict> => {
    const batteries = await batteriesOf(await post<QuickDesignResult>(VRLA_BODY, 'EBATT-952 POST vrla'));
    if (typeof batteries === 'string') return batteries;
    for (const [index, battery] of batteries.entries()) {
      const cycling = battery.cycling;
      if (!cycling) return `battery ${index} has no cycling result`;
      if (cycling.chemistry !== 'vrla') return `battery ${index} chemistry ${cycling.chemistry}`;
      if (battery.ratedAh100h !== 1200) return `battery ${index} ratedAh100h ${battery.ratedAh100h}`;
      if (!(typeof cycling.parallelStrings === 'number' && cycling.parallelStrings >= 1)) {
        return `battery ${index} parallelStrings ${cycling.parallelStrings}`;
      }
      if (cycling.installedAh !== cycling.parallelStrings * 1200) {
        return `battery ${index} installedAh ${cycling.installedAh} !== ${cycling.parallelStrings} * 1200`;
      }
      if (battery.nBatt !== cycling.parallelStrings) return `battery ${index} nBatt ${battery.nBatt}`;
    }
    return null;
  });

  await probe.leg('5270c', async (): Promise<LegVerdict> => {
    const body = {
      ...VRLA_BODY,
      cycling: { maxDepthOfDischarge: 0.5, dailyDepthOfDischargeLimit: 0.5 },
    };
    return refusal(
      await post<QuickDesignResult>(body, 'EBATT-952 POST lead-acid without 100 h'),
      'no 100-hour capacity: cycling duty cannot be sized',
    );
  });

  await probe.leg('5270d', async (): Promise<LegVerdict> => {
    const body = {
      ...LITHIUM_BODY,
      cycling: { ...CYCLING, ratedAh100h: 1200 },
    };
    return refusal(
      await post<QuickDesignResult>(body, 'EBATT-952 POST lithium with 100 h'),
      'ratedAh100h is lead-acid only.',
    );
  });

  await probe.leg('5270e', async (): Promise<LegVerdict> => {
    const batteries = await batteriesOf(await lithium());
    if (typeof batteries === 'string') return batteries;
    try {
      const { text, pages } = await renderReportText(batteries[1]);
      if (pages !== 5) return `rendered ${pages} pages (want 5)`;
      const missing = [
        'CYC-1',
        'AS/NZS 4509.2:2010',
        '3.4.7.3',
        '3.4.7.5',
        '12 h requested',
        '0.60 (entered)',
      ].filter((needle) => !text.includes(needle));
      return missing.length === 0 ? null : `rendered text lacks ${missing.join(', ')}`;
    } catch (err) {
      return `render threw: ${errorText(err)}`;
    }
  });

  if (process.env.RAPS_REPORT_BROWSER === '1') {
    await probe.leg('5270f', browserLeg);
  } else {
    console.log(NOTE_5270F);
  }

  process.exit(probe.finish());
}

main().catch((err: unknown) => {
  console.error(`FAIL  RA-5270 — probe aborted: ${errorText(err)}`);
  process.exit(1);
});
