import {
  isArray,
  isObject,
  isSensitiveFieldName,
  isString,
  nowIso,
  redactSecrets
} from '@zeromttr/utils';
import { LogLevel } from '../domain/log-enums.js';
import type { LogContext, LoggerPort } from '../ports/logger.port.js';

const LOG_LEVEL_WEIGHT: Record<LogLevel, number> = {
  [LogLevel.DEBUG]: 10,
  [LogLevel.INFO]: 20,
  [LogLevel.WARN]: 30,
  [LogLevel.ERROR]: 40
};

const REDACTED_VALUE = '[REDACTED]';

// A query value runs to the next `&` or whitespace, whatever it contains: a secret may hold quotes, commas or braces, so
// no character in it can be told apart from the end of a surrounding field. It runs only after the shared redaction, which
// has already masked the credential fields that may follow it (`"authorization":...`, `Bearer ...`) and the quoted
// values it leaves alone here. At worst this masks a neighbouring field too, never less than the secret.
const QUERY_SECRET_VALUE =
  /([#&?](?:sig|approveSig|rejectSig|token|apiKey|secret)=)(?!["'])[^&\s]+/gi;

function sanitizeLogString(value: string): string {
  const redacted = redactSecrets(value, { collapseWhitespace: false });
  return redacted.replace(QUERY_SECRET_VALUE, '$1[REDACTED]');
}

function resolveMinLevel(rawLevel?: string): LogLevel {
  const normalized = (rawLevel ?? '').trim().toLowerCase();
  for (const level of Object.values(LogLevel)) {
    if (level === normalized) {
      return level;
    }
  }
  return LogLevel.INFO;
}

function redactValue(value: unknown, seen = new WeakSet<object>()): unknown {
  if (isArray(value)) {
    if (seen.has(value)) {
      return '[Circular]';
    }
    seen.add(value);
    return value.map((item) => redactValue(item, seen));
  }

  if (isObject(value)) {
    if (seen.has(value)) {
      return '[Circular]';
    }
    seen.add(value);
    const sanitized: Record<string, unknown> = {};
    for (const [key, entryValue] of Object.entries(value)) {
      if (isSensitiveFieldName(key)) {
        sanitized[key] = REDACTED_VALUE;
      } else {
        sanitized[key] = redactValue(entryValue, seen);
      }
    }
    return sanitized;
  }

  if (isString(value)) {
    return sanitizeLogString(value);
  }

  return value;
}

/**
 * Structured JSON console logger enforcing log-level filtering and automatic secret redaction.
 */
export class ConsoleJsonLogger implements LoggerPort {
  private minLevel: LogLevel;

  public constructor(minLevel?: LogLevel | string) {
    this.minLevel = resolveMinLevel(minLevel ?? process.env.LOG_LEVEL);
  }

  /**
   * Updates the minimum emitted log level dynamically at runtime.
   */
  public setMinLevel(minLevel: LogLevel | string): void {
    this.minLevel = resolveMinLevel(minLevel);
  }

  /**
   * Emits a debug-level structured JSON log entry with automatic secret redaction.
   */
  public debug(context: LogContext): void {
    this.write(LogLevel.DEBUG, context);
  }

  /**
   * Emits an info-level structured JSON log entry with automatic secret redaction.
   */
  public info(context: LogContext): void {
    this.write(LogLevel.INFO, context);
  }

  /**
   * Emits a warn-level structured JSON log entry with automatic secret redaction.
   */
  public warn(context: LogContext): void {
    this.write(LogLevel.WARN, context);
  }

  /**
   * Emits an error-level structured JSON log entry with automatic secret redaction.
   */
  public error(context: LogContext): void {
    this.write(LogLevel.ERROR, context);
  }

  private write(level: LogLevel, context: LogContext): void {
    if (LOG_LEVEL_WEIGHT[level] < LOG_LEVEL_WEIGHT[this.minLevel]) {
      return;
    }

    const { event, ...rest } = context;
    const redactedRest = redactValue(rest);
    const extraFields = isObject(redactedRest) ? redactedRest : {};

    const payload = JSON.stringify({
      timestamp: nowIso(),
      level,
      event,
      ...extraFields
    });

    if (level === LogLevel.ERROR) {
      console.error(payload);
    } else if (level === LogLevel.WARN) {
      console.warn(payload);
    } else if (level === LogLevel.DEBUG) {
      console.debug(payload);
    } else {
      console.info(payload);
    }
  }
}
