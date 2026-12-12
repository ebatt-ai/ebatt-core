/**
 * POST /api/v1/hybrid/quick-design — route integration (EBATT-944 Sprint 3).
 *
 * `server-only` is stubbed and the REAL `sizeRaps` runs, so each case exercises
 * the route boundary AND the CYC-1 arithmetic. The module-private limiter is a
 * module-level Map, so every case uses a unique `cf-connecting-ip`.
 */
import { describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('server-only', () => ({}));

import { POST } from '@/app/api/v1/hybrid/quick-design/route';

const URL_ = 'https://ebatt.ai/api/v1/hybrid/quick-design';
const UNKNOWN_PRESET =
  'Unknown application preset: "no-such-app". Valid IDs: telecom, residential, commercial, industrial, mining-camp, island-resort, rural-clinic, edge-data-centre, agricultural, rural-community';
const TEMPERATURE_CEILING =
  'Temperature 60 °C is above the maximum discharge temperature 55 °C';

interface Battery {
  methodVersion?: string;
  standard?: string;
  governingCheck?: string;
  designTemperatureC?: number;
  systemVoltage?: number;
  installedAh?: number;
  batteryKWh?: number;
  nBatt?: number;
  socMin?: number;
  batteryShare?: number;
  designMarginNote?: string | null;
  chemistry?: string;
  autonomyHours?: number;
  ratedAh100h?: number | null;
  cycling?: {
    methodVersion?: string;
    standard?: string;
    chemistry?: string;
    installedAh?: number;
    parallelStrings?: number | null;
  };
}

interface Envelope {
  success?: boolean;
  result?: { batteries?: Battery[] };
  metadata?: { standard?: string };
  error?: {
    type?: string;
    message?: string;
    details?: { issues?: Array<{ path: string; message: string }> };
  };
}

const perfIt = process.env.PERF_ASSERTIONS === 'off' ? it.skip : it;

function validBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    applicationId: 'telecom',
    size: 'medium',
    location: { latitude: -1.29, longitude: 36.82, country: 'KE' },
    autonomyHours: 12,
    budgetPreference: 'balanced',
    ...overrides,
  };
}

async function post(
  body: Record<string, unknown>,
  ip: string,
): Promise<{ status: number; data: Envelope }> {
  const req = new NextRequest(URL_, {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip },
  });
  const res = await POST(req);
  return { status: res.status, data: (await res.json()) as Envelope };
}

async function postRaw(
  raw: string,
  ip: string,
): Promise<{ status: number; data: Envelope }> {
  const req = new NextRequest(URL_, {
    method: 'POST',
    body: raw,
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip },
  });
  const res = await POST(req);
  return { status: res.status, data: (await res.json()) as Envelope };
}

describe('POST /api/v1/hybrid/quick-design', () => {
  it('sizes three CYC-1 batteries in economy/balanced/premium order', async () => {
    const { status, data } = await post(validBody(), '10.0.0.1');

    expect(status).toBe(200);
    expect(data.success).toBe(true);
    expect(data.metadata?.standard).toBe('CYC-1 (AS/NZS 4509.2:2010)');

    const batteries = data.result?.batteries ?? [];
    expect(batteries).toHaveLength(3);

    const expectedShares = [0.4, 0.5, 0.6];
    batteries.forEach((battery, index) => {
      expect(battery.methodVersion).toBe('CYC-1');
      expect(battery.standard).toBe('AS/NZS 4509.2:2010');
      expect(battery.batteryKWh).toBeCloseTo(
        (Number(battery.installedAh) * Number(battery.systemVoltage)) / 1000,
        9,
      );
      expect(Number(battery.batteryShare)).toBeCloseTo(expectedShares[index], 12);
      expect(battery.designMarginNote).not.toBeNull();
    });

    // Order is structural: the budget share sets the installed capacity.
    expect(batteries[0].installedAh!).toBeLessThan(batteries[1].installedAh!);
    expect(batteries[1].installedAh!).toBeLessThan(batteries[2].installedAh!);
  });

  it('refuses an unknown application preset with the exact message', async () => {
    const { status, data } = await post(
      validBody({ applicationId: 'no-such-app' }),
      '10.0.0.2',
    );

    expect(status).toBe(400);
    expect(data.success).toBe(false);
    expect(data.error?.type).toBe('validation_error');
    expect(data.error?.message).toBe(UNKNOWN_PRESET);
    expect(data.result).toBeUndefined();
  });

  it('rejects an autonomy value the wizard does not offer', async () => {
    const { status, data } = await post(validBody({ autonomyHours: 6 }), '10.0.0.3');

    expect(status).toBe(400);
    expect(data.error?.type).toBe('validation_error');
    const paths = (data.error?.details?.issues ?? []).map((issue) => issue.path);
    expect(paths.some((path) => path.includes('autonomyHours'))).toBe(true);
  });

  it('lets the CYC-1 engine own the 55 °C ceiling refusal', async () => {
    const { status, data } = await post(
      validBody({
        solarData: {
          monthlyKtm: Array(12).fill(0.55),
          ambientTemp: Array(12).fill(60),
        },
      }),
      '10.0.0.4',
    );

    expect(status).toBe(400);
    expect(data.error?.type).toBe('validation_error');
    expect(data.error?.message).toBe(TEMPERATURE_CEILING);
    expect(data.result).toBeUndefined();
  });

  it('rejects malformed JSON', async () => {
    const { status, data } = await postRaw('{not json', '10.0.0.5');

    expect(status).toBe(400);
    expect(data.error?.type).toBe('validation_error');
    expect(data.error?.message).toBe('Invalid JSON in request body');
  });

  it('sizes a lithium body with cycling inputs and returns the full CYC-1 result', async () => {
    const { status, data } = await post(
      validBody({
        cycling: {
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
        },
      }),
      '10.0.1.1',
    );

    expect(status).toBe(200);
    const batteries = data.result?.batteries ?? [];
    expect(batteries).toHaveLength(3);
    batteries.forEach((battery) => {
      expect(battery.cycling?.methodVersion).toBe('CYC-1');
      expect(battery.cycling?.standard).toBe('AS/NZS 4509.2:2010');
      expect(battery.autonomyHours).toBe(12);
    });
  });

  it('sizes a VRLA body with its 100-hour capacity and string count', async () => {
    const { status, data } = await post(
      validBody({
        chemistry: 'vrla',
        cycling: {
          maxDepthOfDischarge: 0.5,
          dailyDepthOfDischargeLimit: 0.5,
          ratedAh100h: 1200,
        },
      }),
      '10.0.1.2',
    );

    expect(status).toBe(200);
    const batteries = data.result?.batteries ?? [];
    expect(batteries).toHaveLength(3);
    batteries.forEach((battery) => {
      expect(battery.cycling?.chemistry).toBe('vrla');
      expect(battery.ratedAh100h).toBe(1200);
      expect(battery.cycling?.parallelStrings).toBeGreaterThanOrEqual(1);
    });
  });

  it('refuses a lead-acid body without a 100-hour capacity', async () => {
    const { status, data } = await post(
      validBody({
        chemistry: 'vrla',
        cycling: { maxDepthOfDischarge: 0.5, dailyDepthOfDischargeLimit: 0.5 },
      }),
      '10.0.1.3',
    );

    expect(status).toBe(400);
    expect(data.error?.type).toBe('validation_error');
    expect(data.error?.message).toBe(
      'no 100-hour capacity: cycling duty cannot be sized',
    );
    expect(data.result).toBeUndefined();
  });

  it('refuses a lithium body that carries a 100-hour capacity', async () => {
    const { status, data } = await post(
      validBody({
        cycling: {
          maxDepthOfDischarge: 0.5,
          dailyDepthOfDischargeLimit: 0.5,
          ratedAh100h: 1200,
        },
      }),
      '10.0.1.4',
    );

    expect(status).toBe(400);
    expect(data.error?.type).toBe('validation_error');
    expect(data.error?.message).toBe('ratedAh100h is lead-acid only.');
    expect(data.result).toBeUndefined();
  });

  it('rejects a cycling depth outside the schema bound', async () => {
    const { status, data } = await post(
      validBody({ cycling: { maxDepthOfDischarge: 1.5 } }),
      '10.0.1.5',
    );

    expect(status).toBe(400);
    expect(data.error?.type).toBe('validation_error');
    const paths = (data.error?.details?.issues ?? []).map((issue) => issue.path);
    expect(paths.some((path) => path.includes('cycling.maxDepthOfDischarge'))).toBe(true);
  });

  perfIt('answers a realistic body inside the 100 ms API target', async () => {
    const start = performance.now();
    const { status } = await post(validBody(), '10.0.0.6');
    const elapsed = performance.now() - start;

    expect(status).toBe(200);
    expect(elapsed).toBeLessThan(100);
  });
});
