import { describe, it, expect, vi } from "vitest";
import {
  generateId,
  createProject,
  getProject,
  getProjectForUser,
  listProjects,
  updateProjectStatus,
  createWorkflow,
  getWorkflowByProject,
  updateWorkflowPhase,
  recordPhaseHistory,
  getPhaseHistory,
  createApproval,
  updateApproval,
  getPendingApprovals,
  recordDesignResult,
  getLatestDesignResult,
  getAllDesignResults,
} from "@/lib/workflow/queries";
import type { D1Database } from "@/lib/cloudflare-types";

// --- Mock D1 ---

function createMockDb(): {
  db: D1Database;
  prepared: {
    bind: ReturnType<typeof vi.fn>;
    first: ReturnType<typeof vi.fn>;
    run: ReturnType<typeof vi.fn>;
    all: ReturnType<typeof vi.fn>;
  };
} {
  const prepared = {
    bind: vi.fn().mockReturnThis(),
    first: vi.fn().mockResolvedValue(null),
    run: vi.fn().mockResolvedValue({
      success: true,
      meta: { duration: 1, changes: 1 },
    }),
    all: vi.fn().mockResolvedValue({
      results: [],
      success: true,
      meta: { duration: 1 },
    }),
    raw: vi.fn().mockResolvedValue([]),
  };
  const db = {
    prepare: vi.fn().mockReturnValue(prepared),
    batch: vi.fn(),
    dump: vi.fn(),
    exec: vi.fn(),
  } as unknown as D1Database;
  return { db, prepared };
}

describe("generateId", () => {
  it("should produce ID with correct prefix", () => {
    const id = generateId("proj");
    expect(id).toMatch(/^proj_[a-z0-9]{12}$/);
  });

  it("should produce ID with wf prefix", () => {
    const id = generateId("wf");
    expect(id).toMatch(/^wf_[a-z0-9]{12}$/);
  });

  it("should produce ID with appr prefix", () => {
    const id = generateId("appr");
    expect(id).toMatch(/^appr_[a-z0-9]{12}$/);
  });

  it("should produce unique IDs", () => {
    const ids = new Set(Array.from({ length: 100 }, () => generateId("test")));
    expect(ids.size).toBe(100);
  });
});

describe("createProject", () => {
  it("should call INSERT then SELECT", async () => {
    const { db, prepared } = createMockDb();
    const mockRow = {
      id: "proj_test",
      tenant_id: "ebatt",
      user_id: "user-1",
      name: "Test",
      status: "draft",
    };
    prepared.first.mockResolvedValue(mockRow);

    const result = await createProject(db, {
      tenantId: "ebatt",
      userId: "user-1",
      name: "Test",
    });

    expect(db.prepare).toHaveBeenCalledTimes(2);
    expect(result).toEqual(mockRow);
  });

  it("should bind all parameters including optional ones", async () => {
    const { db, prepared } = createMockDb();
    prepared.first.mockResolvedValue({ id: "proj_test" });

    await createProject(db, {
      tenantId: "ebatt",
      userId: "user-1",
      name: "My Project",
      description: "Test desc",
      applicationType: "substation",
      systemVoltage: 48,
    });

    const bindArgs = prepared.bind.mock.calls[0];
    expect(bindArgs).toContain("ebatt");
    expect(bindArgs).toContain("user-1");
    expect(bindArgs).toContain("My Project");
    expect(bindArgs).toContain("Test desc");
    expect(bindArgs).toContain("substation");
    expect(bindArgs).toContain(48);
  });

  it("should bind null for missing optional params", async () => {
    const { db, prepared } = createMockDb();
    prepared.first.mockResolvedValue({ id: "proj_test" });

    await createProject(db, {
      tenantId: "ebatt",
      userId: "user-1",
      name: "Minimal",
    });

    const bindArgs = prepared.bind.mock.calls[0];
    const nullCount = bindArgs.filter((a: unknown) => a === null).length;
    expect(nullCount).toBe(3); // description, applicationType, systemVoltage
  });

  it("should throw if SELECT returns null", async () => {
    const { db, prepared } = createMockDb();
    prepared.first.mockResolvedValue(null);

    await expect(
      createProject(db, {
        tenantId: "ebatt",
        userId: "user-1",
        name: "Test",
      }),
    ).rejects.toThrow("Failed to retrieve created project");
  });
});

describe("getProject", () => {
  it("should query with projectId AND tenantId", async () => {
    const { db, prepared } = createMockDb();
    prepared.first.mockResolvedValue(null);

    await getProject(db, "proj_123", "ebatt");

    expect(db.prepare).toHaveBeenCalledWith(
      "SELECT * FROM projects WHERE id = ? AND tenant_id = ?",
    );
    expect(prepared.bind).toHaveBeenCalledWith("proj_123", "ebatt");
  });
});

describe("getProjectForUser", () => {
  it("should query with projectId AND tenantId AND the owner's userId (#981)", async () => {
    const { db, prepared } = createMockDb();
    prepared.first.mockResolvedValue(null);

    const row = await getProjectForUser(db, "proj_123", "ebatt", "user_123");

    expect(db.prepare).toHaveBeenCalledWith(
      "SELECT * FROM projects WHERE id = ? AND tenant_id = ? AND user_id = ?",
    );
    expect(prepared.bind).toHaveBeenCalledWith("proj_123", "ebatt", "user_123");
    expect(row).toBeNull();
  });
});

describe("listProjects", () => {
  it("should add status filter when provided", async () => {
    const { db } = createMockDb();

    await listProjects(db, "ebatt", "user-1", {
      status: "active",
      page: 1,
      pageSize: 20,
    });

    const calls = (db.prepare as ReturnType<typeof vi.fn>).mock.calls;
    const countSql = calls[0][0] as string;
    expect(countSql).toContain("status = ?");
  });

  it("should calculate correct offset from page/pageSize", async () => {
    const { db, prepared } = createMockDb();
    prepared.first.mockResolvedValue({ count: 50 });

    await listProjects(db, "ebatt", "user-1", {
      page: 3,
      pageSize: 10,
    });

    // Page 3 with pageSize 10 → offset 20
    const bindArgs = prepared.bind.mock.calls[1]; // second call is the SELECT
    expect(bindArgs).toContain(10); // pageSize
    expect(bindArgs).toContain(20); // offset
  });

  it("should not add status filter when not provided", async () => {
    const { db } = createMockDb();

    await listProjects(db, "ebatt", "user-1", {
      page: 1,
      pageSize: 20,
    });

    const calls = (db.prepare as ReturnType<typeof vi.fn>).mock.calls;
    const countSql = calls[0][0] as string;
    expect(countSql).not.toContain("status = ?");
  });
});

describe("createWorkflow", () => {
  it("should generate ID with wf_ prefix", async () => {
    const { db, prepared } = createMockDb();
    prepared.first.mockResolvedValue({ id: "wf_test" });

    await createWorkflow(db, {
      projectId: "proj_123",
      tenantId: "ebatt",
      userId: "user-1",
    });

    const bindArgs = prepared.bind.mock.calls[0];
    expect(bindArgs[0]).toMatch(/^wf_/);
  });
});

describe("getWorkflowByProject", () => {
  it("should order by created_at DESC", async () => {
    const { db } = createMockDb();

    await getWorkflowByProject(db, "proj_123", "ebatt");

    expect(db.prepare).toHaveBeenCalledWith(
      expect.stringContaining("ORDER BY created_at DESC"),
    );
  });
});

describe("updateWorkflowPhase", () => {
  it("should set updated_at", async () => {
    const { db, prepared } = createMockDb();

    await updateWorkflowPhase(db, "wf_123", "ebatt", "ieee485-calc", "active");

    expect(db.prepare).toHaveBeenCalledWith(
      expect.stringContaining("updated_at = ?"),
    );
    expect(prepared.bind).toHaveBeenCalledWith(
      "ieee485-calc",
      "active",
      expect.any(String), // ISO timestamp
      "wf_123",
      "ebatt",
    );
  });
});

describe("recordPhaseHistory", () => {
  it("should bind all fields including optional reason", async () => {
    const { db, prepared } = createMockDb();

    await recordPhaseHistory(db, {
      workflowId: "wf_123",
      tenantId: "ebatt",
      phase: "load-profile",
      fromStatus: "pending",
      toStatus: "in-progress",
      actor: "user-1",
      reason: "User initiated",
    });

    expect(prepared.bind).toHaveBeenCalledWith(
      "wf_123",
      "ebatt",
      "load-profile",
      "pending",
      "in-progress",
      "user-1",
      "User initiated",
    );
  });

  it("should bind null for missing reason", async () => {
    const { db, prepared } = createMockDb();

    await recordPhaseHistory(db, {
      workflowId: "wf_123",
      tenantId: "ebatt",
      phase: "load-profile",
      fromStatus: "pending",
      toStatus: "in-progress",
      actor: "system",
    });

    const lastArg =
      prepared.bind.mock.calls[0][prepared.bind.mock.calls[0].length - 1];
    expect(lastArg).toBeNull();
  });
});

describe("getPhaseHistory", () => {
  it("should order by created_at ASC", async () => {
    const { db } = createMockDb();

    await getPhaseHistory(db, "wf_123", "ebatt");

    expect(db.prepare).toHaveBeenCalledWith(
      expect.stringContaining("ORDER BY created_at ASC"),
    );
  });
});

describe("createApproval", () => {
  it("should generate ID with appr_ prefix", async () => {
    const { db, prepared } = createMockDb();
    prepared.first.mockResolvedValue({ id: "appr_test" });

    await createApproval(db, {
      workflowId: "wf_123",
      tenantId: "ebatt",
      phase: "ieee485-calc",
      requestedBy: "user-1",
    });

    const bindArgs = prepared.bind.mock.calls[0];
    expect(bindArgs[0]).toMatch(/^appr_/);
  });
});

describe("updateApproval", () => {
  it("should set reviewed_at timestamp", async () => {
    const { db } = createMockDb();

    await updateApproval(db, "appr_123", "ebatt", {
      status: "approved",
      reviewedBy: "admin-1",
      comments: "Looks good",
    });

    expect(db.prepare).toHaveBeenCalledWith(
      expect.stringContaining("reviewed_at = ?"),
    );
  });
});

describe("getPendingApprovals", () => {
  it("should filter status = pending", async () => {
    const { db } = createMockDb();

    await getPendingApprovals(db, "wf_123", "ebatt");

    expect(db.prepare).toHaveBeenCalledWith(
      expect.stringContaining("status = 'pending'"),
    );
  });
});

describe("recordDesignResult", () => {
  it("should increment version from 0 to 1", async () => {
    const { db, prepared } = createMockDb();
    // First call: MAX(version) returns null (no existing results)
    prepared.first
      .mockResolvedValueOnce({ max_version: null })
      .mockResolvedValueOnce({ id: 1, version: 1 });

    await recordDesignResult(db, {
      workflowId: "wf_123",
      tenantId: "ebatt",
      phase: "load-profile",
      resultJson: { loads: [] },
    });

    // INSERT should bind version = 1
    const insertBindArgs = prepared.bind.mock.calls[1];
    expect(insertBindArgs).toContain(1); // version
  });

  it("should increment version from existing max", async () => {
    const { db, prepared } = createMockDb();
    prepared.first
      .mockResolvedValueOnce({ max_version: 3 })
      .mockResolvedValueOnce({ id: 4, version: 4 });

    await recordDesignResult(db, {
      workflowId: "wf_123",
      tenantId: "ebatt",
      phase: "load-profile",
      resultJson: { loads: [] },
    });

    const insertBindArgs = prepared.bind.mock.calls[1];
    expect(insertBindArgs).toContain(4); // version = 3 + 1
  });

  it("should JSON.stringify the resultJson", async () => {
    const { db, prepared } = createMockDb();
    prepared.first
      .mockResolvedValueOnce({ max_version: null })
      .mockResolvedValueOnce({ id: 1, version: 1 });

    const testData = { loads: [{ name: "Test", watts: 100 }] };
    await recordDesignResult(db, {
      workflowId: "wf_123",
      tenantId: "ebatt",
      phase: "load-profile",
      resultJson: testData,
    });

    const insertBindArgs = prepared.bind.mock.calls[1];
    expect(insertBindArgs).toContain(JSON.stringify(testData));
  });
});

describe("getLatestDesignResult", () => {
  it("should order by version DESC", async () => {
    const { db } = createMockDb();

    await getLatestDesignResult(db, "wf_123", "load-profile");

    expect(db.prepare).toHaveBeenCalledWith(
      expect.stringContaining("ORDER BY version DESC"),
    );
  });
});

describe("getAllDesignResults", () => {
  it("should query by workflowId only", async () => {
    const { db } = createMockDb();

    await getAllDesignResults(db, "wf_123");

    expect(db.prepare).toHaveBeenCalledWith(
      expect.stringContaining("WHERE workflow_id = ?"),
    );
  });
});

describe("updateProjectStatus", () => {
  it("should update status and updated_at", async () => {
    const { db } = createMockDb();

    await updateProjectStatus(db, "proj_123", "ebatt", "active");

    expect(db.prepare).toHaveBeenCalledWith(
      expect.stringContaining("SET status = ?, updated_at = ?"),
    );
  });
});
