#!/usr/bin/env node
/**
 * FreeCrawl SEO — MCP server (stdio transport, JSON-RPC 2.0).
 *
 * Exposes the active `.seoproject` to MCP-compatible clients (Claude
 * Desktop, Claude Code, …) so an AI agent can run SEO queries against
 * the most recent crawl directly:
 *
 *   - `get_summary`            → headline numbers
 *   - `get_overview_counts`    → sidebar issue/category breakdown
 *   - `top_issues`             → ranked non-empty issue list
 *   - `query_urls`             → paginated category/search/sort
 *   - `get_url_detail`         → full row + inlinks/outlinks/images
 *   - `list_projects`          → enumerate `.seoproject` files
 *   - `set_project`            → switch sessions to a different file
 *
 * The DB connection is read-only (`new ProjectDb(path, { readOnly: true })`)
 * so the desktop app's writer thread can keep operating concurrently —
 * SQLite WAL allows arbitrary concurrent readers.
 */

import type { ProjectDb } from '@freecrawl/db';
import { SESSIONS_MIN_APP_VERSION } from '@freecrawl/shared-types';
import type {
  BridgeSessionCreateResult,
  BridgeSessionCloseResult,
  BridgeSessionSaveResult,
  BridgeSessionInfo,
} from '@freecrawl/shared-types';
import { JsonRpcServer } from './rpc.js';
import { buildTools, type Tool } from './tools.js';
import { checkToolArgs } from './tool-args.js';
import { ProjectReader } from './project-reader.js';
import {
  defaultProjectPath,
  isDefaultProjectInMemory,
  listProjectFiles,
  openDatabases,
} from './project-resolver.js';
import {
  BridgeUnavailableError,
  bridgeRequest,
  hasFeature,
  isSessionGone,
  setActiveSessionId,
  getActiveSessionId,
} from './desktop-bridge.js';

const SERVER_NAME = 'freecrawl-seo';
const SERVER_VERSION = '0.8.0';
/** Protocol revisions this server speaks, newest first. */
const PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];

const reader = new ProjectReader();
/** The file picked with `set_project`; null = follow the session or the app. */
let pinnedProject: string | null = null;
/** Database of the active headless session, as of `session_create`. */
let sessionDbPath: string | null = null;

const SESSION_GONE_HINT =
  'Call session_close to go back to the desktop window\'s project, or session_create for a new session.';

/**
 * The file the query and report tools read. Resolved on every call: the
 * desktop window may have opened another project, and a headless session may
 * have been closed by another client, expired, or died with the app. Its file
 * can outlive it, so a dead session has to be an error here as well.
 */
function readTarget(): string {
  if (pinnedProject !== null) return pinnedProject;
  const id = getActiveSessionId();
  if (id === null) {
    if (isDefaultProjectInMemory()) {
      throw new Error(
        'The desktop app is in RAM-only storage mode: the project is kept in memory, where this ' +
          'server cannot read it. Switch to Disk mode in Settings → Storage, use Save As and open ' +
          'the saved file with set_project, or work in a session of your own (session_create).',
      );
    }
    return defaultProjectPath();
  }
  const open = openDatabases();
  // v1.1.8 and older do not publish their sessions.
  const path = open?.sessions ? open.sessions[id] : open ? sessionDbPath : undefined;
  if (!path) {
    throw new Error(
      `Your session '${id}' no longer exists: it was closed or expired, or the desktop app ` +
        `was restarted. ${SESSION_GONE_HINT}`,
    );
  }
  return path;
}

/** Forget the active headless session and read the desktop project again. */
function leaveSession(): void {
  setActiveSessionId(null);
  sessionDbPath = null;
  pinnedProject = null;
  reader.close();
}

/**
 * Reads never reach the app, which closes a session after 30 minutes without
 * a call and drops its unsaved data. Tell it now and then that the session is
 * in use.
 */
const KEEP_ALIVE_MS = 60_000;
let lastKeepAlive = 0;
function keepSessionAlive(): void {
  if (getActiveSessionId() === null || Date.now() - lastKeepAlive < KEEP_ALIVE_MS) return;
  lastKeepAlive = Date.now();
  void bridgeRequest('GET', '/v1/crawl/progress').catch(() => undefined);
}

/**
 * Fail a session tool early on a desktop that predates headless sessions,
 * with guidance an agent can act on rather than a raw HTTP error.
 */
async function ensureSessionsSupported(): Promise<void> {
  if (!(await hasFeature('sessions'))) {
    throw new Error(
      `This FreeCrawl desktop build does not support headless agent sessions ` +
        `(needs v${SESSIONS_MIN_APP_VERSION}+). Update the desktop app, or drive the ` +
        `desktop window's project directly with start_crawl (no session).`,
    );
  }
}

const tools: Tool[] = [
  ...buildTools(),
  {
    name: 'list_projects',
    description:
      'List `.seoproject` files in the desktop app\'s own projects folder. Returns absolute paths you can pass to `set_project`. Projects the user saved elsewhere are not listed. `defaultPath` is what the read tools use when no project was set: the project open in the desktop window.',
    inputSchema: { type: 'object', properties: {} },
    // Must NOT force-open the default project — on a fresh install (or when
    // only non-default projects exist) that file doesn't exist yet, and
    // requiring it would deadlock: the very tools you'd use to point the
    // session at a valid file would themselves fail to open the missing one.
    requiresDb: false,
    handler: () => {
      const files = listProjectFiles();
      return { files, defaultPath: defaultProjectPath() };
    },
  },
  {
    name: 'set_project',
    description:
      'Make the query and report tools read this `.seoproject` instead of the project open in the desktop window. Works on any project saved by the app (read from a private copy, refreshed when the file is saved again); the file is never changed. If it cannot be opened, the current project stays active. Crawl and export tools are not affected: they act on the desktop window or your session.',
    inputSchema: {
      type: 'object',
      required: ['path'],
      properties: {
        path: {
          type: 'string',
          description: 'Absolute path to a `.seoproject` file.',
        },
      },
    },
    // Opens the *target* file itself; must not first open the default.
    requiresDb: false,
    handler: async (args) => {
      const target = typeof args.path === 'string' ? args.path.trim() : '';
      if (target === '') {
        throw new Error('set_project requires `path` to be a non-empty string.');
      }
      // Opened before anything changes hands, so a bad path leaves the
      // current project in place.
      (await reader.acquire(target)).release();
      pinnedProject = target;
      return { ok: true, projectPath: target };
    },
  },
  {
    name: 'current_project',
    description:
      'Report which `.seoproject` the MCP server is currently reading from, plus the active agent session id (if any). `mcpReadPath` is the read-only DB the query/report tools hit; `activeSessionId` is the headless session your crawl-control tools write to (null = the desktop window).',
    inputSchema: { type: 'object', properties: {} },
    requiresDb: false,
    // Report the open project without forcing one open — fall back to the
    // default path (which may not exist yet) purely as a hint.
    handler: () => {
      let projectPath: string | null = null;
      let problem: string | undefined;
      try {
        projectPath = readTarget();
      } catch (err) {
        problem = (err as Error).message;
      }
      return {
        projectPath,
        mcpReadPath: reader.openPath,
        activeSessionId: getActiveSessionId(),
        ...(problem ? { problem } : {}),
      };
    },
  },

  // ── Headless agent sessions (Issue #12) ────────────────────────────
  {
    name: 'session_create',
    requiresDb: false,
    description:
      'Create your OWN isolated crawl session inside the running desktop app, so several agents can work in parallel without touching each other or the desktop window. `mode:"scratch"` (default) starts an empty project; `mode:"open"` unpacks an existing `.seoproject` to keep working on it (PageSpeed, spelling, exports, re-crawl); `mode:"attach"` reuses the session already bound to that path. Returns a `sessionId` — from here on your start_crawl / query / export tools automatically target this session, and the read-only view is repointed to its live database. Call session_close when done (optionally saving). Requires a desktop build with headless-session support.',
    inputSchema: {
      type: 'object',
      properties: {
        mode: {
          type: 'string',
          enum: ['scratch', 'open', 'attach'],
          description: '"scratch" = new empty project (default); "open" = open an existing .seoproject; "attach" = reuse the session already bound to that path.',
        },
        projectPath: {
          type: 'string',
          description: 'Absolute path to a `.seoproject`. Required for mode "open"/"attach".',
        },
        label: {
          type: 'string',
          description: 'Optional human label shown in the app (defaults to agent-N).',
        },
        exclusive: {
          type: 'boolean',
          description: 'For mode "open": fail with project-locked if the file is already open elsewhere instead of sharing it.',
        },
      },
    },
    handler: async (args) => {
      await ensureSessionsSupported();
      const res = await bridgeRequest<BridgeSessionCreateResult>(
        'POST',
        '/v1/session/create',
        {
          mode: typeof args.mode === 'string' ? args.mode : undefined,
          projectPath: typeof args.projectPath === 'string' ? args.projectPath : undefined,
          label: typeof args.label === 'string' ? args.label : undefined,
          exclusive: args.exclusive === true,
        },
        { sessionId: null },
      );
      // From here the query/report tools read what this session crawls.
      setActiveSessionId(res.sessionId);
      sessionDbPath = res.dbPath;
      pinnedProject = null;
      return res;
    },
  },
  {
    name: 'session_close',
    requiresDb: false,
    description:
      'Close your active agent session and free its resources. Set `save:true` (optionally with `savePath`) to persist it to a `.seoproject` first so you can reopen it later with session_create mode:"open". After closing, your tools target the desktop window again until you create another session. Also works when the session is already gone.',
    inputSchema: {
      type: 'object',
      properties: {
        save: { type: 'boolean', description: 'Persist the session to disk before closing.' },
        savePath: { type: 'string', description: 'Where to save (defaults to the session\'s current document).' },
      },
    },
    handler: async (args) => {
      const id = getActiveSessionId();
      if (!id) {
        throw new Error('No active agent session to close — call session_create first.');
      }
      // Windows cannot delete the session's database while it is open here.
      reader.close();
      let res: BridgeSessionCloseResult;
      try {
        res = await bridgeRequest<BridgeSessionCloseResult>(
          'POST',
          '/v1/session/close',
          { save: args.save === true, savePath: typeof args.savePath === 'string' ? args.savePath : undefined },
          { sessionId: id },
        );
      } catch (err) {
        // Already gone, possibly with the app itself. Staying attached would
        // leave every later call failing with no way out.
        if (!isSessionGone(err) && !(err instanceof BridgeUnavailableError)) throw err;
        leaveSession();
        if (args.save === true) {
          throw new Error(
            `Session '${id}' no longer existed, so nothing was saved. Your tools target the desktop window again.`,
          );
        }
        return { ok: true, alreadyClosed: true };
      }
      leaveSession();
      return res;
    },
  },
  {
    name: 'session_save',
    requiresDb: false,
    description:
      'Save your active agent session to a `.seoproject` without closing it — the persistence half of "sessions you can come back to". Defaults to the session\'s current document; pass `projectPath` to write elsewhere.',
    inputSchema: {
      type: 'object',
      properties: {
        projectPath: { type: 'string', description: 'Destination .seoproject (defaults to the session\'s document).' },
      },
    },
    handler: async (args) => {
      const id = getActiveSessionId();
      if (!id) {
        throw new Error('No active agent session to save — call session_create first.');
      }
      await ensureSessionsSupported();
      return bridgeRequest<BridgeSessionSaveResult>(
        'POST',
        '/v1/session/save',
        { projectPath: typeof args.projectPath === 'string' ? args.projectPath : undefined },
        { sessionId: id },
      );
    },
  },
  {
    name: 'session_list',
    requiresDb: false,
    description:
      'List every live session in the desktop app — the desktop window (`primary`) plus all headless agent sessions — with their project, row count, crawl state and owner. Use it to see what other agents are doing before you start.',
    inputSchema: { type: 'object', properties: {} },
    handler: async () => {
      const res = await bridgeRequest<{ sessions: BridgeSessionInfo[] }>(
        'GET',
        '/v1/session/list',
        undefined,
        { sessionId: null },
      );
      return { ...res, activeSessionId: getActiveSessionId() };
    },
  },
  {
    name: 'session_status',
    requiresDb: false,
    description:
      'Report your own active agent session: its id, document, live DB path, crawl state and idle time. Returns `activeSessionId: null` when you have not created a session (your tools target the desktop window).',
    inputSchema: { type: 'object', properties: {} },
    handler: async () => {
      const id = getActiveSessionId();
      if (!id) {
        return { activeSessionId: null, mcpReadPath: reader.openPath, session: null };
      }
      const res = await bridgeRequest<{ sessions: BridgeSessionInfo[] }>(
        'GET',
        '/v1/session/list',
        undefined,
        { sessionId: null },
      );
      const active = res.sessions.find((s) => s.sessionId === id) ?? null;
      return {
        activeSessionId: id,
        mcpReadPath: reader.openPath,
        idleForMs: active ? Math.max(0, Date.now() - active.lastUsedAt) : null,
        session: active,
        ...(active ? {} : { problem: `This session no longer exists. ${SESSION_GONE_HINT}` }),
      };
    },
  },
];

const server = new JsonRpcServer();

// ── Required MCP lifecycle methods ───────────────────────────────────

server.on('initialize', (params) => {
  const requested = (params as { protocolVersion?: unknown } | undefined)?.protocolVersion;
  return {
    // The client's revision when we speak it, else our newest; the client
    // decides whether it can live with that.
    protocolVersion: PROTOCOL_VERSIONS.find((v) => v === requested) ?? PROTOCOL_VERSIONS[0],
    capabilities: {
      tools: { listChanged: false },
    },
    serverInfo: {
      name: SERVER_NAME,
      version: SERVER_VERSION,
    },
  };
});

// Clients use it as a health check and may drop a server that fails it.
server.on('ping', () => ({}));

// MCP clients send `notifications/initialized` after `initialize`. It
// has no `id`, so the JSON-RPC layer won't write a response.
server.on('notifications/initialized', () => undefined);

// ── Tools surface ────────────────────────────────────────────────────

server.on('tools/list', () => ({
  tools: tools.map((t) => ({
    name: t.name,
    description: t.description,
    inputSchema: t.inputSchema,
  })),
}));

server.on('tools/call', async (raw) => {
  const params = (raw ?? {}) as { name?: string; arguments?: unknown };
  const name = params.name;
  if (typeof name !== 'string') {
    throw new Error('tools/call requires `name` to be a string.');
  }
  const tool = tools.find((t) => t.name === name);
  if (!tool) throw new Error(`Unknown tool: ${name}`);

  // Most tools need the project DB (read-only). Crawl-control tools
  // proxy to the desktop bridge over HTTP and don't touch the DB, so
  // we skip session init for them — this lets `start_crawl` / etc.
  // work on a fresh install where the local `.seoproject` file doesn't
  // exist yet (only the desktop app has it).
  const needsDb = tool.requiresDb !== false;
  let result: unknown;
  try {
    const args = checkToolArgs(tool.inputSchema, params.arguments);
    if (needsDb) {
      // Opening the project INSIDE the try means a missing or corrupt file
      // surfaces as a proper tool error (`isError`) instead of a raw
      // JSON-RPC -32000 protocol error.
      const lease = await reader.acquire(readTarget());
      try {
        result = await tool.handler(args, lease.db);
      } finally {
        lease.release();
      }
      keepSessionAlive();
    } else {
      // These handlers never touch `db`.
      result = await tool.handler(args, null as unknown as ProjectDb);
    }
  } catch (err) {
    const text = err instanceof Error ? err.message : String(err);
    const msg = isSessionGone(err) ? `${text} ${SESSION_GONE_HINT}` : text;
    return {
      isError: true,
      content: [{ type: 'text', text: msg }],
    };
  }

  return {
    content: [
      {
        type: 'text',
        text: typeof result === 'string' ? result : JSON.stringify(result, null, 2),
      },
    ],
  };
});

// ── Bootstrap ────────────────────────────────────────────────────────

// `ProjectReader` closes its database on exit.
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => process.exit(0));
}

server.log(`starting ${SERVER_NAME} v${SERVER_VERSION}`);
server.log(`default project: ${defaultProjectPath()}`);
server.start();
