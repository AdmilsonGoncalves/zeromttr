import {
  ChangeDetectionStrategy,
  Component,
  type ElementRef,
  EventEmitter,
  HostListener,
  Input,
  OnDestroy,
  Output,
  ViewChild,
  afterRenderEffect,
  computed,
  effect,
  inject,
  signal
} from '@angular/core';
import { isNonEmptyString } from '@zeromttr/utils';
import { Button } from 'primeng/button';
import { I18nService } from '../../core/i18n/i18n.service.js';
import { ModalFocusTrap } from '../../core/modal-focus-trap.js';
import { TurnstileWidgetController } from '../../core/turnstile-widget.js';

/**
 * Operational notices bar rendering the Cloudflare Turnstile verification gate outside the pure header.
 */
@Component({
  selector: 'app-war-room-notices',
  imports: [Button],
  templateUrl: './war-room-notices.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class WarRoomNoticesComponent implements OnDestroy {
  readonly i18n = inject(I18nService);

  readonly turnstileSiteKeySignal = signal<string | null>(null);
  readonly turnstileResetTriggerSignal = signal<number>(0);
  readonly turnstileLoadErrorSignal = signal<boolean>(false);
  readonly turnstileVerifiedSignal = signal<boolean>(false);
  readonly turnstileNeedsInteractionSignal = signal<boolean>(false);
  readonly turnstileChallengeErrorSignal = signal<boolean>(false);
  /** Dismissing only hides the modal: demo actions stay locked until the server confirms verification. */
  readonly turnstileDismissedSignal = signal<boolean>(false);
  readonly turnstilePromptSignal = computed<boolean>(
    () =>
      this.turnstileNeedsInteractionSignal() ||
      this.turnstileLoadErrorSignal() ||
      this.turnstileChallengeErrorSignal()
  );
  readonly turnstileModalOpenSignal = computed<boolean>(
    () => this.turnstilePromptSignal() && !this.turnstileDismissedSignal()
  );

  private readonly turnstileHostSignal = signal<HTMLElement | null>(null);
  private readonly turnstileDialogSignal = signal<HTMLElement | null>(null);
  private readonly turnstileNoticeSignal = signal<HTMLElement | null>(null);
  private lastResetTrigger = 0;
  private readonly focusTrap = new ModalFocusTrap();
  private readonly turnstileWidget = new TurnstileWidgetController(
    {
      onToken: (token) => this.turnstileTokenChange.emit(token),
      onNeedsInteraction: (needsInteraction) =>
        this.turnstileNeedsInteractionSignal.set(needsInteraction),
      onChallengeError: (failed) => this.turnstileChallengeErrorSignal.set(failed),
      onLoadError: (failed) => this.turnstileLoadErrorSignal.set(failed)
    },
    () => this.turnstileHostSignal(),
    () => this.turnstileSiteKeySignal()
  );

  @ViewChild('turnstileContainer')
  set turnstileContainer(ref: ElementRef<HTMLElement> | undefined) {
    this.turnstileHostSignal.set(ref?.nativeElement ?? null);
  }

  @ViewChild('turnstileNotice')
  set turnstileNotice(ref: ElementRef<HTMLElement> | undefined) {
    this.turnstileNoticeSignal.set(ref?.nativeElement ?? null);
  }

  @ViewChild('turnstileDialog')
  set turnstileDialog(ref: ElementRef<HTMLElement> | undefined) {
    this.turnstileDialogSignal.set(ref?.nativeElement ?? null);
  }

  @Input()
  set turnstileSiteKey(value: string | null) {
    this.turnstileSiteKeySignal.set(value);
  }

  @Input()
  set turnstileResetTrigger(value: number) {
    this.turnstileResetTriggerSignal.set(value);
  }

  @Input()
  set turnstileVerified(value: boolean) {
    this.turnstileVerifiedSignal.set(value);
  }

  @Output() readonly turnstileTokenChange = new EventEmitter<string | null>();

  constructor() {
    effect(() => {
      const siteKey = this.turnstileSiteKeySignal();
      const host = this.turnstileHostSignal();
      if (!host) {
        this.turnstileWidget.unmount();
        return;
      }
      if (isNonEmptyString(siteKey) && !this.turnstileWidget.isMounted) {
        this.turnstileWidget.mount(host, siteKey);
      }
    });

    effect(() => {
      const trigger = this.turnstileResetTriggerSignal();
      if (trigger > this.lastResetTrigger) {
        this.lastResetTrigger = trigger;
        this.turnstileWidget.reset();
      }
    });

    // A completed verification re-enables the modal for the next challenge (e.g. after session expiry)
    effect(() => {
      if (this.turnstileVerifiedSignal()) {
        this.turnstileDismissedSignal.set(false);
      }
    });

    // Keyboard focus follows the modal: moved into it when it opens and restored when it closes
    // (falling back to the compact notice's reopen button when the captured element is gone or was <body>)
    afterRenderEffect(() => {
      const dialog = this.turnstileModalOpenSignal() ? this.turnstileDialogSignal() : null;
      this.focusTrap.syncFocus(dialog, this.turnstileNoticeSignal());
    });
  }

  /**
   * Hides the verification modal so the read-only War Room stays usable; demo actions remain locked.
   */
  dismissTurnstileModal(): void {
    this.turnstileDismissedSignal.set(true);
  }

  /**
   * Reopens the verification modal from the compact pending notice.
   */
  reopenTurnstileModal(): void {
    this.turnstileDismissedSignal.set(false);
  }

  /**
   * Closes the modal on Escape and keeps Tab / Shift+Tab cycling inside the open dialog.
   */
  onDialogKeydown(event: KeyboardEvent): void {
    const dialog = this.turnstileDialogSignal();
    if (!dialog || !this.turnstileModalOpenSignal()) {
      return;
    }
    this.focusTrap.handleKeydown(event, dialog, () => this.dismissTurnstileModal());
  }

  /**
   * Pulls focus back into the open modal when it escapes (e.g. tabbing out of the cross-origin Turnstile iframe).
   */
  @HostListener('document:focusin', ['$event'])
  onDocumentFocusIn(event: FocusEvent): void {
    const dialog = this.turnstileDialogSignal();
    if (!dialog || !this.turnstileModalOpenSignal()) {
      return;
    }
    this.focusTrap.pullFocusBack(event, dialog);
  }

  ngOnDestroy(): void {
    this.turnstileWidget.destroy();
    this.turnstileTokenChange.emit(null);
  }

  /**
   * Retries loading the Cloudflare Turnstile script after a load failure.
   */
  retryTurnstileLoad(): void {
    const host = this.turnstileHostSignal();
    const siteKey = this.turnstileSiteKeySignal();
    if (!host || !isNonEmptyString(siteKey)) {
      return;
    }
    this.turnstileLoadErrorSignal.set(false);
    this.turnstileWidget.mount(host, siteKey);
  }

  /**
   * Retries a Cloudflare Turnstile challenge that failed after the script loaded (network, timeout, client error).
   */
  retryTurnstileChallenge(): void {
    this.turnstileChallengeErrorSignal.set(false);
    this.turnstileWidget.reset();
  }
}
