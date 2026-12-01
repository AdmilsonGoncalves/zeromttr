import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { DemoSettingsComponent } from './demo-settings.component.js';
import { DemoSettingsFacade } from './demo-settings.facade.js';

/**
 * Connects the presentational demo controls to the application through the facade, so the components in between do not
 * have to relay their state and events.
 */
@Component({
  selector: 'app-demo-settings-container',
  imports: [DemoSettingsComponent],
  template: `
    <app-demo-settings
      [demoModeEnabled]="facade.view().demoModeEnabled"
      [targetStatus]="facade.view().targetStatus"
      [activeMode]="facade.view().activeMode"
      [isWorkflowRunning]="facade.view().isWorkflowRunning"
      [liveDemoKey]="facade.view().liveDemoKey"
      [requireDemoKey]="facade.view().requireDemoKey"
      [simulationLockedByTurnstile]="facade.view().simulationLockedByTurnstile"
      [healthyTrafficActive]="facade.view().healthyTrafficActive"
      [isTogglingTraffic]="facade.view().isTogglingTraffic"
      [isResetting]="facade.view().isResetting"
      [isSimulating]="facade.view().isSimulating"
      (modeChange)="facade.changeMode($event)"
      (liveKeyChange)="facade.changeLiveKey($event)"
      (toggleHealthyTraffic)="facade.toggleHealthyTraffic()"
      (triggerChaos)="facade.triggerChaos()"
      (resetService)="facade.resetService()"
    />
  `,
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class DemoSettingsContainerComponent {
  readonly facade = inject(DemoSettingsFacade);
}
