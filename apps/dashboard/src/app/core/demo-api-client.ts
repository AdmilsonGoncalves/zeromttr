import { isNonEmptyString, isNumber, toErrorMessage } from '@zeromttr/utils';
import { CONTENT_TYPE, HTTP_HEADERS } from '@zeromttr/utils/http';
import type { TurnstileSession } from './turnstile-session.js';

export interface DemoActionResult {
  ok: boolean;
  status?: number;
  error?: string;
  errorCode?: string;
  retryAfterSeconds?: number;
}

export interface DemoActionRequest {
  /** JSON body of the POST; the request has no body (and no JSON content type) when omitted. */
  body?: unknown;
  /** Aborts the request, e.g. on a timeout. */
  signal?: AbortSignal;
  /** Runs when the API refuses the action, before the refusal is read. */
  onRejected?: () => Promise<void>;
  /** Runs when the API accepts the action, to apply its effects on the client state. */
  onAccepted?: (res: Response) => Promise<void> | void;
}

/**
 * Reads the refusal of the demo API: its message (or the HTTP status when it has none), its error code and the retry
 * delay when it is a cooldown.
 */
export async function readDemoError(
  res: Response
): Promise<{ error: string; errorCode?: string; retryAfterSeconds?: number }> {
  try {
    const body = (await res.json()) as {
      error?: unknown;
      code?: unknown;
      retryAfterSeconds?: unknown;
    };
    const errorCode = isNonEmptyString(body?.code) ? body.code : undefined;
    const retryAfterSeconds = isNumber(body?.retryAfterSeconds)
      ? body.retryAfterSeconds
      : undefined;
    if (isNonEmptyString(body?.error)) {
      return {
        error: body.error,
        ...(errorCode !== undefined ? { errorCode } : {}),
        ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {})
      };
    }
    if (retryAfterSeconds !== undefined || errorCode !== undefined) {
      return {
        error: `HTTP ${res.status}`,
        ...(errorCode !== undefined ? { errorCode } : {}),
        ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {})
      };
    }
  } catch {
    // Ignore non-JSON error payloads
  }
  return { error: `HTTP ${res.status}` };
}

/**
 * Transport of the demo mutations (`/api/demo/*`): attaches the live demo key and the Turnstile token, feeds the human
 * session with every answer and runs the request/accept/reject flow that all the demo actions share.
 */
export class DemoApiClient {
  public constructor(
    private readonly turnstile: TurnstileSession,
    private readonly liveDemoKey: () => string
  ) {}

  /**
   * Headers of a demo request: the live demo key when set, the given Turnstile token when there is one.
   */
  public buildHeaders(
    turnstileToken: string | null,
    includeJsonContentType = false
  ): Record<string, string> {
    const headers: Record<string, string> = {};
    if (includeJsonContentType) {
      headers[HTTP_HEADERS.CONTENT_TYPE] = CONTENT_TYPE.JSON;
    }
    const key = this.liveDemoKey();
    if (isNonEmptyString(key)) {
      headers[HTTP_HEADERS.LIVE_DEMO_KEY] = key.trim();
    }
    if (isNonEmptyString(turnstileToken)) {
      headers[HTTP_HEADERS.CF_TURNSTILE_RESPONSE] = turnstileToken.trim();
    }
    return headers;
  }

  /**
   * POSTs a demo mutation and tracks the server-side human-verification session from the answer.
   */
  public async post(
    url: string,
    turnstileToken: string | null,
    request: Pick<DemoActionRequest, 'body' | 'signal'> = {}
  ): Promise<Response> {
    const requestStartedAt = Date.now();
    const sessionSeq = this.turnstile.beginObservation();
    const hasBody = request.body !== undefined;
    const res = await fetch(url, {
      ...(request.signal ? { signal: request.signal } : {}),
      method: 'POST',
      headers: this.buildHeaders(turnstileToken, hasBody),
      ...(hasBody ? { body: JSON.stringify(request.body) } : {})
    });
    await this.turnstile.observeResponse(res, sessionSeq, requestStartedAt);
    return res;
  }

  /**
   * Runs a demo action: spends the single-use Turnstile token, posts, then applies `onAccepted` or `onRejected`. Every
   * outcome, including a network failure, is returned as a result, and the challenge is re-armed afterwards.
   */
  public async execute(url: string, request: DemoActionRequest = {}): Promise<DemoActionResult> {
    const reservedToken = this.turnstile.reserveToken();
    try {
      const res = await this.post(url, reservedToken, request);
      if (!res.ok) {
        await request.onRejected?.();
        return { ok: false, status: res.status, ...(await readDemoError(res)) };
      }
      await request.onAccepted?.(res);
      return { ok: true, status: res.status };
    } catch (err) {
      return { ok: false, error: toErrorMessage(err) };
    } finally {
      this.turnstile.resetAfterRequest(reservedToken);
    }
  }
}
