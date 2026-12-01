import type { CreateRemediationPrRequest } from '@zeromttr/contracts';

export type RemediationPrRequest = CreateRemediationPrRequest;

export interface RemediationPrReceipt {
  branchName: string;
  branchUrl: string;
  pullRequestUrl: string;
  commitSha: string;
}

export interface RemediationPort {
  createPullRequest(req: RemediationPrRequest): Promise<RemediationPrReceipt>;
}
