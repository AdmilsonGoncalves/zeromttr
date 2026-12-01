import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { isNonEmptyString, safeJsonParse } from '@zeromttr/utils';
import { CONTENT_TYPE, HTTP_HEADERS, HTTP_STATUS } from '@zeromttr/utils/http';
import { ToolRegistry } from './tool-registry.js';
import { handleAuthMiddleware } from './auth.js';
import { logger } from './logger.js';
import {
  dispatchJsonRpc,
  internalErrorReply,
  parseErrorReply,
  type JsonRpcReply
} from './json-rpc.js';
import { readBodyWithLimit } from './request-body.js';
import { SseSessionManager, type SseSessionOptions } from './sse-session-manager.js';
import { checkMcpApplicationHealth } from '../application/check-mcp-health.js';

enum McpHealthResponseStatus {
  OK = 'ok'
}

const JSON_PARSE_FAILED = Symbol('json-parse-failed');

export interface McpServerOptions extends SseSessionOptions {
  authToken: string;
  toolRegistry: ToolRegistry;
}

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { [HTTP_HEADERS.CONTENT_TYPE]: CONTENT_TYPE.JSON });
  res.end(JSON.stringify(body));
}

function sendReply(res: http.ServerResponse, reply: JsonRpcReply): void {
  sendJson(res, reply.status, reply.body);
}

/**
 * Answers a direct Streamable HTTP / JSON-RPC call (`POST /mcp`).
 */
async function handleJsonRpcPost(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  toolRegistry: ToolRegistry
): Promise<void> {
  const bodyText = await readBodyWithLimit(req, res);
  if (bodyText === null) {
    return;
  }

  try {
    const parsed = safeJsonParse<unknown>(bodyText, JSON_PARSE_FAILED);
    sendReply(
      res,
      parsed === JSON_PARSE_FAILED ? parseErrorReply() : await dispatchJsonRpc(parsed, toolRegistry)
    );
  } catch (err) {
    logger.error({ err }, 'Error handling /mcp request');
    if (!res.headersSent) {
      sendReply(res, internalErrorReply());
    }
  }
}

/**
 * Creates the HTTP server hosting health endpoints and Streamable HTTP/SSE MCP sessions.
 */
export function createMcpHttpServer(options: McpServerOptions): http.Server {
  const { authToken, toolRegistry } = options;
  const sessions = new SseSessionManager(toolRegistry, options);

  const server = http.createServer((req, res) => {
    void (async () => {
      const requestId = randomUUID();
      const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      const pathname = reqUrl.pathname;

      logger.debug({ requestId, method: req.method, url: req.url }, 'Incoming HTTP request');

      if (pathname === '/health' && req.method === 'GET') {
        sendJson(res, HTTP_STATUS.OK, {
          status: McpHealthResponseStatus.OK,
          health: checkMcpApplicationHealth()
        });
        return;
      }

      if (pathname === '/' && req.method === 'GET') {
        res.writeHead(HTTP_STATUS.OK, { [HTTP_HEADERS.CONTENT_TYPE]: CONTENT_TYPE.TEXT_PLAIN });
        res.end('ZeroMTTR MCP Server Running');
        return;
      }

      if (!handleAuthMiddleware(req, res, authToken)) {
        logger.warn({ requestId, url: req.url }, 'Unauthorized request rejected');
        return;
      }

      // SSE endpoint (GET /sse or GET /mcp)
      if (req.method === 'GET' && (pathname === '/sse' || pathname === '/mcp')) {
        try {
          await sessions.open(res, requestId);
        } catch (err) {
          logger.error({ requestId, err }, 'Failed to initialize MCP SSE connection');
          if (!res.headersSent) {
            sendJson(res, HTTP_STATUS.INTERNAL_SERVER_ERROR, {
              error: 'Failed to initialize SSE connection'
            });
          }
        }
        return;
      }

      // SSE messages endpoint (POST /mcp/messages?sessionId=...)
      if (req.method === 'POST' && pathname === '/mcp/messages') {
        const sessionId = reqUrl.searchParams.get('sessionId');
        const handled = await sessions.handlePost(
          isNonEmptyString(sessionId) ? sessionId : null,
          req,
          res
        );
        if (!handled) {
          sendJson(res, HTTP_STATUS.NOT_FOUND, { error: 'Session not found or expired' });
        }
        return;
      }

      // Direct Streamable HTTP / JSON-RPC (POST /mcp)
      if (req.method === 'POST' && (pathname === '/mcp' || pathname === '/mcp/')) {
        await handleJsonRpcPost(req, res, toolRegistry);
        return;
      }

      sendJson(res, HTTP_STATUS.NOT_FOUND, { error: 'Not Found' });
    })().catch((err: unknown) => {
      logger.error({ err }, 'Unhandled request error');
      if (!res.headersSent) {
        sendJson(res, HTTP_STATUS.INTERNAL_SERVER_ERROR, { error: 'Internal Server Error' });
      }
    });
  });

  server.on('close', () => sessions.closeAll());

  // Attach session count inspector for tests and monitoring
  (server as unknown as { getActiveSessionsCount: () => number }).getActiveSessionsCount = () =>
    sessions.size;

  return server;
}
