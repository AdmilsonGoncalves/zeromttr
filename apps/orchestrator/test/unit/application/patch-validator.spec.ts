import { describe, expect, it } from 'vitest';
import { PatchValidator } from '../../../src/application/patch-validator.js';
import type { RcaAndPatchSynthesis } from '../../../src/ports/reasoning.port.js';

const SUSPECT_PATH = 'src/pool.ts';
const ORIGINAL = 'export class Pool {}\nexport const MAX = 10;\n';

function synthesis(overrides: Partial<RcaAndPatchSynthesis> = {}): RcaAndPatchSynthesis {
  return {
    summary: 'Pool saturated',
    rootCause: 'The release lowered the pool limit',
    evidenceRefs: [],
    suspectFilePath: SUSPECT_PATH,
    patchedContent: 'export class Pool {}\nexport const MAX = 10;\n// fixed\n',
    explanation: 'Restores the limit',
    ...overrides
  };
}

describe('PatchValidator', () => {
  describe('isValid', () => {
    it.each([
      ['a patch of the expected file that keeps every export', synthesis(), true],
      ['a patch aimed at another file', synthesis({ suspectFilePath: 'src/other.ts' }), false],
      ['an empty patch', synthesis({ patchedContent: '' }), false],
      [
        'a patch that dropped an exported symbol',
        synthesis({ patchedContent: 'export class Pool {}\n' }),
        false
      ]
    ])('should judge %s', (_label, candidate, expected) => {
      expect(new PatchValidator().isValid(candidate, SUSPECT_PATH, ORIGINAL)).toBe(expected);
    });

    it('should apply the configured syntax validator', () => {
      const validator = new PatchValidator({
        syntaxValidator: { isValidSyntax: (_path, content) => !content.includes('SYNTAX_ERROR') }
      });

      expect(validator.isValid(synthesis(), SUSPECT_PATH, ORIGINAL)).toBe(true);
      expect(
        validator.isValid(
          synthesis({ patchedContent: 'export class Pool {}\nexport const MAX = SYNTAX_ERROR;' }),
          SUSPECT_PATH,
          ORIGINAL
        )
      ).toBe(false);
    });

    it('should require the configured content patterns, even with a global flag', () => {
      const validator = new PatchValidator({ requiredContentPatterns: [/finally\s*\{/g] });
      const withFinally = synthesis({
        patchedContent:
          'export class Pool {}\nexport const MAX = 10;\ntry {} finally { release(); }'
      });

      expect(validator.isValid(withFinally, SUSPECT_PATH, ORIGINAL)).toBe(true);
      expect(validator.isValid(withFinally, SUSPECT_PATH, ORIGINAL)).toBe(true);
      expect(validator.isValid(synthesis(), SUSPECT_PATH, ORIGINAL)).toBe(false);
    });
  });

  describe('isAcceptableLlmPatch', () => {
    it.each([
      ['a complete patch', 'export class Pool {}\nexport const MAX = 10;\n', true],
      [
        'a patch with an ellipsis comment',
        'export class Pool {}\n// ...\nexport const MAX = 10;',
        false
      ],
      [
        'a patch that tells to keep the original code',
        'export class Pool {}\nexport const MAX = 10; /* keep all original */',
        false
      ],
      ['a patch that elides the rest of the file', '// rest of the class', false]
    ])('should judge %s', (_label, patchedContent, expected) => {
      expect(
        new PatchValidator().isAcceptableLlmPatch(
          synthesis({ patchedContent }),
          SUSPECT_PATH,
          ORIGINAL
        )
      ).toBe(expected);
    });

    it('should reject the patch when the syntax validator throws', () => {
      const validator = new PatchValidator({
        syntaxValidator: {
          isValidSyntax: () => {
            throw new Error('parser crashed');
          }
        }
      });

      expect(validator.isAcceptableLlmPatch(synthesis(), SUSPECT_PATH, ORIGINAL)).toBe(false);
    });
  });

  describe('isSuspectFileTruncated', () => {
    it.each([
      ['content cut at the policy cap', 'export const a = 1;\n[TRUNCATED_DIFF]', true],
      ['complete content', 'export const a = 1;\n', false],
      ['no content', undefined, false]
    ])('should report %s', (_label, content, expected) => {
      expect(new PatchValidator().isSuspectFileTruncated(content)).toBe(expected);
    });
  });
});
