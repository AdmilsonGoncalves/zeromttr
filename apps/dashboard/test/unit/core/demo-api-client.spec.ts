import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { CONTENT_TYPE, HTTP_HEADERS } from '@zeromttr/utils/http';
import { DemoApiClient, readDemoError } from '../../../src/app/core/demo-api-client.js';
import { TurnstileSession } from '../../../src/app/core/turnstile-session.js';

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers });
}

describe('readDemoError', () => {
  it.each([
    [
      'the message and code of the API',
      json(403, { error: 'Verification required', code: 'TURNSTILE_REQUIRED' }),
      { error: 'Verification required', errorCode: 'TURNSTILE_REQUIRED' }
    ],
    [
      'a cooldown with its retry delay',
      json(429, { error: 'Cooling down', code: 'SIMULATION_COOLDOWN', retryAfterSeconds: 90 }),
      { error: 'Cooling down', errorCode: 'SIMULATION_COOLDOWN', retryAfterSeconds: 90 }
    ],
    [
      'the HTTP status when only a code is given',
      json(409, { code: 'ALREADY_RUNNING' }),
      { error: 'HTTP 409', errorCode: 'ALREADY_RUNNING' }
    ],
    [
      'the HTTP status when only a retry delay is given',
      json(429, { retryAfterSeconds: 5 }),
      { error: 'HTTP 429', retryAfterSeconds: 5 }
    ],
    ['the HTTP status for an empty object', json(500, {}), { error: 'HTTP 500' }],
    [
      'the HTTP status for a body that is not JSON',
      new Response('oops', { status: 502 }),
      { error: 'HTTP 502' }
    ]
  ])('should read %s', async (_label, res, expected) => {
    await expect(readDemoError(res)).resolves.toEqual(expected);
  });

  it('should ignore a retry delay that is not a number', async () => {
    await expect(
      readDemoError(json(429, { error: 'Slow down', retryAfterSeconds: 'soon' }))
    ).resolves.toEqual({ error: 'Slow down' });
  });
});

describe('DemoApiClient', () => {
  let turnstile: TurnstileSession;
  let liveDemoKey: string;
  let client: DemoApiClient;
  let fetchSpy: MockInstance<typeof fetch>;

  beforeEach(() => {
    turnstile = new TurnstileSession();
    liveDemoKey = '';
    client = new DemoApiClient(turnstile, () => liveDemoKey);
    fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(json(200, {}));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('buildHeaders', () => {
    it('should send nothing by default', () => {
      expect(client.buildHeaders(null)).toEqual({});
    });

    it('should add the JSON content type, the trimmed live key and the trimmed token when present', () => {
      liveDemoKey = '  key  ';

      expect(client.buildHeaders('  tok  ', true)).toEqual({
        [HTTP_HEADERS.CONTENT_TYPE]: CONTENT_TYPE.JSON,
        [HTTP_HEADERS.LIVE_DEMO_KEY]: 'key',
        [HTTP_HEADERS.CF_TURNSTILE_RESPONSE]: 'tok'
      });
    });
  });

  describe('post', () => {
    it('should post a JSON body with the demo headers', async () => {
      liveDemoKey = 'key';

      await client.post('http://api/api/demo/chaos', 'tok', { body: { mode: 'live' } });

      const [url, init] = fetchSpy.mock.calls[0] ?? [];
      expect(url).toBe('http://api/api/demo/chaos');
      expect(init?.method).toBe('POST');
      expect(init?.body).toBe(JSON.stringify({ mode: 'live' }));
      expect(init?.headers).toMatchObject({
        [HTTP_HEADERS.CONTENT_TYPE]: CONTENT_TYPE.JSON,
        [HTTP_HEADERS.LIVE_DEMO_KEY]: 'key',
        [HTTP_HEADERS.CF_TURNSTILE_RESPONSE]: 'tok'
      });
    });

    it('should send neither a body nor a content type when there is no body', async () => {
      await client.post('http://api/api/demo/reset', null);

      const [, init] = fetchSpy.mock.calls[0] ?? [];
      expect(init?.body).toBeUndefined();
      expect(init?.headers).not.toHaveProperty(HTTP_HEADERS.CONTENT_TYPE);
    });

    it('should pass the abort signal through', async () => {
      const signal = new AbortController().signal;

      await client.post('http://api/x', null, { signal });

      expect(fetchSpy.mock.calls[0]?.[1]?.signal).toBe(signal);
    });

    it('should feed the human session with the answer', async () => {
      turnstile.required.set(true);
      turnstile.humanSessionEnabled.set(true);
      fetchSpy.mockResolvedValue(json(200, {}, { 'X-Human-Session-Expires-In': '600' }));

      await client.post('http://api/x', null);

      expect(turnstile.verified()).toBe(true);
    });
  });

  describe('execute', () => {
    it('should apply the effects of an accepted action and report success', async () => {
      const onAccepted = vi.fn();
      const onRejected = vi.fn();

      const result = await client.execute('http://api/x', { onAccepted, onRejected });

      expect(result).toEqual({ ok: true, status: 200 });
      expect(onAccepted).toHaveBeenCalledTimes(1);
      expect(onRejected).not.toHaveBeenCalled();
    });

    it('should refresh before reading a refusal and report its details', async () => {
      const order: string[] = [];
      fetchSpy.mockResolvedValue(
        json(429, { error: 'Cooling down', code: 'SIMULATION_COOLDOWN', retryAfterSeconds: 30 })
      );
      const onAccepted = vi.fn();

      const result = await client.execute('http://api/x', {
        onAccepted,
        onRejected: async () => {
          order.push('rejected');
        }
      });

      expect(order).toEqual(['rejected']);
      expect(onAccepted).not.toHaveBeenCalled();
      expect(result).toEqual({
        ok: false,
        status: 429,
        error: 'Cooling down',
        errorCode: 'SIMULATION_COOLDOWN',
        retryAfterSeconds: 30
      });
    });

    it('should report a network failure as a result instead of throwing', async () => {
      fetchSpy.mockRejectedValue(new Error('network down'));

      await expect(client.execute('http://api/x')).resolves.toEqual({
        ok: false,
        error: 'network down'
      });
    });

    it('should report a failing effect as a result as well', async () => {
      const result = await client.execute('http://api/x', {
        onAccepted: () => {
          throw new Error('state update failed');
        }
      });

      expect(result).toEqual({ ok: false, error: 'state update failed' });
    });

    it('should spend the single-use token and re-arm the challenge afterwards', async () => {
      turnstile.required.set(true);
      turnstile.setToken('tok');

      await client.execute('http://api/x', { body: {} });

      expect(fetchSpy.mock.calls[0]?.[1]?.headers).toMatchObject({
        [HTTP_HEADERS.CF_TURNSTILE_RESPONSE]: 'tok'
      });
      expect(turnstile.token()).toBeNull();
      expect(turnstile.resetCounter()).toBe(1);
    });
  });
});
