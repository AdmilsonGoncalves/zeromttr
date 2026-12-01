import { toErrorMessage } from '@zeromttr/utils';
import { CONTENT_TYPE, HTTP_HEADERS } from '@zeromttr/utils/http';
import type { DecisionPayload } from './contract.js';

export interface DecisionApiResult {
  /** The API accepted the decision. */
  ok: boolean;
  /** HTTP status of the answer, or `null` when there was none (network failure). */
  status: number | null;
  /** Why it was refused: the API's message, or the network error; `null` on success or without a message. */
  error: string | null;
}

/**
 * Sends the signed approve/reject decision of an incident to `POST /api/incidents/:id/decision`. The signature travels
 * only in the request body, never in the URL.
 */
export async function submitSignedDecision(
  incidentId: string,
  payload: DecisionPayload,
  baseUrl = ''
): Promise<DecisionApiResult> {
  try {
    const res = await fetch(`${baseUrl}/api/incidents/${encodeURIComponent(incidentId)}/decision`, {
      method: 'POST',
      headers: { [HTTP_HEADERS.CONTENT_TYPE]: CONTENT_TYPE.JSON },
      body: JSON.stringify(payload)
    });

    if (res.ok) {
      return { ok: true, status: res.status, error: null };
    }
    const data = (await res.json().catch(() => null)) as { error?: string } | null;
    return { ok: false, status: res.status, error: data?.error ?? null };
  } catch (err) {
    return { ok: false, status: null, error: toErrorMessage(err) };
  }
}
