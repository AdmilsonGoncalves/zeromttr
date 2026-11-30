import { z } from 'zod';
import { FinOpsMetricsSchema } from './finops.schema.js';
import { ReasoningSourceSchema } from '../llm/reasoning.schema.js';

// Explicit case-inclusive class: the JSON Schema derived for MCP clients drops regex flags such as `i`
const TRACE_ID_REGEX = /^[0-9a-fA-F]{32}$/;

// 1. execute_promql_range
export const ExecutePromqlRangeInputSchema = z.object({
  query: z.string().min(1).describe('The PromQL expression to evaluate'),
  start: z.string().datetime({ offset: true }).describe('Start time in ISO8601 format'),
  end: z
    .string()
    .datetime({ offset: true })
    .describe('End time in ISO8601 format (max window 24h)'),
  step: z.string().optional().default('15s').describe('Query resolution step duration (e.g. 15s)')
});

export const SummarizedPromqlSeriesSchema = z.object({
  metric: z.record(z.string(), z.string()),
  p50: z.number(),
  p95: z.number(),
  max: z.number(),
  sampleCount: z.number()
});

export const ExecutePromqlRangeOutputSchema = z.object({
  seriesCount: z.number().int().max(5),
  summarizedSeries: z.array(SummarizedPromqlSeriesSchema),
  exemplarTraceId: z.string().regex(TRACE_ID_REGEX).optional(),
  finops: FinOpsMetricsSchema
});

// 2. analyze_otel_trace
export const AnalyzeOtelTraceInputSchema = z.object({
  trace_id: z
    .string()
    .regex(TRACE_ID_REGEX, 'Must be a 32-character hexadecimal string')
    .describe('The 32-character hexadecimal trace ID')
});

export const CriticalTraceSpanSchema = z.object({
  spanId: z.string(),
  parentSpanId: z.string().optional(),
  serviceName: z.string(),
  operationName: z.string(),
  durationMs: z.number(),
  hasError: z.boolean(),
  errorMessage: z.string().optional()
});

export const AnalyzeOtelTraceOutputSchema = z.object({
  traceId: z.string(),
  rootServiceName: z.string(),
  totalDurationMs: z.number(),
  criticalSpans: z.array(CriticalTraceSpanSchema).max(5),
  servicesInvolved: z.array(z.string())
});

// 3. search_traces_by_traceql
export const SearchTracesByTraceqlInputSchema = z.object({
  query: z.string().min(1).describe('TraceQL query string'),
  limit: z
    .number()
    .int()
    .min(1)
    .max(20)
    .optional()
    .default(5)
    .describe('Maximum traces to return (<= 20)'),
  start: z
    .string()
    .datetime({ offset: true })
    .optional()
    .describe('Start time in ISO8601 format (optional)'),
  end: z
    .string()
    .datetime({ offset: true })
    .optional()
    .describe('End time in ISO8601 format (optional)')
});

export const TraceqlSearchHitSchema = z.object({
  traceId: z.string(),
  durationMs: z.number(),
  errorCount: z.number(),
  rootServiceName: z.string()
});

export const SearchTracesByTraceqlOutputSchema = z.object({
  traces: z.array(TraceqlSearchHitSchema)
});

// 4. query_loki_logs
export const QueryLokiLogsInputSchema = z.object({
  logql: z.string().min(1).describe('The LogQL query expression'),
  start: z.string().datetime({ offset: true }).describe('Start time in ISO8601 format'),
  end: z
    .string()
    .datetime({ offset: true })
    .describe('End time in ISO8601 format (max window 24h)'),
  limit: z
    .number()
    .int()
    .min(1)
    .max(100)
    .optional()
    .default(50)
    .describe('Maximum number of log lines (1-100)')
});

export const LokiLogEntrySchema = z.object({
  timestamp: z.string(),
  stream: z.record(z.string(), z.string()),
  line: z.string().max(500)
});

export const QueryLokiLogsOutputSchema = z.object({
  linesReturned: z.number().int().max(100),
  logs: z.array(LokiLogEntrySchema),
  finops: FinOpsMetricsSchema
});

// 5. inspect_git_deploy_diff
export const InspectGitDeployDiffInputSchema = z.object({
  base_ref: z.string().min(1).describe('Base git reference or tag (e.g. v2.14.7)'),
  head_ref: z.string().min(1).describe('Head git reference or tag (e.g. v2.14.8)'),
  service_path: z
    .string()
    .optional()
    .default('apps/target-app-demo')
    .describe('Path prefix filter (e.g. apps/target-app-demo)'),
  suspect_keyword: z.string().optional().describe('Keyword or filename to target suspect file')
});

export const InspectGitDeployDiffOutputSchema = z.object({
  suspectCommitSha: z.string(),
  authorLogin: z.string(),
  commitMessage: z.string(),
  suspectFilePath: z.string(),
  currentBlobSha: z.string(),
  truncatedPatch: z.string().max(1500),
  suspectFileContent: z.string().optional(),
  baselineFileContent: z.string().optional(),
  finops: FinOpsMetricsSchema
});

// 6. create_remediation_pr
export const CreateRemediationPrInputSchema = z.object({
  incident_id: z.string().min(1).describe('Identifier of the incident'),
  file_path: z.string().min(1).describe('Target file path to patch'),
  patched_content: z.string().min(1).describe('Full patched content'),
  blob_sha: z.string().optional().describe('Current blob SHA of file'),
  title: z.string().min(1).describe('Pull Request title'),
  rca_markdown: z.string().describe('RCA summary in markdown'),
  reasoning_source: ReasoningSourceSchema.describe('Reasoning source')
});

export const CreateRemediationPrOutputSchema = z.object({
  branchName: z.string(),
  branchUrl: z.string().url(),
  pullRequestUrl: z.string().url(),
  commitSha: z.string()
});

// 7. send_post_mortem_resend
export const SendPostMortemResendInputSchema = z.object({
  incident_id: z.string().min(1),
  recipient_email: z.string().email().optional(),
  title: z.string().min(1),
  rca_summary: z.string().min(1),
  evidence_coverage: z.string().min(1),
  reasoning_source: ReasoningSourceSchema,
  blast_radius: z.array(z.string()),
  regression_commit: z.string().min(1),
  pull_request_url: z.string(),
  approve_url: z.string().url(),
  reject_url: z.string().url(),
  leaked_patterns_detected: z.number().int().nonnegative().optional()
});

export const SendPostMortemResendOutputSchema = z.object({
  emailId: z.string(),
  sentAt: z.string()
});

// 8. annotate_grafana_incident
export const AnnotateGrafanaIncidentInputSchema = z.object({
  time: z.number().int().optional().describe('Epoch ms timestamp'),
  text: z.string().min(1).describe('Annotation message text'),
  tags: z.array(z.string()).optional().describe('Additional tags'),
  pull_request_url: z.string().url().optional().describe('Remediation PR URL')
});

export const AnnotateGrafanaIncidentOutputSchema = z.object({
  annotationId: z.number().int(),
  success: z.boolean()
});

export type ExecutePromqlRangeInput = z.infer<typeof ExecutePromqlRangeInputSchema>;
export type ExecutePromqlRangeOutput = z.infer<typeof ExecutePromqlRangeOutputSchema>;
export type AnalyzeOtelTraceInput = z.infer<typeof AnalyzeOtelTraceInputSchema>;
export type AnalyzeOtelTraceOutput = z.infer<typeof AnalyzeOtelTraceOutputSchema>;
export type SearchTracesByTraceqlInput = z.infer<typeof SearchTracesByTraceqlInputSchema>;
export type SearchTracesByTraceqlOutput = z.infer<typeof SearchTracesByTraceqlOutputSchema>;
export type QueryLokiLogsInput = z.infer<typeof QueryLokiLogsInputSchema>;
export type QueryLokiLogsOutput = z.infer<typeof QueryLokiLogsOutputSchema>;
export type InspectGitDeployDiffInput = z.infer<typeof InspectGitDeployDiffInputSchema>;
export type InspectGitDeployDiffOutput = z.infer<typeof InspectGitDeployDiffOutputSchema>;
export type CreateRemediationPrInput = z.infer<typeof CreateRemediationPrInputSchema>;
export type CreateRemediationPrOutput = z.infer<typeof CreateRemediationPrOutputSchema>;
export type SendPostMortemResendInput = z.infer<typeof SendPostMortemResendInputSchema>;
export type SendPostMortemResendOutput = z.infer<typeof SendPostMortemResendOutputSchema>;
export type AnnotateGrafanaIncidentInput = z.infer<typeof AnnotateGrafanaIncidentInputSchema>;
export type AnnotateGrafanaIncidentOutput = z.infer<typeof AnnotateGrafanaIncidentOutputSchema>;

/** What a caller sends to each tool: defaulted fields are optional. The single definition of every tool input. */
export type ExecutePromqlRangeRequest = z.input<typeof ExecutePromqlRangeInputSchema>;
export type AnalyzeOtelTraceRequest = z.input<typeof AnalyzeOtelTraceInputSchema>;
export type SearchTracesByTraceqlRequest = z.input<typeof SearchTracesByTraceqlInputSchema>;
export type QueryLokiLogsRequest = z.input<typeof QueryLokiLogsInputSchema>;
export type InspectGitDeployDiffRequest = z.input<typeof InspectGitDeployDiffInputSchema>;
export type CreateRemediationPrRequest = z.input<typeof CreateRemediationPrInputSchema>;
export type SendPostMortemResendRequest = z.input<typeof SendPostMortemResendInputSchema>;
export type AnnotateGrafanaIncidentRequest = z.input<typeof AnnotateGrafanaIncidentInputSchema>;
