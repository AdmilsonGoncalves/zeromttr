import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import {
  AlertSuppressionReason,
  DecisionAction,
  DecisionSource,
  IncidentEventType,
  IncidentExecutionMode,
  IncidentState,
  ReasoningProvider,
  TargetHealthStatus
} from '@zeromttr/contracts';
import { IncidentService } from '../../src/app/core/incident.service.js';
import { createMockServer, type MockServer } from '../../mock-server/server.js';
import { MOCK_INCIDENT } from '../../mock-server/mock-data.js';
import { installFakeEventSource } from '../helpers/fake-event-source.helper.js';

describe('IncidentService', () => {
  let server: MockServer;
  let baseUrl: string;

  beforeAll(async () => {
    server = createMockServer();
    const port = await server.start();
    baseUrl = `http://127.0.0.1:${port}`;
  });

  afterAll(async () => {
    await server.stop();
  });

  it('should initialize with expected defaults', () => {
    const service = new IncidentService();
    expect(service.currentIncident()).toBeNull();
    expect(service.targetStatus()).toBeNull();
    expect(service.sseConnected()).toBe(false);
    expect(service.activeMode()).toBe(IncidentExecutionMode.REPLAY);
    expect(service.finopsReduction()).toBe(0);
    expect(service.estimatedTokensSaved()).toBe(0);
    expect(service.evidenceCoveragePercent()).toBe(0);
    expect(service.signalsRatio()).toBe('0/4');
  });

  it('should calculate computed signals when incident detail is loaded', () => {
    const service = new IncidentService();
    service.currentIncident.set(JSON.parse(JSON.stringify(MOCK_INCIDENT)));

    expect(service.finopsReduction()).toBe(84);
    expect(service.estimatedTokensSaved()).toBe(10122);
    expect(service.evidenceCoveragePercent()).toBe(100);
    expect(service.signalsRatio()).toBe('4/4');
    expect(service.reasoningSource()).toBe(ReasoningProvider.LLM);
    expect(service.isPiiPassed()).toBe(true);
    expect(service.leakedPatternsCount()).toBe(0);
  });

  it('should toggle active mode and demo key and persist key in localStorage when available', () => {
    const store = new Map<string, string>();
    const mockStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      }
    } as unknown as Storage;
    const originalStorage = globalThis.localStorage;
    Object.defineProperty(globalThis, 'localStorage', {
      value: mockStorage,
      configurable: true
    });

    try {
      const service = new IncidentService();
      service.setActiveMode(IncidentExecutionMode.LIVE);
      expect(service.activeMode()).toBe(IncidentExecutionMode.LIVE);

      service.setLiveDemoKey('secret-demo-token');
      expect(service.liveDemoKey()).toBe('secret-demo-token');
      expect(store.get('zeromttr_live_demo_key')).toBe('secret-demo-token');

      const hydratedService = new IncidentService();
      expect(hydratedService.liveDemoKey()).toBe('secret-demo-token');

      service.setLiveDemoKey('');
      expect(store.has('zeromttr_live_demo_key')).toBe(false);
    } finally {
      Object.defineProperty(globalThis, 'localStorage', {
        value: originalStorage,
        configurable: true
      });
    }
  });

  it('should fetch target status and incidents from server', async () => {
    const service = new IncidentService();
    await service.fetchTargetStatus(baseUrl);
    expect(service.targetStatus()).not.toBeNull();
    expect(service.targetStatus()?.service).toBe('api-pagamentos-core');

    await service.fetchIncidents(baseUrl);
    expect(service.currentIncident()).not.toBeNull();
    expect(service.currentIncident()?.id).toBe('inc-20261110-001');
  });

  it('should trigger chaos, resetChaos, and simulateDecision while forwarding X-Live-Demo-Key when configured', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const service = new IncidentService();
    service.setActiveMode(IncidentExecutionMode.LIVE);
    service.setLiveDemoKey('test-key');

    await service.triggerChaos(baseUrl);
    expect(service.targetStatus()?.status).toBe(TargetHealthStatus.DEGRADED);

    await service.resetChaos(baseUrl);
    expect(service.targetStatus()?.status).toBe(TargetHealthStatus.HEALTHY);

    await service.fetchIncidents(baseUrl);
    await service.simulateDecision(DecisionAction.APPROVE, baseUrl);

    const resetCall = fetchSpy.mock.calls.find(([url]) => String(url).endsWith('/api/demo/reset'));
    const simCall = fetchSpy.mock.calls.find(([url]) =>
      String(url).endsWith('/api/demo/simulate-decision')
    );

    expect(resetCall?.[1]?.headers).toMatchObject({ 'X-Live-Demo-Key': 'test-key' });
    expect(simCall?.[1]?.headers).toMatchObject({ 'X-Live-Demo-Key': 'test-key' });
    fetchSpy.mockRestore();
  });

  it('should execute simulateDecision on current incident', async () => {
    const service = new IncidentService();
    await service.fetchIncidents(baseUrl);

    await service.simulateDecision(DecisionAction.APPROVE, baseUrl);
    expect(service.currentIncident()?.decision).toBe(DecisionAction.APPROVE);
    expect(service.currentIncident()?.decisionSource).toBe(DecisionSource.DEMO_SIMULATION);
    expect(service.currentIncident()?.state).toBe(IncidentState.RESOLVED);
  });

  it('should send a single simulate-decision request when it is triggered twice in a row', async () => {
    const service = new IncidentService();
    await service.fetchIncidents(baseUrl);
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    const first = service.simulateDecision(DecisionAction.APPROVE, baseUrl);
    expect(service.isSimulatingDecision()).toBe(true);
    const second = service.simulateDecision(DecisionAction.APPROVE, baseUrl);
    const [firstResult, secondResult] = await Promise.all([first, second]);

    const simulateCalls = fetchSpy.mock.calls.filter(([url]) =>
      String(url).endsWith('/api/demo/simulate-decision')
    );
    expect(simulateCalls).toHaveLength(1);
    expect(firstResult.ok).toBe(true);
    expect(secondResult).toBe(firstResult);
    expect(simulateCalls[0]?.[1]?.signal).toBeInstanceOf(AbortSignal);
    expect(service.isSimulatingDecision()).toBe(false);
    fetchSpy.mockRestore();
  });

  it('should ignore a stale target status response that arrives after a newer one', async () => {
    const service = new IncidentService();
    const statusResponse = (status: TargetHealthStatus) =>
      new Response(JSON.stringify({ service: 'api-pagamentos-core', status }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    let releaseStale: (res: Response) => void = () => undefined;
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            releaseStale = resolve;
          })
      )
      .mockResolvedValueOnce(statusResponse(TargetHealthStatus.DEGRADED));

    const stale = service.fetchTargetStatus(baseUrl);
    await service.fetchTargetStatus(baseUrl);
    releaseStale(statusResponse(TargetHealthStatus.HEALTHY));
    await stale;

    expect(service.targetStatus()?.status).toBe(TargetHealthStatus.DEGRADED);
    fetchSpy.mockRestore();
  });

  it('should ignore an error from a stale target status request that fails after a newer one succeeded', async () => {
    const service = new IncidentService();
    let failStale: (err: Error) => void = () => undefined;
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementationOnce(
        () =>
          new Promise<Response>((_resolve, reject) => {
            failStale = reject;
          })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ service: 'api-pagamentos-core', status: 'HEALTHY' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        })
      );

    const stale = service.fetchTargetStatus(baseUrl);
    await service.fetchTargetStatus(baseUrl);
    failStale(new Error('The operation was aborted due to timeout'));
    await stale;

    expect(service.targetStatus()?.status).toBe('HEALTHY');
    fetchSpy.mockRestore();
  });

  it('should skip a polling tick while the previous target status poll is still pending', async () => {
    vi.useFakeTimers();
    const service = new IncidentService();
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation((input) =>
        String(input).endsWith('/api/target/status')
          ? new Promise<Response>(() => undefined)
          : Promise.resolve(new Response('{}', { status: 200 }))
      );

    try {
      service.startTargetStatusPolling(baseUrl, 1000);
      await vi.advanceTimersByTimeAsync(3500);

      const statusCalls = fetchSpy.mock.calls.filter(([url]) =>
        String(url).endsWith('/api/target/status')
      );
      expect(statusCalls).toHaveLength(1);
      expect(statusCalls[0]?.[1]?.signal).toBeInstanceOf(AbortSignal);
    } finally {
      service.stopTargetStatusPolling();
      fetchSpy.mockRestore();
      vi.useRealTimers();
    }
  });

  it('should submit HMAC decision and record the response status', async () => {
    const service = new IncidentService();
    const validExp = Math.floor(Date.now() / 1000) + 3600;

    const ok = await service.submitDecision(
      'inc-20261110-001',
      {
        action: DecisionAction.APPROVE,
        sig: 'valid-hmac-signature',
        exp: validExp
      },
      baseUrl
    );

    expect(ok).toBe(true);
    expect(service.decisionStatusCode()).toBe(200);
    expect(service.decisionError()).toBeNull();
  });

  it('should return structured error details when triggerChaos receives 403 Forbidden', async () => {
    const service = new IncidentService();
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: 'Forbidden: Valid X-Live-Demo-Key required for live execution on public host'
          }),
          { status: 403, headers: { 'Content-Type': 'application/json' } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            service: 'api-pagamentos-core',
            status: TargetHealthStatus.HEALTHY,
            version: 'v2.14.7'
          }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' }
          }
        )
      );

    const result = await service.triggerChaos(baseUrl);
    expect(result).toEqual({
      ok: false,
      status: 403,
      error: 'Forbidden: Valid X-Live-Demo-Key required for live execution on public host'
    });

    fetchSpy.mockRestore();
  });

  it('should compute FSM flow stages and contextual hint across lifecycle states', () => {
    const service = new IncidentService();
    expect(service.fsmHintKey()).toBe('fsmHintIdle');
    expect(service.fsmStages()).toHaveLength(8);
    expect(service.fsmStages().every((stage) => stage.status === 'pending')).toBe(true);
    expect(service.isWorkflowRunning()).toBe(false);

    service.awaitingIncidentStart.set(true);
    expect(service.fsmHintKey()).toBe('fsmHintAwaitingAlert');
    expect(service.fsmStages()[0]?.status).toBe('active');
    expect(service.isWorkflowRunning()).toBe(true);

    service.awaitingIncidentStart.set(false);
    const incident = JSON.parse(JSON.stringify(MOCK_INCIDENT));
    incident.state = IncidentState.ENRICHING;
    service.currentIncident.set(incident);
    expect(service.fsmHintKey()).toBe('fsmHintActive');
    expect(service.isWorkflowRunning()).toBe(true);
    expect(service.fsmStages().map((stage) => stage.status)).toEqual([
      'completed',
      'completed',
      'completed',
      'active',
      'pending',
      'pending',
      'pending',
      'pending'
    ]);

    incident.state = IncidentState.NOTIFIED;
    service.currentIncident.set({ ...incident });
    expect(service.fsmHintKey()).toBe('fsmHintNotified');
    expect(service.isWorkflowRunning()).toBe(false);
    expect(service.fsmStages()[6]?.status).toBe('active');

    incident.state = IncidentState.RESOLVED;
    service.currentIncident.set({ ...incident });
    expect(service.fsmHintKey()).toBe('fsmHintResolved');
    expect(service.isWorkflowRunning()).toBe(false);
    expect(service.fsmStages().every((stage) => stage.status === 'completed')).toBe(true);
  });

  it('should mark the transition source stage as failed when incident transitions RECEIVED -> INVESTIGATING -> FAILED', () => {
    const service = new IncidentService();
    const incident = JSON.parse(JSON.stringify(MOCK_INCIDENT));
    incident.state = IncidentState.FAILED;
    incident.transitions = [
      { from: null, to: IncidentState.RECEIVED, at: '2026-11-23T00:00:00Z' },
      { from: IncidentState.RECEIVED, to: IncidentState.INVESTIGATING, at: '2026-11-23T00:00:01Z' },
      {
        from: IncidentState.INVESTIGATING,
        to: IncidentState.FAILED,
        at: '2026-11-23T00:00:02Z',
        reason: 'Reset'
      }
    ];
    service.currentIncident.set(incident);

    expect(service.fsmStages().map((stage) => stage.status)).toEqual([
      'completed',
      'completed',
      'failed',
      'pending',
      'pending',
      'pending',
      'pending',
      'pending'
    ]);
  });

  it('should ignore stale fetchIncident responses after resetChaos clears the incident', async () => {
    const service = new IncidentService();
    const incident = JSON.parse(JSON.stringify(MOCK_INCIDENT));
    service.currentIncident.set(incident);

    let resolveFetch!: (res: Response) => void;
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes(`/api/incidents/${incident.id}`)) {
        return new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        });
      }
      return new Response(JSON.stringify({ ok: true, status: TargetHealthStatus.HEALTHY }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    });

    const pendingFetch = service.fetchIncident(incident.id, baseUrl);
    await service.resetChaos(baseUrl, true);
    expect(service.currentIncident()).toBeNull();

    resolveFetch(
      new Response(JSON.stringify(incident), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      })
    );
    await pendingFetch;

    expect(service.currentIncident()).toBeNull();
    fetchSpy.mockRestore();
  });

  it('should cancel in-flight syncIncidentFallback polling when resetChaos clears awaiting state', async () => {
    const service = new IncidentService();
    service.awaitingIncidentStart.set(true);

    let resolveList!: (res: Response) => void;
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/incidents')) {
        return new Promise<Response>((resolve) => {
          resolveList = resolve;
        });
      }
      if (url.endsWith('/api/demo/reset')) {
        return new Response(JSON.stringify({ status: 'reset_completed' }), {
          status: 202,
          headers: { 'Content-Type': 'application/json' }
        });
      }
      return new Response(
        JSON.stringify({
          status: TargetHealthStatus.HEALTHY,
          service: 'api-pagamentos-core',
          version: 'v2.14.7',
          previousHealthyVersion: 'v2.14.7'
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    service.startTargetStatusPolling('http://localhost:8080', 10);
    await new Promise((resolve) => setTimeout(resolve, 25));
    service.stopTargetStatusPolling();

    await service.resetChaos('http://localhost:8080', true);
    expect(service.awaitingIncidentStart()).toBe(false);

    resolveList(
      new Response(
        JSON.stringify([{ id: MOCK_INCIDENT.id, startedAt: new Date().toISOString() }]),
        {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        }
      )
    );
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(service.currentIncident()).toBeNull();
    expect(service.awaitingIncidentStart()).toBe(false);
    fetchSpy.mockRestore();
  });

  it('should_toggle_healthy_traffic_and_expose_target_metrics', async () => {
    const service = new IncidentService();
    service.setLiveDemoKey('secret-key');

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ success: true, healthyTrafficActive: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        })
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            status: 'healthy',
            service: 'api-pagamentos-core',
            version: 'v2.14.7',
            previousHealthyVersion: 'v2.14.7',
            metrics: {
              requestsPerSecond: 2.4,
              errorRate5xxPercent: 0,
              p95LatencyMs: 18,
              poolActive: 1,
              poolWaiting: 0,
              poolMax: 10,
              healthyTrafficActive: true
            }
          }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' }
          }
        )
      );

    const result = await service.toggleHealthyTraffic(true, 'http://localhost:8080');
    expect(result).toEqual({ ok: true, status: 200 });
    expect(service.targetMetrics()?.healthyTrafficActive).toBe(true);
    expect(service.targetMetrics()?.requestsPerSecond).toBe(2.4);
    expect(service.targetMetrics()?.poolMax).toBe(10);

    fetchSpy.mockRestore();
  });

  it('should_fetch_demo_config_attach_turnstile_header_and_consume_token_after_action', async () => {
    const service = new IncidentService();
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            publicLiveDemo: true,
            turnstileSiteKey: '0x4AAAAAAATestKey',
            turnstileRequired: true,
            humanSessionEnabled: true
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ status: 'accepted', mode: 'live' }), {
          status: 202,
          headers: { 'Content-Type': 'application/json', 'X-Human-Session-Expires-In': '1800' }
        })
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            status: 'healthy',
            service: 'api-pagamentos-core',
            version: 'v2.14.8',
            previousHealthyVersion: 'v2.14.7'
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      );

    await service.fetchDemoConfig('http://localhost:8080');
    expect(service.demoModeEnabled()).toBe(true);
    expect(service.requireDemoKey()).toBe(false);
    expect(service.publicLiveDemo()).toBe(true);
    expect(service.turnstileSiteKey()).toBe('0x4AAAAAAATestKey');
    expect(service.turnstileRequired()).toBe(true);
    expect(service.isSimulationLockedByTurnstile()).toBe(true);

    service.setTurnstileToken('cf-token-abc');
    expect(service.isSimulationLockedByTurnstile()).toBe(false);

    service.setActiveMode('live');
    const chaosResult = await service.triggerChaos('http://localhost:8080');
    expect(chaosResult).toEqual({ ok: true, status: 202 });

    const chaosCallInit = fetchSpy.mock.calls[1]?.[1] as RequestInit | undefined;
    const chaosHeaders = chaosCallInit?.headers as Record<string, string> | undefined;
    expect(chaosHeaders?.['CF-Turnstile-Response']).toBe('cf-token-abc');

    // Token is consumed once and server-side human session keeps simulations unlocked without resetting widget
    expect(service.turnstileToken()).toBeNull();
    expect(service.turnstileVerified()).toBe(true);
    expect(service.turnstileResetCounter()).toBe(0);
    expect(service.isSimulationLockedByTurnstile()).toBe(false);

    // If the server later rejects with 403 TURNSTILE_REQUIRED (expired session), re-arm challenge
    fetchSpy
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            code: 'TURNSTILE_REQUIRED',
            error: 'Forbidden: Cloudflare Turnstile verification required'
          }),
          { status: 403, headers: { 'Content-Type': 'application/json' } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            status: 'healthy',
            service: 'api-pagamentos-core',
            version: 'v2.14.8',
            previousHealthyVersion: 'v2.14.7'
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      );

    const expiredRes = await service.resetChaos('http://localhost:8080');
    expect(expiredRes.ok).toBe(false);
    expect(expiredRes.errorCode).toBe('TURNSTILE_REQUIRED');
    expect(service.turnstileVerified()).toBe(false);
    expect(service.isSimulationLockedByTurnstile()).toBe(true);

    fetchSpy.mockRestore();
  });

  it('should_rearm_challenge_before_server_session_expires_and_track_session_header_on_rejected_actions', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const service = new IncidentService();
    const healthyStatus = (): Response =>
      new Response(
        JSON.stringify({
          status: 'healthy',
          service: 'api-pagamentos-core',
          version: 'v2.14.8',
          previousHealthyVersion: 'v2.14.7'
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            publicLiveDemo: true,
            turnstileSiteKey: '0x4AAAAAAATestKey',
            turnstileRequired: true,
            humanSessionEnabled: true,
            humanVerified: true,
            humanSessionExpiresIn: 60
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ code: 'SIMULATION_COOLDOWN', error: 'cooldown', retryAfterSeconds: 30 }),
          {
            status: 429,
            headers: { 'Content-Type': 'application/json', 'X-Human-Session-Expires-In': '1800' }
          }
        )
      )
      .mockResolvedValueOnce(healthyStatus());

    try {
      await service.fetchDemoConfig('http://localhost:8080');
      expect(service.turnstileVerified()).toBe(true);

      vi.advanceTimersByTime(54_000);
      expect(service.turnstileVerified()).toBe(true);
      vi.advanceTimersByTime(1_000);
      expect(service.turnstileVerified()).toBe(false);
      expect(service.isSimulationLockedByTurnstile()).toBe(true);

      // A rejected action that still passed the human session gate keeps the session tracked
      const cooldownRes = await service.resetChaos('http://localhost:8080');
      expect(cooldownRes.ok).toBe(false);
      expect(service.turnstileVerified()).toBe(true);
      vi.advanceTimersByTime(1_794_000);
      expect(service.turnstileVerified()).toBe(true);
      vi.advanceTimersByTime(1_000);
      expect(service.turnstileVerified()).toBe(false);
    } finally {
      fetchSpy.mockRestore();
      vi.useRealTimers();
    }
  });

  it('should_discount_elapsed_request_time_from_session_lifetime_and_never_verify_a_consumed_lifetime', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const service = new IncidentService();
    const delayed =
      (body: unknown, status: number, headers: Record<string, string> = {}) =>
      async (): Promise<Response> => {
        vi.setSystemTime(Date.now() + 3_000);
        return new Response(JSON.stringify(body), {
          status,
          headers: { 'Content-Type': 'application/json', ...headers }
        });
      };
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementationOnce(
        delayed(
          {
            publicLiveDemo: true,
            turnstileSiteKey: '0x4AAAAAAATestKey',
            turnstileRequired: true,
            humanSessionEnabled: true,
            humanVerified: true,
            humanSessionExpiresIn: 10
          },
          200
        )
      )
      .mockImplementationOnce(
        delayed({ status: 'accepted' }, 202, { 'X-Human-Session-Expires-In': '2' })
      )
      .mockResolvedValue(
        new Response(JSON.stringify({ status: 'healthy' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        })
      );

    try {
      await service.fetchDemoConfig('http://localhost:8080', 1, 0, 0);
      // 10 s advertised - 3 s in transit - 5 s margin => re-armed after 2 s
      expect(service.turnstileVerified()).toBe(true);
      vi.advanceTimersByTime(1_999);
      expect(service.turnstileVerified()).toBe(true);
      vi.advanceTimersByTime(1);
      expect(service.turnstileVerified()).toBe(false);

      // A successful action whose advertised lifetime was consumed in transit must not verify
      const res = await service.resetChaos('http://localhost:8080');
      expect(res.ok).toBe(true);
      expect(service.turnstileVerified()).toBe(false);
    } finally {
      fetchSpy.mockRestore();
      vi.useRealTimers();
    }
  });

  it('should_ignore_stale_session_observations_from_requests_superseded_by_a_renewal', async () => {
    const service = new IncidentService();
    const json = (body: unknown, status: number, headers: Record<string, string> = {}) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json', ...headers }
      });
    let resolveStale: (res: Response) => void = () => undefined;
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        json(
          {
            publicLiveDemo: true,
            turnstileSiteKey: '0x4AAAAAAATestKey',
            turnstileRequired: true,
            humanSessionEnabled: true,
            humanVerified: false
          },
          200
        )
      )
      // Request A (started first) stays in flight until after the renewal
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            resolveStale = resolve;
          })
      )
      // Request B (started later) renews the session
      .mockResolvedValueOnce(
        json({ status: 'accepted' }, 202, { 'X-Human-Session-Expires-In': '1800' })
      )
      .mockResolvedValue(json({ status: 'healthy' }, 200));

    try {
      await service.fetchDemoConfig('http://localhost:8080', 1, 0, 0);
      service.setTurnstileToken('cf-token-a');
      const staleAction = service.resetChaos('http://localhost:8080');
      service.setTurnstileToken('cf-token-b');
      await service.resetChaos('http://localhost:8080');
      expect(service.turnstileVerified()).toBe(true);

      resolveStale(json({ code: 'TURNSTILE_REJECTED', error: 'Forbidden' }, 403));
      await staleAction;
      expect(service.turnstileVerified()).toBe(true);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('should_not_verify_on_success_without_session_header_even_when_config_enabled_sessions', async () => {
    const service = new IncidentService();
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            publicLiveDemo: true,
            turnstileSiteKey: '0x4AAAAAAATestKey',
            turnstileRequired: true,
            humanSessionEnabled: true,
            humanVerified: false
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      )
      .mockResolvedValue(
        new Response(JSON.stringify({ status: 'accepted' }), {
          status: 202,
          headers: { 'Content-Type': 'application/json' }
        })
      );

    try {
      await service.fetchDemoConfig('http://localhost:8080', 1, 0, 0);
      service.setTurnstileToken('cf-token-abc');
      const res = await service.resetChaos('http://localhost:8080');
      expect(res.ok).toBe(true);
      expect(service.turnstileVerified()).toBe(false);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('should_keep_challenge_armed_after_success_when_server_human_session_is_disabled', async () => {
    const service = new IncidentService();
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            publicLiveDemo: true,
            turnstileSiteKey: '0x4AAAAAAATestKey',
            turnstileRequired: true,
            humanSessionEnabled: false
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ status: 'accepted', mode: 'live' }), {
          status: 202,
          headers: { 'Content-Type': 'application/json' }
        })
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            status: 'healthy',
            service: 'api-pagamentos-core',
            version: 'v2.14.8',
            previousHealthyVersion: 'v2.14.7'
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      );

    await service.fetchDemoConfig('http://localhost:8080');
    service.setTurnstileToken('cf-token-abc');
    service.setActiveMode('live');
    const chaosResult = await service.triggerChaos('http://localhost:8080');
    expect(chaosResult).toEqual({ ok: true, status: 202 });

    expect(service.turnstileVerified()).toBe(false);
    expect(service.turnstileToken()).toBeNull();
    expect(service.turnstileResetCounter()).toBe(1);
    expect(service.isSimulationLockedByTurnstile()).toBe(true);

    fetchSpy.mockRestore();
  });

  it('should_retry_fetchDemoConfig_on_failed_or_thrown_requests_and_store_turnstile_config_when_recovered', async () => {
    const service = new IncidentService();
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValueOnce(new Error('ECONNREFUSED'))
      .mockResolvedValueOnce(new Response('Service Unavailable', { status: 503 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            publicLiveDemo: true,
            turnstileSiteKey: '0x4AAAAAAARetryKey',
            turnstileRequired: true
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      );

    await service.fetchDemoConfig('http://localhost:8080', 3, 1);
    expect(fetchSpy).toHaveBeenCalledTimes(3);
    expect(service.publicLiveDemo()).toBe(true);
    expect(service.turnstileSiteKey()).toBe('0x4AAAAAAARetryKey');
    expect(service.turnstileRequired()).toBe(true);

    fetchSpy.mockRestore();
  });

  it('should_abort_stalled_fetchDemoConfig_after_deadline_and_recover_on_retry', async () => {
    const service = new IncidentService();
    let callCount = 0;
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((_input, init) => {
      callCount += 1;
      if (callCount === 1) {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('The operation was aborted.', 'AbortError'));
          });
        });
      }
      return Promise.resolve(
        new Response(
          JSON.stringify({
            publicLiveDemo: true,
            turnstileSiteKey: '0x4AAAAAAADeadlineRecovered',
            turnstileRequired: true
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      );
    });

    await service.fetchDemoConfig('http://localhost:8080', 2, 1, 20);
    expect(callCount).toBe(2);
    expect(service.turnstileSiteKey()).toBe('0x4AAAAAAADeadlineRecovered');
    expect(service.turnstileRequired()).toBe(true);

    fetchSpy.mockRestore();
  });

  it('should_treat_404_from_fetchDemoConfig_as_terminal_without_retrying_or_polling', async () => {
    const service = new IncidentService();
    const configCalls: string[] = [];
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/demo/config')) {
        configCalls.push(url);
        return new Response('Not Found', { status: 404 });
      }
      return new Response(
        JSON.stringify({
          status: TargetHealthStatus.HEALTHY,
          service: 'api-pagamentos-core',
          version: 'v2.14.7',
          previousHealthyVersion: 'v2.14.7'
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    await service.fetchDemoConfig('http://localhost:8080', 3, 1);
    expect(configCalls).toHaveLength(1);
    expect(service.demoModeEnabled()).toBe(false);
    expect(service.requireDemoKey()).toBe(true);
    expect(service.publicLiveDemo()).toBe(false);
    expect(service.turnstileSiteKey()).toBeNull();

    service.startTargetStatusPolling('http://localhost:8080', 15);
    await new Promise((resolve) => setTimeout(resolve, 45));
    service.stopTargetStatusPolling();

    expect(configCalls).toHaveLength(1);
    fetchSpy.mockRestore();
  });

  it('should_preserve_newer_turnstile_token_and_skip_widget_reset_when_slow_request_finishes', async () => {
    const service = new IncidentService();
    service.turnstileRequired.set(true);
    service.setTurnstileToken('token-1');

    let resolveChaos!: (res: Response) => void;
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/demo/chaos')) {
        return new Promise<Response>((resolve) => {
          resolveChaos = resolve;
        });
      }
      return Promise.resolve(
        new Response(
          JSON.stringify({
            status: TargetHealthStatus.HEALTHY,
            service: 'api-pagamentos-core',
            version: 'v2.14.7',
            previousHealthyVersion: 'v2.14.7'
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      );
    });

    const pendingChaos = service.triggerChaos('http://localhost:8080');
    expect(service.turnstileToken()).toBeNull();

    service.setTurnstileToken('token-2');
    resolveChaos(
      new Response(JSON.stringify({ status: 'accepted', mode: 'replay' }), {
        status: 202,
        headers: { 'Content-Type': 'application/json' }
      })
    );
    const result = await pendingChaos;
    expect(result).toEqual({ ok: true, status: 202 });
    expect(service.turnstileToken()).toBe('token-2');
    expect(service.turnstileResetCounter()).toBe(0);

    fetchSpy.mockRestore();
  });

  it('should_buffer_bounded_telemetryHistory_across_fetchTargetStatus_polls_and_retain_recovery_curve', async () => {
    const service = new IncidentService();
    let sampleIdx = 0;
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      sampleIdx += 1;
      const isDegraded = sampleIdx <= 25;
      return new Response(
        JSON.stringify({
          status: isDegraded ? TargetHealthStatus.DEGRADED : TargetHealthStatus.HEALTHY,
          service: 'api-pagamentos-core',
          version: isDegraded ? 'v2.14.8' : 'v2.14.7',
          previousHealthyVersion: 'v2.14.7',
          metrics: {
            requestsPerSecond: Number((1.2 + sampleIdx * 0.1).toFixed(1)),
            errorRate5xxPercent: isDegraded ? 100 : 0,
            p95LatencyMs: isDegraded ? 1200 : 22,
            poolActive: isDegraded ? 2 : 1,
            poolWaiting: isDegraded ? 3 : 0,
            poolMax: isDegraded ? 2 : 10,
            healthyTrafficActive: true
          }
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    for (let i = 0; i < 50; i++) {
      await service.fetchTargetStatus('http://localhost:8080');
    }

    const history = service.telemetryHistory();
    expect(history).toHaveLength(45);
    expect(history[0]?.errorRate5xxPercent).toBe(100);
    expect(history[history.length - 1]?.errorRate5xxPercent).toBe(0);
    expect(history[history.length - 1]?.p95LatencyMs).toBe(22);

    fetchSpy.mockRestore();
  });

  it('should expose the target service name and record saturation in the telemetry history', async () => {
    const service = new IncidentService();
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          status: TargetHealthStatus.HEALTHY,
          service: 'billing-worker',
          version: 'v2.0.0',
          previousHealthyVersion: 'v1.9.9',
          capabilities: {
            chaosSimulation: false,
            healthyTrafficToggle: true
          },
          metrics: {
            requestsPerSecond: 19,
            errorRate5xxPercent: 0,
            p95LatencyMs: 32,
            healthyTrafficActive: false,
            saturation: {
              resourceLabel: 'Worker Queue',
              active: 5,
              waiting: 1,
              max: 16
            }
          }
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    await service.fetchTargetStatus('http://localhost:8080');

    expect(service.targetServiceName()).toBe('billing-worker');
    expect(service.telemetryHistory()[0]?.saturationResourceLabel).toBe('Worker Queue');

    fetchSpy.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          status: TargetHealthStatus.HEALTHY,
          service: 'stateless-api',
          version: 'v1.0.0',
          previousHealthyVersion: 'v1.0.0',
          capabilities: {
            chaosSimulation: false,
            healthyTrafficToggle: false
          },
          metrics: {
            requestsPerSecond: 40,
            errorRate5xxPercent: 0,
            p95LatencyMs: 12,
            healthyTrafficActive: false
          }
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    await service.fetchTargetStatus('http://localhost:8080');
    expect(service.telemetryHistory()[1]?.saturationResourceLabel).toBeUndefined();

    fetchSpy.mockRestore();
  });

  it('should persist activeMode live across tabs only when authorized and default anonymous to replay', async () => {
    const store = new Map<string, string>();
    const mockStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      }
    } as unknown as Storage;
    const originalStorage = globalThis.localStorage;
    Object.defineProperty(globalThis, 'localStorage', {
      value: mockStorage,
      configurable: true
    });

    try {
      // 1. Authorized via liveDemoKey -> restores LIVE across new instance/tab
      const authorizedService = new IncidentService();
      authorizedService.setLiveDemoKey('valid-live-key');
      authorizedService.setActiveMode(IncidentExecutionMode.LIVE);
      expect(store.get('zeromttr_active_mode')).toBe(IncidentExecutionMode.LIVE);

      const newTabWithKey = new IncidentService();
      expect(newTabWithKey.activeMode()).toBe(IncidentExecutionMode.LIVE);

      // 2. Anonymous visitor without liveDemoKey and publicLiveDemo=false -> falls back safely to REPLAY
      store.delete('zeromttr_live_demo_key');
      const anonymousTab = new IncidentService();
      expect(anonymousTab.activeMode()).toBe(IncidentExecutionMode.REPLAY);

      // 3. Public live demo enabled -> restores LIVE once demo config confirms publicLiveDemo=true
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            publicLiveDemo: true,
            turnstileSiteKey: null,
            turnstileRequired: false
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      );
      await anonymousTab.fetchDemoConfig('http://localhost:8080');
      expect(anonymousTab.activeMode()).toBe(IncidentExecutionMode.LIVE);
      fetchSpy.mockRestore();
    } finally {
      Object.defineProperty(globalThis, 'localStorage', {
        value: originalStorage,
        configurable: true
      });
    }
  });

  it('should_align_mode_with_live_when_healthy_traffic_is_already_active_in_a_fresh_browser_context', async () => {
    const trafficStatus = {
      status: TargetHealthStatus.HEALTHY,
      service: 'api-pagamentos-core',
      version: 'v2.14.7',
      previousHealthyVersion: 'v2.14.7',
      capabilities: { chaosSimulation: true, healthyTrafficToggle: true },
      metrics: {
        requestsPerSecond: 1.4,
        errorRate5xxPercent: 0,
        p95LatencyMs: 7,
        healthyTrafficActive: true
      }
    };
    const respond = (body: unknown): Response =>
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    try {
      // Public live demo (no key required): fresh context aligns with Live once config is known
      fetchSpy.mockResolvedValueOnce(respond(trafficStatus));
      const publicService = new IncidentService();
      await publicService.fetchTargetStatus('http://localhost:8080');
      expect(publicService.activeMode()).toBe(IncidentExecutionMode.REPLAY);
      publicService.publicLiveDemo.set(true);
      fetchSpy.mockResolvedValueOnce(respond(trafficStatus));
      await publicService.fetchTargetStatus('http://localhost:8080');
      expect(publicService.activeMode()).toBe(IncidentExecutionMode.LIVE);

      // Key-protected deployment without key: stay in Replay (traffic can still be turned off)
      fetchSpy.mockResolvedValueOnce(respond(trafficStatus));
      const lockedService = new IncidentService();
      await lockedService.fetchTargetStatus('http://localhost:8080');
      expect(lockedService.activeMode()).toBe(IncidentExecutionMode.REPLAY);

      // Explicit user choice is never overridden
      fetchSpy.mockResolvedValueOnce(respond(trafficStatus));
      const chosenService = new IncidentService();
      chosenService.publicLiveDemo.set(true);
      chosenService.setActiveMode(IncidentExecutionMode.REPLAY);
      await chosenService.fetchTargetStatus('http://localhost:8080');
      expect(chosenService.activeMode()).toBe(IncidentExecutionMode.REPLAY);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('should_keep_saved_replay_mode_after_reload_when_healthy_traffic_is_active', async () => {
    const store = new Map<string, string>([['zeromttr_active_mode', IncidentExecutionMode.REPLAY]]);
    const mockStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      }
    } as unknown as Storage;
    const originalStorage = globalThis.localStorage;
    Object.defineProperty(globalThis, 'localStorage', { value: mockStorage, configurable: true });
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          status: TargetHealthStatus.HEALTHY,
          service: 'api-pagamentos-core',
          version: 'v2.14.7',
          previousHealthyVersion: 'v2.14.7',
          capabilities: { chaosSimulation: true, healthyTrafficToggle: true },
          metrics: {
            requestsPerSecond: 1.4,
            errorRate5xxPercent: 0,
            p95LatencyMs: 7,
            healthyTrafficActive: true
          }
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    try {
      const reloadedService = new IncidentService();
      reloadedService.publicLiveDemo.set(true);
      await reloadedService.fetchTargetStatus('http://localhost:8080');
      expect(reloadedService.activeMode()).toBe(IncidentExecutionMode.REPLAY);
    } finally {
      fetchSpy.mockRestore();
      Object.defineProperty(globalThis, 'localStorage', {
        value: originalStorage,
        configurable: true
      });
    }
  });

  it('should_handle_alert_suppressed_sse_even_for_dismissed_incident_and_stop_live_wait', async () => {
    const listeners = new Map<string, Array<(evt: MessageEvent) => void>>();
    const originalEventSource = globalThis.EventSource;
    class FakeEventSource {
      static readonly CLOSED = 2;
      readyState = 1;
      onopen: (() => void) | null = null;
      onerror: (() => void) | null = null;
      addEventListener(type: string, cb: (evt: MessageEvent) => void): void {
        const current = listeners.get(type) ?? [];
        current.push(cb);
        listeners.set(type, current);
      }
      close(): void {
        this.readyState = 2;
      }
    }
    globalThis.EventSource = FakeEventSource as unknown as typeof EventSource;

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/demo/chaos')) {
        return new Response(JSON.stringify({ status: 'accepted', mode: 'live' }), {
          status: 202,
          headers: { 'Content-Type': 'application/json' }
        });
      }
      return new Response(
        JSON.stringify({
          status: TargetHealthStatus.DEGRADED,
          service: 'api-pagamentos-core',
          version: 'v2.14.8',
          previousHealthyVersion: 'v2.14.7'
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    const service = new IncidentService();
    try {
      service.connectSse('http://localhost:8080');
      service.setActiveMode(IncidentExecutionMode.LIVE);
      service.currentIncident.set({
        ...JSON.parse(JSON.stringify(MOCK_INCIDENT)),
        id: 'inc-prev-resolved',
        state: IncidentState.RESOLVED
      });

      const suppressedSpy = vi.fn();
      const unsubscribe = service.onAlertSuppressed(suppressedSpy);

      // Triggers chaos, marking inc-prev-resolved as dismissed and awaitingIncidentStart = true
      const chaosRes = await service.triggerChaos('http://localhost:8080');
      expect(chaosRes.ok).toBe(true);
      expect(service.awaitingIncidentStart()).toBe(true);

      // Orchestrator suppresses webhook referencing inc-prev-resolved (which is in dismissedIncidentIds!)
      const suppressedPayload = {
        incidentId: 'inc-prev-resolved',
        service: 'api-pagamentos-core',
        reason: AlertSuppressionReason.REPEAT_SUPPRESSION,
        remainingSeconds: 420,
        windowSeconds: 900,
        at: '2026-11-28T02:45:00.000Z'
      };
      const handlers = listeners.get(IncidentEventType.ALERT_SUPPRESSED) ?? [];
      expect(handlers.length).toBeGreaterThan(0);
      for (const handler of handlers) {
        handler({ data: JSON.stringify(suppressedPayload) } as MessageEvent);
      }

      expect(service.awaitingIncidentStart()).toBe(false);
      expect(service.liveWaitSeconds()).toBe(0);
      expect(suppressedSpy).toHaveBeenCalledWith(suppressedPayload);

      // LLM connection failure SSE event notifies registered listeners and updates signal
      const llmFailedSpy = vi.fn();
      const unsubLlm = service.onLlmFailed(llmFailedSpy);
      const llmFailedPayload = {
        incidentId: 'inc-active-llm-fail',
        service: 'api-pagamentos-core',
        error: 'ECONNREFUSED http://ollama:11434/v1',
        fallbackUsed: true,
        at: '2026-11-28T02:46:00.000Z'
      };
      const llmHandlers = listeners.get(IncidentEventType.LLM_FAILED) ?? [];
      expect(llmHandlers.length).toBeGreaterThan(0);
      for (const handler of llmHandlers) {
        handler({ data: JSON.stringify(llmFailedPayload) } as MessageEvent);
      }
      expect(llmFailedSpy).toHaveBeenCalledWith(llmFailedPayload);

      unsubLlm();
      unsubscribe();
    } finally {
      service.disconnectSse();
      fetchSpy.mockRestore();
      globalThis.EventSource = originalEventSource;
    }
  });

  it.each([
    [IncidentState.FAILED, false],
    [IncidentState.RESOLVED, false],
    [IncidentState.REJECTED, false],
    [IncidentState.INVESTIGATING, true]
  ])(
    'should only switch to another incident from a transition SSE when it moves to a non-terminal state (%s)',
    (toState, expectsHydration) => {
      const sse = installFakeEventSource();
      const fetchSpy = vi
        .spyOn(globalThis, 'fetch')
        .mockImplementation(async () => new Response('{}', { status: 200 }));

      const service = new IncidentService();
      try {
        service.connectSse('http://localhost:8080');
        service.currentIncident.set({
          ...JSON.parse(JSON.stringify(MOCK_INCIDENT)),
          id: 'inc-current-viewed'
        });

        sse.emit(IncidentEventType.TRANSITION, {
          incidentId: 'inc-other-old',
          from: IncidentState.REMEDIATING,
          to: toState,
          at: '2026-11-29T20:00:00.000Z',
          reason: 'Demo reset by operator'
        });

        const otherIncidentFetches = fetchSpy.mock.calls.filter(([url]) =>
          String(url).endsWith('/api/incidents/inc-other-old')
        );
        expect(otherIncidentFetches.length > 0).toBe(expectsHydration);
        expect(service.currentIncident()?.id).toBe('inc-current-viewed');
      } finally {
        service.disconnectSse();
        fetchSpy.mockRestore();
        sse.restore();
      }
    }
  );

  it('should hydrate again when an incident still being hydrated reaches a terminal state', () => {
    const sse = installFakeEventSource();
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(() => new Promise<Response>(() => undefined));
    const dispatchTransition = (from: IncidentState, to: IncidentState) => {
      sse.emit(IncidentEventType.TRANSITION, {
        incidentId: 'inc-missed-new',
        from,
        to,
        at: '2026-11-29T21:00:00.000Z'
      });
    };

    const service = new IncidentService();
    try {
      service.connectSse('http://localhost:8080');
      service.currentIncident.set({
        ...JSON.parse(JSON.stringify(MOCK_INCIDENT)),
        id: 'inc-current-viewed'
      });

      dispatchTransition(IncidentState.RECEIVED, IncidentState.INVESTIGATING);
      dispatchTransition(IncidentState.INVESTIGATING, IncidentState.FAILED);

      const missedFetches = fetchSpy.mock.calls.filter(([url]) =>
        String(url).endsWith('/api/incidents/inc-missed-new')
      );
      expect(missedFetches).toHaveLength(2);
    } finally {
      service.disconnectSse();
      fetchSpy.mockRestore();
      sse.restore();
    }
  });

  it('should keep hydrating an incident when an older of two pending fetches settles first', async () => {
    const sse = installFakeEventSource();
    const pending: Array<(res: Response) => void> = [];
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          pending.push(resolve);
        })
    );
    const { emit } = sse;
    const fetchesOf = (id: string) =>
      fetchSpy.mock.calls.filter(([url]) => String(url).endsWith(`/api/incidents/${id}`)).length;

    const service = new IncidentService();
    try {
      service.connectSse('http://localhost:8080');
      service.currentIncident.set({
        ...JSON.parse(JSON.stringify(MOCK_INCIDENT)),
        id: 'inc-current-viewed'
      });
      const at = '2026-11-29T21:00:00.000Z';
      emit(IncidentEventType.TRANSITION, {
        incidentId: 'inc-missed',
        from: IncidentState.RECEIVED,
        to: IncidentState.INVESTIGATING,
        at
      });
      emit(IncidentEventType.TRANSITION, {
        incidentId: 'inc-missed',
        from: IncidentState.INVESTIGATING,
        to: IncidentState.ENRICHING,
        at
      });
      expect(fetchesOf('inc-missed')).toBe(2);

      pending[0]?.(new Response('{}', { status: 503 }));
      await vi.waitFor(() => expect(pending.length).toBeGreaterThanOrEqual(2));
      await new Promise((resolve) => setTimeout(resolve, 0));
      emit(IncidentEventType.TRANSITION, {
        incidentId: 'inc-missed',
        from: IncidentState.ENRICHING,
        to: IncidentState.FAILED,
        at
      });

      expect(fetchesOf('inc-missed')).toBe(3);
    } finally {
      service.disconnectSse();
      fetchSpy.mockRestore();
      sse.restore();
    }
  });

  it('should hydrate again when the startup incident reaches a terminal state before its detail arrives', async () => {
    const sse = installFakeEventSource();
    const detailResolvers: Array<(res: Response) => void> = [];
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      if (String(input).endsWith('/api/incidents')) {
        return Promise.resolve(
          new Response(JSON.stringify([{ ...MOCK_INCIDENT, id: 'inc-startup' }]), { status: 200 })
        );
      }
      return new Promise<Response>((resolve) => {
        detailResolvers.push(resolve);
      });
    });
    const detailFetches = () =>
      fetchSpy.mock.calls.filter(([url]) => String(url).endsWith('/api/incidents/inc-startup'))
        .length;

    const service = new IncidentService();
    try {
      service.connectSse('http://localhost:8080');
      const startup = service.fetchIncidents('http://localhost:8080');
      await vi.waitFor(() => expect(detailFetches()).toBe(1));

      sse.emit(IncidentEventType.TRANSITION, {
        incidentId: 'inc-startup',
        from: IncidentState.INVESTIGATING,
        to: IncidentState.FAILED,
        at: '2026-11-29T21:00:00.000Z'
      });
      expect(detailFetches()).toBe(2);

      const failedDetail = { ...MOCK_INCIDENT, id: 'inc-startup', state: IncidentState.FAILED };
      for (const resolve of detailResolvers) {
        resolve(new Response(JSON.stringify(failedDetail), { status: 200 }));
      }
      await startup;
      await vi.waitFor(() => expect(service.currentIncident()?.state).toBe(IncidentState.FAILED));
      expect(service.currentIncident()?.id).toBe('inc-startup');
    } finally {
      service.disconnectSse();
      fetchSpy.mockRestore();
      sse.restore();
    }
  });

  it('should not revive an abandoned startup fetch after a reset that cleared the selection', async () => {
    const sse = installFakeEventSource();
    const detailResolvers: Array<(res: Response) => void> = [];
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = String(input);
      if (url.endsWith('/api/incidents')) {
        return Promise.resolve(
          new Response(JSON.stringify([{ ...MOCK_INCIDENT, id: 'inc-startup' }]), { status: 200 })
        );
      }
      if (url.endsWith('/api/incidents/inc-startup')) {
        return new Promise<Response>((resolve) => {
          detailResolvers.push(resolve);
        });
      }
      if (url.endsWith('/api/demo/reset')) {
        return Promise.resolve(
          new Response(JSON.stringify({ status: 'reset_completed' }), { status: 202 })
        );
      }
      return Promise.resolve(
        new Response(JSON.stringify({ status: TargetHealthStatus.HEALTHY }), { status: 200 })
      );
    });
    const detailFetches = () =>
      fetchSpy.mock.calls.filter(([url]) => String(url).endsWith('/api/incidents/inc-startup'))
        .length;

    const service = new IncidentService();
    try {
      service.connectSse('http://localhost:8080');
      const startup = service.fetchIncidents('http://localhost:8080');
      await vi.waitFor(() => expect(detailFetches()).toBe(1));

      await service.resetChaos('http://localhost:8080', true);
      sse.emit(IncidentEventType.TRANSITION, {
        incidentId: 'inc-startup',
        from: IncidentState.INVESTIGATING,
        to: IncidentState.FAILED,
        at: '2026-11-29T21:00:00.000Z'
      });

      expect(detailFetches()).toBe(1);
      const failedDetail = { ...MOCK_INCIDENT, id: 'inc-startup', state: IncidentState.FAILED };
      for (const resolve of detailResolvers) {
        resolve(new Response(JSON.stringify(failedDetail), { status: 200 }));
      }
      await startup;
      expect(service.currentIncident()).toBeNull();
    } finally {
      service.disconnectSse();
      fetchSpy.mockRestore();
      sse.restore();
    }
  });

  it('should not let a pending startup fetch re-select its incident after a new simulation starts', async () => {
    const sse = installFakeEventSource();
    const detailResolvers: Array<(res: Response) => void> = [];
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = String(input);
      if (url.endsWith('/api/incidents')) {
        return Promise.resolve(
          new Response(JSON.stringify([{ ...MOCK_INCIDENT, id: 'inc-startup' }]), { status: 200 })
        );
      }
      if (url.endsWith('/api/incidents/inc-startup')) {
        return new Promise<Response>((resolve) => {
          detailResolvers.push(resolve);
        });
      }
      if (url.endsWith('/api/demo/chaos')) {
        return Promise.resolve(
          new Response(JSON.stringify({ status: 'chaos_triggered' }), { status: 202 })
        );
      }
      return Promise.resolve(
        new Response(JSON.stringify({ status: TargetHealthStatus.HEALTHY }), { status: 200 })
      );
    });
    const detailFetches = () =>
      fetchSpy.mock.calls.filter(([url]) => String(url).endsWith('/api/incidents/inc-startup'))
        .length;

    const service = new IncidentService();
    try {
      service.connectSse('http://localhost:8080');
      const startup = service.fetchIncidents('http://localhost:8080');
      await vi.waitFor(() => expect(detailFetches()).toBe(1));

      const result = await service.triggerChaos('http://localhost:8080');
      expect(result.ok).toBe(true);
      sse.emit(IncidentEventType.TRANSITION, {
        incidentId: 'inc-startup',
        from: IncidentState.INVESTIGATING,
        to: IncidentState.FAILED,
        at: '2026-11-29T21:00:00.000Z'
      });

      expect(detailFetches()).toBe(1);
      for (const resolve of detailResolvers) {
        resolve(
          new Response(JSON.stringify({ ...MOCK_INCIDENT, id: 'inc-startup' }), { status: 200 })
        );
      }
      await startup;
      expect(service.currentIncident()).toBeNull();
      expect(service.awaitingIncidentStart()).toBe(true);
    } finally {
      service.disconnectSse();
      fetchSpy.mockRestore();
      sse.restore();
    }
  });

  it('should retry the hydration on a terminal transition after the previous detail fetch failed', async () => {
    const sse = installFakeEventSource();
    const detailResolvers: Array<(res: Response) => void> = [];
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          detailResolvers.push(resolve);
        })
    );
    const fetchesOf = (id: string) =>
      fetchSpy.mock.calls.filter(([url]) => String(url).endsWith(`/api/incidents/${id}`)).length;
    const at = '2026-11-29T21:00:00.000Z';

    const service = new IncidentService();
    try {
      service.connectSse('http://localhost:8080');
      sse.emit(IncidentEventType.TRANSITION, {
        incidentId: 'inc-missed',
        from: IncidentState.RECEIVED,
        to: IncidentState.INVESTIGATING,
        at
      });
      expect(fetchesOf('inc-missed')).toBe(1);

      detailResolvers[0]?.(new Response('{}', { status: 503 }));
      await new Promise((resolve) => setTimeout(resolve, 0));
      sse.emit(IncidentEventType.TRANSITION, {
        incidentId: 'inc-missed',
        from: IncidentState.INVESTIGATING,
        to: IncidentState.FAILED,
        at
      });

      expect(fetchesOf('inc-missed')).toBe(2);
    } finally {
      service.disconnectSse();
      fetchSpy.mockRestore();
      sse.restore();
    }
  });

  it('should keep the staged transitions of the selected incident when a decision targets another one', () => {
    const sse = installFakeEventSource();
    const service = new IncidentService();
    try {
      service.connectSse('http://localhost:8080');
      service.currentIncident.set(JSON.parse(JSON.stringify(MOCK_INCIDENT)));
      service.stagedSseState.set(IncidentState.NOTIFIED);

      sse.emit(IncidentEventType.DECISION, {
        incidentId: 'inc-other',
        action: DecisionAction.APPROVE,
        source: DecisionSource.DEMO_SIMULATION
      });

      expect(service.stagedSseState()).toBe(IncidentState.NOTIFIED);
      expect(service.currentIncident()?.id).toBe(MOCK_INCIDENT.id);
    } finally {
      service.disconnectSse();
      sse.restore();
    }
  });

  it('should drop the staged state of the previous incident when the detail fetch selects another one', async () => {
    const service = new IncidentService();
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(
        new Response(JSON.stringify({ ...MOCK_INCIDENT, id: 'inc-selected' }), { status: 200 })
      );
    try {
      service.currentIncident.set(JSON.parse(JSON.stringify(MOCK_INCIDENT)));
      service.stagedSseState.set(IncidentState.NOTIFIED);

      await service.fetchIncident('inc-selected', 'http://localhost:8080');

      expect(service.currentIncident()?.id).toBe('inc-selected');
      expect(service.stagedSseState()).toBeNull();
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('should keep the staged state when the detail fetch refreshes the same incident', async () => {
    const service = new IncidentService();
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify(MOCK_INCIDENT), { status: 200 }));
    try {
      service.currentIncident.set(JSON.parse(JSON.stringify(MOCK_INCIDENT)));
      service.stagedSseState.set(IncidentState.NOTIFIED);

      await service.fetchIncident(MOCK_INCIDENT.id, 'http://localhost:8080');

      expect(service.stagedSseState()).toBe(IncidentState.NOTIFIED);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('should apply an SSE event once after reconnecting', () => {
    const sse = installFakeEventSource();
    const service = new IncidentService();
    try {
      service.connectSse('http://localhost:8080');
      service.connectSse('http://localhost:8080');
      service.currentIncident.set(JSON.parse(JSON.stringify(MOCK_INCIDENT)));
      const before = service.currentIncident()?.transitions.length ?? 0;

      sse.emit(IncidentEventType.TRANSITION, {
        incidentId: MOCK_INCIDENT.id,
        from: IncidentState.NOTIFIED,
        to: IncidentState.RESOLVED,
        at: '2026-11-29T21:00:00.000Z'
      });

      expect(service.currentIncident()?.transitions.length).toBe(before + 1);
    } finally {
      service.disconnectSse();
      sse.restore();
    }
  });

  it('should retry the hydration on a terminal transition after an event invalidated the detail response', async () => {
    const sse = installFakeEventSource();
    const detailResolvers: Array<(res: Response) => void> = [];
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          detailResolvers.push(resolve);
        })
    );
    const fetchesOf = (id: string) =>
      fetchSpy.mock.calls.filter(([url]) => String(url).endsWith(`/api/incidents/${id}`)).length;
    const at = '2026-11-29T21:00:00.000Z';

    const service = new IncidentService();
    try {
      service.connectSse('http://localhost:8080');
      service.currentIncident.set({
        ...JSON.parse(JSON.stringify(MOCK_INCIDENT)),
        id: 'inc-current-viewed'
      });
      sse.emit(IncidentEventType.TRANSITION, {
        incidentId: 'inc-missed',
        from: IncidentState.RECEIVED,
        to: IncidentState.INVESTIGATING,
        at
      });
      sse.emit(IncidentEventType.FINOPS, { incidentId: 'inc-missed' });
      detailResolvers[0]?.(
        new Response(JSON.stringify({ ...MOCK_INCIDENT, id: 'inc-missed' }), { status: 200 })
      );
      await new Promise((resolve) => setTimeout(resolve, 0));

      sse.emit(IncidentEventType.TRANSITION, {
        incidentId: 'inc-missed',
        from: IncidentState.INVESTIGATING,
        to: IncidentState.FAILED,
        at
      });

      expect(fetchesOf('inc-missed')).toBe(2);
    } finally {
      service.disconnectSse();
      fetchSpy.mockRestore();
      sse.restore();
    }
  });

  it('should not let a terminal transition replace the incident a later hydration selected', async () => {
    const sse = installFakeEventSource();
    const detailResolvers = new Map<string, (res: Response) => void>();
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const id = String(input).split('/').pop() ?? '';
      return new Promise<Response>((resolve) => {
        detailResolvers.set(id, resolve);
      });
    });
    const fetchesOf = (id: string) =>
      fetchSpy.mock.calls.filter(([url]) => String(url).endsWith(`/api/incidents/${id}`)).length;
    const at = '2026-11-29T21:00:00.000Z';

    const service = new IncidentService();
    try {
      service.connectSse('http://localhost:8080');
      service.currentIncident.set({
        ...JSON.parse(JSON.stringify(MOCK_INCIDENT)),
        id: 'inc-current-viewed'
      });
      for (const incidentId of ['inc-a', 'inc-b']) {
        sse.emit(IncidentEventType.TRANSITION, {
          incidentId,
          from: IncidentState.RECEIVED,
          to: IncidentState.INVESTIGATING,
          at
        });
      }
      detailResolvers.get('inc-b')?.(
        new Response(JSON.stringify({ ...MOCK_INCIDENT, id: 'inc-b' }), { status: 200 })
      );
      await vi.waitFor(() => expect(service.currentIncident()?.id).toBe('inc-b'));

      sse.emit(IncidentEventType.TRANSITION, {
        incidentId: 'inc-a',
        from: IncidentState.INVESTIGATING,
        to: IncidentState.FAILED,
        at
      });

      expect(fetchesOf('inc-a')).toBe(1);
      expect(service.currentIncident()?.id).toBe('inc-b');
    } finally {
      service.disconnectSse();
      fetchSpy.mockRestore();
      sse.restore();
    }
  });

  it('should ignore a startup incident list that a clearing reset has overtaken', async () => {
    let resolveList: (res: Response) => void = () => undefined;
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = String(input);
      if (url.endsWith('/api/incidents')) {
        return new Promise<Response>((resolve) => {
          resolveList = resolve;
        });
      }
      if (url.endsWith('/api/demo/reset')) {
        return Promise.resolve(new Response('{}', { status: 202 }));
      }
      return Promise.resolve(
        new Response(JSON.stringify({ ...MOCK_INCIDENT, id: 'inc-startup' }), { status: 200 })
      );
    });
    const detailFetches = () =>
      fetchSpy.mock.calls.filter(([url]) => String(url).endsWith('/api/incidents/inc-startup'))
        .length;

    const service = new IncidentService();
    try {
      const startup = service.fetchIncidents('http://localhost:8080');
      await vi.waitFor(() => expect(typeof resolveList).toBe('function'));
      await service.resetChaos('http://localhost:8080', true);

      resolveList(
        new Response(JSON.stringify([{ ...MOCK_INCIDENT, id: 'inc-startup' }]), { status: 200 })
      );
      await startup;

      expect(detailFetches()).toBe(0);
      expect(service.currentIncident()).toBeNull();
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('should apply a simulated decision only to the incident that was sent', async () => {
    const service = new IncidentService();
    let resolveDecision: (res: Response) => void = () => undefined;
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      if (String(input).endsWith('/api/demo/simulate-decision')) {
        return new Promise<Response>((resolve) => {
          resolveDecision = resolve;
        });
      }
      return Promise.resolve(
        new Response(JSON.stringify({ status: TargetHealthStatus.HEALTHY }), { status: 200 })
      );
    });
    try {
      service.currentIncident.set({
        ...JSON.parse(JSON.stringify(MOCK_INCIDENT)),
        id: 'inc-sent',
        state: IncidentState.NOTIFIED
      });
      const pending = service.simulateDecision(DecisionAction.APPROVE, baseUrl);

      // Another incident takes the view before the POST completes
      service.currentIncident.set({
        ...JSON.parse(JSON.stringify(MOCK_INCIDENT)),
        id: 'inc-selected-meanwhile',
        state: IncidentState.INVESTIGATING
      });
      resolveDecision(new Response('{}', { status: 200 }));
      const result = await pending;

      expect(result.ok).toBe(true);
      expect(service.currentIncident()?.id).toBe('inc-selected-meanwhile');
      expect(service.currentIncident()?.state).toBe(IncidentState.INVESTIGATING);
      expect(service.currentIncident()?.decision).toBeUndefined();
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('should not answer a different pending decision with the result of the first one', async () => {
    const service = new IncidentService();
    await service.fetchIncidents(baseUrl);
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    const approve = service.simulateDecision(DecisionAction.APPROVE, baseUrl);
    const reject = await service.simulateDecision(DecisionAction.REJECT, baseUrl);
    const approved = await approve;

    const simulateCalls = fetchSpy.mock.calls.filter(([url]) =>
      String(url).endsWith('/api/demo/simulate-decision')
    );
    expect(simulateCalls).toHaveLength(1);
    expect(approved.ok).toBe(true);
    expect(reject.ok).toBe(false);
    expect(reject.error).toContain('already in progress');
    fetchSpy.mockRestore();
  });

  it('should keep a newer hydration pending when a fetch from before an incident takeover settles', async () => {
    const sse = installFakeEventSource();
    const detailResolvers: Array<(res: Response) => void> = [];
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          detailResolvers.push(resolve);
        })
    );
    const fetchesOf = (id: string) =>
      fetchSpy.mock.calls.filter(([url]) => String(url).endsWith(`/api/incidents/${id}`)).length;
    const at = '2026-11-29T21:00:00.000Z';

    const service = new IncidentService();
    try {
      service.connectSse('http://localhost:8080');
      service.currentIncident.set({
        ...JSON.parse(JSON.stringify(MOCK_INCIDENT)),
        id: 'inc-current-viewed'
      });
      sse.emit(IncidentEventType.TRANSITION, {
        incidentId: 'inc-missed',
        from: IncidentState.RECEIVED,
        to: IncidentState.INVESTIGATING,
        at
      });
      sse.emit(IncidentEventType.CREATED, {
        incidentId: 'inc-takeover',
        service: 'api-pagamentos-core',
        severity: 'critical',
        mode: IncidentExecutionMode.REPLAY,
        at
      });
      sse.emit(IncidentEventType.TRANSITION, {
        incidentId: 'inc-missed',
        from: IncidentState.INVESTIGATING,
        to: IncidentState.ENRICHING,
        at
      });
      expect(fetchesOf('inc-missed')).toBe(2);

      detailResolvers[0]?.(new Response('{}', { status: 503 }));
      await new Promise((resolve) => setTimeout(resolve, 0));
      sse.emit(IncidentEventType.TRANSITION, {
        incidentId: 'inc-missed',
        from: IncidentState.ENRICHING,
        to: IncidentState.FAILED,
        at
      });

      expect(fetchesOf('inc-missed')).toBe(3);
    } finally {
      service.disconnectSse();
      fetchSpy.mockRestore();
      sse.restore();
    }
  });

  it('should not let a terminal transition of an abandoned hydration replace a newly created incident', () => {
    const sse = installFakeEventSource();
    const pending: Array<(res: Response) => void> = [];
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          pending.push(resolve);
        })
    );
    const { emit } = sse;
    const fetchesOf = (id: string) =>
      fetchSpy.mock.calls.filter(([url]) => String(url).endsWith(`/api/incidents/${id}`)).length;

    const service = new IncidentService();
    try {
      service.connectSse('http://localhost:8080');
      const at = '2026-11-29T21:00:00.000Z';
      emit(IncidentEventType.TRANSITION, {
        incidentId: 'inc-abandoned',
        from: IncidentState.RECEIVED,
        to: IncidentState.INVESTIGATING,
        at
      });
      emit(IncidentEventType.CREATED, {
        incidentId: 'inc-newer',
        service: 'api-pagamentos-core',
        severity: 'critical',
        mode: 'replay',
        at
      });
      emit(IncidentEventType.TRANSITION, {
        incidentId: 'inc-abandoned',
        from: IncidentState.INVESTIGATING,
        to: IncidentState.FAILED,
        at
      });

      expect(fetchesOf('inc-abandoned')).toBe(1);
      expect(service.currentIncident()?.id).toBe('inc-newer');
    } finally {
      service.disconnectSse();
      fetchSpy.mockRestore();
      sse.restore();
    }
  });

  it('should keep the staged FSM animation of the viewed incident when another incident fails', () => {
    vi.useFakeTimers();
    const sse = installFakeEventSource();
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => new Response('{}', { status: 200 }));
    const dispatchTransition = (incidentId: string, from: IncidentState, to: IncidentState) => {
      sse.emit(IncidentEventType.TRANSITION, {
        incidentId,
        from,
        to,
        at: '2026-11-29T20:00:00.000Z'
      });
    };

    const service = new IncidentService();
    try {
      service.connectSse('http://localhost:8080');
      service.currentIncident.set({
        ...JSON.parse(JSON.stringify(MOCK_INCIDENT)),
        id: 'inc-current-viewed',
        state: IncidentState.RECEIVED
      });
      dispatchTransition('inc-current-viewed', IncidentState.RECEIVED, IncidentState.INVESTIGATING);
      dispatchTransition(
        'inc-current-viewed',
        IncidentState.INVESTIGATING,
        IncidentState.ENRICHING
      );
      expect(service.displayedFsmState()).toBe(IncidentState.INVESTIGATING);

      dispatchTransition('inc-other-old', IncidentState.REMEDIATING, IncidentState.FAILED);

      expect(service.displayedFsmState()).toBe(IncidentState.INVESTIGATING);
      expect(service.currentIncident()?.state).toBe(IncidentState.ENRICHING);
    } finally {
      service.disconnectSse();
      fetchSpy.mockRestore();
      sse.restore();
      vi.useRealTimers();
    }
  });

  it('should_ignore_malformed_foreign_service_and_repeated_suppression_sse_events', () => {
    const listeners = new Map<string, Array<(evt: MessageEvent) => void>>();
    const originalEventSource = globalThis.EventSource;
    class FakeEventSource {
      static readonly CLOSED = 2;
      readyState = 1;
      onopen: (() => void) | null = null;
      onerror: (() => void) | null = null;
      addEventListener(type: string, cb: (evt: MessageEvent) => void): void {
        const current = listeners.get(type) ?? [];
        current.push(cb);
        listeners.set(type, current);
      }
      close(): void {
        this.readyState = 2;
      }
    }
    globalThis.EventSource = FakeEventSource as unknown as typeof EventSource;
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(
      async () =>
        new Response(JSON.stringify({ status: TargetHealthStatus.HEALTHY }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        })
    );

    const service = new IncidentService();
    const emit = (type: string, payload: unknown): void => {
      for (const handler of listeners.get(type) ?? []) {
        handler({ data: JSON.stringify(payload) } as MessageEvent);
      }
    };
    try {
      service.connectSse('http://localhost:8080');
      service.targetStatus.set({
        status: TargetHealthStatus.HEALTHY,
        service: 'api-pagamentos-core',
        version: 'v2.14.7',
        previousHealthyVersion: 'v2.14.7',
        capabilities: { chaosSimulation: true, healthyTrafficToggle: true }
      });
      const suppressedSpy = vi.fn();
      const llmFailedSpy = vi.fn();
      const unsubscribe = service.onAlertSuppressed(suppressedSpy);
      const unsubLlm = service.onLlmFailed(llmFailedSpy);

      const validPayload = {
        incidentId: 'inc-prev-resolved',
        service: 'api-pagamentos-core',
        reason: AlertSuppressionReason.REPEAT_SUPPRESSION,
        remainingSeconds: 420,
        windowSeconds: 900,
        at: '2026-11-28T02:45:00.000Z'
      };

      emit(IncidentEventType.ALERT_SUPPRESSED, { ...validPayload, remainingSeconds: undefined });
      emit(IncidentEventType.LLM_FAILED, { incidentId: 'inc-llm', service: 'api-pagamentos-core' });
      emit(IncidentEventType.ALERT_SUPPRESSED, { ...validPayload, service: 'other-service' });
      expect(suppressedSpy).not.toHaveBeenCalled();
      expect(llmFailedSpy).not.toHaveBeenCalled();

      emit(IncidentEventType.ALERT_SUPPRESSED, validPayload);
      emit(IncidentEventType.ALERT_SUPPRESSED, { ...validPayload, remainingSeconds: 360 });
      expect(suppressedSpy).toHaveBeenCalledTimes(1);

      const validLlmPayload = {
        incidentId: 'inc-llm',
        service: 'api-pagamentos-core',
        error: 'LLM provider request failed',
        fallbackUsed: true,
        at: '2026-11-28T02:46:00.000Z'
      };
      emit(IncidentEventType.LLM_FAILED, { ...validLlmPayload, service: 'other-service' });
      expect(llmFailedSpy).not.toHaveBeenCalled();
      emit(IncidentEventType.LLM_FAILED, validLlmPayload);
      expect(llmFailedSpy).toHaveBeenCalledTimes(1);

      unsubLlm();
      unsubscribe();
    } finally {
      service.disconnectSse();
      fetchSpy.mockRestore();
      globalThis.EventSource = originalEventSource;
    }
  });

  it('should_notify_live_wait_exceeded_once_when_grafana_alert_takes_45s_or_more', async () => {
    vi.useFakeTimers();
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/demo/chaos')) {
        return new Response(JSON.stringify({ status: 'accepted', mode: 'live' }), {
          status: 202,
          headers: { 'Content-Type': 'application/json' }
        });
      }
      return new Response(
        JSON.stringify({
          status: TargetHealthStatus.DEGRADED,
          service: 'api-pagamentos-core',
          version: 'v2.14.8',
          previousHealthyVersion: 'v2.14.7'
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    const service = new IncidentService();
    try {
      const waitExceededSpy = vi.fn();
      const unsubscribe = service.onLiveWaitExceeded(waitExceededSpy);

      service.setActiveMode(IncidentExecutionMode.LIVE);
      await service.triggerChaos('http://localhost:8080');
      expect(service.awaitingIncidentStart()).toBe(true);

      vi.advanceTimersByTime(44_000);
      expect(waitExceededSpy).not.toHaveBeenCalled();

      vi.advanceTimersByTime(1_000);
      expect(waitExceededSpy).toHaveBeenCalledTimes(1);
      expect(waitExceededSpy).toHaveBeenCalledWith(45);

      // Should only fire once during the same wait cycle
      vi.advanceTimersByTime(30_000);
      expect(waitExceededSpy).toHaveBeenCalledTimes(1);

      unsubscribe();
      service.awaitingIncidentStart.set(false);
    } finally {
      service.disconnectSse();
      fetchSpy.mockRestore();
      vi.useRealTimers();
    }
  });
});
