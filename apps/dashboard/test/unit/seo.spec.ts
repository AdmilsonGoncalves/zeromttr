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

  it('should_mark_signed_decision_pages_noindex_by_normalized_path_without_relying_on_the_spa_fallback', () => {
    const nginx = read('nginx.conf.template');
    // Location matching uses the normalized path, so /%64ecision/... is covered too; index.html is served in
    // place (no internal redirect), so the header is never dropped
    const decisionLocation =
      /location ~ "([^"]+)" \{[^}]*?add_header X-Robots-Tag "noindex, nofollow" always;[^}]*?try_files \/index\.html =404;/.exec(
        nginx
      );
    // Quoted: an unquoted ';' in the regex would end the directive and nginx would refuse to start
    expect(decisionLocation, 'quoted decision location with noindex').not.toBeNull();
    const decisionPattern = new RegExp(decisionLocation?.[1] ?? '(?!)');
    // The Angular router reads ";key=value" as matrix parameters, so /decision;view=compact/x still opens decision/:id
    for (const path of [
      '/decision/example',
      '/decision;view=compact/example',
      '/decision;a=1;b=2/x'
    ]) {
      expect(decisionPattern.test(path), path).toBe(true);
    }
    for (const path of [
      '/',
      '/index.html',
      '/decisions/example',
      '/api/decision/example',
      '/x/decision/y'
    ]) {
      expect(decisionPattern.test(path), path).toBe(false);
    }
    expect(nginx).not.toContain('map $request_uri $zeromttr_robots_tag');
    // Placeholders are resolved at server level so the decision location gets them as well
    const serverPreamble = nginx.slice(nginx.indexOf('server {'), nginx.search(/^\s+location /m));
    expect(serverPreamble).toContain("sub_filter '__ZEROMTTR_PUBLIC_ORIGIN__'");
    expect(serverPreamble).toContain("sub_filter '__ZEROMTTR_DOCS_DOMAIN__'");
  });
});
