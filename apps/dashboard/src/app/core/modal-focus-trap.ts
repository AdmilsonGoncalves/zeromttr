import { browserEnv } from './browser-env.js';

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), iframe, [tabindex]:not([tabindex="-1"])';

/**
 * Keyboard focus management of a modal dialog: focus moves into it when it opens and is restored when it closes,
 * Tab cycles inside it, Escape dismisses it and focus that escapes (e.g. into a cross-origin iframe) is pulled back.
 */
export class ModalFocusTrap {
  private focusBeforeModal: HTMLElement | null = null;
  private restorePending = false;

  /**
   * Syncs focus with the modal state: pass the dialog while it is open, `null` once closed. When the captured element
   * is gone or was `<body>`, focus falls back to the first button of `fallbackContainer`.
   */
  public syncFocus(dialog: HTMLElement | null, fallbackContainer: HTMLElement | null): void {
    if (dialog) {
      if (!dialog.contains(browserEnv.activeElement())) {
        const active = browserEnv.activeElement();
        this.focusBeforeModal = active instanceof HTMLElement ? active : null;
        this.restorePending = true;
        dialog.focus();
      }
      return;
    }
    if (!this.restorePending) {
      return;
    }
    const previous = this.focusBeforeModal;
    this.restorePending = false;
    this.focusBeforeModal = null;
    if (previous?.isConnected && previous !== browserEnv.body()) {
      previous.focus();
      return;
    }
    fallbackContainer?.querySelector<HTMLElement>('button')?.focus();
  }

  /**
   * Closes the dialog on Escape through `onEscape` and keeps Tab / Shift+Tab cycling inside it.
   */
  public handleKeydown(event: KeyboardEvent, dialog: HTMLElement, onEscape: () => void): void {
    if (event.key === 'Escape') {
      event.preventDefault();
      onEscape();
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
      // let the browser move focus and rely on the focusin guard to pull escapes back
      return;
    }
    const active = browserEnv.activeElement();
    if (event.shiftKey && (active === first || active === dialog)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  }

  /**
   * Pulls focus back into the dialog when it moved to an element outside of it.
   */
  public pullFocusBack(event: FocusEvent, dialog: HTMLElement): void {
    const target = event.target;
    if (target instanceof Node && !dialog.contains(target)) {
      dialog.focus();
    }
  }
}
