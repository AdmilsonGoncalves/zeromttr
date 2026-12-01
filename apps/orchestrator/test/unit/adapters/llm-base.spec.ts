import { describe, expect, it, vi } from 'vitest';
import { BaseReasoningAdapter } from '../../../src/adapters/llm.base.js';
import type { LlmCommonAdapterOptions } from '../../../src/adapters/llm.prompt.js';
import type { CollectedEvidence, RcaAndPatchSynthesis } from '../../../src/ports/reasoning.port.js';

const evidence: CollectedEvidence = {
  incidentId: 'inc-base-001',
  service: 'orders-api',
  alertName: 'HighErrorRate',
  promqlSummary: { metric: 'http_server_duration_milliseconds_bucket', p95LatencyMs: 3400 },
  traceAnalysis: {
    traceId: 'trace-base-123',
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
    suspectFileContent: 'export const pool = { max: 1 };\n'
  }
};

const synthesis: RcaAndPatchSynthesis = {
  summary: 'Pool saturated after the limit dropped to 1.',
  rootCause: 'The release lowered the pool limit.',
  evidenceRefs: ['trace-base-123'],
  suspectFilePath: 'src/db.ts',
  patchedContent: 'export const pool = { max: 10 };\n',
  explanation: 'Restores the pool limit.',
  reasoningSource: 'llm'
};

class StubProviderAdapter extends BaseReasoningAdapter<{ endpoint: string }> {
  public readonly calls: string[] = [];

  public constructor(
    private readonly behavior: (model: string) => Promise<RcaAndPatchSynthesis>,
    options: LlmCommonAdapterOptions = {},
    private readonly configured = true
  ) {
    super({ apiKey: 'key', modelName: 'primary', fallbackModelName: 'secondary' }, options);
  }

  protected get failureMessage(): string {
    return 'Stub synthesis failed';
  }

  protected prepare(): { endpoint: string } {
    if (!this.configured) {
      throw new Error('Stub API key is not configured');
    }
    return { endpoint: 'https://stub.example/v1' };
  }

  protected async invokeModel(
    context: { endpoint: string },
    model: string
  ): Promise<RcaAndPatchSynthesis> {
    this.calls.push(`${context.endpoint}:${model}`);
    return this.behavior(model);
  }
}

describe('BaseReasoningAdapter', () => {
  it('should run the provider hook with the prepared context and return its synthesis', async () => {
    const adapter = new StubProviderAdapter(async () => synthesis);

    await expect(adapter.synthesizeRcaAndPatch(evidence)).resolves.toEqual(synthesis);
    expect(adapter.calls).toEqual(['https://stub.example/v1:primary']);
  });

  it('should fail before calling the provider when the adapter is not configured', async () => {
    const behavior = vi.fn(async () => synthesis);
    const adapter = new StubProviderAdapter(behavior, {}, false);

    await expect(adapter.synthesizeRcaAndPatch(evidence)).rejects.toThrow('not configured');
    expect(behavior).not.toHaveBeenCalled();
  });

  it('should retry the primary model and then fall back to the secondary model', async () => {
    const adapter = new StubProviderAdapter(
      async (model) => {
        if (model === 'primary') {
          throw new Error('primary overloaded');
        }
        return synthesis;
      },
      { maxRetries: 1, retryDelayMs: 1 }
    );

    await expect(adapter.synthesizeRcaAndPatch(evidence)).resolves.toEqual(synthesis);
    expect(adapter.calls).toEqual([
      'https://stub.example/v1:primary',
      'https://stub.example/v1:primary',
      'https://stub.example/v1:secondary'
    ]);
  });

  it('should prefer the models configured at runtime over the constructor ones', async () => {
    const adapter = new StubProviderAdapter(async () => synthesis, {
      getModels: () => ({ modelName: 'runtime-primary', fallbackModelName: 'runtime-secondary' })
    });

    await adapter.synthesizeRcaAndPatch(evidence);

    expect(adapter.calls).toEqual(['https://stub.example/v1:runtime-primary']);
  });

  it('should report the provider failure message when both models fail', async () => {
    const adapter = new StubProviderAdapter(
      async () => {
        throw new Error('down');
      },
      { maxRetries: 0, retryDelayMs: 1 }
    );

    await expect(adapter.synthesizeRcaAndPatch(evidence)).rejects.toThrow(
      /down|Stub synthesis failed/
    );
  });
});
