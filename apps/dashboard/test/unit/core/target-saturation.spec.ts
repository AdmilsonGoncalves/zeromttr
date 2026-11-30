import { describe, expect, it } from 'vitest';
import { resolveTargetSaturation } from '../../../src/app/core/target-saturation.js';

describe('resolveTargetSaturation', () => {
  it.each([
    ['no metrics', null],
    ['undefined metrics', undefined],
    ['metrics without any saturation figure', { requestsPerSecond: 1 }]
  ])('should report none for %s', (_label, metrics) => {
    expect(resolveTargetSaturation(metrics as never)).toBeNull();
  });

  it('should prefer the saturation the target reports', () => {
    const saturation = { resourceLabel: 'Worker Queue', active: 5, waiting: 1, max: 16 };

    expect(
      resolveTargetSaturation({ saturation, poolActive: 9, poolWaiting: 9, poolMax: 9 } as never)
    ).toBe(saturation);
  });

  it('should describe a target that only reports pool counters as a DB pool', () => {
    expect(resolveTargetSaturation({ poolActive: 3, poolMax: 10 } as never)).toEqual({
      resourceLabel: 'DB Pool',
      active: 3,
      waiting: 0,
      max: 10
    });
  });
});
