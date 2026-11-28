import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const APP_ROOT = path.resolve(import.meta.dirname, '../..');
const read = (relativePath: string): string =>
  fs.readFileSync(path.resolve(APP_ROOT, relativePath), 'utf8');

describe('dashboard SEO & social metadata', () => {
  it('should_declare_description_canonical_open_graph_and_twitter_tags_bound_to_the_runtime_origin', () => {
    const html = read('index.html');
    expect(html).toMatch(/<meta\s+name="description"\s+content="[^"]{70,160}"\s*\/>/);
    expect(html).toContain('<link rel="canonical" href="__ZEROMTTR_PUBLIC_ORIGIN__/" />');
    expect(html).toContain('<meta property="og:type" content="website" />');
    expect(html).toContain('<meta property="og:url" content="__ZEROMTTR_PUBLIC_ORIGIN__/" />');
    expect(html).toContain(
      '<meta property="og:image" content="__ZEROMTTR_PUBLIC_ORIGIN__/og-image.png" />'
    );
    expect(html).toContain('<meta property="og:image:width" content="1200" />');
    expect(html).toContain('<meta property="og:image:height" content="630" />');
    expect(html).toContain('<meta name="twitter:card" content="summary_large_image" />');
    expect(html).toContain(
      '<meta name="twitter:image" content="__ZEROMTTR_PUBLIC_ORIGIN__/og-image.png" />'
    );
    expect(fs.existsSync(path.resolve(APP_ROOT, 'public/og-image.png'))).toBe(true);
  });

  it('should_resolve_public_origin_placeholders_in_every_occurrence_from_the_forwarded_scheme_and_host', () => {
    const nginx = read('nginx.conf.template');
    expect(nginx).toContain('map $http_x_forwarded_proto $zeromttr_public_scheme {');
    expect(nginx).toContain(
      "sub_filter '__ZEROMTTR_PUBLIC_ORIGIN__' '$zeromttr_public_scheme://$http_host';"
    );
    expect(nginx).toContain('sub_filter_once off;');
    expect(nginx).not.toContain('sub_filter_once on;');
  });

  it('should_serve_real_robots_txt_and_sitemap_instead_of_the_spa_fallback', () => {
    const nginx = read('nginx.conf.template');
    expect(nginx).toContain('location = /robots.txt {');
    expect(nginx).toContain('Disallow: /api/');
    expect(nginx).toContain('Sitemap: $zeromttr_public_scheme://$http_host/sitemap.xml');
    // Disallowing /decision/ would hide its noindex header from crawlers
    expect(nginx).not.toContain('Disallow: /decision/');
    expect(nginx).toContain('location = /sitemap.xml {');
    expect(nginx).toContain('<loc>$zeromttr_public_scheme://$http_host/</loc>');
    // $host drops the port (e.g. localhost:4200 in the local compose); $http_host keeps it
    expect(nginx).not.toMatch(/\$zeromttr_public_scheme:\/\/\$host\b/);
  });

  it('should_mark_signed_decision_pages_as_noindex_even_after_the_spa_index_fallback', () => {
    const nginx = read('nginx.conf.template');
    expect(nginx).toMatch(
      /map \$request_uri \$zeromttr_robots_tag \{\s+~\^\/decision\/ "noindex, nofollow";\s+default "";/
    );
    const indexLocation = /location = \/index\.html \{([\s\S]*?)\n {4}\}/.exec(nginx)?.[1] ?? '';
    expect(indexLocation).toContain('add_header X-Robots-Tag $zeromttr_robots_tag always;');
    // /decision/:id only reaches that location through the SPA fallback to /index.html
    expect(nginx).toMatch(/location \/ \{\s+try_files \$uri \$uri\/ \/index\.html;/);
  });
});
