// Real `git diff v2.14.7 v2.14.8` of the demo target: the connection-pool regression the pipeline diagnoses
export const DEPLOY_REGRESSION_DIFF = `diff --git a/apps/target-app-demo/src/repositories/payment.repository.ts b/apps/target-app-demo/src/repositories/payment.repository.ts
index 0c542c9..1703fd4 100644
--- a/apps/target-app-demo/src/repositories/payment.repository.ts
+++ b/apps/target-app-demo/src/repositories/payment.repository.ts
@@ -28,8 +28,8 @@ export class PaymentRepository {
   private waitingWaiters = 0;
   private pendingCleanups = new Set<() => void>();
 
-  // Pool Configuration (Baseline v2.14.7: max 10)
-  private healthyMaxConnections = 10;
+  // Pool Configuration (v2.14.8 regression: max 2)
+  private healthyMaxConnections = 2;
   private degradedMaxConnections = 2;
   private acquireTimeoutMs = parseNumber(process.env.DB_ACQUIRE_TIMEOUT_MS, 150);
 
@@ -185,16 +185,12 @@ export class PaymentRepository {
         telemetry.endSpan(span, { code: SpanStatusCode.OK });
         return payment;
       } else {
-        // --- HEALTHY BASELINE (Release v2.14.7) ---
-        // Knex pool max: 10, strictly releasing connections in try { ... } finally { client.release() }
+        // --- REGRESSION (Release v2.14.8: perf(db): inline payment lock query on high concurrency) ---
+        // Reduced pool to max: 2 and omitted client.release(), leaking connections on concurrent load
         const client = await this.acquireConnection(traceId);
-        try {
-          const payment = await this.executePaymentInsert(client, input);
-          telemetry.endSpan(span, { code: SpanStatusCode.OK });
-          return payment;
-        } finally {
-          client.release();
-        }
+        const payment = await this.executePaymentInsert(client, input);
+        telemetry.endSpan(span, { code: SpanStatusCode.OK });
+        return payment;
       }
     } catch (err) {
       telemetry.endSpan(span, {
`;

// Illustrative raw application log before OTel Collector OTTL redaction
export const RAW_PRE_COLLECTOR_LOG =
  '2026-11-10T16:20:00.123Z [ERROR] [api-pagamentos-core] [trace_id=4bf92f3577b34da6a3ce929d0e0e4736] Payment failed for payer CPF 123.456.789-00 merchant CNPJ 12.345.678/0001-99 phone 11987654321 Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.e30.t-z: pool connection acquire timeout after 4710ms';

// Illustrative edge-sanitized log after OTel Collector OTTL masking
export const MASKED_POST_OTTL_LOG =
  '2026-11-10T16:20:00.123Z [ERROR] [api-pagamentos-core] [trace_id=4bf92f3577b34da6a3ce929d0e0e4736] Payment failed for payer CPF [REDACTED_CPF] merchant CNPJ [REDACTED_CNPJ] phone [REDACTED_PHONE] Bearer [REDACTED_JWT]: pool connection acquire timeout after 4710ms';

export const TimelineStepStatus = {
  COMPLETED: 'completed',
  IN_PROGRESS: 'in-progress',
  PENDING: 'pending'
} as const;
export type TimelineStepStatus = (typeof TimelineStepStatus)[keyof typeof TimelineStepStatus];

export const UiSeverity = {
  SUCCESS: 'success',
  INFO: 'info',
  WARN: 'warn',
  DANGER: 'danger',
  SECONDARY: 'secondary',
  CONTRAST: 'contrast'
} as const;
export type UiSeverity = (typeof UiSeverity)[keyof typeof UiSeverity];

export const ToastSeverity = {
  SUCCESS: 'success',
  INFO: 'info',
  WARN: 'warn',
  ERROR: 'error'
} as const;
export type ToastSeverity = (typeof ToastSeverity)[keyof typeof ToastSeverity];

export const DashboardApiErrorCode = {
  RATE_LIMIT_EXCEEDED: 'RATE_LIMIT_EXCEEDED',
  TURNSTILE_PREFIX: 'TURNSTILE_',
  SETTINGS_ADMIN_TOKEN_INVALID: 'SETTINGS_ADMIN_TOKEN_INVALID',
  SETTINGS_READ_ONLY: 'SETTINGS_READ_ONLY'
} as const;

export const FsmStageStatus = {
  COMPLETED: 'completed',
  ACTIVE: 'active',
  PENDING: 'pending',
  FAILED: 'failed'
} as const;
export type FsmStageStatus = (typeof FsmStageStatus)[keyof typeof FsmStageStatus];

export const FsmVirtualState = {
  AWAITING_ALERT: 'AWAITING_ALERT'
} as const;
export type FsmVirtualState = (typeof FsmVirtualState)[keyof typeof FsmVirtualState];

export const DecisionUiStatus = {
  IDLE: 'idle',
  LOADING: 'loading',
  SUCCESS: 'success',
  ERROR: 'error'
} as const;
export type DecisionUiStatus = (typeof DecisionUiStatus)[keyof typeof DecisionUiStatus];

export const TelemetryHealthLevel = {
  HEALTHY: 'healthy',
  WARN: 'warn',
  CRITICAL: 'critical'
} as const;
export type TelemetryHealthLevel = (typeof TelemetryHealthLevel)[keyof typeof TelemetryHealthLevel];

/**
 * Acceptable SLO/health thresholds for target-app-demo live telemetry cards.
 */
export const TARGET_TELEMETRY_THRESHOLDS = {
  THROUGHPUT_SCALE_MAX_RPS: 4,
  THROUGHPUT_WARN_MIN_RPS: 0.5,
  ERROR_5XX_WARN_PERCENT: 1,
  ERROR_5XX_CRITICAL_PERCENT: 5,
  LATENCY_P95_WARN_MS: 250,
  LATENCY_P95_CRITICAL_MS: 500,
  LATENCY_P95_SCALE_MAX_MS: 500,
  POOL_USAGE_WARN_RATIO: 0.7,
  POOL_USAGE_CRITICAL_RATIO: 0.9
} as const;
