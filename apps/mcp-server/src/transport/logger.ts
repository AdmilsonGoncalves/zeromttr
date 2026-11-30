import { pino } from 'pino';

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

// Structured Pino logger configured with automatic authorization/secret redaction
export const logger = pino({
  level: resolveLogLevel(process.env.LOG_LEVEL),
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
