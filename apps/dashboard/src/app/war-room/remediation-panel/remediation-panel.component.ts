import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  EventEmitter,
  HostListener,
  Input,
  Output,
  SecurityContext,
  computed,
  inject,
  signal
} from '@angular/core';
import { DomSanitizer } from '@angular/platform-browser';
import { escapeHtml, isNonEmptyString, stripUnsafeHtml } from '@zeromttr/utils';
import { Button } from 'primeng/button';
import { Tag } from 'primeng/tag';
import { Tooltip } from 'primeng/tooltip';
import { UiSeverity } from '../../core/constants.js';
import { incidentStateMeta } from '../../core/incident-state-meta.js';
import { IncidentState, NotificationStatus, type IncidentDetail } from '../../core/contract.js';
import { I18nService, type TranslationDictionary } from '../../core/i18n/i18n.service.js';

export interface PrBadgeConfig {
  labelKey: keyof TranslationDictionary;
  severity: UiSeverity;
}

/**
 * Right War Room quadrant displaying GitHub PR status, Resend post-mortem preview, and human decision controls.
 */
@Component({
  selector: 'app-remediation-panel',
  imports: [Tag, Button, Tooltip],
  templateUrl: './remediation-panel.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class RemediationPanelComponent {
  readonly i18n = inject(I18nService);
  readonly incidentState = IncidentState;
  private readonly sanitizer = inject(DomSanitizer, { optional: true });

  readonly demoModeEnabledSignal = signal<boolean>(true);
  readonly incidentSignal = signal<IncidentDetail | null>(null);
  readonly displayedFsmStateSignal = signal<IncidentState | undefined>(undefined);
  readonly simulationLockedByTurnstileSignal = signal<boolean>(false);
  readonly isSimulatingDecisionSignal = signal<boolean>(false);

  @Input()
  set demoModeEnabled(value: boolean) {
    this.demoModeEnabledSignal.set(value);
    // The expanded options belong to the button that was on screen: a stale one must not reappear later
    this.closeDecision();
  }

  @Input()
  set incident(value: IncidentDetail | null) {
    this.incidentSignal.set(value);
  }

  @Input()
  set displayedFsmState(value: IncidentState | undefined) {
    this.displayedFsmStateSignal.set(value);
    this.closeDecision();
  }

  @Input()
  set simulationLockedByTurnstile(value: boolean) {
    this.simulationLockedByTurnstileSignal.set(value);
    if (value) {
      this.closeDecision();
    }
  }

  @Input()
  set isSimulatingDecision(value: boolean) {
    this.isSimulatingDecisionSignal.set(value);
    if (value) {
      this.closeDecision();
    }
  }

  @Output() readonly simulateDecision = new EventEmitter<void>();
  @Output() readonly simulateRejection = new EventEmitter<void>();

  /** Approve and reject live under one Decision button, which expands in place into the two options. */
  readonly isDecisionOpenSignal = signal<boolean>(false);

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef, { optional: true });

  openDecision(): void {
    if (this.simulationLockedByTurnstileSignal() || this.isSimulatingDecisionSignal()) {
      return;
    }
    this.isDecisionOpenSignal.set(true);
    // The Decision button is replaced by the options, so keyboard focus moves to the first of them
    this.focusOnNextTick('[data-decision-actions] button');
  }

  /** Swapping the buttons drops the focused element; focus is placed again once the new one is rendered. */
  private focusOnNextTick(selector: string): void {
    setTimeout(() => {
      this.host?.nativeElement.querySelector<HTMLElement>(selector)?.focus();
    }, 0);
  }

  closeDecision(): void {
    this.isDecisionOpenSignal.set(false);
  }

  chooseDecision(action: 'approve' | 'reject'): void {
    this.closeDecision();
    if (action === 'approve') {
      this.simulateDecision.emit();
      return;
    }
    this.simulateRejection.emit();
  }

  /** A press outside the two options dismisses them; presses on the options themselves are left alone. */
  @HostListener('document:pointerdown', ['$event'])
  onDecisionPointerDown(event: Event): void {
    if (!this.isDecisionOpenSignal()) {
      return;
    }
    const target = event.target as { closest?: (selector: string) => unknown } | null;
    if (!target?.closest?.('[data-decision-actions]')) {
      this.closeDecision();
    }
  }

  @HostListener('document:keydown.escape')
  onDecisionEscape(): void {
    if (!this.isDecisionOpenSignal()) {
      return;
    }
    this.closeDecision();
    this.focusOnNextTick('[data-decision-trigger] button');
  }

  readonly prBadge = computed<PrBadgeConfig>(() => {
    const incident = this.incidentSignal();
    if (!incident?.remediation) {
      return { labelKey: 'githubPrIdleStatus', severity: UiSeverity.SECONDARY };
    }
    const state = this.displayedFsmStateSignal() ?? incident.state;
    return incidentStateMeta(state).prBadge;
  });

  readonly safeResendPreview = computed<string>(() => {
    const cleanHtml = stripUnsafeHtml(this.buildPreviewHtml());
    if (this.sanitizer) {
      return this.sanitizer.sanitize(SecurityContext.HTML, cleanHtml) ?? '';
    }
    return cleanHtml;
  });

  private buildPreviewHtml(): string {
    const incident = this.incidentSignal();
    if (!incident) {
      return `
      <div class="font-sans text-slate-400">
        <p class="text-[11px] m-0">${this.i18n.t('resendIdleBody')}</p>
      </div>
    `;
    }

    const notification = incident.notification;
    const raw = notification?.htmlPreview;

    if (
      notification?.status === NotificationStatus.DEGRADED ||
      (isNonEmptyString(raw) && raw.startsWith('Warning: Resend delivery failed'))
    ) {
      return `
      <div class="font-sans text-amber-200">
        <h3 class="text-amber-400 mt-0 mb-1 text-xs font-semibold">${this.i18n.t('resendDegradedTitle')}</h3>
        <p class="text-[11px] text-slate-300 mb-1.5">${this.i18n.t('resendDegradedBody')}</p>
      </div>
    `;
    }

    if (
      notification?.status === NotificationStatus.DISPATCHED &&
      (!isNonEmptyString(raw) || !raw.trim().startsWith('<'))
    ) {
      return `
      <div class="font-sans text-slate-300">
        <h3 class="text-emerald-400 mt-0 mb-1 text-xs font-semibold">✅ ${this.i18n.t('resendDispatchedBadge')}</h3>
        <p class="text-[11px] mb-1">${this.i18n.t('resendDispatchedBody')}</p>
        <p class="text-[10px] text-slate-400 font-mono">ID: ${escapeHtml(notification.emailId ?? '')}</p>
      </div>
    `;
    }

    if (isNonEmptyString(raw)) {
      return raw;
    }

    return `
    <div class="font-sans text-slate-300">
      <h3 class="text-rose-500 mt-0 mb-1 font-semibold">${this.i18n.t('resendDefaultTitle')}</h3>
      <p class="text-[11px]">${this.i18n.t('resendDefaultBody')}</p>
    </div>
  `;
  }
}
