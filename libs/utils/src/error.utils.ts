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

// Includes the HMAC decision signatures, which must never leave the email fragment. Matched after `_` too, so
// prefixed environment names such as GITHUB_TOKEN or MY_API_KEY are covered
const SECRET_KEY_NAMES =
  'access_token|refresh_token|id_token|api_key|apikey|key|token|secret|password|client_secret|approveSig|rejectSig|sig';

/**
 * Masks credentials, API keys and email addresses in free text (e.g. upstream error bodies) and collapses whitespace.
 */
export function redactSecrets(rawMessage: string): string {
  return (
    rawMessage
      .replace(/\s+/g, ' ')
      // The lookbehinds start a match only at the beginning of a run, keeping long delimiter-free input linear
      .replace(/(?<![a-z0-9+.-])([a-z][a-z0-9+.-]*:\/\/)[^\s/@:]+:[^\s/@]+@/gi, '$1[REDACTED]@')
      // Quoted values first: the Bearer rule would otherwise consume the backslash of an escaped quote and cut the value short
      .replace(
        new RegExp(
          `((?<![A-Za-z0-9])(?:${SECRET_KEY_NAMES})["']?\\s*[=:]\\s*)(?:"(?:[^"\\\\]|\\\\.)*"|'(?:[^'\\\\]|\\\\.)*')`,
          'gi'
        ),
        '$1"[REDACTED]"'
      )
      // A quoted value cut off by truncation never closes: redact everything up to the end
      .replace(
        new RegExp(
          `((?<![A-Za-z0-9])(?:${SECRET_KEY_NAMES})["']?\\s*[=:]\\s*)(?:"(?:[^"\\\\]|\\\\.)*|'(?:[^'\\\\]|\\\\.)*)\\\\?$`,
          'gi'
        ),
        '$1"[REDACTED]'
      )
      // Before the unquoted rule, which would otherwise consume only the word `Bearer` and expose the credential
      .replace(/\bBearer\s+[^\s"'},;]+/gi, 'Bearer [REDACTED]')
      .replace(
        new RegExp(`((?<![A-Za-z0-9])(?:${SECRET_KEY_NAMES})["']?\\s*[=:]\\s*)[^&\\s,;"'}]+`, 'gi'),
        '$1[REDACTED]'
      )
      .replace(
        /\b(?:sk-[A-Za-z0-9_-]{8,}|AIza[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g,
        '[REDACTED_KEY]'
      )
      .replace(
        /(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g,
        '[REDACTED_EMAIL]'
      )
      .trim()
  );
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
