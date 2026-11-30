import { isNonEmptyString, nowIso, redactSecrets, toErrorMessage } from '@zeromttr/utils';
import { IncidentEventType, ReasoningProvider } from '../domain/incident-enums.js';
import type { Incident } from '../domain/incident.js';
import { OrchestratorLogEvent } from '../domain/log-enums.js';
import { PiiPromptGuard } from '../domain/pii-prompt-guard.js';
import type { ReasoningSource } from '../domain/rca-report.js';
import type {
  CollectedEvidence,
  RcaAndPatchSynthesis,
  ReasoningPort
} from '../ports/reasoning.port.js';
import type { EventBroadcasterPort } from '../ports/event-broadcaster.port.js';
import type { LoggerPort } from '../ports/logger.port.js';
import type { PatchValidator } from './patch-validator.js';
import type { PiiAuditSummary } from './rca-report-builder.js';

export interface RoutedSynthesis {
  synthesis: RcaAndPatchSynthesis;
  reasoningSource: ReasoningSource;
  piiAudit: PiiAuditSummary;
}

/**
 * Decides who synthesizes the RCA and the patch: the LLM when the evidence passes the fail-closed PII guard and its
 * answer survives the defensive validation, the deterministic fallback otherwise. Emits `LLM_FAILED` whenever the
 * provider failed, so the War Room can show it.
 */
export class SynthesisRouter {
  public constructor(
    private readonly llmAdapter: ReasoningPort,
    private readonly fallbackAdapter: ReasoningPort,
    private readonly patchValidator: PatchValidator,
    private readonly broadcaster: EventBroadcasterPort,
    private readonly logger?: LoggerPort
  ) {}

  private sanitizeLlmFailureReason(rawMessage: string): string {
    const cleaned = redactSecrets(rawMessage);

    if (!isNonEmptyString(cleaned)) {
      return 'LLM provider request failed';
    }

    const piiCheck = PiiPromptGuard.inspectAndEnforceFailClosed(cleaned);
    if (!piiCheck.passed) {
      return 'LLM provider request failed';
    }

    return cleaned.length > 200 ? `${cleaned.slice(0, 197)}...` : cleaned;
  }

  /**
   * Runs the PII guard and the LLM or fallback synthesis for an incident, validating the resulting patch.
   */
  public async route(
    incident: Incident,
    evidence: CollectedEvidence,
    authoritativeSuspectPath: string
  ): Promise<{
    synthesis: RcaAndPatchSynthesis;
    reasoningSource: ReasoningSource;
    piiAudit: PiiAuditSummary;
  }> {
    const incidentId = incident.id;
    // Audit what the provider receives: the healthy baseline feeds only the deterministic fallback, so a match in it
    // must not push an otherwise clean incident onto the fallback
    const promptToAudit = JSON.stringify({
      ...evidence,
      gitDiff: evidence.gitDiff && { ...evidence.gitDiff, baselineFileContent: undefined }
    });
    const piiAudit = PiiPromptGuard.inspectAndEnforceFailClosed(promptToAudit);
    const suspectFileContent = evidence.gitDiff?.suspectFileContent;

    let synthesis: RcaAndPatchSynthesis;
    let reasoningSource: ReasoningSource;
    let llmFailureReason: string | null = null;

    if (!piiAudit.passed) {
      // Fail-closed! Route directly to fallback
      this.logger?.warn({
        event: OrchestratorLogEvent.PII_PROMPT_GUARD_BLOCKED,
        incidentId,
        message: `Fail-closed PII guard blocked LLM dispatch (${piiAudit.detectedTypes.join(', ')})`
      });
      synthesis = await this.fallbackAdapter.synthesizeRcaAndPatch(evidence);
      reasoningSource = ReasoningProvider.FALLBACK;
    } else if (this.patchValidator.isSuspectFileTruncated(suspectFileContent)) {
      this.logger?.warn({
        event: OrchestratorLogEvent.LLM_PATCH_REJECTED,
        incidentId,
        message:
          'Suspect file content was truncated at policy cap; routing to deterministic fallback'
      });
      synthesis = await this.fallbackAdapter.synthesizeRcaAndPatch(evidence);
      reasoningSource = ReasoningProvider.FALLBACK;
    } else {
      let rawSynthesis: RcaAndPatchSynthesis | null = null;
      try {
        rawSynthesis = await this.llmAdapter.synthesizeRcaAndPatch(evidence);
      } catch (err) {
        const rawError = toErrorMessage(err);
        llmFailureReason = this.sanitizeLlmFailureReason(rawError);
        this.logger?.warn({
          event: OrchestratorLogEvent.LLM_SYNTHESIS_FAILED,
          incidentId,
          message: redactSecrets(rawError)
        });
      }

      if (rawSynthesis === null) {
        try {
          synthesis = await this.fallbackAdapter.synthesizeRcaAndPatch(evidence);
          reasoningSource = ReasoningProvider.FALLBACK;
        } catch (fallbackErr) {
          this.broadcaster.broadcast(IncidentEventType.LLM_FAILED, {
            incidentId,
            service: incident.service,
            error: llmFailureReason ?? 'LLM provider request failed',
            fallbackUsed: false,
            at: nowIso()
          });
          throw fallbackErr;
        }
      } else if (
        this.patchValidator.isAcceptableLlmPatch(
          rawSynthesis,
          authoritativeSuspectPath,
          suspectFileContent
        )
      ) {
        synthesis = rawSynthesis;
        reasoningSource = ReasoningProvider.LLM;
      } else {
        this.logger?.warn({
          event: OrchestratorLogEvent.LLM_PATCH_REJECTED,
          incidentId,
          message:
            'LLM synthesis patch rejected by defensive validation; routing to deterministic fallback'
        });
        synthesis = await this.fallbackAdapter.synthesizeRcaAndPatch(evidence);
        reasoningSource = ReasoningProvider.FALLBACK;
      }
    }

    if (
      reasoningSource === ReasoningProvider.FALLBACK &&
      !this.patchValidator.isValid(synthesis, authoritativeSuspectPath, suspectFileContent)
    ) {
      if (llmFailureReason) {
        this.broadcaster.broadcast(IncidentEventType.LLM_FAILED, {
          incidentId,
          service: incident.service,
          error: llmFailureReason,
          fallbackUsed: false,
          at: nowIso()
        });
      }
      throw new Error('Fallback remediation patch failed defensive validation');
    }

    if (llmFailureReason) {
      this.broadcaster.broadcast(IncidentEventType.LLM_FAILED, {
        incidentId,
        service: incident.service,
        error: llmFailureReason,
        fallbackUsed: true,
        at: nowIso()
      });
    }

    return { synthesis, reasoningSource, piiAudit };
  }
}
