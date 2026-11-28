import type { TranslationDictionary } from './i18n.types.js';

export const EN_TRANSLATIONS: TranslationDictionary = {
  // === App, Header & Mode Controls ===
  appTitle: 'ZeroMTTR — War Room',
  appSubtitle: 'Autonomous Incident Remediation & Human-in-the-Loop Governance',
  headerMenuBtn: 'Menu',
  headerMenuAriaLabel: 'Open demo',
  sseConnected: 'SSE Connected',
  sseOffline: 'SSE Offline',
  targetStatusUnknown: 'Target: --',
  unreachable: 'Unreachable',
  demoMenuBtn: 'Demo',
  demoMenuTitle: 'Demo',
  demoMenuSubtitle: 'Configure execution mode, synthetic traffic, and incident simulation.',
  demoMenuModeSection: 'Execution Mode',
  demoMenuLiveToggleLabel: 'Live Mode (Real APIs)',
  demoMenuLiveDesc: 'On — uses real Gemini, GitHub, and Resend against the target service.',
  demoMenuReplayDesc: 'Off — replays a recorded real run (Replay) without consuming API quotas.',
  demoMenuLiveKeyLabel: 'Live Mode Key',
  demoMenuKeyRequiredBadge: 'Required',
  demoMenuKeyOptionalBadge: 'Not required',
  demoMenuKeyNotRequiredHint: 'Disabled — server is configured for public Live Mode.',
  demoMenuKeyReplayHint: 'Enable Live Mode above to edit the authorization key.',
  demoMenuKeySavedHint: 'Saved in browser storage and sent via the X-Live-Demo-Key header.',
  demoMenuTrafficSection: 'Synthetic Traffic',
  demoMenuTrafficToggleLabel: 'Generate continuous healthy traffic',
  demoMenuTrafficReplayHint: 'Available only when Live Mode is enabled.',
  demoMenuActionsSection: 'Scenario Actions',
  demoModeShortLive: 'Live',
  demoModeShortReplay: 'Replay',
  tooltipDemoMenuBadge: 'Opens the sidebar with demonstration and simulation controls.',
  liveMode: '⚡ Live API Mode',
  replayMode: '🎬 Replay Mode (Recorded)',
  liveKeyPlaceholder: 'X-Live-Demo-Key token...',
  simulateIncident: '💥 Simulate Incident',
  restoreService: '🔄 Restore Service',
  serviceStatusLabel: 'Target Service',
  healthy: 'Healthy',
  degraded: 'Degraded',

  // === KPIs & FinOps Summary ===
  kpiTtdLabel: 'TTD (Diagnosis)',
  kpiTtprLabel: 'TTPR (PR Ready)',
  kpiTtdTarget: 'Target: ≤ 15s (Manual: ~15min)',
  kpiTtprTarget: 'Target: ≤ 30s (Manual: ~30min)',
  finopsPayloadReduction: '💰 Payload Reduction',
  finopsTokensSaved: 'Tokens saved',
  finopsBytesFetched: 'Raw Bytes Fetched',
  finopsBytesSent: 'Compacted Bytes Sent',

  // === Pipeline & Remediation Steps ===
  pipelineTitle: 'Live Remediation Pipeline',
  step1Title: 'Grafana Webhook Received',
  step1Desc: 'Latency p99 anomaly and 5xx error rate webhook received from LGTM stack.',
  step2Title: 'PromQL & Exemplar Trace ID Collected',
  step2Desc: 'Time series analyzed with FinOps reduction (+25%) and exemplar extracted (+25%).',
  step3Title: 'Critical Span Isolated in Tempo',
  step3Desc: 'Tempo isolated pg.pool.acquire error span taking 4.71s (+25%).',
  step4Title: 'Masked Log Extracted from Loki',
  step4Desc: 'Correlated error log extracted with PII masked at edge via OTTL.',
  step5Title: 'Deploy Diff Inspected on GitHub',
  step5Desc:
    'Diff v2.14.7...v2.14.8 correlated with pool acquire changes in repository (+25% ⇒ 4/4 Signals).',
  step6Title: 'Prompt Validated by PiiPromptGuard',
  step6Desc: 'Fail-closed audit for CPF, CNPJ, PIX, and JWT: 0 residual leaked patterns.',
  step7Title: 'RCA/Patch Synthesis & GitHub PR Opened',
  step7Desc: 'Gemini LLM synthesized surgical root cause and opened hotfix/zeromttr-* branch.',
  step8Title: 'Post-Mortem Dispatched via Resend',
  step8Desc:
    'Executive report delivered to on-call engineer with HMAC #fragment link for approval.',

  // === Remediation Flow & Hints ===
  fsmFlowLabel: 'Remediation Flow',
  fsmAwaitingAlertLabel: '0. LGTM Collect',
  fsmAwaitingAlertTip:
    'Degraded service emitting telemetry — waiting for Prometheus/Grafana to fire the alert.',
  fsmReceivedLabel: '1. Received',
  fsmReceivedTip: 'Grafana webhook alert received and incident initialized.',
  fsmInvestigatingLabel: '2. Investigating',
  fsmInvestigatingTip:
    'Autonomous collection of PromQL metrics, Tempo traces, and redacted Loki logs via MCP.',
  fsmEnrichingLabel: '3. Enriching',
  fsmEnrichingTip: 'Git diff v2.14.7...v2.14.8 inspection and evidence coverage scoring.',
  fsmRemediatingLabel: '4. Remediating',
  fsmRemediatingTip: 'Fail-closed PiiPromptGuard audit and RCA/patch synthesis via LLM.',
  fsmAwaitingPrLabel: '5. Opening PR',
  fsmAwaitingPrTip:
    'Creating hotfix/* branch and opening the Pull Request against the release branch.',
  fsmNotifiedLabel: '6. Notified',
  fsmNotifiedTip: 'Post-mortem dispatched via Resend with #fragment-only HMAC decision link.',
  fsmResolvedLabel: '7. Resolved',
  fsmResolvedTip: 'Human decision recorded and incident closed successfully.',
  fsmRejectedLabel: '7. Rejected',
  fsmRejectedTip: 'Hotfix rejected by on-call engineer.',
  fsmFailedLabel: 'Failed',
  fsmHintIdle: 'Ready — monitoring telemetry and awaiting incidents or on-demand execution.',
  fsmHintAwaitingAlert:
    'Service degraded — generating PIX traffic and waiting for Prometheus/Grafana alert ({N}s)...',
  fsmHintActive: 'Autonomous pipeline running — streaming live incident stages.',
  fsmHintNotified: 'Awaiting human decision via email HMAC link (or demo simulation button).',
  fsmHintResolved: 'Incident approved and resolved.',
  fsmHintRejected: 'Hotfix rejected by on-call engineer. Pull Request remains unmerged.',
  fsmHintFailed: 'Pipeline stopped due to failure — check orchestrator logs.',

  // === Evidence Tabs, PII Guard & Git/PR ===
  tabTraceTree: 'Trace Tree & Evidence',
  tabLokiLogs: 'Loki Logs & PII Masking',
  tabGitDiff: 'Git Deploy Diff & FinOps',
  tabLiveMetrics: 'Live Metrics',
  evidenceCoverageLabel: 'Evidence Coverage',
  reasoningSourceLabel: 'Reasoning Source',
  reasoningSourceLlm: 'Gemini LLM',
  reasoningSourceFallback: 'Deterministic Fallback',
  blastRadiusLabel: 'Blast Radius (Affected Services)',
  preCollectorLogLabel: '🔴 Application Log (Pre-Collector with Raw PII)',
  postOttlLogLabel: '🟢 Loki / MCP Agent Log (Post-OTTL transform Masked)',
  piiGuardVerifiedBadge: 'PII Masked at Edge — Fail-Closed Guard OK (0 leaked)',
  piiGuardBlockedBadge: 'Fail-Closed Guard Triggered ({N} leaked blocked — Local Fallback)',
  piiLogWithheldMessage: '[WITHHELD DUE TO PII VIOLATION: {TYPES}]',
  gitDiffTitle: 'Git Deploy Diff (v2.14.7...v2.14.8)',
  gitDiffIdleBody: 'No regression diff under inspection — target service is healthy.',
  githubPrTitle: 'Pull Request Opened on GitHub',
  githubPrViewBtn: 'View PR on GitHub ↗',
  githubPrIdleStatus: 'None',
  githubPrOpenStatus: 'Open',
  githubPrApprovedStatus: 'Approved',
  githubPrRejectedStatus: 'Rejected',
  githubPrClosedStatus: 'Closed',
  githubPrIdleBody: 'No active Pull Request — awaiting remediation stage.',
  traceTreeIdleBody: 'No active trace — awaiting span collection in Tempo.',
  traceTreeAwaitingBody: 'Collecting distributed spans from Tempo...',
  awaitingAuditBadge: 'Awaiting audit...',
  piiIdleBadge: 'No active incident',
  piiIdlePreCollectorLog: 'No active failure event in the edge collector.',
  piiIdlePostOttlLog: 'No masked log collected from Loki yet.',

  // === Resend Post-Mortem & Human Decision / HMAC ===
  resendPreviewTitle: 'Resend Post-Mortem (Sanitized Preview)',
  resendIdleBody:
    'No active incident right now — the sanitized Post-Mortem will appear here once dispatched.',
  resendDefaultTitle: '🚨 ZeroMTTR Incident Post-Mortem',
  resendDefaultBody: 'Awaiting on-call approval via exclusive signed link.',
  resendDispatchedBadge: 'Post-Mortem email dispatched to on-call engineer via Resend',
  resendDispatchedBody:
    'HMAC-signed decision link delivered exclusively inside the email URL #fragment.',
  resendDegradedTitle: '⚠️ Resend Delivery in Degraded Mode',
  resendDegradedBody:
    'The Resend API rejected the configured sender domain (HTTP 403/delivery error). The incident remains active for simulated decision in the dashboard.',
  awaitingDecisionBadge: 'Awaiting on-call decision via HMAC link dispatched by email',
  simulateDecisionBtn: 'Approve Hotfix (On-Call)',
  decisionPageTitle: 'Remediation Decision Confirmation',
  decisionIncidentIdLabel: 'Incident ID:',
  decisionRequestedActionLabel: 'Requested Action:',
  decisionExpirationLabel: 'Expiration:',
  decisionUnknownAction: 'UNKNOWN',
  decisionApproveBtn: 'Approve Hotfix (Resolve Incident)',
  decisionRejectBtn: 'Reject Hotfix',
  decisionSuccessMsg: 'Decision successfully registered via signed HMAC!',
  decisionErrorMsg: 'Failed to validate HMAC signature or link has expired.',
  decisionAlreadyResolvedError:
    'This incident has already been closed (status RESOLVED or REJECTED).',
  decisionAlreadyClosedBanner:
    'This incident has already been processed and is closed. Further actions are disabled.',
  decisionConfirmationHelp:
    'For security and RFC 7231 compliance, explicit confirmation on this page is required to prevent email scanner bots from triggering hotfixes automatically.',
  decisionTokenSecurityNote:
    'Security Note: The decision token travels strictly inside the URL hash (#fragment) and is never exposed to HTTP logs or proxy servers.',
  backToWarRoom: 'Back to War Room Dashboard',
  hmacMissingFragmentError: 'Missing HMAC fragment in URL (#action=...&sig=...&exp=...)',
  hmacInvalidActionError: 'Invalid action parameter in hash (expected approve or reject)',
  hmacMissingSigError: 'Missing HMAC sig signature in hash',
  hmacInvalidExpError: 'Invalid exp timestamp in hash',
  hmacExpiredError: 'HMAC decision link has expired',

  // === Target Telemetry & Healthy Traffic ===
  healthyTrafficStartBtn: '▶ Healthy Traffic',
  healthyTrafficStopBtn: '⏹ Stop Traffic',
  healthyTrafficActiveBadge: 'Traffic Active',
  healthyTrafficIdleBadge: 'Idle',
  targetTelemetryLabel: 'Target Telemetry',
  targetRpsLabel: 'Req/s',
  targetError5xxLabel: '5xx Error',
  targetP95Label: 'p95 Latency',
  targetPoolLabel: 'DB Pool',
  targetPoolActiveLabel: 'Active',
  targetPoolWaitingLabel: 'Waiting',
  targetSloLatencyHint: 'SLO: ≤ 500ms',
  targetSlaErrorOk: 'Healthy SLA',
  targetSlaErrorBreach: '5xx Errors Active',
  tooltipHealthyTraffic:
    'Starts or stops continuous healthy traffic on {{service}} to demonstrate Before → During → After.',
  tooltipHealthyTrafficRequiresRestore:
    'Target service is degraded (v2.14.8). Click "Restore Service" before starting healthy traffic.',

  // === Charts ===
  chartLatencyErrorTitle: 'p95 Latency (ms) & 5xx Error Rate (%)',
  chartThroughputTitle: 'Throughput (req/s)',
  chartThroughputPoolTitle: 'Throughput (req/s) & {{resource}}',
  chartFinopsBarsTitle: 'LLM Payload (Raw vs Compacted)',
  chartAwaitingSamples: 'Awaiting live target service samples (2s polling)...',

  // === Turnstile & Tooltips ===
  turnstileModalTitle: 'Security verification',
  turnstilePendingNotice:
    'Complete the human verification challenge to enable simulation controls.',
  turnstileLoadFailedNotice: 'Failed to load the human verification challenge.',
  turnstileChallengeFailedNotice: 'The security verification could not be completed.',
  turnstileRetryBtn: 'Retry',
  turnstileCloseBtn: 'Close',
  turnstileDismissedNotice: 'Human verification pending — demo actions stay locked.',
  turnstileReopenBtn: 'Verify',
  tooltipTurnstilePending: 'Awaiting completion of the human verification challenge.',
  tooltipModeSelector:
    'Switch between Live Mode (real Gemini, GitHub, and Resend) and Replay Mode (recorded run).',
  tooltipLiveKeyInput: 'Enter the server LIVE_DEMO_KEY to authorize actions in Live API Mode.',
  tooltipSimulateIncident:
    'Starts the incident: degrades the target service (v2.14.8) in Live Mode or plays the recorded run in Replay Mode.',
  tooltipRestoreService: 'Clears pool saturation chaos and restores the target service to healthy.',
  tooltipLanguageSelector: 'UI language.',
  userManualAriaLabel: 'Open user manual',
  tooltipUserManual: 'User manual',
  tooltipViewPr: 'Open the autonomously generated hotfix Pull Request on GitHub.',
  tooltipSimulateDecision:
    'Records on-call approval directly from the dashboard (in production, confirmation requires the HMAC link sent by email).',

  // === Toasts & Notifications ===
  toastLiveKeyRequiredSummary: 'Live key invalid or not provided',
  toastLiveKeyRequiredDetail:
    'Provide a valid X-Live-Demo-Key to trigger actions in Live API Mode.',
  toastCooldownSummary: 'Cooldown active',
  toastCooldownDetail: 'Please wait for the cooldown window before triggering another incident.',
  toastCooldownDetailWithSeconds:
    'Chaos simulation is in cooldown. Please wait {N} seconds before triggering again.',
  toastRateLimitSummary: 'Rate limit exceeded',
  toastRateLimitDetail: 'Too many requests from this IP. Please wait a moment before trying again.',
  toastRateLimitDetailWithSeconds:
    'Too many requests from this IP. Please wait {N} seconds before trying again.',
  toastTurnstileRequiredSummary: 'Human verification required',
  toastTurnstileRequiredDetail:
    'Please complete the human verification challenge again before running this action.',
  toastActionErrorSummary: 'Demo action failed',
  toastActionErrorDetail: 'Could not complete the operation on the orchestrator.',
  toastChaosStartedSummary: 'Incident triggered',
  toastChaosStartedDetail: 'Simulation started — follow live telemetry in the War Room.',
  toastServiceRestoredSummary: 'Service restored',
  toastServiceRestoredDetail: 'Chaos state cleared and target service returned to healthy.',
  toastDecisionApprovedSummary: 'Hotfix approved',
  toastDecisionApprovedDetail:
    'Approval recorded and incident resolved. Incident data remains on screen for inspection.',
  toastHealthyTrafficStartedSummary: 'Healthy traffic started',
  toastHealthyTrafficStartedDetail: 'Continuous healthy requests streaming to {{service}}.',
  toastHealthyTrafficStoppedSummary: 'Healthy traffic stopped',
  toastHealthyTrafficStoppedDetail: 'Continuous request stream stopped.',
  toastAlertSuppressedRepeatSummary: 'Alert suppressed (repeat suppression)',
  toastAlertSuppressedRepeatDetail:
    'A recent incident for {{service}} was closed moments ago. New alerts remain suppressed for {{remaining}} more (window: {{window}}). Adjust this in Settings (⚙️ → Alerts).',
  toastAlertSuppressedRejectionSummary: 'Alert suppressed (rejection cooldown)',
  toastAlertSuppressedRejectionDetail:
    'A recent incident for {{service}} was rejected by an operator. New alerts remain suppressed for {{remaining}} more (window: {{window}}). Adjust this in Settings (⚙️ → Alerts).',
  grafanaRepeatIntervalFallback: 'the configured repeat interval',
  toastGrafanaRepeatAlreadyDegradedSummary: 'Target already degraded — Grafana repeat wait',
  toastGrafanaRepeatAlreadyDegradedDetail:
    'The target service was already degraded before this trigger. If the Grafana alert remained firing, the next webhook will only be sent after {{interval}}. Click Restore Service and wait ~30s, or adjust policies in Settings (⚙️) and .env.',
  toastGrafanaRepeatWaitSummary: 'Waiting for Grafana alert for {{seconds}}s',
  toastGrafanaRepeatWaitDetail:
    'If a previous alert stayed firing, Grafana only re-notifies after {{interval}}. Restore the service and wait ~30s for the alert to clear, or adjust suppression in Settings (⚙️) and GRAFANA_ALERT_REPEAT_INTERVAL in .env.',
  toastLlmFailedFallbackSummary: 'LLM model connection failed (using fallback)',
  toastLlmFailedFallbackDetail:
    'Could not reach the configured LLM model for {{service}} ({{error}}). Diagnosis continued with deterministic fallback. Check the model in Settings (⚙️ → AI) and credentials/URL in .env.',
  toastLlmFailedSummary: 'LLM model connection failed',
  toastLlmFailedDetail:
    'Could not reach the configured LLM model for {{service}} ({{error}}) and fallback could not be applied. Check the model in Settings (⚙️ → AI) and credentials/URL in .env.',

  // === System Settings Drawer ===
  settingsBtnAriaLabel: 'Open settings',
  tooltipSystemSettings: 'Settings',
  settingsDrawerTitle: 'Settings',
  settingsDrawerSubtitle:
    'Configure alert policies, target service, LLM model, and review change history.',
  settingsLoading: 'Loading settings...',
  settingsLoadError: 'Could not load settings. Click Reload to try again.',
  settingsReadonlyNotice:
    'Read-only mode — configure SETTINGS_ADMIN_TOKEN on the server to enable edits.',
  settingsAdminTokenLabel: 'Admin token',
  settingsAdminTokenPlaceholder: 'Enter SETTINGS_ADMIN_TOKEN...',
  settingsTabAlerts: 'Alerts',
  settingsTabTarget: 'Target & Diff',
  settingsTabLlm: 'LLM & Ops',
  settingsTabAudit: 'Audit',
  settingsRejectionCooldownLabel: 'Post-rejection cooldown (seconds)',
  settingsRejectionCooldownHint:
    'After rejecting a hotfix (Human Takeover), suppresses new incidents for the same fingerprint for this window (0 disables).',
  settingsRepeatSuppressionLabel: 'Repeat suppression window (seconds)',
  settingsRepeatSuppressionHint:
    'Minimum interval before reopening an incident for the same fingerprint after closure.',
  settingsDecisionTtlLabel: 'Decision / open incident TTL (seconds)',
  settingsDecisionTtlHint:
    'Expiration window for emailed HMAC decision links and stale open incidents.',
  settingsAutoRestoreLabel: 'Auto-restore target on approval',
  settingsAutoRestoreHint:
    'Runs the post-approval restore hook on the demo target. Turn off for real production.',
  settingsTargetServicePathLabel: 'Repository service path (TARGET_SERVICE_PATH)',
  settingsTargetBaseRefLabel: 'Base Ref (healthy)',
  settingsTargetHeadRefLabel: 'Head Ref (current)',
  settingsErrorThresholdLabel: '5xx error threshold for degraded status (%)',
  settingsErrorThresholdHint:
    'Used by the Prometheus status provider to classify the target service as degraded.',
  settingsReadonlySectionTitle: 'Infrastructure (Read-Only from .env)',
  settingsLlmModelLabel: 'Primary LLM Model',
  settingsLlmFallbackLabel: 'Secondary LLM Model (Fallback)',
  settingsOnCallEmailLabel: 'On-Call Engineer Email (Resend)',
  settingsOnCallEmailHint:
    'Recipient for post-mortems and HMAC links (masked for privacy). Leaving it blank falls back to the server default ON_CALL_ENGINEER_EMAIL (.env).',
  settingsLogLevelLabel: 'Orchestrator Log Level',
  settingsAuditEmpty: 'No configuration changes recorded yet.',
  settingsReloadBtn: 'Reload',
  settingsSaveBtn: 'Save Settings',
  settingsSavedSuccess: 'Settings saved',
  settingsSaveError: 'Failed to save settings.',
  settingsInvalidAdminTokenError:
    'Invalid or missing admin token. Check the SETTINGS_ADMIN_TOKEN provided.',
  settingsValidationError: 'One or more values are invalid. Review the fields and try again.',
  settingsDisabledValue: 'Disabled'
};
