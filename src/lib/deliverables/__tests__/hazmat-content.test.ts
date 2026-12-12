import { describe, it, expect } from 'vitest';
import {
  getHazardStatements,
  getPrecautionaryStatements,
  getFirstAidMeasures,
  getFireFightingMeasures,
  getHandlingStorage,
  getPhysicalProperties,
  getDisposalInfo,
} from '../hazmat-content';

const CHEMISTRIES = ['vrla', 'vla', 'lithium', 'nicad'] as const;

describe('getHazardStatements', () => {
  it.each(CHEMISTRIES)('returns non-empty array for %s', (chem) => {
    const stmts = getHazardStatements(chem);
    expect(stmts.length).toBeGreaterThan(0);
    stmts.forEach((s) => {
      expect(s.code).toMatch(/^H\d{3}/);
      expect(s.text.length).toBeGreaterThan(0);
    });
  });

  it('VRLA includes sulfuric acid hazard', () => {
    const stmts = getHazardStatements('vrla');
    expect(stmts.some((s) => s.text.toLowerCase().includes('sulfuric acid'))).toBe(true);
  });

  it('LiFePO4 includes lithium-specific hazards', () => {
    const stmts = getHazardStatements('lithium');
    expect(stmts.some((s) => s.text.toLowerCase().includes('lithium'))).toBe(true);
  });

  it('VLA includes acid fumes/respiratory hazard', () => {
    const stmts = getHazardStatements('vla');
    expect(stmts.some((s) => s.code === 'H335')).toBe(true);
  });

  it('NiCd includes cadmium carcinogen hazard', () => {
    const stmts = getHazardStatements('nicad');
    expect(stmts.some((s) => s.code === 'H350')).toBe(true);
    expect(stmts.some((s) => s.text.toLowerCase().includes('cadmium'))).toBe(true);
  });

  it('handles AGM alias → VRLA content', () => {
    const stmts = getHazardStatements('AGM');
    expect(stmts.some((s) => s.text.toLowerCase().includes('sulfuric acid'))).toBe(true);
  });
});

describe('getPrecautionaryStatements', () => {
  it.each(CHEMISTRIES)('returns non-empty array for %s', (chem) => {
    const stmts = getPrecautionaryStatements(chem);
    expect(stmts.length).toBeGreaterThan(0);
    stmts.forEach((s) => {
      expect(s.code).toMatch(/^P\d{3}/);
      expect(s.text.length).toBeGreaterThan(0);
    });
  });

  it('lithium includes "Keep cool" (P235)', () => {
    const stmts = getPrecautionaryStatements('lithium');
    expect(stmts.some((s) => s.code === 'P235')).toBe(true);
  });

  it('NiCd includes cadmium-specific disposal warning', () => {
    const stmts = getPrecautionaryStatements('nicad');
    expect(stmts.some((s) => s.text.toLowerCase().includes('cadmium'))).toBe(true);
  });
});

describe('getFirstAidMeasures', () => {
  it.each(CHEMISTRIES)('returns measures for all exposure routes for %s', (chem) => {
    const measures = getFirstAidMeasures(chem);
    expect(measures.length).toBeGreaterThanOrEqual(4);
    const routes = measures.map((m) => m.route.toLowerCase());
    expect(routes).toContain('inhalation');
    expect(routes).toContain('skin contact');
    expect(routes).toContain('eye contact');
    expect(routes).toContain('ingestion');
  });
});

describe('getFireFightingMeasures', () => {
  it.each(CHEMISTRIES)('returns non-empty array for %s', (chem) => {
    const measures = getFireFightingMeasures(chem);
    expect(measures.length).toBeGreaterThan(0);
  });

  it('lithium warns against water', () => {
    const measures = getFireFightingMeasures('lithium');
    const unsuitable = measures.find((m) => m.item.toLowerCase().includes('unsuitable'));
    expect(unsuitable?.detail.toLowerCase()).toContain('water');
  });
});

describe('getHandlingStorage', () => {
  it.each(CHEMISTRIES)('returns non-empty handling and storage for %s', (chem) => {
    const content = getHandlingStorage(chem);
    expect(content.handling.length).toBeGreaterThan(0);
    expect(content.storage.length).toBeGreaterThan(0);
  });
});

describe('getPhysicalProperties', () => {
  it.each(CHEMISTRIES)('returns non-empty array for %s', (chem) => {
    const props = getPhysicalProperties(chem);
    expect(props.length).toBeGreaterThan(0);
    props.forEach((p) => {
      expect(p.property.length).toBeGreaterThan(0);
      expect(p.value.length).toBeGreaterThan(0);
    });
  });

  it('lead-acid includes sulfuric acid electrolyte', () => {
    const props = getPhysicalProperties('vrla');
    expect(props.some((p) => p.value.toLowerCase().includes('sulfuric acid'))).toBe(true);
  });

  it('NiCd includes potassium hydroxide electrolyte', () => {
    const props = getPhysicalProperties('nicad');
    expect(props.some((p) => p.value.toLowerCase().includes('potassium hydroxide'))).toBe(true);
  });
});

describe('getDisposalInfo', () => {
  it.each(CHEMISTRIES)('returns non-empty array for %s', (chem) => {
    const info = getDisposalInfo(chem);
    expect(info.length).toBeGreaterThan(0);
  });

  it('NiCd disposal mentions cadmium hazardous waste', () => {
    const info = getDisposalInfo('nicad');
    expect(info.some((i) => i.toLowerCase().includes('cadmium'))).toBe(true);
    expect(info.some((i) => i.toLowerCase().includes('hazardous waste'))).toBe(true);
  });

  it('lithium disposal mentions electronic waste', () => {
    const info = getDisposalInfo('lithium');
    expect(info.some((i) => i.toLowerCase().includes('electronic waste') || i.toLowerCase().includes('hazardous waste'))).toBe(true);
  });
});
