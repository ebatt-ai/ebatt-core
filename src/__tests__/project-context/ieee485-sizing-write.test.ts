import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  buildIEEE485SizingWrite,
  postProjectRequirements,
  IEEE485_REQUIREMENTS_SOURCE,
  type IEEE485SizingForm,
} from '@/lib/project-context/ieee485-sizing-write';
import { RequirementsWriteSchema } from '@/lib/project-context/schemas';

// EBATT-540 Sprint 3 (SPEC D-3): only the D8 inputs the user changed are sent.
const F: IEEE485SizingForm = {
  temperature: '15',
  designMargin: '1.15',
  agingFactor: '1.25',
  endOfDischargeVoltage: '1.85',
};

describe('buildIEEE485SizingWrite — EBATT-540 D-3', () => {
  it('should return null when the used form equals the opened form', () => {
    expect(buildIEEE485SizingWrite(F, { ...F })).toBeNull();
  });

  it('should send only agingFactor when it changed from blank to 1.3', () => {
    expect(buildIEEE485SizingWrite({ ...F, agingFactor: '' }, { ...F, agingFactor: '1.3' })).toEqual({
      values: { agingFactor: 1.3 },
      source: 'calculator:ieee485',
    });
  });

  it.each([
    ['temperature', '12', { sizingTemperatureC: 12 }],
    ['designMargin', '1.2', { designMarginFactor: 1.2 }],
    ['endOfDischargeVoltage', '1.80', { endOfDischargeVpc: 1.8 }],
  ] as const)('should map a changed %s to its D8 field alone', (formKey, raw, expected) => {
    const body = buildIEEE485SizingWrite(F, { ...F, [formKey]: raw });
    expect(body?.values).toEqual(expected);
    expect(Object.keys(body?.values ?? {})).toHaveLength(1);
    expect(body?.source).toBe(IEEE485_REQUIREMENTS_SOURCE);
  });

  it.each(['', 'abc', undefined as unknown as string])(
    'should never clear or send a blank or unparseable used value (%j)',
    (raw) => {
      expect(buildIEEE485SizingWrite(F, { ...F, agingFactor: raw })).toBeNull();
    },
  );

  it('should compare numerically, so "1.30" against "1.3" sends nothing', () => {
    expect(buildIEEE485SizingWrite({ ...F, agingFactor: '1.3' }, { ...F, agingFactor: '1.30' })).toBeNull();
  });

  it('should produce bodies the real RequirementsWriteSchema accepts', () => {
    const bodies = [
      buildIEEE485SizingWrite({ ...F, agingFactor: '' }, { ...F, agingFactor: '1.3' }),
      buildIEEE485SizingWrite(F, { ...F, temperature: '12' }),
      buildIEEE485SizingWrite(F, { ...F, designMargin: '1.2' }),
      buildIEEE485SizingWrite(F, { ...F, endOfDischargeVoltage: '1.80' }),
      buildIEEE485SizingWrite(F, {
        temperature: '20',
        designMargin: '1.25',
        agingFactor: '1.3',
        endOfDischargeVoltage: '1.75',
      }),
    ];
    for (const body of bodies) {
      expect(body).not.toBeNull();
      expect(RequirementsWriteSchema.safeParse(body).success).toBe(true);
    }
    expect(Object.keys(bodies[4]?.values ?? {})).toHaveLength(4);
    expect(IEEE485_REQUIREMENTS_SOURCE).toBe('calculator:ieee485');
  });
});

/** A fetch Response stand-in; jsdom's global Response is not relied on. */
function fakeResponse(status: number, json: () => Promise<unknown>): Response {
  return { ok: status >= 200 && status < 300, status, json } as unknown as Response;
}

describe('postProjectRequirements — EBATT-540', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const body = { values: { agingFactor: 1.3 }, source: IEEE485_REQUIREMENTS_SOURCE };

  it('should POST the body to the encoded requirements URL and report ok on 200', async () => {
    const fetchSpy = vi.fn(async () => fakeResponse(200, async () => ({ success: true })));
    vi.stubGlobal('fetch', fetchSpy);

    await expect(postProjectRequirements('p 1', body)).resolves.toEqual({ ok: true, message: null });

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/v1/projects/p%201/requirements');
    expect(init.method).toBe('POST');
    expect(init.credentials).toBe('include');
    expect(init.cache).toBe('no-store');
    expect(init.headers).toEqual({ 'Content-Type': 'application/json' });
    expect(JSON.parse(init.body as string)).toEqual(body);
  });

  it('should return the server message on a 400', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        fakeResponse(400, async () => ({ success: false, error: { message: 'Invalid request body' } })),
      ),
    );
    await expect(postProjectRequirements('p1', body)).resolves.toEqual({
      ok: false,
      message: 'Invalid request body',
    });
  });

  it('should fall back to the HTTP status when the error body is not JSON', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        fakeResponse(500, async () => {
          throw new SyntaxError('Unexpected token');
        }),
      ),
    );
    await expect(postProjectRequirements('p1', body)).resolves.toEqual({ ok: false, message: 'HTTP 500' });
  });

  it('should return the network error message when fetch rejects', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('offline');
      }),
    );
    await expect(postProjectRequirements('p1', body)).resolves.toEqual({ ok: false, message: 'offline' });
  });
});
