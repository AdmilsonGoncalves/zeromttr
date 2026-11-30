import { computed, signal } from '@angular/core';
import { isNonEmptyString, MAX_TIMER_DELAY_MS } from '@zeromttr/utils';
import { HTTP_STATUS } from '@zeromttr/utils/http';
import { DashboardApiErrorCode } from './constants.js';
import type { DemoConfigResponse } from './contract.js';

const HUMAN_SESSION_EXPIRES_IN_HEADER = 'X-Human-Session-Expires-In';
const HUMAN_SESSION_EXPIRY_MARGIN_SECONDS = 5;

/**
 * The visitor's human verification: the Cloudflare Turnstile token and the server-side signed session it unlocks.
 * Demo actions are locked until one of the two exists; the session re-arms the challenge shortly before it expires.
 */
export class TurnstileSession {
  readonly siteKey = signal<string | null>(null);
  readonly required = signal<boolean>(false);
  readonly token = signal<string | null>(null);
  readonly resetCounter = signal<number>(0);
  readonly verified = signal<boolean>(false);
  readonly humanSessionEnabled = signal<boolean>(false);
  /** Demo simulations stay locked while the challenge is required and neither a token nor a session exists. */
  readonly isLocked = computed<boolean>(
    () => this.required() && !this.verified() && !isNonEmptyString(this.token())
  );

  private expiryTimer: ReturnType<typeof setTimeout> | null = null;
  /** Start order of requests that can observe the human session; only the newest observation applies. */
  private requestSeq = 0;
  private appliedSeq = 0;

  /**
   * Stores the token the widget produced, or clears it.
   */
  setToken(token: string | null): void {
    this.token.set(isNonEmptyString(token) ? token.trim() : null);
  }

  /**
   * Takes the current token for one request. When the challenge is required the token is single-use, so it is cleared.
   */
  reserveToken(): string | null {
    const token = this.token();
    if (!isNonEmptyString(token)) {
      return null;
    }
    const trimmed = token.trim();
    if (this.required()) {
      this.token.set(null);
    }
    return trimmed;
  }

  /**
   * After a request, asks the widget for a fresh challenge when the reserved token was spent and no session covers it.
   */
  resetAfterRequest(reservedToken: string | null): void {
    if (!this.required() || this.verified() || !isNonEmptyString(reservedToken)) {
      return;
    }
    const currentToken = this.token();
    if (currentToken === reservedToken) {
      this.token.set(null);
    }
    if (!isNonEmptyString(currentToken) || currentToken === reservedToken) {
      this.resetCounter.update((c) => c + 1);
    }
  }

  /**
   * Registers the start of a request that will observe the session and returns its order number.
   */
  beginObservation(): number {
    return ++this.requestSeq;
  }

  /**
   * Applies the verification settings of `/api/demo/config`, unless a newer request already reported the session.
   */
  applyDemoConfig(
    config: Partial<DemoConfigResponse>,
    observationSeq: number,
    requestStartedAt: number
  ): void {
    this.siteKey.set(isNonEmptyString(config.turnstileSiteKey) ? config.turnstileSiteKey : null);
    this.required.set(config.turnstileRequired === true);
    this.humanSessionEnabled.set(config.humanSessionEnabled === true);
    // A stale snapshot (a newer request already reported the session) leaves the state untouched
    if (!this.claimObservation(observationSeq)) {
      return;
    }
    if (
      config.humanSessionEnabled === true &&
      typeof config.humanSessionExpiresIn === 'number' &&
      config.humanSessionExpiresIn > 0
    ) {
      this.markSessionActive(config.humanSessionExpiresIn, Date.now() - requestStartedAt);
    } else {
      this.clearExpiryTimer();
      this.verified.set(config.humanSessionEnabled === true && config.humanVerified === true);
    }
  }

  /**
   * Tracks the human-verification session from the response to a demo mutation: the
   * `X-Human-Session-Expires-In` header means the signed session cookie is active (even when the action itself is
   * rejected, e.g. cooldown), while a Turnstile rejection re-arms the challenge.
   */
  async observeResponse(
    res: Response,
    observationSeq: number,
    requestStartedAt: number
  ): Promise<void> {
    if (!this.required()) {
      return;
    }
    const expiresIn = Number(res.headers?.get(HUMAN_SESSION_EXPIRES_IN_HEADER) ?? Number.NaN);
    if (this.humanSessionEnabled() && Number.isFinite(expiresIn)) {
      // A non-positive (or consumed in transit) lifetime clears verification
      if (this.claimObservation(observationSeq)) {
        this.markSessionActive(expiresIn, Date.now() - requestStartedAt);
      }
    } else if (res.status === HTTP_STATUS.FORBIDDEN) {
      // A success without the session header never marks verification: the server only omits it when
      // no signed session exists, so the challenge stays armed for the next action
      try {
        const body = (await res.clone().json()) as { code?: unknown };
        if (
          isNonEmptyString(body?.code) &&
          body.code.startsWith(DashboardApiErrorCode.TURNSTILE_PREFIX) &&
          this.claimObservation(observationSeq)
        ) {
          this.clearExpiryTimer();
          this.verified.set(false);
        }
      } catch {
        // Non-JSON 403 bodies leave the verification state untouched
      }
    }
  }

  /**
   * Marks the server-side human-verification session as active and re-arms the challenge shortly before it expires, so
   * the next demo action does not fail with a `TURNSTILE_REQUIRED` rejection. The server lifetime is measured when the
   * request is processed, so the elapsed request time is discounted; a lifetime already consumed in transit never marks
   * the session as verified.
   */
  private markSessionActive(expiresInSeconds: number, elapsedMs: number): void {
    this.clearExpiryTimer();
    const remainingMs = expiresInSeconds * 1000 - Math.max(0, elapsedMs);
    if (remainingMs <= 0) {
      this.verified.set(false);
      return;
    }
    this.verified.set(true);
    const delayMs = Math.min(
      MAX_TIMER_DELAY_MS,
      Math.max(0, remainingMs - HUMAN_SESSION_EXPIRY_MARGIN_SECONDS * 1000)
    );
    this.expiryTimer = setTimeout(() => {
      this.expiryTimer = null;
      this.verified.set(false);
    }, delayMs);
  }

  private clearExpiryTimer(): void {
    if (this.expiryTimer) {
      clearTimeout(this.expiryTimer);
      this.expiryTimer = null;
    }
  }

  /**
   * Claims the right to update the human-session state for the request started with `seq`: a response that arrives
   * after a newer request already reported the session (e.g. a renewal) is stale and ignored.
   */
  private claimObservation(seq: number): boolean {
    if (seq <= this.appliedSeq) {
      return false;
    }
    this.appliedSeq = seq;
    return true;
  }
}
