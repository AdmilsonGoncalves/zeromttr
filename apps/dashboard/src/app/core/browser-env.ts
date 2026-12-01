export interface SafeStorage {
  get(key: string): string | null;
  set(key: string, value: string): void;
  remove(key: string): void;
}

function createSafeStorage(resolveStore: () => Storage | undefined): SafeStorage {
  return {
    get(key) {
      try {
        const store = resolveStore();
        return store && typeof store.getItem === 'function' ? store.getItem(key) : null;
      } catch {
        return null;
      }
    },

    set(key, value) {
      try {
        const store = resolveStore();
        if (store && typeof store.setItem === 'function') {
          store.setItem(key, value);
        }
      } catch {
        // Ignore storage write errors (quota exceeded or restricted storage)
      }
    },

    remove(key) {
      try {
        const store = resolveStore();
        if (store && typeof store.removeItem === 'function') {
          store.removeItem(key);
        }
      } catch {
        // Ignore storage access errors
      }
    }
  };
}

/**
 * The only place that reaches for the browser globals. UI code asks this facade for the few things it needs (viewport,
 * focus, resize events), so it never touches `window` or `document` directly and keeps working where they are absent.
 */
export const browserEnv = {
  window(): Window | undefined {
    return globalThis.window;
  },

  document(): Document | undefined {
    return globalThis.document;
  },

  /** Width of the viewport, or `fallback` when there is no window. */
  viewportWidth(fallback = 1024): number {
    return globalThis.window?.innerWidth ?? fallback;
  },

  /** Subscribes to viewport resizes and returns the function that unsubscribes. */
  onResize(listener: () => void): () => void {
    const target = globalThis.window;
    if (typeof target?.addEventListener !== 'function') {
      return () => undefined;
    }
    target.addEventListener('resize', listener);
    return () => {
      if (typeof target.removeEventListener === 'function') {
        target.removeEventListener('resize', listener);
      }
    };
  },

  /** Fragment of the current URL, including the leading `#` (empty when absent or without a window). */
  locationHash(): string {
    return globalThis.window?.location?.hash ?? '';
  },

  locationHostname(): string | undefined {
    return globalThis.window?.location?.hostname;
  },

  /** Value of `<meta name="...">` injected at deploy time, if present. */
  metaContent(name: string): string | undefined {
    return (
      globalThis.document?.querySelector(`meta[name="${name}"]`)?.getAttribute('content') ??
      undefined
    );
  },

  /** Sets the `lang` of the page; ignored without a document. */
  setDocumentLanguage(lang: string): void {
    try {
      const root = globalThis.document?.documentElement;
      if (root) {
        root.lang = lang;
      }
    } catch {
      // Ignore DOM access errors in non-browser environments
    }
  },

  /**
   * Persistent per-viewer storage. Every access tolerates SSR, private browsing and a full or blocked store: reads fall
   * back to `null` and writes are dropped.
   */
  storage: createSafeStorage(() => globalThis.localStorage),

  /** Same as `storage`, but only for the lifetime of the tab. */
  sessionStorage: createSafeStorage(() => globalThis.sessionStorage),

  activeElement(): Element | null {
    return globalThis.document?.activeElement ?? null;
  },

  body(): HTMLElement | null {
    return globalThis.document?.body ?? null;
  }
};
