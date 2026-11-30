import crypto from 'node:crypto';
import { chaosManager } from '../chaos/chaos.manager.js';
import { TargetReleaseVersion, TargetServiceIdentity } from '../chaos/target-metadata-enums.js';
import { nowIso } from '@zeromttr/utils';
import {
  OtelAttributeKey,
  OtelMetricUnit,
  TelemetryMetricName,
  type OtelLogSeverity
} from './telemetry-enums.js';
import { OtlpExporter } from './otlp-exporter.js';

export enum SpanStatusCode {
  UNSET = 0,
  OK = 1,
  ERROR = 2
}

export interface Span {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  name: string;
  startTime: number;
  endTime?: number;
  durationMs?: number;
  status: {
    code: SpanStatusCode;
    message?: string;
  };
  attributes: Record<string, string | number | boolean>;
}

export interface MetricExemplar {
  traceId: string;
  spanId?: string;
  value: number;
  timestamp: string;
}

export interface MetricRecord {
  name: string;
  value: number;
  attributes: Record<string, string | number | boolean>;
  exemplar?: MetricExemplar;
  timestamp: string;
}

export interface LogRecord {
  timestamp: string;
  traceId?: string;
  spanId?: string;
  severityText: OtelLogSeverity;
  body: string;
  attributes: Record<string, string | number | boolean>;
}

/**
 * OpenTelemetry emitter managing bounded spans, histograms with exemplars, logs, and OTLP HTTP export.
 */
export class TelemetryService {
  private static readonly MAX_BUFFERED_RECORDS = 5000;
  private static readonly SECONDS_BOUNDS = [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10];
  private static readonly MILLIS_BOUNDS = [50, 100, 250, 500, 1000, 2000, 5000, 10000];

  private spans: Span[] = [];
  private metrics: MetricRecord[] = [];
  private logs: LogRecord[] = [];
  private readonly exporter: OtlpExporter;

  private pushBounded<T>(buffer: T[], item: T): void {
    buffer.push(item);
    const overflow = buffer.length - TelemetryService.MAX_BUFFERED_RECORDS;
    if (overflow > 0) {
      buffer.splice(0, overflow);
    }
  }

  public constructor() {
    this.exporter = new OtlpExporter(process.env.OTEL_EXPORTER_OTLP_ENDPOINT || null, () => ({
      serviceName: this.getServiceName(),
      serviceVersion: this.getServiceVersion()
    }));
  }

  /**
   * Returns the configured OpenTelemetry service name.
   */
  public getServiceName(): string {
    return TargetServiceIdentity.SERVICE_NAME;
  }

  /**
   * Returns the active release version tag (`v2.14.8` in chaos mode or `v2.14.7` baseline).
   */
  public getServiceVersion(): string {
    return chaosManager.isPoolSaturationEnabled()
      ? TargetReleaseVersion.DEGRADED
      : TargetReleaseVersion.HEALTHY;
  }

  /**
   * Generates a random 16-byte W3C trace ID hex string.
   */
  public generateTraceId(): string {
    return crypto.randomBytes(16).toString('hex');
  }

  /**
   * Generates a random 8-byte OpenTelemetry span ID hex string.
   */
  public generateSpanId(): string {
    return crypto.randomBytes(8).toString('hex');
  }

  /**
   * Starts a new OpenTelemetry span with service metadata and optional parent/attributes.
   */
  public startSpan(
    name: string,
    options?: {
      traceId?: string;
      parentSpanId?: string;
      attributes?: Record<string, string | number | boolean>;
    }
  ): Span {
    const traceId = options?.traceId || this.generateTraceId();
    const spanId = this.generateSpanId();
    const span: Span = {
      traceId,
      spanId,
      parentSpanId: options?.parentSpanId,
      name,
      startTime: Date.now(),
      status: { code: SpanStatusCode.UNSET },
      attributes: {
        [OtelAttributeKey.SERVICE_NAME]: this.getServiceName(),
        [OtelAttributeKey.SERVICE_VERSION]: this.getServiceVersion(),
        ...(options?.attributes || {})
      }
    };
    return span;
  }

  /**
   * Completes a span, stores it in the bounded buffer, and exports it via OTLP when configured.
   */
  public endSpan(
    span: Span,
    status: { code: SpanStatusCode; message?: string } = { code: SpanStatusCode.OK }
  ): void {
    span.endTime = Date.now();
    span.durationMs = span.endTime - span.startTime;
    span.status = status;
    this.pushBounded(this.spans, span);

    // Asynchronously export to OTel Collector if endpoint configured
    void this.exporter.exportSpan(span);
  }

  /**
   * Records HTTP request duration metrics and exemplar histograms in milliseconds and seconds.
   */
  public recordHttpServerDuration(durationSeconds: number, traceId: string): void {
    const exemplar: MetricExemplar = {
      traceId,
      value: durationSeconds,
      timestamp: nowIso()
    };

    const serviceAttributes = {
      service: this.getServiceName(),
      version: this.getServiceVersion()
    };

    // http_server_duration (TECH 03 requirement)
    this.pushBounded(this.metrics, {
      name: TelemetryMetricName.HTTP_SERVER_DURATION,
      value: durationSeconds,
      attributes: serviceAttributes,
      exemplar,
      timestamp: nowIso()
    });

    // http_request_duration_seconds (Grafana alert rule compatibility)
    this.pushBounded(this.metrics, {
      name: TelemetryMetricName.HTTP_REQUEST_DURATION_SECONDS,
      value: durationSeconds,
      attributes: serviceAttributes,
      exemplar,
      timestamp: nowIso()
    });

    void this.exporter.exportHistogram(
      TelemetryMetricName.HTTP_SERVER_DURATION_MILLISECONDS,
      OtelMetricUnit.MILLISECONDS,
      durationSeconds * 1000,
      TelemetryService.MILLIS_BOUNDS,
      serviceAttributes,
      exemplar
    );
    void this.exporter.exportHistogram(
      TelemetryMetricName.HTTP_REQUEST_DURATION_SECONDS,
      OtelMetricUnit.SECONDS,
      durationSeconds,
      TelemetryService.SECONDS_BOUNDS,
      serviceAttributes,
      exemplar
    );
  }

  /**
   * Records the number of callers queued for a database pool connection.
   */
  public recordPoolWaiting(waitingCount: number): void {
    const serviceAttributes = {
      service: this.getServiceName(),
      version: this.getServiceVersion()
    };

    this.pushBounded(this.metrics, {
      name: TelemetryMetricName.DB_POOL_WAITING,
      value: waitingCount,
      attributes: serviceAttributes,
      timestamp: nowIso()
    });

    void this.exporter.exportGauge(
      TelemetryMetricName.DB_POOL_WAITING,
      waitingCount,
      serviceAttributes
    );
  }

  /**
   * Records active database connection counts across `db.pool.used` and pool active metrics.
   */
  public recordPoolUsed(usedCount: number): void {
    const serviceAttributes = {
      service: this.getServiceName(),
      version: this.getServiceVersion()
    };

    this.pushBounded(this.metrics, {
      name: TelemetryMetricName.DB_POOL_USED,
      value: usedCount,
      attributes: serviceAttributes,
      timestamp: nowIso()
    });

    // payment_pool_connections_active (Grafana alert rule compatibility)
    this.pushBounded(this.metrics, {
      name: TelemetryMetricName.PAYMENT_POOL_CONNECTIONS_ACTIVE,
      value: usedCount,
      attributes: serviceAttributes,
      timestamp: nowIso()
    });

    void this.exporter.exportGauge(TelemetryMetricName.DB_POOL_USED, usedCount, serviceAttributes);
    void this.exporter.exportGauge(
      TelemetryMetricName.PAYMENT_POOL_CONNECTIONS_ACTIVE,
      usedCount,
      serviceAttributes
    );
  }

  /**
   * Buffers a structured telemetry log record and exports it via OTLP when configured.
   */
  public emitLog(
    severity: OtelLogSeverity,
    body: string,
    context?: {
      traceId?: string;
      spanId?: string;
      attributes?: Record<string, string | number | boolean>;
    }
  ): void {
    const logRecord: LogRecord = {
      timestamp: nowIso(),
      traceId: context?.traceId,
      spanId: context?.spanId,
      severityText: severity,
      body,
      attributes: {
        [OtelAttributeKey.SERVICE_NAME]: this.getServiceName(),
        [OtelAttributeKey.SERVICE_VERSION]: this.getServiceVersion(),
        ...(context?.attributes || {})
      }
    };
    this.pushBounded(this.logs, logRecord);

    void this.exporter.exportLog(logRecord);
  }

  /**
   * Returns a copy of buffered OpenTelemetry spans.
   */
  public getSpans(): Span[] {
    return [...this.spans];
  }

  /**
   * Returns a copy of buffered metric records.
   */
  public getMetrics(): MetricRecord[] {
    return [...this.metrics];
  }

  /**
   * Returns a copy of buffered telemetry log records.
   */
  public getLogs(): LogRecord[] {
    return [...this.logs];
  }

  /**
   * Clears buffered telemetry records and cancels pending histogram flush timers.
   */
  public clear(): void {
    this.exporter.clear();
    this.spans = [];
    this.metrics = [];
    this.logs = [];
  }
}

export const telemetry = new TelemetryService();

/**
 * Returns the singleton `TelemetryService` instance for target app instrumentation.
 */
export function initTelemetry(): TelemetryService {
  return telemetry;
}
