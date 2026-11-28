// @vitest-environment happy-dom
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nService } from '../../src/app/core/i18n/i18n.service.js';
import { WarRoomNoticesComponent } from '../../src/app/war-room/war-room-notices/war-room-notices.component.js';
import { createDashboardFixture } from '../helpers/testbed.helper.js';

const TURNSTILE_SCRIPT_ID = 'cf-turnstile-api-script';

describe('WarRoomNoticesComponent (TestBed)', () => {
  let i18n: I18nService;

  beforeEach(() => {
    i18n = new I18nService();
    delete window.turnstile;
    document.getElementById(TURNSTILE_SCRIPT_ID)?.remove();
  });

  afterEach(() => {
    delete window.turnstile;
    document.getElementById(TURNSTILE_SCRIPT_ID)?.remove();
  });

  it('should_mount_turnstile_widget_via_reactive_effect_and_emit_token_callbacks', () => {
    let capturedOptions:
      | {
          sitekey: string;
          theme?: string;
          size?: string;
          appearance?: string;
          callback?: (token: string) => void;
          'expired-callback'?: () => void;
          'error-callback'?: () => void;
          'before-interactive-callback'?: () => void;
          'after-interactive-callback'?: () => void;
        }
      | undefined;

    const renderSpy = vi.fn((_host: HTMLElement, options) => {
      capturedOptions = options;
      return 'widget-123';
    });
    const resetSpy = vi.fn();
    const removeSpy = vi.fn();

    window.turnstile = {
      render: renderSpy,
      reset: resetSpy,
      remove: removeSpy
    };

    const fixture = createDashboardFixture(WarRoomNoticesComponent, {
      providers: [{ provide: I18nService, useValue: i18n }]
    });
    const component = fixture.componentInstance;

    const emittedTokens: Array<string | null> = [];
    component.turnstileTokenChange.subscribe((token) => emittedTokens.push(token));

    // Initially hidden when siteKey is null
    expect(fixture.nativeElement.textContent.trim()).toBe('');

    // Setting inputs renders #turnstileContainer and triggers the reactive mount effect
    fixture.componentRef.setInput('turnstileSiteKey', '0x4AAAAAA');
    fixture.detectChanges();
    TestBed.tick();

    expect(renderSpy).toHaveBeenCalledTimes(1);
    expect(capturedOptions?.sitekey).toBe('0x4AAAAAA');
    expect(capturedOptions?.size).toBe('normal');
    expect(capturedOptions?.appearance).toBe('interaction-only');
    expect(fixture.nativeElement.textContent).toContain(i18n.t('turnstilePendingNotice'));
    expect(fixture.nativeElement.textContent).not.toContain('replayNotice');

    // Callbacks from Turnstile propagate through Output
    capturedOptions?.callback?.('cf-token-valid');
    // Invisible challenge: modal stays offscreen (never display:none, which triggers Turnstile 600010)
    const modalRoot = (): HTMLElement | null =>
      fixture.nativeElement.querySelector('[role="dialog"]') as HTMLElement | null;
    expect(modalRoot()?.className).toContain('pointer-events-none');
    expect(modalRoot()?.className).toContain('opacity-0');
    expect(modalRoot()?.className).not.toContain('hidden');
    capturedOptions?.['before-interactive-callback']?.();
    fixture.detectChanges();
    expect(modalRoot()?.className).toContain('inset-0');
    capturedOptions?.['after-interactive-callback']?.();
    fixture.detectChanges();
    expect(modalRoot()?.className).toContain('pointer-events-none');

    // Once the server confirms the human session, the challenge UI is removed entirely
    fixture.componentRef.setInput('turnstileVerified', true);
    fixture.detectChanges();
    TestBed.tick();
    expect(modalRoot()).toBeNull();
    expect(fixture.nativeElement.textContent.trim()).toBe('');
    expect(removeSpy).toHaveBeenCalledWith('widget-123');

    // When the session ends (expiry timer or TURNSTILE_* rejection) a fresh challenge is mounted
    fixture.componentRef.setInput('turnstileVerified', false);
    fixture.detectChanges();
    TestBed.tick();
    expect(modalRoot()).not.toBeNull();
    expect(renderSpy).toHaveBeenCalledTimes(2);

    capturedOptions?.['expired-callback']?.();
    capturedOptions?.['error-callback']?.();
    expect(emittedTokens).toEqual(['cf-token-valid', null, null]);

    fixture.destroy();
    expect(removeSpy).toHaveBeenCalledWith('widget-123');
    expect(emittedTokens[emittedTokens.length - 1]).toBeNull();
  });

  it('should_reset_mounted_turnstile_widget_when_turnstileResetTrigger_increments', () => {
    const renderSpy = vi.fn(() => 'widget-reset-1');
    const resetSpy = vi.fn();
    const removeSpy = vi.fn();

    window.turnstile = {
      render: renderSpy,
      reset: resetSpy,
      remove: removeSpy
    };

    const fixture = createDashboardFixture(WarRoomNoticesComponent, {
      providers: [{ provide: I18nService, useValue: i18n }]
    });

    fixture.componentRef.setInput('turnstileSiteKey', '0x4BBBBBB');
    fixture.detectChanges();
    TestBed.tick();

    expect(renderSpy).toHaveBeenCalledTimes(1);
    expect(resetSpy).not.toHaveBeenCalled();

    fixture.componentRef.setInput('turnstileResetTrigger', 1);
    fixture.detectChanges();
    TestBed.tick();

    expect(resetSpy).toHaveBeenCalledTimes(1);
    expect(resetSpy).toHaveBeenCalledWith('widget-reset-1');

    fixture.destroy();
  });

  it('should_inject_turnstile_script_surface_load_error_and_recover_on_retry', () => {
    const appendedScripts: HTMLScriptElement[] = [];
    const appendSpy = vi
      .spyOn(document.head, 'appendChild')
      .mockImplementation(<T extends Node>(node: T): T => {
        if (node instanceof HTMLScriptElement && node.id === TURNSTILE_SCRIPT_ID) {
          appendedScripts.push(node);
          return node;
        }
        return Node.prototype.appendChild.call(document.head, node) as T;
      });

    try {
      const fixture = createDashboardFixture(WarRoomNoticesComponent, {
        providers: [{ provide: I18nService, useValue: i18n }]
      });
      const component = fixture.componentInstance;

      const tokenSpy = vi.fn();
      component.turnstileTokenChange.subscribe(tokenSpy);

      fixture.componentRef.setInput('turnstileSiteKey', '0x4CCCCCC');
      fixture.detectChanges();
      TestBed.tick();

      expect(appendedScripts).toHaveLength(1);
      expect(appendedScripts[0]?.src).toContain('challenges.cloudflare.com/turnstile/v0/api.js');

      // Simulate script network error
      appendedScripts[0]?.dispatchEvent(new Event('error'));
      fixture.detectChanges();

      expect(component.turnstileLoadErrorSignal()).toBe(true);
      expect(tokenSpy).toHaveBeenCalledWith(null);
      expect(fixture.nativeElement.textContent).toContain(i18n.t('turnstileLoadFailedNotice'));

      // Retry script load and simulate successful Turnstile availability
      const renderSpy = vi.fn(() => 'widget-recovered');
      component.retryTurnstileLoad();
      fixture.detectChanges();

      expect(appendedScripts).toHaveLength(2);

      window.turnstile = {
        render: renderSpy,
        reset: vi.fn(),
        remove: vi.fn()
      };
      appendedScripts[1]?.dispatchEvent(new Event('load'));
      fixture.detectChanges();

      expect(component.turnstileLoadErrorSignal()).toBe(false);
      expect(renderSpy).toHaveBeenCalledTimes(1);

      fixture.destroy();
    } finally {
      appendSpy.mockRestore();
    }
  });

  it('should_open_modal_with_retry_and_manage_focus_when_turnstile_challenge_errors', () => {
    let capturedOptions:
      { callback?: (token: string) => void; 'error-callback'?: () => void } | undefined;
    const resetSpy = vi.fn();
    window.turnstile = {
      render: vi.fn((_host: HTMLElement, options) => {
        capturedOptions = options;
        return 'widget-challenge';
      }),
      reset: resetSpy,
      remove: vi.fn()
    };
    const previouslyFocused = document.createElement('button');
    document.body.appendChild(previouslyFocused);
    previouslyFocused.focus();

    try {
      const fixture = createDashboardFixture(WarRoomNoticesComponent, {
        providers: [{ provide: I18nService, useValue: i18n }]
      });
      const modalRoot = (): HTMLElement | null =>
        fixture.nativeElement.querySelector('[role="dialog"]') as HTMLElement | null;

      fixture.componentRef.setInput('turnstileSiteKey', '0x4AAAAAA');
      fixture.detectChanges();
      TestBed.tick();
      expect(modalRoot()?.className).toContain('pointer-events-none');
      expect(modalRoot()?.className).not.toContain('hidden');
      expect(document.activeElement).toBe(previouslyFocused);

      // A failed challenge must surface the modal with a retry action instead of a silent lock
      capturedOptions?.['error-callback']?.();
      fixture.detectChanges();
      TestBed.tick();
      expect(modalRoot()?.className).toContain('fixed');
      expect(fixture.nativeElement.textContent).toContain(i18n.t('turnstileChallengeFailedNotice'));
      expect(fixture.nativeElement.textContent).toContain(i18n.t('turnstileRetryBtn'));
      const dialog = modalRoot()?.firstElementChild as HTMLElement;
      expect(document.activeElement).toBe(dialog);

      // Tab / Shift+Tab stay inside the open dialog and escaped focus is pulled back
      const [retryButton, closeButton] = Array.from(
        dialog.querySelectorAll<HTMLButtonElement>('button')
      );
      expect(closeButton?.textContent).toContain(i18n.t('turnstileCloseBtn'));
      const pressKey = (key: string, shiftKey = false): KeyboardEvent => {
        const event = new KeyboardEvent('keydown', {
          key,
          shiftKey,
          bubbles: true,
          cancelable: true
        });
        (document.activeElement ?? dialog).dispatchEvent(event);
        return event;
      };
      expect(pressKey('Tab', true).defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(closeButton);
      expect(pressKey('Tab').defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(retryButton);
      previouslyFocused.focus();
      expect(document.activeElement).toBe(dialog);

      // Escape dismisses the modal: the read-only War Room stays usable and a compact notice reopens it
      const statusNotice = (): HTMLElement | null =>
        fixture.nativeElement.querySelector('[role="status"]') as HTMLElement | null;
      expect(statusNotice()).toBeNull();
      expect(pressKey('Escape').defaultPrevented).toBe(true);
      fixture.detectChanges();
      TestBed.tick();
      expect(modalRoot()?.className).toContain('pointer-events-none');
      expect(modalRoot()?.hasAttribute('inert')).toBe(true);
      expect(document.activeElement).toBe(previouslyFocused);
      expect(statusNotice()?.textContent).toContain(i18n.t('turnstileDismissedNotice'));
      // Focus outside the dismissed modal is no longer pulled back
      previouslyFocused.blur();
      previouslyFocused.focus();
      expect(document.activeElement).toBe(previouslyFocused);

      (statusNotice()?.querySelector('button') as HTMLButtonElement).click();
      fixture.detectChanges();
      TestBed.tick();
      expect(modalRoot()?.className).toContain('inset-0');
      expect(modalRoot()?.hasAttribute('inert')).toBe(false);
      expect(document.activeElement).toBe(dialog);
      expect(statusNotice()).toBeNull();

      // The Close button dismisses as well
      closeButton?.click();
      fixture.detectChanges();
      TestBed.tick();
      expect(modalRoot()?.className).toContain('pointer-events-none');
      expect(statusNotice()).not.toBeNull();
      fixture.componentInstance.reopenTurnstileModal();
      fixture.detectChanges();
      TestBed.tick();
      expect(document.activeElement).toBe(dialog);

      fixture.componentInstance.retryTurnstileChallenge();
      fixture.detectChanges();
      TestBed.tick();
      expect(resetSpy).toHaveBeenCalledWith('widget-challenge');
      expect(modalRoot()?.className).toContain('pointer-events-none');
      expect(modalRoot()?.className).not.toContain('hidden');
      expect(document.activeElement).toBe(previouslyFocused);
    } finally {
      previouslyFocused.remove();
    }
  });

  it('should_move_focus_to_reopen_button_when_dismissing_modal_without_a_restorable_focus_target', () => {
    let capturedOptions: { 'error-callback'?: () => void } | undefined;
    window.turnstile = {
      render: vi.fn((_host: HTMLElement, options) => {
        capturedOptions = options;
        return 'widget-fallback';
      }),
      reset: vi.fn(),
      remove: vi.fn()
    };
    (document.activeElement as HTMLElement | null)?.blur();
    const fixture = createDashboardFixture(WarRoomNoticesComponent, {
      providers: [{ provide: I18nService, useValue: i18n }]
    });
    fixture.componentRef.setInput('turnstileSiteKey', '0x4AAAAAA');
    fixture.detectChanges();
    TestBed.tick();
    expect(document.activeElement).toBe(document.body);

    capturedOptions?.['error-callback']?.();
    fixture.detectChanges();
    TestBed.tick();
    const dialog = (fixture.nativeElement as HTMLElement).querySelector('[role="dialog"]')
      ?.firstElementChild as HTMLElement;
    expect(document.activeElement).toBe(dialog);

    dialog.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    );
    fixture.detectChanges();
    TestBed.tick();
    const reopenButton = (fixture.nativeElement as HTMLElement).querySelector(
      '[role="status"] button'
    );
    expect(reopenButton).not.toBeNull();
    expect(document.activeElement).toBe(reopenButton);

    fixture.destroy();
  });

  it('should_render_widget_into_current_host_when_host_is_recreated_while_script_is_loading', () => {
    const appendedScripts: HTMLScriptElement[] = [];
    const appendSpy = vi
      .spyOn(document.head, 'appendChild')
      .mockImplementation(<T extends Node>(node: T): T => {
        if (node instanceof HTMLScriptElement && node.id === TURNSTILE_SCRIPT_ID) {
          appendedScripts.push(node);
          return node;
        }
        return Node.prototype.appendChild.call(document.head, node) as T;
      });

    try {
      const fixture = createDashboardFixture(WarRoomNoticesComponent, {
        providers: [{ provide: I18nService, useValue: i18n }]
      });
      const currentHost = (): HTMLElement | null =>
        (fixture.nativeElement.querySelector('[role="dialog"] .shrink-0') as HTMLElement | null) ??
        null;

      // Host A appears while the Turnstile script is still loading
      fixture.componentRef.setInput('turnstileSiteKey', '0x4FFFFFF');
      fixture.detectChanges();
      TestBed.tick();
      const hostA = currentHost();
      expect(hostA).not.toBeNull();

      // Host disappears (verified session) and comes back (session expired) before the script loads
      fixture.componentRef.setInput('turnstileVerified', true);
      fixture.detectChanges();
      TestBed.tick();
      expect(currentHost()).toBeNull();
      fixture.componentRef.setInput('turnstileVerified', false);
      fixture.detectChanges();
      TestBed.tick();
      const hostB = currentHost();
      expect(hostB).not.toBeNull();
      expect(hostB).not.toBe(hostA);

      const renderSpy = vi.fn((_host: HTMLElement) => 'widget-current-host');
      window.turnstile = { render: renderSpy, reset: vi.fn(), remove: vi.fn() };
      for (const script of appendedScripts) {
        script.dispatchEvent(new Event('load'));
      }

      expect(renderSpy).toHaveBeenCalledTimes(1);
      expect(renderSpy.mock.calls[0]?.[0]).toBe(hostB);

      fixture.destroy();
    } finally {
      appendSpy.mockRestore();
    }
  });

  it('should_safely_ignore_retryTurnstileLoad_when_host_element_or_site_key_is_missing', () => {
    const fixture = createDashboardFixture(WarRoomNoticesComponent, {
      providers: [{ provide: I18nService, useValue: i18n }]
    });
    const component = fixture.componentInstance;

    component.turnstileLoadErrorSignal.set(true);
    component.retryTurnstileLoad();
    expect(component.turnstileLoadErrorSignal()).toBe(true);

    fixture.destroy();
  });

  it('should use compact turnstile size on narrow viewports', () => {
    const originalWidth = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      writable: true,
      value: 360
    });

    let capturedSize: string | undefined;
    window.turnstile = {
      render: vi.fn((_host, options) => {
        capturedSize = options.size;
        return 'widget-narrow';
      }),
      reset: vi.fn(),
      remove: vi.fn()
    };

    try {
      const fixture = createDashboardFixture(WarRoomNoticesComponent, {
        providers: [{ provide: I18nService, useValue: i18n }]
      });
      fixture.componentRef.setInput('turnstileSiteKey', '0x4DDDDDD');
      fixture.detectChanges();
      TestBed.tick();

      expect(capturedSize).toBe('compact');
      fixture.destroy();
    } finally {
      Object.defineProperty(window, 'innerWidth', {
        configurable: true,
        writable: true,
        value: originalWidth
      });
    }
  });

  it('should recreate turnstile widget when viewport crosses compact breakpoint', () => {
    const originalWidth = window.innerWidth;
    const setWidth = (width: number): void => {
      Object.defineProperty(window, 'innerWidth', {
        configurable: true,
        writable: true,
        value: width
      });
    };

    const renderedSizes: Array<string | undefined> = [];
    let renderCount = 0;
    const removeSpy = vi.fn();
    window.turnstile = {
      render: vi.fn((_host, options) => {
        renderCount += 1;
        renderedSizes.push(options.size);
        return `widget-${renderCount}`;
      }),
      reset: vi.fn(),
      remove: removeSpy
    };

    try {
      setWidth(1024);
      const fixture = createDashboardFixture(WarRoomNoticesComponent, {
        providers: [{ provide: I18nService, useValue: i18n }]
      });
      const tokenEvents: Array<string | null> = [];
      fixture.componentInstance.turnstileTokenChange.subscribe((t) => tokenEvents.push(t));

      fixture.componentRef.setInput('turnstileSiteKey', '0x4EEEEEE');
      fixture.detectChanges();
      TestBed.tick();
      expect(renderedSizes).toEqual(['normal']);

      // Resize within same (> 400) band should not recreate widget
      setWidth(640);
      window.dispatchEvent(new Event('resize'));
      expect(renderedSizes).toEqual(['normal']);
      expect(removeSpy).not.toHaveBeenCalled();

      // Crossing below 400px recreates with compact size
      setWidth(360);
      window.dispatchEvent(new Event('resize'));
      expect(removeSpy).toHaveBeenCalledWith('widget-1');
      expect(renderedSizes).toEqual(['normal', 'compact']);
      expect(tokenEvents).toContain(null);

      // Crossing back >= 400px recreates with normal size
      setWidth(800);
      window.dispatchEvent(new Event('resize'));
      expect(removeSpy).toHaveBeenCalledWith('widget-2');
      expect(renderedSizes).toEqual(['normal', 'compact', 'normal']);

      fixture.destroy();
      expect(removeSpy).toHaveBeenCalledWith('widget-3');

      // Resizing after destroy should be ignored
      setWidth(320);
      window.dispatchEvent(new Event('resize'));
      expect(renderedSizes).toEqual(['normal', 'compact', 'normal']);
    } finally {
      setWidth(originalWidth);
    }
  });
});
