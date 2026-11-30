export interface FakeEventSourceHandle {
  /** Dispatches an SSE event with the given JSON payload to every registered listener. */
  emit(type: string, payload: Record<string, unknown>): void;
  /** Restores the original global EventSource. */
  restore(): void;
}

/**
 * Replaces the global EventSource with an in-memory fake whose events are dispatched by the test.
 */
export function installFakeEventSource(): FakeEventSourceHandle {
  const listeners = new Map<string, Array<(evt: MessageEvent) => void>>();
  const originalEventSource = globalThis.EventSource;
  class FakeEventSource {
    static readonly CLOSED = 2;
    readyState = 1;
    onopen: (() => void) | null = null;
    onerror: (() => void) | null = null;
    addEventListener(type: string, cb: (evt: MessageEvent) => void): void {
      const current = listeners.get(type) ?? [];
      current.push(cb);
      listeners.set(type, current);
    }
    close(): void {
      this.readyState = 2;
    }
  }
  globalThis.EventSource = FakeEventSource as unknown as typeof EventSource;

  return {
    emit(type, payload) {
      for (const handler of listeners.get(type) ?? []) {
        handler({ data: JSON.stringify(payload) } as MessageEvent);
      }
    },
    restore() {
      globalThis.EventSource = originalEventSource;
    }
  };
}
