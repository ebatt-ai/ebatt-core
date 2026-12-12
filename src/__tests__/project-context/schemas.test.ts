import { describe, it, expect } from 'vitest';
import {
  ProjectContextCreateSchema,
  ProjectContextPatchSchema,
  ProjectContextListSchema,
} from '@/lib/project-context/schemas';

describe('ProjectContextCreateSchema', () => {
  it('should accept valid create input', () => {
    const result = ProjectContextCreateSchema.safeParse({
      name: 'Test Project',
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.projectType).toBe('battery');
    }
  });

  it('should accept create with all fields', () => {
    const result = ProjectContextCreateSchema.safeParse({
      name: 'Substation Alpha',
      projectType: 'hybrid',
      application: 'substation',
    });
    expect(result.success).toBe(true);
  });

  it('should reject empty name', () => {
    const result = ProjectContextCreateSchema.safeParse({ name: '' });
    expect(result.success).toBe(false);
  });

  it('should reject missing name', () => {
    const result = ProjectContextCreateSchema.safeParse({});
    expect(result.success).toBe(false);
  });

  it('should reject unknown keys (strict mode)', () => {
    const result = ProjectContextCreateSchema.safeParse({
      name: 'Test',
      unknownField: 'bad',
    });
    expect(result.success).toBe(false);
  });

  it('should reject invalid application category', () => {
    const result = ProjectContextCreateSchema.safeParse({
      name: 'Test',
      application: 'nuclear',
    });
    expect(result.success).toBe(false);
  });
});

describe('ProjectContextPatchSchema', () => {
  it('should accept empty patch (all optional)', () => {
    const result = ProjectContextPatchSchema.safeParse({});
    expect(result.success).toBe(true);
  });

  it('should accept valid name patch', () => {
    const result = ProjectContextPatchSchema.safeParse({ name: 'Renamed' });
    expect(result.success).toBe(true);
  });

  it('should accept valid stage value', () => {
    const result = ProjectContextPatchSchema.safeParse({ stage: 5 });
    expect(result.success).toBe(true);
  });

  it('should reject stage 0 (out of range)', () => {
    const result = ProjectContextPatchSchema.safeParse({ stage: 0 });
    expect(result.success).toBe(false);
  });

  it('should reject stage 11 (out of range)', () => {
    const result = ProjectContextPatchSchema.safeParse({ stage: 11 });
    expect(result.success).toBe(false);
  });

  it('should reject lat out of range (-91)', () => {
    const result = ProjectContextPatchSchema.safeParse({
      location: {
        country: null, region: null, lat: -91, lng: 0,
        altitudeM: null, seismicZone: null,
      },
    });
    expect(result.success).toBe(false);
  });

  it('should reject lat out of range (91)', () => {
    const result = ProjectContextPatchSchema.safeParse({
      location: {
        country: null, region: null, lat: 91, lng: 0,
        altitudeM: null, seismicZone: null,
      },
    });
    expect(result.success).toBe(false);
  });

  it('should reject temperature min > max', () => {
    const result = ProjectContextPatchSchema.safeParse({
      temperatureRangeC: { min: 50, max: 10 },
    });
    expect(result.success).toBe(false);
  });

  it('should accept temperature min == max', () => {
    const result = ProjectContextPatchSchema.safeParse({
      temperatureRangeC: { min: 25, max: 25 },
    });
    expect(result.success).toBe(true);
  });

  it('should reject unknown keys (strict mode)', () => {
    const result = ProjectContextPatchSchema.safeParse({
      name: 'Valid',
      secretField: 'bad',
    });
    expect(result.success).toBe(false);
  });

  it('should accept unknown content in ieee485Result', () => {
    const result = ProjectContextPatchSchema.safeParse({
      ieee485Result: { capacity: 100, voltage: 48 },
    });
    expect(result.success).toBe(true);
  });

  // EBATT-818 (L(b)): optional port airflow — case 1
  it('should accept ventPorts carrying airflow: "fan" and keep it', () => {
    const result = ProjectContextPatchSchema.safeParse({
      ventPorts: [{ id: 'p1', wall: 'south', offset: 1, type: 'inlet', airflow: 'fan' }],
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.ventPorts?.[0].airflow).toBe('fan');
    }
  });

  // EBATT-818 case 2: a bad enum fails; an absent key stores no key at all
  it('should reject an unknown airflow and leave an absent airflow absent', () => {
    const bad = ProjectContextPatchSchema.safeParse({
      ventPorts: [{ id: 'p1', wall: 'south', offset: 1, type: 'inlet', airflow: 'solar' }],
    });
    expect(bad.success).toBe(false);

    const ok = ProjectContextPatchSchema.safeParse({
      ventPorts: [{ id: 'p1', wall: 'south', offset: 1, type: 'inlet' }],
    });
    expect(ok.success).toBe(true);
    if (ok.success) {
      const parsedPort = ok.data.ventPorts?.[0];
      expect(parsedPort?.airflow).toBeUndefined();
      // zod 4.6.6 drops the absent optional outright (measured), so the key is not kept as undefined.
      expect(parsedPort !== undefined && 'airflow' in parsedPort).toBe(false);
      // The persisted shape is what the provider JSON.stringify's; the key must be gone.
      expect(JSON.stringify(parsedPort)).not.toContain('airflow');
    }
  });

  // EBATT-818 case 3: the port schema stays .strict()
  it('should reject an unknown extra key on a port', () => {
    const result = ProjectContextPatchSchema.safeParse({
      ventPorts: [
        { id: 'p1', wall: 'south', offset: 1, type: 'inlet', airflowKind: 'fan' },
      ],
    });
    expect(result.success).toBe(false);
  });
});

describe('ProjectContextListSchema', () => {
  it('should apply defaults for empty input', () => {
    const result = ProjectContextListSchema.safeParse({});
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.includeArchived).toBe(false);
      expect(result.data.limit).toBe(50);
      expect(result.data.offset).toBe(0);
    }
  });

  it('should coerce string inputs to numbers', () => {
    const result = ProjectContextListSchema.safeParse({
      limit: '10',
      offset: '5',
      includeArchived: 'true',
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.limit).toBe(10);
      expect(result.data.offset).toBe(5);
      expect(result.data.includeArchived).toBe(true);
    }
  });

  it('should reject limit above 100', () => {
    const result = ProjectContextListSchema.safeParse({ limit: 101 });
    expect(result.success).toBe(false);
  });

  it('should reject negative offset', () => {
    const result = ProjectContextListSchema.safeParse({ offset: -1 });
    expect(result.success).toBe(false);
  });

  it('should reject unknown keys (strict mode)', () => {
    const result = ProjectContextListSchema.safeParse({ extra: true });
    expect(result.success).toBe(false);
  });
});
