import { describe, expect, it } from 'vitest';
import {
  RCA_SYNTHESIS_JSON_SCHEMA,
  buildSynthesisPrompt
} from '../../../src/adapters/llm.prompt.js';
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

describe('RCA_SYNTHESIS_JSON_SCHEMA', () => {
  it('should keep the exact contract providers received before it was derived from the Zod schema', () => {
    expect(RCA_SYNTHESIS_JSON_SCHEMA).toEqual({
      type: 'object',
      properties: {
        summary: {
          type: 'string',
          description: 'Executive summary of the incident in 1 paragraph'
        },
        rootCause: {
          type: 'string',
          description: 'Detailed technical explanation of the root cause found in the code'
        },
        evidenceRefs: {
          type: 'array',
          items: { type: 'string' },
          description: 'List of evidence references'
        },
        suspectFilePath: { type: 'string', description: 'Path of the remediated file' },
        patchedContent: {
          type: 'string',
          description: 'Complete content of the fixed file ready to commit'
        },
        explanation: {
          type: 'string',
          description:
            'Explanation of the change made in the patch and how it resolves the incident'
        }
      },
      required: [
        'summary',
        'rootCause',
        'evidenceRefs',
        'suspectFilePath',
        'patchedContent',
        'explanation'
      ],
      additionalProperties: false
    });
  });
});
