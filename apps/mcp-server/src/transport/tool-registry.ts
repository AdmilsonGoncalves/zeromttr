import { z } from 'zod';
import {
  AnalyzeOtelTraceInputSchema,
  AnnotateGrafanaIncidentInputSchema,
  CreateRemediationPrInputSchema,
  ExecutePromqlRangeInputSchema,
  InspectGitDeployDiffInputSchema,
  QueryLokiLogsInputSchema,
  SearchTracesByTraceqlInputSchema,
  SendPostMortemResendInputSchema
} from '@zeromttr/contracts';
import { toErrorMessage } from '@zeromttr/utils';
import type { ExecutePromqlRange } from '../application/execute-promql-range.js';
import type { QueryLokiLogs } from '../application/query-loki-logs.js';
import type { AnalyzeOtelTrace, AnalyzeOtelTraceInput } from '../application/analyze-otel-trace.js';
import type {
  SearchTracesByTraceQL,
  SearchTracesByTraceQLInput
} from '../application/search-traces-by-traceql.js';
import type { InspectGitDeployDiff } from '../application/inspect-git-deploy-diff.js';
import type { CreateRemediationPr } from '../application/create-remediation-pr.js';
import type { SendPostMortemResend } from '../application/send-post-mortem-resend.js';
import type { AnnotateGrafanaIncident } from '../application/annotate-grafana-incident.js';
import type { AnnotationRequest } from '../ports/annotation.port.js';
import type { DeployDiffRequest } from '../ports/repo-inspector.port.js';
import type { LokiQueryInput } from '../ports/logs.port.js';
import type { PostMortemNotification } from '../ports/notifier.port.js';
import type { PromqlQueryInput } from '../ports/metrics.port.js';
import type { RemediationPrRequest } from '../ports/remediation.port.js';

export interface McpToolDefinition {
  name: string;
  description: string;
  /** Validates the arguments of a call and, through `toMcpInputSchema`, is the source of the advertised JSON Schema. */
  schema: z.ZodTypeAny;
  handler: (args: unknown) => Promise<unknown>;
}

/**
 * JSON Schema advertised to MCP clients (`tools/list`), derived from the same Zod schema that validates the call so the
 * two cannot drift. Defaulted fields stay optional, since a client may omit them.
 */
export function toMcpInputSchema(schema: z.ZodTypeAny): Record<string, unknown> {
  const { $schema: _draft, ...jsonSchema } = z.toJSONSchema(schema, { io: 'input' });
  return jsonSchema;
}

export interface McpToolResult {
  content: Array<{ type: 'text'; text: string }>;
  isError?: boolean;
}

export interface UseCasesRegistry {
  executePromqlRange: ExecutePromqlRange;
  queryLokiLogs: QueryLokiLogs;
  analyzeOtelTrace: AnalyzeOtelTrace;
  searchTracesByTraceQL: SearchTracesByTraceQL;
  inspectGitDeployDiff: InspectGitDeployDiff;
  createRemediationPr: CreateRemediationPr;
  sendPostMortemResend: SendPostMortemResend;
  annotateGrafanaIncident: AnnotateGrafanaIncident;
}

/**
 * Registry binding the 8 deterministic AIOps MCP tools to Zod schemas and use-case handlers.
 */
export class ToolRegistry {
  private readonly tools = new Map<
    string,
    McpToolDefinition & { inputSchema: Record<string, unknown> }
  >();

  constructor(private readonly useCases: UseCasesRegistry) {
    this.registerAll();
  }

  private registerAll() {
    // 1. execute_promql_range
    this.register({
      name: 'execute_promql_range',
      description:
        'Executes a PromQL range query against Prometheus, returns statistical summary (min/max/avg/latest/p95) for up to 5 series and FinOps payload reduction metrics.',
      schema: ExecutePromqlRangeInputSchema,
      handler: (args) => this.useCases.executePromqlRange.execute(args as PromqlQueryInput)
    });

    // 2. query_loki_logs
    this.register({
      name: 'query_loki_logs',
      description:
        'Queries Grafana Loki logs with LogQL, enforcing defensive truncation (up to 100 lines, 500 chars per line) and FinOps metrics.',
      schema: QueryLokiLogsInputSchema,
      handler: (args) => this.useCases.queryLokiLogs.execute(args as LokiQueryInput)
    });

    // 3. analyze_otel_trace
    this.register({
      name: 'analyze_otel_trace',
      description:
        'Analyzes an OpenTelemetry distributed trace, returning Blast Radius (services_involved), top 5 error spans, and top 5 slowest spans.',
      schema: AnalyzeOtelTraceInputSchema,
      handler: (args) => this.useCases.analyzeOtelTrace.execute(args as AnalyzeOtelTraceInput)
    });

    // 4. search_traces_by_traceql
    this.register({
      name: 'search_traces_by_traceql',
      description:
        'Searches traces in Tempo using TraceQL, returning matching traces up to limit 20.',
      schema: SearchTracesByTraceqlInputSchema,
      handler: (args) =>
        this.useCases.searchTracesByTraceQL.execute(args as SearchTracesByTraceQLInput)
    });

    // 5. inspect_git_deploy_diff
    this.register({
      name: 'inspect_git_deploy_diff',
      description:
        'Inspects real Git deploy diff between two releases/tags (e.g. v2.14.7...v2.14.8), strictly sanitizing PII (no author email, stripping Co-authored-by), limiting to 3 files and 1500 chars/diff, and returning FinOps metrics.',
      schema: InspectGitDeployDiffInputSchema,
      handler: (args) => this.useCases.inspectGitDeployDiff.execute(args as DeployDiffRequest)
    });

    // 6. create_remediation_pr
    this.register({
      name: 'create_remediation_pr',
      description:
        'Autonomously and idempotently creates or updates a hotfix branch and opens a Pull Request on GitHub with RCA markdown and reasoning source (llm or fallback). Never auto-merges.',
      schema: CreateRemediationPrInputSchema,
      handler: (args) => this.useCases.createRemediationPr.execute(args as RemediationPrRequest)
    });

    // 7. send_post_mortem_resend
    this.register({
      name: 'send_post_mortem_resend',
      description:
        'Dispatches post-mortem notification via Resend with escaped HTML and signed HMAC decision links in the URI fragment (#).',
      schema: SendPostMortemResendInputSchema,
      handler: (args) => this.useCases.sendPostMortemResend.execute(args as PostMortemNotification)
    });

    // 8. annotate_grafana_incident
    this.register({
      name: 'annotate_grafana_incident',
      description:
        'Injects an incident remediation annotation into Grafana POST /api/annotations with tag aiops-remediation.',
      schema: AnnotateGrafanaIncidentInputSchema,
      handler: (args) => this.useCases.annotateGrafanaIncident.execute(args as AnnotationRequest)
    });
  }

  /**
   * Registers an MCP tool definition and Zod validation schema in the registry.
   */
  register(def: McpToolDefinition) {
    this.tools.set(def.name, { ...def, inputSchema: toMcpInputSchema(def.schema) });
  }

  /**
   * Returns MCP-formatted metadata and JSON schemas for all registered tools.
   */
  listTools(): Array<{ name: string; description: string; inputSchema: Record<string, unknown> }> {
    return Array.from(this.tools.values()).map((t) => ({
      name: t.name,
      description: t.description,
      inputSchema: t.inputSchema
    }));
  }

  /**
   * Validates arguments and invokes the named MCP tool handler, returning structured MCP content.
   */
  async callTool(name: string, rawArgs: unknown): Promise<McpToolResult> {
    const tool = this.tools.get(name);
    if (!tool) {
      return {
        content: [{ type: 'text', text: `Tool not found: '${name}'` }],
        isError: true
      };
    }

    const parsed = tool.schema.safeParse(rawArgs ?? {});
    if (!parsed.success) {
      return {
        content: [
          {
            type: 'text',
            text: `Validation error for tool '${name}': ${JSON.stringify(parsed.error.format())}`
          }
        ],
        isError: true
      };
    }

    try {
      const result = await tool.handler(parsed.data);
      return {
        content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
        isError: false
      };
    } catch (err) {
      return {
        content: [{ type: 'text', text: toErrorMessage(err, 'Tool execution error') }],
        isError: true
      };
    }
  }
}
