import { diffInSeconds, nowIso, round } from '@zeromttr/utils';
import { OrchestratorDefault } from '../domain/incident-enums.js';
import type { Incident } from '../domain/incident.js';
import { PiiPromptGuard } from '../domain/pii-prompt-guard.js';
import { calculateEvidenceCoverage } from '../domain/evidence-coverage.js';
import type { RcaReport, ReasoningSource, SpanNode } from '../domain/rca-report.js';
import type { CollectedEvidence, RcaAndPatchSynthesis } from '../ports/reasoning.port.js';

export type PiiAuditSummary = ReturnType<typeof PiiPromptGuard.inspectAndEnforceFailClosed>;

export function buildRcaReport(
  incident: Incident,
  evidence: CollectedEvidence,
  synthesis: RcaAndPatchSynthesis,
  reasoningSource: ReasoningSource,
  piiAudit: PiiAuditSummary,
  annotationId: number | undefined
): RcaReport {
  const hasPromqlAnomaly =
    evidence.signals?.hasPromqlAnomaly ??
    Boolean(
      evidence.promqlSummary &&
      ((evidence.promqlSummary.p95LatencyMs ?? 0) > 2000 ||
        (evidence.promqlSummary.dbPoolWaiting ?? 0) > 0)
    );
  const hasMetricExemplar =
    evidence.signals?.hasMetricExemplar ?? Boolean(evidence.traceAnalysis?.traceId);
  const hasTempoErrorSpan =
    evidence.signals?.hasTempoErrorSpan ??
    Boolean(evidence.traceAnalysis?.errorMessage || evidence.traceAnalysis?.criticalOperation);
  const hasLokiLogAndGitDiff =
    evidence.signals?.hasLokiLogAndGitDiff ??
    Boolean(evidence.gitDiff?.patch && evidence.logSample);

  const coverage = calculateEvidenceCoverage({
    hasPromqlAnomaly,
    hasMetricExemplar,
    hasTempoErrorSpan,
    hasLokiLogAndGitDiff
  });

  const safeCriticalSpan = piiAudit.passed
    ? evidence.traceAnalysis?.criticalOperation || OrchestratorDefault.CRITICAL_ERROR_SPAN
    : OrchestratorDefault.CRITICAL_ERROR_SPAN;

  const safeSpans: SpanNode[] = piiAudit.passed
    ? [
        {
          spanId: 'span-001',
          serviceName: incident.service,
          operationName:
            evidence.traceAnalysis?.criticalOperation || OrchestratorDefault.CRITICAL_ERROR_SPAN,
          durationMs: evidence.traceAnalysis?.durationMs || 4600,
          hasError: true
        }
      ]
    : [
        {
          spanId: 'span-001',
          serviceName: incident.service,
          operationName: OrchestratorDefault.CRITICAL_ERROR_SPAN,
          durationMs: 4600,
          hasError: true
        }
      ];

  const safeBlastRadius = piiAudit.passed
    ? evidence.traceAnalysis?.servicesInvolved || [incident.service]
    : [incident.service];

  return {
    summary: synthesis.summary,
    rootCause: synthesis.rootCause,
    reasoningSource,
    evidenceCoveragePercent: coverage.score,
    signalsCollected: coverage.signalsCollected,
    signalsTotal: coverage.signalsTotal,
    evidenceBreakdown: coverage.breakdown,
    blastRadius: safeBlastRadius,
    diagnosisSeconds: Math.max(0, round(diffInSeconds(incident.startedAt, nowIso()), 1)),
    traceId: evidence.traceAnalysis?.traceId || OrchestratorDefault.UNKNOWN_TRACE_ID,
    criticalSpan: safeCriticalSpan,
    spans: safeSpans,
    logSample: piiAudit.passed
      ? evidence.logSample
      : `[WITHHELD DUE TO PII VIOLATION: ${piiAudit.detectedTypes.join(', ')}]`,
    piiGuardAudit: piiAudit,
    deployVersion: evidence.gitDiff?.headRef || OrchestratorDefault.UNKNOWN,
    mitigations: [synthesis.explanation || synthesis.rootCause],
    grafanaAnnotationId: annotationId
  };
}
