/**
 * Tool definitions and handlers exposed by the FreeCrawl MCP server.
 *
 * The server opens the project DB in read-only mode (see `index.ts`),
 * so it can coexist with the desktop app's writer without contention.
 * SQLite WAL mode permits arbitrary concurrent readers.
 */

import { resolveUrlCategory, type ProjectDb } from '@freecrawl/db';
import { diagnoseCrawl, htmlToMarkdown } from '@freecrawl/core';
import { DEFAULT_CRAWL_CONFIG, rankIssues } from '@freecrawl/shared-types';
import type {
  AiProvider,
  CrawlConfig,
  CrawlProgress,
  McpStartCrawlResult,
  SeoProvider,
} from '@freecrawl/shared-types';
import { bridgeRequest } from './desktop-bridge.js';

export interface Tool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  handler: (args: Record<string, unknown>, db: ProjectDb) => unknown | Promise<unknown>;
  /**
   * Whether this tool needs the project SQLite handle (read-only).
   * Defaults to true. Crawl-control tools that proxy to the desktop
   * bridge over HTTP set this to false so they work even when no
   * `.seoproject` file exists locally yet (e.g. fresh install — only
   * the desktop app has the file). Skipping the session init also
   * avoids opening the DB unnecessarily for one-shot control calls.
   */
  requiresDb?: boolean;
}

// The `category` filter accepts the full UrlCategory union (200+ values:
// internal/external content kinds, status:* buckets, security:*,
// indexability:*, tab:* groupings, and per-issue drill-downs like
// "issues:title-missing" / "issues:severity-critical"). The union is a
// type, not a runtime list, so we validate at the DB layer
// (`resolveUrlCategory`) and describe rather than `enum`-constrain — an enum
// of a hand-picked subset would reject the very `issues:*` drill-downs that
// `top_issues` returns.
const URL_CATEGORY_DESC =
  'UrlCategory filter matching the desktop UI categories. Accepts "all"; ' +
  'internal:*/external:* content kinds; status:2xx/3xx/4xx/5xx/no-response/blocked-robots; ' +
  'security:https/http; indexability:*; tab:* groupings; and per-issue drill-downs ' +
  'such as "issues:title-missing" or severity rollups like "issues:severity-critical". ' +
  'Defaults to "all".';

const COMMON_URL_FIELDS = [
  'id',
  'url',
  'statusCode',
  'contentKind',
  'indexability',
  'title',
  'titleLength',
  'metaDescription',
  'metaDescriptionLength',
  'h1',
  'h1Count',
  'wordCount',
  'canonical',
  'metaRobots',
  'contentLength',
  'responseTimeMs',
  'depth',
  'inlinks',
  'outlinks',
  'imagesCount',
  'imagesMissingAlt',
  'redirectTarget',
  'crawledAt',
];

function projectFromRow(
  row: Record<string, unknown>,
  fields: string[],
): Record<string, unknown> {
  if (fields.length === 0) {
    const out: Record<string, unknown> = {};
    for (const k of COMMON_URL_FIELDS) out[k] = row[k];
    return out;
  }
  const out: Record<string, unknown> = {};
  for (const k of fields) out[k] = row[k];
  return out;
}

/**
 * Every per-URL detail tool accepts either an `id` (preferred — cheaper
 * lookup) or a `url` string and resolves to a numeric DB id. Throws when
 * neither is supplied or the URL isn't crawled in the active project.
 */
function resolveUrlId(
  args: Record<string, unknown>,
  db: ProjectDb,
): number {
  if (typeof args.id === 'number') {
    if (!db.getUrlRowById(args.id)) throw new Error(`URL id ${args.id} not found.`);
    return args.id;
  }
  if (typeof args.url === 'string') {
    const found = db.findUrlId(args.url);
    if (found === null) {
      throw new Error(`URL not found in active project: ${args.url}`);
    }
    return found;
  }
  throw new Error('Tool requires either `id` (number) or `url` (string).');
}

/** One integration's per-project settings blob, as the desktop saves it
 *  (`integrationSettings:<id>`), or `{}` when missing or corrupt. */
function integrationSettings(db: ProjectDb, id: string): Record<string, unknown> {
  try {
    const raw = db.getMeta(`integrationSettings:${id}`);
    const parsed = raw ? (JSON.parse(raw) as unknown) : null;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/**
 * The Google account whose GSC / GA4 rows this project reads — the one
 * the desktop saved for it (account picker, `google_account_set`, every
 * fetch). Rows are keyed by account since multi-account, so querying
 * without it finds nothing. The linked-account list lives in the
 * desktop's credential store, out of this process's reach, so a project
 * with no saved choice falls back to the account of its latest pull.
 */
function savedGoogleAccount(db: ProjectDb, id: 'gsc' | 'ga4'): string {
  const saved = integrationSettings(db, id)['accountId'];
  if (typeof saved === 'string' && saved) return saved;
  return db.latestGoogleAccountId(id === 'gsc' ? 'gsc_results' : 'ga4_results');
}

/** The Metrica counter last picked or fetched for this project (the desktop
 *  saves it on a pick in the Metrica tab and after a successful pull), or ''
 *  when there is none. */
function savedMetricaCounter(db: ProjectDb): string {
  const saved = integrationSettings(db, 'metrica')['counterId'];
  return typeof saved === 'string' ? saved : '';
}

/** Sanity-cap a numeric param without falling back to undefined. */
function clamp(n: unknown, min: number, max: number, fallback: number): number {
  const v = typeof n === 'number' && Number.isFinite(n) ? n : fallback;
  return Math.max(min, Math.min(max, Math.floor(v)));
}

/** CrawlConfig lists whose entries are objects; the others hold strings. */
const OBJECT_LISTS: ReadonlySet<string> = new Set<keyof CrawlConfig>([
  'urlRegexRewrites',
  'customExtractionRules',
  'perHostUserAgents',
  'proxyProfiles',
]);

/** `start_crawl` echoes the config it ran with; a long list in it would only
 *  send the caller's own input back. */
const ECHOED_URLS = 50;

/**
 * One typed property per CrawlConfig field, typed like its default. A
 * client sends real JSON only for declared properties; without these,
 * `set_crawl_config` received `"false"` / `"[...]"` strings.
 */
const CRAWL_CONFIG_PROPERTIES: Record<string, { type: string; items?: { type: string } }> =
  Object.fromEntries(
    Object.entries(DEFAULT_CRAWL_CONFIG).map(([key, value]) => [
      key,
      Array.isArray(value)
        ? // Some clients (OpenAI's, VS Code) refuse an array without `items`.
          { type: 'array', items: { type: OBJECT_LISTS.has(key) ? 'object' : 'string' } }
        : { type: typeof value },
    ]),
  );

export function buildTools(): Tool[] {
  return [
    {
      name: 'get_summary',
      description:
        'Top-level crawl summary for the active FreeCrawl project: total URLs crawled, indexable/non-indexable counts, status-code distribution, average response time, plus crawl start/end timestamps. Use this first when reporting on a crawl.',
      inputSchema: {
        type: 'object',
        properties: {},
      },
      handler: (_args, db) => db.getSummary(),
    },

    {
      name: 'get_overview_counts',
      description:
        'Sidebar overview counts — every category and issue filter the desktop app surfaces, with row counts. Useful to find which issue categories are non-empty before drilling in with query_urls.',
      inputSchema: {
        type: 'object',
        properties: {},
      },
      handler: (_args, db) => db.getOverviewCounts(),
    },

    {
      name: 'query_urls',
      description:
        'Paginated query against the URLs table with the same category filter the UI uses. Returns rows + total count. Use `category` to narrow (e.g. "issues:title-missing", exactly as top_issues returns it), `search` to substring-match URLs/titles, and `limit`/`offset` to page through. An unknown category is an error, never a silent "all". Broken-link categories count links, not URLs — list them with query_broken_links.',
      inputSchema: {
        type: 'object',
        properties: {
          category: {
            type: 'string',
            description: `${URL_CATEGORY_DESC} A get_overview_counts counter name ("issues:h1Missing") is accepted as its category.`,
          },
          search: {
            type: 'string',
            description: 'Optional substring match against URL and title.',
          },
          limit: {
            type: 'integer',
            minimum: 1,
            maximum: 500,
            description: 'Max rows to return (1–500). Default 50.',
          },
          offset: {
            type: 'integer',
            minimum: 0,
            description: 'Row offset for pagination. Default 0.',
          },
          sortBy: {
            type: 'string',
            description: 'Column to sort by (e.g. "depth", "responseTimeMs", "inlinks").',
          },
          sortDir: {
            type: 'string',
            enum: ['asc', 'desc'],
            description: 'Sort direction. Default "asc".',
          },
          fields: {
            type: 'array',
            items: { type: 'string' },
            description:
              'Columns to include per row. Empty/omitted → a sensible default subset (URL, status, indexability, title, depth, inlinks, etc.). Use ["*"] for the full row.',
          },
        },
      },
      handler: (args, db) => {
        if (args.category === 'issues:sitemapNotCrawled') {
          throw new Error(
            'issues:sitemapNotCrawled counts sitemap entries that were never crawled, so there are no pages to list. Use report_sitemap_orphans.',
          );
        }
        const category = resolveUrlCategory(args.category);
        const search = typeof args.search === 'string' ? args.search : undefined;
        const limit = Math.min(
          Math.max(typeof args.limit === 'number' ? args.limit : 50, 1),
          500,
        );
        const offset = Math.max(
          typeof args.offset === 'number' ? args.offset : 0,
          0,
        );
        const sortBy = typeof args.sortBy === 'string' ? args.sortBy : undefined;
        const sortDir = args.sortDir === 'desc' ? 'desc' : 'asc';
        const fieldsArg = Array.isArray(args.fields) ? (args.fields as string[]) : [];
        const wantsAll = fieldsArg.length === 1 && fieldsArg[0] === '*';

        const { rows, total } = db.queryUrls({
          category,
          search,
          limit,
          offset,
          sortBy,
          sortDir,
        });
        const projected = wantsAll
          ? rows
          : rows.map((r) =>
              projectFromRow(
                r as unknown as Record<string, unknown>,
                fieldsArg,
              ),
            );
        // The broken-link filters describe link rows, so the URL table
        // matches none — say where they are instead of an unexplained 0
        // next to a non-zero top_issues count.
        if (category.startsWith('issues:broken-links-')) {
          return {
            rows: projected,
            total,
            limit,
            offset,
            note: 'Broken-link categories count links, not URL rows. Use query_broken_links (scope "internal" / "external") to list them.',
          };
        }
        return { rows: projected, total, limit, offset };
      },
    },

    {
      name: 'get_url_detail',
      description:
        'Full details for one URL: every column, plus inlinks, outlinks, images, and HTTP headers. Pass either `id` (preferred — from query_urls) or `url`.',
      inputSchema: {
        type: 'object',
        properties: {
          id: {
            type: 'integer',
            description: 'Numeric URL id from query_urls / get_url_id.',
          },
          url: {
            type: 'string',
            description: 'URL string (slower path — uses an indexed lookup).',
          },
          linkLimit: {
            type: 'integer',
            description: 'Cap on inlinks + outlinks returned. Default 500.',
          },
        },
      },
      handler: (args, db) => {
        let id: number | null = null;
        if (typeof args.id === 'number') {
          id = args.id;
        } else if (typeof args.url === 'string') {
          const found = db.findUrlId(args.url);
          if (found === null) {
            throw new Error(`URL not found: ${args.url}`);
          }
          id = found;
        } else {
          throw new Error('get_url_detail requires either `id` or `url`.');
        }
        const linkLimit =
          typeof args.linkLimit === 'number' ? args.linkLimit : 500;
        const detail = db.getUrlDetail(id, linkLimit);
        if (detail === null) {
          throw new Error(`URL id ${id} not found in this project.`);
        }
        return detail;
      },
    },

    // ----- Crawl-control tools (talk to the running desktop app
    // over the localhost bridge — no-op when the desktop is closed)
    {
      requiresDb: false,
      name: 'start_crawl',
      description:
        'Start a crawl in the running FreeCrawl desktop app. The desktop app must be open — this drives the SAME crawler the UI uses, so progress shows up in the app as it runs. Three modes: spider (default — follow links from `startUrl`), list (`mode: "list"` + `urlList` — fetch exactly those URLs once, no link following; `startUrl` is not needed) and sitemap (`startUrl` is a sitemap URL whose entries are crawled). Passing `urlList` alone implies list mode. In spider/sitemap mode `startUrl` is required unless the user has already run a crawl in this session (the last-used start URL is reused). Other config overrides are optional and layered on top of the desktop\'s saved settings. Returns a `crawlId` you own — `stop_crawl`/`pause_crawl` refuse to touch a crawl owned by a different client unless forced. If a crawl is ALREADY running, this fails with `crawl-in-progress` by default; set `onBusy` to "queue" to wait your turn or "takeover" to replace it. NOTE: when the previous crawl with the same start URL already completed, the crawler treats a re-start as a resume and exits immediately; call `clear_crawl` first to force a fresh BFS from the seed.',
      inputSchema: {
        type: 'object',
        properties: {
          startUrl: {
            type: 'string',
            description: 'Seed URL to crawl (spider mode) or the sitemap URL (sitemap mode). Required in those modes unless the desktop already has a saved last-used crawl config. Ignored in list mode.',
          },
          mode: {
            type: 'string',
            enum: ['spider', 'list', 'sitemap'],
            description: 'Crawl mode. Omitted: "list" when `urlList` is given; otherwise the saved mode, except that a `startUrl` never runs in list mode.',
          },
          urlList: {
            type: 'array',
            items: { type: 'string' },
            description: 'List-mode URLs, one per entry (absolute http/https). Blank entries and lines starting with # are ignored; duplicates are collapsed. Replaces the saved list. `maxUrls` still caps how many are fetched.',
          },
          projectPath: {
            type: 'string',
            description: 'Optional absolute path to a `.seoproject` this crawl should target. On the desktop-bound session it must match the project the desktop window already has open (otherwise `project-locked`); for an isolated per-agent project, open it with `session_create` (headless session) and crawl there.',
          },
          onBusy: {
            type: 'string',
            enum: ['reject', 'queue', 'takeover'],
            description: 'What to do when a crawl is already running: "reject" (default) fails immediately with `crawl-in-progress`; "queue" waits FIFO until the slot frees (up to `queueTimeoutMs`); "takeover" stops the running crawl and replaces it.',
          },
          queueTimeoutMs: {
            type: 'integer',
            minimum: 1000,
            description: 'For onBusy:"queue", the max time to wait for the crawl slot before giving up with `queue-timeout`. Default 15 minutes.',
          },
          configOverrides: {
            type: 'object',
            description: 'Optional settings for this crawl, layered on the saved ones. The common ones are listed here; any other field of `get_crawl_config` works too. An unknown name, a wrong type or an impossible value fails the call and changes nothing. The result becomes the saved configuration, as it does when the user starts a crawl.',
            properties: {
              scope: {
                type: 'string',
                enum: ['subdomain', 'subfolder', 'all-subdomains', 'exact-url'],
              },
              maxDepth: { type: 'integer', minimum: 0 },
              maxUrls: { type: 'integer', minimum: 1 },
              maxConcurrency: { type: 'integer', minimum: 1, maximum: 200 },
              maxRps: { type: 'integer', minimum: 1 },
              crawlDelayMs: { type: 'integer', minimum: 0 },
              requestTimeoutMs: { type: 'integer', minimum: 1000 },
              respectRobotsTxt: { type: 'boolean' },
              respectCrawlDelay: { type: 'boolean' },
              followRedirects: { type: 'boolean' },
              crawlExternal: {
                type: 'boolean',
                description:
                  'Check external links: GET each link target on another host once for its status and title. External pages are never crawled through — their links are not followed.',
              },
              userAgent: { type: 'string' },
              includePatterns: { type: 'array', items: { type: 'string' } },
              excludePatterns: { type: 'array', items: { type: 'string' } },
            },
          },
        },
      },
      handler: async (args) => {
        const startUrl = typeof args.startUrl === 'string' ? args.startUrl : undefined;
        const mode =
          args.mode === 'spider' || args.mode === 'list' || args.mode === 'sitemap'
            ? args.mode
            : undefined;
        const urlList = Array.isArray(args.urlList)
          ? args.urlList.filter((u): u is string => typeof u === 'string')
          : undefined;
        const projectPath =
          typeof args.projectPath === 'string' ? args.projectPath : undefined;
        const onBusy =
          args.onBusy === 'queue' || args.onBusy === 'takeover' || args.onBusy === 'reject'
            ? args.onBusy
            : undefined;
        const queueTimeoutMs =
          typeof args.queueTimeoutMs === 'number' ? args.queueTimeoutMs : undefined;
        const configOverrides =
          args.configOverrides && typeof args.configOverrides === 'object'
            ? (args.configOverrides as Record<string, unknown>)
            : undefined;
        const res = await bridgeRequest<McpStartCrawlResult>('POST', '/v1/crawl/start', {
          startUrl,
          mode,
          urlList,
          projectPath,
          onBusy,
          queueTimeoutMs,
          configOverrides,
        });
        const sent = res.config.urlList;
        if (sent.length <= ECHOED_URLS) return res;
        return {
          ...res,
          config: { ...res.config, urlList: sent.slice(0, ECHOED_URLS) },
          note: `\`config.urlList\` shows the first ${ECHOED_URLS} of the ${sent.length} URLs being crawled.`,
        };
      },
    },

    {
      requiresDb: false,
      name: 'stop_crawl',
      description:
        'Stop the active crawl in the desktop app immediately. Crawled URLs stay in the project DB; pending URLs are dropped. No-op when no crawl is running. Refuses with `crawl-not-owned` if the running crawl belongs to a different client; pass `force: true` to stop it anyway.',
      inputSchema: {
        type: 'object',
        properties: {
          force: {
            type: 'boolean',
            description: 'Stop the crawl even if it is owned by another client.',
          },
        },
      },
      handler: async (args) =>
        bridgeRequest<{ ok: true }>('POST', '/v1/crawl/stop', { force: args.force === true }),
    },

    {
      requiresDb: false,
      name: 'pause_crawl',
      description:
        'Pause the active crawl in the desktop app. The pending queue is preserved — call resume_crawl to continue. No-op when no crawl is running. Refuses with `crawl-not-owned` for another client\'s crawl unless `force: true`.',
      inputSchema: {
        type: 'object',
        properties: {
          force: {
            type: 'boolean',
            description: 'Pause the crawl even if it is owned by another client.',
          },
        },
      },
      handler: async (args) =>
        bridgeRequest<{ ok: true }>('POST', '/v1/crawl/pause', { force: args.force === true }),
    },

    {
      requiresDb: false,
      name: 'resume_crawl',
      description:
        'Resume a paused crawl in the desktop app. No-op when the crawl is already running or no crawl is paused. Refuses with `crawl-not-owned` for another client\'s crawl unless `force: true`.',
      inputSchema: {
        type: 'object',
        properties: {
          force: {
            type: 'boolean',
            description: 'Resume the crawl even if it is owned by another client.',
          },
        },
      },
      handler: async (args) =>
        bridgeRequest<{ ok: true }>('POST', '/v1/crawl/resume', { force: args.force === true }),
    },

    {
      requiresDb: false,
      name: 'clear_crawl',
      description:
        'Wipe every URL / link / image / header / cookie / sitemap entry from the active project — the same primitive the desktop "Clear" button calls. Stops any running crawl first. Use this before `start_crawl` when you want a fresh BFS from the seed and the previous crawl with that seed already completed (the crawler treats same-seed re-starts as a resume, so without clearing the new start would no-op). Refuses with `project-locked` when the desktop window has unsaved user work, or `crawl-not-owned` for another client\'s crawl — pass `force: true` to override. DESTRUCTIVE: there is no undo; the project file ends up empty until the new crawl populates it.',
      inputSchema: {
        type: 'object',
        properties: {
          force: {
            type: 'boolean',
            description: 'Clear even if the desktop project has unsaved work or another client owns the crawl.',
          },
        },
      },
      handler: async (args) =>
        bridgeRequest<{ ok: true }>('POST', '/v1/crawl/clear', { force: args.force === true }),
    },

    {
      requiresDb: false,
      name: 'get_crawl_progress',
      description:
        'Snapshot of the current crawl progress in the desktop app: discovered / crawled / pending / failed counts, URLs per second, average response time, elapsed time, and running/paused flags. `error` is the last problem the crawl reported: a crawl that ends with nothing crawled says why there (e.g. the start URL did not respond). Also returns `crawlId`, `ownerClientId`, and `ownedByCaller` so you can tell whether the running crawl is yours. Returns `progress: null` when no crawl has run this session. Poll this every 1–2 s to watch a crawl live; once `running` flips to false the crawl is done.',
      inputSchema: { type: 'object', properties: {} },
      handler: async () =>
        bridgeRequest<{ progress: unknown | null }>('GET', '/v1/crawl/progress'),
    },

    {
      requiresDb: false,
      name: 'get_desktop_project',
      description:
        'Which `.seoproject` the running desktop app currently has open, plus the row count. Use this to confirm the desktop is running and which project the crawl-control tools will affect — it can differ from the file the MCP read-only tools target via `set_project`.',
      inputSchema: { type: 'object', properties: {} },
      handler: async () =>
        bridgeRequest<{ projectPath: string | null; urlsCrawled: number }>('GET', '/v1/project'),
    },

    {
      name: 'diagnose_crawl',
      description:
        'Debug a crawl: checks the project for rate limiting (429/503), a host that stopped responding, bot protection, 403 walls, timeouts and connection failures, server errors, the URL / depth limits being hit, a JavaScript-rendered site crawled without rendering, robots.txt blocks, crawl traps and query-string explosions. Each finding has `evidence`, a plain-language `suggestion`, and — when the fix is a setting — `configChanges` you can merge onto `get_crawl_config` and send with `set_crawl_config` (Adaptive speed can also be switched for the running crawl from the desktop). Uses the live crawl progress and config when the desktop app is running; works on the project data alone otherwise.',
      inputSchema: { type: 'object', properties: {} },
      handler: async (_args, db) => {
        let progress: CrawlProgress | null = null;
        let config: CrawlConfig | null = null;
        let desktop = true;
        try {
          const r = await bridgeRequest<{ progress: CrawlProgress | null }>('GET', '/v1/crawl/progress');
          progress = r.progress ?? null;
          config = await bridgeRequest<CrawlConfig>('POST', '/v1/action/get-crawl-config', {});
        } catch {
          desktop = false;
        }
        const stats = db.crawlHealthStats(config?.startUrl ?? null);
        return {
          ...diagnoseCrawl({ stats, progress, config }),
          usedLiveCrawlState: desktop,
          stats,
        };
      },
    },

    {
      name: 'top_issues',
      description:
        'Ranked list of non-empty issue checks, sorted by count descending. Quick way to ask "what are the biggest problems with this crawl?". Each entry has `category` (pass it to query_urls unchanged), `label`, `count` and `unit`: "urls" = pages, "images" = image usages (query_urls lists the pages carrying them; query_images lists the images), "links" = link rows (use query_broken_links).',
      inputSchema: {
        type: 'object',
        properties: {
          limit: {
            type: 'integer',
            description: 'Max categories to return. Default 20.',
            minimum: 1,
            maximum: 200,
          },
        },
      },
      handler: (args, db) => {
        const limit = Math.min(
          Math.max(typeof args.limit === 'number' ? args.limit : 20, 1),
          200,
        );
        const ranked = rankIssues(db.getOverviewCounts().issues, db.getDisabledIssues());
        return { issues: ranked.slice(0, limit) };
      },
    },

    // =================================================================
    // V2 Faz 0.5 Increment 1 — Per-URL detail sub-tab read tools.
    //
    // Most "sub-tabs" in the desktop UI are derivations of two stored
    // primitives: the URL row (column-level aggregates like
    // `schema_block_count`) and the raw page body (`url_sources.body`).
    // The renderer parses the body client-side to surface Resources /
    // Cookies / Structured Data / Outline. For MCP we expose the
    // primitives — an LLM agent can reach into the same body to derive
    // the rest, and we keep the wire surface compact.
    // =================================================================

    {
      name: 'get_url_source',
      description:
        'Raw HTML body (and JS-rendered DOM when JS rendering was on) plus screenshot paths for one URL. Backs the renderer\'s View Source / View Rendered / Screenshot / Resources / Outline / Cookies / Structured Data sub-tabs — those are all derivations of this body. Truncated to 8 MB by the writer-worker; `truncated: true` flags when that cap fired.',
      inputSchema: {
        type: 'object',
        properties: {
          id: { type: 'integer', description: 'URL id from query_urls (preferred).' },
          url: { type: 'string', description: 'Exact URL string.' },
          format: {
            type: 'string',
            enum: ['html', 'markdown'],
            description:
              '"html" (default) returns the stored bodies as-is. "markdown" returns `markdown` instead: the page\'s main content converted to Markdown (rendered DOM when stored, else the raw body), links and images made absolute — far fewer tokens than the HTML.',
          },
        },
      },
      handler: (args, db) => {
        const id = resolveUrlId(args, db);
        const source = db.getUrlSource(id);
        if (!source) {
          throw new Error(`No stored body for URL id ${id} — body capture may be disabled or this URL was not HTML.`);
        }
        if (args.format === 'markdown') {
          const html = source.renderedBody || source.body;
          const url = db.getUrlById(id)?.url ?? '';
          return {
            url,
            fromRenderedDom: Boolean(source.renderedBody),
            markdown: htmlToMarkdown(html, url),
          };
        }
        return source;
      },
    },

    {
      name: 'get_url_inlinks',
      description:
        'Pages that link TO this URL — the reverse-link index. Per-row: from_url, anchor text, rel attribute, position (navigation/header/footer/sidebar/content), link kind (text/image/iframe/...). Useful for "who is linking to this 404?" or "what anchors point to my homepage?".',
      inputSchema: {
        type: 'object',
        properties: {
          id: { type: 'integer' },
          url: { type: 'string' },
          limit: { type: 'integer', minimum: 1, maximum: 5000, description: 'Default 500.' },
        },
      },
      handler: (args, db) => {
        const id = resolveUrlId(args, db);
        const row = db.getUrlRowById(id);
        if (!row) throw new Error(`URL id ${id} not found.`);
        const limit = clamp(args.limit, 1, 5000, 500);
        return db.getInlinks(row.url, limit);
      },
    },

    {
      name: 'get_url_outlinks',
      description:
        'Links FROM this page (both internal and external). Same per-row shape as get_url_inlinks but from the source-page perspective. Use this to audit a page\'s outbound link strategy or find broken outlinks.',
      inputSchema: {
        type: 'object',
        properties: {
          id: { type: 'integer' },
          url: { type: 'string' },
          limit: { type: 'integer', minimum: 1, maximum: 5000, description: 'Default 500.' },
        },
      },
      handler: (args, db) => {
        const id = resolveUrlId(args, db);
        const limit = clamp(args.limit, 1, 5000, 500);
        return db.getOutlinks(id, limit);
      },
    },

    {
      name: 'get_url_images',
      description:
        'Every <img> referenced by this page — src, alt, intrinsic width/height, byte_size (from the post-crawl HEAD probe), is_internal flag. Use to audit per-page image weight or missing-alt distribution.',
      inputSchema: {
        type: 'object',
        properties: {
          id: { type: 'integer' },
          url: { type: 'string' },
          limit: { type: 'integer', minimum: 1, maximum: 10_000, description: 'Default 5000.' },
        },
      },
      handler: (args, db) => {
        const id = resolveUrlId(args, db);
        const limit = clamp(args.limit, 1, 10_000, 5000);
        return { rows: db.pageImagesDetailed(id, limit) };
      },
    },

    {
      name: 'get_url_headers',
      description:
        'Every response header captured for this URL. Same data the Detail panel\'s "HTTP Headers" sub-tab shows. Sorted alphabetically; multi-valued headers appear as separate rows.',
      inputSchema: {
        type: 'object',
        properties: {
          id: { type: 'integer' },
          url: { type: 'string' },
        },
      },
      handler: (args, db) => {
        const id = resolveUrlId(args, db);
        return { rows: db.getUrlHeaders(id) };
      },
    },

    {
      name: 'get_url_duplicates',
      description:
        'Other URLs in the same near-duplicate SimHash cluster as the queried URL, sorted by Hamming distance ascending (closest matches first). Empty result means the URL is a singleton OR Crawl Analysis has not run yet — run it from the desktop first.',
      inputSchema: {
        type: 'object',
        properties: {
          id: { type: 'integer' },
          url: { type: 'string' },
        },
      },
      handler: (args, db) => {
        const id = resolveUrlId(args, db);
        return { rows: db.urlClusterMembers(id) };
      },
    },

    {
      name: 'get_url_analytics',
      description:
        'GSC + GA4 + Yandex Metrica + URL Inspection roll-up for one URL: clicks/impressions/CTR/position (GSC), sessions/users/pageviews/engagement (GA4), pageviews (hit-level) and visits/users/searchVisits (session-level, sessions that started on this page) from the Metrica counter last picked or fetched for this project, and the GSC URL Inspection verdict. Returns null fields for integrations that have not been fetched yet.',
      inputSchema: {
        type: 'object',
        properties: {
          id: { type: 'integer' },
          url: { type: 'string' },
        },
      },
      handler: (args, db) => {
        const id = resolveUrlId(args, db);
        const row = db.getUrlRowById(id);
        if (!row) throw new Error(`URL id ${id} not found.`);
        return db.getUrlAnalytics(
          row.url,
          savedGoogleAccount(db, 'gsc'),
          savedGoogleAccount(db, 'ga4'),
          savedMetricaCounter(db),
        );
      },
    },

    {
      name: 'get_url_cert',
      description:
        'TLS certificate details for the host of the given URL (from the per-host cert probe). Issuer, subject, validity dates, days-until-expiry, signature algorithm, chain length. Returns null when the host was not probed (HTTP-only or probe failed).',
      inputSchema: {
        type: 'object',
        properties: {
          id: { type: 'integer' },
          url: { type: 'string' },
        },
      },
      handler: (args, db) => {
        const id = resolveUrlId(args, db);
        return db.getHostCertForUrl(id);
      },
    },

    // =================================================================
    // V2 Faz 0.5 Increment 1 — Integration row query tools. Each mirrors
    // a desktop tab (Search Console / GA4 / PageSpeed / AI / SEO
    // Authority). Pagination follows the same shape as query_urls so
    // an agent can scan large result sets in batches.
    // =================================================================

    {
      name: 'query_gsc',
      description:
        'Search Console rows: clicks, impressions, CTR, average position per crawled page, from the Google account the project uses (switch with `google_account_set`). Returns null per-URL when the URL has not been pulled from GSC yet (configure the integration in Settings → Integrations → Search Console).',
      inputSchema: {
        type: 'object',
        properties: {
          search: { type: 'string' },
          filter: {
            type: 'string',
            enum: ['all', 'with-data', 'without-data'],
            description: '`with-data` = pages that have GSC rows; `without-data` = pages NOT yet pulled from GSC. Default "all".',
          },
          limit: { type: 'integer', minimum: 1, maximum: 1000 },
          offset: { type: 'integer', minimum: 0 },
        },
      },
      handler: (args, db) => {
        // Same URL-matching options the desktop's Search Console tab joins with.
        const settings = integrationSettings(db, 'gsc');
        return db.queryGsc({
          limit: clamp(args.limit, 1, 1000, 50),
          offset: clamp(args.offset, 0, 10_000_000, 0),
          search: typeof args.search === 'string' ? args.search : undefined,
          filter: args.filter as 'all' | 'with-data' | 'without-data' | undefined,
          accountId: savedGoogleAccount(db, 'gsc'),
          matchSlash: typeof settings['matchSlash'] === 'boolean' ? settings['matchSlash'] : undefined,
          matchCase: typeof settings['matchCase'] === 'boolean' ? settings['matchCase'] : undefined,
        });
      },
    },

    {
      name: 'query_ga4',
      description:
        'GA4 rows: sessions, users, bounceRate, engagementRate per crawled page, from the Google account the project uses (switch with `google_account_set`). Configure the integration in Settings → Integrations → GA4 to populate.',
      inputSchema: {
        type: 'object',
        properties: {
          search: { type: 'string' },
          filter: {
            type: 'string',
            enum: ['all', 'with-data', 'without-data'],
          },
          limit: { type: 'integer', minimum: 1, maximum: 1000 },
          offset: { type: 'integer', minimum: 0 },
        },
      },
      handler: (args, db) =>
        db.queryGa4({
          limit: clamp(args.limit, 1, 1000, 50),
          offset: clamp(args.offset, 0, 10_000_000, 0),
          search: typeof args.search === 'string' ? args.search : undefined,
          filter: args.filter as 'all' | 'with-data' | 'without-data' | undefined,
          accountId: savedGoogleAccount(db, 'ga4'),
        }),
    },

    {
      name: 'query_metrica',
      description:
        'Yandex Metrica rows per crawled HTML page: `pageviews` (hit-level, views of that URL) and `visits` / `users` / `searchVisits` (session-level, sessions that STARTED on that page; searchVisits = organic search). A page can have pageviews and zero visits. `users` is an upper bound: URL variants folded into one page are summed, and summing across pages over-counts. Returns `{rows, total, counterId, meta, notice}`; `meta` holds the pulled date range, whole-site totals and `truncated` / `sampled` flags. `without-data` and `indexable-no-visits` need a complete, unsampled pull — otherwise they return no rows and a `notice` code: "no-pull" (nothing fetched for this counter), "truncated" (the last pull hit the row cap) or "sampled". Populate with `metrica_fetch`.',
      inputSchema: {
        type: 'object',
        properties: {
          search: { type: 'string', description: 'Substring match on the URL.' },
          filter: {
            type: 'string',
            enum: [
              'all',
              'with-data',
              'without-data',
              'indexable-no-visits',
              'non200-with-traffic',
            ],
            description:
              '`with-data` / `without-data` = 2xx pages with / without Metrica rows; `indexable-no-visits` = indexable 2xx pages that started no sessions; `non200-with-traffic` = non-2xx pages that still get pageviews or visits. Default "all" (2xx pages).',
          },
          counterId: {
            type: 'string',
            description: 'Metrica counter ID. Omitted = the counter last picked or fetched for this project.',
          },
          limit: { type: 'integer', minimum: 1, maximum: 1000 },
          offset: { type: 'integer', minimum: 0 },
        },
      },
      handler: (args, db) => {
        const counterId =
          (typeof args.counterId === 'string' ? args.counterId.trim() : '') ||
          savedMetricaCounter(db);
        const result = db.queryMetrica({
          limit: clamp(args.limit, 1, 1000, 50),
          offset: clamp(args.offset, 0, 10_000_000, 0),
          search: typeof args.search === 'string' ? args.search : undefined,
          filter: args.filter as
            | 'all'
            | 'with-data'
            | 'without-data'
            | 'indexable-no-visits'
            | 'non200-with-traffic'
            | undefined,
          counterId,
        });
        let meta: unknown = null;
        try {
          const raw = counterId ? db.getMeta(`metricaFetchMeta:${counterId}`) : null;
          if (raw) meta = JSON.parse(raw);
        } catch {
          /* no / corrupt meta */
        }
        return { ...result, counterId: counterId || null, meta };
      },
    },

    {
      name: 'query_pagespeed',
      description:
        'PageSpeed Insights rows: lab perf/SEO/a11y scores, Core Web Vitals (LCP/CLS/INP/FCP/TTFB), opportunities. Populate via Settings → Integrations → PageSpeed Insights, then run a batch from the desktop.',
      inputSchema: {
        type: 'object',
        properties: {
          search: { type: 'string' },
          filter: {
            type: 'string',
            enum: ['all', 'tested', 'untested'],
          },
          limit: { type: 'integer', minimum: 1, maximum: 1000 },
          offset: { type: 'integer', minimum: 0 },
        },
      },
      handler: (args, db) =>
        db.queryPagespeed({
          limit: clamp(args.limit, 1, 1000, 50),
          offset: clamp(args.offset, 0, 10_000_000, 0),
          search: typeof args.search === 'string' ? args.search : undefined,
          filter: args.filter as 'all' | 'tested' | 'untested' | undefined,
        }),
    },
    {
      name: 'query_crux',
      description:
        'Chrome UX Report rows: real-user (field) 75th-percentile Core Web Vitals per URL (LCP/INP/CLS/FCP/TTFB) for phone + desktop. Populate via Settings → Integrations → Chrome UX Report, then run a batch from the desktop CrUX tab (or crux_run).',
      inputSchema: {
        type: 'object',
        properties: {
          search: { type: 'string' },
          filter: { type: 'string', enum: ['all', 'tested', 'untested'] },
          limit: { type: 'integer', minimum: 1, maximum: 1000 },
          offset: { type: 'integer', minimum: 0 },
        },
      },
      handler: (args, db) =>
        db.queryCrux({
          limit: clamp(args.limit, 1, 1000, 50),
          offset: clamp(args.offset, 0, 10_000_000, 0),
          search: typeof args.search === 'string' ? args.search : undefined,
          filter: args.filter as 'all' | 'tested' | 'untested' | undefined,
        }),
    },
    {
      name: 'query_spelling',
      description:
        'Spelling & grammar check summary per crawled page (LanguageTool): match count, language used and detected, status. Use filter "errors" for pages with ≥1 finding, "unsupported" for pages LanguageTool has no dictionary for (it covers ~33 languages — Turkish, Hungarian, Czech and others are absent, and those pages are reported rather than graded against a substitute language). Status "mismatch" means the findings were discarded because the page did not read as the language it was checked in. Populate via Settings → Integrations → LanguageTool, then run a batch from the desktop Spelling tab (or spelling_run). Call get_url_spelling for a page\'s full match list.',
      inputSchema: {
        type: 'object',
        properties: {
          search: { type: 'string' },
          filter: {
            type: 'string',
            enum: ['all', 'checked', 'unchecked', 'errors', 'unsupported'],
          },
          limit: { type: 'integer', minimum: 1, maximum: 1000 },
          offset: { type: 'integer', minimum: 0 },
        },
      },
      handler: (args, db) =>
        db.querySpelling({
          limit: clamp(args.limit, 1, 1000, 50),
          offset: clamp(args.offset, 0, 10_000_000, 0),
          search: typeof args.search === 'string' ? args.search : undefined,
          filter: args.filter as
            | 'all'
            | 'checked'
            | 'unchecked'
            | 'errors'
            | 'unsupported'
            | undefined,
        }),
    },
    {
      name: 'get_url_spelling',
      description:
        'Full LanguageTool match list for one URL: message, offending text, surrounding context, suggested replacements, rule id and issue type per finding.',
      inputSchema: {
        type: 'object',
        properties: { url: { type: 'string' } },
        required: ['url'],
      },
      handler: (args, db) => {
        const url = typeof args.url === 'string' ? args.url : '';
        if (!url) throw new Error('url is required');
        const id = db.findUrlId(url);
        const stored = (id !== null && db.getUrlRowById(id)?.url) || url;
        return db.getSpellingMatches(stored) ?? { url: stored, matches: [], status: null };
      },
    },

    {
      name: 'query_ai',
      description:
        'AI batch results per URL for a single provider (openai / anthropic / ollama). Configure provider + run a batch from Settings → AI to populate.',
      inputSchema: {
        type: 'object',
        properties: {
          provider: {
            type: 'string',
            enum: ['openai', 'anthropic', 'ollama'],
          },
          search: { type: 'string' },
          filter: {
            type: 'string',
            enum: ['all', 'with-data', 'without-data', 'error'],
          },
          limit: { type: 'integer', minimum: 1, maximum: 1000 },
          offset: { type: 'integer', minimum: 0 },
        },
        required: ['provider'],
      },
      handler: (args, db) =>
        db.queryAi({
          provider: args.provider as AiProvider,
          limit: clamp(args.limit, 1, 1000, 50),
          offset: clamp(args.offset, 0, 10_000_000, 0),
          search: typeof args.search === 'string' ? args.search : undefined,
          filter: args.filter as 'all' | 'with-data' | 'without-data' | 'error' | undefined,
        }),
    },

    {
      name: 'query_seo',
      description:
        'SEO Authority rows from one provider (moz / ahrefs / semrush etc). Per-URL domain authority, backlink count, referring domains.',
      inputSchema: {
        type: 'object',
        properties: {
          provider: {
            type: 'string',
            description: 'SEO authority provider — must be configured in Settings → SEO Authority.',
          },
          search: { type: 'string' },
          filter: {
            type: 'string',
            enum: ['all', 'with-data', 'without-data', 'error'],
          },
          limit: { type: 'integer', minimum: 1, maximum: 1000 },
          offset: { type: 'integer', minimum: 0 },
        },
        required: ['provider'],
      },
      handler: (args, db) =>
        db.querySeo({
          provider: args.provider as SeoProvider,
          limit: clamp(args.limit, 1, 1000, 50),
          offset: clamp(args.offset, 0, 10_000_000, 0),
          search: typeof args.search === 'string' ? args.search : undefined,
          filter: args.filter as 'all' | 'with-data' | 'without-data' | 'error' | undefined,
        }),
    },

    // =================================================================
    // V2 Faz 0.5 Increment 1 — Specialised entity queries (images,
    // broken links, duplicate clusters) and reports.
    // =================================================================

    {
      name: 'query_images',
      description:
        'Project-wide image catalogue — one row per image USAGE (image × page), with src, alt, declared width/height, occurrences, fromUrl (the page), fromUrlId, byteSize (from the post-crawl size probe or the crawled image row; null = unknown) and isVariant. A variant (srcset / <picture> candidate) is not fetched or size-probed unless Settings › srcset Variants is on, so its byteSize is normally null; `minByteSize: 0` lists only the measured rows. Backs the Images tab. For "large images and where they are used", combine `minByteSize` with `sortBy: "byteSize"`.',
      inputSchema: {
        type: 'object',
        properties: {
          search: {
            type: 'string',
            description: 'Substring match against src or alt.',
          },
          missingAltOnly: { type: 'boolean', description: 'Only images with no alt attribute.' },
          emptyAltOnly: { type: 'boolean', description: 'Only images with an explicit empty alt="".' },
          duplicateAltOnly: {
            type: 'boolean',
            description: 'Only images whose non-empty alt text is shared by ≥2 distinct images.',
          },
          internalOnly: { type: 'boolean' },
          minByteSize: {
            type: 'integer',
            minimum: 0,
            description: 'Only images at least this many bytes (e.g. 102400 for > 100 KB). Rows with unknown size are excluded.',
          },
          sortBy: {
            type: 'string',
            enum: ['src', 'alt', 'width', 'height', 'byteSize', 'occurrences', 'fromUrl'],
            description: 'Server-side order; default occurrences. Unknown values sort last.',
          },
          sortDir: { type: 'string', enum: ['asc', 'desc'], description: 'Default desc.' },
          limit: { type: 'integer', minimum: 1, maximum: 5000 },
          offset: { type: 'integer', minimum: 0 },
        },
      },
      handler: (args, db) =>
        db.queryImages({
          limit: clamp(args.limit, 1, 5000, 100),
          offset: clamp(args.offset, 0, 10_000_000, 0),
          search: typeof args.search === 'string' ? args.search : undefined,
          missingAltOnly: args.missingAltOnly === true,
          emptyAltOnly: args.emptyAltOnly === true,
          duplicateAltOnly: args.duplicateAltOnly === true,
          internalOnly: args.internalOnly === true,
          minByteSize:
            typeof args.minByteSize === 'number' ? clamp(args.minByteSize, 0, 1e12, 0) : undefined,
          sortBy: (
            ['src', 'alt', 'width', 'height', 'byteSize', 'occurrences', 'fromUrl'] as const
          ).find((k) => k === args.sortBy),
          sortDir: args.sortDir === 'asc' ? 'asc' : args.sortDir === 'desc' ? 'desc' : undefined,
        }),
    },

    {
      name: 'query_broken_links',
      description:
        'Every 4xx/5xx link the crawler followed — from_url + to_url + anchor + status_code + is_internal. Use to triage broken-link debt site-wide.',
      inputSchema: {
        type: 'object',
        properties: {
          scope: {
            type: 'string',
            enum: ['all', 'internal', 'external'],
            description: 'Default "all".',
          },
          search: { type: 'string' },
          limit: { type: 'integer', minimum: 1, maximum: 5000 },
          offset: { type: 'integer', minimum: 0 },
        },
      },
      handler: (args, db) =>
        db.queryBrokenLinks({
          limit: clamp(args.limit, 1, 5000, 100),
          offset: clamp(args.offset, 0, 10_000_000, 0),
          search: typeof args.search === 'string' ? args.search : undefined,
          internal:
            (args.scope as 'all' | 'internal' | 'external' | undefined) ?? 'all',
        }),
    },

    {
      name: 'list_duplicate_clusters',
      description:
        'Paginated view of near-duplicate clusters with each cluster\'s members — same data the Cluster view on the Duplicates tab renders. Members are pre-grouped: rows sharing a cluster_id form one cluster, sorted by cluster_size DESC then alphabetic. Hamming distance from the cluster representative is included per row.',
      inputSchema: {
        type: 'object',
        properties: {
          limit: { type: 'integer', minimum: 1, maximum: 5000 },
          offset: { type: 'integer', minimum: 0 },
        },
      },
      handler: (args, db) => {
        const limit = clamp(args.limit, 1, 5000, 500);
        const offset = clamp(args.offset, 0, 10_000_000, 0);
        return {
          rows: db.listDuplicateClusters(offset, limit),
          total: db.countDuplicateClusterMembers(),
          limit,
          offset,
        };
      },
    },

    // ----- Reports (no per-URL data — aggregates the desktop Reports
    // menu exposes). Each maps 1:1 to a method on ProjectDb.
    {
      name: 'report_status_code_histogram',
      description: 'Per-status-code URL count distribution (200/301/404/500/...). Useful baseline for a crawl health snapshot.',
      inputSchema: { type: 'object', properties: {} },
      handler: (_args, db) => ({ rows: db.getStatusCodeHistogram() }),
    },
    {
      name: 'report_indexability_distribution',
      description: 'Indexability breakdown — indexable vs noindex / canonicalised / blocked / redirect / 4xx / 5xx.',
      inputSchema: { type: 'object', properties: {} },
      handler: (_args, db) => ({ rows: db.getIndexabilityDistribution() }),
    },
    {
      name: 'report_content_kind_distribution',
      description: 'URL count by content kind (html / js / css / image / pdf / font / other).',
      inputSchema: { type: 'object', properties: {} },
      handler: (_args, db) => ({ rows: db.getContentKindDistribution() }),
    },
    {
      name: 'report_depth_histogram',
      description: 'Per-depth URL count — depth = shortest BFS path length from the seed.',
      inputSchema: { type: 'object', properties: {} },
      handler: (_args, db) => ({ rows: db.getDepthHistogram() }),
    },
    {
      name: 'report_response_time_histogram',
      description: 'Response-time bucket histogram (0–100 ms, 100–500 ms, 500 ms–1 s, 1–3 s, 3 s+).',
      inputSchema: { type: 'object', properties: {} },
      handler: (_args, db) => ({ rows: db.getResponseTimeHistogram() }),
    },
    {
      name: 'report_inlinks_histogram',
      description: 'How many pages have N inlinks — surface orphan / weakly-linked / hub pages at a glance.',
      inputSchema: { type: 'object', properties: {} },
      handler: (_args, db) => ({ rows: db.inlinksHistogram() }),
    },
    {
      name: 'report_word_count_histogram',
      description: 'Word-count distribution across indexable HTML pages.',
      inputSchema: { type: 'object', properties: {} },
      handler: (_args, db) => ({ rows: db.wordCountHistogram() }),
    },
    {
      name: 'report_url_length_histogram',
      description: 'URL-length distribution (≤75 / 76–115 / 116–200 / 201–500 / 501–2048 / >2048 chars).',
      inputSchema: { type: 'object', properties: {} },
      handler: (_args, db) => ({ rows: db.urlLengthHistogram() }),
    },
    {
      name: 'report_top_urls_by',
      description: 'Top-N URLs by a numeric column (response_time_ms / depth / outlinks / inlinks / content_length). Direction defaults to desc; asc excludes zero-value rows so you get the weakest non-orphans not the dead links.',
      inputSchema: {
        type: 'object',
        properties: {
          column: {
            type: 'string',
            enum: ['response_time_ms', 'depth', 'outlinks', 'inlinks', 'content_length'],
          },
          limit: { type: 'integer', minimum: 1, maximum: 500 },
          direction: { type: 'string', enum: ['asc', 'desc'] },
        },
        required: ['column'],
      },
      handler: (args, db) => ({
        rows: db.topUrlsBy(
          args.column as 'response_time_ms' | 'depth' | 'outlinks' | 'inlinks' | 'content_length',
          clamp(args.limit, 1, 500, 25),
          (args.direction as 'asc' | 'desc' | undefined) ?? 'desc',
        ),
      }),
    },
    {
      name: 'report_top_anchor_texts',
      description: 'Most-used internal anchor texts across the whole site. Heuristic for "what does the site call itself in its own links".',
      inputSchema: {
        type: 'object',
        properties: { limit: { type: 'integer', minimum: 1, maximum: 1000 } },
      },
      handler: (args, db) => ({
        rows: db.topAnchorTexts(clamp(args.limit, 1, 1000, 200)),
      }),
    },
    {
      name: 'report_external_domain_health',
      description: 'External-link health per outbound domain — total / success / errors / avg response time / error-rate percent. Sorted by errorCount DESC so worst offenders top.',
      inputSchema: {
        type: 'object',
        properties: { limit: { type: 'integer', minimum: 1, maximum: 1000 } },
      },
      handler: (args, db) => ({
        rows: db.externalDomainHealth(clamp(args.limit, 1, 1000, 100)),
      }),
    },
    {
      name: 'report_image_weight_per_page',
      description: 'Per-page image weight roll-up — total bytes of images on the page + image count. Top-N by total weight DESC.',
      inputSchema: {
        type: 'object',
        properties: { limit: { type: 'integer', minimum: 1, maximum: 500 } },
      },
      handler: (args, db) => ({
        rows: db.imageWeightPerPage(clamp(args.limit, 1, 500, 25)),
      }),
    },
    {
      name: 'report_link_position_breakdown',
      description: 'Where internal links live — navigation / header / footer / sidebar / content. Mirrors the "Internal Link Positions" report.',
      inputSchema: { type: 'object', properties: {} },
      handler: (_args, db) => ({ rows: db.linkPositionBreakdown() }),
    },
    {
      name: 'report_pages_per_directory',
      description: 'Per-directory page count + share. `depth` controls how many path segments to bucket by (1–4).',
      inputSchema: {
        type: 'object',
        properties: {
          depth: { type: 'integer', minimum: 1, maximum: 4 },
          limit: { type: 'integer', minimum: 1, maximum: 5000 },
        },
      },
      handler: (args, db) => ({
        rows: db.getPagesPerDirectory({
          depth: clamp(args.depth, 1, 4, 1),
          limit: clamp(args.limit, 1, 5000, 1000),
        }),
      }),
    },
    {
      name: 'report_word_count_per_directory',
      description: 'Average word count + page count per directory. Same `depth` semantics as report_pages_per_directory. Surfaces thin-content directories.',
      inputSchema: {
        type: 'object',
        properties: {
          depth: { type: 'integer', minimum: 1, maximum: 4 },
          limit: { type: 'integer', minimum: 1, maximum: 2000 },
        },
      },
      handler: (args, db) => ({
        rows: db.wordCountPerDirectory({
          depth: clamp(args.depth, 1, 4, 1),
          limit: clamp(args.limit, 1, 2000, 500),
        }),
      }),
    },
    {
      name: 'report_sitemap_orphans',
      description: 'URLs declared in the sitemap but never reached by the crawl. Each row carries lastmod + sourceSitemap so you can tell stale entries from genuine orphans.',
      inputSchema: {
        type: 'object',
        properties: { limit: { type: 'integer', minimum: 1, maximum: 10_000 } },
      },
      handler: (args, db) => ({
        rows: db.sitemapOrphans(clamp(args.limit, 1, 10_000, 1000)),
      }),
    },
    {
      name: 'report_orphan_cross_source',
      description:
        'Orphan pages across all truth sources: URLs present in the XML sitemap, Google Search Console, Google Analytics 4 or Yandex Metrica (the counter last picked or fetched for this project) but never reached by the crawl (or crawled only as an unfetched stub). Each row lists which sources mentioned it plus its GSC clicks / impressions, GA4 sessions and Metrica pageviews (hit-level) / visits (landing page); sorted by traffic (GSC clicks + the larger of GA4 sessions and Metrica visits, then Metrica pageviews) descending so high-value orphans surface first. Sitemap-only with no traffic is often a dead entry; GSC/GA4/Metrica orphans are real pages users reach that no internal link path does.',
      inputSchema: {
        type: 'object',
        properties: { limit: { type: 'integer', minimum: 1, maximum: 10_000 } },
      },
      handler: (args, db) => ({
        rows: db.orphanPagesCrossSource(
          clamp(args.limit, 1, 10_000, 1000),
          savedGoogleAccount(db, 'gsc'),
          savedGoogleAccount(db, 'ga4'),
          savedMetricaCounter(db),
        ),
      }),
    },
    {
      name: 'report_analytics_coverage',
      description: 'Which third-party analytics trackers (GA4 / GTM / Hotjar / Clarity / Mixpanel / Plausible / ...) appear on which fraction of indexable pages. Reveals coverage gaps and ID inconsistencies (multiple GA4 properties tagged across the site, etc).',
      inputSchema: { type: 'object', properties: {} },
      handler: (_args, db) => ({ rows: db.analyticsCoverage() }),
    },
    {
      name: 'report_server_header_breakdown',
      description: 'Distinct `Server` response header values and how many URLs each. Surfaces mixed-stack deployments and CDN attribution.',
      inputSchema: { type: 'object', properties: {} },
      handler: (_args, db) => ({ rows: db.serverHeaderBreakdown() }),
    },

    {
      name: 'report_query_string_variants',
      description:
        'Base URLs (path without `?…`) that appear with 2+ query-string variants in the crawl. Each row carries the variant count and a sample of the actual `?…` strings — useful for spotting session-id / faceted-nav / `utm_*` parameter bloat that the URL normaliser did not strip. Use this to decide which params to add to Settings → URL Rewriting → Keep query parameters list, or which routes to exclude.',
      inputSchema: {
        type: 'object',
        properties: {
          limit: { type: 'integer', minimum: 1, maximum: 5000, description: 'Max base URLs returned. Default 500.' },
          sampleLimit: { type: 'integer', minimum: 1, maximum: 20, description: 'Per-group sample size for the query-string list. Default 5.' },
        },
      },
      handler: (args, db) => ({
        rows: db.getQueryStringVariantGroups({
          limit: clamp(args.limit, 1, 5000, 500),
          sampleLimit: clamp(args.sampleLimit, 1, 20, 5),
        }),
      }),
    },

    {
      name: 'report_sitemap_priority_mismatch',
      description:
        'Sitemap-declared high-priority URLs whose actual crawl outcome contradicts the declared importance — 4xx/5xx page, noindex, canonicalised to another URL, redirected, robots-blocked, or never reached. The classic "sitemap lies to Google" signal. `priorityThreshold` defaults to 0.8 (most sitemap generators use this as the "important pages" floor). Each row carries the declared priority/changefreq/lastmod plus the actual status_code/indexability and a typed `issue` discriminator (not-crawled / status-error / noindex / canonicalised / redirect / blocked-robots).',
      inputSchema: {
        type: 'object',
        properties: {
          priorityThreshold: {
            type: 'number',
            minimum: 0,
            maximum: 1,
            description: 'Only flag URLs whose declared sitemap priority is at least this value. Default 0.8.',
          },
          limit: { type: 'integer', minimum: 1, maximum: 10_000, description: 'Default 1000.' },
        },
      },
      handler: (args, db) => ({
        rows: db.getSitemapPriorityMismatch({
          priorityThreshold:
            typeof args.priorityThreshold === 'number' ? args.priorityThreshold : 0.8,
          limit: clamp(args.limit, 1, 10_000, 1000),
        }),
      }),
    },

    // =================================================================
    // V2 Faz 0.5 Increment 2 — Action tools. Each one POSTs through the
    // bridge's generic `/v1/action/<name>` route; the main process
    // dispatches via `crawlController.actions[<name>]`. Unlike the
    // desktop IPC handlers, MCP actions require explicit file paths —
    // no save / open dialog can pop up because the agent is not the
    // one in front of the screen. Pass absolute paths; the agent
    // should call `current_project` first if it needs to know where
    // the project lives.
    // =================================================================

    {
      requiresDb: false,
      name: 'crawl_add_url',
      description:
        'Enqueue a single URL into the currently running crawl. Same primitive as the TopBar "Add URL" button. No-op when no crawl is active (returns `{accepted: false, reason: "no-active-crawl"}`). URL is filtered by the active crawl\'s scope / include / exclude / robots rules just like any link-discovered URL.',
      inputSchema: {
        type: 'object',
        properties: {
          url: { type: 'string', description: 'Absolute URL to inject.' },
        },
        required: ['url'],
      },
      handler: async (args) =>
        bridgeRequest<{ accepted: boolean; reason?: string }>(
          'POST',
          '/v1/action/crawl-add-url',
          { url: String(args.url ?? '') },
        ),
    },

    {
      requiresDb: false,
      name: 'export_csv',
      description:
        'Export the active project (or one tab\'s subset, or a list of URL ids) to a CSV file. Path must be absolute. CSV is UTF-8 with formula-injection neutralisation on cells starting with `=`, `+`, `-`, `@`, TAB, or CR.',
      inputSchema: {
        type: 'object',
        properties: {
          filePath: { type: 'string', description: 'Absolute output path.' },
          category: {
            type: 'string',
            description: 'Optional UrlCategory subset filter. Default exports the whole project.',
          },
          selectedIds: {
            type: 'array',
            items: { type: 'integer' },
            description: 'When set, only these URL ids are exported. Wins over category.',
          },
        },
        required: ['filePath'],
      },
      handler: async (args) =>
        bridgeRequest<{ filePath: string; rowsWritten: number }>(
          'POST',
          '/v1/action/export-csv',
          args,
        ),
    },

    {
      requiresDb: false,
      name: 'export_json',
      description: 'Export to JSON. Same shape as export_csv plus an optional `pretty: true` for 2-space indent (default compact).',
      inputSchema: {
        type: 'object',
        properties: {
          filePath: { type: 'string' },
          category: { type: 'string', description: URL_CATEGORY_DESC },
          selectedIds: { type: 'array', items: { type: 'integer' } },
          pretty: { type: 'boolean' },
        },
        required: ['filePath'],
      },
      handler: async (args) =>
        bridgeRequest<{ filePath: string; rowsWritten: number }>(
          'POST',
          '/v1/action/export-json',
          args,
        ),
    },

    {
      requiresDb: false,
      name: 'export_xml',
      description: 'Export to XML. Same shape as export_csv.',
      inputSchema: {
        type: 'object',
        properties: {
          filePath: { type: 'string' },
          category: { type: 'string', description: URL_CATEGORY_DESC },
          selectedIds: { type: 'array', items: { type: 'integer' } },
        },
        required: ['filePath'],
      },
      handler: async (args) =>
        bridgeRequest<{ filePath: string; rowsWritten: number }>(
          'POST',
          '/v1/action/export-xml',
          args,
        ),
    },

    {
      requiresDb: false,
      name: 'export_html_report',
      description: 'Generate a standalone HTML audit report (summary + sample tables) — same content as File → Export → HTML Report in the desktop. Embeds top-level counts, top issues, and sample URLs per issue category.',
      inputSchema: {
        type: 'object',
        properties: {
          filePath: { type: 'string', description: 'Absolute output path. Use a `.html` extension.' },
        },
        required: ['filePath'],
      },
      handler: async (args) =>
        bridgeRequest<{ filePath: string; bytesWritten: number }>(
          'POST',
          '/v1/action/export-html-report',
          args,
        ),
    },

    {
      requiresDb: false,
      name: 'sitemap_generate',
      description:
        'Generate a sitemap.xml from the indexable URLs in the active project. Variant defaults to `standard`; pass `image` for Google Images, `hreflang` for international targeting, `news` for a Google News sitemap (publication name/language/date + title per page), or `video` for a Google Video sitemap (only pages with a `<video>` or recognised YouTube/Vimeo embed). Gzip and per-file URL caps supported (sharding kicks in over 50,000).',
      inputSchema: {
        type: 'object',
        properties: {
          filePath: { type: 'string', description: 'Absolute output path.' },
          variant: {
            type: 'string',
            enum: ['standard', 'image', 'hreflang', 'news', 'video'],
          },
          gzip: { type: 'boolean' },
          splitAtUrlCount: { type: 'integer', minimum: 1, maximum: 50_000 },
        },
        required: ['filePath'],
      },
      handler: async (args) =>
        bridgeRequest<{
          filePath: string;
          files?: string[];
          urlsWritten: number;
          truncated: boolean;
          sharded?: boolean;
        }>('POST', '/v1/action/sitemap-generate', args),
    },

    {
      requiresDb: false,
      name: 'sitemap_validate',
      description:
        'Fetch a remote sitemap.xml (or sitemap-index.xml) and validate its XML, URL count, and lastmod entries. Walks nested sitemap indexes up to 3 levels deep, capped at 100,000 entries. Returns per-sitemap parse errors plus protocol-level findings.',
      inputSchema: {
        type: 'object',
        properties: {
          url: { type: 'string', description: 'Sitemap URL to fetch.' },
          userAgent: { type: 'string', description: 'Optional UA override.' },
        },
        required: ['url'],
      },
      handler: async (args) =>
        bridgeRequest<unknown>('POST', '/v1/action/sitemap-validate', args),
    },

    {
      requiresDb: false,
      name: 'robots_test',
      description:
        'Test whether a URL is allowed by a robots.txt policy. Defaults to fetching the live robots.txt from the URL\'s origin; pass `customRobots` (raw body string) to test a draft policy offline.',
      inputSchema: {
        type: 'object',
        properties: {
          url: { type: 'string' },
          userAgent: { type: 'string' },
          customRobots: {
            type: 'string',
            description: 'Optional raw robots.txt body to test against instead of fetching live.',
          },
        },
        required: ['url', 'userAgent'],
      },
      handler: async (args) =>
        bridgeRequest<unknown>('POST', '/v1/action/robots-test', args),
    },

    {
      requiresDb: false,
      name: 'robots_validate',
      description: 'Lint a raw robots.txt body — surface syntax errors, typo suggestions, orphan rules, and sitemap-URL checks. Lines are 1-indexed.',
      inputSchema: {
        type: 'object',
        properties: {
          text: { type: 'string', description: 'Full robots.txt body to validate.' },
        },
        required: ['text'],
      },
      handler: async (args) =>
        bridgeRequest<unknown>('POST', '/v1/action/robots-validate', args),
    },

    {
      requiresDb: false,
      name: 'compare_load',
      description:
        'Diff the active project against another `.seoproject` file — same as File → Compare With Project. Returns counts across 9 categories (added / removed / status / title / meta / h1 / canonical / indexability / response_time) plus sample rows (up to 5K per category).',
      inputSchema: {
        type: 'object',
        properties: {
          filePath: {
            type: 'string',
            description: 'Absolute path to the OTHER `.seoproject` to diff against.',
          },
        },
        required: ['filePath'],
      },
      handler: async (args) =>
        bridgeRequest<unknown>('POST', '/v1/action/compare-load', args),
    },

    {
      requiresDb: false,
      name: 'schedule_get',
      description:
        'Read the active project\'s scheduled-crawl spec, or null when none. Same data the Scheduled Crawl dialog shows: cadence (hourly/daily/weekly/custom), next-fire timestamp, last-fire timestamp + status.',
      inputSchema: { type: 'object', properties: {} },
      handler: async () =>
        bridgeRequest<unknown>('POST', '/v1/action/schedule-get', {}),
    },

    {
      requiresDb: false,
      name: 'schedule_set',
      description:
        'Write the active project\'s scheduled-crawl spec, or pass `spec: null` to clear. The in-app scheduler\'s 60-second tick picks up the change immediately — the next fire is computed server-side and returned. Cadence `custom` requires `intervalMinutes` ≥ 15.',
      inputSchema: {
        type: 'object',
        properties: {
          spec: {
            type: ['object', 'null'],
            description: 'ScheduleSpec or null to clear. Required field: `cadence`. Optional: enabled, intervalMinutes, hourOfDay, minuteOfHour, dayOfWeek.',
            properties: {
              enabled: { type: 'boolean' },
              cadence: { type: 'string', enum: ['hourly', 'daily', 'weekly', 'custom'] },
              intervalMinutes: { type: 'integer', minimum: 15 },
              hourOfDay: { type: 'integer', minimum: 0, maximum: 23 },
              minuteOfHour: { type: 'integer', minimum: 0, maximum: 59 },
              dayOfWeek: { type: 'integer', minimum: 0, maximum: 6 },
            },
          },
        },
        required: ['spec'],
      },
      handler: async (args) =>
        bridgeRequest<unknown>('POST', '/v1/action/schedule-set', args),
    },

    {
      requiresDb: false,
      name: 'report_top_words',
      description:
        'Most-used words across every indexable page\'s title + meta description + H1. Locale tunes the stopword list — `en` strips English stopwords, `tr` Turkish, `all` strips both. Use for "what does the site talk about" content audits.',
      inputSchema: {
        type: 'object',
        properties: {
          limit: { type: 'integer', minimum: 1, maximum: 2000 },
          minLength: { type: 'integer', minimum: 1, maximum: 20 },
          locale: { type: 'string', enum: ['en', 'tr', 'all'] },
          includeBody: { type: 'boolean', description: 'Also count the words of the page text.' },
        },
      },
      handler: async (args) =>
        bridgeRequest<unknown>('POST', '/v1/action/report-top-words', args),
    },

    // ---- Faz 0.5 Increment 3 — URL mutation + remaining exports + config + previews ----

    {
      requiresDb: false,
      name: 'respider_urls',
      description:
        'Bulk re-spider URLs by id — same primitive as the URL multi-select context menu\'s "Re-Spider N URLs". With a crawl running, the URLs are put back in its queue; otherwise a crawl of exactly these URLs is started, so the rest of the site is not crawled again (poll `get_crawl_progress`). Returns `{marked, requeued, hasActiveCrawl}`.',
      inputSchema: {
        type: 'object',
        properties: {
          urlIds: { type: 'array', items: { type: 'integer' }, minItems: 1 },
        },
        required: ['urlIds'],
      },
      handler: async (args) =>
        bridgeRequest<{ marked: number; requeued: number; hasActiveCrawl: boolean }>(
          'POST',
          '/v1/action/respider-urls',
          args,
        ),
    },

    {
      requiresDb: false,
      name: 'remove_urls',
      description:
        'Delete URLs from the project by id, plus every dependent row (links / images / headers / cookies / sources / issues). DESTRUCTIVE — no undo. Same primitive as the URL multi-select context menu\'s "Remove N URLs". Returns how many existed and were removed.',
      inputSchema: {
        type: 'object',
        properties: {
          urlIds: { type: 'array', items: { type: 'integer' }, minItems: 1 },
        },
        required: ['urlIds'],
      },
      handler: async (args) =>
        bridgeRequest<{ removed: number }>(
          'POST',
          '/v1/action/remove-urls',
          args,
        ),
    },

    {
      requiresDb: false,
      name: 'data_delete_by_domain',
      description:
        'GDPR-style domain wipe — deletes every URL whose host matches the given domain (case-insensitive, no scheme/port), plus all dependent rows. Same primitive as Settings → Storage → "Delete Domain Data". DESTRUCTIVE.',
      inputSchema: {
        type: 'object',
        properties: {
          domain: { type: 'string', description: 'Hostname only (e.g. "example.com", not "https://example.com/").' },
        },
        required: ['domain'],
      },
      handler: async (args) =>
        bridgeRequest<{ urlsDeleted: number; linksDeleted: number }>(
          'POST',
          '/v1/action/data-delete-by-domain',
          args,
        ),
    },

    {
      requiresDb: false,
      name: 'export_broken_links',
      description: 'Export every 4xx/5xx broken link in the project to a CSV. Honours the same internal/external scope filter the Broken Links tab\'s sidebar exposes.',
      inputSchema: {
        type: 'object',
        properties: {
          filePath: { type: 'string', description: 'Absolute output path.' },
          internal: { type: 'string', enum: ['all', 'internal', 'external'] },
          search: { type: 'string', description: 'Substring filter.' },
        },
        required: ['filePath'],
      },
      handler: async (args) =>
        bridgeRequest<{ filePath: string; rowsWritten: number }>(
          'POST',
          '/v1/action/export-broken-links',
          args,
        ),
    },

    {
      requiresDb: false,
      name: 'export_images',
      description: 'Export every image usage the crawler saw to a CSV (Image URL, Alt, Width, Height, Internal, Occurrences, Size (Bytes), Page). Honours the Images tab\'s alt filters (missing / empty / duplicate), search box and minimum-size filter.',
      inputSchema: {
        type: 'object',
        properties: {
          filePath: { type: 'string' },
          missingAltOnly: { type: 'boolean', description: 'Only images with no alt attribute.' },
          emptyAltOnly: { type: 'boolean', description: 'Only images with an explicit empty alt="".' },
          duplicateAltOnly: {
            type: 'boolean',
            description: 'Only images whose non-empty alt is shared by ≥2 distinct images.',
          },
          search: { type: 'string', description: 'Substring filter on src or alt.' },
          minByteSize: {
            type: 'integer',
            minimum: 0,
            description: 'Only images at least this many bytes; unknown sizes are excluded.',
          },
        },
        required: ['filePath'],
      },
      handler: async (args) =>
        bridgeRequest<{ filePath: string; rowsWritten: number }>(
          'POST',
          '/v1/action/export-images',
          args,
        ),
    },

    {
      requiresDb: false,
      name: 'export_tabular',
      description:
        'Multi-section export — emit several tabs into one workbook (xlsx) or one file per section (csv/json/xml). `sections` lists which categories to include; `columns` is the CrawlUrlRow key list (in order). With xlsx, each section becomes a sheet; with the others, each section becomes its own file under the chosen folder (or sub-folder via `subdir`).',
      inputSchema: {
        type: 'object',
        properties: {
          filePath: { type: 'string', description: 'Absolute file (xlsx) or folder (csv/json/xml) path.' },
          format: { type: 'string', enum: ['csv', 'xlsx', 'json', 'xml'] },
          sections: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                label: { type: 'string' },
                category: { type: 'string', description: URL_CATEGORY_DESC },
                subdir: { type: 'string' },
                filename: { type: 'string' },
              },
              required: ['label', 'category'],
            },
          },
          columns: { type: 'array', items: { type: 'string' } },
          selectedIds: { type: 'array', items: { type: 'integer' } },
          search: { type: 'string', description: 'Substring filter on URL and title.' },
        },
        required: ['filePath', 'format', 'sections', 'columns'],
      },
      handler: async (args) =>
        bridgeRequest<unknown>('POST', '/v1/action/export-tabular', args),
    },

    {
      requiresDb: false,
      name: 'get_crawl_config',
      description: 'Read the most recently-used CrawlConfig — the same config `start_crawl` falls back to when called without overrides. Reflects whatever the user (or the previous MCP `set_crawl_config` call) configured in Settings. Secrets (HTTP auth password / token, form-login values, the proxy URL and every proxy profile URL, custom header values, the webhook URL) are returned blank; names stay readable.',
      inputSchema: { type: 'object', properties: {} },
      handler: async () =>
        bridgeRequest<unknown>('POST', '/v1/action/get-crawl-config', {}),
    },

    {
      requiresDb: false,
      name: 'set_crawl_config',
      description:
        'Persist a full CrawlConfig as the saved default — next `start_crawl` without overrides will use these settings. The input is the entire CrawlConfig object (every field the Settings dialog exposes); a field left out resets to its default. Pass `get_crawl_config` first to read the current shape, then send the modified copy back; secret fields left blank keep their stored values. A field of the wrong type, or a value no crawl could run with, rejects the whole call with the field named; other out-of-range values are clamped.',
      inputSchema: {
        type: 'object',
        description: 'Full CrawlConfig object. Pass the result of `get_crawl_config` with your modifications layered on.',
        properties: CRAWL_CONFIG_PROPERTIES,
        additionalProperties: true,
      },
      handler: async (args) =>
        bridgeRequest<unknown>('POST', '/v1/action/set-crawl-config', args),
    },

    {
      requiresDb: false,
      name: 'url_rewrite_preview',
      description:
        'Test a URL-rewrite pipeline against a sample URL — same primitive as the Settings → URL Rewriting "Preview" button. Returns the rewritten URL plus any regex compile errors. Useful for debugging `urlRegexRewrites` patterns before committing them via `set_crawl_config`.',
      inputSchema: {
        type: 'object',
        properties: {
          url: { type: 'string' },
          stripWww: { type: 'boolean' },
          forceHttps: { type: 'boolean' },
          lowercasePath: { type: 'boolean' },
          trailingSlash: { type: 'string', enum: ['leave', 'strip', 'add'] },
          keepQueryParams: { type: 'array', items: { type: 'string' } },
          urlRegexRewrites: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                pattern: { type: 'string' },
                replacement: { type: 'string' },
                flags: { type: 'string' },
              },
              required: ['pattern', 'replacement'],
            },
          },
        },
        required: ['url'],
      },
      handler: async (args) =>
        bridgeRequest<unknown>('POST', '/v1/action/url-rewrite-preview', args),
    },

    {
      requiresDb: false,
      name: 'extraction_preview',
      description:
        'Test custom extraction rules against a live URL fetch — same primitive as Settings → Custom Extraction "Preview". Rule types: `css` (cheerio selector), `xpath` (XPath 1.0 subset over the DOM), `regex` (raw HTML), `jsonpath` (against a JSON response body). Returns per-rule values (or compile errors) plus the response\'s status / content-type / byte size / fetch ms. The agent can iterate on selectors without running a full crawl.',
      inputSchema: {
        type: 'object',
        properties: {
          url: { type: 'string' },
          rules: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                name: { type: 'string' },
                type: { type: 'string', enum: ['css', 'xpath', 'regex', 'jsonpath'] },
                selector: { type: 'string' },
                attribute: { type: 'string' },
                output: { type: 'string', enum: ['text', 'attribute', 'inner_html', 'outer_html', 'count', 'regex_group'] },
                multi: { type: 'string', enum: ['first', 'last', 'all', 'concat', 'count'] },
              },
              required: ['name', 'type', 'selector', 'output', 'multi'],
            },
          },
          userAgent: { type: 'string' },
          acceptLanguage: { type: 'string' },
        },
        required: ['url', 'rules'],
      },
      handler: async (args) =>
        bridgeRequest<unknown>('POST', '/v1/action/extraction-preview', args),
    },

    {
      requiresDb: false,
      name: 'graph_snapshot',
      description:
        'Internal link graph for the Visualization view — every URL as a node + every internal link as an edge. `nodeLimit` caps the size for large crawls (default 5000). Useful to feed graph-analysis or compute centrality offline.',
      inputSchema: {
        type: 'object',
        properties: {
          nodeLimit: { type: 'integer', minimum: 10, maximum: 50_000 },
        },
      },
      handler: async (args) =>
        bridgeRequest<unknown>('POST', '/v1/action/graph-snapshot', args),
    },

    {
      requiresDb: false,
      name: 'get_crawl_path',
      description:
        "Crawl Path Report for one page — the shortest discovery path from the crawl root (homepage, depth 0) to the target, following internal links. Answers 'how did the crawler reach this URL'. Pass `urlId` or `url`. `reachedRoot` is false for orphan pages reachable only via sitemap. A URL that is not in the project is an error.",
      inputSchema: {
        type: 'object',
        properties: {
          urlId: { type: 'integer', minimum: 1 },
          url: { type: 'string' },
        },
      },
      handler: async (args) =>
        bridgeRequest<unknown>('POST', '/v1/action/crawl-path', args),
    },

    // ---- Faz 0.5 Increment 4 — Integration fetch (GSC + GA4 — single
    // blocking API calls, no progress streaming). PSI / AI / SEO have
    // multi-URL batches with progress + cancellation and are exposed via
    // the non-blocking start/poll/cancel tools in Increment 5 below. ----

    {
      requiresDb: false,
      name: 'google_auth_status',
      description:
        'Read the OAuth connection state of one Google integration (`gsc` / `ga4` / `sheets` / `bigquery` / `pagespeed`). Returns `{connected, email, accounts: [{accountId, email, connectedAt}], activeAccountId, activeEmail}`. `email` is the FIRST-linked account; `activeAccountId` / `activeEmail` is the one the open project actually pulls with (null when no project is open) — read those, and switch with `google_account_set`. Use this BEFORE `gsc_fetch` / `ga4_fetch` to verify the user has connected; not-connected paths surface a clear "Settings → Integrations → Connect" hint in the response.',
      inputSchema: {
        type: 'object',
        properties: {
          integrationId: {
            type: 'string',
            enum: ['gsc', 'ga4', 'sheets', 'bigquery', 'pagespeed', 'openai', 'anthropic', 'ollama'],
          },
        },
        required: ['integrationId'],
      },
      handler: async (args) =>
        bridgeRequest<unknown>('POST', '/v1/action/google-auth-status', args),
    },

    {
      requiresDb: false,
      name: 'google_account_set',
      description:
        'Make one of the linked Google accounts the active account for the open project — the same choice as Settings → Integrations → account dropdown, so later `gsc_fetch` / `ga4_fetch` / `gsc_list_sites` / `ga4_list_properties` calls without an explicit `accountId` use it, and the desktop UI follows. Accepts the `accountId` or the email from `google_auth_status`; fails if that account is not linked (connecting a NEW account needs the desktop OAuth flow). Persists in the project file. Returns `{ok, integrationId, activeAccountId, activeEmail}`.',
      inputSchema: {
        type: 'object',
        properties: {
          integrationId: { type: 'string', enum: ['gsc', 'ga4'] },
          accountId: {
            type: 'string',
            description: 'Account id or email address of a linked account (see google_auth_status → accounts).',
          },
        },
        required: ['integrationId', 'accountId'],
      },
      handler: async (args) =>
        bridgeRequest<unknown>('POST', '/v1/action/google-account-set', args),
    },

    {
      requiresDb: false,
      name: 'gsc_list_sites',
      description:
        'List every Search Console property the connected Google account has access to. Returns `{ok, sites: [{siteUrl, permissionLevel}]}`. Pass the desired `siteUrl` to `gsc_fetch` next. Requires the GSC integration to be connected (see google_auth_status).',
      inputSchema: {
        type: 'object',
        properties: {
          accountId: {
            type: 'string',
            description:
              'Which linked Google account to list with (`accountId` from google_auth_status). Omitted = the project\'s active account.',
          },
        },
      },
      handler: async (args) =>
        bridgeRequest<unknown>('POST', '/v1/action/gsc-list-sites', args),
    },

    {
      requiresDb: false,
      name: 'gsc_fetch',
      description:
        'Pull per-page Search Console metrics (clicks, impressions, CTR, position) for one property over a trailing window (7/28/90 days). Data is stored against crawled URLs; query the result via `query_gsc` or `get_url_analytics`. GSC data lags ~2 days, so the window ends 2 days before today. Blocks until the pull finishes (a few seconds to a minute depending on row count). Requires GSC integration connected.',
      inputSchema: {
        type: 'object',
        properties: {
          property: {
            type: 'string',
            description: 'Search Console property `siteUrl` (e.g. "sc-domain:example.com" or "https://example.com/"). Get available values from `gsc_list_sites`.',
          },
          days: {
            type: 'integer',
            enum: [7, 28, 90],
            description: 'Trailing window length in days. Default 28.',
          },
          accountId: {
            type: 'string',
            description:
              'Which linked Google account to pull with (`accountId` from google_auth_status). Omitted = the project\'s active account.',
          },
        },
        required: ['property'],
      },
      handler: async (args) =>
        bridgeRequest<{
          ok: boolean;
          error: string | null;
          rowCount: number;
          meta: unknown;
        }>('POST', '/v1/action/gsc-fetch', args),
    },

    {
      requiresDb: false,
      name: 'ga4_list_properties',
      description:
        'List every GA4 property the connected Google account has access to. Returns `{ok, properties: [{name, displayName, account}]}`. Pass the desired property resource name to `ga4_fetch` next.',
      inputSchema: {
        type: 'object',
        properties: {
          accountId: {
            type: 'string',
            description:
              'Which linked Google account to list with (`accountId` from google_auth_status). Omitted = the project\'s active account.',
          },
        },
      },
      handler: async (args) =>
        bridgeRequest<unknown>('POST', '/v1/action/ga4-list-properties', args),
    },

    {
      requiresDb: false,
      name: 'ga4_fetch',
      description:
        'Pull per-page GA4 metrics (sessions, users, bounceRate, engagementRate) for one property over a trailing window (7/28/90 days). Data is stored against crawled URLs; query the result via `query_ga4` or `get_url_analytics`. GA4 data is near-realtime so the window ends at today. Blocks until the pull finishes. Requires GA4 integration connected.',
      inputSchema: {
        type: 'object',
        properties: {
          property: {
            type: 'string',
            description: 'GA4 property resource name (`properties/<numeric-id>`). Get available values from `ga4_list_properties`.',
          },
          propertyName: {
            type: 'string',
            description: 'Friendly label persisted into the fetch meta for the UI. Optional — falls back to `property`.',
          },
          days: {
            type: 'integer',
            enum: [7, 28, 90],
            description: 'Trailing window length in days. Default 28.',
          },
          accountId: {
            type: 'string',
            description:
              'Which linked Google account to pull with (`accountId` from google_auth_status). Omitted = the project\'s active account.',
          },
        },
        required: ['property'],
      },
      handler: async (args) =>
        bridgeRequest<{
          ok: boolean;
          error: string | null;
          rowCount: number;
          meta: unknown;
        }>('POST', '/v1/action/ga4-fetch', args),
    },

    {
      requiresDb: false,
      name: 'metrica_list_counters',
      description:
        'List every Yandex Metrica counter the saved token can read. Returns `{ok, error, counters: [{counterId, name, site, ownerLogin}]}`. Pass the matching `counterId` to `metrica_fetch` next. Needs a token in Settings → Integrations → Yandex Metrica.',
      inputSchema: { type: 'object', properties: {} },
      handler: async () => bridgeRequest<unknown>('POST', '/v1/action/metrica-list-counters', {}),
    },

    {
      requiresDb: false,
      name: 'metrica_fetch',
      description:
        'Pull unsampled per-page Yandex Metrica data for one counter over the last N full days, ending yesterday (counter time zone): pageviews by page URL, visits / users / search-engine visits by landing page. Replaces the stored rows for that counter; query them via `query_metrica`. Returns immediately — it does NOT block (a pull takes under a minute on most sites, several minutes with throttling retries). Poll `get_fetch_progress` (kind "metrica") until `running` is false, then check its `error` / `cancelled`; `cancel_fetch` stops it and keeps the stored rows. Returns `{started, state}`; `started:false` + `reason` when the input or token is rejected or a pull is already running.',
      inputSchema: {
        type: 'object',
        properties: {
          counterId: {
            type: 'string',
            description:
              'Numeric Metrica counter ID. Get available values from `metrica_list_counters`.',
          },
          counterName: {
            type: 'string',
            description:
              'Friendly label saved into the fetch meta for the UI. Optional — falls back to `counterId`.',
          },
          days: {
            type: 'integer',
            enum: [7, 28, 90],
            description: 'Trailing window length in days. Default 28.',
          },
        },
        required: ['counterId'],
      },
      handler: async (args) =>
        bridgeRequest<{
          started: boolean;
          reason?: string | null;
          state: unknown;
        }>('POST', '/v1/action/metrica-fetch', args),
    },

    // ---- Faz 0.5 Increment 5 — slow batch-fetch run triggers
    // (PageSpeed / AI / SEO). These are the multi-URL fetchers that
    // stream progress + support cancellation. The MCP wire protocol
    // can't stream, so — exactly like start_crawl — each *_run tool
    // returns immediately after kicking off the batch; poll
    // get_fetch_progress to watch it and cancel_fetch to stop. Target
    // URLs come from an explicit `urls` list OR a `category` resolved
    // server-side. ----

    {
      requiresDb: false,
      name: 'pagespeed_run',
      description:
        'Kick off a PageSpeed Insights (Lighthouse) batch audit in the desktop app and return immediately — it does NOT block (audits take ~10–30 s each). Poll `get_fetch_progress` (kind "pagespeed") to watch it and `cancel_fetch` to stop. Pick targets with an explicit `urls` array OR a `category` resolved server-side (preferred for large sets). Keyless PageSpeed has a near-zero daily quota — add a free key under Settings → Integrations → PageSpeed Insights for real throughput. Results land where `query_pagespeed` / `get_url_analytics` read. Returns `{started, total, truncated, state}`; `started:false` + `reason` when a run is already active or nothing matched.',
      inputSchema: {
        type: 'object',
        properties: {
          urls: {
            type: 'array',
            items: { type: 'string' },
            description: 'Explicit URLs to audit. Wins over `category`; an empty list audits nothing.',
          },
          category: {
            type: 'string',
            description: 'Resolve target URLs from the active project by category (e.g. "internal:html") when `urls` is omitted.',
          },
          search: {
            type: 'string',
            description: 'Optional substring filter applied when resolving via `category`.',
          },
          limit: {
            type: 'integer',
            minimum: 1,
            maximum: 5000,
            description: 'Max URLs to pull when resolving via `category`. Default 100.',
          },
          strategy: {
            type: 'string',
            enum: ['mobile', 'desktop', 'both'],
            description: 'Form factor. `both` doubles the API calls. Default "mobile".',
          },
        },
      },
      handler: async (args) =>
        bridgeRequest<unknown>('POST', '/v1/action/pagespeed-run', args),
    },

    {
      requiresDb: false,
      name: 'crux_run',
      description:
        'Kick off a Chrome UX Report (real-user field data) batch fetch in the desktop app and return immediately — it does NOT block. Poll `get_fetch_progress` (kind "crux") to watch it and `cancel_fetch` to stop. Pick targets with an explicit `urls` array OR a `category` resolved server-side. Requires a Google API key with the Chrome UX Report API enabled (Settings → Integrations → Chrome UX Report). Pages with too little real-user traffic simply return no data. Results land where `query_crux` reads. Returns `{started, total, truncated, state}`.',
      inputSchema: {
        type: 'object',
        properties: {
          urls: {
            type: 'array',
            items: { type: 'string' },
            description: 'Explicit URLs to fetch. Wins over `category`; an empty list fetches nothing.',
          },
          category: {
            type: 'string',
            description: 'Resolve target URLs from the active project by category when `urls` is omitted.',
          },
          search: {
            type: 'string',
            description: 'Optional substring filter applied when resolving via `category`.',
          },
          limit: {
            type: 'integer',
            minimum: 1,
            maximum: 5000,
            description: 'Max URLs to pull when resolving via `category`. Default 100.',
          },
          formFactor: {
            type: 'string',
            enum: ['phone', 'desktop', 'both'],
            description: 'Device class. `both` doubles the API calls. Default "phone".',
          },
        },
      },
      handler: async (args) =>
        bridgeRequest<unknown>('POST', '/v1/action/crux-run', args),
    },

    {
      requiresDb: false,
      name: 'spelling_run',
      description:
        'Kick off a LanguageTool spelling/grammar check over crawled pages in the desktop app and return immediately — it does NOT block. Poll `get_fetch_progress` (kind "spelling") to watch it and `cancel_fetch` to stop. Pick targets with an explicit `urls` array OR a `category` resolved server-side. Uses the free public LanguageTool API by default (rate-limited to ~20 req/min, so runs are serial); configure a self-hosted endpoint or Premium credentials under Settings → Integrations → LanguageTool for throughput. Results land where `query_spelling` / `get_url_spelling` read.',
      inputSchema: {
        type: 'object',
        properties: {
          urls: {
            type: 'array',
            items: { type: 'string' },
            description: 'Explicit URLs to check. Wins over `category`; an empty list checks nothing.',
          },
          category: {
            type: 'string',
            description: 'Resolve target URLs from the active project by category when `urls` is omitted.',
          },
          search: {
            type: 'string',
            description: 'Optional substring filter applied when resolving via `category`.',
          },
          limit: {
            type: 'integer',
            minimum: 1,
            maximum: 5000,
            description: 'Max URLs to pull when resolving via `category`. Default 100.',
          },
        },
      },
      handler: async (args) =>
        bridgeRequest<unknown>('POST', '/v1/action/spelling-run', args),
    },

    {
      requiresDb: false,
      name: 'ai_run',
      description:
        'Kick off an AI batch over the matched URLs and return immediately (non-blocking). Each page\'s fields can be interpolated into `prompt` via {url}/{title}/{description}/{h1}/{body}. Poll `get_fetch_progress` (kind "ai") and `cancel_fetch` to stop. COSTS REAL MONEY for hosted providers (openai/anthropic) — one API call per matched URL — so scope tightly with `category` + `limit` first. The provider must be configured in Settings → AI. URLs not crawled in this project are skipped (no page context). Results land where `query_ai` reads. Returns `{started, total, truncated, state}`.',
      inputSchema: {
        type: 'object',
        properties: {
          provider: {
            type: 'string',
            enum: ['openai', 'anthropic', 'ollama'],
          },
          prompt: {
            type: 'string',
            description: 'Prompt template, substituted per URL. Supports {url}/{title}/{description}/{h1}/{body} placeholders.',
          },
          model: {
            type: 'string',
            description: 'Optional model override; blank uses the provider default.',
          },
          urls: {
            type: 'array',
            items: { type: 'string' },
            description: 'Explicit URLs. Wins over `category`; an empty list runs nothing.',
          },
          category: {
            type: 'string',
            description: 'Resolve targets by category when `urls` is omitted.',
          },
          search: { type: 'string' },
          limit: {
            type: 'integer',
            minimum: 1,
            maximum: 5000,
            description: 'Max URLs when resolving via `category`. Default 100.',
          },
        },
        required: ['provider', 'prompt'],
      },
      handler: async (args) =>
        bridgeRequest<unknown>('POST', '/v1/action/ai-run', args),
    },

    {
      requiresDb: false,
      name: 'seo_run',
      description:
        'Kick off an SEO-authority batch (domain authority / backlinks / referring domains) over the matched URLs and return immediately (non-blocking). Poll `get_fetch_progress` (kind "seo") and `cancel_fetch` to stop. The provider must be configured in Settings → SEO Authority. Results land where `query_seo` reads. Returns `{started, total, truncated, state}`.',
      inputSchema: {
        type: 'object',
        properties: {
          provider: {
            type: 'string',
            enum: ['ahrefs', 'majestic', 'moz', 'semrush'],
          },
          urls: {
            type: 'array',
            items: { type: 'string' },
            description: 'Explicit URLs. Wins over `category`; an empty list runs nothing.',
          },
          category: {
            type: 'string',
            description: 'Resolve targets by category when `urls` is omitted.',
          },
          search: { type: 'string' },
          limit: {
            type: 'integer',
            minimum: 1,
            maximum: 5000,
            description: 'Max URLs when resolving via `category`. Default 100.',
          },
        },
        required: ['provider'],
      },
      handler: async (args) =>
        bridgeRequest<unknown>('POST', '/v1/action/seo-run', args),
    },

    {
      requiresDb: false,
      name: 'get_fetch_progress',
      description:
        'Poll the live state of the PageSpeed / CrUX / spelling / AI / SEO batch fetchers and the Yandex Metrica pull, started by pagespeed_run / crux_run / spelling_run / ai_run / seo_run / metrica_fetch (or by the desktop UI — the snapshot is shared). For "metrica", done/total count its three reports and `detail` names the current one with its rows so far. Returns per-kind `{running, done, total, completed, failed, currentUrl, cancelled, startedAt, finishedAt, provider, error, detail}`. Omit `kind` for all; pass one to narrow. Poll every 1–2 s; once `running` flips to false the batch is done. This is the fetch-side analogue of get_crawl_progress.',
      inputSchema: {
        type: 'object',
        properties: {
          kind: {
            type: 'string',
            enum: ['pagespeed', 'crux', 'spelling', 'ai', 'seo', 'metrica'],
          },
        },
      },
      handler: async (args) =>
        bridgeRequest<unknown>('POST', '/v1/action/fetch-progress', args),
    },

    {
      requiresDb: false,
      name: 'cancel_fetch',
      description:
        'Request cooperative cancellation of a running batch fetcher. In-flight items finish and are saved; queued items are skipped. Pass `kind` ("pagespeed" / "crux" / "spelling" / "ai" / "seo" / "metrica") to cancel one, or omit to cancel all. A Metrica pull is aborted at once, even mid-retry, and nothing is stored, unless the rows were already being written. Returns which kinds were running when the cancel landed. No-op for kinds that are idle.',
      inputSchema: {
        type: 'object',
        properties: {
          kind: {
            type: 'string',
            enum: ['pagespeed', 'crux', 'spelling', 'ai', 'seo', 'metrica'],
          },
        },
      },
      handler: async (args) =>
        bridgeRequest<unknown>('POST', '/v1/action/fetch-cancel', args),
    },

    // ---- Faz 0.5 closeout — bulk export + project-file actions (the
    // last `[⏸]` items). Dialog-driven in the desktop; here every path is
    // explicit because an agent can't drive a save/open dialog. ----

    {
      requiresDb: false,
      name: 'export_bulk',
      description:
        'Write one CSV per category/issue family (all URLs, internal HTML, 2xx/3xx/4xx/5xx, every issue filter, redirects/canonicals/hreflang/duplicates/security/AMP, etc.) into a folder — the same dump File → Bulk Export produces. Zero-row categories are skipped. Pass an absolute `outputDir`; it is created if missing. Returns `{outputDir, files:[{filePath,label,category,rowsWritten}], errors}`.',
      inputSchema: {
        type: 'object',
        properties: {
          outputDir: { type: 'string', description: 'Absolute output folder. Created files land directly inside it.' },
        },
        required: ['outputDir'],
      },
      handler: async (args) =>
        bridgeRequest<unknown>('POST', '/v1/action/export-bulk', args),
    },

    {
      requiresDb: false,
      name: 'project_save_as',
      description:
        'Snapshot the desktop\'s active project (or your session\'s) to a new `.seoproject` file via SQLite VACUUM INTO (atomic, WAL-safe). Unlike the desktop "Save Project As", this does NOT switch the active project — it just writes a copy. Pass an absolute `filePath` outside the app data folder; the path `current_project` returns is the live database and is refused. Returns `{filePath, bytesWritten}`.',
      inputSchema: {
        type: 'object',
        properties: {
          filePath: { type: 'string', description: 'Absolute destination `.seoproject` path.' },
        },
        required: ['filePath'],
      },
      handler: async (args) =>
        bridgeRequest<{ filePath: string; bytesWritten: number }>(
          'POST',
          '/v1/action/project-save-as',
          args,
        ),
    },

    {
      requiresDb: false,
      name: 'project_save_encrypted',
      description:
        'Export the active project as an AES-256-GCM-encrypted `.seoproject.enc` snapshot protected by a password. Keep the password safe — it cannot be recovered. Pass absolute `filePath` + `password`. Returns `{filePath, bytesWritten}`.',
      inputSchema: {
        type: 'object',
        properties: {
          filePath: { type: 'string', description: 'Absolute destination `.seoproject.enc` path.' },
          password: { type: 'string', description: 'Encryption password.' },
        },
        required: ['filePath', 'password'],
      },
      handler: async (args) =>
        bridgeRequest<{ filePath: string; bytesWritten: number }>(
          'POST',
          '/v1/action/project-save-encrypted',
          args,
        ),
    },

    {
      requiresDb: false,
      name: 'project_open_encrypted',
      description:
        'Decrypt a `.seoproject.enc` snapshot to a destination `.seoproject` and make it the desktop\'s ACTIVE project (this DOES switch the UI). Pass absolute `filePath` (source `.enc`), `destPath` (output `.seoproject`), and `password`. Fails with `project-locked` when the desktop window has unsaved work, unless `force: true`. Returns `{filePath}` (the opened destination).',
      inputSchema: {
        type: 'object',
        properties: {
          filePath: { type: 'string', description: 'Absolute source `.seoproject.enc` path.' },
          destPath: { type: 'string', description: 'Absolute output `.seoproject` path for the decrypted project.' },
          password: { type: 'string', description: 'Decryption password.' },
          force: {
            type: 'boolean',
            description: 'Open it even if the desktop window has unsaved work. That work is LOST.',
          },
        },
        required: ['filePath', 'destPath', 'password'],
      },
      handler: async (args) =>
        bridgeRequest<{ filePath: string }>(
          'POST',
          '/v1/action/project-open-encrypted',
          args,
        ),
    },
  ];
}
