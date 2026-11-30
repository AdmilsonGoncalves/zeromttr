import type {
  AnnotateGrafanaIncidentRequest,
  AnalyzeOtelTraceRequest,
  CreateRemediationPrRequest,
  ExecutePromqlRangeRequest,
  InspectGitDeployDiffRequest,
  QueryLokiLogsRequest,
  SearchTracesByTraceqlRequest,
  SendPostMortemResendRequest
} from '@zeromttr/contracts';

export interface FinOpsData {
  rawBytesFetched: number;
  compactedBytesSentToLlm: number;
  payloadReductionPercent: number;
  estimatedTokensSaved: number;
}

export type PromqlRangeInput = ExecutePromqlRangeRequest;

export interface PromqlRangeOutput {
  seriesCount: number;
  summarizedSeries: Array<{
    metric: Record<string, string>;
    latest?: number;
    p50?: number;
    p95?: number;
    max?: number;
    sampleCount?: number;
  }>;
  exemplarTraceId?: string;
  finops: FinOpsData;
}

export type LokiQueryInput = QueryLokiLogsRequest;

export interface LokiQueryOutput {
  linesReturned: number;
  logs: Array<{
    timestamp?: string;
    stream?: Record<string, string>;
    line: string;
  }>;
  finops: FinOpsData;
}

export type TraceAnalysisInput = AnalyzeOtelTraceRequest;

export interface TraceSpanItem {
  spanId: string;
  parentSpanId?: string;
  serviceName: string;
  operationName: string;
  durationMs: number;
  hasError: boolean;
  errorMessage?: string;
}

export interface TraceAnalysisOutput {
  traceId: string;
  rootServiceName?: string;
  totalDurationMs?: number;
  criticalSpans?: TraceSpanItem[];
  servicesInvolved: string[];
}

export type TraceQlInput = SearchTracesByTraceqlRequest;

export interface TraceQlOutput {
  traces: Array<{
    traceId: string;
    durationMs: number;
    errorCount: number;
    rootServiceName: string;
  }>;
}

export type GitDeployDiffInput = InspectGitDeployDiffRequest;

export interface GitDeployDiffOutput {
  suspectCommitSha: string;
  authorLogin: string;
  commitMessage: string;
  suspectFilePath: string;
  currentBlobSha: string;
  truncatedPatch: string;
  finops: FinOpsData;
  suspectFileContent?: string;
  baselineFileContent?: string;
}

export type CreateRemediationPrInput = CreateRemediationPrRequest;

export interface CreateRemediationPrOutput {
  branchName: string;
  branchUrl: string;
  pullRequestUrl: string;
  commitSha: string;
}

export type SendPostMortemInput = SendPostMortemResendRequest;

export interface SendPostMortemOutput {
  emailId: string;
  sentAt?: string;
}

export type AnnotateGrafanaInput = AnnotateGrafanaIncidentRequest;

export interface AnnotateGrafanaOutput {
  annotationId?: number;
  success: boolean;
}

/** Metrics, logs and traces read from the LGTM stack. */
export interface TelemetryToolsPort {
  executePromqlRange(input: PromqlRangeInput): Promise<PromqlRangeOutput>;
  queryLokiLogs(input: LokiQueryInput): Promise<LokiQueryOutput>;
  analyzeOtelTrace(input: TraceAnalysisInput): Promise<TraceAnalysisOutput>;
  searchTracesByTraceQL(input: TraceQlInput): Promise<TraceQlOutput>;
}

/** Source repository access: deploy diff inspection and hotfix pull requests. */
export interface GitToolsPort {
  inspectGitDeployDiff(input: GitDeployDiffInput): Promise<GitDeployDiffOutput>;
  createRemediationPr(input: CreateRemediationPrInput): Promise<CreateRemediationPrOutput>;
}

/** On-call notification delivery. */
export interface NotificationToolsPort {
  sendPostMortemResend(input: SendPostMortemInput): Promise<SendPostMortemOutput>;
}

/** Incident annotations published on the Grafana dashboards. */
export interface AnnotationToolsPort {
  annotateGrafanaIncident(input: AnnotateGrafanaInput): Promise<AnnotateGrafanaOutput>;
}

/**
 * The eight MCP tools as a whole. Use cases depend on the narrow port they actually call; only the MCP client adapter
 * and the composition root deal with the full set.
 */
export interface ToolsPort
  extends TelemetryToolsPort, GitToolsPort, NotificationToolsPort, AnnotationToolsPort {}
