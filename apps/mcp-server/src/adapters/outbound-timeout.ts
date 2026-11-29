/**
 * Default ceiling for outbound HTTP calls, so a slow upstream cannot hang an MCP tool call indefinitely.
 */
export const DEFAULT_OUTBOUND_TIMEOUT_MS = 10_000;

/**
 * Builds the abort signal applied to every outbound adapter request.
 */
export function outboundTimeoutSignal(timeoutMs?: number): AbortSignal {
  const effectiveTimeoutMs =
    timeoutMs !== undefined && Number.isFinite(timeoutMs) && timeoutMs > 0
      ? timeoutMs
      : DEFAULT_OUTBOUND_TIMEOUT_MS;
  return AbortSignal.timeout(effectiveTimeoutMs);
}
