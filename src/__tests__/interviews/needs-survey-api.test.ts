/**
 * EBATT-723 Sprint 3, SPEC §5 S3 cases 10-14: the registration survey's request library
 * (`src/lib/interviews/needs-survey-api.ts`). No mocks: every builder is pure. Case 14 is the
 * tsx-loadable rule of `interview-api.test.ts:148-165` applied to this file, because the §8.A probe
 * imports it directly under tsx, which does not resolve the `@/` alias.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  EMPTY_NEEDS_SURVEY_DRAFT, NEEDS_SURVEY_PATH, needsSurveyOfferRequest, needsSurveySubmitBody,
  needsSurveySubmitRequest, needsSurveyWithdrawRequest, type NeedsSurveyDraft,
} from "@/lib/interviews/needs-survey-api";
import type { NeedsSurveySubmitBody } from "@/lib/interviews/needs-survey-bodies";

const draft = (overrides: Partial<NeedsSurveyDraft> = {}): NeedsSurveyDraft => ({
  ...EMPTY_NEEDS_SURVEY_DRAFT,
  ...overrides,
});

const submitBody: NeedsSurveySubmitBody = {
  consentTextVersion: "consent@1",
  answers: [{ questionId: "NS.03", text: "RA synthetic answer" }],
};

describe("EBATT-723 Sprint 3 — needs-survey request library", () => {
  it("case 10: the offer request is a GET on the audience's path, with no body", () => {
    expect(NEEDS_SURVEY_PATH).toBe("/api/v1/interviews/needs-survey");
    expect(needsSurveyOfferRequest("vendor")).toEqual({
      path: "/api/v1/interviews/needs-survey?audience=vendor",
      init: { method: "GET" },
    });
  });

  it("case 11: the submit request is a POST with the JSON content type and the body serialised as given", () => {
    const request = needsSurveySubmitRequest("user", submitBody);
    expect(request.path).toBe("/api/v1/interviews/needs-survey?audience=user");
    expect(request.init.method).toBe("POST");
    expect(new Headers(request.init.headers).get("content-type")).toBe("application/json");
    expect(request.init.body).toBe(JSON.stringify(submitBody));
  });

  it("case 12: the withdraw request is a DELETE with { confirm: true }", () => {
    const request = needsSurveyWithdrawRequest("user");
    expect(request.path).toBe("/api/v1/interviews/needs-survey?audience=user");
    expect(request.init.method).toBe("DELETE");
    expect(new Headers(request.init.headers).get("content-type")).toBe("application/json");
    expect(request.init.body).toBe('{"confirm":true}');
  });

  it("case 13: the submit body omits unanswered questions and sends typed text untrimmed", () => {
    expect(needsSurveySubmitBody("consent@1", draft()).answers).toEqual([]);

    const blanks = needsSurveySubmitBody("consent@1", draft({
      sectorOther: "   ",
      texts: { "NS.03": "  ", "NS.04": "", "NS.05": "   " },
    }));
    expect(blanks.answers).toEqual([]);

    const role = needsSurveySubmitBody("consent@1", draft({ role: "other", roleOther: "Something else" }));
    expect(role.answers).toEqual([{ questionId: "NS.01", role: "other", other: "Something else" }]);

    const sectors = needsSurveySubmitBody("consent@1", draft({
      sectors: ["solar_hybrid", "solar_hybrid", "off_grid_rural"],
    }));
    expect(sectors.answers).toEqual([
      { questionId: "NS.02", sectors: ["solar_hybrid", "off_grid_rural"] },
    ]);

    const untrimmed = needsSurveySubmitBody("consent@1", draft({
      texts: { "NS.03": "  RA synthetic 1\n", "NS.04": "", "NS.05": "" },
    }));
    expect(untrimmed.answers).toEqual([{ questionId: "NS.03", text: "  RA synthetic 1\n" }]);

    const otherSector = needsSurveySubmitBody("consent@1", draft({ sectorOther: "RA synthetic sector" }));
    expect(otherSector.answers).toEqual([
      { questionId: "NS.02", sectors: [], other: "RA synthetic sector" },
    ]);

    expect(needsSurveySubmitBody("consent@1", draft()).consentTextVersion).toBe("consent@1");
  });

  it("case 14: the only runtime import is ./interview-api (tsx-loadable)", () => {
    const source = readFileSync(
      join(process.cwd(), "src/lib/interviews/needs-survey-api.ts"), "utf-8",
    );
    const importLines = source.split("\n").filter((line) => /^\s*import\b/.test(line));
    expect(importLines.length).toBeGreaterThan(0);
    const runtimeImports = importLines.filter((line) => !/^\s*import\s+type\s/.test(line));
    expect(
      runtimeImports,
      `needs-survey-api.ts runs under tsx, which does not resolve the @/ alias; ` +
        `every import but ./interview-api must be import type: ${runtimeImports.join(" | ")}`,
    ).toEqual(['import { sendInterviewRequest } from "./interview-api";']);
    expect(source, "a dynamic import is a runtime import too").not.toMatch(/\bimport\s*\(/);
  });
});
