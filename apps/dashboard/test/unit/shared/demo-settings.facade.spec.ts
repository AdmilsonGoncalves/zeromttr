import '@angular/compiler';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { IncidentExecutionMode } from '../../../src/app/core/contract.js';
import { IncidentService } from '../../../src/app/core/incident.service.js';
import {
  DemoSettingsFacade,
  type DemoSettingsActions
} from '../../../src/app/shared/demo-settings/demo-settings.facade.js';
import { createWithInjector } from '../../helpers/di.helper.js';

function createActions() {
  return {
    changeMode: vi.fn<DemoSettingsActions['changeMode']>(),
    changeLiveKey: vi.fn<DemoSettingsActions['changeLiveKey']>(),
    toggleHealthyTraffic: vi.fn<DemoSettingsActions['toggleHealthyTraffic']>(),
    triggerChaos: vi.fn<DemoSettingsActions['triggerChaos']>(),
    resetService: vi.fn<DemoSettingsActions['resetService']>()
  };
}

describe('DemoSettingsFacade', () => {
  let incidentService: IncidentService;
  let facade: DemoSettingsFacade;

  beforeEach(() => {
    incidentService = new IncidentService();
    facade = createWithInjector(DemoSettingsFacade, [
      { provide: IncidentService, useValue: incidentService }
    ]);
  });

  describe('view', () => {
    it('should expose the state the demo controls render, straight from the incident service', () => {
      expect(facade.view()).toMatchObject({
        demoModeEnabled: false,
        activeMode: IncidentExecutionMode.REPLAY,
        liveDemoKey: '',
        requireDemoKey: true,
        healthyTrafficActive: false,
        isTogglingTraffic: false,
        isResetting: false,
        isSimulating: false
      });
    });

    it('should follow the incident service as it changes', () => {
      incidentService.demoModeEnabled.set(true);
      incidentService.activeMode.set(IncidentExecutionMode.LIVE);
      incidentService.liveDemoKey.set('demo-key');
      incidentService.isResetting.set(true);

      expect(facade.view()).toMatchObject({
        demoModeEnabled: true,
        activeMode: IncidentExecutionMode.LIVE,
        liveDemoKey: 'demo-key',
        isResetting: true
      });
    });

    it('should report the healthy traffic of the target metrics', () => {
      incidentService.targetStatus.set({
        status: 'HEALTHY',
        service: 'orders-api',
        version: 'v1',
        previousHealthyVersion: 'v1',
        metrics: {
          requestsPerSecond: 1,
          errorRate5xxPercent: 0,
          p95LatencyMs: 10,
          healthyTrafficActive: true
        }
      } as never);

      expect(facade.view().healthyTrafficActive).toBe(true);
    });
  });

  describe('actions', () => {
    it('should forward every action to the registered handler', () => {
      const actions = createActions();
      facade.registerActions(actions);

      facade.changeMode(IncidentExecutionMode.LIVE);
      facade.changeLiveKey('k');
      facade.toggleHealthyTraffic();
      facade.triggerChaos();
      facade.resetService();

      expect(actions.changeMode).toHaveBeenCalledWith(IncidentExecutionMode.LIVE);
      expect(actions.changeLiveKey).toHaveBeenCalledWith('k');
      expect(actions.toggleHealthyTraffic).toHaveBeenCalledTimes(1);
      expect(actions.triggerChaos).toHaveBeenCalledTimes(1);
      expect(actions.resetService).toHaveBeenCalledTimes(1);
    });

    it('should do nothing when no handler is registered', () => {
      expect(() => {
        facade.triggerChaos();
        facade.changeMode(IncidentExecutionMode.LIVE);
      }).not.toThrow();
    });

    it('should stop forwarding once the handler unregisters', () => {
      const actions = createActions();
      const unregister = facade.registerActions(actions);

      unregister();
      facade.triggerChaos();

      expect(actions.triggerChaos).not.toHaveBeenCalled();
    });

    it('should keep the newest handler when an older one unregisters late', () => {
      const older = createActions();
      const newer = createActions();
      const unregisterOlder = facade.registerActions(older);
      facade.registerActions(newer);

      unregisterOlder();
      facade.resetService();

      expect(newer.resetService).toHaveBeenCalledTimes(1);
      expect(older.resetService).not.toHaveBeenCalled();
    });
  });
});
