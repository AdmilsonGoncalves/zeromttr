import { isNonEmptyString, isObject } from '@zeromttr/utils';
import { HTTP_STATUS } from '@zeromttr/utils/http';
import type { ToolRegistry } from './tool-registry.js';

/** A JSON-RPC answer with the HTTP status it travels under. */
export interface JsonRpcReply {
  status: number;
  body: unknown;
}

type JsonRpcId = string | number | null;

/** The part of the tool registry the JSON-RPC methods use. */
export type JsonRpcToolRegistry = Pick<ToolRegistry, 'listTools' | 'callTool'>;

interface JsonRpcContext {
  id: JsonRpcId;
  params?: { name?: string; arguments?: Record<string, unknown> };
  toolRegistry: JsonRpcToolRegistry;
}

type JsonRpcMethodHandler = (context: JsonRpcContext) => Promise<JsonRpcReply> | JsonRpcReply;

const JSON_RPC_VERSION = '2.0';
const MCP_PROTOCOL_VERSION = '2024-11-05';

export const MCP_SERVER_INFO = { name: 'zeromttr-aiops', version: '1.0.0' } as const;

function result(id: JsonRpcId, payload: unknown): JsonRpcReply {
  return { status: HTTP_STATUS.OK, body: { jsonrpc: JSON_RPC_VERSION, id, result: payload } };
}

function failure(status: number, id: JsonRpcId, code: number, message: string): JsonRpcReply {
  return { status, body: { jsonrpc: JSON_RPC_VERSION, id, error: { code, message } } };
}

/**
 * The JSON-RPC methods the server answers on `POST /mcp`. Supporting another method means adding one entry here.
 */
const METHOD_HANDLERS: ReadonlyMap<string, JsonRpcMethodHandler> = new Map<
  string,
  JsonRpcMethodHandler
>([
  ['tools/list', ({ id, toolRegistry }) => result(id, { tools: toolRegistry.listTools() })],
  [
    'tools/call',
    async ({ id, params, toolRegistry }) => {
      const toolName = params?.name;
      if (!isNonEmptyString(toolName)) {
        return failure(HTTP_STATUS.BAD_REQUEST, id, -32602, 'Missing tool name in params');
      }
      return result(id, await toolRegistry.callTool(toolName, params?.arguments));
    }
  ],
  [
    'initialize',
    ({ id }) =>
      result(id, {
        protocolVersion: MCP_PROTOCOL_VERSION,
        serverInfo: MCP_SERVER_INFO,
        capabilities: { tools: {} }
      })
  ],
  ['ping', ({ id }) => result(id, {})]
]);

/**
 * Answer to a request body that is not valid JSON.
 */
export function parseErrorReply(): JsonRpcReply {
  return failure(HTTP_STATUS.BAD_REQUEST, null, -32700, 'Parse error');
}

/**
 * Answer to an unexpected failure while handling a request.
 */
export function internalErrorReply(): JsonRpcReply {
  return failure(HTTP_STATUS.INTERNAL_SERVER_ERROR, null, -32603, 'Internal error');
}

/**
 * Dispatches a parsed JSON-RPC request to its method handler and returns the reply to send.
 */
export async function dispatchJsonRpc(
  parsed: unknown,
  toolRegistry: JsonRpcToolRegistry
): Promise<JsonRpcReply> {
  if (!isObject(parsed)) {
    return failure(
      HTTP_STATUS.BAD_REQUEST,
      null,
      -32600,
      'Invalid Request: body must be a JSON-RPC object'
    );
  }

  const request = parsed as {
    id?: JsonRpcId;
    method?: string;
    params?: JsonRpcContext['params'];
  };
  const id = request.id ?? null;
  const handler = isNonEmptyString(request.method)
    ? METHOD_HANDLERS.get(request.method)
    : undefined;

  if (!handler) {
    return failure(HTTP_STATUS.OK, id, -32601, `Method not found: ${request.method}`);
  }
  return handler({ id, params: request.params, toolRegistry });
}
