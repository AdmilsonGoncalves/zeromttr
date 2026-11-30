import { describe, expect, it } from 'vitest';
import { redactSecrets, toErrorMessage, toSafeErrorMessage } from '../../src/error.utils.js';

describe('error.utils', () => {
  describe('toErrorMessage', () => {
    it('should extract message from Error instances', () => {
      const err = new Error('Database connection failed');
      expect(toErrorMessage(err)).toBe('Database connection failed');
    });

    it('should use string as message if error is string', () => {
      expect(toErrorMessage('Something broke')).toBe('Something broke');
    });

    it('should return fallback for non-error or empty error messages', () => {
      expect(toErrorMessage(null)).toBe('Internal error');
      expect(toErrorMessage(undefined, 'Custom fallback')).toBe('Custom fallback');
      expect(toErrorMessage({}, 'Custom fallback')).toBe('Custom fallback');
      expect(toErrorMessage(new Error(''), 'Fallback on empty')).toBe('Fallback on empty');
      expect(toErrorMessage(new Error('   '), 'Fallback on blank')).toBe('Fallback on blank');
    });
  });

  describe('redactSecrets', () => {
    it.each([
      ['a bearer token', 'GitHub 401: Bearer ghp_abcdef123456', 'GitHub 401: Bearer [REDACTED]'],
      [
        'credentials in a URL',
        'fetch https://user:hunter2@api.example.com failed',
        'fetch https://[REDACTED]@api.example.com failed'
      ],
      ['a token query parameter', 'GET /x?token=abc123&page=2', 'GET /x?token=[REDACTED]&page=2'],
      ['a quoted api key', '{"api_key": "sk-live-123"}', '{"api_key": "[REDACTED]"}'],
      ['an OpenAI style key', 'invalid key sk-proj_ABCDEFGH1234', 'invalid key [REDACTED_KEY]'],
      ['a Google API key', 'key AIzaSyA1234567890abcdefgh rejected', 'key [REDACTED_KEY] rejected'],
      [
        'an email address',
        'Resend 422: to oncall.engineer@example.com invalid',
        'Resend 422: to [REDACTED_EMAIL] invalid'
      ],
      ['an unquoted number after a quoted key', '{"password":123456}', '{"password":[REDACTED]}'],
      ['an unquoted value after a single-quoted key', "{'token': abc123}", "{'token': [REDACTED]}"],
      [
        'a bearer credential after a quoted key',
        '{"token":Bearer abc123}',
        '{"token":[REDACTED] [REDACTED]}'
      ]
    ])('should redact %s', (_label, input, expected) => {
      expect(redactSecrets(input)).toBe(expected);
    });

    it.each([
      ['double', String.raw`{"password":"a\"hunter2"}`, `{"password":"[REDACTED]"}`],
      ['single', String.raw`{'secret':'a\'hunter2'}`, `{'secret':"[REDACTED]"}`],
      ['bearer double', String.raw`{"password":"Bearer abc\"hunter2"}`, `{"password":"[REDACTED]"}`]
    ])(
      'should redact the whole %s-quoted secret even when it contains escaped quotes',
      (_quote, input, expected) => {
        const redacted = redactSecrets(input);

        expect(redacted).not.toContain('hunter2');
        expect(redacted).toBe(expected);
      }
    );

    it('should collapse whitespace and keep harmless text intact', () => {
      expect(redactSecrets('  MCP tool   timed out\n after 10s  ')).toBe(
        'MCP tool timed out after 10s'
      );
    });
  });

  describe('toSafeErrorMessage', () => {
    it('should redact and truncate the error message', () => {
      const err = new Error(`Bearer secret-token ${'x'.repeat(500)}`);
      const safe = toSafeErrorMessage(err, 'Pipeline failed', 60);

      expect(safe.startsWith('Bearer [REDACTED]')).toBe(true);
      expect(safe.length).toBeLessThanOrEqual(60);
    });

    it('should return the fallback when the error carries no message', () => {
      expect(toSafeErrorMessage(undefined, 'Pipeline failed')).toBe('Pipeline failed');
    });
  });
});
