import { describe, expect, it } from 'vitest';
import { buildRcaReport } from '../../../src/application/rca-report-builder.js';
import { Incident } from '../../../src/domain/incident.js';
import { IncidentState } from '../../../src/domain/incident-state.js';
import { PiiPromptGuard } from '../../../src/domain/pii-prompt-guard.js';
import type { CollectedEvidence, RcaAndPatchSynthesis } from '../../../src/ports/reasoning.port.js';

const incident = new Incident({
  id: 'inc-rca-001',
  service: 'orders-api',
  severity: 'critical',
  fingerprint: 'HighErrorRate:orders-api',
  state: IncidentState.REMEDIATING
});

const evidence: CollectedEvidence = {
  incidentId: 'inc-rca-001',
  service: 'orders-api',
  alertName: 'HighErrorRate',
  promqlSummary: { metric: 'm', p95LatencyMs: 3400 },
  traceAnalysis: {
    traceId: 'trace-rca-1',
    criticalOperation: 'db.pool.acquire',
    durationMs: 3150,
    servicesInvolved: ['orders-api', 'postgres']
  },
  logSample: 'ERROR connection pool exhausted',
  gitDiff: {
    baseRef: 'v1',
    headRef: 'v2',
    suspectCommit: 'sha-1',
    authorLogin: 'dev',
    suspectFilePath: 'src/db.ts',
    patch: '- max: 10\n+ max: 1'
  }
};

const synthesis: RcaAndPatchSynthesis = {
  summary: 'Pool saturated',
  rootCause: 'The release lowered the pool limit',
  evidenceRefs: [],
  suspectFilePath: 'src/db.ts',
  patchedContent: 'export const max = 10;',
  explanation: 'Restores the limit'
};

describe('buildRcaReport', () => {
  it('should describe the incident from the evidence when the PII audit passed', () => {
    const piiAudit = PiiPromptGuard.inspectAndEnforceFailClosed('clean evidence');

    const report = buildRcaReport(incident, evidence, synthesis, 'llm', piiAudit, 42);

    expect(report).toMatchObject({
      summary: 'Pool saturated',
      rootCause: 'The release lowered the pool limit',
      reasoningSource: 'llm',
      traceId: 'trace-rca-1',
      criticalSpan: 'db.pool.acquire',
      blastRadius: ['orders-api', 'postgres'],
      logSample: 'ERROR connection pool exhausted',
      deployVersion: 'v2',
      mitigations: ['Restores the limit'],
      grafanaAnnotationId: 42
    });
    expect(report.spans[0]).toMatchObject({ operationName: 'db.pool.acquire', durationMs: 3150 });
  });

  it('should withhold the log sample and the trace details when the PII audit failed', () => {
    const piiAudit = {
      ...PiiPromptGuard.inspectAndEnforceFailClosed('clean evidence'),
      passed: false,
      detectedTypes: ['CPF']
    };

    const report = buildRcaReport(incident, evidence, synthesis, 'fallback', piiAudit, undefined);

    expect(report.logSample).toBe('[WITHHELD DUE TO PII VIOLATION: CPF]');
    expect(report.logSample).not.toContain('connection pool');
    expect(report.criticalSpan).not.toBe('db.pool.acquire');
    expect(report.blastRadius).toEqual(['orders-api']);
    expect(report.grafanaAnnotationId).toBeUndefined();
  });
});
