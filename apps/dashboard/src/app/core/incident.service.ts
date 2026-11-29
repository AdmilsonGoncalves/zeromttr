import { computed, Injectable, signal } from '@angular/core';
import {
  diffInSeconds,
  isArray,
  isFilled,
  isNonEmptyArray,
  isNonEmptyString,
  isNumber,
  percentage,
  round,
  safeJsonParse,
  toErrorMessage
} from '@zeromttr/utils';
import { CONTENT_TYPE, HTTP_HEADERS, HTTP_STATUS } from '@zeromttr/utils/http';
import {
  type AlertSuppressedEvent,
  AlertSuppressedEventSchema,
  DecisionAction,
  type DecisionPayload,
  type DemoConfigResponse,
  DecisionSource,
  type IncidentCreatedEvent,
  type IncidentDecisionAction,
  type IncidentDecisionEvent,
  type IncidentDetail,
  type IncidentDocsEvent,
  IncidentEventType,
  IncidentExecutionMode,
  type IncidentFinopsEvent,
  type IncidentLlmFailedEvent,
  IncidentLlmFailedEventSchema,
  type IncidentMode,
  type IncidentNotifiedEvent,
  type IncidentRcaEvent,
  type IncidentRemediationEvent,
  IncidentState,
  type IncidentTransitionEvent,
  ReasoningProvider,
  type ReasoningSource,
  type SimulateDecisionPayload,
  type TargetCapabilities,
  type TargetSaturation,
  type TargetStatusResponse
} from './contract.js';
import {
  DecisionUiStatus,
  FsmStageStatus,
  FsmVirtualState,
  TimelineStepStatus,
  UiSeverity
} from './constants.js';
import type { TranslationDictionary } from './i18n/i18n.service.js';

export interface TimelineStepItem {
  id: number;
  titleKey: keyof TranslationDictionary;
  descKey: keyof TranslationDictionary;
  status: TimelineStepStatus;
  icon: string;
  badge?: string;
  badgeSeverity?: UiSeverity;
}

export interface DemoActionResult {
  ok: boolean;
  status?: number;
  error?: string;
  errorCode?: string;
  retryAfterSeconds?: number;
}

export interface FsmStageItem {
  state: IncidentState | FsmVirtualState;
  labelKey: keyof TranslationDictionary;
  tooltipKey: keyof TranslationDictionary;
  status: FsmStageStatus;
}

export interface TelemetryHistoryPoint {
  timestampMs: number;
  label: string;
  requestsPerSecond: number;
  errorRate5xxPercent: number;
  p95LatencyMs: number;
  poolActive: number;
  poolWaiting: number;
  poolMax: number;
  saturationResourceLabel?: string;
  healthyTrafficActive: boolean;
}

function resolveTargetSaturation(
  metrics: TargetStatusResponse['metrics'] | null | undefined
): TargetSaturation | null {
  if (!metrics) {
    return null;
  }
  if (metrics.saturation) {
    return metrics.saturation;
  }
  if ([metrics.poolActive, metrics.poolWaiting, metrics.poolMax].some(isFilled)) {
    return {
      resourceLabel: 'DB Pool',
      active: metrics.poolActive ?? 0,
      waiting: metrics.poolWaiting ?? 0,
      max: metrics.poolMax ?? 0
    };
  }
  return null;
}

const LIVE_DEMO_KEY_STORAGE_KEY = 'zeromttr_live_demo_key';
const ACTIVE_MODE_STORAGE_KEY = 'zeromttr_active_mode';
const VISUAL_STEP_INTERVAL_MS = 450;
const MAX_TELEMETRY_HISTORY_POINTS = 45;
const GRAFANA_ALERT_WAIT_WARNING_SECONDS = 45;
const HUMAN_SESSION_EXPIRES_IN_HEADER = 'X-Human-Session-Expires-In';
const HUMAN_SESSION_EXPIRY_MARGIN_SECONDS = 5;
// A hung status request must not freeze polling, which skips ticks while a poll is pending
const TARGET_STATUS_TIMEOUT_MS = 5_000;
const MAX_TIMER_DELAY_MS = 2_147_483_647;

/**
 * Signal-based state manager handling SSE incident streaming, polling, demo triggers, and signed decisions.
 */
@Injectable({
  providedIn: 'root'
})
export class IncidentService {
  private eventSource: EventSource | null = null;
  private liveWaitTimer: ReturnType<typeof setInterval> | null = null;
  private targetStatusPollTimer: ReturnType<typeof setInterval> | null = null;
  private sseReconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private visualStepTimer: ReturnType<typeof setTimeout> | null = null;
  private demoConfigRetryTimer: ReturnType<typeof setTimeout> | null = null;
  private humanSessionExpiryTimer: ReturnType<typeof setTimeout> | null = null;
  /** Start order of requests that can observe the human session; only the newest observation applies. */
  private humanSessionRequestSeq = 0;
  private humanSessionAppliedSeq = 0;
  private demoConfigRetryResolve: (() => void) | null = null;
  private demoConfigAbortController: AbortController | null = null;
  private demoConfigInFlight: Promise<void> | null = null;
  private demoConfigLoaded = false;
  private demoConfigCancelToken = 0;
  private visualStateQueue: IncidentState[] = [];
  private readonly dismissedIncidentIds = new Set<string>();
  private activeIncidentFetchToken = 0;
  private syncFallbackGeneration = 0;
  private isSyncingFallback = false;
  private readonly incidentUpdateGeneration = new Map<string, number>();
  private chaosTriggeredAtMs = 0;
  private activeModeModifiedByUser = false;
  private liveWaitWarningEmitted = false;
  private lastNotifiedSuppressionKey: string | null = null;
  private readonly alertSuppressedListeners = new Set<(event: AlertSuppressedEvent) => void>();
  private readonly llmFailedListeners = new Set<(event: IncidentLlmFailedEvent) => void>();
  private readonly liveWaitExceededListeners = new Set<(seconds: number) => void>();

  readonly currentIncident = signal<IncidentDetail | null>(null);
  readonly lastSuppressedAlert = signal<AlertSuppressedEvent | null>(null);
  readonly lastLlmFailure = signal<IncidentLlmFailedEvent | null>(null);
  readonly targetStatus = signal<TargetStatusResponse | null>(null);
  readonly targetServiceName = computed<string>(() => this.targetStatus()?.service ?? '');
  readonly targetCapabilities = computed<TargetCapabilities>(
    () =>
      this.targetStatus()?.capabilities ?? {
        chaosSimulation: false,
        healthyTrafficToggle: false
      }
  );
  readonly targetMetrics = computed(() => this.targetStatus()?.metrics ?? null);
  readonly targetSaturation = computed<TargetSaturation | null>(() =>
    resolveTargetSaturation(this.targetMetrics())
  );
  readonly demoModeEnabled = signal<boolean>(false);
  readonly requireDemoKey = signal<boolean>(true);
  readonly telemetryHistory = signal<TelemetryHistoryPoint[]>([]);
  readonly sseConnected = signal<boolean>(false);
  readonly activeMode = signal<IncidentMode>(IncidentExecutionMode.REPLAY);
  readonly liveDemoKey = signal<string>('');
  readonly publicLiveDemo = signal<boolean>(false);
  readonly turnstileSiteKey = signal<string | null>(null);
  readonly turnstileRequired = signal<boolean>(false);
  readonly turnstileToken = signal<string | null>(null);
  readonly turnstileResetCounter = signal<number>(0);
  readonly turnstileVerified = signal<boolean>(false);
  readonly humanSessionEnabled = signal<boolean>(false);
  readonly isSimulationLockedByTurnstile = computed<boolean>(
    () =>
      this.turnstileRequired() &&
      !this.turnstileVerified() &&
      !isNonEmptyString(this.turnstileToken())
  );
  readonly isSimulating = signal<boolean>(false);
  readonly isResetting = signal<boolean>(false);
  readonly isSimulatingDecision = signal<boolean>(false);
  private targetStatusRequestSeq = 0;
  private targetStatusPollPending = false;
  private simulateDecisionInFlight: Promise<DemoActionResult> | null = null;
  readonly isTogglingTraffic = signal<boolean>(false);
  readonly awaitingIncidentStart = signal<boolean>(false);
  readonly liveWaitSeconds = signal<number>(0);
  readonly stagedSseState = signal<IncidentState | null>(null);
  readonly decisionStatus = signal<DecisionUiStatus>(DecisionUiStatus.IDLE);
  readonly decisionStatusCode = signal<number | null>(null);
  readonly decisionError = signal<string | null>(null);
  readonly loadError = signal<string | null>(null);

  readonly displayedFsmState = computed<IncidentState | undefined>(() => {
    const incident = this.currentIncident();
    if (!incident) {
      return undefined;
    }
    return this.stagedSseState() ?? incident.state;
  });

  readonly isWorkflowRunning = computed<boolean>(() => {
    if (this.isSimulating() || this.awaitingIncidentStart()) {
      return true;
    }
    const state = this.displayedFsmState();
    return (
      state === IncidentState.RECEIVED ||
      state === IncidentState.INVESTIGATING ||
      state === IncidentState.ENRICHING ||
      state === IncidentState.REMEDIATING ||
      state === IncidentState.AWAITING_PR
    );
  });

  constructor() {
    try {
      const savedKey = globalThis.localStorage?.getItem(LIVE_DEMO_KEY_STORAGE_KEY);
      if (isNonEmptyString(savedKey)) {
        this.liveDemoKey.set(savedKey);
      }
      const savedMode = globalThis.localStorage?.getItem(ACTIVE_MODE_STORAGE_KEY);
      if (savedMode === IncidentExecutionMode.LIVE && isNonEmptyString(this.liveDemoKey())) {
        this.activeMode.set(IncidentExecutionMode.LIVE);
      }
    } catch {
      // Ignore storage access errors in headless/SSR environments
    }
  }

  readonly finopsReduction = computed<number>(() => {
    const finops = this.currentIncident()?.finops;
    if (!isFilled(finops)) {
      return 0;
    }
    return round(finops.payloadReductionPercent, 1);
  });

  readonly estimatedTokensSaved = computed<number>(() => {
    const finops = this.currentIncident()?.finops;
    if (!isFilled(finops)) {
      return 0;
    }
    return finops.estimatedTokensSaved;
  });

  readonly evidenceCoveragePercent = computed<number>(() => {
    const rca = this.currentIncident()?.rca;
    if (!isFilled(rca)) {
      return 0;
    }
    if (rca.signalsTotal > 0) {
      return round(percentage(rca.signalsCollected, rca.signalsTotal, 0));
    }
    return rca.evidenceCoveragePercent;
  });

  readonly signalsRatio = computed<string>(() => {
    const rca = this.currentIncident()?.rca;
    if (!isFilled(rca)) {
      return '0/4';
    }
    return `${rca.signalsCollected}/${rca.signalsTotal}`;
  });

  readonly reasoningSource = computed<ReasoningSource | null>(() => {
    return this.currentIncident()?.rca?.reasoningSource ?? null;
  });

  readonly isPiiPassed = computed<boolean | null>(() => {
    const audit = this.currentIncident()?.rca?.piiGuardAudit;
    return audit ? audit.passed : null;
  });

  readonly ttdDisplay = computed<string>(() => {
    const sec = this.currentIncident()?.rca?.diagnosisSeconds;
    if (isNumber(sec)) {
      return `${sec}s`;
    }
    return '--';
  });

  readonly ttprDisplay = computed<string>(() => {
    const incident = this.currentIncident();
    if (!incident) {
      return '--';
    }
    const prTransition = incident.transitions?.find(
      (t) => t.to === IncidentState.AWAITING_PR || t.to === IncidentState.NOTIFIED
    );
    if (isNonEmptyString(incident.startedAt) && prTransition) {
      const diffSec = diffInSeconds(incident.startedAt, prTransition.at).toFixed(1);
      return `${diffSec}s`;
    }
    return '--';
  });

  readonly leakedPatternsCount = computed<number>(() => {
    return this.currentIncident()?.rca?.piiGuardAudit.leakedPatternsDetected ?? 0;
  });

  readonly fsmStages = computed<FsmStageItem[]>(() => {
    const incident = this.currentIncident();
    const currentState = this.displayedFsmState();
    const isAwaitingAlert = this.awaitingIncidentStart() && !currentState;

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
      const transitions = incident?.transitions ?? [];
      const failedTransition = [...transitions]
        .reverse()
        .find((t) => t.to === IncidentState.FAILED);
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
    const isTerminal =
      currentState === IncidentState.RESOLVED || currentState === IncidentState.REJECTED;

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
  });

  readonly fsmHintKey = computed<keyof TranslationDictionary>(() => {
    const state = this.displayedFsmState();
    if (!state) {
      return this.awaitingIncidentStart() ? 'fsmHintAwaitingAlert' : 'fsmHintIdle';
    }
    if (state === IncidentState.NOTIFIED) {
      return 'fsmHintNotified';
    }
    if (state === IncidentState.RESOLVED) {
      return 'fsmHintResolved';
    }
    if (state === IncidentState.REJECTED) {
      return 'fsmHintRejected';
    }
    if (state === IncidentState.FAILED) {
      return 'fsmHintFailed';
    }
    return 'fsmHintActive';
  });

  readonly timelineSteps = computed<TimelineStepItem[]>(() => {
    const incident = this.currentIncident();
    const state: IncidentState | null = incident?.state ?? null;

    const isDone = (targetStates: IncidentState[]): boolean => {
      return state !== null && targetStates.includes(state);
    };

    const isCurrent = (targetState: IncidentState): boolean => {
      return state !== null && state === targetState;
    };

    const rca = incident?.rca;

    const steps: TimelineStepItem[] = [
      {
        id: 1,
        titleKey: 'step1Title',
        descKey: 'step1Desc',
        status: isDone([
          IncidentState.RECEIVED,
          IncidentState.INVESTIGATING,
          IncidentState.ENRICHING,
          IncidentState.REMEDIATING,
          IncidentState.AWAITING_PR,
          IncidentState.NOTIFIED,
          IncidentState.RESOLVED,
          IncidentState.REJECTED
        ])
          ? 'completed'
          : 'pending',
        icon: 'pi pi-bolt',
        badge: 'p99 > 2000ms',
        badgeSeverity: 'danger'
      },
      {
        id: 2,
        titleKey: 'step2Title',
        descKey: 'step2Desc',
        status: isDone([
          IncidentState.INVESTIGATING,
          IncidentState.ENRICHING,
          IncidentState.REMEDIATING,
          IncidentState.AWAITING_PR,
          IncidentState.NOTIFIED,
          IncidentState.RESOLVED,
          IncidentState.REJECTED
        ])
          ? 'completed'
          : isCurrent(IncidentState.RECEIVED)
            ? 'in-progress'
            : 'pending',
        icon: 'pi pi-chart-line',
        badge: '+50% (PromQL & Exemplar)',
        badgeSeverity: 'info'
      },
      {
        id: 3,
        titleKey: 'step3Title',
        descKey: 'step3Desc',
        status: isDone([
          IncidentState.ENRICHING,
          IncidentState.REMEDIATING,
          IncidentState.AWAITING_PR,
          IncidentState.NOTIFIED,
          IncidentState.RESOLVED,
          IncidentState.REJECTED
        ])
          ? 'completed'
          : isCurrent(IncidentState.INVESTIGATING)
            ? 'in-progress'
            : 'pending',
        icon: 'pi pi-clock',
        badge: '+25% (Tempo Span)',
        badgeSeverity: 'info'
      },
      {
        id: 4,
        titleKey: 'step4Title',
        descKey: 'step4Desc',
        status: isDone([
          IncidentState.ENRICHING,
          IncidentState.REMEDIATING,
          IncidentState.AWAITING_PR,
          IncidentState.NOTIFIED,
          IncidentState.RESOLVED,
          IncidentState.REJECTED
        ])
          ? 'completed'
          : isCurrent(IncidentState.INVESTIGATING)
            ? 'in-progress'
            : 'pending',
        icon: 'pi pi-shield',
        badge: 'OTTL Masked',
        badgeSeverity: 'success'
      },
      {
        id: 5,
        titleKey: 'step5Title',
        descKey: 'step5Desc',
        status: isDone([
          IncidentState.ENRICHING,
          IncidentState.REMEDIATING,
          IncidentState.AWAITING_PR,
          IncidentState.NOTIFIED,
          IncidentState.RESOLVED,
          IncidentState.REJECTED
        ])
          ? 'completed'
          : isCurrent(IncidentState.INVESTIGATING)
            ? 'in-progress'
            : 'pending',
        icon: 'pi pi-github',
        badge: '4/4 Sinais (100%)',
        badgeSeverity: 'success'
      },
      {
        id: 6,
        titleKey: 'step6Title',
        descKey: 'step6Desc',
        status: isDone([
          IncidentState.REMEDIATING,
          IncidentState.AWAITING_PR,
          IncidentState.NOTIFIED,
          IncidentState.RESOLVED,
          IncidentState.REJECTED
        ])
          ? 'completed'
          : isCurrent(IncidentState.ENRICHING)
            ? 'in-progress'
            : 'pending',
        icon: 'pi pi-lock',
        badge: rca?.piiGuardAudit.passed ? 'Fail-Closed: 0 Leaked' : 'Fail-Closed: Triggered',
        badgeSeverity: rca?.piiGuardAudit.passed ? 'success' : 'danger'
      },
      {
        id: 7,
        titleKey: 'step7Title',
        descKey: 'step7Desc',
        status: isDone([
          IncidentState.AWAITING_PR,
          IncidentState.NOTIFIED,
          IncidentState.RESOLVED,
          IncidentState.REJECTED
        ])
          ? 'completed'
          : isCurrent(IncidentState.REMEDIATING)
            ? 'in-progress'
            : 'pending',
        icon: 'pi pi-code',
        badge: rca?.reasoningSource === ReasoningProvider.LLM ? 'Gemini LLM' : 'Fallback',
        badgeSeverity: 'info'
      },
      {
        id: 8,
        titleKey: 'step8Title',
        descKey: 'step8Desc',
        status: isDone([IncidentState.NOTIFIED, IncidentState.RESOLVED, IncidentState.REJECTED])
          ? 'completed'
          : isCurrent(IncidentState.AWAITING_PR)
            ? 'in-progress'
            : 'pending',
        icon: 'pi pi-envelope',
        badge: 'Resend HMAC in #fragment',
        badgeSeverity: 'contrast'
      }
    ];

    return steps;
  });

  /**
   * Updates the active demo execution mode (`live` or `replay`) and persists it for authorized cross-tab restoration.
   */
  setActiveMode(mode: IncidentMode): void {
    this.activeModeModifiedByUser = true;
    this.activeMode.set(mode);
    try {
      globalThis.localStorage?.setItem(ACTIVE_MODE_STORAGE_KEY, mode);
    } catch {
      // Ignore storage access errors
    }
  }

  /**
   * Stores the live demo authorization key in memory and `localStorage` for protected chaos triggers.
   */
  setLiveDemoKey(key: string): void {
    this.liveDemoKey.set(key);
    try {
      if (isNonEmptyString(key)) {
        globalThis.localStorage?.setItem(LIVE_DEMO_KEY_STORAGE_KEY, key);
      } else {
        globalThis.localStorage?.removeItem(LIVE_DEMO_KEY_STORAGE_KEY);
      }
    } catch {
      // Ignore storage access errors
    }
  }

  /**
   * Registers a listener invoked whenever the orchestrator broadcasts an `alert.suppressed` SSE event.
   */
  onAlertSuppressed(listener: (event: AlertSuppressedEvent) => void): () => void {
    this.alertSuppressedListeners.add(listener);
    return () => {
      this.alertSuppressedListeners.delete(listener);
    };
  }

  /**
   * Registers a listener invoked whenever the orchestrator broadcasts an `incident.llm_failed` SSE event.
   */
  onLlmFailed(listener: (event: IncidentLlmFailedEvent) => void): () => void {
    this.llmFailedListeners.add(listener);
    return () => {
      this.llmFailedListeners.delete(listener);
    };
  }

  /**
   * Registers a listener invoked once per live wait cycle when Grafana alert waiting exceeds the expected threshold.
   */
  onLiveWaitExceeded(listener: (seconds: number) => void): () => void {
    this.liveWaitExceededListeners.add(listener);
    return () => {
      this.liveWaitExceededListeners.delete(listener);
    };
  }

  private startLiveWaitTimer(): void {
    this.stopLiveWaitTimer();
    this.liveWaitSeconds.set(0);
    this.liveWaitWarningEmitted = false;
    this.liveWaitTimer = setInterval(() => {
      let nextSeconds = 0;
      this.liveWaitSeconds.update((sec) => {
        nextSeconds = sec + 1;
        return nextSeconds;
      });
      if (
        !this.liveWaitWarningEmitted &&
        this.awaitingIncidentStart() &&
        nextSeconds >= GRAFANA_ALERT_WAIT_WARNING_SECONDS
      ) {
        this.liveWaitWarningEmitted = true;
        for (const listener of this.liveWaitExceededListeners) {
          listener(nextSeconds);
        }
      }
    }, 1000);
  }

  private stopLiveWaitTimer(): void {
    if (this.liveWaitTimer) {
      clearInterval(this.liveWaitTimer);
      this.liveWaitTimer = null;
    }
    this.liveWaitWarningEmitted = false;
    this.liveWaitSeconds.set(0);
  }

  private clearVisualStateQueue(): void {
    if (this.visualStepTimer) {
      clearTimeout(this.visualStepTimer);
      this.visualStepTimer = null;
    }
    this.visualStateQueue = [];
    this.stagedSseState.set(null);
  }

  private scheduleNextVisualStep(): void {
    if (this.visualStepTimer) {
      return;
    }
    this.visualStepTimer = setTimeout(() => {
      this.visualStepTimer = null;
      const next = this.visualStateQueue.shift();
      if (next) {
        this.stagedSseState.set(next);
        this.scheduleNextVisualStep();
      } else {
        this.stagedSseState.set(null);
      }
    }, VISUAL_STEP_INTERVAL_MS);
  }

  private enqueueVisualState(state: IncidentState): void {
    if (
      state === IncidentState.RESOLVED ||
      state === IncidentState.REJECTED ||
      state === IncidentState.FAILED
    ) {
      this.clearVisualStateQueue();
      return;
    }
    if (!this.visualStepTimer && this.stagedSseState() === null) {
      this.stagedSseState.set(state);
      this.scheduleNextVisualStep();
      return;
    }
    const lastQueued =
      this.visualStateQueue[this.visualStateQueue.length - 1] ?? this.stagedSseState();
    if (lastQueued !== state) {
      this.visualStateQueue.push(state);
      this.scheduleNextVisualStep();
    }
  }

  private hydrateMissedIncidentFromSse(incidentId: string, baseUrl: string): void {
    if (this.dismissedIncidentIds.has(incidentId)) {
      return;
    }
    this.awaitingIncidentStart.set(false);
    this.stopLiveWaitTimer();
    const curr = this.currentIncident();
    if (!curr || curr.id !== incidentId) {
      void this.fetchIncident(incidentId, baseUrl);
    }
  }

  /**
   * Opens an SSE subscription to stream real-time incident lifecycle updates.
   */
  connectSse(baseUrl = ''): void {
    if (this.eventSource) {
      this.disconnectSse();
    }

    try {
      const es = new EventSource(`${baseUrl}/api/events`);
      this.eventSource = es;
      this.attachSseLifecycle(es, baseUrl);
      this.registerSseEventHandlers(es, baseUrl);
    } catch {
      this.sseConnected.set(false);
    }
  }

  private attachSseLifecycle(es: EventSource, baseUrl: string): void {
    es.onopen = (): void => {
      this.sseConnected.set(true);
    };

    es.onerror = (): void => {
      this.sseConnected.set(false);
      if (es.readyState === EventSource.CLOSED && !this.sseReconnectTimer) {
        this.sseReconnectTimer = setTimeout(() => {
          this.sseReconnectTimer = null;
          this.connectSse(baseUrl);
        }, 3000);
      }
    };

    es.addEventListener(IncidentEventType.HEARTBEAT, (_evt: MessageEvent) => {
      this.sseConnected.set(true);
    });
  }

  private registerSseEventHandlers(es: EventSource, baseUrl: string): void {
    this.registerIncidentListener<IncidentCreatedEvent>(es, IncidentEventType.CREATED, (payload) =>
      this.handleCreatedEvent(payload)
    );
    this.registerIncidentListener<IncidentTransitionEvent>(
      es,
      IncidentEventType.TRANSITION,
      (payload) => this.handleTransitionEvent(payload, baseUrl)
    );
    this.registerIncidentListener<IncidentRcaEvent>(es, IncidentEventType.RCA, (payload) =>
      this.handleRcaEvent(payload, baseUrl)
    );
    this.registerIncidentListener<IncidentFinopsEvent>(es, IncidentEventType.FINOPS, (payload) =>
      this.handleFinopsEvent(payload, baseUrl)
    );
    this.registerIncidentListener<IncidentDocsEvent>(es, IncidentEventType.DOCS, (payload) =>
      this.handleDocsEvent(payload, baseUrl)
    );
    this.registerIncidentListener<IncidentRemediationEvent>(
      es,
      IncidentEventType.REMEDIATION,
      (payload) => this.handleRemediationEvent(payload, baseUrl)
    );
    this.registerIncidentListener<IncidentNotifiedEvent>(
      es,
      IncidentEventType.NOTIFIED,
      (payload) => this.handleNotifiedEvent(payload, baseUrl)
    );
    this.registerIncidentListener<IncidentDecisionEvent>(
      es,
      IncidentEventType.DECISION,
      (payload) => this.handleDecisionEvent(payload, baseUrl)
    );
    this.registerIncidentListener<IncidentLlmFailedEvent>(
      es,
      IncidentEventType.LLM_FAILED,
      (payload) => {
        const parsed = IncidentLlmFailedEventSchema.safeParse(payload);
        if (parsed.success) {
          this.handleLlmFailedEvent(parsed.data);
        }
      }
    );
    es.addEventListener(IncidentEventType.ALERT_SUPPRESSED, (evt: MessageEvent) => {
      const parsed = AlertSuppressedEventSchema.safeParse(safeJsonParse<unknown>(evt.data));
      if (!parsed.success || !isNonEmptyString(parsed.data.incidentId)) {
        return;
      }
      this.handleAlertSuppressedEvent(parsed.data);
    });
  }

  private handleLlmFailedEvent(payload: IncidentLlmFailedEvent): void {
    const targetService = this.targetServiceName();
    if (isNonEmptyString(targetService) && payload.service !== targetService) {
      return;
    }
    this.lastLlmFailure.set(payload);
    for (const listener of this.llmFailedListeners) {
      listener(payload);
    }
  }

  private handleAlertSuppressedEvent(payload: AlertSuppressedEvent): void {
    const targetService = this.targetServiceName();
    if (isNonEmptyString(targetService) && payload.service !== targetService) {
      return;
    }

    const wasAwaitingIncidentStart = this.awaitingIncidentStart();
    this.lastSuppressedAlert.set(payload);
    if (wasAwaitingIncidentStart) {
      this.awaitingIncidentStart.set(false);
      this.stopLiveWaitTimer();
    }

    const suppressionKey = `${payload.incidentId}:${payload.reason}`;
    if (!wasAwaitingIncidentStart && suppressionKey === this.lastNotifiedSuppressionKey) {
      return;
    }
    this.lastNotifiedSuppressionKey = suppressionKey;
    for (const listener of this.alertSuppressedListeners) {
      listener(payload);
    }
  }

  private registerIncidentListener<T extends { incidentId: string }>(
    es: EventSource,
    eventType: string,
    handler: (payload: T) => void
  ): void {
    es.addEventListener(eventType, (evt: MessageEvent) => {
      const payload = safeJsonParse<T>(evt.data);
      if (!payload || this.dismissedIncidentIds.has(payload.incidentId)) {
        return;
      }
      handler(payload);
    });
  }

  private patchCurrentIncident(
    incidentId: string,
    baseUrl: string,
    hydrateIfMissing: boolean,
    updater: (curr: IncidentDetail) => IncidentDetail
  ): boolean {
    if (hydrateIfMissing) {
      const currBefore = this.currentIncident();
      if (!currBefore || currBefore.id !== incidentId) {
        this.hydrateMissedIncidentFromSse(incidentId, baseUrl);
        return false;
      }
    }

    this.bumpIncidentGeneration(incidentId);
    this.currentIncident.update((curr) => {
      if (!curr || curr.id !== incidentId) {
        return curr;
      }
      return updater(curr);
    });
    return true;
  }

  private handleCreatedEvent(payload: IncidentCreatedEvent): void {
    this.awaitingIncidentStart.set(false);
    this.stopLiveWaitTimer();
    const current = this.currentIncident();
    if (!current || current.id !== payload.incidentId) {
      this.activeIncidentFetchToken++;
      this.bumpIncidentGeneration(payload.incidentId);
      this.clearVisualStateQueue();
      this.currentIncident.set({
        id: payload.incidentId,
        service: payload.service,
        severity: payload.severity,
        state: IncidentState.RECEIVED,
        mode: payload.mode,
        startedAt: payload.at,
        transitions: [{ from: null, to: IncidentState.RECEIVED, at: payload.at }]
      });
      this.enqueueVisualState(IncidentState.RECEIVED);
    }
  }

  private handleTransitionEvent(payload: IncidentTransitionEvent, baseUrl: string): void {
    const applied = this.patchCurrentIncident(payload.incidentId, baseUrl, true, (curr) => ({
      ...curr,
      state: payload.to,
      transitions: [
        ...curr.transitions,
        { from: payload.from, to: payload.to, at: payload.at, reason: payload.reason }
      ]
    }));
    if (applied) {
      this.enqueueVisualState(payload.to);
    }
  }

  private handleRcaEvent(payload: IncidentRcaEvent, baseUrl: string): void {
    const { incidentId, ...rca } = payload;
    this.patchCurrentIncident(incidentId, baseUrl, true, (curr) => ({
      ...curr,
      rca
    }));
  }

  private handleFinopsEvent(payload: IncidentFinopsEvent, baseUrl: string): void {
    const { incidentId, ...finops } = payload;
    this.patchCurrentIncident(incidentId, baseUrl, false, (curr) => ({
      ...curr,
      finops
    }));
  }

  private handleDocsEvent(payload: IncidentDocsEvent, baseUrl: string): void {
    this.patchCurrentIncident(payload.incidentId, baseUrl, false, (curr) => ({
      ...curr,
      docs: payload.sources
    }));
  }

  private handleRemediationEvent(payload: IncidentRemediationEvent, baseUrl: string): void {
    this.patchCurrentIncident(payload.incidentId, baseUrl, true, (curr) => ({
      ...curr,
      remediation: {
        branchName: payload.branchName,
        branchUrl: payload.branchUrl,
        pullRequestUrl: payload.pullRequestUrl,
        commitSha: payload.commitSha,
        suspectCommitSha: payload.suspectCommitSha
      }
    }));
  }

  private handleNotifiedEvent(payload: IncidentNotifiedEvent, baseUrl: string): void {
    this.patchCurrentIncident(payload.incidentId, baseUrl, true, (curr) => ({
      ...curr,
      notification: {
        emailId: payload.emailId,
        htmlPreview: payload.htmlPreview,
        status: payload.status
      }
    }));
  }

  private handleDecisionEvent(payload: IncidentDecisionEvent, baseUrl: string): void {
    this.clearVisualStateQueue();
    this.patchCurrentIncident(payload.incidentId, baseUrl, false, (curr) => ({
      ...curr,
      decision: payload.action,
      decisionSource: payload.source,
      state:
        payload.action === DecisionAction.APPROVE ? IncidentState.RESOLVED : IncidentState.REJECTED
    }));
  }

  /**
   * Closes the active SSE connection and clears pending client timers.
   */
  disconnectSse(): void {
    this.stopLiveWaitTimer();
    this.clearVisualStateQueue();
    if (this.sseReconnectTimer) {
      clearTimeout(this.sseReconnectTimer);
      this.sseReconnectTimer = null;
    }
    if (this.eventSource) {
      this.eventSource.close();
      this.eventSource = null;
    }
    this.sseConnected.set(false);
  }

  /**
   * Fetches the incident list and loads details for the most recent incident.
   */
  async fetchIncidents(baseUrl = ''): Promise<void> {
    try {
      const res = await fetch(`${baseUrl}/api/incidents`);
      if (res.ok) {
        const incidents = (await res.json()) as IncidentDetail[];
        if (isNonEmptyArray<IncidentDetail>(incidents)) {
          await this.fetchIncident(incidents[0].id, baseUrl);
        }
        this.loadError.set(null);
      } else {
        this.loadError.set(`Failed to fetch incidents: HTTP ${res.status}`);
      }
    } catch (err) {
      this.loadError.set(toErrorMessage(err));
    }
  }

  /**
   * Fetches incident details without mutating War Room selection or applying dismissed guards.
   */
  async getIncidentDetail(id: string, baseUrl = ''): Promise<IncidentDetail | null> {
    try {
      const res = await fetch(`${baseUrl}/api/incidents/${encodeURIComponent(id)}`);
      if (!res.ok) {
        return null;
      }
      return (await res.json()) as IncidentDetail;
    } catch {
      return null;
    }
  }

  private bumpIncidentGeneration(incidentId: string): void {
    this.incidentUpdateGeneration.set(
      incidentId,
      (this.incidentUpdateGeneration.get(incidentId) ?? 0) + 1
    );
  }

  /**
   * Fetches full details for a specific incident by ID.
   */
  async fetchIncident(id: string, baseUrl = ''): Promise<boolean> {
    if (this.dismissedIncidentIds.has(id)) {
      return false;
    }
    const token = ++this.activeIncidentFetchToken;
    const generationAtStart = this.incidentUpdateGeneration.get(id) ?? 0;
    try {
      const res = await fetch(`${baseUrl}/api/incidents/${encodeURIComponent(id)}`);
      if (token !== this.activeIncidentFetchToken || this.dismissedIncidentIds.has(id)) {
        return false;
      }
      if (res.ok) {
        const detail = (await res.json()) as IncidentDetail;
        const currentGeneration = this.incidentUpdateGeneration.get(id) ?? 0;
        if (
          token === this.activeIncidentFetchToken &&
          !this.dismissedIncidentIds.has(id) &&
          currentGeneration === generationAtStart
        ) {
          this.currentIncident.set(detail);
          this.loadError.set(null);
          return true;
        }
        return false;
      } else {
        this.loadError.set(`Failed to fetch incident ${id}: HTTP ${res.status}`);
        return false;
      }
    } catch (err) {
      if (token === this.activeIncidentFetchToken && !this.dismissedIncidentIds.has(id)) {
        this.loadError.set(toErrorMessage(err));
      }
      return false;
    }
  }

  private appendTelemetrySample(status: TargetStatusResponse): void {
    const metrics = status.metrics;
    if (!metrics) {
      return;
    }
    const timestampMs = Date.now();
    const now = new Date(timestampMs);
    const pad = (n: number): string => String(n).padStart(2, '0');
    const label = `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
    const sat = resolveTargetSaturation(metrics);
    const point: TelemetryHistoryPoint = {
      timestampMs,
      label,
      requestsPerSecond: metrics.requestsPerSecond,
      errorRate5xxPercent: metrics.errorRate5xxPercent,
      p95LatencyMs: metrics.p95LatencyMs,
      poolActive: sat?.active ?? 0,
      poolWaiting: sat?.waiting ?? 0,
      poolMax: sat?.max ?? 0,
      ...(sat ? { saturationResourceLabel: sat.resourceLabel } : {}),
      healthyTrafficActive: metrics.healthyTrafficActive ?? false
    };
    this.telemetryHistory.update((prev) => {
      const next = [...prev, point];
      if (next.length > MAX_TELEMETRY_HISTORY_POINTS) {
        return next.slice(next.length - MAX_TELEMETRY_HISTORY_POINTS);
      }
      return next;
    });
  }

  /**
   * Polls the current health and version status of the target service.
   */
  async fetchTargetStatus(baseUrl = ''): Promise<void> {
    // Only the most recent request may update state, so slow overlapping responses cannot roll it back
    const requestSeq = ++this.targetStatusRequestSeq;
    try {
      const res = await fetch(`${baseUrl}/api/target/status`, {
        signal: AbortSignal.timeout(TARGET_STATUS_TIMEOUT_MS)
      });
      if (requestSeq !== this.targetStatusRequestSeq) {
        return;
      }
      if (res.ok) {
        const status = (await res.json()) as TargetStatusResponse;
        if (requestSeq !== this.targetStatusRequestSeq) {
          return;
        }
        this.targetStatus.set(status);
        this.appendTelemetrySample(status);
        this.syncLiveModeWithActiveTraffic();
        this.loadError.set(null);
      } else {
        this.loadError.set(`Failed to fetch target status: HTTP ${res.status}`);
      }
    } catch (err) {
      this.loadError.set(toErrorMessage(err));
    }
  }

  /**
   * Healthy synthetic traffic is server-side state, whereas the execution mode is browser-local state.
   * When a fresh browser context (e.g., private window) finds traffic still running and the user has not
   * chosen a mode yet, align the UI with Live so the toggles reflect reality, but only if Live is permitted.
   */
  private syncLiveModeWithActiveTraffic(): void {
    if (
      this.activeModeModifiedByUser ||
      this.activeMode() === IncidentExecutionMode.LIVE ||
      !(this.targetStatus()?.metrics?.healthyTrafficActive ?? false) ||
      this.hasSavedReplayMode()
    ) {
      return;
    }
    if (this.publicLiveDemo() || isNonEmptyString(this.liveDemoKey())) {
      this.activeMode.set(IncidentExecutionMode.LIVE);
    }
  }

  private hasSavedReplayMode(): boolean {
    try {
      return (
        globalThis.localStorage?.getItem(ACTIVE_MODE_STORAGE_KEY) === IncidentExecutionMode.REPLAY
      );
    } catch {
      return false;
    }
  }

  private cancelPendingDemoConfigRetry(): void {
    this.demoConfigCancelToken++;
    if (this.demoConfigAbortController) {
      this.demoConfigAbortController.abort();
      this.demoConfigAbortController = null;
    }
    if (this.demoConfigRetryTimer) {
      clearTimeout(this.demoConfigRetryTimer);
      this.demoConfigRetryTimer = null;
    }
    if (this.demoConfigRetryResolve) {
      const resolve = this.demoConfigRetryResolve;
      this.demoConfigRetryResolve = null;
      resolve();
    }
  }

  private parseJsonWithAbort<T>(res: Response, signal: AbortSignal): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      if (signal.aborted) {
        reject(new DOMException('The operation was aborted.', 'AbortError'));
        return;
      }
      const onAbort = (): void => {
        reject(new DOMException('The operation was aborted.', 'AbortError'));
      };
      signal.addEventListener('abort', onAbort, { once: true });
      res
        .json()
        .then((data) => {
          signal.removeEventListener('abort', onAbort);
          resolve(data as T);
        })
        .catch((err) => {
          signal.removeEventListener('abort', onAbort);
          reject(err);
        });
    });
  }

  /**
   * Fetches runtime demo configuration (`publicLiveDemo`, `turnstileSiteKey`, `turnstileRequired`)
   * with per-attempt deadline, terminal handling for 404, and bounded retry on transient errors.
   */
  async fetchDemoConfig(
    baseUrl = '',
    maxAttempts = 3,
    retryDelayMs = 1500,
    attemptTimeoutMs = 5000
  ): Promise<void> {
    if (this.demoConfigInFlight) {
      return this.demoConfigInFlight;
    }

    const totalAttempts = Math.max(1, maxAttempts);
    const cancelToken = this.demoConfigCancelToken;

    this.demoConfigInFlight = (async () => {
      for (let attempt = 1; attempt <= totalAttempts; attempt++) {
        if (this.demoConfigCancelToken !== cancelToken) {
          return;
        }
        const controller = new AbortController();
        this.demoConfigAbortController = controller;
        const timeoutId =
          attemptTimeoutMs > 0 ? setTimeout(() => controller.abort(), attemptTimeoutMs) : null;
        const requestStartedAt = Date.now();
        const sessionSeq = ++this.humanSessionRequestSeq;
        try {
          const res = await fetch(`${baseUrl}/api/demo/config`, {
            signal: controller.signal
          });
          if (res.status === HTTP_STATUS.NOT_FOUND) {
            this.demoModeEnabled.set(false);
            this.requireDemoKey.set(true);
            this.publicLiveDemo.set(false);
            this.demoConfigLoaded = true;
            return;
          }
          if (res.ok) {
            const config = await this.parseJsonWithAbort<Partial<DemoConfigResponse>>(
              res,
              controller.signal
            );
            const demoModeEnabled = config.demoModeEnabled !== false;
            const requireDemoKey =
              config.requireDemoKey !== undefined
                ? config.requireDemoKey === true
                : config.publicLiveDemo !== true;
            this.demoModeEnabled.set(demoModeEnabled);
            this.requireDemoKey.set(requireDemoKey);
            const isPublicLive = !requireDemoKey;
            this.publicLiveDemo.set(isPublicLive);
            this.turnstileSiteKey.set(
              isNonEmptyString(config.turnstileSiteKey) ? config.turnstileSiteKey : null
            );
            this.turnstileRequired.set(config.turnstileRequired === true);
            this.humanSessionEnabled.set(config.humanSessionEnabled === true);
            // A stale snapshot (a newer request already reported the session) leaves the state untouched
            if (this.claimHumanSessionObservation(sessionSeq)) {
              if (
                config.humanSessionEnabled === true &&
                typeof config.humanSessionExpiresIn === 'number' &&
                config.humanSessionExpiresIn > 0
              ) {
                this.markHumanSessionActive(
                  config.humanSessionExpiresIn,
                  Date.now() - requestStartedAt
                );
              } else {
                this.clearHumanSessionExpiryTimer();
                this.turnstileVerified.set(
                  config.humanSessionEnabled === true && config.humanVerified === true
                );
              }
            }
            if (isPublicLive && !this.activeModeModifiedByUser) {
              try {
                const savedMode = globalThis.localStorage?.getItem(ACTIVE_MODE_STORAGE_KEY);
                if (savedMode === IncidentExecutionMode.LIVE) {
                  this.activeMode.set(IncidentExecutionMode.LIVE);
                }
              } catch {
                // Ignore storage access errors
              }
            }
            this.syncLiveModeWithActiveTraffic();
            this.demoConfigLoaded = true;
            return;
          }
        } catch {
          // Retry transient fetch/timeout/parse errors up to totalAttempts
        } finally {
          if (timeoutId) {
            clearTimeout(timeoutId);
          }
          if (this.demoConfigAbortController === controller) {
            this.demoConfigAbortController = null;
          }
        }

        if (attempt < totalAttempts && retryDelayMs > 0) {
          await new Promise<void>((resolve) => {
            this.demoConfigRetryResolve = resolve;
            this.demoConfigRetryTimer = setTimeout(() => {
              this.demoConfigRetryTimer = null;
              this.demoConfigRetryResolve = null;
              resolve();
            }, retryDelayMs * attempt);
          });
        }
      }
    })().finally(() => {
      this.demoConfigInFlight = null;
    });

    return this.demoConfigInFlight;
  }

  /**
   * Updates the active Cloudflare Turnstile verification token.
   */
  setTurnstileToken(token: string | null): void {
    this.turnstileToken.set(isNonEmptyString(token) ? token.trim() : null);
  }

  private reserveTurnstileToken(): string | null {
    const token = this.turnstileToken();
    if (!isNonEmptyString(token)) {
      return null;
    }
    const trimmed = token.trim();
    if (this.turnstileRequired()) {
      this.turnstileToken.set(null);
    }
    return trimmed;
  }

  /**
   * Marks the server-side human-verification session as active and re-arms the challenge shortly before
   * it expires, so the next demo action does not fail with a `TURNSTILE_REQUIRED` rejection. The server
   * lifetime is measured when the request is processed, so the elapsed request time is discounted; a
   * lifetime already consumed in transit never marks the session as verified.
   */
  private markHumanSessionActive(expiresInSeconds: number, elapsedMs: number): void {
    this.clearHumanSessionExpiryTimer();
    const remainingMs = expiresInSeconds * 1000 - Math.max(0, elapsedMs);
    if (remainingMs <= 0) {
      this.turnstileVerified.set(false);
      return;
    }
    this.turnstileVerified.set(true);
    const delayMs = Math.min(
      MAX_TIMER_DELAY_MS,
      Math.max(0, remainingMs - HUMAN_SESSION_EXPIRY_MARGIN_SECONDS * 1000)
    );
    this.humanSessionExpiryTimer = setTimeout(() => {
      this.humanSessionExpiryTimer = null;
      this.turnstileVerified.set(false);
    }, delayMs);
  }

  private clearHumanSessionExpiryTimer(): void {
    if (this.humanSessionExpiryTimer) {
      clearTimeout(this.humanSessionExpiryTimer);
      this.humanSessionExpiryTimer = null;
    }
  }

  /**
   * Claims the right to update the human-session state for the request started with `seq`: a response
   * that arrives after a newer request already reported the session (e.g. a renewal) is stale and ignored.
   */
  private claimHumanSessionObservation(seq: number): boolean {
    if (seq <= this.humanSessionAppliedSeq) {
      return false;
    }
    this.humanSessionAppliedSeq = seq;
    return true;
  }

  /**
   * Fetches a demo mutation endpoint and tracks the server-side human-verification session: the
   * `X-Human-Session-Expires-In` header means the signed session cookie is active (even when the action
   * itself is rejected, e.g. cooldown), while an expired/missing Turnstile session re-arms the challenge.
   */
  private async demoFetch(url: string, init: RequestInit): Promise<Response> {
    const requestStartedAt = Date.now();
    const sessionSeq = ++this.humanSessionRequestSeq;
    const res = await fetch(url, init);
    if (!this.turnstileRequired()) {
      return res;
    }
    const expiresIn = Number(res.headers?.get(HUMAN_SESSION_EXPIRES_IN_HEADER) ?? Number.NaN);
    if (this.humanSessionEnabled() && Number.isFinite(expiresIn)) {
      // A non-positive (or consumed in transit) lifetime clears verification
      if (this.claimHumanSessionObservation(sessionSeq)) {
        this.markHumanSessionActive(expiresIn, Date.now() - requestStartedAt);
      }
    } else if (res.status === HTTP_STATUS.FORBIDDEN) {
      // A success without the session header never marks verification: the server only omits it when
      // no signed session exists, so the challenge stays armed for the next action
      try {
        const body = (await res.clone().json()) as { code?: unknown };
        if (
          isNonEmptyString(body?.code) &&
          body.code.startsWith('TURNSTILE_') &&
          this.claimHumanSessionObservation(sessionSeq)
        ) {
          this.clearHumanSessionExpiryTimer();
          this.turnstileVerified.set(false);
        }
      } catch {
        // Non-JSON 403 bodies leave the verification state untouched
      }
    }
    return res;
  }

  private resetTurnstileAfterRequest(reservedToken: string | null): void {
    if (!this.turnstileRequired() || this.turnstileVerified() || !isNonEmptyString(reservedToken)) {
      return;
    }
    const currentToken = this.turnstileToken();
    if (currentToken === reservedToken) {
      this.turnstileToken.set(null);
    }
    if (!isNonEmptyString(currentToken) || currentToken === reservedToken) {
      this.turnstileResetCounter.update((c) => c + 1);
    }
  }

  private buildDemoHeaders(
    includeJsonContentType = false,
    turnstileToken: string | null = this.turnstileToken()
  ): Record<string, string> {
    const headers: Record<string, string> = {};
    if (includeJsonContentType) {
      headers[HTTP_HEADERS.CONTENT_TYPE] = CONTENT_TYPE.JSON;
    }
    const key = this.liveDemoKey();
    if (isNonEmptyString(key)) {
      headers[HTTP_HEADERS.LIVE_DEMO_KEY] = key.trim();
    }
    if (isNonEmptyString(turnstileToken)) {
      headers[HTTP_HEADERS.CF_TURNSTILE_RESPONSE] = turnstileToken.trim();
    }
    return headers;
  }

  private async readErrorPayload(
    res: Response
  ): Promise<{ error: string; errorCode?: string; retryAfterSeconds?: number }> {
    try {
      const body = (await res.json()) as {
        error?: unknown;
        code?: unknown;
        retryAfterSeconds?: unknown;
      };
      const errorCode = isNonEmptyString(body?.code) ? body.code : undefined;
      const retryAfterSeconds = isNumber(body?.retryAfterSeconds)
        ? body.retryAfterSeconds
        : undefined;
      if (isNonEmptyString(body?.error)) {
        return {
          error: body.error,
          ...(errorCode !== undefined ? { errorCode } : {}),
          ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {})
        };
      }
      if (retryAfterSeconds !== undefined || errorCode !== undefined) {
        return {
          error: `HTTP ${res.status}`,
          ...(errorCode !== undefined ? { errorCode } : {}),
          ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {})
        };
      }
    } catch {
      // Ignore non-JSON error payloads
    }
    return { error: `HTTP ${res.status}` };
  }

  /**
   * Starts periodic polling of `/api/target/status` so live telemetry metrics stay current
   * and recovers missed incident updates when SSE is offline.
   */
  startTargetStatusPolling(baseUrl = '', intervalMs = 2000): void {
    this.stopTargetStatusPolling();
    this.targetStatusPollTimer = setInterval(() => {
      if (!this.targetStatusPollPending) {
        this.targetStatusPollPending = true;
        void this.fetchTargetStatus(baseUrl).finally(() => {
          this.targetStatusPollPending = false;
        });
      }
      if (!this.demoConfigLoaded) {
        void this.fetchDemoConfig(baseUrl, 1, 0);
      }
      if (this.awaitingIncidentStart() || !this.sseConnected()) {
        void this.syncIncidentFallback(baseUrl);
      }
    }, intervalMs);
  }

  private async syncIncidentFallback(baseUrl = ''): Promise<void> {
    if (this.isSyncingFallback) {
      return;
    }
    this.isSyncingFallback = true;
    try {
      if (this.awaitingIncidentStart()) {
        const syncGen = this.syncFallbackGeneration;
        try {
          const res = await fetch(`${baseUrl}/api/incidents`);
          if (syncGen !== this.syncFallbackGeneration || !this.awaitingIncidentStart()) {
            return;
          }
          if (res.ok) {
            const list = (await res.json()) as Array<{ id: string; startedAt?: string }>;
            if (syncGen !== this.syncFallbackGeneration || !this.awaitingIncidentStart()) {
              return;
            }
            const minStartedAt = this.chaosTriggeredAtMs > 0 ? this.chaosTriggeredAtMs - 5000 : 0;
            const latest = isArray(list)
              ? list.find((inc) => {
                  if (!isNonEmptyString(inc?.id) || this.dismissedIncidentIds.has(inc.id)) {
                    return false;
                  }
                  if (minStartedAt > 0 && isNonEmptyString(inc.startedAt)) {
                    const startedMs = new Date(inc.startedAt).getTime();
                    if (isNumber(startedMs) && startedMs < minStartedAt) {
                      return false;
                    }
                  }
                  return true;
                })
              : undefined;
            if (latest && syncGen === this.syncFallbackGeneration && this.awaitingIncidentStart()) {
              const loaded = await this.fetchIncident(latest.id, baseUrl);
              if (loaded && syncGen === this.syncFallbackGeneration) {
                this.awaitingIncidentStart.set(false);
                this.stopLiveWaitTimer();
              }
            }
          }
        } catch {
          // Ignore transient polling errors
        }
        return;
      }

      const curr = this.currentIncident();
      if (
        curr &&
        curr.state !== IncidentState.RESOLVED &&
        curr.state !== IncidentState.REJECTED &&
        curr.state !== IncidentState.FAILED
      ) {
        await this.fetchIncident(curr.id, baseUrl);
      }
    } finally {
      this.isSyncingFallback = false;
    }
  }

  /**
   * Stops periodic polling of `/api/target/status`.
   */
  stopTargetStatusPolling(): void {
    this.cancelPendingDemoConfigRetry();
    if (this.targetStatusPollTimer) {
      clearInterval(this.targetStatusPollTimer);
      this.targetStatusPollTimer = null;
    }
  }

  /**
   * Toggles continuous healthy synthetic traffic on the target workload in live mode.
   */
  async toggleHealthyTraffic(enable: boolean, baseUrl = ''): Promise<DemoActionResult> {
    this.isTogglingTraffic.set(true);
    const reservedToken = this.reserveTurnstileToken();
    try {
      const res = await this.demoFetch(`${baseUrl}/api/demo/healthy-traffic`, {
        method: 'POST',
        headers: this.buildDemoHeaders(true, reservedToken),
        body: JSON.stringify({ enable })
      });

      if (!res.ok) {
        await this.fetchTargetStatus(baseUrl);
        const errPayload = await this.readErrorPayload(res);
        return {
          ok: false,
          status: res.status,
          ...errPayload
        };
      }

      await this.fetchTargetStatus(baseUrl);
      return { ok: true, status: res.status };
    } catch (err) {
      return { ok: false, error: toErrorMessage(err) };
    } finally {
      this.resetTurnstileAfterRequest(reservedToken);
      this.isTogglingTraffic.set(false);
    }
  }

  /**
   * Triggers a chaos or replay simulation on the orchestrator demo API.
   */
  async triggerChaos(baseUrl = ''): Promise<DemoActionResult> {
    this.isSimulating.set(true);
    const reservedToken = this.reserveTurnstileToken();

    try {
      const mode = this.activeMode();
      const previousIncident = this.currentIncident();
      const res = await this.demoFetch(`${baseUrl}/api/demo/chaos`, {
        method: 'POST',
        headers: this.buildDemoHeaders(true, reservedToken),
        body: JSON.stringify({ mode })
      });

      if (!res.ok) {
        await this.fetchTargetStatus(baseUrl);
        const errPayload = await this.readErrorPayload(res);
        return {
          ok: false,
          status: res.status,
          ...errPayload
        };
      }

      if (previousIncident) {
        this.dismissedIncidentIds.add(previousIncident.id);
      }

      this.clearVisualStateQueue();
      this.chaosTriggeredAtMs = Date.now();
      this.currentIncident.set(null);
      this.awaitingIncidentStart.set(true);

      if (mode === IncidentExecutionMode.LIVE) {
        this.startLiveWaitTimer();
      } else {
        this.stopLiveWaitTimer();
      }

      await this.fetchTargetStatus(baseUrl);
      return { ok: true, status: res.status };
    } catch (err) {
      return { ok: false, error: toErrorMessage(err) };
    } finally {
      this.resetTurnstileAfterRequest(reservedToken);
      this.isSimulating.set(false);
    }
  }

  /**
   * Resets target service chaos state and refreshes incident and target signals.
   */
  async resetChaos(baseUrl = '', clearIncident = false): Promise<DemoActionResult> {
    this.isResetting.set(true);
    const reservedToken = this.reserveTurnstileToken();
    try {
      const res = await this.demoFetch(`${baseUrl}/api/demo/reset`, {
        method: 'POST',
        headers: this.buildDemoHeaders(false, reservedToken)
      });
      if (!res.ok) {
        await this.fetchTargetStatus(baseUrl);
        const errPayload = await this.readErrorPayload(res);
        return {
          ok: false,
          status: res.status,
          ...errPayload
        };
      }

      if (clearIncident) {
        this.syncFallbackGeneration++;
        this.activeIncidentFetchToken++;
        const current = this.currentIncident();
        if (current) {
          this.dismissedIncidentIds.add(current.id);
        }
        this.awaitingIncidentStart.set(false);
        this.stopLiveWaitTimer();
        this.clearVisualStateQueue();
        this.currentIncident.set(null);
      } else {
        const current = this.currentIncident();
        if (current) {
          await this.fetchIncident(current.id, baseUrl);
        }
      }

      await this.fetchTargetStatus(baseUrl);
      return { ok: true, status: res.status };
    } catch (err) {
      return { ok: false, error: toErrorMessage(err) };
    } finally {
      this.resetTurnstileAfterRequest(reservedToken);
      this.isResetting.set(false);
    }
  }

  /**
   * Simulates an on-call decision on the current incident in demo mode.
   */
  simulateDecision(action: IncidentDecisionAction, baseUrl = ''): Promise<DemoActionResult> {
    // A repeated trigger (e.g. double click) reuses the pending request instead of sending a second POST
    if (this.simulateDecisionInFlight) {
      return this.simulateDecisionInFlight;
    }
    this.isSimulatingDecision.set(true);
    const request = this.sendSimulatedDecision(action, baseUrl).finally(() => {
      this.simulateDecisionInFlight = null;
      this.isSimulatingDecision.set(false);
    });
    this.simulateDecisionInFlight = request;
    return request;
  }

  private async sendSimulatedDecision(
    action: IncidentDecisionAction,
    baseUrl: string
  ): Promise<DemoActionResult> {
    const incident = this.currentIncident();
    if (!incident) {
      return { ok: false, error: 'No active incident selected' };
    }

    const reservedToken = this.reserveTurnstileToken();
    const payload: SimulateDecisionPayload = {
      incidentId: incident.id,
      action
    };

    try {
      const res = await this.demoFetch(`${baseUrl}/api/demo/simulate-decision`, {
        method: 'POST',
        headers: this.buildDemoHeaders(true, reservedToken),
        body: JSON.stringify(payload)
      });

      if (res.ok) {
        this.bumpIncidentGeneration(payload.incidentId);
        this.clearVisualStateQueue();
        this.currentIncident.update((curr) => {
          if (!curr) {
            return null;
          }
          return {
            ...curr,
            decision: action,
            decisionSource: DecisionSource.DEMO_SIMULATION,
            state:
              action === DecisionAction.APPROVE ? IncidentState.RESOLVED : IncidentState.REJECTED
          };
        });
        await this.fetchTargetStatus(baseUrl);
        return { ok: true, status: res.status };
      }

      const errPayload = await this.readErrorPayload(res);
      return {
        ok: false,
        status: res.status,
        ...errPayload
      };
    } catch (err) {
      return { ok: false, error: toErrorMessage(err) };
    } finally {
      this.resetTurnstileAfterRequest(reservedToken);
    }
  }

  /**
   * Submits a signed human-in-the-loop incident decision to the backend API.
   */
  async submitDecision(
    incidentId: string,
    payload: DecisionPayload,
    baseUrl = ''
  ): Promise<boolean> {
    this.decisionStatus.set(DecisionUiStatus.LOADING);
    try {
      const res = await fetch(
        `${baseUrl}/api/incidents/${encodeURIComponent(incidentId)}/decision`,
        {
          method: 'POST',
          headers: { [HTTP_HEADERS.CONTENT_TYPE]: CONTENT_TYPE.JSON },
          body: JSON.stringify(payload)
        }
      );

      this.decisionStatusCode.set(res.status);
      if (res.ok) {
        this.decisionStatus.set(DecisionUiStatus.SUCCESS);
        this.decisionError.set(null);
        return true;
      }
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      this.decisionStatus.set(DecisionUiStatus.ERROR);
      this.decisionError.set(data?.error ?? null);
      return false;
    } catch (err) {
      this.decisionStatus.set(DecisionUiStatus.ERROR);
      this.decisionStatusCode.set(null);
      this.decisionError.set(toErrorMessage(err));
      return false;
    }
  }
}
