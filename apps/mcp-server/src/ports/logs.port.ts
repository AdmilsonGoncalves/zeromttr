import type { QueryLokiLogsRequest } from '@zeromttr/contracts';
export type LokiQueryInput = QueryLokiLogsRequest;

export interface LogsQueryResult {
  rawBytes: number;
  lines: string[];
}

export interface LogsPort {
  queryLogs(input: LokiQueryInput): Promise<LogsQueryResult>;
}
