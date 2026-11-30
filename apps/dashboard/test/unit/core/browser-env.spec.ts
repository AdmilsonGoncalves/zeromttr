// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { browserEnv } from '../../../src/app/core/browser-env.js';

describe('browserEnv', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    document.querySelectorAll('meta[name="zeromttr-docs-domain"]').forEach((el) => el.remove());
  });

  describe('storage', () => {
    it('should round-trip a value and forget it once removed', () => {
      browserEnv.storage.set('zeromttr.test', 'value');
      expect(browserEnv.storage.get('zeromttr.test')).toBe('value');

      browserEnv.storage.remove('zeromttr.test');
      expect(browserEnv.storage.get('zeromttr.test')).toBeNull();
    });

    it('should tolerate a store that throws on every access', () => {
      const failing = () => {
        throw new DOMException('blocked', 'SecurityError');
      };
      vi.stubGlobal('localStorage', {
        getItem: failing,
        setItem: failing,
        removeItem: failing
      });

      expect(browserEnv.storage.get('k')).toBeNull();
      expect(() => browserEnv.storage.set('k', 'v')).not.toThrow();
      expect(() => browserEnv.storage.remove('k')).not.toThrow();
    });

    it('should tolerate a missing store', () => {
      vi.stubGlobal('localStorage', undefined);

      expect(browserEnv.storage.get('k')).toBeNull();
      expect(() => browserEnv.storage.set('k', 'v')).not.toThrow();
    });
  });

  it('should read the docs domain injected through a meta tag', () => {
    expect(browserEnv.metaContent('zeromttr-docs-domain')).toBeUndefined();

    const meta = document.createElement('meta');
    meta.name = 'zeromttr-docs-domain';
    meta.content = 'docs.example.com';
    document.head.appendChild(meta);

    expect(browserEnv.metaContent('zeromttr-docs-domain')).toBe('docs.example.com');
  });

  it('should set the document language', () => {
    browserEnv.setDocumentLanguage('es-ES');

    expect(document.documentElement.lang).toBe('es-ES');
  });

  it('should notify resize listeners until they unsubscribe', () => {
    const listener = vi.fn();
    const stop = browserEnv.onResize(listener);

    window.dispatchEvent(new Event('resize'));
    expect(listener).toHaveBeenCalledTimes(1);

    stop();
    window.dispatchEvent(new Event('resize'));
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('should fall back to the default viewport width and an empty hash without a window', () => {
    vi.stubGlobal('window', undefined);

    expect(browserEnv.viewportWidth()).toBe(1024);
    expect(browserEnv.viewportWidth(640)).toBe(640);
    expect(browserEnv.locationHash()).toBe('');
    expect(browserEnv.locationHostname()).toBeUndefined();
  });
});
