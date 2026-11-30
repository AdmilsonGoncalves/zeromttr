import { UiSeverity } from './constants.js';
import { IncidentState } from './contract.js';
import type { TranslationDictionary } from './i18n/i18n.service.js';

export interface IncidentStateMeta {
  /** No further transition happens: the incident is closed (decided or failed). */
  readonly isTerminal: boolean;
  /** An on-call decision closed the incident (approved or rejected). */
  readonly isDecided: boolean;
  /** Hint shown under the FSM diagram while the state is displayed. */
  readonly hintKey: keyof TranslationDictionary;
  /** Label and severity of the remediation pull request badge while the state is displayed. */
  readonly prBadge: {
    readonly labelKey: keyof TranslationDictionary;
    readonly severity: UiSeverity;
  };
}

const ACTIVE: IncidentStateMeta = {
  isTerminal: false,
  isDecided: false,
  hintKey: 'fsmHintActive',
  prBadge: { labelKey: 'githubPrOpenStatus', severity: UiSeverity.SUCCESS }
};

/**
 * Per-state behavior of the War Room. Adding an incident state means adding one entry here: the Record type makes the
 * compiler reject a table that misses it, instead of leaving an if-chain elsewhere to be updated by hand.
 */
export const INCIDENT_STATE_META: Readonly<Record<IncidentState, IncidentStateMeta>> = {
  [IncidentState.RECEIVED]: ACTIVE,
  [IncidentState.INVESTIGATING]: ACTIVE,
  [IncidentState.ENRICHING]: ACTIVE,
  [IncidentState.REMEDIATING]: ACTIVE,
  [IncidentState.AWAITING_PR]: ACTIVE,
  [IncidentState.NOTIFIED]: { ...ACTIVE, hintKey: 'fsmHintNotified' },
  [IncidentState.RESOLVED]: {
    isTerminal: true,
    isDecided: true,
    hintKey: 'fsmHintResolved',
    prBadge: { labelKey: 'githubPrApprovedStatus', severity: UiSeverity.SUCCESS }
  },
  [IncidentState.REJECTED]: {
    isTerminal: true,
    isDecided: true,
    hintKey: 'fsmHintRejected',
    prBadge: { labelKey: 'githubPrRejectedStatus', severity: UiSeverity.DANGER }
  },
  [IncidentState.FAILED]: {
    isTerminal: true,
    isDecided: false,
    hintKey: 'fsmHintFailed',
    prBadge: { labelKey: 'githubPrClosedStatus', severity: UiSeverity.DANGER }
  }
};

/**
 * Metadata of a state received from the API, tolerating a value this build does not know yet.
 */
export function incidentStateMeta(state: string): IncidentStateMeta {
  // Own properties only: a state such as 'constructor' must not resolve to an inherited member of Object.prototype
  return Object.prototype.hasOwnProperty.call(INCIDENT_STATE_META, state)
    ? INCIDENT_STATE_META[state as IncidentState]
    : ACTIVE;
}
