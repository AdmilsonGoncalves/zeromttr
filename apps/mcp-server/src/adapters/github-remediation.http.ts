import { z } from 'zod';
import type {
  RemediationPort,
  RemediationPrRequest,
  RemediationPrReceipt
} from '../ports/remediation.port.js';
import { isNonEmptyArray, isNonEmptyString, isSafeRelativePath } from '@zeromttr/utils';
import {
  CONTENT_TYPE,
  HTTP_HEADERS,
  HTTP_STATUS,
  buildUrl,
  isHttpSuccess,
  sanitizeHeaderValue,
  trimTrailingSlash
} from '@zeromttr/utils/http';
import { outboundTimeoutSignal } from './outbound-timeout.js';

const GithubRefSchema = z.object({
  object: z.object({ sha: z.string().optional() }).optional(),
  sha: z.string().optional()
});

const GithubFileShaSchema = z.object({
  sha: z.string().optional()
});

const GithubPutFileSchema = z.object({
  commit: z.object({ sha: z.string().optional() }).optional(),
  content: z.object({ sha: z.string().optional() }).optional()
});

const GithubPullSchema = z.object({
  html_url: z.string()
});

const GithubOpenPrListSchema = z.array(GithubPullSchema);

export interface GithubRemediationConfig {
  timeoutMs?: number;
  repo: string;
  baseBranch: string;
  githubToken?: string;
  apiBaseUrl?: string;
}

/**
 * GitHub REST adapter that idempotently creates hotfix branches, commits patches, and opens remediation PRs.
 */
export class GithubRemediationHttpAdapter implements RemediationPort {
  private readonly baseUrl: string;

  constructor(private readonly config: GithubRemediationConfig) {
    this.baseUrl = trimTrailingSlash(config.apiBaseUrl || 'https://api.github.com');
  }

  private getHeaders(): Record<string, string> {
    const headers: Record<string, string> = {
      [HTTP_HEADERS.ACCEPT]: 'application/vnd.github+json',
      [HTTP_HEADERS.CONTENT_TYPE]: CONTENT_TYPE.JSON,
      'User-Agent': 'ZeroMTTR-MCP-Server'
    };
    if (isNonEmptyString(this.config.githubToken)) {
      headers[HTTP_HEADERS.AUTHORIZATION] =
        `Bearer ${sanitizeHeaderValue(this.config.githubToken)}`;
    }
    return headers;
  }

  /**
   * Idempotently creates a hotfix branch, commits the patched file, and opens or reuses a remediation Pull Request.
   */
  async createPullRequest(req: RemediationPrRequest): Promise<RemediationPrReceipt> {
    if (!/^[A-Za-z0-9._-]+$/.test(req.incident_id)) {
      throw new Error(
        `Invalid incident_id '${req.incident_id}'. Must match pattern /^[A-Za-z0-9._-]+$/`
      );
    }

    if (!isSafeRelativePath(req.file_path)) {
      throw new Error(
        `Invalid file_path '${req.file_path}'. Must be a safe repository-relative path without dot segments.`
      );
    }

    const repo = this.config.repo;
    const branchName = `hotfix/zeromttr-${req.incident_id}`;
    const encodedBranchPath = branchName.split('/').map(encodeURIComponent).join('/');
    const baseBranch = this.config.baseBranch || 'release/target-v2.14.8';
    const encodedBaseBranchPath = baseBranch.split('/').map(encodeURIComponent).join('/');

    // 1. Ensure branch exists idempotently
    const branchRefUrl = buildUrl(
      this.baseUrl,
      `/repos/${repo}/git/ref/heads/${encodedBranchPath}`
    );
    const branchRefRes = await fetch(branchRefUrl, {
      signal: outboundTimeoutSignal(this.config.timeoutMs),
      headers: this.getHeaders()
    });

    if (!isHttpSuccess(branchRefRes.status)) {
      if (branchRefRes.status !== HTTP_STATUS.NOT_FOUND) {
        throw new Error(
          `Failed to check branch '${branchName}': ${branchRefRes.status} ${branchRefRes.statusText}`
        );
      }

      // 404: Get base branch head SHA and create branch
      const baseRefUrl = buildUrl(
        this.baseUrl,
        `/repos/${repo}/git/ref/heads/${encodedBaseBranchPath}`
      );
      const baseRefRes = await fetch(baseRefUrl, {
        signal: outboundTimeoutSignal(this.config.timeoutMs),
        headers: this.getHeaders()
      });
      if (!isHttpSuccess(baseRefRes.status)) {
        throw new Error(
          `Failed to get base branch '${baseBranch}': ${baseRefRes.status} ${baseRefRes.statusText}`
        );
      }
      const baseRefParsed = GithubRefSchema.safeParse(await baseRefRes.json());
      const baseSha = baseRefParsed.success
        ? baseRefParsed.data.object?.sha || baseRefParsed.data.sha
        : undefined;

      // Create branch
      const createRefUrl = buildUrl(this.baseUrl, `/repos/${repo}/git/refs`);
      const createRefRes = await fetch(createRefUrl, {
        signal: outboundTimeoutSignal(this.config.timeoutMs),
        method: 'POST',
        headers: this.getHeaders(),
        body: JSON.stringify({
          ref: `refs/heads/${branchName}`,
          sha: baseSha
        })
      });

      if (
        !isHttpSuccess(createRefRes.status) &&
        createRefRes.status !== HTTP_STATUS.UNPROCESSABLE_ENTITY
      ) {
        throw new Error(
          `Failed to create branch '${branchName}': ${createRefRes.status} ${createRefRes.statusText}`
        );
      }
    }

    // 2. Fetch current blob sha of target file on the hotfix branch
    let blobSha = req.blob_sha;
    const encodedFilePath = req.file_path.split('/').map(encodeURIComponent).join('/');
    const fileUrl = buildUrl(this.baseUrl, `/repos/${repo}/contents/${encodedFilePath}`);
    const getFileUrl = buildUrl(this.baseUrl, `/repos/${repo}/contents/${encodedFilePath}`, {
      ref: branchName
    });
    const fileRes = await fetch(getFileUrl, {
      signal: outboundTimeoutSignal(this.config.timeoutMs),
      headers: this.getHeaders()
    });
    if (isHttpSuccess(fileRes.status)) {
      const fileParsed = GithubFileShaSchema.safeParse(await fileRes.json());
      if (fileParsed.success) {
        blobSha = fileParsed.data.sha || blobSha;
      }
    }

    // 3. Commit surgical patch with dynamic commit message
    const commitMessage = `${req.title} [incident ${req.incident_id}]`;
    const putFileRes = await fetch(fileUrl, {
      signal: outboundTimeoutSignal(this.config.timeoutMs),
      method: 'PUT',
      headers: this.getHeaders(),
      body: JSON.stringify({
        message: commitMessage,
        content: Buffer.from(req.patched_content).toString('base64'),
        sha: blobSha,
        branch: branchName
      })
    });

    if (!isHttpSuccess(putFileRes.status)) {
      const errText = await putFileRes.text();
      throw new Error(
        `Failed to commit patch to '${req.file_path}': ${putFileRes.status} ${errText}`
      );
    }

    const putFileParsed = GithubPutFileSchema.safeParse(await putFileRes.json());
    const commitSha = putFileParsed.success
      ? putFileParsed.data.commit?.sha || putFileParsed.data.content?.sha || ''
      : '';

    // 4. Idempotently create Pull Request
    const owner = repo.split('/')[0];
    const listPrUrl = buildUrl(this.baseUrl, `/repos/${repo}/pulls`, {
      head: `${owner}:${branchName}`,
      base: baseBranch,
      state: 'open'
    });
    let pullRequestUrl = await this.findOpenPullRequestUrl(listPrUrl);

    if (!pullRequestUrl) {
      const prBody = `${req.rca_markdown}\n\n---\n**Reasoning Source:** \`${req.reasoning_source}\`\n**ZeroMTTR Autonomous Remediation** (No auto-merge enabled)`;
      const createPrUrl = buildUrl(this.baseUrl, `/repos/${repo}/pulls`);
      try {
        const createPrRes = await fetch(createPrUrl, {
          signal: outboundTimeoutSignal(this.config.timeoutMs),
          method: 'POST',
          headers: this.getHeaders(),
          body: JSON.stringify({
            title: req.title,
            head: branchName,
            base: baseBranch,
            body: prBody
          })
        });

        if (!isHttpSuccess(createPrRes.status)) {
          const errText = await createPrRes.text();
          throw new Error(`Failed to create Pull Request: ${createPrRes.status} ${errText}`);
        }

        pullRequestUrl = GithubPullSchema.parse(await createPrRes.json()).html_url;
      } catch (err) {
        // GitHub may have created the PR and only answered late: recover its receipt instead of failing the incident
        const recoveredUrl = isTimeoutError(err)
          ? await this.findOpenPullRequestUrl(listPrUrl)
          : '';
        if (!recoveredUrl) {
          throw err;
        }
        pullRequestUrl = recoveredUrl;
      }
    }

    const branchUrl = `https://github.com/${repo}/tree/${branchName}`;

    return {
      branchName,
      branchUrl,
      pullRequestUrl,
      commitSha
    };
  }

  /**
   * Returns the URL of the open PR for the hotfix branch, or an empty string when none exists or GitHub answers with an error.
   */
  private async findOpenPullRequestUrl(listPrUrl: string): Promise<string> {
    const listPrRes = await fetch(listPrUrl, {
      signal: outboundTimeoutSignal(this.config.timeoutMs),
      headers: this.getHeaders()
    });
    if (!isHttpSuccess(listPrRes.status)) {
      return '';
    }
    const openPrsParsed = GithubOpenPrListSchema.safeParse(await listPrRes.json());
    return openPrsParsed.success && isNonEmptyArray<{ html_url: string }>(openPrsParsed.data)
      ? openPrsParsed.data[0].html_url
      : '';
  }
}

function isTimeoutError(err: unknown): boolean {
  return err instanceof Error && err.name === 'TimeoutError';
}
