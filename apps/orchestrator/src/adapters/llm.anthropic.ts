import { isObject, resolveFirstNonEmpty } from '@zeromttr/utils';
import { sanitizeHeaderValue } from '@zeromttr/utils/http';
import { LLM_PROVIDER_DEFAULTS, LlmProvider } from '../domain/llm-provider.js';
import type { RcaAndPatchSynthesis } from '../ports/reasoning.port.js';
import { BaseReasoningAdapter } from './llm.base.js';
import { postJsonWithTimeout, resolveProviderEndpoint } from './llm.http.js';
import {
  DEFAULT_LLM_MAX_OUTPUT_TOKENS,
  DEFAULT_LLM_TEMPERATURE,
  RCA_SYNTHESIS_JSON_SCHEMA,
  isUnconfiguredApiKey,
  parseAndValidateSynthesisJson,
  resolveFallbackModelName,
  validateSynthesisObject,
  type LlmCommonAdapterOptions
} from './llm.prompt.js';

const ANTHROPIC_API_VERSION = '2023-06-01';
const ANTHROPIC_SYNTHESIS_TOOL_NAME = 'submit_rca_and_patch';

export interface AnthropicAdapterOptions extends LlmCommonAdapterOptions {
  baseUrl?: string;
  anthropicVersion?: string;
}

function parseAnthropicResponse(payload: unknown): RcaAndPatchSynthesis {
  if (!isObject(payload) || !Array.isArray(payload.content)) {
    throw new Error('Empty response from Anthropic LLM');
  }

  for (const block of payload.content) {
    if (
      isObject(block) &&
      block.type === 'tool_use' &&
      block.name === ANTHROPIC_SYNTHESIS_TOOL_NAME
    ) {
      return validateSynthesisObject(block.input, 'Anthropic');
    }
  }

  const textParts: string[] = [];
  for (const block of payload.content) {
    if (isObject(block) && block.type === 'text' && typeof block.text === 'string') {
      textParts.push(block.text);
    }
  }

  return parseAndValidateSynthesisJson(textParts.join(''), 'Anthropic');
}

/**
 * Dedicated Anthropic Claude reasoning adapter calling the Messages API (`POST /v1/messages`)
 * with forced JSON-schema tool output, fail-closed PII guard, retry, and fallback model support.
 */
export class AnthropicReasoningAdapter extends BaseReasoningAdapter<string> {
  private readonly baseUrl: string;
  private readonly anthropicVersion: string;

  public constructor(apiKey?: string, modelName?: string, options: AnthropicAdapterOptions = {}) {
    const defaults = LLM_PROVIDER_DEFAULTS[LlmProvider.ANTHROPIC];
    super(
      {
        apiKey:
          apiKey !== undefined
            ? apiKey.trim()
            : resolveFirstNonEmpty(process.env.LLM_API_KEY, process.env.ANTHROPIC_API_KEY),
        modelName: resolveFirstNonEmpty(modelName, process.env.LLM_MODEL, defaults.primaryModel),
        fallbackModelName: resolveFallbackModelName(
          options.fallbackModelName,
          process.env.LLM_FALLBACK_MODEL,
          defaults.fallbackModel
        )
      },
      options
    );
    this.baseUrl = resolveFirstNonEmpty(
      options.baseUrl,
      process.env.LLM_BASE_URL,
      defaults.baseUrl,
      'https://api.anthropic.com/v1'
    );
    this.anthropicVersion = options.anthropicVersion || ANTHROPIC_API_VERSION;
  }

  protected get failureMessage(): string {
    return 'Anthropic synthesis failed';
  }

  protected prepare(): string {
    if (isUnconfiguredApiKey(this.apiKey)) {
      throw new Error('Anthropic API key is not configured');
    }
    return resolveProviderEndpoint(this.baseUrl, '/messages');
  }

  protected async invokeModel(
    endpoint: string,
    model: string,
    prompt: string,
    timeoutMs: number
  ): Promise<RcaAndPatchSynthesis> {
    const parsedBody = await postJsonWithTimeout({
      endpoint,
      headers: {
        'x-api-key': sanitizeHeaderValue(this.apiKey),
        'anthropic-version': sanitizeHeaderValue(this.anthropicVersion)
      },
      body: {
        model,
        max_tokens: DEFAULT_LLM_MAX_OUTPUT_TOKENS,
        temperature: DEFAULT_LLM_TEMPERATURE,
        system: this.systemInstruction,
        messages: [{ role: 'user', content: prompt }],
        tools: [
          {
            name: ANTHROPIC_SYNTHESIS_TOOL_NAME,
            description:
              'Submit the structured Root Cause Analysis and complete remediated source code file.',
            input_schema: RCA_SYNTHESIS_JSON_SCHEMA
          }
        ],
        tool_choice: {
          type: 'tool',
          name: ANTHROPIC_SYNTHESIS_TOOL_NAME
        }
      },
      timeoutMs,
      providerLabel: LlmProvider.ANTHROPIC
    });

    return parseAnthropicResponse(parsedBody);
  }
}
