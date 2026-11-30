import { millisToUnixNano, nowUnixNano } from '@zeromttr/utils';
import { CONTENT_TYPE, HTTP_HEADERS, buildUrl } from '@zeromttr/utils/http';
import {
  OtelAttributeKey,
  OtlpSignalPath,
  type OtelMetricUnit,
  type TelemetryMetricName
} from './telemetry-enums.js';
import type { LogRecord, MetricExemplar, Span } from './otel.js';

interface OtlpResource {
  attributes: Array<{ key: OtelAttributeKey; value: { stringValue: string } }>;
}

interface HistogramState {
  key: string;
  name: TelemetryMetricName;
  unit: OtelMetricUnit;
  startTimeUnixNano: string;
  count: number;
  sum: number;
  bounds: number[];
  bucketCounts: number[];
  attributes: Record<string, string | number | boolean>;
  resource: OtlpResource;
  scope: { name: string };
  lastExportMs: number;
  inFlight: boolean;
  pendingFlush: boolean;
  pendingExemplar?: {
    traceId: string;
    value: number;
  };
  flushTimer?: ReturnType<typeof setTimeout>;
}

export interface OtlpIdentity {
  serviceName: string;
  serviceVersion: string;
}

/**
 * Pushes spans, logs, gauges and cumulative histograms to an OTLP/HTTP collector. Without an endpoint every export is a
 * no-op, so the service keeps working in environments with no collector.
 */
export class OtlpExporter {
  private readonly histograms = new Map<string, HistogramState>();

  public constructor(
    private readonly otlpEndpoint: string | null,
    private readonly identity: () => OtlpIdentity
  ) {}

  /**
   * Cancels pending histogram flush timers and forgets the accumulated histogram state.
   */
  public clear(): void {
    for (const state of this.histograms.values()) {
      if (state.flushTimer) {
        clearTimeout(state.flushTimer);
      }
    }
    this.histograms.clear();
  }

  private buildOtlpResource(): OtlpResource {
    return {
      attributes: [
        { key: OtelAttributeKey.SERVICE_NAME, value: { stringValue: this.identity().serviceName } },
        {
          key: OtelAttributeKey.SERVICE_VERSION,
          value: { stringValue: this.identity().serviceVersion }
        }
      ]
    };
  }

  private buildOtlpScope(): { name: string } {
    return { name: this.identity().serviceName };
  }

  private async postOtlpPayload(path: OtlpSignalPath, payload: unknown): Promise<void> {
    if (!this.otlpEndpoint) {
      return;
    }
    try {
      const url = buildUrl(this.otlpEndpoint, path);
      await fetch(url, {
        method: 'POST',
        headers: { [HTTP_HEADERS.CONTENT_TYPE]: CONTENT_TYPE.JSON },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(1000)
      }).catch(() => {
        // Ignore OTLP collector network errors in environments without active collector
      });
    } catch {
      // Ignore background exporter error
    }
  }

  public async exportLog(log: LogRecord): Promise<void> {
    if (!this.otlpEndpoint) {
      return;
    }
    const payload = {
      resourceLogs: [
        {
          resource: this.buildOtlpResource(),
          scopeLogs: [
            {
              scope: this.buildOtlpScope(),
              logRecords: [
                {
                  timeUnixNano: nowUnixNano(),
                  severityText: log.severityText,
                  body: { stringValue: log.body },
                  traceId: log.traceId,
                  spanId: log.spanId,
                  attributes: Object.entries(log.attributes).map(([key, val]) => ({
                    key,
                    value: { stringValue: String(val) }
                  }))
                }
              ]
            }
          ]
        }
      ]
    };

    await this.postOtlpPayload(OtlpSignalPath.LOGS, payload);
  }

  public async exportSpan(span: Span): Promise<void> {
    if (!this.otlpEndpoint) {
      return;
    }
    const payload = {
      resourceSpans: [
        {
          resource: this.buildOtlpResource(),
          scopeSpans: [
            {
              scope: this.buildOtlpScope(),
              spans: [
                {
                  traceId: span.traceId,
                  spanId: span.spanId,
                  parentSpanId: span.parentSpanId,
                  name: span.name,
                  startTimeUnixNano: millisToUnixNano(span.startTime),
                  endTimeUnixNano: millisToUnixNano(span.endTime || Date.now()),
                  status: {
                    code: span.status.code,
                    message: span.status.message
                  },
                  attributes: Object.entries(span.attributes).map(([key, val]) => ({
                    key,
                    value: { stringValue: String(val) }
                  }))
                }
              ]
            }
          ]
        }
      ]
    };

    await this.postOtlpPayload(OtlpSignalPath.TRACES, payload);
  }

  public async exportGauge(
    name: TelemetryMetricName,
    value: number,
    attributes: Record<string, string | number | boolean>,
    exemplar?: MetricExemplar
  ): Promise<void> {
    if (!this.otlpEndpoint) {
      return;
    }
    const payload = {
      resourceMetrics: [
        {
          resource: this.buildOtlpResource(),
          scopeMetrics: [
            {
              scope: this.buildOtlpScope(),
              metrics: [
                {
                  name,
                  gauge: {
                    dataPoints: [
                      {
                        timeUnixNano: nowUnixNano(),
                        asDouble: value,
                        attributes: Object.entries(attributes).map(([key, val]) => ({
                          key,
                          value: { stringValue: String(val) }
                        })),
                        exemplars: exemplar
                          ? [
                              {
                                timeUnixNano: nowUnixNano(),
                                asDouble: exemplar.value,
                                traceId: exemplar.traceId
                              }
                            ]
                          : []
                      }
                    ]
                  }
                }
              ]
            }
          ]
        }
      ]
    };

    await this.postOtlpPayload(OtlpSignalPath.METRICS, payload);
  }

  public async exportHistogram(
    name: TelemetryMetricName,
    unit: OtelMetricUnit,
    value: number,
    bounds: number[],
    attributes: Record<string, string | number | boolean>,
    exemplar?: MetricExemplar
  ): Promise<void> {
    const key = `${name}:${JSON.stringify(attributes)}`;
    let state = this.histograms.get(key);
    if (!state) {
      state = {
        key,
        name,
        unit,
        startTimeUnixNano: nowUnixNano(),
        count: 0,
        sum: 0,
        bounds,
        bucketCounts: new Array<number>(bounds.length + 1).fill(0),
        attributes,
        resource: this.buildOtlpResource(),
        scope: this.buildOtlpScope(),
        lastExportMs: 0,
        inFlight: false,
        pendingFlush: false
      };
      this.histograms.set(key, state);
    }

    state.count += 1;
    state.sum += value;
    let bucketIndex = bounds.findIndex((bound) => value <= bound);
    if (bucketIndex === -1) {
      bucketIndex = bounds.length;
    }
    state.bucketCounts[bucketIndex] += 1;
    if (exemplar) {
      state.pendingExemplar = {
        traceId: exemplar.traceId,
        value
      };
    }

    if (!this.otlpEndpoint) {
      return;
    }

    if (state.inFlight) {
      state.pendingFlush = true;
      return;
    }

    if (!state.flushTimer) {
      this.scheduleHistogramFlush(state);
    }
  }

  private scheduleHistogramFlush(state: HistogramState): void {
    const delayMs = Math.max(1, state.lastExportMs + 1 - Date.now());
    state.flushTimer = setTimeout(() => {
      void this.flushHistogramSnapshot(state);
    }, delayMs);
    state.flushTimer.unref?.();
  }

  private async flushHistogramSnapshot(state: HistogramState): Promise<void> {
    state.flushTimer = undefined;
    if (!this.otlpEndpoint) {
      return;
    }

    state.inFlight = true;
    state.pendingFlush = false;

    const exportMs = Math.max(Date.now(), state.lastExportMs + 1);
    state.lastExportMs = exportMs;
    const nowNano = millisToUnixNano(exportMs);
    const exemplar = state.pendingExemplar;
    state.pendingExemplar = undefined;

    const payload = {
      resourceMetrics: [
        {
          resource: state.resource,
          scopeMetrics: [
            {
              scope: state.scope,
              metrics: [
                {
                  name: state.name,
                  unit: state.unit,
                  histogram: {
                    aggregationTemporality: 2,
                    dataPoints: [
                      {
                        startTimeUnixNano: state.startTimeUnixNano,
                        timeUnixNano: nowNano,
                        count: String(state.count),
                        sum: state.sum,
                        bucketCounts: state.bucketCounts.map((c) => String(c)),
                        explicitBounds: state.bounds,
                        attributes: Object.entries(state.attributes).map(([k, val]) => ({
                          key: k,
                          value: { stringValue: String(val) }
                        })),
                        exemplars: exemplar
                          ? [
                              {
                                timeUnixNano: nowNano,
                                asDouble: exemplar.value,
                                traceId: exemplar.traceId
                              }
                            ]
                          : []
                      }
                    ]
                  }
                }
              ]
            }
          ]
        }
      ]
    };

    try {
      await this.postOtlpPayload(OtlpSignalPath.METRICS, payload);
    } finally {
      state.inFlight = false;
      if (state.pendingFlush && this.histograms.get(state.key) === state && !state.flushTimer) {
        this.scheduleHistogramFlush(state);
      }
    }
  }
}
