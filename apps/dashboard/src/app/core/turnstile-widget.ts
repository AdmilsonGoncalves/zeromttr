import { isNonEmptyString } from '@zeromttr/utils';
import { browserEnv } from './browser-env.js';

export interface TurnstileApi {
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
const COMPACT_BREAKPOINT_PX = 400;

/** What the widget reports back to whoever shows its state. */
export interface TurnstileWidgetEvents {
  /** A verification token, or `null` when the current one is gone (expired, error, widget replaced). */
  onToken(token: string | null): void;
  onNeedsInteraction(needsInteraction: boolean): void;
  onChallengeError(failed: boolean): void;
  onLoadError(failed: boolean): void;
}

/**
 * Loads the Cloudflare Turnstile script and keeps one explicit-render widget mounted: it follows the viewport (compact
 * below 400 px), renders only into the host that is still current and reports its lifecycle through `events`.
 */
export class TurnstileWidgetController {
  private widgetId: string | null = null;
  private currentSize: 'compact' | 'normal' | null = null;
  private isDestroyed = false;
  private readonly stopResizeSync: () => void;

  public constructor(
    private readonly events: TurnstileWidgetEvents,
    private readonly currentHost: () => HTMLElement | null,
    private readonly currentSiteKey: () => string | null
  ) {
    this.stopResizeSync = browserEnv.onResize(() => this.syncSize());
  }

  /** Whether a widget is rendered right now. */
  public get isMounted(): boolean {
    return this.widgetId !== null;
  }

  /**
   * Renders the widget into `host`, injecting the Turnstile script first when it is not loaded yet.
   */
  public mount(host: HTMLElement, siteKey: string): void {
    const renderWidget = (): void => {
      const api = browserEnv.window()?.turnstile;
      if (this.isDestroyed || !api || this.widgetId) {
        return;
      }
      // A pending script-load callback must not render into a host that was detached meanwhile
      if (this.currentHost() !== host) {
        return;
      }
      this.events.onLoadError(false);
      const size = this.resolveSize();
      this.currentSize = size;
      this.widgetId = api.render(host, {
        sitekey: siteKey,
        theme: 'dark',
        size,
        appearance: 'interaction-only',
        'before-interactive-callback': () => this.events.onNeedsInteraction(true),
        'after-interactive-callback': () => this.events.onNeedsInteraction(false),
        callback: (token: string) => {
          this.events.onChallengeError(false);
          this.events.onToken(token);
        },
        'expired-callback': () => this.events.onToken(null),
        'error-callback': () => {
          this.events.onChallengeError(true);
          this.events.onToken(null);
        }
      });
    };

    const handleScriptError = (scriptEl: HTMLScriptElement): void => {
      if (this.isDestroyed) {
        return;
      }
      this.events.onLoadError(true);
      this.events.onToken(null);
      scriptEl.remove();
    };

    if (browserEnv.window()?.turnstile) {
      renderWidget();
      return;
    }

    const doc = browserEnv.document();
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

  /**
   * Removes the widget, if any, and clears the interaction and challenge-error states it had raised.
   */
  public unmount(): void {
    const api = browserEnv.window()?.turnstile;
    if (this.widgetId && api) {
      api.remove(this.widgetId);
    }
    this.widgetId = null;
    this.currentSize = null;
    this.events.onNeedsInteraction(false);
    this.events.onChallengeError(false);
  }

  /**
   * Asks Turnstile for a fresh challenge on the mounted widget.
   */
  public reset(): void {
    const api = browserEnv.window()?.turnstile;
    if (this.widgetId && api) {
      api.reset(this.widgetId);
    }
  }

  /**
   * Stops following the viewport and removes the widget; the controller is not reusable afterwards.
   */
  public destroy(): void {
    this.isDestroyed = true;
    this.stopResizeSync();
    this.unmount();
  }

  private resolveSize(): 'compact' | 'normal' {
    return browserEnv.viewportWidth() < COMPACT_BREAKPOINT_PX ? 'compact' : 'normal';
  }

  private syncSize(): void {
    if (this.isDestroyed || !this.widgetId || !browserEnv.window()?.turnstile) {
      return;
    }
    if (this.resolveSize() === this.currentSize) {
      return;
    }
    const host = this.currentHost();
    const siteKey = this.currentSiteKey();
    if (!host || !isNonEmptyString(siteKey)) {
      return;
    }
    this.unmount();
    this.events.onToken(null);
    this.mount(host, siteKey);
  }
}
