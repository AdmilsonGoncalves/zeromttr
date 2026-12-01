import { afterEach, describe, expect, it, vi } from 'vitest';
import { DecisionAction } from '../../../src/app/core/contract.js';
import { submitSignedDecision } from '../../../src/app/core/decision-api.js';

const payload = { action: DecisionAction.APPROVE, sig: 'hmac-signature', exp: 2_000_000_000 };

describe('submitSignedDecision', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('should post the signed decision in the body, never in the URL', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('{}', { status: 200 }));

    await submitSignedDecision('inc 1/α', payload, 'http://api');

    const [url, init] = fetchSpy.mock.calls[0] ?? [];
    expect(String(url)).toBe(`http://api/api/incidents/${encodeURIComponent('inc 1/α')}/decision`);
    expect(String(url)).not.toContain('hmac-signature');
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual(payload);
  });

  it('should report success with the status and no error', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }));

    await expect(submitSignedDecision('inc-1', payload)).resolves.toEqual({
      ok: true,
      status: 200,
      error: null
    });
  });

  it.each([
    [
      'the message of the API',
      new Response(JSON.stringify({ error: 'Link expired' }), { status: 410 }),
      410,
      'Link expired'
    ],
    ['no message when the body has none', new Response('{}', { status: 409 }), 409, null],
    ['no message when the body is not JSON', new Response('oops', { status: 500 }), 500, null]
  ])('should refuse with %s', async (_label, res, status, error) => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(res);

    await expect(submitSignedDecision('inc-1', payload)).resolves.toEqual({
      ok: false,
      status,
      error
    });
  });

  it('should report a network failure without a status', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('network down'));

    await expect(submitSignedDecision('inc-1', payload)).resolves.toEqual({
      ok: false,
      status: null,
      error: 'network down'
    });
  });
});
