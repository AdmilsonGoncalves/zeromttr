import { describe, expect, it, vi } from 'vitest';
import { broadcastTransition } from '../../../src/application/broadcast-transition.js';
import { IncidentEventType } from '../../../src/domain/incident-enums.js';
import { IncidentState } from '../../../src/domain/incident-state.js';
import type { EventBroadcasterPort } from '../../../src/ports/event-broadcaster.port.js';

describe('broadcastTransition', () => {
  it.each([
    ['a transition with a reason', 'Pipeline failed'],
    ['a transition without a reason', undefined]
  ])('should publish %s with the incident id and the FSM fields', (_label, reason) => {
    const broadcaster: EventBroadcasterPort = { broadcast: vi.fn() };

    broadcastTransition(broadcaster, 'inc-1', {
      from: IncidentState.RECEIVED,
      to: IncidentState.FAILED,
      at: '2026-11-30T12:00:00.000Z',
      reason
    });

    expect(broadcaster.broadcast).toHaveBeenCalledExactlyOnceWith(IncidentEventType.TRANSITION, {
      incidentId: 'inc-1',
      from: IncidentState.RECEIVED,
      to: IncidentState.FAILED,
      at: '2026-11-30T12:00:00.000Z',
      reason
    });
  });
});
