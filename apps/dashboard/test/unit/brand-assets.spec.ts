import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const HERE = dirname(fileURLToPath(import.meta.url));
const APP_ROOT = resolve(HERE, '../..');
const read = (relative: string) => readFileSync(resolve(APP_ROOT, relative), 'utf8');

describe('War Room brand identity', () => {
  it('should declare the brand icon as the favicon and the Apple touch icon, both present in public assets', () => {
    const indexHtml = read('index.html');

    expect(indexHtml).toContain('rel="icon"');
    expect(indexHtml).toContain('href="/favicon.png"');
    expect(indexHtml).toContain('rel="apple-touch-icon"');
    expect(indexHtml).toContain('href="/apple-touch-icon.png"');
    expect(indexHtml).not.toContain('data:image/svg+xml');
    // The PNG is the only favicon: a generated .ico looked worse in the tab and must not come back
    expect(existsSync(resolve(APP_ROOT, 'public/favicon.ico'))).toBe(false);
    // The favicon is the 40x40 PNG supplied for the brand, used as is
    const png = readFileSync(resolve(APP_ROOT, 'public/favicon.png'));
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([40, 40]);
    // Nothing of the former inline shield may be left behind as stray markup in the head
    expect(indexHtml).not.toContain('</svg>');
    for (const asset of ['favicon.png', 'apple-touch-icon.png', 'logo.png']) {
      expect(existsSync(resolve(APP_ROOT, 'public', asset)), asset).toBe(true);
    }
  });

  it('should show the brand logo in the War Room header instead of the generic shield icon', () => {
    const header = read('src/app/war-room/war-room-header/war-room-header.component.html');

    expect(header).toContain('src="/logo.png"');
    expect(header).not.toContain('pi-shield');
  });
});
