import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AlertSuppressionReason, IncidentEventType } from '../../../src/app/core/contract.js';
import {
  IncidentEventStream,
  type IncidentStreamHandlers
} from '../../../src/app/core/incident-event-stream.js';
import {
  installFakeEventSource,
  type FakeEventSourceHandle
} from '../../helpers/fake-event-source.helper.js';

type HandlerMocks = { [K in keyof IncidentStreamHandlers]: ReturnType<typeof vi.fn> };

function createHandlers(dismissed: string[] = []): HandlerMocks {
  return {
    onConnectionChange: vi.fn(),
    isDismissed: vi.fn((incidentId: string) => dismissed.includes(incidentId)),
    reconnect: vi.fn(),
    onCreated: vi.fn(),
    onTransition: vi.fn(),
    onRca: vi.fn(),
    onFinops: vi.fn(),
    onDocs: vi.fn(),
    onRemediation: vi.fn(),
    onNotified: vi.fn(),
    onDecision: vi.fn(),
    onLlmFailed: vi.fn(),
    onAlertSuppressed: vi.fn()
  } as HandlerMocks;
}

describe('IncidentEventStream', () => {
  let sse: FakeEventSourceHandle;

  beforeEach(() => {
    vi.useFakeTimers();
    sse = installFakeEventSource();
  });

  afterEach(() => {
    sse.restore();
    vi.useRealTimers();
  });

  it('should track whether a connection exists', () => {
    const stream = new IncidentEventStream(createHandlers() as IncidentStreamHandlers);
    expect(stream.isActive).toBe(false);

    stream.connect('');
    expect(stream.isActive).toBe(true);

    stream.disconnect();
    expect(stream.isActive).toBe(false);
  });

  it.each([
    [IncidentEventType.CREATED, 'onCreated', false],
    [IncidentEventType.TRANSITION, 'onTransition', true],
    [IncidentEventType.RCA, 'onRca', true],
    [IncidentEventType.FINOPS, 'onFinops', true],
    [IncidentEventType.DOCS, 'onDocs', true],
    [IncidentEventType.REMEDIATION, 'onRemediation', true],
    [IncidentEventType.NOTIFIED, 'onNotified', true],
    [IncidentEventType.DECISION, 'onDecision', true]
  ] as const)('should route %s to %s', (eventType, handlerName, receivesBaseUrl) => {
    const handlers = createHandlers();
    new IncidentEventStream(handlers as IncidentStreamHandlers).connect('http://api');

    sse.emit(eventType, { incidentId: 'inc-1' });

    const handler = handlers[handlerName];
    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler.mock.calls[0]?.[0]).toEqual({ incidentId: 'inc-1' });
    expect(handler.mock.calls[0]?.[1]).toBe(receivesBaseUrl ? 'http://api' : undefined);
  });

  it('should drop the events of a dismissed incident and of an unparseable payload', () => {
    const handlers = createHandlers(['inc-dismissed']);
    const stream = new IncidentEventStream(handlers as IncidentStreamHandlers);
    stream.connect('');

    sse.emit(IncidentEventType.TRANSITION, { incidentId: 'inc-dismissed' });
    sse.emitRaw(IncidentEventType.TRANSITION, 'not json');

    expect(handlers.onTransition).not.toHaveBeenCalled();
  });

  it('should validate LLM failure events before handing them over', () => {
    const handlers = createHandlers();
    new IncidentEventStream(handlers as IncidentStreamHandlers).connect('');

    sse.emit(IncidentEventType.LLM_FAILED, { incidentId: 'inc-1', service: 'orders-api' });
    sse.emit(IncidentEventType.LLM_FAILED, {
      incidentId: 'inc-1',
      service: 'orders-api',
      error: 'provider down',
      fallbackUsed: true,
      at: '2026-11-30T12:00:00.000Z'
    });

    expect(handlers.onLlmFailed).toHaveBeenCalledTimes(1);
  });

  it('should validate alert suppression events before handing them over', () => {
    const handlers = createHandlers();
    new IncidentEventStream(handlers as IncidentStreamHandlers).connect('');

    sse.emit(IncidentEventType.ALERT_SUPPRESSED, { incidentId: 'inc-1' });
    sse.emit(IncidentEventType.ALERT_SUPPRESSED, {
      incidentId: 'inc-1',
      service: 'orders-api',
      reason: AlertSuppressionReason.REPEAT_SUPPRESSION,
      remainingSeconds: 420,
      windowSeconds: 900,
      at: '2026-11-30T12:00:00.000Z'
    });

    expect(handlers.onAlertSuppressed).toHaveBeenCalledTimes(1);
  });

  it('should report the connection as up on open and heartbeat, and down on error', () => {
    const handlers = createHandlers();
    new IncidentEventStream(handlers as IncidentStreamHandlers).connect('');

    sse.open();
    sse.emit(IncidentEventType.HEARTBEAT, {});
    sse.error();

    expect(handlers.onConnectionChange.mock.calls).toEqual([[true], [true], [false]]);
  });

  it('should reconnect once, after the delay, when the connection was closed for good', () => {
    const handlers = createHandlers();
    new IncidentEventStream(handlers as IncidentStreamHandlers).connect('http://api');

    sse.errorAndClose();
    sse.errorAndClose();
    expect(handlers.reconnect).not.toHaveBeenCalled();

    vi.advanceTimersByTime(3000);

    expect(handlers.reconnect).toHaveBeenCalledTimes(1);
    expect(handlers.reconnect).toHaveBeenCalledWith('http://api');
  });

  it('should not reconnect after it was disconnected', () => {
    const handlers = createHandlers();
    const stream = new IncidentEventStream(handlers as IncidentStreamHandlers);
    stream.connect('');
    sse.errorAndClose();

    stream.disconnect();
    vi.advanceTimersByTime(10_000);

    expect(handlers.reconnect).not.toHaveBeenCalled();
  });

  it('should report a lost connection when the browser cannot open the stream', () => {
    sse.restore();
    vi.stubGlobal('EventSource', undefined);
    const handlers = createHandlers();

    new IncidentEventStream(handlers as IncidentStreamHandlers).connect('');

    expect(handlers.onConnectionChange).toHaveBeenCalledWith(false);
    vi.unstubAllGlobals();
    sse = installFakeEventSource();
  });
});
