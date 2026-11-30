/**
 * Default ceiling for each outbound HTTP request, so a slow upstream cannot hang an MCP tool call indefinitely. It is
 * a per-request bound below the orchestrator's 30 s `MCP_TIMEOUT_MS`; tools that chain several requests (e.g. the
 * deploy-diff inspection) can still exceed that deadline, in which case the orchestrator reports a generic timeout.
 */
export const DEFAULT_OUTBOUND_TIMEOUT_MS = 20_000;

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
