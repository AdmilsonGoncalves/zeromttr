import { describe, it, expect } from 'vitest';
import { ReconcileInterruptedIncidents } from '../../../src/application/reconcile-interrupted-incidents.js';
import { TransitionReason } from '../../../src/domain/incident-enums.js';
import { IncidentState } from '../../../src/domain/incident-state.js';
import { Incident } from '../../../src/domain/incident.js';
import { createMockIncidentRepository } from '../../helpers/test-doubles.helper.js';

function incidentIn(state: IncidentState): Incident {
  return new Incident({
    id: `inc-${state.toLowerCase()}`,
    service: 'api-pagamentos-core',
    severity: 'critical',
    fingerprint: `alert:${state.toLowerCase()}`,
    state
  });
}

describe('ReconcileInterruptedIncidents Use Case', () => {
  it.each([
    IncidentState.RECEIVED,
    IncidentState.INVESTIGATING,
    IncidentState.ENRICHING,
    IncidentState.REMEDIATING,
    IncidentState.AWAITING_PR
  ])(
    'should fail an incident left %s by a restart so new alerts are not deduplicated',
    async (state) => {
      const incident = incidentIn(state);
      const repo = createMockIncidentRepository([incident]);

      const reconciledIds = await new ReconcileInterruptedIncidents(repo).execute();

      expect(reconciledIds).toEqual([incident.id]);
      expect(incident.state).toBe(IncidentState.FAILED);
      expect(incident.transitions.at(-1)?.reason).toBe(TransitionReason.INTERRUPTED_BY_RESTART);
      expect(repo.save).toHaveBeenCalledWith(incident);
    }
  );

  it.each([
    IncidentState.NOTIFIED,
    IncidentState.RESOLVED,
    IncidentState.REJECTED,
    IncidentState.FAILED
  ])('should keep an incident that is %s untouched', async (state) => {
    const incident = incidentIn(state);
    const repo = createMockIncidentRepository([incident]);

    const reconciledIds = await new ReconcileInterruptedIncidents(repo).execute();

    expect(reconciledIds).toEqual([]);
    expect(incident.state).toBe(state);
    expect(repo.save).not.toHaveBeenCalled();
  });
});
