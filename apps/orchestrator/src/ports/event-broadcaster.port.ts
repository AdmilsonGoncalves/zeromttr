/**
 * Outbound port that pushes real-time incident events (created, transition, RCA, remediation, notified...) to every
 * connected War Room client. Implemented by the SSE adapter (`SseEventBroadcaster`); payloads must never carry
 * secrets such as the HMAC decision signatures.
 */
export interface EventBroadcasterPort {
  /**
   * Fire-and-forget delivery of `data` under the event name `event` (an `IncidentEventType` value) to all subscribers.
   */
  broadcast(event: string, data: unknown): void;
}
