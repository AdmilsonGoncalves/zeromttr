import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { z } from 'zod';
import type { TargetCapabilities } from '@zeromttr/contracts';
import { HTTP_STATUS } from '@zeromttr/utils/http';
import { TargetHealthStatus } from '../domain/incident-enums.js';
import { createLiveDemoKeyMiddleware } from '../http/auth.js';
import {
  createTurnstileMiddleware,
  resolveHumanSessionRemainingSeconds,
  resolveHumanSessionSeconds,
  validateTurnstileConfigPair
} from '../http/turnstile.js';
import { DemoErrorCode } from '../http/http-constants.js';
import type { TargetStatusPort } from '../ports/target-status.port.js';

export type TargetCapabilityKey = keyof TargetCapabilities;

export interface DemoRuntimeConfig {
  demoModeEnabled: boolean;
  requireDemoKey: boolean;
  publicLiveDemo: boolean;
  turnstileSiteKey: string | null;
  turnstileRequired: boolean;
  /** Whether a passed challenge issues a reusable signed session (false when `TURNSTILE_SESSION_SECONDS=0`). */
  humanSessionEnabled: boolean;
  humanVerified: boolean;
  /** Remaining lifetime (s) of the caller's verified session, so the dashboard can re-arm the challenge in time. */
  humanSessionExpiresIn: number | null;
}

export interface DemoGuardDependencies {
  targetStatusPort?: TargetStatusPort;
  dashboardAuthMiddleware?: RequestHandler;
  liveDemoKey?: string;
  publicLiveDemo?: boolean;
  requireDemoKey?: boolean;
  turnstileSiteKey?: string;
  turnstileSecretKey?: string;
  turnstileSessionSeconds?: number;
  liveDemoMiddleware?: (req: Request, res: Response, next: NextFunction) => void;
  turnstileMiddleware?: RequestHandler;
}

export interface DemoAccessGuards {
  readonly dashboardMiddlewares: RequestHandler[];
  readonly turnstileMiddleware: RequestHandler;
  getRuntimeConfig(req?: Request): DemoRuntimeConfig;
  authorizeLiveDemo(req: Request, res: Response): Promise<boolean>;
  checkCapability(
    capability: TargetCapabilityKey,
    res: Response,
    errorMessage: string
  ): Promise<boolean>;
}

/**
 * Executes an Express authorization middleware programmatically inside an async handler,
 * enabling conditional auth checks (e.g., requiring `X-Live-Demo-Key` only for live sessions).
 *
 * - Resolves `true` when the middleware calls `next()` or `next(null)` (request authorized).
 * - Resolves `false` when the middleware ends or writes the response (e.g., 401/403 denial).
 * - Rejects with `err` when the middleware calls `next(err)` with a non-nullish error or throws synchronously.
 */
function evaluateAuthMiddleware(
  middleware: RequestHandler,
  req: Request,
  res: Response
): Promise<boolean> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (allowed: boolean): void => {
      if (!settled) {
        settled = true;
        resolve(allowed);
      }
    };
    const fail = (err: unknown): void => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    };

    res.once('finish', () => finish(false));
    try {
      middleware(req, res, (err?: unknown) => {
        if (err !== undefined && err !== null) {
          fail(err);
          return;
        }
        finish(true);
      });
    } catch (err) {
      fail(err);
      return;
    }

    if (res.writableEnded || res.headersSent) {
      finish(false);
    }
  });
}

/**
 * Wraps an async Express route handler so rejected promises reach Express error handling.
 */
export function asAsyncHandler(
  handler: (req: Request, res: Response) => Promise<void>
): RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void => {
    void handler(req, res).catch(next);
  };
}

/**
 * Validates a request payload against a Zod schema, responding with 400 Bad Request on failure.
 */
export function parseDemoPayload<T>(
  schema: z.ZodType<T>,
  body: unknown,
  res: Response,
  errorMessage: string
): T | null {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    res.status(HTTP_STATUS.BAD_REQUEST).json({
      error: errorMessage,
      details: parsed.error.format()
    });
    return null;
  }
  return parsed.data;
}

/**
 * Resolves runtime demo configuration, Turnstile, live-key auth, and target capability guards.
 */
export function createDemoAccessGuards(dependencies: DemoGuardDependencies): DemoAccessGuards {
  const requireDemoKey =
    dependencies.requireDemoKey !== undefined
      ? dependencies.requireDemoKey
      : dependencies.publicLiveDemo !== true;
  const publicLiveDemo = !requireDemoKey;
  const turnstileSiteKey = dependencies.turnstileSiteKey?.trim() || null;
  const turnstileSecretKey = dependencies.turnstileSecretKey?.trim() || undefined;
  validateTurnstileConfigPair(turnstileSiteKey, turnstileSecretKey);
  const turnstileRequired = Boolean(turnstileSiteKey && turnstileSecretKey);
  const humanSessionSeconds = resolveHumanSessionSeconds(dependencies.turnstileSessionSeconds);
  const humanSessionEnabled = turnstileRequired && humanSessionSeconds > 0;

  const liveDemoAuth =
    dependencies.liveDemoMiddleware ??
    createLiveDemoKeyMiddleware(dependencies.liveDemoKey, { publicLiveDemo });

  const turnstileMiddleware =
    dependencies.turnstileMiddleware ??
    createTurnstileMiddleware({
      secretKey: turnstileSecretKey,
      sessionSeconds: humanSessionSeconds
    });

  const dashboardMiddlewares: RequestHandler[] = dependencies.dashboardAuthMiddleware
    ? [dependencies.dashboardAuthMiddleware]
    : [];

  return {
    dashboardMiddlewares,
    turnstileMiddleware,
    getRuntimeConfig: (req?: Request) => {
      const humanSessionExpiresIn =
        req !== undefined && humanSessionEnabled
          ? resolveHumanSessionRemainingSeconds(
              req,
              turnstileSecretKey,
              Date.now,
              humanSessionSeconds
            )
          : null;
      return {
        demoModeEnabled: true,
        requireDemoKey,
        publicLiveDemo,
        turnstileSiteKey,
        turnstileRequired,
        humanSessionEnabled,
        humanVerified: humanSessionExpiresIn !== null,
        humanSessionExpiresIn
      };
    },
    authorizeLiveDemo: (req: Request, res: Response) =>
      evaluateAuthMiddleware(liveDemoAuth, req, res),
    checkCapability: async (
      capability: TargetCapabilityKey,
      res: Response,
      errorMessage: string
    ): Promise<boolean> => {
      if (!dependencies.targetStatusPort) {
        return true;
      }
      const targetStatus = await dependencies.targetStatusPort.getStatus();
      if (
        targetStatus.status !== TargetHealthStatus.UNREACHABLE &&
        targetStatus.capabilities?.[capability] === false
      ) {
        res.status(HTTP_STATUS.BAD_REQUEST).json({
          code: DemoErrorCode.CAPABILITY_NOT_SUPPORTED,
          error: errorMessage
        });
        return false;
      }
      return true;
    }
  };
}
