import { describe, expect, it } from 'vitest';
import { toErrorMessage, toSafeErrorMessage } from '../../src/error.utils.js';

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
