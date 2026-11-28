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

interface TurnstileApi {
  render: (
    container: HTMLElement,
    options: {
      sitekey: string;
      theme?: 'light' | 'dark' | 'auto';
      size?: 'normal' | 'compact' | 'flexible';
      appearance?: 'always' | 'execute' | 'interaction-only';
      'before-interactive-callback'?: () => void;
      'after-interactive-callback'?: () => void;
      callback?: (token: string) => void;
      'expired-callback'?: () => void;
      'error-callback'?: () => void;
    }
  ) => string;
  reset: (widgetId?: string) => void;
  remove: (widgetId: string) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const TURNSTILE_SCRIPT_ID = 'cf-turnstile-api-script';
const TURNSTILE_SCRIPT_SRC =
  'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), iframe, [tabindex]:not([tabindex="-1"])';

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
  private focusBeforeModal: HTMLElement | null = null;
  private focusRestorePending = false;
  private turnstileWidgetId: string | null = null;
  private currentWidgetSize: 'compact' | 'normal' | null = null;
  private lastResetTrigger = 0;
  private isDestroyed = false;
  private readonly onWindowResize = (): void => {
    this.syncTurnstileWidgetSize();
  };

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
        this.unmountTurnstileWidget();
        return;
      }
      if (isNonEmptyString(siteKey) && !this.turnstileWidgetId) {
        this.mountTurnstileWidget(host, siteKey);
      }
    });

    effect(() => {
      const trigger = this.turnstileResetTriggerSignal();
      if (trigger > this.lastResetTrigger) {
        this.lastResetTrigger = trigger;
        if (this.turnstileWidgetId && globalThis.window?.turnstile) {
          globalThis.window.turnstile.reset(this.turnstileWidgetId);
        }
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
      const notice = this.turnstileNoticeSignal();
      if (dialog) {
        if (!dialog.contains(globalThis.document?.activeElement ?? null)) {
          const active = globalThis.document?.activeElement;
          this.focusBeforeModal = active instanceof HTMLElement ? active : null;
          this.focusRestorePending = true;
          dialog.focus();
        }
        return;
      }
      if (!this.focusRestorePending) {
        return;
      }
      const previous = this.focusBeforeModal;
      this.focusRestorePending = false;
      this.focusBeforeModal = null;
      if (previous?.isConnected && previous !== globalThis.document?.body) {
        previous.focus();
        return;
      }
      notice?.querySelector<HTMLElement>('button')?.focus();
    });

    if (typeof globalThis.window?.addEventListener === 'function') {
      globalThis.window.addEventListener('resize', this.onWindowResize);
    }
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
    if (event.key === 'Escape') {
      event.preventDefault();
      this.dismissTurnstileModal();
      return;
    }
    if (event.key !== 'Tab') {
      return;
    }
    const focusable = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (!first || !last) {
      // Nothing focusable is visible to the light DOM (e.g. the Turnstile iframe lives in a shadow root):
      // let the browser move focus and rely on the `document:focusin` guard to pull escapes back
      return;
    }
    const active = globalThis.document?.activeElement ?? null;
    if (event.shiftKey && (active === first || active === dialog)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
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
    const target = event.target;
    if (target instanceof Node && !dialog.contains(target)) {
      dialog.focus();
    }
  }

  ngOnDestroy(): void {
    this.isDestroyed = true;
    if (typeof globalThis.window?.removeEventListener === 'function') {
      globalThis.window.removeEventListener('resize', this.onWindowResize);
    }
    this.unmountTurnstileWidget();
    this.turnstileTokenChange.emit(null);
  }

  private resolveTurnstileSize(): 'compact' | 'normal' {
    const viewportWidth = globalThis.window?.innerWidth ?? 1024;
    return viewportWidth < 400 ? 'compact' : 'normal';
  }

  private unmountTurnstileWidget(): void {
    if (this.turnstileWidgetId && globalThis.window?.turnstile) {
      globalThis.window.turnstile.remove(this.turnstileWidgetId);
    }
    this.turnstileWidgetId = null;
    this.currentWidgetSize = null;
    this.turnstileNeedsInteractionSignal.set(false);
    this.turnstileChallengeErrorSignal.set(false);
  }

  private syncTurnstileWidgetSize(): void {
    if (this.isDestroyed || !this.turnstileWidgetId || !globalThis.window?.turnstile) {
      return;
    }
    const nextSize = this.resolveTurnstileSize();
    if (nextSize === this.currentWidgetSize) {
      return;
    }
    const host = this.turnstileHostSignal();
    const siteKey = this.turnstileSiteKeySignal();
    if (!host || !isNonEmptyString(siteKey)) {
      return;
    }
    this.unmountTurnstileWidget();
    this.turnstileTokenChange.emit(null);
    this.mountTurnstileWidget(host, siteKey);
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
    this.mountTurnstileWidget(host, siteKey);
  }

  /**
   * Retries a Cloudflare Turnstile challenge that failed after the script loaded (network, timeout, client error).
   */
  retryTurnstileChallenge(): void {
    this.turnstileChallengeErrorSignal.set(false);
    if (this.turnstileWidgetId && globalThis.window?.turnstile) {
      globalThis.window.turnstile.reset(this.turnstileWidgetId);
    }
  }

  private mountTurnstileWidget(host: HTMLElement, siteKey: string): void {
    const renderWidget = (): void => {
      if (this.isDestroyed || !globalThis.window?.turnstile || this.turnstileWidgetId) {
        return;
      }
      // A pending script-load callback must not render into a host that was detached meanwhile
      if (this.turnstileHostSignal() !== host) {
        return;
      }
      this.turnstileLoadErrorSignal.set(false);
      const size = this.resolveTurnstileSize();
      this.currentWidgetSize = size;
      this.turnstileWidgetId = globalThis.window.turnstile.render(host, {
        sitekey: siteKey,
        theme: 'dark',
        size,
        appearance: 'interaction-only',
        'before-interactive-callback': () => {
          this.turnstileNeedsInteractionSignal.set(true);
        },
        'after-interactive-callback': () => {
          this.turnstileNeedsInteractionSignal.set(false);
        },
        callback: (token: string) => {
          this.turnstileChallengeErrorSignal.set(false);
          this.turnstileTokenChange.emit(token);
        },
        'expired-callback': () => {
          this.turnstileTokenChange.emit(null);
        },
        'error-callback': () => {
          this.turnstileChallengeErrorSignal.set(true);
          this.turnstileTokenChange.emit(null);
        }
      });
    };

    const handleScriptError = (scriptEl: HTMLScriptElement): void => {
      if (this.isDestroyed) {
        return;
      }
      this.turnstileLoadErrorSignal.set(true);
      this.turnstileTokenChange.emit(null);
      scriptEl.remove();
    };

    if (globalThis.window?.turnstile) {
      renderWidget();
      return;
    }

    const doc = globalThis.document;
    if (!doc) {
      return;
    }
    const existingScript = doc.getElementById(TURNSTILE_SCRIPT_ID) as HTMLScriptElement | null;
    if (existingScript) {
      existingScript.addEventListener('load', renderWidget, { once: true });
      existingScript.addEventListener('error', () => handleScriptError(existingScript), {
        once: true
      });
      return;
    }

    const script = doc.createElement('script');
    script.id = TURNSTILE_SCRIPT_ID;
    script.src = TURNSTILE_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.addEventListener('load', renderWidget, { once: true });
    script.addEventListener('error', () => handleScriptError(script), { once: true });
    doc.head.appendChild(script);
  }
}
