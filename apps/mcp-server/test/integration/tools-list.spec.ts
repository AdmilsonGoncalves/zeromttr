import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type http from 'node:http';
import { bootstrap } from '../../src/main.js';
import { listMcpTools } from '../helpers/mcp-client.helper.js';

describe('MCP tools/list integration', () => {
  let server: http.Server;

  beforeAll(async () => {
    await new Promise<void>((resolve) => {
      server = bootstrap(0);
      server.on('listening', () => resolve());
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it('should return all 8 tools with valid inputSchema for MCP clients and inspector', async () => {
    const res = await listMcpTools(server);
    expect(res.status).toBe(200);

    const tools = res.tools;
    expect(tools).toBeDefined();
    expect(tools).toHaveLength(8);

    const expectedToolNames = [
      'execute_promql_range',
      'query_loki_logs',
      'analyze_otel_trace',
      'search_traces_by_traceql',
      'inspect_git_deploy_diff',
      'create_remediation_pr',
      'send_post_mortem_resend',
      'annotate_grafana_incident'
    ];

    const actualToolNames = tools?.map((t: { name: string }) => t.name);
    expect(actualToolNames).toEqual(expect.arrayContaining(expectedToolNames));

    for (const tool of tools!) {
      expect(tool.description).toBeDefined();
      expect(tool.description.length).toBeGreaterThan(10);
      expect(tool.inputSchema).toBeDefined();
      expect(tool.inputSchema.type).toBe('object');
      expect(tool.inputSchema.properties).toBeDefined();
    }
  });

  it('should advertise the JSON Schema derived from the Zod input schemas', async () => {
    const res = await listMcpTools(server);
    const byName = new Map(
      res.tools!.map(
        (t: {
          name: string;
          inputSchema: {
            $schema?: string;
            required?: string[];
            properties: Record<string, { description?: string }>;
          };
        }) => [t.name, t.inputSchema]
      )
    );

    // Fields with a default stay optional for clients, and the draft marker is not leaked
    expect(byName.get('execute_promql_range')?.required).toEqual(['query', 'start', 'end']);
    expect(byName.get('inspect_git_deploy_diff')?.required).toEqual(['base_ref', 'head_ref']);
    for (const schema of byName.values()) {
      expect(schema?.$schema).toBeUndefined();
    }

    // Every property of the six tools whose fields were documented keeps its description
    for (const name of [
      'execute_promql_range',
      'query_loki_logs',
      'analyze_otel_trace',
      'search_traces_by_traceql',
      'inspect_git_deploy_diff',
      'create_remediation_pr',
      'annotate_grafana_incident'
    ]) {
      const properties = byName.get(name)?.properties ?? {};
      for (const [field, definition] of Object.entries(properties)) {
        expect(definition.description, `${name}.${field}`).toBeTruthy();
      }
    }
  });

  it('should advertise a trace id pattern that accepts upper and lower case hexadecimal', async () => {
    const res = await listMcpTools(server);
    const tool = res.tools!.find((t: { name: string }) => t.name === 'analyze_otel_trace') as {
      inputSchema: { properties: { trace_id: { pattern: string } } };
    };

    // A JSON Schema validator applies the pattern without regex flags, so case must be spelled in the pattern itself
    const advertised = new RegExp(tool.inputSchema.properties.trace_id.pattern);
    expect(advertised.test('abcdef0123456789abcdef0123456789')).toBe(true);
    expect(advertised.test('ABCDEF0123456789ABCDEF0123456789')).toBe(true);
    expect(advertised.test('zzzzzf0123456789abcdef0123456789')).toBe(false);
    expect(advertised.test('abcdef0123456789')).toBe(false);
  });

  it('should return 401 when calling tools/list without auth token', async () => {
    const res = await listMcpTools(server, '');
    expect(res.status).toBe(401);
  });

  it('should return 401 when calling tools/list with invalid auth token', async () => {
    const res = await listMcpTools(server, 'invalid-bearer-token');
    expect(res.status).toBe(401);
  });
});
