import { describe, expect, it, vi } from 'vitest';
import {
  dispatchJsonRpc,
  internalErrorReply,
  parseErrorReply,
  type JsonRpcToolRegistry
} from '../../src/transport/json-rpc.js';

function createRegistry(): JsonRpcToolRegistry & {
  callTool: ReturnType<typeof vi.fn>;
} {
  return {
    listTools: () => [{ name: 'echo', description: 'Echoes', inputSchema: { type: 'object' } }],
    callTool: vi.fn(async () => ({ content: [{ type: 'text' as const, text: 'pong' }] }))
  };
}

describe('dispatchJsonRpc', () => {
  it('should list the registered tools', async () => {
    const reply = await dispatchJsonRpc({ id: 1, method: 'tools/list' }, createRegistry());

    expect(reply.status).toBe(200);
    expect(reply.body).toEqual({
      jsonrpc: '2.0',
      id: 1,
      result: {
        tools: [{ name: 'echo', description: 'Echoes', inputSchema: { type: 'object' } }]
      }
    });
  });

  it('should call a tool with its arguments and wrap the result', async () => {
    const registry = createRegistry();

    const reply = await dispatchJsonRpc(
      { id: 'a', method: 'tools/call', params: { name: 'echo', arguments: { value: 1 } } },
      registry
    );

    expect(registry.callTool).toHaveBeenCalledWith('echo', { value: 1 });
    expect(reply.body).toEqual({
      jsonrpc: '2.0',
      id: 'a',
      result: { content: [{ type: 'text', text: 'pong' }] }
    });
  });

  it.each([
    ['no params', undefined],
    ['a blank tool name', { name: '   ' }]
  ])('should reject tools/call with %s', async (_label, params) => {
    const registry = createRegistry();

    const reply = await dispatchJsonRpc({ id: 7, method: 'tools/call', params }, registry);

    expect(reply.status).toBe(400);
    expect(reply.body).toEqual({
      jsonrpc: '2.0',
      id: 7,
      error: { code: -32602, message: 'Missing tool name in params' }
    });
    expect(registry.callTool).not.toHaveBeenCalled();
  });

  it('should answer initialize with the protocol version and server info', async () => {
    const reply = await dispatchJsonRpc({ id: 2, method: 'initialize' }, createRegistry());

    expect(reply.body).toMatchObject({
      id: 2,
      result: {
        protocolVersion: '2024-11-05',
        serverInfo: { name: 'zeromttr-aiops' },
        capabilities: { tools: {} }
      }
    });
  });

  it('should answer ping with an empty result', async () => {
    const reply = await dispatchJsonRpc({ id: 3, method: 'ping' }, createRegistry());

    expect(reply.body).toEqual({ jsonrpc: '2.0', id: 3, result: {} });
  });

  it.each([
    ['an unknown method', { id: 4, method: 'resources/list' }, 'Method not found: resources/list'],
    [
      'a prototype key as method',
      { id: 5, method: 'constructor' },
      'Method not found: constructor'
    ],
    ['a missing method', { id: 6 }, 'Method not found: undefined']
  ])('should answer %s with a method-not-found error', async (_label, request, message) => {
    const reply = await dispatchJsonRpc(request, createRegistry());

    expect(reply.status).toBe(200);
    expect(reply.body).toMatchObject({ error: { code: -32601, message } });
  });

  it.each([
    ['a string', 'ping'],
    ['null', null],
    ['an array', []]
  ])('should reject %s as an invalid request', async (_label, payload) => {
    const reply = await dispatchJsonRpc(payload, createRegistry());

    expect(reply.status).toBe(400);
    expect(reply.body).toMatchObject({ id: null, error: { code: -32600 } });
  });

  it('should default the id to null when the request has none', async () => {
    const reply = await dispatchJsonRpc({ method: 'ping' }, createRegistry());

    expect(reply.body).toEqual({ jsonrpc: '2.0', id: null, result: {} });
  });
});

describe('JSON-RPC error replies', () => {
  it('should describe a parse error and an internal error', () => {
    expect(parseErrorReply()).toEqual({
      status: 400,
      body: { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }
    });
    expect(internalErrorReply()).toEqual({
      status: 500,
      body: { jsonrpc: '2.0', id: null, error: { code: -32603, message: 'Internal error' } }
    });
  });
});
