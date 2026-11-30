import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import config from '../docusaurus.config.js';
import sidebars from '../sidebars.js';
import robotsTxtPlugin, { buildRobotsTxt } from '../src/plugins/robots-txt.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const APP_ROOT = resolve(HERE, '..');

function collectSidebarDocIds(): string[] {
  const manualSidebar = sidebars.manualSidebar;
  if (!Array.isArray(manualSidebar)) {
    return [];
  }

  const ids: string[] = [];
  for (const entry of manualSidebar) {
    if (typeof entry === 'string') {
      ids.push(entry);
    } else if (
      typeof entry === 'object' &&
      entry !== null &&
      'items' in entry &&
      Array.isArray(entry.items)
    ) {
      for (const item of entry.items) {
        if (typeof item === 'string') {
          ids.push(item);
        }
      }
    }
  }
  return ids;
}

describe('ZeroMTTR Docusaurus manual integrity', () => {
  const expectedLocales = ['pt-BR', 'en-US', 'es-ES'];
  const docIds = collectSidebarDocIds();

  it('should_declare_pt_br_as_default_locale_and_support_all_three_dashboard_languages', () => {
    expect(config.i18n?.defaultLocale).toBe('pt-BR');
    expect(config.i18n?.locales).toEqual(expectedLocales);
    expect(config.onBrokenLinks).toBe('throw');
  });

  it('should_have_every_sidebar_manual_present_in_pt_br_en_us_and_es_es', () => {
    expect(docIds.length).toBeGreaterThanOrEqual(10);

    for (const id of docIds) {
      const ptPath = resolve(APP_ROOT, 'manuals', `${id}.md`);
      const enPath = resolve(
        APP_ROOT,
        'i18n/en-US/docusaurus-plugin-content-docs/current',
        `${id}.md`
      );
      const esPath = resolve(
        APP_ROOT,
        'i18n/es-ES/docusaurus-plugin-content-docs/current',
        `${id}.md`
      );

      expect(existsSync(ptPath), `Missing pt-BR manual: ${ptPath}`).toBe(true);
      expect(existsSync(enPath), `Missing en-US manual: ${enPath}`).toBe(true);
      expect(existsSync(esPath), `Missing es-ES manual: ${esPath}`).toBe(true);

      const ptContent = readFileSync(ptPath, 'utf8');
      const enContent = readFileSync(enPath, 'utf8');
      const esContent = readFileSync(esPath, 'utf8');

      expect(ptContent).toContain(`id: ${id}`);
      expect(enContent).toContain(`id: ${id}`);
      expect(esContent).toContain(`id: ${id}`);

      const expectedSlug = id === 'introduction' ? 'slug: /' : `slug: /${id}`;
      expect(ptContent).toContain(expectedSlug);
      expect(enContent).toContain(expectedSlug);
      expect(esContent).toContain(expectedSlug);

      expect(ptContent).not.toMatch(/\bFSM\b/i);
      expect(enContent).not.toMatch(/\bFSM\b/i);
      expect(esContent).not.toMatch(/\bFSM\b/i);

      if (id === 'introduction' || id === 'architecture' || id === 'scope-and-limits') {
        expect(ptContent).not.toMatch(/v2\.14\.\d+|api-pagamentos-core/i);
        expect(enContent).not.toMatch(/v2\.14\.\d+|api-pagamentos-core/i);
        expect(esContent).not.toMatch(/v2\.14\.\d+|api-pagamentos-core/i);
      }
    }
  });

  it('should_include_valid_i18n_theme_and_sidebar_json_for_secondary_locales', () => {
    for (const locale of ['en-US', 'es-ES']) {
      const files = [
        `i18n/${locale}/docusaurus-theme-classic/navbar.json`,
        `i18n/${locale}/docusaurus-theme-classic/footer.json`,
        `i18n/${locale}/docusaurus-plugin-content-docs/current.json`
      ];
      for (const relativePath of files) {
        const fullPath = resolve(APP_ROOT, relativePath);
        expect(existsSync(fullPath), `Missing i18n file: ${fullPath}`).toBe(true);
        const parsed = JSON.parse(readFileSync(fullPath, 'utf8')) as Record<string, unknown>;
        expect(Object.keys(parsed).length).toBeGreaterThan(0);
      }
    }
  });

  it('should_default_site_url_to_first_level_docs_subdomain_covered_by_universal_ssl', async () => {
    // A second-level host (docs.zeromttr.agjworks.com) has no edge certificate on the Cloudflare free plan
    // and does not resolve, which would poison canonical, hreflang, og:url and sitemap URLs
    vi.stubEnv('ZEROMTTR_DOCS_URL', '');
    vi.resetModules();
    try {
      const { default: freshConfig } = await import('../docusaurus.config.js');
      expect(freshConfig.url).toBe('https://docs-zeromttr.agjworks.com');
    } finally {
      vi.unstubAllEnvs();
    }
    const dockerfile = readFileSync(resolve(APP_ROOT, 'Dockerfile'), 'utf8');
    expect(dockerfile).toContain('ARG ZEROMTTR_DOCS_URL="https://docs-zeromttr.agjworks.com"');
    expect(dockerfile).not.toContain('docs.zeromttr.agjworks.com');
  });

  it('should_declare_social_preview_image_present_in_static_assets', () => {
    const image = (config.themeConfig as { image?: string } | undefined)?.image;
    expect(image).toBe('img/og-image.png');
    expect(existsSync(resolve(APP_ROOT, 'static', image ?? ''))).toBe(true);
  });

  it('should use the brand icon for the favicon, the navbar logo and the Apple touch icon, all present in static assets', () => {
    const navbarLogo = (config.themeConfig as { navbar?: { logo?: { src?: string } } } | undefined)
      ?.navbar?.logo?.src;
    const headTags = (config.headTags ?? []) as Array<{
      tagName: string;
      attributes?: Record<string, string>;
    }>;
    const appleIcon = headTags.find((tag) => tag.attributes?.rel === 'apple-touch-icon')?.attributes
      ?.href;

    expect(config.favicon).toBe('img/favicon.png');
    expect(navbarLogo).toBe('img/logo.png');
    expect(appleIcon).toBe('/img/apple-touch-icon.png');
    for (const asset of [config.favicon, navbarLogo, appleIcon?.replace(/^\//, '')]) {
      expect(existsSync(resolve(APP_ROOT, 'static', asset ?? ''))).toBe(true);
    }
    // The PNG is the only favicon: a generated .ico looked worse in the tab and must not come back
    expect(existsSync(resolve(APP_ROOT, 'static/img/favicon.ico'))).toBe(false);
    // The favicon is the 40x40 PNG supplied for the brand, used as is
    const png = readFileSync(resolve(APP_ROOT, 'static', config.favicon ?? ''));
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([40, 40]);
  });

  it('should_build_robots_txt_listing_every_locale_sitemap_from_the_configured_site_url', () => {
    expect(
      buildRobotsTxt('https://manual.example.test/', ['pt-BR', 'en-US', 'es-ES'], 'pt-BR')
    ).toBe(
      [
        'User-agent: *',
        'Allow: /',
        '',
        'Sitemap: https://manual.example.test/sitemap.xml',
        'Sitemap: https://manual.example.test/en-US/sitemap.xml',
        'Sitemap: https://manual.example.test/es-ES/sitemap.xml',
        ''
      ].join('\n')
    );
    expect(config.plugins).toContain(robotsTxtPlugin);
  });

  it('should_give_every_manual_a_search_snippet_sized_description_in_all_locales', () => {
    for (const id of docIds) {
      const paths = [
        resolve(APP_ROOT, 'manuals', `${id}.md`),
        resolve(APP_ROOT, 'i18n/en-US/docusaurus-plugin-content-docs/current', `${id}.md`),
        resolve(APP_ROOT, 'i18n/es-ES/docusaurus-plugin-content-docs/current', `${id}.md`)
      ];
      for (const path of paths) {
        const frontMatter = /^---\n([\s\S]*?)\n---/.exec(readFileSync(path, 'utf8'))?.[1] ?? '';
        const description = /^description:\s*(.+)$/m.exec(frontMatter)?.[1]?.trim() ?? '';
        expect(description.length, `description length in ${path}`).toBeGreaterThanOrEqual(70);
        expect(description.length, `description length in ${path}`).toBeLessThanOrEqual(160);
      }
    }
  });

  it('should_return_true_http_404_and_cache_localized_assets_in_nginx_conf', () => {
    const nginxConf = readFileSync(resolve(APP_ROOT, 'nginx.conf'), 'utf8');
    expect(nginxConf).toContain('listen [::]:80;');
    expect(nginxConf).toContain('absolute_redirect off;');
    expect(nginxConf).toContain('try_files $uri $uri/ $uri.html =404;');
    expect(nginxConf).not.toContain('try_files $uri $uri/ $uri.html /404.html;');
    expect(nginxConf).toContain('error_page 404 /en-US/404.html;');
    expect(nginxConf).toContain('error_page 404 /es-ES/404.html;');
    expect(nginxConf).toContain('location ~* ^/(?:(?:en-US|es-ES)/)?assets/');
  });
});
