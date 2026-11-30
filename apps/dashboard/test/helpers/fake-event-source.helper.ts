export interface FakeEventSourceHandle {
  /** Dispatches an SSE event with the given JSON payload to the listeners of every open connection. */
  emit(type: string, payload: Record<string, unknown>): void;
  /** Dispatches an SSE event whose data is sent as is (for malformed payloads). */
  emitRaw(type: string, data: string): void;
  /** Fires `onopen` on the open connections. */
  open(): void;
  /** Fires `onerror` on the open connections, which stay open (the browser retries by itself). */
  error(): void;
  /** Closes the latest connection and fires its `onerror`, like a connection lost for good. */
  errorAndClose(): void;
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

  const openConnections = (): FakeEventSource[] =>
    connections.filter((connection) => connection.readyState !== FakeEventSource.CLOSED);

  const emitRaw = (type: string, data: string): void => {
    for (const connection of openConnections()) {
      for (const handler of connection.listeners.get(type) ?? []) {
        handler({ data } as MessageEvent);
      }
    }
  };

  return {
    emit: (type, payload) => emitRaw(type, JSON.stringify(payload)),
    emitRaw,
    open: () => {
      for (const connection of openConnections()) {
        connection.onopen?.();
      }
    },
    error: () => {
      for (const connection of openConnections()) {
        connection.onerror?.();
      }
    },
    errorAndClose: () => {
      const latest = connections[connections.length - 1];
      latest?.close();
      latest?.onerror?.();
    },
    restore() {
      globalThis.EventSource = originalEventSource;
    }
  };
}
