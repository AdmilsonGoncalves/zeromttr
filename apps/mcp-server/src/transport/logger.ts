import { pino } from 'pino';
import { redactSecrets } from '@zeromttr/utils';

const PINO_LEVELS: ReadonlySet<string> = new Set([
  'silent',
  'fatal',
  'error',
  'warn',
  'info',
  'debug',
  'trace'
]);

/**
 * Normalizes LOG_LEVEL like the orchestrator does: an unknown value falls back to `info` instead of making pino
 * throw at module load and crash-loop the server.
 */
export function resolveLogLevel(rawLevel?: string): string {
  const normalized = (rawLevel ?? '').trim().toLowerCase();
  return PINO_LEVELS.has(normalized) ? normalized : 'info';
}

/**
 * Masks credentials embedded in the free-text arguments of a log call (messages and interpolated values), with the
 * same rules the rest of the platform uses. Structured fields are covered by pino's `redact` paths.
 */
export function redactLogArguments<T extends unknown[]>(args: T): T {
  return args.map((arg) =>
    typeof arg === 'string' ? redactSecrets(arg, { collapseWhitespace: false }) : arg
  ) as T;
}

// Structured Pino logger configured with automatic authorization/secret redaction
export const logger = pino({
  level: resolveLogLevel(process.env.LOG_LEVEL),
  hooks: {
    logMethod(inputArgs, method) {
      return method.apply(this, redactLogArguments(inputArgs));
    }
  },
  redact: {
    paths: [
      'req.headers.authorization',
      'authorization',
      'headers.authorization',
      'MCP_AUTH_TOKEN',
      'GITHUB_TOKEN',
      'RESEND_API_KEY',
      'GRAFANA_API_TOKEN',
      '*.token',
      '*.apiKey',
      '*.secret'
    ],
    censor: '[REDACTED]'
  }
});
