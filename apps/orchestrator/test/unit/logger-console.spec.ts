import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConsoleJsonLogger } from '../../src/adapters/logger.console.js';
import { LogLevel, OrchestratorLogEvent } from '../../src/domain/log-enums.js';

describe('ConsoleJsonLogger', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('should emit structured JSON logs with timestamp, level and event', () => {
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});
    const logger = new ConsoleJsonLogger(LogLevel.INFO);

    logger.info({
      event: OrchestratorLogEvent.ORCHESTRATOR_INITIALIZED,
      port: 8080
    });

    expect(infoSpy).toHaveBeenCalledTimes(1);
    const parsed = JSON.parse(String(infoSpy.mock.calls[0][0]));
    expect(parsed.level).toBe(LogLevel.INFO);
    expect(parsed.event).toBe(OrchestratorLogEvent.ORCHESTRATOR_INITIALIZED);
    expect(parsed.port).toBe(8080);
    expect(typeof parsed.timestamp).toBe('string');
  });

  it('should filter messages below the configured minimum log level', () => {
    const debugSpy = vi.spyOn(console, 'debug').mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const logger = new ConsoleJsonLogger(LogLevel.WARN);

    logger.debug({ event: 'debug_skipped' });
    logger.warn({ event: OrchestratorLogEvent.TRACE_ANALYSIS_FAILED, incidentId: 'inc-1' });

    expect(debugSpy).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledTimes(1);
  });

  it('should redact sensitive HMAC signatures, tokens, and secrets recursively', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const logger = new ConsoleJsonLogger(LogLevel.DEBUG);

    logger.error({
      event: OrchestratorLogEvent.INCIDENT_STORE_SAVE_FAILED,
      sig: 'hmac-secret-sig',
      approveSig: 'approve-sig',
      rejectSig: 'reject-sig',
      nested: {
        token: 'Bearer xyz',
        apiKey: 'secret-key',
        authorization: 'Basic 123',
        safeField: 'visible'
      }
    });

    expect(errorSpy).toHaveBeenCalledTimes(1);
    const parsed = JSON.parse(String(errorSpy.mock.calls[0][0]));
    expect(parsed.sig).toBe('[REDACTED]');
    expect(parsed.approveSig).toBe('[REDACTED]');
    expect(parsed.rejectSig).toBe('[REDACTED]');
    expect(parsed.nested.token).toBe('[REDACTED]');
    expect(parsed.nested.apiKey).toBe('[REDACTED]');
    expect(parsed.nested.authorization).toBe('[REDACTED]');
    expect(parsed.nested.safeField).toBe('visible');
  });

  it('should redact Bearer tokens and HMAC signatures embedded inside string messages', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const logger = new ConsoleJsonLogger(LogLevel.INFO);

    logger.warn({
      event: OrchestratorLogEvent.RESEND_NOTIFICATION_DEGRADED,
      message:
        'Upstream failed with Authorization: Bearer super-secret-jwt on https://dash/decision/1#action=approve&sig=deadbeef1234&exp=999'
    });

    expect(warnSpy).toHaveBeenCalledTimes(1);
    const parsed = JSON.parse(String(warnSpy.mock.calls[0][0]));
    expect(parsed.message).not.toContain('super-secret-jwt');
    expect(parsed.message).not.toContain('deadbeef1234');
    expect(parsed.message).toContain('Bearer [REDACTED]');
    expect(parsed.message).toContain('sig=[REDACTED]');
  });

  it('should mask a whole query value even when it contains commas or semicolons', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const logger = new ConsoleJsonLogger(LogLevel.INFO);

    logger.warn({
      event: OrchestratorLogEvent.RESEND_NOTIFICATION_DEGRADED,
      message: 'GET /x?secret=alpha,beta&token=gamma;delta epsilon&keep=1'
    });

    const parsed = JSON.parse(String(warnSpy.mock.calls[0][0]));
    expect(parsed.message).not.toMatch(/alpha|beta|gamma|delta/);
    expect(parsed.message).toContain('secret=[REDACTED]');
    expect(parsed.message).toContain('keep=1');
  });

  it('should keep masking the credentials that follow a query token inside a JSON message', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const logger = new ConsoleJsonLogger(LogLevel.INFO);

    logger.warn({
      event: OrchestratorLogEvent.RESEND_NOTIFICATION_DEGRADED,
      message: '{"url":"/x?token=abc","authorization":"Bearer top-secret"}'
    });

    const parsed = JSON.parse(String(warnSpy.mock.calls[0][0]));
    expect(parsed.message).not.toContain('abc');
    expect(parsed.message).not.toContain('top-secret');
    expect(parsed.message).toContain('token=[REDACTED]');
  });

  it('should keep masking a Basic credential that follows a query token inside a JSON message', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const logger = new ConsoleJsonLogger(LogLevel.INFO);

    logger.warn({
      event: OrchestratorLogEvent.RESEND_NOTIFICATION_DEGRADED,
      message: '{"url":"/x?token=abc","authorization":"Basic top-secret"}'
    });

    const parsed = JSON.parse(String(warnSpy.mock.calls[0][0]));
    expect(parsed.message).not.toContain('abc');
    expect(parsed.message).not.toContain('top-secret');
  });

  it('should mask a whole query value that contains an apostrophe', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const logger = new ConsoleJsonLogger(LogLevel.INFO);

    logger.warn({
      event: OrchestratorLogEvent.RESEND_NOTIFICATION_DEGRADED,
      message: "GET /x?token=alpha'beta&keep=1"
    });

    const parsed = JSON.parse(String(warnSpy.mock.calls[0][0]));
    expect(parsed.message).not.toMatch(/alpha|beta/);
    expect(parsed.message).toContain('token=[REDACTED]');
    expect(parsed.message).toContain('keep=1');
  });

  it('should keep an apostrophe that closes a quoted query value from swallowing the next field', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const logger = new ConsoleJsonLogger(LogLevel.INFO);

    logger.warn({
      event: OrchestratorLogEvent.RESEND_NOTIFICATION_DEGRADED,
      message: "{'url':'/x?token=abc','authorization':'Bearer top-secret'}"
    });

    const parsed = JSON.parse(String(warnSpy.mock.calls[0][0]));
    expect(parsed.message).not.toContain('abc');
    expect(parsed.message).not.toContain('top-secret');
  });

  it.each([
    ["GET /x?token=alpha',beta&keep=1", /alpha|beta/],
    ["GET /x?token=alpha'}beta&keep=1", /alpha|beta/],
    ["GET /x?token=alpha'},beta&keep=1", /alpha|beta/],
    ['GET /x?token=alpha"},{\'beta&keep=1', /alpha|beta/],
    ['GET /x?token=alpha",beta&keep=1', /alpha|beta/],
    ["GET /x?secret=alpha',beta;gamma&keep=1", /alpha|beta|gamma/]
  ])(
    'should mask the whole query value in %s when a quote is followed by a delimiter',
    (message, leaked) => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const logger = new ConsoleJsonLogger(LogLevel.INFO);

      logger.warn({ event: OrchestratorLogEvent.RESEND_NOTIFICATION_DEGRADED, message });

      const parsed = JSON.parse(String(warnSpy.mock.calls[0][0]));
      expect(parsed.message).not.toMatch(leaked);
      expect(parsed.message).toContain('keep=1');
    }
  );

  it('should mask a whole query value that contains a double quote', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const logger = new ConsoleJsonLogger(LogLevel.INFO);

    logger.warn({
      event: OrchestratorLogEvent.RESEND_NOTIFICATION_DEGRADED,
      message: 'GET /x?token=ab"zz9&keep=1'
    });

    const parsed = JSON.parse(String(warnSpy.mock.calls[0][0]));
    expect(parsed.message).not.toContain('zz9');
    expect(parsed.message).toContain('token=[REDACTED]');
    expect(parsed.message).toContain('keep=1');
  });

  it('should keep masking a camel-case credential field that follows a query token', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const logger = new ConsoleJsonLogger(LogLevel.INFO);

    logger.warn({
      event: OrchestratorLogEvent.RESEND_NOTIFICATION_DEGRADED,
      message: '{"url":"/x?token=abc","accessToken":"plain-value","clientSecret":"other-value"}'
    });

    const parsed = JSON.parse(String(warnSpy.mock.calls[0][0]));
    expect(parsed.message).not.toContain('abc');
    expect(parsed.message).not.toContain('plain-value');
    expect(parsed.message).not.toContain('other-value');
  });
});
