import { IncidentEventType } from '../domain/incident-enums.js';
import type { IncidentTransition } from '../domain/incident-state.js';
import type { EventBroadcasterPort } from '../ports/event-broadcaster.port.js';

/**
 * Publishes an incident FSM transition on the event stream with the payload every consumer expects.
 */
export function broadcastTransition(
  broadcaster: EventBroadcasterPort,
  incidentId: string,
  transition: IncidentTransition
): void {
  broadcaster.broadcast(IncidentEventType.TRANSITION, {
    incidentId,
    from: transition.from,
    to: transition.to,
    at: transition.at,
    reason: transition.reason
  });
}
