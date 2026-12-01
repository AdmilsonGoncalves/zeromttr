import { isFilled } from '@zeromttr/utils';
import type { TargetSaturation, TargetStatusResponse } from './contract.js';

/**
 * Resource saturation of the target for the telemetry charts: the one the target reports, or the DB pool figures of
 * a target that only reports pool counters, or none.
 */
export function resolveTargetSaturation(
  metrics: TargetStatusResponse['metrics'] | null | undefined
): TargetSaturation | null {
  if (!metrics) {
    return null;
  }
  if (metrics.saturation) {
    return metrics.saturation;
  }
  if ([metrics.poolActive, metrics.poolWaiting, metrics.poolMax].some(isFilled)) {
    return {
      resourceLabel: 'DB Pool',
      active: metrics.poolActive ?? 0,
      waiting: metrics.poolWaiting ?? 0,
      max: metrics.poolMax ?? 0
    };
  }
  return null;
}
