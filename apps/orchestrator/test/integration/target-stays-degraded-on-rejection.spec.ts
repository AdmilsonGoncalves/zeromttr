import { describe, it, expect, vi, afterAll } from 'vitest';
import request from 'supertest';
import { HTTP_STATUS } from '@zeromttr/utils/http';
import { createApp } from '../../src/http/app.js';
import { SseEventBroadcaster } from '../../src/http/events.sse.js';
import { createDemoRouterFactory } from '../../src/demo/demo.controller.js';
import { SimulateDemoDecision } from '../../src/demo/simulate-demo-decision.js';
import type { DemoControlPort } from '../../src/demo/demo-control.port.js';
import {
  AlertSeverity,
  DecisionAction,
  IncidentExecutionMode
} from '../../src/domain/incident-enums.js';
import { IncidentState } from '../../src/domain/incident-state.js';
import { Incident } from '../../src/domain/incident.js';
import { DecisionHmac } from '../../src/domain/decision-hmac.js';
import type { IncidentRepository } from '../../src/ports/incident-repository.port.js';
import type { Clock } from '../../src/ports/clock.port.js';
import type { ToolsPort } from '../../src/ports/tools.port.js';
import { RecordDecision } from '../../src/application/record-decision.js';
import { createStubHandleAlert, createStubWorkflow } from '../helpers/test-doubles.helper.js';

describe('The demo target after a human decision', () => {
  const DASHBOARD_TOKEN = 'test-dashboard-api-token-789';
  const HMAC_SECRET = 'test-hmac-secret-zeromttr-2026';
  const NOW_SEC = 1730000000;
  const EXP = NOW_SEC + 900;

  const clock: Clock = {
    now: () => NOW_SEC * 1000,
    iso: () => '2026-11-10T12:00:00.000Z'
  };
  const toolsPort = {
    annotateGrafanaIncident: vi.fn(async () => ({ annotationId: 301, success: true }))
  } as unknown as ToolsPort;
  const broadcaster = new SseEventBroadcaster();

  afterAll(() => {
    broadcaster.close();
  });

  const createLiveIncident = (id: string): Incident =>
    new Incident({
      id,
      service: 'api-pagamentos-core',
      severity: AlertSeverity.CRITICAL,
      fingerprint: `alert:${id}`,
      state: IncidentState.NOTIFIED,
      mode: IncidentExecutionMode.LIVE
    });

  const createRepository = (incident: Incident): IncidentRepository => ({
    findById: vi.fn(async (id: string) => (id === incident.id ? incident : null)),
    findOpenByFingerprint: vi.fn(async () => null),
    findAll: vi.fn(async () => [incident]),
    save: vi.fn(async () => {})
  });

  it('should leave the target degraded when a simulated rejection is recorded, and restore it on approval', async () => {
    const rejected = createLiveIncident('inc-sim-reject');
    const approved = createLiveIncident('inc-sim-approve');
    const repository: IncidentRepository = {
      ...createRepository(rejected),
      findById: vi.fn(async (id: string) =>
        id === rejected.id ? rejected : id === approved.id ? approved : null
      )
    };
    const demoControlPort: DemoControlPort = {
      triggerChaos: vi.fn(),
      toggleHealthyTraffic: vi.fn(),
      reset: vi.fn(async () => {})
    };
    const app = createApp({
      repository,
      targetStatusPort: { getStatus: vi.fn() },
      handleAlert: createStubHandleAlert(repository),
      orchestratorWorkflow: createStubWorkflow(),
      recordDecision: new RecordDecision(repository, toolsPort, clock, broadcaster, HMAC_SECRET),
      broadcaster,
      dashboardApiToken: DASHBOARD_TOKEN,
      demoRouter: createDemoRouterFactory({
        repository,
        demoControlPort,
        simulateDemoDecision: new SimulateDemoDecision(repository, toolsPort, broadcaster)
      })
    });
    const decide = (incidentId: string, action: DecisionAction) =>
      request(app)
        .post('/api/demo/simulate-decision')
        .set('Authorization', `Bearer ${DASHBOARD_TOKEN}`)
        .send({ incidentId, action });

    const reject = await decide(rejected.id, DecisionAction.REJECT);
    expect(reject.status).toBe(HTTP_STATUS.OK);
    expect(rejected.state).toBe(IncidentState.REJECTED);
    expect(demoControlPort.reset).not.toHaveBeenCalled();

    const approve = await decide(approved.id, DecisionAction.APPROVE);
    expect(approve.status).toBe(HTTP_STATUS.OK);
    expect(demoControlPort.reset).toHaveBeenCalledTimes(1);
  });

  it.each([
    [DecisionAction.APPROVE, 1],
    [DecisionAction.REJECT, 0]
  ])(
    'should run the post-approval hook for a signed %s link %i time(s)',
    async (action, expectedCalls) => {
      const incident = createLiveIncident(`inc-email-${action}`);
      const repository = createRepository(incident);
      const onIncidentApproved = vi.fn(async () => {});
      const app = createApp({
        repository,
        targetStatusPort: { getStatus: vi.fn() },
        handleAlert: createStubHandleAlert(repository),
        orchestratorWorkflow: createStubWorkflow(),
        recordDecision: new RecordDecision(
          repository,
          toolsPort,
          clock,
          broadcaster,
          HMAC_SECRET,
          undefined,
          onIncidentApproved
        ),
        broadcaster,
        dashboardApiToken: DASHBOARD_TOKEN
      });

      const sig = DecisionHmac.sign(incident.id, action, EXP, HMAC_SECRET);
      const res = await request(app)
        .post(`/api/incidents/${incident.id}/decision`)
        .send({ action, sig, exp: EXP });

      expect(res.status).toBe(HTTP_STATUS.OK);
      expect(onIncidentApproved).toHaveBeenCalledTimes(expectedCalls);
    }
  );
});
