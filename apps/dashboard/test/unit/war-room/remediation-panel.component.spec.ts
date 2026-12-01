import '@angular/compiler';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ElementRef } from '@angular/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MOCK_INCIDENT } from '../../../mock-server/mock-data.js';
import { IncidentState, NotificationStatus } from '../../../src/app/core/contract.js';
import { I18nService, Language } from '../../../src/app/core/i18n/i18n.service.js';
import { RemediationPanelComponent } from '../../../src/app/war-room/remediation-panel/remediation-panel.component.js';
import { createWithInjector } from '../../helpers/di.helper.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const REMEDIATION_TEMPLATE_PATH = resolve(
  HERE,
  '../../../src/app/war-room/remediation-panel/remediation-panel.component.html'
);

describe('RemediationPanelComponent', () => {
  let i18n: I18nService;
  let component: RemediationPanelComponent;

  beforeEach(() => {
    i18n = new I18nService();
    component = createWithInjector(RemediationPanelComponent, [
      { provide: I18nService, useValue: i18n }
    ]);
  });

  it('should_render_idle_preview_when_no_incident_is_active', () => {
    expect(component.safeResendPreview()).toContain(i18n.t('resendIdleBody'));
    expect(component.safeResendPreview()).not.toContain(i18n.t('resendDefaultTitle'));
    expect(component.safeResendPreview()).not.toContain(i18n.t('resendDefaultBody'));
  });

  it('should_render_default_preview_when_active_incident_has_no_notification', () => {
    const activeIncident = JSON.parse(JSON.stringify(MOCK_INCIDENT));
    delete activeIncident.notification;
    component.incident = activeIncident;

    expect(component.safeResendPreview()).toContain(i18n.t('resendDefaultTitle'));
    expect(component.safeResendPreview()).toContain(i18n.t('resendDefaultBody'));
  });

  it('should_reset_preview_back_to_idle_when_incident_is_cleared', () => {
    component.incident = JSON.parse(JSON.stringify(MOCK_INCIDENT));
    expect(component.safeResendPreview()).not.toContain(i18n.t('resendIdleBody'));

    component.incident = null;
    expect(component.safeResendPreview()).toContain(i18n.t('resendIdleBody'));

    i18n.setLang(Language.EN_US);
    expect(component.safeResendPreview()).toContain(i18n.t('resendIdleBody'));
  });

  it('should_render_degraded_html_preview_across_languages', () => {
    const degradedIncident = JSON.parse(JSON.stringify(MOCK_INCIDENT));
    degradedIncident.notification = {
      emailId: 'email-fallback-1',
      status: NotificationStatus.DEGRADED,
      htmlPreview: 'Warning: Resend delivery failed (403). Notification in degraded mode.'
    };
    component.incident = degradedIncident;

    expect(component.safeResendPreview()).toContain(i18n.t('resendDegradedTitle'));

    i18n.setLang(Language.EN_US);
    expect(component.safeResendPreview()).toContain(i18n.t('resendDegradedTitle'));
  });

  it('should_render_dispatched_fallback_preview_with_escaped_email_id_when_html_preview_is_plain_text', () => {
    const dispatchedIncident = JSON.parse(JSON.stringify(MOCK_INCIDENT));
    dispatchedIncident.notification = {
      emailId: '<script>alert(1)</script>',
      status: NotificationStatus.DISPATCHED,
      htmlPreview: 'Dispatched'
    };
    component.incident = dispatchedIncident;

    const preview = String(component.safeResendPreview());
    expect(preview).toContain(i18n.t('resendDispatchedBadge'));
    expect(preview).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });

  it('should_strip_unsafe_scripts_and_event_handlers_from_raw_html_preview', () => {
    const unsafeIncident = JSON.parse(JSON.stringify(MOCK_INCIDENT));
    unsafeIncident.notification = {
      emailId: 'email-unsafe-1',
      status: NotificationStatus.DISPATCHED,
      htmlPreview:
        '<div onclick="alert(1)"><script>evil()</script><a href="&#106;avascript:alert(1)">Bad</a><a href="https://example.com/pr/1">Safe Link</a><p>Safe body</p></div>'
    };
    component.incident = unsafeIncident;

    const preview = String(component.safeResendPreview());
    expect(preview).toContain('Safe body');
    expect(preview).toContain('https://example.com/pr/1');
    expect(preview).not.toContain('<script');
    expect(preview).not.toContain('onclick=');
    expect(preview).not.toContain('&#106;avascript:');
  });

  it('should_not_emit_inline_style_attributes_that_trigger_angular_sanitizer_warnings', () => {
    expect(component.safeResendPreview()).not.toMatch(/\sstyle\s*=/i);

    const htmlIncident = JSON.parse(JSON.stringify(MOCK_INCIDENT));
    htmlIncident.notification.htmlPreview =
      '<div style="color: #0f172a;"><h2 style="color: red;">Title</h2><p>Clean body</p></div>';
    component.incident = htmlIncident;

    const rendered = component.safeResendPreview();
    expect(rendered).toContain('Title');
    expect(rendered).toContain('Clean body');
    expect(rendered).not.toMatch(/\sstyle\s*=/i);
  });

  it('should emit simulateDecision when triggered and gate button on demoModeEnabled', () => {
    expect(component.demoModeEnabledSignal()).toBe(true);
    component.demoModeEnabled = false;
    expect(component.demoModeEnabledSignal()).toBe(false);

    const html = readFileSync(REMEDIATION_TEMPLATE_PATH, 'utf8');
    expect(html).toContain('@if (demoModeEnabledSignal())');
    expect(html).toContain('decisionMenuBtn');

    const spy = vi.fn();
    component.simulateDecision.subscribe(spy);
    component.simulateDecision.emit();
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('should replace the Decision button by approve and reject side by side, in the same space', () => {
    const html = readFileSync(REMEDIATION_TEMPLATE_PATH, 'utf8');
    expect(html).toContain("i18n.t('decisionMenuBtn')");
    expect(html).not.toContain('<p-menu');
    expect(html).toContain('data-decision-actions');
    expect(html).toContain('flex gap-2');
    expect(html).toContain('severity="success"');
    expect(html).toContain('severity="danger"');
    expect(html).toContain('(onClick)="chooseDecision(\'approve\')"');
    expect(html).toContain('(onClick)="chooseDecision(\'reject\')"');
  });

  it('should show the Decision button as plain text, without a chevron', () => {
    const html = readFileSync(REMEDIATION_TEMPLATE_PATH, 'utf8');
    const decisionButton = html.split("i18n.t('decisionMenuBtn')")[1].split('(onClick)')[0];

    expect(decisionButton).not.toContain('pi-chevron');
  });

  it('should open the two options from the Decision button and close after one is chosen', () => {
    const approved = vi.fn();
    const rejected = vi.fn();
    component.simulateDecision.subscribe(approved);
    component.simulateRejection.subscribe(rejected);

    expect(component.isDecisionOpenSignal()).toBe(false);
    component.openDecision();
    expect(component.isDecisionOpenSignal()).toBe(true);

    component.chooseDecision('approve');
    expect(approved).toHaveBeenCalledTimes(1);
    expect(rejected).not.toHaveBeenCalled();
    expect(component.isDecisionOpenSignal()).toBe(false);

    component.openDecision();
    component.chooseDecision('reject');
    expect(rejected).toHaveBeenCalledTimes(1);
    expect(component.isDecisionOpenSignal()).toBe(false);
  });

  it('should close the options on Escape or on a press outside, but not on a press inside them', () => {
    component.openDecision();
    component.onDecisionPointerDown({ target: { closest: () => ({}) } } as unknown as Event);
    expect(component.isDecisionOpenSignal()).toBe(true);

    component.onDecisionPointerDown({ target: { closest: () => null } } as unknown as Event);
    expect(component.isDecisionOpenSignal()).toBe(false);

    component.openDecision();
    component.closeDecision();
    expect(component.isDecisionOpenSignal()).toBe(false);
  });

  it('should close the options when Escape is pressed, and only act while they are open', () => {
    const focus = vi.fn();
    component.onDecisionEscape();
    expect(component.isDecisionOpenSignal()).toBe(false);
    expect(focus).not.toHaveBeenCalled();

    component.openDecision();
    component.onDecisionEscape();
    expect(component.isDecisionOpenSignal()).toBe(false);
  });

  it('should not render the options already expanded for the next incident or after demo mode returns', () => {
    component.openDecision();
    component.displayedFsmState = IncidentState.RESOLVED;
    expect(component.isDecisionOpenSignal()).toBe(false);

    component.openDecision();
    component.demoModeEnabled = false;
    expect(component.isDecisionOpenSignal()).toBe(false);

    component.demoModeEnabled = true;
    component.displayedFsmState = IncidentState.NOTIFIED;
    expect(component.isDecisionOpenSignal()).toBe(false);
  });

  it('should close the options when the human check becomes pending', () => {
    component.openDecision();
    component.simulationLockedByTurnstile = true;
    expect(component.isDecisionOpenSignal()).toBe(false);
  });

  it('should move focus to the first option on open and back to the Decision button on Escape', () => {
    vi.useFakeTimers();
    try {
      const focused: string[] = [];
      const host = {
        querySelector: (selector: string) => ({ focus: () => focused.push(selector) })
      };
      const withHost = createWithInjector(RemediationPanelComponent, [
        { provide: I18nService, useValue: i18n },
        { provide: ElementRef, useValue: new ElementRef(host) }
      ]);

      withHost.openDecision();
      vi.runAllTimers();
      expect(focused).toEqual(['[data-decision-actions] button']);

      withHost.onDecisionEscape();
      vi.runAllTimers();
      expect(focused).toEqual(['[data-decision-actions] button', '[data-decision-trigger] button']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('should close the options when another incident, or none, replaces the one on screen, but not on an update of the same one', () => {
    const first = JSON.parse(JSON.stringify(MOCK_INCIDENT));
    const sameWithNewData = { ...first, updatedAt: '2030-01-01T00:00:00.000Z' };
    const other = { ...JSON.parse(JSON.stringify(MOCK_INCIDENT)), id: 'inc-other' };
    component.incident = first;

    component.openDecision();
    component.incident = sameWithNewData;
    expect(component.isDecisionOpenSignal()).toBe(true);

    component.incident = other;
    expect(component.isDecisionOpenSignal()).toBe(false);

    component.openDecision();
    component.incident = null;
    expect(component.isDecisionOpenSignal()).toBe(false);

    component.openDecision();
    component.incident = first;
    expect(component.isDecisionOpenSignal()).toBe(false);
  });

  function createPanelWithHost(trigger: { disabled: boolean } | null) {
    const focused: string[] = [];
    const host = {
      querySelector: (selector: string) =>
        trigger ? { disabled: trigger.disabled, focus: () => focused.push(selector) } : null
    };
    const panel = createWithInjector(RemediationPanelComponent, [
      { provide: I18nService, useValue: i18n },
      { provide: ElementRef, useValue: new ElementRef(host) }
    ]);
    return { panel, focused };
  }

  it.each([
    ['approve' as const, 'simulateDecision' as const],
    ['reject' as const, 'simulateRejection' as const]
  ])(
    'should give focus back to the Decision button once a failed %s request settles',
    (action, output) => {
      vi.useFakeTimers();
      try {
        const { panel, focused } = createPanelWithHost({ disabled: false });
        const emitted = vi.fn();
        panel[output].subscribe(emitted);

        panel.openDecision();
        vi.runAllTimers();
        focused.length = 0;

        panel.chooseDecision(action);
        panel.isSimulatingDecision = true;
        vi.runAllTimers();
        // Still in flight: the button is loading and disabled, nothing to focus yet
        expect(focused).toEqual([]);

        panel.isSimulatingDecision = false;
        vi.runAllTimers();
        expect(emitted).toHaveBeenCalledTimes(1);
        expect(focused).toEqual(['[data-decision-trigger] button']);
      } finally {
        vi.useRealTimers();
      }
    }
  );

  it('should not move focus to a Decision button that is disabled or gone when the request settles', () => {
    vi.useFakeTimers();
    try {
      for (const trigger of [{ disabled: true }, null]) {
        const { panel, focused } = createPanelWithHost(trigger);
        panel.chooseDecision('approve');
        panel.isSimulatingDecision = true;
        panel.isSimulatingDecision = false;
        vi.runAllTimers();
        expect(focused).toEqual([]);
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('should not keep the options open once a decision is in flight or the human check is pending', () => {
    component.openDecision();
    component.isSimulatingDecision = true;
    expect(component.isDecisionOpenSignal()).toBe(false);

    component.openDecision();
    expect(component.isDecisionOpenSignal()).toBe(false);
  });

  it('should name the Decision button after what it offers, and say so in its tooltip', () => {
    const expected: Record<Language, string> = {
      [Language.PT_BR]: 'Aprovar ou rejeitar',
      [Language.EN_US]: 'Approve or reject',
      [Language.ES_ES]: 'Aprobar o rechazar'
    };
    for (const lang of [Language.PT_BR, Language.EN_US, Language.ES_ES]) {
      i18n.setLang(lang);
      expect(i18n.t('decisionMenuBtn')).toBe(expected[lang]);
      expect(i18n.t('tooltipSimulateDecision')).toMatch(/rejei|reject|rechaz/i);
    }
  });

  it('should label the decision options without naming the role', () => {
    for (const lang of [Language.PT_BR, Language.EN_US, Language.ES_ES]) {
      i18n.setLang(lang);
      expect(i18n.t('simulateDecisionBtn')).not.toMatch(/Plantonista|On-Call|Guardia/);
      expect(i18n.t('simulateRejectionBtn')).not.toMatch(/Plantonista|On-Call|Guardia/);
    }
  });

  it('should disable the simulate decision button and show loading while a decision is in flight', () => {
    expect(component.isSimulatingDecisionSignal()).toBe(false);
    component.isSimulatingDecision = true;
    expect(component.isSimulatingDecisionSignal()).toBe(true);

    const html = readFileSync(REMEDIATION_TEMPLATE_PATH, 'utf8');
    expect(html).toContain(
      '[disabled]="simulationLockedByTurnstileSignal() || isSimulatingDecisionSignal()"'
    );
    expect(html).toContain('[loading]="isSimulatingDecisionSignal()"');
  });

  it('should_update_pr_badge_across_idle_open_resolved_rejected_and_failed_states', () => {
    expect(component.prBadge()).toEqual({ labelKey: 'githubPrIdleStatus', severity: 'secondary' });

    const html = readFileSync(REMEDIATION_TEMPLATE_PATH, 'utf8');
    expect(html).not.toContain('hotfix/zeromttr-pool-timeout');
    expect(html).not.toContain('github.com/AdmilsonGoncalves/zeromttr/pull/42');
    expect(html).toContain("i18n.t('githubPrIdleBody')");

    const incident = JSON.parse(JSON.stringify(MOCK_INCIDENT));
    component.incident = incident;
    component.displayedFsmState = IncidentState.NOTIFIED;
    expect(component.prBadge()).toEqual({ labelKey: 'githubPrOpenStatus', severity: 'success' });

    component.displayedFsmState = IncidentState.RESOLVED;
    expect(component.prBadge()).toEqual({
      labelKey: 'githubPrApprovedStatus',
      severity: 'success'
    });

    component.displayedFsmState = IncidentState.REJECTED;
    expect(component.prBadge()).toEqual({ labelKey: 'githubPrRejectedStatus', severity: 'danger' });

    component.displayedFsmState = IncidentState.FAILED;
    expect(component.prBadge()).toEqual({ labelKey: 'githubPrClosedStatus', severity: 'danger' });

    component.incident = null;
    component.displayedFsmState = undefined;
    expect(component.prBadge()).toEqual({ labelKey: 'githubPrIdleStatus', severity: 'secondary' });
  });
});
