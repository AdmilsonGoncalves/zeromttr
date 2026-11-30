import { redactSecrets } from './redact.utils.js';
import { isNonEmptyString, truncate } from './string.utils.js';

/**
 * Extracts a descriptive error message from any caught error.
 */
export function toErrorMessage(error: unknown, fallback = 'Internal error'): string {
  if (error instanceof Error && isNonEmptyString(error.message)) {
    return error.message;
  }
  if (isNonEmptyString(error)) {
    return error;
  }
  return fallback;
}

/**
 * Extracts an error message that is safe to persist or broadcast: secrets redacted and length bounded.
 */
export function toSafeErrorMessage(error: unknown, fallback: string, maxChars = 300): string {
  const redacted = redactSecrets(toErrorMessage(error, fallback));
  if (!isNonEmptyString(redacted)) {
    return fallback;
  }
  const suffix = '...';
  return redacted.length <= maxChars
    ? redacted
    : truncate(redacted, Math.max(0, maxChars - suffix.length), suffix);
}
