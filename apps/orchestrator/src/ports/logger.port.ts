import type { OrchestratorLogEvent } from '../domain/log-enums.js';

export interface LogContext {
  event: OrchestratorLogEvent | string;
  incidentId?: string;
  message?: string;
  [key: string]: unknown;
}

export interface LoggerPort {
  debug(context: LogContext): void;
  info(context: LogContext): void;
  warn(context: LogContext): void;
  error(context: LogContext): void;
}
