// @vitest-environment happy-dom
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { describe, expect, it, vi } from 'vitest';
import { IncidentExecutionMode } from '../../src/app/core/contract.js';
import { I18nService } from '../../src/app/core/i18n/i18n.service.js';
import { IncidentService } from '../../src/app/core/incident.service.js';
import { WarRoomComponent } from '../../src/app/war-room/war-room.component.js';
import { DemoSettingsContainerComponent } from '../../src/app/shared/demo-settings/demo-settings-container.component.js';
import { DemoSettingsComponent } from '../../src/app/shared/demo-settings/demo-settings.component.js';
import { DemoSettingsFacade } from '../../src/app/shared/demo-settings/demo-settings.facade.js';
import { createDashboardFixture } from '../helpers/testbed.helper.js';

describe('DemoSettingsContainerComponent (TestBed)', () => {
  function setup() {
    const incidentService = new IncidentService();
    incidentService.demoModeEnabled.set(true);
    const fixture = createDashboardFixture(DemoSettingsContainerComponent, {
      providers: [
        { provide: I18nService, useValue: new I18nService() },
        { provide: IncidentService, useValue: incidentService }
      ]
    });
    fixture.detectChanges();
    const facade = TestBed.inject(DemoSettingsFacade);
    const child = fixture.debugElement.query(By.directive(DemoSettingsComponent))
      .componentInstance as DemoSettingsComponent;
    return { fixture, incidentService, facade, child };
  }

  it('should use the one root facade that the War Room registers its actions on', () => {
    const { fixture, facade, child } = setup();
    const triggerChaos = vi.fn();

    // A second lookup returns the same root instance, so whoever registers handlers reaches this container
    expect(TestBed.inject(DemoSettingsFacade)).toBe(facade);
    expect(fixture.componentInstance.facade).toBe(facade);

    facade.registerActions({
      changeMode: vi.fn(),
      changeLiveKey: vi.fn(),
      toggleHealthyTraffic: vi.fn(),
      triggerChaos,
      resetService: vi.fn()
    });
    child.triggerChaos.emit();

    expect(triggerChaos).toHaveBeenCalledTimes(1);
  });

  it('should reach the real War Room from a control of the container while it is alive, and no longer after it is destroyed', () => {
    const { incidentService, child } = setup();
    for (const method of ['connectSse', 'disconnectSse', 'fetchDemoConfig'] as const) {
      vi.spyOn(incidentService, method).mockImplementation((() => {}) as never);
    }
    vi.spyOn(incidentService, 'fetchTargetStatus').mockResolvedValue(undefined);
    vi.spyOn(incidentService, 'fetchIncidents').mockResolvedValue(undefined);
    // The War Room is built in the very injector that serves the container, so both see the same root facade
    const warRoom = TestBed.runInInjectionContext(() => new WarRoomComponent());
    const triggerChaos = vi.spyOn(warRoom, 'onTriggerChaos').mockResolvedValue(undefined);

    // Nothing handles the controls until the War Room registers itself
    child.triggerChaos.emit();
    expect(triggerChaos).not.toHaveBeenCalled();

    warRoom.ngOnInit();
    child.triggerChaos.emit();
    expect(triggerChaos).toHaveBeenCalledTimes(1);

    warRoom.ngOnDestroy();
    child.triggerChaos.emit();
    expect(triggerChaos).toHaveBeenCalledTimes(1);
  });

  it('should render the demo controls from the state the facade exposes', () => {
    const { fixture, incidentService, child } = setup();

    expect(child.activeModeSignal()).toBe(IncidentExecutionMode.REPLAY);

    incidentService.activeMode.set(IncidentExecutionMode.LIVE);
    incidentService.liveDemoKey.set('demo-key');
    fixture.detectChanges();

    expect(child.activeModeSignal()).toBe(IncidentExecutionMode.LIVE);
    expect(child.liveDemoKeySignal()).toBe('demo-key');
  });

  it('should send the controls events to the facade', () => {
    const { fixture, facade, child } = setup();
    const changeMode = vi.spyOn(facade, 'changeMode');
    const triggerChaos = vi.spyOn(facade, 'triggerChaos');
    const resetService = vi.spyOn(facade, 'resetService');
    const toggleTraffic = vi.spyOn(facade, 'toggleHealthyTraffic');
    const changeLiveKey = vi.spyOn(facade, 'changeLiveKey');

    child.modeChange.emit(IncidentExecutionMode.LIVE);
    child.triggerChaos.emit();
    child.resetService.emit();
    child.toggleHealthyTraffic.emit();
    child.liveKeyChange.emit('k');
    fixture.detectChanges();

    expect(changeMode).toHaveBeenCalledWith(IncidentExecutionMode.LIVE);
    expect(triggerChaos).toHaveBeenCalledTimes(1);
    expect(resetService).toHaveBeenCalledTimes(1);
    expect(toggleTraffic).toHaveBeenCalledTimes(1);
    expect(changeLiveKey).toHaveBeenCalledWith('k');
  });
});
