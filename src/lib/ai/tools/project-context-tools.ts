/**
 * AI tool definitions for project context access (EBATT-061 Sprint 3).
 * Factory pattern: createProjectContextTools(env, ctx: ToolActor) returns 4 tools.
 *
 * Tools: searchProjectDocuments, getProjectFact, listProjectFacts, getProjectSummary.
 *
 * EBATT-504: searchProjectDocuments is ownership-gated and ownership-scoped.
 * EBATT-512: getProjectSummary is gated inside assembleProjectContext, before any
 * fan-out read. It deliberately has NO tool-level gate — see that function.
 */
import { tool } from 'ai';
import { z } from 'zod';
import type { AIEnv } from '../provider';
import { assembleProjectContext } from '../project-context';
import { listRegisterForUser } from '@/lib/doc-register/queries';
import { verifyProjectContextOwnership } from '@/lib/doc-register/ownership';
import {
  getProjectKnowledgeForUser,
  listProjectKnowledgeForUser,
} from '@/lib/design-package/package-queries';
import type { DocRegisterEntry } from '@/lib/doc-register/types';
import { buildProjectNotFoundResult } from './auth-required';
import type { ToolActor } from './tool-actor';

/** Slim document shape for token efficiency. */
function slimDoc(doc: DocRegisterEntry): Record<string, unknown> {
  return {
    id: doc.id,
    docNumber: doc.docNumber,
    title: doc.title,
    docType: doc.docType,
    currentRev: doc.currentRev,
    currentStatus: doc.currentStatus,
  };
}

/**
 * Create project context tools with injected env bindings.
 */
export function createProjectContextTools(env: AIEnv, ctx: ToolActor) {
  const { userId, tenantId } = ctx;
  return {
    searchProjectDocuments: tool({
      description:
        'Search the project document register by type and/or keywords. Returns matching documents with metadata. Use when the user asks about project documents, drawings, specifications, or wants to find a specific document.',
      inputSchema: z.object({
        projectId: z.string().describe('Project workflow ID'),
        docType: z
          .array(z.string())
          .optional()
          .describe('Filter by document type(s), e.g. ["DRAWING", "SPEC"]'),
        keywords: z
          .string()
          .optional()
          .describe('Search keywords to match against document titles'),
      }),
      execute: async (params) => {
        if (!userId) return { error: 'Authentication required' };

        try {
          // EBATT-504: uniform AC#2 denial — identical for "not yours" and
          // "does not exist". The query below is scoped too (defence in depth).
          const owns = await verifyProjectContextOwnership(env.DB, tenantId, params.projectId, userId);
          if (!owns) return buildProjectNotFoundResult(params.projectId);

          let docs = await listRegisterForUser(env.DB, tenantId, params.projectId, userId);

          // Filter by doc type
          if (params.docType && params.docType.length > 0) {
            const typeSet = new Set(params.docType.map((t) => t.toUpperCase()));
            docs = docs.filter((d) => typeSet.has(d.docType.toUpperCase()));
          }

          // Filter by keywords (LIKE-style title search)
          if (params.keywords) {
            const kw = params.keywords.toLowerCase();
            docs = docs.filter((d) => d.title.toLowerCase().includes(kw));
          }

          return {
            matchCount: docs.length,
            documents: docs.map(slimDoc),
          };
        } catch (err) {
          return { error: err instanceof Error ? err.message : String(err) };
        }
      },
    }),

    getProjectFact: tool({
      description:
        'Get a specific project knowledge fact by key. Returns the value, unit, source, and revision. Use when the user asks about a specific design parameter like required capacity, system voltage, or any stored project fact.',
      inputSchema: z.object({
        projectId: z.string().describe('Project workflow ID'),
        key: z
          .string()
          .describe('Knowledge key, e.g. "sizing.required_capacity_ah"'),
        scope: z
          .string()
          .optional()
          .describe('Knowledge scope (defaults to "global")'),
      }),
      execute: async (params) => {
        if (!userId) return { error: 'Authentication required' };

        try {
          const entry = await getProjectKnowledgeForUser(
            env.DB,
            tenantId,
            params.projectId,
            userId,
            params.key,
            params.scope
          );

          if (!entry) {
            return { found: false, key: params.key };
          }

          return {
            found: true,
            key: entry.key,
            scope: entry.scope,
            value: entry.value_num ?? entry.value_text,
            unit: entry.unit,
            source: entry.source,
            revNumber: entry.rev_number,
          };
        } catch (err) {
          return { error: err instanceof Error ? err.message : String(err) };
        }
      },
    }),

    listProjectFacts: tool({
      description:
        'List project knowledge facts, optionally filtered by category prefix. Use when the user asks "what do we know about sizing?" or wants to see all stored facts for a topic. Categories include: sizing, spatial, logistics, electrical.',
      inputSchema: z.object({
        projectId: z.string().describe('Project workflow ID'),
        category: z
          .string()
          .optional()
          .describe('Category prefix filter, e.g. "sizing" returns all sizing.* facts'),
      }),
      execute: async (params) => {
        if (!userId) return { error: 'Authentication required' };

        try {
          const entries = await listProjectKnowledgeForUser(
            env.DB,
            tenantId,
            params.projectId,
            userId,
            { keyPrefix: params.category ? params.category + '.' : undefined },
          );

          return {
            count: entries.length,
            facts: entries.map((e) => ({
              key: e.key,
              scope: e.scope,
              value: e.value_num ?? e.value_text,
              unit: e.unit,
              source: e.source,
              revNumber: e.rev_number,
            })),
          };
        } catch (err) {
          return { error: err instanceof Error ? err.message : String(err) };
        }
      },
    }),

    getProjectSummary: tool({
      description:
        'Get a full project context summary including documents, packages, knowledge facts, and workflow state. Use when the user asks for a project overview, status, or when you need comprehensive context about the project.',
      inputSchema: z.object({
        projectId: z.string().describe('Project workflow ID'),
      }),
      execute: async (params) => {
        if (!userId) return { error: 'Authentication required' };

        try {
          const ctx = await assembleProjectContext(env.DB, tenantId, params.projectId, userId);
          // EBATT-512: null means "not found" and "not yours" alike (AC#2) — one value.
          if (!ctx) return buildProjectNotFoundResult(params.projectId);

          return {
            projectName: ctx.projectName,
            projectType: ctx.projectType,
            phase: ctx.phase,
            keyParameters: ctx.keyParameters,
            documentSummary: ctx.documentSummary,
            packageCount: ctx.packages.length,
            packages: ctx.packages,
            knowledgeCount: ctx.knowledge.length,
            knowledge: ctx.knowledge,
          };
        } catch (err) {
          return { error: err instanceof Error ? err.message : String(err) };
        }
      },
    }),
  };
}
