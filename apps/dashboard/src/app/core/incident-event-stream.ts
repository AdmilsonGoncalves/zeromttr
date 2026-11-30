import { isNonEmptyString, safeJsonParse } from '@zeromttr/utils';
import {
  type AlertSuppressedEvent,
  AlertSuppressedEventSchema,
  type IncidentCreatedEvent,
  type IncidentDecisionEvent,
  type IncidentDocsEvent,
  IncidentEventType,
  type IncidentFinopsEvent,
  type IncidentLlmFailedEvent,
  IncidentLlmFailedEventSchema,
  type IncidentNotifiedEvent,
  type IncidentRcaEvent,
  type IncidentRemediationEvent,
  type IncidentTransitionEvent
} from './contract.js';

const RECONNECT_DELAY_MS = 3000;

/** What the stream reports to the application. Handlers of incident events also receive the API base URL. */
export interface IncidentStreamHandlers {
  onConnectionChange(connected: boolean): void;
  /** Events of a dismissed incident (e.g. closed by a demo reset) are dropped. */
  isDismissed(incidentId: string): boolean;
  /** Called to open a new stream after the connection dropped for good. */
  reconnect(baseUrl: string): void;
  onCreated(payload: IncidentCreatedEvent): void;
  onTransition(payload: IncidentTransitionEvent, baseUrl: string): void;
  onRca(payload: IncidentRcaEvent, baseUrl: string): void;
  onFinops(payload: IncidentFinopsEvent, baseUrl: string): void;
  onDocs(payload: IncidentDocsEvent, baseUrl: string): void;
  onRemediation(payload: IncidentRemediationEvent, baseUrl: string): void;
  onNotified(payload: IncidentNotifiedEvent, baseUrl: string): void;
  onDecision(payload: IncidentDecisionEvent, baseUrl: string): void;
  onLlmFailed(payload: IncidentLlmFailedEvent): void;
  onAlertSuppressed(payload: AlertSuppressedEvent): void;
}

/**
 * The Server-Sent Events connection to `/api/events`: opens it, parses and validates what arrives, drops the events of
 * dismissed incidents, hands the rest to typed handlers and schedules the reconnection when the connection is lost.
 */
export class IncidentEventStream {
  private eventSource: EventSource | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  public constructor(private readonly handlers: IncidentStreamHandlers) {}

  /** Whether a connection object exists (open or waiting to reconnect). */
  public get isActive(): boolean {
    return this.eventSource !== null;
  }

  /**
   * Opens the stream. A browser without `EventSource`, or a failure to open it, reports a lost connection.
   */
  public connect(baseUrl: string): void {
    try {
      const es = new EventSource(`${baseUrl}/api/events`);
      this.eventSource = es;
      this.attachLifecycle(es, baseUrl);
      this.registerHandlers(es, baseUrl);
    } catch {
      this.handlers.onConnectionChange(false);
    }
  }

  /**
   * Closes the connection and cancels a pending reconnection.
   */
  public disconnect(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.eventSource) {
      this.eventSource.close();
      this.eventSource = null;
    }
  }

  private attachLifecycle(es: EventSource, baseUrl: string): void {
    es.onopen = (): void => {
      this.handlers.onConnectionChange(true);
    };

    es.onerror = (): void => {
      this.handlers.onConnectionChange(false);
      if (es.readyState === EventSource.CLOSED && !this.reconnectTimer) {
        this.reconnectTimer = setTimeout(() => {
          this.reconnectTimer = null;
          this.handlers.reconnect(baseUrl);
        }, RECONNECT_DELAY_MS);
      }
    };

    es.addEventListener(IncidentEventType.HEARTBEAT, () => {
      this.handlers.onConnectionChange(true);
    });
  }

  private registerHandlers(es: EventSource, baseUrl: string): void {
    const h = this.handlers;
    this.onIncidentEvent<IncidentCreatedEvent>(es, IncidentEventType.CREATED, (p) =>
      h.onCreated(p)
    );
    this.onIncidentEvent<IncidentTransitionEvent>(es, IncidentEventType.TRANSITION, (p) =>
      h.onTransition(p, baseUrl)
    );
    this.onIncidentEvent<IncidentRcaEvent>(es, IncidentEventType.RCA, (p) => h.onRca(p, baseUrl));
    this.onIncidentEvent<IncidentFinopsEvent>(es, IncidentEventType.FINOPS, (p) =>
      h.onFinops(p, baseUrl)
    );
    this.onIncidentEvent<IncidentDocsEvent>(es, IncidentEventType.DOCS, (p) =>
      h.onDocs(p, baseUrl)
    );
    this.onIncidentEvent<IncidentRemediationEvent>(es, IncidentEventType.REMEDIATION, (p) =>
      h.onRemediation(p, baseUrl)
    );
    this.onIncidentEvent<IncidentNotifiedEvent>(es, IncidentEventType.NOTIFIED, (p) =>
      h.onNotified(p, baseUrl)
    );
    this.onIncidentEvent<IncidentDecisionEvent>(es, IncidentEventType.DECISION, (p) =>
      h.onDecision(p, baseUrl)
    );
    this.onIncidentEvent<IncidentLlmFailedEvent>(es, IncidentEventType.LLM_FAILED, (payload) => {
      const parsed = IncidentLlmFailedEventSchema.safeParse(payload);
      if (parsed.success) {
        h.onLlmFailed(parsed.data);
      }
    });
    es.addEventListener(IncidentEventType.ALERT_SUPPRESSED, (evt: MessageEvent) => {
      const parsed = AlertSuppressedEventSchema.safeParse(safeJsonParse<unknown>(evt.data));
      if (!parsed.success || !isNonEmptyString(parsed.data.incidentId)) {
        return;
      }
      h.onAlertSuppressed(parsed.data);
    });
  }

  private onIncidentEvent<T extends { incidentId: string }>(
    es: EventSource,
    eventType: string,
    handler: (payload: T) => void
  ): void {
    es.addEventListener(eventType, (evt: MessageEvent) => {
      const payload = safeJsonParse<T>(evt.data);
      if (!payload || this.handlers.isDismissed(payload.incidentId)) {
        return;
      }
      handler(payload);
    });
  }
}
