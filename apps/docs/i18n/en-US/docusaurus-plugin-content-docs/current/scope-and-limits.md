---
id: scope-and-limits
title: Scope, Limitations & Governance
description: What ZeroMTTR does automatically, what it deliberately does not do, and the operational limits of the current architecture.
slug: /scope-and-limits
---

# Scope, Limitations & Governance

This page transparently documents **what ZeroMTTR automates**, **what it intentionally does not do**, and the **operational boundaries of the current architecture**.

## 1. No automatic merge or production redeploy

By deliberate **Human-in-the-Loop** governance design, ZeroMTTR **never auto-merges Pull Requests and never triggers production deploys**.

| Action                                                               | Automated by ZeroMTTR?  | Who performs it                                                                |
| :------------------------------------------------------------------- | :---------------------- | :----------------------------------------------------------------------------- |
| Correlate metrics, traces, masked logs, and deploy diffs             | Yes                     | Automatic (Orchestrator + MCP Server)                                          |
| Generate root-cause analysis (RCA) and open a `hotfix/zeromttr-*` PR | Yes                     | Automatic (verified by CI when the target repository configures a CI workflow) |
| Send Post-Mortem email with signed HMAC links                        | Yes                     | Automatic                                                                      |
| Verify HMAC, close incident (`RESOLVED`), and annotate Grafana       | Yes (after human click) | On-call engineer confirms on the Decision screen                               |
| **Merge the Pull Request into the target / production branch**       | **No**                  | **Always performed manually by an engineer on GitHub**                         |
| **Trigger production build/redeploy after merge**                    | **No**                  | **Managed by the team's own release pipeline**                                 |

:::important About "Auto-Restore on Approve"
The `autoRestoreOnApprove` setting applies **only to demo environments** running workloads that expose in-memory chaos simulation. In production (or passively monitored workloads), clicking **Approve** strictly records the auditable decision, closes the incident, and annotates Grafana.
:::

## 2. Privacy (PII) protection scope and boundaries

ZeroMTTR enforces an **independent dual barrier** — edge OTTL masking (OTel Collector) plus a _fail-closed_ pre-LLM audit (`PiiPromptGuard`) — for the following structured patterns:

- **Deterministically covered:**
  - **CPF and CNPJ** (with Modulo-11 check-digit validation, formatted or unformatted);
  - **Mobile and landline phone numbers** (Brazilian ANATEL patterns);
  - **Email addresses**;
  - **Random EVP / UUID v4 keys** when accompanied by a PIX contextual label (`pix`, `pixKey`, `chave_pix`, `evp`);
  - **`Bearer` credentials and JWT tokens** (including `eyJ...` structures even without the `Bearer` prefix).
- **Outside deterministic scope:**
  - **Proper names, street addresses, or free-text sensitive notes** that lack a fixed structural format;
  - **Unformatted phone numbers or bare UUID v4 values without contextual markers** (intentionally excluded to avoid false positives on correlation IDs, trace IDs, and Unix timestamps);
  - **Non-textual payloads** (raw numeric Prometheus time series are not subjected to text scanning).

## 3. AI failure behavior (`fail-closed` and fallback)

- If `PiiPromptGuard` detects **any** residual unmasked PII pattern, dispatch to the external LLM provider is **aborted immediately** (_fail-closed_).
- Whether blocked by the privacy guard or affected by an LLM provider outage/timeout, the orchestrator completes the workflow with a **local deterministic fallback** and explicitly reports `reasoningSource: 'fallback'` in the War Room, SSE stream, and Pull Request body.
- AI patch quality depends on deploy diff clarity and collected telemetry coverage; human code review on GitHub before merging is always required.

## 4. Scale, persistence, and high availability

The current release is designed as a lean, single-node, self-hosted platform:

- **No multi-tenancy:** a single ZeroMTTR deployment serves one environment/team at a time.
- **No multi-node high availability:** the orchestrator, MCP server, and LGTM stack run as single containers via Docker Compose.
- **Lightweight persistence:**
  - **Runtime settings and audit trail:** stored in a **local SQLite database** inside the orchestrator volume;
  - **Incident history:** persisted to a JSON file on the orchestrator volume (`INCIDENT_STORE_PATH`), keeping every open incident and evicting the least recently updated finished ones first once the total exceeds 200 (the rejection cooldown and repeat suppression windows rely on that history and become best-effort when the store is full of open incidents); incidents interrupted mid-pipeline by a restart are marked `FAILED` on boot (no dedicated long-term relational store for incidents);
  - **Metrics, logs, and traces (LGTM stack):** short-term retention tuned for active incident investigation (24-hour default in Prometheus).

## 5. Demo vs. Production separation

- On public demo deployments, anonymous visitors default to **Replay Mode** (recorded run), while real end-to-end runs (**Live Mode**) can be gated by a dedicated key, Cloudflare Turnstile, and a global simulation cooldown.
- For production-only deployments, set `ENABLE_DEMO_MODE=false` on the orchestrator: this hides the **Demo** menu in the War Room and disables all `/api/demo/*` routes completely.

## 6. Known limitations of this version

- **Rejecting does not restore the demo target.** Approving restores the sample service (with `autoRestoreOnApprove` on); rejecting does not. The alert stays active and, once the post-rejection cooldown window ends, a new incident can open at every Grafana repeat interval (`GRAFANA_ALERT_REPEAT_INTERVAL`), with another model call and another email, until someone clicks **Restore Service**. In Live mode, the **Simulate Incident** button is disabled while the target is degraded.
- **Fallback without the healthy file.** The deterministic fallback restores the suspect file from the healthy version (base ref) delivered by the MCP server. If reading the file at the new ref (head) fails, for example because the deploy removed the file, the server does not return that version. If a fallback patch template or patch file is configured (`FALLBACK_PATCH_FILE`), the fallback uses its content as the patch; otherwise, it produces only a comment file with the summary, without trying to restore the code. Handling this case requires changing the `suspect_file` contract between the MCP server and the orchestrator.
- **MCP tool contract.** The inputs of the 8 tools are defined once (a Zod schema, from which the advertised JSON Schema is derived). The outputs still come in more than one shape: the MCP server returns `snake_case` bundles and the orchestrator translates them.
- **Deadlines.** Each outbound request of the MCP server is limited to 20 s, below the 30 s (`MCP_TIMEOUT_MS`) the orchestrator waits per call. Tools that chain several requests, such as the deploy diff inspection, can exceed that deadline, and the orchestrator reports a generic timeout.
- **Short values in the public demo.** During HackBrasil the demo uses a 60 s post-rejection cooldown, a 30 s repeat suppression, a 1 min Grafana repeat, and auto-restore on approval turned on. The production defaults are 900 s, 900 s, 15 min and off.
