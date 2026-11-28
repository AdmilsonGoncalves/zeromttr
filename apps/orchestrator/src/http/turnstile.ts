import { createHmac, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { isNonEmptyString, isObject, isString } from '@zeromttr/utils';
import { CONTENT_TYPE, HTTP_HEADERS, HTTP_STATUS } from '@zeromttr/utils/http';
import { SecurityErrorCode } from './http-constants.js';
import { extractClientIp } from './rate-limit.js';

const DEFAULT_TURNSTILE_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const TURNSTILE_TIMEOUT_MS = 5000;
const HUMAN_SESSION_COOKIE = 'zeromttr_human';
const HUMAN_SESSION_VERSION = 'v2';
const HUMAN_SESSION_KEY_LABEL = 'zeromttr-human-session';
export const DEFAULT_HUMAN_SESSION_SECONDS = 1800;
/** Response header carrying the remaining lifetime (s) of the active human-verification session. */
export const HUMAN_SESSION_EXPIRES_IN_HEADER = 'X-Human-Session-Expires-In';

export interface TurnstileMiddlewareOptions {
  secretKey?: string;
  verifyUrl?: string;
  fetchFn?: typeof fetch;
  /** Lifetime (seconds) of the signed human-verification session cookie issued after a passed challenge. */
  sessionSeconds?: number;
  now?: () => number;
}

/**
 * Resolves the human-verification session lifetime: non-negative values are kept (0 disables sessions),
 * missing or invalid values fall back to {@link DEFAULT_HUMAN_SESSION_SECONDS}.
 */
export function resolveHumanSessionSeconds(value?: number): number {
  if (value === undefined || !Number.isFinite(value) || value < 0) {
    return DEFAULT_HUMAN_SESSION_SECONDS;
  }
  return Math.trunc(value);
}

/**
 * Signs the session with a key derived from the Turnstile secret (domain separation, so the raw
 * secret shared with Cloudflare is never used directly) and binds it to the issuance time, the original
 * expiration and the client IP.
 */
function signHumanSession(
  secretKey: string,
  issuedAtSeconds: number,
  expiresAtSeconds: number,
  clientIp: string
): string {
  const sessionKey = createHmac('sha256', secretKey).update(HUMAN_SESSION_KEY_LABEL).digest();
  return createHmac('sha256', sessionKey)
    .update(`${HUMAN_SESSION_VERSION}.${issuedAtSeconds}.${expiresAtSeconds}.${clientIp}`)
    .digest('hex');
}

function readCookie(req: Request, name: string): string | null {
  const header = req.headers.cookie;
  if (!isString(header) || !isNonEmptyString(header)) {
    return null;
  }
  for (const part of header.split(';')) {
    const separatorIdx = part.indexOf('=');
    if (separatorIdx > 0 && part.slice(0, separatorIdx).trim() === name) {
      return part.slice(separatorIdx + 1).trim();
    }
  }
  return null;
}

/**
 * Returns the remaining lifetime (s) of a valid signed human-verification session cookie, or `null`
 * when it is missing, forged, expired, bound to another client IP, issued in the future, or older than
 * `maxSessionSeconds`. The age is measured from the signed issuance time, so lowering
 * `TURNSTILE_SESSION_SECONDS` shortens cookies issued before the change and a rejected cookie never
 * becomes valid again later.
 */
export function resolveHumanSessionRemainingSeconds(
  req: Request,
  secretKey: string | undefined,
  now: () => number = Date.now,
  maxSessionSeconds: number = DEFAULT_HUMAN_SESSION_SECONDS
): number | null {
  if (!isNonEmptyString(secretKey) || maxSessionSeconds <= 0) {
    return null;
  }
  const raw = readCookie(req, HUMAN_SESSION_COOKIE);
  if (!raw) {
    return null;
  }
  const [issuedRaw, expRaw, signature, ...rest] = raw.split('.');
  const issuedAt = Number(issuedRaw);
  const expiresAt = Number(expRaw);
  if (
    rest.length > 0 ||
    !Number.isInteger(issuedAt) ||
    !Number.isInteger(expiresAt) ||
    !isNonEmptyString(signature)
  ) {
    return null;
  }
  const nowSeconds = now() / 1000;
  const validUntil = Math.min(expiresAt, issuedAt + maxSessionSeconds);
  if (issuedAt > Math.ceil(nowSeconds) || validUntil <= nowSeconds) {
    return null;
  }
  const expected = Buffer.from(
    signHumanSession(secretKey, issuedAt, expiresAt, extractClientIp(req))
  );
  const provided = Buffer.from(signature);
  if (expected.length !== provided.length || !timingSafeEqual(expected, provided)) {
    return null;
  }
  return Math.max(1, Math.floor(validUntil - nowSeconds));
}

/**
 * Returns whether the request carries a valid, unexpired signed human-verification session cookie.
 */
export function hasValidHumanSession(
  req: Request,
  secretKey: string | undefined,
  now: () => number = Date.now,
  maxSessionSeconds: number = DEFAULT_HUMAN_SESSION_SECONDS
): boolean {
  return resolveHumanSessionRemainingSeconds(req, secretKey, now, maxSessionSeconds) !== null;
}

function issueHumanSessionCookie(
  req: Request,
  res: Response,
  secretKey: string,
  sessionSeconds: number,
  now: () => number
): void {
  const issuedAt = Math.floor(now() / 1000);
  const expiresAt = issuedAt + sessionSeconds;
  const value = `${issuedAt}.${expiresAt}.${signHumanSession(secretKey, issuedAt, expiresAt, extractClientIp(req))}`;
  const forwardedProto = req.headers['x-forwarded-proto'];
  const isSecure =
    req.secure || (isString(forwardedProto) && forwardedProto.split(',')[0]?.trim() === 'https');
  res.append(
    'Set-Cookie',
    `${HUMAN_SESSION_COOKIE}=${value}; Path=/; Max-Age=${sessionSeconds}; HttpOnly; SameSite=Lax${isSecure ? '; Secure' : ''}`
  );
  res.setHeader(HUMAN_SESSION_EXPIRES_IN_HEADER, String(sessionSeconds));
}

/**
 * Validates that Turnstile site key and secret key are either both configured or both unset.
 */
export function validateTurnstileConfigPair(
  siteKey?: string | null,
  secretKey?: string | null
): void {
  const hasSiteKey = isNonEmptyString(siteKey);
  const hasSecretKey = isNonEmptyString(secretKey);
  if (hasSiteKey !== hasSecretKey) {
    throw new Error(
      'FATAL: TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY must both be configured or both be unset.'
    );
  }
}

/**
 * Extracts a Cloudflare Turnstile token from the request header or body.
 */
function extractTurnstileToken(req: Request): string | null {
  const headerToken = req.headers[HTTP_HEADERS.CF_TURNSTILE_RESPONSE_LOWER];
  if (isString(headerToken) && isNonEmptyString(headerToken)) {
    return headerToken.trim();
  }
  if (isObject(req.body)) {
    const bodyToken = (req.body as Record<string, unknown>).turnstileToken;
    if (isString(bodyToken) && isNonEmptyString(bodyToken)) {
      return bodyToken.trim();
    }
  }
  return null;
}

/**
 * Creates Express middleware verifying Cloudflare Turnstile tokens when `secretKey` is configured.
 */
export function createTurnstileMiddleware(options: TurnstileMiddlewareOptions) {
  const secretKey = options.secretKey?.trim();
  const verifyUrl = options.verifyUrl ?? DEFAULT_TURNSTILE_VERIFY_URL;
  const fetchFn = options.fetchFn ?? fetch;
  const sessionSeconds = resolveHumanSessionSeconds(options.sessionSeconds);
  const now = options.now ?? Date.now;

  return (req: Request, res: Response, next: NextFunction): void => {
    if (!isNonEmptyString(secretKey)) {
      next();
      return;
    }

    const remainingSeconds = resolveHumanSessionRemainingSeconds(
      req,
      secretKey,
      now,
      sessionSeconds
    );
    if (remainingSeconds !== null) {
      res.setHeader(HUMAN_SESSION_EXPIRES_IN_HEADER, String(remainingSeconds));
      next();
      return;
    }

    const token = extractTurnstileToken(req);
    if (!token) {
      res.status(HTTP_STATUS.FORBIDDEN).json({
        code: SecurityErrorCode.TURNSTILE_REQUIRED,
        error: 'Forbidden: Cloudflare Turnstile verification required'
      });
      return;
    }

    void (async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), TURNSTILE_TIMEOUT_MS);
      try {
        const remoteip = extractClientIp(req);
        const body = new URLSearchParams({
          secret: secretKey,
          response: token,
          ...(remoteip !== 'unknown' ? { remoteip } : {})
        });

        const verifyRes = await fetchFn(verifyUrl, {
          method: 'POST',
          headers: { [HTTP_HEADERS.CONTENT_TYPE]: CONTENT_TYPE.FORM_URLENCODED },
          body: body.toString(),
          signal: controller.signal
        });

        if (!verifyRes.ok) {
          res.status(HTTP_STATUS.FORBIDDEN).json({
            code: SecurityErrorCode.TURNSTILE_FAILED,
            error: 'Forbidden: Cloudflare Turnstile verification failed'
          });
          return;
        }

        const payload = (await verifyRes.json()) as { success?: unknown };
        if (payload?.success !== true) {
          res.status(HTTP_STATUS.FORBIDDEN).json({
            code: SecurityErrorCode.TURNSTILE_REJECTED,
            error: 'Forbidden: Cloudflare Turnstile verification rejected'
          });
          return;
        }

        if (sessionSeconds > 0) {
          issueHumanSessionCookie(req, res, secretKey, sessionSeconds, now);
        }
        next();
      } catch {
        res.status(HTTP_STATUS.FORBIDDEN).json({
          code: SecurityErrorCode.TURNSTILE_UNAVAILABLE,
          error: 'Forbidden: Cloudflare Turnstile verification unavailable'
        });
      } finally {
        clearTimeout(timer);
      }
    })();
  };
}
