export interface FakeEventSourceHandle {
  /** Dispatches an SSE event with the given JSON payload to the listeners of every open connection. */
  emit(type: string, payload: Record<string, unknown>): void;
  /** Restores the original global EventSource. */
  restore(): void;
}

/**
 * Replaces the global EventSource with an in-memory fake whose events are dispatched by the test. Listeners belong to
 * each connection, so a replaced (closed) connection never receives events dispatched afterwards.
 */
export function installFakeEventSource(): FakeEventSourceHandle {
  const connections: FakeEventSource[] = [];
  const originalEventSource = globalThis.EventSource;
  class FakeEventSource {
    static readonly CLOSED = 2;
    readonly listeners = new Map<string, Array<(evt: MessageEvent) => void>>();
    readyState = 1;
    onopen: (() => void) | null = null;
    onerror: (() => void) | null = null;
    constructor() {
      connections.push(this);
    }
    addEventListener(type: string, cb: (evt: MessageEvent) => void): void {
      const current = this.listeners.get(type) ?? [];
      current.push(cb);
      this.listeners.set(type, current);
    }
    close(): void {
      this.readyState = FakeEventSource.CLOSED;
    }
  }
  globalThis.EventSource = FakeEventSource as unknown as typeof EventSource;

  return {
    emit(type, payload) {
      for (const connection of connections) {
        if (connection.readyState === FakeEventSource.CLOSED) {
          continue;
        }
        for (const handler of connection.listeners.get(type) ?? []) {
          handler({ data: JSON.stringify(payload) } as MessageEvent);
        }
      }
    },
    restore() {
      globalThis.EventSource = originalEventSource;
    }
  };
}
