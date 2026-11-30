import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TurnstileSession } from '../../../src/app/core/turnstile-session.js';

function response(status: number, headers: Record<string, string> = {}, body = '{}'): Response {
  return new Response(body, { status, headers });
}

describe('TurnstileSession', () => {
  let session: TurnstileSession;

  beforeEach(() => {
    vi.useFakeTimers();
    session = new TurnstileSession();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('token', () => {
    it('should trim the token it stores and clear it for blank values', () => {
      session.setToken('  tok  ');
      expect(session.token()).toBe('tok');

      session.setToken('   ');
      expect(session.token()).toBeNull();

      session.setToken(null);
      expect(session.token()).toBeNull();
    });

    it('should hand out a required-challenge token only once', () => {
      session.required.set(true);
      session.setToken('tok');

      expect(session.reserveToken()).toBe('tok');
      expect(session.token()).toBeNull();
      expect(session.reserveToken()).toBeNull();
    });

    it('should keep the token when the challenge is not required', () => {
      session.setToken('tok');

      expect(session.reserveToken()).toBe('tok');
      expect(session.token()).toBe('tok');
    });
  });

  describe('isLocked', () => {
    it.each([
      ['not required', { required: false, verified: false, token: null }, false],
      ['required without token or session', { required: true, verified: false, token: null }, true],
      ['required with a token', { required: true, verified: false, token: 'tok' }, false],
      ['required with a verified session', { required: true, verified: true, token: null }, false]
    ])('should be %s', (_label, state, expected) => {
      session.required.set(state.required);
      session.verified.set(state.verified);
      session.token.set(state.token);

      expect(session.isLocked()).toBe(expected);
    });
  });

  describe('resetAfterRequest', () => {
    it('should ask for a new challenge once the reserved token was spent', () => {
      session.required.set(true);
      session.setToken('tok');
      const reserved = session.reserveToken();

      session.resetAfterRequest(reserved);

      expect(session.resetCounter()).toBe(1);
    });

    it('should leave a newer token alone and not reset the widget', () => {
      session.required.set(true);
      session.setToken('old');
      const reserved = session.reserveToken();
      session.setToken('new');

      session.resetAfterRequest(reserved);

      expect(session.token()).toBe('new');
      expect(session.resetCounter()).toBe(0);
    });

    it.each([
      ['the challenge is not required', { required: false, verified: false }],
      ['the session is already verified', { required: true, verified: true }]
    ])('should do nothing when %s', (_label, state) => {
      session.required.set(state.required);
      session.verified.set(state.verified);

      session.resetAfterRequest('tok');

      expect(session.resetCounter()).toBe(0);
    });
  });

  describe('applyDemoConfig', () => {
    it('should adopt the verification settings and an active session', () => {
      const startedAt = Date.now();

      session.applyDemoConfig(
        {
          turnstileSiteKey: 'site',
          turnstileRequired: true,
          humanSessionEnabled: true,
          humanSessionExpiresIn: 600
        },
        session.beginObservation(),
        startedAt
      );

      expect(session.siteKey()).toBe('site');
      expect(session.required()).toBe(true);
      expect(session.humanSessionEnabled()).toBe(true);
      expect(session.verified()).toBe(true);
    });

    it('should re-arm the challenge shortly before the session expires', () => {
      session.applyDemoConfig(
        { turnstileRequired: true, humanSessionEnabled: true, humanSessionExpiresIn: 60 },
        session.beginObservation(),
        Date.now()
      );

      vi.advanceTimersByTime(54_000);
      expect(session.verified()).toBe(true);

      vi.advanceTimersByTime(2_000);
      expect(session.verified()).toBe(false);
    });

    it('should discount the request time and never verify a lifetime consumed in transit', () => {
      const startedAt = Date.now();
      vi.advanceTimersByTime(61_000);

      session.applyDemoConfig(
        { turnstileRequired: true, humanSessionEnabled: true, humanSessionExpiresIn: 60 },
        session.beginObservation(),
        startedAt
      );

      expect(session.verified()).toBe(false);
    });

    it('should use the verified flag when there is no session lifetime', () => {
      session.applyDemoConfig(
        { humanSessionEnabled: true, humanVerified: true },
        session.beginObservation(),
        Date.now()
      );

      expect(session.verified()).toBe(true);

      session.applyDemoConfig(
        { humanSessionEnabled: false, humanVerified: true },
        session.beginObservation(),
        Date.now()
      );

      expect(session.verified()).toBe(false);
    });

    it('should ignore the session of a stale snapshot but still adopt the settings', () => {
      const staleSeq = session.beginObservation();
      const newerSeq = session.beginObservation();
      session.applyDemoConfig(
        { humanSessionEnabled: true, humanVerified: true },
        newerSeq,
        Date.now()
      );

      session.applyDemoConfig(
        { turnstileSiteKey: 'late', humanSessionEnabled: false, humanVerified: false },
        staleSeq,
        Date.now()
      );

      expect(session.siteKey()).toBe('late');
      expect(session.verified()).toBe(true);
    });
  });

  describe('observeResponse', () => {
    beforeEach(() => {
      session.required.set(true);
      session.humanSessionEnabled.set(true);
    });

    it('should mark the session active from the expiry header, even when the action was rejected', async () => {
      await session.observeResponse(
        response(429, { 'X-Human-Session-Expires-In': '120' }),
        session.beginObservation(),
        Date.now()
      );

      expect(session.verified()).toBe(true);
    });

    it('should clear verification when the header reports a lifetime that is already over', async () => {
      session.verified.set(true);

      await session.observeResponse(
        response(200, { 'X-Human-Session-Expires-In': '0' }),
        session.beginObservation(),
        Date.now()
      );

      expect(session.verified()).toBe(false);
    });

    it('should re-arm the challenge on a Turnstile rejection', async () => {
      session.verified.set(true);

      await session.observeResponse(
        response(403, {}, JSON.stringify({ code: 'TURNSTILE_REQUIRED' })),
        session.beginObservation(),
        Date.now()
      );

      expect(session.verified()).toBe(false);
    });

    it.each([
      ['a 403 that is not about Turnstile', response(403, {}, JSON.stringify({ code: 'OTHER' }))],
      ['a 403 with a body that is not JSON', response(403, {}, 'forbidden')],
      ['a success without the session header', response(200)]
    ])('should leave verification alone on %s', async (_label, res) => {
      session.verified.set(true);

      await session.observeResponse(res, session.beginObservation(), Date.now());

      expect(session.verified()).toBe(true);
    });

    it('should ignore a response that arrives after a newer one reported the session', async () => {
      const staleSeq = session.beginObservation();
      const newerSeq = session.beginObservation();
      await session.observeResponse(
        response(200, { 'X-Human-Session-Expires-In': '120' }),
        newerSeq,
        Date.now()
      );

      await session.observeResponse(
        response(403, {}, JSON.stringify({ code: 'TURNSTILE_REQUIRED' })),
        staleSeq,
        Date.now()
      );

      expect(session.verified()).toBe(true);
    });

    it('should not observe anything when the challenge is not required', async () => {
      session.required.set(false);

      await session.observeResponse(
        response(200, { 'X-Human-Session-Expires-In': '120' }),
        session.beginObservation(),
        Date.now()
      );

      expect(session.verified()).toBe(false);
    });
  });
});
