import { FsmStageStatus, FsmVirtualState } from './constants.js';
import { IncidentState } from './contract.js';
import type { TranslationDictionary } from './i18n/i18n.service.js';
import { incidentStateMeta } from './incident-state-meta.js';

export interface FsmStageItem {
  state: IncidentState | FsmVirtualState;
  labelKey: keyof TranslationDictionary;
  tooltipKey: keyof TranslationDictionary;
  status: FsmStageStatus;
}

export interface FsmStagesInput {
  /** State shown on the diagram (the staged animation state when one is in progress), if an incident is selected. */
  currentState: IncidentState | undefined;
  /** Transitions of the selected incident, oldest first. */
  transitions: ReadonlyArray<{ from: IncidentState | null; to: IncidentState }>;
  /** A run was started and its first alert has not arrived yet. */
  isAwaitingStart: boolean;
}

/**
 * Builds the stages of the incident FSM diagram: completed up to the current one, the current one active, failed or
 * completed, and the rest pending. A failed incident marks the stage it failed from.
 */
export function buildFsmStages(input: FsmStagesInput): FsmStageItem[] {
  const currentState = input.currentState;
  const isAwaitingAlert = input.isAwaitingStart && !currentState;

  const orderedIncidentStages: Array<{
    state: IncidentState;
    labelKey: keyof TranslationDictionary;
    tooltipKey: keyof TranslationDictionary;
  }> = [
    {
      state: IncidentState.RECEIVED,
      labelKey: 'fsmReceivedLabel',
      tooltipKey: 'fsmReceivedTip'
    },
    {
      state: IncidentState.INVESTIGATING,
      labelKey: 'fsmInvestigatingLabel',
      tooltipKey: 'fsmInvestigatingTip'
    },
    {
      state: IncidentState.ENRICHING,
      labelKey: 'fsmEnrichingLabel',
      tooltipKey: 'fsmEnrichingTip'
    },
    {
      state: IncidentState.REMEDIATING,
      labelKey: 'fsmRemediatingLabel',
      tooltipKey: 'fsmRemediatingTip'
    },
    {
      state: IncidentState.AWAITING_PR,
      labelKey: 'fsmAwaitingPrLabel',
      tooltipKey: 'fsmAwaitingPrTip'
    },
    {
      state: IncidentState.NOTIFIED,
      labelKey: 'fsmNotifiedLabel',
      tooltipKey: 'fsmNotifiedTip'
    },
    {
      state:
        currentState === IncidentState.REJECTED ? IncidentState.REJECTED : IncidentState.RESOLVED,
      labelKey: currentState === IncidentState.REJECTED ? 'fsmRejectedLabel' : 'fsmResolvedLabel',
      tooltipKey: currentState === IncidentState.REJECTED ? 'fsmRejectedTip' : 'fsmResolvedTip'
    }
  ];

  const awaitingAlertStage: FsmStageItem = {
    state: FsmVirtualState.AWAITING_ALERT,
    labelKey: 'fsmAwaitingAlertLabel',
    tooltipKey: 'fsmAwaitingAlertTip',
    status: currentState
      ? FsmStageStatus.COMPLETED
      : isAwaitingAlert
        ? FsmStageStatus.ACTIVE
        : FsmStageStatus.PENDING
  };

  if (!currentState) {
    return [
      awaitingAlertStage,
      ...orderedIncidentStages.map((stage) => ({ ...stage, status: FsmStageStatus.PENDING }))
    ];
  }

  if (currentState === IncidentState.FAILED) {
    const transitions = input.transitions;
    const failedTransition = [...transitions].reverse().find((t) => t.to === IncidentState.FAILED);
    const failedFromState = failedTransition?.from ?? null;
    const failedIdx = failedFromState
      ? orderedIncidentStages.findIndex((stage) => stage.state === failedFromState)
      : -1;

    if (failedIdx >= 0) {
      return [
        awaitingAlertStage,
        ...orderedIncidentStages.map((stage, idx) => {
          if (idx < failedIdx) {
            return { ...stage, status: FsmStageStatus.COMPLETED };
          }
          if (idx === failedIdx) {
            return {
              ...stage,
              labelKey: 'fsmFailedLabel' as const,
              status: FsmStageStatus.FAILED
            };
          }
          return { ...stage, status: FsmStageStatus.PENDING };
        })
      ];
    }

    const visited = new Set<IncidentState>(
      transitions.map((t) => t.to).filter((s) => s !== IncidentState.FAILED)
    );
    let failedMarked = false;
    return [
      awaitingAlertStage,
      ...orderedIncidentStages.map((stage) => {
        if (visited.has(stage.state)) {
          return { ...stage, status: FsmStageStatus.COMPLETED };
        }
        if (!failedMarked) {
          failedMarked = true;
          return {
            ...stage,
            labelKey: 'fsmFailedLabel' as const,
            status: FsmStageStatus.FAILED
          };
        }
        return { ...stage, status: FsmStageStatus.PENDING };
      })
    ];
  }

  const activeIdx = orderedIncidentStages.findIndex((s) => s.state === currentState);
  const isTerminal = incidentStateMeta(currentState).isDecided;

  return [
    awaitingAlertStage,
    ...orderedIncidentStages.map((stage, idx) => {
      if (idx < activeIdx) {
        return { ...stage, status: FsmStageStatus.COMPLETED };
      }
      if (idx === activeIdx) {
        return {
          ...stage,
          status:
            currentState === IncidentState.REJECTED
              ? FsmStageStatus.FAILED
              : isTerminal
                ? FsmStageStatus.COMPLETED
                : FsmStageStatus.ACTIVE
        };
      }
      return { ...stage, status: FsmStageStatus.PENDING };
    })
  ];
}

/**
 * Hint shown under the FSM diagram: waiting for the first alert, idle, or the one of the displayed state.
 */
export function resolveFsmHintKey(
  state: IncidentState | undefined,
  isAwaitingStart: boolean
): keyof TranslationDictionary {
  if (!state) {
    return isAwaitingStart ? 'fsmHintAwaitingAlert' : 'fsmHintIdle';
  }
  return incidentStateMeta(state).hintKey;
}
