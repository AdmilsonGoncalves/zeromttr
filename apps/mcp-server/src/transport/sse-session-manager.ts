import type http from 'node:http';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { SSEServerTransport } from '@modelcontextprotocol/sdk/server/sse.js';
import { ListToolsRequestSchema, CallToolRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { logger } from './logger.js';
import { MCP_SERVER_INFO } from './json-rpc.js';
import type { ToolRegistry } from './tool-registry.js';

export interface McpSession {
  sessionId: string;
  server: Server;
  transport: SSEServerTransport;
  createdAt: number;
  lastAccessedAt: number;
}

export interface SseSessionOptions {
  sessionTtlMs?: number;
  sessionCleanupIntervalMs?: number;
}

const DEFAULT_SESSION_TTL_MS = 30 * 60 * 1000;
const DEFAULT_CLEANUP_INTERVAL_MS = 60_000;

/**
 * Owns the lifecycle of the MCP-over-SSE sessions: opening them, routing their POST messages and expiring idle ones.
 */
export class SseSessionManager {
  private readonly sessions = new Map<string, McpSession>();
  private readonly sweeper: NodeJS.Timeout;
  private readonly ttlMs: number;

  public constructor(
    private readonly toolRegistry: ToolRegistry,
    options: SseSessionOptions = {}
  ) {
    this.ttlMs = options.sessionTtlMs ?? DEFAULT_SESSION_TTL_MS;
    this.sweeper = setInterval(
      () => this.expireIdleSessions(),
      options.sessionCleanupIntervalMs ?? DEFAULT_CLEANUP_INTERVAL_MS
    );
    this.sweeper.unref();
  }

  /** Number of sessions currently open. */
  public get size(): number {
    return this.sessions.size;
  }

  /**
   * Opens a session on the given response: the SSE stream stays open until the client disconnects.
   */
  public async open(res: http.ServerResponse, requestId: string): Promise<void> {
    const transport = new SSEServerTransport('/mcp/messages', res);
    const sessionId = transport.sessionId;

    const sessionServer = new Server(
      { name: MCP_SERVER_INFO.name, version: MCP_SERVER_INFO.version },
      { capabilities: { tools: {} } }
    );

    sessionServer.setRequestHandler(ListToolsRequestSchema, async () => {
      this.touch(sessionId);
      return { tools: this.toolRegistry.listTools() };
    });

    sessionServer.setRequestHandler(CallToolRequestSchema, async (request) => {
      this.touch(sessionId);
      const result = await this.toolRegistry.callTool(
        request.params.name,
        request.params.arguments
      );
      return { content: result.content, isError: result.isError };
    });

    const now = Date.now();
    this.sessions.set(sessionId, {
      sessionId,
      server: sessionServer,
      transport,
      createdAt: now,
      lastAccessedAt: now
    });
    logger.info(
      { requestId, sessionId, activeSessions: this.sessions.size },
      'New MCP SSE session created'
    );

    res.on('close', () => {
      this.sessions.delete(sessionId);
      logger.info(
        { requestId, sessionId, activeSessions: this.sessions.size },
        'MCP SSE session closed'
      );
    });

    await sessionServer.connect(transport);
  }

  /**
   * Forwards a client POST to its session, or answers 404 when the session is unknown or expired.
   */
  public async handlePost(
    sessionId: string | null,
    req: http.IncomingMessage,
    res: http.ServerResponse
  ): Promise<boolean> {
    const session = sessionId ? this.sessions.get(sessionId) : undefined;
    if (!session) {
      return false;
    }
    session.lastAccessedAt = Date.now();
    await session.transport.handlePostMessage(req, res);
    return true;
  }

  /**
   * Stops the sweeper and closes every open session.
   */
  public closeAll(): void {
    clearInterval(this.sweeper);
    for (const [id, session] of this.sessions.entries()) {
      this.closeSession(id, session, 'shutdown');
    }
    this.sessions.clear();
  }

  private touch(sessionId: string): void {
    const session = this.sessions.get(sessionId);
    if (session) {
      session.lastAccessedAt = Date.now();
    }
  }

  private expireIdleSessions(): void {
    const now = Date.now();
    for (const [id, session] of this.sessions.entries()) {
      if (now - session.lastAccessedAt > this.ttlMs) {
        logger.info({ sessionId: id }, 'Expiring idle MCP SSE session');
        this.sessions.delete(id);
        this.closeSession(id, session, 'expiry');
      }
    }
  }

  private closeSession(id: string, session: McpSession, reason: 'expiry' | 'shutdown'): void {
    void session.server
      .close()
      .catch((err) =>
        logger.warn({ sessionId: id, err }, `Failed to close session server on ${reason}`)
      );
    void session.transport
      .close()
      .catch((err) =>
        logger.warn({ sessionId: id, err }, `Failed to close session transport on ${reason}`)
      );
  }
}
