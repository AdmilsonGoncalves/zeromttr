// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  TurnstileWidgetController,
  type TurnstileApi,
  type TurnstileWidgetEvents
} from '../../../src/app/core/turnstile-widget.js';

const SCRIPT_ID = 'cf-turnstile-api-script';

type RenderOptions = Parameters<TurnstileApi['render']>[1];

describe('TurnstileWidgetController', () => {
  let host: HTMLElement;
  let currentHost: HTMLElement | null;
  let renderedOptions: RenderOptions | undefined;
  let appendedScripts: HTMLScriptElement[];
  let onToken: ReturnType<typeof vi.fn<TurnstileWidgetEvents['onToken']>>;
  let onNeedsInteraction: ReturnType<typeof vi.fn<TurnstileWidgetEvents['onNeedsInteraction']>>;
  let onChallengeError: ReturnType<typeof vi.fn<TurnstileWidgetEvents['onChallengeError']>>;
  let onLoadError: ReturnType<typeof vi.fn<TurnstileWidgetEvents['onLoadError']>>;
  let render: ReturnType<typeof vi.fn<TurnstileApi['render']>>;
  let reset: ReturnType<typeof vi.fn<TurnstileApi['reset']>>;
  let remove: ReturnType<typeof vi.fn<TurnstileApi['remove']>>;
  let controller: TurnstileWidgetController;

  beforeEach(() => {
    host = document.createElement('div');
    currentHost = host;
    renderedOptions = undefined;
    appendedScripts = [];
    onToken = vi.fn();
    onNeedsInteraction = vi.fn();
    onChallengeError = vi.fn();
    onLoadError = vi.fn();
    render = vi.fn((_host, options) => {
      renderedOptions = options;
      return 'widget-1';
    });
    reset = vi.fn();
    remove = vi.fn();

    // happy-dom would try (and fail) to fetch the real script; capture it instead, like a browser that has not loaded it
    vi.spyOn(document.head, 'appendChild').mockImplementation(<T extends Node>(node: T): T => {
      if (node instanceof HTMLScriptElement && node.id === SCRIPT_ID) {
        appendedScripts.push(node);
        return node;
      }
      return Node.prototype.appendChild.call(document.head, node) as T;
    });

    controller = new TurnstileWidgetController(
      { onToken, onNeedsInteraction, onChallengeError, onLoadError },
      () => currentHost,
      () => 'site-key'
    );
  });

  afterEach(() => {
    controller.destroy();
    vi.restoreAllMocks();
    delete window.turnstile;
    document.getElementById(SCRIPT_ID)?.remove();
  });

  function exposeApi(): void {
    window.turnstile = { render, reset, remove };
  }

  it('should render into the host with the site key once the API is available', () => {
    exposeApi();

    controller.mount(host, 'site-key');

    expect(render).toHaveBeenCalledWith(host, expect.objectContaining({ sitekey: 'site-key' }));
    expect(controller.isMounted).toBe(true);
  });

  it('should route the widget callbacks to the events', () => {
    exposeApi();
    controller.mount(host, 'site-key');

    renderedOptions?.callback?.('token-1');
    renderedOptions?.['expired-callback']?.();
    renderedOptions?.['error-callback']?.();
    renderedOptions?.['before-interactive-callback']?.();
    renderedOptions?.['after-interactive-callback']?.();

    expect(onToken.mock.calls).toEqual([['token-1'], [null], [null]]);
    expect(onChallengeError.mock.calls).toEqual([[false], [true]]);
    expect(onNeedsInteraction.mock.calls).toEqual([[true], [false]]);
  });

  it('should inject the Turnstile script and render once it loads', () => {
    controller.mount(host, 'site-key');

    expect(appendedScripts).toHaveLength(1);
    expect(appendedScripts[0]?.src).toContain('challenges.cloudflare.com/turnstile/v0/api.js');
    expect(render).not.toHaveBeenCalled();

    exposeApi();
    appendedScripts[0]?.dispatchEvent(new Event('load'));

    expect(render).toHaveBeenCalledTimes(1);
  });

  it('should reuse a script that is already in the page instead of injecting another', () => {
    const existing = document.createElement('script');
    existing.id = SCRIPT_ID;
    Node.prototype.appendChild.call(document.head, existing);

    controller.mount(host, 'site-key');
    exposeApi();
    existing.dispatchEvent(new Event('load'));

    expect(appendedScripts).toHaveLength(0);
    expect(render).toHaveBeenCalledTimes(1);
  });

  it('should report a load failure, drop the token and remove the failed script', () => {
    controller.mount(host, 'site-key');
    const script = appendedScripts[0] as HTMLScriptElement;
    document.body.appendChild(script);

    script.dispatchEvent(new Event('error'));

    expect(onLoadError).toHaveBeenLastCalledWith(true);
    expect(onToken).toHaveBeenLastCalledWith(null);
    expect(script.isConnected).toBe(false);
  });

  it('should not render into a host that was replaced while the script was loading', () => {
    controller.mount(host, 'site-key');
    currentHost = document.createElement('div');

    exposeApi();
    appendedScripts[0]?.dispatchEvent(new Event('load'));

    expect(render).not.toHaveBeenCalled();
  });

  it('should reset and remove the mounted widget, clearing the states it raised', () => {
    exposeApi();
    controller.mount(host, 'site-key');

    controller.reset();
    controller.unmount();

    expect(reset).toHaveBeenCalledWith('widget-1');
    expect(remove).toHaveBeenCalledWith('widget-1');
    expect(controller.isMounted).toBe(false);
    expect(onNeedsInteraction).toHaveBeenLastCalledWith(false);
    expect(onChallengeError).toHaveBeenLastCalledWith(false);
  });

  it('should ignore reset and remove when nothing is mounted', () => {
    exposeApi();

    controller.reset();
    controller.unmount();

    expect(reset).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
  });

  it('should stop reacting to the viewport after it is destroyed', () => {
    exposeApi();
    controller.mount(host, 'site-key');
    controller.destroy();
    render.mockClear();

    window.dispatchEvent(new Event('resize'));

    expect(render).not.toHaveBeenCalled();
    expect(remove).toHaveBeenCalledTimes(1);
  });
});
