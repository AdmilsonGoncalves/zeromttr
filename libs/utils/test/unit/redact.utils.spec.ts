import { describe, expect, it } from 'vitest';
import { isSensitiveFieldName, redactSecrets } from '../../src/redact.utils.js';

describe('redactSecrets', () => {
  it.each([
    [
      'a quoted authorization field with a Basic credential',
      '{"authorization":"Basic top-secret"}',
      '{"authorization":"[REDACTED]"}'
    ],
    [
      'an unquoted authorization header with a Basic credential',
      'Authorization: Basic dXNlcjpwYXNz',
      'Authorization: [REDACTED]'
    ],
    [
      'an authorization header with a Digest credential of quoted parameters',
      'Authorization: Digest username="user", response="deadbeef"',
      'Authorization: [REDACTED]'
    ],
    [
      'a bare Basic credential',
      'proxy sent Basic dXNlcjpwYXNzd29yZA== upstream',
      'proxy sent Basic [REDACTED] upstream'
    ],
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
      'a decision signature in a signed link',
      'Resend 422: /decision/inc-1#action=approve&amp;sig=abc123&amp;exp=2000000000',
      'Resend 422: /decision/inc-1#action=approve&amp;sig=[REDACTED]&amp;exp=2000000000'
    ],
    ['a quoted approve signature', '{"approveSig":"abc123"}', '{"approveSig":"[REDACTED]"}'],
    [
      'camel-case credential fields',
      '{"accessToken":"abc123","refreshToken":"def456","idToken":"ghi789","clientSecret":"jkl012"}',
      '{"accessToken":"[REDACTED]","refreshToken":"[REDACTED]","idToken":"[REDACTED]","clientSecret":"[REDACTED]"}'
    ],
    [
      'an unquoted camel-case credential',
      'accessToken=abc123&page=2',
      'accessToken=[REDACTED]&page=2'
    ],
    [
      'a prefixed environment token',
      'GITHUB_TOKEN=abc123 rejected',
      'GITHUB_TOKEN=[REDACTED] rejected'
    ],
    ['a prefixed environment API key', 'MY_API_KEY=abc123', 'MY_API_KEY=[REDACTED]'],
    [
      'a GitHub personal access token',
      'auth ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123 failed',
      'auth [REDACTED_KEY] failed'
    ],
    [
      'a fine-grained GitHub token',
      'auth github_pat_11ABCDEFG0123456789_abcdefghij failed',
      'auth [REDACTED_KEY] failed'
    ],
    ['a word merely ending in key', 'monkey=banana', 'monkey=banana'],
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

  it.each([
    ['double', 'GitHub 401: password: "hunter2 rest of', 'GitHub 401: password: "[REDACTED]'],
    ['single', "GitHub 401: {'secret':'hunter2 rest of", `GitHub 401: {'secret':"[REDACTED]`],
    ['escaped quote', String.raw`{"token":"abc\"hunter2`, `{"token":"[REDACTED]`],
    ['trailing backslash', '{"token":"hunter2\\', `{"token":"[REDACTED]`]
  ])(
    'should redact a %s-quoted secret cut off before its closing quote',
    (_label, input, expected) => {
      const redacted = redactSecrets(input);

      expect(redacted).not.toContain('hunter2');
      expect(redacted).toBe(expected);
    }
  );

  it('should keep the text after a closed secret when another quote follows later', () => {
    expect(redactSecrets('{"password":"hunter2"} retry "later"')).toBe(
      '{"password":"[REDACTED]"} retry "later"'
    );
  });

  it.each([
    ['an alphanumeric run', 'a'.repeat(256 * 1024)],
    ['a dotted run', 'a.'.repeat(128 * 1024)]
  ])('should redact a 256 KiB message made of %s in linear time', (_label, input) => {
    const startedAt = performance.now();

    expect(redactSecrets(input)).toBe(input);
    // A quadratic scan takes tens of seconds here; the bound only fails on that regression
    expect(performance.now() - startedAt).toBeLessThan(1000);
  });

  it('should collapse whitespace and keep harmless text intact', () => {
    expect(redactSecrets('  MCP tool   timed out\n after 10s  ')).toBe(
      'MCP tool timed out after 10s'
    );
  });
});

describe('redactSecrets without whitespace collapsing', () => {
  it('should keep a Digest credential from spilling past its line while sparing the next one', () => {
    const input = 'Authorization: Digest username="user", response="deadbeef"\nretry in 5s';

    expect(redactSecrets(input, { collapseWhitespace: false })).toBe(
      'Authorization: [REDACTED]\nretry in 5s'
    );
  });

  it('should keep line breaks while still masking credentials and emails', () => {
    const input = 'first line\nAuthorization: Bearer abc123\n  indented oncall@example.com';

    expect(redactSecrets(input, { collapseWhitespace: false })).toBe(
      'first line\nAuthorization: Bearer [REDACTED]\n  indented [REDACTED_EMAIL]'
    );
  });
});

describe('isSensitiveFieldName', () => {
  it.each([
    'sig',
    'approveSig',
    'rejectSig',
    'token',
    'apiKey',
    'api_key',
    'access-token',
    'clientSecret',
    'password',
    'Authorization'
  ])('should flag %s as a credential field', (name) => {
    expect(isSensitiveFieldName(name)).toBe(true);
  });

  it.each(['key', 'service', 'incidentId', 'tokenCount', 'signature'])(
    'should not flag %s',
    (name) => {
      expect(isSensitiveFieldName(name)).toBe(false);
    }
  );
});
