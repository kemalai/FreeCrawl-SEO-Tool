/**
 * Client-side counterpart to `apps/desktop/src/main/mcp-bridge.ts`.
 * Lets the MCP server drive the desktop app's Crawler — start a
 * crawl, pause/resume/stop, poll progress — through the localhost
 * HTTP bridge.
 *
 * Discovery: the desktop app writes
 * `<userData>/mcp-bridge.json` containing `{ port, token, pid }`
 * at launch. This module reads that file on every call so an app
 * restart (new port + token) transparently re-targets — no need to
 * restart the MCP server.
 *
 * Auth: every request carries `Authorization: Bearer <token>`. The
 * desktop server binds to `127.0.0.1` only and the token file lives
 * in the user's profile directory, so a process running as another
 * OS user can neither reach the socket nor read the token.
 */

import { readFileSync, existsSync } from 'node:fs';
import { request } from 'node:http';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { BridgeCapabilities, BridgeDiscoveryFile } from '@freecrawl/shared-types';
import {
  BRIDGE_CLIENT_HEADER,
  BRIDGE_SESSION_HEADER,
} from '@freecrawl/shared-types';
import { isProcessAlive, userDataCandidates, userDataDir } from './project-resolver.js';

const DISCOVERY_FILENAME = 'mcp-bridge.json';

/**
 * Stable per-process id for this MCP server. Every bridge request carries it
 * so the desktop can tell which client owns a crawl lease — one autonomous
 * agent's MCP process is one client. Generated once at import time and never
 * changes for the life of the process.
 */
export const CLIENT_ID = randomUUID();

/**
 * The headless session this MCP process is currently driving, if any. Set by
 * `session_create`, cleared by `session_close`. Every bridge request defaults
 * its session header to this, so once an agent creates a session all of its
 * crawl-control + action tools route there automatically — no per-call
 * plumbing. A null value targets the desktop window (`primary`).
 */
let activeSessionId: string | null = null;

export function setActiveSessionId(id: string | null): void {
  activeSessionId = id;
}

export function getActiveSessionId(): string | null {
  return activeSessionId;
}

export class BridgeUnavailableError extends Error {
  constructor(reason: string) {
    super(
      `FreeCrawl desktop app does not appear to be running (${reason}). ` +
        'Open the desktop app first — it writes the bridge discovery file ' +
        '(<userData>/mcp-bridge.json) on launch.',
    );
    this.name = 'BridgeUnavailableError';
  }
}

/** The desktop app answered with an error. */
export class BridgeResponseError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'BridgeResponseError';
  }
}

/** True when the headless session a request was for no longer exists. */
export function isSessionGone(err: unknown): boolean {
  return (
    err instanceof BridgeResponseError &&
    (err.code === 'session-not-found' || err.code === 'session-expired')
  );
}

/**
 * Read the discovery file the desktop app writes at launch. Returns
 * null when the file is missing (desktop not running) or malformed
 * (treat-as-missing — the next launch will rewrite it).
 */
function readDiscovery(): BridgeDiscoveryFile | null {
  const path = join(userDataDir(), DISCOVERY_FILENAME);
  if (!existsSync(path)) return null;
  try {
    const raw = readFileSync(path, 'utf8');
    const parsed = JSON.parse(raw) as Partial<BridgeDiscoveryFile>;
    if (
      typeof parsed.port !== 'number' ||
      typeof parsed.token !== 'string' ||
      parsed.token.length < 16
    ) {
      return null;
    }
    return parsed as BridgeDiscoveryFile;
  } catch {
    return null;
  }
}

/**
 * One HTTP exchange. Not `fetch`: its built-in 5-minute limit on the wait for
 * an answer cut off a queued `start_crawl` (which may wait 15) and reported
 * the running app as closed.
 */
function exchange(
  port: number,
  method: string,
  path: string,
  headers: Record<string, string>,
  body: string | undefined,
): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: '127.0.0.1',
        port,
        method,
        path,
        // A connection of its own: a pooled one may be closed by the app
        // just as it is reused.
        agent: false,
        headers: {
          ...headers,
          ...(body === undefined ? {} : { 'Content-Length': String(Buffer.byteLength(body)) }),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('error', reject);
        res.on('end', () =>
          resolve({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString('utf8') }),
        );
      },
    );
    req.on('error', reject);
    req.end(body);
  });
}

/**
 * Issue a request against the desktop bridge. Throws
 * `BridgeUnavailableError` when the discovery file is missing or the
 * socket refuses; throws `BridgeResponseError` with the server-supplied
 * `error` field for HTTP-level failures (400/401/404/500). Returns
 * the parsed JSON body on success.
 */
export async function bridgeRequest<T>(
  method: 'GET' | 'POST',
  path: string,
  body?: Record<string, unknown>,
  opts: { sessionId?: string | null } = {},
): Promise<T> {
  const disc = readDiscovery();
  if (!disc) {
    throw new BridgeUnavailableError(
      `no ${DISCOVERY_FILENAME} in ${userDataCandidates().join(' or ')}; ` +
        'set FREECRAWL_USER_DATA_DIR if the app keeps its data elsewhere',
    );
  }
  // Explicit sessionId wins; otherwise fall back to the active session. Pass
  // `sessionId: null` to force the desktop window (primary) regardless.
  const effectiveSession =
    opts.sessionId !== undefined ? opts.sessionId : activeSessionId;
  let res: { status: number; text: string };
  try {
    res = await exchange(
      disc.port,
      method,
      path,
      {
        Authorization: `Bearer ${disc.token}`,
        [BRIDGE_CLIENT_HEADER]: CLIENT_ID,
        ...(effectiveSession ? { [BRIDGE_SESSION_HEADER]: effectiveSession } : {}),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body !== undefined ? JSON.stringify(body) : undefined,
    );
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    // Nobody listens, or the process is gone: the desktop crashed and left
    // the discovery file behind. Treat as unavailable; the user fixes it by
    // relaunching the desktop app.
    if ((err as NodeJS.ErrnoException).code === 'ECONNREFUSED' || !isProcessAlive(disc.pid)) {
      throw new BridgeUnavailableError(`localhost:${disc.port} unreachable (${reason})`);
    }
    // Cut off while the app is still there: the request may have been
    // carried out.
    throw new Error(
      `The desktop app closed the connection before answering (${reason}). It may be quitting; ` +
        'check with get_crawl_progress before retrying.',
    );
  }

  let parsed: unknown = null;
  try {
    parsed = JSON.parse(res.text);
  } catch {
    // Empty / non-JSON body — most error paths produce JSON, so this
    // is unusual but recoverable.
    parsed = null;
  }

  if (res.status < 200 || res.status > 299) {
    const obj =
      parsed && typeof parsed === 'object'
        ? (parsed as { error?: unknown; message?: unknown })
        : null;
    const errCode = obj && 'error' in obj ? String(obj.error) : `HTTP ${res.status}`;
    // Prefer the bridge's agent-facing `message` (protocol v2) — it says what
    // to do next; fall back to the bare error code on a v1 desktop.
    const guidance =
      obj && typeof obj.message === 'string' && obj.message.length > 0
        ? obj.message
        : errCode;
    if (res.status === 401) {
      throw new BridgeResponseError(
        errCode,
        res.status,
        `Desktop bridge auth failed (${errCode}). The token may be stale — ` +
          'this happens when the desktop app was restarted between MCP calls. Retry.',
      );
    }
    throw new BridgeResponseError(
      errCode,
      res.status,
      `Desktop bridge [${errCode}]: ${guidance}`,
    );
  }

  return parsed as T;
}

/**
 * `GET /v1/capabilities`, remembered per app run (the token changes with
 * every launch). Returns null when the desktop is a v1 build without the
 * route. Throws when the app is not running: "closed" is not "too old", and
 * remembering it as such kept session tools failing for a minute after the
 * app was opened.
 */
let capsCache: { token: string; value: BridgeCapabilities | null } | null = null;

export async function capabilities(): Promise<BridgeCapabilities | null> {
  const token = readDiscovery()?.token;
  if (capsCache && capsCache.token === token) return capsCache.value;
  let value: BridgeCapabilities | null;
  try {
    value = await bridgeRequest<BridgeCapabilities>('GET', '/v1/capabilities', undefined, {
      sessionId: null,
    });
  } catch (err) {
    const noSuchRoute =
      err instanceof BridgeResponseError && (err.status === 400 || err.status === 404);
    if (!noSuchRoute) throw err;
    value = null;
  }
  if (token !== undefined) capsCache = { token, value };
  return value;
}

/** Whether the running desktop advertises a given bridge feature flag. */
export async function hasFeature(name: string): Promise<boolean> {
  const caps = await capabilities();
  return caps?.features.includes(name) ?? false;
}

/**
 * Convenience: report whether the bridge looks reachable without
 * making a network call. Used by tools that want to surface a
 * friendly "open the desktop app" hint up-front before attempting an
 * action.
 */
export function bridgeDiscoveryPresent(): boolean {
  return readDiscovery() !== null;
}
