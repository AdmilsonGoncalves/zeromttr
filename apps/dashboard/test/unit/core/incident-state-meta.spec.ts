import { describe, expect, it } from 'vitest';
import { UiSeverity } from '../../../src/app/core/constants.js';
import { IncidentState } from '../../../src/app/core/contract.js';
import {
  INCIDENT_STATE_META,
  incidentStateMeta
} from '../../../src/app/core/incident-state-meta.js';

describe('incident state metadata', () => {
  it('should describe every incident state', () => {
    expect(Object.keys(INCIDENT_STATE_META).sort()).toEqual(Object.values(IncidentState).sort());
  });

  it.each([
    [
      IncidentState.RECEIVED,
      false,
      false,
      'fsmHintActive',
      'githubPrOpenStatus',
      UiSeverity.SUCCESS
    ],
    [
      IncidentState.REMEDIATING,
      false,
      false,
      'fsmHintActive',
      'githubPrOpenStatus',
      UiSeverity.SUCCESS
    ],
    [
      IncidentState.NOTIFIED,
      false,
      false,
      'fsmHintNotified',
      'githubPrOpenStatus',
      UiSeverity.SUCCESS
    ],
    [
      IncidentState.RESOLVED,
      true,
      true,
      'fsmHintResolved',
      'githubPrApprovedStatus',
      UiSeverity.SUCCESS
    ],
    [
      IncidentState.REJECTED,
      true,
      true,
      'fsmHintRejected',
      'githubPrRejectedStatus',
      UiSeverity.DANGER
    ],
    [IncidentState.FAILED, true, false, 'fsmHintFailed', 'githubPrClosedStatus', UiSeverity.DANGER]
  ])(
    'should describe %s with terminal=%s decided=%s',
    (state, isTerminal, isDecided, hintKey, prLabelKey, prSeverity) => {
      const meta = incidentStateMeta(state);

      expect(meta.isTerminal).toBe(isTerminal);
      expect(meta.isDecided).toBe(isDecided);
      expect(meta.hintKey).toBe(hintKey);
      expect(meta.prBadge).toEqual({ labelKey: prLabelKey, severity: prSeverity });
    }
  );

  it('should treat a state this build does not know as an open incident', () => {
    const meta = incidentStateMeta('SOMETHING_NEW');

    expect(meta.isTerminal).toBe(false);
    expect(meta.isDecided).toBe(false);
  });

  it.each(['constructor', 'toString', '__proto__', 'hasOwnProperty'])(
    'should treat the inherited object member %s as an open incident',
    (inherited) => {
      const meta = incidentStateMeta(inherited);

      expect(meta.isTerminal).toBe(false);
      expect(meta.isDecided).toBe(false);
      expect(meta.hintKey).toBeDefined();
    }
  );
});
