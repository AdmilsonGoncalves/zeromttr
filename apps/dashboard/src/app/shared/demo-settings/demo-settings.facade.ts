import { Injectable, computed, inject } from '@angular/core';
import type { IncidentMode } from '../../core/contract.js';
import { IncidentService } from '../../core/incident.service.js';

/**
 * What the operator can do from the demo controls. The War Room registers the implementation, since it owns the side
 * effects of each action (toasts, confirmations, traffic switching).
 */
export interface DemoSettingsActions {
  changeMode(mode: IncidentMode): void;
  changeLiveKey(key: string): void;
  toggleHealthyTraffic(): void;
  triggerChaos(): void;
  resetService(): void;
}

/**
 * Single entry point of the demo controls to the application: it exposes the state they render and forwards their
 * actions to the registered handler, so the header no longer relays eleven inputs and five outputs it never uses.
 */
@Injectable({ providedIn: 'root' })
export class DemoSettingsFacade implements DemoSettingsActions {
  private readonly incidentService = inject(IncidentService);
  private actions: DemoSettingsActions | null = null;

  /** State rendered by the demo controls. */
  public readonly view = computed(() => ({
    demoModeEnabled: this.incidentService.demoModeEnabled(),
    targetStatus: this.incidentService.targetStatus(),
    activeMode: this.incidentService.activeMode(),
    isWorkflowRunning: this.incidentService.isWorkflowRunning(),
    liveDemoKey: this.incidentService.liveDemoKey(),
    requireDemoKey: this.incidentService.requireDemoKey(),
    simulationLockedByTurnstile: this.incidentService.isSimulationLockedByTurnstile(),
    healthyTrafficActive: this.incidentService.targetMetrics()?.healthyTrafficActive ?? false,
    isTogglingTraffic: this.incidentService.isTogglingTraffic(),
    isResetting: this.incidentService.isResetting(),
    isSimulating: this.incidentService.isSimulating()
  }));

  /**
   * Registers who handles the actions and returns the function that unregisters it. A later registration replaces the
   * earlier one; unregistering a replaced handler leaves the current one in place.
   */
  public registerActions(actions: DemoSettingsActions): () => void {
    this.actions = actions;
    return () => {
      if (this.actions === actions) {
        this.actions = null;
      }
    };
  }

  public changeMode(mode: IncidentMode): void {
    this.actions?.changeMode(mode);
  }

  public changeLiveKey(key: string): void {
    this.actions?.changeLiveKey(key);
  }

  public toggleHealthyTraffic(): void {
    this.actions?.toggleHealthyTraffic();
  }

  public triggerChaos(): void {
    this.actions?.triggerChaos();
  }

  public resetService(): void {
    this.actions?.resetService();
  }
}
