import { isNonEmptyString } from '@zeromttr/utils';
import type { PatchSyntaxValidatorPort, RcaAndPatchSynthesis } from '../ports/reasoning.port.js';

export interface PatchValidatorOptions {
  syntaxValidator?: PatchSyntaxValidatorPort;
  requiredContentPatterns?: RegExp[];
}

const TRUNCATED_PATCH_PLACEHOLDER_PATTERN =
  /(?:\/\/|\/\*)\s*\.\.\.|keep all original|rest of (?:the )?(?:file|class|code)/i;

function isTruncatedLlmSnippet(content: string): boolean {
  return TRUNCATED_PATCH_PLACEHOLDER_PATTERN.test(content);
}

function isTruncatedSuspectFile(suspectFileContent?: string): boolean {
  return isNonEmptyString(suspectFileContent) && suspectFileContent.includes('[TRUNCATED_DIFF]');
}

function extractRequiredExportPatterns(suspectFileContent?: string): RegExp[] {
  if (!isNonEmptyString(suspectFileContent)) {
    return [];
  }
  const patterns: RegExp[] = [];
  const seen = new Set<string>();
  const exportRegex =
    /\bexport\s+(?:async\s+)?(?:class|const|let|function|interface|type|enum)\s+([A-Za-z_$][A-Za-z0-9_$]*)/g;
  for (const match of suspectFileContent.matchAll(exportRegex)) {
    const symbolName = match[1];
    if (symbolName && !seen.has(symbolName)) {
      seen.add(symbolName);
      const escapedSymbol = symbolName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      patterns.push(
        new RegExp(
          `\\bexport\\s+(?:async\\s+)?(?:class|const|let|function|interface|type|enum)\\s+${escapedSymbol}(?![A-Za-z0-9_$])`
        )
      );
    }
  }
  return patterns;
}

function hasValidPatchTargetAndSyntax(
  synthesis: RcaAndPatchSynthesis,
  expectedSuspectPath?: string,
  syntaxValidator?: PatchSyntaxValidatorPort
): synthesis is RcaAndPatchSynthesis & { suspectFilePath: string; patchedContent: string } {
  const isPathValid =
    isNonEmptyString(expectedSuspectPath) &&
    isNonEmptyString(synthesis.suspectFilePath) &&
    synthesis.suspectFilePath === expectedSuspectPath;

  const isContentValid =
    isNonEmptyString(synthesis.patchedContent) &&
    (!syntaxValidator ||
      syntaxValidator.isValidSyntax(synthesis.suspectFilePath, synthesis.patchedContent));

  return isPathValid && isContentValid;
}

function validatePatchDefensively(
  synthesis: RcaAndPatchSynthesis,
  expectedSuspectPath?: string,
  options: PatchValidatorOptions = {},
  suspectFileContent?: string
): boolean {
  if (!hasValidPatchTargetAndSyntax(synthesis, expectedSuspectPath, options.syntaxValidator)) {
    return false;
  }

  const content = synthesis.patchedContent;
  const originalExports =
    options.syntaxValidator?.getExportedSymbols && isNonEmptyString(suspectFileContent)
      ? options.syntaxValidator.getExportedSymbols(synthesis.suspectFilePath, suspectFileContent)
      : null;
  const patchedExports = originalExports
    ? (options.syntaxValidator?.getExportedSymbols?.(synthesis.suspectFilePath, content) ?? null)
    : null;

  if (originalExports && patchedExports) {
    const patchedSet = new Set(patchedExports);
    if (originalExports.some((symbol) => !patchedSet.has(symbol))) {
      return false;
    }
  }

  const requiredPatterns = [
    ...(options.requiredContentPatterns ?? []),
    ...(originalExports && patchedExports ? [] : extractRequiredExportPatterns(suspectFileContent))
  ];
  return requiredPatterns.every((pattern) => {
    if (pattern.global || pattern.sticky) {
      pattern.lastIndex = 0;
    }
    return pattern.test(content);
  });
}

/**
 * Defensive checks applied to every remediation patch before it can reach a pull request: right target file, valid
 * syntax, no truncated placeholders and no exported symbol lost from the original file.
 */
export class PatchValidator {
  public constructor(private readonly options: PatchValidatorOptions = {}) {}

  /**
   * Tells whether the suspect file reached the orchestrator cut at the policy cap, so no full-file patch can be built.
   */
  public isSuspectFileTruncated(suspectFileContent?: string): boolean {
    return isTruncatedSuspectFile(suspectFileContent);
  }

  /**
   * Tells whether a patch passes the target, syntax, export and required-content checks.
   */
  public isValid(
    synthesis: RcaAndPatchSynthesis,
    expectedSuspectPath: string,
    suspectFileContent?: string
  ): boolean {
    return validatePatchDefensively(
      synthesis,
      expectedSuspectPath,
      this.options,
      suspectFileContent
    );
  }

  /**
   * Same as `isValid`, additionally rejecting an LLM answer that left placeholders where code should be. A validator
   * that throws counts as a rejection.
   */
  public isAcceptableLlmPatch(
    rawSynthesis: RcaAndPatchSynthesis,
    expectedSuspectPath: string,
    suspectFileContent?: string
  ): boolean {
    try {
      return (
        isNonEmptyString(rawSynthesis.patchedContent) &&
        !isTruncatedLlmSnippet(rawSynthesis.patchedContent) &&
        this.isValid(rawSynthesis, expectedSuspectPath, suspectFileContent)
      );
    } catch {
      return false;
    }
  }
}
