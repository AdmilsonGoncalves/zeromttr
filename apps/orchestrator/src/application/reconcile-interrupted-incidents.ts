import { TransitionReason } from '../domain/incident-enums.js';
import { IncidentState } from '../domain/incident-state.js';
import { OrchestratorLogEvent } from '../domain/log-enums.js';
import type { IncidentRepository } from '../ports/incident-repository.port.js';
import type { LoggerPort } from '../ports/logger.port.js';

/**
 * States whose pipeline runs in-process and cannot resume after a restart. NOTIFIED is excluded: its signed decision
 * link stays valid until it expires, and terminal states need no action.
 */
const INTERRUPTIBLE_STATES: ReadonlySet<IncidentState> = new Set([
  IncidentState.RECEIVED,
  IncidentState.INVESTIGATING,
  IncidentState.ENRICHING,
  IncidentState.REMEDIATING,
  IncidentState.AWAITING_PR
]);

/**
 * Fails persisted incidents whose in-process pipeline was interrupted by a restart, so they neither stay stuck in the
 * War Room nor deduplicate new alerts for the same fingerprint.
 */
export class ReconcileInterruptedIncidents {
  public constructor(
    private readonly repository: IncidentRepository,
    private readonly logger?: LoggerPort
  ) {}

  public async execute(): Promise<string[]> {
    const reconciledIds: string[] = [];
    const incidents = await this.repository.findAll();
    for (const incident of incidents) {
      if (!INTERRUPTIBLE_STATES.has(incident.state)) {
        continue;
      }
      incident.transition(IncidentState.FAILED, TransitionReason.INTERRUPTED_BY_RESTART);
      await this.repository.save(incident);
      reconciledIds.push(incident.id);
    }

    if (reconciledIds.length > 0) {
      this.logger?.warn({
        event: OrchestratorLogEvent.INCIDENTS_RECONCILED_ON_BOOT,
        message: `Failed ${reconciledIds.length} incident(s) interrupted by a restart`,
        incidentIds: reconciledIds
      });
    }
    return reconciledIds;
  }
}
