import { describe, expect, it } from 'vitest';
import { FsmStageStatus, FsmVirtualState } from '../../../src/app/core/constants.js';
import { IncidentState } from '../../../src/app/core/contract.js';
import { buildFsmStages, resolveFsmHintKey } from '../../../src/app/core/fsm-stages.js';

const S = IncidentState;
const ORDER = [
  FsmVirtualState.AWAITING_ALERT,
  S.RECEIVED,
  S.INVESTIGATING,
  S.ENRICHING,
  S.REMEDIATING,
  S.AWAITING_PR,
  S.NOTIFIED,
  S.RESOLVED
];

function statuses(
  currentState: IncidentState | undefined,
  options: {
    transitions?: Array<{ from: IncidentState | null; to: IncidentState }>;
    isAwaitingStart?: boolean;
  } = {}
): FsmStageStatus[] {
  return buildFsmStages({
    currentState,
    transitions: options.transitions ?? [],
    isAwaitingStart: options.isAwaitingStart ?? false
  }).map((stage) => stage.status);
}

const { COMPLETED: DONE, ACTIVE, PENDING, FAILED } = FsmStageStatus;

describe('buildFsmStages', () => {
  it('should always draw the awaiting-alert stage followed by the seven incident stages', () => {
    const stages = buildFsmStages({
      currentState: undefined,
      transitions: [],
      isAwaitingStart: false
    });

    expect(stages.map((stage) => stage.state)).toEqual(ORDER);
  });

  it.each([
    ['nothing was started', false, [PENDING, ...Array(7).fill(PENDING)]],
    ['a run is waiting for its first alert', true, [ACTIVE, ...Array(7).fill(PENDING)]]
  ])('should show the idle diagram when %s', (_label, isAwaitingStart, expected) => {
    expect(statuses(undefined, { isAwaitingStart })).toEqual(expected);
  });

  it.each([
    [S.RECEIVED, [DONE, ACTIVE, PENDING, PENDING, PENDING, PENDING, PENDING, PENDING]],
    [S.ENRICHING, [DONE, DONE, DONE, ACTIVE, PENDING, PENDING, PENDING, PENDING]],
    [S.NOTIFIED, [DONE, DONE, DONE, DONE, DONE, DONE, ACTIVE, PENDING]],
    [S.RESOLVED, [DONE, DONE, DONE, DONE, DONE, DONE, DONE, DONE]],
    [S.REJECTED, [DONE, DONE, DONE, DONE, DONE, DONE, DONE, FAILED]]
  ])('should progress through %s', (state, expected) => {
    expect(statuses(state)).toEqual(expected);
  });

  it('should label the last stage as rejected or resolved by the decision', () => {
    const rejected = buildFsmStages({
      currentState: S.REJECTED,
      transitions: [],
      isAwaitingStart: false
    });
    const resolved = buildFsmStages({
      currentState: S.RESOLVED,
      transitions: [],
      isAwaitingStart: false
    });

    expect(rejected[7]).toMatchObject({ state: S.REJECTED, labelKey: 'fsmRejectedLabel' });
    expect(resolved[7]).toMatchObject({ state: S.RESOLVED, labelKey: 'fsmResolvedLabel' });
  });

  describe('a failed incident', () => {
    it('should mark the stage it failed from and leave the later ones pending', () => {
      const stages = buildFsmStages({
        currentState: S.FAILED,
        transitions: [
          { from: null, to: S.RECEIVED },
          { from: S.RECEIVED, to: S.INVESTIGATING },
          { from: S.INVESTIGATING, to: S.FAILED }
        ],
        isAwaitingStart: false
      });

      expect(stages.map((stage) => stage.status)).toEqual([
        DONE,
        DONE,
        FAILED,
        PENDING,
        PENDING,
        PENDING,
        PENDING,
        PENDING
      ]);
      expect(stages[2]).toMatchObject({ state: S.INVESTIGATING, labelKey: 'fsmFailedLabel' });
    });

    it('should mark the first stage that was never reached when the failing stage is unknown', () => {
      const stages = buildFsmStages({
        currentState: S.FAILED,
        transitions: [
          { from: null, to: S.RECEIVED },
          { from: S.RECEIVED, to: S.INVESTIGATING },
          { from: null, to: S.FAILED }
        ],
        isAwaitingStart: false
      });

      expect(stages.map((stage) => stage.status)).toEqual([
        DONE,
        DONE,
        DONE,
        FAILED,
        PENDING,
        PENDING,
        PENDING,
        PENDING
      ]);
    });

    it('should mark the first stage when the incident failed with no history at all', () => {
      expect(statuses(S.FAILED)[1]).toBe(FAILED);
    });
  });
});

describe('resolveFsmHintKey', () => {
  it.each([
    [undefined, true, 'fsmHintAwaitingAlert'],
    [undefined, false, 'fsmHintIdle'],
    [S.INVESTIGATING, false, 'fsmHintActive'],
    [S.NOTIFIED, false, 'fsmHintNotified'],
    [S.RESOLVED, true, 'fsmHintResolved'],
    [S.REJECTED, false, 'fsmHintRejected'],
    [S.FAILED, false, 'fsmHintFailed']
  ])('should hint for state %s (awaiting start: %s)', (state, isAwaitingStart, expected) => {
    expect(resolveFsmHintKey(state, isAwaitingStart)).toBe(expected);
  });
});
