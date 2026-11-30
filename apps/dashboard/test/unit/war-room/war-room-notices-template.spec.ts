import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const HERE = dirname(fileURLToPath(import.meta.url));
const TEMPLATE = readFileSync(
  resolve(HERE, '../../../src/app/war-room/war-room-notices/war-room-notices.component.html'),
  'utf8'
);

describe('War Room notices template', () => {
  it('should center the pending human verification notice like the other modal states', () => {
    const pendingNotice = TEMPLATE.split("i18n.t('turnstilePendingNotice')")[0].split('<p ').pop();

    expect(pendingNotice).toContain('text-center');
  });

  it('should center the text of the dismissed verification banner when it wraps on narrow screens', () => {
    const banner = TEMPLATE.split('#turnstileNotice')[1].split('>')[0];

    expect(banner).toContain('text-center');
  });
});
