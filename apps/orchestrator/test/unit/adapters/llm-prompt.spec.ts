import { describe, expect, it } from 'vitest';
import { buildSynthesisPrompt } from '../../../src/adapters/llm.prompt.js';
import type { CollectedEvidence } from '../../../src/ports/reasoning.port.js';

const evidence: CollectedEvidence = {
  incidentId: 'inc-prompt-001',
  service: 'orders-api',
  alertName: 'HighErrorRate',
  promqlSummary: { metric: 'http_server_duration_milliseconds_bucket', p95LatencyMs: 3400 },
  traceAnalysis: {
    traceId: 'trace-prompt-123',
    criticalOperation: 'db.pool.acquire',
    durationMs: 3150,
    servicesInvolved: ['orders-api']
  },
  logSample: 'ERROR connection pool exhausted',
  gitDiff: {
    baseRef: 'v1.0.0',
    headRef: 'v1.0.1',
    suspectCommit: 'sha-999',
    authorLogin: 'dev',
    suspectFilePath: 'src/db.ts',
    patch: '- max: 10\n+ max: 1',
    suspectFileContent: 'export const pool = { max: 1 };\n',
    baselineFileContent: 'export const pool = { max: 10 }; // BASELINE_MARKER\n'
  }
};

describe('buildSynthesisPrompt', () => {
  it('should send the degraded source once and keep the healthy baseline out of the prompt', () => {
    const prompt = buildSynthesisPrompt(evidence);

    expect(prompt).toContain('export const pool = { max: 1 };');
    expect(prompt).not.toContain('BASELINE_MARKER');
    expect(prompt).not.toContain('baselineFileContent');
    expect(prompt.match(/export const pool = \{ max: 1 \};/g)).toHaveLength(1);
  });
});
