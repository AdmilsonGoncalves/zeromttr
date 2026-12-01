import { z } from 'zod';

/**
 * Reasoning provenance recorded on RCA reports and remediation PRs.
 */
export const ReasoningProvider = {
  LLM: 'llm',
  FALLBACK: 'fallback'
} as const;
export type ReasoningProvider = (typeof ReasoningProvider)[keyof typeof ReasoningProvider];

export const ReasoningSourceSchema = z.nativeEnum(ReasoningProvider);
export type ReasoningSource = z.infer<typeof ReasoningSourceSchema>;

/**
 * Evidence bundle passed to ReasoningPort after PiiPromptGuard validation.
 */
export const CollectedEvidenceSchema = z.object({
  incidentId: z.string().min(1),
  service: z.string().min(1),
  alertName: z.string().min(1),
  promqlSummary: z.object({
    metric: z.string().min(1),
    p95LatencyMs: z.number().optional(),
    dbPoolWaiting: z.number().optional()
  }),
  traceAnalysis: z.object({
    traceId: z.string(),
    criticalOperation: z.string(),
    durationMs: z.number(),
    errorMessage: z.string().optional(),
    servicesInvolved: z.array(z.string())
  }),
  logSample: z.string(),
  gitDiff: z.object({
    baseRef: z.string(),
    headRef: z.string(),
    suspectCommit: z.string(),
    authorLogin: z.string(),
    suspectFilePath: z.string(),
    patch: z.string(),
    suspectFileContent: z.string().optional(),
    baselineFileContent: z.string().optional()
  }),
  signals: z
    .object({
      hasPromqlAnomaly: z.boolean().optional(),
      hasMetricExemplar: z.boolean().optional(),
      hasTempoErrorSpan: z.boolean().optional(),
      hasLokiLogAndGitDiff: z.boolean().optional()
    })
    .optional()
});

export type CollectedEvidence = z.infer<typeof CollectedEvidenceSchema>;

/**
 * Structured output schema required from LLM synthesis (6 canonical fields).
 */
export const RcaAndPatchSynthesisSchema = z
  .object({
    summary: z.string().min(1).describe('Executive summary of the incident in 1 paragraph'),
    rootCause: z
      .string()
      .min(1)
      .describe('Detailed technical explanation of the root cause found in the code'),
    evidenceRefs: z.array(z.string()).describe('List of evidence references'),
    suspectFilePath: z.string().min(1).describe('Path of the remediated file'),
    patchedContent: z
      .string()
      .min(1)
      .describe('Complete content of the fixed file ready to commit'),
    explanation: z
      .string()
      .min(1)
      .describe('Explanation of the change made in the patch and how it resolves the incident')
  })
  .strict();

export type RcaAndPatchSynthesis = z.infer<typeof RcaAndPatchSynthesisSchema> & {
  reasoningSource?: ReasoningSource;
};
