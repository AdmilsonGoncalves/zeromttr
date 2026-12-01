import type { Request, Response } from 'express';
import { nowIso } from '@zeromttr/utils';
import { CONTENT_TYPE, HTTP_HEADERS, HTTP_STATUS } from '@zeromttr/utils/http';
import { IncidentEventType } from '../domain/incident-enums.js';
import type { EventBroadcasterPort } from '../ports/event-broadcaster.port.js';

/**
 * Accepts the HTTP response of a dashboard that subscribes to the event stream.
 */
export interface SseConnectionHandler {
  handleConnection(req: Request, res: Response): void;
}

/**
 * What the HTTP layer needs from the event stream: publishing events and accepting subscribers.
 */
export type SseHub = EventBroadcasterPort & SseConnectionHandler;

/**
 * Server-Sent Events hub broadcasting real-time incident lifecycle updates and heartbeats to dashboards.
 */
export class SseEventBroadcaster implements SseHub {
  private readonly clients = new Set<Response>();
  private readonly heartbeatTimer: NodeJS.Timeout;

  public constructor(heartbeatIntervalMs = 15_000) {
    this.heartbeatTimer = setInterval(() => {
      this.sendHeartbeat();
    }, heartbeatIntervalMs);
    this.heartbeatTimer.unref();
  }

  /**
   * Registers an HTTP response as an active SSE client and streams periodic heartbeats.
   */
  public handleConnection(req: Request, res: Response): void {
    res.writeHead(HTTP_STATUS.OK, {
      [HTTP_HEADERS.CONTENT_TYPE]: CONTENT_TYPE.EVENT_STREAM,
      [HTTP_HEADERS.CACHE_CONTROL]: 'no-cache',
      [HTTP_HEADERS.CONNECTION]: 'keep-alive',
      [HTTP_HEADERS.X_ACCEL_BUFFERING]: 'no'
    });

    if (typeof res.flushHeaders === 'function') {
      res.flushHeaders();
    }

    this.clients.add(res);

    // Initial heartbeat
    res.write(
      `event: ${IncidentEventType.HEARTBEAT}\ndata: ${JSON.stringify({ at: nowIso() })}\n\n`
    );

    const cleanup = (): void => {
      this.clients.delete(res);
    };

    req.once('close', cleanup);
    res.once('close', cleanup);
    res.once('error', cleanup);
  }

  /**
   * Broadcasts an incident SSE event to all connected dashboard clients.
   */
  public broadcast(event: string, data: unknown): void {
    const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const client of this.clients) {
      try {
        client.write(payload);
      } catch {
        this.clients.delete(client);
      }
    }
  }

  private sendHeartbeat(): void {
    const payload = `event: ${IncidentEventType.HEARTBEAT}\ndata: ${JSON.stringify({ at: nowIso() })}\n\n`;
    for (const client of this.clients) {
      try {
        client.write(payload);
      } catch {
        this.clients.delete(client);
      }
    }
  }

  /**
   * Stops the SSE heartbeat timer and closes all active client connections.
   */
  public close(): void {
    clearInterval(this.heartbeatTimer);
    for (const client of this.clients) {
      try {
        client.end();
      } catch {
        // Ignore
      }
    }
    this.clients.clear();
  }

  /**
   * Returns the number of currently connected SSE clients.
   */
  public getActiveClientsCount(): number {
    return this.clients.size;
  }
}
