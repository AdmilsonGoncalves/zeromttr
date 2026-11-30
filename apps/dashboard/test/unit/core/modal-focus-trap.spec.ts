// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ModalFocusTrap } from '../../../src/app/core/modal-focus-trap.js';

function keydown(key: string, shiftKey = false): KeyboardEvent {
  return new KeyboardEvent('keydown', { key, shiftKey, cancelable: true });
}

describe('ModalFocusTrap', () => {
  let dialog: HTMLElement;
  let first: HTMLButtonElement;
  let last: HTMLButtonElement;
  let opener: HTMLButtonElement;
  let trap: ModalFocusTrap;

  beforeEach(() => {
    document.body.innerHTML = `
      <button id="opener">Open</button>
      <div id="notice"><button id="reopen">Reopen</button></div>
      <div id="dialog" tabindex="-1"><button id="first">A</button><button id="last">B</button></div>`;
    dialog = document.getElementById('dialog') as HTMLElement;
    first = document.getElementById('first') as HTMLButtonElement;
    last = document.getElementById('last') as HTMLButtonElement;
    opener = document.getElementById('opener') as HTMLButtonElement;
    trap = new ModalFocusTrap();
  });

  afterEach(() => {
    document.body.innerHTML = '';
  });

  describe('handleKeydown', () => {
    it('should dismiss the dialog on Escape', () => {
      const onEscape = vi.fn();
      const event = keydown('Escape');

      trap.handleKeydown(event, dialog, onEscape);

      expect(onEscape).toHaveBeenCalledTimes(1);
      expect(event.defaultPrevented).toBe(true);
    });

    it('should wrap Tab from the last focusable element to the first', () => {
      last.focus();
      const event = keydown('Tab');

      trap.handleKeydown(event, dialog, vi.fn());

      expect(event.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(first);
    });

    it.each([
      ['the first focusable element', () => first],
      ['the dialog itself', () => dialog]
    ])('should wrap Shift+Tab from %s to the last', (_label, start) => {
      start().focus();
      const event = keydown('Tab', true);

      trap.handleKeydown(event, dialog, vi.fn());

      expect(event.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(last);
    });

    it('should leave Tab alone in the middle of the dialog and ignore other keys', () => {
      first.focus();
      const tab = keydown('Tab');
      const other = keydown('a');

      trap.handleKeydown(tab, dialog, vi.fn());
      trap.handleKeydown(other, dialog, vi.fn());

      expect(tab.defaultPrevented).toBe(false);
      expect(other.defaultPrevented).toBe(false);
      expect(document.activeElement).toBe(first);
    });

    it('should leave Tab to the browser when nothing inside is focusable', () => {
      dialog.innerHTML = '';
      const event = keydown('Tab');

      trap.handleKeydown(event, dialog, vi.fn());

      expect(event.defaultPrevented).toBe(false);
    });
  });

  describe('pullFocusBack', () => {
    it('should move focus into the dialog when it landed outside', () => {
      opener.focus();

      trap.pullFocusBack({ target: opener } as unknown as FocusEvent, dialog);

      expect(document.activeElement).toBe(dialog);
    });

    it('should keep focus that is already inside', () => {
      first.focus();

      trap.pullFocusBack({ target: first } as unknown as FocusEvent, dialog);

      expect(document.activeElement).toBe(first);
    });
  });

  describe('syncFocus', () => {
    it('should focus the dialog on open and restore the previous element on close', () => {
      opener.focus();

      trap.syncFocus(dialog, null);
      expect(document.activeElement).toBe(dialog);

      trap.syncFocus(null, null);
      expect(document.activeElement).toBe(opener);
    });

    it('should fall back to the notice button when the previous element is gone', () => {
      opener.focus();
      trap.syncFocus(dialog, null);
      opener.remove();

      trap.syncFocus(null, document.getElementById('notice'));

      expect(document.activeElement?.id).toBe('reopen');
    });

    it('should do nothing on close when it never opened', () => {
      opener.focus();

      trap.syncFocus(null, document.getElementById('notice'));

      expect(document.activeElement).toBe(opener);
    });
  });
});
