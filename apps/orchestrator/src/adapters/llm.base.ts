import type {
  CollectedEvidence,
  RcaAndPatchSynthesis,
  ReasoningPort
} from '../ports/reasoning.port.js';
import {
  LLM_SYSTEM_INSTRUCTION,
  buildAuditedSynthesisPrompt,
  executeWithRetryAndFallback,
  resolveLlmTimeoutMs,
  type LlmCommonAdapterOptions
} from './llm.prompt.js';

export interface ReasoningModelIdentity {
  apiKey: string;
  modelName: string;
  fallbackModelName: string;
}

/**
 * Template method shared by every LLM reasoning adapter: validate the configuration, build the audited prompt, then
 * run the provider call with retry and fallback model. A provider only implements the three hooks below, so adding one
 * never touches this flow.
 *
 * `TContext` is whatever `prepare` resolves once per synthesis (for example the request endpoint) and hands to every
 * `invokeModel` attempt.
 */
export abstract class BaseReasoningAdapter<TContext = void> implements ReasoningPort {
  protected readonly apiKey: string;
  protected readonly modelName: string;
  protected readonly fallbackModelName: string;
  protected readonly systemInstruction: string;
  protected readonly maxRetries: number;
  protected readonly retryDelayMs: number;
  protected readonly timeoutMs?: number;
  protected readonly getModels?: LlmCommonAdapterOptions['getModels'];

  protected constructor(identity: ReasoningModelIdentity, options: LlmCommonAdapterOptions) {
    this.apiKey = identity.apiKey;
    this.modelName = identity.modelName;
    this.fallbackModelName = identity.fallbackModelName;
    this.systemInstruction = options.systemInstruction ?? LLM_SYSTEM_INSTRUCTION;
    this.maxRetries = options.maxRetries ?? 1;
    this.retryDelayMs = options.retryDelayMs ?? 1_000;
    this.timeoutMs = options.timeoutMs;
    this.getModels = options.getModels;
  }

  /** Message of the error thrown once the primary and fallback models both failed. */
  protected abstract get failureMessage(): string;

  /** Throws when the adapter is not usable (e.g. missing API key) and resolves per-synthesis request context. */
  protected abstract prepare(): TContext;

  /** One provider call for the given model, bounded by `timeoutMs`. */
  protected abstract invokeModel(
    context: TContext,
    model: string,
    prompt: string,
    timeoutMs: number
  ): Promise<RcaAndPatchSynthesis>;

  /**
   * Synthesizes an RCA and a patch with the provider, honoring the runtime model overrides, retries and fallback.
   */
  public async synthesizeRcaAndPatch(evidence: CollectedEvidence): Promise<RcaAndPatchSynthesis> {
    const context = this.prepare();
    const prompt = buildAuditedSynthesisPrompt(evidence);
    const timeoutMs = resolveLlmTimeoutMs(this.timeoutMs);
    const dynamicModels = this.getModels?.();

    return executeWithRetryAndFallback({
      primaryModel: dynamicModels?.modelName || this.modelName,
      fallbackModel: dynamicModels?.fallbackModelName || this.fallbackModelName,
      maxRetries: this.maxRetries,
      retryDelayMs: this.retryDelayMs,
      invoke: (model) => this.invokeModel(context, model, prompt, timeoutMs),
      fallbackErrorMessage: this.failureMessage
    });
  }
}
