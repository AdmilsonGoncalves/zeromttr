import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import nock from 'nock';
import { LokiHttpAdapter } from '../../src/adapters/loki.http.js';
import { TempoHttpAdapter } from '../../src/adapters/tempo.http.js';
import { ResendHttpAdapter } from '../../src/adapters/resend.http.js';
import { GithubInspectorHttpAdapter } from '../../src/adapters/github-inspector.http.js';
import { GithubRemediationHttpAdapter } from '../../src/adapters/github-remediation.http.js';
import { GrafanaAnnotationsHttpAdapter } from '../../src/adapters/grafana-annotations.http.js';
import { PrometheusHttpAdapter } from '../../src/adapters/prometheus.http.js';

const TIMEOUT_MS = 50;
const MAX_EXPECTED_ELAPSED_MS = 1_000;

describe('Outbound HTTP timeouts', () => {
  // A real upstream that accepts connections but never answers, like a stalled third-party API
  const hangingServer = http.createServer(() => undefined);
  let baseUrl = '';

  beforeAll(async () => {
    nock.enableNetConnect('127.0.0.1');
    await new Promise<void>((resolve) => {
      hangingServer.listen(0, '127.0.0.1', () => resolve());
    });
    baseUrl = `http://127.0.0.1:${(hangingServer.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    hangingServer.closeAllConnections();
    await new Promise<void>((resolve) => {
      hangingServer.close(() => resolve());
    });
  });

  it.each([
    [
      'Prometheus',
      () =>
        new PrometheusHttpAdapter({
          baseUrl: baseUrl,
          timeoutMs: TIMEOUT_MS
        }).queryRange({
          query: 'up',
          start: '2026-11-29T00:00:00Z',
          end: '2026-11-29T00:05:00Z',
          step: '15s'
        })
    ],
    [
      'Loki',
      () =>
        new LokiHttpAdapter({ baseUrl: baseUrl, timeoutMs: TIMEOUT_MS }).queryLogs({
          logql: '{service="api"}',
          start: '2026-11-29T00:00:00Z',
          end: '2026-11-29T00:05:00Z'
        })
    ],
    [
      'Tempo',
      () =>
        new TempoHttpAdapter({ baseUrl: baseUrl, timeoutMs: TIMEOUT_MS }).getTrace(
          '4bf92f3577b34da6a3ce929d0e0e4736'
        )
    ],
    [
      'Resend',
      () =>
        new ResendHttpAdapter({
          apiKey: 're_test_123',
          from: 'ZeroMTTR <noreply@example.com>',
          apiBaseUrl: baseUrl,
          defaultRecipient: 'oncall@example.com',
          timeoutMs: TIMEOUT_MS
        }).sendPostMortem({
          incident_id: 'inc-timeout-1',
          title: 'Timeout test',
          rca_summary: 'RCA summary',
          evidence_coverage: '4/4',
          reasoning_source: 'fallback',
          blast_radius: ['api-pagamentos-core'],
          regression_commit: 'v2.14.7...v2.14.8',
          pull_request_url: 'https://github.com/example/repo/pull/1',
          approve_url: 'http://localhost:4200/decision/inc-timeout-1#action=approve&sig=a&exp=1',
          reject_url: 'http://localhost:4200/decision/inc-timeout-1#action=reject&sig=b&exp=1'
        })
    ],
    [
      'GitHub inspector',
      () =>
        new GithubInspectorHttpAdapter({
          repo: 'example/repo',
          githubToken: 'ghp_test',
          apiBaseUrl: baseUrl,
          timeoutMs: TIMEOUT_MS
        }).inspectDeployDiff({ base_ref: 'v2.14.7', head_ref: 'v2.14.8' })
    ],
    [
      'GitHub remediation',
      () =>
        new GithubRemediationHttpAdapter({
          repo: 'example/repo',
          baseBranch: 'release/target-v2.14.8',
          githubToken: 'ghp_test',
          apiBaseUrl: baseUrl,
          timeoutMs: TIMEOUT_MS
        }).createPullRequest({
          incident_id: 'inc-timeout-1',
          file_path: 'apps/target-app-demo/src/repositories/payment.repository.ts',
          patched_content: 'export const fixed = true;\n',
          title: 'fix: timeout test',
          rca_markdown: '## RCA',
          reasoning_source: 'fallback'
        })
    ],
    [
      'Grafana annotations',
      () =>
        new GrafanaAnnotationsHttpAdapter({
          baseUrl: baseUrl,
          apiToken: 'glsa_test',
          timeoutMs: TIMEOUT_MS
        }).createAnnotation({ text: 'Timeout test', tags: ['test'] })
    ]
  ])('should abort a hanging %s request after the configured timeout', async (_name, call) => {
    const startedAt = Date.now();

    await expect(call()).rejects.toThrow(/timeout|aborted/i);
    expect(Date.now() - startedAt).toBeLessThan(MAX_EXPECTED_ELAPSED_MS);
  });

  it('should recover the pull request created by GitHub when its creation response arrives after the timeout', async () => {
    const prUrl = 'https://github.com/example/repo/pull/7';
    let prCreated = false;
    // GitHub stand-in that registers the PR on POST but never answers it, like a creation acknowledged too late
    const lateGithub = http.createServer((req, res) => {
      const url = req.url ?? '';
      if (req.method === 'POST' && url.startsWith('/repos/example/repo/pulls')) {
        prCreated = true;
        return;
      }
      res.setHeader('Content-Type', 'application/json');
      if (url.startsWith('/repos/example/repo/pulls')) {
        res.end(JSON.stringify(prCreated ? [{ html_url: prUrl }] : []));
      } else if (req.method === 'PUT') {
        res.end(JSON.stringify({ commit: { sha: 'commit-sha' } }));
      } else {
        res.end(JSON.stringify({ sha: 'blob-sha', object: { sha: 'branch-sha' } }));
      }
    });
    await new Promise<void>((resolve) => {
      lateGithub.listen(0, '127.0.0.1', () => resolve());
    });

    try {
      const receipt = await new GithubRemediationHttpAdapter({
        repo: 'example/repo',
        baseBranch: 'release/target-v2.14.8',
        githubToken: 'ghp_test',
        apiBaseUrl: `http://127.0.0.1:${(lateGithub.address() as AddressInfo).port}`,
        timeoutMs: TIMEOUT_MS
      }).createPullRequest({
        incident_id: 'inc-late-pr',
        file_path: 'apps/target-app-demo/src/repositories/payment.repository.ts',
        patched_content: 'export const fixed = true;\n',
        title: 'fix: late PR response',
        rca_markdown: '## RCA',
        reasoning_source: 'fallback'
      });

      expect(prCreated).toBe(true);
      expect(receipt.pullRequestUrl).toBe(prUrl);
      expect(receipt.commitSha).toBe('commit-sha');
    } finally {
      lateGithub.closeAllConnections();
      await new Promise<void>((resolve) => {
        lateGithub.close(() => resolve());
      });
    }
  });
});
