import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Plugin } from '@docusaurus/types';

/**
 * Builds a permissive robots.txt that advertises the sitemap of every locale, derived from the configured
 * site URL so self-hosted manuals never point crawlers at the reference deployment domain.
 */
export function buildRobotsTxt(
  siteUrl: string,
  locales: readonly string[],
  defaultLocale: string
): string {
  const base = siteUrl.replace(/\/+$/, '');
  const sitemaps = locales.map((locale) =>
    locale === defaultLocale
      ? `Sitemap: ${base}/sitemap.xml`
      : `Sitemap: ${base}/${locale}/sitemap.xml`
  );
  return ['User-agent: *', 'Allow: /', '', ...sitemaps, ''].join('\n');
}

/**
 * Writes `robots.txt` at the site root once, during the default-locale build (secondary locales are built
 * into `<locale>/` subdirectories, where robots.txt would be ignored by crawlers).
 */
export default function robotsTxtPlugin(): Plugin {
  return {
    name: 'zeromttr-robots-txt',
    async postBuild({ outDir, siteConfig, i18n }) {
      if (i18n.currentLocale !== i18n.defaultLocale) {
        return;
      }
      await writeFile(
        join(outDir, 'robots.txt'),
        buildRobotsTxt(siteConfig.url, i18n.locales, i18n.defaultLocale),
        'utf8'
      );
    }
  };
}
