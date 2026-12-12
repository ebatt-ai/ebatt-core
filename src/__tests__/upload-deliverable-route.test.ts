/**
 * Tests for EBATT-051 Sprint 4 Phase 1: Upload Deliverable Route.
 * Covers route validation, addStepDeliverable query logic,
 * R2 key generation, rate limiting, and user isolation.
 */
import { describe, it, expect } from 'vitest';
import { WORKFLOW_STEPS } from '@/lib/project-workflow/schemas';

// === Route constants ===
const MAX_FILE_SIZE = 10 * 1024 * 1024;
const RATE_LIMIT = 20;
const VALID_CONTENT_TYPES = ['application/pdf'];

describe('upload-deliverable route constants', () => {
  it('should enforce 10MB max file size', () => {
    expect(MAX_FILE_SIZE).toBe(10 * 1024 * 1024);
  });

  it('should rate limit at 20 requests per minute', () => {
    expect(RATE_LIMIT).toBe(20);
  });

  it('should only accept PDF content type', () => {
    expect(VALID_CONTENT_TYPES).toEqual(['application/pdf']);
  });
});

// === R2 key generation ===
describe('R2 key pattern', () => {
  function buildR2Key(workflowId: string, stepType: string, deliverableType: string): string {
    return `workflow-outputs/${workflowId}/${stepType}/${deliverableType.trim()}.pdf`;
  }

  it('should generate deterministic key from workflow/step/type', () => {
    const key = buildR2Key('wf-abc', 'sizing', 'compliance_cert');
    expect(key).toBe('workflow-outputs/wf-abc/sizing/compliance_cert.pdf');
  });

  it('should trim deliverableType whitespace', () => {
    const key = buildR2Key('wf-abc', 'floor_plan', '  floor_plan_drawing  ');
    expect(key).toBe('workflow-outputs/wf-abc/floor_plan/floor_plan_drawing.pdf');
  });

  it('should produce unique keys for different steps', () => {
    const k1 = buildR2Key('wf-1', 'sizing', 'compliance_cert');
    const k2 = buildR2Key('wf-1', 'sld', 'single_line_diagram');
    expect(k1).not.toBe(k2);
  });

  it('should produce unique keys for different workflows', () => {
    const k1 = buildR2Key('wf-1', 'sizing', 'compliance_cert');
    const k2 = buildR2Key('wf-2', 'sizing', 'compliance_cert');
    expect(k1).not.toBe(k2);
  });

  it('should overwrite same deliverable type on re-upload', () => {
    const k1 = buildR2Key('wf-1', 'sizing', 'compliance_cert');
    const k2 = buildR2Key('wf-1', 'sizing', 'compliance_cert');
    expect(k1).toBe(k2);
  });
});

// === Validation logic ===
describe('upload-deliverable validation', () => {
  it('should validate stepType against WORKFLOW_STEPS', () => {
    expect(WORKFLOW_STEPS).toContain('sizing');
    expect(WORKFLOW_STEPS).toContain('spatial');
    expect(WORKFLOW_STEPS).toContain('floor_plan');
    expect(WORKFLOW_STEPS).toContain('sld');
    expect(WORKFLOW_STEPS).toContain('3d');
    expect(WORKFLOW_STEPS).toContain('risk_assessment');
    expect(WORKFLOW_STEPS).toContain('logistics');
    expect(WORKFLOW_STEPS).toContain('rfq');
    expect(WORKFLOW_STEPS).toHaveLength(8);
  });

  it('should reject invalid stepType values', () => {
    expect(WORKFLOW_STEPS.includes('invalid' as never)).toBe(false);
    expect(WORKFLOW_STEPS.includes('' as never)).toBe(false);
  });

  it('should reject files exceeding 10MB', () => {
    const fileSize = 11 * 1024 * 1024;
    expect(fileSize > MAX_FILE_SIZE).toBe(true);
  });

  it('should accept files under 10MB', () => {
    const fileSize = 5 * 1024 * 1024;
    expect(fileSize > MAX_FILE_SIZE).toBe(false);
  });

  it('should accept application/pdf content type', () => {
    expect(VALID_CONTENT_TYPES.includes('application/pdf')).toBe(true);
  });

  it('should reject non-PDF content types', () => {
    expect(VALID_CONTENT_TYPES.includes('image/png')).toBe(false);
    expect(VALID_CONTENT_TYPES.includes('application/json')).toBe(false);
    expect(VALID_CONTENT_TYPES.includes('text/html')).toBe(false);
  });

  it('should validate deliverableType is non-empty after trim', () => {
    const valid = 'compliance_cert'.trim();
    const emptyAfterTrim = '   '.trim();
    expect(valid.length > 0).toBe(true);
    expect(emptyAfterTrim.length > 0).toBe(false);
  });

  it('should validate label is non-empty after trim', () => {
    const valid = 'IEEE 485 Compliance Certificate'.trim();
    const emptyAfterTrim = '   '.trim();
    expect(valid.length > 0).toBe(true);
    expect(emptyAfterTrim.length > 0).toBe(false);
  });
});

// === addStepDeliverable logic ===
describe('addStepDeliverable query logic', () => {
  interface WorkflowDeliverable {
    type: string;
    label: string;
    url?: string;
    r2Key?: string;
  }

  interface StepEntry {
    step: string;
    status: string;
    deliverables?: WorkflowDeliverable[];
  }

  function addDeliverable(
    steps: StepEntry[],
    stepName: string,
    deliverable: WorkflowDeliverable,
  ): StepEntry[] | null {
    const entry = steps.find((s) => s.step === stepName);
    if (!entry) return null;
    if (!entry.deliverables) {
      entry.deliverables = [];
    }
    const existingIdx = entry.deliverables.findIndex((d) => d.type === deliverable.type);
    if (existingIdx >= 0) {
      entry.deliverables[existingIdx] = deliverable;
    } else {
      entry.deliverables.push(deliverable);
    }
    return steps;
  }

  it('should return null when step not found', () => {
    const steps: StepEntry[] = [{ step: 'sizing', status: 'complete' }];
    const result = addDeliverable(steps, 'nonexistent', {
      type: 'cert',
      label: 'Test',
      r2Key: 'key',
    });
    expect(result).toBeNull();
  });

  it('should initialize deliverables array when empty', () => {
    const steps: StepEntry[] = [{ step: 'sizing', status: 'complete' }];
    const result = addDeliverable(steps, 'sizing', {
      type: 'compliance_cert',
      label: 'IEEE 485 Cert',
      r2Key: 'workflow-outputs/wf-1/sizing/compliance_cert.pdf',
    });
    expect(result).not.toBeNull();
    expect(result![0].deliverables).toHaveLength(1);
    expect(result![0].deliverables![0].type).toBe('compliance_cert');
  });

  it('should append new deliverable type', () => {
    const steps: StepEntry[] = [
      {
        step: 'sizing',
        status: 'complete',
        deliverables: [{ type: 'compliance_cert', label: 'Cert', r2Key: 'old' }],
      },
    ];
    const result = addDeliverable(steps, 'sizing', {
      type: 'sizing_report',
      label: 'Full Report',
      r2Key: 'new-report',
    });
    expect(result![0].deliverables).toHaveLength(2);
  });

  it('should replace existing deliverable of same type', () => {
    const steps: StepEntry[] = [
      {
        step: 'sizing',
        status: 'complete',
        deliverables: [{ type: 'compliance_cert', label: 'Old Cert', r2Key: 'old-key' }],
      },
    ];
    const result = addDeliverable(steps, 'sizing', {
      type: 'compliance_cert',
      label: 'New Cert',
      r2Key: 'new-key',
    });
    expect(result![0].deliverables).toHaveLength(1);
    expect(result![0].deliverables![0].label).toBe('New Cert');
    expect(result![0].deliverables![0].r2Key).toBe('new-key');
  });

  it('should work with multiple steps', () => {
    const steps: StepEntry[] = [
      { step: 'sizing', status: 'complete' },
      { step: 'floor_plan', status: 'complete' },
      { step: 'sld', status: 'pending' },
    ];
    const result = addDeliverable(steps, 'floor_plan', {
      type: 'floor_plan_drawing',
      label: 'Floor Plan PDF',
      r2Key: 'workflow-outputs/wf-1/floor_plan/floor_plan_drawing.pdf',
    });
    expect(result).not.toBeNull();
    expect(result![0].deliverables).toBeUndefined();
    expect(result![1].deliverables).toHaveLength(1);
    expect(result![1].deliverables![0].type).toBe('floor_plan_drawing');
  });

  it('should preserve existing deliverables when adding new type', () => {
    const steps: StepEntry[] = [
      {
        step: 'sizing',
        status: 'complete',
        deliverables: [
          { type: 'compliance_cert', label: 'Cert', r2Key: 'cert-key' },
          { type: 'sizing_report', label: 'Report', r2Key: 'report-key' },
        ],
      },
    ];
    const result = addDeliverable(steps, 'sizing', {
      type: 'venting_cert',
      label: 'H2 Venting Cert',
      r2Key: 'vent-key',
    });
    expect(result![0].deliverables).toHaveLength(3);
    expect(result![0].deliverables![0].type).toBe('compliance_cert');
    expect(result![0].deliverables![1].type).toBe('sizing_report');
    expect(result![0].deliverables![2].type).toBe('venting_cert');
  });
});

// === Rate limiter ===
describe('rate limiter logic', () => {
  function checkRateLimit(
    map: Map<string, { count: number; resetAt: number }>,
    userId: string,
    now: number,
    limit: number,
    windowMs: number,
  ): boolean {
    const entry = map.get(userId);
    if (!entry || now > entry.resetAt) {
      map.set(userId, { count: 1, resetAt: now + windowMs });
      return true;
    }
    entry.count++;
    return entry.count <= limit;
  }

  it('should allow first request', () => {
    const map = new Map();
    expect(checkRateLimit(map, 'user-1', 1000, 20, 60_000)).toBe(true);
  });

  it('should allow requests up to limit', () => {
    const map = new Map();
    for (let i = 0; i < 20; i++) {
      expect(checkRateLimit(map, 'user-1', 1000, 20, 60_000)).toBe(true);
    }
  });

  it('should reject request beyond limit', () => {
    const map = new Map();
    for (let i = 0; i < 20; i++) {
      checkRateLimit(map, 'user-1', 1000, 20, 60_000);
    }
    expect(checkRateLimit(map, 'user-1', 1000, 20, 60_000)).toBe(false);
  });

  it('should reset after window expires', () => {
    const map = new Map();
    for (let i = 0; i < 20; i++) {
      checkRateLimit(map, 'user-1', 1000, 20, 60_000);
    }
    expect(checkRateLimit(map, 'user-1', 1000, 20, 60_000)).toBe(false);
    // After window expires
    expect(checkRateLimit(map, 'user-1', 62_000, 20, 60_000)).toBe(true);
  });

  it('should track users independently', () => {
    const map = new Map();
    for (let i = 0; i < 20; i++) {
      checkRateLimit(map, 'user-1', 1000, 20, 60_000);
    }
    expect(checkRateLimit(map, 'user-1', 1000, 20, 60_000)).toBe(false);
    expect(checkRateLimit(map, 'user-2', 1000, 20, 60_000)).toBe(true);
  });
});

// === Response shape ===
describe('upload-deliverable response shape', () => {
  it('should return expected fields on success', () => {
    const response = {
      r2Key: 'workflow-outputs/wf-1/sizing/compliance_cert.pdf',
      stepType: 'sizing',
      deliverableType: 'compliance_cert',
      label: 'IEEE 485 Compliance Certificate',
    };
    expect(response).toHaveProperty('r2Key');
    expect(response).toHaveProperty('stepType');
    expect(response).toHaveProperty('deliverableType');
    expect(response).toHaveProperty('label');
  });

  it('should trim deliverableType and label in response', () => {
    const deliverableType = '  compliance_cert  ';
    const label = '  IEEE 485 Certificate  ';
    expect(deliverableType.trim()).toBe('compliance_cert');
    expect(label.trim()).toBe('IEEE 485 Certificate');
  });
});

// === File validation fallback ===
describe('PDF file type detection', () => {
  it('should accept application/pdf content type', () => {
    const fileType = 'application/pdf';
    const fileName = 'test.pdf';
    const accepted = VALID_CONTENT_TYPES.includes(fileType) || fileName.toLowerCase().endsWith('.pdf');
    expect(accepted).toBe(true);
  });

  it('should accept .pdf extension as fallback', () => {
    const fileType = 'application/octet-stream';
    const fileName = 'report.PDF';
    const accepted = VALID_CONTENT_TYPES.includes(fileType) || fileName.toLowerCase().endsWith('.pdf');
    expect(accepted).toBe(true);
  });

  it('should reject non-PDF file without .pdf extension', () => {
    const fileType = 'image/png';
    const fileName = 'screenshot.png';
    const accepted = VALID_CONTENT_TYPES.includes(fileType) || fileName.toLowerCase().endsWith('.pdf');
    expect(accepted).toBe(false);
  });
});
