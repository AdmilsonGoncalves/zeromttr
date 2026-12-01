// Includes the HMAC decision signatures, which must never leave the email fragment. Matched after `_` too, so
// prefixed environment names such as GITHUB_TOKEN or MY_API_KEY are covered. The camel-case names are listed because the
// lookbehind rejects a name glued to the letter before it, so `accessToken` would not match `token` on its own
const SECRET_KEY_NAMES =
  'access_token|accessToken|refresh_token|refreshToken|id_token|idToken|api_key|apikey|key|token|secret|password|client_secret|clientSecret|approveSig|rejectSig|sig';

// Only quoted `authorization` values are masked through the key list: an unquoted one carries a scheme (`Bearer x`,
// `Basic x`) that its own rules below mask, and the plain unquoted rule would take the scheme word for the value
const QUOTED_KEY_NAMES = `${SECRET_KEY_NAMES}|authorization`;

export interface RedactSecretsOptions {
  /** Collapse runs of whitespace into one space and trim the result (default: true). */
  collapseWhitespace?: boolean;
}

/**
 * Masks credentials, API keys and email addresses in free text (e.g. upstream error bodies and log messages). Error
 * text collapses whitespace by default; pass `collapseWhitespace: false` to keep line breaks, as logs need.
 */
export function redactSecrets(rawMessage: string, options: RedactSecretsOptions = {}): string {
  const collapseWhitespace = options.collapseWhitespace ?? true;
  const redacted = (collapseWhitespace ? rawMessage.replace(/\s+/g, ' ') : rawMessage)
    // The lookbehinds start a match only at the beginning of a run, keeping long delimiter-free input linear
    .replace(/(?<![a-z0-9+.-])([a-z][a-z0-9+.-]*:\/\/)[^\s/@:]+:[^\s/@]+@/gi, '$1[REDACTED]@')
    // Quoted values first: the Bearer rule would otherwise consume the backslash of an escaped quote and cut the value short
    .replace(
      new RegExp(
        `((?<![A-Za-z0-9])(?:${QUOTED_KEY_NAMES})["']?\\s*[=:]\\s*)(?:"(?:[^"\\\\]|\\\\.)*"|'(?:[^'\\\\]|\\\\.)*')`,
        'gi'
      ),
      '$1"[REDACTED]"'
    )
    // A quoted value cut off by truncation never closes: redact everything up to the end
    .replace(
      new RegExp(
        `((?<![A-Za-z0-9])(?:${QUOTED_KEY_NAMES})["']?\\s*[=:]\\s*)(?:"(?:[^"\\\\]|\\\\.)*|'(?:[^'\\\\]|\\\\.)*)\\\\?$`,
        'gi'
      ),
      '$1"[REDACTED]'
    )
    // Before the unquoted rule, which would otherwise consume only the word `Bearer` and expose the credential
    .replace(/\bBearer\s+[^\s"'},;]+/gi, 'Bearer [REDACTED]')
    // Any other scheme of an Authorization header (Basic, Digest...), whole: Digest carries several quoted, comma-separated
    // parameters, so the credential runs to the end of the line. A bare Basic credential in free text follows
    .replace(
      /((?<![A-Za-z0-9])authorization["']?\s*[=:]\s*)(?!Bearer\b)[A-Za-z]+\s+[^\r\n]+/gi,
      '$1[REDACTED]'
    )
    .replace(/\bBasic\s+[A-Za-z0-9+/]{8,}={0,2}/g, 'Basic [REDACTED]')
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
    );
  return collapseWhitespace ? redacted.trim() : redacted;
}

const SENSITIVE_FIELD_NAMES: ReadonlySet<string> = new Set([
  'accesstoken',
  'refreshtoken',
  'idtoken',
  'apikey',
  'token',
  'secret',
  'clientsecret',
  'password',
  'authorization',
  'sig',
  'approvesig',
  'rejectsig'
]);

/**
 * Tells whether an object field (e.g. a structured log field) holds a credential, ignoring case, `_` and `-`.
 */
export function isSensitiveFieldName(name: string): boolean {
  return SENSITIVE_FIELD_NAMES.has(name.toLowerCase().replace(/[_-]/g, ''));
}
