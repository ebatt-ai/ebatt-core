import type {
  Reporter,
  FullConfig,
  Suite,
  TestCase,
  TestResult,
  FullResult,
} from '@playwright/test/reporter';
import * as fs from 'fs';
import * as path from 'path';

interface ClauseResult {
  clause: string;
  description: string;
  status: 'PASS' | 'FAIL' | 'SKIP' | 'DEVIATION';
  duration: number;
  notes: string;
  project: string;
}

const KNOWN_DEVIATIONS: Record<string, string> = {
  'S2-11': 'Spec defines autonomy options [2,4,8,12,24]h but implementation uses [4,8,12,18,24]h',
};

const SPRINT_NAMES: Record<string, string> = {
  S2: 'Sprint 2 — Quick Design UI',
  S3: 'Sprint 3 — Results & Lead Capture',
  S4: 'Sprint 4 — Simulation Verification & Geolocation',
  S5: 'Sprint 5 — Analytics & Solar Fallback',
  S6: 'Sprint 6 — BOM Product Matching & Vendor Recommendations',
};

function parseClause(title: string): { clause: string; description: string } | null {
  const match = title.match(/\[([A-Z]\d+-\d+)\]\s*(.*)/);
  if (!match) return null;
  return { clause: match[1], description: match[2] };
}

function getSprint(clause: string): string {
  const match = clause.match(/^(S\d+)/);
  return match ? match[1] : 'Unknown';
}

class EBATT109ComplianceReporter implements Reporter {
  private results: ClauseResult[] = [];

  onTestEnd(test: TestCase, result: TestResult): void {
    const parsed = parseClause(test.title);
    if (!parsed) return;

    const { clause, description } = parsed;
    const deviation = KNOWN_DEVIATIONS[clause];

    let status: ClauseResult['status'];
    if (result.status === 'passed') {
      status = deviation ? 'DEVIATION' : 'PASS';
    } else if (result.status === 'skipped') {
      status = 'SKIP';
    } else {
      status = 'FAIL';
    }

    const notes = [];
    if (deviation) notes.push(`DEVIATION: ${deviation}`);
    if (result.status === 'failed' && result.error?.message) {
      notes.push(result.error.message.split('\n')[0]);
    }

    this.results.push({
      clause,
      description,
      status,
      duration: result.duration,
      notes: notes.join(' | '),
      project: test.parent?.project()?.name ?? 'unknown',
    });
  }

  onEnd(result: FullResult): void {
    // Deduplicate by clause (keep desktop project results, or first seen)
    const deduped = new Map<string, ClauseResult>();
    for (const r of this.results) {
      const existing = deduped.get(r.clause);
      if (!existing || r.project === 'desktop') {
        deduped.set(r.clause, r);
      }
    }

    const clauses = Array.from(deduped.values()).sort((a, b) => a.clause.localeCompare(b.clause));

    const pass = clauses.filter((c) => c.status === 'PASS').length;
    const fail = clauses.filter((c) => c.status === 'FAIL').length;
    const deviation = clauses.filter((c) => c.status === 'DEVIATION').length;
    const skip = clauses.filter((c) => c.status === 'SKIP').length;
    const total = clauses.length;
    const pct = total > 0 ? ((pass / total) * 100).toFixed(1) : '0';

    const lines: string[] = [];
    lines.push('# EBATT-109 Compliance Report');
    lines.push('');
    lines.push(`**Generated:** ${new Date().toISOString()}`);
    lines.push(`**Playwright Result:** ${result.status}`);
    lines.push(`**Duration:** ${(result.duration / 1000).toFixed(1)}s`);
    lines.push('');
    lines.push('## Summary');
    lines.push('');
    lines.push(`| Metric | Count |`);
    lines.push(`|--------|-------|`);
    lines.push(`| **PASS** | ${pass} |`);
    lines.push(`| **FAIL** | ${fail} |`);
    lines.push(`| **DEVIATION** | ${deviation} |`);
    lines.push(`| **SKIP** | ${skip} |`);
    lines.push(`| **Total Clauses** | ${total} |`);
    lines.push(`| **Compliance Rate** | ${pct}% (pass only, excluding deviations) |`);
    lines.push('');

    // Group by sprint
    const sprints = new Map<string, ClauseResult[]>();
    for (const c of clauses) {
      const sprint = getSprint(c.clause);
      if (!sprints.has(sprint)) sprints.set(sprint, []);
      sprints.get(sprint)!.push(c);
    }

    for (const [sprint, sprintClauses] of sprints) {
      const sprintName = SPRINT_NAMES[sprint] ?? sprint;
      const sprintPass = sprintClauses.filter((c) => c.status === 'PASS').length;
      const sprintTotal = sprintClauses.length;

      lines.push(`## ${sprintName}`);
      lines.push('');
      lines.push(`**${sprintPass}/${sprintTotal}** clauses pass`);
      lines.push('');
      lines.push('| Clause | Description | Status | Duration | Notes |');
      lines.push('|--------|-------------|--------|----------|-------|');

      for (const c of sprintClauses) {
        const statusEmoji =
          c.status === 'PASS' ? 'PASS' :
          c.status === 'FAIL' ? '**FAIL**' :
          c.status === 'DEVIATION' ? 'DEVIATION' :
          'SKIP';
        const dur = `${c.duration}ms`;
        const notes = c.notes.replace(/\|/g, '\\|');
        lines.push(`| ${c.clause} | ${c.description} | ${statusEmoji} | ${dur} | ${notes} |`);
      }

      lines.push('');
    }

    // Known Deviations section
    lines.push('## Known Deviations');
    lines.push('');
    const deviationClauses = clauses.filter((c) => c.status === 'DEVIATION');
    if (deviationClauses.length === 0) {
      lines.push('None.');
    } else {
      for (const c of deviationClauses) {
        lines.push(`- **${c.clause}** — ${KNOWN_DEVIATIONS[c.clause] ?? c.notes}`);
      }
    }
    lines.push('');

    // Non-Compliances section
    lines.push('## Non-Compliances');
    lines.push('');
    const failClauses = clauses.filter((c) => c.status === 'FAIL');
    if (failClauses.length === 0) {
      lines.push('None.');
    } else {
      for (const c of failClauses) {
        lines.push(`- **${c.clause}** (${c.description}): ${c.notes}`);
      }
    }
    lines.push('');

    // Mobile-specific results
    const mobileResults = this.results.filter((r) => r.project === 'mobile');
    if (mobileResults.length > 0) {
      lines.push('## Mobile Viewport Results (375px)');
      lines.push('');
      lines.push('| Clause | Description | Status | Notes |');
      lines.push('|--------|-------------|--------|-------|');
      for (const c of mobileResults) {
        const statusEmoji = c.status === 'PASS' ? 'PASS' : c.status === 'FAIL' ? '**FAIL**' : c.status;
        lines.push(`| ${c.clause} | ${c.description} | ${statusEmoji} | ${c.notes.replace(/\|/g, '\\|')} |`);
      }
      lines.push('');
    }

    // Write report
    const outputDir = path.resolve(process.cwd(), 'e2e-results');
    if (!fs.existsSync(outputDir)) {
      fs.mkdirSync(outputDir, { recursive: true });
    }
    const reportPath = path.join(outputDir, 'ebatt-109-compliance.md');
    fs.writeFileSync(reportPath, lines.join('\n'), 'utf-8');

    console.log(`\n📋 EBATT-109 Compliance Report: ${reportPath}`);
    console.log(`   ${pass} PASS | ${fail} FAIL | ${deviation} DEVIATION | ${skip} SKIP (${pct}% compliance)\n`);
  }
}

export default EBATT109ComplianceReporter;
