import { isNonEmptyString, sanitizeWhitespace, toErrorMessage, truncate } from '@zeromttr/utils';
import {
  GrafanaAnnotationTag,
  IncidentEventType,
  OrchestratorDefault,
  TransitionReason
} from '../domain/incident-enums.js';
import type { Incident } from '../domain/incident.js';
import { IncidentState } from '../domain/incident-state.js';
import { OrchestratorLogEvent } from '../domain/log-enums.js';
import type { RcaReport, ReasoningSource } from '../domain/rca-report.js';
import type { IncidentRepository } from '../ports/incident-repository.port.js';
import type {
  AnnotationToolsPort,
  CreateRemediationPrOutput,
  GitToolsPort
} from '../ports/tools.port.js';
import type {
  CollectedEvidence,
  RcaAndPatchSynthesis,
  ReasoningPort
} from '../ports/reasoning.port.js';
import type { EventBroadcasterPort } from '../ports/event-broadcaster.port.js';
import type { LoggerPort } from '../ports/logger.port.js';
import { broadcastTransition } from './broadcast-transition.js';
import { PatchValidator, type PatchValidatorOptions } from './patch-validator.js';
import { buildRcaReport } from './rca-report-builder.js';
import { SynthesisRouter } from './synthesis-router.js';

export interface DispatchRemediationResult {
  rcaReport: RcaReport;
  prResult: CreateRemediationPrOutput;
  reasoningSource: ReasoningSource;
}

export type DispatchRemediationOptions = PatchValidatorOptions;

/**
 * Use case enforcing fail-closed PII checks, LLM/fallback synthesis, patch validation, and PR creation.
 */
export class DispatchRemediation {
  private readonly synthesisRouter: SynthesisRouter;

  public constructor(
    private readonly repository: IncidentRepository,
    private readonly tools: GitToolsPort & AnnotationToolsPort,
    llmAdapter: ReasoningPort,
    fallbackAdapter: ReasoningPort,
    private readonly broadcaster: EventBroadcasterPort,
    private readonly logger?: LoggerPort,
    options: DispatchRemediationOptions = {}
  ) {
    this.synthesisRouter = new SynthesisRouter(
      llmAdapter,
      fallbackAdapter,
      new PatchValidator(options),
      broadcaster,
      logger
    );
  }

  /**
   * Enforces PII guardrails, synthesizes RCA/patch, opens the remediation PR, and persists state.
   */
  public async execute(
    incidentId: string,
    evidence: CollectedEvidence,
    blobSha?: string
  ): Promise<DispatchRemediationResult> {
    const incident = await this.repository.findById(incidentId);
    if (!incident) {
      throw new Error(`Incident '${incidentId}' not found`);
    }

    const authoritativeSuspectPath = evidence.gitDiff?.suspectFilePath;
    if (!isNonEmptyString(authoritativeSuspectPath)) {
      throw new Error('Cannot create remediation PR without an authoritative suspectFilePath');
    }

    let transitionedBeforeSynthesis = false;

    // Ensure valid lifecycle transitions to REMEDIATING before synthesis so UI and TTD reflect start of remediation
    if (incident.state === IncidentState.INVESTIGATING) {
      this.transitionAndBroadcast(
        incident,
        IncidentState.ENRICHING,
        TransitionReason.ENRICHING_BEFORE_REMEDIATION
      );
      transitionedBeforeSynthesis = true;
    }
    if (incident.state === IncidentState.ENRICHING) {
      this.transitionAndBroadcast(
        incident,
        IncidentState.REMEDIATING,
        TransitionReason.REMEDIATING_SYNTHESIS
      );
      transitionedBeforeSynthesis = true;
    }

    if (transitionedBeforeSynthesis) {
      await this.repository.save(incident);
    }

    const { synthesis, reasoningSource, piiAudit } = await this.synthesisRouter.route(
      incident,
      evidence,
      authoritativeSuspectPath
    );

    const annotationId = await this.annotateRemediationStart(incident.id, synthesis.summary);

    const rcaReport = buildRcaReport(
      incident,
      evidence,
      synthesis,
      reasoningSource,
      piiAudit,
      annotationId
    );
    incident.rca = rcaReport;
    this.broadcaster.broadcast(IncidentEventType.RCA, {
      incidentId: incident.id,
      ...rcaReport
    });

    const prResult = await this.openRemediationPr(
      incident,
      evidence,
      synthesis,
      reasoningSource,
      blobSha
    );

    // Transition to AWAITING_PR only after createRemediationPr succeeds
    if (incident.state === IncidentState.REMEDIATING) {
      this.transitionAndBroadcast(
        incident,
        IncidentState.AWAITING_PR,
        TransitionReason.AWAITING_PR
      );
    }

    await this.repository.save(incident);

    this.broadcaster.broadcast(IncidentEventType.REMEDIATION, {
      incidentId: incident.id,
      ...prResult
    });

    return {
      rcaReport,
      prResult,
      reasoningSource
    };
  }

  private transitionAndBroadcast(
    incident: Incident,
    targetState: IncidentState,
    reason: TransitionReason
  ): void {
    const transition = incident.transition(targetState, reason);
    broadcastTransition(this.broadcaster, incident.id, transition);
  }

  private async annotateRemediationStart(
    incidentId: string,
    summary: string
  ): Promise<number | undefined> {
    try {
      const annRes = await this.tools.annotateGrafanaIncident({
        time: Date.now(),
        text: `[REMEDIATING] Incident ${incidentId}: ${summary}`,
        tags: [GrafanaAnnotationTag.REMEDIATION]
      });
      return annRes.annotationId;
    } catch (err) {
      // Ignore non-fatal annotation failure
      this.logger?.warn({
        event: OrchestratorLogEvent.GRAFANA_ANNOTATION_FAILED,
        incidentId,
        message: toErrorMessage(err)
      });
      return undefined;
    }
  }

  private async openRemediationPr(
    incident: Incident,
    evidence: CollectedEvidence,
    synthesis: RcaAndPatchSynthesis,
    reasoningSource: ReasoningSource,
    blobSha?: string
  ): Promise<CreateRemediationPrOutput> {
    // Re-check persisted state right before opening an external PR (e.g. if operator reset raced)
    const persistedIncident = await this.repository.findById(incident.id);
    if (
      !persistedIncident ||
      persistedIncident.state === IncidentState.FAILED ||
      persistedIncident.state === IncidentState.RESOLVED ||
      persistedIncident.state === IncidentState.REJECTED
    ) {
      throw new Error(
        `Aborted remediation PR creation: incident '${incident.id}' is in terminal state '${persistedIncident?.state ?? 'missing'}'`
      );
    }

    // Create Remediation PR while incident remains in REMEDIATING so TTPR includes PR latency
    const prTitleSummary = truncate(sanitizeWhitespace(synthesis.summary), 72, '');
    const prResult = await this.tools.createRemediationPr({
      incident_id: incident.id,
      file_path: synthesis.suspectFilePath,
      patched_content: synthesis.patchedContent,
      blob_sha: blobSha,
      title: `fix(${incident.service}): ${prTitleSummary || OrchestratorDefault.PR_TITLE_FALLBACK} [incident ${incident.id}]`,
      rca_markdown: `## Root Cause Analysis\n\n${synthesis.rootCause}\n\n**Reasoning Source:** \`${reasoningSource}\`\n\n${synthesis.explanation}`,
      reasoning_source: reasoningSource
    });

    if (!isNonEmptyString(prResult.pullRequestUrl)) {
      throw new Error(
        `Remediation PR creation for incident '${incident.id}' returned an empty pullRequestUrl`
      );
    }

    incident.remediation = {
      ...prResult,
      suspectCommitSha: evidence.gitDiff?.suspectCommit
    };

    return prResult;
  }
}
