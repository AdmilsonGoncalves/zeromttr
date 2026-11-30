import type { ExecutePromqlRangeRequest } from '@zeromttr/contracts';
import type { RawPromSeries } from '../domain/summarize-series.js';

export type PromqlQueryInput = ExecutePromqlRangeRequest;

export interface MetricsQueryResult {
  rawBytes: number;
  series: RawPromSeries[];
}

export interface MetricsPort {
  queryRange(input: PromqlQueryInput): Promise<MetricsQueryResult>;
}
