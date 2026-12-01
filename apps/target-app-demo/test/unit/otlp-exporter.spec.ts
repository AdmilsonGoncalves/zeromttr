import { afterEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { OtlpExporter } from '../../src/telemetry/otlp-exporter.js';
import { SpanStatusCode, type LogRecord, type Span } from '../../src/telemetry/otel.js';
import {
  OtelMetricUnit,
  OtlpSignalPath,
  TelemetryMetricName
} from '../../src/telemetry/telemetry-enums.js';

const identity = () => ({ serviceName: 'orders-api', serviceVersion: 'v1.2.3' });

const span: Span = {
  traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
  spanId: '00f067aa0ba902b7',
  name: 'POST /payments',
  startTime: 1_000,
  endTime: 1_250,
  durationMs: 250,
  status: { code: SpanStatusCode.OK },
  attributes: { 'http.status_code': 200 }
};

const log: LogRecord = {
  timestamp: '2026-11-30T12:00:00.000Z',
  severityText: 'ERROR' as LogRecord['severityText'],
  body: 'pool exhausted',
  attributes: {}
};

function postedPayloads(
  fetchSpy: MockInstance<typeof fetch>
): Array<{ url: string; body: unknown }> {
  return fetchSpy.mock.calls.map(([url, init]) => ({
    url: String(url),
    body: JSON.parse(String(init?.body))
  }));
}

describe('OtlpExporter', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('should make no network call when no collector endpoint is configured', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const exporter = new OtlpExporter(null, identity);

    await exporter.exportSpan(span);
    await exporter.exportLog(log);
    await exporter.exportGauge(TelemetryMetricName.DB_POOL_USED, 3, { service: 'orders-api' });
    await exporter.exportHistogram(
      TelemetryMetricName.HTTP_REQUEST_DURATION_SECONDS,
      OtelMetricUnit.SECONDS,
      0.2,
      [0.1, 0.5],
      { service: 'orders-api' }
    );

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('should post a span to the traces path carrying the service identity as resource', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}'));
    const exporter = new OtlpExporter('http://collector.local:4318', identity);

    await exporter.exportSpan(span);

    const [posted] = postedPayloads(fetchSpy);
    expect(posted.url).toBe(`http://collector.local:4318${OtlpSignalPath.TRACES}`);
    const resourceSpan = (posted.body as { resourceSpans: Array<Record<string, unknown>> })
      .resourceSpans[0];
    expect(JSON.stringify(resourceSpan.resource)).toContain('orders-api');
    expect(JSON.stringify(resourceSpan.resource)).toContain('v1.2.3');
    expect(JSON.stringify(resourceSpan)).toContain('POST /payments');
  });

  it('should post logs and gauges to their own signal paths', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}'));
    const exporter = new OtlpExporter('http://collector.local:4318', identity);

    await exporter.exportLog(log);
    await exporter.exportGauge(TelemetryMetricName.DB_POOL_USED, 3, { service: 'orders-api' });

    expect(postedPayloads(fetchSpy).map((p) => p.url)).toEqual([
      `http://collector.local:4318${OtlpSignalPath.LOGS}`,
      `http://collector.local:4318${OtlpSignalPath.METRICS}`
    ]);
  });

  it('should keep failing collectors from breaking the caller', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('ECONNREFUSED'));
    const exporter = new OtlpExporter('http://collector.local:4318', identity);

    await expect(exporter.exportSpan(span)).resolves.toBeUndefined();
  });

  it('should accumulate histogram observations into one cumulative snapshot', async () => {
    vi.useFakeTimers();
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}'));
    const exporter = new OtlpExporter('http://collector.local:4318', identity);
    const attributes = { service: 'orders-api' };
    const observe = (value: number) =>
      exporter.exportHistogram(
        TelemetryMetricName.HTTP_REQUEST_DURATION_SECONDS,
        OtelMetricUnit.SECONDS,
        value,
        [0.1, 0.5],
        attributes
      );

    await observe(0.05);
    await observe(0.3);
    await observe(2);
    await vi.advanceTimersByTimeAsync(50);

    const histograms = postedPayloads(fetchSpy).flatMap(
      (p) => JSON.stringify(p.body).match(/"count":"(\d+)".*?"bucketCounts":\[([^\]]*)\]/) ?? []
    );
    expect(histograms.length).toBeGreaterThan(0);
    expect(histograms).toContain('3');
    expect(histograms).toContain('"1","1","1"');

    exporter.clear();
  });
});
